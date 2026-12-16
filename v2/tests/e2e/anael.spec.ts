// End-to-end on the user's real destinations, against the real free APIs (Photon, IGN, OSRM).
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
  await expect(page.locator('#run-count')).toHaveText('7');

  await page.click('#run');
  await expect(page.locator('#rows .dot.run')).toHaveCount(0, { timeout: 90_000 });
  await expect(page.locator('#run')).toBeEnabled();

  // Lyon: road and air filled, train → H uses road
  const lyon = row(page, 'Lyon');
  await expect(lyon.locator('td.n.road')).toHaveText(/^\d{3},\d$/);
  await expect(lyon.locator('td.n.air')).toHaveText(/^3\d\d,\d$/);
  await expect(lyon.locator('td.n.road')).toHaveClass(/used/);

  // Canada typo: never a fake road number.
  // With Photon (typo-tolerant) it is found and flagged; with the Nominatim fallback it is "introuvable".
  const ca = row(page, 'Ruan nouranda canada');
  await expect(ca.locator('td.n.road')).not.toHaveText(/\d/);
  await ca.locator('.chip').click();
  await expect(page.locator('#inspector')).toHaveClass(/open/);
  if ((await ca.locator('td.n.air').textContent())?.trim()) {
    await expect(ca.locator('td.n.road')).toHaveText('n/a');
    await expect(ca.locator('td.n.air')).toHaveText(/5\s?\d{3},\d/);
    await expect(ca.locator('.chip')).toContainText('à vérifier');
    await expect(page.locator('#inspector')).toContainText('Rouyn-Noranda');
  } else {
    // fix it by hand like the user would
    await page.fill('#look-to', 'Rouyn-Noranda, Québec');
    await page.locator('form[data-look="to"] button[type="submit"]').click();
    await page.locator('[data-results="to"] button').first().click();
    await expect(ca.locator('td.n.road')).toHaveText('n/a');
    await expect(ca.locator('td.n.air')).toHaveText(/5\s?\d{3},\d/);
  }
  await page.keyboard.press('Escape');

  // Venue missing in OSM: city centre fallback, flagged, alternatives offered
  const nantes = row(page, 'Palais des Congrès, Nantes');
  await expect(nantes.locator('.chip')).toContainText('à vérifier');
  await nantes.locator('.chip').click();
  await expect(page.locator('#inspector')).toContainText('centre-ville utilisé');

  // Pick the real venue through the search box
  await page.fill('#look-to', 'Cité des Congrès, Nantes');
  await page.locator('form[data-look="to"] button[type="submit"]').click();
  await page.locator('[data-results="to"] button').filter({ hasText: 'Cité des Congrès' }).first().click();
  await expect(nantes.locator('.chip')).toContainText('trouvés');

  // Override H choice on one row
  await lyon.locator('[data-choice="air"]').click();
  await expect(lyon.locator('td.n.air')).toHaveClass(/used/);

  // Copy F..I back for Excel: 7 aligned lines
  await page.click('#copy');
  const clip = await page.evaluate(() => navigator.clipboard.readText());
  const lines = clip.split('\r\n');
  expect(lines).toHaveLength(7);
  expect(lines[6]!.split('\t')[0]).toBe(''); // Canada: no road km
  expect(lines[0]!.split('\t')).toHaveLength(4);

  // Export
  const [x] = await Promise.all([page.waitForEvent('download'), page.click('#xlsx')]);
  expect(x.suggestedFilename()).toMatch(/\.xlsx$/);

  await page.screenshot({ path: 'test-results/after-compute.png' });

  // Persistence
  await page.reload();
  await expect(row(page, 'Lyon').locator('td.n.air')).toHaveClass(/used/);
  await expect(row(page, 'Palais des Congrès, Nantes').locator('.chip')).toContainText('trouvés');
});
