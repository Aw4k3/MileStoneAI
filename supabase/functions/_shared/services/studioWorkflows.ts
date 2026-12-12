// supabase/functions/_shared/services/studioWorkflows.ts
// Blueprint Studio AI workflows: full curriculum draft generation, single-milestone regeneration,
// learner-private AI rebalancing, and live SSRF-safe external resource URL verification.

import { validateExternalMcpUrl } from '../core/agent/security.ts';
import type { StructuredLogger } from '../core/errors.ts';
import { AppError } from '../core/errors.ts';
import type { LLMProvider, ModelRouter, RoutingMode } from '../core/types.ts';
import {
  clampInt,
  extractJsonFromText,
  getPacingIntervalDays,
  normalizePacingKey,
  parsePlainObject,
  requireNonEmptyString,
  sanitizeExternalUrl,
  type PacingKey,
} from '../core/validation.ts';
import { recordTokenUsage } from './usageLedger.ts';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type DbClientLike = { from: (table: string) => any };

export interface StudioWorkflowDeps {
  provider: LLMProvider;
  router?: ModelRouter;
  logger?: StructuredLogger;
  db?: DbClientLike | null;
  userId?: string;
  requestId?: string;
  routingMode?: RoutingMode;
}

export interface StudioResourceItem {
  id: string;
  title: string;
  url: string;
  type: 'article' | 'docs' | 'video' | 'tutorial' | 'course' | 'book' | 'project';
  description: string;
  verified: boolean;
}

export interface StudioMilestoneDraft {
  title: string;
  description: string;
  estimated_effort: string;
  learning_objectives: string[];
  key_topics: string[];
  study_notes: string;
  resources: StudioResourceItem[];
  activities: string[];
  additional_instructions: string;
}

export interface StudioBlueprintDraft {
  title: string;
  description: string;
  duration_label: string;
  estimated_months: number;
  difficulty: 'beginner' | 'intermediate' | 'advanced';
  pacing: PacingKey;
  key_outcomes: string[];
  milestones: StudioMilestoneDraft[];
}

export interface VerifyResourceOptions {
  fetchFn?: typeof fetch;
  timeoutMs?: number;
  skipLiveProbe?: boolean;
}

const VALID_RESOURCE_TYPES = new Set([
  'article',
  'docs',
  'video',
  'tutorial',
  'course',
  'book',
  'project',
]);

const PLACEHOLDER_HOST_RE = /(?:^|\.)(example\.(?:com|org|net)|localhost|placeholder\.com|test\.invalid|fake-url\.com)$/i;

function makeLocalId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID().slice(0, 8)}`;
  }
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}`;
}

export function generateStudioSlug(title: string): string {
  const base = String(title || 'learning-blueprint')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 42)
    .replace(/-+$/, '');
  const prefix = base.length >= 3 ? base : 'blueprint';
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 6)
      : Math.random().toString(36).slice(2, 8);
  return `${prefix}-${rand}`;
}

function normalizeStringArray(raw: unknown, maxItems = 12, maxLen = 280): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((item) => String(item ?? '').trim().slice(0, maxLen))
    .filter(Boolean)
    .slice(0, maxItems);
}

function normalizeResourceType(raw: unknown): StudioResourceItem['type'] {
  const clean = String(raw || 'article').toLowerCase().trim();
  if (VALID_RESOURCE_TYPES.has(clean)) return clean as StudioResourceItem['type'];
  if (clean.includes('doc')) return 'docs';
  if (clean.includes('video') || clean.includes('youtube')) return 'video';
  if (clean.includes('course')) return 'course';
  if (clean.includes('tutorial') || clean.includes('guide')) return 'tutorial';
  if (clean.includes('book')) return 'book';
  if (clean.includes('project') || clean.includes('repo')) return 'project';
  return 'article';
}

