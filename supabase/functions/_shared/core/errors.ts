// supabase/functions/_shared/core/errors.ts
// Unified error hierarchy, user-safe message mapping, and secret-redacting structured logger.

export type ErrorCode =
  | 'VALIDATION_ERROR'
  | 'AUTH_ERROR'
  | 'FORBIDDEN'
  | 'RATE_LIMITED'
  | 'PROVIDER_ERROR'
  | 'TIMEOUT_ERROR'
  | 'CONFIGURATION_ERROR'
  | 'INTERNAL_ERROR';

const CODE_TO_STATUS: Record<ErrorCode, number> = {
  VALIDATION_ERROR: 400,
  AUTH_ERROR: 401,
  FORBIDDEN: 403,
  RATE_LIMITED: 429,
  PROVIDER_ERROR: 502,
  TIMEOUT_ERROR: 504,
  CONFIGURATION_ERROR: 500,
  INTERNAL_ERROR: 500,
};

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  readonly retryable: boolean;
  readonly publicMessage: string;

  constructor(opts: {
    code: ErrorCode;
    message: string;
    publicMessage?: string;
    status?: number;
    retryable?: boolean;
    cause?: unknown;
  }) {
    super(opts.message);
    this.name = 'AppError';
    this.code = opts.code;
    this.status = opts.status ?? CODE_TO_STATUS[opts.code] ?? 500;
    this.retryable = opts.retryable ?? (opts.code === 'RATE_LIMITED' || opts.code === 'TIMEOUT_ERROR' || opts.code === 'PROVIDER_ERROR');
    this.publicMessage = opts.publicMessage ?? extractPublicErrorMessage(opts.message);
    if (opts.cause !== undefined) {
      (this as { cause?: unknown }).cause = opts.cause;
    }
  }
}

export function isAppError(err: unknown): err is AppError {
  return err instanceof AppError || (typeof err === 'object' && err !== null && (err as { name?: string }).name === 'AppError');
}

export function extractPublicErrorMessage(raw: unknown): string {
  const msg = raw instanceof Error ? raw.message : String(raw || '');
  if (!msg) return 'Temporarily unable to reach the AI service. Please try again.';
  if (/timeout|timed out|abort/i.test(msg)) {
    return 'The request took a bit too long. Please try again.';
  }
  if (/429|quota|rate.?limit|503|high demand|All Gemini models failed|Gemini API Error/i.test(msg)) {
    return 'The AI service is experiencing brief high demand. Please retry in a moment.';
  }
  if (/404|NOT_FOUND/i.test(msg)) {
    return 'The AI service is refreshing its model routing. Please try again.';
  }
  return redactSensitiveString(msg);
}

const SENSITIVE_FIELD_RE = /(api[-_]?key|secret|token|authorization|password|cookie|private[-_]?key|service[-_]?role)/i;

export function redactSensitiveString(input: string): string {
  return String(input)
    .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [REDACTED]')
    .replace(/AIza[0-9A-Za-z\-_]{20,}/g, '[REDACTED_API_KEY]')
    .replace(/([?&]key=)[^&\s"']+/gi, '$1[REDACTED]')
    .replace(/sb_(publishable|secret)_[A-Za-z0-9\-_]+/gi, 'sb_$1_[REDACTED]')
    .replace(/eyJ[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]*/g, '[REDACTED_JWT]');
}

export function redactSensitiveData(value: unknown, depth = 0): unknown {
  if (depth > 5) return '[TRUNCATED]';
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') return redactSensitiveString(value);
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (value instanceof Error) {
    return {
      name: value.name,
      message: redactSensitiveString(value.message),
      ...(isAppError(value) ? { code: value.code, status: value.status } : {}),
    };
  }
  if (Array.isArray(value)) {
    return value.slice(0, 50).map((item) => redactSensitiveData(item, depth + 1));
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_FIELD_RE.test(k)) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = redactSensitiveData(v, depth + 1);
      }
    }
    return out;
  }
  return String(value);
}

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface StructuredLogger {
  debug(event: string, meta?: Record<string, unknown>): void;
  info(event: string, meta?: Record<string, unknown>): void;
  warn(event: string, meta?: Record<string, unknown>): void;
  error(event: string, meta?: Record<string, unknown>): void;
}

export function createLogger(
  service: string,
  sink: (level: LogLevel, line: string) => void = (level, line) => {
    if (level === 'error') console.error(line);
    else if (level === 'warn') console.warn(line);
    else console.log(line);
  }
): StructuredLogger {
  const emit = (level: LogLevel, event: string, meta?: Record<string, unknown>) => {
    const record = {
      ts: new Date().toISOString(),
      level,
      service,
      event: redactSensitiveString(event),
      ...(meta ? (redactSensitiveData(meta) as Record<string, unknown>) : {}),
    };
    sink(level, JSON.stringify(record));
  };

  return {
    debug: (event, meta) => emit('debug', event, meta),
    info: (event, meta) => emit('info', event, meta),
    warn: (event, meta) => emit('warn', event, meta),
    error: (event, meta) => emit('error', event, meta),
  };
}
