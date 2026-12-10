// supabase/functions/_shared/services/ragService.ts
// Document ingestion pipeline, version/duplicate tracking, and Adaptive Hybrid Retriever (pgvector + FTS + MMR).

import type { StructuredLogger } from '../core/errors.ts';
import { AppError } from '../core/errors.ts';
import { DEFAULT_EMBEDDING_MODEL } from '../core/models.ts';
import { chunkDocument, type DocumentChunkDraft } from '../core/rag/chunking.ts';
import {
  buildLlmGraphExtractionPrompt,
  extractDocumentGraph,
  mergeLlmGraphEnrichment,
} from '../core/rag/graphExtractor.ts';
import {
  extractSeedTermsFromQuery,
  traverseGraphInMemory,
} from '../core/rag/graphRetriever.ts';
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
  GraphEntity,
  GraphPathTrace,
  GraphRelationship,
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

    // 7b. Fetch inserted chunk IDs and index canonical Knowledge Graph entities, relationships & mentions
    let entitiesExtracted = 0;
    let relationshipsExtracted = 0;
    try {
      const { data: persistedChunks } = await deps.db
        .from('knowledge_chunks')
        .select('id, chunk_index')
        .eq('document_id', insertedDoc.id)
        .eq('user_id', deps.userId);

      const chunkIdByIndex = new Map<number, string>();
      if (Array.isArray(persistedChunks)) {
        for (const pc of persistedChunks as Array<Record<string, unknown>>) {
          const idx = Number(pc.chunk_index);
          if (pc.id && Number.isFinite(idx)) {
            chunkIdByIndex.set(idx, String(pc.id));
          }
        }
      }

      if (chunkIdByIndex.size > 0) {
        let docGraph = extractDocumentGraph(title, chunked.chunks);
        if (payload.extractGraphWithLlm === true && deps.provider) {
          try {
            const gPrompt = buildLlmGraphExtractionPrompt(title, normalizedText);
            const gRes = await deps.provider.generate({
              task: 'summarization',
              prompt: gPrompt.prompt,
              systemInstruction: gPrompt.systemInstruction,
              expectJson: true,
              routingMode: 'eco',
              maxOutputTokens: 700,
              timeoutMs: 12000,
            });
            docGraph = mergeLlmGraphEnrichment(docGraph, gRes.text);
          } catch {
            // Deterministic graph already covers entities & edges gracefully
          }
        }

        const { data: existingEntities } = await deps.db
          .from('knowledge_entities')
          .select('id, normalized_name, mention_count')
          .eq('user_id', deps.userId)
          .limit(400);

        const entityIdByNorm = new Map<string, { id: string; mentionCount: number }>();
        if (Array.isArray(existingEntities)) {
          for (const e of existingEntities as Array<Record<string, unknown>>) {
            if (e.id && e.normalized_name) {
              entityIdByNorm.set(String(e.normalized_name), {
                id: String(e.id),
                mentionCount: Number(e.mention_count) || 1,
              });
            }
          }
        }

        const mentionRows: Array<Record<string, unknown>> = [];
        for (const ent of docGraph.entities) {
          const existing = entityIdByNorm.get(ent.normalizedName);
          let entityId = existing?.id;

          if (existing) {
            await deps.db
              .from('knowledge_entities')
              .update({ mention_count: existing.mentionCount + ent.mentionCount })
              .eq('id', existing.id)
              .eq('user_id', deps.userId);
          } else {
            const { data: insertedEnt } = await deps.db
              .from('knowledge_entities')
              .insert({
                user_id: deps.userId,
                roadmap_id: roadmapId,
                name: ent.name,
                normalized_name: ent.normalizedName,
                entity_type: ent.entityType,
                description: ent.description,
                mention_count: ent.mentionCount,
              })
              .select('id')
              .single();

            if (insertedEnt?.id) {
              entityId = String(insertedEnt.id);
              entityIdByNorm.set(ent.normalizedName, {
                id: entityId,
                mentionCount: ent.mentionCount,
              });
            }
          }

          if (entityId) {
            entitiesExtracted += 1;
            for (const ref of ent.chunkSalience) {
              const targetChunkId = chunkIdByIndex.get(ref.chunkIndex);
              if (targetChunkId) {
                mentionRows.push({
                  user_id: deps.userId,
                  entity_id: entityId,
                  document_id: insertedDoc.id,
                  chunk_id: targetChunkId,
                  salience: ref.salience,
                });
              }
            }
          }
        }

        if (mentionRows.length > 0) {
          await deps.db.from('entity_chunk_mentions').insert(mentionRows);
        }

        for (const rel of docGraph.relationships) {
          const src = entityIdByNorm.get(rel.sourceNormalizedName);
          const tgt = entityIdByNorm.get(rel.targetNormalizedName);
          if (!src || !tgt || src.id === tgt.id) continue;

          const { error: relErr } = await deps.db.from('knowledge_relationships').insert({
            user_id: deps.userId,
            roadmap_id: roadmapId,
            source_entity_id: src.id,
            target_entity_id: tgt.id,
            relation_type: rel.relationType,
            weight: rel.weight,
            evidence_excerpt: rel.evidenceExcerpt,
            document_id: insertedDoc.id,
            chunk_id: chunkIdByIndex.get(rel.chunkIndex) || null,
          });
          if (!relErr) {
            relationshipsExtracted += 1;
          }
        }
      }
    } catch (graphErr) {
      deps.logger?.warn('rag_graph_indexing_notice', {
        reason: graphErr instanceof Error ? graphErr.message : String(graphErr),
      });
    }

    const statusMsg =
      embeddedCount === chunked.chunks.length
        ? 'Indexed (hybrid vector + lexical + graph)'
        : embeddedCount > 0
        ? `Partially embedded (${embeddedCount}/${chunked.chunks.length} vectors + lexical + graph)`
        : 'Indexed (lexical FTS + graph; embedding unavailable or skipped)';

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
      entities_extracted: entitiesExtracted,
      relationships_extracted: relationshipsExtracted,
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

