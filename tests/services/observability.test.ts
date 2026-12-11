import { describe, expect, it } from 'vitest';
import {
  aggregateAgentObservability,
  aggregateRetrievalAnalytics,
  buildPlatformObservabilityBundle,
} from '../../supabase/functions/_shared/services/observabilityService.ts';
import {
  aggregateTokenAnalytics,
  recordTokenUsage,
} from '../../supabase/functions/_shared/services/usageLedger.ts';

describe('Phase 7 Observability Aggregation & Resilient Persistence', () => {
  it('aggregates LLM tokens, retries, errors, tool tokens, and fallback metadata cleanly', () => {
    const summary = aggregateTokenAnalytics([
      {
        action: 'mentor_chat',
        model_used: 'gemini-3.5-flash',
        usage_source: 'provider',
        input_tokens: 400,
        output_tokens: 150,
        cached_input_tokens: 120,
        total_tokens: 550,
        tool_tokens: 80,
        baseline_input_tokens: 700,
        tokens_saved: 300,
        estimated_cost_usd: 0.0001,
        latency_ms: 420,
        status: 'success',
        retry_count: 1,
      },
      {
        action: 'blueprint_compile',
        model_used: 'gemini-3.1-pro-preview',
        usage_source: 'estimated',
        input_tokens: 900,
        output_tokens: 0,
        cached_input_tokens: 0,
        total_tokens: 900,
        baseline_input_tokens: 900,
        tokens_saved: 0,
        estimated_cost_usd: 0.001,
        latency_ms: 1100,
        optimization_metadata: { status: 'error', retryCount: 2 },
      },
    ]);

    expect(summary.totalRequests).toBe(2);
    expect(summary.totalTokens).toBe(1450);
    expect(summary.totalToolTokens).toBe(80);
    expect(summary.totalRetries).toBe(3);
    expect(summary.totalErrors).toBe(1);
    expect(summary.errorRatePercent).toBe(50);
    expect(summary.byModel[0].errorCount + summary.byModel[1].errorCount).toBe(1);
    expect(summary.byModel[0].retryCount + summary.byModel[1].retryCount).toBe(3);
  });

  it('gracefully retries insert without new columns if remote token_usage_logs lacks migration', async () => {
    const inserts: Array<Record<string, unknown>> = [];
    const mockDb = {
      from: () => ({
        insert: async (row: Record<string, unknown>) => {
          inserts.push(row);
          if ('status' in row) {
            return { error: { code: '42703', message: 'column "status" of relation does not exist' } };
          }
          return { error: null };
        },
      }),
    };

    const ok = await recordTokenUsage(mockDb, {
      userId: 'user-1',
      requestId: 'req-1',
      action: 'mentor_chat',
      modelUsed: 'gemini-3.5-flash',
      status: 'partial',
      retryCount: 1,
      errorMessage: 'stream interrupted',
      usage: {
        inputTokens: 100,
        outputTokens: 20,
        cachedInputTokens: 0,
        thoughtsTokens: 0,
        totalTokens: 120,
        source: 'estimated',
        estimatedCostUsd: 0,
      },
    });

    expect(ok).toBe(true);
    expect(inserts).toHaveLength(2);
    expect('status' in inserts[0]).toBe(true);
    expect('status' in inserts[1]).toBe(false);
    expect((inserts[1].optimization_metadata as Record<string, unknown>).retryCount).toBe(1);
  });

  it('aggregates retrieval strategy shares, confidence, fallback %, and agent/MCP health', () => {
    const retrieval = aggregateRetrievalAnalytics([
      {
        strategy_used: 'graph',
        query_intent: 'relational',
        fallback_triggered: false,
        returned_count: 3,
        top_score: 0.91,
        confidence: 0.88,
        insufficient_evidence: false,
        latency_ms: 45,
        citations: [{ index: 1 }],
      },
      {
        strategy_used: 'hybrid',
        query_intent: 'ambiguous',
        fallback_triggered: true,
        returned_count: 2,
        top_score: 0.62,
        confidence: 0.54,
        insufficient_evidence: false,
        latency_ms: 75,
        citations: [],
      },
      {
        strategy_used: 'hybrid',
        query_intent: 'factual',
        fallback_triggered: true,
        returned_count: 0,
        top_score: 0.1,
        confidence: 0.08,
        insufficient_evidence: true,
        latency_ms: 60,
        citations: [],
      },
    ]);

    expect(retrieval.totalQueries).toBe(3);
    expect(retrieval.fallbackCount).toBe(2);
    expect(retrieval.fallbackRatePercent).toBe(66.7);
    expect(retrieval.insufficientEvidenceCount).toBe(1);
    expect(retrieval.citationCoverageRatePercent).toBe(50);
    expect(retrieval.byStrategy[0].strategy).toBe('hybrid');

    const agent = aggregateAgentObservability([
      {
        request_id: 'r1',
        tool_source: 'internal',
        qualified_name: 'analyze_study_pacing',
        trust_level: 'internal_compute',
        status: 'success',
        latency_ms: 10,
      },
      {
        request_id: 'r1',
        tool_source: 'external_mcp',
        qualified_name: 'mcp__gh__create_issue',
        trust_level: 'external_mcp_mutating',
        status: 'confirmation_required',
        latency_ms: 0,
      },
      {
        request_id: 'r2',
        tool_source: 'external_mcp',
        qualified_name: 'mcp__gh__search',
        trust_level: 'external_mcp_read',
        status: 'timeout',
        latency_ms: 5000,
      },
    ]);

    expect(agent.totalExecutions).toBe(3);
    expect(agent.uniqueRequests).toBe(2);
    expect(agent.avgToolsPerRequest).toBe(1.5);
    expect(agent.externalMcpCount).toBe(2);
    expect(agent.confirmationRequiredCount).toBe(1);
    expect(agent.timeoutCount).toBe(1);
    expect(agent.successRatePercent).toBe(50);
    expect(agent.externalMcpAvgLatencyMs).toBe(2500);

    const bundle = buildPlatformObservabilityBundle({
      tokenRows: [],
      retrievalRows: [],
      agentRows: [],
      evaluationRows: [],
    });
    expect(bundle.llmSummary.totalRequests).toBe(0);
    expect(bundle.retrievalSummary.totalQueries).toBe(0);
    expect(bundle.agentSummary.totalExecutions).toBe(0);
  });
});
