// supabase/functions/_shared/services/observabilityService.ts
// Unified observability aggregation across LLM usage/retries, Adaptive RAG retrieval telemetry,
// Controlled Agent + External MCP tool executions, and repeatable Phase 7 evaluation runs.

import type { StructuredLogger } from '../core/errors.ts';
import type { FullEvaluationReport } from '../core/evaluation/runner.ts';
import { aggregateTokenAnalytics, type TokenAnalyticsSummary, type TokenLogRow } from './usageLedger.ts';

export interface RetrievalLogRow {
  id?: string;
  created_at?: string;
  roadmap_id?: string | null;
  query_text?: string;
  query_intent?: string;
  strategy_used?: string;
  fallback_triggered?: boolean;
  candidate_count?: number;
  returned_count?: number;
  top_score?: number;
  confidence?: number;
  insufficient_evidence?: boolean;
  latency_ms?: number;
  citations?: unknown[];
}

export interface AgentExecutionLogRow {
  id?: string;
  created_at?: string;
  request_id?: string;
  server_id?: string | null;
  tool_source?: string;
  tool_name?: string;
  qualified_name?: string;
  trust_level?: string;
  status?: string;
  latency_ms?: number;
  args_summary?: string;
  output_summary?: string;
  error_message?: string;
}

export interface EvaluationRunSummaryRow {
  id?: string;
  created_at?: string;
  suite_name?: string;
  dataset_version?: string;
  summary?: Record<string, unknown>;
  rag_comparison?: Record<string, unknown>;
  agent_evaluation?: Record<string, unknown>;
  token_benchmark?: Record<string, unknown>;
}

export interface RetrievalStrategyStat {
  strategy: string;
  count: number;
  sharePercent: number;
  avgConfidence: number;
  avgLatencyMs: number;
}

export interface RetrievalAnalyticsSummary {
  totalQueries: number;
  avgLatencyMs: number;
  avgConfidence: number;
  avgTopScore: number;
  avgReturnedChunks: number;
  fallbackCount: number;
  fallbackRatePercent: number;
  insufficientEvidenceCount: number;
  insufficientEvidenceRatePercent: number;
  citationCoverageRatePercent: number;
  byStrategy: RetrievalStrategyStat[];
  byIntent: Array<{ intent: string; count: number }>;
  recentRetrievals: RetrievalLogRow[];
}

export interface AgentToolAggregatedStat {
  qualifiedName: string;
  toolSource: string;
  trustLevel: string;
  calls: number;
  successCount: number;
  errorCount: number;
  avgLatencyMs: number;
}

export interface AgentObservabilitySummary {
  totalExecutions: number;
  uniqueRequests: number;
  avgToolsPerRequest: number;
  successCount: number;
  errorCount: number;
  timeoutCount: number;
  deniedCount: number;
  confirmationRequiredCount: number;
  successRatePercent: number;
  internalCount: number;
  externalMcpCount: number;
  avgLatencyMs: number;
  externalMcpAvgLatencyMs: number;
  byTool: AgentToolAggregatedStat[];
  recentExecutions: AgentExecutionLogRow[];
}

export interface PlatformObservabilityBundle {
  llmSummary: TokenAnalyticsSummary;
  retrievalSummary: RetrievalAnalyticsSummary;
  agentSummary: AgentObservabilitySummary;
  recentEvaluations: EvaluationRunSummaryRow[];
}