async function probeSingleUrlReachable(
  rawUrl: string,
  fetchFn: typeof fetch,
  timeoutMs: number
): Promise<boolean> {
  // Enforce SSRF blocking so malicious/AI-injected internal URLs are never probed by Edge runtime
  let safeUrl: string;
  try {
    safeUrl = validateExternalMcpUrl(rawUrl, { allowLocalHttp: false });
  } catch {
    return false;
  }

  const parsedHost = new URL(safeUrl).hostname;
  if (PLACEHOLDER_HOST_RE.test(parsedHost)) {
    return false;
  }

  const tryMethod = async (method: 'HEAD' | 'GET') => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetchFn(safeUrl, {
        method,
        redirect: 'follow',
        signal: controller.signal,
        headers:
          method === 'GET'
            ? { Range: 'bytes=0-0', 'User-Agent': 'MilestoneAI-LinkVerifier/1.0' }
            : { 'User-Agent': 'MilestoneAI-LinkVerifier/1.0' },
      });
      await res.body?.cancel().catch(() => undefined);
      return res;
    } finally {
      clearTimeout(timer);
    }
  };

  try {
    const headRes = await tryMethod('HEAD');
    if (headRes.status >= 200 && headRes.status < 300) {
      return true;
    }
    if (headRes.status === 405 || headRes.status === 501) {
      const getRes = await tryMethod('GET');
      return getRes.status >= 200 && getRes.status < 300;
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * Validates and verifies external URLs generated by AI so fabricated/broken/placeholder links
 * are stripped cleanly before recommendations are returned to creators or learners.
 */
export async function verifyAndFilterStudioResources(
  rawList: unknown,
  options: VerifyResourceOptions = {}
): Promise<{
  resources: StudioResourceItem[];
  candidateCount: number;
  verifiedCount: number;
  removedCount: number;
}> {
  const candidates: Array<{
    title: string;
    url: string;
    type: StudioResourceItem['type'];
    description: string;
  }> = [];

  for (const item of Array.isArray(rawList) ? rawList : []) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const sanitized = sanitizeExternalUrl(rec.url);
    if (!sanitized) continue;
    candidates.push({
      title: String(rec.title || 'Learning Resource').trim().slice(0, 140),
      url: sanitized,
      type: normalizeResourceType(rec.type),
      description: String(rec.description || '').trim().slice(0, 260),
    });
  }

  if (options.skipLiveProbe) {
    const validOnly: StudioResourceItem[] = [];
    for (const c of candidates) {
      try {
        validateExternalMcpUrl(c.url, { allowLocalHttp: false });
        if (!PLACEHOLDER_HOST_RE.test(new URL(c.url).hostname)) {
          validOnly.push({ id: makeLocalId('res'), ...c, verified: false });
        }
      } catch {
        // reject unsafe url
      }
    }
    return {
      resources: validOnly,
      candidateCount: candidates.length,
      verifiedCount: 0,
      removedCount: candidates.length - validOnly.length,
    };
  }

  const fetchFn = options.fetchFn ?? fetch;
  const timeoutMs = clampInt(options.timeoutMs, 800, 8000, 3200);
  const urlCache = new Map<string, boolean>();
  const uniqueUrls = Array.from(new Set(candidates.map((c) => c.url))).slice(0, 20);

  // Bounded concurrency probe batch
  const concurrency = 5;
  let cursor = 0;
  const worker = async () => {
    while (cursor < uniqueUrls.length) {
      const idx = cursor;
      cursor += 1;
      const targetUrl = uniqueUrls[idx];
      const reachable = await probeSingleUrlReachable(targetUrl, fetchFn, timeoutMs);
      urlCache.set(targetUrl, reachable);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, uniqueUrls.length) }, () => worker()));

  const verifiedResources: StudioResourceItem[] = [];
  for (const c of candidates) {
    if (urlCache.get(c.url) === true) {
      verifiedResources.push({
        id: makeLocalId('res'),
        title: c.title,
        url: c.url,
        type: c.type,
        description: c.description,
        verified: true,
      });
    }
  }

  return {
    resources: verifiedResources,
    candidateCount: candidates.length,
    verifiedCount: verifiedResources.length,
    removedCount: candidates.length - verifiedResources.length,
  };
}

