import { NextResponse } from 'next/server';
import { eq, and } from 'drizzle-orm';
import { drizzleDb } from '@/server/db/drizzle/client';
import { supplierInvoices } from '@/server/db/drizzle/schema';
import { canPermission, requireStaff } from '@/server/domains/access-control/guard';
import { getContainer } from '@/server/di/container';
import { maxFileBytes } from '@/server/domains/vendors/file-store';
import { ProfileError } from '@/server/domains/vendors/profile-service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ENVELOPE_BYTES = 64 * 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * POST multipart/form-data with `invoice` (the draft's id) and `file`: the scan of the vendor's invoice, or a signed delivery note, for an invoice a
 * staff member is recording. The person must be signed-in staff who may record invoices; the vendor is the invoice's own, never one in the request.
 */
export async function POST(request: Request) {
  const declared = Number(request.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxFileBytes() + ENVELOPE_BYTES) return NextResponse.json({ ok: false, error: 'That file is too large.' }, { status: 413 });
  let userId: string;
  try {
    userId = await requireStaff();
  } catch {
    return NextResponse.json({ ok: false, error: 'Please sign in again.' }, { status: 401 });
  }
  if (!(await canPermission('supplier_invoices:create'))) return NextResponse.json({ ok: false, error: 'You do not have the right to record supplier invoices.' }, { status: 403 });
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return NextResponse.json({ ok: false, error: 'Send the file as multipart form data.' }, { status: 400 });
  }
  const file = form.get('file');
  const invoiceId = form.get('invoice');
  if (!(file instanceof File)) return NextResponse.json({ ok: false, error: 'Choose a file.' }, { status: 400 });
  if (typeof invoiceId !== 'string' || !UUID.test(invoiceId)) return NextResponse.json({ ok: false, error: 'That invoice does not exist.' }, { status: 404 });
  try {
    const company = await getContainer().companySettings.ensureSeeded();
    const [inv] = await drizzleDb.select({ vendorId: supplierInvoices.vendorId, enteredBy: supplierInvoices.enteredBy }).from(supplierInvoices).where(and(eq(supplierInvoices.id, invoiceId), eq(supplierInvoices.companyId, company.id)));
    if (inv?.enteredBy == null) return NextResponse.json({ ok: false, error: 'That invoice does not exist.' }, { status: 404 });
    const out = await getContainer().invoicePortal.addFile({ vendorId: inv.vendorId, userId, portalRole: 'owner', staffId: userId }, company.id, { originalName: file.name, data: Buffer.from(await file.arrayBuffer()) });
    return NextResponse.json({ ok: true, data: out }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    if (error instanceof ProfileError) return NextResponse.json({ ok: false, error: error.message }, { status: 400 });
    console.error('[supplier invoices] upload', error);
    return NextResponse.json({ ok: false, error: 'The file could not be saved. Please try again.' }, { status: 500 });
  }
}
