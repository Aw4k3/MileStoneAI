// supabase/functions/_shared/core/rag/graphRetriever.ts
// Multi-hop knowledge graph seed matching, bidirectional traversal, and graph-to-chunk bridge scoring.

import type {
  GraphEntity,
  GraphPathTrace,
  GraphRelationship,
  RetrievedChunk,
} from '../types.ts';
import { normalizeEntityName } from './graphExtractor.ts';
import { extractQueryKeywords } from './reranker.ts';

export interface InMemoryGraphMention {
  entityId: string;
  chunkId: string;
  salience?: number;
}

export interface GraphTraversalOutput {
  seedEntities: GraphEntity[];
  entitiesMatched: string[];
  graphPaths: GraphPathTrace[];
  chunks: RetrievedChunk[];
}

export function extractSeedTermsFromQuery(query: string): string[] {
  const clean = String(query || '').trim();
  if (!clean) return [];

  const terms = new Set<string>();

  // Backticked / quoted tokens first
  for (const m of clean.matchAll(/[`"]([^`"\n]{2,50})[`"]/g)) {
    const norm = normalizeEntityName(m[1] || '');
    if (norm.length >= 2) terms.add(norm);
  }

  // Capitalized multi-word phrases & technical identifiers
  for (const m of clean.matchAll(
    /\b(?:[A-Z0-9][A-Za-z0-9_.-]{1,24}(?:\s+[A-Z0-9][A-Za-z0-9_.-]{1,24}){0,2})\b/g
  )) {
    const norm = normalizeEntityName(m[0] || '');
    if (norm.length >= 3) terms.add(norm);
  }

  // Meaningful keywords + consecutive bigrams
  const kw = extractQueryKeywords(clean);
  for (const w of kw) {
    terms.add(w);
  }
  for (let i = 0; i < kw.length - 1; i += 1) {
    terms.add(`${kw[i]} ${kw[i + 1]}`);
  }

  return Array.from(terms).slice(0, 16);
}

export function findSeedEntities(query: string, entities: GraphEntity[], maxSeeds = 8): GraphEntity[] {
  const queryNorm = normalizeEntityName(query);
  const seedTerms = extractSeedTermsFromQuery(query);
  if (entities.length === 0 || (!queryNorm && seedTerms.length === 0)) return [];

  const scored = entities
    .map((ent) => {
      const eNorm = ent.normalizedName || normalizeEntityName(ent.name);
      if (!eNorm) return { ent, score: 0 };

      let matchScore = 0;
      if (queryNorm.includes(eNorm) && eNorm.length >= 3) {
        matchScore = Math.max(matchScore, eNorm.includes(' ') ? 1.0 : 0.85);
      }
      for (const term of seedTerms) {
        if (eNorm === term) {
          matchScore = Math.max(matchScore, 0.98);
        } else if (term.length >= 3 && (eNorm.includes(term) || term.includes(eNorm))) {
          matchScore = Math.max(matchScore, 0.65);
        }
      }
      return { ent, score: matchScore };
    })
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score || (b.ent.mentionCount || 0) - (a.ent.mentionCount || 0));

  return scored.slice(0, maxSeeds).map((s) => s.ent);
}

/**
 * Bidirectional bounded BFS graph walk matching Postgres traverse_knowledge_graph() semantics.
 */
