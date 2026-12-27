// Screenshots + accessibility run (see scripts/screenshots.mjs). One serial test drives the whole
// app on a fresh stack: setup wizard, admin, transfer, public download. Every page is captured in
// light and dark and checked with axe-core; serious/critical violations and CSP violations fail it.
import { type BrowserContextOptions, type Page } from '@playwright/test';
import { openOption } from '../support/transfers.ts';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { analyzeA11y, type A11yFinding } from '../support/a11y.ts';
import { readSetupCode } from '../support/compose.ts';
import { expect, test } from '../support/fixtures.ts';
import { repoRoot } from '../support/paths.ts';
import { nextTotp } from '../support/totp.ts';

const outDir = join(repoRoot, 'docs', 'screenshots');

const ADMIN_EMAIL = 'admin@example.com';
const ADMIN_NAME = 'Giulia Rossi';
const ADMIN_PASSWORD = 'Correct-Horse-Battery-42';
const USER_EMAIL = 'marco@example.com';
const USER_PASSWORD = 'Another-Strong-Passphrase-7';
const LINK_PASSWORD = 'segreta-12345';

const FOLDER_NAME = 'Vacanza 2026';

/** Writes the sample folder picked in the screenshots (5 files in 3 levels) and returns its path. */
function makeFolder(): string {
  const root = join(repoRoot, 'e2e', '.output', 'shot-folder');
  rmSync(root, { recursive: true, force: true });
  const files: [string, number][] = [
    ['mappa-del-percorso.pdf', 90_000],
    ['foto/agosto/tramonto-sulla-spiaggia-di-cala-goloritze-con-nome-molto-lungo.jpg', 210_000],
    ['foto/agosto/colazione.jpg', 120_000],
    ['foto/settembre/rientro.jpg', 80_000],
    ['note.txt', 600],
  ];
  for (const [rel, size] of files) {
    const path = join(root, FOLDER_NAME, rel);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, Buffer.alloc(size, 5));
  }
  return join(root, FOLDER_NAME);
}

type Theme = 'light' | 'dark';
const DESKTOP = { width: 1280, height: 800 };
const MOBILE = { width: 375, height: 812 };

interface Finding extends A11yFinding {
  shot: string;
}
const findings: Finding[] = [];
let axeRuns = 0;

async function applyTheme(page: Page, theme: Theme): Promise<void> {
  // The app follows the system setting by default, so emulating it exercises the real code path
  // (ThemeProvider, theme-dependent logo) instead of toggling a class by hand.
  await page.emulateMedia({ colorScheme: theme });
  await page.waitForTimeout(500);
}

async function runAxe(page: Page, shot: string): Promise<void> {
  axeRuns += 1;
  for (const violation of await analyzeA11y(page)) findings.push({ shot, ...violation });
}

interface CaptureOptions {
  /** Capture the whole page height instead of the viewport only. */
  full?: boolean;
  /** Themes to capture (default: both). */
  themes?: Theme[];
}

/**
 * Resizes the viewport to the page height (instead of Playwright's `fullPage`, which stitches
 * fixed elements such as the sidebar at the wrong place) and returns the original size.
 */
async function fitViewportToContent(page: Page): Promise<() => Promise<void>> {
  const original = page.viewportSize() ?? DESKTOP;
  await page.setViewportSize({ width: original.width, height: original.height });
  const height = await page.evaluate(() =>
    Math.max(document.documentElement.scrollHeight, document.body.scrollHeight),
  );
  await page.setViewportSize({ width: original.width, height: Math.min(height, 4000) });
  await page.waitForTimeout(300);
  return () => page.setViewportSize(original);
}

/** Screenshots the current page in each theme (docs/screenshots/<name>-<theme>.png) plus axe. */
async function capture(page: Page, name: string, options: CaptureOptions = {}): Promise<void> {
  mkdirSync(outDir, { recursive: true });
  const restore = options.full ? await fitViewportToContent(page) : null;
  for (const theme of options.themes ?? ['light', 'dark']) {
    await applyTheme(page, theme);
    const shot = `${name}-${theme}`;
    await page.screenshot({
      path: join(outDir, `${shot}.png`),
      animations: 'disabled',
      caret: 'hide',
    });
    await runAxe(page, shot);
  }
  await applyTheme(page, 'light');
  await restore?.();
}

