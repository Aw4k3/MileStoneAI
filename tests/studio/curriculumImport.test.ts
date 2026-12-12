import { describe, expect, it } from 'vitest';
import {
  buildImportedCurriculumPayload,
  matchImportedBlueprint,
} from '../../src/lib/studioApi.js';

describe('Blueprint Studio Curriculum Import & Independence', () => {
  const masterBlueprint = {
    id: '11111111-1111-4111-8111-111111111111',
    public_slug: 'distributed-systems-a1b2c3',
    title: 'Distributed Consensus Mastery',
    description: 'Learn Raft, Paxos, and fault-tolerant storage systems.',
    estimated_months: 3,
    difficulty: 'advanced',
    pacing: 'weekly',
    key_outcomes: ['Implement Raft leader election', 'Handle partitions cleanly'],
  };

  const masterMilestones = [
    {
      id: '22222222-2222-4222-8222-222222222222',
      order_index: 0,
      title: 'Leader Election & Timeouts',
      description: 'Core RequestVote RPC and randomized timers.',
      estimated_effort: 'Week 1 · 5h',
      learning_objectives: ['Master term invariants'],
      key_topics: ['Raft', 'RPC', 'Quorum'],
      study_notes: 'Persist votedFor atomically.',
      activities: ['Build election state machine', 'Simulate packet drop'],
      resources: [
        {
          title: 'Raft Paper',
          url: 'https://raft.github.io/raft.pdf',
          type: 'article',
          description: 'Original readable consensus paper',
        },
      ],
      additional_instructions: 'Write deterministic clock tests.',
    },
    {
      id: '33333333-3333-4333-8333-333333333333',
      order_index: 1,
      title: 'Log Replication & Safety',
      description: 'Commit rules and log matching property.',
      estimated_effort: 'Week 2 · 6h',
      learning_objectives: ['Verify prevLogIndex checks'],
      key_topics: ['AppendEntries', 'Safety'],
      study_notes: '',
      activities: [],
      resources: [],
      additional_instructions: '',
    },
  ];

  it('imports complete Curriculum Overview schema while keeping each learner copy independent', () => {
    const aliceImport = buildImportedCurriculumPayload({
      userId: 'user_alice',
      blueprint: masterBlueprint,
      masterMilestones,
    });
    const bobImport = buildImportedCurriculumPayload({
      userId: 'user_bob',
      blueprint: masterBlueprint,
      masterMilestones,
    });

    // Normal AI-blueprint structural parity
    expect(aliceImport.roadmapRow.source_blueprint_id).toBe(masterBlueprint.id);
    expect(aliceImport.roadmapRow.source_blueprint_slug).toBe(masterBlueprint.public_slug);
    expect(aliceImport.roadmapRow.ai_model).toBe('blueprint-studio-import');
    expect(aliceImport.roadmapRow.status).toBe('active');
    expect(aliceImport.roadmapRow.duration_months).toBe(3);

    expect(aliceImport.msRows).toHaveLength(2);
    expect(aliceImport.msRows[0].source_studio_milestone_id).toBe(masterMilestones[0].id);
    expect(aliceImport.msRows[0].deliverables).toHaveLength(2);
    expect(aliceImport.msRows[0].deliverables[0].title).toBe('Build election state machine');
    // Falls back to learning objectives when stage has no explicit activities
    expect(aliceImport.msRows[1].deliverables[0].title).toBe('Verify prevLogIndex checks');
    expect(aliceImport.msRows[0].resources[0].url).toBe('https://raft.github.io/raft.pdf');
    expect(aliceImport.msRows[0].description).toContain('Study Notes:');

    // Independent learner IDs guarantee Bob and Alice cannot overwrite master or each other
    expect(aliceImport.roadmapRow.id).not.toBe(masterBlueprint.id);
    expect(aliceImport.roadmapRow.id).not.toBe(bobImport.roadmapRow.id);
    expect(aliceImport.msRows[0].id).not.toBe(bobImport.msRows[0].id);
    expect(aliceImport.msRows[0].deliverables[0].id).not.toBe(
      bobImport.msRows[0].deliverables[0].id
    );
  });

  it('detects existing imports cleanly by either source_blueprint_id or source_blueprint_slug to block duplicates', () => {
    const existing = [
      {
        id: 'rm_existing_1',
        source_blueprint_id: '11111111-1111-4111-8111-111111111111',
        source_blueprint_slug: 'distributed-systems-a1b2c3',
      },
      {
        id: 'rm_existing_sample',
        source_blueprint_id: null,
        source_blueprint_slug: 'sample-rust-systems',
      },
    ];

    expect(matchImportedBlueprint(existing, masterBlueprint)?.id).toBe('rm_existing_1');
    expect(
      matchImportedBlueprint(existing, {
        id: 'different-or-null-id',
        public_slug: 'SAMPLE-RUST-SYSTEMS',
      })?.id
    ).toBe('rm_existing_sample');
    expect(
      matchImportedBlueprint(existing, {
        id: '44444444-4444-4444-8444-444444444444',
        public_slug: 'brand-new-course',
      })
    ).toBeNull();
  });
});
