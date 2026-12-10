// supabase/functions/_shared/core/rag/ingestion.ts
// Document text normalization, SHA-256 content hashing, and structural metadata extraction.

import type { DocumentSourceType } from '../types.ts';

export interface NormalizedDocumentMetadata {
  headings: string[];
  wordCount: number;
  lineCount: number;
  hasCodeBlocks: boolean;
  pageMarkersDetected: number;
  languageHint?: string;
}

export function inferSourceType(
  titleOrName: string,
  mimeType = '',
  explicit?: string
): DocumentSourceType {
  const validExplicit = new Set<DocumentSourceType>([
    'markdown',
    'text',
    'code',
    'json',
    'csv',
    'url',
    'roadmap_note',
    'upload',
  ]);
  if (explicit && validExplicit.has(explicit as DocumentSourceType)) {
    return explicit as DocumentSourceType;
  }

  const lower = String(titleOrName || '').toLowerCase();
  const mime = String(mimeType || '').toLowerCase();

  if (lower.endsWith('.md') || lower.endsWith('.mdx') || mime.includes('markdown')) {
    return 'markdown';
  }
  if (lower.endsWith('.json') || mime.includes('json')) {
    return 'json';
  }
  if (lower.endsWith('.csv') || mime.includes('csv')) {
    return 'csv';
  }
  if (/\.(ts|tsx|js|jsx|py|rs|go|java|cpp|c|sql|sh)$/.test(lower)) {
    return 'code';
  }
  return 'text';
}

function normalizeJsonText(raw: string): string {
  try {
    const parsed = JSON.parse(raw);
    const lines: string[] = [];
    const walk = (node: unknown, path: string) => {
      if (lines.length >= 800) return;
      if (node === null || node === undefined) return;
      if (typeof node === 'string' || typeof node === 'number' || typeof node === 'boolean') {
        lines.push(`${path || 'value'}: ${String(node)}`);
        return;
      }
      if (Array.isArray(node)) {
        node.forEach((item, idx) => walk(item, `${path}[${idx}]`));
        return;
      }
      if (typeof node === 'object') {
        for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
          walk(v, path ? `${path}.${k}` : k);
        }
      }
    };
    walk(parsed, '');
    return lines.length > 0 ? lines.join('\n') : JSON.stringify(parsed, null, 2);
  } catch {
    return raw;
  }
}

function normalizeCsvText(raw: string): string {
  const rows = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (rows.length === 0) return '';
  if (rows.length === 1) return rows[0];

  const headers = rows[0].split(',').map((h) => h.trim().replace(/^"|"$/g, ''));
  const formatted: string[] = [];
  for (let i = 1; i < rows.length; i += 1) {
    const cols = rows[i].split(',').map((c) => c.trim().replace(/^"|"$/g, ''));
    const pairs = headers
      .map((h, idx) => `${h || `col_${idx + 1}`}: ${cols[idx] ?? ''}`)
      .join(' | ');
    formatted.push(`Row ${i}: ${pairs}`);
  }
  return formatted.join('\n');
}

export function normalizeDocumentText(rawText: string, sourceType: DocumentSourceType = 'text'): string {
  // Strip null bytes & normalize CRLF -> LF cleanly
  const cleaned = String(rawText || '')
    .split('\0')
    .join('')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .trim();

  if (!cleaned) return '';

  let body = cleaned;
  if (sourceType === 'json') {
    body = normalizeJsonText(cleaned);
  } else if (sourceType === 'csv') {
    body = normalizeCsvText(cleaned);
  }

  return body.replace(/[ \t]+\n/g, '\n').replace(/\n{4,}/g, '\n\n\n').trim();
}

export async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(String(input || ''));
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  // Deterministic FNV-1a fallback if subtle crypto is unavailable in a restricted runtime
  let h1 = 0x811c9dc5;
  let h2 = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i += 1) {
    h1 ^= bytes[i];
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= bytes[bytes.length - 1 - i];
    h2 = Math.imul(h2, 0x01000193);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

export function extractDocumentMetadata(
  normalizedText: string,
  title = '',
  sourceType: DocumentSourceType = 'text'
): NormalizedDocumentMetadata {
  const headings: string[] = [];
  const headingMatches = normalizedText.matchAll(/^#{1,4}\s+(.+)$/gm);
  for (const m of headingMatches) {
    const h = String(m[1] || '').trim();
    if (h) headings.push(h.slice(0, 120));
  }

  const pageMatches = normalizedText.match(/(?:\f|^\s*(?:---|===)?\s*\[?Page\s+\d+\]?\s*(?:---|===)?\s*$)/gim);
  const words = normalizedText.split(/\s+/).filter(Boolean);
  const lines = normalizedText.split('\n');
  const hasCodeBlocks = /```[\s\S]*?```/.test(normalizedText) || sourceType === 'code';

  let languageHint: string | undefined;
  const titleExt = String(title || '').split('.').pop()?.toLowerCase();
  if (sourceType === 'code' && titleExt && titleExt.length <= 6) {
    languageHint = titleExt;
  }

  return {
    headings: headings.slice(0, 40),
    wordCount: words.length,
    lineCount: lines.length,
    hasCodeBlocks,
    pageMarkersDetected: pageMatches ? pageMatches.length : 0,
    ...(languageHint ? { languageHint } : {}),
  };
}
