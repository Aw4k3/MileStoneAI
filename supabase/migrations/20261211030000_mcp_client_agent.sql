-- supabase/migrations/20261211030000_mcp_client_agent.sql
-- Phase 6: External MCP Client Connections, Isolated Secrets & Controlled Agent Audit Traces

-- 1. User-configured external MCP server connections (zero secrets stored on this table)
CREATE TABLE IF NOT EXISTS public.mcp_server_connections (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (char_length(trim(name)) BETWEEN 1 AND 80),
  slug TEXT NOT NULL CHECK (slug ~ '^[a-z0-9_]{1,40}$'),
  endpoint_url TEXT NOT NULL CHECK (char_length(endpoint_url) BETWEEN 8 AND 500),
  transport_type TEXT DEFAULT 'streamable_http' NOT NULL
    CHECK (transport_type IN ('streamable_http')),
  trust_mode TEXT DEFAULT 'ask_every_time' NOT NULL
    CHECK (trust_mode IN ('ask_every_time', 'trusted_read_only', 'trusted_all', 'disabled')),
  enabled BOOLEAN DEFAULT true NOT NULL,
  status TEXT DEFAULT 'pending' NOT NULL
    CHECK (status IN ('pending', 'connected', 'error', 'disabled')),
  last_error TEXT DEFAULT '' NOT NULL,
  last_discovered_at TIMESTAMPTZ,
  discovered_tools JSONB DEFAULT '[]'::jsonb NOT NULL,
  has_auth BOOLEAN DEFAULT false NOT NULL,
  auth_header_name TEXT DEFAULT 'Authorization' NOT NULL,
  metadata JSONB DEFAULT '{}'::jsonb NOT NULL,
  created_at TIMESTAMPTZ DEFAULT now() NOT NULL,
  updated_at TIMESTAMPTZ DEFAULT now() NOT NULL,
  CONSTRAINT mcp_server_connections_user_slug_unique UNIQUE (user_id, slug)
);

CREATE INDEX IF NOT EXISTS idx_mcp_server_connections_user_enabled
  ON public.mcp_server_connections(user_id, enabled, updated_at DESC);

DROP TRIGGER IF EXISTS update_mcp_server_connections_updated_at ON public.mcp_server_connections;
CREATE TRIGGER update_mcp_server_connections_updated_at
  BEFORE UPDATE ON public.mcp_server_connections
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

ALTER TABLE public.mcp_server_connections ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users manage own MCP server connections" ON public.mcp_server_connections;
CREATE POLICY "Users manage own MCP server connections"
  ON public.mcp_server_connections FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- 2. Isolated secret storage for external MCP credentials (never readable by browser/anon/authenticated roles)
CREATE TABLE IF NOT EXISTS public.mcp_server_secrets (
  server_id UUID PRIMARY KEY REFERENCES public.mcp_server_connections(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  auth_header_value TEXT DEFAULT '' NOT NULL,
  updated_at TIMESTAMPTZ DEFAULT now() NOT NULL
);

DROP TRIGGER IF EXISTS update_mcp_server_secrets_updated_at ON public.mcp_server_secrets;
CREATE TRIGGER update_mcp_server_secrets_updated_at
  BEFORE UPDATE ON public.mcp_server_secrets
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

ALTER TABLE public.mcp_server_secrets ENABLE ROW LEVEL SECURITY;

-- 3. Controlled Agent & External MCP Tool Execution Audit Log
CREATE TABLE IF NOT EXISTS public.agent_tool_executions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  roadmap_id UUID REFERENCES public.roadmaps(id) ON DELETE SET NULL,
  request_id TEXT NOT NULL,
  server_id UUID REFERENCES public.mcp_server_connections(id) ON DELETE SET NULL,
  tool_source TEXT NOT NULL CHECK (tool_source IN ('internal', 'external_mcp')),
  tool_name TEXT NOT NULL,
  qualified_name TEXT NOT NULL,
  trust_level TEXT NOT NULL
    CHECK (trust_level IN ('internal_read', 'internal_compute', 'external_mcp_read', 'external_mcp_mutating')),
  status TEXT NOT NULL
    CHECK (status IN ('success', 'error', 'timeout', 'denied', 'confirmation_required')),
  latency_ms INTEGER DEFAULT 0 NOT NULL CHECK (latency_ms >= 0),
  args_summary TEXT DEFAULT '' NOT NULL,
  output_summary TEXT DEFAULT '' NOT NULL,
  error_message TEXT DEFAULT '' NOT NULL,
  created_at TIMESTAMPTZ DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_agent_tool_executions_user_created
  ON public.agent_tool_executions(user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_agent_tool_executions_request
  ON public.agent_tool_executions(request_id);

ALTER TABLE public.agent_tool_executions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users view own agent tool executions" ON public.agent_tool_executions;
CREATE POLICY "Users view own agent tool executions"
  ON public.agent_tool_executions FOR SELECT
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users delete own agent tool executions" ON public.agent_tool_executions;
CREATE POLICY "Users delete own agent tool executions"
  ON public.agent_tool_executions FOR DELETE
  USING (auth.uid() = user_id);

-- 4. Least-privilege explicit grants
REVOKE ALL ON public.mcp_server_connections FROM anon, PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.mcp_server_connections TO authenticated;
GRANT ALL ON public.mcp_server_connections TO service_role;

REVOKE ALL ON public.mcp_server_secrets FROM anon, authenticated, PUBLIC;
GRANT ALL ON public.mcp_server_secrets TO service_role;

REVOKE ALL ON public.agent_tool_executions FROM anon, PUBLIC;
GRANT SELECT, DELETE ON public.agent_tool_executions TO authenticated;
GRANT ALL ON public.agent_tool_executions TO service_role;
