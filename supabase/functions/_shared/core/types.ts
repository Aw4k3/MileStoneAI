// supabase/functions/_shared/core/types.ts
// Foundational platform contracts shared across runtime adapters (Edge, Client, CLI, Tests).

export type ModelTier = 'lite' | 'flash' | 'pro';

export type RoutingMode = 'auto' | 'eco' | 'balanced' | 'pro';

export type TaskComplexity = 'simple' | 'standard' | 'complex';

export type CapabilityTask =
  | 'title_generation'
  | 'duration_estimation'
  | 'blueprint_compile'
  | 'mentor_chat'
  | 'micro_quiz'
  | 'schedule_rebalance'
  | 'query_classification'
  | 'summarization'
  | 'embedding';

export type ProviderId = 'google_gemini' | 'mock';

export interface ModelConfig {
  id: string;
  provider: ProviderId;
  tier: ModelTier;
  label: string;
  supportsJsonMode: boolean;
  supportsStreaming: boolean;
  supportsToolCalling: boolean;
  supportsEmbeddings: boolean;
  maxOutputTokens: number;
  contextWindow: number;
  freeTierRpmNote: string;
  /** Indicative list USD per 1M input tokens (for optional benchmark estimation; free tier = $0 billed). */
  referenceInputUsdPer1M: number;
  /** Indicative list USD per 1M output tokens (for optional benchmark estimation; free tier = $0 billed). */
  referenceOutputUsdPer1M: number;
  retired?: boolean;
}

export interface TokenUsageBreakdown {
  inputTokens: number;
  outputTokens: number;
  cachedInputTokens: number;
  thoughtsTokens: number;
  totalTokens: number;
  source: 'provider' | 'estimated';
  systemTokens?: number;
  historyTokens?: number;
  retrievedContextTokens?: number;
  toolTokens?: number;
  baselineInputTokens?: number;
  estimatedSavedTokens?: number;
  estimatedCostUsd: number;
}

export interface LLMToolDeclaration {
  name: string;
  description: string;
  parameters: JsonSchemaObject;
}

export interface LLMToolCall {
  id?: string;
  name: string;
  args: Record<string, unknown>;
}

export interface LLMToolResultPart {
  name: string;
  response: Record<string, unknown>;
}

export interface ChatTurnMessage {
  role: 'user' | 'model';
  text: string;
  toolCalls?: LLMToolCall[];
  toolResults?: LLMToolResultPart[];
}

export interface LLMGenerateRequest {
  task: CapabilityTask;
  prompt?: string;
  messages?: ChatTurnMessage[];
  systemInstruction?: string;
  temperature?: number;
  maxOutputTokens?: number;
  expectJson?: boolean;
  tools?: LLMToolDeclaration[];
  preferredModel?: string;
  modelTier?: ModelTier | 'auto';
  routingMode?: RoutingMode;
  complexity?: TaskComplexity;
  timeoutMs?: number;
  singleModel?: boolean;
  signal?: AbortSignal;
}

export interface LLMGenerateResponse {
  text: string;
  modelUsed: string;
  attemptErrors: string[];
  latencyMs: number;
  usage: TokenUsageBreakdown;
  toolCalls?: LLMToolCall[];
}

export interface LLMStreamChunk {
  chunk: string;
  done?: boolean;
  modelUsed: string;
  usage?: TokenUsageBreakdown;
}

export interface EmbeddingRequest {
  text: string;
  model?: string;
  outputDimensionality?: number;
  taskType?: 'RETRIEVAL_DOCUMENT' | 'RETRIEVAL_QUERY' | 'SEMANTIC_SIMILARITY';
}

export interface EmbeddingResponse {
  values: number[];
  modelUsed: string;
  dimensions: number;
}

export interface LLMProvider {
  readonly id: ProviderId;
  generate(request: LLMGenerateRequest): Promise<LLMGenerateResponse>;
  generateStream?(request: LLMGenerateRequest): AsyncIterable<LLMStreamChunk>;
  embed?(request: EmbeddingRequest): Promise<EmbeddingResponse>;
  embedBatch?(requests: EmbeddingRequest[]): Promise<EmbeddingResponse[]>;
}

export interface ModelSelectionContext {
  task: CapabilityTask;
  preferredModel?: string;
  requestedTier?: ModelTier | 'auto';
  routingMode?: RoutingMode;
  complexity?: TaskComplexity;
  singleModel?: boolean;
}

export interface ModelSelectionResult {
  models: string[];
  primaryModel: string;
  temperature: number;
  maxOutputTokens: number;
  timeoutMs: number;
  selectionReason: string;
}

export interface ModelRouter {
  selectModels(context: ModelSelectionContext): ModelSelectionResult;
  getCatalog(): readonly ModelConfig[];
  isRetired(modelId: string): boolean;
}

// ---------------------------------------------------------------------------
// Tool Execution & Future MCP Interoperability Contracts
// ---------------------------------------------------------------------------

