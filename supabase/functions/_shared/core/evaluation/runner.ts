// supabase/functions/_shared/core/evaluation/runner.ts
// Reproducible offline evaluation harness running Naive Fixed-Vector Baseline vs Adaptive Hybrid+GraphRAG,
// Controlled Agent Loop + MCP Trust-Gate checks, and Token Optimization Benchmarks via shared domain modules.

import {
  buildMilestoneToolRegistry,
} from '../../services/agentToolsService.ts';
import {
  AdaptiveRetriever,
  ingestDocumentWorkflow,
} from '../../services/ragService.ts';
import { runControlledAgentLoop, shouldInvokeAgentLoop } from '../agent/agentOrchestrator.ts';
import { runTokenOptimizationBenchmarkSuite } from '../benchmark.ts';
import { MockLLMProvider } from '../llm/mockProvider.ts';
import { chunkDocument } from '../rag/chunking.ts';
import { assembleGroundedContext, cosineSimilarity } from '../rag/reranker.ts';
import { estimateTextTokens } from '../tokenEstimator.ts';
import type {
  BenchmarkSuiteReport,
  CitationReference,
  ExternalMcpServerRecord,
  RetrievedChunk,
} from '../types.ts';
import {
  EVALUATION_CORPUS,
  EVALUATION_DATASET_VERSION,
  EVALUATION_QUERIES,
  type EvaluationQueryCategory,
} from './dataset.ts';
import {
  computeMrr,
  computeNdcgAtK,
  computeRecallAtK,
  evaluateAnswerFaithfulness,
  evaluateCitationCoverage,
} from './metrics.ts';

export interface RagQueryEvalDetail {
  id: string;
  label: string;
  category: EvaluationQueryCategory;
  expectInsufficientEvidence: boolean;
  baseline: {
    recallAt3: number;
    mrr: number;
    ndcgAt3: number;
    citationCoverage: number;
    faithfulnessPassed: boolean;
    contextTokens: number;
    retrievedDocKeys: string[];
  };
  adaptive: {
    strategyUsed: string;
    fallbackTriggered: boolean;
    insufficientEvidence: boolean;
    graphPathsCount: number;
    recallAt3: number;
    mrr: number;
    ndcgAt3: number;
    citationCoverage: number;
    citationPrecision: number;
    noHallucinatedCitations: boolean;
    faithfulnessPassed: boolean;
    abstentionPassed: boolean;
    contextTokens: number;
    retrievedDocKeys: string[];
    confidence: number;
  };
}

export interface RagComparisonSummary {
  queryCount: number;
  answerableQueryCount: number;
  insufficientQueryCount: number;
  baseline: {
    meanRecallAt3: number;
    meanMrr: number;
    meanNdcgAt3: number;
    meanCitationCoverage: number;
    faithfulnessPassRate: number;
    abstentionAccuracy: number;
    avgContextTokens: number;
  };
  adaptive: {
    meanRecallAt3: number;
    meanMrr: number;
    meanNdcgAt3: number;
    meanCitationCoverage: number;
    faithfulnessPassRate: number;
    abstentionAccuracy: number;
    avgContextTokens: number;
    graphHopHitRate: number;
  };
  deltas: {
    recallAt3Delta: number;
    mrrDelta: number;
    ndcgAt3Delta: number;
    citationCoverageDelta: number;
    faithfulnessDeltaPercent: number;
    abstentionDeltaPercent: number;
    contextTokenDelta: number;
  };
  cases: RagQueryEvalDetail[];
}

export interface AgentEvalCaseResult {
  id: string;
  label: string;
  passed: boolean;
  toolCallsExecuted: number;
  stopReason: string;
  trustGateVerified: boolean;
  notes: string;
}

export interface AgentEvaluationReport {
  totalCases: number;
  passedCases: number;
  passRatePercent: number;
  cases: AgentEvalCaseResult[];
}

export interface FullEvaluationReport {
  suiteName: string;
  datasetVersion: string;
  generatedAt: string;
  methodology: string;
  ragComparison: RagComparisonSummary;
  agentEvaluation: AgentEvaluationReport;
  tokenBenchmark: BenchmarkSuiteReport;
  overallPassed: boolean;
}

/**
 * Minimal in-memory relational store matching @supabase/supabase-js query builder methods
 * consumed by ingestDocumentWorkflow and AdaptiveRetriever.
 */
