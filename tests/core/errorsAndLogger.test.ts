import { describe, expect, it } from 'vitest';
import {
  AppError,
  createLogger,
  extractPublicErrorMessage,
  redactSensitiveString,
} from '../../supabase/functions/_shared/core/errors.ts';

describe('Errors & Secret-Redacting Structured Logger', () => {
  it('redacts API keys, bearer JWTs, and query keys before logging', () => {
    const emitted: string[] = [];
    const logger = createLogger('test-service', (_level, line) => emitted.push(line));

    logger.warn('upstream_failure', {
      authorization: 'Bearer secret.jwt.token',
      apiKey: 'AIzaSyD1234567890ABCDEFGHIJKLMNOPQRST',
      url: 'https://generativelanguage.googleapis.com/v1beta/models?key=AIzaSyTestSecretKey1234567890',
      nested: { token: 'secret-value', safeField: 'gemini-3.5-flash' },
    });

    expect(emitted).toHaveLength(1);
    const parsed = JSON.parse(emitted[0]);
    expect(parsed.service).toBe('test-service');
    expect(parsed.authorization).toBe('[REDACTED]');
    expect(parsed.apiKey).toBe('[REDACTED]');
    expect(parsed.url).not.toContain('AIzaSy');
    expect(parsed.nested.token).toBe('[REDACTED]');
    expect(parsed.nested.safeField).toBe('gemini-3.5-flash');

    const cleaned = redactSensitiveString('Bearer eyJhbGci.eyJzdWI.sig failed with AIzaSyAbcdef123456789012345');
    expect(cleaned).not.toContain('eyJhbGci');
    expect(cleaned).not.toContain('AIzaSy');
  });

  it('maps technical errors to user-safe public messages', () => {
    expect(extractPublicErrorMessage(new Error('Request abort timeout'))).toContain('too long');
    expect(extractPublicErrorMessage('HTTP 429 rate limit exceeded')).toContain('high demand');
    const appErr = new AppError({
      code: 'VALIDATION_ERROR',
      message: 'Missing goal',
    });
    expect(appErr.status).toBe(400);
    expect(appErr.retryable).toBe(false);
  });
});
