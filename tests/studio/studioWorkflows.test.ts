import { describe, expect, it } from 'vitest';
import { MockLLMProvider } from '../../supabase/functions/_shared/core/llm/mockProvider.ts';
import {
  generateStudioBlueprintWorkflow,
  generateStudioSlug,
  rebalanceLearnerBlueprintWorkflow,
  regenerateStudioMilestoneWorkflow,
  verifyAndFilterStudioResources,
} from '../../supabase/functions/_shared/services/studioWorkflows.ts';

function makeMockFetch(reachableUrls: Set<string>): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const target = typeof input === 'string' ? input : input.toString();
    if (reachableUrls.has(target)) {
      return new Response('', { status: 200 });
    }
    return new Response('', { status: 404 });
  }) as unknown as typeof fetch;
}

describe('Blueprint Studio AI Workflows & Resource Verification (Offline)', () => {
  it('generates URL-safe deterministic-prefix slugs', () => {
    const slug = generateStudioSlug('Applied Rust & Distributed Systems!!');
    expect(slug).toMatch(/^applied-rust-distributed-systems-[a-z0-9]{6}$/);
  });

  it('verifies reachable HTTPS resources while dropping broken, placeholder, and SSRF links', async () => {
    const mockFetch = makeMockFetch(
      new Set(['https://doc.rust-lang.org/book/', 'https://tokio.rs/tokio/tutorial'])
    );

    const audit = await verifyAndFilterStudioResources(
      [
        {
          title: 'The Rust Book',
          url: 'https://doc.rust-lang.org/book/',
          type: 'book',
          description: 'Official Rust guide',
        },
        {
          title: 'Broken Hallucinated Link',
          url: 'https://doc.rust-lang.org/nonexistent-404-page',
          type: 'docs',
        },
        {
          title: 'Placeholder Domain',
          url: 'https://example.com/course',
          type: 'course',
        },
        {
          title: 'SSRF Internal Metadata Attack',
          url: 'http://169.254.169.254/latest/meta-data/',
          type: 'article',
        },
        {
          title: 'Tokio Tutorial',
          url: 'https://tokio.rs/tokio/tutorial',
          type: 'tutorial',
        },
      ],
      { fetchFn: mockFetch, timeoutMs: 2000 }
    );

    expect(audit.verifiedCount).toBe(2);
    expect(audit.resources.map((r) => r.url)).toEqual([
      'https://doc.rust-lang.org/book/',
      'https://tokio.rs/tokio/tutorial',
    ]);
    expect(audit.resources.every((r) => r.verified)).toBe(true);
    expect(audit.removedCount).toBeGreaterThanOrEqual(2);
  });

  it('generates structured Blueprint Studio drafts, single-milestone rewrites, and isolated learner rebalances', async () => {
    const mockFetch = makeMockFetch(
      new Set([
        'https://doc.rust-lang.org/book/ch04-00-understanding-ownership.html',
        'https://tokio.rs/tokio/tutorial/spawning',
      ])
    );

    const provider = new MockLLMProvider({
      handler: (req) => {
        if (req.task === 'schedule_rebalance') {
          return JSON.stringify({
            analysis: 'Slowing pace slightly to reinforce async concurrency exercises.',
            recommended_pacing: 'biweekly',
            recommended_duration_label: '6 weeks at 5 hrs/wk',
            sequence_recommendations: [
              'Complete ownership drills before advancing to Tokio tasks.',
            ],
            supplemental_materials: [
              {
                title: 'Tokio Spawning Guide',
                url: 'https://tokio.rs/tokio/tutorial/spawning',
                type: 'tutorial',
                description: 'Official async task spawning reference',
              },
              {
                title: 'Fake Hallucinated Blog',
                url: 'https://fake-blog.nonexistent.invalid/post',
                type: 'article',
              },
            ],
            adjusted_milestones: [
              {
                id: 'lm_2',
                estimated_week_offset: 3,
                due_date: '2099-03-15',
                focus_note: 'Spend extra time writing integration tests for channels.',
              },
            ],
          });
        }

        if ((req.prompt || '').includes('Target Stage: Milestone')) {
          return JSON.stringify({
            title: 'Async Concurrency Deep Dive',
            description: 'Build reliable concurrent workers with Tokio channels and structured cancellation.',
            estimated_effort: 'Week 2 · 6 hrs',
            learning_objectives: ['Master mpsc and oneshot channels'],
            key_topics: ['Tokio', 'Select', 'Channels'],
            study_notes: 'Use bounded channels for backpressure.',
            resources: [
              {
                title: 'Tokio Spawning',
                url: 'https://tokio.rs/tokio/tutorial/spawning',
                type: 'docs',
              },
            ],
            activities: ['Build a graceful-shutdown job queue'],
            additional_instructions: 'Verify zero task leaks on shutdown.',
          });
        }

        return JSON.stringify({
          title: 'Systems Rust Mastery',
          description: 'Master memory safety, async services, and resilient network programming in Rust.',
          duration_label: '6 weeks',
          estimated_months: 2,
          difficulty: 'intermediate',
          pacing: 'weekly',
          key_outcomes: [
            'Reason confidently about ownership and borrowing',
            'Ship concurrent async backends in Rust',
          ],
          milestones: [
            {
              title: 'Ownership, Borrowing & Lifetimes',
              description: 'Understand move semantics and compile-time memory safety.',
              estimated_effort: 'Week 1 · 5 hrs',
              learning_objectives: ['Avoid unnecessary cloning safely'],
              key_topics: ['Ownership', 'Borrow Checker', 'Slices'],
              study_notes: 'Start with stack vs heap trace diagrams.',
              resources: [
                {
                  title: 'Rust Book Ch. 4',
                  url: 'https://doc.rust-lang.org/book/ch04-00-understanding-ownership.html',
                  type: 'book',
                },
                {
                  title: 'Dead Link',
                  url: 'https://doc.rust-lang.org/missing-chapter',
                  type: 'docs',
                },
              ],
              activities: ['Refactor a string parser to use string slices'],
              additional_instructions: 'Run clippy on every exercise.',
            },
          ],
        });
      },
    });

    const draftResult = await generateStudioBlueprintWorkflow(
      { provider },
      { goal: 'Learn production Rust engineering', targetDifficulty: 'intermediate' },
      { fetchFn: mockFetch, timeoutMs: 2000 }
    );

    expect(draftResult.draft.title).toBe('Systems Rust Mastery');
    expect(draftResult.draft.milestones).toHaveLength(1);
    expect(draftResult.draft.milestones[0].resources).toHaveLength(1);
    expect(draftResult.stats.verifiedResources).toBe(1);
    expect(draftResult.stats.removedUnverified).toBe(1);

    const regenResult = await regenerateStudioMilestoneWorkflow(
      { provider },
      {
        courseTitle: draftResult.draft.title,
        milestoneTitle: 'Concurrency',
        milestoneIndex: 1,
        totalMilestones: 3,
      },
      { fetchFn: mockFetch, timeoutMs: 2000 }
    );
    expect(regenResult.milestone.title).toBe('Async Concurrency Deep Dive');
    expect(regenResult.milestone.resources).toHaveLength(1);

    const rebalanceResult = await rebalanceLearnerBlueprintWorkflow(
      { provider },
      {
        blueprintTitle: draftResult.draft.title,
        currentPacing: 'weekly',
        hoursPerWeek: 5,
        strugglingTopics: 'Async task cancellation',
        completedMilestones: [{ title: 'Ownership, Borrowing & Lifetimes' }],
        remainingMilestones: [
          { id: 'lm_2', order_index: 1, title: 'Async Concurrency', estimated_week_offset: 2 },
        ],
      },
      { fetchFn: mockFetch, timeoutMs: 2000 }
    );

    expect(rebalanceResult.recommended_pacing).toBe('biweekly');
    expect(rebalanceResult.adjusted_milestones).toHaveLength(1);
    expect(rebalanceResult.adjusted_milestones[0].due_date).toBe('2099-03-15');
    expect(rebalanceResult.supplemental_materials).toHaveLength(1);
    expect(rebalanceResult.supplemental_materials[0].url).toBe(
      'https://tokio.rs/tokio/tutorial/spawning'
    );
  });
});
