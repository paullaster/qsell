'use client';

import { useCallback, useTransition } from 'react';
import { useActionFeedback, type ActionAnswer, type ActionWords } from '@/components/feedback/useActionFeedback';
import { useLoading } from './LoadingProvider';

export interface RunWords<T> extends ActionWords<T> {
  /** Said in the veil while it runs, for work that blocks the screen ("Saving the invoice…"). Leave out for work that does not block. */
  working?: string;
}

/**
 * Runs a server action the way every screen should: the control that started it knows it is pending (`pending`), a slow
 * blocking action shows the veil with its words, and the result is told through the feedback system. One call, nothing to forget.
 */
export function useRunAction() {
  const [pending, start] = useTransition();
  const say = useActionFeedback();
  const loading = useLoading();
  const run = useCallback(
    <T,>(action: () => Promise<ActionAnswer<T>>, words: RunWords<T> = {}): Promise<ActionAnswer<T>> =>
      new Promise((resolve) => {
        // The veil is opened here, outside the transition: React holds every state change made inside an async transition until it ends.
        const end = words.working === undefined ? () => undefined : loading.begin(words.working);
        start(async () => {
          try {
            resolve(await say(action, words));
          } finally {
            end();
          }
        });
      }),
    [say, loading],
  );
  return { run, pending };
}
