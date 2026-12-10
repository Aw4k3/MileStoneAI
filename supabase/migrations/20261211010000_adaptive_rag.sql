-- supabase/migrations/20261211010000_adaptive_rag.sql
-- Phase 3: Adaptive Hybrid RAG schema (pgvector 768-dim embeddings + tsvector GIN lexical index + RRF RPC)

-- 1. Enable pgvector extension (standard free Supabase Postgres extension)
CREATE EXTENSION IF NOT EXISTS vector;

-- 2. Private Storage bucket for optional raw document archiving (50MiB free-tier compatible)
INSERT INTO storage.buckets (id, name, public)
VALUES ('knowledge-files', 'knowledge-files', false)
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS "Users manage own knowledge files" ON storage.objects;
CREATE POLICY "Users manage own knowledge files"
  ON storage.objects FOR ALL
  TO authenticated
  USING (
    bucket_id = 'knowledge-files'
    AND (storage.foldername(name))[1] = auth.uid()::text
  )
  WITH CHECK (
    bucket_id = 'knowledge-files'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

-- 3. Document ingestion registry with SHA-256 content hashing & version tracking
CREATE TABLE IF NOT EXISTS public.knowledge_documents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  roadmap_id UUID REFERENCES public.roadmaps(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  source_type TEXT DEFAULT 'text' NOT NULL
    CHECK (source_type IN ('markdown', 'text', 'code', 'json', 'csv', 'url', 'roadmap_note', 'upload')),
  source_uri TEXT DEFAULT '' NOT NULL,
  mime_type TEXT DEFAULT 'text/plain' NOT NULL,
  content_hash TEXT NOT NULL,
  version INTEGER DEFAULT 1 NOT NULL CHECK (version >= 1),
  chunking_strategy TEXT DEFAULT 'auto' NOT NULL
    CHECK (chunking_strategy IN ('auto', 'recursive', 'structure_aware', 'semantic', 'fixed_overlap')),
  status TEXT DEFAULT 'pending' NOT NULL
    CHECK (status IN ('pending', 'processing', 'ready', 'failed')),
  status_message TEXT DEFAULT '' NOT NULL,
  raw_char_count INTEGER DEFAULT 0 NOT NULL CHECK (raw_char_count >= 0),
  chunk_count INTEGER DEFAULT 0 NOT NULL CHECK (chunk_count >= 0),
  embedded_chunk_count INTEGER DEFAULT 0 NOT NULL CHECK (embedded_chunk_count >= 0),
  metadata JSONB DEFAULT '{}'::jsonb NOT NULL,
  created_at TIMESTAMPTZ DEFAULT now() NOT NULL,
  updated_at TIMESTAMPTZ DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_knowledge_documents_user_created
  ON public.knowledge_documents(user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_knowledge_documents_user_hash
  ON public.knowledge_documents(user_id, content_hash);

CREATE INDEX IF NOT EXISTS idx_knowledge_documents_roadmap
  ON public.knowledge_documents(roadmap_id)
  WHERE roadmap_id IS NOT NULL;

DROP TRIGGER IF EXISTS update_knowledge_documents_updated_at ON public.knowledge_documents;
CREATE TRIGGER update_knowledge_documents_updated_at
  BEFORE UPDATE ON public.knowledge_documents
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

ALTER TABLE public.knowledge_documents ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users manage own knowledge documents" ON public.knowledge_documents;
CREATE POLICY "Users manage own knowledge documents"
  ON public.knowledge_documents FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- 4. Hierarchical chunks with generated tsvector + 768-dim Matryoshka gemini-embedding-001 vectors
CREATE TABLE IF NOT EXISTS public.knowledge_chunks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id UUID NOT NULL REFERENCES public.knowledge_documents(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  roadmap_id UUID REFERENCES public.roadmaps(id) ON DELETE SET NULL,
  chunk_index INTEGER NOT NULL CHECK (chunk_index >= 0),
  parent_chunk_index INTEGER,
  section_title TEXT DEFAULT '' NOT NULL,
  page_number INTEGER,
  content_type TEXT DEFAULT 'prose' NOT NULL
    CHECK (content_type IN ('prose', 'heading_section', 'code', 'list', 'table', 'faq')),
  chunking_strategy TEXT NOT NULL,
  content TEXT NOT NULL,
  token_count INTEGER DEFAULT 0 NOT NULL CHECK (token_count >= 0),
  metadata JSONB DEFAULT '{}'::jsonb NOT NULL,
  fts tsvector GENERATED ALWAYS AS (
    to_tsvector('english', coalesce(section_title, '') || ' ' || content)
  ) STORED,
  embedding vector(768),
  created_at TIMESTAMPTZ DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_knowledge_chunks_document_order
  ON public.knowledge_chunks(document_id, chunk_index);

CREATE INDEX IF NOT EXISTS idx_knowledge_chunks_user_roadmap
  ON public.knowledge_chunks(user_id, roadmap_id);

CREATE INDEX IF NOT EXISTS idx_knowledge_chunks_fts_gin
  ON public.knowledge_chunks USING GIN (fts);

CREATE INDEX IF NOT EXISTS idx_knowledge_chunks_embedding_hnsw
  ON public.knowledge_chunks USING hnsw (embedding vector_cosine_ops)
  WHERE embedding IS NOT NULL;

ALTER TABLE public.knowledge_chunks ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users manage own knowledge chunks" ON public.knowledge_chunks;
CREATE POLICY "Users manage own knowledge chunks"
  ON public.knowledge_chunks FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- 5. Retrieval telemetry & quality log (feeds observability without blocking queries)
CREATE TABLE IF NOT EXISTS public.retrieval_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  roadmap_id UUID REFERENCES public.roadmaps(id) ON DELETE SET NULL,
  query_text TEXT NOT NULL,
  query_intent TEXT NOT NULL,
  strategy_used TEXT NOT NULL,
  fallback_triggered BOOLEAN DEFAULT false NOT NULL,
  candidate_count INTEGER DEFAULT 0 NOT NULL,
  returned_count INTEGER DEFAULT 0 NOT NULL,
  top_score REAL DEFAULT 0 NOT NULL,
  confidence REAL DEFAULT 0 NOT NULL,
  insufficient_evidence BOOLEAN DEFAULT false NOT NULL,
  latency_ms INTEGER DEFAULT 0 NOT NULL,
  citations JSONB DEFAULT '[]'::jsonb NOT NULL,
  created_at TIMESTAMPTZ DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_retrieval_events_user_created
  ON public.retrieval_events(user_id, created_at DESC);

ALTER TABLE public.retrieval_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users view own retrieval events" ON public.retrieval_events;
CREATE POLICY "Users view own retrieval events"
  ON public.retrieval_events FOR SELECT
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users delete own retrieval events" ON public.retrieval_events;
CREATE POLICY "Users delete own retrieval events"
  ON public.retrieval_events FOR DELETE
  USING (auth.uid() = user_id);

-- 6. Postgres Hybrid Reciprocal Rank Fusion (RRF) + Dense Cosine + Lexical BM25-like search RPC
CREATE OR REPLACE FUNCTION public.hybrid_search_chunks(
  p_user_id UUID,
  p_query TEXT,
  p_query_embedding vector(768) DEFAULT NULL,
  p_roadmap_id UUID DEFAULT NULL,
  p_match_count INTEGER DEFAULT 12,
  p_mode TEXT DEFAULT 'hybrid'
)
RETURNS TABLE (
  chunk_id UUID,
  document_id UUID,
  document_title TEXT,
  source_type TEXT,
  chunk_index INTEGER,
  parent_chunk_index INTEGER,
  section_title TEXT,
  page_number INTEGER,
  content_type TEXT,
  chunking_strategy TEXT,
  content TEXT,
  metadata JSONB,
  lexical_score DOUBLE PRECISION,
  vector_score DOUBLE PRECISION,
  hybrid_score DOUBLE PRECISION
)
LANGUAGE plpgsql
SECURITY INVOKER
AS $$
DECLARE
  v_tsquery tsquery;
  v_limit INTEGER := GREATEST(1, LEAST(COALESCE(p_match_count, 12), 50));
  v_candidate_limit INTEGER := GREATEST(24, v_limit * 3);
BEGIN
  IF p_query IS NOT NULL AND length(trim(p_query)) > 0 THEN
    v_tsquery := websearch_to_tsquery('english', trim(p_query));
  END IF;

  RETURN QUERY
  WITH scoped AS (
    SELECT
      c.id,
      c.document_id,
      d.title AS document_title,
      d.source_type,
      c.chunk_index,
      c.parent_chunk_index,
      c.section_title,
      c.page_number,
      c.content_type,
      c.chunking_strategy,
      c.content,
      c.metadata,
      c.fts,
      c.embedding
    FROM public.knowledge_chunks c
    JOIN public.knowledge_documents d ON d.id = c.document_id
    WHERE c.user_id = p_user_id
      AND d.status = 'ready'
      AND (p_roadmap_id IS NULL OR c.roadmap_id = p_roadmap_id OR c.roadmap_id IS NULL)
  ),
  lexical_hits AS (
    SELECT
      s.id,
      ts_rank_cd(s.fts, v_tsquery)::DOUBLE PRECISION AS lex_score,
      ROW_NUMBER() OVER (ORDER BY ts_rank_cd(s.fts, v_tsquery) DESC) AS lex_rank
    FROM scoped s
    WHERE p_mode IN ('lexical', 'hybrid')
      AND v_tsquery IS NOT NULL
      AND s.fts @@ v_tsquery
    LIMIT v_candidate_limit
  ),
  vector_hits AS (
    SELECT
      s.id,
      GREATEST(0::DOUBLE PRECISION, (1 - (s.embedding <=> p_query_embedding))::DOUBLE PRECISION) AS vec_score,
      ROW_NUMBER() OVER (ORDER BY s.embedding <=> p_query_embedding ASC) AS vec_rank
    FROM scoped s
    WHERE p_mode IN ('dense_vector', 'hybrid')
      AND p_query_embedding IS NOT NULL
      AND s.embedding IS NOT NULL
    LIMIT v_candidate_limit
  ),
  combined AS (
    SELECT
      s.id,
      s.document_id,
      s.document_title,
      s.source_type,
      s.chunk_index,
      s.parent_chunk_index,
      s.section_title,
      s.page_number,
      s.content_type,
      s.chunking_strategy,
      s.content,
      s.metadata,
      COALESCE(lh.lex_score, 0::DOUBLE PRECISION) AS lexical_score,
      COALESCE(vh.vec_score, 0::DOUBLE PRECISION) AS vector_score,
      (
        COALESCE(1.0::DOUBLE PRECISION / (60 + lh.lex_rank), 0::DOUBLE PRECISION) +
        COALESCE(1.0::DOUBLE PRECISION / (60 + vh.vec_rank), 0::DOUBLE PRECISION) +
        COALESCE(vh.vec_score, 0::DOUBLE PRECISION) * 0.15 +
        LEAST(0.15::DOUBLE PRECISION, COALESCE(lh.lex_score, 0::DOUBLE PRECISION) * 0.2)
      ) AS hybrid_score
    FROM scoped s
    LEFT JOIN lexical_hits lh ON lh.id = s.id
    LEFT JOIN vector_hits vh ON vh.id = s.id
    WHERE lh.id IS NOT NULL OR vh.id IS NOT NULL
  )
  SELECT
    c.id AS chunk_id,
    c.document_id,
    c.document_title,
    c.source_type,
    c.chunk_index,
    c.parent_chunk_index,
    c.section_title,
    c.page_number,
    c.content_type,
    c.chunking_strategy,
    c.content,
    c.metadata,
    c.lexical_score,
    c.vector_score,
    c.hybrid_score
  FROM combined c
  ORDER BY
    CASE
      WHEN p_mode = 'lexical' THEN c.lexical_score
      WHEN p_mode = 'dense_vector' THEN c.vector_score
      ELSE c.hybrid_score
    END DESC
  LIMIT v_limit;
END;
$$;

-- 7. Explicit least-privilege grants
REVOKE ALL ON public.knowledge_documents FROM anon, PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.knowledge_documents TO authenticated;
GRANT ALL ON public.knowledge_documents TO service_role;

REVOKE ALL ON public.knowledge_chunks FROM anon, PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.knowledge_chunks TO authenticated;
GRANT ALL ON public.knowledge_chunks TO service_role;

REVOKE ALL ON public.retrieval_events FROM anon, PUBLIC;
GRANT SELECT, DELETE ON public.retrieval_events TO authenticated;
GRANT ALL ON public.retrieval_events TO service_role;

REVOKE ALL ON FUNCTION public.hybrid_search_chunks(UUID, TEXT, vector, UUID, INTEGER, TEXT) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.hybrid_search_chunks(UUID, TEXT, vector, UUID, INTEGER, TEXT) TO authenticated, service_role;
