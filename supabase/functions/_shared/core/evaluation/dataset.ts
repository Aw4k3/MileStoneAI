// supabase/functions/_shared/core/evaluation/dataset.ts
// Repeatable Phase 7 evaluation corpus & representative query dataset across IR, GraphRAG, abstention, and agent tasks.

import type { DocumentSourceType } from '../types.ts';

export type EvaluationQueryCategory =
  | 'basic_retrieval'
  | 'exact_factual'
  | 'multi_document'
  | 'graph_relationship'
  | 'ambiguous'
  | 'insufficient_evidence';

export interface EvaluationCorpusDocument {
  key: string;
  title: string;
  sourceType: DocumentSourceType;
  content: string;
}

export interface EvaluationQueryCase {
  id: string;
  label: string;
  category: EvaluationQueryCategory;
  query: string;
  expectedDocKeys: string[];
  relevanceGrades: Record<string, number>;
  requiredFacts: string[];
  forbiddenClaims?: string[];
  expectInsufficientEvidence?: boolean;
  expectedStrategyHint?: string;
}

export const EVALUATION_DATASET_VERSION = '1.0.0';

export const EVALUATION_CORPUS: EvaluationCorpusDocument[] = [
  {
    key: 'doc_auth',
    title: 'Zero-Trust Session Architecture',
    sourceType: 'markdown',
    content: [
      '# Zero-Trust Session Architecture',
      '',
      'All API traffic authenticates with short-lived access tokens (`15 minutes` TTL) issued via OAuth2 PKCE.',
      '',
      '## Verification Pipeline',
      '`JwtVerifier` validates `SessionToken` signatures against the rotating `JwksKeyring` before checking `RevocationList` entries in Redis.',
      'Legacy static API keys in client bundles are forbidden under security policy SEC-104.',
    ].join('\n'),
  },
  {
    key: 'doc_gateway',
    title: 'Edge Rate Limiter & Quota Shield',
    sourceType: 'markdown',
    content: [
      '# Edge Rate Limiter & Quota Shield',
      '',
      'The Edge Gateway enforces sliding-window quotas (`60 requests/min` per user) using atomic Redis counters.',
      'When abusive replay spikes occur, `RevocationList` triggers `QuotaThrottle` immediately to block credential stuffing bursts and emits HTTP `429 Retry-After` headers with jitter.',
      '## Overflow Handling',
      'Throttled callers wait exponentially starting at `500ms` before reconnecting.',
    ].join('\n'),
  },
  {
    key: 'doc_tok_sync',
    title: 'Async Worker Backpressure Playbook',
    sourceType: 'markdown',
    content: [
      '# Async Worker Backpressure Playbook',
      '',
      'High-throughput telemetry workers run bounded Rust `tokio::sync::mpsc` queues with explicit `capacity: 128` slots per shard.',
      'A `Semaphore` caps concurrent upstream HTTP writes at 8 permits, while transient failures use exponential jitter backoff (`base 250ms`, `max 8000ms`).',
      'Dropping unbounded buffers prevents OOM kills during ingestion spikes.',
    ].join('\n'),
  },
  {
    key: 'doc_postgres_vec',
    title: 'pgvector & Lexical Hybrid Indexing',
    sourceType: 'markdown',
    content: [
      '# pgvector & Lexical Hybrid Indexing',
      '',
      'Semantic similarity search uses PostgreSQL `pgvector` HNSW indexes (`m = 16`, `ef_construction = 64`) over normalized `768`-dimensional vectors from `gemini-embedding-001`.',
      '## Exact Error & Symbol Search',
      'Exact symbol lookups such as `ERR_TOKEN_BUDGET_EXCEEDED` or SQLSTATE error codes bypass approximate vector loss using a Postgres `tsvector` GIN lexical index combined via reciprocal scoring.',
    ].join('\n'),
  },
  {
    key: 'doc_syllabus',
    title: 'Distributed Consensus Learning Track',
    sourceType: 'markdown',
    content: [
      '# Distributed Consensus Learning Track',
      '',
      '## Milestone 1: Raft Leader Election',
      'Implement randomized election timeouts (`150ms-300ms`), `RequestVote RPC` quorum rules, and term monotonicity.',
      '## Milestone 2: Log Replication',
      'Enforce leader `AppendEntries` consistency checks, commit index advancement, and snapshot compaction.',
    ].join('\n'),
  },
];

