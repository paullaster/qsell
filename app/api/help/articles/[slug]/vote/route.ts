import { NextResponse } from 'next/server';
import { drizzleDb } from '@/server/db/drizzle/client';
import { getContainer } from '@/server/di/container';
import { publicArticle, visitorVoter, vote } from '@/server/domains/crm/knowledge';
import { CrmError } from '@/server/domains/crm/contacts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const noStore = { 'Cache-Control': 'no-store' };
const ipOf = (request: Request): string => request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? request.headers.get('x-real-ip') ?? 'unknown';

/** A visitor says whether a public article helped. One answer from each address for each article; only a published public article takes one. */
export async function POST(request: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  if (!(await getContainer().rateLimits.hit('article_vote_ip', ipOf(request))).allowed) return NextResponse.json({ ok: false, error: 'Please wait a moment and try again.' }, { status: 429, headers: noStore });
  let helpful: boolean | null = null;
  try {
    const body = JSON.parse(await request.text()) as { helpful?: unknown };
    if (typeof body.helpful === 'boolean') helpful = body.helpful;
  } catch {
    helpful = null;
  }
  if (helpful === null) return NextResponse.json({ ok: false, error: 'Say whether it helped.' }, { status: 400, headers: noStore });
  const company = await getContainer().companySettings.ensureSeeded();
  const article = await publicArticle(drizzleDb, company.id, slug);
  if (article === null) return NextResponse.json({ ok: false, error: 'That article could not be found.' }, { status: 404, headers: noStore });
  try {
    await vote(drizzleDb, article.id, visitorVoter(ipOf(request), article.id), helpful);
  } catch (error) {
    if (error instanceof CrmError) return NextResponse.json({ ok: false, error: error.message }, { status: 404, headers: noStore });
    throw error;
  }
  return NextResponse.json({ ok: true }, { headers: noStore });
}
