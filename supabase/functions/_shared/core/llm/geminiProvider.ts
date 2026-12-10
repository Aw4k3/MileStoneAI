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

function buildGeminiContents(request: LLMGenerateRequest) {
  if (Array.isArray(request.messages) && request.messages.length > 0) {
    return request.messages.map((m) => ({
      role: m.role,
      parts: [{ text: m.text }],
    }));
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
      const rawText = String(data?.candidates?.[0]?.content?.parts?.[0]?.text || '');
      if (!rawText.trim()) {
        const finishReason = data?.candidates?.[0]?.finishReason || 'EMPTY';
        throw new Error(`Empty output (${finishReason})`);
      }

      let finalText = rawText;
      if (request.expectJson) {
        finalText = extractJsonFromText(rawText);
        JSON.parse(finalText);
      }

      const usage =
        parseGeminiUsageMetadata(data?.usageMetadata, cleanModel) ??
        buildEstimatedUsage(getPromptCharText(request), finalText, cleanModel);

      return {
        text: finalText,
        modelUsed: cleanModel,
        attemptErrors: [],
        latencyMs: Date.now() - startedAt,
        usage,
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
