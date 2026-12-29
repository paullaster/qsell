import { describe, expect, it } from 'vitest';
import { DEFAULT_FEEDBACK_SETTINGS, resolveFeedbackSettings } from '@/config/company-ui/feedback';
import { EMPTY_FEEDBACK, durationFor, isDialog, reduceFeedback, visibleToasts, type FeedbackInput, type FeedbackState } from './model';

const s = DEFAULT_FEEDBACK_SETTINGS;
let counter = 0;
const add = (state: FeedbackState, input: FeedbackInput, now = 1000) => {
  counter += 1;
  return reduceFeedback(state, { type: 'add', id: `m${String(counter)}`, input, now, settings: s });
};

describe('feedback settings', () => {
  it('falls back to the default for anything missing or damaged', () => {
    expect(resolveFeedbackSettings(null)).toEqual(s);
    expect(resolveFeedbackSettings({ position: 'middle', maxVisible: 'many', durationMs: { error: 'soon', success: 'x' } })).toEqual(s);
  });
  it('keeps valid choices and clamps numbers into their range', () => {
    const r = resolveFeedbackSettings({ position: 'top-center', density: 'compact', maxVisible: 99, historySize: 1, durationMs: { success: 100, error: 12_000, info: 0 }, sound: true });
    expect(r.position).toBe('top-center');
    expect(r.density).toBe('compact');
    expect(r.maxVisible).toBe(6);
    expect(r.historySize).toBe(10);
    expect(r.durationMs).toEqual({ success: 1500, info: 0, warning: 9000, error: 12_000 });
    expect(r.sound).toBe(true);
  });
});

describe('feedback model', () => {
  it('sends fatal and modal messages to the dialog queue and the rest to toasts', () => {
    let st = add(EMPTY_FEEDBACK, { kind: 'success', title: 'Saved' });
    st = add(st, { kind: 'fatal', title: 'Payment could not be completed' });
    st = add(st, { kind: 'warning', title: 'Delete the invoice?', modal: true });
    expect(st.toasts.map((t) => t.title)).toEqual(['Saved']);
    expect(st.dialogs.map((t) => t.title)).toEqual(['Payment could not be completed', 'Delete the invoice?']);
    expect(isDialog({ kind: 'error' })).toBe(false);
  });
  it('turns the same message arriving again into one message with a count and a fresh timer', () => {
    let st = add(EMPTY_FEEDBACK, { kind: 'error', title: 'Could not save', message: 'Try again' });
    st = add(st, { kind: 'error', title: 'Could not save', message: 'Try again' }, 2000);
    expect(st.toasts).toHaveLength(1);
    expect(st.toasts[0]).toMatchObject({ count: 2, revision: 1, at: 2000 });
    st = add(st, { kind: 'error', title: 'Could not save', message: 'Another reason' });
    expect(st.toasts).toHaveLength(2);
  });
  it('groups by the group name when one is given', () => {
    let st = add(EMPTY_FEEDBACK, { kind: 'info', title: 'Uploading 1 of 3', group: 'upload' });
    st = add(st, { kind: 'info', title: 'Uploading 2 of 3', group: 'upload' });
    expect(st.toasts).toHaveLength(1);
    expect(st.toasts[0]?.title).toBe('Uploading 2 of 3');
  });
  it('moves a removed message to the history, newest first, and keeps only as many as the company allows', () => {
    const small = { ...s, historySize: 10 };
    let st: FeedbackState = EMPTY_FEEDBACK;
    for (let i = 0; i < 12; i += 1) st = reduceFeedback(st, { type: 'add', id: `n${String(i)}`, input: { kind: 'info', title: `Note ${String(i)}` }, now: i, settings: small });
    for (const t of [...st.toasts]) st = reduceFeedback(st, { type: 'remove', id: t.id, outcome: 'expired', now: 50, settings: small });
    expect(st.toasts).toEqual([]);
    expect(st.history).toHaveLength(10);
    expect(st.history[0]?.title).toBe('Note 11');
    expect(st.history[0]?.outcome).toBe('expired');
  });
  it('ignores the removal of a message that is already gone', () => {
    expect(reduceFeedback(EMPTY_FEEDBACK, { type: 'remove', id: 'x', outcome: 'closed', now: 1, settings: s })).toBe(EMPTY_FEEDBACK);
  });
  it('shows only the newest few toasts', () => {
    let st: FeedbackState = EMPTY_FEEDBACK;
    for (let i = 0; i < 7; i += 1) st = add(st, { kind: 'info', title: `n${String(i)}` });
    expect(visibleToasts(st, s).map((t) => t.title)).toEqual(['n3', 'n4', 'n5', 'n6']);
  });
  it('clears the history on request', () => {
    let st = add(EMPTY_FEEDBACK, { kind: 'info', title: 'a' });
    st = reduceFeedback(st, { type: 'remove', id: st.toasts[0]?.id ?? '', outcome: 'closed', now: 5, settings: s });
    expect(reduceFeedback(st, { type: 'clear-history' }).history).toEqual([]);
  });
});

describe('how long a message stays', () => {
  it('uses the company time for the kind, and an error stays until closed by default', () => {
    expect(durationFor({ kind: 'success', title: 'x' }, s)).toBe(4000);
    expect(durationFor({ kind: 'error', title: 'x' }, s)).toBe(0);
    expect(durationFor({ kind: 'fatal', title: 'x' }, s)).toBe(0);
  });
  it('lets a call ask for another time, but a company that sets errors to time out is obeyed', () => {
    expect(durationFor({ kind: 'success', title: 'x', durationMs: 0 }, s)).toBe(0);
    expect(durationFor({ kind: 'error', title: 'x' }, { ...s, durationMs: { ...s.durationMs, error: 12_000 } })).toBe(12_000);
  });
  it('gives a message with buttons at least ten seconds', () => {
    expect(durationFor({ kind: 'success', title: 'Deleted', actions: [{ label: 'Undo' }] }, s)).toBe(10_000);
  });
});