export function traverseGraphInMemory(
  query: string,
  params: {
    entities: GraphEntity[];
    relationships: GraphRelationship[];
    mentions: InMemoryGraphMention[];
    chunksById: Map<string, RetrievedChunk>;
    maxHops?: number;
    maxChunks?: number;
  }
): GraphTraversalOutput {
  const maxHops = Math.max(1, Math.min(3, params.maxHops ?? 2));
  const maxChunks = Math.max(1, Math.min(20, params.maxChunks ?? 8));

  const seedEntities = findSeedEntities(query, params.entities);
  if (seedEntities.length === 0) {
    return {
      seedEntities: [],
      entitiesMatched: [],
      graphPaths: [],
      chunks: [],
    };
  }

  const entityById = new Map<string, GraphEntity>();
  for (const e of params.entities) {
    entityById.set(e.id, e);
  }

  // Build bidirectional adjacency list
  const adj = new Map<string, GraphRelationship[]>();
  for (const rel of params.relationships) {
    if (!adj.has(rel.sourceEntityId)) adj.set(rel.sourceEntityId, []);
    if (!adj.has(rel.targetEntityId)) adj.set(rel.targetEntityId, []);
    adj.get(rel.sourceEntityId)!.push(rel);
    adj.get(rel.targetEntityId)!.push(rel);
  }

  interface WalkState {
    entityId: string;
    hopDepth: number;
    visited: Set<string>;
    pathText: string;
    pathScore: number;
  }

  const queue: WalkState[] = seedEntities.map((seed) => ({
    entityId: seed.id,
    hopDepth: 0,
    visited: new Set([seed.id]),
    pathText: seed.name,
    pathScore: 1.0,
  }));

  const bestWalkByEntity = new Map<
    string,
    { entityName: string; hopDepth: number; pathText: string; pathScore: number }
  >();

  for (const s of seedEntities) {
    bestWalkByEntity.set(s.id, {
      entityName: s.name,
      hopDepth: 0,
      pathText: s.name,
      pathScore: 1.0,
    });
  }

  while (queue.length > 0) {
    const curr = queue.shift()!;
    if (curr.hopDepth >= maxHops) continue;

    const edges = adj.get(curr.entityId) || [];
    for (const edge of edges) {
      const isOutgoing = edge.sourceEntityId === curr.entityId;
      const nextId = isOutgoing ? edge.targetEntityId : edge.sourceEntityId;
      if (curr.visited.has(nextId)) continue;

      const nextEnt = entityById.get(nextId);
      if (!nextEnt) continue;

      const nextHop = curr.hopDepth + 1;
      const edgeWeight = Math.max(0.25, Math.min(2.0, Number(edge.weight) || 1.0));
      const nextScore = Number((curr.pathScore * edgeWeight * 0.72).toFixed(4));
      const arrow = isOutgoing ? ` -[${edge.relationType}]-> ` : ` <-[${edge.relationType}]- `;
      const nextPath = `${curr.pathText}${arrow}${nextEnt.name}`;

      const prevBest = bestWalkByEntity.get(nextId);
      if (!prevBest || nextScore > prevBest.pathScore) {
        bestWalkByEntity.set(nextId, {
          entityName: nextEnt.name,
          hopDepth: nextHop,
          pathText: nextPath,
          pathScore: nextScore,
        });
      }

      const nextVisited = new Set(curr.visited);
      nextVisited.add(nextId);
      queue.push({
        entityId: nextId,
        hopDepth: nextHop,
        visited: nextVisited,
        pathText: nextPath,
        pathScore: nextScore,
      });
    }
  }

  // Score chunks connected via reached entities & collect non-trivial multi-hop reasoning chains
  const chunkScoreMap = new Map<string, { chunk: RetrievedChunk; score: number; hopDepth: number; pathSummary: string }>();
  const pathTraces: GraphPathTrace[] = [];

  for (const walk of bestWalkByEntity.values()) {
    if (walk.hopDepth > 0) {
      pathTraces.push({
        entityName: walk.entityName,
        hopDepth: walk.hopDepth,
        pathSummary: walk.pathText,
        graphScore: walk.pathScore,
      });
    }
  }
  pathTraces.sort((a, b) => b.graphScore - a.graphScore || a.hopDepth - b.hopDepth);

  for (const mention of params.mentions) {
    const walk = bestWalkByEntity.get(mention.entityId);
    if (!walk) continue;
    const baseChunk = params.chunksById.get(mention.chunkId);
    if (!baseChunk) continue;

    const salience = Math.max(0.3, Math.min(2.0, Number(mention.salience) || 1.0));
    const combinedScore = Number((walk.pathScore * salience).toFixed(4));
    const prev = chunkScoreMap.get(mention.chunkId);
    if (!prev || combinedScore > prev.score) {
      chunkScoreMap.set(mention.chunkId, {
        chunk: baseChunk,
        score: combinedScore,
        hopDepth: walk.hopDepth,
        pathSummary: walk.pathText,
      });
    }
  }

  const rankedChunks = Array.from(chunkScoreMap.values())
    .sort((a, b) => b.score - a.score || a.hopDepth - b.hopDepth)
    .slice(0, maxChunks)
    .map((entry) => ({
      ...entry.chunk,
      strategy: 'graph' as const,
      score: Math.max(entry.chunk.score || 0, Math.min(1, entry.score)),
      metadata: {
        ...entry.chunk.metadata,
        graphHopDepth: entry.hopDepth,
        graphPath: entry.pathSummary,
      },
    }));

  return {
    seedEntities,
    entitiesMatched: seedEntities.map((e) => e.name),
    graphPaths: pathTraces.slice(0, 6),
    chunks: rankedChunks,
  };
}
