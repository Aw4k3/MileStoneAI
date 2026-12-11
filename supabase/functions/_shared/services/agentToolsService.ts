// supabase/functions/_shared/services/agentToolsService.ts
// Connects Milestone AI's verified internal services & user-configured external MCP servers into UnifiedToolRegistry.

import type { StructuredLogger } from '../core/errors.ts';
import { UnifiedToolRegistry } from '../core/agent/toolRegistry.ts';
import type {
  ExternalMcpServerRecord,
  LLMProvider,
  RetrievalStrategy,
  Retriever,
} from '../core/types.ts';
import { clampInt } from '../core/validation.ts';
import {
  invokeExternalMcpTool,
  loadUserEnabledMcpServersForAgent,
  type McpOutboundOptions,
} from '../mcp/clientService.ts';
import {
  AdaptiveRetriever,
  getDocumentDetailWorkflow,
  getKnowledgeGraphWorkflow,
  listDocumentsWorkflow,
} from './ragService.ts';
import { aggregateTokenAnalytics, type TokenLogRow } from './usageLedger.ts';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type DbClientLike = { from: (table: string) => any; rpc?: (fn: string, params?: any) => any; storage?: any };

export interface BuildRegistryParams {
  db?: DbClientLike | null;
  userId?: string;
  provider?: LLMProvider;
  retriever?: Retriever;
  logger?: StructuredLogger;
  roadmapId?: string | null;
  roadmapContext?: {
    title?: string;
    activeMilestone?: string;
    overallProgressPercent?: number;
    completedTaskTitles?: string[];
    pendingTaskTitles?: string[];
  };
  externalServers?: ExternalMcpServerRecord[];
  secretsByServerId?: Map<string, string>;
  mcpOutboundOptions?: McpOutboundOptions;
  useKnowledgeBase?: boolean;
}

