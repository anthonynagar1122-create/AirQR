import { expect, test, type Page } from '@playwright/test';
import jsQR from 'jsqr';
import { PNG } from 'pngjs';

async function noHorizontalOverflow(page: Page) {
  const widths = await page.evaluate(() => ({
    viewport: document.documentElement.clientWidth,
    document: document.documentElement.scrollWidth,
    body: document.body.scrollWidth,
  }));
  expect(widths.document).toBeLessThanOrEqual(widths.viewport + 1);
  expect(widths.body).toBeLessThanOrEqual(widths.viewport + 1);
}

async function decodeQrImage(page: Page): Promise<string> {
  const image = page.locator('img[alt^="QR code for"]');
  await expect(image).toBeVisible();
  const src = await image.getAttribute('src');
  expect(src).toMatch(/^data:image\/png;base64,/);
  const png = PNG.sync.read(Buffer.from((src as string).split(',')[1], 'base64'));
  const decoded = jsQR(new Uint8ClampedArray(png.data), png.width, png.height);
  expect(decoded, 'the generated table QR should decode as a real QR image').not.toBeNull();
  return decoded!.data;
}

async function deleteAuthAccount(email: string, password: string, apiKey: string) {
  const signIn = await fetch('https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=' + apiKey, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password, returnSecureToken: true }),
  });
  if (!signIn.ok) {
    const error = await signIn.json() as { error?: { message?: string } };
    if (error.error?.message === 'EMAIL_NOT_FOUND' || error.error?.message === 'USER_NOT_FOUND') return;
    throw new Error('A synthetic Firebase test account could not be checked during cleanup.');
  }
  const credentials = await signIn.json() as { idToken?: string };
  if (!credentials.idToken) throw new Error('Firebase did not return a token for the synthetic account cleanup.');
  const deletion = await fetch('https://identitytoolkit.googleapis.com/v1/accounts:delete?key=' + apiKey, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ idToken: credentials.idToken }),
  });
  expect(deletion.ok, 'synthetic Firebase Auth account should be deleted').toBeTruthy();
}

