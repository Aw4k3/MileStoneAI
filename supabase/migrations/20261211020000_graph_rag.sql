-- supabase/migrations/20261211020000_graph_rag.sql
-- Phase 4: Graph-Enhanced Retrieval in Postgres 17 (Entities, Typed Relationships, Chunk Mentions & Recursive Traversal RPC)

-- 1. Canonical knowledge entities extracted from user documents
CREATE TABLE IF NOT EXISTS public.knowledge_entities (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  roadmap_id UUID REFERENCES public.roadmaps(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  normalized_name TEXT NOT NULL,
  entity_type TEXT DEFAULT 'concept' NOT NULL
    CHECK (entity_type IN ('concept', 'technology', 'pattern', 'component', 'requirement', 'person', 'metric', 'workflow')),
  description TEXT DEFAULT '' NOT NULL,
  mention_count INTEGER DEFAULT 1 NOT NULL CHECK (mention_count >= 1),
  metadata JSONB DEFAULT '{}'::jsonb NOT NULL,
  created_at TIMESTAMPTZ DEFAULT now() NOT NULL,
  updated_at TIMESTAMPTZ DEFAULT now() NOT NULL,
  CONSTRAINT knowledge_entities_user_norm_unique UNIQUE (user_id, normalized_name)
);

CREATE INDEX IF NOT EXISTS idx_knowledge_entities_user_mentions
  ON public.knowledge_entities(user_id, mention_count DESC);

CREATE INDEX IF NOT EXISTS idx_knowledge_entities_user_roadmap
  ON public.knowledge_entities(user_id, roadmap_id)
  WHERE roadmap_id IS NOT NULL;

DROP TRIGGER IF EXISTS update_knowledge_entities_updated_at ON public.knowledge_entities;
CREATE TRIGGER update_knowledge_entities_updated_at
  BEFORE UPDATE ON public.knowledge_entities
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

ALTER TABLE public.knowledge_entities ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users manage own knowledge entities" ON public.knowledge_entities;
CREATE POLICY "Users manage own knowledge entities"
  ON public.knowledge_entities FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- 2. Typed directed relationships between entities with chunk provenance
CREATE TABLE IF NOT EXISTS public.knowledge_relationships (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  roadmap_id UUID REFERENCES public.roadmaps(id) ON DELETE SET NULL,
  source_entity_id UUID NOT NULL REFERENCES public.knowledge_entities(id) ON DELETE CASCADE,
  target_entity_id UUID NOT NULL REFERENCES public.knowledge_entities(id) ON DELETE CASCADE,
  relation_type TEXT DEFAULT 'RELATES_TO' NOT NULL,
  weight REAL DEFAULT 1.0 NOT NULL CHECK (weight > 0),
  evidence_excerpt TEXT DEFAULT '' NOT NULL,
  document_id UUID REFERENCES public.knowledge_documents(id) ON DELETE CASCADE,
  chunk_id UUID REFERENCES public.knowledge_chunks(id) ON DELETE CASCADE,
  metadata JSONB DEFAULT '{}'::jsonb NOT NULL,
  created_at TIMESTAMPTZ DEFAULT now() NOT NULL,
  CONSTRAINT knowledge_relationships_no_self_loop CHECK (source_entity_id <> target_entity_id),
  CONSTRAINT knowledge_relationships_unique_edge UNIQUE (user_id, source_entity_id, target_entity_id, relation_type)
);

CREATE INDEX IF NOT EXISTS idx_knowledge_relationships_source
  ON public.knowledge_relationships(user_id, source_entity_id);

CREATE INDEX IF NOT EXISTS idx_knowledge_relationships_target
  ON public.knowledge_relationships(user_id, target_entity_id);

CREATE INDEX IF NOT EXISTS idx_knowledge_relationships_doc
  ON public.knowledge_relationships(document_id)
  WHERE document_id IS NOT NULL;

ALTER TABLE public.knowledge_relationships ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users manage own knowledge relationships" ON public.knowledge_relationships;
CREATE POLICY "Users manage own knowledge relationships"
  ON public.knowledge_relationships FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- 3. Many-to-many links connecting canonical entities to supporting document chunks
CREATE TABLE IF NOT EXISTS public.entity_chunk_mentions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  entity_id UUID NOT NULL REFERENCES public.knowledge_entities(id) ON DELETE CASCADE,
  document_id UUID NOT NULL REFERENCES public.knowledge_documents(id) ON DELETE CASCADE,
  chunk_id UUID NOT NULL REFERENCES public.knowledge_chunks(id) ON DELETE CASCADE,
  salience REAL DEFAULT 1.0 NOT NULL CHECK (salience > 0),
  created_at TIMESTAMPTZ DEFAULT now() NOT NULL,
  CONSTRAINT entity_chunk_mentions_unique UNIQUE (entity_id, chunk_id)
);

CREATE INDEX IF NOT EXISTS idx_entity_chunk_mentions_entity
  ON public.entity_chunk_mentions(entity_id);

CREATE INDEX IF NOT EXISTS idx_entity_chunk_mentions_chunk
  ON public.entity_chunk_mentions(chunk_id);

ALTER TABLE public.entity_chunk_mentions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users manage own entity chunk mentions" ON public.entity_chunk_mentions;
CREATE POLICY "Users manage own entity chunk mentions"
  ON public.entity_chunk_mentions FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- 4. Multi-hop bidirectional recursive CTE graph traversal returning connected entities, paths, and chunk matches
