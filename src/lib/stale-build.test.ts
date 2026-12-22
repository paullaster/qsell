import { describe, expect, it } from 'vitest';
import { isStaleBuildError, shouldReload } from './stale-build';

describe('stale build errors', () => {
  it('recognises a chunk that failed to load', () => {
    expect(isStaleBuildError({ message: 'Failed to load chunk /_next/static/chunks/a.js from module 1' })).toBe(true);
    expect(isStaleBuildError({ name: 'ChunkLoadError', message: 'x' })).toBe(true);
    expect(isStaleBuildError({ message: 'Loading chunk 12 failed.' })).toBe(true);
  });
  it('leaves other errors alone', () => {
    expect(isStaleBuildError({ message: 'Cannot read properties of undefined' })).toBe(false);
  });
  it('reloads at most once a minute', () => {
    expect(shouldReload(null, 1000)).toBe(true);
    expect(shouldReload(1000, 30_000)).toBe(false);
    expect(shouldReload(1000, 62_000)).toBe(true);
  });
});
