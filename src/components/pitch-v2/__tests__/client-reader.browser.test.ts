// @vitest-environment node
import { expect, it } from 'vitest';
import { build } from 'vite';
import sharp from 'sharp';
import { launch } from 'puppeteer-core';
import { chromeLaunchOptions, findChrome } from '@/src/lib/pdf/wysiwygPdf';
import { approvedReading } from '@/src/lib/pitch-shared/workspace/client-share-source';
import { slideSceneSchema } from '@/src/lib/pitch/contracts/scene';
import { renderScenePng } from '@/src/lib/pitch/render/svg';
import { DEFAULT_THEME } from '@/src/lib/pitch/design/theme';

const shareId = '11111111-1111-4111-8111-111111111111';
const title = '首轮看房优先比较交付时间';
const scene = slideSceneSchema.parse({
  protocol: 'colliers-pitch/1', layoutId: 'data-table', layoutVersion: 1, themeId: DEFAULT_THEME.id,
  themeVersion: DEFAULT_THEME.version, width: 13.333333, height: 7.5,
  elements: [
    { kind: 'text', role: 'title', bold: true, text: title, x: .75, y: .6, w: 11.5, h: .85 },
    { kind: 'text', role: 'body', bold: false, text: '甲座可提前一个月交付，乙座的可租面积更大。', x: .75, y: 1.6, w: 11.5, h: .85 },
    { kind: 'table', columns: ['楼宇', '可租面积（㎡）', '交付时间'], rows: [['甲座', '1,500', '2027 年 1 月'], ['乙座', '1,750', '2027 年 2 月']],
      columnWidths: [3.5, 4, 4], rowHeights: [.72, .72, .72], x: .75, y: 2.7, w: 11.5, h: 2.16 },
  ],
});

