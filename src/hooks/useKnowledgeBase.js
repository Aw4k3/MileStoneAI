// src/hooks/useKnowledgeBase.js
// Knowledge-base management hook with Supabase Edge Function persistence + local offline core fallback.

import { useCallback, useEffect, useState } from 'react';
import { chunkDocument } from '../../supabase/functions/_shared/core/rag/chunking.ts';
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
  if (typeof localStorage === 'undefined') return { documents: [], chunks: [] };
  try {
    const raw = localStorage.getItem(getLocalKbKey(userId));
    const parsed = raw ? JSON.parse(raw) : null;
    if (parsed && Array.isArray(parsed.documents) && Array.isArray(parsed.chunks)) {
      return parsed;
    }
  } catch {
    // Non-fatal
  }
  return { documents: [], chunks: [] };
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
  const [backendMode, setBackendMode] = useState('local');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');

  const refreshDocuments = useCallback(async () => {
    setLoading(true);
    setErrorMessage('');

    if (!isSupabaseConfigured || !user) {
      const local = loadLocalKb(user?.id);
      const filtered = filterRoadmapId
        ? local.documents.filter((d) => !d.roadmap_id || d.roadmap_id === filterRoadmapId)
        : local.documents;
      setDocuments(filtered);
      setBackendMode('local');
      setLoading(false);
      return;
    }

    try {
      const res = await callKnowledgeEdge('list', {
        roadmapId: filterRoadmapId || undefined,
      });
      setDocuments(Array.isArray(res.documents) ? res.documents : []);
      setBackendMode('cloud');
    } catch (err) {
      console.warn('Knowledge-base cloud notice (falling back to local store):', err?.message);
      const local = loadLocalKb(user?.id);
      const filtered = filterRoadmapId
        ? local.documents.filter((d) => !d.roadmap_id || d.roadmap_id === filterRoadmapId)
        : local.documents;
      setDocuments(filtered);
      setBackendMode('local');
    } finally {
      setLoading(false);
    }
  }, [user, filterRoadmapId]);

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

        saveLocalKb(user?.id, {
          documents: [newDoc, ...store.documents],
          chunks: [...newChunks, ...store.chunks],
        });
        await refreshDocuments();
        return {
          deduplicated: false,
          document: newDoc,
          strategy_used: chunked.strategyUsed,
          chunk_count: chunked.chunks.length,
          embedded_chunk_count: 0,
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
        saveLocalKb(user?.id, {
          documents: store.documents.filter((d) => d.id !== documentId),
          chunks: store.chunks.filter((c) => c.document_id !== documentId),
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

      const scored = scopedChunks
        .map((c) => {
          const lex = scoreChunkLexical(query, c.content, c.section_title);
          return {
            chunkId: c.id,
            documentId: c.document_id,
            documentTitle: c.document_title || 'Document',
            content: c.content,
            score: lex,
            lexicalScore: lex,
            vectorScore: 0,
            strategy: 'lexical',
            sectionTitle: c.section_title,
            pageNumber: c.page_number,
            chunkIndex: c.chunk_index,
            parentChunkIndex: c.parent_chunk_index,
            contentType: c.content_type,
            metadata: c.metadata || {},
          };
        })
        .filter((c) => c.score > 0);

      const reranked = rerankAndFilterChunks(query, scored, {
        topK,
        strategy: 'lexical',
      });
      const quality = evaluateRetrievalQuality(query, reranked, {
        queryIntent: decision.queryIntent,
      });
      const assembled = assembleGroundedContext(reranked, { query });

      return {
        strategyUsed: decision.recommendedStrategy === 'dense_vector' ? 'lexical' : decision.recommendedStrategy,
        queryIntent: decision.queryIntent,
        chunks: assembled.keptChunks,
        citations: assembled.citations,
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
