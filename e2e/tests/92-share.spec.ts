// Android's Share menu: the system sends the shared files to /share-target with the same multipart
// POST as a form, so a form stands in for it. The service worker keeps them, also through a login,
// and the send page lists them. (Before 95-phone, which ends the admin session.)
import type { Page } from '@playwright/test';
import { createHash } from 'node:crypto';
import { expect, test } from '../support/fixtures.ts';
import { downloadFileHash, submitTransfer } from '../support/transfers.ts';
import { sessionFile } from '../support/ui.ts';

interface Manifest {
  share_target: { action: string; method: string; enctype: string; params: { files: unknown[] } };
}

const FILES = [
  {
    name: 'foto è.jpg',
    mimeType: 'image/jpeg',
    buffer: Buffer.alloc(3 * 1024 * 1024 + 5, 'p\r\n--\r\n'),
  },
  { name: 'note.txt', mimeType: 'text/plain', buffer: Buffer.from('shared note') },
];

/** Shares `FILES` from the page that is open, the way the manifest tells the system to do. */
async function share(page: Page) {
  await page.evaluate(async () => {
    const response = await fetch('/site.webmanifest');
    const { share_target: target } = (await response.json()) as Manifest;
    const form = document.createElement('form');
    form.id = 'share';
    Object.assign(form, target.method && { method: target.method, enctype: target.enctype });
    form.action = target.action;
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    input.name = (target.params.files[0] as { name: string }).name;
    form.append(input);
    document.body.append(form);
  });
  await page.locator('#share input').setInputFiles(FILES);
  await page.evaluate(() => (document.getElementById('share') as HTMLFormElement).submit());
}

/** How many shares are kept in the private storage of the site. */
async function storedShares(page: Page): Promise<number> {
  return page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const shares = await root.getDirectoryHandle('shared-files');
    let count = 0;
    for await (const _ of shares.keys()) count += 1;
    return count;
  });
}

async function waitForWorker(page: Page) {
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
}

test.describe('logged in', () => {
  test.use({ storageState: sessionFile('admin') });

  test('shared files are listed on the send page and can be sent', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Invia file' })).toBeVisible();
    await waitForWorker(page);
    await share(page);

    const list = page.getByRole('list', { name: 'File selezionati' });
    await expect(list.getByText('foto è.jpg')).toBeVisible();
    await expect(list.getByText('note.txt')).toBeVisible();
    await expect(page).toHaveURL('/');
    expect(await storedShares(page)).toBe(1);
    const url = await submitTransfer(page);
    // The copies on the phone are gone, and what was sent is what was shared.
    await expect.poll(() => storedShares(page)).toBe(0);
    await page.goto(url);
    const saved = await downloadFileHash(page, 'foto è.jpg', 'shared.jpg');
    expect(saved).toBe(createHash('sha256').update(FILES[0]!.buffer).digest('hex'));
  });
});

test('without the service worker the send page asks to choose the files', async ({ request }) => {
  const response = await request.post('/share-target', {
    multipart: { files: FILES[0]! },
    maxRedirects: 0,
  });
  expect(response.status()).toBe(303);
  expect(response.headers()['location']).toBe('/?shared=failed');
});

test('shared files wait for the login', async ({ page, context, browser }) => {
  // The worker is there from an earlier visit, the session is over.
  const admin = await browser.newContext({ storageState: sessionFile('admin') });
  const { cookies } = await admin.storageState();
  await admin.close();
  await context.addCookies(cookies);
  await page.goto('/');
  await waitForWorker(page);
  await context.clearCookies();

  await share(page);
  await expect(page).toHaveURL(/\/login\?returnTo=/);
  // Logging in brings back to the same address.
  await context.addCookies(cookies);
  await page.goto(new URL(page.url()).searchParams.get('returnTo')!);
  await expect(
    page.getByRole('list', { name: 'File selezionati' }).getByText('note.txt'),
  ).toBeVisible();
});
