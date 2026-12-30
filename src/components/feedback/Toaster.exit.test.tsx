// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_FEEDBACK_SETTINGS } from '@/config/company-ui/feedback';
import type { FeedbackItem } from '@/lib/feedback/model';
import { Toaster } from './Toaster';

const item = (id: string, title: string): FeedbackItem => ({ id, kind: 'error', title, at: 0, count: 1, revision: 0 });
const draw = (toasts: FeedbackItem[]) => <Toaster toasts={toasts} settings={DEFAULT_FEEDBACK_SETTINGS} onClose={() => undefined} onExpire={() => undefined} onChoose={() => undefined} />;

afterEach(cleanup);

describe('a message on its way out', () => {
  it('is no longer an alert, so only the message that replaced it is announced and found', () => {
    const { rerender } = render(draw([item('a', 'The email is not valid')]));
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    rerender(draw([item('b', 'A KRA PIN looks like P051234567Z')]));
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(screen.getByRole('alert')).toHaveTextContent('KRA PIN');
  });
});