CREATE OR REPLACE FUNCTION public.traverse_knowledge_graph(
  p_user_id UUID,
  p_seed_terms TEXT[],
  p_roadmap_id UUID DEFAULT NULL,
  p_max_hops INTEGER DEFAULT 2,
  p_max_chunks INTEGER DEFAULT 10
)
RETURNS TABLE (
  chunk_id UUID,
  document_id UUID,
  document_title TEXT,
  section_title TEXT,
  page_number INTEGER,
  content_type TEXT,
  content TEXT,
  chunk_metadata JSONB,
  entity_name TEXT,
  hop_depth INTEGER,
  path_summary TEXT,
  graph_score DOUBLE PRECISION
)
LANGUAGE plpgsql
SECURITY INVOKER
AS $$
DECLARE
  v_max_hops INTEGER := GREATEST(1, LEAST(COALESCE(p_max_hops, 2), 3));
  v_max_chunks INTEGER := GREATEST(1, LEAST(COALESCE(p_max_chunks, 10), 40));
BEGIN
  IF p_seed_terms IS NULL OR array_length(p_seed_terms, 1) IS NULL THEN
    RETURN;
  END IF;

  RETURN QUERY
  WITH RECURSIVE seed_entities AS (
    SELECT
      e.id,
      e.name,
      e.normalized_name,
      0 AS hop_depth,
      ARRAY[e.id] AS visited_ids,
      e.name::TEXT AS path_text,
      1.0::DOUBLE PRECISION AS path_score
    FROM public.knowledge_entities e
    WHERE e.user_id = p_user_id
      AND (p_roadmap_id IS NULL OR e.roadmap_id = p_roadmap_id OR e.roadmap_id IS NULL)
      AND EXISTS (
        SELECT 1
        FROM unnest(p_seed_terms) AS term
        WHERE length(trim(term)) >= 2
          AND (
            e.normalized_name = lower(trim(term))
            OR e.normalized_name LIKE '%' || lower(trim(term)) || '%'
            OR lower(trim(term)) LIKE '%' || e.normalized_name || '%'
          )
      )
    LIMIT 12
  ),
  graph_walk AS (
    SELECT * FROM seed_entities
    UNION ALL
    SELECT
      next_e.id,
      next_e.name,
      next_e.normalized_name,
      gw.hop_depth + 1 AS hop_depth,
      gw.visited_ids || next_e.id AS visited_ids,
      (
        gw.path_text ||
        CASE WHEN rel.source_entity_id = gw.id THEN ' -[' || rel.relation_type || ']-> '
             ELSE ' <-[' || rel.relation_type || ']- '
        END ||
        next_e.name
      )::TEXT AS path_text,
      (gw.path_score * LEAST(2.0::DOUBLE PRECISION, COALESCE(rel.weight, 1.0)::DOUBLE PRECISION) * 0.72)::DOUBLE PRECISION AS path_score
    FROM graph_walk gw
    JOIN public.knowledge_relationships rel
      ON rel.user_id = p_user_id
      AND (rel.source_entity_id = gw.id OR rel.target_entity_id = gw.id)
    JOIN public.knowledge_entities next_e
      ON next_e.id = CASE
        WHEN rel.source_entity_id = gw.id THEN rel.target_entity_id
        ELSE rel.source_entity_id
      END
      AND next_e.user_id = p_user_id
    WHERE gw.hop_depth < v_max_hops
      AND NOT (next_e.id = ANY(gw.visited_ids))
  ),
  best_entities AS (
    SELECT DISTINCT ON (gw.id)
      gw.id AS entity_id,
      gw.name AS entity_name,
      gw.hop_depth,
      gw.path_text,
      gw.path_score
    FROM graph_walk gw
    ORDER BY gw.id, gw.hop_depth ASC, gw.path_score DESC
  ),
  ranked_chunks AS (
    SELECT DISTINCT ON (c.id)
      c.id AS chunk_id,
      c.document_id,
      d.title AS document_title,
      c.section_title,
      c.page_number,
      c.content_type,
      c.content,
      c.metadata AS chunk_metadata,
      be.entity_name,
      be.hop_depth,
      be.path_text AS path_summary,
      (be.path_score * COALESCE(m.salience, 1.0)::DOUBLE PRECISION)::DOUBLE PRECISION AS graph_score
    FROM best_entities be
    JOIN public.entity_chunk_mentions m ON m.entity_id = be.entity_id AND m.user_id = p_user_id
    JOIN public.knowledge_chunks c ON c.id = m.chunk_id AND c.user_id = p_user_id
    JOIN public.knowledge_documents d ON d.id = c.document_id AND d.status = 'ready'
    WHERE (p_roadmap_id IS NULL OR c.roadmap_id = p_roadmap_id OR c.roadmap_id IS NULL)
    ORDER BY c.id, (be.path_score * COALESCE(m.salience, 1.0)) DESC
  )
  SELECT *
  FROM ranked_chunks rc
  ORDER BY rc.graph_score DESC, rc.hop_depth ASC
  LIMIT v_max_chunks;
END;
$$;

-- 5. Least-privilege table & function grants
REVOKE ALL ON public.knowledge_entities FROM anon, PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.knowledge_entities TO authenticated;
GRANT ALL ON public.knowledge_entities TO service_role;

REVOKE ALL ON public.knowledge_relationships FROM anon, PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.knowledge_relationships TO authenticated;
GRANT ALL ON public.knowledge_relationships TO service_role;

REVOKE ALL ON public.entity_chunk_mentions FROM anon, PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.entity_chunk_mentions TO authenticated;
GRANT ALL ON public.entity_chunk_mentions TO service_role;

REVOKE ALL ON FUNCTION public.traverse_knowledge_graph(UUID, TEXT[], UUID, INTEGER, INTEGER) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.traverse_knowledge_graph(UUID, TEXT[], UUID, INTEGER, INTEGER) TO authenticated, service_role;
