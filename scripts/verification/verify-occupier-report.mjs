import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const app = new URL(process.argv[2]);
assert.equal(app.hostname, '127.0.0.1');
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PERF_PLAYWRIGHT_MODULE || 'playwright-core');
const channel = process.env.PERF_BROWSER_CHANNEL;
const browser = await chromium.launch({ headless: true, channel: channel === 'chromium' ? undefined : channel });
try {
  for (const width of [2560, 1920, 1440, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 900 }, reducedMotion: 'reduce' });
    const response = await page.goto(new URL('/occupier-insights?strategy=1#cost', app).href);
    assert.equal(response?.status(), 200);
    const destination = new URL(page.url());
    assert.equal(destination.pathname, '/occupier-insights/v2');
    assert.equal(destination.searchParams.get('strategy'), '1');
    assert.equal(destination.hash, '#cost');
    await page.getByRole('heading', { level: 1 }).waitFor();
    await page.waitForFunction(() => {
      const top = document.getElementById('oi-risk').getBoundingClientRect().top;
      return top >= -1 && top <= 200;
    });
    const strategy = page.getByRole('tablist', { name: '企业办公策略路径' });
    assert.equal(await strategy.getByRole('tab').nth(1).getAttribute('aria-selected'), 'true');
    assert.equal(await page.locator('a[href="/"], a[href="/map"]').count(), 0);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await page.close();
  }
  const page = await browser.newPage();
  for (const target of ['/', '/map']) {
    await page.goto(new URL(target, app).href);
    await page.waitForURL('**/login');
  }
  console.log('PASS occupier bookmark, report access, responsive layout, and protected workspace routes');
} finally {
  await browser.close();
}