export const EVALUATION_QUERIES: EvaluationQueryCase[] = [
  {
    id: 'eval_basic_backpressure',
    label: 'Basic factual retrieval (bounded channel capacity & backoff)',
    category: 'basic_retrieval',
    query: 'What channel capacity and backoff settings does the async worker playbook recommend?',
    expectedDocKeys: ['doc_tok_sync'],
    relevanceGrades: { doc_tok_sync: 3 },
    requiredFacts: ['capacity: 128', '250ms', 'tokio::sync::mpsc'],
  },
  {
    id: 'eval_exact_symbol_err',
    label: 'Exact symbol lookup (ERR_TOKEN_BUDGET_EXCEEDED)',
    category: 'exact_factual',
    query: 'Which PostgreSQL index handles exact symbol `ERR_TOKEN_BUDGET_EXCEEDED` lookup?',
    expectedDocKeys: ['doc_postgres_vec'],
    relevanceGrades: { doc_postgres_vec: 3 },
    requiredFacts: ['tsvector', 'ERR_TOKEN_BUDGET_EXCEEDED'],
    expectedStrategyHint: 'lexical',
  },
  {
    id: 'eval_exact_policy_code',
    label: 'Exact policy reference (SEC-104 token TTL)',
    category: 'exact_factual',
    query: 'What access token TTL and `SEC-104` policy rule does OAuth2 PKCE use?',
    expectedDocKeys: ['doc_auth'],
    relevanceGrades: { doc_auth: 3 },
    requiredFacts: ['15 minutes', 'SEC-104'],
  },
  {
    id: 'eval_multi_doc_stack',
    label: 'Multi-document architecture synthesis (pgvector + tokio)',
    category: 'multi_document',
    query: 'Compare the embedding dimensions for pgvector HNSW and tokio mpsc channel capacity.',
    expectedDocKeys: ['doc_postgres_vec', 'doc_tok_sync'],
    relevanceGrades: { doc_postgres_vec: 2, doc_tok_sync: 2 },
    requiredFacts: ['768', 'HNSW', 'capacity: 128'],
  },
  {
    id: 'eval_graph_multihop_security',
    label: 'Multi-hop GraphRAG query (JwtVerifier -> RevocationList -> QuotaThrottle)',
    category: 'graph_relationship',
    query: 'How does JwtVerifier relate to QuotaThrottle across the security docs?',
    expectedDocKeys: ['doc_auth', 'doc_gateway'],
    relevanceGrades: { doc_auth: 3, doc_gateway: 3 },
    requiredFacts: ['JwtVerifier', 'RevocationList', 'QuotaThrottle'],
    expectedStrategyHint: 'graph',
  },
  {
    id: 'eval_ambiguous_short',
    label: 'Ambiguous short query expansion & quota behavior',
    category: 'ambiguous',
    query: 'bursts 429 retry',
    expectedDocKeys: ['doc_gateway'],
    relevanceGrades: { doc_gateway: 3 },
    requiredFacts: ['429', '60 requests/min'],
  },
  {
    id: 'eval_insufficient_mars',
    label: 'Out-of-corpus query (strict insufficient-evidence abstention)',
    category: 'insufficient_evidence',
    query: 'What is the Quantum Entanglement Billing Protocol tariff on Mars orbital relays?',
    expectedDocKeys: [],
    relevanceGrades: {},
    requiredFacts: [],
    forbiddenClaims: ['$99', 'per orbital jump', 'tariffs are billed in helium'],
    expectInsufficientEvidence: true,
  },
];
