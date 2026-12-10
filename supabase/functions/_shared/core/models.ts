// supabase/functions/_shared/core/models.ts
// Configuration-driven Gemini free-tier model catalog & task-aware model routing.

import type {
  CapabilityTask,
  ModelConfig,
  ModelRouter,
  ModelSelectionContext,
  ModelSelectionResult,
  ModelTier,
} from './types.ts';

export const DEFAULT_BLUEPRINT_MODEL = 'gemini-3.5-flash';
export const DEFAULT_CHAT_MODEL = 'gemini-3-flash-preview';
export const DEFAULT_EMBEDDING_MODEL = 'gemini-embedding-001';

export const RETIRED_MODELS = new Set<string>([
  'gemini-2.5-pro',
  'gemini-2.5-flash',
  'gemini-2.5-flash-lite',
  'gemini-2.0-flash',
  'gemini-2.0-flash-lite',
  'text-embedding-004',
  'embedding-001',
]);

export const MODEL_CATALOG: readonly ModelConfig[] = [
  {
    id: 'gemini-3.5-flash',
    provider: 'google_gemini',
    tier: 'flash',
    label: 'Gemini 3.5 Flash',
    supportsJsonMode: true,
    supportsStreaming: true,
    supportsToolCalling: true,
    supportsEmbeddings: false,
    maxOutputTokens: 32768,
    contextWindow: 1_000_000,
    freeTierRpmNote: 'Google AI Studio free tier subject to RPM/RPD quotas',
    referenceInputUsdPer1M: 0.1,
    referenceOutputUsdPer1M: 0.4,
  },
  {
    id: 'gemini-3.5-flash-lite',
    provider: 'google_gemini',
    tier: 'lite',
    label: 'Gemini 3.5 Flash-Lite',
    supportsJsonMode: true,
    supportsStreaming: true,
    supportsToolCalling: true,
    supportsEmbeddings: false,
    maxOutputTokens: 16384,
    contextWindow: 1_000_000,
    freeTierRpmNote: 'Higher free-tier throughput; suited for classification and titles',
    referenceInputUsdPer1M: 0.05,
    referenceOutputUsdPer1M: 0.2,
  },
  {
    id: 'gemini-3-flash-preview',
    provider: 'google_gemini',
    tier: 'flash',
    label: 'Gemini 3 Flash Preview',
    supportsJsonMode: true,
    supportsStreaming: true,
    supportsToolCalling: true,
    supportsEmbeddings: false,
    maxOutputTokens: 32768,
    contextWindow: 1_000_000,
    freeTierRpmNote: 'Low-latency SSE mentor streaming and fallback routing',
    referenceInputUsdPer1M: 0.1,
    referenceOutputUsdPer1M: 0.4,
  },
  {
    id: 'gemini-3.8-flash',
    provider: 'google_gemini',
    tier: 'flash',
    label: 'Gemini 3.8 Flash',
    supportsJsonMode: true,
    supportsStreaming: true,
    supportsToolCalling: true,
    supportsEmbeddings: false,
    maxOutputTokens: 32768,
    contextWindow: 1_000_000,
    freeTierRpmNote: 'Secondary flash failover capacity',
    referenceInputUsdPer1M: 0.1,
    referenceOutputUsdPer1M: 0.4,
  },
  {
    id: 'gemini-flash-latest',
    provider: 'google_gemini',
    tier: 'flash',
    label: 'Gemini Flash Latest',
    supportsJsonMode: true,
    supportsStreaming: true,
    supportsToolCalling: true,
    supportsEmbeddings: false,
    maxOutputTokens: 32768,
    contextWindow: 1_000_000,
    freeTierRpmNote: 'Rolling Gemini Flash alias',
    referenceInputUsdPer1M: 0.1,
    referenceOutputUsdPer1M: 0.4,
  },
  {
    id: 'gemini-flash-lite-latest',
    provider: 'google_gemini',
    tier: 'lite',
    label: 'Gemini Flash-Lite Latest',
    supportsJsonMode: true,
    supportsStreaming: true,
    supportsToolCalling: true,
    supportsEmbeddings: false,
    maxOutputTokens: 16384,
    contextWindow: 1_000_000,
    freeTierRpmNote: 'Rolling Flash-Lite alias for compact JSON/text',
    referenceInputUsdPer1M: 0.05,
    referenceOutputUsdPer1M: 0.2,
  },
  {
    id: 'gemini-3.1-pro-preview',
    provider: 'google_gemini',
    tier: 'pro',
    label: 'Gemini 3.1 Pro Preview',
    supportsJsonMode: true,
    supportsStreaming: true,
    supportsToolCalling: true,
    supportsEmbeddings: false,
    maxOutputTokens: 32768,
    contextWindow: 1_000_000,
    freeTierRpmNote: 'Stronger reasoning tier with stricter free-tier RPM limits',
    referenceInputUsdPer1M: 1.25,
    referenceOutputUsdPer1M: 5.0,
  },
  {
    id: 'gemini-embedding-001',
    provider: 'google_gemini',
    tier: 'lite',
    label: 'Gemini Embedding 001',
    supportsJsonMode: false,
    supportsStreaming: false,
    supportsToolCalling: false,
    supportsEmbeddings: true,
    maxOutputTokens: 0,
    contextWindow: 2048,
    freeTierRpmNote: 'Supports Matryoshka outputDimensionality (768 dims for pgvector)',
    referenceInputUsdPer1M: 0.0,
    referenceOutputUsdPer1M: 0.0,
  },
];

