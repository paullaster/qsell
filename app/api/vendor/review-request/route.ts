import { NextResponse } from 'next/server';
import { getContainer } from '@/server/di/container';
import { FinanceError } from '@/server/domains/finance/errors';
import { maxFileBytes } from '@/server/domains/vendors/file-store';
import { ProfileError } from '@/server/domains/vendors/profile-service';
import { portal } from '@/server/domains/vendors/portal-runner';
import { REVIEW_FILES_MAX } from '@/server/domains/vendors/review-request-service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ENVELOPE_BYTES = 256 * 1024;

/**
 * POST multipart/form-data: `message` and up to five `files`. A route handler, like the document upload, because scans can be larger
 * than a server action accepts. The vendor and the owner role come from the session; each file's type comes from its own bytes.
 */
export async function POST(request: Request) {
  const declared = Number(request.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxFileBytes() * REVIEW_FILES_MAX + ENVELOPE_BYTES) {
    return NextResponse.json({ ok: false, error: 'Those files are too large together.' }, { status: 413 });
  }
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return NextResponse.json({ ok: false, error: 'Send the request as multipart form data.' }, { status: 400 });
  }
  const message = form.get('message');
  const files = form.getAll('files').filter((f): f is File => f instanceof File && f.size > 0);
  const result = await portal('request_review', async (me) => {
    try {
      const evidence = await Promise.all(files.map(async (f) => ({ originalName: f.name, data: Buffer.from(await f.arrayBuffer()) })));
      await getContainer().vendorReviewRequests.submit(me, typeof message === 'string' ? message : '', evidence);
    } catch (error) {
      if (error instanceof FinanceError) throw new ProfileError(error.code, error.message);
      throw error;
    }
  }, 'vendor_upload');
  let status = 200;
  if (!result.ok) status = result.signedOut === true ? 401 : 400;
  return NextResponse.json(result, { status, headers: { 'Cache-Control': 'no-store' } });
}
