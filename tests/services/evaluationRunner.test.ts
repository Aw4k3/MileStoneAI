import { describe, expect, it } from 'vitest';
import { runFullEvaluationSuite } from '../../supabase/functions/_shared/core/evaluation/runner.ts';

describe('Phase 7 Full Repeatable Evaluation Suite (Offline Deterministic)', () => {
  it('runs Baseline vs Adaptive Hybrid+GraphRAG, Agent Trust Gates, and Token Optimization with genuine metrics', async () => {
    const report = await runFullEvaluationSuite();

    expect(report.datasetVersion).toBe('1.0.0');
    expect(report.ragComparison.queryCount).toBe(7);
    expect(report.ragComparison.answerableQueryCount).toBe(6);
    expect(report.ragComparison.insufficientQueryCount).toBe(1);

    // Adaptive Hybrid + GraphRAG outperforms or ties naive fixed-vector baseline across IR metrics
    expect(report.ragComparison.adaptive.meanRecallAt3).toBeGreaterThanOrEqual(
      report.ragComparison.baseline.meanRecallAt3
    );
    expect(report.ragComparison.adaptive.meanMrr).toBeGreaterThanOrEqual(
      report.ragComparison.baseline.meanMrr
    );
    expect(report.ragComparison.adaptive.meanNdcgAt3).toBeGreaterThanOrEqual(
      report.ragComparison.baseline.meanNdcgAt3
    );
    expect(report.ragComparison.adaptive.meanRecallAt3).toBeGreaterThanOrEqual(0.8);
    expect(report.ragComparison.adaptive.abstentionAccuracy).toBe(100);
    expect(report.ragComparison.adaptive.graphHopHitRate).toBe(100);

    const exactCase = report.ragComparison.cases.find((c) => c.id === 'eval_exact_symbol_err');
    expect(exactCase?.adaptive.strategyUsed).toBe('lexical');
    expect(exactCase?.adaptive.faithfulnessPassed).toBe(true);

    const graphCase = report.ragComparison.cases.find((c) => c.id === 'eval_graph_multihop_security');
    expect(graphCase?.adaptive.strategyUsed).toBe('graph');
    expect(graphCase?.adaptive.graphPathsCount).toBeGreaterThanOrEqual(1);
    expect(graphCase?.adaptive.recallAt3).toBe(1);

    const abstentionCase = report.ragComparison.cases.find((c) => c.id === 'eval_insufficient_mars');
    expect(abstentionCase?.adaptive.insufficientEvidence).toBe(true);
    expect(abstentionCase?.adaptive.noHallucinatedCitations).toBe(true);
    expect(abstentionCase?.adaptive.abstentionPassed).toBe(true);

    expect(report.agentEvaluation.totalCases).toBe(4);
    expect(report.agentEvaluation.passedCases).toBe(4);
    expect(report.agentEvaluation.passRatePercent).toBe(100);

    expect(report.tokenBenchmark.allQualityChecksPassed).toBe(true);
    expect(report.overallPassed).toBe(true);
  });
});
