'use client';

import { useEffect } from 'react';
import {
  FEEDBACK_SELECTOR,
  isResult,
  mayTakeFocus,
  type Candidate,
  type Intent,
} from '@/lib/feedback-focus';

const TEXT_FIELD =
  'input:not([type="checkbox"]):not([type="radio"]):not([type="button"]):not([type="submit"]), textarea, [contenteditable="true"]';

const candidateOf = (el: HTMLElement): Candidate => ({
  text: el.textContent,
  role: el.getAttribute('role'),
  quiet: el.closest('[data-feedback="off"], [data-quiet]') !== null,
  hidden:
    el.closest('.sr-only, [hidden], [aria-hidden="true"]') !== null ||
    el.getClientRects().length === 0,
  busy: el.closest('[aria-busy="true"]') !== null,
});

/** The message a changed node belongs to, if any: the node itself, what it sits in, or the live region whose text it changed. */
function feedbackOf(node: Node): HTMLElement | null {
  const el = node instanceof HTMLElement ? node : node.parentElement;
  if (el === null) return null;
  const up = el.closest<HTMLElement>(FEEDBACK_SELECTOR);
  if (up !== null) return up;
  // A whole screen drawn at once may hold a status ("No stock has moved yet"); only an error inside it is worth leaving the page for.
  return el.querySelector<HTMLElement>(
    '[role="alert"], [data-feedback]:not([data-feedback="off"])',
  );
}

/** A modal dialog is open and the message is behind it: leave it, focus must stay inside the dialog. */
function behindModal(el: HTMLElement): boolean {
  const open = document.querySelectorAll<HTMLElement>(
    '[role="dialog"][aria-modal="true"], [role="alertdialog"][aria-modal="true"]',
  );
  const top = open.item(open.length - 1);
  return open.length > 0 && !top.contains(el);
}

/**
 * Every message a screen shows as the answer to something (an error, a saved note, a refusal) is brought into view and focused, so
 * a person using a keyboard or a screen reader lands on it and a person looking at the screen sees it, wherever on the page it appears.
 * Progress text ("Saving…"), messages hidden for screen readers only, and quiet counts are left alone. Mounted once, at the root.
 */
export function FeedbackFocus() {
  useEffect(() => {
    const intent: Intent = { committedAt: 0, typedAt: 0 };
    const spoken = new WeakMap<HTMLElement, string>();
    const pending = new Set<HTMLElement>();
    let frame = 0;
    let added: HTMLElement | null = null;
    let addedTabindex = false;

    const release = () => {
      if (added === null) return;
      added.removeAttribute('data-feedback-focused');
      if (addedTabindex) added.removeAttribute('tabindex');
      added = null;
    };

    const flush = () => {
      frame = 0;
      const found = [...pending].filter(
        (el) =>
          el.isConnected &&
          isResult(candidateOf(el)) &&
          spoken.get(el) !== el.textContent &&
          !behindModal(el),
      );
      pending.clear();
      // Several at once (a form with two problems): the first one, which is where the person starts reading.
      const target = found[0];
      if (target === undefined) return;
      for (const el of found) spoken.set(el, el.textContent);
      const active = document.activeElement;
      const typingInField = active instanceof HTMLElement && active.matches(TEXT_FIELD);
      const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      target.scrollIntoView({
        block: 'center',
        inline: 'nearest',
        behavior: reduce ? 'auto' : 'smooth',
      });
      if (!mayTakeFocus(target.getAttribute('role'), Date.now(), intent, typingInField)) return;
      release();
      addedTabindex = !target.hasAttribute('tabindex');
      if (addedTabindex) target.setAttribute('tabindex', '-1');
      target.setAttribute('data-feedback-focused', '');
      added = target;
      target.focus({ preventScroll: true });
      target.addEventListener('blur', release, { once: true });
    };

    const queue = (el: HTMLElement | null) => {
      if (el === null) return;
      pending.add(el);
      if (frame === 0) frame = requestAnimationFrame(flush);
    };

    const observer = new MutationObserver((records) => {
      for (const r of records) {
        if (r.type === 'characterData') queue(feedbackOf(r.target));
        else if (r.type === 'attributes') queue(feedbackOf(r.target));
        else for (const n of r.addedNodes) queue(feedbackOf(n));
        if (r.type === 'childList' && r.addedNodes.length === 0) queue(feedbackOf(r.target));
      }
    });
    observer.observe(document.body, {
      childList: true,
      characterData: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['role', 'hidden', 'aria-busy'],
    });

    const commit = () => {
      intent.committedAt = Date.now();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Enter') commit();
      else if (e.key.length === 1) intent.typedAt = Date.now();
    };
    document.addEventListener('click', commit, true);
    document.addEventListener('submit', commit, true);
    document.addEventListener('keydown', onKey, true);
    return () => {
      observer.disconnect();
      document.removeEventListener('click', commit, true);
      document.removeEventListener('submit', commit, true);
      document.removeEventListener('keydown', onKey, true);
      if (frame !== 0) cancelAnimationFrame(frame);
      release();
    };
  }, []);
  return null;
}
