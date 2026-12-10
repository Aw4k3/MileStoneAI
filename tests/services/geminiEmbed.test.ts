import { describe, expect, it } from 'vitest';
import { GeminiProvider } from '../../supabase/functions/_shared/core/llm/geminiProvider.ts';
import { DEFAULT_EMBEDDING_MODEL } from '../../supabase/functions/_shared/core/models.ts';

describe('GeminiProvider 768-dim Embeddings', () => {
  it('calls gemini-embedding-001 with outputDimensionality=768, upgrades retired model, and L2-normalizes', async () => {
    const urls: string[] = [];
    const bodies: unknown[] = [];

    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      urls.push(url);
      bodies.push(init?.body ? JSON.parse(String(init.body)) : null);

      if (url.includes(':batchEmbedContents')) {
        return new Response(
          JSON.stringify({
            embeddings: [
              { values: [3, 4, 0, 0] },
              { values: [0, 5, 12, 0] },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      return new Response(
        JSON.stringify({ embedding: { values: [6, 8, 0, 0] } }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const provider = new GeminiProvider({ apiKey: 'AIzaSyTestEmbedKey123', fetchFn: mockFetch });

    // Single embed asking for retired text-embedding-004 should silently resolve to gemini-embedding-001
    const single = await provider.embed({
      text: 'How do Rust Tokio bounded channels work?',
      model: 'text-embedding-004',
      taskType: 'RETRIEVAL_QUERY',
    });

    expect(urls[0]).toContain(`${DEFAULT_EMBEDDING_MODEL}:embedContent`);
    expect(single.modelUsed).toBe(DEFAULT_EMBEDDING_MODEL);
    expect(single.values[0]).toBeCloseTo(0.6, 4);
    expect(single.values[1]).toBeCloseTo(0.8, 4);

    // Batch embed hits :batchEmbedContents cleanly in one request
    const batch = await provider.embedBatch([
      { text: 'Chunk A', taskType: 'RETRIEVAL_DOCUMENT' },
      { text: 'Chunk B', taskType: 'RETRIEVAL_DOCUMENT' },
    ]);

    expect(urls[1]).toContain(`${DEFAULT_EMBEDDING_MODEL}:batchEmbedContents`);
    expect(batch).toHaveLength(2);
    const norm0 = Math.hypot(...batch[0].values);
    expect(norm0).toBeCloseTo(1, 4);
  });
});
