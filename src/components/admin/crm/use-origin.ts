import { useSyncExternalStore } from 'react';

const noSubscription = () => () => undefined;

/** The address of this site: empty while the server draws the page, so the server and the browser draw the same thing, then the real one. */
export const useOrigin = (): string => useSyncExternalStore(noSubscription, () => window.location.origin, () => '');
