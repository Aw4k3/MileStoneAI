// supabase/functions/_shared/services/usageLedger.ts
// Token ledger persistence, rolling conversation memory store, and analytics aggregation.

import type { StructuredLogger } from '../core/errors.ts';
import { estimateTextTokens } from '../core/tokenEstimator.ts';
import type { TokenUsageBreakdown } from '../core/types.ts';

export interface UsageLogInsertInput {
  userId: string;
  roadmapId?: string | null;
  requestId: string;
  action: string;
  modelUsed: string;
  provider?: string;
  usage: TokenUsageBreakdown;
  latencyMs?: number;
  status?: 'success' | 'error' | 'partial';
  retryCount?: number;
  errorMessage?: string;
  optimizationMetadata?: Record<string, unknown>;
}

export interface ConversationMemoryRecord {
  summaryText: string;
  preservedFacts: string[];
  summarizedMessageCount: number;
  tokenCount: number;
  lastMessageId?: string | null;
}

export interface TokenLogRow {
  id?: string;
  created_at?: string;
  roadmap_id?: string | null;
  request_id?: string;
  action: string;
  model_used: string;
  provider?: string;
  usage_source: 'provider' | 'estimated';
  input_tokens: number;
  output_tokens: number;
  cached_input_tokens: number;
  thoughts_tokens?: number;
  total_tokens: number;
  system_tokens?: number;
  history_tokens?: number;
  retrieved_context_tokens?: number;
  tool_tokens?: number;
  baseline_input_tokens: number;
  tokens_saved: number;
  estimated_cost_usd: number;
  latency_ms?: number;
  status?: 'success' | 'error' | 'partial';
  retry_count?: number;
  error_message?: string;
  optimization_metadata?: Record<string, unknown>;
}

export interface AggregatedModelStats {
  model: string;
  requests: number;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  totalTokens: number;
  tokensSaved: number;
  estimatedCostUsd: number;
  avgLatencyMs: number;
  errorCount: number;
  retryCount: number;
}

export interface AggregatedActionStats {
  action: string;
  requests: number;
  totalTokens: number;
  tokensSaved: number;
  avgInputTokens: number;
}

