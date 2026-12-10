import { describe, expect, it } from 'vitest';
import { MockLLMProvider } from '../../supabase/functions/_shared/core/llm/mockProvider.ts';
import { mentorChatWorkflow } from '../../supabase/functions/_shared/services/aiWorkflows.ts';
import {
  AdaptiveRetriever,
  ingestDocumentWorkflow,
} from '../../supabase/functions/_shared/services/ragService.ts';

function createInMemoryRagDb() {
  const docs: Record<string, unknown>[] = [];
  const chunks: Record<string, unknown>[] = [];
  const retrievalEvents: Record<string, unknown>[] = [];
  const tokenLogs: Record<string, unknown>[] = [];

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
    docs,
    chunks,
    retrievalEvents,
    tokenLogs,
    from(table: string) {
      const target =
        table === 'knowledge_documents'
          ? docs
          : table === 'knowledge_chunks'
          ? chunks
          : table === 'retrieval_events'
          ? retrievalEvents
          : tokenLogs;

      return {
        select(cols?: string) {
          if (table === 'knowledge_chunks' && cols?.includes('knowledge_documents')) {
            const joined = chunks.map((c) => {
              const parentDoc = docs.find((d) => d.id === c.document_id);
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

describe('Adaptive RAG Ingestion, Hybrid Retrieval, Fallback & Grounded Chat', () => {
  it('ingests documents with SHA-256 dedup, version increments, embeddings, and adaptive retrieval', async () => {
    const db = createInMemoryRagDb();
    const provider = new MockLLMProvider({
      handler: (req) => `Grounded answer using system instructions length=${req.systemInstruction?.length || 0}`,
    });

    const contentV1 = `# Tokio Async Guide
## Bounded MPSC Channels
Use \`tokio::sync::mpsc::channel(32)\` for backpressure between producer and consumer tasks.

## Graceful Shutdown
Pass a cancellation token down to workers so pending messages flush before exit.`;

    const first = await ingestDocumentWorkflow(
      { db, userId: 'user-rag', provider },
      { title: 'Tokio Notes', content: contentV1, chunkingStrategy: 'auto' }
    );
    expect(first.deduplicated).toBe(false);
    expect(first.strategy_used).toBe('structure_aware');
    expect(first.document.version).toBe(1);
    expect(first.chunk_count).toBeGreaterThanOrEqual(2);
    expect(first.embedded_chunk_count).toBe(first.chunk_count);

    // Re-ingesting identical text deduplicates cleanly via SHA-256
    const dup = await ingestDocumentWorkflow(
      { db, userId: 'user-rag', provider },
      { title: 'Tokio Notes', content: contentV1 }
    );
    expect(dup.deduplicated).toBe(true);

    // Updated content under same title bumps version cleanly
    const v2 = await ingestDocumentWorkflow(
      { db, userId: 'user-rag', provider },
      { title: 'Tokio Notes', content: `${contentV1}\n\n## Blocking Offload\nUse spawn_blocking for CPU work.` }
    );
    expect(v2.deduplicated).toBe(false);
    expect(v2.document.version).toBe(2);

    const retriever = new AdaptiveRetriever({
      db,
      provider,
      activeMilestone: 'Tokio MPSC Backpressure',
    });

    // Exact query finds bounded mpsc documentation with high confidence & citations
    const hitRes = await retriever.retrieve({
      userId: 'user-rag',
      query: 'How does tokio::sync::mpsc::channel handle backpressure?',
    });
    expect(hitRes.insufficientEvidence).toBe(false);
    expect(hitRes.chunks.length).toBeGreaterThanOrEqual(1);
    expect(hitRes.citations?.[0]?.documentTitle).toBe('Tokio Notes');

    // Unrelated query triggers fallback + reports insufficientEvidence without inventing citations
    const missRes = await retriever.retrieve({
      userId: 'user-rag',
      query: 'What are AWS SageMaker hyperparameter tuning GPU quotas?',
    });
    expect(missRes.fallbackTriggered).toBe(true);
    expect(missRes.insufficientEvidence).toBe(true);
    expect(db.retrievalEvents.length).toBeGreaterThanOrEqual(2);

    // End-to-end grounded mentor chat injects <retrieved_context> and reports citations + token breakdown
    let capturedSystem = '';
    const capturingProvider = new MockLLMProvider({
      handler: (req) => {
        capturedSystem = req.systemInstruction || '';
        return 'Per [1], bounded `tokio::sync::mpsc::channel(32)` enforces backpressure.';
      },
    });
    const chatRes = await mentorChatWorkflow(
      { provider: capturingProvider, db, userId: 'user-rag', retriever },
      {
        roadmapContext: {
          title: 'Rust Async Systems',
          activeMilestone: 'Channels & Shutdown',
          pendingTaskTitles: ['Implement bounded channel'],
        },
        message: 'How does spawn_blocking avoid starving async worker tasks in Tokio?',
      }
    );

    expect(capturedSystem).toContain('<retrieved_context untrusted_data="true">');
    expect(capturedSystem).toContain('GROUNDING_RULE:');
    expect(chatRes.retrieval?.insufficientEvidence).toBe(false);
    expect(chatRes.retrieval?.citations?.length).toBeGreaterThanOrEqual(1);
    expect((chatRes.usage?.retrievedContextTokens || 0)).toBeGreaterThan(0);
  });
});