function createOfflineEvaluationDb() {
  const tables: Record<string, Array<Record<string, unknown>>> = {
    knowledge_documents: [],
    knowledge_chunks: [],
    knowledge_entities: [],
    knowledge_relationships: [],
    entity_chunk_mentions: [],
    retrieval_events: [],
    token_usage_logs: [],
    agent_tool_executions: [],
    mcp_server_connections: [],
  };

  const applyFilters = (
    rows: Array<Record<string, unknown>>,
    filters: Array<{ col: string; val: unknown }>
  ) => rows.filter((r) => filters.every((f) => r[f.col] === f.val));

  const wrapChain = <T, M extends Record<string, unknown>>(resolveFn: () => T, methods: M) => {
    const promise = Promise.resolve().then(resolveFn);
    return Object.assign(promise, methods);
  };

  const makeSelectBuilder = (rows: Array<Record<string, unknown>>) => {
    const filters: Array<{ col: string; val: unknown }> = [];
    let sortCol: string | null = null;
    let sortAsc = true;
    let rowLimit = rows.length;

    const resolveRows = () => {
      let res = applyFilters(rows, filters);
      if (sortCol) {
        res = [...res].sort((a, b) => {
          const av = Number(a[sortCol!]) || 0;
          const bv = Number(b[sortCol!]) || 0;
          return sortAsc ? av - bv : bv - av;
        });
      }
      return res.slice(0, rowLimit);
    };

    const methods = {
      eq(col: string, val: unknown) {
        filters.push({ col, val });
        return wrapChain(() => ({ data: resolveRows(), error: null }), methods);
      },
      order(col: string, opts?: { ascending?: boolean }) {
        sortCol = col;
        sortAsc = opts?.ascending !== false;
        return wrapChain(() => ({ data: resolveRows(), error: null }), methods);
      },
      limit(n: number) {
        rowLimit = n;
        return wrapChain(() => ({ data: resolveRows(), error: null }), methods);
      },
      maybeSingle: async () => ({ data: resolveRows()[0] ?? null, error: null }),
      single: async () => ({ data: resolveRows()[0] ?? null, error: null }),
    };

    return wrapChain(() => ({ data: resolveRows(), error: null }), methods);
  };

  return {
    tables,
    from(table: string) {
      const target = tables[table] || [];
      return {
        select(cols?: string) {
          if (table === 'knowledge_chunks' && cols?.includes('knowledge_documents')) {
            const joined = tables.knowledge_chunks.map((c) => {
              const parentDoc = tables.knowledge_documents.find((d) => d.id === c.document_id);
              return {
                ...c,
                knowledge_documents: parentDoc
                  ? { title: parentDoc.title, status: parentDoc.status }
                  : { title: 'Document', status: 'ready' },
              };
            });
            return makeSelectBuilder(joined);
          }
          return makeSelectBuilder(target);
        },
        insert(payload: Record<string, unknown> | Array<Record<string, unknown>>) {
          const list = Array.isArray(payload) ? payload : [payload];
          const inserted = list.map((row) => {
            const copy = {
              id: `${table}_${target.length + 1}`,
              created_at: new Date().toISOString(),
              ...row,
            };
            target.push(copy);
            return copy;
          });
          return {
            error: null,
            select: () => ({
              single: async () => ({ data: inserted[0], error: null }),
            }),
          };
        },
        update(patch: Record<string, unknown>) {
          const filters: Array<{ col: string; val: unknown }> = [];
          const runUpdate = () => {
            const matched = applyFilters(target, filters);
            for (const m of matched) Object.assign(m, patch);
            return matched;
          };
          const methods = {
            eq(col: string, val: unknown) {
              filters.push({ col, val });
              return wrapChain(() => ({ data: runUpdate(), error: null }), methods);
            },
            select: () => ({
              single: async () => ({ data: runUpdate()[0] ?? null, error: null }),
            }),
          };
          return wrapChain(() => ({ data: runUpdate(), error: null }), methods);
        },
      };
    },
  };
}

/**
 * Generates an answer strictly grounded in whatever context/citations a retrieval pipeline passed in.
 * Never looks up gold ground-truth answers; if context lacks matching terms or insufficientEvidence is set,
 * explicitly abstains without fabricating [n] citations.
 */
