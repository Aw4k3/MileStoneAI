import { describe, expect, it } from 'vitest';
import {
  STABLE_MENTOR_PREFIX,
  buildDurationPrompt,
  buildMentorPromptPair,
  buildMicroQuizPrompt,
  buildTitlePrompt,
} from '../../supabase/functions/_shared/core/promptTemplates.ts';
import { estimateTextTokens } from '../../supabase/functions/_shared/core/tokenEstimator.ts';

describe('Structured Prompt Templates & Prefix Cache Alignment', () => {
  it('places stable instructions ahead of dynamic roadmap context and reduces template tokens', () => {
    const pair = buildMentorPromptPair(
      {
        roadmapContext: {
          title: 'Systems Engineering in Rust',
          goalSummary: 'Build concurrent network services and async IO tooling cleanly from scratch.',
          overallProgressPercent: 60,
          activeMilestone: 'Tokio Runtime & Backpressure',
          milestoneDescription: 'Master work-stealing executors and bounded channels.',
          learningObjectives: ['Future trait', 'Pinning', 'Select macro', 'Bounded mpsc'],
          completedTaskTitles: ['Setup Cargo', 'Build TCP echo', 'Benchmark epoll', 'Write tests'],
          pendingTaskTitles: ['Implement connection pool', 'Add graceful shutdown'],
        },
        persona: 'coach',
        memorySummary: 'Learner prefers zero paid infrastructure.',
        preservedFacts: ['Using Rust 1.84 stable'],
      },
      { complexity: 'simple' }
    );

    expect(pair.optimizedSystemInstruction.startsWith(STABLE_MENTOR_PREFIX)).toBe(true);
    expect(pair.optimizedSystemInstruction).toContain('Tokio Runtime & Backpressure');
    expect(pair.optimizedSystemInstruction).toContain('MEMORY_SUMMARY: Learner prefers zero paid infrastructure.');
    expect(pair.optimizedSystemInstruction).toContain('Using Rust 1.84 stable');
    expect(estimateTextTokens(pair.optimizedSystemInstruction)).toBeLessThan(
      estimateTextTokens(pair.baselineSystemInstruction)
    );
  });

  it('produces shorter structured utility prompts than baseline templates', () => {
    const title = buildTitlePrompt('Distributed Consensus in Go');
    expect(estimateTextTokens(title.systemInstruction + title.prompt)).toBeLessThan(
      estimateTextTokens(title.baselinePrompt)
    );

    const dur = buildDurationPrompt('Distributed Consensus in Go');
    expect(estimateTextTokens(dur.systemInstruction + dur.prompt)).toBeLessThan(
      estimateTextTokens(dur.baselinePrompt)
    );

    const quiz = buildMicroQuizPrompt({
      milestoneTitle: 'Raft Leader Election',
      milestoneDesc: 'Implement randomized timeouts and RequestVote RPCs.',
    });
    expect(estimateTextTokens(quiz.systemInstruction + quiz.prompt)).toBeLessThan(
      estimateTextTokens(quiz.baselinePrompt)
    );
  });
});
