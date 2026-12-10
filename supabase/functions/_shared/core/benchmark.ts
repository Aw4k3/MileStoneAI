// supabase/functions/_shared/core/benchmark.ts
// Reproducible baseline-vs-optimized benchmark suite measuring token savings AND fact/quality retention.

import { AdaptiveTokenManager } from './contextOptimizer.ts';
import { DefaultModelRouter, classifyQueryComplexity } from './models.ts';
import { buildMentorPromptPair } from './promptTemplates.ts';
import { BaselineTokenManager, computeIndicativeCostUsd } from './tokenEstimator.ts';
import type {
  BenchmarkCaseResult,
  BenchmarkSuiteReport,
  ContextMessageInput,
  RetrievedChunk,
} from './types.ts';

function checkRequiredFacts(haystack: string, facts: string[]): { total: number; retained: number } {
  const lower = haystack.toLowerCase();
  let retained = 0;
  for (const f of facts) {
    if (lower.includes(f.toLowerCase())) {
      retained += 1;
    }
  }
  return { total: facts.length, retained };
}

function buildCaseMetrics(params: {
  id: string;
  label: string;
  category: BenchmarkCaseResult['category'];
  baselineInputTokens: number;
  optimizedInputTokens: number;
  baselineModel: string;
  optimizedModel: string;
  assumedOutputTokens: number;
  requiredFacts: string[];
  outputHaystack: string;
  extraQualityCheck: boolean;
  notes: string;
}): BenchmarkCaseResult {
  const safeBase = Math.max(1, params.baselineInputTokens);
  const tokensSaved = Math.max(0, params.baselineInputTokens - params.optimizedInputTokens);
  const savingsPercent = Number(((tokensSaved / safeBase) * 100).toFixed(1));
  const factCheck = checkRequiredFacts(params.outputHaystack, params.requiredFacts);
  const factRetentionRate =
    factCheck.total > 0 ? Number(((factCheck.retained / factCheck.total) * 100).toFixed(1)) : 100;

  return {
    id: params.id,
    label: params.label,
    category: params.category,
    baselineInputTokens: params.baselineInputTokens,
    optimizedInputTokens: params.optimizedInputTokens,
    tokensSaved,
    savingsPercent,
    baselineEstimatedCostUsd: computeIndicativeCostUsd(
      params.baselineModel,
      params.baselineInputTokens,
      params.assumedOutputTokens
    ),
    optimizedEstimatedCostUsd: computeIndicativeCostUsd(
      params.optimizedModel,
      params.optimizedInputTokens,
      params.assumedOutputTokens
    ),
    requiredFactsTotal: factCheck.total,
    requiredFactsRetained: factCheck.retained,
    factRetentionRate,
    qualityPassed: factCheck.retained === factCheck.total && params.extraQualityCheck,
    notes: params.notes,
  };
}

