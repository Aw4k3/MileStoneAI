// src/hooks/useKnowledgeBase.js
// Knowledge-base management hook with Supabase Edge Function persistence + local offline core fallback.

import { useCallback, useEffect, useState } from 'react';
import { chunkDocument } from '../../supabase/functions/_shared/core/rag/chunking.ts';
import { extractDocumentGraph } from '../../supabase/functions/_shared/core/rag/graphExtractor.ts';
import { traverseGraphInMemory } from '../../supabase/functions/_shared/core/rag/graphRetriever.ts';
import {
  extractDocumentMetadata,
  inferSourceType,
  normalizeDocumentText,
  sha256Hex,
} from '../../supabase/functions/_shared/core/rag/ingestion.ts';
import { classifyRetrievalIntent } from '../../supabase/functions/_shared/core/rag/queryRouter.ts';
import {
  assembleGroundedContext,
  evaluateRetrievalQuality,
  rerankAndFilterChunks,
  scoreChunkLexical,
} from '../../supabase/functions/_shared/core/rag/reranker.ts';
import { useAuth } from '../contexts/AuthContext';
import { isSupabaseConfigured, supabase, supabaseAnonKey, supabaseUrl } from '../lib/supabase';

function getLocalKbKey(userId) {
  return `milestone_ai_${userId || 'guest'}_kb_v1`;
}

function loadLocalKb(userId) {
  const empty = { documents: [], chunks: [], entities: [], relationships: [], mentions: [] };
  if (typeof localStorage === 'undefined') return empty;
  try {
    const raw = localStorage.getItem(getLocalKbKey(userId));
    const parsed = raw ? JSON.parse(raw) : null;
    if (parsed && Array.isArray(parsed.documents) && Array.isArray(parsed.chunks)) {
      return {
        documents: parsed.documents,
        chunks: parsed.chunks,
        entities: Array.isArray(parsed.entities) ? parsed.entities : [],
        relationships: Array.isArray(parsed.relationships) ? parsed.relationships : [],
        mentions: Array.isArray(parsed.mentions) ? parsed.mentions : [],
      };
    }
  } catch {
    // Non-fatal
  }
  return empty;
}

function saveLocalKb(userId, store) {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(getLocalKbKey(userId), JSON.stringify(store));
  } catch {
    // Non-fatal
  }
}

export function clearLocalKnowledgeBase(userId) {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.removeItem(getLocalKbKey(userId));
  } catch {
    // Non-fatal
  }
}

async function callKnowledgeEdge(action, payload = {}) {
  const { data: sessionData } = await supabase.auth.getSession();
  const token = sessionData?.session?.access_token;
  if (!token) {
    throw new Error('Authentication session unavailable.');
  }

  const res = await fetch(`${supabaseUrl}/functions/v1/knowledge-base`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: supabaseAnonKey,
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ action, payload }),
  });

  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(json?.error || `HTTP ${res.status}`);
  }
  return json;
}

