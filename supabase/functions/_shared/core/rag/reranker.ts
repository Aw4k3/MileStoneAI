// supabase/functions/_shared/core/rag/reranker.ts
// Hybrid lexical/dense scoring, MMR diversity reranking, retrieval quality grading, and cited context assembly.

import { optimizeRetrievedChunks } from '../contextOptimizer.ts';
import type {
  CitationReference,
  QueryIntent,
  RetrievalStrategy,
  RetrievedChunk,
} from '../types.ts';

const STOP_WORDS = new Set([
  'the', 'a', 'an', 'and', 'or', 'but', 'if', 'in', 'on', 'at', 'to', 'for', 'of', 'with',
  'is', 'are', 'was', 'were', 'be', 'been', 'this', 'that', 'it', 'its', 'how', 'what',
  'why', 'when', 'where', 'which', 'can', 'could', 'should', 'would', 'do', 'does', 'did',
]);

export function l2Normalize(values: number[]): number[] {
  let sumSq = 0;
  for (const v of values) {
    sumSq += v * v;
  }
  if (sumSq <= 0) return [...values];
  const norm = Math.sqrt(sumSq);
  return values.map((v) => Number((v / norm).toFixed(7)));
}

export function cosineSimilarity(a: number[], b: number[]): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < len; i += 1) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  if (normA === 0 || normB === 0) return 0;
  return Math.max(0, Math.min(1, dot / (Math.sqrt(normA) * Math.sqrt(normB))));
}

export function extractQueryKeywords(text: string): string[] {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9_.-]+/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !STOP_WORDS.has(w));
}

export function scoreChunkLexical(query: string, content: string, sectionTitle = ''): number {
  const qTerms = Array.from(new Set(extractQueryKeywords(query)));
  if (qTerms.length === 0) return 0;

  const contentLower = String(content || '').toLowerCase();
  const titleLower = String(sectionTitle || '').toLowerCase();
  const bodyTokens = extractQueryKeywords(contentLower);
  const tokenFreq = new Map<string, number>();
  for (const t of bodyTokens) {
    tokenFreq.set(t, (tokenFreq.get(t) || 0) + 1);
  }

  let matchedTerms = 0;
  let tfScoreSum = 0;
  let titleHits = 0;

  for (const term of qTerms) {
    const tf = tokenFreq.get(term) || (contentLower.includes(term) ? 1 : 0);
    if (tf > 0) {
      matchedTerms += 1;
      // BM25-like saturating TF curve: (tf * (k1 + 1)) / (tf + k1)
      tfScoreSum += (tf * 2.2) / (tf + 1.2 + 0.002 * Math.max(0, bodyTokens.length - 80));
    }
    if (titleLower && titleLower.includes(term)) {
      titleHits += 1;
    }
  }

  const coverage = matchedTerms / qTerms.length;
  const avgTf = tfScoreSum / qTerms.length;
  const titleBonus = titleHits > 0 ? Math.min(0.2, (titleHits / qTerms.length) * 0.25) : 0;

  // Exact multi-word phrase boost
  const cleanPhrase = String(query || '')
    .toLowerCase()
    .replace(/[^a-z0-9_.\s-]+/g, ' ')
    .trim();
  const phraseBonus =
    cleanPhrase.length >= 8 && cleanPhrase.includes(' ') && contentLower.includes(cleanPhrase)
      ? 0.22
      : 0;

  const raw = coverage * 0.55 + Math.min(1, avgTf / 1.4) * 0.3 + titleBonus + phraseBonus;
  return Number(Math.max(0, Math.min(1, raw)).toFixed(4));
}

function contentOverlapJaccard(a: string, b: string): number {
  const setA = new Set(extractQueryKeywords(a));
  const setB = new Set(extractQueryKeywords(b));
  if (setA.size === 0 || setB.size === 0) return 0;
  let inter = 0;
  for (const t of setA) {
    if (setB.has(t)) inter += 1;
  }
  const union = setA.size + setB.size - inter;
  return union === 0 ? 0 : inter / union;
}