async function normalizeMilestoneDraft(
  raw: unknown,
  idx: number,
  verifyOptions: VerifyResourceOptions
): Promise<{
  milestone: StudioMilestoneDraft;
  candidateResources: number;
  verifiedResources: number;
  removedUnverified: number;
}> {
  const m = parsePlainObject(raw);
  const resAudit = await verifyAndFilterStudioResources(m.resources, verifyOptions);
  return {
    milestone: {
      title: String(m.title || `Milestone ${idx + 1}`).trim().slice(0, 200),
      description: String(m.description || '').trim().slice(0, 1200),
      estimated_effort: String(m.estimated_effort || `Stage ${idx + 1}`).trim().slice(0, 60),
      learning_objectives: normalizeStringArray(m.learning_objectives, 8, 220),
      key_topics: normalizeStringArray(m.key_topics, 12, 100),
      study_notes: String(m.study_notes || '').trim().slice(0, 4000),
      resources: resAudit.resources,
      activities: normalizeStringArray(m.activities ?? m.practical_exercises, 8, 280),
      additional_instructions: String(m.additional_instructions || '').trim().slice(0, 2000),
    },
    candidateResources: resAudit.candidateCount,
    verifiedResources: resAudit.verifiedCount,
    removedUnverified: resAudit.removedCount,
  };
}

function logStudioTelemetry(
  deps: StudioWorkflowDeps,
  action: string,
  modelUsed: string,
  usage: {
    inputTokens: number;
    outputTokens: number;
    cachedInputTokens: number;
    thoughtsTokens: number;
    totalTokens: number;
    source: 'provider' | 'estimated';
    estimatedCostUsd: number;
  },
  latencyMs: number
) {
  if (!deps.db || !deps.userId) return Promise.resolve(false);
  return recordTokenUsage(
    deps.db,
    {
      userId: deps.userId,
      requestId: deps.requestId || makeLocalId('studio'),
      action,
      modelUsed,
      provider: deps.provider.id,
      usage,
      latencyMs,
    },
    deps.logger
  );
}

