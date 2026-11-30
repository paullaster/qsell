import { getContainer } from '@/server/di/container';
import { drizzleDb } from '@/server/db/drizzle/client';
import { canPermission } from '@/server/domains/access-control/guard';
import { copyMark, resolvePrintProfiles, type PrintDocument, type PrintProfile } from '@/lib/print-profiles';
import type { PrintOptions } from '@/server/adapters/pdf/print-options';
import { PrintRefused, takePrintouts, type PrintChannel } from './print-log';

export interface Issued {
  profile: PrintProfile;
  options: PrintOptions;
  copyNos: number[];
}

/** The copies a request asks for: a whole number from the query, or nothing when it was not given or was not a number. */
export function copiesFrom(raw: string | null): number | null {
  if (raw === null || !/^\d{1,2}$/.test(raw)) return null;
  return Number(raw);
}

/**
 * The one door every printed or downloaded document goes through. It looks up how this kind of document is set to print,
 * checks on the server whether this person may print it now, writes the printouts down and says how to draw them (the paper and the
 * mark of each copy). Whatever the screen asked, nothing is drawn before this has agreed.
 */
export async function issuePrintouts(input: {
  companyId: string;
  userId: string;
  kind: PrintDocument;
  documentId: string;
  documentNumber: string;
  channel: PrintChannel;
  copies: number | null;
  /** A shopper fetching their own document: it is recorded and marked like any other, but never refused and never multiplied. */
  customer?: boolean;
}): Promise<Issued> {
  const company = await getContainer().companySettings.ensureSeeded();
  const configured = resolvePrintProfiles(company.uiConfig.printProfiles)[input.kind];
  const customer = input.customer === true;
  const profile: PrintProfile = customer ? { ...configured, reprint: 'anyone' } : configured;
  const { copyNos } = await takePrintouts(drizzleDb, {
    companyId: input.companyId,
    kind: input.kind,
    documentId: input.documentId,
    documentNumber: input.documentNumber,
    profile,
    count: customer ? 1 : input.copies,
    channel: input.channel,
    userId: input.userId,
    canReprint: customer || (await canPermission('documents:reprint')),
  });
  return { profile, copyNos, options: { paper: profile.paper, marks: copyNos.map((n) => copyMark(n, profile.copyWord)) } };
}

export { PrintRefused };
