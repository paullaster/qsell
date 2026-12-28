import { describe, expect, it } from 'vitest';
import { parseMetaSocial, parseTelegram, readConnection, replyAllowed } from './crm-social';

describe('parseTelegram', () => {
  const update = (m: Record<string, unknown>) => ({ update_id: 1, message: { message_id: 7, date: 1798000000, chat: { id: 555, type: 'private' }, from: { first_name: 'Wanjiru', last_name: 'Kamau', is_bot: false }, ...m } });
  it('reads a private text with the sender’s name and a stable id', () => {
    expect(parseTelegram(update({ text: 'Hello' }))).toMatchObject({ address: '555', displayName: 'Wanjiru Kamau', providerMessageId: '555:7', kind: 'text', body: 'Hello' });
  });
  it('takes a caption, names what else was sent, and ignores groups, bots and nonsense', () => {
    expect(parseTelegram(update({ photo: [{}], caption: 'Torn bag' }))).toMatchObject({ kind: 'text', body: 'Torn bag' });
    expect(parseTelegram(update({ voice: {} }))).toMatchObject({ kind: 'other', body: 'A voice message was sent' });
    expect(parseTelegram(update({ text: 'x', chat: { id: 1, type: 'group' } }))).toBeNull();
    expect(parseTelegram(update({ text: 'x', from: { is_bot: true } }))).toBeNull();
    expect(parseTelegram('nonsense')).toBeNull();
    expect(parseTelegram({ message: { chat: { id: 1, type: 'private' }, text: 'x' } })).toBeNull();
  });
});

describe('parseMetaSocial', () => {
  const post = (object: string, messaging: unknown[]) => ({ object, entry: [{ id: 'PAGE1', messaging }] });
  it('reads a customer’s text and a picture, and skips echoes, reports and other accounts', () => {
    const r = parseMetaSocial(post('page', [
      { sender: { id: 'U1' }, timestamp: 1798000000000, message: { mid: 'm1', text: 'Hi there' } },
      { sender: { id: 'U1' }, message: { mid: 'm2', attachments: [{ type: 'image' }] } },
      { sender: { id: 'PAGE1' }, message: { mid: 'm3', text: 'our own' } },
      { sender: { id: 'U1' }, message: { mid: 'm4', text: 'echo', is_echo: true } },
      { sender: { id: 'U1' }, delivery: { mids: ['m1'] } },
    ]), 'page', 'PAGE1');
    expect(r.map((m) => [m.providerMessageId, m.kind, m.body])).toEqual([['m1', 'text', 'Hi there'], ['m2', 'other', 'A picture or a file was sent']]);
    expect(parseMetaSocial(post('page', [{ sender: { id: 'U1' }, message: { mid: 'x', text: 'hi' } }]), 'page', 'OTHER')).toEqual([]);
    expect(parseMetaSocial(post('instagram', [{ sender: { id: 'U1' }, message: { mid: 'x', text: 'hi' } }]), 'page', 'PAGE1')).toEqual([]);
  });
});

describe('readConnection', () => {
  it('needs every secret the first time, keeps saved ones after, and checks the shapes', () => {
    expect(readConnection('telegram', { name: 'Bot' }, []).ok).toBe(false);
    expect(readConnection('telegram', { name: 'Bot', botToken: 'abc' }, []).ok).toBe(false);
    expect(readConnection('telegram', { name: 'Bot', botToken: '123456789:AAEhBOweik6ad9r_QXMENQjcrGbqCr4K-RA' }, [])).toMatchObject({ ok: true, value: { secrets: { botToken: '123456789:AAEhBOweik6ad9r_QXMENQjcrGbqCr4K-RA' } } });
    expect(readConnection('telegram', { name: 'Bot2' }, ['botToken'])).toMatchObject({ ok: true, value: { secrets: {} } });
    expect(readConnection('messenger', { name: 'Page', pageId: 'abc', accessToken: 't', appSecret: 's' }, []).ok).toBe(false);
    expect(readConnection('messenger', { name: 'Page', pageId: '1000000001', accessToken: 't', appSecret: 's' }, [])).toMatchObject({ ok: true, value: { settings: { pageId: '1000000001', apiVersion: 'v21.0' } } });
    expect(readConnection('instagram', { name: 'IG', accountId: '1000000001', apiVersion: 'latest', accessToken: 't', appSecret: 's' }, []).ok).toBe(false);
  });
});

describe('replyAllowed', () => {
  it('limits Messenger and Instagram to a day after the customer wrote, and does not limit Telegram or web chat', () => {
    const now = new Date('2027-03-02T12:00:00Z');
    expect(replyAllowed('messenger', new Date('2027-03-01T13:00:00Z'), now)).toBe(true);
    expect(replyAllowed('instagram', new Date('2027-03-01T11:00:00Z'), now)).toBe(false);
    expect(replyAllowed('messenger', null, now)).toBe(false);
    expect(replyAllowed('telegram', null, now)).toBe(true);
    expect(replyAllowed('web_chat', null, now)).toBe(true);
  });
});
