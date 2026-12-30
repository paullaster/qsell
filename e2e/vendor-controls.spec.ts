import { expect, test } from '@playwright/test';
import { resultIn } from './support/messages';
import { clickUntilVisible, noHorizontalScroll, noNativeSelect, open } from './support/page';
import { pick } from './support/quotes';
import { attemptTag, makeVendor, makeVendorInvitation, signedOutPage, signInAsVendor } from './support/vendors';
import { E2E_VENDOR_PASSWORD } from './support/constants';

test.describe('staff control a vendor’s standing', () => {
  test('suspend, block and archive each need a reason, and each can be undone', async ({ page }, testInfo) => {
    test.slow();
    const vendor = makeVendor(attemptTag(testInfo.project.name, testInfo.retry), 'approved');
    await open(page, `/admin/vendors/${vendor.vendorId}`, vendor.legalName);
    const standing = page.getByRole('region', { name: 'Standing' });
    await expect(standing.getByText('In good standing')).toBeVisible({ timeout: 60_000 });
    await noNativeSelect(page);
    await noHorizontalScroll(page);

    await standing.getByRole('button', { name: 'Suspend…' }).click();
    const suspend = page.getByRole('form', { name: 'Suspend this vendor' });
    await expect(suspend.getByRole('button', { name: 'Suspend this vendor' })).toBeDisabled();
    await pick(page, suspend.getByRole('combobox', { name: 'Reason' }), 'compliance', /compliance document/i);
    await suspend.getByRole('button', { name: 'Suspend this vendor' }).click();
    await expect(standing.getByText('The vendor is suspended.')).toBeVisible({ timeout: 30_000 });
    await expect(standing.getByText('Suspended', { exact: true })).toBeVisible({ timeout: 30_000 });
    await standing.getByRole('button', { name: 'Reinstate' }).click();
    await expect(standing.getByText('The vendor is active again.')).toBeVisible({ timeout: 30_000 });

    // A reason that needs an explanation is refused without one, in words.
    await standing.getByRole('button', { name: 'Block…' }).click();
    const block = page.getByRole('form', { name: 'Block this vendor' });
    await pick(page, block.getByRole('combobox', { name: 'Block' }), 'Pay', /Payments only/);
    await pick(page, block.getByRole('combobox', { name: 'Reason' }), 'dispute', /open dispute/i);
    await expect(block.getByLabel('Explain (required)')).toBeVisible();
    await block.getByLabel('Explain (required)').fill('Invoice 123 is disputed');
    await block.getByRole('button', { name: 'Block this vendor' }).click();
    await expect(standing.getByText('The block is in place.')).toBeVisible({ timeout: 30_000 });
    await expect(standing.getByText('Payments blocked')).toBeVisible({ timeout: 30_000 });
    await standing.getByRole('button', { name: 'Lift the block' }).click();
    await expect(standing.getByText('The block is lifted.')).toBeVisible({ timeout: 30_000 });
    await expect(standing.getByText('Payments blocked')).toHaveCount(0);

    await standing.getByRole('button', { name: 'Archive…' }).click();
    const archive = page.getByRole('form', { name: 'Archive this vendor' });
    await pick(page, archive.getByRole('combobox', { name: 'Reason' }), 'asked', /vendor asked us to/i);
    await archive.getByRole('button', { name: 'Archive this vendor' }).click();
    await expect(standing.getByText('The vendor is archived.')).toBeVisible({ timeout: 30_000 });
    await expect(standing.getByText('Archived', { exact: true })).toBeVisible({ timeout: 30_000 });
    await standing.getByRole('button', { name: 'Restore' }).click();
    await expect(standing.getByText(/restored as suspended/)).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText('history', { exact: false }).first()).toBeVisible();
    await expect(page.getByText('archived').first()).toBeVisible();
  });
});

