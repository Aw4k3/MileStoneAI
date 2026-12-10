import { describe, expect, it } from 'vitest';
import { MockLLMProvider } from '../../supabase/functions/_shared/core/llm/mockProvider.ts';
import { mentorChatWorkflow } from '../../supabase/functions/_shared/services/aiWorkflows.ts';
import {
  AdaptiveRetriever,
  getKnowledgeGraphWorkflow,
  ingestDocumentWorkflow,
} from '../../supabase/functions/_shared/services/ragService.ts';

function createInMemoryGraphRagDb() {
  const tables: Record<string, Record<string, unknown>[]> = {
    knowledge_documents: [],
    knowledge_chunks: [],
    knowledge_entities: [],
    knowledge_relationships: [],
    entity_chunk_mentions: [],
    retrieval_events: [],
    token_usage_logs: [],
  };

  const applyFilters = (rows: Record<string, unknown>[], filters: Array<{ col: string; val: unknown }>) =>
    rows.filter((r) => filters.every((f) => r[f.col] === f.val));

  const wrapChain = <T, M extends Record<string, unknown>>(resolveFn: () => T, methods: M) => {
    const promise = Promise.resolve().then(resolveFn);
    return Object.assign(promise, methods);
  };

  const makeSelectBuilder = (rows: Record<string, unknown>[]) => {
    const filters: Array<{ col: string; val: unknown }> = [];
    let sortCol: string | null = null;
    let sortAsc = true;
    let rowLimit = rows.length;

    const resolveRows = () => {
      let res = applyFilters(rows, filters);
      if (sortCol) {
        res = [...res].sort((a, b) => {
          const av = Number(a[sortCol!]) || 0;
          const bv = Number(b[sortCol!]) || 0;
          return sortAsc ? av - bv : bv - av;
        });
      }
      return res.slice(0, rowLimit);
    };

    const methods = {
      eq(col: string, val: unknown) {
        filters.push({ col, val });
        return wrapChain(() => ({ data: resolveRows(), error: null }), methods);
      },
      order(col: string, opts?: { ascending?: boolean }) {
        sortCol = col;
        sortAsc = opts?.ascending !== false;
        return wrapChain(() => ({ data: resolveRows(), error: null }), methods);
      },
      limit(n: number) {
        rowLimit = n;
        return wrapChain(() => ({ data: resolveRows(), error: null }), methods);
      },
      maybeSingle: async () => ({ data: resolveRows()[0] ?? null, error: null }),
      single: async () => ({ data: resolveRows()[0] ?? null, error: null }),
    };

    return wrapChain(() => ({ data: resolveRows(), error: null }), methods);
  };

  return {
    tables,
    from(table: string) {
      const target = tables[table] || [];
      return {
        select(cols?: string) {
          if (table === 'knowledge_chunks' && cols?.includes('knowledge_documents')) {
            const joined = tables.knowledge_chunks.map((c) => {
              const parentDoc = tables.knowledge_documents.find((d) => d.id === c.document_id);
              return {
                ...c,
                knowledge_documents: parentDoc
                  ? { title: parentDoc.title, status: parentDoc.status }
                  : { title: 'Doc', status: 'ready' },
              };
            });
            return makeSelectBuilder(joined);
          }
          return makeSelectBuilder(target);
        },
        insert(payload: Record<string, unknown> | Record<string, unknown>[]) {
          const list = Array.isArray(payload) ? payload : [payload];
          const inserted = list.map((row) => {
            const copy = {
              id: `${table}_${target.length + 1}`,
              created_at: new Date().toISOString(),
              ...row,
            };
            target.push(copy);
            return copy;
          });
          return {
            error: null,
            select: () => ({
              single: async () => ({ data: inserted[0], error: null }),
            }),
          };
        },
        update(patch: Record<string, unknown>) {
          const filters: Array<{ col: string; val: unknown }> = [];
          const runUpdate = () => {
            const matched = applyFilters(target, filters);
            for (const m of matched) {
              Object.assign(m, patch);
            }
            return matched;
          };
          const methods = {
            eq(col: string, val: unknown) {
              filters.push({ col, val });
              return wrapChain(() => ({ data: runUpdate(), error: null }), methods);
            },
            select: () => ({
              single: async () => ({ data: runUpdate()[0] ?? null, error: null }),
            }),
          };
          return wrapChain(() => ({ data: runUpdate(), error: null }), methods);
        },
      };
    },
  };
}

