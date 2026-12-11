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
      const newDeck = main.getByRole('button', { name: '新建演示' });
      await newDeck.waitFor();
      assert.ok(await main.getByRole('heading', { name: '继续草稿' }).isVisible());
      assert.ok(await main.getByRole('link', { name: '项目与旧版工作台' }).isVisible());
      await newDeck.click();
      const field = main.getByRole('textbox', { name: '演示需求' });
      await field.fill('做一份部门季度汇报');
      const blueprint = main.getByRole('button', { name: '查看蓝图' });
      assert.equal(await main.getByRole('group', { name: '制作模式' }).count(), 0);
      assert.equal(await main.getByRole('button', { name: '忠实原稿' }).count(), 0);
      await field.fill('# 部门季度汇报\n## 本季交付\n完成续租审批和客户回访');
      const faithful = main.getByRole('button', { name: '忠实原稿' });
      await faithful.click();
      assert.equal(await faithful.getAttribute('aria-pressed'), 'true');
      await faithful.click();
      assert.equal(await faithful.getAttribute('aria-pressed'), 'false');
      await field.fill('做一份部门季度汇报');
      const swatch = main.getByRole('button', { name: '高力官方' });
      const more = main.getByText('更多风格', { exact: true });
      const checkLayout = async () => {
        const viewport = await page.evaluate(() => ({
          width: window.innerWidth, documentWidth: document.documentElement.scrollWidth,
        }));
        assert.deepEqual(viewport, { width, documentWidth: width }, `Viewport overflow at ${width}px`);
        for (const control of [newDeck, main.getByRole('button', { name: 'PPT Studio 首页' }), field,
          blueprint, swatch]) {
          const bounds = await control.boundingBox();
          assert.ok(bounds && bounds.width > 0 && bounds.x >= 0 && bounds.x + bounds.width <= width + 0.5,
            `Control clipped at ${width}px: ${await control.getAttribute('aria-label') ?? await control.textContent()}`);
        }
        const tracks = await swatch.evaluate(button => getComputedStyle(button.parentElement).gridTemplateColumns.trim().split(/\s+/).length);
        assert.equal(tracks, columns, `Theme columns at ${width}px`);
      };
      await checkLayout();
      if (process.env.PITCH_MOBILE_SCREENSHOTS) {
        await page.screenshot({ path: `${process.env.PITCH_MOBILE_SCREENSHOTS}/brief-${width}.png`, fullPage: true });
      }
      await more.click();
      await main.getByRole('button', { name: '建筑暖石' }).waitFor();
      const moreTracks = await main.getByRole('button', { name: '建筑暖石' })
        .evaluate(button => getComputedStyle(button.parentElement).gridTemplateColumns.trim().split(/\s+/).length);
      assert.equal(moreTracks, columns, `Expanded theme columns at ${width}px`);
      await checkLayout();
      await main.getByRole('button', { name: 'PPT Studio 首页' }).click();
      await main.getByRole('heading', { name: '我的演示' }).waitFor();
      assert.equal(new URL(page.url()).searchParams.has('draft'), false);
      console.log(`${width}px: ${columns} columns, no horizontal overflow, one-click return home`);
    } finally {
      await page.close();
    }
  }
} finally {
  await browser.close();
}
