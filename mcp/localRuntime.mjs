// mcp/localRuntime.mjs
// Shared Node 24 environment loader and Supabase/Gemini runtime resolver for local stdio and HTTP MCP transports.

import fs from 'node:fs';
import path from 'node:path';
import { createClient } from '@supabase/supabase-js';
import { createLogger } from '../supabase/functions/_shared/core/errors.ts';
import { GeminiProvider } from '../supabase/functions/_shared/core/llm/geminiProvider.ts';
import { buildRouterOverridesFromEnv, DefaultModelRouter } from '../supabase/functions/_shared/core/models.ts';

function stripQuotes(val) {
  const trimmed = val.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

/**
 * Loads unset variables from local .env / .env.local without overwriting caller-supplied env vars.
 */
export function loadLocalEnvDefaults(cwd = process.cwd()) {
  for (const filename of ['.env.local', '.env']) {
    const filePath = path.join(cwd, filename);
    if (!fs.existsSync(filePath)) continue;
    const raw = fs.readFileSync(filePath, 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const clean = line.trim();
      if (!clean || clean.startsWith('#')) continue;
      const eq = clean.indexOf('=');
      if (eq <= 0) continue;
      const key = clean.slice(0, eq).trim();
      const value = stripQuotes(clean.slice(eq + 1));
      if (key && process.env[key] === undefined) {
        process.env[key] = value;
      }
    }
  }
}

/**
 * Resolves a local MCP runtime context for stdio or local HTTP servers.
 * Uses stderr logger so stdout remains clean JSON-RPC in stdio mode.
 */
export async function resolveLocalMcpRuntimeContext({ authMode = 'local_stdio', overrideJwt = '' } = {}) {
  loadLocalEnvDefaults();

  const logger = createLogger(
    authMode === 'local_stdio' ? 'mcp-stdio' : 'mcp-local-http',
    (_level, line) => {
      process.stderr.write(`${line}\n`);
    }
  );

  const router = new DefaultModelRouter(buildRouterOverridesFromEnv(process.env));
  const geminiKey = process.env.GEMINI_API_KEY || '';
  const provider = geminiKey ? new GeminiProvider({ apiKey: geminiKey, router, logger }) : null;

  const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '';
  const supabaseAnonKey = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || '';
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
  const userJwt = overrideJwt || process.env.MILESTONE_USER_JWT || '';
  const explicitLocalUserId = (process.env.MILESTONE_MCP_USER_ID || '').trim();

  let db = null;
  let userId = explicitLocalUserId || null;

  if (supabaseUrl && userJwt && supabaseAnonKey) {
    // Preferred local auth path: verify real Supabase JWT and enforce Postgres RLS
    const scopedClient = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: `Bearer ${userJwt}` } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data, error } = await scopedClient.auth.getUser(userJwt);
    if (!error && data?.user?.id) {
      db = scopedClient;
      userId = data.user.id;
    } else {
      logger.warn('mcp_local_jwt_invalid', {
        reason: error?.message || 'Unable to verify MILESTONE_USER_JWT',
      });
    }
  } else if (supabaseUrl && serviceRoleKey && explicitLocalUserId) {
    // Explicit local service-role development binding scoped to one userId
    db = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }

  return {
    userId,
    authMode,
    db,
    provider,
    router,
    logger,
    routingMode: process.env.MILESTONE_ROUTING_MODE || 'auto',
    optimizationEnabled: process.env.MILESTONE_TOKEN_OPTIMIZATION !== 'false',
  };
}