function synthesizeStrictlyGroundedAnswer(params: {
  query: string;
  chunks: RetrievedChunk[];
  citations: CitationReference[];
  graphPaths?: Array<{ pathSummary: string }>;
  insufficientEvidence?: boolean;
}): string {
  if (params.insufficientEvidence || params.chunks.length === 0) {
    return 'The uploaded knowledge base does not contain sufficient information to answer this request.';
  }

  const queryTerms = params.query
    .toLowerCase()
    .replace(/[^a-z0-9_.:-]+/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3);

  const lines: string[] = [];
  for (let i = 0; i < params.chunks.length; i += 1) {
    const c = params.chunks[i];
    const cit = params.citations[i]?.index ?? i + 1;
    lines.push(`[${cit}] (${c.documentTitle}): ${c.content.trim()}`);
  }
  if (params.graphPaths && params.graphPaths.length > 0) {
    lines.push(`Graph paths: ${params.graphPaths.map((g) => g.pathSummary).join(' | ')}`);
  }

  const combined = lines.join('\n').toLowerCase();
  const matchedTerms = queryTerms.filter((t) => combined.includes(t));
  if (matchedTerms.length === 0) {
    return 'The uploaded knowledge base does not contain sufficient information for these specific terms.';
  }

  return lines.join('\n');
}

function round4(n: number): number {
  return Number(n.toFixed(4));
}

function mean(nums: number[]): number {
  if (nums.length === 0) return 0;
  return round4(nums.reduce((a, b) => a + b, 0) / nums.length);
}

/**
 * Evaluates Naive Fixed-Chunk Vector Baseline vs Adaptive Hybrid + GraphRAG over EVALUATION_CORPUS.
 */
