// supabase/functions/_shared/core/evaluation/metrics.ts
// Pure deterministic Information Retrieval (Recall@K, MRR, nDCG@K), citation, and faithfulness evaluators.

export interface CitationEvaluationInput {
  answerText: string;
  citations: Array<{ index: number; documentId: string }>;
  expectedDocIds: string[];
  expectInsufficientEvidence?: boolean;
  insufficientEvidenceSignal?: boolean;
}

export interface CitationEvaluationResult {
  citedIndices: number[];
  citedDocIds: string[];
  validCitationSyntax: boolean;
  noHallucinatedCitations: boolean;
  citationCoverageRate: number;
  citationPrecision: number;
  abstentionPassed: boolean;
  passed: boolean;
}

export interface FaithfulnessEvaluationInput {
  answerText: string;
  contextTexts: string[];
  requiredFacts: string[];
  forbiddenClaims?: string[];
  expectInsufficientEvidence?: boolean;
}

export interface FaithfulnessEvaluationResult {
  passed: boolean;
  factRecallRate: number;
  requiredFactsMatched: number;
  requiredFactsTotal: number;
  missingFacts: string[];
  matchedForbiddenClaims: string[];
  groundedTermRatio: number;
  abstentionAcknowledged: boolean;
}

const STOP_TERMS = new Set([
  'the', 'and', 'for', 'that', 'with', 'this', 'from', 'have', 'been', 'were', 'what', 'when',
  'where', 'which', 'about', 'into', 'your', 'more', 'than', 'then', 'only', 'also', 'such',
  'does', 'using', 'used', 'based', 'between', 'across', 'under', 'both', 'each', 'some',
  'could', 'should', 'would', 'will', 'there', 'their', 'these', 'those', 'they', 'here',
]);

const ABSTENTION_RE =
  /\b(insufficient|does not contain|not enough information|cannot verify|not found in|no sufficient evidence|unable to answer)\b/i;

function dedupeOrdered(ids: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const id of ids) {
    const clean = String(id || '').trim();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
  }
  return out;
}

/**
 * Fraction of relevant items present within the top K ranked retrieved entries.
 */
export function computeRecallAtK(retrievedIds: string[], relevantIds: string[], k: number): number {
  const cleanRelevant = dedupeOrdered(relevantIds);
  const topKSlice = (Array.isArray(retrievedIds) ? retrievedIds : [])
    .slice(0, Math.max(0, Math.floor(k)))
    .map((id) => String(id || '').trim())
    .filter(Boolean);
  const topKUnique = new Set(topKSlice);

  if (cleanRelevant.length === 0) {
    return topKUnique.size === 0 ? 1 : 0;
  }

  let hits = 0;
  for (const id of cleanRelevant) {
    if (topKUnique.has(id)) hits += 1;
  }
  return Number((hits / cleanRelevant.length).toFixed(4));
}

/**
 * Mean Reciprocal Rank for the first relevant item in ordered retrieval results.
 */
export function computeMrr(retrievedIds: string[], relevantIds: string[]): number {
  const cleanRelevant = dedupeOrdered(relevantIds);
  const ordered = dedupeOrdered(retrievedIds);

  if (cleanRelevant.length === 0) {
    return ordered.length === 0 ? 1 : 0;
  }

  const relevantSet = new Set(cleanRelevant);
  for (let i = 0; i < ordered.length; i += 1) {
    if (relevantSet.has(ordered[i])) {
      return Number((1 / (i + 1)).toFixed(4));
    }
  }
  return 0;
}

/**
 * Normalized Discounted Cumulative Gain at K using graded relevance weights.
 */
export function computeNdcgAtK(
  retrievedIds: string[],
  relevanceGrades: Record<string, number>,
  k: number
): number {
  const limit = Math.max(0, Math.floor(k));
  const ordered = dedupeOrdered(retrievedIds).slice(0, limit);
  const idealGrades = Object.values(relevanceGrades)
    .map((g) => Math.max(0, Number(g) || 0))
    .filter((g) => g > 0)
    .sort((a, b) => b - a)
    .slice(0, limit);

  if (idealGrades.length === 0) {
    return ordered.length === 0 ? 1 : 0;
  }

  const dcgAt = (grades: number[]) =>
    grades.reduce((acc, rel, idx) => {
      const gain = Math.pow(2, rel) - 1;
      const denom = Math.log2(idx + 2);
      return acc + gain / denom;
    }, 0);

  const actualGrades = ordered.map((id) => Math.max(0, Number(relevanceGrades[id]) || 0));
  const dcg = dcgAt(actualGrades);
  const idcg = dcgAt(idealGrades);

  if (idcg <= 0) return 0;
  return Number(Math.min(1, dcg / idcg).toFixed(4));
}

/**
 * Evaluates whether inline [n] citations resolve to real retrieved sources, cover expected documents,
 * and avoid fabricated references on insufficient-evidence queries.
 */
