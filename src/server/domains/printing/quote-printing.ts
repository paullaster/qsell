import { getContainer } from '@/server/di/container';
import type { PrintOptions } from '@/lib/print-profiles';
import { issuePrintouts } from './issue';
import type { PrintChannel } from './print-log';

/** What the quote service asks for once it has the quote's number: the paper and the mark of each copy, after the printout has been agreed and written down. */
export async function quotePrinting(input: { quoteId: string; channel: PrintChannel; userId: string }): Promise<(quoteNumber: string) => Promise<PrintOptions>> {
  const company = await getContainer().companySettings.ensureSeeded();
  return async (quoteNumber) =>
    (
      await issuePrintouts({
        companyId: company.id,
        userId: input.userId,
        kind: 'quotation',
        documentId: input.quoteId,
        documentNumber: quoteNumber,
        channel: input.channel,
        copies: null,
      })
    ).options;
}
