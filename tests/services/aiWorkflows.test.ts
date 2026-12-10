import { describe, expect, it } from 'vitest';
import { MockLLMProvider } from '../../supabase/functions/_shared/core/llm/mockProvider.ts';
import {
  buildMissingKeyFallbackPayload,
  compilePathwayWorkflow,
  createMentorSseStream,
  estimatePathwayDurationWorkflow,
  generateTitleWorkflow,
  mentorChatWorkflow,
  microQuizWorkflow,
  normalizeConversation,
  rebalanceScheduleWorkflow,
} from '../../supabase/functions/_shared/services/aiWorkflows.ts';

describe('AI Workflows with MockLLMProvider (Offline)', () => {
  it('executes title generation, duration clamping, quiz, chat, and rebalance', async () => {
    const provider = new MockLLMProvider({
      handler: (req) => {
        if (req.task === 'title_generation') return '{"title":"Go Systems Mastery"}';
        if (req.task === 'duration_estimation') {
          return '{"recommended_months":99,"reasoning":"Long track"}';
        }
        if (req.task === 'micro_quiz') {
          return JSON.stringify({
            questions: [
              {
                id: 'q1',
                question: 'Why Raft?',
                options: ['A', 'Consensus', 'C', 'D'],
                correct_index: 1,
                explanation: 'Leader election',
              },
            ],
          });
        }
        if (req.task === 'schedule_rebalance') {
          return JSON.stringify({
            message: 'Balanced across weeks',
            adjusted_milestones: [{ id: 'm1', estimated_week_offset: 1, due_date: '2026-12-20' }],
          });
        }
        if (req.task === 'blueprint_compile') {
          return JSON.stringify({
            overview: { ai_title: 'Go Systems', difficulty_level: 'Intermediate' },
            milestones: [{ id: 'm1', title: 'TCP Sockets', estimated_week_offset: 1 }],
          });
        }
        return 'Focus on deliverable #1 first.';
      },
    });

    const deps = { provider };

    const titleRes = await generateTitleWorkflow(deps, { goal: 'Master Go concurrency' });
    expect(titleRes.title).toBe('Go Systems Mastery');

    const durRes = await estimatePathwayDurationWorkflow(deps, { goal: 'Master Go' });
    expect(durRes.recommended_months).toBe(24);

    const quizRes = await microQuizWorkflow(deps, { milestone_title: 'Raft Election' });
    expect(quizRes.questions[0].correct_index).toBe(1);

    const rebRes = await rebalanceScheduleWorkflow(deps, {
      roadmap_title: 'Go Systems',
      remaining_milestones: [{ id: 'm1', title: 'TCP' }],
    });
    expect(rebRes.adjusted_milestones).toHaveLength(1);

    const emptyReb = await rebalanceScheduleWorkflow(deps, { remaining_milestones: [] });
    expect(emptyReb.adjusted_milestones).toEqual([]);

    const compileRes = await compilePathwayWorkflow(deps, {
      goal: 'Go Systems',
      durationMonths: 3,
      milestoneCount: 1,
    });
    expect(compileRes.milestones).toHaveLength(1);

    const chatRes = await mentorChatWorkflow(deps, {
      roadmap_title: 'Go Systems',
      message: 'Help with goroutines',
    });
    expect(chatRes.content).toBe('Focus on deliverable #1 first.');
  });

  it('normalizes alternating Gemini conversation turns and builds SSE stream', async () => {
    const turns = normalizeConversation(
      [
        { role: 'assistant', text: 'Ignored leading model message' },
        { role: 'user', text: 'Question 1' },
        { role: 'user', text: 'Follow-up part' },
        { role: 'assistant', text: 'Answer 1' },
      ],
      'Question 2'
    );

    expect(turns).toEqual([
      { role: 'user', text: 'Question 1\n\nFollow-up part' },
      { role: 'model', text: 'Answer 1' },
      { role: 'user', text: 'Question 2' },
    ]);

    const provider = new MockLLMProvider({ handler: () => 'Step one is testing.' });
    const { stream } = await createMentorSseStream(
      { provider },
      { message: 'Where do I start?' }
    );
    const bodyText = await new Response(stream).text();
    expect(bodyText).toContain('data: {"chunk":"Step one i"}');
    expect(bodyText).toContain('data: [DONE]');
  });

  it('returns safe deterministic fallbacks when API key is missing', () => {
    const titleFallback = buildMissingKeyFallbackPayload('generate_title', {
      goal: 'Learn Distributed Systems in Rust',
    });
    expect(titleFallback.status).toBe(200);
    expect((titleFallback.body as { title: string }).title).toBe('Distributed Systems In Rust');
  });
});
