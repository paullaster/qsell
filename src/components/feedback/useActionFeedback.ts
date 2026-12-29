'use client';

import { useCallback } from 'react';
import { useFeedback } from './FeedbackProvider';

/** The shape every server action answers with (see section 3 of the project rules). */
export type ActionAnswer<T> = { ok: true; data: T } | { ok: false; error: string; code?: string; forbidden?: true };

export interface ActionWords<T> {
  /** Said when it worked. Leave out when the screen already shows the result (a row that appeared). */
  success?: string | ((data: T) => { title: string; message?: string });
  /** The heading of the error. Default: "That did not work". */
  failure?: string;
  /** Adds a Try again button that runs the same action once more. */
  retryable?: boolean;
}

/**
 * Runs a server action and tells the person how it went, in one place: the screen never turns a result into words by itself.
 * A refusal for permission is a warning, a failure is an error, and the action's own plain-language reason is the message.
 */
export function useActionFeedback() {
  const feedback = useFeedback();
  const run = useCallback(
    async function run<T>(action: () => Promise<ActionAnswer<T>>, words: ActionWords<T> = {}): Promise<ActionAnswer<T>> {
      const answer = await action();
      if (answer.ok) {
        const { success } = words;
        if (typeof success === 'function') {
          const said = success(answer.data);
          feedback.success(said.title, said.message);
        } else if (success !== undefined) feedback.success(success);
        return answer;
      }
      const retry = words.retryable === true ? { actions: [{ label: 'Try again', tone: 'primary' as const, onSelect: () => void run(action, words) }] } : {};
      if (answer.forbidden === true) feedback.warning('You are not allowed to do that', answer.error, retry);
      else feedback.error(words.failure ?? 'That did not work', answer.error, retry);
      return answer;
    },
    [feedback],
  );
  return run;
}
