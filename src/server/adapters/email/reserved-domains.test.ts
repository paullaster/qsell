import { describe, expect, it, vi } from 'vitest';
import type { EmailMessage, EmailPort } from '@/server/ports/communications';
import { isReservedAddress, ReservedDomainGuard } from './reserved-domains';

const mail = (over: Partial<EmailMessage>): EmailMessage => ({ to: 'a@b.co.ke', subject: 's', html: '<p>x</p>', ...over });

describe('reserved test domains', () => {
  it('recognises addresses that can never be delivered', () => {
    for (const a of ['w1@acme.test', 'x@EXAMPLE.test', 'y@example.com', 'z@host.invalid', 'q@app.local']) expect(isReservedAddress(a)).toBe(true);
    for (const a of ['info@noelsdeliveries.com', 'a@testing.co.ke', 'a@mytest.com']) expect(isReservedAddress(a)).toBe(false);
  });

  it('drops reserved recipients and sends to the rest', async () => {
    const send = vi.fn((m: EmailMessage) => Promise.resolve({ messageId: 'id', provider: 'smtp', m }));
    const port: EmailPort = { name: 'smtp', send };
    await new ReservedDomainGuard(port).send(mail({ to: 'w@acme.test', toMore: ['real@noelsdeliveries.com'], cc: ['c@x.test'], bcc: ['b@real.co.ke'] }));
    expect(send).toHaveBeenCalledOnce();
    expect(send.mock.calls[0]?.[0]).toMatchObject({ to: 'real@noelsdeliveries.com', toMore: [], cc: [], bcc: ['b@real.co.ke'] });
  });

  it('does not send at all when every recipient is reserved', async () => {
    const send = vi.fn();
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const result = await new ReservedDomainGuard({ name: 'smtp', send }).send(mail({ to: 'w@acme.test', cc: ['real@noelsdeliveries.com'] }));
    expect(send).not.toHaveBeenCalled();
    expect(result.messageId).toMatch(/^skipped_/);
  });
});
