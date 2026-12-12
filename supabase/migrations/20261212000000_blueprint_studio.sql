-- supabase/migrations/20261212000000_blueprint_studio.sql
-- Blueprint Studio: Master Creator Blueprints, Dynamic Milestones, Public RPC Access & Independent Learner Tracking

-- ==============================================================================
-- 1. MASTER CREATOR BLUEPRINTS
-- ==============================================================================
CREATE TABLE IF NOT EXISTS public.studio_blueprints (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  creator_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  public_slug TEXT NOT NULL UNIQUE CHECK (public_slug ~ '^[a-z0-9][a-z0-9-]{2,80}$'),
  title TEXT NOT NULL CHECK (char_length(trim(title)) BETWEEN 1 AND 180),
  description TEXT DEFAULT '' NOT NULL,
  duration_label TEXT DEFAULT '4 weeks' NOT NULL,
  estimated_months INTEGER DEFAULT 1 NOT NULL CHECK (estimated_months BETWEEN 1 AND 60),
  difficulty TEXT DEFAULT 'intermediate' NOT NULL
    CHECK (difficulty IN ('beginner', 'intermediate', 'advanced')),
  pacing TEXT DEFAULT 'weekly' NOT NULL
    CHECK (pacing IN ('daily', 'every_3_days', 'weekly', 'biweekly', 'monthly')),
  key_outcomes JSONB DEFAULT '[]'::jsonb NOT NULL,
  status TEXT DEFAULT 'draft' NOT NULL CHECK (status IN ('draft', 'published')),
  is_public BOOLEAN DEFAULT false NOT NULL,
  published_at TIMESTAMPTZ,
  ai_generated BOOLEAN DEFAULT false NOT NULL,
  ai_model TEXT DEFAULT '' NOT NULL,
  created_at TIMESTAMPTZ DEFAULT now() NOT NULL,
  updated_at TIMESTAMPTZ DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_studio_blueprints_creator_updated
  ON public.studio_blueprints(creator_id, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_studio_blueprints_public_slug
  ON public.studio_blueprints(public_slug)
  WHERE is_public = true AND status = 'published';

DROP TRIGGER IF EXISTS update_studio_blueprints_updated_at ON public.studio_blueprints;
CREATE TRIGGER update_studio_blueprints_updated_at
  BEFORE UPDATE ON public.studio_blueprints
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

ALTER TABLE public.studio_blueprints ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Creators manage own studio blueprints" ON public.studio_blueprints;
CREATE POLICY "Creators manage own studio blueprints"
  ON public.studio_blueprints FOR ALL
  USING (auth.uid() = creator_id)
  WITH CHECK (auth.uid() = creator_id);

-- ==============================================================================
-- 2. DYNAMIC ORDERED MILESTONES FOR MASTER BLUEPRINTS
-- ==============================================================================
CREATE TABLE IF NOT EXISTS public.studio_milestones (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  blueprint_id UUID NOT NULL REFERENCES public.studio_blueprints(id) ON DELETE CASCADE,
  order_index INTEGER DEFAULT 0 NOT NULL,
  title TEXT NOT NULL CHECK (char_length(trim(title)) BETWEEN 1 AND 220),
  description TEXT DEFAULT '' NOT NULL,
  estimated_effort TEXT DEFAULT '' NOT NULL,
  learning_objectives JSONB DEFAULT '[]'::jsonb NOT NULL,
  key_topics JSONB DEFAULT '[]'::jsonb NOT NULL,
  study_notes TEXT DEFAULT '' NOT NULL,
  resources JSONB DEFAULT '[]'::jsonb NOT NULL,
  activities JSONB DEFAULT '[]'::jsonb NOT NULL,
  additional_instructions TEXT DEFAULT '' NOT NULL,
  created_at TIMESTAMPTZ DEFAULT now() NOT NULL,
  updated_at TIMESTAMPTZ DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_studio_milestones_blueprint_order
  ON public.studio_milestones(blueprint_id, order_index);

DROP TRIGGER IF EXISTS update_studio_milestones_updated_at ON public.studio_milestones;
CREATE TRIGGER update_studio_milestones_updated_at
  BEFORE UPDATE ON public.studio_milestones
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

ALTER TABLE public.studio_milestones ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Creators manage own studio milestones" ON public.studio_milestones;
CREATE POLICY "Creators manage own studio milestones"
  ON public.studio_milestones FOR ALL
  USING (EXISTS (
    SELECT 1 FROM public.studio_blueprints b
    WHERE b.id = studio_milestones.blueprint_id
      AND b.creator_id = auth.uid()
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM public.studio_blueprints b
    WHERE b.id = studio_milestones.blueprint_id
      AND b.creator_id = auth.uid()
  ));

-- ==============================================================================
-- 3. INDEPENDENT LEARNER ROADMAP & MILESTONE LINKING (NEVER MUTATES MASTER)
-- ==============================================================================
ALTER TABLE public.roadmaps
  ADD COLUMN IF NOT EXISTS source_blueprint_id UUID REFERENCES public.studio_blueprints(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS source_blueprint_slug TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_roadmaps_user_source_blueprint
  ON public.roadmaps(user_id, source_blueprint_id)
  WHERE source_blueprint_id IS NOT NULL;

ALTER TABLE public.milestones
  ADD COLUMN IF NOT EXISTS source_studio_milestone_id UUID REFERENCES public.studio_milestones(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS estimated_effort TEXT DEFAULT '' NOT NULL,
  ADD COLUMN IF NOT EXISTS key_topics JSONB DEFAULT '[]'::jsonb NOT NULL,
  ADD COLUMN IF NOT EXISTS study_notes TEXT DEFAULT '' NOT NULL,
  ADD COLUMN IF NOT EXISTS additional_instructions TEXT DEFAULT '' NOT NULL;

CREATE INDEX IF NOT EXISTS idx_milestones_source_studio
  ON public.milestones(source_studio_milestone_id)
  WHERE source_studio_milestone_id IS NOT NULL;

-- ==============================================================================
-- 4. LOGIN-FREE READ-ONLY PUBLIC RPC (Published Blueprints Only; Zero Creator PII)
-- ==============================================================================
CREATE OR REPLACE FUNCTION public.get_public_blueprint(p_slug TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_slug TEXT := lower(trim(COALESCE(p_slug, '')));
  v_blueprint JSONB;
  v_milestones JSONB;
BEGIN
  IF v_slug = '' THEN
    RETURN NULL;
  END IF;

  SELECT jsonb_build_object(
    'id', b.id,
    'public_slug', b.public_slug,
    'title', b.title,
    'description', b.description,
    'duration_label', b.duration_label,
    'estimated_months', b.estimated_months,
    'difficulty', b.difficulty,
    'pacing', b.pacing,
    'key_outcomes', b.key_outcomes,
    'status', b.status,
    'is_public', b.is_public,
    'published_at', b.published_at,
    'updated_at', b.updated_at,
    'ai_generated', b.ai_generated,
    'creator_name', COALESCE(NULLIF(trim(p.display_name), ''), 'Milestone Creator')
  )
  INTO v_blueprint
  FROM public.studio_blueprints b
  LEFT JOIN public.profiles p ON p.id = b.creator_id
  WHERE b.public_slug = v_slug
    AND b.status = 'published'
    AND b.is_public = true
  LIMIT 1;

  IF v_blueprint IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', m.id,
        'blueprint_id', m.blueprint_id,
        'order_index', m.order_index,
        'title', m.title,
        'description', m.description,
        'estimated_effort', m.estimated_effort,
        'learning_objectives', m.learning_objectives,
        'key_topics', m.key_topics,
        'study_notes', m.study_notes,
        'resources', m.resources,
        'activities', m.activities,
        'additional_instructions', m.additional_instructions
      )
      ORDER BY m.order_index ASC, m.created_at ASC
    ),
    '[]'::jsonb
  )
  INTO v_milestones
  FROM public.studio_milestones m
  WHERE m.blueprint_id = (v_blueprint->>'id')::uuid;

  RETURN jsonb_build_object(
    'blueprint', v_blueprint,
    'milestones', v_milestones
  );
END;
$$;

-- ==============================================================================
-- 5. LEAST-PRIVILEGE GRANTS (Anon Can Execute ONLY Read-Only Public RPC)
-- ==============================================================================
REVOKE ALL ON public.studio_blueprints FROM anon, PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.studio_blueprints TO authenticated;
GRANT ALL ON public.studio_blueprints TO service_role;

REVOKE ALL ON public.studio_milestones FROM anon, PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.studio_milestones TO authenticated;
GRANT ALL ON public.studio_milestones TO service_role;

-- Allow anon schema resolution strictly so PostgREST can invoke get_public_blueprint(p_slug)
-- All tables remain strictly REVOKE ALL FROM anon, PUBLIC.
GRANT USAGE ON SCHEMA public TO anon;
REVOKE ALL ON FUNCTION public.get_public_blueprint(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_blueprint(TEXT) TO anon, authenticated, service_role;