export async function buildMilestoneToolRegistry(
  params: BuildRegistryParams
): Promise<UnifiedToolRegistry> {
  const registry = new UnifiedToolRegistry();
  const ctx = params.roadmapContext || {};

  // 1. Deterministic Blueprint Study-Pacing Calculator (no DB required)
  registry.registerInternalTool({
    name: 'analyze_study_pacing',
    description:
      'Calculates weekly study milestones, remaining deliverable pacing, and realistic completion schedule for the active learning blueprint.',
    trustLevel: 'internal_compute',
    timeoutMs: 3000,
    inputSchema: {
      type: 'object',
      properties: {
        hoursPerWeek: {
          type: 'number',
          description: 'Available study hours per week (1 to 60). Defaults to 6.',
        },
        targetWeeks: {
          type: 'number',
          description: 'Desired target horizon in weeks (1 to 52). Defaults to 4.',
        },
      },
      additionalProperties: false,
    },
    handler: async (args) => {
      const hoursPerWeek = clampInt(args.hoursPerWeek, 1, 60, 6);
      const targetWeeks = clampInt(args.targetWeeks, 1, 52, 4);
      const completed = Array.isArray(ctx.completedTaskTitles) ? ctx.completedTaskTitles : [];
      const pending = Array.isArray(ctx.pendingTaskTitles) ? ctx.pendingTaskTitles : [];
      const totalHoursBudget = hoursPerWeek * targetWeeks;
      const tasksPerWeek = pending.length > 0 ? Math.max(1, Math.ceil(pending.length / targetWeeks)) : 0;
      const hoursPerDeliverable =
        pending.length > 0 ? Number((totalHoursBudget / pending.length).toFixed(1)) : hoursPerWeek;

      return {
        blueprintTitle: ctx.title || 'Learning Blueprint',
        activeMilestone: ctx.activeMilestone || 'General curriculum',
        overallProgressPercent: Number(ctx.overallProgressPercent || 0),
        completedCount: completed.length,
        pendingCount: pending.length,
        hoursPerWeek,
        targetWeeks,
        totalHoursBudget,
        recommendedDeliverablesPerWeek: tasksPerWeek,
        estimatedHoursPerDeliverable: hoursPerDeliverable,
        priorityQueue: pending.slice(0, 6),
      };
    },
  });

  // 2. Knowledge Base & Telemetry Internal Tools (require authenticated user + DB or retriever)
  if (params.useKnowledgeBase !== false && (params.retriever || (params.db && params.userId))) {
    registry.registerInternalTool({
      name: 'search_knowledge_base',
      description:
        'Searches user-uploaded study notes & technical docs using Adaptive Hybrid RAG and Postgres GraphRAG.',
      trustLevel: 'internal_read',
      timeoutMs: 10000,
      inputSchema: {
        type: 'object',
        properties: {
          query: {
            type: 'string',
            description: 'Focused search query (2 to 400 characters).',
          },
          strategy: {
            type: 'string',
            enum: ['auto', 'lexical', 'dense_vector', 'hybrid', 'graph'],
            description: 'Optional retrieval strategy override.',
          },
          topK: {
            type: 'integer',
            description: 'Maximum results to return (1 to 8).',
          },
        },
        required: ['query'],
        additionalProperties: false,
      },
      handler: async (args) => {
        const query = String(args.query || '').trim().slice(0, 400);
        const strategyRaw = String(args.strategy || 'auto').trim();
        const strategyHint =
          strategyRaw && strategyRaw !== 'auto' ? (strategyRaw as RetrievalStrategy) : undefined;
        const retriever =
          params.retriever ??
          new AdaptiveRetriever({
            db: params.db!,
            provider: params.provider,
            logger: params.logger,
            activeMilestone: ctx.activeMilestone,
            blueprintTitle: ctx.title,
          });
        const res = await retriever.retrieve({
          userId: params.userId || 'anonymous',
          query,
          roadmapId: params.roadmapId || undefined,
          topK: clampInt(args.topK, 1, 8, 5),
          strategyHint,
        });
        return {
          strategyUsed: res.strategyUsed,
          queryIntent: res.queryIntent,
          confidence: res.confidence,
          insufficientEvidence: res.insufficientEvidence,
          graphPaths: (res.graphPaths || []).slice(0, 5),
          chunks: (res.chunks || []).slice(0, 5).map((c, idx) => ({
            citationIndex: idx + 1,
            documentId: c.documentId,
            documentTitle: c.documentTitle,
            sectionTitle: c.sectionTitle,
            score: Number(c.score.toFixed(3)),
            excerpt: c.content.slice(0, 550),
          })),
        };
      },
    });
  }

  if (params.db && params.userId) {
    const ragDeps = {
      db: params.db,
      userId: params.userId,
      provider: params.provider,
      logger: params.logger,
    };

    if (params.useKnowledgeBase !== false) {
      registry.registerInternalTool({
        name: 'list_user_documents',
        description:
          'Lists uploaded Knowledge Base documents belonging to the signed-in user with chunk counts and chunking strategy.',
        trustLevel: 'internal_read',
        timeoutMs: 6000,
        inputSchema: {
          type: 'object',
          properties: {
            roadmapId: {
              type: 'string',
              description: 'Optional blueprint UUID to filter documents.',
            },
          },
          additionalProperties: false,
        },
        handler: async (args) => {
          const listed = await listDocumentsWorkflow(ragDeps, {
            roadmapId: args.roadmapId || params.roadmapId || undefined,
          });
          return {
            total: listed.documents.length,
            documents: listed.documents.slice(0, 20).map((d: Record<string, unknown>) => ({
              id: d.id,
              title: d.title,
              sourceType: d.source_type,
              chunkCount: d.chunk_count,
              chunkingStrategy: d.chunking_strategy,
              status: d.status,
              createdAt: d.created_at,
            })),
          };
        },
      });

      registry.registerInternalTool({
        name: 'retrieve_document_chunks',
        description:
          'Retrieves full metadata and ordered sections/chunks of a specific Knowledge Base document by documentId.',
        trustLevel: 'internal_read',
        timeoutMs: 6000,
        inputSchema: {
          type: 'object',
          properties: {
            documentId: {
              type: 'string',
              description: 'UUID of the owned Knowledge Base document.',
            },
          },
          required: ['documentId'],
          additionalProperties: false,
        },
        handler: async (args) => {
          const detail = await getDocumentDetailWorkflow(ragDeps, {
            documentId: args.documentId,
          });
          return {
            document: {
              id: detail.document.id,
              title: detail.document.title,
              sourceType: detail.document.source_type,
              chunkCount: detail.chunks.length,
            },
            chunks: detail.chunks.slice(0, 12).map((c: Record<string, unknown>) => ({
              chunkIndex: c.chunk_index,
              sectionTitle: c.section_title,
              content: String(c.content || '').slice(0, 700),
            })),
          };
        },
      });

      registry.registerInternalTool({
        name: 'inspect_knowledge_graph',
        description:
          'Returns canonical Knowledge Graph entities and directed relationships extracted from user study materials.',
        trustLevel: 'internal_read',
        timeoutMs: 6000,
        inputSchema: {
          type: 'object',
          properties: {
            roadmapId: {
              type: 'string',
              description: 'Optional blueprint UUID filter.',
            },
          },
          additionalProperties: false,
        },
        handler: async (args) => {
          const graph = await getKnowledgeGraphWorkflow(ragDeps, {
            roadmapId: args.roadmapId || params.roadmapId || undefined,
          });
          return {
            entityCount: graph.entityCount,
            relationshipCount: graph.relationshipCount,
            topEntities: graph.entities.slice(0, 15).map((e) => ({
              name: e.name,
              type: e.entityType,
              mentions: e.mentionCount,
            })),
            relationships: graph.relationships.slice(0, 15).map((r) => ({
              source: r.sourceName,
              relation: r.relationType,
              target: r.targetName,
              excerpt: r.evidenceExcerpt,
            })),
          };
        },
      });
    }

    registry.registerInternalTool({
      name: 'get_token_usage_summary',
      description:
        'Aggregates recent AI token consumption, baseline savings, and cost metrics for the authenticated user.',
      trustLevel: 'internal_read',
      timeoutMs: 6000,
      inputSchema: {
        type: 'object',
        properties: {
          days: {
            type: 'integer',
            description: 'Lookback window in days (1 to 90). Defaults to 30.',
          },
        },
        additionalProperties: false,
      },
      handler: async (args) => {
        const days = clampInt(args.days, 1, 90, 30);
        const cutoff = new Date(Date.now() - days * 86_400_000).toISOString();
        const { data: rows } = await params.db!
          .from('token_usage_logs')
          .select('*')
          .eq('user_id', params.userId)
          .gte('created_at', cutoff)
          .limit(300);
        const summary = aggregateTokenAnalytics(
          Array.isArray(rows) ? (rows as TokenLogRow[]) : []
        );
        return {
          windowDays: days,
          totalRequests: summary.totalRequests,
          totalTokens: summary.totalTokens,
          totalTokensSaved: summary.totalTokensSaved,
          overallSavingsPercent: summary.overallSavingsPercent,
          totalEstimatedCostUsd: summary.totalEstimatedCostUsd,
          byModel: summary.byModel.slice(0, 5),
        };
      },
    });
  }

  // 3. Dynamically discovered External MCP Tools + isolated credential lookup
  let externalServers = params.externalServers;
  let secretsMap = params.secretsByServerId;
  if (!externalServers && params.db && params.userId) {
    const loaded = await loadUserEnabledMcpServersForAgent(params.db, params.userId);
    externalServers = loaded.servers;
    secretsMap = loaded.secretsByServerId;
  }

  if (externalServers && externalServers.length > 0) {
    registry.registerExternalServers(externalServers);
    registry.setExternalInvoker(async ({ server, tool, args, timeoutMs, signal }) => {
      const authHeaderValue = secretsMap?.get(server.id) || '';
      return await invokeExternalMcpTool(
        {
          id: server.id,
          name: server.name,
          slug: server.slug,
          endpointUrl: server.endpointUrl,
          authHeaderName: server.authHeaderName,
          authHeaderValue,
        },
        tool,
        args,
        {
          ...params.mcpOutboundOptions,
          timeoutMs,
          signal,
          logger: params.logger,
        }
      );
    });
  }

  return registry;
}
