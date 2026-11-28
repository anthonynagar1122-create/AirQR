import { expect, test } from '@playwright/test';

async function expectNoHorizontalOverflow(page: import('@playwright/test').Page) {
  const sizes = await page.evaluate(() => ({
    viewport: document.documentElement.clientWidth,
    document: document.documentElement.scrollWidth,
    body: document.body.scrollWidth,
  }));
  expect(sizes.document, 'document should not overflow horizontally').toBeLessThanOrEqual(sizes.viewport + 1);
  expect(sizes.body, 'body should not overflow horizontally').toBeLessThanOrEqual(sizes.viewport + 1);
}

test('landing and owner registration screens fit the viewport', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('link', { name: /Register your restaurant/i }).first()).toBeVisible();
  await expectNoHorizontalOverflow(page);

  await page.goto('/register');
  await expect(page.getByRole('heading', { name: 'Register your restaurant' })).toBeVisible();
  await expect(page.getByLabel('Restaurant / cafe name')).toBeVisible();
  await expect(page.getByLabel('Email')).toBeVisible();
  await expectNoHorizontalOverflow(page);
});

test('guest QR deep links fail gracefully and stay within the viewport', async ({ page }) => {
  await page.goto('/r/airqr-responsive-missing/t/1');
  await expect(page.getByText('Page not found')).toBeVisible();
  await expect(page.getByText(/We couldn't find this restaurant/i)).toBeVisible();
  await expectNoHorizontalOverflow(page);
});
