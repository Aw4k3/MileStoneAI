import { describe, expect, it } from 'vitest';
import { runTokenOptimizationBenchmarkSuite } from '../../supabase/functions/_shared/core/benchmark.ts';

describe('Reproducible Token Optimization Benchmark Suite', () => {
  it('measures positive token reduction while preserving 100% required constraints and quality', () => {
    const report = runTokenOptimizationBenchmarkSuite();

    expect(report.cases).toHaveLength(4);
    expect(report.totalBaselineTokens).toBeGreaterThan(report.totalOptimizedTokens);
    expect(report.totalTokensSaved).toBeGreaterThan(0);
    expect(report.overallSavingsPercent).toBeGreaterThan(20);
    expect(report.averageFactRetentionRate).toBe(100);
    expect(report.allQualityChecksPassed).toBe(true);

    for (const c of report.cases) {
      expect(c.baselineInputTokens).toBeGreaterThanOrEqual(c.optimizedInputTokens);
      expect(c.qualityPassed).toBe(true);
    }
  });
});