export async function getKnowledgeGraphWorkflow(deps: RagServiceDeps, rawPayload: unknown) {
  const payload = parsePlainObject(rawPayload);
  const roadmapId = resolveOptionalUuid(payload.roadmapId ?? payload.roadmap_id);

  const { data: rawEntities } = await deps.db
    .from('knowledge_entities')
    .select('id, name, normalized_name, entity_type, description, mention_count, roadmap_id')
    .eq('user_id', deps.userId)
    .order('mention_count', { ascending: false })
    .limit(120);

  const allEntities = (Array.isArray(rawEntities) ? rawEntities : []) as Array<Record<string, unknown>>;
  const scopedEntities = roadmapId
    ? allEntities.filter((e) => !e.roadmap_id || e.roadmap_id === roadmapId)
    : allEntities;

  const { data: rawEdges } = await deps.db
    .from('knowledge_relationships')
    .select('id, source_entity_id, target_entity_id, relation_type, weight, evidence_excerpt, document_id, roadmap_id')
    .eq('user_id', deps.userId)
    .limit(200);

  const allEdges = (Array.isArray(rawEdges) ? rawEdges : []) as Array<Record<string, unknown>>;
  const entityNameById = new Map<string, string>();
  for (const e of allEntities) {
    if (e.id) entityNameById.set(String(e.id), String(e.name || e.normalized_name || ''));
  }

  const hydratedEdges = allEdges
    .filter((edge) => !roadmapId || !edge.roadmap_id || edge.roadmap_id === roadmapId)
    .map((edge) => ({
      id: String(edge.id),
      sourceEntityId: String(edge.source_entity_id),
      sourceName: entityNameById.get(String(edge.source_entity_id)) || String(edge.source_entity_id),
      targetEntityId: String(edge.target_entity_id),
      targetName: entityNameById.get(String(edge.target_entity_id)) || String(edge.target_entity_id),
      relationType: String(edge.relation_type || 'RELATES_TO'),
      weight: Number(edge.weight) || 1,
      evidenceExcerpt: String(edge.evidence_excerpt || ''),
      documentId: edge.document_id ? String(edge.document_id) : null,
    }))
    .sort((a, b) => b.weight - a.weight);

  return {
    entityCount: scopedEntities.length,
    relationshipCount: hydratedEdges.length,
    entities: scopedEntities.slice(0, 40).map((e) => ({
      id: String(e.id),
      name: String(e.name || ''),
      normalizedName: String(e.normalized_name || ''),
      entityType: String(e.entity_type || 'concept'),
      mentionCount: Number(e.mention_count) || 1,
    })),
    relationships: hydratedEdges.slice(0, 50),
  };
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

  private async traverseGraphBackend(params: {
    userId: string;
    queryText: string;
    roadmapId?: string;
    maxHops?: number;
    maxChunks?: number;
  }): Promise<{
    entitiesMatched: string[];
    graphPaths: GraphPathTrace[];
    chunks: RetrievedChunk[];
  }> {
    const seedTerms = extractSeedTermsFromQuery(params.queryText);
    if (seedTerms.length === 0) {
      return { entitiesMatched: [], graphPaths: [], chunks: [] };
    }

    if (typeof this.db.rpc === 'function') {
      try {
        const { data, error } = await this.db.rpc('traverse_knowledge_graph', {
          p_user_id: params.userId,
          p_seed_terms: seedTerms,
          p_roadmap_id: resolveOptionalUuid(params.roadmapId),
          p_max_hops: params.maxHops ?? 2,
          p_max_chunks: params.maxChunks ?? 8,
        });

        if (!error && Array.isArray(data)) {
          const pathMap = new Map<string, GraphPathTrace>();
          const entitiesMatched = new Set<string>();
          const chunks: RetrievedChunk[] = [];

          for (const row of data as Array<Record<string, unknown>>) {
            const hopDepth = Number(row.hop_depth) || 0;
            const pathSummary = String(row.path_summary || '');
            const graphScore = Math.max(0.15, Math.min(1, Number(row.graph_score) || 0.5));
            const entName = String(row.entity_name || '');
            if (hopDepth === 0 && entName) entitiesMatched.add(entName);
            if (hopDepth > 0 && pathSummary && !pathMap.has(pathSummary)) {
              pathMap.set(pathSummary, {
                entityName: entName,
                hopDepth,
                pathSummary,
                graphScore,
              });
            }
            chunks.push({
              chunkId: String(row.chunk_id),
              documentId: String(row.document_id),
              documentTitle: String(row.document_title || 'Document'),
              content: String(row.content || ''),
              score: graphScore,
              strategy: 'graph',
              sectionTitle: String(row.section_title || ''),
              pageNumber: typeof row.page_number === 'number' ? row.page_number : null,
              contentType: String(row.content_type || 'prose'),
              metadata: {
                ...(row.chunk_metadata as Record<string, unknown> | undefined),
                graphHopDepth: hopDepth,
                graphPath: pathSummary,
              },
            });
          }

          return {
            entitiesMatched: Array.from(entitiesMatched),
            graphPaths: Array.from(pathMap.values()).slice(0, 6),
            chunks,
          };
        }
      } catch (err) {
        this.logger?.warn('rag_graph_rpc_fallback', {
          reason: err instanceof Error ? err.message : String(err),
        });
      }
    }

    // In-process BFS fallback querying normalized tables cleanly
    try {
      const [{ data: rawEntities }, { data: rawRels }, { data: rawMentions }, { data: rawChunks }] =
        await Promise.all([
          this.db
            .from('knowledge_entities')
            .select('id, name, normalized_name, entity_type, mention_count, roadmap_id')
            .eq('user_id', params.userId)
            .limit(300),
          this.db
            .from('knowledge_relationships')
            .select('id, source_entity_id, target_entity_id, relation_type, weight, evidence_excerpt, document_id, chunk_id')
            .eq('user_id', params.userId)
            .limit(500),
          this.db
            .from('entity_chunk_mentions')
            .select('entity_id, chunk_id, salience')
            .eq('user_id', params.userId)
            .limit(800),
          this.db
            .from('knowledge_chunks')
            .select('id, document_id, roadmap_id, chunk_index, parent_chunk_index, section_title, page_number, content_type, content, metadata, knowledge_documents(title, status)')
            .eq('user_id', params.userId)
            .limit(300),
        ]);

      const entities: GraphEntity[] = (Array.isArray(rawEntities) ? rawEntities : [])
        .filter((e: Record<string, unknown>) => !params.roadmapId || !e.roadmap_id || e.roadmap_id === params.roadmapId)
        .map((e: Record<string, unknown>) => ({
          id: String(e.id),
          name: String(e.name || ''),
          normalizedName: String(e.normalized_name || ''),
          entityType: (e.entity_type || 'concept') as GraphEntity['entityType'],
          mentionCount: Number(e.mention_count) || 1,
          roadmapId: e.roadmap_id ? String(e.roadmap_id) : null,
        }));

      const relationships: GraphRelationship[] = (Array.isArray(rawRels) ? rawRels : []).map(
        (r: Record<string, unknown>) => ({
          id: String(r.id),
          sourceEntityId: String(r.source_entity_id),
          targetEntityId: String(r.target_entity_id),
          relationType: String(r.relation_type || 'RELATES_TO'),
          weight: Number(r.weight) || 1,
          evidenceExcerpt: String(r.evidence_excerpt || ''),
          documentId: r.document_id ? String(r.document_id) : null,
          chunkId: r.chunk_id ? String(r.chunk_id) : null,
        })
      );

      const mentions = (Array.isArray(rawMentions) ? rawMentions : []).map(
        (m: Record<string, unknown>) => ({
          entityId: String(m.entity_id),
          chunkId: String(m.chunk_id),
          salience: Number(m.salience) || 1,
        })
      );

      const chunksById = new Map<string, RetrievedChunk>();
      for (const row of (Array.isArray(rawChunks) ? rawChunks : []) as Array<Record<string, unknown>>) {
        const docObj = (row.knowledge_documents || {}) as Record<string, unknown>;
        if (docObj.status && docObj.status !== 'ready') continue;
        const rowRm = resolveOptionalUuid(row.roadmap_id);
        if (params.roadmapId && rowRm && rowRm !== params.roadmapId) continue;
        chunksById.set(String(row.id), {
          chunkId: String(row.id),
          documentId: String(row.document_id),
          documentTitle: String(docObj.title || row.document_title || 'Document'),
          content: String(row.content || ''),
          score: 0,
          strategy: 'graph',
          sectionTitle: String(row.section_title || ''),
          pageNumber: typeof row.page_number === 'number' ? row.page_number : null,
          chunkIndex: typeof row.chunk_index === 'number' ? row.chunk_index : undefined,
          parentChunkIndex: typeof row.parent_chunk_index === 'number' ? row.parent_chunk_index : null,
          contentType: String(row.content_type || 'prose'),
          metadata: (row.metadata as Record<string, unknown>) || {},
        });
      }

      const res = traverseGraphInMemory(params.queryText, {
        entities,
        relationships,
        mentions,
        chunksById,
        maxHops: params.maxHops ?? 2,
        maxChunks: params.maxChunks ?? 8,
      });

      return {
        entitiesMatched: res.entitiesMatched,
        graphPaths: res.graphPaths,
        chunks: res.chunks,
      };
    } catch {
      return { entitiesMatched: [], graphPaths: [], chunks: [] };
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
        graphPaths: [],
        entitiesMatched: [],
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

    const needsVector =
      strategyUsed === 'dense_vector' || strategyUsed === 'hybrid' || strategyUsed === 'graph';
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
      mode: strategyUsed === 'graph' ? 'hybrid' : strategyUsed,
    });

    let graphPaths: GraphPathTrace[] = [];
    let entitiesMatched: string[] = [];

    if (strategyUsed === 'graph' || decision.graphHint) {
      const graphRes = await this.traverseGraphBackend({
        userId: query.userId,
        queryText: cleanQuery,
        roadmapId,
        maxHops: 2,
        maxChunks: requestedTopK + 2,
      });
      graphPaths = graphRes.graphPaths;
      entitiesMatched = graphRes.entitiesMatched;

      if (graphRes.chunks.length > 0) {
        const mergedMap = new Map<string, RetrievedChunk>();
        for (const c of rawCandidates) {
          mergedMap.set(c.chunkId, c);
        }
        for (const gc of graphRes.chunks) {
          const prev = mergedMap.get(gc.chunkId);
          if (!prev) {
            mergedMap.set(gc.chunkId, gc);
          } else {
            mergedMap.set(gc.chunkId, {
              ...prev,
              score: Math.min(1, Math.max(prev.score, gc.score) + 0.12),
              strategy: strategyUsed === 'graph' ? 'graph' : prev.strategy,
              metadata: { ...prev.metadata, ...gc.metadata },
            });
          }
        }
        rawCandidates = Array.from(mergedMap.values());
      }
    }

    let reranked = rerankAndFilterChunks(cleanQuery, rawCandidates, {
      topK: requestedTopK,
      strategy: strategyUsed,
    });

    let assessment = evaluateRetrievalQuality(cleanQuery, reranked, {
      queryIntent: decision.queryIntent,
      minConfidence: query.minConfidence ?? 0.34,
      graphPathCount: graphPaths.length,
    });

    let fallbackTriggered = false;
    const expandedUsed = [...decision.expandedQueries];

    // Confidence-aware fallback: widen strategy to hybrid multi-query + graph traversal + workspace scope
    if (assessment.insufficientEvidence || reranked.length === 0) {
      fallbackTriggered = true;
      strategyUsed = graphPaths.length > 0 ? 'graph' : 'hybrid';

      if (!queryEmbedding) {
        queryEmbedding = await this.embedQuerySafe(cleanQuery);
      }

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

      if (graphPaths.length === 0) {
        const graphFallback = await this.traverseGraphBackend({
          userId: query.userId,
          queryText: cleanQuery,
          roadmapId: undefined,
          maxHops: 2,
          maxChunks: requestedTopK,
        });
        if (graphFallback.graphPaths.length > 0) {
          graphPaths = graphFallback.graphPaths;
          entitiesMatched = graphFallback.entitiesMatched;
          for (const gc of graphFallback.chunks) {
            if (!fallbackPool.has(gc.chunkId)) {
              fallbackPool.set(gc.chunkId, gc);
            }
          }
        }
      }

      rawCandidates = Array.from(fallbackPool.values());
      reranked = rerankAndFilterChunks(cleanQuery, rawCandidates, {
        topK: requestedTopK,
        strategy: strategyUsed,
      });
      assessment = evaluateRetrievalQuality(cleanQuery, reranked, {
        queryIntent: decision.queryIntent,
        minConfidence: query.minConfidence ?? 0.34,
        graphPathCount: graphPaths.length,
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
      graphPaths,
      entitiesMatched,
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