it('reads the approved snapshot and submits a tour at desktop and WeChat widths', async context => {
  const executablePath = await findChrome().catch(error => {
    if (process.env.CI || !(error instanceof Error && error.message === 'CHROME_NOT_INSTALLED')) throw error;
    return null;
  });
  if (!executablePath) return context.skip('No local Chrome');
  const src = 'data:image/webp;base64,' + (await sharp(await renderScenePng(scene, DEFAULT_THEME, [])).webp().toBuffer()).toString('base64');
  const pageModel = { id: 'one', title, palette: { canvas: '#f7f8f5', ink: '#1b383f', accent: '#256076', line: '#dce6e7', soft: '#eef4f5' },
    marks: [{ kind: 'image', box: { x: 0, y: 0, w: 960, h: 540 }, media: { src, alt: title, fit: 'contain' } }],
    reading: approvedReading(scene, title, false), interaction: { kind: 'closing-contact' } };
  const deck = { format: 'pitch-v2-presentation/1', title: '北京办公室选址 · 看房清单', tourBuildings: ['甲座', '乙座'], slides: [{ ...pageModel, id: 'intro', interaction: undefined }, { ...pageModel, reading: [{ text: '预约首轮看房' }] }] };
  const entry = 'virtual:reader';
  const bundle = await build({
    configFile: false, envDir: false, logLevel: 'error', resolve: { alias: { '@': process.cwd() } },
    build: { write: false, minify: false, rollupOptions: { input: entry } },
    plugins: [{ name: 'reader', resolveId(id) { if (id === entry) return '\0' + id; },
      load(id) {
        if (id === '\0' + entry) return [
          'import {createRoot} from "react-dom/client"; import {createElement} from "react";',
          'import {PitchPresentation,PitchShareMessage} from "@/src/components/pitch-v2/PitchPresentation";',
          'const status=location.hash.slice(1);',
          'createRoot(document.querySelector("main")).render(status ? createElement(PitchShareMessage,{status}):createElement(PitchPresentation,' +
          JSON.stringify({ mode: 'client', deck, expiresAt: new Date(Date.now() + 3600000).toISOString(), shareId, allowTourBooking: true, allowPdf: true }) + '));',
        ].join('\n');
      } }],
  });
  if (!('output' in bundle)) throw Error('Unexpected browser bundle');
  const chunks = bundle.output;
  const browser = await launch(chromeLaunchOptions(executablePath));
  const submissions: unknown[] = [];
  const errors: string[] = [];
  try {
    const page = await browser.newPage();
    page.on('pageerror', err => errors.push(String(err)));
    await page.setRequestInterception(true);
    let revokedDownload = false;
    page.on('request', req => {
      const path = new URL(req.url()).pathname;
      if (path === '/') {
        const css = chunks.filter(c => c.fileName.endsWith('.css')).map(c => '<link rel="stylesheet" href="/' + c.fileName + '">').join('');
        const js = chunks.find(c => c.type === 'chunk' && c.isEntry)!;
        void req.respond({ contentType: 'text/html;charset=utf-8', body: '<!doctype html><style>*{box-sizing:border-box}html,body{height:100%;margin:0}body{display:flex;flex-direction:column}main{display:contents}</style>'
          + css + '<main></main><script type="module" src="/' + js.fileName + '"></script>' });
      } else if (path.startsWith('/api/')) {
        if (path === '/api/intelligence/pitch/shared/' + shareId + '/tour-request') submissions.push(JSON.parse(req.postData()!));
        void req.respond({ status: revokedDownload && path.endsWith('/pdf') ? 403 : 204 });
      } else if (req.url().startsWith('data:')) void req.continue();
      else {
        const chunk = chunks.find(c => '/' + c.fileName === path);
        if (!chunk) { void req.abort(); return; }
        void req.respond({ contentType: chunk.type === 'chunk' ? 'text/javascript' : 'text/css',
          body: chunk.type === 'chunk' ? chunk.code : chunk.source });
      }
    });
    for (const width of [1440, 390, 1920, 2560]) {
      await page.setViewport({ width, height: width === 390 ? 844 : Math.round(width * .625) });
      await page.goto('https://reader.example/', { waitUntil: 'load' });
      await page.waitForSelector('nav button:not([disabled])', { timeout: 4000 });
      const comparison = await page.evaluate(() => {
        const table = document.querySelector('table')!;
        const range = document.createRange();
        range.selectNodeContents(table);
        const selection = window.getSelection()!;
        selection.removeAllRanges();
        selection.addRange(range);
        const selected = selection.toString();
        selection.removeAllRanges();
        return {
          selected, tableWidth: table.getBoundingClientRect().width,
          value: document.body.innerText, image: Boolean(document.querySelector('article img')),
          cards: [...document.querySelectorAll('dl')].filter(el => el.getBoundingClientRect().width).length,
        };
      });
      expect(comparison.value).toContain('1,750');
      expect(comparison.image).toBe(false);
      expect(comparison.cards).toBe(width === 390 ? 2 : 0);
      if (width > 390) {
        expect(comparison.tableWidth).toBeGreaterThan(800);
        expect(comparison.selected).toContain('1,750');
      }
      await page.evaluate(() => [...document.querySelectorAll('nav button')].find(el => el.textContent === '预约看房')?.dispatchEvent(new MouseEvent('click', { bubbles: true })));
      await page.waitForSelector('details[open] input', { visible: true, timeout: 4000 });
      const measured = await page.evaluate(() => ({
        width: document.documentElement.scrollWidth, content: document.body.innerText,
        image: document.querySelector('article img')?.getBoundingClientRect().width,
        gap: document.querySelector('nav')!.getBoundingClientRect().top - document.querySelector('form')!.getBoundingClientRect().bottom,
        blocked: [...document.querySelectorAll('form input,form select,form button')].filter(el => {
          el.scrollIntoView({ block: 'center' });
          const box = el.getBoundingClientRect();
          return document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2) !== el;
        }).length,
        overflow: [...document.querySelectorAll('input,select,button,dd,dt')].filter(el => el.getBoundingClientRect().right > innerWidth + 1).length,
      }));
      expect(measured.width).toBe(width);
      expect(measured.overflow).toBe(0);
      if (width === 390) expect(measured.image).toBe(0);
      else expect(measured.image).toBeGreaterThan(320);
      expect(measured.content).not.toMatch(/SHA-?256|内部|已脱敏|受控不披露|\*{3}|11111111-/i);
      expect(measured.gap).toBeGreaterThanOrEqual(0);
      expect(measured.blocked).toBe(0);
      const dir = process.env.PITCH_DELIVERY_OUTPUT;
      if (dir) await page.screenshot({ path: (dir + '/reader-' + width + '.png') as 'reader.png', fullPage: true });
      if (width > 1440) continue;
      await page.click('input[type=checkbox]');
      await page.select('select', 'flexible');
      await page.type('[name=name]', 'Chen');
      await page.type('[name=company]', 'Sample Co');
      await page.type('[name=contact]', 'chen-wechat');
      await page.click('button[type=submit]');
      await page.waitForFunction(() => document.body.innerText.includes('已收到您的看房预约'), { timeout: 4000 });
    }
    revokedDownload = true;
    for (const width of [390, 1440, 1920, 2560]) {
      await page.setViewport({ width, height: width === 390 ? 844 : Math.round(width * .625) });
      await page.goto('https://reader.example/?revocation=' + width);
      await page.waitForSelector('table', { timeout: 4000 });
      await page.click('a[download]');
      await page.waitForFunction(() => document.body.innerText.includes('此分享已撤销'), { timeout: 4000 });
      expect(await page.$('form,article,table,dl,img,nav,a[download]')).toBeNull();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      const dir = process.env.PITCH_DELIVERY_OUTPUT;
      if (dir) await page.screenshot({ path: (dir + '/revoked-' + width + '.png') as 'revoked.png', fullPage: true });
    }
    expect(submissions).toHaveLength(2);
    expect(submissions[0]).toMatchObject({ name: 'Chen', company: 'Sample Co', contact: 'chen-wechat', buildings: ['甲座'], slot: 'flexible' });
    for (const [status, text] of [['expired', '已过期'], ['revoked', '已撤销']]) {
      await page.goto('https://reader.example/?state=' + status + '#' + status);
      await page.waitForSelector('h1', { timeout: 4000 });
      expect(await page.evaluate(() => document.body.innerText)).toContain(text);
      expect(await page.$('form,article')).toBeNull();
    }
    expect(errors).toEqual([]);
  } finally { await browser.close(); }
}, 60000);
