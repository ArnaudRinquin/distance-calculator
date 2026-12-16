// End-to-end on the user's real destinations, against the real free APIs (Photon, IGN, OSRM).
import { execFileSync } from 'node:child_process';
import { expect, test, type Page } from '@playwright/test';
import { SAMPLE_TSV } from '../../src/lib/sample';

const paste = (page: Page, text: string) =>
  page.evaluate((t) => {
    const dt = new DataTransfer();
    dt.setData('text/plain', t);
    (document.activeElement ?? document.body).dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  }, text);

const row = (page: Page, to: string) => page.locator('#rows tr').filter({ has: page.locator(`input[data-field="to"][value="${to}"]`) });

test('paste her sheet, compute, check places, copy back, export, reload', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#empty')).toBeVisible();
  await paste(page, SAMPLE_TSV);
  await expect(page.locator('#rows input[data-field="to"]').nth(6)).toHaveValue('Ruan nouranda canada');
  await expect(page.locator('#next')).toContainText('7 déplacements prêts à calculer');
  await expect(page.locator('#rows .chip.pend')).toHaveCount(7);
  await expect(page.locator('#foot')).toContainText('Totaux partiels');

  await page.click('#run');
  await expect(page.locator('#rows .dot.run')).toHaveCount(0, { timeout: 90_000 });
  await expect(page.locator('#next')).toContainText('Distances calculées');

  // Lyon: road and air filled, train → H uses road
  const lyon = row(page, 'Lyon');
  await expect(lyon.locator('td.n.road')).toHaveText(/^\d{3},\dkm$/);
  await expect(lyon.locator('td.n.air')).toHaveText(/^3\d\d,\dkm$/);
  await expect(lyon.locator('td.n.road')).toHaveClass(/used/);

  // Canada typo: never a fake road number.
  // With Photon (typo-tolerant) it is found and flagged; with the Nominatim fallback it is "introuvable".
  const ca = row(page, 'Ruan nouranda canada');
  await expect(ca.locator('td.n.road')).not.toHaveText(/\d/);
  await ca.locator('.chip').click();
  await expect(page.locator('#inspector')).toHaveClass(/open/);
  if ((await ca.locator('td.n.air').textContent())?.trim()) {
    await expect(ca.locator('td.n.road')).toHaveText('pas de route');
    await expect(ca.locator('td.n.air')).toHaveText(/5\s?\d{3},\dkm/);
    await expect(ca.locator('.chip')).toContainText('À vérifier');
    await expect(page.locator('#inspector')).toContainText('Rouyn-Noranda');
  } else {
    // fix it by hand like the user would
    await page.fill('#look-to', 'Rouyn-Noranda, Québec');
    await page.locator('form[data-look="to"] button[type="submit"]').click();
    await page.locator('[data-results="to"] button').first().click();
    await expect(ca.locator('td.n.road')).toHaveText('pas de route');
    await expect(ca.locator('td.n.air')).toHaveText(/5\s?\d{3},\dkm/);
  }
  await page.keyboard.press('Escape');

  // Venue missing in OSM: city centre fallback, flagged, alternatives offered
  const nantes = row(page, 'Palais des Congrès, Nantes');
  await expect(nantes.locator('.chip')).toContainText('À vérifier');
  await nantes.locator('.chip').click();
  await expect(page.locator('#inspector')).toContainText('centre-ville utilisé');

  // Pick the real venue through the search box
  await page.fill('#look-to', 'Cité des Congrès, Nantes');
  await page.locator('form[data-look="to"] button[type="submit"]').click();
  await page.locator('[data-results="to"] button').filter({ hasText: 'Cité des Congrès' }).first().click();
  await expect(nantes.locator('.chip')).toContainText('OK');

  // Override H choice on one row
  await lyon.locator('[data-choice="air"]').click();
  await expect(lyon.locator('td.n.air')).toHaveClass(/used/);

  // Copy F..I back for Excel: 7 aligned lines
  await page.click('#copy');
  await expect(page.locator('#next')).toContainText('Copié');
  const clip = await page.evaluate(() => navigator.clipboard.readText());
  const lines = clip.split('\r\n');
  expect(lines).toHaveLength(7);
  expect(lines[6]!.split('\t')[0]).toBe(''); // Canada: no road km
  expect(lines[0]!.split('\t')).toHaveLength(4);

  // Export
  // Full file: her columns A..J, same headers and order, F..I filled with numbers
  const [x] = await Promise.all([page.waitForEvent('download'), page.click('#xlsx-full')]);
  expect(x.suggestedFilename()).toMatch(/\.xlsx$/);
  const file = test.info().outputPath('full.xlsx');
  await x.saveAs(file);
  const read = (part: string) => execFileSync('unzip', ['-p', file, part]).toString();
  const strings = [...read('xl/sharedStrings.xml').matchAll(/<t[^>]*>([^<]*)<\/t>/g)].map((m) => m[1]!);
  const sheet = read('xl/worksheets/sheet1.xml');
  const cell = (ref: string) => {
    const m = sheet.match(new RegExp(`<c r="${ref}"([^>]*)>(?:<f>[^<]*</f>)?<v>([^<]*)</v>`));
    if (!m) return null;
    return / t="s"/.test(m[1]!) ? strings[Number(m[2])] : Number(m[2]);
  };
  const headers = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J'].map((c) => cell(`${c}1`));
  expect(headers).toEqual(['Evènement', 'Nombre de personnes', 'Nuité hotel', 'Départ', 'Arrivée', 'Distance routière aller par personne', 'Distance aérienne aller par personne', 'Distance aller/retour par personne', 'Distance aller/retour total', 'Mode de transport principal']);
  expect(cell('K1')).toBeNull(); // nothing after J
  expect(cell('E2')).toBe('Lyon');
  expect(cell('B2')).toBe(2);
  expect(cell('F2')).toBeGreaterThan(400); // road km, a number
  expect(cell('G2')).toBeGreaterThan(330); // air km
  expect(cell('H2')).toBeCloseTo(2 * (cell('G2') as number), 0); // Lyon switched to air above
  expect(cell('I2')).toBeCloseTo(2 * (cell('H2') as number), 0); // 2 people
  expect(cell('J2')).toBe('Train');
  expect(cell('E8')).toBe('Ruan nouranda canada');
  expect(cell('A9')).toBeNull(); // one row per pasted row, no extras

  await page.screenshot({ path: 'test-results/after-compute.png' });

  // Persistence
  await page.reload();
  await expect(row(page, 'Lyon').locator('td.n.air')).toHaveClass(/used/);
  await expect(row(page, 'Palais des Congrès, Nantes').locator('.chip')).toContainText('OK');
});

test('clear the table in one click, then undo', async ({ page }) => {
  await page.goto('/');
  await paste(page, SAMPLE_TSV);
  await expect(page.locator('#rows input[data-field="to"]').nth(6)).toHaveValue('Ruan nouranda canada');

  await page.locator('summary[aria-label="Plus d’options"]').click();
  await page.click('#clear');
  await expect(page.locator('#empty')).toBeVisible();
  await expect(page.locator('#rows input[data-field="to"][value="Lyon"]')).toHaveCount(0);
  await expect(page.locator('#toast')).toContainText('Tableau vidé (7 lignes)');

  // emptied state is saved right away
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('distances:v2:state')!).rows.length)).toBe(0);

  await page.locator('#toast [data-toast-action]').click();
  await expect(page.locator('#rows input[data-field="to"]').nth(6)).toHaveValue('Ruan nouranda canada');
  await expect(page.locator('#empty')).toBeHidden();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('distances:v2:state')!).rows.length)).toBe(7);

  // and the restore survives a reload
  await page.reload();
  await expect(page.locator('#rows input[data-field="to"]').nth(0)).toHaveValue('Lyon');
});
