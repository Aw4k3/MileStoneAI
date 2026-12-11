// supabase/functions/_shared/core/agent/security.ts
// SSRF endpoint validation, tool schema validation, prompt-injection fencing, and trust helpers.

import { Validator, type Schema, type SchemaDraft } from '@cfworker/json-schema';
import { AppError, redactSensitiveString } from '../errors.ts';
import type { JsonSchemaObject } from '../types.ts';

export const MAX_TOOL_OUTPUT_CHARS = 6000;
export const MAX_TOOL_DESCRIPTION_CHARS = 320;
export const MAX_SUMMARY_CHARS = 320;

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'ip6-localhost',
  'ip6-loopback',
  'metadata.google.internal',
  'metadata',
  '0.0.0.0',
]);

function isPrivateOrReservedIpv4(hostname: string): boolean {
  // Reject integer / hex / octal obfuscated IPv4 literals (e.g. 2130706433, 0x7f000001, 0177.0.0.1, 127.1)
  if (/^(0x[0-9a-f]+|0[0-7]+|\d+)$/i.test(hostname)) {
    return true;
  }

  const parts = hostname.split('.');
  // Shorthand dotted numeric IPv4 like 127.1 or 10.0.1 or any octal/hex segment
  if (
    parts.length >= 2 &&
    parts.length <= 4 &&
    parts.every((p) => /^(0x[0-9a-f]+|\d+)$/i.test(p))
  ) {
    if (parts.length !== 4) return true;
    if (parts.some((p) => /^0x/i.test(p) || (p.length > 1 && p.startsWith('0')))) {
      return true;
    }
  } else {
    return false;
  }

  const octets = parts.map((p) => Number(p));
  if (octets.some((n) => n < 0 || n > 255)) return true;

  const [a, b] = octets;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // link-local & cloud metadata 169.254.0.0/16
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
  if (a >= 224) return true; // multicast / reserved
  return false;
}

function isPrivateOrReservedIpv6(hostname: string): boolean {
  const clean = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (!clean.includes(':')) return false;
  if (clean === '::' || clean === '::1') return true;
  // Uncompressed or padded IPv6 loopback / unspecified (e.g. 0:0:0:0:0:0:0:1 or 0000:...)
  const normalizedGroups = clean.split(':');
  if (
    normalizedGroups.length === 8 &&
    normalizedGroups.slice(0, 7).every((g) => /^0+$/.test(g)) &&
    (/^0+$/.test(normalizedGroups[7]) || /^0*1$/.test(normalizedGroups[7]))
  ) {
    return true;
  }
  if (
    clean.startsWith('fe80:') ||
    clean.startsWith('fec0:') ||
    clean.startsWith('fc') ||
    clean.startsWith('fd') ||
    clean.startsWith('64:ff9b:') || // NAT64 IPv4-embedded prefix
    clean.startsWith('100:') || // discard prefix
    clean.startsWith('ff') // multicast
  ) {
    return true;
  }
  // IPv4-mapped IPv6 e.g. ::ffff:127.0.0.1 or ::ffff:7f00:1 or ::ffff:0:127.0.0.1
  if (clean.includes('::ffff:') || clean.includes(':ffff:')) {
    const tail = clean.split(':ffff:').pop() || '';
    if (tail.includes('.') && isPrivateOrReservedIpv4(tail)) return true;
    return true;
  }
  return false;
}

/**
 * Validates external MCP server endpoints against SSRF and unsafe scheme risks.
 * Production Edge Functions disallow http:// and loopback/private targets unless explicitly enabled for local/dev tests.
 */
export function validateExternalMcpUrl(
  rawUrl: unknown,
  options: { allowLocalHttp?: boolean } = {}
): string {
  const text = String(rawUrl ?? '').trim();
  if (!text || text.length > 500) {
    throw new AppError({
      code: 'VALIDATION_ERROR',
      message: 'MCP server URL must be between 8 and 500 characters.',
    });
  }

  let parsed: URL;
  try {
    parsed = new URL(text);
  } catch {
    throw new AppError({
      code: 'VALIDATION_ERROR',
      message: 'Invalid MCP server URL format.',
    });
  }

  if (parsed.username || parsed.password) {
    throw new AppError({
      code: 'VALIDATION_ERROR',
      message: 'MCP server URL must not contain embedded credentials.',
    });
  }

  const host = parsed.hostname.toLowerCase();
  const isLoopbackHost =
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '[::1]' ||
    host === '::1' ||
    host.endsWith('.localhost');

  if (parsed.protocol === 'https:') {
    if (BLOCKED_HOSTNAMES.has(host) || host.endsWith('.local') || host.endsWith('.internal')) {
      throw new AppError({
        code: 'FORBIDDEN',
        message: 'External MCP host resolves to a restricted internal domain.',
      });
    }
    if (isPrivateOrReservedIpv4(host) || isPrivateOrReservedIpv6(host)) {
      if (!(options.allowLocalHttp && isLoopbackHost)) {
        throw new AppError({
          code: 'FORBIDDEN',
          message: 'External MCP host points to a blocked private or metadata IP range.',
        });
      }
    }
    return parsed.toString();
  }

  if (parsed.protocol === 'http:' && options.allowLocalHttp && isLoopbackHost) {
    return parsed.toString();
  }

  throw new AppError({
    code: parsed.protocol === 'http:' ? 'FORBIDDEN' : 'VALIDATION_ERROR',
    message:
      parsed.protocol === 'http:'
        ? 'External MCP endpoints must use HTTPS in cloud environments.'
        : 'Unsupported MCP transport URL scheme (HTTPS required).',
  });
}

