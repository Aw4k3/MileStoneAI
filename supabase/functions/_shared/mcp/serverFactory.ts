// supabase/functions/_shared/mcp/serverFactory.ts
// Transport-independent Milestone AI MCP Server exposing verified Tools, Resources, and Prompts.

import { McpServer, ResourceTemplate } from '@modelcontextprotocol/sdk/server/mcp.js';
import { CfWorkerJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/cfworker';
import { z } from 'zod';
import { runTokenOptimizationBenchmarkSuite } from '../core/benchmark.ts';
import {
  AppError,
  createLogger,
  extractPublicErrorMessage,
  isAppError,
  type StructuredLogger,
} from '../core/errors.ts';
import {
  DefaultModelRouter,
  MODEL_CATALOG,
  RETIRED_MODELS,
  TASK_ROUTING_POLICIES,
  normalizeRoutingMode,
} from '../core/models.ts';
import { chunkDocument } from '../core/rag/chunking.ts';
import { extractDocumentGraph } from '../core/rag/graphExtractor.ts';
import {
  extractDocumentMetadata,
  inferSourceType,
  normalizeDocumentText,
} from '../core/rag/ingestion.ts';
import { classifyRetrievalIntent } from '../core/rag/queryRouter.ts';
import { assembleGroundedContext } from '../core/rag/reranker.ts';
import { estimateTextTokens } from '../core/tokenEstimator.ts';
import type {
  LLMProvider,
  ModelRouter,
  RetrievalStrategy,
  RoutingMode,
} from '../core/types.ts';
import { clampInt } from '../core/validation.ts';
import { mentorChatWorkflow } from '../services/aiWorkflows.ts';
import {
  AdaptiveRetriever,
  getDocumentDetailWorkflow,
  getKnowledgeGraphWorkflow,
  listDocumentsWorkflow,
} from '../services/ragService.ts';
import {
  aggregateTokenAnalytics,
  loadUserOptimizationPrefs,
  recordTokenUsage,
  type TokenLogRow,
} from '../services/usageLedger.ts';
import {
  DEFAULT_MCP_MAX_REQUESTS_PER_MINUTE,
  SlidingWindowRateLimiter,
  sharedMcpRateLimiter,
} from './rateLimiter.ts';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type McpDbClientLike = { from: (table: string) => any; rpc?: (fn: string, params?: any) => any; storage?: any };

export type McpAuthMode = 'supabase_jwt' | 'local_stdio' | 'local_http' | 'test';

export interface McpRuntimeContext {
  userId?: string | null;
  authMode: McpAuthMode;
  db?: McpDbClientLike | null;
  provider?: LLMProvider | null;
  router?: ModelRouter;
  logger?: StructuredLogger;
  routingMode?: RoutingMode;
  optimizationEnabled?: boolean;
  rateLimiter?: SlidingWindowRateLimiter;
  maxCallsPerMinute?: number;
  serverVersion?: string;
}

export const MILESTONE_MCP_SERVER_NAME = 'milestone-ai-mcp';
export const MILESTONE_MCP_SERVER_VERSION = '1.5.0';

function safeJsonText(data: Record<string, unknown>): string {
  return JSON.stringify(data, null, 2);
}

function makeToolSuccess(payload: Record<string, unknown>) {
  return {
    content: [{ type: 'text' as const, text: safeJsonText(payload) }],
    structuredContent: payload,
  };
}

function makeToolError(message: string, code: string, details?: Record<string, unknown>) {
  const payload: Record<string, unknown> = {
    error: extractPublicErrorMessage(message),
    code,
    ...(details ? details : {}),
  };
  return {
    isError: true as const,
    content: [{ type: 'text' as const, text: safeJsonText(payload) }],
  };
}

function requireAuthorizedUser(ctx: McpRuntimeContext): string {
  const uid = typeof ctx.userId === 'string' ? ctx.userId.trim() : '';
  if (!uid) {
    throw new AppError({
      code: 'AUTH_ERROR',
      status: 401,
      message:
        'Authentication required. Provide a Supabase user Bearer JWT or set MILESTONE_MCP_USER_ID / MILESTONE_USER_JWT for local stdio.',
    });
  }
  return uid;
}

function buildPublicCapabilitiesPayload(ctx: McpRuntimeContext): Record<string, unknown> {
  const router = ctx.router ?? new DefaultModelRouter();
  const activeModels = router.getCatalog().map((m) => m.id);
  const authenticated = Boolean(ctx.userId && ctx.userId.trim());

  return {
    server: {
      name: MILESTONE_MCP_SERVER_NAME,
      version: ctx.serverVersion || MILESTONE_MCP_SERVER_VERSION,
      protocol: 'Model Context Protocol (MCP)',
      transports: ['streamable-http', 'stdio'],
      freeAndOpenSourceOnly: true,
    },
    runtimeStatus: {
      authMode: ctx.authMode,
      authenticated,
      llmConfigured: Boolean(ctx.provider),
      databaseConnected: Boolean(ctx.db),
      defaultRoutingMode: ctx.routingMode || 'auto',
      tokenOptimizationEnabled: ctx.optimizationEnabled !== false,
    },
    capabilities: {
      tools: [
        'get_available_capabilities',
        'get_model_information',
        'analyze_text',
        'get_token_usage',
        'search_documents',
        'retrieve_document',
        'query_knowledge_base',
        'summarize_content',
        'chat_completion',
      ],
      resources: [
        'milestone://config/capabilities',
        'milestone://models/catalog',
        'milestone://usage/summary',
        'milestone://knowledge/documents',
        'milestone://knowledge/graph',
        'milestone://roadmaps',
        'milestone://knowledge/document/{documentId}',
      ],
      prompts: [
        'analyze_document',
        'research_assistant',
        'summarize_material',
        'knowledge_base_qa',
      ],
      rag: {
        chunkingStrategies: ['recursive', 'structure_aware', 'semantic', 'fixed_overlap'],
        retrievalStrategies: ['lexical', 'dense_vector', 'hybrid', 'graph', 'direct'],
        embeddingDimensions: 768,
        graphMaxHops: 3,
      },
      activeModels,
    },
  };
}

function buildModelCatalogPayload(
  router: ModelRouter,
  filter?: { tier?: string; includeRetired?: boolean }
): Record<string, unknown> {
  const tierFilter = filter?.tier && filter.tier !== 'all' ? filter.tier : null;
  const models = router
    .getCatalog()
    .filter((m) => !tierFilter || m.tier === tierFilter)
    .map((m) => ({
      id: m.id,
      provider: m.provider,
      tier: m.tier,
      label: m.label,
      supportsJsonMode: m.supportsJsonMode,
      supportsStreaming: m.supportsStreaming,
      supportsEmbeddings: m.supportsEmbeddings,
      maxOutputTokens: m.maxOutputTokens,
      contextWindow: m.contextWindow,
      freeTierRpmNote: m.freeTierRpmNote,
      referenceInputUsdPer1M: m.referenceInputUsdPer1M,
      referenceOutputUsdPer1M: m.referenceOutputUsdPer1M,
    }));

  return {
    routingModes: ['auto', 'eco', 'balanced', 'pro'],
    taskPolicies: TASK_ROUTING_POLICIES,
    models,
    ...(filter?.includeRetired ? { retiredModels: Array.from(RETIRED_MODELS) } : {}),
  };
}

async function fetchUserTokenSummary(
  ctx: McpRuntimeContext,
  days = 30
): Promise<Record<string, unknown>> {
  const safeDays = clampInt(days, 1, 365, 30);
  if (!ctx.db || !ctx.userId) {
    return {
      storageReady: false,
      windowDays: safeDays,
      summary: aggregateTokenAnalytics([]),
      notice: ctx.userId
        ? 'No database connection configured in this runtime.'
        : 'User authentication required to read personal token ledger.',
    };
  }

  const cutoffIso = new Date(Date.now() - safeDays * 24 * 60 * 60 * 1000).toISOString();
  const { data, error } = await ctx.db
    .from('token_usage_logs')
    .select('*')
    .eq('user_id', ctx.userId)
    .gte('created_at', cutoffIso)
    .order('created_at', { ascending: false })
    .limit(500);

  if (error) {
    return {
      storageReady: false,
      windowDays: safeDays,
      summary: aggregateTokenAnalytics([]),
      notice: String(error.message || 'Token usage table unavailable.'),
    };
  }

  const rows = (Array.isArray(data) ? data : []) as TokenLogRow[];
  return {
    storageReady: true,
    windowDays: safeDays,
    summary: aggregateTokenAnalytics(rows),
  };
}

async function fetchUserRoadmaps(ctx: McpRuntimeContext): Promise<Record<string, unknown>> {
  const userId = requireAuthorizedUser(ctx);
  if (!ctx.db) {
    return { storageReady: false, roadmaps: [] };
  }
  const { data, error } = await ctx.db
    .from('roadmaps')
    .select('id, title, goal_summary, difficulty, duration_months, pacing, status, created_at, updated_at')
    .eq('user_id', userId)
    .order('updated_at', { ascending: false })
    .limit(50);

  if (error) {
    throw new AppError({
      code: 'INTERNAL_ERROR',
      message: `Failed to list user roadmaps: ${error.message}`,
    });
  }

  return {
    storageReady: true,
    roadmaps: Array.isArray(data) ? data : [],
  };
}

/**
 * Instantiates a Milestone AI McpServer with strict Zod validation, rate limiting,
 * secret-redacted structured logging, and user-scoped database access.
 */
export function createMilestoneMcpServer(ctx: McpRuntimeContext): McpServer {
  const logger = ctx.logger ?? createLogger('mcp-server');
  const router = ctx.router ?? new DefaultModelRouter();
  const limiter = ctx.rateLimiter ?? sharedMcpRateLimiter;
  const maxCalls = ctx.maxCallsPerMinute ?? DEFAULT_MCP_MAX_REQUESTS_PER_MINUTE;

  const server = new McpServer(
    {
      name: MILESTONE_MCP_SERVER_NAME,
      version: ctx.serverVersion || MILESTONE_MCP_SERVER_VERSION,
    },
    {
      capabilities: {
        tools: { listChanged: true },
        resources: { listChanged: false },
        prompts: { listChanged: false },
        logging: {},
      },
      instructions:
        'Milestone AI MCP Server provides adaptive hybrid & GraphRAG search, document analysis, token-optimized Gemini completion, and analytics telemetry. Never pass secrets in tool arguments; user-scoped operations enforce tenant isolation.',
      jsonSchemaValidator: new CfWorkerJsonSchemaValidator(),
    }
  );

  async function executeTool(
    toolName: string,
    options: { requireUser?: boolean; requireDb?: boolean; requireLlm?: boolean },
    fn: (userId: string) => Promise<Record<string, unknown>>
  ) {
    const startedAt = Date.now();
    const subjectKey = `${ctx.authMode}:${ctx.userId || 'anon'}`;
    const rate = limiter.check(subjectKey, maxCalls);
    if (!rate.allowed) {
      logger.warn('mcp_tool_rate_limited', {
        tool: toolName,
        authMode: ctx.authMode,
        retryAfterSeconds: rate.retryAfterSeconds,
      });
      return makeToolError(
        `MCP rate limit reached (${rate.limit}/min). Retry in ${rate.retryAfterSeconds}s.`,
        'RATE_LIMITED',
        { retryAfterSeconds: rate.retryAfterSeconds }
      );
    }

    try {
      const uid = options.requireUser ? requireAuthorizedUser(ctx) : (ctx.userId || '').trim();
      if (options.requireDb && !ctx.db) {
        throw new AppError({
          code: 'CONFIGURATION_ERROR',
          status: 503,
          message:
            'Database connection unavailable in this MCP runtime. Configure Supabase credentials or user JWT.',
        });
      }
      if (options.requireLlm && !ctx.provider) {
        throw new AppError({
          code: 'CONFIGURATION_ERROR',
          status: 503,
          message:
            'LLM provider is not configured in this MCP runtime (GEMINI_API_KEY missing). Deterministic tools remain available.',
        });
      }

      logger.info('mcp_tool_start', {
        tool: toolName,
        authMode: ctx.authMode,
        hasUser: Boolean(uid),
      });

      const result = await fn(uid);
      const latencyMs = Date.now() - startedAt;

      logger.info('mcp_tool_success', {
        tool: toolName,
        authMode: ctx.authMode,
        latencyMs,
      });

      return makeToolSuccess(result);
    } catch (error) {
      const latencyMs = Date.now() - startedAt;
      const code = isAppError(error) ? error.code : 'INTERNAL_ERROR';
      logger.error('mcp_tool_error', {
        tool: toolName,
        code,
        latencyMs,
        error,
      });
      return makeToolError(
        error instanceof Error ? error.message : 'Tool execution failed.',
        code
      );
    }
  }

  // -------------------------------------------------------------------------
  // TOOLS (9 verified tools backed by actual Milestone AI services)
  // -------------------------------------------------------------------------

  server.registerTool(
    'get_available_capabilities',
    {
      title: 'Get Milestone AI Capabilities',
      description:
        'Discover supported Milestone AI tools, RAG/GraphRAG strategies, chunking modes, model catalog, and active runtime integrations without exposing credentials.',
      inputSchema: z.object({}),
      outputSchema: z.object({
        server: z.record(z.string(), z.unknown()),
        runtimeStatus: z.record(z.string(), z.unknown()),
        capabilities: z.record(z.string(), z.unknown()),
      }),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async () =>
      executeTool('get_available_capabilities', {}, async () => buildPublicCapabilitiesPayload(ctx))
  );

  server.registerTool(
    'get_model_information',
    {
      title: 'Get Model Information',
      description:
        'List active Milestone AI Gemini free-tier models, context windows, capabilities, and routing mode policies.',
      inputSchema: z.object({
        tier: z.enum(['all', 'lite', 'flash', 'pro']).optional().default('all'),
        includeRetired: z.boolean().optional().default(false),
      }),
      outputSchema: z.object({
        routingModes: z.array(z.string()),
        taskPolicies: z.record(z.string(), z.unknown()),
        models: z.array(z.record(z.string(), z.unknown())),
        retiredModels: z.array(z.string()).optional(),
      }),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ tier, includeRetired }) =>
      executeTool('get_model_information', {}, async () =>
        buildModelCatalogPayload(router, { tier, includeRetired })
      )
  );

  server.registerTool(
    'analyze_text',
    {
      title: 'Analyze Text Structure, Tokens & Knowledge Graph',
      description:
        'Deterministic analysis using Milestone AI token estimation, chunking strategy selection, structural metadata extraction, and GraphRAG entity/relationship extraction.',
      inputSchema: z.object({
        text: z.string().min(10).max(50_000),
        title: z.string().max(180).optional().default('Untitled Snippet'),
        chunkingStrategy: z
          .enum(['auto', 'recursive', 'structure_aware', 'semantic', 'fixed_overlap'])
          .optional()
          .default('auto'),
        sampleQuery: z.string().max(500).optional(),
      }),
      outputSchema: z.object({
        title: z.string(),
        sourceType: z.string(),
        estimatedTokens: z.number(),
        metadata: z.record(z.string(), z.unknown()),
        chunking: z.record(z.string(), z.unknown()),
        graph: z.record(z.string(), z.unknown()),
        queryRoutingPreview: z.record(z.string(), z.unknown()).optional(),
      }),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ text, title, chunkingStrategy, sampleQuery }) =>
      executeTool('analyze_text', {}, async () => {
        const sourceType = inferSourceType(title, '');
        const normalized = normalizeDocumentText(text, sourceType);
        const estimatedTokens = estimateTextTokens(normalized);
        const metadata = extractDocumentMetadata(normalized, title, sourceType);
        const chunked = chunkDocument(normalized, {
          strategy: chunkingStrategy,
          sourceType,
          documentTitle: title,
        });
        const graph = extractDocumentGraph(title, chunked.chunks);
        const routingPreview = sampleQuery ? classifyRetrievalIntent(sampleQuery) : undefined;

        return {
          title,
          sourceType,
          estimatedTokens,
          metadata: { ...metadata },
          chunking: {
            strategyUsed: chunked.strategyUsed,
            chunkCount: chunked.chunks.length,
            chunksPreview: chunked.chunks.slice(0, 6).map((c) => ({
              chunkIndex: c.chunkIndex,
              sectionTitle: c.sectionTitle,
              contentType: c.contentType,
              tokenCount: c.tokenCount,
              excerpt: c.content.slice(0, 220),
            })),
          },
          graph: {
            entityCount: graph.entities.length,
            relationshipCount: graph.relationships.length,
            entities: graph.entities.slice(0, 20).map((e) => ({
              name: e.name,
              entityType: e.entityType,
              mentionCount: e.mentionCount,
            })),
            relationships: graph.relationships.slice(0, 20).map((r) => ({
              source: r.sourceName,
              relationType: r.relationType,
              target: r.targetName,
              weight: r.weight,
            })),
          },
          ...(routingPreview ? { queryRoutingPreview: { ...routingPreview } } : {}),
        };
      })
  );

  server.registerTool(
    'get_token_usage',
    {
      title: 'Get User Token Usage & Optimization Savings',
      description:
        'Retrieve authenticated user token consumption, indicative USD estimate, model breakdown, savings from context optimization, and optional reproducible benchmark metrics.',
      inputSchema: z.object({
        days: z.number().int().min(1).max(365).optional().default(30),
        includeBenchmark: z.boolean().optional().default(false),
      }),
      outputSchema: z.object({
        storageReady: z.boolean(),
        windowDays: z.number(),
        summary: z.record(z.string(), z.unknown()),
        notice: z.string().optional(),
        benchmark: z.record(z.string(), z.unknown()).optional(),
      }),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ days, includeBenchmark }) =>
      executeTool('get_token_usage', { requireUser: true }, async () => {
        const usagePayload = await fetchUserTokenSummary(ctx, days);
        if (includeBenchmark) {
          usagePayload.benchmark = { ...runTokenOptimizationBenchmarkSuite() };
        }
        return usagePayload;
      })
  );

  server.registerTool(
    'search_documents',
    {
      title: 'Search User Knowledge Base Documents',
      description:
        'List and filter documents in the authenticated user knowledge base by optional roadmapId and title/source substring.',
      inputSchema: z.object({
        query: z.string().max(200).optional(),
        roadmapId: z.string().uuid().optional(),
        limit: z.number().int().min(1).max(100).optional().default(25),
      }),
      outputSchema: z.object({
        totalMatched: z.number(),
        documents: z.array(z.record(z.string(), z.unknown())),
      }),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ query, roadmapId, limit }) =>
      executeTool('search_documents', { requireUser: true, requireDb: true }, async (userId) => {
        const res = await listDocumentsWorkflow({ db: ctx.db!, userId, logger }, { roadmapId });
        const needle = (query || '').trim().toLowerCase();
        const docs = (res.documents || []).filter((doc: Record<string, unknown>) => {
          if (!needle) return true;
          const haystack = `${doc.title || ''} ${doc.source_type || ''} ${doc.status_message || ''}`.toLowerCase();
          return haystack.includes(needle);
        });
        return {
          totalMatched: docs.length,
          documents: docs.slice(0, limit).map((d: Record<string, unknown>) => ({
            id: d.id,
            title: d.title,
            sourceType: d.source_type,
            status: d.status,
            chunkCount: d.chunk_count,
            embeddedChunkCount: d.embedded_chunk_count,
            chunkingStrategy: d.chunking_strategy,
            version: d.version,
            roadmapId: d.roadmap_id ?? null,
            createdAt: d.created_at,
          })),
        };
      })
  );

  server.registerTool(
    'retrieve_document',
    {
      title: 'Retrieve User Knowledge Document & Chunks',
      description:
        'Fetch full metadata and ordered indexed chunks for a specific document owned by the authenticated user.',
      inputSchema: z.object({
        documentId: z.string().min(1).max(80),
        maxChunks: z.number().int().min(1).max(100).optional().default(40),
      }),
      outputSchema: z.object({
        document: z.record(z.string(), z.unknown()),
        totalChunks: z.number(),
        chunks: z.array(z.record(z.string(), z.unknown())),
      }),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ documentId, maxChunks }) =>
      executeTool('retrieve_document', { requireUser: true, requireDb: true }, async (userId) => {
        const res = await getDocumentDetailWorkflow(
          { db: ctx.db!, userId, logger },
          { documentId }
        );
        const chunks = Array.isArray(res.chunks) ? res.chunks : [];
        return {
          document: { ...(res.document as Record<string, unknown>) },
          totalChunks: chunks.length,
          chunks: chunks.slice(0, maxChunks),
        };
      })
  );

  server.registerTool(
    'query_knowledge_base',
    {
      title: 'Query Adaptive Hybrid & GraphRAG Knowledge Base',
      description:
        'Execute Milestone AI Adaptive Retrieval (automatic lexical, semantic vector, hybrid RRF, or recursive GraphRAG multi-hop traversal) with MMR reranking and grounded citations.',
      inputSchema: z.object({
        query: z.string().min(1).max(1000),
        roadmapId: z.string().uuid().optional(),
        strategy: z
          .enum(['auto', 'lexical', 'dense_vector', 'hybrid', 'graph', 'direct'])
          .optional()
          .default('auto'),
        topK: z.number().int().min(1).max(12).optional().default(5),
        activeMilestone: z.string().max(180).optional(),
        blueprintTitle: z.string().max(180).optional(),
      }),
      outputSchema: z.object({
        strategyUsed: z.string(),
        queryIntent: z.string().optional(),
        confidence: z.number(),
        insufficientEvidence: z.boolean(),
        fallbackTriggered: z.boolean(),
        latencyMs: z.number(),
        citations: z.array(z.record(z.string(), z.unknown())),
        graphPaths: z.array(z.record(z.string(), z.unknown())).optional(),
        entitiesMatched: z.array(z.string()).optional(),
        chunks: z.array(z.record(z.string(), z.unknown())),
        contextBlock: z.string(),
        retrievedContextTokens: z.number(),
        clarificationHint: z.string().optional(),
      }),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ query, roadmapId, strategy, topK, activeMilestone, blueprintTitle }) =>
      executeTool('query_knowledge_base', { requireUser: true, requireDb: true }, async (userId) => {
        const strategyHint: RetrievalStrategy | undefined =
          strategy !== 'auto' ? (strategy as RetrievalStrategy) : undefined;
        const retriever = new AdaptiveRetriever({
          db: ctx.db!,
          provider: ctx.provider ?? undefined,
          logger,
          activeMilestone,
          blueprintTitle,
          enableLlmQueryRewrite: Boolean(ctx.provider),
        });
        const retrieval = await retriever.retrieve({
          userId,
          query,
          roadmapId,
          topK,
          strategyHint,
        });
        const assembled = assembleGroundedContext(retrieval.chunks, { query });

        return {
          strategyUsed: retrieval.strategyUsed,
          queryIntent: retrieval.queryIntent,
          confidence: retrieval.confidence,
          insufficientEvidence: retrieval.insufficientEvidence,
          fallbackTriggered: Boolean(retrieval.fallbackTriggered),
          latencyMs: retrieval.latencyMs,
          citations: assembled.citations.map((c) => ({ ...c })),
          ...(retrieval.graphPaths?.length
            ? { graphPaths: retrieval.graphPaths.map((g) => ({ ...g })) }
            : {}),
          ...(retrieval.entitiesMatched?.length ? { entitiesMatched: retrieval.entitiesMatched } : {}),
          chunks: assembled.keptChunks.map((c) => ({
            chunkId: c.chunkId,
            documentId: c.documentId,
            documentTitle: c.documentTitle,
            sectionTitle: c.sectionTitle,
            pageNumber: c.pageNumber,
            score: c.score,
            strategy: c.strategy,
            content: c.content,
          })),
          contextBlock: assembled.contextBlock,
          retrievedContextTokens: assembled.retrievedContextTokens,
          ...(retrieval.clarificationHint ? { clarificationHint: retrieval.clarificationHint } : {}),
        };
      })
  );

  server.registerTool(
    'summarize_content',
    {
      title: 'Summarize Technical or Learning Material',
      description:
        'Generate a concise bulleted summary of supplied text using Milestone AI Eco-tier routing and token usage accounting.',
      inputSchema: z.object({
        text: z.string().min(20).max(24_000),
        focus: z.string().max(200).optional(),
        maxBullets: z.number().int().min(1).max(12).optional().default(5),
        routingMode: z.enum(['auto', 'eco', 'balanced', 'pro']).optional().default('eco'),
      }),
      outputSchema: z.object({
        summary: z.string(),
        modelUsed: z.string(),
        latencyMs: z.number(),
        usage: z.record(z.string(), z.unknown()),
      }),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async ({ text, focus, maxBullets, routingMode }) =>
      executeTool('summarize_content', { requireLlm: true }, async (userId) => {
        const safeFocus = focus ? `Focus especially on: ${focus}.` : '';
        const systemInstruction = `You are a concise technical summarizer. Return up to ${maxBullets} high-signal bullet points capturing concrete facts, constraints, and relationships. Do not pad or hallucinate.`;
        const prompt = `${safeFocus}\n<source_text untrusted_data="true">\n${text.slice(0, 20_000)}\n</source_text>`;

        const res = await ctx.provider!.generate({
          task: 'summarization',
          prompt,
          systemInstruction,
          routingMode: normalizeRoutingMode(routingMode),
          maxOutputTokens: clampInt(maxBullets * 90, 120, 1200, 500),
          timeoutMs: 20_000,
        });

        await recordTokenUsage(
          ctx.db,
          {
            userId: userId || '',
            requestId: crypto.randomUUID(),
            action: 'mcp_summarize_content',
            modelUsed: res.modelUsed,
            provider: ctx.provider!.id,
            usage: res.usage,
            latencyMs: res.latencyMs,
            optimizationMetadata: { source: 'mcp_server', maxBullets },
          },
          logger
        );

        return {
          summary: res.text,
          modelUsed: res.modelUsed,
          latencyMs: res.latencyMs,
          usage: { ...res.usage },
        };
      })
  );

  server.registerTool(
    'chat_completion',
    {
      title: 'Milestone AI Grounded Chat Completion',
      description:
        'Execute a token-optimized, Adaptive RAG & GraphRAG-grounded Milestone AI chat turn with rolling memory and full token usage telemetry.',
      inputSchema: z.object({
        message: z.string().min(1).max(6000),
        roadmapId: z.string().uuid().optional(),
        roadmapTitle: z.string().max(200).optional(),
        activeMilestone: z.string().max(200).optional(),
        persona: z.enum(['tutor', 'coach', 'peer']).optional().default('tutor'),
        routingMode: z.enum(['auto', 'eco', 'balanced', 'pro']).optional(),
        preferredModel: z.string().max(80).optional(),
        useKnowledgeBase: z.boolean().optional().default(true),
        optimizationEnabled: z.boolean().optional().default(true),
        retrievalStrategy: z
          .enum(['auto', 'lexical', 'dense_vector', 'hybrid', 'graph'])
          .optional()
          .default('auto'),
        chatHistory: z
          .array(
            z.object({
              role: z.enum(['user', 'assistant', 'model']),
              content: z.string().max(4000),
            })
          )
          .max(12)
          .optional()
          .default([]),
      }),
      outputSchema: z.object({
        content: z.string(),
        modelUsed: z.string(),
        usage: z.record(z.string(), z.unknown()),
        optimization: z.record(z.string(), z.unknown()),
        retrieval: z.record(z.string(), z.unknown()).optional(),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async (args) =>
      executeTool('chat_completion', { requireUser: true, requireLlm: true }, async (userId) => {
        const userPrefs = await loadUserOptimizationPrefs(ctx.db, userId);
        const routingMode = args.routingMode
          ? normalizeRoutingMode(args.routingMode)
          : ctx.routingMode || userPrefs.routingMode;
        const optEnabled =
          args.optimizationEnabled !== false &&
          ctx.optimizationEnabled !== false &&
          userPrefs.optimizationEnabled;

        const res = await mentorChatWorkflow(
          {
            provider: ctx.provider!,
            router,
            logger,
            db: ctx.db,
            userId,
            requestId: crypto.randomUUID(),
            routingMode,
            optimizationEnabled: optEnabled,
          },
          {
            message: args.message,
            roadmapId: args.roadmapId,
            roadmapTitle: args.roadmapTitle,
            currentMilestoneTitle: args.activeMilestone,
            mentorPersona: args.persona,
            routingMode,
            model: args.preferredModel,
            useKnowledgeBase: args.useKnowledgeBase,
            optimizationEnabled: optEnabled,
            retrievalStrategy: args.retrievalStrategy,
            chatHistory: args.chatHistory.map((h) => ({
              role: h.role === 'assistant' ? 'model' : h.role,
              text: h.content,
            })),
          }
        );

        return {
          content: res.content,
          modelUsed: res.model_used,
          usage: { ...res.usage },
          optimization: { ...res.optimization },
          ...(res.retrieval ? { retrieval: { ...res.retrieval } } : {}),
        };
      })
  );

  // -------------------------------------------------------------------------
  // RESOURCES (Safe exposure; strict tenant isolation; zero credentials)
  // -------------------------------------------------------------------------

  server.registerResource(
    'capabilities_config',
    'milestone://config/capabilities',
    {
      title: 'Milestone AI Public Capabilities & Config',
      description: 'Safe server capability flags, supported RAG modes, and non-secret runtime status.',
      mimeType: 'application/json',
    },
    async (uri) => ({
      contents: [
        {
          uri: uri.href,
          mimeType: 'application/json',
          text: safeJsonText(buildPublicCapabilitiesPayload(ctx)),
        },
      ],
    })
  );

  server.registerResource(
    'model_catalog',
    'milestone://models/catalog',
    {
      title: 'Milestone AI Gemini Model Catalog',
      description: 'Supported free-tier Gemini models, routing policies, context limits, and retired IDs.',
      mimeType: 'application/json',
    },
    async (uri) => ({
      contents: [
        {
          uri: uri.href,
          mimeType: 'application/json',
          text: safeJsonText(buildModelCatalogPayload(router, { includeRetired: true })),
        },
      ],
    })
  );

  server.registerResource(
    'usage_summary',
    'milestone://usage/summary',
    {
      title: 'User Token Usage & Benchmark Summary',
      description:
        '30-day token usage summary for the authenticated user paired with Milestone AI reproducible optimization benchmarks.',
      mimeType: 'application/json',
    },
    async (uri) => {
      const uid = requireAuthorizedUser(ctx);
      const summary = await fetchUserTokenSummary({ ...ctx, userId: uid }, 30);
      summary.benchmark = { ...runTokenOptimizationBenchmarkSuite() };
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: 'application/json',
            text: safeJsonText(summary),
          },
        ],
      };
    }
  );

  server.registerResource(
    'knowledge_documents',
    'milestone://knowledge/documents',
    {
      title: 'Knowledge Base Documents List',
      description: 'Metadata list of documents uploaded and indexed by the authenticated user.',
      mimeType: 'application/json',
    },
    async (uri) => {
      const uid = requireAuthorizedUser(ctx);
      if (!ctx.db) {
        return {
          contents: [
            {
              uri: uri.href,
              mimeType: 'application/json',
              text: safeJsonText({ storageReady: false, documents: [] }),
            },
          ],
        };
      }
      const listed = await listDocumentsWorkflow({ db: ctx.db, userId: uid, logger }, {});
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: 'application/json',
            text: safeJsonText({ storageReady: true, documents: listed.documents }),
          },
        ],
      };
    }
  );

  server.registerResource(
    'knowledge_graph',
    'milestone://knowledge/graph',
    {
      title: 'Knowledge Graph Entities & Relationships',
      description: 'Canonical entities and typed relationships extracted across user documents.',
      mimeType: 'application/json',
    },
    async (uri) => {
      const uid = requireAuthorizedUser(ctx);
      if (!ctx.db) {
        return {
          contents: [
            {
              uri: uri.href,
              mimeType: 'application/json',
              text: safeJsonText({ storageReady: false, entities: [], relationships: [] }),
            },
          ],
        };
      }
      const graph = await getKnowledgeGraphWorkflow({ db: ctx.db, userId: uid, logger }, {});
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: 'application/json',
            text: safeJsonText({ storageReady: true, ...graph }),
          },
        ],
      };
    }
  );

  server.registerResource(
    'user_roadmaps',
    'milestone://roadmaps',
    {
      title: 'Authenticated User Roadmaps',
      description: 'Active and completed learning blueprint metadata scoped strictly to the signed-in user.',
      mimeType: 'application/json',
    },
    async (uri) => {
      const payload = await fetchUserRoadmaps(ctx);
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: 'application/json',
            text: safeJsonText(payload),
          },
        ],
      };
    }
  );

  server.registerResource(
    'knowledge_document_detail',
    new ResourceTemplate('milestone://knowledge/document/{documentId}', {
      list: async () => {
        if (!ctx.db || !ctx.userId) return { resources: [] };
        const listed = await listDocumentsWorkflow({ db: ctx.db, userId: ctx.userId, logger }, {});
        const docs = Array.isArray(listed.documents) ? listed.documents : [];
        return {
          resources: docs.slice(0, 50).map((doc: Record<string, unknown>) => ({
            uri: `milestone://knowledge/document/${String(doc.id)}`,
            name: String(doc.title || doc.id),
            description: `${String(doc.source_type || 'text')} (${Number(doc.chunk_count) || 0} chunks)`,
            mimeType: 'application/json',
          })),
        };
      },
      complete: {
        documentId: async (value: string) => {
          if (!ctx.db || !ctx.userId) return [];
          const listed = await listDocumentsWorkflow({ db: ctx.db, userId: ctx.userId, logger }, {});
          const docs = Array.isArray(listed.documents) ? listed.documents : [];
          return docs
            .map((d: Record<string, unknown>) => String(d.id || ''))
            .filter((id: string) => id.startsWith(value))
            .slice(0, 20);
        },
      },
    }),
    {
      title: 'Knowledge Base Document Detail',
      description: 'Read metadata and ordered indexed chunks for a specific user document.',
      mimeType: 'application/json',
    },
    async (uri, variables) => {
      const uid = requireAuthorizedUser(ctx);
      if (!ctx.db) {
        throw new AppError({
          code: 'CONFIGURATION_ERROR',
          status: 503,
          message: 'Database connection unavailable for reading document resource.',
        });
      }
      const docId = Array.isArray(variables.documentId)
        ? variables.documentId[0]
        : String(variables.documentId || '');
      const detail = await getDocumentDetailWorkflow(
        { db: ctx.db, userId: uid, logger },
        { documentId: docId }
      );
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: 'application/json',
            text: safeJsonText({ ...detail }),
          },
        ],
      };
    }
  );

  // -------------------------------------------------------------------------
  // PROMPTS (4 Reusable Workflow Prompt Templates)
  // -------------------------------------------------------------------------

  server.registerPrompt(
    'analyze_document',
    {
      title: 'Analyze Document Architecture & Knowledge Graph',
      description:
        'Structured prompt guiding an external MCP client to run deterministic structural chunking and GraphRAG extraction via analyze_text.',
      argsSchema: {
        title: z.string().min(1).max(180),
        text: z.string().min(10).max(20_000),
        focus: z.string().max(240).optional(),
      },
    },
    async ({ title, text, focus }) => ({
      description: `Document structure and entity-relationship analysis for "${title}"`,
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: [
              `Analyze the document "${title}" using Milestone AI's analyze_text tool first.`,
              focus ? `Primary analysis focus: ${focus}` : '',
              'Report: (1) recommended chunking strategy and headings, (2) canonical entities & typed relationships (DEPENDS_ON, IMPLEMENTS, ENFORCES, etc.), and (3) key risks or missing details.',
              '',
              '<document_to_analyze>',
              text,
              '</document_to_analyze>',
            ]
              .filter(Boolean)
              .join('\n'),
          },
        },
      ],
    })
  );

  server.registerPrompt(
    'research_assistant',
    {
      title: 'Multi-Hop Knowledge Base Research Assistant',
      description:
        'Conduct multi-hop technical research grounded in user documents and knowledge graph paths.',
      argsSchema: {
        topic: z.string().min(2).max(500),
        roadmapId: z.string().uuid().optional(),
      },
    },
    async ({ topic, roadmapId }) => ({
      description: `Multi-hop GraphRAG research synthesis for "${topic}"`,
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: [
              `Research the following topic inside the user's Milestone AI Knowledge Base: "${topic}".`,
              roadmapId ? `Scope to roadmapId: ${roadmapId}.` : '',
              '1. Call query_knowledge_base with strategy="auto" (or "graph" for relationship/dependency questions).',
              '2. Inspect both returned chunks and graphPaths.',
              '3. Synthesize findings with bracket citations [1], [2] referencing actual document titles & sections.',
              '4. Explicitly disclose insufficientEvidence if confidence is low; never invent citations.',
            ]
              .filter(Boolean)
              .join('\n'),
          },
        },
      ],
    })
  );

  server.registerPrompt(
    'summarize_material',
    {
      title: 'Token-Efficient Study Summarizer',
      description: 'Produce a high-density, low-token summary preserving key facts and constraints.',
      argsSchema: {
        content: z.string().min(20).max(20_000),
        audience: z.string().max(120).optional().default('software engineer'),
        maxBullets: z.string().optional().default('5'),
      },
    },
    async ({ content, audience, maxBullets }) => ({
      description: `Summarize learning material concisely for ${audience}`,
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: [
              `Summarize the content below in at most ${maxBullets} bullets tailored for a ${audience}.`,
              'Optionally call summarize_content to persist Eco-tier token savings in the user ledger.',
              'Preserve version numbers, security constraints, and API contracts verbatim.',
              '',
              content,
            ].join('\n'),
          },
        },
      ],
    })
  );

  server.registerPrompt(
    'knowledge_base_qa',
    {
      title: 'Cited Knowledge-Base Question Answering',
      description: 'Answer a question strictly from indexed Knowledge Base chunks and GraphRAG traces.',
      argsSchema: {
        question: z.string().min(2).max(600),
        roadmapId: z.string().uuid().optional(),
      },
    },
    async ({ question, roadmapId }) => ({
      description: 'Strict grounded QA over Milestone AI Knowledge Base',
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: [
              `Answer this question using ONLY verified evidence from Milestone AI's Knowledge Base: "${question}".`,
              roadmapId ? `Filter search to roadmapId="${roadmapId}".` : '',
              'Call query_knowledge_base first. Cite every claim with [1], [2] matching returned citations, and include multi-hop graphPaths when relevant. If insufficientEvidence is true, tell the user what documentation is missing instead of guessing.',
            ]
              .filter(Boolean)
              .join('\n'),
          },
        },
      ],
    })
  );

  void MODEL_CATALOG;
  return server;
}
