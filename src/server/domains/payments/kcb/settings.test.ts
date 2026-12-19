import { describe, expect, it } from 'vitest';
import { kcbBuniSettings, kcbTokenUrl, plainHttpsAddress } from './settings';

describe('kcbTokenUrl', () => {
  it('follows the API base address unless told otherwise', () => {
    expect(kcbTokenUrl('https://uat.example.test', {})).toBe('https://uat.example.test/oauth2/token');
    expect(kcbTokenUrl('https://api.example.test/', null)).toBe('https://api.example.test/oauth2/token');
    expect(kcbTokenUrl('https://api.example.test', { auth: { sameAsApi: true, baseUrl: 'https://other.example.test' } })).toBe('https://api.example.test/oauth2/token');
  });
  it('uses the auth base address when it is not the same', () => {
    expect(kcbTokenUrl('https://api.example.test', { auth: { sameAsApi: false, baseUrl: ' https://accounts.example.test/ ' } })).toBe('https://accounts.example.test/oauth2/token');
  });
  it('falls back to the API address when the saved auth address is unusable', () => {
    expect(kcbTokenUrl('https://api.example.test', { auth: { sameAsApi: false, baseUrl: 'http://accounts.example.test' } })).toBe('https://api.example.test/oauth2/token');
  });
});

describe('plainHttpsAddress', () => {
  it('keeps a plain https address and refuses the rest', () => {
    expect(plainHttpsAddress('https://accounts.example.test/')).toBe('https://accounts.example.test');
    for (const bad of ['http://a.test', 'https://u:p@a.test', 'https://a.test/?x=1', 'https://a.test/#f', 'nonsense', 42, '']) expect(plainHttpsAddress(bad)).toBe('');
  });
});

describe('kcbBuniSettings auth', () => {
  it('is the same as the API address by default', () => {
    expect(kcbBuniSettings({}).auth).toEqual({ sameAsApi: true, baseUrl: '' });
    expect(kcbBuniSettings({ auth: { sameAsApi: false, baseUrl: 'https://a.test' } }).auth).toEqual({ sameAsApi: false, baseUrl: 'https://a.test' });
  });
});
