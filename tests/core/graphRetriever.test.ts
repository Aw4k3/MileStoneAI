import { describe, expect, it } from 'vitest';
import { traverseGraphInMemory } from '../../supabase/functions/_shared/core/rag/graphRetriever.ts';
import type {
  GraphEntity,
  GraphRelationship,
  RetrievedChunk,
} from '../../supabase/functions/_shared/core/types.ts';

describe('Multi-Hop Knowledge Graph Traversal', () => {
  it('bridges cross-document 2-hop evidence that direct lexical matching alone would miss', () => {
    const entities: GraphEntity[] = [
      { id: 'e1', name: 'JWT Session', normalizedName: 'jwt session', entityType: 'concept', mentionCount: 2 },
      { id: 'e2', name: 'MiddlewareGuard', normalizedName: 'middlewareguard', entityType: 'component', mentionCount: 3 },
      { id: 'e3', name: 'RateBucketLimiter', normalizedName: 'ratebucketlimiter', entityType: 'pattern', mentionCount: 2 },
    ];

    const relationships: GraphRelationship[] = [
      {
        id: 'r1',
        sourceEntityId: 'e1',
        targetEntityId: 'e2',
        relationType: 'ENFORCES',
        weight: 1.4,
      },
      {
        id: 'r2',
        sourceEntityId: 'e2',
        targetEntityId: 'e3',
        relationType: 'USES',
        weight: 1.3,
      },
    ];

    const docAChunk: RetrievedChunk = {
      chunkId: 'chunk-doc-a',
      documentId: 'doc-a',
      documentTitle: 'Auth Guide',
      sectionTitle: 'Token Validation',
      content: 'Every authenticated request presents a JWT Session verified by MiddlewareGuard.',
      score: 0.5,
      strategy: 'lexical',
      metadata: {},
    };

    // Doc B never mentions "JWT Session" directly—only the intermediate hub "MiddlewareGuard" + target "RateBucketLimiter"
    const docBChunk: RetrievedChunk = {
      chunkId: 'chunk-doc-b',
      documentId: 'doc-b',
      documentTitle: 'Edge Quotas Spec',
      sectionTitle: 'Flood Protection',
      content: 'MiddlewareGuard delegates sliding-window burst control to RateBucketLimiter capped at 25 req/min.',
      score: 0,
      strategy: 'lexical',
      metadata: {},
    };

    const chunksById = new Map<string, RetrievedChunk>([
      [docAChunk.chunkId, docAChunk],
      [docBChunk.chunkId, docBChunk],
    ]);

    const traversal = traverseGraphInMemory(
      'How does JWT Session relate to flood throttling in Edge handlers?',
      {
        entities,
        relationships,
        mentions: [
          { entityId: 'e1', chunkId: 'chunk-doc-a', salience: 1.3 },
          { entityId: 'e2', chunkId: 'chunk-doc-a', salience: 1.0 },
          { entityId: 'e2', chunkId: 'chunk-doc-b', salience: 1.2 },
          { entityId: 'e3', chunkId: 'chunk-doc-b', salience: 1.5 },
        ],
        chunksById,
        maxHops: 2,
        maxChunks: 5,
      }
    );

    expect(traversal.entitiesMatched).toContain('JWT Session');
    expect(traversal.graphPaths.some((p) => p.pathSummary.includes('MiddlewareGuard -[USES]-> RateBucketLimiter'))).toBe(true);
    // Proves 2-hop bridge chunk (Doc B) is surfaced despite zero "JWT Session" keyword overlap
    expect(traversal.chunks.some((c) => c.chunkId === 'chunk-doc-b')).toBe(true);
  });
});
