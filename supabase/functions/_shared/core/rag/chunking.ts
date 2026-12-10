// supabase/functions/_shared/core/rag/chunking.ts
// Four configurable document chunking strategies preserving hierarchy, section headers, page numbers, and overlap.

import { estimateTextTokens } from '../tokenEstimator.ts';
import type { ChunkingMode, ChunkingStrategy, DocumentSourceType } from '../types.ts';

export type ChunkContentType = 'prose' | 'heading_section' | 'code' | 'list' | 'table' | 'faq';

export interface DocumentChunkDraft {
  chunkIndex: number;
  parentChunkIndex: number | null;
  sectionTitle: string;
  pageNumber: number | null;
  contentType: ChunkContentType;
  chunkingStrategy: ChunkingStrategy;
  content: string;
  tokenCount: number;
  metadata: Record<string, unknown>;
}

export interface ChunkingOptions {
  strategy?: ChunkingMode;
  sourceType?: DocumentSourceType;
  documentTitle?: string;
  maxChunkChars?: number;
  overlapChars?: number;
  minChunkChars?: number;
  semanticThreshold?: number;
}

const DEFAULT_MAX_CHARS = 900;
const DEFAULT_OVERLAP_CHARS = 140;
const DEFAULT_MIN_CHARS = 180;

