// The app on a phone: bottom navigation, "Altro" with the admin pages, options that open by
// themselves when they hold an error, filters in a sheet, detail menu, and the public page with
// "Scarica tutto" always on screen. Every step is checked for horizontal scrolling at 320 px.
import type { Page } from '@playwright/test';
import { checkA11y } from '../support/a11y.ts';
import { filesDir } from '../support/files.ts';
import { expect, test } from '../support/fixtures.ts';
import { sessionFile, waitForShareUrl } from '../support/ui.ts';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const PHONE = { viewport: { width: 320, height: 720 }, hasTouch: true, isMobile: true };
test.use({ storageState: sessionFile('admin'), ...PHONE });
test.describe.configure({ mode: 'serial' });

const TITLE = 'Dal telefono';
let shareUrl = '';

async function fits(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow, page.url()).toBeLessThanOrEqual(0);
}

const nav = (page: Page) => page.getByRole('navigation', { name: 'Navigazione principale' });

test('the bottom bar and "Altro" reach every page', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: 'Invia file' })).toBeVisible();
  await expect(nav(page).getByRole('link')).toHaveCount(4);
  await nav(page).getByRole('link', { name: 'Altro' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Altro' })).toBeVisible();
  await page.getByRole('button', { name: 'Impostazioni' }).click();
  await fits(page);
  await checkA11y(page, 'phone-more');

  const paths = await page
    .getByRole('main')
    .getByRole('link')
    .evaluateAll((links) => links.map((link) => link.getAttribute('href')!));
  expect(paths).toContain('/admin/settings/storage');
  for (const path of [...new Set(paths)]) {
    await page.goto(path);
    await expect(page.getByRole('link', { name: 'Torna a Altro' })).toBeVisible();
    await page.waitForLoadState('networkidle');
    await fits(page);
    await checkA11y(page, `phone${path.replaceAll('/', '-')}`);
  }
  await page.getByRole('link', { name: 'Torna a Altro' }).click();
  await expect(page).toHaveURL(/\/more$/);
});

