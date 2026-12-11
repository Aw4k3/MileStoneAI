// supabase/functions/_shared/core/llm/geminiProvider.ts
// Google Gemini REST adapter implementing LLMProvider with multi-model failover, timeouts, and usage parsing.

import { AppError } from '../errors.ts';
import type { StructuredLogger } from '../errors.ts';
import { DefaultModelRouter, RETIRED_MODELS, DEFAULT_EMBEDDING_MODEL } from '../models.ts';
import { l2Normalize } from '../rag/reranker.ts';
import { buildEstimatedUsage, parseGeminiUsageMetadata } from '../tokenEstimator.ts';
import type {
  EmbeddingRequest,
  EmbeddingResponse,
  LLMGenerateRequest,
  LLMGenerateResponse,
  LLMProvider,
  LLMStreamChunk,
  LLMToolCall,
  ModelRouter,
  TokenUsageBreakdown,
} from '../types.ts';
import { extractJsonFromText } from '../validation.ts';

const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';

export interface GeminiProviderOptions {
  apiKey: string;
  router?: ModelRouter;
  logger?: StructuredLogger;
  fetchFn?: typeof fetch;
  retryDelayMs?: number;
}

const GEMINI_ALLOWED_SCHEMA_KEYS = new Set([
  'type',
  'format',
  'description',
  'nullable',
  'enum',
  'items',
  'properties',
  'required',
]);

/**
 * Strips unsupported JSON Schema keywords ($schema, additionalProperties, $defs, bounds)
 * so external MCP tool schemas work cleanly inside Gemini OpenAPI 3.0 functionDeclarations.
 */
export function sanitizeSchemaForGemini(rawSchema: unknown, depth = 0): Record<string, unknown> {
  if (!rawSchema || typeof rawSchema !== 'object' || Array.isArray(rawSchema) || depth > 5) {
    return { type: 'object', properties: {} };
  }
  const src = rawSchema as Record<string, unknown>;
  const out: Record<string, unknown> = {};

  for (const key of GEMINI_ALLOWED_SCHEMA_KEYS) {
    if (!(key in src) || src[key] === undefined) continue;
    if (key === 'properties' && src.properties && typeof src.properties === 'object' && !Array.isArray(src.properties)) {
      const nextProps: Record<string, unknown> = {};
      for (const [propKey, propSchema] of Object.entries(src.properties as Record<string, unknown>).slice(0, 32)) {
        nextProps[propKey] = sanitizeSchemaForGemini(propSchema, depth + 1);
      }
      out.properties = nextProps;
    } else if (key === 'items') {
      out.items = sanitizeSchemaForGemini(src.items, depth + 1);
    } else if (key === 'required' && Array.isArray(src.required)) {
      out.required = src.required.map((v) => String(v));
    } else if (key === 'enum' && Array.isArray(src.enum)) {
      out.enum = src.enum.slice(0, 32).map((v) => String(v));
    } else if (key === 'type') {
      const t = Array.isArray(src.type) ? String(src.type[0] || 'string') : String(src.type || 'string');
      out.type = t;
    } else if (key === 'description') {
      out.description = String(src.description || '').slice(0, 240);
    } else {
      out[key] = src[key];
    }
  }

  if (!out.type && out.properties) out.type = 'object';
  if (!out.type) out.type = 'string';
  return out;
}

function buildGeminiContents(request: LLMGenerateRequest) {
  if (Array.isArray(request.messages) && request.messages.length > 0) {
    return request.messages.map((m) => {
      const parts: Record<string, unknown>[] = [];
      if (m.text) parts.push({ text: m.text });
      if (Array.isArray(m.toolCalls)) {
        for (const call of m.toolCalls) {
          parts.push({ functionCall: { name: call.name, args: call.args || {} } });
        }
      }
      if (Array.isArray(m.toolResults)) {
        for (const tr of m.toolResults) {
          parts.push({ functionResponse: { name: tr.name, response: tr.response || {} } });
        }
      }
      if (parts.length === 0) parts.push({ text: '' });
      return { role: m.role, parts };
    });
  }
  return [{ role: 'user', parts: [{ text: String(request.prompt || '') }] }];
}

function getPromptCharText(request: LLMGenerateRequest): string {
  const sys = request.systemInstruction ? `${request.systemInstruction}\n` : '';
  if (Array.isArray(request.messages) && request.messages.length > 0) {
    return sys + request.messages.map((m) => m.text).join('\n');
  }
  return sys + String(request.prompt || '');
}

export class GeminiProvider implements LLMProvider {
  readonly id = 'google_gemini' as const;
  private readonly apiKey: string;
  private readonly router: ModelRouter;
  private readonly logger?: StructuredLogger;
  private readonly fetchFn: typeof fetch;
  private readonly retryDelayMs: number;

