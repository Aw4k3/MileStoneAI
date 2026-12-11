import { describe, expect, it } from 'vitest';
import {
  computeMrr,
  computeNdcgAtK,
  computeRecallAtK,
  evaluateAnswerFaithfulness,
  evaluateCitationCoverage,
} from '../../supabase/functions/_shared/core/evaluation/metrics.ts';

describe('Phase 7 Evaluation Metrics (IR, Citations & Faithfulness)', () => {
  it('computes deduplicated Recall@K accurately across K cutoffs and empty queries', () => {
    expect(computeRecallAtK(['d1', 'd1', 'd2', 'd3'], ['d1', 'd2'], 2)).toBe(0.5);
    expect(computeRecallAtK(['d1', 'd1', 'd2', 'd3'], ['d1', 'd2'], 3)).toBe(1);
    expect(computeRecallAtK(['d3', 'd4'], ['d1', 'd2'], 3)).toBe(0);
    expect(computeRecallAtK([], [], 3)).toBe(1);
    expect(computeRecallAtK(['d1'], [], 3)).toBe(0);
  });

  it('computes MRR and graded nDCG@K cleanly', () => {
    expect(computeMrr(['d3', 'd1', 'd2'], ['d1', 'd2'])).toBe(0.5);
    expect(computeMrr(['d1', 'd2'], ['d1'])).toBe(1);
    expect(computeMrr(['d4'], ['d1'])).toBe(0);

    // Ideal ranking [d2 (3), d1 (1)] vs reversed [d1 (1), d2 (3)]
    const ideal = computeNdcgAtK(['d2', 'd1'], { d1: 1, d2: 3 }, 2);
    const suboptimal = computeNdcgAtK(['d1', 'd2'], { d1: 1, d2: 3 }, 2);
    expect(ideal).toBe(1);
    expect(suboptimal).toBeLessThan(1);
    expect(suboptimal).toBeGreaterThan(0.5);
  });

  it('catches ungrounded hallucinated citations and enforces strict abstention', () => {
    const valid = evaluateCitationCoverage({
      answerText: 'According to [1] and [2], JwtVerifier connects to QuotaThrottle.',
      citations: [
        { index: 1, documentId: 'doc_auth' },
        { index: 2, documentId: 'doc_gateway' },
      ],
      expectedDocIds: ['doc_auth', 'doc_gateway'],
    });
    expect(valid.passed).toBe(true);
    expect(valid.citationCoverageRate).toBe(1);
    expect(valid.citationPrecision).toBe(1);

    const hallucinated = evaluateCitationCoverage({
      answerText: 'See fabricated reference [9].',
      citations: [{ index: 1, documentId: 'doc_auth' }],
      expectedDocIds: ['doc_auth'],
    });
    expect(hallucinated.passed).toBe(false);
    expect(hallucinated.validCitationSyntax).toBe(false);

    const badAbstention = evaluateCitationCoverage({
      answerText: 'The tariff is $99 [1].',
      citations: [{ index: 1, documentId: 'doc_auth' }],
      expectedDocIds: [],
      expectInsufficientEvidence: true,
      insufficientEvidenceSignal: true,
    });
    expect(badAbstention.abstentionPassed).toBe(false);

    const goodAbstention = evaluateCitationCoverage({
      answerText: 'The uploaded knowledge base does not contain sufficient information.',
      citations: [],
      expectedDocIds: [],
      expectInsufficientEvidence: true,
      insufficientEvidenceSignal: true,
    });
    expect(goodAbstention.abstentionPassed).toBe(true);
  });

  it('verifies fact recall, forbidden-claim exclusion, and lexical grounding', () => {
    const ok = evaluateAnswerFaithfulness({
      answerText: 'Bounded tokio::sync::mpsc channels use capacity: 128 and 250ms exponential backoff.',
      contextTexts: [
        'Workers use tokio::sync::mpsc queues with capacity: 128 slots and exponential backoff at base 250ms.',
      ],
      requiredFacts: ['tokio::sync::mpsc', 'capacity: 128', '250ms'],
      forbiddenClaims: ['unbounded unlimited queue'],
    });
    expect(ok.passed).toBe(true);
    expect(ok.factRecallRate).toBe(1);
    expect(ok.groundedTermRatio).toBeGreaterThanOrEqual(0.5);

    const fabricated = evaluateAnswerFaithfulness({
      answerText: 'It uses an unbounded unlimited queue.',
      contextTexts: ['capacity: 128'],
      requiredFacts: ['capacity: 128'],
      forbiddenClaims: ['unbounded unlimited queue'],
    });
    expect(fabricated.passed).toBe(false);
    expect(fabricated.matchedForbiddenClaims).toContain('unbounded unlimited queue');
  });
});
