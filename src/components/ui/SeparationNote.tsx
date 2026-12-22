import Link from 'next/link';
import { HELD_NOTE, SEPARATION_PLACES, STEP_VERBS, WAITING_NOTE, WORKFLOWS_PLACE, separationState, type Separation, type StepVerb } from '@/lib/separation';

/**
 * What a screen says in place of a step's button when the company's rule keeps the person from taking it: that another person has to, and where the
 * company changes that (the setting, or an approval workflow). While an approval workflow is deciding it says so. It says nothing when the step is open
 * to the person, so a screen shows its button in that case. `did` completes "You ___" ("wrote this contract").
 */
export function SeparationNote({ sep, did, verb, className = 'text-xs text-amber-700' }: { sep: Separation; did: string; verb: StepVerb; className?: string }) {
  const state = separationState(sep);
  if (state === 'button') return null;
  if (state === 'held') return <p role="status" className="text-sm text-fg-muted">{HELD_NOTE}</p>;
  if (state === 'waiting') return <p role="status" className="text-sm text-fg-muted">{WAITING_NOTE}</p>;
  const place = SEPARATION_PLACES[sep.concern];
  return (
    <p className={className}>
      You {did}, so another person {STEP_VERBS[verb]} it. To {verb} it yourself, turn that on under <Link href={place.href} className="font-semibold underline">{place.words}</Link>, or set up who {STEP_VERBS[verb]} it under <Link href={WORKFLOWS_PLACE.href} className="font-semibold underline">{WORKFLOWS_PLACE.words}</Link>.
    </p>
  );
}