export function useKnowledgeBase(filterRoadmapId = '') {
  const { user } = useAuth();
  const [documents, setDocuments] = useState([]);
  const [graphSummary, setGraphSummary] = useState({
    entityCount: 0,
    relationshipCount: 0,
    entities: [],
    relationships: [],
  });
  const [backendMode, setBackendMode] = useState('local');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');

  const buildLocalGraphSummary = useCallback((store, rmId) => {
    const ents = (store.entities || []).filter((e) => !rmId || !e.roadmapId || e.roadmapId === rmId);
    const entNameMap = new Map((store.entities || []).map((e) => [e.id, e.name]));
    const rels = (store.relationships || [])
      .filter((r) => !rmId || !r.roadmapId || r.roadmapId === rmId)
      .map((r) => ({
        ...r,
        sourceName: r.sourceName || entNameMap.get(r.sourceEntityId) || r.sourceEntityId,
        targetName: r.targetName || entNameMap.get(r.targetEntityId) || r.targetEntityId,
      }));
    return {
      entityCount: ents.length,
      relationshipCount: rels.length,
      entities: [...ents].sort((a, b) => (b.mentionCount || 1) - (a.mentionCount || 1)).slice(0, 40),
      relationships: [...rels].sort((a, b) => (b.weight || 1) - (a.weight || 1)).slice(0, 50),
    };
  }, []);

  const refreshDocuments = useCallback(async () => {
    setLoading(true);
    setErrorMessage('');

    if (!isSupabaseConfigured || !user) {
      const local = loadLocalKb(user?.id);
      const filtered = filterRoadmapId
        ? local.documents.filter((d) => !d.roadmap_id || d.roadmap_id === filterRoadmapId)
        : local.documents;
      setDocuments(filtered);
      setGraphSummary(buildLocalGraphSummary(local, filterRoadmapId));
      setBackendMode('local');
      setLoading(false);
      return;
    }

    try {
      const [listRes, graphRes] = await Promise.all([
        callKnowledgeEdge('list', { roadmapId: filterRoadmapId || undefined }),
        callKnowledgeEdge('graph', { roadmapId: filterRoadmapId || undefined }).catch(() => null),
      ]);
      setDocuments(Array.isArray(listRes.documents) ? listRes.documents : []);
      if (graphRes) {
        setGraphSummary({
          entityCount: graphRes.entityCount || 0,
          relationshipCount: graphRes.relationshipCount || 0,
          entities: Array.isArray(graphRes.entities) ? graphRes.entities : [],
          relationships: Array.isArray(graphRes.relationships) ? graphRes.relationships : [],
        });
      }
      setBackendMode('cloud');
    } catch (err) {
      console.warn('Knowledge-base cloud notice (falling back to local store):', err?.message);
      const local = loadLocalKb(user?.id);
      const filtered = filterRoadmapId
        ? local.documents.filter((d) => !d.roadmap_id || d.roadmap_id === filterRoadmapId)
        : local.documents;
      setDocuments(filtered);
      setGraphSummary(buildLocalGraphSummary(local, filterRoadmapId));
      setBackendMode('local');
    } finally {
      setLoading(false);
    }
  }, [user, filterRoadmapId, buildLocalGraphSummary]);

  useEffect(() => {
    refreshDocuments();
  }, [refreshDocuments]);

  const ingestDocument = useCallback(
    async ({
      title,
      content,
      roadmapId = '',
      chunkingStrategy = 'auto',
      sourceType,
      mimeType = 'text/plain',
    }) => {
      setBusy(true);
      setErrorMessage('');
      try {
        if (isSupabaseConfigured && user && backendMode === 'cloud') {
          try {
            const res = await callKnowledgeEdge('ingest', {
              title,
              content,
              roadmapId: roadmapId || undefined,
              chunkingStrategy,
              sourceType,
              mimeType,
            });
            await refreshDocuments();
            return { ...res, mode: 'cloud' };
          } catch (cloudErr) {
            console.warn('Cloud KB ingest failed, trying local fallback:', cloudErr?.message);
            if (!String(cloudErr?.message || '').includes('Failed to fetch') && !String(cloudErr?.message || '').includes('404')) {
              throw cloudErr;
            }
          }
        }

        // Local deterministic ingestion mirroring server workflow
        const inferred = inferSourceType(title, mimeType, sourceType);
        const normalized = normalizeDocumentText(content, inferred);
        if (!normalized) {
          throw new Error('Document content is empty after normalization.');
        }

        const store = loadLocalKb(user?.id);
        const contentHash = await sha256Hex(normalized);
        const existingDup = store.documents.find((d) => d.content_hash === contentHash);
        if (existingDup) {
          return {
            deduplicated: true,
            document: existingDup,
            strategy_used: existingDup.chunking_strategy,
            chunk_count: existingDup.chunk_count,
            embedded_chunk_count: 0,
            mode: 'local',
          };
        }

        const maxVer = store.documents
          .filter((d) => d.title === title)
          .reduce((mx, d) => Math.max(mx, Number(d.version) || 0), 0);
        const docId = `kb_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
        const meta = extractDocumentMetadata(normalized, title, inferred);
        const chunked = chunkDocument(normalized, {
          strategy: chunkingStrategy,
          sourceType: inferred,
          documentTitle: title,
        });

        const newDoc = {
          id: docId,
          user_id: user?.id || 'guest',
          roadmap_id: roadmapId || null,
          title: title.trim(),
          source_type: inferred,
          mime_type: mimeType,
          content_hash: contentHash,
          version: maxVer + 1,
          chunking_strategy: chunked.strategyUsed,
          status: 'ready',
          status_message: 'Indexed locally (lexical BM25 + MMR)',
          raw_char_count: normalized.length,
          chunk_count: chunked.chunks.length,
          embedded_chunk_count: 0,
          metadata: meta,
          created_at: new Date().toISOString(),
        };

        const newChunks = chunked.chunks.map((c) => ({
          id: `${docId}_c${c.chunkIndex}`,
          document_id: docId,
          document_title: newDoc.title,
          roadmap_id: newDoc.roadmap_id,
          chunk_index: c.chunkIndex,
          parent_chunk_index: c.parentChunkIndex,
          section_title: c.sectionTitle,
          page_number: c.pageNumber,
          content_type: c.contentType,
          chunking_strategy: c.chunkingStrategy,
          content: c.content,
          token_count: c.tokenCount,
          metadata: c.metadata,
        }));

        const docGraph = extractDocumentGraph(newDoc.title, chunked.chunks);
        const entities = [...(store.entities || [])];
        const relationships = [...(store.relationships || [])];
        const mentions = [...(store.mentions || [])];
        const chunkIdByIdx = new Map(newChunks.map((c) => [c.chunk_index, c.id]));
        const entByNorm = new Map(entities.map((e) => [e.normalizedName, e]));

        let entitiesAdded = 0;
        let edgesAdded = 0;
        for (const ent of docGraph.entities) {
          let targetEnt = entByNorm.get(ent.normalizedName);
          if (targetEnt) {
            targetEnt.mentionCount += ent.mentionCount;
          } else {
            targetEnt = {
              id: `ent_${Date.now()}_${entities.length}_${Math.random().toString(36).slice(2, 5)}`,
              name: ent.name,
              normalizedName: ent.normalizedName,
              entityType: ent.entityType,
              mentionCount: ent.mentionCount,
              roadmapId: newDoc.roadmap_id,
            };
            entities.push(targetEnt);
            entByNorm.set(ent.normalizedName, targetEnt);
          }
          entitiesAdded += 1;
          for (const ref of ent.chunkSalience) {
            const cId = chunkIdByIdx.get(ref.chunkIndex);
            if (cId) {
              mentions.push({ entityId: targetEnt.id, documentId: docId, chunkId: cId, salience: ref.salience });
            }
          }
        }

        const relKeySet = new Set(
          relationships.map((r) => `${r.sourceEntityId}|${r.relationType}|${r.targetEntityId}`)
        );
        for (const rel of docGraph.relationships) {
          const src = entByNorm.get(rel.sourceNormalizedName);
          const tgt = entByNorm.get(rel.targetNormalizedName);
          if (!src || !tgt || src.id === tgt.id) continue;
          const rKey = `${src.id}|${rel.relationType}|${tgt.id}`;
          if (relKeySet.has(rKey)) continue;
          relKeySet.add(rKey);
          relationships.push({
            id: `rel_${Date.now()}_${relationships.length}`,
            sourceEntityId: src.id,
            sourceName: src.name,
            targetEntityId: tgt.id,
            targetName: tgt.name,
            relationType: rel.relationType,
            weight: rel.weight,
            evidenceExcerpt: rel.evidenceExcerpt,
            documentId: docId,
            chunkId: chunkIdByIdx.get(rel.chunkIndex) || null,
            roadmapId: newDoc.roadmap_id,
          });
          edgesAdded += 1;
        }

        saveLocalKb(user?.id, {
          documents: [newDoc, ...store.documents],
          chunks: [...newChunks, ...store.chunks],
          entities,
          relationships,
          mentions,
        });
        await refreshDocuments();
        return {
          deduplicated: false,
          document: newDoc,
          strategy_used: chunked.strategyUsed,
          chunk_count: chunked.chunks.length,
          embedded_chunk_count: 0,
          entities_extracted: entitiesAdded,
          relationships_extracted: edgesAdded,
          mode: 'local',
        };
      } catch (err) {
        setErrorMessage(err?.message || 'Unable to ingest document.');
        throw err;
      } finally {
        setBusy(false);
      }
    },
    [user, backendMode, refreshDocuments]
  );

  const inspectDocument = useCallback(
    async (documentId) => {
      if (isSupabaseConfigured && user && backendMode === 'cloud') {
        try {
          return await callKnowledgeEdge('get', { documentId });
        } catch {
          // fallback below
        }
      }
      const store = loadLocalKb(user?.id);
      const doc = store.documents.find((d) => d.id === documentId) || null;
      const chunks = store.chunks
        .filter((c) => c.document_id === documentId)
        .sort((a, b) => a.chunk_index - b.chunk_index);
      return { document: doc, chunks };
    },
    [user, backendMode]
  );

  const removeDocument = useCallback(
    async (documentId) => {
      setBusy(true);
      try {
        if (isSupabaseConfigured && user && backendMode === 'cloud') {
          try {
            await callKnowledgeEdge('delete', { documentId });
            await refreshDocuments();
            return;
          } catch {
            // fallback local
          }
        }
        const store = loadLocalKb(user?.id);
        const remainingDocs = store.documents.filter((d) => d.id !== documentId);
        const remainingChunks = store.chunks.filter((c) => c.document_id !== documentId);
        const remainingMentions = (store.mentions || []).filter((m) => m.documentId !== documentId);
        const remainingRels = (store.relationships || []).filter((r) => r.documentId !== documentId);
        const activeEntityIds = new Set(remainingMentions.map((m) => m.entityId));
        const remainingEntities = (store.entities || []).filter((e) => activeEntityIds.has(e.id));

        saveLocalKb(user?.id, {
          documents: remainingDocs,
          chunks: remainingChunks,
          entities: remainingEntities,
          relationships: remainingRels,
          mentions: remainingMentions,
        });
        await refreshDocuments();
      } finally {
        setBusy(false);
      }
    },
    [user, backendMode, refreshDocuments]
  );

  const searchKnowledge = useCallback(
    async ({ query, roadmapId = '', strategy = 'auto', topK = 5 }) => {
      if (isSupabaseConfigured && user && backendMode === 'cloud') {
        try {
          return await callKnowledgeEdge('search', {
            query,
            roadmapId: roadmapId || undefined,
            strategy,
            topK,
          });
        } catch {
          // fallback below
        }
      }

      const started = performance.now();
      const store = loadLocalKb(user?.id);
      const decision = classifyRetrievalIntent(query, {
        explicitStrategy: strategy !== 'auto' ? strategy : undefined,
        topK,
      });

      if (!decision.needsRetrieval) {
        return {
          strategyUsed: 'direct',
          queryIntent: decision.queryIntent,
          chunks: [],
          citations: [],
          confidence: 1,
          insufficientEvidence: false,
          fallbackTriggered: false,
          latencyMs: Math.round(performance.now() - started),
        };
      }

      const scopedChunks = store.chunks.filter(
        (c) => !roadmapId || !c.roadmap_id || c.roadmap_id === roadmapId
      );

      const candidateMap = new Map();
      for (const c of scopedChunks) {
        const lex = scoreChunkLexical(query, c.content, c.section_title);
        if (lex > 0) {
          candidateMap.set(c.id, {
            chunkId: c.id,
            documentId: c.document_id,
            documentTitle: c.document_title || 'Document',
            content: c.content,
            score: lex,
            lexicalScore: lex,
            vectorScore: 0,
            strategy: decision.recommendedStrategy === 'graph' ? 'graph' : 'lexical',
            sectionTitle: c.section_title,
            pageNumber: c.page_number,
            chunkIndex: c.chunk_index,
            parentChunkIndex: c.parent_chunk_index,
            contentType: c.content_type,
            metadata: c.metadata || {},
          });
        }
      }

      let graphPaths = [];
      let entitiesMatched = [];
      if (decision.recommendedStrategy === 'graph' || decision.graphHint) {
        const chunksById = new Map(
          scopedChunks.map((c) => [
            c.id,
            {
              chunkId: c.id,
              documentId: c.document_id,
              documentTitle: c.document_title || 'Document',
              content: c.content,
              score: 0,
              strategy: 'graph',
              sectionTitle: c.section_title,
              pageNumber: c.page_number,
              chunkIndex: c.chunk_index,
              parentChunkIndex: c.parent_chunk_index,
              contentType: c.content_type,
              metadata: c.metadata || {},
            },
          ])
        );
        const graphOut = traverseGraphInMemory(query, {
          entities: (store.entities || []).filter((e) => !roadmapId || !e.roadmapId || e.roadmapId === roadmapId),
          relationships: store.relationships || [],
          mentions: store.mentions || [],
          chunksById,
          maxHops: 2,
          maxChunks: topK + 2,
        });
        graphPaths = graphOut.graphPaths;
        entitiesMatched = graphOut.entitiesMatched;
        for (const gc of graphOut.chunks) {
          const prev = candidateMap.get(gc.chunkId);
          if (!prev) {
            candidateMap.set(gc.chunkId, gc);
          } else {
            candidateMap.set(gc.chunkId, {
              ...prev,
              score: Math.min(1, Math.max(prev.score, gc.score) + 0.12),
              strategy: 'graph',
              metadata: { ...prev.metadata, ...gc.metadata },
            });
          }
        }
      }

      const reranked = rerankAndFilterChunks(query, Array.from(candidateMap.values()), {
        topK,
        strategy: decision.recommendedStrategy,
      });
      const quality = evaluateRetrievalQuality(query, reranked, {
        queryIntent: decision.queryIntent,
        graphPathCount: graphPaths.length,
      });
      const assembled = assembleGroundedContext(reranked, { query });

      return {
        strategyUsed: decision.recommendedStrategy === 'dense_vector' ? 'lexical' : decision.recommendedStrategy,
        queryIntent: decision.queryIntent,
        chunks: assembled.keptChunks,
        citations: assembled.citations,
        graphPaths,
        entitiesMatched,
        confidence: quality.confidence,
        insufficientEvidence: quality.insufficientEvidence,
        fallbackTriggered: false,
        clarificationHint: quality.clarificationHint,
        contextBlock: assembled.contextBlock,
        latencyMs: Math.round(performance.now() - started),
      };
    },
    [user, backendMode]
  );

  return {
    documents,
    graphSummary,
    backendMode,
    loading,
    busy,
    errorMessage,
    refreshDocuments,
    ingestDocument,
    inspectDocument,
    removeDocument,
    searchKnowledge,
  };
}
