import { renderOriginal, type DetailRows } from '@/lib/email-templates/render';
import type { TemplateContent } from '@/lib/email-templates/types';
import { drawMessage, type ComposedEmail } from './message';

/**
 * For tests of a sender that has no database: stands in for `composeEmail` and writes the original wording. Use it with
 * `vi.mock('@/server/domains/email-templates/compose', ...)`; tests of the wording itself live with the registry.
 */
export function composeOriginal(input: { key: string; vars?: Record<string, string>; actionUrl?: string; details?: DetailRows }): Promise<ComposedEmail> {
  const parts = renderOriginal(input.key, { tradingName: 'our shop', ...input.vars });
  return Promise.resolve(drawMessage(parts, { actionUrl: input.actionUrl ?? '', details: input.details }));
}

export function composePartsOriginal(input: { key: string; vars?: Record<string, string> }): Promise<TemplateContent> {
  return Promise.resolve(renderOriginal(input.key, { tradingName: 'our shop', ...input.vars }));
}
