import { describe, expect, it } from 'vitest';
import { firstName, personalise, readAudience, readCampaign, readCampaignFilter, smsText } from './crm-campaigns';

const ID = '0b6d6a0e-3a4f-4c75-8f0e-2f6a1c1d9a11';

describe('readCampaign', () => {
  it('reads a text with its closing words and no email fields', () => {
    expect(readCampaign({ name: 'Eid offer', channel: 'sms', body: 'Hello {name}, 10% off this week.', footer: 'Reply STOP to stop.', subject: 'ignored' })).toMatchObject({ ok: true, value: { channel: 'sms', subject: null, footer: 'Reply STOP to stop.', whatsappTemplateId: null, sendOn: null } });
  });
  it('needs a subject for an email, an approved template for WhatsApp, and words for the rest', () => {
    expect(readCampaign({ name: 'x', channel: 'email', body: 'Hi' }).ok).toBe(false);
    expect(readCampaign({ name: 'x', channel: 'email', body: 'Hi', subject: 'News' }).ok).toBe(true);
    expect(readCampaign({ name: 'x', channel: 'whatsapp' }).ok).toBe(false);
    expect(readCampaign({ name: 'x', channel: 'whatsapp', whatsappTemplateId: ID, whatsappParams: ['{name}'] })).toMatchObject({ ok: true, value: { body: null, whatsappParams: ['{name}'] } });
    expect(readCampaign({ name: 'x', channel: 'sms', body: ' ' }).ok).toBe(false);
    expect(readCampaign({ name: ' ', channel: 'sms', body: 'x' }).ok).toBe(false);
    expect(readCampaign({ name: 'x', channel: 'pigeon', body: 'x' }).ok).toBe(false);
  });
  it('refuses a text that is too long for the closing words to fit, and a time without a day', () => {
    expect(readCampaign({ name: 'x', channel: 'sms', body: 'a'.repeat(470), footer: 'Reply STOP to stop.' }).ok).toBe(false);
    expect(readCampaign({ name: 'x', channel: 'sms', body: 'a'.repeat(400), footer: 'Reply STOP.' }).ok).toBe(true);
    expect(readCampaign({ name: 'x', channel: 'sms', body: 'x', sendTime: '09:00' }).ok).toBe(false);
    expect(readCampaign({ name: 'x', channel: 'sms', body: 'x', sendOn: '2027-02-30' }).ok).toBe(false);
    expect(readCampaign({ name: 'x', channel: 'sms', body: 'x', sendOn: '2027-03-10', sendTime: '14:30' })).toMatchObject({ ok: true, value: { sendOn: '2027-03-10', sendMinute: 870 } });
    expect(readCampaign({ name: 'x', channel: 'sms', body: 'x', sendOn: '2027-03-10' })).toMatchObject({ ok: true, value: { sendMinute: 480 } });
  });
});

describe('audience and wording', () => {
  it('reads the filters the company can use and refuses the rest', () => {
    expect(readAudience({ accountType: 'credit', groupId: ID, city: ' Nakuru ' })).toEqual({ ok: true, value: { accountType: 'credit', groupId: ID, city: 'Nakuru' } });
    expect(readAudience({})).toEqual({ ok: true, value: {} });
    expect(readAudience({ accountType: 'gold' }).ok).toBe(false);
    expect(readAudience({ groupId: 'x' }).ok).toBe(false);
  });
  it('puts a first name in, and closes a text', () => {
    expect(firstName('  Wanjiru   Kamau ')).toBe('Wanjiru');
    expect(personalise('Hello {name}, hello again {name}', 'Wafula Barasa')).toBe('Hello Wafula, hello again Wafula');
    expect(smsText('Hi {name}.', 'Reply STOP.', 'Njeri W')).toBe('Hi Njeri. Reply STOP.');
    expect(smsText('Hi.', null, 'x')).toBe('Hi.');
  });
  it('starts on everything', () => expect(readCampaignFilter({ status: 'nope' })).toEqual({ query: '', status: '' }));
});
