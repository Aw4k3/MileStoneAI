// supabase/functions/_shared/services/ragService.ts
// Document ingestion pipeline, version/duplicate tracking, and Adaptive Hybrid Retriever (pgvector + FTS + MMR).

import type { StructuredLogger } from '../core/errors.ts';
import { AppError } from '../core/errors.ts';
import { DEFAULT_EMBEDDING_MODEL } from '../core/models.ts';
import { chunkDocument, type DocumentChunkDraft } from '../core/rag/chunking.ts';
import {
  extractDocumentMetadata,
  inferSourceType,
  normalizeDocumentText,
  sha256Hex,
} from '../core/rag/ingestion.ts';
import {
  buildLlmQueryRewritePrompt,
  classifyRetrievalIntent,
} from '../core/rag/queryRouter.ts';
import {
  assembleGroundedContext,
  cosineSimilarity,
  evaluateRetrievalQuality,
  rerankAndFilterChunks,
  scoreChunkLexical,
} from '../core/rag/reranker.ts';
import type {
  ChunkingMode,
  CitationReference,
  LLMProvider,
  RetrievalQuery,
  RetrievalResult,
  RetrievalStrategy,
  RetrievedChunk,
  Retriever,
} from '../core/types.ts';
import { clampInt, parsePlainObject, requireNonEmptyString } from '../core/validation.ts';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type DbClientLike = { from: (table: string) => any; rpc?: (fn: string, params?: any) => any; storage?: any };

