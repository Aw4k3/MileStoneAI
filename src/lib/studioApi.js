// src/lib/studioApi.js
// Authenticated client helpers for Blueprint Studio AI generation, single-milestone regeneration,
// independent learner AI rebalancing, and safe resource validation.

import { getPacingIntervalDays, normalizePacingKey } from './constants';
import { generateUUID, invokeSupabaseFunction, sanitizeExternalUrl } from './gemini';
import { isSupabaseConfigured } from './supabase';

export { sanitizeExternalUrl };

const STUDIO_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function loadUserCurriculumLocal(userId) {
  if (!userId || typeof localStorage === 'undefined') {
    return { roadmaps: [], milestonesMap: {} };
  }
  try {
    const rmRaw = localStorage.getItem(`milestone_ai_${userId}_roadmaps`);
    const msRaw = localStorage.getItem(`milestone_ai_${userId}_milestones`);
    return {
      roadmaps: rmRaw ? JSON.parse(rmRaw) : [],
      milestonesMap: msRaw ? JSON.parse(msRaw) : {},
    };
  } catch {
    return { roadmaps: [], milestonesMap: {} };
  }
}

export function saveUserCurriculumLocal(userId, roadmapsList, milestonesMap) {
  if (!userId || typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(`milestone_ai_${userId}_roadmaps`, JSON.stringify(roadmapsList));
    localStorage.setItem(`milestone_ai_${userId}_milestones`, JSON.stringify(milestonesMap));
  } catch {
    // non-fatal
  }
}

export function matchImportedBlueprint(roadmapsList, blueprint) {
  if (!Array.isArray(roadmapsList) || !blueprint) return null;
  const bpId = String(blueprint.id || '');
  const bpSlug = String(blueprint.public_slug || blueprint.slug || '').trim().toLowerCase();
  return (
    roadmapsList.find((r) => {
      if (!r) return false;
      if (bpId && r.source_blueprint_id && r.source_blueprint_id === bpId) return true;
      if (
        bpSlug &&
        r.source_blueprint_slug &&
        String(r.source_blueprint_slug).trim().toLowerCase() === bpSlug
      ) {
        return true;
      }
      return false;
    }) || null
  );
}

function mapStudioResourceToRoadmapResource(r, milestoneId, idx) {
  const validTypes = new Set(['course', 'book', 'video', 'docs', 'project']);
  const rawType = String(r?.type || 'docs').toLowerCase();
  const mappedType = validTypes.has(rawType)
    ? rawType
    : rawType === 'tutorial'
    ? 'course'
    : 'docs';
  return {
    id: generateUUID(),
    milestone_id: milestoneId,
    title: String(r?.title || 'Resource').slice(0, 160),
    description: String(r?.description || '').slice(0, 300),
    url: sanitizeExternalUrl(r?.url) || 'https://developer.mozilla.org/',
    type: mappedType,
    is_free: true,
    order_index: idx,
  };
}

function buildDeliverablesFromStudioMilestone(mm, milestoneId) {
  const rawList =
    Array.isArray(mm.activities) && mm.activities.length > 0
      ? mm.activities
      : Array.isArray(mm.learning_objectives) && mm.learning_objectives.length > 0
      ? mm.learning_objectives
      : [`Complete stage: ${mm.title || 'Curriculum checkpoint'}`];

  return rawList
    .map((item) => String(item || '').trim())
    .filter(Boolean)
    .slice(0, 8)
    .map((title, idx) => ({
      id: generateUUID(),
      milestone_id: milestoneId,
      title: title.slice(0, 220),
      is_completed: false,
      order_index: idx,
    }));
}