export async function generateStudioBlueprintWorkflow(
  deps: StudioWorkflowDeps,
  rawPayload: unknown,
  verifyOptions: VerifyResourceOptions = {}
) {
  const payload = parsePlainObject(rawPayload);
  const goal = requireNonEmptyString(payload.goal, 'learning goal or course idea', 1000);
  const targetDuration = String(payload.targetDuration || '').trim().slice(0, 60);
  const targetDifficultyRaw = String(payload.targetDifficulty || '').toLowerCase().trim();
  const targetDifficulty =
    targetDifficultyRaw === 'beginner' ||
    targetDifficultyRaw === 'intermediate' ||
    targetDifficultyRaw === 'advanced'
      ? targetDifficultyRaw
      : '';
  const requestedCount = payload.milestoneCount
    ? clampInt(payload.milestoneCount, 2, 20, 6)
    : null;
  const focusNotes = String(payload.focusNotes || '').trim().slice(0, 500);

  const systemInstruction = `You are a master technical curriculum designer for Blueprint Studio. Output strictly raw JSON only matching the requested schema.
CRITICAL RESOURCE ACCURACY RULE: For "resources", ONLY emit high-confidence real HTTPS root/section URLs from official documentation, MDN, web.dev, Wikipedia, khanacademy.org, freecodecamp.org, rust-lang.org, python.org, react.dev, postgresql.org, docs.github.com, arxiv.org, or MIT OCW that actually exist. NEVER invent or guess deep URLs or blog slugs; emit fewer links or empty arrays rather than unverified links.`;

  const prompt = `Design a complete structured curriculum blueprint for this course goal:
Goal: "${goal}"
${targetDuration ? `Requested duration: ${targetDuration}` : 'Recommend a realistic estimated duration (e.g., "6 weeks" or "3 months").'}
${targetDifficulty ? `Target difficulty: ${targetDifficulty}` : 'Choose appropriate difficulty: beginner, intermediate, or advanced.'}
${requestedCount ? `Exact milestone count: ${requestedCount}` : 'Choose an optimal number of milestones between 4 and 10.'}
${focusNotes ? `Creator notes: ${focusNotes}` : ''}

Return raw JSON:
{
  "title": "Clear Course Name (max 8 words)",
  "description": "Comprehensive 2-4 sentence overview of coverage, purpose, and outcomes",
  "duration_label": "e.g. 6 weeks",
  "estimated_months": 2,
  "difficulty": "beginner|intermediate|advanced",
  "pacing": "daily|every_3_days|weekly|biweekly|monthly",
  "key_outcomes": ["Outcome 1", "Outcome 2", "Outcome 3"],
  "milestones": [
    {
      "title": "Milestone title",
      "description": "Detailed stage overview",
      "estimated_effort": "Week 1 · 5 hrs",
      "learning_objectives": ["Objective 1", "Objective 2"],
      "key_topics": ["Topic A", "Topic B", "Topic C"],
      "study_notes": "Concise structured study guide notes for this stage",
      "resources": [
        {
          "title": "Official Resource Title",
          "url": "https://official.example.org/docs",
          "type": "docs|article|video|tutorial|course|book|project",
          "description": "Why this source helps"
        }
      ],
      "activities": ["Practical hands-on exercise 1", "Mini build exercise 2"],
      "additional_instructions": "Tips, checkpoints, or prerequisites"
    }
  ]
}`;

  const startedAt = Date.now();
  const llmRes = await deps.provider.generate({
    task: 'blueprint_compile',
    prompt,
    systemInstruction,
    expectJson: true,
    routingMode: deps.routingMode ?? 'balanced',
    complexity: 'complex',
    maxOutputTokens: 8192,
    timeoutMs: 65000,
  });

  await logStudioTelemetry(
    deps,
    'studio_blueprint_generate',
    llmRes.modelUsed,
    llmRes.usage,
    Date.now() - startedAt
  );

  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(extractJsonFromText(llmRes.text)) as Record<string, unknown>;
  } catch {
    throw new AppError({
      code: 'PROVIDER_ERROR',
      message: 'AI returned malformed blueprint JSON. Please retry generation.',
    });
  }

  const rawMilestones = Array.isArray(parsed.milestones) ? parsed.milestones : [];
  if (rawMilestones.length === 0) {
    throw new AppError({
      code: 'PROVIDER_ERROR',
      message: 'AI did not generate any milestones. Please try refining your goal.',
    });
  }

  const normalizedList = await Promise.all(
    rawMilestones.slice(0, 24).map((m, idx) => normalizeMilestoneDraft(m, idx, verifyOptions))
  );

  const stats = normalizedList.reduce(
    (acc, item) => ({
      candidateResources: acc.candidateResources + item.candidateResources,
      verifiedResources: acc.verifiedResources + item.verifiedResources,
      removedUnverified: acc.removedUnverified + item.removedUnverified,
    }),
    { candidateResources: 0, verifiedResources: 0, removedUnverified: 0 }
  );

  const rawDiff = String(parsed.difficulty || targetDifficulty || 'intermediate').toLowerCase();
  const difficulty: StudioBlueprintDraft['difficulty'] =
    rawDiff === 'beginner' || rawDiff === 'advanced' ? rawDiff : 'intermediate';

  const draft: StudioBlueprintDraft = {
    title: String(parsed.title || goal.slice(0, 60)).trim().slice(0, 160),
    description: String(parsed.description || '').trim().slice(0, 2500),
    duration_label: String(parsed.duration_label || targetDuration || '4 weeks').trim().slice(0, 60),
    estimated_months: clampInt(parsed.estimated_months, 1, 36, 2),
    difficulty,
    pacing: normalizePacingKey(parsed.pacing),
    key_outcomes: normalizeStringArray(parsed.key_outcomes, 8, 240),
    milestones: normalizedList.map((n) => n.milestone),
  };

  return {
    draft,
    stats,
    model_used: llmRes.modelUsed,
    usage: llmRes.usage,
  };
}