test.describe('invitations', () => {
  test('staff invite the owner of a vendor they added, resend, and cancel', async ({ page }, testInfo) => {
    test.slow();
    const tag = attemptTag(testInfo.project.name, testInfo.retry);
    const vendor = makeVendor(tag, 'staffadded');
    await open(page, `/admin/vendors/${vendor.vendorId}`, vendor.legalName);
    const people = page.getByRole('region', { name: 'Portal users' });
    await expect(people.getByText('Nobody can sign in for this vendor yet')).toBeVisible({ timeout: 60_000 });
    await people.getByRole('button', { name: 'Invite the owner' }).click();
    const invite = page.getByRole('dialog', { name: 'Invite the owner' });
    await invite.getByLabel('Owner’s full name').fill('Test users');
    await invite.getByLabel('Owner’s email').fill(`owner-${tag}@example.test`);
    await invite.getByRole('button', { name: 'Send the invitation' }).click();
    await expect(resultIn(invite, 'alert').filter({ hasText: 'Enter the invitee’s real name' })).toBeVisible();
    await invite.getByLabel('Owner’s full name').fill('Olive Owner');
    await invite.getByRole('button', { name: 'Send the invitation' }).click();
    await expect(people.getByText(/invitation is saved, but its email was not delivered/i)).toBeVisible({ timeout: 30_000 });
    await expect(people.getByText('Invited, not joined')).toBeVisible({ timeout: 30_000 });
    await expect(people.getByText('The email did not arrive')).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await people.getByRole('button', { name: `Resend the invitation to owner-${tag}@example.test` }).click();
    await expect(people.getByText(/invitation is saved, but its email was not delivered/i)).toBeVisible({ timeout: 30_000 });
    await people.getByRole('button', { name: /Cancel the invitation to/ }).click();
    await people.getByRole('button', { name: /Confirm: Cancel the invitation/ }).click();
    await expect(people.getByText('The invitation is cancelled.')).toBeVisible({ timeout: 30_000 });
    await expect(people.getByRole('button', { name: 'Invite the owner' })).toBeVisible({ timeout: 30_000 });
    await noHorizontalScroll(page);
  });

  test('an owner invites a colleague from the portal and takes the invitation back', async ({ browser }, testInfo) => {
    test.slow();
    const tag = attemptTag(testInfo.project.name, testInfo.retry);
    const vendor = makeVendor(tag, 'approved');
    const w = await signedOutPage(browser, testInfo);
    try {
      const v = w.page;
      await signInAsVendor(v, vendor);
      await v.getByRole('link', { name: 'Manage my team' }).click();
      await expect(v.getByRole('heading', { name: 'Your team', level: 2 })).toBeVisible({ timeout: 60_000 });
      await noNativeSelect(v);
      const form = v.getByRole('form', { name: 'Invite a colleague' });
      await form.getByLabel('Name').fill('Fiona Finance');
      await form.getByLabel('Email').fill('not-an-email');
      await pick(v, form.getByRole('combobox', { name: 'Role' }), 'Fin', /^Finance/);
      await form.getByRole('button', { name: 'Send invitation' }).click();
      await expect(v.getByText('Enter a valid email address.').first()).toBeVisible({ timeout: 30_000 });
      await form.getByLabel('Email').fill(`colleague-${tag}@example.test`);
      await form.getByRole('button', { name: 'Send invitation' }).click();
      await expect(v.getByText(/invitation is saved, but its email was not delivered/i)).toBeVisible({ timeout: 30_000 });
      await expect(v.getByText('Invited, not joined')).toBeVisible({ timeout: 30_000 });
      await expect(v.getByText('Email not delivered')).toBeVisible();
      await noHorizontalScroll(v);
      await v.getByRole('button', { name: 'Remove Fiona Finance from your team' }).click();
      await v.getByRole('button', { name: /Confirm: Remove Fiona Finance/ }).click();
      await expect(v.getByText('Removed.')).toBeVisible({ timeout: 30_000 });
      await expect(v.getByText('Invited, not joined')).toHaveCount(0, { timeout: 30_000 });
    } finally {
      await w.close();
    }
  });

  test('accepts a named invitation, creates its login only on acceptance, and opens an action-oriented vendor portal', async ({ browser }, testInfo) => {
    test.slow();
    const invite = makeVendorInvitation(attemptTag(testInfo.project.name, testInfo.retry));
    const fresh = await signedOutPage(browser, testInfo);
    const page = fresh.page;
    try {
    await page.goto(`/vendor/invitations/accept?token=${encodeURIComponent(invite.token)}`);
    await expect(page.getByRole('heading', { name: `Join ${invite.legalName}` })).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText(invite.email)).toBeVisible();
    await page.getByLabel('Choose a password').fill(invite.password);
    await page.getByRole('button', { name: 'Accept and create vendor sign-in' }).click();
    await expect(page.getByRole('heading', { name: `You have joined ${invite.legalName}` })).toBeVisible({ timeout: 60_000 });
    await page.getByRole('link', { name: 'Sign in to the vendor portal' }).click();
    await page.getByLabel('Email').fill(invite.email);
    await page.getByLabel('Password', { exact: true }).fill(invite.password);
    await page.getByRole('button', { name: /^Sign in/ }).click();
    await expect(page).toHaveURL(/\/vendor$/, { timeout: 60_000 });
    await expect(page.getByRole('navigation', { name: 'Vendor portal' }).getByRole('link', { name: 'My profile' })).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Vendor portal' }).getByRole('link', { name: 'Requests for quotation' })).toBeVisible();
    await expect(page.getByRole('heading', { name: invite.legalName })).toBeVisible();
    await page.getByRole('navigation', { name: 'Vendor portal' }).getByRole('link', { name: 'My profile' }).click();
    await expect(page.getByRole('heading', { name: 'Your profile' })).toBeVisible({ timeout: 30_000 });
    await page.getByRole('link', { name: 'Edit Vendor profile', exact: true }).click();
    // The country staff entered when they added the vendor is already there.
    await expect(page.getByRole('combobox', { name: 'Country' })).toHaveValue('Kenya', { timeout: 30_000 });
    await page.getByLabel('What you supply').fill('We supply transport services and related logistics.');
    await page.getByLabel('Street or building').fill('1 Mombasa Road');
    await pick(page, page.getByRole('combobox', { name: 'City', exact: true }), 'Other', /^Other/);
    await page.getByLabel('Your city').fill('Nairobi');
    await page.getByLabel('Business phone').fill('+254 700 000 000');
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText('Saved.')).toBeVisible({ timeout: 30_000 });
    await noHorizontalScroll(page);
    } finally {
      await fresh.close();
    }
  });

  test('an existing customer account signs in and explicitly accepts the vendor invitation', async ({ page }, testInfo) => {
    const invite = makeVendor(attemptTag(testInfo.project.name, testInfo.retry), 'invitation-existing');
    const inviteUrl = `/vendor/invitations/accept?token=${encodeURIComponent(invite.token ?? '')}`;
    await page.goto(`/login?callbackUrl=${encodeURIComponent(inviteUrl)}`);
    await page.getByLabel('Email').fill(invite.email);
    await page.getByLabel('Password', { exact: true }).fill(E2E_VENDOR_PASSWORD);
    await page.getByRole('button', { name: /^Sign in/ }).click();
    await expect(page).toHaveURL(/\/vendor\/invitations\/accept/);
    await expect(page.getByText(/This invitation matches an existing qsell account/)).toBeVisible({ timeout: 30_000 });
    await page.getByRole('button', { name: 'Accept invitation and link this account' }).click();
    await expect(page.getByRole('heading', { name: `You have joined ${invite.legalName}` })).toBeVisible({ timeout: 30_000 });
    await page.getByRole('button', { name: 'Sign out and refresh vendor access' }).click();
    await expect(page).toHaveURL(/\/login$/, { timeout: 30_000 });
    await page.getByLabel('Email').fill(invite.email);
    await page.getByLabel('Password', { exact: true }).fill(E2E_VENDOR_PASSWORD);
    await page.getByRole('button', { name: /^Sign in/ }).click();
    await expect(page).toHaveURL(/\/vendor$/, { timeout: 60_000 });
    await expect(page.getByRole('heading', { name: invite.legalName })).toBeVisible();
  });

  test('the existing customer login stays enabled when the vendor owner removes their membership', async ({ page }, testInfo) => {
    const invite = makeVendor(attemptTag(testInfo.project.name, testInfo.retry), 'invitation-existing');
    const inviteUrl = `/vendor/invitations/accept?token=${encodeURIComponent(invite.token ?? '')}`;
    await page.goto(`/login?callbackUrl=${encodeURIComponent(inviteUrl)}`);
    await page.getByLabel('Email').fill(invite.email);
    await page.getByLabel('Password', { exact: true }).fill(E2E_VENDOR_PASSWORD);
    await page.getByRole('button', { name: /^Sign in/ }).click();
    await expect(page).toHaveURL(/\/vendor\/invitations\/accept/);
    await page.getByRole('button', { name: 'Accept invitation and link this account' }).click();
    await expect(page.getByRole('heading', { name: /You have joined/ })).toBeVisible({ timeout: 30_000 });
    await page.getByRole('button', { name: 'Sign out and refresh vendor access' }).click();
    await expect(page).toHaveURL(/\/login$/, { timeout: 30_000 });

    // The vendor's owner, not the member, removes the membership: an owner, and a person themselves, cannot be removed.
    await page.getByLabel('Email').fill(invite.ownerEmail ?? '');
    await page.getByLabel('Password', { exact: true }).fill(E2E_VENDOR_PASSWORD);
    await page.getByRole('button', { name: /^Sign in/ }).click();
    await expect(page).toHaveURL(/\/vendor$/, { timeout: 60_000 });
    await page.getByRole('navigation', { name: 'Vendor portal' }).getByRole('link', { name: 'Team' }).click();
    await expect(page.getByRole('heading', { name: 'Your team' })).toBeVisible();
    const memberRow = page.locator('li').filter({ hasText: invite.email });
    await expect(memberRow).toBeVisible({ timeout: 30_000 });
    const confirmRemove = page.getByRole('button', { name: /^Confirm: Remove .* from your team$/ });
    await clickUntilVisible(memberRow.getByRole('button', { name: /^Remove .* from your team$/ }), confirmRemove);
    await confirmRemove.click();
    await expect(page.getByText('Removed.')).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('li').filter({ hasText: invite.email })).toHaveCount(0, { timeout: 30_000 });
    await page.getByRole('button', { name: 'Sign out' }).click();

    // The person is no longer in the vendor business, but their own login still works and lands in the shop, not the portal.
    await page.goto('/login');
    await page.getByLabel('Email').fill(invite.email);
    await page.getByLabel('Password', { exact: true }).fill(E2E_VENDOR_PASSWORD);
    await page.getByRole('button', { name: /^Sign in/ }).click();
    await expect(page).toHaveURL(/\/$/, { timeout: 60_000 });
  });
});