/**
 * Reranks candidate chunks using blended query-lexical relevance, dense similarity,
 * section boost, and Maximal Marginal Relevance (MMR) diversity filtering.
 */
export function rerankAndFilterChunks(
  query: string,
  candidates: RetrievedChunk[],
  options: {
    topK?: number;
    strategy?: RetrievalStrategy;
    diversityLambda?: number;
    minScore?: number;
  } = {}
): RetrievedChunk[] {
  const topK = Math.max(1, options.topK ?? 5);
  const lambda = options.diversityLambda ?? 0.76;
  const minScore = options.minScore ?? 0.08;
  const strategy = options.strategy ?? 'hybrid';

  if (!Array.isArray(candidates) || candidates.length === 0) return [];

  const scored = candidates
    .map((chunk) => {
      const lex = chunk.lexicalScore ?? scoreChunkLexical(query, chunk.content, chunk.sectionTitle);
      const vec = chunk.vectorScore ?? (chunk.strategy === 'dense_vector' ? chunk.score : 0);

      let relevance: number;
      if (chunk.strategy === 'graph' || chunk.metadata?.graphHopDepth !== undefined) {
        const graphScore = Math.max(0, Number(chunk.score) || 0);
        relevance = graphScore * 0.68 + lex * 0.22 + vec * 0.1;
      } else if (strategy === 'lexical') {
        relevance = lex * 0.85 + Math.min(0.15, (Number(chunk.score) || 0) * 0.15);
      } else if (strategy === 'dense_vector') {
        relevance = vec > 0 ? vec * 0.8 + lex * 0.2 : Number(chunk.score) || lex;
      } else {
        // Hybrid blend: both vector similarity & exact lexical signal contribute meaningfully
        const baseHybrid = Number(chunk.score) || 0;
        relevance = vec > 0
          ? vec * 0.45 + lex * 0.45 + Math.min(0.1, baseHybrid)
          : lex * 0.8 + Math.min(0.2, baseHybrid);
      }

      const sectionMatch = chunk.sectionTitle && scoreChunkLexical(query, chunk.sectionTitle, '') > 0.35 ? 0.06 : 0;
      const combined = Number(Math.min(1, relevance + sectionMatch).toFixed(4));

      return {
        ...chunk,
        lexicalScore: lex,
        vectorScore: vec,
        score: combined,
      };
    })
    .filter((c) => c.score >= minScore)
    .sort((a, b) => b.score - a.score);

  // MMR greedy selection for topical diversity while preserving highest relevance
  const selected: RetrievedChunk[] = [];
  const pool = [...scored];

  while (selected.length < topK && pool.length > 0) {
    let bestIdx = 0;
    let bestMmr = -Infinity;

    for (let i = 0; i < pool.length; i += 1) {
      const cand = pool[i];
      let maxRedundancy = 0;
      for (const chosen of selected) {
        const sim = contentOverlapJaccard(cand.content, chosen.content);
        if (sim > maxRedundancy) maxRedundancy = sim;
      }
      // Drop near-exact duplicates cleanly
      if (maxRedundancy >= 0.8) continue;

      const mmrScore = lambda * cand.score - (1 - lambda) * maxRedundancy;
      if (mmrScore > bestMmr) {
        bestMmr = mmrScore;
        bestIdx = i;
      }
    }

    if (bestMmr === -Infinity) break;
    const [picked] = pool.splice(bestIdx, 1);
    selected.push(picked);
  }

  return selected;
}

export interface RetrievalQualityAssessment {
  confidence: number;
  insufficientEvidence: boolean;
  topScore: number;
  lexicalCoverage: number;
  clarificationHint?: string;
}

