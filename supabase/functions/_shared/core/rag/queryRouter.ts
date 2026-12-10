// supabase/functions/_shared/core/rag/queryRouter.ts
// Adaptive retrieval query classifier, multi-query expansion, and routing orchestrator.

import type { QueryIntent, RetrievalStrategy } from '../types.ts';

export interface QueryRoutingDecision {
  needsRetrieval: boolean;
  queryIntent: QueryIntent;
  recommendedStrategy: RetrievalStrategy;
  graphHint: boolean;
  isAmbiguous: boolean;
  expandedQueries: string[];
  dynamicTopK: number;
  reason: string;
}

const CONVERSATIONAL_ONLY_RE =
  /^(?:hi|hello|hey|thanks|thank you|got it|ok|okay|cool|awesome|great|nice|bye|sounds good|makes sense)[!.?\s]*$/i;

const RELATIONAL_RE =
  /\b(relat(?:e|ed|es|ion|ionship)|connect(?:s|ed|ion)|depend(?:s|ency|encies)|prerequisite|between\s+\w+\s+and\s+\w+|impact(?:s|ed)?\s+on|upstream|downstream|cause[sd]?\s+by|how\s+does\s+.+\s+affect)\b/i;

const EXACT_FACTUAL_RE =
  /`[^`]+`|"[^"]+"|\b[a-z]+_[a-z0-9_]+\b|\b[A-Z][a-z]+[A-Z][A-Za-z0-9]+\b|\b(?:ERR_[A-Z0-9_]+|HTTP\s*\d{3}|SQLSTATE|--[a-z-]+)\b|(?:\.[a-z]{1,4}\b|\/[a-z0-9_-]+)/;

const CONCEPTUAL_RE =
  /\b(explain|intuition|why does|how does|concept|mental model|principle|overview|difference between|compare|trade-?off|when should)\b/i;

export function expandQueryVariants(
  query: string,
  options: { activeMilestone?: string; blueprintTitle?: string } = {}
): string[] {
  const clean = String(query || '').trim();
  if (!clean) return [];

  const variants = new Set<string>([clean]);

  // Strip question framing words for cleaner keyword search variant
  const stripped = clean
    .replace(
      /^(?:can you |please |could you |what is |what are |how do i |how does |explain |tell me about )/i,
      ''
    )
    .replace(/[?!.]+$/, '')
    .trim();
  if (stripped && stripped.toLowerCase() !== clean.toLowerCase() && stripped.length >= 4) {
    variants.add(stripped);
  }

  // Context-anchored variant when the user references pronouns or active milestone implicitly
  if (
    options.activeMilestone &&
    clean.length <= 75 &&
    !clean.toLowerCase().includes(options.activeMilestone.toLowerCase())
  ) {
    variants.add(`${clean} ${options.activeMilestone}`);
  } else if (
    options.blueprintTitle &&
    variants.size < 2 &&
    clean.split(/\s+/).length <= 5
  ) {
    variants.add(`${clean} ${options.blueprintTitle}`);
  }

  return Array.from(variants).slice(0, 3);
}

export function buildLlmQueryRewritePrompt(
  query: string,
  context: { activeMilestone?: string; blueprintTitle?: string } = {}
): { systemInstruction: string; prompt: string } {
  return {
    systemInstruction:
      'Rewrite ambiguous technical search queries into 2 concise focused search phrases. Output JSON only: {"queries": string[]}.',
    prompt: `Original query: "${query}"
Active topic: "${context.activeMilestone || context.blueprintTitle || 'General software engineering'}"
Return 2 concise search phrases capturing synonyms and technical keywords.`,
  };
}

export function classifyRetrievalIntent(
  query: string,
  options: {
    explicitStrategy?: RetrievalStrategy;
    activeMilestone?: string;
    blueprintTitle?: string;
    topK?: number;
  } = {}
): QueryRoutingDecision {
  const clean = String(query || '').trim();
  const baseTopK = Math.max(1, Math.min(20, options.topK ?? 5));

  if (!clean || CONVERSATIONAL_ONLY_RE.test(clean)) {
    return {
      needsRetrieval: false,
      queryIntent: 'conversational',
      recommendedStrategy: 'direct',
      graphHint: false,
      isAmbiguous: false,
      expandedQueries: [],
      dynamicTopK: 0,
      reason: 'Pure conversational acknowledgement does not require knowledge-base lookup.',
    };
  }

  const tokens = clean.split(/\s+/).filter(Boolean);
  const hasPronounOnly = /\b(it|that|this|those|these)\b/i.test(clean) && tokens.length <= 7;
  const isVeryShort = tokens.length <= 3 && !EXACT_FACTUAL_RE.test(clean);
  const isAmbiguous = hasPronounOnly || isVeryShort;

  if (options.explicitStrategy) {
    return {
      needsRetrieval: options.explicitStrategy !== 'direct',
      queryIntent: 'general_kb',
      recommendedStrategy: options.explicitStrategy,
      graphHint: options.explicitStrategy === 'graph',
      isAmbiguous,
      expandedQueries: expandQueryVariants(clean, options),
      dynamicTopK: baseTopK,
      reason: `Explicit strategy override (${options.explicitStrategy}).`,
    };
  }

  const isRelational = RELATIONAL_RE.test(clean);
  const isExact = EXACT_FACTUAL_RE.test(clean);
  const isConceptual = CONCEPTUAL_RE.test(clean);

  const expandedQueries = expandQueryVariants(clean, options);

  if (isRelational) {
    return {
      needsRetrieval: true,
      queryIntent: 'relational',
      // Phase 3 routes relational queries through multi-chunk hybrid search + graphHint flag ready for Phase 4 GraphRAG
      recommendedStrategy: 'hybrid',
      graphHint: true,
      isAmbiguous,
      expandedQueries,
      dynamicTopK: Math.min(8, baseTopK + 2),
      reason: 'Relationship/dependency query detected; using wider hybrid pass (graphHint=true for Phase 4).',
    };
  }

  if (isExact && !isConceptual) {
    return {
      needsRetrieval: true,
      queryIntent: 'exact_factual',
      recommendedStrategy: 'lexical',
      graphHint: false,
      isAmbiguous: false,
      expandedQueries,
      dynamicTopK: baseTopK,
      reason: 'Exact symbol, identifier, or quoted factual pattern detected; routed to lexical FTS.',
    };
  }

  if (isConceptual && !isExact) {
    return {
      needsRetrieval: true,
      queryIntent: 'conceptual',
      recommendedStrategy: 'dense_vector',
      graphHint: false,
      isAmbiguous,
      expandedQueries,
      dynamicTopK: baseTopK,
      reason: 'Conceptual explanation query detected; routed to dense semantic vector search.',
    };
  }

  return {
    needsRetrieval: true,
    queryIntent: isAmbiguous ? 'ambiguous' : 'general_kb',
    recommendedStrategy: 'hybrid',
    graphHint: false,
    isAmbiguous,
    expandedQueries,
    dynamicTopK: isAmbiguous ? Math.min(8, baseTopK + 2) : baseTopK,
    reason: isAmbiguous
      ? 'Underspecified/short query; expanded query variants with hybrid RRF retrieval.'
      : 'Mixed terminology & concept query; routed to hybrid RRF retrieval.',
  };
}