export interface RagServiceDeps {
  db: DbClientLike;
  userId: string;
  provider?: LLMProvider;
  logger?: StructuredLogger;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function resolveOptionalUuid(val: unknown): string | null {
  const s = String(val || '').trim();
  return UUID_RE.test(s) ? s : null;
}

function normalizeVectorLiteral(emb: number[] | null | undefined): string | null {
  if (!Array.isArray(emb) || emb.length === 0) return null;
  return `[${emb.join(',')}]`;
}

function parseVectorColumn(raw: unknown): number[] | null {
  if (Array.isArray(raw)) {
    const nums = raw.map(Number).filter(Number.isFinite);
    return nums.length > 0 ? nums : null;
  }
  if (typeof raw === 'string' && raw.startsWith('[') && raw.endsWith(']')) {
    const nums = raw
      .slice(1, -1)
      .split(',')
      .map((x) => Number(x.trim()))
      .filter(Number.isFinite);
    return nums.length > 0 ? nums : null;
  }
  return null;
}

async function generateChunkEmbeddings(
  provider: LLMProvider | undefined,
  documentTitle: string,
  chunks: DocumentChunkDraft[],
  logger?: StructuredLogger
): Promise<{ vectors: Array<number[] | null>; embeddedCount: number }> {
  const empty = chunks.map(() => null);
  if (!provider || chunks.length === 0) {
    return { vectors: empty, embeddedCount: 0 };
  }

  const texts = chunks.map((c) =>
    `${documentTitle}${c.sectionTitle ? ` — ${c.sectionTitle}` : ''}\n${c.content}`
  );

  try {
    if (typeof provider.embedBatch === 'function') {
      const batchRes = await provider.embedBatch(
        texts.map((text) => ({
          text,
          model: DEFAULT_EMBEDDING_MODEL,
          outputDimensionality: 768,
          taskType: 'RETRIEVAL_DOCUMENT' as const,
        }))
      );
      const vectors = batchRes.map((r) => (Array.isArray(r?.values) && r.values.length > 0 ? r.values : null));
      return {
        vectors,
        embeddedCount: vectors.filter(Boolean).length,
      };
    }

    if (typeof provider.embed === 'function') {
      const vectors: Array<number[] | null> = [];
      for (const text of texts) {
        const res = await provider.embed({
          text,
          model: DEFAULT_EMBEDDING_MODEL,
          outputDimensionality: 768,
          taskType: 'RETRIEVAL_DOCUMENT',
        });
        vectors.push(Array.isArray(res?.values) ? res.values : null);
      }
      return {
        vectors,
        embeddedCount: vectors.filter(Boolean).length,
      };
    }
  } catch (err) {
    // Graceful degradation: preserve document and allow lexical FTS search cleanly if embeddings quota hits 429/error
    logger?.warn('rag_embedding_fallback_lexical_only', {
      reason: err instanceof Error ? err.message : String(err),
      chunkCount: chunks.length,
    });
  }

  return { vectors: empty, embeddedCount: 0 };
}

export async function ingestDocumentWorkflow(deps: RagServiceDeps, rawPayload: unknown) {
  const payload = parsePlainObject(rawPayload);
  const title = requireNonEmptyString(payload.title, 'document title', 200);
  const rawContent = requireNonEmptyString(payload.content, 'document content', 200_000);
  const roadmapId = resolveOptionalUuid(payload.roadmapId ?? payload.roadmap_id);
  const mimeType = String(payload.mimeType || payload.mime_type || 'text/plain').slice(0, 120);
  const sourceUri = String(payload.sourceUri || payload.source_uri || '').slice(0, 500);
  const sourceType = inferSourceType(title, mimeType, typeof payload.sourceType === 'string' ? payload.sourceType : undefined);
  const requestedStrategy = String(payload.chunkingStrategy || payload.chunking_strategy || 'auto') as ChunkingMode;

  const normalizedText = normalizeDocumentText(rawContent, sourceType);
  if (!normalizedText) {
    throw new AppError({
      code: 'VALIDATION_ERROR',
      message: 'Document content is empty after normalization.',
      status: 400,
    });
  }

  const contentHash = await sha256Hex(normalizedText);
  const docMeta = extractDocumentMetadata(normalizedText, title, sourceType);

  // 1. Duplicate check by SHA-256 content hash
  const { data: existingDup } = await deps.db
    .from('knowledge_documents')
    .select('*')
    .eq('user_id', deps.userId)
    .eq('content_hash', contentHash)
    .eq('status', 'ready')
    .maybeSingle();

  if (existingDup) {
    return {
      deduplicated: true,
      document: existingDup,
      strategy_used: existingDup.chunking_strategy,
      chunk_count: existingDup.chunk_count,
      embedded_chunk_count: existingDup.embedded_chunk_count,
    };
  }

  // 2. Version tracking across same user + title updates
  const { data: priorVersions } = await deps.db
    .from('knowledge_documents')
    .select('version')
    .eq('user_id', deps.userId)
    .eq('title', title)
    .order('version', { ascending: false })
    .limit(1);

  const prevVersion =
    Array.isArray(priorVersions) && priorVersions.length > 0
      ? Number(priorVersions[0]?.version) || 0
      : 0;
  const nextVersion = prevVersion + 1;

  // 3. Insert pending/processing document record
  const { data: insertedDoc, error: insertDocErr } = await deps.db
    .from('knowledge_documents')
    .insert({
      user_id: deps.userId,
      roadmap_id: roadmapId,
      title,
      source_type: sourceType,
      source_uri: sourceUri,
      mime_type: mimeType,
      content_hash: contentHash,
      version: nextVersion,
      chunking_strategy: requestedStrategy,
      status: 'processing',
      status_message: 'Chunking and indexing document',
      raw_char_count: normalizedText.length,
      chunk_count: 0,
      embedded_chunk_count: 0,
      metadata: docMeta,
    })
    .select('*')
    .single();

  if (insertDocErr || !insertedDoc) {
    throw new AppError({
      code: 'INTERNAL_ERROR',
      message: `Failed to register document: ${insertDocErr?.message || 'Unknown error'}`,
    });
  }

  try {
    // 4. Optional best-effort raw backup in private Supabase Storage bucket
    if (deps.db.storage && typeof deps.db.storage.from === 'function') {
      try {
        const storagePath = `${deps.userId}/${insertedDoc.id}/v${nextVersion}.txt`;
        await deps.db.storage.from('knowledge-files').upload(storagePath, normalizedText, {
          contentType: 'text/plain; charset=utf-8',
          upsert: true,
        });
      } catch {
        // Non-fatal: storage backup is optional
      }
    }

    // 5. Split document using chosen/auto chunking strategy
    const chunked = chunkDocument(normalizedText, {
      strategy: requestedStrategy,
      sourceType,
      documentTitle: title,
      maxChunkChars: clampInt(payload.maxChunkChars, 250, 2000, 900),
      overlapChars: clampInt(payload.overlapChars, 0, 400, 140),
    });

    // 6. Generate 768-dim Matryoshka embeddings via gemini-embedding-001 (with graceful lexical fallback)
    const { vectors, embeddedCount } = await generateChunkEmbeddings(
      deps.provider,
      title,
      chunked.chunks,
      deps.logger
    );

    // 7. Insert chunk records
    const chunkRows = chunked.chunks.map((chunk, idx) => ({
      document_id: insertedDoc.id,
      user_id: deps.userId,
      roadmap_id: roadmapId,
      chunk_index: chunk.chunkIndex,
      parent_chunk_index: chunk.parentChunkIndex,
      section_title: chunk.sectionTitle,
      page_number: chunk.pageNumber,
      content_type: chunk.contentType,
      chunking_strategy: chunk.chunkingStrategy,
      content: chunk.content,
      token_count: chunk.tokenCount,
      metadata: chunk.metadata,
      embedding: normalizeVectorLiteral(vectors[idx]),
    }));

    const { error: chunkInsertErr } = await deps.db.from('knowledge_chunks').insert(chunkRows);
    if (chunkInsertErr) {
      throw new Error(`Chunk indexing failed: ${chunkInsertErr.message}`);
    }

    const statusMsg =
      embeddedCount === chunked.chunks.length
        ? 'Indexed (hybrid vector + lexical)'
        : embeddedCount > 0
        ? `Partially embedded (${embeddedCount}/${chunked.chunks.length} vectors + lexical)`
        : 'Indexed (lexical FTS only; embedding unavailable or skipped)';

    const { data: readyDoc } = await deps.db
      .from('knowledge_documents')
      .update({
        status: 'ready',
        status_message: statusMsg,
        chunking_strategy: chunked.strategyUsed,
        chunk_count: chunked.chunks.length,
        embedded_chunk_count: embeddedCount,
      })
      .eq('id', insertedDoc.id)
      .eq('user_id', deps.userId)
      .select('*')
      .single();

    return {
      deduplicated: false,
      document: readyDoc || {
        ...insertedDoc,
        status: 'ready',
        status_message: statusMsg,
        chunking_strategy: chunked.strategyUsed,
        chunk_count: chunked.chunks.length,
        embedded_chunk_count: embeddedCount,
      },
      strategy_used: chunked.strategyUsed,
      chunk_count: chunked.chunks.length,
      embedded_chunk_count: embeddedCount,
    };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    await deps.db
      .from('knowledge_documents')
      .update({ status: 'failed', status_message: errMsg.slice(0, 300) })
      .eq('id', insertedDoc.id)
      .eq('user_id', deps.userId);
    throw err;
  }
}

export async function listDocumentsWorkflow(deps: RagServiceDeps, rawPayload: unknown) {
  const payload = parsePlainObject(rawPayload);
  const roadmapId = resolveOptionalUuid(payload.roadmapId ?? payload.roadmap_id);

  let query = deps.db
    .from('knowledge_documents')
    .select('*')
    .eq('user_id', deps.userId)
    .order('created_at', { ascending: false })
    .limit(100);

  if (roadmapId) {
    query = query.or(`roadmap_id.eq.${roadmapId},roadmap_id.is.null`);
  }

  const { data, error } = await query;
  if (error) {
    throw new AppError({
      code: 'INTERNAL_ERROR',
      message: `Failed to list knowledge documents: ${error.message}`,
    });
  }

  return { documents: Array.isArray(data) ? data : [] };
}

export async function getDocumentDetailWorkflow(deps: RagServiceDeps, rawPayload: unknown) {
  const payload = parsePlainObject(rawPayload);
  const documentId = requireNonEmptyString(payload.documentId ?? payload.document_id, 'documentId', 80);

  const { data: doc, error: docErr } = await deps.db
    .from('knowledge_documents')
    .select('*')
    .eq('id', documentId)
    .eq('user_id', deps.userId)
    .maybeSingle();

  if (docErr || !doc) {
    throw new AppError({
      code: 'VALIDATION_ERROR',
      status: 404,
      message: 'Document not found or access denied.',
    });
  }

  const { data: chunks } = await deps.db
    .from('knowledge_chunks')
    .select('id, document_id, chunk_index, parent_chunk_index, section_title, page_number, content_type, chunking_strategy, content, token_count, metadata, created_at')
    .eq('document_id', documentId)
    .eq('user_id', deps.userId)
    .order('chunk_index', { ascending: true });

  return {
    document: doc,
    chunks: Array.isArray(chunks) ? chunks : [],
  };
}

export async function deleteDocumentWorkflow(deps: RagServiceDeps, rawPayload: unknown) {
  const payload = parsePlainObject(rawPayload);
  const documentId = requireNonEmptyString(payload.documentId ?? payload.document_id, 'documentId', 80);

  const { error } = await deps.db
    .from('knowledge_documents')
    .delete()
    .eq('id', documentId)
    .eq('user_id', deps.userId);

  if (error) {
    throw new AppError({
      code: 'INTERNAL_ERROR',
      message: `Failed to delete document: ${error.message}`,
    });
  }

  if (deps.db.storage && typeof deps.db.storage.from === 'function') {
    try {
      const bucket = deps.db.storage.from('knowledge-files');
      if (typeof bucket.list === 'function' && typeof bucket.remove === 'function') {
        const { data: files } = await bucket.list(`${deps.userId}/${documentId}`);
        if (Array.isArray(files) && files.length > 0) {
          await bucket.remove(
            files.map((f: { name: string }) => `${deps.userId}/${documentId}/${f.name}`)
          );
        }
      }
    } catch {
      // Non-fatal storage cleanup
    }
  }

  return { deleted: true, documentId };
}

interface RawSearchCandidate {
  chunk_id: string;
  document_id: string;
  document_title: string;
  source_type?: string;
  chunk_index?: number;
  parent_chunk_index?: number | null;
  section_title?: string;
  page_number?: number | null;
  content_type?: string;
  chunking_strategy?: string;
  content: string;
  metadata?: Record<string, unknown>;
  lexical_score?: number;
  vector_score?: number;
  hybrid_score?: number;
}

export class AdaptiveRetriever implements Retriever {
  private readonly db: DbClientLike;
  private readonly provider?: LLMProvider;
  private readonly logger?: StructuredLogger;
  private readonly activeMilestone?: string;
  private readonly blueprintTitle?: string;
  private readonly enableLlmQueryRewrite: boolean;

