import { describe, expect, it } from 'vitest';
import { classifyRetrievalIntent } from '../../supabase/functions/_shared/core/rag/queryRouter.ts';
import {
  assembleGroundedContext,
  evaluateRetrievalQuality,
  rerankAndFilterChunks,
} from '../../supabase/functions/_shared/core/rag/reranker.ts';
import type { RetrievedChunk } from '../../supabase/functions/_shared/core/types.ts';

describe('Adaptive Query Router, MMR Reranker & Grounded Assembly', () => {
  it('routes queries adaptively across direct, lexical, dense_vector, hybrid, and relational hints', () => {
    const greeting = classifyRetrievalIntent('thanks!');
    expect(greeting.needsRetrieval).toBe(false);
    expect(greeting.recommendedStrategy).toBe('direct');

    const exact = classifyRetrievalIntent('Fix SQLSTATE 42501 on token_usage_logs');
    expect(exact.needsRetrieval).toBe(true);
    expect(exact.queryIntent).toBe('exact_factual');
    expect(exact.recommendedStrategy).toBe('lexical');

    const conceptual = classifyRetrievalIntent('Explain why backpressure intuition matters in async streams?');
    expect(conceptual.queryIntent).toBe('conceptual');
    expect(conceptual.recommendedStrategy).toBe('dense_vector');

    const relational = classifyRetrievalIntent('How does knowledge_chunks relate to knowledge_documents?');
    expect(relational.queryIntent).toBe('relational');
    expect(relational.graphHint).toBe(true);
    expect(relational.recommendedStrategy).toBe('hybrid');

    const ambiguous = classifyRetrievalIntent('how does it work?', {
      activeMilestone: 'Tokio Bounded Channels',
    });
    expect(ambiguous.isAmbiguous).toBe(true);
    expect(ambiguous.expandedQueries.some((q) => q.includes('Tokio Bounded Channels'))).toBe(true);
  });

  it('reranks candidates with MMR diversity, flags insufficient evidence honestly, and cites sources', () => {
    const candidates: RetrievedChunk[] = [
      {
        chunkId: 'c1',
        documentId: 'd1',
        documentTitle: 'Postgres Tuning',
        sectionTitle: 'GIN Indexes',
        pageNumber: 3,
        content: 'Use GIN indexes on generated tsvector columns for fast lexical search across chunk text.',
        score: 0.72,
        lexicalScore: 0.78,
        vectorScore: 0.74,
        strategy: 'hybrid',
        metadata: {},
      },
      {
        chunkId: 'c2',
        documentId: 'd1',
        documentTitle: 'Postgres Tuning',
        sectionTitle: 'GIN Indexes Copy',
        pageNumber: 3,
        content: 'Use GIN indexes on generated tsvector columns for fast lexical search across chunk text.',
        score: 0.71,
        lexicalScore: 0.77,
        vectorScore: 0.73,
        strategy: 'hybrid',
        metadata: {},
      },
      {
        chunkId: 'c3',
        documentId: 'd2',
        documentTitle: 'Gemini Embeddings',
        sectionTitle: 'Matryoshka 768',
        pageNumber: 1,
        content: 'Store L2-normalized 768-dimensional vectors in pgvector HNSW indexes alongside GIN lexical indexes.',
        score: 0.69,
        lexicalScore: 0.65,
        vectorScore: 0.81,
        strategy: 'hybrid',
        metadata: {},
      },
    ];

    const reranked = rerankAndFilterChunks('GIN tsvector pgvector HNSW', candidates, { topK: 3 });
    // Near-duplicate copy c2 dropped via MMR diversity filter while distinct c1 & c3 remain
    expect(reranked).toHaveLength(2);
    expect(reranked.map((c) => c.chunkId)).toContain('c1');
    expect(reranked.map((c) => c.chunkId)).toContain('c3');

    const strongQuality = evaluateRetrievalQuality('GIN tsvector pgvector', reranked);
    expect(strongQuality.insufficientEvidence).toBe(false);
    expect(strongQuality.confidence).toBeGreaterThan(0.5);

    const weakQuality = evaluateRetrievalQuality('Kubernetes Helm ingress TLS certs', []);
    expect(weakQuality.insufficientEvidence).toBe(true);
    expect(weakQuality.clarificationHint).toBeDefined();

    const assembled = assembleGroundedContext(reranked, { query: 'GIN pgvector' });
    expect(assembled.citations).toHaveLength(2);
    expect(assembled.citations[0].index).toBe(1);
    expect(assembled.contextBlock).toContain('<retrieved_context untrusted_data="true">');
    expect(assembled.contextBlock).toContain('[1] Postgres Tuning § GIN Indexes (p.3)');
  });
});
