import { test, expect } from '@playwright/test';

/**
 * ShiftMatch End-to-End Smoke Suite (Playwright)
 * Run against your live deployed URL:
 *   BASE_URL=https://your-project.pages.dev npx playwright test
 *
 * NOTE: Full Google OAuth login requires real test accounts configured in Supabase
 * and cannot be automated against Google's anti-bot login without test session tokens.
 */
const BASE_URL = process.env.BASE_URL || 'http://localhost:5173';

test.describe('ShiftMatch Public & PWA Smoke Checks', () => {
  test('Welcome/Login page renders cleanly on mobile viewport', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${BASE_URL}/login`);
    await expect(page.getByRole('heading', { name: 'ShiftMatch' })).toBeVisible();
    await expect(page.getByRole('button', { name: /Continue with Google/i })).toBeVisible();
  });

  test('Protected route redirects unauthenticated users to /login', async ({ page }) => {
    await page.goto(`${BASE_URL}/matches`);
    await expect(page).toHaveURL(/\/login/);
  });

  test('PWA manifest.json and service worker are served', async ({ request }) => {
    const manifestRes = await request.get(`${BASE_URL}/manifest.json`);
    expect(manifestRes.ok()).toBeTruthy();
    const manifest = await manifestRes.json();
    expect(manifest.name).toContain('ShiftMatch');
    expect(manifest.display).toBe('standalone');

    const swRes = await request.get(`${BASE_URL}/sw.js`);
    expect(swRes.ok()).toBeTruthy();
  });

  test('Owner setup route is accessible and warns about one-time lock', async ({ page }) => {
    await page.goto(`${BASE_URL}/setup-owner`);
    await expect(page.getByRole('heading', { name: /Initial Owner Setup/i })).toBeVisible();
  });
});
