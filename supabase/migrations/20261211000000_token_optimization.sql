-- supabase/migrations/20261211000000_token_optimization.sql
-- Phase 2: Persistent token usage ledger, progressive conversation memory, and user routing settings.

-- 1. Extend user_settings with configurable model routing & context optimization preferences
ALTER TABLE public.user_settings
  ADD COLUMN IF NOT EXISTS routing_mode TEXT DEFAULT 'auto' NOT NULL
    CHECK (routing_mode IN ('auto', 'eco', 'balanced', 'pro')),
  ADD COLUMN IF NOT EXISTS token_optimization_enabled BOOLEAN DEFAULT true NOT NULL;

-- 2. Per-request token & optimization telemetry ledger
CREATE TABLE IF NOT EXISTS public.token_usage_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  roadmap_id UUID REFERENCES public.roadmaps(id) ON DELETE SET NULL,
  request_id TEXT NOT NULL,
  action TEXT NOT NULL,
  model_used TEXT NOT NULL,
  provider TEXT DEFAULT 'google_gemini' NOT NULL,
  usage_source TEXT NOT NULL CHECK (usage_source IN ('provider', 'estimated')),
  input_tokens INTEGER DEFAULT 0 NOT NULL CHECK (input_tokens >= 0),
  output_tokens INTEGER DEFAULT 0 NOT NULL CHECK (output_tokens >= 0),
  cached_input_tokens INTEGER DEFAULT 0 NOT NULL CHECK (cached_input_tokens >= 0),
  thoughts_tokens INTEGER DEFAULT 0 NOT NULL CHECK (thoughts_tokens >= 0),
  total_tokens INTEGER DEFAULT 0 NOT NULL CHECK (total_tokens >= 0),
  system_tokens INTEGER DEFAULT 0 NOT NULL CHECK (system_tokens >= 0),
  history_tokens INTEGER DEFAULT 0 NOT NULL CHECK (history_tokens >= 0),
  retrieved_context_tokens INTEGER DEFAULT 0 NOT NULL CHECK (retrieved_context_tokens >= 0),
  tool_tokens INTEGER DEFAULT 0 NOT NULL CHECK (tool_tokens >= 0),
  baseline_input_tokens INTEGER DEFAULT 0 NOT NULL CHECK (baseline_input_tokens >= 0),
  tokens_saved INTEGER DEFAULT 0 NOT NULL CHECK (tokens_saved >= 0),
  estimated_cost_usd NUMERIC(12, 8) DEFAULT 0 NOT NULL,
  latency_ms INTEGER DEFAULT 0 NOT NULL CHECK (latency_ms >= 0),
  optimization_metadata JSONB DEFAULT '{}'::jsonb NOT NULL,
  created_at TIMESTAMPTZ DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_token_usage_logs_user_created
  ON public.token_usage_logs(user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_token_usage_logs_roadmap_created
  ON public.token_usage_logs(roadmap_id, created_at DESC)
  WHERE roadmap_id IS NOT NULL;

ALTER TABLE public.token_usage_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view own token usage logs" ON public.token_usage_logs;
CREATE POLICY "Users can view own token usage logs"
  ON public.token_usage_logs FOR SELECT
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can delete own token usage logs" ON public.token_usage_logs;
CREATE POLICY "Users can delete own token usage logs"
  ON public.token_usage_logs FOR DELETE
  USING (auth.uid() = user_id);

-- 3. Progressive rolling conversation memory per (user, roadmap)
CREATE TABLE IF NOT EXISTS public.conversation_memory (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  roadmap_id UUID NOT NULL REFERENCES public.roadmaps(id) ON DELETE CASCADE,
  summary_text TEXT DEFAULT '' NOT NULL,
  preserved_facts JSONB DEFAULT '[]'::jsonb NOT NULL,
  summarized_message_count INTEGER DEFAULT 0 NOT NULL CHECK (summarized_message_count >= 0),
  last_message_id TEXT,
  token_count INTEGER DEFAULT 0 NOT NULL CHECK (token_count >= 0),
  updated_at TIMESTAMPTZ DEFAULT now() NOT NULL,
  CONSTRAINT conversation_memory_user_roadmap_unique UNIQUE (user_id, roadmap_id)
);

CREATE INDEX IF NOT EXISTS idx_conversation_memory_user_roadmap
  ON public.conversation_memory(user_id, roadmap_id);

DROP TRIGGER IF EXISTS update_conversation_memory_updated_at ON public.conversation_memory;
CREATE TRIGGER update_conversation_memory_updated_at
  BEFORE UPDATE ON public.conversation_memory
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

ALTER TABLE public.conversation_memory ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view own conversation memory" ON public.conversation_memory;
CREATE POLICY "Users can view own conversation memory"
  ON public.conversation_memory FOR SELECT
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can insert own conversation memory" ON public.conversation_memory;
CREATE POLICY "Users can insert own conversation memory"
  ON public.conversation_memory FOR INSERT
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can update own conversation memory" ON public.conversation_memory;
CREATE POLICY "Users can update own conversation memory"
  ON public.conversation_memory FOR UPDATE
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can delete own conversation memory" ON public.conversation_memory;
CREATE POLICY "Users can delete own conversation memory"
  ON public.conversation_memory FOR DELETE
  USING (auth.uid() = user_id);

-- 4. Least-privilege grants (overwrite any permissive default grants from earlier scripts)
REVOKE ALL ON public.token_usage_logs FROM anon, PUBLIC;
GRANT SELECT, DELETE ON public.token_usage_logs TO authenticated;
GRANT ALL ON public.token_usage_logs TO service_role;

REVOKE ALL ON public.conversation_memory FROM anon, PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.conversation_memory TO authenticated;
GRANT ALL ON public.conversation_memory TO service_role;
