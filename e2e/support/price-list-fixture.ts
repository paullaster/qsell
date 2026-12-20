/**
 * Makes a draft price list for one test and prints its id as one line of JSON. Run with the end-to-end environment:
 *   tsx e2e/support/price-list-fixture.ts <tag>
 * A new tag makes a new list, so a retried test starts clean.
 */
async function main(): Promise<void> {
  const [tag] = process.argv.slice(2);
  if (tag === undefined) throw new Error('usage: price-list-fixture <tag>');
  const { getContainer } = await import('@/server/di/container');
  const container = getContainer();
  const company = await container.companySettings.ensureSeeded();
  await container.reasonCodes.ensureSystemReasons(company.id);
  const made = await container.pricingConfig.createList(
    company.id,
    { code: `E2E-${tag}`.toUpperCase().slice(0, 30), name: `E2E carton list ${tag}`, currency: 'KES', scopes: {} },
    { type: 'user', id: 'e2e-fixture' },
    { code: 'POLICY_CHANGE' },
  );
  process.stdout.write(`FIXTURE ${JSON.stringify({ listId: made.id, name: `E2E carton list ${tag}` })}\n`);
}

main().then(
  () => process.exit(0),
  (error: unknown) => {
    console.error(error);
    process.exit(1);
  },
);

export {};