export async function regenerateStudioMilestoneWorkflow(
  deps: StudioWorkflowDeps,
  rawPayload: unknown,
  verifyOptions: VerifyResourceOptions = {}
) {
  const payload = parsePlainObject(rawPayload);
  const courseTitle = requireNonEmptyString(payload.courseTitle, 'courseTitle', 180);
  const courseDescription = String(payload.courseDescription || '').slice(0, 1000);
  const milestoneTitle = String(payload.milestoneTitle || '').slice(0, 180);
  const instructions = String(payload.instructions || '').slice(0, 500);
  const milestoneIndex = clampInt(payload.milestoneIndex, 0, 50, 0);
  const totalMilestones = clampInt(payload.totalMilestones, 1, 50, 1);

  const systemInstruction = `You refine a single curriculum milestone in raw JSON only. Only include real verified HTTPS official documentation/education links that you know exist; omit uncertain URLs.`;
  const prompt = `Course: "${courseTitle}"
Course Overview: ${courseDescription || 'Structured curriculum'}
Target Stage: Milestone ${milestoneIndex + 1} of ${totalMilestones}
${milestoneTitle ? `Current Title: "${milestoneTitle}"` : ''}
${instructions ? `Creator Refinements Requested: ${instructions}` : 'Create an improved, clearer milestone with practical exercises.'}

Return raw JSON object ONLY:
{
  "title": "Milestone title",
  "description": "Stage overview",
  "estimated_effort": "Week ${milestoneIndex + 1} · 4 hrs",
  "learning_objectives": ["Objective 1", "Objective 2"],
  "key_topics": ["Topic 1", "Topic 2"],
  "study_notes": "Concise study notes",
  "resources": [{"title":"Official Docs","url":"https://...","type":"docs","description":"Helpful guide"}],
  "activities": ["Hands-on exercise"],
  "additional_instructions": "Tips and focus notes"
}`;

  const startedAt = Date.now();
  const llmRes = await deps.provider.generate({
    task: 'blueprint_compile',
    prompt,
    systemInstruction,
    expectJson: true,
    routingMode: deps.routingMode ?? 'balanced',
    complexity: 'standard',
    maxOutputTokens: 2048,
    timeoutMs: 30000,
  });

  await logStudioTelemetry(
    deps,
    'studio_milestone_regenerate',
    llmRes.modelUsed,
    llmRes.usage,
    Date.now() - startedAt
  );

  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(extractJsonFromText(llmRes.text)) as Record<string, unknown>;
  } catch {
    throw new AppError({
      code: 'PROVIDER_ERROR',
      message: 'AI returned invalid milestone JSON. Please try again.',
    });
  }

  const normalized = await normalizeMilestoneDraft(parsed, milestoneIndex, verifyOptions);
  return {
    milestone: normalized.milestone,
    stats: {
      candidateResources: normalized.candidateResources,
      verifiedResources: normalized.verifiedResources,
      removedUnverified: normalized.removedUnverified,
    },
    model_used: llmRes.modelUsed,
    usage: llmRes.usage,
  };
}

