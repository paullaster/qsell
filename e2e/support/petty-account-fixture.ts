/**
 * Makes a cash account that no petty cash float uses yet, so a test can write a new float on it, and prints it as one line of JSON.
 * Run with the end-to-end environment:
 *   tsx e2e/support/petty-account-fixture.ts <tag>
 */
async function main(): Promise<void> {
  const [tag] = process.argv.slice(2);
  if (tag === undefined) throw new Error('usage: petty-account-fixture <tag>');
  const { getContainer } = await import('@/server/di/container');
  const container = getContainer();
  const company = await container.companySettings.ensureSeeded();
  const code = `SC${tag}`.toUpperCase().slice(0, 20);
  const ctx = { companyId: company.id, actor: { type: 'user' as const, id: 'e2e-admin' }, origin: { surface: 'e2e', action: 'fixture' } };
  await container.finance.bankAccounts.create(ctx, { code, name: `Spare cash ${tag}`, kind: 'cash', currency: 'KES' });
  process.stdout.write(`FIXTURE ${JSON.stringify({ code, name: `Spare cash ${tag}` })}\n`);
}

main().then(
  () => process.exit(0),
  (error: unknown) => {
    console.error(error);
    process.exit(1);
  },
);

export {};