export interface TokenAnalyticsSummary {
  totalRequests: number;
  totalTokens: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  totalCachedTokens: number;
  totalThoughtsTokens: number;
  avgTokensPerRequest: number;
  avgContextSize: number;
  totalBaselineInputTokens: number;
  totalTokensSaved: number;
  overallSavingsPercent: number;
  totalEstimatedCostUsd: number;
  totalToolTokens: number;
  totalErrors: number;
  totalRetries: number;
  errorRatePercent: number;
  providerReportedCount: number;
  estimatedCount: number;
  byModel: AggregatedModelStats[];
  byAction: AggregatedActionStats[];
  recentRequests: TokenLogRow[];
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function buildUsageLogRow(entry: UsageLogInsertInput): Record<string, unknown> {
  const safeRoadmapId =
    entry.roadmapId && UUID_RE.test(String(entry.roadmapId)) ? String(entry.roadmapId) : null;

  const safeRetryCount = Math.max(0, Math.round(Number(entry.retryCount) || 0));
  const safeStatus = entry.status === 'error' || entry.status === 'partial' ? entry.status : 'success';
  const safeErr = String(entry.errorMessage || '').slice(0, 300);

  return {
    user_id: entry.userId,
    roadmap_id: safeRoadmapId,
    request_id: entry.requestId,
    action: entry.action,
    model_used: entry.modelUsed,
    provider: entry.provider || 'google_gemini',
    usage_source: entry.usage.source,
    input_tokens: Math.max(0, Math.round(entry.usage.inputTokens || 0)),
    output_tokens: Math.max(0, Math.round(entry.usage.outputTokens || 0)),
    cached_input_tokens: Math.max(0, Math.round(entry.usage.cachedInputTokens || 0)),
    thoughts_tokens: Math.max(0, Math.round(entry.usage.thoughtsTokens || 0)),
    total_tokens: Math.max(0, Math.round(entry.usage.totalTokens || 0)),
    system_tokens: Math.max(0, Math.round(entry.usage.systemTokens || 0)),
    history_tokens: Math.max(0, Math.round(entry.usage.historyTokens || 0)),
    retrieved_context_tokens: Math.max(0, Math.round(entry.usage.retrievedContextTokens || 0)),
    tool_tokens: Math.max(0, Math.round(entry.usage.toolTokens || 0)),
    baseline_input_tokens: Math.max(0, Math.round(entry.usage.baselineInputTokens || 0)),
    tokens_saved: Math.max(0, Math.round(entry.usage.estimatedSavedTokens || 0)),
    estimated_cost_usd: Number(entry.usage.estimatedCostUsd || 0),
    latency_ms: Math.max(0, Math.round(entry.latencyMs || 0)),
    status: safeStatus,
    retry_count: safeRetryCount,
    error_message: safeErr,
    optimization_metadata: {
      ...entry.optimizationMetadata,
      ...(safeRetryCount > 0 ? { retryCount: safeRetryCount } : {}),
      ...(safeStatus !== 'success' ? { status: safeStatus } : {}),
    },
  };
}

// Generic minimal DB adapter interface matching @supabase/supabase-js query builder
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type DbClientLike = { from: (table: string) => any };

export async function recordTokenUsage(
  db: DbClientLike | null | undefined,
  entry: UsageLogInsertInput,
  logger?: StructuredLogger
): Promise<boolean> {
  if (!db || !entry.userId) return false;
  try {
    const row = buildUsageLogRow(entry);
    const { error } = await db.from('token_usage_logs').insert(row);
    if (error) {
      // Backwards-compatible fallback if Phase 7 migration columns are not yet applied on remote DB
      if (String(error.message || '').includes('does not exist') || error.code === '42703') {
        const legacyRow = { ...row };
        delete legacyRow.status;
        delete legacyRow.retry_count;
        delete legacyRow.error_message;
        const retryRes = await db.from('token_usage_logs').insert(legacyRow);
        if (!retryRes?.error) return true;
      }
      logger?.warn('token_usage_insert_notice', { action: entry.action, reason: error.message });
      return false;
    }
    return true;
  } catch (err) {
    logger?.warn('token_usage_insert_exception', {
      action: entry.action,
      reason: err instanceof Error ? err.message : String(err),
    });
    return false;
  }
}

export async function loadConversationMemory(
  db: DbClientLike | null | undefined,
  userId: string,
  roadmapId?: string | null,
  logger?: StructuredLogger
): Promise<ConversationMemoryRecord | null> {
  if (!db || !userId || !roadmapId || !UUID_RE.test(String(roadmapId))) {
    return null;
  }
  try {
    const { data, error } = await db
      .from('conversation_memory')
      .select('summary_text, preserved_facts, summarized_message_count, token_count, last_message_id')
      .eq('user_id', userId)
      .eq('roadmap_id', roadmapId)
      .maybeSingle();

    if (error || !data) {
      return null;
    }

    return {
      summaryText: String(data.summary_text || ''),
      preservedFacts: Array.isArray(data.preserved_facts)
        ? data.preserved_facts.map((f: unknown) => String(f || '').trim()).filter(Boolean)
        : [],
      summarizedMessageCount: Number(data.summarized_message_count) || 0,
      tokenCount: Number(data.token_count) || estimateTextTokens(String(data.summary_text || '')),
      lastMessageId: data.last_message_id ? String(data.last_message_id) : null,
    };
  } catch (err) {
    logger?.warn('conversation_memory_load_notice', {
      reason: err instanceof Error ? err.message : String(err),
    });
    return null;
  }
}

export async function upsertConversationMemory(
  db: DbClientLike | null | undefined,
  params: {
    userId: string;
    roadmapId?: string | null;
    summaryText: string;
    preservedFacts: string[];
    summarizedMessageCount: number;
    lastMessageId?: string | null;
  },
  logger?: StructuredLogger
): Promise<boolean> {
  if (!db || !params.userId || !params.roadmapId || !UUID_RE.test(String(params.roadmapId))) {
    return false;
  }
  try {
    const cleanSummary = String(params.summaryText || '').trim();
    const { error } = await db.from('conversation_memory').upsert(
      {
        user_id: params.userId,
        roadmap_id: params.roadmapId,
        summary_text: cleanSummary,
        preserved_facts: params.preservedFacts.slice(0, 12),
        summarized_message_count: Math.max(0, Math.round(params.summarizedMessageCount || 0)),
        token_count: estimateTextTokens(cleanSummary),
        last_message_id: params.lastMessageId || null,
      },
      { onConflict: 'user_id,roadmap_id' }
    );
    if (error) {
      logger?.warn('conversation_memory_upsert_notice', { reason: error.message });
      return false;
    }
    return true;
  } catch (err) {
    logger?.warn('conversation_memory_upsert_exception', {
      reason: err instanceof Error ? err.message : String(err),
    });
    return false;
  }
}

export async function loadUserOptimizationPrefs(
  db: DbClientLike | null | undefined,
  userId?: string
): Promise<{ routingMode: 'auto' | 'eco' | 'balanced' | 'pro'; optimizationEnabled: boolean }> {
  const defaults = { routingMode: 'auto' as const, optimizationEnabled: true };
  if (!db || !userId) return defaults;
  try {
    const { data, error } = await db
      .from('user_settings')
      .select('routing_mode, token_optimization_enabled')
      .eq('user_id', userId)
      .maybeSingle();

    if (error || !data) return defaults;
    const rawMode = String(data.routing_mode || 'auto').toLowerCase();
    const routingMode =
      rawMode === 'eco' || rawMode === 'balanced' || rawMode === 'pro' || rawMode === 'auto'
        ? rawMode
        : 'auto';
    return {
      routingMode,
      optimizationEnabled: data.token_optimization_enabled !== false,
    };
  } catch {
    return defaults;
  }
}

export function aggregateTokenAnalytics(rows: TokenLogRow[] = []): TokenAnalyticsSummary {
  const safeRows = Array.isArray(rows) ? rows : [];
  let totalTokens = 0;
  let totalInputTokens = 0;
  let totalOutputTokens = 0;
  let totalCachedTokens = 0;
  let totalThoughtsTokens = 0;
  let totalBaselineInputTokens = 0;
  let totalTokensSaved = 0;
  let totalEstimatedCostUsd = 0;
  let totalToolTokens = 0;
  let totalErrors = 0;
  let totalRetries = 0;
  let totalContextSizeSum = 0;
  let providerReportedCount = 0;
  let estimatedCount = 0;

  const modelMap = new Map<
    string,
    {
      requests: number;
      inputTokens: number;
      outputTokens: number;
      cachedTokens: number;
      totalTokens: number;
      tokensSaved: number;
      estimatedCostUsd: number;
      latencySum: number;
      errorCount: number;
      retryCount: number;
    }
  >();

  const actionMap = new Map<
    string,
    {
      requests: number;
      totalTokens: number;
      tokensSaved: number;
      inputTokensSum: number;
    }
  >();

  for (const row of safeRows) {
    const inputT = Math.max(0, Number(row.input_tokens) || 0);
    const outputT = Math.max(0, Number(row.output_tokens) || 0);
    const cachedT = Math.max(0, Number(row.cached_input_tokens) || 0);
    const thoughtsT = Math.max(0, Number(row.thoughts_tokens) || 0);
    const totalT = Math.max(inputT + outputT, Number(row.total_tokens) || 0);
    const baselineIn = Math.max(inputT, Number(row.baseline_input_tokens) || 0);
    const savedT = Math.max(0, Number(row.tokens_saved) || 0);
    const costUsd = Math.max(0, Number(row.estimated_cost_usd) || 0);
    const latency = Math.max(0, Number(row.latency_ms) || 0);
    const sysT = Math.max(0, Number(row.system_tokens) || 0);
    const histT = Math.max(0, Number(row.history_tokens) || 0);
    const retT = Math.max(0, Number(row.retrieved_context_tokens) || 0);
    const toolT = Math.max(0, Number(row.tool_tokens) || 0);
    const rowStatus = String(
      row.status || (row.optimization_metadata as Record<string, unknown> | undefined)?.status || 'success'
    );
    const rowRetries = Math.max(
      0,
      Number(row.retry_count ?? (row.optimization_metadata as Record<string, unknown> | undefined)?.retryCount) || 0
    );
    const isErr = rowStatus === 'error' ? 1 : 0;

    totalTokens += totalT;
    totalInputTokens += inputT;
    totalOutputTokens += outputT;
    totalCachedTokens += cachedT;
    totalThoughtsTokens += thoughtsT;
    totalBaselineInputTokens += baselineIn;
    totalTokensSaved += savedT;
    totalEstimatedCostUsd += costUsd;
    totalToolTokens += toolT;
    totalErrors += isErr;
    totalRetries += rowRetries;
    totalContextSizeSum += sysT + histT + retT > 0 ? sysT + histT + retT : inputT;

    if (row.usage_source === 'provider') {
      providerReportedCount += 1;
    } else {
      estimatedCount += 1;
    }

    const modelKey = row.model_used || 'unknown';
    const prevModel = modelMap.get(modelKey) || {
      requests: 0,
      inputTokens: 0,
      outputTokens: 0,
      cachedTokens: 0,
      totalTokens: 0,
      tokensSaved: 0,
      estimatedCostUsd: 0,
      latencySum: 0,
      errorCount: 0,
      retryCount: 0,
    };
    prevModel.requests += 1;
    prevModel.inputTokens += inputT;
    prevModel.outputTokens += outputT;
    prevModel.cachedTokens += cachedT;
    prevModel.totalTokens += totalT;
    prevModel.tokensSaved += savedT;
    prevModel.estimatedCostUsd += costUsd;
    prevModel.latencySum += latency;
    prevModel.errorCount += isErr;
    prevModel.retryCount += rowRetries;
    modelMap.set(modelKey, prevModel);

    const actionKey = row.action || 'unknown';
    const prevAction = actionMap.get(actionKey) || {
      requests: 0,
      totalTokens: 0,
      tokensSaved: 0,
      inputTokensSum: 0,
    };
    prevAction.requests += 1;
    prevAction.totalTokens += totalT;
    prevAction.tokensSaved += savedT;
    prevAction.inputTokensSum += inputT;
    actionMap.set(actionKey, prevAction);
  }

  const totalRequests = safeRows.length;
  const avgTokensPerRequest = totalRequests > 0 ? Math.round(totalTokens / totalRequests) : 0;
  const avgContextSize = totalRequests > 0 ? Math.round(totalContextSizeSum / totalRequests) : 0;
  const overallSavingsPercent =
    totalBaselineInputTokens > 0
      ? Number(((totalTokensSaved / totalBaselineInputTokens) * 100).toFixed(1))
      : 0;

  const byModel: AggregatedModelStats[] = [...modelMap.entries()]
    .map(([model, agg]) => ({
      model,
      requests: agg.requests,
      inputTokens: agg.inputTokens,
      outputTokens: agg.outputTokens,
      cachedTokens: agg.cachedTokens,
      totalTokens: agg.totalTokens,
      tokensSaved: agg.tokensSaved,
      estimatedCostUsd: Number(agg.estimatedCostUsd.toFixed(8)),
      avgLatencyMs: agg.requests > 0 ? Math.round(agg.latencySum / agg.requests) : 0,
      errorCount: agg.errorCount,
      retryCount: agg.retryCount,
    }))
    .sort((a, b) => b.totalTokens - a.totalTokens);

  const byAction: AggregatedActionStats[] = [...actionMap.entries()]
    .map(([action, agg]) => ({
      action,
      requests: agg.requests,
      totalTokens: agg.totalTokens,
      tokensSaved: agg.tokensSaved,
      avgInputTokens: agg.requests > 0 ? Math.round(agg.inputTokensSum / agg.requests) : 0,
    }))
    .sort((a, b) => b.totalTokens - a.totalTokens);

  return {
    totalRequests,
    totalTokens,
    totalInputTokens,
    totalOutputTokens,
    totalCachedTokens,
    totalThoughtsTokens,
    avgTokensPerRequest,
    avgContextSize,
    totalBaselineInputTokens,
    totalTokensSaved,
    overallSavingsPercent,
    totalEstimatedCostUsd: Number(totalEstimatedCostUsd.toFixed(8)),
    totalToolTokens,
    totalErrors,
    totalRetries,
    errorRatePercent:
      totalRequests > 0 ? Number(((totalErrors / totalRequests) * 100).toFixed(1)) : 0,
    providerReportedCount,
    estimatedCount,
    byModel,
    byAction,
    recentRequests: safeRows.slice(0, 25),
  };
}