export async function rebalanceLearnerBlueprintWorkflow(
  deps: StudioWorkflowDeps,
  rawPayload: unknown,
  verifyOptions: VerifyResourceOptions = {}
) {
  const payload = parsePlainObject(rawPayload);
  const blueprintTitle = requireNonEmptyString(payload.blueprintTitle, 'blueprintTitle', 180);
  const currentPacing = normalizePacingKey(payload.currentPacing);
  const hoursPerWeek = clampInt(payload.hoursPerWeek, 1, 60, 6);
  const strugglingTopics = String(payload.strugglingTopics || '').trim().slice(0, 600);
  const learnerGoal = String(payload.learnerGoal || '').trim().slice(0, 500);

  const completed = Array.isArray(payload.completedMilestones)
    ? payload.completedMilestones.slice(0, 50).map((m) => String((m as { title?: string })?.title || '').trim()).filter(Boolean)
    : [];
  const remaining = Array.isArray(payload.remainingMilestones)
    ? payload.remainingMilestones.slice(0, 60).map((raw, idx) => {
        const m = parsePlainObject(raw);
        return {
          id: String(m.id || `m_${idx + 1}`),
          order_index: Number(m.order_index ?? idx),
          title: String(m.title || `Milestone ${idx + 1}`).slice(0, 140),
          estimated_week_offset: Number(m.estimated_week_offset) || idx + 1,
        };
      })
    : [];

  if (remaining.length === 0) {
    return {
      analysis: 'You have completed every milestone in this blueprint!',
      recommended_pacing: currentPacing,
      recommended_duration_label: 'Completed',
      sequence_recommendations: ['Review capstone deliverables and test skills with real projects.'],
      supplemental_materials: [],
      adjusted_milestones: [],
      model_used: 'deterministic',
    };
  }

  const systemInstruction = `You are a personalized AI learning strategist adapting an independent learner's copy of a course blueprint without altering the creator's original course. Output strictly raw JSON only. Only suggest genuine verified HTTPS resource links.`;
  const prompt = `Course: "${blueprintTitle}"
Learner Pace: ${currentPacing} | Available Time: ${hoursPerWeek} hrs/week
Completed (${completed.length}): ${completed.join(', ') || 'None yet'}
Remaining (${remaining.length}): ${remaining.map((r) => `[id=${r.id}] ${r.title}`).join(' | ')}
${strugglingTopics ? `Struggling Areas: ${strugglingTopics}` : ''}
${learnerGoal ? `Updated Learner Goal: ${learnerGoal}` : ''}
Today: ${new Date().toISOString().slice(0, 10)}

Return JSON:
{
  "analysis": "Concise personalized analysis of progress, blockers, and pace recommendation",
  "recommended_pacing": "daily|every_3_days|weekly|biweekly|monthly",
  "recommended_duration_label": "e.g. 5 weeks at 6 hrs/wk",
  "sequence_recommendations": ["Actionable sequence/review suggestion 1", "Suggestion 2"],
  "supplemental_materials": [
    {"title":"Extra Guide","url":"https://...","type":"docs|article|tutorial|video","description":"Helps unblock struggling area"}
  ],
  "adjusted_milestones": [
    {"id":"<id>","estimated_week_offset":1,"due_date":"YYYY-MM-DD","focus_note":"Concise personal guidance"}
  ]
}`;

  const startedAt = Date.now();
  const llmRes = await deps.provider.generate({
    task: 'schedule_rebalance',
    prompt,
    systemInstruction,
    expectJson: true,
    routingMode: deps.routingMode ?? 'balanced',
    complexity: 'standard',
    maxOutputTokens: 3072,
    timeoutMs: 35000,
  });

  await logStudioTelemetry(
    deps,
    'studio_learner_rebalance',
    llmRes.modelUsed,
    llmRes.usage,
    Date.now() - startedAt
  );

  let parsed: Record<string, unknown> = {};
  try {
    parsed = JSON.parse(extractJsonFromText(llmRes.text)) as Record<string, unknown>;
  } catch {
    parsed = {};
  }

  const nextPacing = normalizePacingKey(parsed.recommended_pacing || currentPacing);
  const intervalDays = getPacingIntervalDays(nextPacing);
  const startMs = Date.now();
  const todayIso = new Date(startMs).toISOString().slice(0, 10);
  const isoRe = /^\d{4}-\d{2}-\d{2}$/;

  const aiById = new Map<string, Record<string, unknown>>();
  if (Array.isArray(parsed.adjusted_milestones)) {
    for (const item of parsed.adjusted_milestones) {
      if (item && typeof item === 'object' && (item as { id?: unknown }).id) {
        aiById.set(String((item as { id: unknown }).id), item as Record<string, unknown>);
      }
    }
  }

  const adjusted = remaining.map((rem, idx) => {
    const candidate = aiById.get(rem.id);
    const defaultDue = new Date(startMs + (idx + 1) * intervalDays * 86_400_000)
      .toISOString()
      .slice(0, 10);
    const candDate = String(candidate?.due_date || '').slice(0, 10);
    const validDue =
      isoRe.test(candDate) && !Number.isNaN(Date.parse(candDate)) && candDate >= todayIso
        ? candDate
        : defaultDue;
    const rawOffset = Number(candidate?.estimated_week_offset);
    return {
      id: rem.id,
      estimated_week_offset: Number.isInteger(rawOffset) && rawOffset > 0 ? rawOffset : idx + 1,
      due_date: validDue,
      focus_note: String(candidate?.focus_note || '').trim().slice(0, 240),
    };
  });

  const supAudit = await verifyAndFilterStudioResources(parsed.supplemental_materials, verifyOptions);

  return {
    analysis:
      String(parsed.analysis || '').trim() ||
      `Adjusted ${remaining.length} remaining milestone(s) to ${nextPacing} pacing at ${hoursPerWeek} hrs/week.`,
    recommended_pacing: nextPacing,
    recommended_duration_label:
      String(parsed.recommended_duration_label || '').trim() ||
      `${Math.max(1, Math.ceil((remaining.length * intervalDays) / 7))} weeks (${hoursPerWeek} hrs/wk)`,
    sequence_recommendations: normalizeStringArray(parsed.sequence_recommendations, 6, 260),
    supplemental_materials: supAudit.resources,
    adjusted_milestones: adjusted,
    model_used: llmRes.modelUsed,
    usage: llmRes.usage,
  };
}