function detectContentType(text: string, hasHeading = false): ChunkContentType {
  const t = text.trim();
  if (/^```[\s\S]*```$/m.test(t) || /^(?:export |import |function |class |def |fn |SELECT )/m.test(t)) {
    return 'code';
  }
  if (/^\|.+\|\s*\n\|[-:|\s]+\|/m.test(t)) return 'table';
  if (/^(?:[-*+]|\d+\.)\s+/m.test(t) && t.split('\n').length >= 2) return 'list';
  if (/^(?:Q:|Question:|### .*\?)/im.test(t)) return 'faq';
  if (hasHeading) return 'heading_section';
  return 'prose';
}

function finalizeDrafts(
  rawChunks: Array<{
    content: string;
    sectionTitle?: string;
    pageNumber?: number | null;
    parentChunkIndex?: number | null;
    contentType?: ChunkContentType;
    extraMeta?: Record<string, unknown>;
  }>,
  strategy: ChunkingStrategy,
  documentTitle = ''
): DocumentChunkDraft[] {
  return rawChunks
    .map((item) => ({
      ...item,
      content: String(item.content || '').trim(),
    }))
    .filter((item) => item.content.length > 0)
    .map((item, idx) => ({
      chunkIndex: idx,
      parentChunkIndex: item.parentChunkIndex ?? null,
      sectionTitle: String(item.sectionTitle || documentTitle || '').trim().slice(0, 140),
      pageNumber: item.pageNumber ?? null,
      contentType: item.contentType || detectContentType(item.content, Boolean(item.sectionTitle)),
      chunkingStrategy: strategy,
      content: item.content,
      tokenCount: estimateTextTokens(item.content),
      metadata: {
        charCount: item.content.length,
        ...item.extraMeta,
      },
    }));
}

/**
 * Strategy 1: Fixed-size window with word-boundary snap & configurable character overlap.
 */
export function chunkFixedOverlap(text: string, options: ChunkingOptions = {}): DocumentChunkDraft[] {
  const clean = String(text || '').trim();
  if (!clean) return [];

  const maxChars = Math.max(200, options.maxChunkChars ?? DEFAULT_MAX_CHARS);
  const overlap = Math.min(Math.floor(maxChars * 0.4), Math.max(0, options.overlapChars ?? DEFAULT_OVERLAP_CHARS));
  const out: Array<{ content: string }> = [];

  let start = 0;
  while (start < clean.length) {
    let end = Math.min(clean.length, start + maxChars);
    if (end < clean.length) {
      const spaceIdx = clean.lastIndexOf(' ', end);
      if (spaceIdx > start + Math.floor(maxChars * 0.5)) {
        end = spaceIdx;
      }
    }
    out.push({ content: clean.slice(start, end) });
    if (end >= clean.length) break;
    start = Math.max(start + 1, end - overlap);
  }

  return finalizeDrafts(out, 'fixed_overlap', options.documentTitle);
}

/**
 * Strategy 2: Recursive character splitting across semantic separators with overlap.
 */
export function chunkRecursive(text: string, options: ChunkingOptions = {}): DocumentChunkDraft[] {
  const clean = String(text || '').trim();
  if (!clean) return [];

  const maxChars = Math.max(200, options.maxChunkChars ?? DEFAULT_MAX_CHARS);
  const overlap = Math.min(Math.floor(maxChars * 0.35), Math.max(0, options.overlapChars ?? 120));
  const separators = ['\n## ', '\n### ', '\n\n', '\n', '. ', ' '];

  const splitRecursive = (segment: string, sepIdx: number): string[] => {
    const trimmed = segment.trim();
    if (!trimmed) return [];
    if (trimmed.length <= maxChars || sepIdx >= separators.length) {
      if (trimmed.length <= maxChars) return [trimmed];
      return chunkFixedOverlap(trimmed, { maxChunkChars: maxChars, overlapChars: overlap }).map(
        (c) => c.content
      );
    }

    const sep = separators[sepIdx];
    const parts = trimmed.split(sep).map((p, i) => (i > 0 && sep.startsWith('\n#') ? `${sep.trimStart()}${p}` : p));
    if (parts.length <= 1) {
      return splitRecursive(trimmed, sepIdx + 1);
    }

    const merged: string[] = [];
    let current = '';
    for (const part of parts) {
      const candidate = current ? `${current}${sep.startsWith('\n#') ? '\n\n' : sep}${part}` : part;
      if (candidate.length <= maxChars) {
        current = candidate;
      } else {
        if (current) merged.push(current);
        if (part.length > maxChars) {
          merged.push(...splitRecursive(part, sepIdx + 1));
          current = '';
        } else {
          current = part;
        }
      }
    }
    if (current) merged.push(current);
    return merged;
  };

  const segments = splitRecursive(clean, 0);
  const withOverlap = segments.map((seg, i) => {
    if (i === 0 || overlap <= 0) return { content: seg };
    const prevTail = segments[i - 1].slice(-overlap).trimStart();
    if (seg.length + prevTail.length + 1 <= Math.round(maxChars * 1.15) && !seg.startsWith('#')) {
      return { content: `${prevTail}\n${seg}` };
    }
    return { content: seg };
  });

  return finalizeDrafts(withOverlap, 'recursive', options.documentTitle);
}

/**
 * Strategy 3: Structure-aware chunking preserving headings, fenced code blocks, page numbers,
 * and hierarchical parent-child chunk links.
 */
export function chunkStructureAware(
  text: string,
  options: ChunkingOptions = {}
): DocumentChunkDraft[] {
  const clean = String(text || '').trim();
  if (!clean) return [];

  const maxChars = Math.max(240, options.maxChunkChars ?? DEFAULT_MAX_CHARS);
  const lines = clean.split('\n');

  interface SectionBlock {
    sectionTitle: string;
    pageNumber: number | null;
    body: string;
  }

  const blocks: SectionBlock[] = [];
  let currentHeading = options.documentTitle || 'Overview';
  let currentPage: number | null = null;
  let bufferLines: string[] = [];
  let inFence = false;

  const flushBlock = () => {
    const body = bufferLines.join('\n').trim();
    if (body) {
      blocks.push({
        sectionTitle: currentHeading,
        pageNumber: currentPage,
        body,
      });
    }
    bufferLines = [];
  };

  for (const line of lines) {
    if (line.trim().startsWith('```')) {
      inFence = !inFence;
      bufferLines.push(line);
      continue;
    }

    if (!inFence) {
      const pageMatch =
        line.match(/^\s*(?:\f|\[?Page\s+(\d+)\]?|---\s*Page\s+(\d+)\s*---)\s*$/i) ||
        (line.includes('\f') ? line.match(/Page\s+(\d+)/i) : null);
      if (line.includes('\f') || pageMatch) {
        flushBlock();
        const parsedPage = Number(pageMatch?.[1] || pageMatch?.[2]);
        currentPage = Number.isFinite(parsedPage) && parsedPage > 0
          ? parsedPage
          : (currentPage ?? 0) + 1;
        continue;
      }

      const headingMatch = line.match(/^#{1,4}\s+(.+)$/);
      if (headingMatch) {
        flushBlock();
        currentHeading = headingMatch[1].trim().slice(0, 120);
        bufferLines.push(line);
        continue;
      }
    }

    bufferLines.push(line);
  }
  flushBlock();

  if (blocks.length === 0) {
    return chunkRecursive(clean, options);
  }

  const rawChunks: Array<{
    content: string;
    sectionTitle: string;
    pageNumber: number | null;
    parentChunkIndex: number | null;
    contentType: ChunkContentType;
    extraMeta: Record<string, unknown>;
  }> = [];

  for (const block of blocks) {
    if (block.body.length <= maxChars) {
      rawChunks.push({
        content: block.body,
        sectionTitle: block.sectionTitle,
        pageNumber: block.pageNumber,
        parentChunkIndex: null,
        contentType: detectContentType(block.body, true),
        extraMeta: { hierarchyRole: 'standalone_section' },
      });
      continue;
    }

    // Create a compact parent summary/anchor chunk, then split oversized body preserving code fences
    const parentIdx = rawChunks.length;
    const summaryExcerpt = `${block.sectionTitle}\n${block.body.slice(0, Math.min(360, maxChars)).trim()}`;
    rawChunks.push({
      content: summaryExcerpt,
      sectionTitle: block.sectionTitle,
      pageNumber: block.pageNumber,
      parentChunkIndex: null,
      contentType: 'heading_section',
      extraMeta: { hierarchyRole: 'parent' },
    });

    // Split keeping code fences intact where possible
    const subParts: string[] = [];
    const fenceSegments = block.body.split(/(```[\s\S]*?```)/g).filter((s) => s.trim().length > 0);
    for (const seg of fenceSegments) {
      if (seg.trim().startsWith('```') && seg.length <= maxChars * 1.4) {
        subParts.push(seg.trim());
      } else {
        const subChunks = chunkRecursive(seg, {
          maxChunkChars: maxChars,
          overlapChars: 80,
          documentTitle: block.sectionTitle,
        });
        subParts.push(...subChunks.map((c) => c.content));
      }
    }

    for (const sub of subParts) {
      rawChunks.push({
        content: sub,
        sectionTitle: block.sectionTitle,
        pageNumber: block.pageNumber,
        parentChunkIndex: parentIdx,
        contentType: detectContentType(sub, false),
        extraMeta: { hierarchyRole: 'child' },
      });
    }
  }

  return finalizeDrafts(rawChunks, 'structure_aware', options.documentTitle);
}

function tfVector(text: string): Map<string, number> {
  const vec = new Map<string, number>();
  const words = text
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3);
  for (const w of words) {
    vec.set(w, (vec.get(w) || 0) + 1);
  }
  return vec;
}

function tfCosine(a: Map<string, number>, b: Map<string, number>): number {
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (const [k, va] of a.entries()) {
    normA += va * va;
    const vb = b.get(k);
    if (vb) dot += va * vb;
  }
  for (const vb of b.values()) {
    normB += vb * vb;
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

/**
 * Strategy 4: Semantic coherence boundary chunking using adjacent paragraph/sentence TF shift detection.
 */
export function chunkSemantic(text: string, options: ChunkingOptions = {}): DocumentChunkDraft[] {
  const clean = String(text || '').trim();
  if (!clean) return [];

  const maxChars = Math.max(240, options.maxChunkChars ?? DEFAULT_MAX_CHARS);
  const minChars = Math.max(80, options.minChunkChars ?? DEFAULT_MIN_CHARS);
  const threshold = options.semanticThreshold ?? 0.16;

  // Segment into paragraphs first; subdivide very large paragraphs into sentences
  const rawUnits: string[] = [];
  for (const para of clean.split(/\n{2,}/)) {
    const p = para.trim();
    if (!p) continue;
    if (p.length <= Math.floor(maxChars * 0.7)) {
      rawUnits.push(p);
    } else {
      const sentences = p.split(/(?<=[.!?])\s+/).filter(Boolean);
      rawUnits.push(...(sentences.length > 0 ? sentences : [p]));
    }
  }

  if (rawUnits.length === 0) return [];

  const chunks: Array<{ content: string; extraMeta: Record<string, unknown> }> = [];
  let buffer: string[] = [rawUnits[0]];
  let currentChars = rawUnits[0].length;
  let prevVec = tfVector(rawUnits[0]);

  for (let i = 1; i < rawUnits.length; i += 1) {
    const unit = rawUnits[i];
    const nextVec = tfVector(unit);
    const similarity = tfCosine(prevVec, nextVec);
    const exceedsMax = currentChars + unit.length + 2 > maxChars;
    const topicShift = currentChars >= minChars && similarity < threshold;

    if (exceedsMax || topicShift) {
      chunks.push({
        content: buffer.join('\n\n'),
        extraMeta: { splitReason: exceedsMax ? 'budget' : 'semantic_shift', boundarySim: Number(similarity.toFixed(3)) },
      });
      buffer = [unit];
      currentChars = unit.length;
    } else {
      buffer.push(unit);
      currentChars += unit.length + 2;
    }
    prevVec = nextVec;
  }

  if (buffer.length > 0) {
    chunks.push({
      content: buffer.join('\n\n'),
      extraMeta: { splitReason: 'end_of_doc' },
    });
  }

  return finalizeDrafts(chunks, 'semantic', options.documentTitle);
}

export function selectChunkingStrategy(
  text: string,
  requested: ChunkingMode = 'auto',
  sourceType: DocumentSourceType = 'text'
): ChunkingStrategy {
  if (requested && requested !== 'auto') {
    return requested;
  }

  const hasMarkdownHeadings = /^#{1,4}\s+.+/m.test(text);
  const hasCodeFence = /```[\s\S]*?```/.test(text);
  const hasPageMarkers = /\f|^\s*\[?Page\s+\d+\]?/im.test(text);

  if (
    sourceType === 'markdown' ||
    sourceType === 'code' ||
    hasMarkdownHeadings ||
    hasCodeFence ||
    hasPageMarkers
  ) {
    return 'structure_aware';
  }

  const paragraphs = text.split(/\n{2,}/).filter((p) => p.trim().length > 0);
  if (paragraphs.length >= 4 && text.length >= 1200 && sourceType !== 'csv' && sourceType !== 'json') {
    return 'semantic';
  }

  return 'recursive';
}

export function chunkDocument(text: string, options: ChunkingOptions = {}): {
  strategyUsed: ChunkingStrategy;
  chunks: DocumentChunkDraft[];
} {
  const strategy = selectChunkingStrategy(text, options.strategy || 'auto', options.sourceType || 'text');

  let chunks: DocumentChunkDraft[];
  switch (strategy) {
    case 'fixed_overlap':
      chunks = chunkFixedOverlap(text, options);
      break;
    case 'structure_aware':
      chunks = chunkStructureAware(text, options);
      break;
    case 'semantic':
      chunks = chunkSemantic(text, options);
      break;
    case 'recursive':
    default:
      chunks = chunkRecursive(text, options);
      break;
  }

  return { strategyUsed: strategy, chunks };
}
