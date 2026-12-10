import { describe, expect, it } from 'vitest';
import { GeminiProvider } from '../../supabase/functions/_shared/core/llm/geminiProvider.ts';
import { DefaultModelRouter } from '../../supabase/functions/_shared/core/models.ts';

describe('GeminiProvider Failover & Streaming', () => {
  it('fails over from 503 model to healthy backup and captures usageMetadata', async () => {
    const requestedUrls: string[] = [];
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      requestedUrls.push(url);

      if (url.includes('gemini-3.5-flash:')) {
        return new Response(
          JSON.stringify({ error: { message: 'Model temporarily overloaded' } }),
          { status: 503 }
        );
      }

      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [{ text: '{"title":"Distributed Systems in Go"}' }],
              },
            },
          ],
          usageMetadata: {
            promptTokenCount: 150,
            candidatesTokenCount: 12,
            totalTokenCount: 162,
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const provider = new GeminiProvider({
      apiKey: 'AIzaSyFakeTestKeyForUnitTestsOnly123456',
      router: new DefaultModelRouter(),
      fetchFn: mockFetch,
      retryDelayMs: 1,
    });

    const result = await provider.generate({
      task: 'title_generation',
      prompt: 'Learn distributed systems in Go',
      expectJson: true,
    });

    expect(requestedUrls.length).toBeGreaterThanOrEqual(2);
    expect(result.modelUsed).toBe('gemini-3.5-flash-lite');
    expect(result.attemptErrors[0]).toContain('503');
    expect(result.usage.source).toBe('provider');
    expect(result.usage.totalTokens).toBe(162);
  });

  it('streams SSE chunks cleanly and extracts usage on final chunk', async () => {
    const encoder = new TextEncoder();
    const ssePayload = [
      'data: {"candidates":[{"content":{"parts":[{"text":"First part "}]}}]}\n\n',
      'data: {"candidates":[{"content":{"parts":[{"text":"second part."}]}}],"usageMetadata":{"promptTokenCount":50,"candidatesTokenCount":10,"totalTokenCount":60}}\n\n',
      'data: [DONE]\n\n',
    ].join('');

    const mockFetch: typeof fetch = async () =>
      new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(encoder.encode(ssePayload));
            controller.close();
          },
        }),
        { status: 200, headers: { 'Content-Type': 'text/event-stream' } }
      );

    const provider = new GeminiProvider({
      apiKey: 'AIzaSyFakeTestKeyForUnitTestsOnly123456',
      fetchFn: mockFetch,
      retryDelayMs: 1,
    });

    const chunks: string[] = [];
    let finalUsageTotal = 0;

    for await (const frame of provider.generateStream({
      task: 'mentor_chat',
      messages: [{ role: 'user', text: 'Hi' }],
    })) {
      if (frame.chunk) chunks.push(frame.chunk);
      if (frame.done && frame.usage) finalUsageTotal = frame.usage.totalTokens;
    }

    expect(chunks.join('')).toBe('First part second part.');
    expect(finalUsageTotal).toBe(60);
  });
});
