// src/lib/constants.js
// Frontend adapter re-exporting shared configuration-driven model & pacing constants.

import {
  DEFAULT_BLUEPRINT_MODEL,
  DEFAULT_CHAT_MODEL,
  DEFAULT_EMBEDDING_MODEL,
  MODEL_CATALOG,
  DefaultModelRouter,
} from '../../supabase/functions/_shared/core/models.ts';
import {
  PACING_OPTIONS,
  normalizePacingKey,
  getPacingLabel,
  getPacingIntervalDays,
  calculateMilestones,
  getMilestoneLabel,
} from '../../supabase/functions/_shared/core/validation.ts';

export const APP_NAME = 'Milestone AI';

export const DIFFICULTY_LEVELS = ['beginner', 'intermediate', 'advanced'];

export {
  PACING_OPTIONS,
  DEFAULT_BLUEPRINT_MODEL,
  DEFAULT_CHAT_MODEL,
  DEFAULT_EMBEDDING_MODEL,
  MODEL_CATALOG,
  DefaultModelRouter,
  normalizePacingKey,
  getPacingLabel,
  getPacingIntervalDays,
  calculateMilestones,
  getMilestoneLabel,
};

export const MENTOR_PERSONAS = [
  { value: 'tutor', label: 'Socratic Tutor', hint: 'Discovery-guided' },
  { value: 'coach', label: 'Strict Coach', hint: 'Deliverable-focused' },
  { value: 'peer', label: 'Study Peer', hint: 'Collaborative' },
];

export const RESOURCE_TYPES = [
  { value: 'course', label: 'Course' },
  { value: 'book', label: 'Book' },
  { value: 'video', label: 'Video' },
  { value: 'docs', label: 'Docs' },
  { value: 'project', label: 'Project' },
];

export const BADGE_DEFINITIONS = [
  { slug: 'first_roadmap', name: 'Trailblazer', description: 'Created your first blueprint' },
  { slug: 'first_complete', name: 'Finisher', description: 'Completed your first blueprint' },
  { slug: 'streak_7', name: 'Week Warrior', description: '7-day activity streak' },
  { slug: 'streak_30', name: 'Monthly Master', description: '30-day activity streak' },
  { slug: 'xp_1000', name: 'XP Hunter', description: 'Earned 1,000 XP' },
  { slug: 'quiz_ace', name: 'Quiz Ace', description: 'Passed 10 milestone quizzes' },
];
