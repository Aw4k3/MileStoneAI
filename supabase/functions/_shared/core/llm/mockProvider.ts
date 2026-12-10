// supabase/functions/_shared/core/llm/mockProvider.ts
// Deterministic offline mock LLMProvider for automated tests and local regression harnesses.

import { AppError } from '../errors.ts';
import { buildEstimatedUsage } from '../tokenEstimator.ts';
import type {
  LLMGenerateRequest,
  LLMGenerateResponse,
  LLMProvider,
  LLMStreamChunk,
} from '../types.ts';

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
    if (!text) {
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
}
