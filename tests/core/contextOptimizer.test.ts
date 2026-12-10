import { describe, expect, it } from 'vitest';
import {
  AdaptiveTokenManager,
  extractPreservedFacts,
  optimizeRetrievedChunks,
} from '../../supabase/functions/_shared/core/contextOptimizer.ts';
import type { RetrievedChunk } from '../../supabase/functions/_shared/core/types.ts';

describe('AdaptiveTokenManager & Context Optimization', () => {
  it('deduplicates repeated messages and preserves critical technical constraints when pruning', () => {
    const manager = new AdaptiveTokenManager();
    const longVerboseLog = Array.from({ length: 24 }, (_, i) => `log line ${i}: compiling chunk`).join('\n');

    const res = manager.optimizeContext({
      systemInstruction: 'ROLE: Milestone AI Technical Mentor.',
      messages: [
        {
          role: 'user',
          content: 'Constraint: must use Postgres 17 RLS and avoid paid Redis queues. Target deadline is 2027-02-01.',
        },
        {
          role: 'assistant',
          content: 'Confirmed: Postgres 17 RLS only, zero paid Redis.',
        },
        {
          role: 'user',
          content: longVerboseLog,
        },
        {
          role: 'assistant',
          content: 'Build output looks valid. Let us inspect indexing next.',
        },
        {
          role: 'user',
          content: 'Should I add a composite index on (roadmap_id, created_at)?',
        },
        {
          role: 'user',
          content: 'Should I add a composite index on (roadmap_id, created_at)?',
        },
        {
          role: 'assistant',
          content: 'Yes, that composite index removes sequential scans.',
        },
        {
          role: 'user',
          content: 'How do I verify query plan latency in Postgres?',
        },
      ],
      query: 'How do I verify query plan latency in Postgres?',
      maxHistoryTokens: 130,
      complexity: 'standard',
    });

    expect(res.optimizationStats.dedupedTurns).toBeGreaterThanOrEqual(1);
    expect(res.optimizationStats.prunedTurns).toBeGreaterThanOrEqual(1);
    expect(res.estimatedSavedTokens).toBeGreaterThan(0);
    expect(res.preservedFacts.some((f) => f.includes('Postgres 17'))).toBe(true);
    expect(res.systemInstruction).toContain('CONVERSATION_MEMORY:');
    expect(res.messages[res.messages.length - 1].text).toContain('verify query plan latency');
  });

  it('extracts domain/stack facts and respects optimizationEnabled=false baseline mode', () => {
    const facts = extractPreservedFacts([
      { role: 'user', text: 'We decided to deploy on Vercel Hobby without paid Redis caches.' },
      { role: 'assistant', text: 'Sounds good!' },
    ]);
    expect(facts.length).toBeGreaterThanOrEqual(1);
    expect(facts[0]).toContain('Vercel Hobby');

    const manager = new AdaptiveTokenManager();
    const unoptimized = manager.optimizeContext({
      systemInstruction: 'System prompt.',
      messages: [
        { role: 'user', content: 'Repeated ping' },
        { role: 'user', content: 'Repeated ping' },
      ],
      optimizationEnabled: false,
    });
    expect(unoptimized.optimizationStats.optimizationEnabled).toBe(false);
    expect(unoptimized.estimatedSavedTokens).toBe(0);
    expect(unoptimized.optimizationStats.dedupedTurns).toBe(0);
  });

  it('deduplicates overlapping retrieved chunks and enforces token budget while keeping citations', () => {
    const chunks: RetrievedChunk[] = [
      {
        chunkId: 'c1',
        documentId: 'doc-1',
        documentTitle: 'Tokio Async Guide',
        content: 'Tokio channels use bounded mpsc queues with explicit backpressure semantics.',
        score: 0.95,
        strategy: 'hybrid',
        metadata: {},
      },
      {
        chunkId: 'c2',
        documentId: 'doc-1',
        documentTitle: 'Tokio Async Guide',
        content: 'Tokio channels provide bounded mpsc queues with explicit backpressure semantics.',
        score: 0.88,
        strategy: 'hybrid',
        metadata: {},
      },
      {
        chunkId: 'c3',
        documentId: 'doc-2',
        documentTitle: 'Postgres Vector Docs',
        content:
          'Configure pgvector with 768 dimensions for gemini-embedding-001. ' +
          'Extra deployment background commentary '.repeat(12),
        score: 0.82,
        strategy: 'dense_vector',
        metadata: {},
      },
    ];

    const out = optimizeRetrievedChunks(chunks, 'Tokio mpsc queue pgvector', 110);
    expect(out.chunksDeduped).toBe(1);
    expect(out.keptChunks).toHaveLength(2);
    expect(out.assembledContext).toContain('[Tokio Async Guide | c1]');
    expect(out.assembledContext).toContain('[Postgres Vector Docs | c3]');
    expect(out.retrievedContextTokens).toBeLessThanOrEqual(120);
  });
});
