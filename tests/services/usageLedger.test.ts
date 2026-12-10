import { describe, expect, it } from 'vitest';
import {
  aggregateTokenAnalytics,
  buildUsageLogRow,
  loadConversationMemory,
  loadUserOptimizationPrefs,
  recordTokenUsage,
  upsertConversationMemory,
} from '../../supabase/functions/_shared/services/usageLedger.ts';

describe('Usage Ledger & Conversation Memory Persistence', () => {
  it('aggregates model, action, source split, and savings metrics accurately', () => {
    const summary = aggregateTokenAnalytics([
      {
        action: 'mentor_chat',
        model_used: 'gemini-3-flash-preview',
        usage_source: 'provider',
        input_tokens: 400,
        output_tokens: 180,
        cached_input_tokens: 120,
        thoughts_tokens: 20,
        total_tokens: 600,
        system_tokens: 150,
        history_tokens: 250,
        baseline_input_tokens: 700,
        tokens_saved: 300,
        estimated_cost_usd: 0.000103,
        latency_ms: 420,
      },
      {
        action: 'title_generation',
        model_used: 'gemini-3.5-flash-lite',
        usage_source: 'estimated',
        input_tokens: 50,
        output_tokens: 20,
        cached_input_tokens: 0,
        total_tokens: 70,
        system_tokens: 20,
        history_tokens: 30,
        baseline_input_tokens: 110,
        tokens_saved: 60,
        estimated_cost_usd: 0.0000065,
        latency_ms: 180,
      },
    ]);

    expect(summary.totalRequests).toBe(2);
    expect(summary.totalTokens).toBe(670);
    expect(summary.totalInputTokens).toBe(450);
    expect(summary.totalOutputTokens).toBe(200);
    expect(summary.totalCachedTokens).toBe(120);
    expect(summary.totalTokensSaved).toBe(360);
    expect(summary.totalBaselineInputTokens).toBe(810);
    expect(summary.overallSavingsPercent).toBe(44.4);
    expect(summary.providerReportedCount).toBe(1);
    expect(summary.estimatedCount).toBe(1);
    expect(summary.byModel).toHaveLength(2);
    expect(summary.byAction).toHaveLength(2);
  });

  it('builds safe DB rows and interacts cleanly with Supabase-style adapter', async () => {
    const inserted: Record<string, unknown>[] = [];
    const upserted: Record<string, unknown>[] = [];

    const mockDb = {
      from: (table: string) => ({
        insert: async (row: Record<string, unknown>) => {
          if (table === 'token_usage_logs') inserted.push(row);
          return { error: null };
        },
        upsert: async (row: Record<string, unknown>) => {
          if (table === 'conversation_memory') upserted.push(row);
          return { error: null };
        },
        select: () => ({
          eq: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: {
                  summary_text: 'Learner works in Rust on Windows.',
                  preserved_facts: ['target=Windows', 'stack=Rust'],
                  summarized_message_count: 4,
                  token_count: 9,
                  last_message_id: null,
                },
                error: null,
              }),
            }),
            maybeSingle: async () => ({
              data: { routing_mode: 'eco', token_optimization_enabled: true },
              error: null,
            }),
          }),
        }),
      }),
    };

    const row = buildUsageLogRow({
      userId: 'user-1',
      roadmapId: 'not-a-uuid',
      requestId: 'req-1',
      action: 'mentor_chat',
      modelUsed: 'gemini-3-flash-preview',
      usage: {
        inputTokens: 100,
        outputTokens: 50,
        cachedInputTokens: 25,
        thoughtsTokens: 0,
        totalTokens: 150,
        source: 'provider',
        baselineInputTokens: 180,
        estimatedSavedTokens: 80,
        estimatedCostUsd: 0.00003,
      },
    });
    expect(row.roadmap_id).toBeNull();

    const okInsert = await recordTokenUsage(mockDb, {
      userId: 'user-1',
      roadmapId: '11111111-1111-4111-8111-111111111111',
      requestId: 'req-2',
      action: 'mentor_chat',
      modelUsed: 'gemini-3-flash-preview',
      usage: {
        inputTokens: 100,
        outputTokens: 50,
        cachedInputTokens: 0,
        thoughtsTokens: 0,
        totalTokens: 150,
        source: 'provider',
        estimatedCostUsd: 0.00003,
      },
    });
    expect(okInsert).toBe(true);
    expect(inserted).toHaveLength(1);

    const mem = await loadConversationMemory(
      mockDb,
      'user-1',
      '11111111-1111-4111-8111-111111111111'
    );
    expect(mem?.summaryText).toContain('Rust on Windows');
    expect(mem?.preservedFacts).toHaveLength(2);

    const okUpsert = await upsertConversationMemory(mockDb, {
      userId: 'user-1',
      roadmapId: '11111111-1111-4111-8111-111111111111',
      summaryText: 'Updated summary',
      preservedFacts: ['stack=Rust'],
      summarizedMessageCount: 6,
    });
    expect(okUpsert).toBe(true);
    expect(upserted).toHaveLength(1);

    const prefs = await loadUserOptimizationPrefs(mockDb, 'user-1');
    expect(prefs.routingMode).toBe('eco');
    expect(prefs.optimizationEnabled).toBe(true);
  });
});
