// supabase/functions/_shared/core/validation.ts
// Shared input validators, URL/path sanitizers, JSON extraction, and pacing math.

import { AppError } from './errors.ts';

export type PacingKey = 'daily' | 'every_3_days' | 'weekly' | 'biweekly' | 'monthly';

export const PACING_OPTIONS: ReadonlyArray<{
  value: PacingKey;
  label: string;
  description: string;
  rate: string;
  intervalDays: number;
  monthlyMultiplier: number;
}> = [
  {
    value: 'daily',
    label: 'Every day',
    description: '30 milestones per month',
    rate: '30/mo',
    intervalDays: 1,
    monthlyMultiplier: 30,
  },
  {
    value: 'every_3_days',
    label: 'Every 3 days',
    description: '10 milestones per month',
    rate: '10/mo',
    intervalDays: 3,
    monthlyMultiplier: 10,
  },
  {
    value: 'weekly',
    label: 'Weekly',
    description: '4 milestones per month',
    rate: '4/mo',
    intervalDays: 7,
    monthlyMultiplier: 4,
  },
  {
    value: 'biweekly',
    label: 'Every 2 weeks',
    description: '2 milestones per month',
    rate: '2/mo',
    intervalDays: 14,
    monthlyMultiplier: 2,
  },
  {
    value: 'monthly',
    label: 'Monthly',
    description: '1 milestone per month',
    rate: '1/mo',
    intervalDays: 30,
    monthlyMultiplier: 1,
  },
];

export function normalizePacingKey(pacing: unknown): PacingKey {
  const raw = String(pacing || 'weekly').toLowerCase().trim();
  if (raw === 'every3days') return 'every_3_days';
  if (
    raw === 'daily' ||
    raw === 'every_3_days' ||
    raw === 'weekly' ||
    raw === 'biweekly' ||
    raw === 'monthly'
  ) {
    return raw;
  }
  return 'weekly';
}

export function getPacingLabel(pacing: unknown): string {
  const key = normalizePacingKey(pacing);
  return PACING_OPTIONS.find((p) => p.value === key)?.label || String(pacing || 'Weekly');
}

export function getPacingIntervalDays(pacing: unknown): number {
  const key = normalizePacingKey(pacing);
  return PACING_OPTIONS.find((p) => p.value === key)?.intervalDays ?? 7;
}

export function calculateMilestones(durationMonths: unknown, pacing: unknown): number {
  const months = clampInt(durationMonths, 1, 24, 1);
  let effectivePacing = normalizePacingKey(pacing);

  if (months >= 12 && (effectivePacing === 'daily' || effectivePacing === 'every_3_days')) {
    effectivePacing = 'weekly';
  }

  const opt = PACING_OPTIONS.find((p) => p.value === effectivePacing);
  return months * (opt?.monthlyMultiplier ?? 4);
}

export function getMilestoneLabel(offset: unknown, pacing: unknown): string {
  const n = Math.max(1, Number(offset) || 1);
  switch (normalizePacingKey(pacing)) {
    case 'daily':
      return `Day ${n}`;
    case 'every_3_days':
      return `Day ${(n - 1) * 3 + 1}`;
    case 'weekly':
      return `Week ${n}`;
    case 'biweekly':
      return `Week ${(n - 1) * 2 + 1}`;
    case 'monthly':
      return `Month ${n}`;
    default:
      return `Week ${n}`;
  }
}

export function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0 && min > 0 && value === undefined) {
    return fallback;
  }
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, Math.round(num)));
}

export function requireNonEmptyString(
  value: unknown,
  fieldName: string,
  maxLength = 4000
): string {
  const trimmed = String(value ?? '').trim();
  if (!trimmed) {
    throw new AppError({
      code: 'VALIDATION_ERROR',
      message: `Missing or empty required field '${fieldName}'.`,
      publicMessage: `Please provide a valid ${fieldName}.`,
    });
  }
  return trimmed.slice(0, maxLength);
}

export function parsePlainObject(value: unknown): Record<string, unknown> {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return {};
}

export function extractJsonFromText(text: string): string {
  let trimmed = String(text || '').trim();
  if (trimmed.startsWith('```json')) {
    trimmed = trimmed.replace(/^```json\s*/i, '').replace(/\s*```$/i, '').trim();
  } else if (trimmed.startsWith('```')) {
    trimmed = trimmed.replace(/^```\s*/i, '').replace(/\s*```$/i, '').trim();
  }
  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace !== -1 && lastBrace > firstBrace) {
    return trimmed.substring(firstBrace, lastBrace + 1);
  }
  return trimmed;
}

export function sanitizeExternalUrl(rawUrl: unknown): string | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  const candidate =
    trimmed.startsWith('http://') || trimmed.startsWith('https://')
      ? trimmed
      : trimmed.includes('.') && !trimmed.includes(' ')
      ? `https://${trimmed}`
      : null;

  if (!candidate) return null;

  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.href;
  } catch {
    return null;
  }
}

export function sanitizeInternalPath(url: unknown, fallback = '/dashboard'): string {
  if (typeof url !== 'string') return fallback;
  const trimmed = url.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//')) return fallback;
  return trimmed.slice(0, 200);
}
