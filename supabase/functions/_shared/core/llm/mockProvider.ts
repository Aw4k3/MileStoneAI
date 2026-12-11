// supabase/functions/_shared/core/llm/mockProvider.ts
// Deterministic offline mock LLMProvider for automated tests and local regression harnesses.

import { AppError } from '../errors.ts';
import { DEFAULT_EMBEDDING_MODEL } from '../models.ts';
import { l2Normalize } from '../rag/reranker.ts';
import { buildEstimatedUsage } from '../tokenEstimator.ts';
import type {
  EmbeddingRequest,
  EmbeddingResponse,
  LLMGenerateRequest,
  LLMGenerateResponse,
  LLMProvider,
  LLMStreamChunk,
} from '../types.ts';

function buildDeterministicVector(text: string, dims = 768): number[] {
  const vec = Array.from({ length: dims }, () => 0);
  const words = String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2);

  for (const word of words) {
    let h = 2166136261;
    for (let i = 0; i < word.length; i += 1) {
      h ^= word.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    const bucket = (h >>> 0) % dims;
    vec[bucket] += 1;
    // Also set a secondary trigrams bucket so vocabulary overlap matches reliably
    const bucket2 = ((h >>> 7) ^ word.length) % dims;
    vec[bucket2] += 0.5;
  }

  return l2Normalize(vec);
}

export type MockHandler = (
  request: LLMGenerateRequest
) => Promise<string | Partial<LLMGenerateResponse>> | string | Partial<LLMGenerateResponse>;

export class MockLLMProvider implements LLMProvider {
  readonly id = 'mock' as const;
  readonly calls: LLMGenerateRequest[] = [];
  private readonly handler: MockHandler;
  private readonly defaultModel: string;

  constructor(options: { handler?: MockHandler; modelUsed?: string } = {}) {
    this.defaultModel = options.modelUsed ?? 'gemini-3.5-flash';
    this.handler =
      options.handler ??
      ((req) => {
        if (req.expectJson) {
          return JSON.stringify({ ok: true, task: req.task });
        }
        return `Mock response for ${req.task}`;
      });
  }

  async generate(request: LLMGenerateRequest): Promise<LLMGenerateResponse> {
    this.calls.push(request);
    const raw = await this.handler(request);
    if (typeof raw === 'string') {
      return {
        text: raw,
        modelUsed: this.defaultModel,
        attemptErrors: [],
        latencyMs: 5,
        usage: buildEstimatedUsage(request.prompt || '', raw, this.defaultModel),
      };
    }

    const text = String(raw.text ?? '');
    const toolCalls = Array.isArray(raw.toolCalls) ? raw.toolCalls : undefined;
    if (!text && (!toolCalls || toolCalls.length === 0)) {
      throw new AppError({
        code: 'PROVIDER_ERROR',
        message: 'Mock handler returned empty text.',
      });
    }

    const modelUsed = raw.modelUsed ?? this.defaultModel;
    return {
      text,
      modelUsed,
      attemptErrors: raw.attemptErrors ?? [],
      latencyMs: raw.latencyMs ?? 5,
      usage: raw.usage ?? buildEstimatedUsage(request.prompt || '', text, modelUsed),
      ...(toolCalls ? { toolCalls } : {}),
    };
  }

  async *generateStream(request: LLMGenerateRequest): AsyncIterable<LLMStreamChunk> {
    this.calls.push(request);
    const res = await this.generate(request);
    // Emit in 2 chunks to exercise SSE framing deterministically
    const midpoint = Math.max(1, Math.floor(res.text.length / 2));
    const partA = res.text.slice(0, midpoint);
    const partB = res.text.slice(midpoint);

    if (partA) yield { chunk: partA, modelUsed: res.modelUsed };
    if (partB) yield { chunk: partB, modelUsed: res.modelUsed };
    yield {
      chunk: '',
      done: true,
      modelUsed: res.modelUsed,
      usage: res.usage,
    };
  }

  async embed(request: EmbeddingRequest): Promise<EmbeddingResponse> {
    const dims = request.outputDimensionality ?? 768;
    const values = buildDeterministicVector(request.text, dims);
    return {
      values,
      modelUsed: request.model || DEFAULT_EMBEDDING_MODEL,
      dimensions: values.length,
    };
  }

  async embedBatch(requests: EmbeddingRequest[]): Promise<EmbeddingResponse[]> {
    return Promise.all(requests.map((r) => this.embed(r)));
  }
}
