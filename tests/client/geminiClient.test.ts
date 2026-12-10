import { describe, expect, it } from 'vitest';
import {
  calculateMilestones,
  getMilestoneLabel,
  getPacingIntervalDays,
} from '../../src/lib/constants.js';
import {
  computeEvenRebalanceSchedule,
  sanitizeExternalUrl,
  validateAndNormalizeBlueprintResponse,
} from '../../src/lib/gemini.js';

describe('Client Blueprint & Schedule Adapters', () => {
  it('re-exports shared pacing math accurately through src/lib/constants.js', () => {
    expect(calculateMilestones(3, 'weekly')).toBe(12);
    expect(calculateMilestones(12, 'daily')).toBe(48);
    expect(getPacingIntervalDays('every_3_days')).toBe(3);
    expect(getMilestoneLabel(3, 'biweekly')).toBe('Week 5');
  });

  it('normalizes compiled blueprint milestones and drops unsafe resource links', () => {
    const normalized = validateAndNormalizeBlueprintResponse(
      {
        overview: { ai_title: 'Go Systems', difficulty_level: 'Advanced' },
        milestones: [
          {
            id: 'm2',
            title: 'Concurrency',
            estimated_week_offset: 2,
            resources: [{ title: 'Docs', url: 'go.dev/doc' }],
          },
          {
            id: 'm1',
            title: 'Basics',
            estimated_week_offset: 1,
            resources: [{ title: 'Bad Link', url: 'javascript:void(0)' }],
          },
        ],
      },
      { goal: 'Learn Go', durationMonths: 1, milestoneCount: 2 }
    );

    expect(normalized.milestones[0].title).toBe('Basics');
    expect(normalized.milestones[0].resources[0].url).toBeNull();
    expect(normalized.milestones[1].resources[0].url).toBe('https://go.dev/doc');
    expect(sanitizeExternalUrl('data:text/plain,hack')).toBeNull();
  });

  it('throws typed mismatch error on incomplete milestone batches', () => {
    expect(() =>
      validateAndNormalizeBlueprintResponse(
        { milestones: [{ title: 'Only one' }] },
        { goal: 'Test', durationMonths: 1, milestoneCount: 2 }
      )
    ).toThrow(/instead of the required 2/);
  });

  it('computes deterministic forward schedule on rebalance', () => {
    const reb = computeEvenRebalanceSchedule({
      remainingMilestones: [
        { id: 'b', order_index: 2 },
        { id: 'a', order_index: 1 },
      ],
      pacing: 'every_3_days',
      startDate: new Date('2026-12-01T00:00:00Z'),
    });

    expect(
      reb.adjusted_milestones.map((m: { id: string; due_date: string }) => [m.id, m.due_date])
    ).toEqual([
      ['a', '2026-12-04'],
      ['b', '2026-12-07'],
    ]);
  });
});