test('an error in a closed option opens it, then the transfer is sent', async ({ page }) => {
  const dir = join(filesDir, 'phone-spec');
  mkdirSync(dir, { recursive: true });
  const files = ['appunti.txt', 'un-nome-di-file-molto-lungo-che-deve-andare-a-capo-da-solo.txt'];
  for (const name of files) writeFileSync(join(dir, name), name);

  await page.goto('/');
  await page.getByTestId('file-input').setInputFiles(files.map((name) => join(dir, name)));
  await expect(page.getByRole('heading', { name: /^2 file scelti/ })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Altri file' })).toBeVisible();

  const limit = page.getByRole('textbox', { name: /^Limite di download/ });
  const limitRow = page.getByRole('button', { name: /^Limite di download/ });
  await limitRow.click();
  await limit.fill('zero');
  await limitRow.click();
  await expect(limit).toBeHidden();
  await page.getByRole('button', { name: 'Crea link' }).click();
  await expect(limit).toBeVisible();
  await limit.fill('5');
  await page.getByRole('button', { name: /^Titolo e messaggio/ }).click();
  await page.getByLabel('Titolo', { exact: false }).first().fill(TITLE);
  await page.getByRole('radio', { name: 'Mai', exact: true }).click();
  await fits(page);
  await checkA11y(page, 'phone-send');

  await page.getByRole('button', { name: 'Crea link' }).click();
  shareUrl = await waitForShareUrl(page);
  await fits(page);

  // Toasts have no close button here: a swipe sends them away.
  const toast = page.locator('[data-sonner-toast]', { hasText: 'Caricamento completato' });
  await expect(toast).toBeVisible();
  await expect(toast.getByRole('button')).toHaveCount(0);
  const box = (await toast.boundingBox())!;
  const y = box.y + box.height / 2;
  const touch = await page.context().newCDPSession(page);
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', x?: number) =>
    touch.send('Input.dispatchTouchEvent', { type, touchPoints: x ? [{ x, y }] : [] });
  await send('touchStart', box.x + 60);
  for (let x = 80; x <= 200; x += 20) await send('touchMove', box.x + x);
  await send('touchEnd');
  await expect(toast).toHaveCount(0, { timeout: 2000 });
});

test('the lists have rows, and filters in a sheet', async ({ page }) => {
  await page.goto('/transfers');
  await expect(page.getByRole('link', { name: TITLE })).toBeVisible();
  await expect(page.getByRole('table')).toHaveCount(0);
  await fits(page);
  await checkA11y(page, 'phone-transfers');
  await page.getByRole('button', { name: /^Filtri/ }).click();
  const sheet = page.getByRole('dialog', { name: 'Filtri' });
  await sheet.getByLabel('Stato').click();
  await page.getByRole('option', { name: 'Attivo' }).click();
  await checkA11y(page, 'phone-filters');
  await sheet.getByRole('button', { name: 'Mostra i risultati' }).click();
  await expect(page.getByRole('button', { name: /^Filtri 1/ })).toBeVisible();
  await expect(page.getByRole('link', { name: TITLE })).toBeVisible();
});

test('a swipe anywhere on the screen changes tab', async ({ page }) => {
  await page.goto('/');
  const title = (name: string) => page.getByRole('heading', { level: 1, name, exact: true });
  await expect(title('Invia file')).toBeVisible();
  const touch = await page.context().newCDPSession(page);
  const swipe = async (from: number, to: number, y: number) => {
    const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', x?: number) =>
      touch.send('Input.dispatchTouchEvent', { type, touchPoints: x ? [{ x, y }] : [] });
    await send('touchStart', from);
    for (let i = 1; i <= 5; i += 1) await send('touchMove', from + ((to - from) * i) / 5);
    await send('touchEnd');
  };
  await swipe(280, 80, 30); // at the top
  await expect(page).toHaveURL(/\/transfers$/);
  await expect(title('Trasferimenti')).toBeVisible();
  await swipe(280, 80, 400); // on the page
  await expect(page).toHaveURL(/\/requests$/);
  await expect(title('Ricevi file')).toBeVisible();
  await swipe(280, 80, 690); // on the bottom bar
  await expect(title('Altro')).toBeVisible();
  await swipe(80, 280, 400);
  await expect(page).toHaveURL(/\/requests$/);
  await fits(page);
});

test('the new version of the site is loaded without closing it', async ({ page }) => {
  await page.goto('/transfers');
  await expect(page.getByRole('link', { name: TITLE })).toBeVisible();
  await page.evaluate(() => Object.assign(window, { oldPage: true }));
  const isOld = () => page.evaluate(() => 'oldPage' in window);
  const comeBack = () => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));

  const same = page.waitForResponse('**/index.html');
  await comeBack();
  await same;
  expect(await isOld()).toBe(true);

  await page.route('**/index.html', async (route) => {
    const response = await route.fetch();
    const body = (await response.text()).replace(/(\/assets\/index-)[^."]+\.js/, '$1updated.js');
    await route.fulfill({ response, body });
  });
  const reloaded = page.waitForEvent('load');
  await comeBack();
  await reloaded;
  expect(await isOld()).toBe(false);
  await expect(page.getByRole('link', { name: TITLE })).toBeVisible();
});

test('the public page keeps "Scarica tutto" on screen and can select files', async ({
  newSession,
}) => {
  const page = await newSession(PHONE);
  await page.goto(shareUrl);
  await expect(page.getByRole('heading', { name: TITLE })).toBeVisible();
  await expect(page.getByRole('link', { name: /^Scarica tutto/ })).toBeInViewport({ ratio: 1 });
  await expect(page.getByText('Restano 5 download su 5')).toBeVisible();
  await fits(page);
  await checkA11y(page, 'phone-download');
  await page.getByRole('button', { name: 'Seleziona' }).click();
  await page.getByRole('checkbox', { name: 'Seleziona appunti.txt' }).click();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('link', { name: /^Scarica 1 file/ }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/\.zip$/);
  await checkA11y(page, 'phone-download-select');
});

test('the detail menu deletes the transfer and "Esci" ends the session', async ({ page }) => {
  await page.goto('/transfers');
  await page.getByRole('link', { name: TITLE }).click();
  await expect(page.getByRole('heading', { level: 1, name: TITLE })).toBeVisible();
  await fits(page);
  await checkA11y(page, 'phone-detail');
  await page.getByRole('button', { name: `Azioni per ${TITLE}` }).click();
  await page.getByRole('menuitem', { name: 'Elimina' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Elimina' }).click();
  await expect(page).toHaveURL(/\/transfers$/);
  await expect(page.getByRole('link', { name: TITLE })).toHaveCount(0);

  await nav(page).getByRole('link', { name: 'Altro' }).click();
  await page.getByRole('button', { name: 'Esci' }).click();
  await expect(page.getByRole('heading', { name: 'Accedi' })).toBeVisible();
  await fits(page);
});
