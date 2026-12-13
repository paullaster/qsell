// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FeedbackFocus } from './FeedbackFocus';

function Form({
  role = 'alert',
  text = 'The order could not be placed.',
}: {
  role?: string;
  text?: string;
}) {
  const [shown, setShown] = useState('');
  return (
    <div>
      <button type="button" onClick={() => setShown(text)}>
        Place
      </button>
      <input aria-label="Name" />
      <div data-testid="far" style={{ height: 2000 }} />
      {shown === '' ? null : (
        <p role={role} data-testid="message">
          {shown}
        </p>
      )}
    </div>
  );
}

describe('FeedbackFocus', () => {
  let scrolled: Element[] = [];
  beforeEach(() => {
    scrolled = [];
    vi.stubGlobal('matchMedia', () => ({
      matches: false,
      addEventListener() {},
      removeEventListener() {},
    }));
    vi.stubGlobal('requestAnimationFrame', (f: () => void) => setTimeout(f, 0));
    Object.defineProperty(Element.prototype, 'scrollIntoView', {
      configurable: true,
      writable: true,
      value: function (this: Element) {
        scrolled.push(this);
      },
    });
    Object.defineProperty(Element.prototype, 'getClientRects', {
      configurable: true,
      writable: true,
      value: () => [{}],
    });
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  const press = async (utils: ReturnType<typeof render>) => {
    await act(async () => {
      utils.getByText('Place').click();
      await new Promise((r) => setTimeout(r, 250));
    });
  };

  it('scrolls to an error and focuses it when it appears', async () => {
    const utils = render(
      <>
        <FeedbackFocus />
        <Form />
      </>,
    );
    await press(utils);
    const message = utils.getByTestId('message');
    expect(scrolled).toContain(message);
    expect(document.activeElement).toBe(message);
    expect(message.hasAttribute('data-feedback-focused')).toBe(true);
  });

  it('does the same for a success note after a click, and takes the mark off when focus leaves', async () => {
    const utils = render(
      <>
        <FeedbackFocus />
        <Form role="status" text="Saved." />
      </>,
    );
    await press(utils);
    const message = utils.getByTestId('message');
    expect(document.activeElement).toBe(message);
    act(() => {
      utils.getByLabelText('Name').focus();
    });
    expect(message.hasAttribute('data-feedback-focused')).toBe(false);
    expect(message.hasAttribute('tabindex')).toBe(false);
  });

  it('leaves progress text alone', async () => {
    const utils = render(
      <>
        <FeedbackFocus />
        <Form role="status" text="Saving…" />
      </>,
    );
    await press(utils);
    expect(document.activeElement).not.toBe(utils.getByTestId('message'));
    expect(scrolled).toHaveLength(0);
  });

  it('does not pull focus from a person typing, but still scrolls to the error', async () => {
    const utils = render(
      <>
        <FeedbackFocus />
        <Form />
      </>,
    );
    const field = utils.getByLabelText('Name');
    field.focus();
    await act(async () => {
      field.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
      utils.getByText('Place').click();
      field.focus();
      await new Promise((r) => setTimeout(r, 250));
    });
    expect(document.activeElement).toBe(field);
    expect(scrolled).toContain(utils.getByTestId('message'));
  });
});