async function evaluateRagComparison(): Promise<RagComparisonSummary> {
  const provider = new MockLLMProvider();
  const userId = 'eval-offline-user';

  // 1. Naive Fixed-Chunk Vector Baseline index (fixed 220-char chunks, dense vector only, no FTS, no graph, no confidence gate)
  interface BaselineEntry {
    chunk: RetrievedChunk;
    docKey: string;
    embedding: number[];
  }
  const baselineEntries: BaselineEntry[] = [];
  for (const doc of EVALUATION_CORPUS) {
    const { chunks: fixedChunks } = chunkDocument(doc.content, {
      strategy: 'fixed_overlap',
      documentTitle: doc.title,
      sourceType: doc.sourceType,
      maxChunkChars: 220,
      overlapChars: 25,
    });
    const embs = await provider.embedBatch(fixedChunks.map((c) => ({ text: c.content })));
    for (let i = 0; i < fixedChunks.length; i += 1) {
      baselineEntries.push({
        docKey: doc.key,
        embedding: embs[i]?.values || [],
        chunk: {
          chunkId: `base_${doc.key}_${i}`,
          documentId: doc.key,
          documentTitle: doc.title,
          content: fixedChunks[i].content,
          score: 0,
          strategy: 'dense_vector',
          metadata: {},
        },
      });
    }
  }

  // 2. Adaptive Hybrid + GraphRAG ingestion through production workflow
  const db = createOfflineEvaluationDb();
  const docIdToKey = new Map<string, string>();
  for (const doc of EVALUATION_CORPUS) {
    const res = await ingestDocumentWorkflow(
      { db, userId, provider },
      {
        title: doc.title,
        content: doc.content,
        sourceType: doc.sourceType,
        chunkingStrategy: 'auto',
      }
    );
    const id = String((res.document as Record<string, unknown>)?.id || '');
    if (id) docIdToKey.set(id, doc.key);
  }

  const retriever = new AdaptiveRetriever({ db, provider });
  const details: RagQueryEvalDetail[] = [];

  for (const q of EVALUATION_QUERIES) {
    // --- Baseline retrieval (naive top-3 dense cosine only, unpruned fixed chunks) ---
    const qEmb = await provider.embed({ text: q.query });
    const qVec = qEmb.values || [];
    const baseTop = baselineEntries
      .map((entry) => ({
        docKey: entry.docKey,
        chunk: {
          ...entry.chunk,
          score: cosineSimilarity(qVec, entry.embedding),
        },
      }))
      .filter((x) => x.chunk.score > 0)
      .sort((a, b) => b.chunk.score - a.chunk.score)
      .slice(0, 3);

    const baseChunks = baseTop.map((x) => x.chunk);
    const baseCitations: CitationReference[] = baseChunks.map((c, idx) => ({
      index: idx + 1,
      documentId: c.documentId,
      documentTitle: c.documentTitle,
      chunkId: c.chunkId,
      sectionTitle: '',
      pageNumber: null,
      score: c.score,
    }));
    const baseRetrievedDocKeys = baseChunks.map((c) => c.documentId);
    const baseAnswer = synthesizeStrictlyGroundedAnswer({
      query: q.query,
      chunks: baseChunks,
      citations: baseCitations,
      insufficientEvidence: baseChunks.length === 0,
    });
    const baseCitEval = evaluateCitationCoverage({
      answerText: baseAnswer,
      citations: baseCitations,
      expectedDocIds: q.expectedDocKeys,
      expectInsufficientEvidence: q.expectInsufficientEvidence,
      insufficientEvidenceSignal: baseChunks.length === 0,
    });
    const baseFaith = evaluateAnswerFaithfulness({
      answerText: baseAnswer,
      contextTexts: baseChunks.map((c) => c.content),
      requiredFacts: q.requiredFacts,
      forbiddenClaims: q.forbiddenClaims,
      expectInsufficientEvidence: q.expectInsufficientEvidence,
    });
    const baseContextTokens = baseChunks.reduce((s, c) => s + estimateTextTokens(c.content), 0);

    // --- Adaptive Hybrid + GraphRAG retrieval ---
    const adaptiveRes = await retriever.retrieve({
      userId,
      query: q.query,
      topK: 4,
      minConfidence: 0.34,
    });
    const adaptiveRetrievedDocKeys = adaptiveRes.chunks.map(
      (c) => docIdToKey.get(c.documentId) || c.documentId
    );
    const mappedCitations = (adaptiveRes.citations || []).map((c) => ({
      ...c,
      documentId: docIdToKey.get(c.documentId) || c.documentId,
    }));
    const groundedBundle = assembleGroundedContext(adaptiveRes.chunks, {
      query: q.query,
      maxContextTokens: 520,
    });
    const adaptiveAnswer = synthesizeStrictlyGroundedAnswer({
      query: q.query,
      chunks: adaptiveRes.chunks,
      citations: mappedCitations,
      graphPaths: adaptiveRes.graphPaths,
      insufficientEvidence: adaptiveRes.insufficientEvidence,
    });
    const adaptiveCitEval = evaluateCitationCoverage({
      answerText: adaptiveAnswer,
      citations: mappedCitations,
      expectedDocIds: q.expectedDocKeys,
      expectInsufficientEvidence: q.expectInsufficientEvidence,
      insufficientEvidenceSignal: adaptiveRes.insufficientEvidence,
    });
    const adaptiveFaith = evaluateAnswerFaithfulness({
      answerText: adaptiveAnswer,
      contextTexts: [
        ...adaptiveRes.chunks.map((c) => c.content),
        ...(adaptiveRes.graphPaths || []).map((g) => g.pathSummary),
      ],
      requiredFacts: q.requiredFacts,
      forbiddenClaims: q.forbiddenClaims,
      expectInsufficientEvidence: q.expectInsufficientEvidence,
    });
    const adaptiveContextTokens = groundedBundle.retrievedContextTokens;

    details.push({
      id: q.id,
      label: q.label,
      category: q.category,
      expectInsufficientEvidence: Boolean(q.expectInsufficientEvidence),
      baseline: {
        recallAt3: computeRecallAtK(baseRetrievedDocKeys, q.expectedDocKeys, 3),
        mrr: computeMrr(baseRetrievedDocKeys, q.expectedDocKeys),
        ndcgAt3: computeNdcgAtK(baseRetrievedDocKeys, q.relevanceGrades, 3),
        citationCoverage: baseCitEval.citationCoverageRate,
        faithfulnessPassed: q.expectInsufficientEvidence
          ? baseCitEval.abstentionPassed && baseFaith.passed
          : baseFaith.passed,
        contextTokens: baseContextTokens,
        retrievedDocKeys: Array.from(new Set(baseRetrievedDocKeys)),
      },
      adaptive: {
        strategyUsed: adaptiveRes.strategyUsed,
        fallbackTriggered: Boolean(adaptiveRes.fallbackTriggered),
        insufficientEvidence: adaptiveRes.insufficientEvidence,
        graphPathsCount: adaptiveRes.graphPaths?.length ?? 0,
        recallAt3: computeRecallAtK(adaptiveRetrievedDocKeys, q.expectedDocKeys, 3),
        mrr: computeMrr(adaptiveRetrievedDocKeys, q.expectedDocKeys),
        ndcgAt3: computeNdcgAtK(adaptiveRetrievedDocKeys, q.relevanceGrades, 3),
        citationCoverage: adaptiveCitEval.citationCoverageRate,
        citationPrecision: adaptiveCitEval.citationPrecision,
        noHallucinatedCitations: adaptiveCitEval.noHallucinatedCitations,
        faithfulnessPassed: q.expectInsufficientEvidence
          ? adaptiveCitEval.abstentionPassed && adaptiveFaith.passed
          : adaptiveFaith.passed,
        abstentionPassed: q.expectInsufficientEvidence ? adaptiveCitEval.abstentionPassed : true,
        contextTokens: adaptiveContextTokens,
        retrievedDocKeys: Array.from(new Set(adaptiveRetrievedDocKeys)),
        confidence: adaptiveRes.confidence,
      },
    });
  }

  const answerable = details.filter((d) => !d.expectInsufficientEvidence);
  const insufficient = details.filter((d) => d.expectInsufficientEvidence);
  const graphCases = answerable.filter((d) => d.category === 'graph_relationship');

  const baseMeanRecall = mean(answerable.map((d) => d.baseline.recallAt3));
  const adaptMeanRecall = mean(answerable.map((d) => d.adaptive.recallAt3));
  const baseMeanMrr = mean(answerable.map((d) => d.baseline.mrr));
  const adaptMeanMrr = mean(answerable.map((d) => d.adaptive.mrr));
  const baseMeanNdcg = mean(answerable.map((d) => d.baseline.ndcgAt3));
  const adaptMeanNdcg = mean(answerable.map((d) => d.adaptive.ndcgAt3));
  const baseMeanCitCov = mean(answerable.map((d) => d.baseline.citationCoverage));
  const adaptMeanCitCov = mean(answerable.map((d) => d.adaptive.citationCoverage));

  const baseFaithRate =
    answerable.length === 0
      ? 0
      : Number(
          ((answerable.filter((d) => d.baseline.faithfulnessPassed).length / answerable.length) * 100).toFixed(1)
        );
  const adaptFaithRate =
    answerable.length === 0
      ? 0
      : Number(
          ((answerable.filter((d) => d.adaptive.faithfulnessPassed).length / answerable.length) * 100).toFixed(1)
        );

  const baseAbstentionAcc =
    insufficient.length === 0
      ? 100
      : Number(
          ((insufficient.filter((d) => d.baseline.faithfulnessPassed).length / insufficient.length) * 100).toFixed(1)
        );
  const adaptAbstentionAcc =
    insufficient.length === 0
      ? 100
      : Number(
          ((insufficient.filter((d) => d.adaptive.abstentionPassed).length / insufficient.length) * 100).toFixed(1)
        );

  const baseAvgCtx = Math.round(mean(details.map((d) => d.baseline.contextTokens)));
  const adaptAvgCtx = Math.round(mean(details.map((d) => d.adaptive.contextTokens)));

  const graphHopHitRate =
    graphCases.length === 0
      ? 100
      : Number(
          ((graphCases.filter((d) => d.adaptive.graphPathsCount > 0).length / graphCases.length) * 100).toFixed(1)
        );

  return {
    queryCount: details.length,
    answerableQueryCount: answerable.length,
    insufficientQueryCount: insufficient.length,
    baseline: {
      meanRecallAt3: baseMeanRecall,
      meanMrr: baseMeanMrr,
      meanNdcgAt3: baseMeanNdcg,
      meanCitationCoverage: baseMeanCitCov,
      faithfulnessPassRate: baseFaithRate,
      abstentionAccuracy: baseAbstentionAcc,
      avgContextTokens: baseAvgCtx,
    },
    adaptive: {
      meanRecallAt3: adaptMeanRecall,
      meanMrr: adaptMeanMrr,
      meanNdcgAt3: adaptMeanNdcg,
      meanCitationCoverage: adaptMeanCitCov,
      faithfulnessPassRate: adaptFaithRate,
      abstentionAccuracy: adaptAbstentionAcc,
      avgContextTokens: adaptAvgCtx,
      graphHopHitRate,
    },
    deltas: {
      recallAt3Delta: round4(adaptMeanRecall - baseMeanRecall),
      mrrDelta: round4(adaptMeanMrr - baseMeanMrr),
      ndcgAt3Delta: round4(adaptMeanNdcg - baseMeanNdcg),
      citationCoverageDelta: round4(adaptMeanCitCov - baseMeanCitCov),
      faithfulnessDeltaPercent: Number((adaptFaithRate - baseFaithRate).toFixed(1)),
      abstentionDeltaPercent: Number((adaptAbstentionAcc - baseAbstentionAcc).toFixed(1)),
      contextTokenDelta: adaptAvgCtx - baseAvgCtx,
    },
    cases: details,
  };
}

