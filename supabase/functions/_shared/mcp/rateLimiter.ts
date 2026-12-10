// supabase/functions/_shared/mcp/rateLimiter.ts
// Sliding-window rate limiter shared across MCP transports (HTTP Edge, local HTTP, stdio).

export const DEFAULT_RATE_WINDOW_MS = 60_000;
export const DEFAULT_MCP_MAX_REQUESTS_PER_MINUTE = 45;

export interface RateLimitDecision {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
  limit: number;
}

/**
 * In-memory bounded sliding-window rate limiter keyed by authenticated subject + scope.
 * Prevents excessive tool invocation bursts without external Redis dependencies.
 */
export class SlidingWindowRateLimiter {
  private readonly buckets = new Map<string, number[]>();
  private readonly maxKeys: number;

  constructor(maxKeys = 1000) {
    this.maxKeys = maxKeys;
  }

  check(
    subjectKey: string,
    maxRequests = DEFAULT_MCP_MAX_REQUESTS_PER_MINUTE,
    windowMs = DEFAULT_RATE_WINDOW_MS,
    nowMs = Date.now()
  ): RateLimitDecision {
    const safeKey = String(subjectKey || 'anonymous').slice(0, 128);
    const cutoff = nowMs - windowMs;

    if (this.buckets.size > this.maxKeys) {
      for (const [key, timestamps] of this.buckets.entries()) {
        const active = timestamps.filter((ts) => ts > cutoff);
        if (active.length === 0) {
          this.buckets.delete(key);
        } else {
          this.buckets.set(key, active);
        }
      }
    }

    const recent = (this.buckets.get(safeKey) || []).filter((ts) => ts > cutoff);
    if (recent.length >= maxRequests) {
      const oldest = recent[0] ?? nowMs;
      const retryAfterSeconds = Math.max(1, Math.ceil((oldest + windowMs - nowMs) / 1000));
      return {
        allowed: false,
        remaining: 0,
        retryAfterSeconds,
        limit: maxRequests,
      };
    }

    recent.push(nowMs);
    this.buckets.set(safeKey, recent);

    return {
      allowed: true,
      remaining: Math.max(0, maxRequests - recent.length),
      retryAfterSeconds: 0,
      limit: maxRequests,
    };
  }

  reset(subjectKey?: string): void {
    if (subjectKey) {
      this.buckets.delete(subjectKey);
    } else {
      this.buckets.clear();
    }
  }
}

export const sharedMcpRateLimiter = new SlidingWindowRateLimiter();
