// Supply an isolated PPT Studio homepage or a local HTML fixture rendering PitchWorkbench.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const target = new URL(process.argv[2] ?? 'http://127.0.0.1:3000/intelligence/pitch');
assert.ok(target.protocol === 'file:' || (target.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(target.hostname)),
  'Use a local fixture or isolated local application');
const { chromium } = createRequire(import.meta.url)(process.env.PERF_PLAYWRIGHT_MODULE || 'playwright-core');
const browser = await chromium.launch(process.env.PERF_BROWSER_CHANNEL === 'chromium' ? {} : { channel: 'chrome' });

try {
  for (const [width, columns] of [[390, 2], [600, 3], [1440, 5], [1920, 5], [2560, 5]]) {
    const page = await browser.newPage({ viewport: { width, height: 900 }, isMobile: width < 640, hasTouch: width < 640 });
    try {
      await page.goto(target.href);
      const main = page.getByRole('main');
      const field = main.getByRole('textbox', { name: '演示需求' });
      await field.waitFor();
      await field.fill('做一份部门季度汇报');
      const swatch = main.getByRole('button', { name: '高力官方' });
      const more = main.getByText('更多风格', { exact: true });
      const checkLayout = async () => {
        const viewport = await page.evaluate(() => ({
          width: window.innerWidth, documentWidth: document.documentElement.scrollWidth,
        }));
        assert.deepEqual(viewport, { width, documentWidth: width }, `Viewport overflow at ${width}px`);
        for (const control of [main.getByRole('button', { name: '新建 PPT' }),
          main.getByRole('link', { name: '项目与旧版工作台' }), field,
          main.getByRole('button', { name: '开始引导' }), swatch]) {
          const bounds = await control.boundingBox();
          assert.ok(bounds && bounds.width > 0 && bounds.x >= 0 && bounds.x + bounds.width <= width + 0.5,
            `Control clipped at ${width}px: ${await control.getAttribute('aria-label') ?? await control.textContent()}`);
        }
        const tracks = await swatch.evaluate(button => getComputedStyle(button.parentElement).gridTemplateColumns.trim().split(/\s+/).length);
        assert.equal(tracks, columns, `Theme columns at ${width}px`);
      };
      await checkLayout();
      await more.click();
      await main.getByRole('button', { name: '建筑暖石' }).waitFor();
      const moreTracks = await main.getByRole('button', { name: '建筑暖石' })
        .evaluate(button => getComputedStyle(button.parentElement).gridTemplateColumns.trim().split(/\s+/).length);
      assert.equal(moreTracks, columns, `Expanded theme columns at ${width}px`);
      await checkLayout();
      console.log(`${width}px: ${columns} columns, no horizontal overflow`);
    } finally {
      await page.close();
    }
  }
} finally {
  await browser.close();
}