async function settle(page: Page): Promise<void> {
  await page.waitForLoadState('networkidle');
}

test.describe.configure({ mode: 'serial' });

test('screenshots and accessibility', async ({ newSession }) => {
  const newContext = async (options: BrowserContextOptions = {}) => {
    const page = await newSession({ viewport: DESKTOP, ...options });
    return { context: page.context(), page };
  };
  // ---------------------------------------------------------------- setup wizard
  const wizard = await newContext();
  const w = wizard.page;
  await w.goto('/setup');
  await expect(w.getByLabel('Codice di configurazione')).toBeVisible();
  await settle(w);
  await capture(w, '01-setup-code');

  await w.getByLabel('Codice di configurazione').fill(await readSetupCode());
  await w.getByRole('button', { name: 'Continua' }).click();

  await w.getByLabel('Email', { exact: true }).fill(ADMIN_EMAIL);
  await w.getByLabel('Nome visualizzato').fill(ADMIN_NAME);
  await w.getByLabel(/^Password/).fill(ADMIN_PASSWORD);
  await w.getByLabel('Conferma password').fill(ADMIN_PASSWORD);
  await w.getByRole('button', { name: 'Continua' }).click();

  const secretBox = w.locator('code[aria-labelledby]');
  await expect(secretBox).toBeVisible();
  const secret = ((await secretBox.textContent()) ?? '').replace(/\s/g, '');
  expect(secret).toMatch(/^[A-Z2-7]{16,}$/);
  await settle(w);
  await capture(w, '02-setup-admin-qr', { themes: ['light'] });
  const nextAdminCode = () => nextTotp(secret);
  await w
    .getByLabel(/Inserisci il codice a 6 cifre/)
    .first()
    .fill(await nextAdminCode());

  await w.getByLabel('Ho salvato i codici di recupero in un posto sicuro').check();
  await w.getByRole('button', { name: 'Continua' }).click();

  await w.getByRole('button', { name: 'Invia email di prova' }).click();
  await expect(w.getByText('Email di prova inviata').first()).toBeVisible();
  await capture(w, '03-setup-smtp', { themes: ['light'] });
  await w.getByRole('button', { name: 'Salva e continua' }).click();

  // Cloudflare is skipped in local mode.
  await expect(w.getByText('Saltato in modalità locale')).toBeVisible();
  await w.getByRole('button', { name: 'Continua' }).click();
  // File storage (optional step): local disk by default, S3 fields appear on demand.
  await expect(w.getByRole('heading', { name: 'Dove salvare i file' })).toBeVisible();
  await settle(w);
  await capture(w, '22-setup-storage');
  await w.getByRole('button', { name: 'Continua' }).click();
  await expect(w.getByLabel("Nome dell'istanza")).toBeVisible();
  await w.getByRole('button', { name: 'Continua' }).click();
  await w.getByRole('button', { name: 'Concludi la configurazione' }).click();
  await expect(w.getByRole('navigation').first()).toBeVisible();

  // ---------------------------------------------------------------- admin creates a user
  await w.goto('/admin/users');
  await w.getByRole('button', { name: 'Nuovo utente' }).click();
  const dialog = w.getByRole('dialog');
  await dialog.getByLabel('Email', { exact: true }).fill(USER_EMAIL);
  await dialog.getByLabel('Nome visualizzato').fill('Marco Bianchi');
  await dialog.getByLabel(/^Password/).fill(USER_PASSWORD);
  await dialog.getByRole('button', { name: 'Crea', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(w.getByText(USER_EMAIL).first()).toBeVisible();
  await wizard.context.close();

  // ---------------------------------------------------------------- login + 2FA
  const admin = await newContext();
  const a = admin.page;
  await a.goto('/login');
  await expect(a.getByRole('heading', { name: 'Accedi' })).toBeVisible();
  await settle(a);
  await capture(a, '04-login');
  await a.getByLabel('Email', { exact: true }).fill(ADMIN_EMAIL);
  await a.getByLabel(/^Password/).fill(ADMIN_PASSWORD);
  await a.getByRole('button', { name: 'Accedi', exact: true }).click();
  await expect(a.getByRole('heading', { name: 'Verifica in due passaggi' })).toBeVisible();
  await capture(a, '05-login-2fa');
  const code = await nextAdminCode();
  await a.getByLabel('Codice di autenticazione').first().fill(code);
  await expect(a.getByRole('heading', { name: 'Invia file' })).toBeVisible();

  // ---------------------------------------------------------------- new transfer
  await settle(a);
  await a.getByTestId('file-input').setInputFiles([
    {
      name: 'relazione-annuale.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.alloc(180_000, 7),
    },
    { name: 'foto-vacanza.jpg', mimeType: 'image/jpeg', buffer: Buffer.alloc(420_000, 3) },
    { name: 'note.txt', mimeType: 'text/plain', buffer: Buffer.from('Ciao, ecco i file.\n') },
  ]);
  await expect(a.getByText('relazione-annuale.pdf').first()).toBeVisible();
  // A folder with subfolders and a long name, to show the grouped selection and the tree.
  await a.getByTestId('folder-input').setInputFiles(makeFolder());
  await expect(
    a.getByRole('button', { name: new RegExp(`^${FOLDER_NAME} .*5 file`) }),
  ).toBeVisible();
  await a.getByRole('button', { name: new RegExp(`^${FOLDER_NAME} `) }).click();
  await openOption(a, 'Titolo e messaggio');
  await a.getByLabel('Titolo').fill('Documenti della vacanza');
  await a
    .getByLabel('Messaggio')
    .fill('Ciao! Qui ci sono i file di cui parlavamo. Scrivimi se manca qualcosa.');
  await openOption(a, 'Password');
  await a.getByLabel(/^Password/).fill(LINK_PASSWORD);
  await openOption(a, 'Limite di download');
  await a.getByLabel('Limite di download').fill('5');
  await capture(a, '06-new-transfer', { full: true });

  await a.getByRole('button', { name: 'Crea link' }).click();
  await expect(a.getByRole('heading', { name: 'Il tuo trasferimento è pronto' })).toBeVisible({
    timeout: 90_000,
  });
  const shareUrl = await a.locator('#share-url').inputValue();
  expect(shareUrl).toContain('/d/');
  await settle(a);
  await a.waitForTimeout(1500);
  await capture(a, '07-upload-success', { full: true });

  // ---------------------------------------------------------------- transfer list + detail
  await a.goto('/transfers');
  await expect(a.getByText('Documenti della vacanza').first()).toBeVisible();
  await settle(a);
  await capture(a, '08-transfers');
  await a.getByRole('link', { name: 'Documenti della vacanza' }).first().click();
  await expect(a.getByRole('heading', { name: 'Documenti della vacanza' }).first()).toBeVisible();
  await settle(a);
  await capture(a, '09-transfer-detail', { full: true });

  // ---------------------------------------------------------------- public download
  const visitor = await newContext();
  const v = visitor.page;
  await v.goto(shareUrl);
  await expect(v.getByText('Questo trasferimento è protetto')).toBeVisible();
  await settle(v);
  await capture(v, '10-download-locked');
  await v.getByLabel(/^Password/).fill(LINK_PASSWORD);
  await v.getByRole('button', { name: 'Sblocca' }).click();
  await expect(v.getByText('relazione-annuale.pdf').first()).toBeVisible();
  await settle(v);
  await capture(v, '11-download-unlocked', { full: true });
  await visitor.context.close();

  // ---------------------------------------------------------------- profile + admin
  for (const [path, name, heading, full] of [
    ['/profile', '12-profile', 'Profilo', true],
    ['/admin/users', '13-admin-users', 'Utenti', false],
    ['/admin/storage', '14-admin-storage', 'Spazio', true],
    ['/admin/settings/general', '15-admin-settings', 'Generali', true],
    ['/admin/appearance', '16-admin-appearance', 'Aspetto', true],
  ] as const) {
    await a.goto(path);
    await expect(a.getByRole('heading', { name: heading, exact: true }).first()).toBeVisible();
    await settle(a);
    await capture(a, name, { full });
  }

  // ---------------------------------------------------------------- file storage settings
  await a.goto('/admin/settings/storage');
  await expect(
    a.getByRole('heading', { name: 'Archiviazione dei file', exact: true }),
  ).toBeVisible();
  await a.getByRole('radio', { name: /Archiviazione compatibile S3/ }).click();
  await a.getByLabel(/^Endpoint/).fill('https://abc123.r2.cloudflarestorage.com');
  await a.getByLabel(/^Regione/).fill('auto');
  await a.getByLabel(/^Bucket/).fill('easysend-files');
  await a.getByLabel(/^Access key ID/).fill('0123456789abcdef');
  await settle(a);
  await capture(a, '23-admin-settings-storage', { full: true });

  // ---------------------------------------------------------------- file requests
  await a.goto('/requests');
  await expect(a.getByRole('heading', { name: 'Ricevi file' })).toBeVisible();
  await a.getByRole('button', { name: 'Nuova richiesta' }).first().click();
  const requestDialog = a.getByRole('dialog');
  await requestDialog.getByLabel(/^Titolo/).fill('Documenti per la dichiarazione');
  await requestDialog
    .getByLabel(/^Istruzioni/)
    .fill('Carica qui le fatture e le ricevute del 2025. Puoi inviare più file insieme.');
  await requestDialog.getByRole('button', { name: 'Crea', exact: true }).click();
  const requestLink = a.getByLabel('Link di invio');
  await expect(requestLink).toBeVisible();
  const requestUrl = await requestLink.inputValue();
  expect(requestUrl).toContain('/r/');
  await settle(a);
  await capture(a, '20-requests', { full: true });

  const uploader = await newContext();
  const u = uploader.page;
  await u.goto(requestUrl);
  await expect(u.getByText('Carica qui le fatture')).toBeVisible();
  await settle(u);
  await capture(u, '21-submit', { full: true });
  await uploader.context.close();

  // ---------------------------------------------------------------- mobile (375x812)
  const storageState = await admin.context.storageState();
  const guest = await newContext({ viewport: MOBILE });
  await guest.page.goto('/login');
  await expect(guest.page.getByRole('heading', { name: 'Accedi' })).toBeVisible();
  await settle(guest.page);
  await capture(guest.page, '17-login-mobile');

  await guest.page.goto(shareUrl);
  await guest.page.getByLabel(/^Password/).fill(LINK_PASSWORD);
  await guest.page.getByRole('button', { name: 'Sblocca' }).click();
  await expect(guest.page.getByText('relazione-annuale.pdf').first()).toBeVisible();
  await settle(guest.page);
  await capture(guest.page, '19-download-unlocked-mobile', { full: true });
  await guest.context.close();

  const phone = await newContext({ viewport: MOBILE, storageState });
  await phone.page.goto('/');
  await expect(phone.page.getByRole('heading', { name: 'Invia file' })).toBeVisible();
  await phone.page
    .getByTestId('file-input')
    .setInputFiles([
      { name: 'relazione-annuale.pdf', mimeType: 'application/pdf', buffer: Buffer.alloc(1000, 7) },
    ]);
  await expect(phone.page.getByText('relazione-annuale.pdf').first()).toBeVisible();
  await phone.page.getByTestId('folder-input').setInputFiles(makeFolder());
  await phone.page.getByRole('button', { name: new RegExp(`^${FOLDER_NAME} `) }).click();
  await settle(phone.page);
  await capture(phone.page, '18-new-transfer-mobile', { full: true });
  await phone.context.close();
  await admin.context.close();

  // ---------------------------------------------------------------- report
  console.log(
    `
axe runs: ${axeRuns}, violations: ${findings.length}`,
  );
  const blocking = findings.filter((f) => f.impact === 'serious' || f.impact === 'critical');
  const minor = findings.filter((f) => !blocking.includes(f));
  const print = (f: Finding) =>
    console.log(`  [${f.impact}] ${f.shot}: ${f.id} - ${f.help}\n    ${f.targets.join(' | ')}`);
  if (minor.length > 0) {
    console.log(`\nAxe, minor/moderate (${minor.length}):`);
    minor.forEach(print);
  }
  if (blocking.length > 0) {
    console.log(`\nAxe, serious/critical (${blocking.length}):`);
    blocking.forEach(print);
  }
  expect(
    blocking.map((f) => `${f.shot}: ${f.id}`),
    'serious/critical axe violations',
  ).toEqual([]);
});