test('owner, staff and mobile guest stay in sync through QR order, kitchen and billing', async ({ browser }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-chromium', 'full Firebase test runs once on desktop; guest uses a mobile viewport');
  const baseURL = testInfo.project.use.baseURL as string;
  const apiKey = process.env.FIREBASE_API_KEY || process.env.VITE_FIREBASE_API_KEY;
  expect(apiKey, 'E2E runner must resolve the public Firebase API key').toBeTruthy();

  const suffix = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const ownerEmail = 'airqr-e2e-owner-' + suffix + '@example.test';
  const staffEmail = 'airqr-e2e-waiter-' + suffix + '@example.test';
  const password = 'AirQR-E2E-' + suffix + '-P@ss9';
  const businessName = 'AirQR QA Restaurant ' + suffix;

  const ownerContext = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const staffContext = await browser.newContext({ viewport: { width: 1180, height: 850 } });
  const guestContext = await browser.newContext({
    viewport: { width: 390, height: 844 },
    screen: { width: 390, height: 844 },
    deviceScaleFactor: 3,
    isMobile: true,
    hasTouch: true,
  });
  const ownerPage = await ownerContext.newPage();
  const staffPage = await staffContext.newPage();
  const guestPage = await guestContext.newPage();

  let ownerRegistered = false;
  let guestSlug = '';

  try {
    await ownerPage.goto('/register');
    await ownerPage.getByLabel('Restaurant / cafe name').fill(businessName);
    await ownerPage.getByLabel('City').fill('Jaipur');
    await ownerPage.getByLabel('Address').fill('Automated browser QA record');
    await ownerPage.getByLabel('Business phone').fill('9999990000');
    await ownerPage.getByLabel('Number of tables').fill('2');
    await ownerPage.getByLabel('Your name').fill('AirQR QA Owner');
    await ownerPage.getByLabel('Email').fill(ownerEmail);
    await ownerPage.getByLabel('Password (min 8)').fill(password);
    await ownerPage.getByLabel('Confirm password').fill(password);
    await ownerPage.getByRole('checkbox').last().check();
    await ownerPage.getByRole('button', { name: 'Create restaurant account' }).click();
    await expect(ownerPage).toHaveURL(/\/app\/settings\?welcome=1$/);
    ownerRegistered = true;
    await expect(ownerPage.getByTestId('restaurant-title')).toContainText(businessName);
    await expect(ownerPage.getByTestId('sync-status')).toContainText('Live sync', { timeout: 30_000 });

    // Configure a clearly synthetic VPA so the guest bill exposes the same "I've paid" path.
    await ownerPage.goto('/app/settings');
    await ownerPage.getByLabel('UPI ID').fill('airqrtest@okaxis');
    await ownerPage.getByRole('button', { name: 'Save settings' }).click();
    await expect(ownerPage.getByText('Settings saved')).toBeVisible();

    await ownerPage.goto('/app/staff');
    await ownerPage.getByRole('button', { name: /Add staff login/i }).click();
    await ownerPage.getByLabel('Name').fill('AirQR QA Waiter');
    await ownerPage.getByLabel('Email (used to log in)').fill(staffEmail);
    await ownerPage.getByLabel('Phone').fill('9999990001');
    await ownerPage.getByLabel('Role').selectOption('waiter');
    await ownerPage.getByLabel('Temporary password (min 8)').fill(password);
    await ownerPage.getByRole('button', { name: 'Create login' }).click();
    await expect(ownerPage.getByText(staffEmail)).toBeVisible();

    await staffPage.goto('/login');
    await staffPage.getByLabel('Email').fill(staffEmail);
    await staffPage.getByLabel('Password').fill(password);
    await staffPage.getByRole('button', { name: 'Log in' }).click();
    await expect(staffPage).toHaveURL(/\/app\/dashboard$/);
    await expect(staffPage.getByTestId('sync-status')).toContainText('Live sync', { timeout: 30_000 });

    await ownerPage.goto('/app/tables');
    await expect(ownerPage.getByRole('button', { name: /Table 1/ })).toBeVisible();
    await ownerPage.getByRole('button', { name: /Table 1/ }).click();
    await ownerPage.getByRole('button', { name: '▦ QR' }).click();
    const guestUrl = await decodeQrImage(ownerPage);
    const parsedGuestUrl = new URL(guestUrl);
    guestSlug = parsedGuestUrl.pathname.split('/')[2] || '';
    expect(parsedGuestUrl.origin).toBe(new URL(baseURL).origin);
    expect(parsedGuestUrl.pathname).toMatch(/^\/r\/[^/]+\/t\/1$/);

    await guestPage.goto(guestUrl);
    await expect(guestPage.getByText(businessName, { exact: false }).first()).toBeVisible();
    await expect(guestPage.getByText('Menu')).toBeVisible();
    await noHorizontalOverflow(guestPage);

    await guestPage.getByRole('button', { name: /\+ ADD/i }).first().click();
    await guestPage.getByRole('button', { name: /Review order/i }).click();
    await guestPage.getByRole('button', { name: /Place order/i }).click();
    await expect(guestPage.getByText('Ordered so far')).toBeVisible();

    await staffPage.goto('/app/kitchen');
    await expect(staffPage.getByRole('heading', { name: /Kitchen/ })).toBeVisible();
    await expect(staffPage.getByText(/Table 1/).first()).toBeVisible({ timeout: 30_000 });

    const preparingButton = staffPage.getByRole('button', { name: /Preparing/ }).first();
    await expect(preparingButton).toBeVisible();
    await preparingButton.click();
    await ownerPage.goto('/app/kitchen');
    await expect(ownerPage.getByText('Preparing').first()).toBeVisible({ timeout: 30_000 });

    await guestPage.getByRole('button', { name: 'Get bill' }).click();
    await expect(guestPage.getByRole('button', { name: /I've paid/i })).toBeVisible();
    await guestPage.getByRole('button', { name: /I've paid/i }).click();
    await expect(guestPage.getByText(/Waiting for staff to confirm your payment/i)).toBeVisible();

    await staffPage.goto('/app/tables');
    await expect(staffPage.getByRole('button', { name: /Table 1/ })).toBeVisible();
    await staffPage.getByRole('button', { name: /Table 1/ }).click();
    await staffPage.getByRole('button', { name: '💳 Settle' }).click();
    await expect(staffPage.getByRole('button', { name: /Mark paid/ })).toBeVisible();
    await staffPage.getByRole('button', { name: /Mark paid/ }).click();
    await expect(guestPage.getByRole('heading', { name: 'Payment received!' })).toBeVisible({ timeout: 30_000 });
    await expect(ownerPage.getByTestId('sync-status')).toContainText('Live sync');
    await noHorizontalOverflow(ownerPage);
    await noHorizontalOverflow(staffPage);
    await noHorizontalOverflow(guestPage);
  } finally {
    if (ownerRegistered) {
      await ownerPage.goto('/app/settings');
      ownerPage.once('dialog', (dialog) => dialog.accept('DELETE'));
      await ownerPage.getByRole('button', { name: 'Delete restaurant account' }).click();
      await expect(ownerPage).toHaveURL('/');
      if (guestSlug) {
        const deletedSlug = await fetch(
          'https://firestore.googleapis.com/v1/projects/airqr-b6e0e/databases/(default)/documents/slugs/' + guestSlug
        );
        expect(deletedSlug.status, 'temporary restaurant QR slug should be removed from Firestore').toBe(404);
      }
    }
    await deleteAuthAccount(staffEmail, password, apiKey as string);
    await deleteAuthAccount(ownerEmail, password, apiKey as string);
    await Promise.all([ownerContext.close(), staffContext.close(), guestContext.close()]);
  }
});