export function aggregateRetrievalAnalytics(
  rows: RetrievalLogRow[] = []
): RetrievalAnalyticsSummary {
  const safeRows = Array.isArray(rows) ? rows : [];
  let latencySum = 0;
  let confidenceSum = 0;
  let topScoreSum = 0;
  let returnedSum = 0;
  let fallbackCount = 0;
  let insufficientCount = 0;
  let sufficientQueryCount = 0;
  let sufficientWithCitationsCount = 0;

  const strategyMap = new Map<
    string,
    { count: number; confidenceSum: number; latencySum: number }
  >();
  const intentMap = new Map<string, number>();

  for (const r of safeRows) {
    const latency = Math.max(0, Number(r.latency_ms) || 0);
    const conf = Math.max(0, Math.min(1, Number(r.confidence) || 0));
    const topScore = Math.max(0, Math.min(1, Number(r.top_score) || 0));
    const returned = Math.max(0, Number(r.returned_count) || 0);
    const isFallback = Boolean(r.fallback_triggered);
    const isInsufficient = Boolean(r.insufficient_evidence);
    const citations = Array.isArray(r.citations) ? r.citations : [];

    latencySum += latency;
    confidenceSum += conf;
    topScoreSum += topScore;
    returnedSum += returned;
    if (isFallback) fallbackCount += 1;
    if (isInsufficient) {
      insufficientCount += 1;
    } else {
      sufficientQueryCount += 1;
      if (citations.length > 0) sufficientWithCitationsCount += 1;
    }

    const strat = String(r.strategy_used || 'hybrid');
    const prevS = strategyMap.get(strat) || { count: 0, confidenceSum: 0, latencySum: 0 };
    prevS.count += 1;
    prevS.confidenceSum += conf;
    prevS.latencySum += latency;
    strategyMap.set(strat, prevS);

    const intent = String(r.query_intent || 'unknown');
    intentMap.set(intent, (intentMap.get(intent) || 0) + 1);
  }

  const totalQueries = safeRows.length;
  const byStrategy: RetrievalStrategyStat[] = [...strategyMap.entries()]
    .map(([strategy, agg]) => ({
      strategy,
      count: agg.count,
      sharePercent: totalQueries > 0 ? Number(((agg.count / totalQueries) * 100).toFixed(1)) : 0,
      avgConfidence: agg.count > 0 ? Number((agg.confidenceSum / agg.count).toFixed(3)) : 0,
      avgLatencyMs: agg.count > 0 ? Math.round(agg.latencySum / agg.count) : 0,
    }))
    .sort((a, b) => b.count - a.count);

  const byIntent = [...intentMap.entries()]
    .map(([intent, count]) => ({ intent, count }))
    .sort((a, b) => b.count - a.count);

  return {
    totalQueries,
    avgLatencyMs: totalQueries > 0 ? Math.round(latencySum / totalQueries) : 0,
    avgConfidence: totalQueries > 0 ? Number((confidenceSum / totalQueries).toFixed(3)) : 0,
    avgTopScore: totalQueries > 0 ? Number((topScoreSum / totalQueries).toFixed(3)) : 0,
    avgReturnedChunks: totalQueries > 0 ? Number((returnedSum / totalQueries).toFixed(1)) : 0,
    fallbackCount,
    fallbackRatePercent:
      totalQueries > 0 ? Number(((fallbackCount / totalQueries) * 100).toFixed(1)) : 0,
    insufficientEvidenceCount: insufficientCount,
    insufficientEvidenceRatePercent:
      totalQueries > 0 ? Number(((insufficientCount / totalQueries) * 100).toFixed(1)) : 0,
    citationCoverageRatePercent:
      sufficientQueryCount > 0
        ? Number(((sufficientWithCitationsCount / sufficientQueryCount) * 100).toFixed(1))
        : 0,
    byStrategy,
    byIntent,
    recentRetrievals: safeRows.slice(0, 20),
  };
}

