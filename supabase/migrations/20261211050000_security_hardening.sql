-- supabase/migrations/20261211050000_security_hardening.sql
-- Phase 8: Revoke legacy anon/PUBLIC schema privileges, lock RPC search_paths,
-- and enforce explicit WITH CHECK ownership constraints on all user-owned tables.

-- ==============================================================================
-- 1. REVOKE LEGACY ANON / PUBLIC GRANTS & DEFAULT PRIVILEGES
--    Overrides permissive grants from 20261120000001_grant_permissions.sql and
--    20261120000002_add_email_to_profiles.sql.
-- ==============================================================================
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon, PUBLIC;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon, PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM anon, PUBLIC;

ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon, PUBLIC;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon, PUBLIC;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM anon, PUBLIC;

-- Restrict schema usage to authenticated sessions and service_role only
REVOKE USAGE ON SCHEMA public FROM anon, PUBLIC;
GRANT USAGE ON SCHEMA public TO authenticated, service_role;

-- ==============================================================================
-- 2. EXPLICIT LEAST-PRIVILEGE GRANTS TO AUTHENTICATED & SERVICE_ROLE
-- ==============================================================================
GRANT SELECT, INSERT, UPDATE ON public.profiles TO authenticated;
GRANT ALL ON public.profiles TO service_role;

GRANT SELECT, INSERT, UPDATE ON public.user_stats TO authenticated;
GRANT ALL ON public.user_stats TO service_role;

GRANT SELECT, INSERT, UPDATE ON public.user_settings TO authenticated;
GRANT ALL ON public.user_settings TO service_role;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.roadmaps TO authenticated;
GRANT ALL ON public.roadmaps TO service_role;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.milestones TO authenticated;
GRANT ALL ON public.milestones TO service_role;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.deliverables TO authenticated;
GRANT ALL ON public.deliverables TO service_role;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.resources TO authenticated;
GRANT ALL ON public.resources TO service_role;

GRANT SELECT, INSERT, DELETE ON public.chat_messages TO authenticated;
GRANT ALL ON public.chat_messages TO service_role;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.push_subscriptions TO authenticated;
GRANT ALL ON public.push_subscriptions TO service_role;

-- notification_events are written solely by Edge Function dispatcher (service_role)
GRANT SELECT ON public.notification_events TO authenticated;
GRANT ALL ON public.notification_events TO service_role;

-- Re-affirm Phase 2-7 tables explicit grants
GRANT SELECT, DELETE ON public.token_usage_logs TO authenticated;
GRANT ALL ON public.token_usage_logs TO service_role;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.conversation_memory TO authenticated;
GRANT ALL ON public.conversation_memory TO service_role;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.knowledge_documents TO authenticated;
GRANT ALL ON public.knowledge_documents TO service_role;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.knowledge_chunks TO authenticated;
GRANT ALL ON public.knowledge_chunks TO service_role;

GRANT SELECT, DELETE ON public.retrieval_events TO authenticated;
GRANT ALL ON public.retrieval_events TO service_role;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.knowledge_entities TO authenticated;
GRANT ALL ON public.knowledge_entities TO service_role;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.knowledge_relationships TO authenticated;
GRANT ALL ON public.knowledge_relationships TO service_role;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.entity_chunk_mentions TO authenticated;
GRANT ALL ON public.entity_chunk_mentions TO service_role;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.mcp_server_connections TO authenticated;
GRANT ALL ON public.mcp_server_connections TO service_role;

-- Strictly isolate external MCP auth credentials from all client roles
REVOKE ALL ON public.mcp_server_secrets FROM anon, authenticated, PUBLIC;
GRANT ALL ON public.mcp_server_secrets TO service_role;

GRANT SELECT, DELETE ON public.agent_tool_executions TO authenticated;
GRANT ALL ON public.agent_tool_executions TO service_role;

GRANT SELECT, INSERT, DELETE ON public.evaluation_runs TO authenticated;
GRANT ALL ON public.evaluation_runs TO service_role;

-- Re-grant RPC execution strictly to authenticated and service_role
REVOKE ALL ON FUNCTION public.hybrid_search_chunks(UUID, TEXT, vector, UUID, INTEGER, TEXT) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.hybrid_search_chunks(UUID, TEXT, vector, UUID, INTEGER, TEXT) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.traverse_knowledge_graph(UUID, TEXT[], UUID, INTEGER, INTEGER) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.traverse_knowledge_graph(UUID, TEXT[], UUID, INTEGER, INTEGER) TO authenticated, service_role;

-- ==============================================================================
-- 3. RLS WITH CHECK HARDENING (Prevent ownership re-parenting on UPDATE/INSERT)
-- ==============================================================================
DROP POLICY IF EXISTS "Users can insert own profile" ON public.profiles;
CREATE POLICY "Users can insert own profile"
  ON public.profiles FOR INSERT
  WITH CHECK (auth.uid() = id);

DROP POLICY IF EXISTS "Users can update own profile" ON public.profiles;
CREATE POLICY "Users can update own profile"
  ON public.profiles FOR UPDATE
  USING (auth.uid() = id)
  WITH CHECK (auth.uid() = id);

DROP POLICY IF EXISTS "Users can insert own stats" ON public.user_stats;
CREATE POLICY "Users can insert own stats"
  ON public.user_stats FOR INSERT
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can update own stats" ON public.user_stats;
CREATE POLICY "Users can update own stats"
  ON public.user_stats FOR UPDATE
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can insert own settings" ON public.user_settings;
CREATE POLICY "Users can insert own settings"
  ON public.user_settings FOR INSERT
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can update own settings" ON public.user_settings;
CREATE POLICY "Users can update own settings"
  ON public.user_settings FOR UPDATE
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can update own roadmaps" ON public.roadmaps;
CREATE POLICY "Users can update own roadmaps"
  ON public.roadmaps FOR UPDATE
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can update milestones of their roadmaps" ON public.milestones;
CREATE POLICY "Users can update milestones of their roadmaps"
  ON public.milestones FOR UPDATE
  USING (EXISTS (
    SELECT 1 FROM public.roadmaps
    WHERE roadmaps.id = milestones.roadmap_id
      AND roadmaps.user_id = auth.uid()
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM public.roadmaps
    WHERE roadmaps.id = milestones.roadmap_id
      AND roadmaps.user_id = auth.uid()
  ));

-- ==============================================================================
-- 4. LOCK FUNCTION SEARCH_PATH (Supabase Security Advisor Compliance)
-- ==============================================================================
ALTER FUNCTION public.handle_updated_at() SET search_path = public;
ALTER FUNCTION public.handle_new_user() SET search_path = public, auth;
REVOKE ALL ON FUNCTION public.handle_new_user() FROM anon, authenticated, PUBLIC;

ALTER FUNCTION public.hybrid_search_chunks(UUID, TEXT, vector, UUID, INTEGER, TEXT)
  SET search_path = public, extensions;
ALTER FUNCTION public.traverse_knowledge_graph(UUID, TEXT[], UUID, INTEGER, INTEGER)
  SET search_path = public, extensions;