export function buildImportedCurriculumPayload({ userId, blueprint, masterMilestones }) {
  const rmId = generateUUID();
  const nowMs = Date.now();
  const pacing = normalizePacingKey(blueprint.pacing);
  const intervalDays = getPacingIntervalDays(pacing);
  const durationMonths = Math.max(1, Math.min(24, Number(blueprint.estimated_months) || 1));
  const isDbMaster = STUDIO_UUID_RE.test(blueprint.id || '');
  const bpSlug = String(blueprint.public_slug || blueprint.slug || '').trim().toLowerCase();

  const roadmapRow = {
    id: rmId,
    user_id: userId,
    source_blueprint_id: isDbMaster ? blueprint.id : null,
    source_blueprint_slug: bpSlug || null,
    title: blueprint.title,
    goal_summary: blueprint.description || '',
    difficulty: ['beginner', 'intermediate', 'advanced'].includes(blueprint.difficulty)
      ? blueprint.difficulty
      : 'intermediate',
    duration_months: durationMonths,
    estimated_duration_weeks: Math.max(1, Math.round(durationMonths * 4.33)),
    pacing,
    key_outcomes: Array.isArray(blueprint.key_outcomes) ? blueprint.key_outcomes : [],
    gemini_model: 'flash',
    ai_model: 'blueprint-studio-import',
    status: 'active',
    start_date: new Date(nowMs).toISOString().slice(0, 10),
    target_end_date: new Date(nowMs + durationMonths * 30 * 86_400_000)
      .toISOString()
      .slice(0, 10),
    created_at: new Date(nowMs).toISOString(),
  };

  const msRows = (masterMilestones || []).map((mm, idx) => {
    const msId = generateUUID();
    const activities = Array.isArray(mm.activities) ? mm.activities : [];
    const objectives = Array.isArray(mm.learning_objectives) ? mm.learning_objectives : [];
    const noteSummary = String(mm.study_notes || '').trim();
    const enrichedDescription = [
      String(mm.description || '').trim(),
      noteSummary ? `\n\nStudy Notes:\n${noteSummary}` : '',
    ]
      .filter(Boolean)
      .join('');

    return {
      id: msId,
      external_id: `${rmId}_s${idx + 1}`,
      roadmap_id: rmId,
      source_studio_milestone_id: isDbMaster && STUDIO_UUID_RE.test(mm.id || '') ? mm.id : null,
      order_index: idx,
      estimated_week_offset: idx + 1,
      title: mm.title,
      description: enrichedDescription,
      estimated_effort: mm.estimated_effort || '',
      learning_objectives: objectives,
      key_topics: Array.isArray(mm.key_topics) ? mm.key_topics : [],
      study_notes: noteSummary,
      practical_exercises: activities,
      projects: [],
      additional_instructions: mm.additional_instructions || '',
      is_completed: false,
      is_major: (idx + 1) % 3 === 0 || idx === masterMilestones.length - 1,
      due_date: new Date(nowMs + (idx + 1) * intervalDays * 86_400_000)
        .toISOString()
        .slice(0, 10),
      xp_reward: 180,
      deliverables: buildDeliverablesFromStudioMilestone(mm, msId),
      resources: (mm.resources || []).map((r, rIdx) =>
        mapStudioResourceToRoadmapResource(r, msId, rIdx)
      ),
    };
  });

  return { roadmapRow, msRows };
}

export const STUDIO_RESOURCE_TYPES = [
  { value: 'article', label: 'Article' },
  { value: 'docs', label: 'Documentation' },
  { value: 'video', label: 'Video' },
  { value: 'tutorial', label: 'Tutorial' },
  { value: 'course', label: 'Online Course' },
  { value: 'book', label: 'Book' },
  { value: 'project', label: 'Project' },
];

export function createEmptyStudioMilestone(orderIndex = 0) {
  return {
    id:
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `ms_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    order_index: orderIndex,
    title: '',
    description: '',
    estimated_effort: `Stage ${orderIndex + 1}`,
    learning_objectives: [''],
    key_topics: [],
    study_notes: '',
    resources: [],
    activities: [''],
    additional_instructions: '',
  };
}

export function createEmptyBlueprintForm() {
  return {
    title: '',
    description: '',
    duration_label: '6 weeks',
    estimated_months: 2,
    difficulty: 'intermediate',
    pacing: 'weekly',
    key_outcomes: ['', ''],
    status: 'draft',
    ai_generated: false,
    ai_model: '',
  };
}

export async function generateStudioBlueprintWithAI({
  goal,
  targetDuration,
  targetDifficulty,
  milestoneCount,
  focusNotes,
}) {
  if (!isSupabaseConfigured) {
    throw new Error('Connect Supabase Edge Functions to use AI Blueprint Generation.');
  }
  const data = await invokeSupabaseFunction(
    'studio-ai',
    {
      action: 'generate_blueprint',
      payload: {
        goal,
        targetDuration,
        targetDifficulty,
        milestoneCount: milestoneCount ? Number(milestoneCount) : undefined,
        focusNotes,
      },
    },
    95000
  );
  if (!data?.draft) {
    throw new Error(data?.error || 'AI generation did not return a structured blueprint.');
  }
  return data;
}

export async function regenerateStudioMilestoneWithAI({
  courseTitle,
  courseDescription,
  milestoneTitle,
  milestoneIndex,
  totalMilestones,
  instructions,
}) {
  if (!isSupabaseConfigured) {
    throw new Error('Connect Supabase Edge Functions to regenerate milestones with AI.');
  }
  const data = await invokeSupabaseFunction(
    'studio-ai',
    {
      action: 'regenerate_milestone',
      payload: {
        courseTitle,
        courseDescription,
        milestoneTitle,
        milestoneIndex,
        totalMilestones,
        instructions,
      },
    },
    45000
  );
  if (!data?.milestone) {
    throw new Error(data?.error || 'AI milestone regeneration failed.');
  }
  return data;
}

export async function rebalanceLearnerBlueprintWithAI({
  blueprintTitle,
  currentPacing,
  hoursPerWeek,
  strugglingTopics,
  learnerGoal,
  completedMilestones,
  remainingMilestones,
}) {
  if (!isSupabaseConfigured) {
    throw new Error('Connect Supabase Edge Functions to run AI learner rebalancing.');
  }
  const data = await invokeSupabaseFunction(
    'studio-ai',
    {
      action: 'rebalance_learner_blueprint',
      payload: {
        blueprintTitle,
        currentPacing,
        hoursPerWeek,
        strugglingTopics,
        learnerGoal,
        completedMilestones,
        remainingMilestones,
      },
    },
    55000
  );
  if (!data?.adjusted_milestones) {
    throw new Error(data?.error || 'Unable to rebalance learner roadmap.');
  }
  return data;
}
