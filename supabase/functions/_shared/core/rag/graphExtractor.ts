// supabase/functions/_shared/core/rag/graphExtractor.ts
// Deterministic technical entity & relationship extractor with optional Lite LLM JSON parser.

import type { GraphEntityType, GraphRelationType } from '../types.ts';
import type { DocumentChunkDraft } from './chunking.ts';

export interface ExtractedEntityDraft {
  name: string;
  normalizedName: string;
  entityType: GraphEntityType;
  description: string;
  mentionCount: number;
  chunkSalience: Array<{ chunkIndex: number; salience: number }>;
}

export interface ExtractedRelationDraft {
  sourceNormalizedName: string;
  sourceName: string;
  targetNormalizedName: string;
  targetName: string;
  relationType: GraphRelationType;
  weight: number;
  evidenceExcerpt: string;
  chunkIndex: number;
}

export interface ExtractedDocumentGraph {
  entities: ExtractedEntityDraft[];
  relationships: ExtractedRelationDraft[];
}

const STOP_ENTITY_NAMES = new Set([
  'overview',
  'introduction',
  'conclusion',
  'summary',
  'example',
  'examples',
  'notes',
  'section',
  'page',
  'step',
  'steps',
  'guide',
  'true',
  'false',
  'null',
  'undefined',
  'string',
  'number',
  'boolean',
  'object',
  'array',
  'return',
  'async',
  'await',
  'const',
  'export',
  'import',
  'function',
  'the',
  'this',
  'that',
  'these',
  'those',
]);

const TECH_TERMS =
  /\b(postgres(?:ql)?(?:\s*\d+)?|pgvector|supabase|react|vite|vitest|typescript|javascript|rust|tokio|golang|go|python|deno|node(?:\.js)?|gemini(?:\s+[a-z0-9.-]+)?|hnsw|ivfflat|bm25|tsvector|rls|jwt|oauth|cors|sse|mcp|rag|graphrag|redis|docker|kubernetes|graphql|sql|rest)\b/i;