export type ToolTrustLevel =
  | 'internal_read'
  | 'internal_compute'
  | 'external_mcp_read'
  | 'external_mcp_mutating';

export interface JsonSchemaObject {
  type: 'object';
  properties: Record<string, unknown>;
  required?: string[];
  additionalProperties?: boolean;
}

export interface ToolDefinition {
  name: string;
  description: string;
  inputSchema: JsonSchemaObject;
  trustLevel: ToolTrustLevel;
  requiresConfirmation: boolean;
  timeoutMs: number;
  source?: string;
}

export interface ToolInvocation {
  toolName: string;
  args: Record<string, unknown>;
  callId?: string;
}

export interface ToolExecutionContext {
  userId: string;
  requestId: string;
  confirmed?: boolean;
  signal?: AbortSignal;
}

export interface ToolExecutionResult {
  toolName: string;
  ok: boolean;
  output: unknown;
  error?: string;
  latencyMs: number;
  untrusted: boolean;
}

export interface ToolExecutor {
  listTools(context?: { userId?: string }): Promise<ToolDefinition[]> | ToolDefinition[];
  execute(invocation: ToolInvocation, context: ToolExecutionContext): Promise<ToolExecutionResult>;
}

// ---------------------------------------------------------------------------
// Adaptive Retrieval & GraphRAG Contracts (Target Phase 3/4 Boundaries)
// ---------------------------------------------------------------------------

export type ChunkingStrategy = 'recursive' | 'structure_aware' | 'semantic' | 'fixed_overlap';

export type ChunkingMode = 'auto' | ChunkingStrategy;

export type RetrievalStrategy = 'lexical' | 'dense_vector' | 'hybrid' | 'graph' | 'direct';

export type QueryIntent =
  | 'conversational'
  | 'exact_factual'
  | 'conceptual'
  | 'relational'
  | 'ambiguous'
  | 'general_kb';

export type DocumentSourceType =
  | 'markdown'
  | 'text'
  | 'code'
  | 'json'
  | 'csv'
  | 'url'
  | 'roadmap_note'
  | 'upload';

export interface RetrievalQuery {
  userId: string;
  query: string;
  topK?: number;
  roadmapId?: string;
  strategyHint?: RetrievalStrategy;
  filters?: Record<string, string | boolean>;
  minConfidence?: number;
}

export interface RetrievedChunk {
  chunkId: string;
  documentId: string;
  documentTitle: string;
  content: string;
  score: number;
  strategy: RetrievalStrategy;
  lexicalScore?: number;
  vectorScore?: number;
  sectionTitle?: string;
  pageNumber?: number | null;
  chunkIndex?: number;
  parentChunkIndex?: number | null;
  contentType?: string;
  metadata: Record<string, unknown>;
}

export interface CitationReference {
  index: number;
  chunkId: string;
  documentId: string;
  documentTitle: string;
  sectionTitle?: string;
  pageNumber?: number | null;
  score: number;
}

export type GraphEntityType =
  | 'concept'
  | 'technology'
  | 'pattern'
  | 'component'
  | 'requirement'
  | 'person'
  | 'metric'
  | 'workflow';

export type GraphRelationType =
  | 'USES'
  | 'DEPENDS_ON'
  | 'IMPLEMENTS'
  | 'ENFORCES'
  | 'CONNECTS_TO'
  | 'PART_OF'
  | 'MITIGATES'
  | 'RELATES_TO'
  | 'CO_OCCURS';

export interface GraphEntity {
  id: string;
  name: string;
  normalizedName: string;
  entityType: GraphEntityType;
  description?: string;
  mentionCount: number;
  roadmapId?: string | null;
}

export interface GraphRelationship {
  id: string;
  sourceEntityId: string;
  sourceName?: string;
  targetEntityId: string;
  targetName?: string;
  relationType: GraphRelationType | string;
  weight: number;
  evidenceExcerpt?: string;
  documentId?: string | null;
  chunkId?: string | null;
}

export interface GraphPathTrace {
  entityName: string;
  hopDepth: number;
  pathSummary: string;
  graphScore: number;
}

export interface RetrievalResult {
  strategyUsed: RetrievalStrategy;
  queryIntent?: QueryIntent;
  chunks: RetrievedChunk[];
  citations?: CitationReference[];
  graphPaths?: GraphPathTrace[];
  entitiesMatched?: string[];
  confidence: number;
  insufficientEvidence: boolean;
  fallbackTriggered?: boolean;
  expandedQueries?: string[];
  clarificationHint?: string;
  graphHint?: boolean;
  latencyMs: number;
}

export interface Retriever {
  retrieve(query: RetrievalQuery): Promise<RetrievalResult>;
}

// ---------------------------------------------------------------------------
// Token Management Contracts (Target Phase 2 Expansion)
// ---------------------------------------------------------------------------

export interface ContextMessageInput {
  id?: string;
  role: 'user' | 'assistant' | 'model' | 'system';
  content: string;
}

