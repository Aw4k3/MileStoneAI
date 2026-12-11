// supabase/functions/_shared/services/aiWorkflows.ts
// Transport-independent domain workflows for curriculum estimation, compilation, mentor chat, quizzes, and rebalancing.

import {
  runControlledAgentLoop,
  shouldInvokeAgentLoop,
} from '../core/agent/agentOrchestrator.ts';
import type { UnifiedToolRegistry } from '../core/agent/toolRegistry.ts';
import { AdaptiveTokenManager, buildLlmSummaryPrompt } from '../core/contextOptimizer.ts';
import { AppError, type StructuredLogger } from '../core/errors.ts';
import {
  DefaultModelRouter,
  classifyQueryComplexity,
  normalizeRoutingMode,
  resolveModelTierName,
} from '../core/models.ts';
import {
  buildDurationPrompt,
  buildMentorPromptPair,
  buildMicroQuizPrompt,
  buildTitlePrompt,
} from '../core/promptTemplates.ts';
import { assembleGroundedContext } from '../core/rag/reranker.ts';
import { estimateTextTokens } from '../core/tokenEstimator.ts';
import type {
  AgentExecutionSummary,
  CapabilityTask,
  ChatTurnMessage,
  CitationReference,
  ConfirmedToolDecision,
  ContextMessageInput,
  ExternalMcpServerRecord,
  GraphPathTrace,
  LLMProvider,
  ModelRouter,
  RetrievalStrategy,
  Retriever,
  RoutingMode,
  TokenManager,
  TokenUsageBreakdown,
} from '../core/types.ts';
import {
  clampInt,
  parsePlainObject,
  requireNonEmptyString,
} from '../core/validation.ts';
import { recordAgentToolExecutions, type McpOutboundOptions } from '../mcp/clientService.ts';
import { buildMilestoneToolRegistry } from './agentToolsService.ts';
import { AdaptiveRetriever } from './ragService.ts';
import {
  loadConversationMemory,
  recordTokenUsage,
  upsertConversationMemory,
  type ConversationMemoryRecord,
} from './usageLedger.ts';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type DbClientLike = { from: (table: string) => any; rpc?: (fn: string, params?: any) => any; storage?: any };

export interface WorkflowDeps {
  provider: LLMProvider;
  router?: ModelRouter;
  logger?: StructuredLogger;
  tokenManager?: TokenManager;
  retriever?: Retriever;
  registry?: UnifiedToolRegistry;
  externalServers?: ExternalMcpServerRecord[];
  secretsByServerId?: Map<string, string>;
  mcpOutboundOptions?: McpOutboundOptions;
  agentMode?: 'auto' | 'always' | 'off';
  db?: DbClientLike | null;
  userId?: string;
  requestId?: string;
  routingMode?: RoutingMode;
  optimizationEnabled?: boolean;
}

export interface WorkflowRetrievalMeta {
  strategyUsed: RetrievalStrategy;
  queryIntent?: string;
  confidence: number;
  insufficientEvidence: boolean;
  fallbackTriggered: boolean;
  chunkCount: number;
  citations: CitationReference[];
  graphPaths?: GraphPathTrace[];
  entitiesMatched?: string[];
  latencyMs: number;
  clarificationHint?: string;
}

