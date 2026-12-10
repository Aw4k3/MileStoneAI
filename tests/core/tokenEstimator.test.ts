import { describe, expect, it } from 'vitest';
import {
  BaselineTokenManager,
  buildEstimatedUsage,
  estimateTextTokens,
  parseGeminiUsageMetadata,
} from '../../supabase/functions/_shared/core/tokenEstimator.ts';

describe('TokenEstimator & Provider Usage Parsing', () => {
  it('distinguishes provider-reported usage from local estimates', () => {
    const providerUsage = parseGeminiUsageMetadata(
      {
        promptTokenCount: 1200,
        candidatesTokenCount: 450,
        cachedContentTokenCount: 200,
        thoughtsTokenCount: 50,
        totalTokenCount: 1700,
      },
      'gemini-3.5-flash'
    );

    expect(providerUsage).not.toBeNull();
    expect(providerUsage?.source).toBe('provider');
    expect(providerUsage?.inputTokens).toBe(1200);
    expect(providerUsage?.outputTokens).toBe(450);
    expect(providerUsage?.cachedInputTokens).toBe(200);
    expect(providerUsage?.totalTokens).toBe(1700);

    const est = buildEstimatedUsage('hello world', 'response here', 'gemini-3.5-flash');
    expect(est.source).toBe('estimated');
    expect(est.totalTokens).toBe(estimateTextTokens('hello world') + estimateTextTokens('response here'));
  });

  it('computes baseline context token breakdown accurately', () => {
    const manager = new BaselineTokenManager();
    const optimized = manager.optimizeContext({
      systemInstruction: 'You are a tutor.',
      messages: [
        { role: 'user', content: 'Explain Raft consensus' },
        { role: 'assistant', content: 'Raft separates leader election and log replication.' },
      ],
    });

    expect(optimized.messages).toHaveLength(2);
    expect(optimized.messages[1].role).toBe('model');
    expect(optimized.breakdown.inputTokens).toBe(
      optimized.breakdown.systemTokens! + optimized.breakdown.historyTokens!
    );
  });
});