export interface ContextOptimizationStats {
  optimizationEnabled: boolean;
  complexity: TaskComplexity;
  originalTurns: number;
  keptTurns: number;
  dedupedTurns: number;
  prunedTurns: number;
  compressedTurns: number;
  chunksIn: number;
  chunksKept: number;
  chunksDeduped: number;
  summaryApplied: boolean;
  summaryUpdateNeeded: boolean;
  factsPreservedCount: number;
}

export interface ContextOptimizationInput {
  systemInstruction: string;
  baselineSystemInstruction?: string;
  messages: ContextMessageInput[];
  query?: string;
  maxHistoryTokens?: number;
  retrievedChunks?: RetrievedChunk[];
  maxContextTokens?: number;
  toolDescriptionsText?: string;
  conversationSummary?: string;
  preservedFacts?: string[];
  complexity?: TaskComplexity;
  optimizationEnabled?: boolean;
}

export interface ContextOptimizationResult {
  systemInstruction: string;
  messages: ChatTurnMessage[];
  assembledContext: string;
  estimatedSavedTokens: number;
  baselineInputTokens: number;
  memorySummary: string;
  preservedFacts: string[];
  prunedMessages: ChatTurnMessage[];
  optimizationStats: ContextOptimizationStats;
  breakdown: Pick<
    TokenUsageBreakdown,
    'systemTokens' | 'historyTokens' | 'retrievedContextTokens' | 'toolTokens' | 'inputTokens'
  >;
}

export interface BenchmarkCaseResult {
  id: string;
  label: string;
  category: 'chat_history' | 'prompt_compression' | 'rag_context' | 'routing';
  baselineInputTokens: number;
  optimizedInputTokens: number;
  tokensSaved: number;
  savingsPercent: number;
  baselineEstimatedCostUsd: number;
  optimizedEstimatedCostUsd: number;
  requiredFactsTotal: number;
  requiredFactsRetained: number;
  factRetentionRate: number;
  qualityPassed: boolean;
  notes: string;
}

export interface BenchmarkSuiteReport {
  generatedAt: string;
  methodology: string;
  totalBaselineTokens: number;
  totalOptimizedTokens: number;
  totalTokensSaved: number;
  overallSavingsPercent: number;
  averageFactRetentionRate: number;
  allQualityChecksPassed: boolean;
  cases: BenchmarkCaseResult[];
}

export interface TokenManager {
  estimateTextTokens(text: string): number;
  parseProviderUsage(rawUsage: unknown, modelId: string): TokenUsageBreakdown;
  optimizeContext(input: ContextOptimizationInput): ContextOptimizationResult;
}

// ---------------------------------------------------------------------------
// MCP Client & Controlled Agent Contracts (Phase 6)
// ---------------------------------------------------------------------------

export type ExternalMcpTrustMode =
  | 'ask_every_time'
  | 'trusted_read_only'
  | 'trusted_all'
  | 'disabled';

export interface ExternalMcpToolDescriptor {
  name: string;
  qualifiedName: string;
  description: string;
  inputSchema: JsonSchemaObject;
  readOnlyHint: boolean;
  destructiveHint: boolean;
  enabled: boolean;
}

export interface ExternalMcpServerRecord {
  id: string;
  userId: string;
  name: string;
  slug: string;
  endpointUrl: string;
  transportType: 'streamable_http';
  trustMode: ExternalMcpTrustMode;
  enabled: boolean;
  status: 'pending' | 'connected' | 'error' | 'disabled';
  lastError?: string;
  lastDiscoveredAt?: string | null;
  discoveredTools: ExternalMcpToolDescriptor[];
  hasAuth: boolean;
  authHeaderName: string;
  createdAt?: string;
  updatedAt?: string;
}

export type AgentTraceStatus =
  | 'success'
  | 'error'
  | 'timeout'
  | 'denied'
  | 'confirmation_required';

export interface AgentToolTraceEntry {
  step: number;
  toolName: string;
  qualifiedName: string;
  source: 'internal' | 'external_mcp';
  serverId?: string;
  serverName?: string;
  trustLevel: ToolTrustLevel;
  status: AgentTraceStatus;
  latencyMs: number;
  argsSummary?: string;
  resultSummary?: string;
  error?: string;
}

export interface PendingToolConfirmation {
  confirmationId: string;
  toolName: string;
  qualifiedName: string;
  serverId?: string;
  serverName?: string;
  trustLevel: ToolTrustLevel;
  args: Record<string, unknown>;
  reason: string;
}

export interface ConfirmedToolDecision {
  confirmationId: string;
  qualifiedName: string;
  approved: boolean;
  args?: Record<string, unknown>;
}

export interface AgentExecutionSummary {
  usedAgentLoop: boolean;
  iterations: number;
  toolCallsExecuted: number;
  externalMcpCalls: number;
  selectionReason?: string;
  traces: AgentToolTraceEntry[];
  pendingConfirmation?: PendingToolConfirmation;
  abortedReason?: string;
  toolTokens: number;
}