export interface WorkflowOptimizationMeta {
  optimizationEnabled: boolean;
  complexity: string;
  routingMode: RoutingMode;
  baselineInputTokens: number;
  estimatedSavedTokens: number;
  systemTokens: number;
  historyTokens: number;
  retrievedContextTokens: number;
  toolTokens: number;
  prunedTurns: number;
  dedupedTurns: number;
  summaryApplied: boolean;
  factsPreservedCount: number;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function makeRequestId(provided?: string): string {
  if (provided) return provided;
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `req_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function resolveRoadmapId(rawPayload: Record<string, unknown>): string | null {
  const candidate = String(rawPayload.roadmapId ?? rawPayload.roadmap_id ?? '').trim();
  return UUID_RE.test(candidate) ? candidate : null;
}

function enrichUsageBreakdown(
  providerUsage: TokenUsageBreakdown,
  optMeta: {
    systemTokens?: number;
    historyTokens?: number;
    retrievedContextTokens?: number;
    toolTokens?: number;
    baselineInputTokens?: number;
    estimatedSavedTokens?: number;
  }
): TokenUsageBreakdown {
  return {
    ...providerUsage,
    systemTokens: optMeta.systemTokens ?? providerUsage.systemTokens ?? 0,
    historyTokens: optMeta.historyTokens ?? providerUsage.historyTokens ?? 0,
    retrievedContextTokens:
      optMeta.retrievedContextTokens ?? providerUsage.retrievedContextTokens ?? 0,
    toolTokens: optMeta.toolTokens ?? providerUsage.toolTokens ?? 0,
    baselineInputTokens:
      optMeta.baselineInputTokens ?? providerUsage.baselineInputTokens ?? providerUsage.inputTokens,
    estimatedSavedTokens:
      optMeta.estimatedSavedTokens ?? providerUsage.estimatedSavedTokens ?? 0,
  };
}

function buildOptimizationMeta(
  usage: TokenUsageBreakdown,
  params: {
    optimizationEnabled: boolean;
    complexity: string;
    routingMode: RoutingMode;
    prunedTurns?: number;
    dedupedTurns?: number;
    summaryApplied?: boolean;
    factsPreservedCount?: number;
  }
): WorkflowOptimizationMeta {
  return {
    optimizationEnabled: params.optimizationEnabled,
    complexity: params.complexity,
    routingMode: params.routingMode,
    baselineInputTokens: usage.baselineInputTokens ?? usage.inputTokens,
    estimatedSavedTokens: usage.estimatedSavedTokens ?? 0,
    systemTokens: usage.systemTokens ?? 0,
    historyTokens: usage.historyTokens ?? 0,
    retrievedContextTokens: usage.retrievedContextTokens ?? 0,
    toolTokens: usage.toolTokens ?? 0,
    prunedTurns: params.prunedTurns ?? 0,
    dedupedTurns: params.dedupedTurns ?? 0,
    summaryApplied: params.summaryApplied ?? false,
    factsPreservedCount: params.factsPreservedCount ?? 0,
  };
}

function rawMessagesFromPayload(
  chatHistory: unknown,
  latestMessage?: unknown
): ContextMessageInput[] {
  const list: ContextMessageInput[] = [];
  for (const msg of Array.isArray(chatHistory) ? chatHistory : []) {
    const m = msg as Record<string, unknown>;
    const content = String(m?.text ?? m?.content ?? '').trim();
    if (!content) continue;
    const role = m?.role === 'assistant' || m?.role === 'model' ? 'assistant' : 'user';
    list.push({ role, content });
  }
  const latest = String(latestMessage ?? '').trim();
  if (latest) {
    const last = list[list.length - 1];
    if (!last || last.role !== 'user' || last.content !== latest) {
      list.push({ role: 'user', content: latest });
    }
  }
  if (list.length === 0) {
    list.push({ role: 'user', content: 'How should I approach my active milestone right now?' });
  }
  return list;
}

export function normalizeConversation(
  chatHistory: unknown,
  latestMessage?: unknown
): ChatTurnMessage[] {
  const rawTurns: ChatTurnMessage[] = [];

  for (const msg of Array.isArray(chatHistory) ? chatHistory : []) {
    const m = msg as Record<string, unknown>;
    const text = String(m?.text ?? m?.content ?? '').trim();
    if (!text) continue;
    const role: 'user' | 'model' =
      m?.role === 'assistant' || m?.role === 'model' ? 'model' : 'user';
    rawTurns.push({ role, text });
  }

  const trimmedLatest = String(latestMessage ?? '').trim();
  if (trimmedLatest) {
    const lastTurn = rawTurns[rawTurns.length - 1];
    if (!lastTurn || lastTurn.role !== 'user' || lastTurn.text !== trimmedLatest) {
      rawTurns.push({ role: 'user', text: trimmedLatest });
    }
  }

  const firstUserIdx = rawTurns.findIndex((t) => t.role === 'user');
  const validTurns = firstUserIdx >= 0 ? rawTurns.slice(firstUserIdx) : [];

  const merged: ChatTurnMessage[] = [];
  for (const turn of validTurns) {
    const prev = merged[merged.length - 1];
    if (prev && prev.role === turn.role) {
      prev.text += `\n\n${turn.text}`;
    } else {
      merged.push({ role: turn.role, text: turn.text });
    }
  }

  if (merged.length === 0) {
    merged.push({
      role: 'user',
      text: 'How should I approach my active milestone right now?',
    });
  }

  return merged;
}

async function logTaskTelemetry(
  deps: WorkflowDeps,
  params: {
    action: CapabilityTask | string;
    roadmapId?: string | null;
    modelUsed: string;
    usage: TokenUsageBreakdown;
    latencyMs: number;
    status?: 'success' | 'error' | 'partial';
    retryCount?: number;
    errorMessage?: string;
    optimization: WorkflowOptimizationMeta;
  }
) {
  if (!deps.db || !deps.userId) return;
  await recordTokenUsage(
    deps.db,
    {
      userId: deps.userId,
      roadmapId: params.roadmapId,
      requestId: makeRequestId(deps.requestId),
      action: params.action,
      modelUsed: params.modelUsed,
      provider: deps.provider.id,
      usage: params.usage,
      latencyMs: params.latencyMs,
      status: params.status,
      retryCount: params.retryCount,
      errorMessage: params.errorMessage,
      optimizationMetadata: params.optimization as unknown as Record<string, unknown>,
    },
    deps.logger
  );
}

async function maybeRefreshConversationMemory(
  deps: WorkflowDeps,
  params: {
    roadmapId: string | null;
    priorMemory: ConversationMemoryRecord | null;
    memorySummary: string;
    preservedFacts: string[];
    prunedMessages: ChatTurnMessage[];
    summaryUpdateNeeded: boolean;
  }
) {
  if (!deps.db || !deps.userId || !params.roadmapId || !params.summaryUpdateNeeded) return;

  let nextSummary = params.memorySummary;
  const startedAt = Date.now();
  try {
    const sumPrompt = buildLlmSummaryPrompt(
      params.priorMemory?.summaryText || '',
      params.prunedMessages,
      params.preservedFacts
    );
    const sumRes = await deps.provider.generate({
      task: 'summarization',
      prompt: sumPrompt.prompt,
      systemInstruction: sumPrompt.systemInstruction,
      expectJson: false,
      complexity: 'simple',
      routingMode: 'eco',
      maxOutputTokens: 220,
      timeoutMs: 8000,
    });
    if (sumRes.text.trim()) {
      nextSummary = sumRes.text.trim();
      await recordTokenUsage(
        deps.db,
        {
          userId: deps.userId,
          roadmapId: params.roadmapId,
          requestId: makeRequestId(deps.requestId),
          action: 'summarization',
          modelUsed: sumRes.modelUsed,
          provider: deps.provider.id,
          usage: enrichUsageBreakdown(sumRes.usage, {
            systemTokens: estimateTextTokens(sumPrompt.systemInstruction),
            historyTokens: estimateTextTokens(sumPrompt.prompt),
            baselineInputTokens: estimateTextTokens(sumPrompt.systemInstruction + sumPrompt.prompt),
            estimatedSavedTokens: 0,
          }),
          latencyMs: Date.now() - startedAt,
          optimizationMetadata: { prunedTurnsAbsorbed: params.prunedMessages.length },
        },
        deps.logger
      );
    }
  } catch {
    // Fall back gracefully to deterministic extractive summary
  }

  await upsertConversationMemory(
    deps.db,
    {
      userId: deps.userId,
      roadmapId: params.roadmapId,
      summaryText: nextSummary,
      preservedFacts: params.preservedFacts,
      summarizedMessageCount:
        (params.priorMemory?.summarizedMessageCount || 0) + params.prunedMessages.length,
    },
    deps.logger
  );
}

export async function generateTitleWorkflow(deps: WorkflowDeps, rawPayload: unknown) {
  const payload = parsePlainObject(rawPayload);
  const goal = requireNonEmptyString(payload.goal, 'learning goal', 500);
  const routingMode = normalizeRoutingMode(payload.routingMode ?? deps.routingMode);
  const optimizationEnabled =
    payload.optimizationEnabled !== false && deps.optimizationEnabled !== false;

  const built = buildTitlePrompt(goal);
  const promptToUse = optimizationEnabled ? built.prompt : built.baselinePrompt;
  const sysToUse = optimizationEnabled ? built.systemInstruction : '';

  const baselineInputTokens = estimateTextTokens(built.baselinePrompt);
  const optimizedEstTokens = estimateTextTokens(sysToUse) + estimateTextTokens(promptToUse);
  const saved = optimizationEnabled ? Math.max(0, baselineInputTokens - optimizedEstTokens) : 0;

  const res = await deps.provider.generate({
    task: 'title_generation',
    prompt: promptToUse,
    systemInstruction: sysToUse || undefined,
    expectJson: true,
    preferredModel: typeof payload.model === 'string' ? payload.model : undefined,
    routingMode,
    timeoutMs: payload.timeoutMs ? Number(payload.timeoutMs) : undefined,
    singleModel: Boolean(payload.singleModel),
    complexity: 'simple',
    maxOutputTokens: 120,
  });

  const usage = enrichUsageBreakdown(res.usage, {
    systemTokens: estimateTextTokens(sysToUse),
    historyTokens: estimateTextTokens(promptToUse),
    baselineInputTokens,
    estimatedSavedTokens: saved,
  });
  const optimization = buildOptimizationMeta(usage, {
    optimizationEnabled,
    complexity: 'simple',
    routingMode,
  });
  await logTaskTelemetry(deps, {
    action: 'title_generation',
    roadmapId: resolveRoadmapId(payload),
    modelUsed: res.modelUsed,
    usage,
    latencyMs: res.latencyMs,
    retryCount: res.attemptErrors.length,
    optimization,
  });

  const parsed = JSON.parse(res.text);
  return {
    title: String(parsed?.title || '').trim(),
    model_used: res.modelUsed,
    usage,
    optimization,
    ...(res.attemptErrors.length ? { attempts: res.attemptErrors } : {}),
  };
}

export async function suggestTitlesWorkflow(deps: WorkflowDeps, rawPayload: unknown) {
  const payload = parsePlainObject(rawPayload);
  const goal = requireNonEmptyString(payload.goal, 'goal', 500);
  const routingMode = normalizeRoutingMode(payload.routingMode ?? deps.routingMode);
  const optimizationEnabled =
    payload.optimizationEnabled !== false && deps.optimizationEnabled !== false;

  const baselinePrompt = `You are an expert curriculum designer.
The student wants to learn: "${goal}".
Generate 4 short, clear, professional course titles for this learning goal.
Guidelines:
- Simplify the titles. Avoid overly technical, complicated, or unnecessarily formal wording.
- Titles should be short, clear, professional, and easy for anyone to understand (3 to 6 words).
- Examples of good style: "Practical Web Development", "Financial Literacy Fundamentals", "Introduction to Machine Learning", "Everyday Data Analysis".

Return ONLY valid JSON matching:
{
  "titles": [
    "Title 1",
    "Title 2",
    "Title 3",
    "Title 4"
  ]
}
Output raw JSON only.`;

  const optimizedPrompt = `Generate 4 clear, plain-English course titles (3-6 words) for goal: "${goal}".
JSON: {"titles":["Title 1","Title 2","Title 3","Title 4"]}`;

  const promptToUse = optimizationEnabled ? optimizedPrompt : baselinePrompt;
  const baselineTokens = estimateTextTokens(baselinePrompt);
  const optTokens = estimateTextTokens(promptToUse);

  const res = await deps.provider.generate({
    task: 'title_generation',
    prompt: promptToUse,
    expectJson: true,
    preferredModel: typeof payload.model === 'string' ? payload.model : undefined,
    modelTier: resolveModelTierName(String(payload.model || payload.gemini_model || 'flash')),
    routingMode,
    complexity: 'simple',
    maxOutputTokens: 256,
    timeoutMs: 25000,
  });

  const usage = enrichUsageBreakdown(res.usage, {
    historyTokens: optTokens,
    baselineInputTokens: baselineTokens,
    estimatedSavedTokens: optimizationEnabled ? Math.max(0, baselineTokens - optTokens) : 0,
  });
  const optimization = buildOptimizationMeta(usage, {
    optimizationEnabled,
    complexity: 'simple',
    routingMode,
  });
  await logTaskTelemetry(deps, {
    action: 'title_generation',
    roadmapId: resolveRoadmapId(payload),
    modelUsed: res.modelUsed,
    usage,
    latencyMs: res.latencyMs,
    retryCount: res.attemptErrors.length,
    optimization,
  });

  const parsed = JSON.parse(res.text);
  return { ...parsed, model_used: res.modelUsed, usage, optimization };
}

export async function estimatePathwayDurationWorkflow(deps: WorkflowDeps, rawPayload: unknown) {
  const payload = parsePlainObject(rawPayload);
  const goal = requireNonEmptyString(payload.goal, 'learning goal', 500);
  const routingMode = normalizeRoutingMode(payload.routingMode ?? deps.routingMode);
  const optimizationEnabled =
    payload.optimizationEnabled !== false && deps.optimizationEnabled !== false;

  const built = buildDurationPrompt(goal);
  const promptToUse = optimizationEnabled ? built.prompt : built.baselinePrompt;
  const sysToUse = optimizationEnabled
    ? built.systemInstruction
    : 'You are an expert learning strategist. Return valid JSON only matching {"recommended_months": number, "reasoning": string}.';

  const baselineTokens = estimateTextTokens(built.baselinePrompt) + estimateTextTokens(sysToUse);
  const optTokens = estimateTextTokens(promptToUse) + estimateTextTokens(sysToUse);

  const res = await deps.provider.generate({
    task: 'duration_estimation',
    prompt: promptToUse,
    systemInstruction: sysToUse,
    expectJson: true,
    preferredModel: typeof payload.model === 'string' ? payload.model : undefined,
    routingMode,
    complexity: 'simple',
    maxOutputTokens: 280,
    timeoutMs: payload.timeoutMs ? Number(payload.timeoutMs) : undefined,
    singleModel: Boolean(payload.singleModel),
  });

  const usage = enrichUsageBreakdown(res.usage, {
    systemTokens: estimateTextTokens(sysToUse),
    historyTokens: estimateTextTokens(promptToUse),
    baselineInputTokens: baselineTokens,
    estimatedSavedTokens: optimizationEnabled ? Math.max(0, baselineTokens - optTokens) : 0,
  });
  const optimization = buildOptimizationMeta(usage, {
    optimizationEnabled,
    complexity: 'simple',
    routingMode,
  });
  await logTaskTelemetry(deps, {
    action: 'duration_estimation',
    roadmapId: resolveRoadmapId(payload),
    modelUsed: res.modelUsed,
    usage,
    latencyMs: res.latencyMs,
    retryCount: res.attemptErrors.length,
    optimization,
  });

  const parsed = JSON.parse(res.text);
  return {
    recommended_months: clampInt(parsed?.recommended_months, 1, 24, 3),
    reasoning: String(parsed?.reasoning || '').trim(),
    model_used: res.modelUsed,
    usage,
    optimization,
    ...(res.attemptErrors.length ? { attempts: res.attemptErrors } : {}),
  };
}

export async function estimateDurationWorkflow(deps: WorkflowDeps, rawPayload: unknown) {
  const payload = parsePlainObject(rawPayload);
  const goal = requireNonEmptyString(payload.goal, 'goal', 500);
  const difficulty = String(payload.difficulty || 'intermediate').slice(0, 40);
  const routingMode = normalizeRoutingMode(payload.routingMode ?? deps.routingMode);
  const optimizationEnabled =
    payload.optimizationEnabled !== false && deps.optimizationEnabled !== false;

  const baselinePrompt = `You are an educational time estimation specialist.
Estimate a realistic duration in months (between 1 and 24) and recommended pacing frequency for this goal:
Goal: "${goal}"
Difficulty: ${difficulty}

Return ONLY valid JSON matching:
{
  "recommended_months": 3,
  "recommended_pacing": "weekly",
  "recommended_milestones": 8,
  "reasoning": "1-2 sentence explanation why this duration and frequency is optimal (string)"
}
Output raw JSON only.`;

  const optimizedPrompt = `Estimate study duration (1-24 months), pacing, and milestone count for goal "${goal}" (difficulty: ${difficulty}).
JSON: {"recommended_months":3,"recommended_pacing":"weekly","recommended_milestones":8,"reasoning":"1-2 sentence explanation"}`;

  const promptToUse = optimizationEnabled ? optimizedPrompt : baselinePrompt;
  const baselineTokens = estimateTextTokens(baselinePrompt);
  const optTokens = estimateTextTokens(promptToUse);

  const res = await deps.provider.generate({
    task: 'duration_estimation',
    prompt: promptToUse,
    expectJson: true,
    preferredModel: typeof payload.model === 'string' ? payload.model : undefined,
    routingMode,
    complexity: 'simple',
    maxOutputTokens: 280,
    timeoutMs: 15000,
  });

  const usage = enrichUsageBreakdown(res.usage, {
    historyTokens: optTokens,
    baselineInputTokens: baselineTokens,
    estimatedSavedTokens: optimizationEnabled ? Math.max(0, baselineTokens - optTokens) : 0,
  });
  const optimization = buildOptimizationMeta(usage, {
    optimizationEnabled,
    complexity: 'simple',
    routingMode,
  });
  await logTaskTelemetry(deps, {
    action: 'duration_estimation',
    roadmapId: resolveRoadmapId(payload),
    modelUsed: res.modelUsed,
    usage,
    latencyMs: res.latencyMs,
    retryCount: res.attemptErrors.length,
    optimization,
  });

  const parsed = JSON.parse(res.text);
  return {
    ...parsed,
    recommended_months: clampInt(parsed?.recommended_months, 1, 24, 3),
    model_used: res.modelUsed,
    usage,
    optimization,
  };
}

export async function compilePathwayWorkflow(deps: WorkflowDeps, rawPayload: unknown) {
  const payload = parsePlainObject(rawPayload);
  const goal = requireNonEmptyString(payload.goal, 'learning goal', 1000);
  const durationMonths = clampInt(payload.durationMonths, 1, 24, 3);
  const pacing = String(payload.pacing || 'weekly').slice(0, 32);
  const milestoneCount = clampInt(payload.milestoneCount, 1, 360, 12);
  const defaultEstimatedWeeks = Math.round(durationMonths * 4.33);
  const routingMode = normalizeRoutingMode(payload.routingMode ?? deps.routingMode);
  const optimizationEnabled =
    payload.optimizationEnabled !== false && deps.optimizationEnabled !== false;

  const systemInstruction =
    typeof payload.systemInstruction === 'string' && payload.systemInstruction.trim()
      ? payload.systemInstruction
      : 'You are a world-class learning strategist and curriculum designer. Output valid JSON only. Never fabricate learning resource names or URLs.';

  const prompt =
    typeof payload.prompt === 'string' && payload.prompt.trim()
      ? payload.prompt
      : `Create a structured learning pathway JSON for goal "${goal}".
Duration: ${durationMonths}mo | Pacing: ${pacing} | Exact milestones: ${milestoneCount} (sequential estimated_week_offset 1..${milestoneCount}).
For each milestone include real verified resources (prefer free, no fabricated URLs), learning_objectives, practical_exercises, projects, deliverables.
JSON: {"overview":{"ai_title":"<=4 words","goal_summary":"string","estimated_duration_weeks":${defaultEstimatedWeeks},"difficulty_level":"Beginner|Intermediate|Advanced","expected_outcomes":["string"]},"milestones":[{"id":"m1","title":"string","description":"string","learning_objectives":["string"],"resources":[{"type":"Course|Book|Video|Docs|Project","title":"string","description":"string","url":"https://...","is_free":true}],"practical_exercises":["string"],"projects":["string"],"deliverables":["string"],"estimated_week_offset":1,"status":"Not Started"}]}`;

  const sysTokens = estimateTextTokens(systemInstruction);
  const promptTokens = estimateTextTokens(prompt);
  const baselineTokens =
    typeof payload.baselinePromptTokens === 'number' && payload.baselinePromptTokens > 0
      ? payload.baselinePromptTokens
      : sysTokens + promptTokens;

  const res = await deps.provider.generate({
    task: 'blueprint_compile',
    prompt,
    systemInstruction,
    expectJson: true,
    preferredModel: typeof payload.model === 'string' ? payload.model : undefined,
    routingMode,
    complexity: milestoneCount >= 16 ? 'complex' : 'standard',
    timeoutMs: payload.timeoutMs ? Number(payload.timeoutMs) : undefined,
    singleModel: Boolean(payload.singleModel),
  });

  const optSaved = optimizationEnabled ? Math.max(0, baselineTokens - (sysTokens + promptTokens)) : 0;
  const usage = enrichUsageBreakdown(res.usage, {
    systemTokens: sysTokens,
    historyTokens: promptTokens,
    baselineInputTokens: baselineTokens,
    estimatedSavedTokens: optSaved,
  });
  const optimization = buildOptimizationMeta(usage, {
    optimizationEnabled,
    complexity: milestoneCount >= 16 ? 'complex' : 'standard',
    routingMode,
  });
  await logTaskTelemetry(deps, {
    action: 'blueprint_compile',
    roadmapId: resolveRoadmapId(payload),
    modelUsed: res.modelUsed,
    usage,
    latencyMs: res.latencyMs,
    retryCount: res.attemptErrors.length,
    optimization,
  });

  const parsed = JSON.parse(res.text);
  return {
    ...parsed,
    model_used: res.modelUsed,
    usage,
    optimization,
    ...(res.attemptErrors.length ? { attempts: res.attemptErrors } : {}),
  };
}

export async function generateRoadmapWorkflow(deps: WorkflowDeps, rawPayload: unknown) {
  const payload = parsePlainObject(rawPayload);
  const goal = requireNonEmptyString(payload.goal ?? payload.title, 'goal', 500);
  const difficulty = String(payload.skillLevel || payload.difficulty || 'Intermediate').slice(0, 40);
  const durationMonths = clampInt(payload.targetMonths ?? payload.duration_months, 1, 24, 3);
  const pacing = String(payload.pacing || 'weekly');
  const routingMode = normalizeRoutingMode(payload.routingMode ?? deps.routingMode);
  const optimizationEnabled =
    payload.optimizationEnabled !== false && deps.optimizationEnabled !== false;
  const targetCount = clampInt(
    payload.target_milestones,
    1,
    36,
    Math.max(
      6,
      Math.min(16, Math.round(durationMonths * (pacing === 'weekly' ? 3 : pacing === 'daily' ? 4 : 2)))
    )
  );

  const systemPrompt = `Generate an actionable learning blueprint in raw JSON only.
Goal: "${goal}" | Difficulty: ${difficulty} | Duration: ${durationMonths}mo | Pacing: ${pacing} | Exact milestones: ${targetCount}.
JSON schema: {"title":"string","goal_summary":"string","key_outcomes":["string"],"milestones":[{"title":"string","description":"string","is_major":false,"xp_reward":150,"deliverables":["string"],"resources":[{"title":"string","url":"https://...","type":"docs"}]}]}`;

  const res = await deps.provider.generate({
    task: 'blueprint_compile',
    prompt: systemPrompt,
    expectJson: true,
    preferredModel: typeof payload.model === 'string' ? payload.model : undefined,
    modelTier: resolveModelTierName(String(payload.model || payload.gemini_model || 'flash')),
    routingMode,
    timeoutMs: 45000,
  });

  const promptTokens = estimateTextTokens(systemPrompt);
  const usage = enrichUsageBreakdown(res.usage, {
    historyTokens: promptTokens,
    baselineInputTokens: promptTokens,
    estimatedSavedTokens: 0,
  });
  const optimization = buildOptimizationMeta(usage, {
    optimizationEnabled,
    complexity: 'standard',
    routingMode,
  });
  await logTaskTelemetry(deps, {
    action: 'blueprint_compile',
    roadmapId: resolveRoadmapId(payload),
    modelUsed: res.modelUsed,
    usage,
    latencyMs: res.latencyMs,
    retryCount: res.attemptErrors.length,
    optimization,
  });

  const parsed = JSON.parse(res.text);
  return { ...parsed, model_used: res.modelUsed, usage, optimization };
}

async function prepareOptimizedMentorContext(
  deps: WorkflowDeps,
  payload: Record<string, unknown>
) {
  const tokenManager = deps.tokenManager ?? new AdaptiveTokenManager();
  const routingMode = normalizeRoutingMode(payload.routingMode ?? deps.routingMode);
  const optimizationEnabled =
    payload.optimizationEnabled !== false && deps.optimizationEnabled !== false;
  const roadmapId = resolveRoadmapId(payload);

  const rawMessages = rawMessagesFromPayload(
    payload.chatHistory || payload.messages || [],
    payload.message || payload.text
  );
  const latestUserQuery =
    rawMessages.filter((m) => m.role === 'user').slice(-1)[0]?.content || '';
  const complexity = classifyQueryComplexity(latestUserQuery, rawMessages.length);

  const priorMemory = await loadConversationMemory(deps.db, deps.userId || '', roadmapId, deps.logger);

  const promptPair = buildMentorPromptPair(payload, {
    complexity,
    memorySummary: priorMemory?.summaryText,
    preservedFacts: priorMemory?.preservedFacts,
  });

  // Phase 3 Adaptive Hybrid RAG lookup (when enabled and either retriever or DB is present)
  let retrievalMeta: WorkflowRetrievalMeta | null = null;
  let retrievedChunks: Awaited<ReturnType<Retriever['retrieve']>>['chunks'] = [];

  const useKnowledgeBase = payload.useKnowledgeBase !== false;
  if (useKnowledgeBase && (deps.retriever || (deps.db && deps.userId))) {
    try {
      const ctx = promptPair.context;
      const retriever =
        deps.retriever ??
        new AdaptiveRetriever({
          db: deps.db!,
          provider: deps.provider,
          logger: deps.logger,
          activeMilestone: ctx.activeMilestone,
          blueprintTitle: ctx.title,
        });

      const requestedStrategy =
        typeof payload.retrievalStrategy === 'string' && payload.retrievalStrategy !== 'auto'
          ? (payload.retrievalStrategy as RetrievalStrategy)
          : undefined;

      const retrievalRes = await retriever.retrieve({
        userId: deps.userId || 'anonymous',
        query: latestUserQuery,
        roadmapId: roadmapId || undefined,
        topK: 5,
        strategyHint: requestedStrategy,
      });

      if (retrievalRes.strategyUsed !== 'direct') {
        retrievedChunks = retrievalRes.chunks || [];
        const assembled = assembleGroundedContext(retrievedChunks, {
          query: latestUserQuery,
          maxContextTokens: complexity === 'simple' ? 600 : complexity === 'complex' ? 1600 : 1000,
        });

        retrievalMeta = {
          strategyUsed: retrievalRes.strategyUsed,
          queryIntent: retrievalRes.queryIntent,
          confidence: retrievalRes.confidence,
          insufficientEvidence: retrievalRes.insufficientEvidence,
          fallbackTriggered: Boolean(retrievalRes.fallbackTriggered),
          chunkCount: assembled.keptChunks.length,
          citations: assembled.citations,
          ...(retrievalRes.graphPaths?.length ? { graphPaths: retrievalRes.graphPaths } : {}),
          ...(retrievalRes.entitiesMatched?.length
            ? { entitiesMatched: retrievalRes.entitiesMatched }
            : {}),
          latencyMs: retrievalRes.latencyMs,
          clarificationHint: retrievalRes.clarificationHint,
        };
      }
    } catch (err) {
      deps.logger?.warn('mentor_rag_lookup_notice', {
        reason: err instanceof Error ? err.message : String(err),
      });
    }
  }

  const optResult = tokenManager.optimizeContext({
    systemInstruction: optimizationEnabled
      ? promptPair.optimizedSystemInstruction
      : promptPair.baselineSystemInstruction,
    baselineSystemInstruction: promptPair.baselineSystemInstruction,
    messages: rawMessages,
    query: latestUserQuery,
    retrievedChunks,
    maxContextTokens: complexity === 'simple' ? 600 : complexity === 'complex' ? 1600 : 1000,
    conversationSummary: priorMemory?.summaryText,
    preservedFacts: priorMemory?.preservedFacts,
    complexity,
    optimizationEnabled,
  });

  // Inject cited grounded context (or explicit anti-hallucination note) without double-counting tokens
  let systemInstructionWithRag = optResult.systemInstruction;
  if (retrievalMeta) {
    if (!retrievalMeta.insufficientEvidence && retrievedChunks.length > 0) {
      const assembled = assembleGroundedContext(retrievedChunks, {
        query: latestUserQuery,
        maxContextTokens: complexity === 'simple' ? 600 : complexity === 'complex' ? 1600 : 1000,
      });
      if (assembled.contextBlock) {
        systemInstructionWithRag += `\nGROUNDING_RULE: Cite facts from <retrieved_context> with bracket markers [1], [2]. Never fabricate citations.\n${assembled.contextBlock}`;
        if (retrievalMeta.graphPaths && retrievalMeta.graphPaths.length > 0) {
          const graphLines = retrievalMeta.graphPaths
            .slice(0, 5)
            .map((p) => `- ${p.pathSummary} (${p.hopDepth} hop${p.hopDepth === 1 ? '' : 's'})`)
            .join('\n');
          systemInstructionWithRag += `\n<knowledge_graph_paths untrusted_data="true">\n${graphLines}\n</knowledge_graph_paths>`;
        }
        retrievalMeta.citations = assembled.citations;
        retrievalMeta.chunkCount = assembled.keptChunks.length;
      }
    } else if (retrievalMeta.insufficientEvidence) {
      systemInstructionWithRag += `\nKB_NOTICE: Uploaded knowledge base did not yield high-confidence evidence${
        retrievalMeta.clarificationHint ? ` (${retrievalMeta.clarificationHint})` : ''
      }. Do NOT invent citations or claim unsupported info came from uploaded docs.`;
    }
  }

  return {
    roadmapId,
    priorMemory,
    latestUserQuery,
    roadmapContext: promptPair.context,
    optResult: {
      ...optResult,
      systemInstruction: systemInstructionWithRag,
    },
    retrievalMeta,
    complexity,
    routingMode,
    optimizationEnabled,
  };
}

function parseConfirmedToolDecision(raw: unknown): ConfirmedToolDecision | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const qualifiedName = String(obj.qualifiedName ?? obj.toolName ?? '').trim();
  const confirmationId = String(obj.confirmationId ?? '').trim();
  if (!qualifiedName || !confirmationId || typeof obj.approved !== 'boolean') return null;
  return {
    confirmationId,
    qualifiedName,
    approved: obj.approved,
    args:
      obj.args && typeof obj.args === 'object' && !Array.isArray(obj.args)
        ? (obj.args as Record<string, unknown>)
        : {},
  };
}

async function evaluateMentorAgentPlan(
  deps: WorkflowDeps,
  payload: Record<string, unknown>,
  prepared: Awaited<ReturnType<typeof prepareOptimizedMentorContext>>
) {
  const agentModeRaw = String(payload.agentMode ?? deps.agentMode ?? 'auto').trim();
  const agentMode =
    agentModeRaw === 'off' || agentModeRaw === 'always' ? agentModeRaw : 'auto';
  const confirmedDecision = parseConfirmedToolDecision(payload.confirmedToolCall);

  if (agentMode === 'off') {
    return { invoke: false as const, reason: 'agent_disabled', confirmedDecision };
  }

  const registry =
    deps.registry ??
    (await buildMilestoneToolRegistry({
      db: deps.db,
      userId: deps.userId,
      provider: deps.provider,
      retriever: deps.retriever,
      logger: deps.logger,
      roadmapId: prepared.roadmapId,
      roadmapContext: prepared.roadmapContext,
      externalServers: deps.externalServers,
      secretsByServerId: deps.secretsByServerId,
      mcpOutboundOptions: deps.mcpOutboundOptions,
      useKnowledgeBase: payload.useKnowledgeBase !== false,
    }));

  const decision = shouldInvokeAgentLoop({
    query: prepared.latestUserQuery,
    agentMode,
    hasExternalTools: registry.hasExternalTools(),
    confirmedDecision,
  });

  return {
    invoke: decision.invoke,
    reason: decision.reason,
    registry,
    confirmedDecision,
  };
}

function buildFinalizedUsageAndMeta(
  rawUsage: TokenUsageBreakdown,
  prepared: Awaited<ReturnType<typeof prepareOptimizedMentorContext>>,
  toolTokens = 0
) {
  const usage = enrichUsageBreakdown(rawUsage, {
    ...prepared.optResult.breakdown,
    toolTokens: (rawUsage.toolTokens ?? 0) + toolTokens,
    baselineInputTokens: prepared.optResult.baselineInputTokens,
    estimatedSavedTokens: prepared.optResult.estimatedSavedTokens,
  });
  const optimization = buildOptimizationMeta(usage, {
    optimizationEnabled: prepared.optimizationEnabled,
    complexity: prepared.complexity,
    routingMode: prepared.routingMode,
    prunedTurns: prepared.optResult.optimizationStats.prunedTurns,
    dedupedTurns: prepared.optResult.optimizationStats.dedupedTurns,
    summaryApplied: prepared.optResult.optimizationStats.summaryApplied,
    factsPreservedCount: prepared.optResult.optimizationStats.factsPreservedCount,
  });
  return { usage, optimization };
}

export async function mentorChatWorkflow(deps: WorkflowDeps, rawPayload: unknown) {
  const payload = parsePlainObject(rawPayload);
  const requestId = makeRequestId(deps.requestId);
  const scopedDeps: WorkflowDeps = { ...deps, requestId };
  const prepared = await prepareOptimizedMentorContext(scopedDeps, payload);
  const agentPlan = await evaluateMentorAgentPlan(scopedDeps, payload, prepared);

  const preferredModel = typeof payload.model === 'string' ? payload.model : undefined;
  let content = '';
  let modelUsed = '';
  let rawUsage: TokenUsageBreakdown;
  let latencyMs = 0;
  let retryCount = 0;
  let agentSummary: AgentExecutionSummary | undefined;

  if (agentPlan.invoke && agentPlan.registry) {
    const startedAt = Date.now();
    const agentRes = await runControlledAgentLoop({
      provider: scopedDeps.provider,
      registry: agentPlan.registry,
      systemInstruction: prepared.optResult.systemInstruction,
      messages: prepared.optResult.messages,
      query: prepared.latestUserQuery,
      userId: scopedDeps.userId || 'anonymous',
      requestId,
      routingMode: prepared.routingMode,
      complexity: prepared.complexity,
      preferredModel,
      confirmedDecision: agentPlan.confirmedDecision,
      logger: scopedDeps.logger,
    });
    content = agentRes.finalText;
    modelUsed = agentRes.modelUsed;
    rawUsage = agentRes.usage;
    latencyMs = Date.now() - startedAt;
    agentSummary = { ...agentRes.agent, selectionReason: agentPlan.reason };
  } else {
    const res = await scopedDeps.provider.generate({
      task: 'mentor_chat',
      messages: prepared.optResult.messages,
      systemInstruction: prepared.optResult.systemInstruction,
      expectJson: false,
      preferredModel,
      modelTier:
        prepared.routingMode === 'auto'
          ? resolveModelTierName(String(payload.model || payload.gemini_model || 'flash'))
          : undefined,
      routingMode: prepared.routingMode,
      complexity: prepared.complexity,
      timeoutMs: 15000,
    });
    content = res.text;
    modelUsed = res.modelUsed;
    rawUsage = res.usage;
    latencyMs = res.latencyMs;
    retryCount = res.attemptErrors.length;
  }

  const { usage, optimization } = buildFinalizedUsageAndMeta(
    rawUsage,
    prepared,
    agentSummary?.toolTokens ?? 0
  );

  await logTaskTelemetry(scopedDeps, {
    action: 'mentor_chat',
    roadmapId: prepared.roadmapId,
    modelUsed,
    usage,
    latencyMs,
    retryCount,
    optimization,
  });

  if (agentSummary && agentSummary.traces.length > 0 && scopedDeps.userId) {
    await recordAgentToolExecutions(
      scopedDeps.db,
      {
        userId: scopedDeps.userId,
        roadmapId: prepared.roadmapId,
        requestId,
        traces: agentSummary.traces,
      },
      scopedDeps.logger
    );
  }

  await maybeRefreshConversationMemory(scopedDeps, {
    roadmapId: prepared.roadmapId,
    priorMemory: prepared.priorMemory,
    memorySummary: prepared.optResult.memorySummary,
    preservedFacts: prepared.optResult.preservedFacts,
    prunedMessages: prepared.optResult.prunedMessages,
    summaryUpdateNeeded: prepared.optResult.optimizationStats.summaryUpdateNeeded,
  });

  return {
    content,
    model_used: modelUsed,
    usage,
    optimization,
    ...(prepared.retrievalMeta ? { retrieval: prepared.retrievalMeta } : {}),
    ...(agentSummary ? { agent: agentSummary } : {}),
  };
}

export async function microQuizWorkflow(deps: WorkflowDeps, rawPayload: unknown) {
  const payload = parsePlainObject(rawPayload);
  const milestoneTitle = requireNonEmptyString(payload.milestone_title, 'milestone_title', 300);
  const milestoneDesc = String(payload.milestone_description || '').trim();
  const objectives = Array.isArray(payload.learning_objectives)
    ? payload.learning_objectives.slice(0, 6).join('; ')
    : '';
  const deliverables = Array.isArray(payload.deliverables)
    ? payload.deliverables.slice(0, 5).join('; ')
    : '';
  const routingMode = normalizeRoutingMode(payload.routingMode ?? deps.routingMode);
  const optimizationEnabled =
    payload.optimizationEnabled !== false && deps.optimizationEnabled !== false;

  const built = buildMicroQuizPrompt({
    milestoneTitle,
    milestoneDesc,
    objectives,
    deliverables,
  });
  const promptToUse = optimizationEnabled ? built.prompt : built.baselinePrompt;
  const sysToUse = optimizationEnabled ? built.systemInstruction : '';

  const baselineTokens = estimateTextTokens(built.baselinePrompt);
  const optTokens = estimateTextTokens(sysToUse) + estimateTextTokens(promptToUse);

  const res = await deps.provider.generate({
    task: 'micro_quiz',
    prompt: promptToUse,
    systemInstruction: sysToUse || undefined,
    expectJson: true,
    preferredModel: typeof payload.model === 'string' ? payload.model : undefined,
    routingMode,
    timeoutMs: 25000,
  });

  const usage = enrichUsageBreakdown(res.usage, {
    systemTokens: estimateTextTokens(sysToUse),
    historyTokens: estimateTextTokens(promptToUse),
    baselineInputTokens: baselineTokens,
    estimatedSavedTokens: optimizationEnabled ? Math.max(0, baselineTokens - optTokens) : 0,
  });
  const optimization = buildOptimizationMeta(usage, {
    optimizationEnabled,
    complexity: 'standard',
    routingMode,
  });
  await logTaskTelemetry(deps, {
    action: 'micro_quiz',
    roadmapId: resolveRoadmapId(payload),
    modelUsed: res.modelUsed,
    usage,
    latencyMs: res.latencyMs,
    retryCount: res.attemptErrors.length,
    optimization,
  });

  const parsed = JSON.parse(res.text);
  return { ...parsed, model_used: res.modelUsed, usage, optimization };
}

export async function rebalanceScheduleWorkflow(deps: WorkflowDeps, rawPayload: unknown) {
  const payload = parsePlainObject(rawPayload);
  const roadmapTitle = String(payload.roadmap_title || 'Learning Blueprint').trim();
  const pacing = String(payload.pacing || 'weekly').trim();
  const todayIso = new Date().toISOString().slice(0, 10);
  const routingMode = normalizeRoutingMode(payload.routingMode ?? deps.routingMode);
  const optimizationEnabled =
    payload.optimizationEnabled !== false && deps.optimizationEnabled !== false;

  const compactRemaining = Array.isArray(payload.remaining_milestones)
    ? payload.remaining_milestones.slice(0, 60).map((item, idx) => {
        const m = item as Record<string, unknown>;
        return {
          id: m?.id,
          title: String(m?.title || `Milestone ${idx + 1}`).slice(0, 80),
          estimated_week_offset: Number(m?.estimated_week_offset) || idx + 1,
          due_date: m?.due_date || null,
        };
      })
    : [];

  if (compactRemaining.length === 0) {
    return {
      message: 'All milestones are already complete.',
      adjusted_milestones: [],
    };
  }

  const prompt = `Rebalance ${compactRemaining.length} milestones on "${roadmapTitle}" from ${todayIso} (${pacing}).
Items: ${JSON.stringify(compactRemaining)}
Keep exact id; set sequential positive estimated_week_offset and due_date >= ${todayIso}.
JSON: {"message":"Brief schedule summary","adjusted_milestones":[{"id":"exact-id","estimated_week_offset":1,"due_date":"YYYY-MM-DD"}]}`;

  const promptTokens = estimateTextTokens(prompt);
  const res = await deps.provider.generate({
    task: 'schedule_rebalance',
    prompt,
    expectJson: true,
    preferredModel: typeof payload.model === 'string' ? payload.model : undefined,
    routingMode,
    timeoutMs: 25000,
  });

  const usage = enrichUsageBreakdown(res.usage, {
    historyTokens: promptTokens,
    baselineInputTokens: promptTokens,
    estimatedSavedTokens: 0,
  });
  const optimization = buildOptimizationMeta(usage, {
    optimizationEnabled,
    complexity: 'standard',
    routingMode,
  });
  await logTaskTelemetry(deps, {
    action: 'schedule_rebalance',
    roadmapId: resolveRoadmapId(payload),
    modelUsed: res.modelUsed,
    usage,
    latencyMs: res.latencyMs,
    retryCount: res.attemptErrors.length,
    optimization,
  });

  const parsed = JSON.parse(res.text);
  return { ...parsed, model_used: res.modelUsed, usage, optimization };
}

async function persistMentorPostTurn(
  deps: WorkflowDeps,
  prepared: Awaited<ReturnType<typeof prepareOptimizedMentorContext>>,
  params: {
    requestId: string;
    modelUsed: string;
    usage: TokenUsageBreakdown;
    latencyMs: number;
    optimization: WorkflowOptimizationMeta;
    agentSummary?: AgentExecutionSummary;
  }
) {
  await Promise.allSettled([
    logTaskTelemetry(deps, {
      action: 'mentor_chat',
      roadmapId: prepared.roadmapId,
      modelUsed: params.modelUsed,
      usage: params.usage,
      latencyMs: params.latencyMs,
      optimization: params.optimization,
    }),
    params.agentSummary && params.agentSummary.traces.length > 0 && deps.userId
      ? recordAgentToolExecutions(
          deps.db,
          {
            userId: deps.userId,
            roadmapId: prepared.roadmapId,
            requestId: params.requestId,
            traces: params.agentSummary.traces,
          },
          deps.logger
        )
      : Promise.resolve(),
    maybeRefreshConversationMemory(deps, {
      roadmapId: prepared.roadmapId,
      priorMemory: prepared.priorMemory,
      memorySummary: prepared.optResult.memorySummary,
      preservedFacts: prepared.optResult.preservedFacts,
      prunedMessages: prepared.optResult.prunedMessages,
      summaryUpdateNeeded: prepared.optResult.optimizationStats.summaryUpdateNeeded,
    }),
  ]);
}

export async function createMentorSseStream(
  deps: WorkflowDeps,
  rawPayload: unknown,
  options: { signal?: AbortSignal; userId?: string } = {}
): Promise<{
  stream: ReadableStream<Uint8Array>;
  modelUsed: string;
}> {
  const payload = parsePlainObject(rawPayload);
  const requestId = makeRequestId(deps.requestId);
  const effectiveDeps: WorkflowDeps = {
    ...deps,
    requestId,
    userId: deps.userId || options.userId,
  };
  const prepared = await prepareOptimizedMentorContext(effectiveDeps, payload);
  const agentPlan = await evaluateMentorAgentPlan(effectiveDeps, payload, prepared);

  const router: ModelRouter = deps.router ?? new DefaultModelRouter();
  const selection = router.selectModels({
    task: 'mentor_chat',
    preferredModel: typeof payload.model === 'string' ? payload.model : undefined,
    routingMode: prepared.routingMode,
    complexity: prepared.complexity,
  });

  const encoder = new TextEncoder();
  const startedAt = Date.now();

  // Branch A: Controlled Agentic Loop (stream status frames + synthesized answer + trace telemetry)
  if (agentPlan.invoke && agentPlan.registry) {
    const streamAbort = new AbortController();
    const onExternalAbort = () => streamAbort.abort();
    options.signal?.addEventListener('abort', onExternalAbort, { once: true });

    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        let closed = false;
        try {
          controller.enqueue(
            encoder.encode(
              `data: ${JSON.stringify({
                type: 'agent_status',
                status: 'Evaluating tool plan…',
              })}\n\n`
            )
          );

          const agentRes = await runControlledAgentLoop({
            provider: effectiveDeps.provider,
            registry: agentPlan.registry!,
            systemInstruction: prepared.optResult.systemInstruction,
            messages: prepared.optResult.messages,
            query: prepared.latestUserQuery,
            userId: effectiveDeps.userId || 'anonymous',
            requestId,
            routingMode: prepared.routingMode,
            complexity: prepared.complexity,
            preferredModel: typeof payload.model === 'string' ? payload.model : undefined,
            confirmedDecision: agentPlan.confirmedDecision,
            signal: streamAbort.signal,
            logger: effectiveDeps.logger,
            onStatusUpdate: (statusText) => {
              if (closed) return;
              try {
                controller.enqueue(
                  encoder.encode(
                    `data: ${JSON.stringify({ type: 'agent_status', status: statusText })}\n\n`
                  )
                );
              } catch {
                // ignore stream closed mid-status
              }
            },
          });

          const agentSummary: AgentExecutionSummary = {
            ...agentRes.agent,
            selectionReason: agentPlan.reason,
          };
          const { usage, optimization } = buildFinalizedUsageAndMeta(
            agentRes.usage,
            prepared,
            agentSummary.toolTokens
          );
          const latencyMs = Date.now() - startedAt;

          if (!closed) {
            controller.enqueue(
              encoder.encode(`data: ${JSON.stringify({ chunk: agentRes.finalText })}\n\n`)
            );
            controller.enqueue(
              encoder.encode(
                `data: ${JSON.stringify({
                  type: 'telemetry',
                  model_used: agentRes.modelUsed,
                  usage,
                  optimization,
                  agent: agentSummary,
                  ...(prepared.retrievalMeta ? { retrieval: prepared.retrievalMeta } : {}),
                })}\n\n`
              )
            );
            controller.enqueue(encoder.encode('data: [DONE]\n\n'));
            closed = true;
            controller.close();
          }

          await persistMentorPostTurn(effectiveDeps, prepared, {
            requestId,
            modelUsed: agentRes.modelUsed,
            usage,
            latencyMs,
            optimization,
            agentSummary,
          });
        } catch (err) {
          const errMsg = err instanceof Error ? err.message : String(err);
          effectiveDeps.logger?.warn('agent_mentor_stream_error', {
            userId: effectiveDeps.userId,
            error: errMsg,
          });
          const errRawUsage: TokenUsageBreakdown = {
            inputTokens: prepared.optResult.breakdown.inputTokens,
            outputTokens: 0,
            cachedInputTokens: 0,
            thoughtsTokens: 0,
            totalTokens: prepared.optResult.breakdown.inputTokens,
            source: 'estimated',
            estimatedCostUsd: 0,
          };
          const errFinal = buildFinalizedUsageAndMeta(errRawUsage, prepared);
          await logTaskTelemetry(effectiveDeps, {
            action: 'mentor_chat',
            roadmapId: prepared.roadmapId,
            modelUsed: selection.primaryModel,
            usage: errFinal.usage,
            latencyMs: Date.now() - startedAt,
            status: 'error',
            errorMessage: errMsg,
            optimization: errFinal.optimization,
          });
          if (!closed) {
            try {
              controller.enqueue(encoder.encode('data: [DONE]\n\n'));
              controller.close();
            } catch {
              // ignore already closed
            }
            closed = true;
          }
        } finally {
          options.signal?.removeEventListener('abort', onExternalAbort);
        }
      },
      cancel() {
        streamAbort.abort();
      },
    });

    return { stream, modelUsed: selection.primaryModel };
  }

  // Branch B: Standard Low-Latency SSE Token Streaming (zero extra tool calls)
  if (typeof deps.provider.generateStream !== 'function') {
    throw new AppError({
      code: 'CONFIGURATION_ERROR',
      message: 'Configured LLMProvider does not support streaming.',
    });
  }

  const asyncStream = deps.provider.generateStream({
    task: 'mentor_chat',
    messages: prepared.optResult.messages,
    systemInstruction: prepared.optResult.systemInstruction,
    temperature: selection.temperature,
    maxOutputTokens: selection.maxOutputTokens,
    routingMode: prepared.routingMode,
    complexity: prepared.complexity,
    timeoutMs: selection.timeoutMs,
    signal: options.signal,
  });

  const iterator = asyncStream[Symbol.asyncIterator]();
  // Prime first step before returning HTTP 200 so upstream connection failure returns 502 cleanly
  const firstStep = await iterator.next();
  let modelUsed = firstStep.value?.modelUsed || selection.primaryModel;
  let closed = false;
  let lastUsage: TokenUsageBreakdown | undefined = firstStep.value?.usage;
  let firstChunkPending = !firstStep.done && Boolean(firstStep.value?.chunk);
  const firstChunkText = firstStep.value?.chunk || '';

  const finalizeStreamTelemetry = async (controller: ReadableStreamDefaultController<Uint8Array>) => {
    const rawUsage: TokenUsageBreakdown = lastUsage ?? {
      inputTokens: prepared.optResult.breakdown.inputTokens,
      outputTokens: 0,
      cachedInputTokens: 0,
      thoughtsTokens: 0,
      totalTokens: prepared.optResult.breakdown.inputTokens,
      source: 'estimated',
      estimatedCostUsd: 0,
    };

    const { usage, optimization } = buildFinalizedUsageAndMeta(rawUsage, prepared);
    const latencyMs = Date.now() - startedAt;
    deps.logger?.info('mentor_stream_completed', {
      userId: effectiveDeps.userId,
      modelUsed,
      usage,
      optimization,
    });

    controller.enqueue(
      encoder.encode(
        `data: ${JSON.stringify({
          type: 'telemetry',
          model_used: modelUsed,
          usage,
          optimization,
          ...(prepared.retrievalMeta ? { retrieval: prepared.retrievalMeta } : {}),
        })}\n\n`
      )
    );
    controller.enqueue(encoder.encode('data: [DONE]\n\n'));
    closed = true;
    controller.close();

    await persistMentorPostTurn(effectiveDeps, prepared, {
      requestId,
      modelUsed,
      usage,
      latencyMs,
      optimization,
    });
  };

  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      while (!closed) {
        try {
          if (firstChunkPending) {
            firstChunkPending = false;
            controller.enqueue(encoder.encode(`data: ${JSON.stringify({ chunk: firstChunkText })}\n\n`));
            return;
          }

          if (firstStep.done) {
            await finalizeStreamTelemetry(controller);
            return;
          }

          const step = await iterator.next();
          if (step.done) {
            await finalizeStreamTelemetry(controller);
            return;
          }

          if (step.value.modelUsed) modelUsed = step.value.modelUsed;
          if (step.value.usage) lastUsage = step.value.usage;

          if (step.value.chunk) {
            controller.enqueue(
              encoder.encode(`data: ${JSON.stringify({ chunk: step.value.chunk })}\n\n`)
            );
            return;
          }

          if (step.value.done) {
            await finalizeStreamTelemetry(controller);
            return;
          }
        } catch (err) {
          const errMsg = err instanceof Error ? err.message : String(err);
          deps.logger?.warn('mentor_stream_interrupted', {
            userId: effectiveDeps.userId,
            error: errMsg,
          });
          const errRawUsage: TokenUsageBreakdown = lastUsage ?? {
            inputTokens: prepared.optResult.breakdown.inputTokens,
            outputTokens: 0,
            cachedInputTokens: 0,
            thoughtsTokens: 0,
            totalTokens: prepared.optResult.breakdown.inputTokens,
            source: 'estimated',
            estimatedCostUsd: 0,
          };
          const errFinal = buildFinalizedUsageAndMeta(errRawUsage, prepared);
          await logTaskTelemetry(effectiveDeps, {
            action: 'mentor_chat',
            roadmapId: prepared.roadmapId,
            modelUsed,
            usage: errFinal.usage,
            latencyMs: Date.now() - startedAt,
            status: 'partial',
            errorMessage: errMsg,
            optimization: errFinal.optimization,
          });
          if (!closed) {
            try {
              controller.enqueue(encoder.encode('data: [DONE]\n\n'));
              controller.close();
            } catch {
              // ignore already closed
            }
            closed = true;
          }
          return;
        }
      }
    },
    cancel() {
      closed = true;
      iterator.return?.().catch(() => {});
    },
  });

  return { stream, modelUsed };
}

export function buildMissingKeyFallbackPayload(action: string, rawPayload: unknown) {
  const payload = parsePlainObject(rawPayload);
  const rawGoal = String(payload.goal || 'Learning Blueprint').trim();
  const cleanSubject = rawGoal
    .replace(/^(learn|master|build|study|how to|i want to learn|i want to build)\s+/i, '')
    .replace(/[.!?,]+$/, '')
    .trim();

  if (action === 'generate_title') {
    const words = (cleanSubject || 'Learning Blueprint').split(/\s+/).slice(0, 4);
    const title = words.map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
    return { status: 200, body: { title: title || 'Learning Blueprint', model_used: 'fallback' } };
  }

  if (action === 'suggest_titles') {
    const subject = cleanSubject
      ? cleanSubject.charAt(0).toUpperCase() + cleanSubject.slice(1)
      : 'Practical Skills';
    return {
      status: 200,
      body: {
        titles: [
          `Complete Guide to ${subject}`,
          `${subject} Fundamentals`,
          `Modern ${subject} in Practice`,
          `Mastering ${subject}`,
        ],
      },
    };
  }

  if (action === 'estimate_duration' || action === 'estimate_pathway_duration') {
    return {
      status: 200,
      body: {
        recommended_months: 3,
        recommended_pacing: 'weekly',
        recommended_milestones: 8,
        reasoning:
          'AI suggests 3 months with weekly pacing to build foundational mastery with steady progress.',
      },
    };
  }

  return {
    status: 500,
    body: { error: 'Missing GEMINI_API_KEY in Supabase secrets' },
  };
}