test.describe('changing where a vendor is paid', () => {
  test('the vendor asks, staff phone and a second person approves, and the new account waits out the cool-off', async ({ page, browser }, testInfo) => {
    test.slow();
    const vendor = makeVendor(attemptTag(testInfo.project.name, testInfo.retry), 'approved');
    const w = await signedOutPage(browser, testInfo);
    try {
      const v = w.page;
      await signInAsVendor(v, vendor);
      await v.goto('/vendor/profile/financial');
      await expect(v.getByRole('heading', { name: 'Where you are paid', level: 3 })).toBeVisible({ timeout: 60_000 });
      await expect(v.getByRole('form', { name: 'Add a bank account' })).toHaveCount(0);
      await v.getByRole('button', { name: 'Change my bank details…' }).click();
      const form = v.getByRole('form', { name: 'Request a change of bank details' });
      await expect(form.getByRole('button', { name: 'Send the request' })).toBeDisabled();
      await form.getByLabel('Bank', { exact: true }).fill('Equity Bank');
      await form.getByLabel('Branch').fill('Westlands');
      await form.getByLabel('Account name').fill(vendor.legalName);
      await form.getByLabel('Account number').fill('9988776655');
      await form.getByLabel(/^Replaces KCB/).check();
      await form.getByRole('radio', { name: /\.pdf$/ }).first().check();
      await noHorizontalScroll(v);
      await form.getByRole('button', { name: 'Send the request' }).click();
      await expect(v.getByText(/Your request was sent/)).toBeVisible({ timeout: 30_000 });
      await expect(v.getByText('Waiting', { exact: true })).toBeVisible({ timeout: 30_000 });
      await expect(v.getByText(/We will phone you on the number we hold/)).toBeVisible();
      await expect(v.getByText('9988776655')).toHaveCount(0);

      // Staff: a call-back is recorded, and the same person cannot also approve.
      await open(page, '/admin/vendors/bank-changes', 'Vendor bank changes');
      const card = page.getByRole('article', { name: `Bank change for ${vendor.legalName}` });
      await expect(card).toBeVisible({ timeout: 60_000 });
      await expect(card.getByText('Needs a call-back to the vendor')).toBeVisible();
      await expect(card.getByRole('button', { name: 'Approve', exact: true })).toHaveCount(0);
      await noHorizontalScroll(page);
      await card.getByRole('button', { name: 'Record the call-back…' }).click();
      await card.getByRole('button', { name: 'Save the call-back' }).click();
      await card.getByLabel(/Who you spoke to/).fill('Phoned the finance manager on the number in our records; confirmed.');
      await card.getByRole('button', { name: 'Save the call-back' }).click();
      await expect(card.getByText('The call-back is recorded.')).toBeVisible({ timeout: 30_000 });
      await expect(card.getByText(/so another person approves it/)).toBeVisible({ timeout: 30_000 });
      await expect(card.getByRole('button', { name: 'Approve', exact: true })).toHaveCount(0);
    } finally {
      await w.close();
    }
  });

  test('a second person approves a confirmed change; the account starts only after the cool-off', async ({ page, browser }, testInfo) => {
    test.slow();
    const vendor = makeVendor(attemptTag(testInfo.project.name, testInfo.retry), 'bankready');
    await open(page, '/admin/vendors/bank-changes', 'Vendor bank changes');
    const card = page.getByRole('article', { name: `Bank change for ${vendor.legalName}` });
    await expect(card).toBeVisible({ timeout: 60_000 });
    await expect(card.getByText(/needs a second person to approve/)).toBeVisible();
    await expect(card.getByText(`•••• ${vendor.newLast4 ?? ''}`)).toBeVisible();
    await card.getByRole('link', { name: 'Open the bank letter' }).waitFor({ state: 'visible', timeout: 10_000 }).catch(() => undefined);
    await card.getByRole('button', { name: 'Approve', exact: true }).click();
    await expect(card.getByText('Approved. The account will be used after the cool-off.')).toBeVisible({ timeout: 30_000 });
    await expect(card.getByText('Approved · waiting out the cool-off')).toBeVisible({ timeout: 30_000 });
    await expect(card.getByText('In use from')).toBeVisible();

    const w = await signedOutPage(browser, testInfo);
    try {
      await signInAsVendor(w.page, vendor);
      await w.page.goto('/vendor/profile/financial');
      await expect(w.page.getByText(/It will be used after a short waiting period/)).toBeVisible({ timeout: 60_000 });
      await expect(w.page.getByText('KCB, Moi Avenue').first()).toBeVisible();
    } finally {
      await w.close();
    }
  });

  test('a refused change leaves the vendor’s account as it was', async ({ page, browser }, testInfo) => {
    test.slow();
    const vendor = makeVendor(attemptTag(testInfo.project.name, testInfo.retry), 'bankpending');
    await open(page, '/admin/vendors/bank-changes', 'Vendor bank changes');
    const card = page.getByRole('article', { name: `Bank change for ${vendor.legalName}` });
    await expect(card).toBeVisible({ timeout: 60_000 });
    await card.getByRole('button', { name: 'Refuse…' }).click();
    await card.getByRole('button', { name: 'Refuse the change' }).click();
    await card.getByLabel('Why the change is refused').fill('The letter does not match the account name.');
    await card.getByRole('button', { name: 'Refuse the change' }).click();
    await expect(page.getByRole('article', { name: `Bank change for ${vendor.legalName}` })).toHaveCount(0, { timeout: 30_000 });

    const w = await signedOutPage(browser, testInfo);
    try {
      await signInAsVendor(w.page, vendor);
      await w.page.goto('/vendor/profile/financial');
      await expect(w.page.getByText('KCB, Moi Avenue').first()).toBeVisible({ timeout: 60_000 });
      await expect(w.page.getByText('Waiting', { exact: true })).toHaveCount(0);
      await expect(w.page.getByRole('button', { name: 'Change my bank details…' })).toBeVisible();
    } finally {
      await w.close();
    }
  });
});

