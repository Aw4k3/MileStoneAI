// mcp/http.mjs
// Local Node 24 Streamable HTTP MCP server using WebStandardStreamableHTTPServerTransport.

import http from 'node:http';
import { handleMcpWebRequest } from '../supabase/functions/_shared/mcp/httpHandler.ts';
import { resolveLocalMcpRuntimeContext } from './localRuntime.mjs';

const PORT = Number(process.env.MILESTONE_MCP_PORT || 8787);
const HOST = process.env.MILESTONE_MCP_HOST || '127.0.0.1';
const sessions = new Map();

function readNodeRequestBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function toWebRequest(req) {
  const url = `http://${req.headers.host || `${HOST}:${PORT}`}${req.url || '/'}`;
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) {
    if (Array.isArray(v)) {
      for (const item of v) headers.append(k, item);
    } else if (v !== undefined) {
      headers.set(k, v);
    }
  }
  const hasBody = req.method === 'POST' || req.method === 'PUT' || req.method === 'PATCH';
  const body = hasBody ? await readNodeRequestBody(req) : undefined;
  return new Request(url, {
    method: req.method || 'GET',
    headers,
    body,
  });
}

async function sendWebResponse(webRes, res) {
  const outHeaders = {};
  webRes.headers.forEach((value, key) => {
    outHeaders[key] = value;
  });
  res.writeHead(webRes.status, outHeaders);
  if (!webRes.body) {
    res.end();
    return;
  }
  const reader = webRes.body.getReader();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      res.write(value);
    }
  } finally {
    res.end();
  }
}

const ALLOWED_LOCAL_ORIGINS = new Set([
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:4173',
  'http://127.0.0.1:4173',
  'https://milestonegen.vercel.app',
]);

function buildLocalCorsHeaders(req) {
  const origin = req.headers.origin || '';
  if (!ALLOWED_LOCAL_ORIGINS.has(origin)) {
    return { Vary: 'Origin' };
  }
  return {
    'Access-Control-Allow-Origin': origin,
    Vary: 'Origin',
  };
}

const server = http.createServer(async (req, res) => {
  const pathOnly = (req.url || '/').split('?')[0];
  if (pathOnly === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, transport: 'streamable-http', endpoint: '/mcp' }));
    return;
  }
  if (pathOnly !== '/mcp') {
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Use /mcp for Streamable HTTP MCP requests or /health.' }));
    return;
  }

  try {
    const webReq = await toWebRequest(req);
    const corsHeaders = buildLocalCorsHeaders(req);
    const webRes = await handleMcpWebRequest(
      webReq,
      async (r) => {
        const auth = r.headers.get('authorization') || '';
        const bearerJwt = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
        const requiredStaticToken = (process.env.MILESTONE_MCP_HTTP_TOKEN || '').trim();
        if (requiredStaticToken && bearerJwt !== requiredStaticToken) {
          return {
            errorResponse: new Response(
              JSON.stringify({ jsonrpc: '2.0', error: { code: -32001, message: 'Unauthorized' }, id: null }),
              { status: 401, headers: { 'Content-Type': 'application/json' } }
            ),
          };
        }
        const context = await resolveLocalMcpRuntimeContext({
          authMode: 'local_http',
          overrideJwt: requiredStaticToken ? '' : bearerJwt,
        });
        return { context };
      },
      {
        sessions,
        corsHeaders,
        enableJsonResponse: false,
      }
    );
    await sendWebResponse(webRes, res);
  } catch (err) {
    res.writeHead(500, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: err?.message || 'MCP HTTP server error' }));
  }
});

server.listen(PORT, HOST, () => {
  process.stderr.write(
    `${JSON.stringify({ ts: new Date().toISOString(), level: 'info', service: 'mcp-local-http', event: 'listening', url: `http://${HOST}:${PORT}/mcp` })}\n`
  );
});