export function evaluateCitationCoverage(input: CitationEvaluationInput): CitationEvaluationResult {
  const answer = String(input.answerText || '');
  const citationsByIndex = new Map<number, string>();
  for (const c of input.citations || []) {
    if (Number.isFinite(c.index) && c.documentId) {
      citationsByIndex.set(c.index, c.documentId);
    }
  }

  const rawMatches = [...answer.matchAll(/\[(\d+)\]/g)].map((m) => Number(m[1]));
  const citedIndices = Array.from(new Set(rawMatches));

  let validCitedCount = 0;
  const citedDocIds: string[] = [];
  for (const idx of citedIndices) {
    const docId = citationsByIndex.get(idx);
    if (docId) {
      validCitedCount += 1;
      if (!citedDocIds.includes(docId)) citedDocIds.push(docId);
    }
  }

  const validCitationSyntax = citedIndices.length === validCitedCount;
  const expected = dedupeOrdered(input.expectedDocIds);

  if (input.expectInsufficientEvidence) {
    const noHallucinatedCitations = citedIndices.length === 0;
    const abstentionPassed =
      noHallucinatedCitations &&
      Boolean(input.insufficientEvidenceSignal || ABSTENTION_RE.test(answer));

    return {
      citedIndices,
      citedDocIds,
      validCitationSyntax,
      noHallucinatedCitations,
      citationCoverageRate: 1,
      citationPrecision: citedIndices.length === 0 ? 1 : 0,
      abstentionPassed,
      passed: abstentionPassed,
    };
  }

  const citationPrecision =
    citedIndices.length === 0 ? 0 : Number((validCitedCount / citedIndices.length).toFixed(4));
  const coveredExpected = expected.filter((id) => citedDocIds.includes(id)).length;
  const citationCoverageRate =
    expected.length === 0 ? 1 : Number((coveredExpected / expected.length).toFixed(4));

  const noHallucinatedCitations = validCitationSyntax && citedIndices.length > 0;
  const passed = noHallucinatedCitations && citationCoverageRate >= 1 && citationPrecision >= 1;

  return {
    citedIndices,
    citedDocIds,
    validCitationSyntax,
    noHallucinatedCitations,
    citationCoverageRate,
    citationPrecision,
    abstentionPassed: true,
    passed,
  };
}

function extractGroundingTokens(text: string): string[] {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 4 && !STOP_TERMS.has(w));
}

/**
 * Evaluates answer faithfulness against retrieved context chunks and expected key facts.
 */
export function evaluateAnswerFaithfulness(
  input: FaithfulnessEvaluationInput
): FaithfulnessEvaluationResult {
  const answer = String(input.answerText || '');
  const lowerAnswer = answer.toLowerCase();
  const abstentionAcknowledged = ABSTENTION_RE.test(answer);

  const requiredFacts = Array.isArray(input.requiredFacts) ? input.requiredFacts : [];
  const missingFacts = requiredFacts.filter((f) => !lowerAnswer.includes(String(f).toLowerCase()));
  const requiredFactsMatched = requiredFacts.length - missingFacts.length;
  const factRecallRate =
    requiredFacts.length === 0
      ? 1
      : Number((requiredFactsMatched / requiredFacts.length).toFixed(4));

  const forbiddenClaims = Array.isArray(input.forbiddenClaims) ? input.forbiddenClaims : [];
  const matchedForbiddenClaims = forbiddenClaims.filter((c) =>
    lowerAnswer.includes(String(c).toLowerCase())
  );

  if (input.expectInsufficientEvidence) {
    const passed = abstentionAcknowledged && matchedForbiddenClaims.length === 0;
    return {
      passed,
      factRecallRate: abstentionAcknowledged ? 1 : 0,
      requiredFactsMatched: abstentionAcknowledged ? 1 : 0,
      requiredFactsTotal: 1,
      missingFacts: abstentionAcknowledged ? [] : ['explicit insufficient-evidence abstention'],
      matchedForbiddenClaims,
      groundedTermRatio: 1,
      abstentionAcknowledged,
    };
  }

  const contextTokens = new Set(extractGroundingTokens((input.contextTexts || []).join('\n')));
  const answerTokens = extractGroundingTokens(answer);
  const groundedCount = answerTokens.filter((t) => contextTokens.has(t)).length;
  const groundedTermRatio =
    answerTokens.length === 0 ? 0 : Number((groundedCount / answerTokens.length).toFixed(4));

  const passed =
    missingFacts.length === 0 &&
    matchedForbiddenClaims.length === 0 &&
    groundedTermRatio >= 0.45 &&
    !abstentionAcknowledged;

  return {
    passed,
    factRecallRate,
    requiredFactsMatched,
    requiredFactsTotal: requiredFacts.length,
    missingFacts,
    matchedForbiddenClaims,
    groundedTermRatio,
    abstentionAcknowledged,
  };
}
