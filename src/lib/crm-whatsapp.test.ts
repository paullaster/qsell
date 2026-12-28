import { describe, expect, it } from 'vitest';
import { canAdvance, parseWebhook, readTemplateChoice, renderTemplate, templateParamCount, templateStatusOf, withinWindow } from './crm-whatsapp';

const post = (value: Record<string, unknown>) => ({ object: 'whatsapp_business_account', entry: [{ id: 'waba', changes: [{ field: 'messages', value: { metadata: { phone_number_id: 'PN1', display_phone_number: '254700000000' }, ...value } }] }] });

describe('the 24-hour window', () => {
  it('is open for a day after the customer last wrote, and never before they have', () => {
    const now = new Date('2027-03-02T12:00:00Z');
    expect(withinWindow(new Date('2027-03-01T13:00:00Z'), now)).toBe(true);
    expect(withinWindow(new Date('2027-03-01T11:59:00Z'), now)).toBe(false);
    expect(withinWindow(null, now)).toBe(false);
  });
});

describe('parseWebhook', () => {
  it('reads text, a picture with its caption, and a kind it cannot show, with the sender’s name', () => {
    const r = parseWebhook(post({ contacts: [{ wa_id: '254712345678', profile: { name: 'Wanjiru' } }], messages: [
      { from: '254712345678', id: 'wamid.1', timestamp: '1798000000', type: 'text', text: { body: 'Hello' } },
      { from: '254712345678', id: 'wamid.2', timestamp: '1798000001', type: 'image', image: { id: 'MEDIA1', mime_type: 'image/jpeg', caption: 'Torn bag' } },
      { from: '254712345678', id: 'wamid.3', timestamp: '1798000002', type: 'audio', audio: { id: 'A1' } },
    ] }), 'PN1');
    expect(r.messages.map((m) => [m.kind, m.body, m.address, m.displayName])).toEqual([['text', 'Hello', '+254712345678', 'Wanjiru'], ['image', 'Torn bag', '+254712345678', 'Wanjiru'], ['other', 'A voice message was sent', '+254712345678', 'Wanjiru']]);
    expect(r.messages[1]).toMatchObject({ mediaId: 'MEDIA1', mime: 'image/jpeg' });
  });
  it('ignores a post for another number, a message with no id or sender, and an empty text', () => {
    expect(parseWebhook(post({ messages: [{ from: '254712345678', id: 'x', type: 'text', text: { body: 'hi' } }] }), 'OTHER').messages).toHaveLength(0);
    expect(parseWebhook(post({ messages: [{ from: '254712345678', type: 'text', text: { body: 'hi' } }, { from: 'abc', id: 'y', type: 'text', text: { body: 'hi' } }, { from: '254712345678', id: 'z', type: 'text', text: { body: '  ' } }] }), 'PN1').messages).toHaveLength(0);
    expect(parseWebhook('nonsense', 'PN1')).toEqual({ messages: [], statuses: [] });
  });
  it('reads delivery reports and the reason of a failed one', () => {
    const r = parseWebhook(post({ statuses: [{ id: 'wamid.9', status: 'delivered' }, { id: 'wamid.8', status: 'failed', errors: [{ title: 'Message undeliverable' }] }, { id: 'wamid.7', status: 'weird' }] }), 'PN1');
    expect(r.statuses).toEqual([{ providerMessageId: 'wamid.9', status: 'delivered', error: null }, { providerMessageId: 'wamid.8', status: 'failed', error: 'Message undeliverable' }]);
  });
  it('ignores a time in the future', () => {
    expect(parseWebhook(post({ messages: [{ from: '254712345678', id: 'f', timestamp: '99999999999', type: 'text', text: { body: 'x' } }] }), 'PN1').messages[0]?.at).toBeNull();
  });
});

describe('templates', () => {
  it('counts and fills the values of a template', () => {
    expect(templateParamCount('Hello {{1}}, your order {{2}} is ready')).toBe(2);
    expect(templateParamCount('No values')).toBe(0);
    expect(renderTemplate('Hello {{1}}, order {{2}} is ready', ['Njeri', 'A-12'])).toBe('Hello Njeri, order A-12 is ready');
  });
  it('needs every value filled in', () => {
    expect(readTemplateChoice({ params: ['Njeri', 'A-12'] }, 'Hello {{1}}, {{2}}').ok).toBe(true);
    expect(readTemplateChoice({ params: ['Njeri'] }, 'Hello {{1}}, {{2}}').ok).toBe(false);
    expect(readTemplateChoice({ params: [' '] }, 'Hello {{1}}').ok).toBe(false);
    expect(readTemplateChoice({}, 'No values')).toEqual({ ok: true, value: { params: [] } });
  });
  it('reads the provider’s status words', () => {
    expect(templateStatusOf('APPROVED')).toBe('approved');
    expect(templateStatusOf('pending')).toBe('pending');
    expect(templateStatusOf('REJECTED')).toBe('rejected');
    expect(templateStatusOf('PAUSED')).toBe('other');
  });
});

describe('delivery order', () => {
  it('only moves a message forward, and a failure cannot undo a delivery', () => {
    expect(canAdvance('sent', 'delivered')).toBe(true);
    expect(canAdvance('delivered', 'sent')).toBe(false);
    expect(canAdvance('read', 'delivered')).toBe(false);
    expect(canAdvance('sent', 'failed')).toBe(true);
    expect(canAdvance('delivered', 'failed')).toBe(false);
  });
});