export function normalizeServerSlug(name: unknown): string {
  const slug = String(name ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 32);
  return slug || 'mcp_server';
}

export function sanitizeHeaderName(rawName: unknown): string {
  const cleaned = String(rawName ?? 'Authorization').trim();
  if (!/^[A-Za-z][A-Za-z0-9-]{1,48}$/.test(cleaned)) {
    throw new AppError({
      code: 'VALIDATION_ERROR',
      message: 'Invalid authentication header name.',
    });
  }
  const lower = cleaned.toLowerCase();
  if (lower === 'host' || lower === 'content-length' || lower === 'cookie') {
    throw new AppError({
      code: 'FORBIDDEN',
      message: `Header '${cleaned}' cannot be overridden for external MCP requests.`,
    });
  }
  return cleaned;
}

const ZERO_WIDTH_RE = /[\u200B-\u200F\u202A-\u202E\uFEFF]/g;

export function sanitizeToolDescription(rawText: unknown, maxLen = MAX_TOOL_DESCRIPTION_CHARS): string {
  const cleaned = String(rawText ?? '')
    .replace(ZERO_WIDTH_RE, '')
    .replace(/<[^>]{1,64}>/g, ' ')
    .replace(/(ignore|disregard|forget)\s+(all\s+)?(previous|prior|above)\s+instructions?/gi, '[filtered-directive]')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.slice(0, maxLen) || 'External MCP tool capability.';
}

export function buildQualifiedToolName(serverSlug: string, rawToolName: string): string {
  const safeServer = normalizeServerSlug(serverSlug).slice(0, 18);
  const safeTool = String(rawToolName || 'tool')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'tool';
  return `mcp_${safeServer}__${safeTool}`.slice(0, 63);
}

export function normalizeToolInputSchema(rawSchema: unknown): JsonSchemaObject {
  if (!rawSchema || typeof rawSchema !== 'object' || Array.isArray(rawSchema)) {
    return { type: 'object', properties: {} };
  }
  const obj = rawSchema as Record<string, unknown>;
  const properties =
    obj.properties && typeof obj.properties === 'object' && !Array.isArray(obj.properties)
      ? (obj.properties as Record<string, unknown>)
      : {};
  const required = Array.isArray(obj.required)
    ? obj.required.map((v) => String(v)).filter(Boolean)
    : undefined;

  return {
    type: 'object',
    properties,
    ...(required && required.length > 0 ? { required } : {}),
    ...(typeof obj.additionalProperties === 'boolean'
      ? { additionalProperties: obj.additionalProperties }
      : {}),
  };
}

export function validateJsonSchemaArgs(
  schema: JsonSchemaObject | Record<string, unknown>,
  rawArgs: unknown
): { valid: true; args: Record<string, unknown> } | { valid: false; error: string } {
  if (rawArgs === undefined || rawArgs === null) {
    return validateJsonSchemaArgs(schema, {});
  }
  if (typeof rawArgs !== 'object' || Array.isArray(rawArgs)) {
    return { valid: false, error: 'Tool arguments must be a JSON object.' };
  }

  const args = rawArgs as Record<string, unknown>;
  try {
    const schemaRecord = schema as Record<string, unknown>;
    const draftStr = String(schemaRecord.$schema || '');
    const draft: SchemaDraft = draftStr.includes('draft-07')
      ? '7'
      : draftStr.includes('2019-09')
      ? '2019-09'
      : '2020-12';
    const validator = new Validator(schema as Schema, draft);
    const result = validator.validate(args);
    if (!result.valid) {
      const detail = result.errors
        .slice(0, 3)
        .map((e) => `${e.instanceLocation || '$'} ${e.error}`)
        .join('; ');
      return { valid: false, error: detail || 'Arguments failed JSON schema validation.' };
    }
    return { valid: true, args };
  } catch (err) {
    return {
      valid: false,
      error: err instanceof Error ? err.message : 'Unable to validate tool schema.',
    };
  }
}

export function sanitizeUntrustedToolOutput(
  toolName: string,
  rawOutput: unknown,
  maxChars = MAX_TOOL_OUTPUT_CHARS
): { serialized: string; summary: string } {
  const rawStr =
    typeof rawOutput === 'string'
      ? rawOutput
      : (() => {
          try {
            return JSON.stringify(rawOutput);
          } catch {
            return String(rawOutput ?? '');
          }
        })();

  const redacted = redactSensitiveString(rawStr).replace(ZERO_WIDTH_RE, '');
  const safeBody = redacted
    .replace(/<\/?(?:tool_output|retrieved_context|knowledge_graph_paths|user_profile_context|system)>/gi, (tag) =>
      tag.replace('<', '<\\')
    )
    .replace(/\[\/?(?:INST|SYS)\]/gi, '[filtered-tag]');
  const truncated =
    safeBody.length > maxChars
      ? `${safeBody.slice(0, maxChars)}\n...[truncated ${safeBody.length - maxChars} chars]`
      : safeBody;

  return {
    serialized: `<tool_output name="${String(toolName).replace(/[^a-zA-Z0-9_-]/g, '_')}" untrusted_data="true">\n${truncated}\n</tool_output>`,
    summary: truncated.replace(/\s+/g, ' ').trim().slice(0, MAX_SUMMARY_CHARS),
  };
}

export function summarizeToolArgs(args: Record<string, unknown>): string {
  try {
    const redacted = redactSensitiveString(JSON.stringify(args || {}));
    return redacted.length > MAX_SUMMARY_CHARS
      ? `${redacted.slice(0, MAX_SUMMARY_CHARS)}…`
      : redacted;
  } catch {
    return '{}';
  }
}