describe('Phase 4 End-to-End GraphRAG Ingestion, Traversal & Grounded Chat', () => {
  it('deduplicates entities across two documents, traverses 2 hops, and feeds <knowledge_graph_paths> to Mentor', async () => {
    const db = createInMemoryGraphRagDb();
    const provider = new MockLLMProvider();

    // Document 1 links AuthToken -> SessionVerifier
    const ingestA = await ingestDocumentWorkflow(
      { db, userId: 'user-g', provider },
      {
        title: 'Doc A Auth Verification',
        content: '`AuthToken` depends on `SessionVerifier` during login verification.',
      }
    );
    expect(ingestA.entities_extracted).toBeGreaterThanOrEqual(2);

    // Document 2 links SessionVerifier -> RateWindowQuota (shared intermediate hub SessionVerifier)
    const ingestB = await ingestDocumentWorkflow(
      { db, userId: 'user-g', provider },
      {
        title: 'Doc B Quota Guard',
        content: '`SessionVerifier` enforces `RateWindowQuota` to mitigate `ApiAbuseSpike`.',
      }
    );
    expect(ingestB.relationships_extracted).toBeGreaterThanOrEqual(1);

    // Inspect merged canonical graph: SessionVerifier only created once with mention_count >= 2
    const graphView = await getKnowledgeGraphWorkflow({ db, userId: 'user-g' }, {});
    const verifierNodes = graphView.entities.filter((e) => e.normalizedName === 'sessionverifier');
    expect(verifierNodes).toHaveLength(1);
    expect(verifierNodes[0].mentionCount).toBeGreaterThanOrEqual(2);
    expect(graphView.relationshipCount).toBeGreaterThanOrEqual(2);

    // Multi-hop query connecting Doc A ("AuthToken") to Doc B ("RateWindowQuota")
    const retriever = new AdaptiveRetriever({ db, provider });
    const ragRes = await retriever.retrieve({
      userId: 'user-g',
      query: 'How does AuthToken relate to RateWindowQuota?',
    });

    expect(ragRes.strategyUsed).toBe('graph');
    expect(ragRes.graphPaths && ragRes.graphPaths.length).toBeGreaterThanOrEqual(1);
    expect(ragRes.chunks.some((c) => c.documentTitle === 'Doc B Quota Guard')).toBe(true);

    // Mentor workflow receives both citations AND <knowledge_graph_paths>
    let capturedSystem = '';
    const chatProvider = new MockLLMProvider({
      handler: (req) => {
        capturedSystem = req.systemInstruction || '';
        return 'According to [1] and [2], `AuthToken` connects through `SessionVerifier` to enforce `RateWindowQuota`.';
      },
    });

    const chatOut = await mentorChatWorkflow(
      { provider: chatProvider, db, userId: 'user-g', retriever },
      {
        roadmapContext: {
          title: 'Security Architecture',
          activeMilestone: 'Graph Traversal & Auth',
          pendingTaskTitles: ['Verify rate window enforcement'],
        },
        message: 'How does AuthToken connect to RateWindowQuota across the docs?',
      }
    );

    expect(capturedSystem).toContain('<knowledge_graph_paths untrusted_data="true">');
    expect(chatOut.retrieval?.strategyUsed).toBe('graph');
    expect(chatOut.retrieval?.graphPaths?.length).toBeGreaterThanOrEqual(1);
  });
});
