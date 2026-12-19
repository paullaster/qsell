import { S3MediaAdapter } from '@/server/adapters/media/s3.adapter';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * The permanent address of a public picture held in a store with no open address of its own.
 * The link to the store is signed here, when the picture is asked for, so nothing saved on a
 * product ever expires. Only files under `public/` can be reached.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ rest: string[] }> }) {
  const { rest } = await params;
  let target: string | null;
  try {
    target = new S3MediaAdapter().signedPublicUrl(rest.map(decodeURIComponent).join('/'));
  } catch {
    target = null;
  }
  if (target === null) return new Response('Not found', { status: 404 });
  return new Response(null, {
    status: 302,
    headers: {
      Location: target,
      // The link lasts a day; a copy kept for an hour is always inside it.
      'Cache-Control': 'public, max-age=3600, s-maxage=3600',
      'Access-Control-Allow-Origin': '*',
    },
  });
}
