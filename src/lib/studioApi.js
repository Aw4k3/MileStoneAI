// src/lib/studioApi.js
// Authenticated client helpers for Blueprint Studio AI generation, single-milestone regeneration,
// independent learner AI rebalancing, and safe resource validation.

import { invokeSupabaseFunction, sanitizeExternalUrl } from './gemini';
import { isSupabaseConfigured } from './supabase';

export { sanitizeExternalUrl };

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