  constructor(options: {
    db: DbClientLike;
    provider?: LLMProvider;
    logger?: StructuredLogger;
    activeMilestone?: string;
    blueprintTitle?: string;
    enableLlmQueryRewrite?: boolean;
  }) {
    this.db = options.db;
    this.provider = options.provider;
    this.logger = options.logger;
    this.activeMilestone = options.activeMilestone;
    this.blueprintTitle = options.blueprintTitle;
    this.enableLlmQueryRewrite = options.enableLlmQueryRewrite === true;
  }

  private async embedQuerySafe(queryText: string): Promise<number[] | null> {
    if (!this.provider || typeof this.provider.embed !== 'function') return null;
    try {
      const res = await this.provider.embed({
        text: queryText,
        model: DEFAULT_EMBEDDING_MODEL,
        outputDimensionality: 768,
        taskType: 'RETRIEVAL_QUERY',
      });
      return Array.isArray(res?.values) && res.values.length > 0 ? res.values : null;
    } catch (err) {
      this.logger?.warn('rag_query_embed_fallback', {
        reason: err instanceof Error ? err.message : String(err),
      });
      return null;
    }
  }

  private async searchBackend(params: {
    userId: string;
    queryText: string;
    queryEmbedding: number[] | null;
    roadmapId?: string;
    matchCount: number;
    mode: RetrievalStrategy;
  }): Promise<RetrievedChunk[]> {
    const dbMode = params.mode === 'dense_vector' ? 'dense_vector' : params.mode === 'lexical' ? 'lexical' : 'hybrid';

    if (typeof this.db.rpc === 'function') {
      const { data, error } = await this.db.rpc('hybrid_search_chunks', {
        p_user_id: params.userId,
        p_query: params.queryText,
        p_query_embedding: normalizeVectorLiteral(params.queryEmbedding),
        p_roadmap_id: resolveOptionalUuid(params.roadmapId),
        p_match_count: params.matchCount,
        p_mode: dbMode,
      });

      if (!error && Array.isArray(data)) {
        return (data as RawSearchCandidate[]).map((r) => {
          const lex = Number(r.lexical_score) || 0;
          const vec = Number(r.vector_score) || 0;
          const base =
            dbMode === 'lexical' ? lex : dbMode === 'dense_vector' ? vec : Number(r.hybrid_score) || Math.max(lex, vec);
          return {
            chunkId: String(r.chunk_id),
            documentId: String(r.document_id),
            documentTitle: String(r.document_title || 'Document'),
            content: String(r.content || ''),
            score: base,
            lexicalScore: lex,
            vectorScore: vec,
            strategy: params.mode,
            sectionTitle: r.section_title || '',
            pageNumber: r.page_number ?? null,
            chunkIndex: r.chunk_index,
            parentChunkIndex: r.parent_chunk_index ?? null,
            contentType: r.content_type || 'prose',
            metadata: r.metadata || {},
          };
        });
      }
      if (error) {
        this.logger?.warn('rag_rpc_fallback_to_table_scan', { reason: error.message });
      }
    }

    // In-process fallback (used in offline tests or before migration RPC is deployed)
    const { data: rows } = await this.db
      .from('knowledge_chunks')
      .select('id, document_id, roadmap_id, chunk_index, parent_chunk_index, section_title, page_number, content_type, content, metadata, embedding, knowledge_documents(title, status)')
      .eq('user_id', params.userId)
      .limit(250);

    if (!Array.isArray(rows) || rows.length === 0) return [];

    const candidates: RetrievedChunk[] = [];
    for (const row of rows as Array<Record<string, unknown>>) {
      const docObj = (row.knowledge_documents || {}) as Record<string, unknown>;
      if (docObj.status && docObj.status !== 'ready') continue;
      const rowRm = resolveOptionalUuid(row.roadmap_id);
      if (params.roadmapId && rowRm && rowRm !== params.roadmapId) continue;

      const content = String(row.content || '');
      const sectionTitle = String(row.section_title || '');
      const lex = scoreChunkLexical(params.queryText, content, sectionTitle);
      const chunkVec = parseVectorColumn(row.embedding);
      const vec =
        params.queryEmbedding && chunkVec ? cosineSimilarity(params.queryEmbedding, chunkVec) : 0;

      const score =
        dbMode === 'lexical'
          ? lex
          : dbMode === 'dense_vector'
          ? vec > 0
            ? vec
            : lex * 0.5
          : lex * 0.5 + vec * 0.5;

      if (score <= 0) continue;

      candidates.push({
        chunkId: String(row.id),
        documentId: String(row.document_id),
        documentTitle: String(docObj.title || row.document_title || 'Document'),
        content,
        score,
        lexicalScore: lex,
        vectorScore: vec,
        strategy: params.mode,
        sectionTitle,
        pageNumber: typeof row.page_number === 'number' ? row.page_number : null,
        chunkIndex: typeof row.chunk_index === 'number' ? row.chunk_index : undefined,
        parentChunkIndex: typeof row.parent_chunk_index === 'number' ? row.parent_chunk_index : null,
        contentType: String(row.content_type || 'prose'),
        metadata: (row.metadata as Record<string, unknown>) || {},
      });
    }

    return candidates.sort((a, b) => b.score - a.score).slice(0, params.matchCount);
  }