export function normalizeEntityName(name: string): string {
  return String(name || '')
    .replace(/[`'"()[\]{}]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function classifyEntityType(name: string, fromCodeOrSymbol = false): GraphEntityType {
  if (fromCodeOrSymbol || /::|_|[a-z][A-Z]/.test(name)) return 'component';
  if (TECH_TERMS.test(name)) return 'technology';
  if (/\b(pattern|architecture|fusion|routing|chunking|indexing|traversal|backpressure)\b/i.test(name)) {
    return 'pattern';
  }
  if (/\b(latency|rate|limit|quota|score|token|recall|mrr|ndcg|percent|threshold)\b/i.test(name)) {
    return 'metric';
  }
  if (/\b(pipeline|workflow|ingestion|verification|rebalance|authentication)\b/i.test(name)) {
    return 'workflow';
  }
  return 'concept';
}

function cleanEntitySurface(raw: string): string {
  return String(raw || '')
    .replace(/^[`"'#\s*-]+|[`"',.:;!?\s]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractCandidateEntitiesFromText(
  text: string,
  sectionTitle = ''
): Array<{ name: string; normalizedName: string; entityType: GraphEntityType; salience: number }> {
  const candidates = new Map<
    string,
    { name: string; normalizedName: string; entityType: GraphEntityType; salience: number }
  >();

  const register = (rawName: string, salience: number, fromCode = false) => {
    const clean = cleanEntitySurface(rawName);
    if (clean.length < 3 || clean.length > 64) return;
    if (/^\d+$/.test(clean)) return;
    const norm = normalizeEntityName(clean);
    if (norm.length < 3 || STOP_ENTITY_NAMES.has(norm)) return;

    const prev = candidates.get(norm);
    if (!prev) {
      candidates.set(norm, {
        name: clean,
        normalizedName: norm,
        entityType: classifyEntityType(clean, fromCode),
        salience,
      });
    } else if (salience > prev.salience) {
      prev.salience = Math.min(2.0, prev.salience + salience * 0.25);
    }
  };

  // 1. Section heading concepts (high salience anchor)
  if (sectionTitle) {
    for (const part of sectionTitle.split(/\s*[&|,/:]+\s*/)) {
      register(part, 1.4, false);
    }
  }

  // 2. Inline code symbols & scoped identifiers (`tokio::sync::mpsc`, `hybrid_search_chunks`)
  for (const m of text.matchAll(/`([^`\n]{3,60})`/g)) {
    const sym = String(m[1] || '').split('(')[0].trim();
    if (!sym.includes(' ') || /^[a-z0-9_.:-]+$/i.test(sym)) {
      register(sym, 1.35, true);
    }
  }

  // 3. Explicit technical multi-word Capitalized/Acronym concepts (e.g., "Row Level Security", "JWT Session", "429 Quota Exhaustion")
  for (const m of text.matchAll(
    /\b(?:[A-Z0-9][A-Za-z0-9_.-]{1,24}(?:\s+(?:of|for|and|&)?\s*[A-Z0-9][A-Za-z0-9_.-]{1,24}){0,3})\b/g
  )) {
    const phrase = String(m[0] || '').trim();
    const words = phrase.split(/\s+/);
    // Avoid sentence-initial single common words unless acronym or PascalCase or multi-word
    const isAllCapsOrAcronym = /^[A-Z0-9_-]{2,}$/.test(phrase);
    const isCamelOrSnake = /[a-z][A-Z]|_|::/.test(phrase);
    if (words.length >= 2 || isAllCapsOrAcronym || isCamelOrSnake || TECH_TERMS.test(phrase)) {
      register(phrase, words.length >= 2 ? 1.2 : 1.05, isCamelOrSnake);
    }
  }

  // 4. Known domain stack / pattern keywords
  for (const m of text.matchAll(new RegExp(TECH_TERMS.source, 'gi'))) {
    register(m[0], 1.15, false);
  }

  return Array.from(candidates.values())
    .sort((a, b) => b.salience - a.salience)
    .slice(0, 14);
}

const SYNTACTIC_PATTERNS: Array<{ re: RegExp; relation: GraphRelationType; weight: number }> = [
  { re: /\b(?:depends?\s+on|requires?|relies?\s+on|built\s+on)\b/i, relation: 'DEPENDS_ON', weight: 1.35 },
  { re: /\b(?:enforces?|validates?|guards?|checks?|verifies?)\b/i, relation: 'ENFORCES', weight: 1.3 },
  { re: /\b(?:prevents?|mitigates?|avoids?|blocks?|stops?|protects?\s+against)\b/i, relation: 'MITIGATES', weight: 1.3 },
  { re: /\b(?:implements?|defines?|provides?|creates?)\b/i, relation: 'IMPLEMENTS', weight: 1.25 },
  { re: /\b(?:uses?|utilizes?|leverages?|calls?|invokes?|stores?\s+in)\b/i, relation: 'USES', weight: 1.2 },
  { re: /\b(?:connects?\s+to|links?\s+to|feeds?\s+into|triggers?|produces?|routes?\s+to|->)\b/i, relation: 'CONNECTS_TO', weight: 1.2 },
  { re: /\b(?:part\s+of|belongs?\s+to|inside|stored\s+within|stored\s+in)\b/i, relation: 'PART_OF', weight: 1.15 },
];

function findMatchedEntitiesInSentence(
  sentence: string,
  chunkEntities: Array<{ name: string; normalizedName: string }>
): Array<{ name: string; normalizedName: string; pos: number }> {
  const lower = sentence.toLowerCase();
  const raw: Array<{ name: string; normalizedName: string; pos: number; end: number }> = [];
  for (const ent of chunkEntities) {
    const pos = lower.indexOf(ent.normalizedName);
    if (pos >= 0) {
      raw.push({
        name: ent.name,
        normalizedName: ent.normalizedName,
        pos,
        end: pos + ent.normalizedName.length,
      });
    }
  }
  // Prefer longest entity spans so shorter substrings (e.g. "JWT" inside "JWT Session") do not emit spurious edges
  raw.sort((a, b) => b.normalizedName.length - a.normalizedName.length || a.pos - b.pos);
  const kept: Array<{ name: string; normalizedName: string; pos: number; end: number }> = [];
  for (const cand of raw) {
    const subsumed = kept.some((k) => cand.pos >= k.pos && cand.end <= k.end);
    if (!subsumed) {
      kept.push(cand);
    }
  }
  return kept
    .sort((a, b) => a.pos - b.pos)
    .map(({ name, normalizedName, pos }) => ({ name, normalizedName, pos }));
}

export function extractDocumentGraph(
  documentTitle: string,
  chunks: DocumentChunkDraft[]
): ExtractedDocumentGraph {
  const entityMap = new Map<string, ExtractedEntityDraft>();
  const relationMap = new Map<string, ExtractedRelationDraft>();

  const upsertEntity = (
    name: string,
    normalizedName: string,
    entityType: GraphEntityType,
    chunkIndex: number,
    salience: number,
    excerpt = ''
  ) => {
    const existing = entityMap.get(normalizedName);
    if (!existing) {
      entityMap.set(normalizedName, {
        name,
        normalizedName,
        entityType,
        description: excerpt.slice(0, 180),
        mentionCount: 1,
        chunkSalience: [{ chunkIndex, salience }],
      });
      return;
    }
    existing.mentionCount += 1;
    const prevChunk = existing.chunkSalience.find((c) => c.chunkIndex === chunkIndex);
    if (prevChunk) {
      prevChunk.salience = Math.max(prevChunk.salience, salience);
    } else {
      existing.chunkSalience.push({ chunkIndex, salience });
    }
  };

  const upsertRelation = (edge: ExtractedRelationDraft) => {
    if (edge.sourceNormalizedName === edge.targetNormalizedName) return;
    const key = `${edge.sourceNormalizedName}|${edge.relationType}|${edge.targetNormalizedName}`;
    const existing = relationMap.get(key);
    if (!existing) {
      relationMap.set(key, edge);
    } else {
      existing.weight = Math.min(3.0, Number((existing.weight + 0.35).toFixed(2)));
    }
  };

  // Register document title as root entity when substantive
  const docNorm = normalizeEntityName(documentTitle);
  const docAnchorName = cleanEntitySurface(documentTitle);

  for (const chunk of chunks) {
    const chunkEntities = extractCandidateEntitiesFromText(chunk.content, chunk.sectionTitle);
    for (const ent of chunkEntities) {
      upsertEntity(
        ent.name,
        ent.normalizedName,
        ent.entityType,
        chunk.chunkIndex,
        ent.salience,
        chunk.content.slice(0, 160)
      );
    }

    // Link prominent chunk concepts to section title if section differs cleanly
    const secClean = cleanEntitySurface(chunk.sectionTitle || '');
    const secNorm = normalizeEntityName(secClean);
    if (secNorm.length >= 3 && secNorm !== docNorm && !STOP_ENTITY_NAMES.has(secNorm)) {
      upsertEntity(secClean, secNorm, classifyEntityType(secClean), chunk.chunkIndex, 1.35);
      for (const topEnt of chunkEntities.slice(0, 3)) {
        if (topEnt.normalizedName !== secNorm) {
          upsertRelation({
            sourceNormalizedName: topEnt.normalizedName,
            sourceName: topEnt.name,
            targetNormalizedName: secNorm,
            targetName: secClean,
            relationType: 'PART_OF',
            weight: 0.9,
            evidenceExcerpt: `${documentTitle} § ${secClean}`,
            chunkIndex: chunk.chunkIndex,
          });
        }
      }
    } else if (docNorm.length >= 3 && !STOP_ENTITY_NAMES.has(docNorm) && chunkEntities.length > 0) {
      upsertEntity(docAnchorName, docNorm, 'concept', chunk.chunkIndex, 0.9);
    }

    // Extract sentence-level typed syntactic edges (directed subject -> predicate -> object)
    const sentences = chunk.content
      .split(/(?<=[.!?])\s+|\r?\n+/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 12);

    for (const sentence of sentences) {
      const inSent = findMatchedEntitiesInSentence(sentence, chunkEntities);
      if (inSent.length < 2) continue;

      let matchedPattern: { relation: GraphRelationType; weight: number } | null = null;
      for (const pat of SYNTACTIC_PATTERNS) {
        if (pat.re.test(sentence)) {
          matchedPattern = { relation: pat.relation, weight: pat.weight };
          break;
        }
      }

      if (matchedPattern) {
        // Connect consecutive entity pairs within sentence preserving directional order
        for (let i = 0; i < inSent.length - 1; i += 1) {
          upsertRelation({
            sourceNormalizedName: inSent[i].normalizedName,
            sourceName: inSent[i].name,
            targetNormalizedName: inSent[i + 1].normalizedName,
            targetName: inSent[i + 1].name,
            relationType: matchedPattern.relation,
            weight: matchedPattern.weight,
            evidenceExcerpt: sentence.slice(0, 180),
            chunkIndex: chunk.chunkIndex,
          });
        }
      } else {
        // Bounded co-occurrence within same sentence (allows bridging when no explicit verb pattern exists)
        upsertRelation({
          sourceNormalizedName: inSent[0].normalizedName,
          sourceName: inSent[0].name,
          targetNormalizedName: inSent[1].normalizedName,
          targetName: inSent[1].name,
          relationType: 'CO_OCCURS',
          weight: 0.75,
          evidenceExcerpt: sentence.slice(0, 180),
          chunkIndex: chunk.chunkIndex,
        });
      }
    }
  }

  return {
    entities: Array.from(entityMap.values()).slice(0, 60),
    relationships: Array.from(relationMap.values()).slice(0, 120),
  };
}

export function buildLlmGraphExtractionPrompt(documentTitle: string, excerpt: string): {
  systemInstruction: string;
  prompt: string;
} {
  return {
    systemInstruction:
      'Extract key technical entities and directed relationships from the text as JSON only. Never invent unsupported facts.',
    prompt: `Document: "${documentTitle}"
Text:
${excerpt.slice(0, 3500)}

JSON schema:
{"entities":[{"name":"string","type":"concept|technology|pattern|component|workflow|metric","description":"brief"}], "relationships":[{"source":"string","target":"string","relation":"USES|DEPENDS_ON|IMPLEMENTS|ENFORCES|CONNECTS_TO|PART_OF|MITIGATES|RELATES_TO","evidence":"brief clause"}]}`,
  };
}

export function mergeLlmGraphEnrichment(
  base: ExtractedDocumentGraph,
  rawJsonText: string,
  defaultChunkIndex = 0
): ExtractedDocumentGraph {
  try {
    const parsed = JSON.parse(rawJsonText);
    const entities = [...base.entities];
    const relationships = [...base.relationships];
    const normSet = new Set(entities.map((e) => e.normalizedName));
    const relSet = new Set(
      relationships.map((r) => `${r.sourceNormalizedName}|${r.relationType}|${r.targetNormalizedName}`)
    );

    if (Array.isArray(parsed?.entities)) {
      for (const item of parsed.entities.slice(0, 20)) {
        const name = cleanEntitySurface(item?.name || '');
        const norm = normalizeEntityName(name);
        if (norm.length < 3 || STOP_ENTITY_NAMES.has(norm) || normSet.has(norm)) continue;
        normSet.add(norm);
        entities.push({
          name,
          normalizedName: norm,
          entityType: classifyEntityType(name),
          description: String(item?.description || '').slice(0, 180),
          mentionCount: 1,
          chunkSalience: [{ chunkIndex: defaultChunkIndex, salience: 1.25 }],
        });
      }
    }

    if (Array.isArray(parsed?.relationships)) {
      const validRels = new Set<string>([
        'USES',
        'DEPENDS_ON',
        'IMPLEMENTS',
        'ENFORCES',
        'CONNECTS_TO',
        'PART_OF',
        'MITIGATES',
        'RELATES_TO',
      ]);
      for (const rel of parsed.relationships.slice(0, 30)) {
        const sName = cleanEntitySurface(rel?.source || '');
        const tName = cleanEntitySurface(rel?.target || '');
        const sNorm = normalizeEntityName(sName);
        const tNorm = normalizeEntityName(tName);
        if (!sNorm || !tNorm || sNorm === tNorm || !normSet.has(sNorm) || !normSet.has(tNorm)) {
          continue;
        }
        const rawRel = String(rel?.relation || 'RELATES_TO').toUpperCase();
        const relationType = (validRels.has(rawRel) ? rawRel : 'RELATES_TO') as GraphRelationType;
        const key = `${sNorm}|${relationType}|${tNorm}`;
        if (relSet.has(key)) continue;
        relSet.add(key);
        relationships.push({
          sourceNormalizedName: sNorm,
          sourceName: sName,
          targetNormalizedName: tNorm,
          targetName: tName,
          relationType,
          weight: 1.4,
          evidenceExcerpt: String(rel?.evidence || '').slice(0, 180),
          chunkIndex: defaultChunkIndex,
        });
      }
    }

    return { entities, relationships };
  } catch {
    return base;
  }
}
