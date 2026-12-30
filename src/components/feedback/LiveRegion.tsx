import { createElement, type HTMLAttributes, type Ref } from 'react';

type Tag = 'h1' | 'h2' | 'h3' | 'h4' | 'p' | 'div' | 'span' | 'ul' | 'ol' | 'li' | 'section' | 'small';

/**
 * A live region that is not a message: a count that changes as a list is searched, a chart's readout, the loading state of a
 * panel, a problem told beside the field it belongs to. A result of something a person did is never drawn with this; it goes
 * through the feedback system (`useFeedback`, `Tell`).
 */
export function LiveRegion({ as = 'p', kind, ...rest }: { as?: Tag; kind: 'status' | 'alert'; ref?: Ref<HTMLElement> } & HTMLAttributes<HTMLElement>) {
  return createElement(as, { role: kind, ...rest });
}