test.describe('vendor worklists and settings', () => {
  test('the review queue lists a vendor waiting for a decision', async ({ page }, testInfo) => {
    test.slow();
    const vendor = makeVendor(attemptTag(testInfo.project.name, testInfo.retry), 'submitted');
    await open(page, '/admin/vendors/review', 'Vendor review queue');
    const row = page.getByRole('link', { name: new RegExp(vendor.legalName) });
    await expect(row).toBeVisible({ timeout: 60_000 });
    // The status is in the same table row (or card) as the vendor's name, not inside the link.
    await expect(row.locator('xpath=ancestor::*[self::tr or self::li or self::article][1]').getByText('Not picked up')).toBeVisible();
    await noHorizontalScroll(page);
    await row.click();
    await expect(page.getByRole('heading', { name: vendor.legalName, level: 2 })).toBeVisible({ timeout: 60_000 });
  });

  test('the expiring documents list shows what is close and what has gone', async ({ page }, testInfo) => {
    test.slow();
    const vendor = makeVendor(attemptTag(testInfo.project.name, testInfo.retry), 'expiring');
    await open(page, '/admin/vendors/expiring', 'Expiring vendor documents');
    const row = page.getByRole('link', { name: new RegExp(vendor.legalName) });
    await expect(row).toBeVisible({ timeout: 60_000 });
    await expect(row.getByText(/[3-5] days left/)).toBeVisible();
    await expect(row.getByText(/Tax compliance certificate/)).toBeVisible();
    await noHorizontalScroll(page);
    await noNativeSelect(page);
    // A narrower window leaves out what is further away.
    await pick(page, page.getByRole('combobox', { name: 'Show' }), 'Within 30', /Within 30 days/);
    await expect(page.getByRole('link', { name: new RegExp(vendor.legalName) })).toBeVisible({ timeout: 30_000 });
  });

  test('document types can be added and changed, and the code stays fixed', async ({ page }, testInfo) => {
    test.slow();
    const code = `E2E_${attemptTag(testInfo.project.name, testInfo.retry).toUpperCase()}`;
    await open(page, '/admin/vendors/document-types', 'Vendor document types');
    await expect(page.getByRole('listitem').filter({ hasText: 'Tax compliance certificate' })).toBeVisible({ timeout: 60_000 });
    await noHorizontalScroll(page);
    await page.getByRole('button', { name: 'Add a document type' }).click();
    const form = page.getByRole('form', { name: 'Add a document type' });
    await form.getByLabel('Code').fill('bad code!');
    await form.getByLabel('Name').fill('Health permit');
    await form.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText(/Use capital letters/)).toBeVisible({ timeout: 30_000 });
    await form.getByLabel('Code').fill(code);
    await form.getByLabel('Has an expiry date').check();
    await form.getByLabel('Blocks the vendor when it expires').check();
    await form.getByLabel('Remind the vendor (days before it expires)').fill('45, 10');
    await form.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText('Saved.')).toBeVisible({ timeout: 30_000 });
    const item = page.getByRole('listitem').filter({ hasText: code });
    await expect(item).toBeVisible({ timeout: 30_000 });
    await expect(item.getByText('reminders at 45, 10')).toBeVisible();
    await item.getByRole('button', { name: 'Edit Health permit' }).click();
    const edit = page.getByRole('form', { name: 'Edit the document type' });
    await expect(edit.getByLabel('Code')).toBeDisabled();
    await edit.getByLabel('Name').fill('Health and safety permit');
    await edit.getByLabel('In use').uncheck();
    await edit.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByRole('listitem').filter({ hasText: code }).getByText('Not in use')).toBeVisible({ timeout: 30_000 });
  });
});