export function evaluateRetrievalQuality(
  query: string,
  chunks: RetrievedChunk[],
  options: {
    queryIntent?: QueryIntent;
    minConfidence?: number;
    graphPathCount?: number;
  } = {}
): RetrievalQualityAssessment {
  const minConfidence = options.minConfidence ?? 0.34;
  if (!Array.isArray(chunks) || chunks.length === 0) {
    return {
      confidence: 0,
      insufficientEvidence: true,
      topScore: 0,
      lexicalCoverage: 0,
      clarificationHint:
        'No matching passages were found in your uploaded documents for this query. Try adding relevant notes or clarifying the exact component.',
    };
  }

  const top = chunks[0];
  const topScore = Number(top.score) || 0;
  const qTerms = Array.from(new Set(extractQueryKeywords(query)));
  const combinedText = chunks
    .slice(0, 4)
    .map((c) => `${c.documentTitle} ${c.sectionTitle || ''} ${c.content}`.toLowerCase())
    .join(' ');

  let termHits = 0;
  for (const term of qTerms) {
    if (combinedText.includes(term)) termHits += 1;
  }
  const lexicalCoverage = qTerms.length > 0 ? termHits / qTerms.length : 1;

  const avgTop3 =
    chunks.slice(0, 3).reduce((sum, c) => sum + (Number(c.score) || 0), 0) /
    Math.min(3, chunks.length);

  const graphSupportBonus =
    options.graphPathCount && options.graphPathCount > 0 && topScore > 0.2
      ? Math.min(0.15, options.graphPathCount * 0.05)
      : 0;

  const confidence = Number(
    Math.max(
      0,
      Math.min(1, topScore * 0.5 + avgTop3 * 0.22 + lexicalCoverage * 0.23 + graphSupportBonus)
    ).toFixed(3)
  );

  // Guard against false-positive vector matches that have zero lexical support on factual lookups
  const missingExactFactualAnchor =
    options.queryIntent === 'exact_factual' && qTerms.length > 0 && lexicalCoverage === 0;

  const insufficientEvidence = confidence < minConfidence || missingExactFactualAnchor;

  return {
    confidence,
    insufficientEvidence,
    topScore,
    lexicalCoverage: Number(lexicalCoverage.toFixed(3)),
    ...(insufficientEvidence
      ? {
          clarificationHint:
            'Retrieved knowledge-base excerpts have low confidence for this specific question. Mention the source document or upload relevant technical docs if needed.',
        }
      : {}),
  };
}

export function assembleGroundedContext(
  chunks: RetrievedChunk[],
  options: {
    query?: string;
    maxContextTokens?: number;
  } = {}
): {
  contextBlock: string;
  citations: CitationReference[];
  retrievedContextTokens: number;
  keptChunks: RetrievedChunk[];
} {
  if (!Array.isArray(chunks) || chunks.length === 0) {
    return {
      contextBlock: '',
      citations: [],
      retrievedContextTokens: 0,
      keptChunks: [],
    };
  }

  const budgeted = optimizeRetrievedChunks(
    chunks,
    options.query || '',
    options.maxContextTokens ?? 1100
  );

  const citations: CitationReference[] = [];
  const formattedLines: string[] = [];

  budgeted.keptChunks.forEach((chunk, i) => {
    const num = i + 1;
    const secLabel = chunk.sectionTitle ? ` § ${chunk.sectionTitle}` : '';
    const pageLabel = chunk.pageNumber ? ` (p.${chunk.pageNumber})` : '';
    citations.push({
      index: num,
      chunkId: chunk.chunkId,
      documentId: chunk.documentId,
      documentTitle: chunk.documentTitle,
      sectionTitle: chunk.sectionTitle,
      pageNumber: chunk.pageNumber ?? null,
      score: chunk.score,
    });
    formattedLines.push(`[${num}] ${chunk.documentTitle}${secLabel}${pageLabel}:\n${chunk.content}`);
  });

  const contextBlock =
    formattedLines.length > 0
      ? `<retrieved_context untrusted_data="true">\n${formattedLines.join('\n\n')}\n</retrieved_context>`
      : '';

  return {
    contextBlock,
    citations,
    retrievedContextTokens: budgeted.retrievedContextTokens,
    keptChunks: budgeted.keptChunks,
  };
}
