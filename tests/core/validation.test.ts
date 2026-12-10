import { describe, expect, it } from 'vitest';
import {
  calculateMilestones,
  clampInt,
  extractJsonFromText,
  getMilestoneLabel,
  getPacingIntervalDays,
  getPacingLabel,
  normalizePacingKey,
  requireNonEmptyString,
  sanitizeExternalUrl,
  sanitizeInternalPath,
} from '../../supabase/functions/_shared/core/validation.ts';

describe('Validation & Pacing Math', () => {
  it('calculates milestone counts with 12+ month overload safeguard', () => {
    expect(calculateMilestones(3, 'weekly')).toBe(12);
    expect(calculateMilestones(6, 'every_3_days')).toBe(60);
    expect(calculateMilestones(12, 'daily')).toBe(48);
    expect(calculateMilestones(12, 'every_3_days')).toBe(48);
    expect(calculateMilestones(12, 'monthly')).toBe(12);
  });

  it('maps pacing labels, intervals, and milestone offset labels', () => {
    expect(normalizePacingKey('every3days')).toBe('every_3_days');
    expect(getPacingLabel('biweekly')).toBe('Every 2 weeks');
    expect(getPacingIntervalDays('every_3_days')).toBe(3);
    expect(getMilestoneLabel(3, 'biweekly')).toBe('Week 5');
    expect(getMilestoneLabel(2, 'monthly')).toBe('Month 2');
  });

  it('sanitizes URLs and internal paths strictly', () => {
    expect(sanitizeExternalUrl('javascript:alert(1)')).toBeNull();
    expect(sanitizeExternalUrl('data:text/html,hi')).toBeNull();
    expect(sanitizeExternalUrl('react.dev/learn')).toBe('https://react.dev/learn');
    expect(sanitizeExternalUrl('https://docs.python.org/3/')).toBe('https://docs.python.org/3/');

    expect(sanitizeInternalPath('/roadmap/123')).toBe('/roadmap/123');
    expect(sanitizeInternalPath('//evil.com')).toBe('/dashboard');
    expect(sanitizeInternalPath('https://evil.com')).toBe('/dashboard');
  });

  it('extracts JSON safely from markdown-fenced outputs and validates inputs', () => {
    const fenced = '```json\n{"recommended_months": 4, "reasoning": "Balanced."}\n```';
    expect(JSON.parse(extractJsonFromText(fenced))).toEqual({
      recommended_months: 4,
      reasoning: 'Balanced.',
    });

    expect(clampInt('0', 1, 24, 3)).toBe(1);
    expect(clampInt('invalid', 1, 24, 3)).toBe(3);
    expect(() => requireNonEmptyString('   ', 'goal')).toThrowError(/empty required field 'goal'/i);
  });
});
