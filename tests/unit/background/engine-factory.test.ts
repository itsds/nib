import { afterEach, describe, expect, it, vi } from 'vitest';
import { createEngine } from '../../../src/background/engine-factory';

describe('createEngine', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('uses the real engine outside the E2E build', () => {
    vi.stubEnv('MODE', 'production');
    expect(createEngine().kind).toBe('claude');
  });

  it('uses the mock engine in the E2E build (tests never spend money)', () => {
    vi.stubEnv('MODE', 'e2e');
    expect(createEngine().kind).toBe('mock');
  });
});
