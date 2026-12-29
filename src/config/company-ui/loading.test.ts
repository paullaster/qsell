import { describe, expect, it } from 'vitest';
import { DEFAULT_LOADING_SETTINGS, resolveLoadingSettings } from './loading';

describe('loading settings', () => {
  it('uses the defaults for anything missing or damaged', () => {
    expect(resolveLoadingSettings(undefined)).toEqual(DEFAULT_LOADING_SETTINGS);
    expect(resolveLoadingSettings({ delayMs: 'soon', topBar: 'yes' })).toEqual(DEFAULT_LOADING_SETTINGS);
  });
  it('keeps real choices, clamps numbers, and lets a company switch a loader off', () => {
    expect(resolveLoadingSettings({ delayMs: 99_999, minVisibleMs: -4, topBar: false, screenLoader: false })).toEqual({ delayMs: 2000, minVisibleMs: 0, topBar: false, screenLoader: false });
  });
});