export function aggregateAgentObservability(
  rows: AgentExecutionLogRow[] = []
): AgentObservabilitySummary {
  const safeRows = Array.isArray(rows) ? rows : [];
  const requestIds = new Set<string>();
  let successCount = 0;
  let errorCount = 0;
  let timeoutCount = 0;
  let deniedCount = 0;
  let confirmationRequiredCount = 0;
  let internalCount = 0;
  let externalMcpCount = 0;
  let latencySum = 0;
  let externalLatencySum = 0;

  const toolMap = new Map<
    string,
    {
      toolSource: string;
      trustLevel: string;
      calls: number;
      successCount: number;
      errorCount: number;
      latencySum: number;
    }
  >();

  for (const r of safeRows) {
    if (r.request_id) requestIds.add(String(r.request_id));
    const status = String(r.status || 'success');
    const source = String(r.tool_source || 'internal');
    const latency = Math.max(0, Number(r.latency_ms) || 0);

    if (status === 'success') successCount += 1;
    else if (status === 'timeout') timeoutCount += 1;
    else if (status === 'denied') deniedCount += 1;
    else if (status === 'confirmation_required') confirmationRequiredCount += 1;
    else errorCount += 1;

    if (source === 'external_mcp') {
      externalMcpCount += 1;
      externalLatencySum += latency;
    } else {
      internalCount += 1;
    }
    latencySum += latency;

    const qName = String(r.qualified_name || r.tool_name || 'unknown_tool');
    const prev = toolMap.get(qName) || {
      toolSource: source,
      trustLevel: String(r.trust_level || 'internal_read'),
      calls: 0,
      successCount: 0,
      errorCount: 0,
      latencySum: 0,
    };
    prev.calls += 1;
    if (status === 'success') prev.successCount += 1;
    if (status === 'error' || status === 'timeout') prev.errorCount += 1;
    prev.latencySum += latency;
    toolMap.set(qName, prev);
  }

  const totalExecutions = safeRows.length;
  const uniqueRequests = requestIds.size;
  const avgToolsPerRequest =
    uniqueRequests > 0 ? Number((totalExecutions / uniqueRequests).toFixed(2)) : 0;

  // Exclude pending confirmations from denominator when computing execution reliability
  const terminalExecutions = successCount + errorCount + timeoutCount;
  const successRatePercent =
    terminalExecutions > 0 ? Number(((successCount / terminalExecutions) * 100).toFixed(1)) : 0;

  const byTool: AgentToolAggregatedStat[] = [...toolMap.entries()]
    .map(([qualifiedName, agg]) => ({
      qualifiedName,
      toolSource: agg.toolSource,
      trustLevel: agg.trustLevel,
      calls: agg.calls,
      successCount: agg.successCount,
      errorCount: agg.errorCount,
      avgLatencyMs: agg.calls > 0 ? Math.round(agg.latencySum / agg.calls) : 0,
    }))
    .sort((a, b) => b.calls - a.calls);

  return {
    totalExecutions,
    uniqueRequests,
    avgToolsPerRequest,
    successCount,
    errorCount,
    timeoutCount,
    deniedCount,
    confirmationRequiredCount,
    successRatePercent,
    internalCount,
    externalMcpCount,
    avgLatencyMs: totalExecutions > 0 ? Math.round(latencySum / totalExecutions) : 0,
    externalMcpAvgLatencyMs:
      externalMcpCount > 0 ? Math.round(externalLatencySum / externalMcpCount) : 0,
    byTool,
    recentExecutions: safeRows.slice(0, 25),
  };
}

export function buildPlatformObservabilityBundle(params: {
  tokenRows?: TokenLogRow[];
  retrievalRows?: RetrievalLogRow[];
  agentRows?: AgentExecutionLogRow[];
  evaluationRows?: EvaluationRunSummaryRow[];
}): PlatformObservabilityBundle {
  return {
    llmSummary: aggregateTokenAnalytics(params.tokenRows || []),
    retrievalSummary: aggregateRetrievalAnalytics(params.retrievalRows || []),
    agentSummary: aggregateAgentObservability(params.agentRows || []),
    recentEvaluations: Array.isArray(params.evaluationRows) ? params.evaluationRows.slice(0, 10) : [],
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type DbClientLike = { from: (table: string) => any };

export async function persistEvaluationRun(
  db: DbClientLike | null | undefined,
  userId: string,
  report: FullEvaluationReport,
  logger?: StructuredLogger
): Promise<boolean> {
  if (!db || !userId) return false;
  try {
    const { error } = await db.from('evaluation_runs').insert({
      user_id: userId,
      suite_name: report.suiteName,
      dataset_version: report.datasetVersion,
      summary: {
        generatedAt: report.generatedAt,
        overallPassed: report.overallPassed,
        ragMeanRecallAt3: report.ragComparison.adaptive.meanRecallAt3,
        ragRecallDelta: report.ragComparison.deltas.recallAt3Delta,
        agentPassRatePercent: report.agentEvaluation.passRatePercent,
        tokenSavingsPercent: report.tokenBenchmark.overallSavingsPercent,
      },
      rag_comparison: report.ragComparison,
      agent_evaluation: report.agentEvaluation,
      token_benchmark: report.tokenBenchmark,
    });
    if (error) {
      logger?.warn('evaluation_run_persist_notice', { reason: error.message });
      return false;
    }
    return true;
  } catch (err) {
    logger?.warn('evaluation_run_persist_exception', {
      reason: err instanceof Error ? err.message : String(err),
    });
    return false;
  }
}