  private async logRetrievalEvent(params: {
    userId: string;
    roadmapId?: string;
    queryText: string;
    queryIntent: string;
    strategyUsed: RetrievalStrategy;
    fallbackTriggered: boolean;
    candidateCount: number;
    returnedCount: number;
    topScore: number;
    confidence: number;
    insufficientEvidence: boolean;
    latencyMs: number;
    citations: CitationReference[];
  }) {
    try {
      await this.db.from('retrieval_events').insert({
        user_id: params.userId,
        roadmap_id: resolveOptionalUuid(params.roadmapId),
        query_text: params.queryText.slice(0, 600),
        query_intent: params.queryIntent,
        strategy_used: params.strategyUsed,
        fallback_triggered: params.fallbackTriggered,
        candidate_count: params.candidateCount,
        returned_count: params.returnedCount,
        top_score: params.topScore,
        confidence: params.confidence,
        insufficient_evidence: params.insufficientEvidence,
        latency_ms: params.latencyMs,
        citations: params.citations,
      });
    } catch {
      // Non-fatal observability write
    }
  }

  async retrieve(query: RetrievalQuery): Promise<RetrievalResult> {
    const startedAt = Date.now();
    const cleanQuery = String(query.query || '').trim();
    const roadmapId = resolveOptionalUuid(query.roadmapId) || undefined;

    const decision = classifyRetrievalIntent(cleanQuery, {
      explicitStrategy: query.strategyHint,
      activeMilestone: this.activeMilestone,
      blueprintTitle: this.blueprintTitle,
      topK: query.topK ?? 5,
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
        expandedQueries: [],
        graphHint: false,
        latencyMs: Date.now() - startedAt,
      };
    }

    let strategyUsed: RetrievalStrategy = decision.recommendedStrategy;
    const requestedTopK = Math.max(1, Math.min(12, decision.dynamicTopK));
    const candidateLimit = Math.min(36, requestedTopK * 3);

    const needsVector = strategyUsed === 'dense_vector' || strategyUsed === 'hybrid';
    let queryEmbedding = needsVector ? await this.embedQuerySafe(cleanQuery) : null;
    if (strategyUsed === 'dense_vector' && !queryEmbedding) {
      strategyUsed = 'lexical';
    }

    let rawCandidates = await this.searchBackend({
      userId: query.userId,
      queryText: cleanQuery,
      queryEmbedding,
      roadmapId,
      matchCount: candidateLimit,
      mode: strategyUsed,
    });

    let reranked = rerankAndFilterChunks(cleanQuery, rawCandidates, {
      topK: requestedTopK,
      strategy: strategyUsed,
    });

    let assessment = evaluateRetrievalQuality(cleanQuery, reranked, {
      queryIntent: decision.queryIntent,
      minConfidence: query.minConfidence ?? 0.34,
    });

    let fallbackTriggered = false;
    const expandedUsed = [...decision.expandedQueries];

    // Confidence-aware fallback: widen strategy to hybrid multi-query + optional workspace scope when initial pass is weak
    if (assessment.insufficientEvidence || reranked.length === 0) {
      fallbackTriggered = true;
      strategyUsed = 'hybrid';

      if (!queryEmbedding) {
        queryEmbedding = await this.embedQuerySafe(cleanQuery);
      }

      // Optional LLM query rewrite when deterministic variants aren't distinct & provider exists
      if (this.enableLlmQueryRewrite && this.provider && expandedUsed.length < 2) {
        try {
          const rw = buildLlmQueryRewritePrompt(cleanQuery, {
            activeMilestone: this.activeMilestone,
            blueprintTitle: this.blueprintTitle,
          });
          const rwRes = await this.provider.generate({
            task: 'query_classification',
            prompt: rw.prompt,
            systemInstruction: rw.systemInstruction,
            expectJson: true,
            routingMode: 'eco',
            maxOutputTokens: 120,
            timeoutMs: 4000,
          });
          const parsedRw = JSON.parse(rwRes.text);
          if (Array.isArray(parsedRw?.queries)) {
            for (const q of parsedRw.queries) {
              const str = String(q || '').trim();
              if (str && !expandedUsed.includes(str)) expandedUsed.push(str);
            }
          }
        } catch {
          // Ignore rewrite failures gracefully
        }
      }

      const fallbackPool = new Map<string, RetrievedChunk>();
      for (const existing of rawCandidates) {
        fallbackPool.set(existing.chunkId, existing);
      }

      const queriesToRun = expandedUsed.length > 0 ? expandedUsed : [cleanQuery];
      for (const variant of queriesToRun.slice(0, 3)) {
        const variantEmb =
          variant === cleanQuery ? queryEmbedding : await this.embedQuerySafe(variant);
        const hits = await this.searchBackend({
          userId: query.userId,
          queryText: variant,
          queryEmbedding: variantEmb ?? queryEmbedding,
          // Widen beyond single roadmap if initial scoped pass found nothing
          roadmapId: reranked.length === 0 ? undefined : roadmapId,
          matchCount: candidateLimit,
          mode: 'hybrid',
        });
        for (const hit of hits) {
          const prev = fallbackPool.get(hit.chunkId);
          if (!prev || hit.score > prev.score) {
            fallbackPool.set(hit.chunkId, { ...hit, strategy: 'hybrid' });
          }
        }
      }

      rawCandidates = Array.from(fallbackPool.values());
      reranked = rerankAndFilterChunks(cleanQuery, rawCandidates, {
        topK: requestedTopK,
        strategy: 'hybrid',
      });
      assessment = evaluateRetrievalQuality(cleanQuery, reranked, {
        queryIntent: decision.queryIntent,
        minConfidence: query.minConfidence ?? 0.34,
      });
    }

    const assembled = assembleGroundedContext(reranked, { query: cleanQuery });
    const latencyMs = Date.now() - startedAt;

    await this.logRetrievalEvent({
      userId: query.userId,
      roadmapId,
      queryText: cleanQuery,
      queryIntent: decision.queryIntent,
      strategyUsed,
      fallbackTriggered,
      candidateCount: rawCandidates.length,
      returnedCount: assembled.keptChunks.length,
      topScore: assessment.topScore,
      confidence: assessment.confidence,
      insufficientEvidence: assessment.insufficientEvidence,
      latencyMs,
      citations: assembled.citations,
    });

    return {
      strategyUsed,
      queryIntent: decision.queryIntent,
      chunks: assembled.keptChunks,
      citations: assembled.citations,
      confidence: assessment.confidence,
      insufficientEvidence: assessment.insufficientEvidence,
      fallbackTriggered,
      expandedQueries: expandedUsed,
      clarificationHint: assessment.clarificationHint,
      graphHint: decision.graphHint,
      latencyMs,
    };
  }
}
