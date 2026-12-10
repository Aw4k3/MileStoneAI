import { describe, expect, it } from 'vitest';
import { chunkStructureAware } from '../../supabase/functions/_shared/core/rag/chunking.ts';
import {
  extractDocumentGraph,
  mergeLlmGraphEnrichment,
  normalizeEntityName,
} from '../../supabase/functions/_shared/core/rag/graphExtractor.ts';

describe('Graph Extractor (Entities, Typed Relations & Normalization)', () => {
  it('extracts entities and directed syntactic edges from technical documentation chunks', () => {
    const markdown = `# Auth Gateway
## Edge Security Layer
\`JWT Session\` depends on \`requireAuthenticatedUser\` for session verification.
\`requireAuthenticatedUser\` enforces \`SlidingWindowLimiter\` to prevent \`QuotaExhaustion\`.

Postgres stores all telemetry cleanly with Row Level Security.`;

    const chunks = chunkStructureAware(markdown, { documentTitle: 'Auth Security Spec' });
    const graph = extractDocumentGraph('Auth Security Spec', chunks);

    const norms = new Set(graph.entities.map((e) => e.normalizedName));
    expect(norms.has('jwt session')).toBe(true);
    expect(norms.has('requireauthenticateduser')).toBe(true);
    expect(norms.has('slidingwindowlimiter')).toBe(true);
    expect(norms.has('quotaexhaustion')).toBe(true);

    expect(
      graph.relationships.some(
        (r) =>
          r.sourceNormalizedName === 'jwt session' &&
          r.targetNormalizedName === 'requireauthenticateduser' &&
          r.relationType === 'DEPENDS_ON'
      )
    ).toBe(true);

    expect(
      graph.relationships.some(
        (r) =>
          r.sourceNormalizedName === 'requireauthenticateduser' &&
          r.targetNormalizedName === 'slidingwindowlimiter' &&
          r.relationType === 'ENFORCES'
      )
    ).toBe(true);
  });

  it('merges optional LLM graph enrichment cleanly without self-loops or duplicates', () => {
    const base = extractDocumentGraph('Doc', []);
    const enriched = mergeLlmGraphEnrichment(
      base,
      JSON.stringify({
        entities: [
          { name: 'AdaptiveRetriever', type: 'component', description: 'Hybrid orchestrator' },
          { name: 'Postgres RRF', type: 'pattern', description: 'Rank fusion SQL RPC' },
        ],
        relationships: [
          {
            source: 'AdaptiveRetriever',
            target: 'Postgres RRF',
            relation: 'USES',
            evidence: 'Executes hybrid_search_chunks RPC',
          },
          {
            source: 'AdaptiveRetriever',
            target: 'AdaptiveRetriever',
            relation: 'RELATES_TO',
            evidence: 'Invalid self-loop ignored',
          },
        ],
      })
    );

    expect(enriched.entities).toHaveLength(2);
    expect(enriched.relationships).toHaveLength(1);
    expect(enriched.relationships[0].relationType).toBe('USES');
    expect(normalizeEntityName('`Postgres_RRF`')).toBe('postgres_rrf');
  });
});