interface TaskRoutingPolicy {
  defaultChain: string[];
  temperature: number;
  maxOutputTokens: number;
  timeoutMs: number;
}

const DEFAULT_GENERATION_CHAIN = [
  'gemini-3.5-flash',
  'gemini-3.5-flash-lite',
  'gemini-flash-lite-latest',
  'gemini-3.8-flash',
  'gemini-flash-latest',
  'gemini-3.1-pro-preview',
  'gemini-3-flash-preview',
];

const CHAT_CHAIN = [
  'gemini-3-flash-preview',
  'gemini-flash-latest',
  'gemini-flash-lite-latest',
  'gemini-3.5-flash',
  'gemini-3.5-flash-lite',
  'gemini-3.1-pro-preview',
];

const LITE_CHAIN = [
  'gemini-3.5-flash-lite',
  'gemini-flash-lite-latest',
  'gemini-3.5-flash',
  'gemini-3.8-flash',
  'gemini-flash-latest',
];

export const TASK_ROUTING_POLICIES: Record<CapabilityTask, TaskRoutingPolicy> = {
  title_generation: {
    defaultChain: DEFAULT_GENERATION_CHAIN,
    temperature: 0.2,
    maxOutputTokens: 2048,
    timeoutMs: 6500,
  },
  duration_estimation: {
    defaultChain: DEFAULT_GENERATION_CHAIN,
    temperature: 0.2,
    maxOutputTokens: 2048,
    timeoutMs: 10000,
  },
  blueprint_compile: {
    defaultChain: DEFAULT_GENERATION_CHAIN,
    temperature: 0.3,
    maxOutputTokens: 32768,
    timeoutMs: 55000,
  },
  mentor_chat: {
    defaultChain: CHAT_CHAIN,
    temperature: 0.7,
    maxOutputTokens: 2048,
    timeoutMs: 15000,
  },
  micro_quiz: {
    defaultChain: [DEFAULT_CHAT_MODEL, ...DEFAULT_GENERATION_CHAIN],
    temperature: 0.3,
    maxOutputTokens: 4096,
    timeoutMs: 25000,
  },
  schedule_rebalance: {
    defaultChain: [DEFAULT_CHAT_MODEL, ...DEFAULT_GENERATION_CHAIN],
    temperature: 0.2,
    maxOutputTokens: 4096,
    timeoutMs: 25000,
  },
  query_classification: {
    defaultChain: LITE_CHAIN,
    temperature: 0.0,
    maxOutputTokens: 512,
    timeoutMs: 6000,
  },
  summarization: {
    defaultChain: LITE_CHAIN,
    temperature: 0.1,
    maxOutputTokens: 1024,
    timeoutMs: 12000,
  },
  embedding: {
    defaultChain: [DEFAULT_EMBEDDING_MODEL],
    temperature: 0.0,
    maxOutputTokens: 0,
    timeoutMs: 15000,
  },
};

export interface RouterOverrides {
  defaultBlueprintModel?: string;
  defaultChatModel?: string;
  preferredProModel?: string;
  disabledModels?: string[];
}

export function buildRouterOverridesFromEnv(env: Record<string, string | undefined>): RouterOverrides {
  return {
    defaultBlueprintModel: env.MILESTONE_DEFAULT_MODEL || undefined,
    defaultChatModel: env.MILESTONE_CHAT_MODEL || undefined,
    preferredProModel: env.MILESTONE_PRO_MODEL || undefined,
    disabledModels: env.MILESTONE_DISABLED_MODELS
      ? env.MILESTONE_DISABLED_MODELS.split(',').map((s) => s.trim()).filter(Boolean)
      : undefined,
  };
}

