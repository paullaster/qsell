import { describe, expect, it } from 'vitest';
import { redactHeaders, sealSecrets } from '@/server/domains/payments/engine/redact';

describe('what the call audit seals', () => {
  it('replaces a credential in a JSON body and leaves everything else as it was', () => {
    const body = '{"consumer_key":"ck-1","consumer_secret":"cs-1","phone":"254711000111","amount": 5}';
    const out = sealSecrets(body);
    expect(out).not.toContain('cs-1');
    expect(out).not.toContain('ck-1');
    expect(JSON.parse(out)).toMatchObject({ phone: '254711000111', amount: 5 });
  });

  it('returns a body with no credential byte for byte, spacing and order included', () => {
    const body = '{ "b" : 1,\n  "a":"  spaced  " }';
    expect(sealSecrets(body)).toBe(body);
    expect(sealSecrets('plain text, not JSON')).toBe('plain text, not JSON');
  });

  it('replaces the credential values of a form body or a query', () => {
    expect(sealSecrets('grant_type=client_credentials&client_secret=abc&username=x')).toBe('grant_type=client_credentials&client_secret=[REDACTED]&username=x');
    expect(sealSecrets('a=1&access_token=zzz')).toBe('a=1&access_token=[REDACTED]');
  });

  it('replaces every header that carries a credential, whatever the service calls it, and keeps a signature', () => {
    const out = redactHeaders({ Authorization: 'Basic x', 'X-Auth-Token': 't', apiKey: 'k', 'X-Secret': 's', Cookie: 'c', 'Set-Cookie': 'c', Signature: 'SIG==', 'Content-Type': 'application/json', Server: 'nginx' });
    expect(out).toMatchObject({ Authorization: '[REDACTED]', 'X-Auth-Token': '[REDACTED]', apiKey: '[REDACTED]', 'X-Secret': '[REDACTED]', Cookie: '[REDACTED]', 'Set-Cookie': '[REDACTED]', Signature: 'SIG==', 'Content-Type': 'application/json', Server: 'nginx' });
  });
});
