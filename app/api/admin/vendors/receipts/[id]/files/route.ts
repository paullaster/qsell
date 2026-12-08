import { NextResponse } from 'next/server';
import { getContainer } from '@/server/di/container';
import { run } from '@/server/domains/finance/action-runner';
import { FinanceError } from '@/server/domains/finance/errors';
import { maxFileBytes } from '@/server/domains/vendors/file-store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * POST multipart/form-data: `file`, `kind` (delivery_note | damage | temperature | other), `note`. Keeps a photograph or paper with a received
 * goods note. Needs `rgn:create`. What the file is, is read from the file; the name and the type the browser gives are not trusted.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const declared = Number(request.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxFileBytes() + 64 * 1024) return NextResponse.json({ ok: false, error: 'That file is too large.' }, { status: 413 });
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return NextResponse.json({ ok: false, error: 'Send the file as multipart form data.' }, { status: 400 });
  }
  const file = form.get('file');
  const field = (name: string): string => {
    const v = form.get(name);
    return typeof v === 'string' ? v : '';
  };
  if (!(file instanceof File)) return NextResponse.json({ ok: false, error: 'Choose a file.' }, { status: 400 });
  const data = Buffer.from(await file.arrayBuffer());
  const result = await run('rgn:create', { surface: 'rgn/files', action: 'attach' }, async (ctx) => {
    if (!UUID.test(id)) throw new FinanceError('NOT_FOUND', 'That received goods note does not exist.');
    return await getContainer().rgns.attach(ctx, id, { kind: field('kind'), note: field('note'), originalName: file.name, data });
  }, ['/admin/vendors/receipts']);
  if (!result.ok) {
    let status = result.code === 'NOT_FOUND' ? 404 : 400;
    if (result.forbidden === true) status = 403;
    return NextResponse.json({ ok: false, error: result.error }, { status, headers: { 'Cache-Control': 'no-store' } });
  }
  return NextResponse.json({ ok: true, data: result.data }, { headers: { 'Cache-Control': 'no-store' } });
}
