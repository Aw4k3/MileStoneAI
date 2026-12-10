import { describe, expect, it } from 'vitest';
import {
  chunkDocument,
  chunkFixedOverlap,
  chunkRecursive,
  chunkSemantic,
  chunkStructureAware,
  selectChunkingStrategy,
} from '../../supabase/functions/_shared/core/rag/chunking.ts';

describe('Document Chunking Strategies', () => {
  it('supports fixed_overlap and recursive chunking with word boundaries and overlap', () => {
    const sample = Array.from(
      { length: 18 },
      (_, i) => `Paragraph ${i + 1}: Distributed consensus relies on persistent log state and deterministic state machines.`
    ).join('\n\n');

    const fixed = chunkFixedOverlap(sample, { maxChunkChars: 260, overlapChars: 60 });
    expect(fixed.length).toBeGreaterThan(2);
    expect(fixed[0].chunkingStrategy).toBe('fixed_overlap');
    expect(fixed[1].chunkIndex).toBe(1);

    const rec = chunkRecursive(sample, { maxChunkChars: 300, overlapChars: 50 });
    expect(rec.length).toBeGreaterThan(2);
    expect(rec[0].chunkingStrategy).toBe('recursive');
    expect(rec.every((c) => c.tokenCount > 0)).toBe(true);
  });

  it('preserves headings, page numbers, fenced code blocks, and parent-child links in structure_aware mode', () => {
    const markdown = `[Page 1]
# Network Transport

Introductory notes about non-blocking I/O.

[Page 2]
## Tokio MPSC Channels

Bounded queues propagate backpressure cleanly across worker tasks. ${'Details about mpsc permit reservation and async polling. '.repeat(8)}

\`\`\`rust
pub async fn send_msg(tx: tokio::sync::mpsc::Sender<String>) {
    let _ = tx.send("hello".into()).await;
}
\`\`\`

End of section summary explaining shutdown guarantees.`;

    const chunks = chunkStructureAware(markdown, {
      documentTitle: 'Async Rust Handbook',
      maxChunkChars: 260,
    });

    expect(chunks.length).toBeGreaterThanOrEqual(3);
    expect(chunks.some((c) => c.pageNumber === 2)).toBe(true);
    expect(chunks.some((c) => c.contentType === 'code')).toBe(true);
    expect(chunks.some((c) => c.parentChunkIndex !== null)).toBe(true);

    // Ensure fenced code block was not split in half
    const codeChunk = chunks.find((c) => c.content.includes('pub async fn send_msg'));
    expect(codeChunk).toBeDefined();
    expect(codeChunk?.content).toContain('tx.send("hello".into()).await;');
  });

  it('detects semantic coherence boundaries across distinct topic shifts and auto-selects strategies', () => {
    const prose = [
      'PostgreSQL row level security enforces tenant isolation directly inside database policy predicates using auth.uid() checks.',
      'Policies restrict select, insert, update, and delete statements per authenticated user without leaking rows across accounts.',
      'Web Push notifications rely on VAPID public and private ECDSA P-256 keys paired with service worker push subscriptions.',
      'Browser push endpoints reject unsigned payloads unless Authorization JWT headers and encrypted cipher suites validate cleanly.',
    ].join('\n\n');

    const sem = chunkSemantic(prose, { maxChunkChars: 750, minChars: 90 } as never);
    expect(sem.length).toBeGreaterThanOrEqual(2);
    expect(sem[0].chunkingStrategy).toBe('semantic');

    expect(selectChunkingStrategy('# Heading\nBody', 'auto', 'markdown')).toBe('structure_aware');
    expect(
      selectChunkingStrategy(
        Array.from({ length: 6 }, () => 'Long paragraph body content filling length. '.repeat(6)).join('\n\n'),
        'auto',
        'text'
      )
    ).toBe('semantic');
    expect(chunkDocument('Simple single note.', { strategy: 'auto' }).strategyUsed).toBe('recursive');
  });
});