export function runTokenOptimizationBenchmarkSuite(): BenchmarkSuiteReport {
  const baselineMgr = new BaselineTokenManager();
  const adaptiveMgr = new AdaptiveTokenManager();
  const router = new DefaultModelRouter();
  const cases: BenchmarkCaseResult[] = [];

  // Case 1: Long noisy debugging chat with accidental duplicates & early technical constraints
  const noisyMessages: ContextMessageInput[] = [
    {
      role: 'user',
      content:
        'Constraint reminder: we are using Postgres 17 RLS, our target deadline is 2027-01-15, and we must avoid paid Redis instances to keep infra 100% free.',
    },
    {
      role: 'assistant',
      content:
        'Understood. Keeping everything inside Supabase Postgres 17 RLS with zero paid Redis dependencies.',
    },
    {
      role: 'user',
      content:
        'Here is an old build log dump:\n' +
        Array.from({ length: 18 }, (_, i) => `INFO step ${i + 1}: vite transform chunk_${i}.js OK 12ms`).join('\n'),
    },
    {
      role: 'assistant',
      content:
        'That old build log looks clean. Now let us focus on indexing the chat table cleanly.\n' +
        'Additional explanation block '.repeat(26),
    },
    {
      role: 'user',
      content: 'Should we add idx_chat_messages on (roadmap_id, created_at) for fast history loads?',
    },
    {
      role: 'user',
      content: 'Should we add idx_chat_messages on (roadmap_id, created_at) for fast history loads?',
    },
    {
      role: 'assistant',
      content: 'Yes, indexing (roadmap_id, created_at) avoids sequential scans on multi-turn chats.',
    },
    {
      role: 'user',
      content: 'How should I query only the last 20 turns efficiently while preserving our Postgres 17 RLS rules?',
    },
  ];

  const promptPair1 = buildMentorPromptPair(
    {
      roadmapContext: {
        title: 'Supabase Backend Mastery',
        goalSummary: 'Build multi-tenant apps on Supabase Free Tier.',
        overallProgressPercent: 55,
        activeMilestone: 'Indexing & Row Level Security',
        pendingTaskTitles: ['Verify RLS policies', 'Benchmark composite index'],
      },
      persona: 'tutor',
    },
    { complexity: 'standard' }
  );

  const base1 = baselineMgr.optimizeContext({
    systemInstruction: promptPair1.baselineSystemInstruction,
    messages: noisyMessages,
  });
  const opt1 = adaptiveMgr.optimizeContext({
    systemInstruction: promptPair1.optimizedSystemInstruction,
    baselineSystemInstruction: promptPair1.baselineSystemInstruction,
    messages: noisyMessages,
    query: noisyMessages[noisyMessages.length - 1].content,
    maxHistoryTokens: 200,
    complexity: 'standard',
  });

  const haystack1 = `${opt1.systemInstruction}\n${opt1.messages.map((m) => m.text).join('\n')}`;
  cases.push(
    buildCaseMetrics({
      id: 'noisy-debugging-session',
      label: 'Multi-turn history pruning, dedup & constraint memory',
      category: 'chat_history',
      baselineInputTokens: base1.breakdown.inputTokens,
      optimizedInputTokens: opt1.breakdown.inputTokens,
      baselineModel: 'gemini-3-flash-preview',
      optimizedModel: 'gemini-3-flash-preview',
      assumedOutputTokens: 350,
      requiredFacts: ['Postgres 17', '2027-01-15', 'paid Redis', 'idx_chat_messages'],
      outputHaystack: haystack1,
      extraQualityCheck:
        opt1.optimizationStats.dedupedTurns >= 1 &&
        opt1.optimizationStats.prunedTurns >= 1 &&
        opt1.messages.length >= 2,
      notes: `Deduped ${opt1.optimizationStats.dedupedTurns} duplicate turn(s), pruned ${opt1.optimizationStats.prunedTurns} older turns into ${opt1.preservedFacts.length} preserved constraint(s).`,
    })
  );

  // Case 2: Heavy roadmap checklist + simple factual lookup
  const heavyPayload = {
    roadmapContext: {
      title: 'Distributed Systems & Go',
      goalSummary:
        'Design fault-tolerant services with Raft consensus, reproducible benchmarks, automated CI pipelines, and observability tracing.',
      overallProgressPercent: 72,
      activeMilestone: 'Raft Leader Election',
      milestoneDescription:
        'Implement randomized election timeouts, term persistence, and vote safety guarantees cleanly in Go.',
      learningObjectives: [
        'State transitions',
        'Term monotonicity',
        'Randomized timers',
        'Split vote resolution',
        'Log matching property',
      ],
      completedTaskTitles: [
        'Setup Go module',
        'Write RPC transport harness',
        'Define AppendEntries structs',
        'Implement heartbeat timer',
        'Build unit test cluster',
        'Measure tick latency',
      ],
      pendingTaskTitles: ['Implement RequestVote RPC', 'Verify split-vote convergence test'],
      practicalExercises: ['Simulate 3-node partition', 'Trace term bumps under packet loss'],
      projects: ['Mini KV Store on Raft'],
    },
    persona: 'tutor',
  };

  const simpleQuery = 'What is the purpose of randomized election timeouts?';
  const complexity2 = classifyQueryComplexity(simpleQuery, 2);
  const promptPair2 = buildMentorPromptPair(heavyPayload, { complexity: complexity2 });
  const opt2 = adaptiveMgr.optimizeContext({
    systemInstruction: promptPair2.optimizedSystemInstruction,
    baselineSystemInstruction: promptPair2.baselineSystemInstruction,
    messages: [{ role: 'user', content: simpleQuery }],
    complexity: complexity2,
  });
  const base2 = baselineMgr.optimizeContext({
    systemInstruction: promptPair2.baselineSystemInstruction,
    messages: [{ role: 'user', content: simpleQuery }],
  });

  const routeSimple = router.selectModels({
    task: 'mentor_chat',
    complexity: complexity2,
    routingMode: 'auto',
  });

  cases.push(
    buildCaseMetrics({
      id: 'prefix-prompt-slimming',
      label: 'Prefix-first system prompt slimming on simple lookup',
      category: 'prompt_compression',
      baselineInputTokens: base2.breakdown.inputTokens,
      optimizedInputTokens: opt2.breakdown.inputTokens,
      baselineModel: 'gemini-3-flash-preview',
      optimizedModel: routeSimple.primaryModel,
      assumedOutputTokens: 160,
      requiredFacts: ['Distributed Systems & Go', 'Raft Leader Election', 'Implement RequestVote RPC'],
      outputHaystack: opt2.systemInstruction,
      extraQualityCheck: complexity2 === 'simple' && routeSimple.primaryModel.includes('lite'),
      notes: `Classified complexity='${complexity2}', routed to ${routeSimple.primaryModel} (maxOutputTokens=${routeSimple.maxOutputTokens}), replaced verbose completed task list with compact count.`,
    })
  );

  // Case 3: Redundant / overlapping RAG chunks within dynamic budget
  const chunks: RetrievedChunk[] = [
    {
      chunkId: 'c1',
      documentId: 'd1',
      documentTitle: 'Rust Tokio Documentation',
      content:
        'Tokio provides tokio::sync::mpsc for bounded multi-producer single-consumer async channels with explicit backpressure.',
      score: 0.94,
      strategy: 'hybrid',
      metadata: {},
    },
    {
      chunkId: 'c2',
      documentId: 'd1',
      documentTitle: 'Rust Tokio Documentation',
      content:
        'Tokio includes tokio::sync::mpsc for bounded multi-producer single-consumer async channels supporting explicit backpressure handling.',
      score: 0.89,
      strategy: 'hybrid',
      metadata: {},
    },
    {
      chunkId: 'c3',
      documentId: 'd2',
      documentTitle: 'Supabase Vector Guide',
      content:
        'Use pgvector HNSW or IVFFlat cosine similarity indexes on 768-dimensional embeddings generated by gemini-embedding-001. ' +
        'Repeated filler prose about configuration maintenance and peripheral deployment tips. '.repeat(8),
      score: 0.82,
      strategy: 'dense_vector',
      metadata: {},
    },
  ];

  const base3 = baselineMgr.optimizeContext({
    systemInstruction: 'Cite sources accurately.',
    messages: [{ role: 'user', content: 'Compare Tokio mpsc channels and pgvector 768 dims.' }],
    retrievedChunks: chunks,
  });
  const opt3 = adaptiveMgr.optimizeContext({
    systemInstruction: 'Cite sources accurately.',
    messages: [{ role: 'user', content: 'Compare Tokio mpsc channels and pgvector 768 dims.' }],
    retrievedChunks: chunks,
    query: 'Tokio mpsc channels pgvector 768 dimensions',
    maxContextTokens: 120,
    complexity: 'standard',
  });

  cases.push(
    buildCaseMetrics({
      id: 'redundant-rag-chunks',
      label: 'Overlapping retrieved chunk deduplication & budgeting',
      category: 'rag_context',
      baselineInputTokens: base3.breakdown.inputTokens,
      optimizedInputTokens: opt3.breakdown.inputTokens,
      baselineModel: 'gemini-3.5-flash',
      optimizedModel: 'gemini-3.5-flash',
      assumedOutputTokens: 250,
      requiredFacts: ['Rust Tokio Documentation', 'tokio::sync::mpsc', 'pgvector'],
      outputHaystack: opt3.assembledContext,
      extraQualityCheck: opt3.optimizationStats.chunksDeduped >= 1 && opt3.optimizationStats.chunksKept === 2,
      notes: `Removed ${opt3.optimizationStats.chunksDeduped} near-duplicate overlapping chunk and compressed filler prose while keeping both distinct cited sources.`,
    })
  );

  // Case 4: Complex architectural query preserves strong reasoning routing
  const complexQuery =
    'Compare transactional outbox vs CDC debouncing under network partitions and refactor this async queue worker:\n```ts\nasync function flush() {}\n```';
  const complexity4 = classifyQueryComplexity(complexQuery, 4);
  const routeComplex = router.selectModels({
    task: 'mentor_chat',
    complexity: complexity4,
    routingMode: 'auto',
  });
  const base4Prompt = buildMentorPromptPair(heavyPayload, { complexity: 'complex' });
  const opt4 = adaptiveMgr.optimizeContext({
    systemInstruction: base4Prompt.optimizedSystemInstruction,
    baselineSystemInstruction: base4Prompt.baselineSystemInstruction,
    messages: [{ role: 'user', content: complexQuery }],
    complexity: complexity4,
  });
  const base4 = baselineMgr.optimizeContext({
    systemInstruction: base4Prompt.baselineSystemInstruction,
    messages: [{ role: 'user', content: complexQuery }],
  });

  cases.push(
    buildCaseMetrics({
      id: 'complexity-model-routing',
      label: 'Complex architecture prompt retains strong model & key scope',
      category: 'routing',
      baselineInputTokens: base4.breakdown.inputTokens,
      optimizedInputTokens: opt4.breakdown.inputTokens,
      baselineModel: 'gemini-3.1-pro-preview',
      optimizedModel: routeComplex.primaryModel,
      assumedOutputTokens: 600,
      requiredFacts: ['Raft Leader Election', 'RequestVote RPC', 'transactional outbox'],
      outputHaystack: `${opt4.systemInstruction}\n${opt4.messages.map((m) => m.text).join('\n')}`,
      extraQualityCheck: complexity4 === 'complex' && routeComplex.primaryModel.includes('pro'),
      notes: `Detected complexity='${complexity4}' and preserved Pro routing (${routeComplex.primaryModel}) while still trimming static template overhead.`,
    })
  );

  const totalBaselineTokens = cases.reduce((s, c) => s + c.baselineInputTokens, 0);
  const totalOptimizedTokens = cases.reduce((s, c) => s + c.optimizedInputTokens, 0);
  const totalTokensSaved = Math.max(0, totalBaselineTokens - totalOptimizedTokens);
  const overallSavingsPercent = Number(
    ((totalTokensSaved / Math.max(1, totalBaselineTokens)) * 100).toFixed(1)
  );
  const averageFactRetentionRate = Number(
    (cases.reduce((s, c) => s + c.factRetentionRate, 0) / cases.length).toFixed(1)
  );

  return {
    generatedAt: new Date().toISOString(),
    methodology:
      'Deterministic baseline-vs-optimized comparison using shared estimateTextTokens() (ceil(chars/4)) on identical input scenarios; indicative USD cost computed from MODEL_CATALOG reference rates while Google AI Studio Free Tier bills $0.',
    totalBaselineTokens,
    totalOptimizedTokens,
    totalTokensSaved,
    overallSavingsPercent,
    averageFactRetentionRate,
    allQualityChecksPassed: cases.every((c) => c.qualityPassed),
    cases,
  };
}
