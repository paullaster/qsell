import { getContainer } from '@/server/di/container';
import type { PrintOptions } from '@/lib/print-profiles';
import { issuePrintouts } from './issue';
import type { PrintChannel } from './print-log';

/** What the proforma service asks for once the proforma has its number: the paper and the mark of each copy, after the printout has been agreed and written down. */
export async function proformaPrinting(input: { quoteId: string; channel: PrintChannel; userId: string }): Promise<(proformaNumber: string) => Promise<PrintOptions>> {
  const company = await getContainer().companySettings.ensureSeeded();
  return async (proformaNumber) =>
    (
      await issuePrintouts({
        companyId: company.id,
        userId: input.userId,
        kind: 'proforma',
        documentId: input.quoteId,
        documentNumber: proformaNumber,
        channel: input.channel,
        copies: null,
      })
    ).options;
}
