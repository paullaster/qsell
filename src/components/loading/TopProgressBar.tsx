'use client';

import { usePathname, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useRef, useState } from 'react';
import { useCompanyUiConfig } from '@/components/company/CompanyUiConfigProvider';

/** The address a click on this link would open on this site, or null when the browser, not the app, handles it. */
export function internalDestination(anchor: HTMLAnchorElement, current: URL): string | null {
  if (anchor.target !== '' && anchor.target !== '_self') return null;
  if (anchor.hasAttribute('download')) return null;
  const url = new URL(anchor.href, current);
  if (url.origin !== current.origin) return null;
  const same = url.pathname === current.pathname && url.search === current.search;
  return same ? null : `${url.pathname}${url.search}`;
}

type Phase = 'idle' | 'running' | 'finishing';

function Bar() {
  const { delayMs, topBar } = useCompanyUiConfig().loading;
  const pathname = usePathname();
  const search = useSearchParams().toString();
  const [phase, setPhase] = useState<Phase>('idle');
  const [visible, setVisible] = useState(false);
  const [grown, setGrown] = useState(false);
  const showTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const giveUp = useRef<ReturnType<typeof setTimeout> | null>(null);
  const running = useRef(false);

  // A click on a link to another page of this site starts the bar; the new address finishing ends it.
  useEffect(() => {
    if (!topBar) return;
    const onClick = (event: MouseEvent) => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const anchor = event.target instanceof Element ? event.target.closest('a[href]') : null;
      if (!(anchor instanceof HTMLAnchorElement)) return;
      if (internalDestination(anchor, new URL(window.location.href)) === null) return;
      running.current = true;
      setPhase('running');
      showTimer.current = setTimeout(() => setVisible(true), delayMs);
      // A navigation that never lands must not leave the bar on screen for ever.
      giveUp.current = setTimeout(() => setPhase('finishing'), 20_000);
    };
    document.addEventListener('click', onClick);
    return () => document.removeEventListener('click', onClick);
  }, [topBar, delayMs]);

  useEffect(() => {
    if (!running.current) return;
    running.current = false;
    setPhase('finishing');
  }, [pathname, search]);

  useEffect(() => {
    if (phase === 'running') {
      const frame = requestAnimationFrame(() => requestAnimationFrame(() => setGrown(true)));
      return () => cancelAnimationFrame(frame);
    }
    if (phase === 'finishing') {
      if (showTimer.current !== null) clearTimeout(showTimer.current);
      if (giveUp.current !== null) clearTimeout(giveUp.current);
      const done = setTimeout(() => {
        setPhase('idle');
        setVisible(false);
        setGrown(false);
      }, 350);
      return () => clearTimeout(done);
    }
  }, [phase]);

  if (!topBar || phase === 'idle' || !visible) return null;
  const finishing = phase === 'finishing';
  const width = finishing ? '100%' : '0%';
  return (
    <div aria-hidden className="pointer-events-none fixed inset-x-0 top-0 z-[95] h-1" data-feedback="off">
      <div
        className="h-full bg-indigo-500 shadow-[0_0_8px_rgba(99,102,241,0.7)] motion-reduce:transition-none"
        style={{
          width: !finishing && grown ? '85%' : width,
          opacity: finishing ? 0 : 1,
          transition: finishing ? 'width 200ms ease-out, opacity 300ms ease-out 100ms' : 'width 10s cubic-bezier(0.1, 0.6, 0.2, 1)',
        }}
      />
    </div>
  );
}

/** The thin bar across the top of the screen while another page of the site opens. */
export function TopProgressBar() {
  return (
    <Suspense fallback={null}>
      <Bar />
    </Suspense>
  );
}