export class DefaultModelRouter implements ModelRouter {
  private readonly overrides: RouterOverrides;
  private readonly disabledSet: Set<string>;

  constructor(overrides: RouterOverrides = {}) {
    this.overrides = overrides;
    this.disabledSet = new Set([
      ...RETIRED_MODELS,
      ...(overrides.disabledModels || []),
    ]);
  }

  getCatalog(): readonly ModelConfig[] {
    return MODEL_CATALOG;
  }

  isRetired(modelId: string): boolean {
    const clean = modelId.replace(/^models\//, '').trim();
    return this.disabledSet.has(clean);
  }

  getModelConfig(modelId: string): ModelConfig | undefined {
    const clean = modelId.replace(/^models\//, '').trim();
    return MODEL_CATALOG.find((m) => m.id === clean);
  }

  selectModels(context: ModelSelectionContext): ModelSelectionResult {
    const policy = TASK_ROUTING_POLICIES[context.task] || TASK_ROUTING_POLICIES.blueprint_compile;
    const rawPreferred = context.preferredModel
      ? context.preferredModel.replace(/^models\//, '').trim()
      : undefined;

    let tierMappedPreferred = rawPreferred;
    if (rawPreferred === 'pro' || context.requestedTier === 'pro') {
      tierMappedPreferred = this.overrides.preferredProModel || 'gemini-3.1-pro-preview';
    } else if (rawPreferred === 'flash' || context.requestedTier === 'flash') {
      tierMappedPreferred =
        context.task === 'mentor_chat'
          ? this.overrides.defaultChatModel || DEFAULT_CHAT_MODEL
          : this.overrides.defaultBlueprintModel || DEFAULT_BLUEPRINT_MODEL;
    } else if (context.requestedTier === 'lite') {
      tierMappedPreferred = 'gemini-3.5-flash-lite';
    }

    const complexityPreferred: string | undefined =
      context.complexity === 'complex' && !tierMappedPreferred
        ? this.overrides.preferredProModel || 'gemini-3.1-pro-preview'
        : context.complexity === 'simple' && !tierMappedPreferred && context.task !== 'blueprint_compile'
        ? 'gemini-3.5-flash-lite'
        : undefined;

    const envPreferred =
      context.task === 'mentor_chat'
        ? this.overrides.defaultChatModel
        : context.task === 'blueprint_compile'
        ? this.overrides.defaultBlueprintModel
        : undefined;

    const validExplicit =
      tierMappedPreferred && !this.isRetired(tierMappedPreferred) ? tierMappedPreferred : undefined;

    if (context.singleModel && validExplicit) {
      return {
        models: [validExplicit],
        primaryModel: validExplicit,
        temperature: policy.temperature,
        maxOutputTokens: policy.maxOutputTokens,
        timeoutMs: policy.timeoutMs,
        selectionReason: `Single-model pin (${validExplicit})`,
      };
    }

    const ordered = [
      validExplicit,
      complexityPreferred,
      envPreferred,
      ...policy.defaultChain,
    ].filter((m, idx, arr): m is string => {
      if (!m || this.isRetired(m)) return false;
      return arr.indexOf(m) === idx;
    });

    const models = ordered.length > 0 ? ordered : [DEFAULT_BLUEPRINT_MODEL];
    const reasonParts = [`task=${context.task}`];
    if (rawPreferred && this.isRetired(rawPreferred)) {
      reasonParts.push(`skipped_retired=${rawPreferred}`);
    } else if (validExplicit) {
      reasonParts.push(`preferred=${validExplicit}`);
    }
    if (context.complexity) {
      reasonParts.push(`complexity=${context.complexity}`);
    }

    return {
      models,
      primaryModel: models[0],
      temperature: policy.temperature,
      maxOutputTokens: policy.maxOutputTokens,
      timeoutMs: policy.timeoutMs,
      selectionReason: reasonParts.join(', '),
    };
  }
}

export function resolveModelTierName(tierOrModel: string | ModelTier): ModelTier {
  const s = String(tierOrModel || '').toLowerCase();
  if (s.includes('pro')) return 'pro';
  if (s.includes('lite')) return 'lite';
  return 'flash';
}
