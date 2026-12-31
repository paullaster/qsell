# Feedback and loading

How a screen tells a person something and shows that it is working. Rule: section 31 of `docs/PROJECT_RULES.md`.

## Telling a person something

Everything goes through `useFeedback()` (`src/components/feedback/FeedbackProvider.tsx`), mounted once in `app/layout.tsx`.

```ts
const feedback = useFeedback();
feedback.success('Order saved');
feedback.error('Could not send the email', 'The mail server did not answer.', { reference: 'ML-204' });
feedback.success('Item deleted', undefined, { actions: [{ label: 'Undo', onSelect: undo }] });
if (await feedback.confirm({ title: 'Delete this invoice?', confirmLabel: 'Delete', danger: true })) { ... }
```

| Kind | Looks and behaves |
|---|---|
| success, info | a toast that goes by itself after the company's time |
| warning | a toast that waits longer |
| error | a toast that stays until closed (company setting) |
| fatal, or `modal: true` | a dialog that holds the screen, takes focus, returns it, closes on Escape |

A message has a title, an optional sentence, optional buttons and an optional support reference. The same message arriving again is one message with a count. Gone messages are kept in the history under the bell in the header. Place, spacing, times, sound and vibration are company settings (`company_settings.ui_config.feedback`, screen: Company > Messages and loading).

### Live regions that are not messages

A count that changes as a list is searched, a chart's readout, the loading state of a panel and a problem told beside its own field are announced to screen readers, but they are not results of what a person did. They are drawn with `LiveRegion` (`kind="status"` or `kind="alert"`, `as` for the tag), which is the only place outside the feedback system that sets those roles. A result goes through `notify` or `Tell`.

### Which call to use

- **A server action** (`{ ok, data } | { ok: false, error }`): `useRunAction()` (`src/components/loading/useRunAction.ts`). It tells the result, disables the button while it runs and, with `working`, shows the loader.
  ```ts
  const { run, pending } = useRunAction();
  const answer = await run(() => saveThing(form), { success: 'Saved', failure: 'Could not save', working: 'Saving…' });
  <PendingButton pending={pending} pendingLabel="Saving…">Save</PendingButton>
  ```
- **A result a screen holds in its own state**: `<Tell kind="error" title={problem} />`. An error or warning is withdrawn when the state is cleared.
- **An existing `Notice`**: `<Message notice={notice} />` from `screen-kit` already does this.
- **One field's mistake**: stays at the field, linked with `aria-describedby`, plus one message that says how many fields need fixing.

Never write `role="alert"` or `role="status"` for a result, and never use `window.alert` or `window.confirm`. `src/components/feedback/adoption.test.ts` fails the build, and `adoption-pending.json` lists the older files still to move. The list only shrinks.

## Showing progress

- **Every page opens on a skeleton.** A `loading.tsx` at or above every `page.tsx` (`src/components/ui/Skeletons.tsx` has `SkeletonList`, `SkeletonForm`, `SkeletonPage`, `SkeletonDashboard`). `src/components/loading/route-coverage.test.ts` checks it. The public shop pages that answer 404 or redirect are named there as exceptions, because a skeleton is sent before the status is known.
- **Slow parts of a page** sit in their own `<Suspense>` with a fallback.
- **The top bar** (`TopProgressBar`) runs for every click on a link to another page of the site.
- **The loader** (`LoadingProvider`, `useLoading().begin('Saving…')`) covers work that holds the screen. It appears after the company's delay and stays a minimum time (`decideVeil`, `src/lib/loading/veil.ts`).
- **The button** that started an action uses `PendingButton`.
- `error.tsx` at the app, console and shop use `RouteError`.

React holds every state change made inside an async transition until it ends, so anything that must show while an action runs (the loader) is started before `startTransition`, as `useRunAction` does.
