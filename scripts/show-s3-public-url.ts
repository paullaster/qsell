/**
 * Prints the S3_PUBLIC_URL line for a Contabo bucket, using the same S3_* settings the app uses:
 *
 *   pnpm media:public-url
 *
 * Contabo's public address holds the account's tenant id, which some panel pages do not show. The
 * storage API reports it as the owner of the bucket list. Read-only: it lists buckets and nothing else.
 */
/* eslint-disable no-console -- a CLI helper: printing the result is its whole job */
import 'dotenv/config';
import { ListBucketsCommand, S3Client } from '@aws-sdk/client-s3';
import { s3ConfigFromEnv } from '@/server/adapters/media/s3.adapter';
import { tenantFromOwnerId } from '@/lib/media-urls';

async function main(): Promise<void> {
  const config = s3ConfigFromEnv();
  const client = new S3Client({
    region: config.region,
    endpoint: config.endpoint.origin,
    forcePathStyle: config.forcePathStyle,
    credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
  });
  const answer = await client.send(new ListBucketsCommand({}));
  const owner = answer.Owner?.ID ?? '';
  const tenant = tenantFromOwnerId(owner);
  if (tenant === '') {
    console.log('The store did not report an owner id. Open the bucket in the Contabo panel and copy its address.');
    return;
  }
  const host = config.endpoint.origin;
  console.log(`S3_PUBLIC_URL=${host}/${tenant}:${config.bucket}`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.name : 'Failed');
  process.exitCode = 1;
});
