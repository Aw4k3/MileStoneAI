// supabase/functions/_shared/core/tokenEstimator.ts
// Lightweight deterministic token estimator + Gemini usageMetadata parser.

import { MODEL_CATALOG } from './models.ts';
import type {
  ContextOptimizationInput,
  ContextOptimizationResult,
  TokenManager,
  TokenUsageBreakdown,
} from './types.ts';

export function computeIndicativeCostUsd(
  modelId: string,
  inputTokens: number,
  outputTokens: number,
  cachedInputTokens = 0
): number {
  const cleanId = String(modelId || '').replace(/^models\//, '');
  const meta = MODEL_CATALOG.find((m) => m.id === cleanId);
  if (!meta) return 0;
  const billableNonCached = Math.max(0, inputTokens - Math.max(0, cachedInputTokens));
  // Gemini implicit/explicit cached input typically bills at ~25% reference rate
  const cachedCost = (Math.max(0, cachedInputTokens) / 1_000_000) * (meta.referenceInputUsdPer1M * 0.25);
  const inCost = (billableNonCached / 1_000_000) * meta.referenceInputUsdPer1M;
  const outCost = (Math.max(0, outputTokens) / 1_000_000) * meta.referenceOutputUsdPer1M;
  return Number((inCost + cachedCost + outCost).toFixed(8));
}

export function estimateTextTokens(text: string): number {
  const clean = String(text || '');
  if (!clean) return 0;
  // ~4 chars/token typical heuristic for English/Markdown/code with a small overhead per message
  return Math.max(1, Math.ceil(clean.length / 4));
}

export function parseGeminiUsageMetadata(rawUsage: unknown, modelId: string): TokenUsageBreakdown | null {
  if (!rawUsage || typeof rawUsage !== 'object') return null;
  const u = rawUsage as Record<string, unknown>;
  const inputTokens = Number(u.promptTokenCount);
  const outputTokens = Number(u.candidatesTokenCount);

  if (!Number.isFinite(inputTokens) && !Number.isFinite(outputTokens)) {
    return null;
  }

  const safeIn = Number.isFinite(inputTokens) && inputTokens >= 0 ? Math.round(inputTokens) : 0;
  const safeOut = Number.isFinite(outputTokens) && outputTokens >= 0 ? Math.round(outputTokens) : 0;
  const cachedInputTokens =
    Number.isFinite(Number(u.cachedContentTokenCount)) && Number(u.cachedContentTokenCount) >= 0
      ? Math.round(Number(u.cachedContentTokenCount))
      : 0;
  const thoughtsTokens =
    Number.isFinite(Number(u.thoughtsTokenCount)) && Number(u.thoughtsTokenCount) >= 0
      ? Math.round(Number(u.thoughtsTokenCount))
      : 0;
  const totalTokens =
    Number.isFinite(Number(u.totalTokenCount)) && Number(u.totalTokenCount) >= 0
      ? Math.round(Number(u.totalTokenCount))
      : safeIn + safeOut + thoughtsTokens;

  return {
    inputTokens: safeIn,
    outputTokens: safeOut,
    cachedInputTokens,
    thoughtsTokens,
    totalTokens,
    source: 'provider',
    estimatedCostUsd: computeIndicativeCostUsd(modelId, safeIn, safeOut, cachedInputTokens),
  };
}

export function buildEstimatedUsage(
  promptText: string,
  outputText: string,
  modelId: string
): TokenUsageBreakdown {
  const inputTokens = estimateTextTokens(promptText);
  const outputTokens = estimateTextTokens(outputText);
  return {
    inputTokens,
    outputTokens,
    cachedInputTokens: 0,
    thoughtsTokens: 0,
    totalTokens: inputTokens + outputTokens,
    source: 'estimated',
    estimatedCostUsd: computeIndicativeCostUsd(modelId, inputTokens, outputTokens),
  };
}

/**
 * Baseline Phase 1 TokenManager implementation.
 * Phase 2 expands optimizeContext() with sliding-window summarization & deduplication.
 */
export class BaselineTokenManager implements TokenManager {
  estimateTextTokens(text: string): number {
    return estimateTextTokens(text);
  }

  parseProviderUsage(rawUsage: unknown, modelId: string): TokenUsageBreakdown {
    return parseGeminiUsageMetadata(rawUsage, modelId) || buildEstimatedUsage('', '', modelId);
  }

  optimizeContext(input: ContextOptimizationInput): ContextOptimizationResult {
    const systemTokens = estimateTextTokens(input.systemInstruction);
    const messages = input.messages
      .filter((m) => String(m.content || '').trim().length > 0)
      .map((m) => ({
        role: m.role === 'assistant' || m.role === 'model' ? ('model' as const) : ('user' as const),
        text: String(m.content).trim(),
      }));

    const historyTokens = messages.reduce((sum, m) => sum + estimateTextTokens(m.text), 0);
    const assembledContext = (input.retrievedChunks || [])
      .map((c) => `[${c.documentTitle}] ${c.content}`)
      .join('\n\n');
    const retrievedContextTokens = estimateTextTokens(assembledContext);
    const toolTokens = estimateTextTokens(input.toolDescriptionsText || '');
    const baselineInputTokens = systemTokens + historyTokens + retrievedContextTokens + toolTokens;

    return {
      systemInstruction: input.systemInstruction,
      messages,
      assembledContext,
      estimatedSavedTokens: 0,
      baselineInputTokens,
      memorySummary: String(input.conversationSummary || ''),
      preservedFacts: [...(input.preservedFacts || [])],
      prunedMessages: [],
      optimizationStats: {
        optimizationEnabled: false,
        complexity: input.complexity || 'standard',
        originalTurns: messages.length,
        keptTurns: messages.length,
        dedupedTurns: 0,
        prunedTurns: 0,
        compressedTurns: 0,
        chunksIn: (input.retrievedChunks || []).length,
        chunksKept: (input.retrievedChunks || []).length,
        chunksDeduped: 0,
        summaryApplied: false,
        summaryUpdateNeeded: false,
        factsPreservedCount: (input.preservedFacts || []).length,
      },
      breakdown: {
        systemTokens,
        historyTokens,
        retrievedContextTokens,
        toolTokens,
        inputTokens: baselineInputTokens,
      },
    };
  }
}