  constructor(options: GeminiProviderOptions) {
    this.apiKey = String(options.apiKey || '').trim();
    this.router = options.router ?? new DefaultModelRouter();
    this.logger = options.logger;
    this.fetchFn = options.fetchFn ?? fetch;
    this.retryDelayMs = options.retryDelayMs ?? 1500;
  }

  private assertConfigured() {
    if (!this.apiKey) {
      throw new AppError({
        code: 'CONFIGURATION_ERROR',
        message: 'GEMINI_API_KEY secret is not configured.',
        publicMessage: 'AI provider API key is not configured on the server.',
      });
    }
  }

  private async invokeSingleModel(
    model: string,
    request: LLMGenerateRequest,
    temperature: number,
    maxOutputTokens: number,
    timeoutMs: number
  ): Promise<LLMGenerateResponse> {
    const cleanModel = model.replace(/^models\//, '');
    const url = `${GEMINI_API_BASE}/${cleanModel}:generateContent?key=${encodeURIComponent(this.apiKey)}`;
    const startedAt = Date.now();

    const body: Record<string, unknown> = {
      contents: buildGeminiContents(request),
      generationConfig: {
        temperature,
        maxOutputTokens,
        ...(request.expectJson ? { responseMimeType: 'application/json' } : {}),
      },
    };

    if (request.systemInstruction) {
      body.system_instruction = { parts: [{ text: request.systemInstruction }] };
    }

    if (Array.isArray(request.tools) && request.tools.length > 0) {
      body.tools = [
        {
          functionDeclarations: request.tools.map((tool) => ({
            name: tool.name,
            description: String(tool.description || '').slice(0, 400),
            parameters: sanitizeSchemaForGemini(tool.parameters),
          })),
        },
      ];
      body.toolConfig = { functionCallingConfig: { mode: 'AUTO' } };
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const onExternalAbort = () => controller.abort();
    request.signal?.addEventListener('abort', onExternalAbort, { once: true });

    try {
      const res = await this.fetchFn(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: controller.signal,
      });

      if (!res.ok) {
        const errorText = await res.text();
        let brief = errorText;
        try {
          const parsedErr = JSON.parse(errorText);
          brief = parsedErr?.error?.message || errorText;
        } catch {
          // keep raw excerpt
        }
        throw new Error(`HTTP ${res.status}: ${String(brief).slice(0, 180)}`);
      }

      const data = await res.json();
      const parts = Array.isArray(data?.candidates?.[0]?.content?.parts)
        ? (data.candidates[0].content.parts as Array<Record<string, unknown>>)
        : [];
      const rawText = parts
        .filter((p) => typeof p?.text === 'string')
        .map((p) => String(p.text))
        .join('');
      const toolCalls: LLMToolCall[] = parts
        .filter((p) => p?.functionCall && typeof p.functionCall === 'object')
        .map((p) => {
          const fc = p.functionCall as Record<string, unknown>;
          return {
            name: String(fc.name || '').trim(),
            args:
              fc.args && typeof fc.args === 'object' && !Array.isArray(fc.args)
                ? (fc.args as Record<string, unknown>)
                : {},
          };
        })
        .filter((c) => Boolean(c.name));

      if (!rawText.trim() && toolCalls.length === 0) {
        const finishReason = data?.candidates?.[0]?.finishReason || 'EMPTY';
        throw new Error(`Empty output (${finishReason})`);
      }

      let finalText = rawText;
      if (request.expectJson && toolCalls.length === 0) {
        finalText = extractJsonFromText(rawText);
        JSON.parse(finalText);
      }

      const usage =
        parseGeminiUsageMetadata(data?.usageMetadata, cleanModel) ??
        buildEstimatedUsage(
          getPromptCharText(request),
          finalText || JSON.stringify(toolCalls),
          cleanModel
        );

      return {
        text: finalText,
        modelUsed: cleanModel,
        attemptErrors: [],
        latencyMs: Date.now() - startedAt,
        usage,
        ...(toolCalls.length > 0 ? { toolCalls } : {}),
      };
    } finally {
      clearTimeout(timer);
      request.signal?.removeEventListener('abort', onExternalAbort);
    }
  }

  async generate(request: LLMGenerateRequest): Promise<LLMGenerateResponse> {
    this.assertConfigured();

    const selection = this.router.selectModels({
      task: request.task,
      preferredModel: request.preferredModel,
      requestedTier: request.modelTier,
      routingMode: request.routingMode,
      complexity: request.complexity,
      singleModel: request.singleModel,
    });

    const temperature = request.temperature ?? selection.temperature;
    const maxOutputTokens = request.maxOutputTokens ?? selection.maxOutputTokens;
    const timeoutMs = request.timeoutMs ?? selection.timeoutMs;
    const attemptErrors: string[] = [];

    for (const model of selection.models) {
      if (request.signal?.aborted) {
        throw new AppError({ code: 'TIMEOUT_ERROR', message: 'Request aborted.' });
      }
      try {
        const result = await this.invokeSingleModel(
          model,
          request,
          temperature,
          maxOutputTokens,
          timeoutMs
        );
        return { ...result, attemptErrors };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        attemptErrors.push(`${model} -> ${msg}`);
        this.logger?.warn('gemini_model_attempt_failed', {
          task: request.task,
          model,
          reason: msg,
        });
      }
    }

    if (!request.singleModel && !request.signal?.aborted) {
      await new Promise((resolve) => setTimeout(resolve, this.retryDelayMs));
      const retryModels = ['gemini-3.5-flash-lite', 'gemini-flash-lite-latest', 'gemini-3.8-flash'].filter(
        (m) => !RETIRED_MODELS.has(m)
      );
      for (const model of retryModels) {
        if (request.signal?.aborted) break;
        try {
          const result = await this.invokeSingleModel(
            model,
            request,
            temperature,
            maxOutputTokens,
            timeoutMs
          );
          return { ...result, attemptErrors };
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          attemptErrors.push(`${model} (retry) -> ${msg}`);
          this.logger?.warn('gemini_retry_attempt_failed', {
            task: request.task,
            model,
            reason: msg,
          });
        }
      }
    }

    throw new AppError({
      code: 'PROVIDER_ERROR',
      message: `All Gemini models failed: ${attemptErrors.join(' | ')}`,
      retryable: true,
    });
  }

  async *generateStream(request: LLMGenerateRequest): AsyncIterable<LLMStreamChunk> {
    this.assertConfigured();

    const selection = this.router.selectModels({
      task: request.task,
      preferredModel: request.preferredModel,
      requestedTier: request.modelTier,
      routingMode: request.routingMode,
      complexity: request.complexity,
      singleModel: request.singleModel,
    });

    const temperature = request.temperature ?? selection.temperature;
    const maxOutputTokens = request.maxOutputTokens ?? selection.maxOutputTokens;
    const connectTimeoutMs = Math.min(8000, request.timeoutMs ?? selection.timeoutMs);
    const attemptErrors: string[] = [];

    let streamResponse: Response | null = null;
    let activeModel = selection.primaryModel;

    for (const model of selection.models) {
      if (request.signal?.aborted) {
        throw new AppError({ code: 'TIMEOUT_ERROR', message: 'Request aborted by client.', status: 499 });
      }

      const connectController = new AbortController();
      const connectTimer = setTimeout(() => connectController.abort(), connectTimeoutMs);
      const onClientAbort = () => connectController.abort();
      request.signal?.addEventListener('abort', onClientAbort, { once: true });

      try {
        const cleanModel = model.replace(/^models\//, '');
        const url = `${GEMINI_API_BASE}/${cleanModel}:streamGenerateContent?alt=sse&key=${encodeURIComponent(this.apiKey)}`;
        const res = await this.fetchFn(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: connectController.signal,
          body: JSON.stringify({
            contents: buildGeminiContents(request),
            ...(request.systemInstruction
              ? { system_instruction: { parts: [{ text: request.systemInstruction }] } }
              : {}),
            generationConfig: {
              temperature,
              maxOutputTokens,
            },
          }),
        });

        clearTimeout(connectTimer);
        request.signal?.removeEventListener('abort', onClientAbort);

        if (res.ok && res.body) {
          streamResponse = res;
          activeModel = cleanModel;
          break;
        }

        const errText = await res.text();
        const reason = `HTTP ${res.status}: ${errText.slice(0, 140)}`;
        attemptErrors.push(`${cleanModel}: ${reason}`);
        this.logger?.warn('gemini_stream_connect_failed', { model: cleanModel, reason });
      } catch (err) {
        clearTimeout(connectTimer);
        request.signal?.removeEventListener('abort', onClientAbort);
        const msg = err instanceof Error && err.name === 'AbortError'
          ? `connection timeout (${Math.round(connectTimeoutMs / 1000)}s)`
          : err instanceof Error
          ? err.message
          : String(err);
        attemptErrors.push(`${model}: ${msg}`);
        this.logger?.warn('gemini_stream_connect_failed', { model, reason: msg });
      }
    }

    if (!streamResponse || !streamResponse.body) {
      throw new AppError({
        code: 'PROVIDER_ERROR',
        message: `AI Mentor models are temporarily unavailable (${attemptErrors.slice(0, 3).join(', ')}).`,
        retryable: true,
      });
    }

    const reader = streamResponse.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let latestUsage: TokenUsageBreakdown | undefined;
    let outputAccumulated = '';

    const parseSseLine = (line: string): LLMStreamChunk | null => {
      const trimmed = line.trim();
      if (!trimmed.startsWith('data:')) return null;
      const dataStr = trimmed.slice(5).trim();
      if (!dataStr || dataStr === '[DONE]') return null;
      try {
        const parsed = JSON.parse(dataStr);
        const parsedUsage = parseGeminiUsageMetadata(parsed?.usageMetadata, activeModel);
        if (parsedUsage) {
          latestUsage = parsedUsage;
        }
        const parts = parsed?.candidates?.[0]?.content?.parts || [];
        const chunkText = parts.map((p: { text?: string }) => p?.text || '').join('');
        if (chunkText) {
          outputAccumulated += chunkText;
          return { chunk: chunkText, modelUsed: activeModel };
        }
      } catch {
        // Ignore partial SSE keepalive frames
      }
      return null;
    };

    const onAbortStream = () => {
      reader.cancel().catch(() => {});
    };
    request.signal?.addEventListener('abort', onAbortStream, { once: true });

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) {
          if (buffer.trim()) {
            const tail = parseSseLine(buffer);
            if (tail) yield tail;
          }
          yield {
            chunk: '',
            done: true,
            modelUsed: activeModel,
            usage: latestUsage ?? buildEstimatedUsage(getPromptCharText(request), outputAccumulated, activeModel),
          };
          return;
        }

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop() || '';
        for (const line of lines) {
          const emitted = parseSseLine(line);
          if (emitted) yield emitted;
        }
      }
    } finally {
      request.signal?.removeEventListener('abort', onAbortStream);
    }
  }

  async embed(request: EmbeddingRequest): Promise<EmbeddingResponse> {
    const batch = await this.embedBatch([request]);
    return batch[0];
  }

  async embedBatch(requests: EmbeddingRequest[]): Promise<EmbeddingResponse[]> {
    this.assertConfigured();
    if (!Array.isArray(requests) || requests.length === 0) return [];

    const first = requests[0];
    const requestedModel = String(first.model || DEFAULT_EMBEDDING_MODEL).replace(/^models\//, '').trim();
    const modelId = RETIRED_MODELS.has(requestedModel) ? DEFAULT_EMBEDDING_MODEL : requestedModel;
    const dims = Math.max(128, Math.min(3072, first.outputDimensionality ?? 768));

    const results: EmbeddingResponse[] = [];
    const BATCH_LIMIT = 50;

    for (let i = 0; i < requests.length; i += BATCH_LIMIT) {
      const slice = requests.slice(i, i + BATCH_LIMIT);
      const isSingle = slice.length === 1;
      const endpoint = isSingle ? 'embedContent' : 'batchEmbedContents';
      const url = `${GEMINI_API_BASE}/${modelId}:${endpoint}?key=${encodeURIComponent(this.apiKey)}`;

      const payload = isSingle
        ? {
            model: `models/${modelId}`,
            taskType: slice[0].taskType || 'RETRIEVAL_DOCUMENT',
            outputDimensionality: dims,
            content: { parts: [{ text: String(slice[0].text || '') }] },
          }
        : {
            requests: slice.map((req) => ({
              model: `models/${modelId}`,
              taskType: req.taskType || 'RETRIEVAL_DOCUMENT',
              outputDimensionality: dims,
              content: { parts: [{ text: String(req.text || '') }] },
            })),
          };

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 15000);
      try {
        const res = await this.fetchFn(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
          signal: controller.signal,
        });

        if (!res.ok) {
          const errText = await res.text();
          throw new AppError({
            code: res.status === 429 ? 'RATE_LIMITED' : 'PROVIDER_ERROR',
            status: res.status === 429 ? 429 : 502,
            message: `Embedding HTTP ${res.status}: ${errText.slice(0, 160)}`,
            retryable: res.status === 429 || res.status >= 500,
          });
        }

        const data = await res.json();
        const rawList = isSingle
          ? [data?.embedding]
          : Array.isArray(data?.embeddings)
          ? data.embeddings
          : [];

        if (rawList.length !== slice.length) {
          throw new AppError({
            code: 'PROVIDER_ERROR',
            message: `Embedding response count mismatch (${rawList.length} vs ${slice.length}).`,
          });
        }

        for (const emb of rawList) {
          const rawValues = Array.isArray(emb?.values) ? emb.values.map(Number) : [];
          if (rawValues.length === 0) {
            throw new AppError({
              code: 'PROVIDER_ERROR',
              message: 'Embedding API returned an empty vector.',
            });
          }
          const normalized = l2Normalize(rawValues);
          results.push({
            values: normalized,
            modelUsed: modelId,
            dimensions: normalized.length,
          });
        }
      } finally {
        clearTimeout(timer);
      }
    }

    return results;
  }
}