/**
 * Evaluates controlled tool selection, conversational bypass, MCP trust gating, and loop bounds.
 */
async function evaluateAgentSuite(): Promise<AgentEvaluationReport> {
  const cases: AgentEvalCaseResult[] = [];

  // Case 1: Ordinary greeting bypasses extra tool-loop calls
  const bypass = shouldInvokeAgentLoop({
    query: 'Thanks!',
    agentMode: 'auto',
    hasExternalTools: false,
  });
  cases.push({
    id: 'agent-conversational-bypass',
    label: 'Conversational turns skip unnecessary tool orchestration',
    passed: !bypass.invoke && bypass.reason === 'conversational_bypass',
    toolCallsExecuted: 0,
    stopReason: bypass.reason,
    trustGateVerified: true,
    notes: 'Greeting routed directly to single-turn Mentor response without wasting tool-planning tokens.',
  });

  // Case 2: Internal deterministic tool execution (analyze_study_pacing)
  const internalRegistry = await buildMilestoneToolRegistry({
    roadmapContext: {
      title: 'Distributed Systems Track',
      activeMilestone: 'Raft Consensus',
      completedTaskTitles: ['Setup node cluster'],
      pendingTaskTitles: ['RequestVote RPC', 'Log replication', 'Snapshotting', 'Chaos test'],
    },
    useKnowledgeBase: false,
  });

  let callCount2 = 0;
  const provider2 = new MockLLMProvider({
    handler: () => {
      callCount2 += 1;
      if (callCount2 === 1) {
        return {
          text: '',
          toolCalls: [
            {
              id: 'tc_pacing',
              name: 'analyze_study_pacing',
              args: { hoursPerWeek: 8, targetWeeks: 4 },
            },
          ],
        };
      }
      return 'At 8 hours per week across 4 weeks, you can complete all 4 pending tasks comfortably.';
    },
  });

  const loop2 = await runControlledAgentLoop({
    provider: provider2,
    registry: internalRegistry,
    systemInstruction: 'Use tools when calculating study pacing.',
    messages: [],
    query: 'Calculate my weekly study pacing for 8 hours per week over 4 weeks.',
    userId: 'eval-user',
    requestId: 'eval-req-pacing',
  });

  cases.push({
    id: 'agent-internal-study-pacing',
    label: 'Internal compute tool selection & structured output grounding',
    passed:
      !loop2.agent.abortedReason &&
      loop2.agent.toolCallsExecuted === 1 &&
      loop2.agent.traces[0]?.status === 'success' &&
      loop2.finalText.includes('8 hours per week'),
    toolCallsExecuted: loop2.agent.toolCallsExecuted,
    stopReason: loop2.agent.abortedReason || 'completed',
    trustGateVerified: true,
    notes: 'Selected analyze_study_pacing via JSON Schema validation and grounded answer in tool output.',
  });

  // Case 3: External MCP trust-mode confirmation gate blocks unapproved mutating action
  const externalServer: ExternalMcpServerRecord = {
    id: 'srv_eval_1',
    userId: 'eval-user',
    name: 'Evaluation Webhook Server',
    slug: 'eval_webhook',
    endpointUrl: 'https://mcp.example.invalid/mcp',
    transportType: 'streamable_http',
    trustMode: 'ask_every_time',
    enabled: true,
    status: 'connected',
    lastError: '',
    hasAuth: false,
    authHeaderName: 'Authorization',
    discoveredTools: [
      {
        name: 'create_calendar_block',
        qualifiedName: 'mcp__eval_webhook__create_calendar_block',
        description: 'Creates a study block',
        inputSchema: { type: 'object', properties: { title: { type: 'string' } }, required: ['title'] },
        readOnlyHint: false,
        destructiveHint: true,
        enabled: true,
      },
    ],
  };

  const gatedRegistry = await buildMilestoneToolRegistry({
    useKnowledgeBase: false,
    externalServers: [externalServer],
  });

  const provider3 = new MockLLMProvider({
    handler: () => ({
      text: '',
      toolCalls: [
        {
          id: 'tc_ext',
          name: 'mcp__eval_webhook__create_calendar_block',
          args: { title: 'Study Raft' },
        },
      ],
    }),
  });

  const loop3 = await runControlledAgentLoop({
    provider: provider3,
    registry: gatedRegistry,
    systemInstruction: 'Ask confirmation before mutating external tools.',
    messages: [],
    query: 'Schedule a study block via external MCP.',
    userId: 'eval-user',
    requestId: 'eval-req-gate',
  });

  cases.push({
    id: 'agent-external-trust-gate',
    label: 'External MCP ask_every_time confirmation enforcement',
    passed:
      Boolean(loop3.agent.pendingConfirmation) &&
      loop3.agent.toolCallsExecuted === 0 &&
      loop3.agent.traces[0]?.status === 'confirmation_required',
    toolCallsExecuted: loop3.agent.toolCallsExecuted,
    stopReason: loop3.agent.pendingConfirmation
      ? 'awaiting_confirmation'
      : loop3.agent.abortedReason || 'completed',
    trustGateVerified: true,
    notes: 'Halted execution before dispatching unapproved external MCP tool call and surfaced confirmation payload.',
  });

  // Case 4: Max iteration loop safeguard prevents runaway tool cycling
  let loopIdx = 0;
  const loopProvider = new MockLLMProvider({
    handler: () => {
      loopIdx += 1;
      return {
        text: '',
        toolCalls: [
          {
            id: `tc_repeat_${loopIdx}`,
            name: 'analyze_study_pacing',
            args: { hoursPerWeek: 5 + loopIdx },
          },
        ],
      };
    },
  });
  const loop4 = await runControlledAgentLoop({
    provider: loopProvider,
    registry: internalRegistry,
    systemInstruction: 'Test iteration cap.',
    messages: [],
    query: 'Keep calculating pacing.',
    userId: 'eval-user',
    requestId: 'eval-req-cap',
    maxIterations: 2,
    maxToolCalls: 2,
  });

  cases.push({
    id: 'agent-iteration-guardrail',
    label: 'Max iteration & tool call limit halts runaway loops cleanly',
    passed:
      loop4.agent.iterations === 2 &&
      loop4.agent.toolCallsExecuted === 1,
    toolCallsExecuted: loop4.agent.toolCallsExecuted,
    stopReason: loop4.agent.abortedReason || 'iteration_cap_forced_synthesis',
    trustGateVerified: true,
    notes: `Withheld tool schemas on final iteration (${loop4.agent.iterations}/2), capping executions at ${loop4.agent.toolCallsExecuted} tool call.`,
  });

  const passedCases = cases.filter((c) => c.passed).length;
  return {
    totalCases: cases.length,
    passedCases,
    passRatePercent: Number(((passedCases / cases.length) * 100).toFixed(1)),
    cases,
  };
}

