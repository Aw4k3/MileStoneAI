-- supabase/migrations/20261211040000_observability_benchmarks.sql
-- Phase 7: LLM Retry/Error Observability & Reproducible Evaluation Runs

-- 1. Extend token_usage_logs with first-class execution status and retry metrics
ALTER TABLE public.token_usage_logs
  ADD COLUMN IF NOT EXISTS status TEXT DEFAULT 'success' NOT NULL
    CHECK (status IN ('success', 'error', 'partial')),
  ADD COLUMN IF NOT EXISTS retry_count INTEGER DEFAULT 0 NOT NULL
    CHECK (retry_count >= 0),
  ADD COLUMN IF NOT EXISTS error_message TEXT DEFAULT '' NOT NULL;

CREATE INDEX IF NOT EXISTS idx_token_usage_logs_user_status
  ON public.token_usage_logs(user_id, status, created_at DESC);

-- 2. Repeatable evaluation suite history per user
CREATE TABLE IF NOT EXISTS public.evaluation_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  suite_name TEXT DEFAULT 'phase7_full_evaluation' NOT NULL,
  dataset_version TEXT DEFAULT '1.0.0' NOT NULL,
  summary JSONB DEFAULT '{}'::jsonb NOT NULL,
  rag_comparison JSONB DEFAULT '{}'::jsonb NOT NULL,
  agent_evaluation JSONB DEFAULT '{}'::jsonb NOT NULL,
  token_benchmark JSONB DEFAULT '{}'::jsonb NOT NULL,
  created_at TIMESTAMPTZ DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_evaluation_runs_user_created
  ON public.evaluation_runs(user_id, created_at DESC);

ALTER TABLE public.evaluation_runs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users view own evaluation runs" ON public.evaluation_runs;
CREATE POLICY "Users view own evaluation runs"
  ON public.evaluation_runs FOR SELECT
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users insert own evaluation runs" ON public.evaluation_runs;
CREATE POLICY "Users insert own evaluation runs"
  ON public.evaluation_runs FOR INSERT
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users delete own evaluation runs" ON public.evaluation_runs;
CREATE POLICY "Users delete own evaluation runs"
  ON public.evaluation_runs FOR DELETE
  USING (auth.uid() = user_id);

-- 3. Least-privilege explicit grants
REVOKE ALL ON public.evaluation_runs FROM anon, PUBLIC;
GRANT SELECT, INSERT, DELETE ON public.evaluation_runs TO authenticated;
GRANT ALL ON public.evaluation_runs TO service_role;