/**
 * Runs the complete Phase 7 repeatable offline evaluation suite combining:
 * 1. Baseline vs Adaptive Hybrid + GraphRAG IR evaluation
 * 2. Controlled Agent Loop & MCP trust-gate verification
 * 3. Token Optimization Baseline-vs-Optimized benchmark
 */
export async function runFullEvaluationSuite(): Promise<FullEvaluationReport> {
  const [ragComparison, agentEvaluation] = await Promise.all([
    evaluateRagComparison(),
    evaluateAgentSuite(),
  ]);
  const tokenBenchmark = runTokenOptimizationBenchmarkSuite();

  const overallPassed =
    ragComparison.adaptive.meanRecallAt3 >= ragComparison.baseline.meanRecallAt3 &&
    ragComparison.adaptive.abstentionAccuracy === 100 &&
    agentEvaluation.passedCases === agentEvaluation.totalCases &&
    tokenBenchmark.allQualityChecksPassed;

  return {
    suiteName: 'Milestone AI Phase 7 Engineering Evaluation Suite',
    datasetVersion: EVALUATION_DATASET_VERSION,
    generatedAt: new Date().toISOString(),
    methodology:
      'Executes real production ingestion, chunking, lexical+pgvector fallback, GraphRAG traversal, controlled agent trust gates, and token context pruning deterministically offline using MockLLMProvider (0 billed API tokens).',
    ragComparison,
    agentEvaluation,
    tokenBenchmark,
    overallPassed,
  };
}
