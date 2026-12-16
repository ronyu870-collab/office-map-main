import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const load = createRequire(import.meta.url);
const cwd = process.cwd();
const D = '/tmp/colliers-overhaul-state/phase4b-final';
const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const puppeteer = load('puppeteer-core');
const buildDir = D + '/browser';
const entry = `
import {createRoot} from 'react-dom/client';
import React from 'react';

import {PitchWorkbench} from '@/src/components/pitch-v2/PitchWorkbench';
import {MessageContent} from '@/src/features/colliers-ai/client/MessageContent';
import {PitchHandoffProvider} from '@/src/components/pitch-shared/PitchHandoffLink';
import {pitchEntryInput} from '@/src/lib/pitch-v2/handoff';
import {SlideCanvas} from '@/src/components/pitch-v2/SlideCanvas';
import {unpackDraft} from '@/src/lib/pitch-v2/draft-packing';
import {pitchDraftSchema} from '@/src/lib/pitch-v2/draft-store';
import styles from '@/src/components/pitch-v2/studio.module.css';
import studio from '@/src/components/pitch-v2/pitch-v2.module.css';
import {getInstanceByDom} from 'echarts/core';
import '@/src/styles/tokens.css';
window.getChart=getInstanceByDom;
const db=new Map(), sent=[],writes=[];
window.sent=sent; window.writes=writes;
const sample=window.fixture;
window.fetch=async(url,options={})=>{
 const json=x=>Response.json(x);
 const route=new URL(url,location.href);
 const body=options.body?JSON.parse(options.body):undefined;
 if(route.pathname.endsWith('/drafts')){
  if(!body){
   const id=route.searchParams.get('id');
   return json(id?{organizationId:'local',item:db.get(id)??null}:{organizationId:'local',items:[...db.values()].map(({payload,...row})=>row)});
  }
  if((db.get(body.id)?.revision??0)!==body.revision) return new Response('',{status:409});
  const revision=body.revision+1;
  if(body.draft){
   const payload=pitchDraftSchema.parse(await unpackDraft(body.draft));
   db.set(body.id,{draft_id:body.id,revision,updated_at:new Date().toISOString(),payload});
   writes.push({revision,count:payload.deck?.slides.length??0,step:payload.step,page:payload.deck?.slides.at(-1)?.id});
  }else db.delete(body.id);
  return json({id:body.id,revision});
 }
 if(route.pathname.endsWith('/team-slides'))return json({items:[]});
 if(route.pathname.endsWith('/plan')){if(body.previewHandoff){window.preview=body.previewHandoff;return json(window.summary)}window.intake=body;return json(sample.plan);}
 if(route.pathname.endsWith('/generate-slide')){
  sent.push({index:body.index,received:writes.at(-1)?.count,used:body.used});
  if(body.pageId!==sample.plan.slides[body.index].id)throw Error('Page mismatch');
  return json(sample.pages[body.index]);
 }
 if(route.pathname.endsWith('/photos'))return json({photos:[]});
 if(route.pathname.endsWith('/buildings'))return json({buildings:sample.plan.candidates});
 throw Error('Unexpected transport '+route.pathname);
};
const root=createRoot(document.getElementById('root'));
const source=sample.request.handoff.source;
const message={id:source.turnId,role:'assistant',parts:[{type:'text',text:'丽泽全期节省 271.2 万元。'},...window.tools.map(({tool,result})=>({type:'tool-'+tool,toolCallId:tool,input:{},output:result,state:'output-available'}))]};
window.renderAnswer=()=>root.render(React.createElement(PitchHandoffProvider,{},React.createElement(MessageContent,{message,conversationId:source.conversationId,streaming:false,confirmed:true,revokedDocuments:new Set(),onAccessError:()=>false,revokeDocument:()=>{}})));
window.startStudio=url=>{
 const {handoff}=pitchEntryInput(new URL(url));
 history.replaceState({},'',url);
 root.render(React.createElement(PitchWorkbench,{userId:'phase4b-local',handoff}));
};
window.renderSlide=(deck,index)=>{
 root.render(React.createElement('main',{className:styles.root+' '+studio.studio,style:{padding:0}},
 React.createElement('section',{'data-sheet':true,className:styles.sheet,'data-editing':true,key:deck.scenario+index},
 React.createElement(SlideCanvas,{slide:deck.slides[index],pageNumber:index+1,themeId:deck.themeId,language:deck.language,deckTitle:deck.title,scenario:deck.scenario,onChange:()=>{},readOnly:true}))));
};
`;
const stubs = {
  '@/src/lib/system-config/client': 'export const usePermissionContext=()=>({})',
  '@/src/lib/permissions': 'export const evaluatePermission=()=>true',

  '@/src/services/supabaseClient':
    "export const supabase={auth:{getSession:async()=>({data:{session:{access_token:'local'}}})}}",
  '@/src/services/impersonationHeaders':
    'export const getImpersonationRequestHeaders=()=>({});export const withImpersonationHeaders=h=>new Headers(h)',
  'next/link':
    "import React from 'react';export default function Link({prefetch,...props}){return React.createElement('a',props)}",
  'next/image':
    "import React from 'react';export default function Image({unoptimized,fill,priority,loader,...props}){return React.createElement('img',{...props,style:{...props.style,...(fill&&{position:'absolute',inset:0,width:'100%',height:'100%'})}})}",
};
async function build() {
  const { build } = await import(load.resolve('vite'));
  await build({
    configFile: false,
    publicDir: false,
    root: cwd,
    logLevel: 'error',
    css: { postcss: { plugins: [] } },
    define: { 'process.env.NODE_ENV': '"production"' },
    plugins: [
      {
        name: 'isolated-auth',
        enforce: 'pre',
        resolveId(id) {
          if (id === 'preview.jsx' || stubs[id]) return '\0' + id;
          if (id.startsWith('@/')) return this.resolve(cwd + '/' + id.slice(2), undefined, { skipSelf: true });
        },
        load(id) {
          if (id === '\0preview.jsx') return entry;
          if (id.startsWith('\0') && stubs[id.slice(1)]) return stubs[id.slice(1)];
        },
      },
    ],
    build: {
      outDir: buildDir,
      emptyOutDir: false,
      cssCodeSplit: false,
      minify: false,
      rollupOptions: {
        input: 'preview.jsx',
        output: { entryFileNames: 'app.js', assetFileNames: '[name][extname]', chunkFileNames: '[name]-[hash].js' },
      },
    },
  });
}
const css = () =>
  fs.readFileSync(cwd + '/node_modules/tailwindcss/preflight.css', 'utf8') +
  fs.readFileSync(buildDir + '/style.css', 'utf8') +
  'body{font-family:Arial,"PingFang SC","Microsoft YaHei",system-ui,sans-serif;font-size:14px}html,body{margin:0}#root{min-height:100dvh}';
const audit = () => {
  const visible = (e) =>
    e.getClientRects().length &&
    getComputedStyle(e).visibility !== 'hidden' &&
    !e.closest('[data-thumbnail=true],dialog:not([open])') &&
    !e.closest('details:not([open]) > :not(summary)') &&
    !e.closest('[hidden]') &&
    e.offsetWidth > 1;
  const all = [...document.querySelectorAll('main *')].filter(visible);
  const rect = (e) => {
    const { x, y, width, height } = e.getBoundingClientRect();
    return { x, y, width, height };
  };
  const name = (e) => (e.getAttribute('aria-label') || e.textContent || e.tagName).slice(0, 54);
  const controls = all.filter(
    (e) =>
      e.matches('button,a,summary,textarea,input:not([type=checkbox])') &&
      !e.closest('table') &&
      getComputedStyle(e.parentElement).opacity !== '0' &&
      getComputedStyle(e).opacity !== '0' &&
      !e.closest('[data-thumbnail=true]'),
  );
  const overlaps = [];
  const painted = (e) => {
    const r = rect(e);
    let top = r.y,
      bottom = r.y + r.height,
      left = r.x,
      right = r.x + r.width;
    for (let parent = e.parentElement; parent; parent = parent.parentElement) {
      const style = getComputedStyle(parent);
      const box = rect(parent);
      if (/hidden|auto|scroll|clip/.test(style.overflowY)) {
        top = Math.max(top, box.y);
        bottom = Math.min(bottom, box.y + box.height);
      }
      if (/hidden|auto|scroll|clip/.test(style.overflowX)) {
        left = Math.max(left, box.x);
        right = Math.min(right, box.x + box.width);
      }
    }
    return { x: left, y: top, width: Math.max(0, right - left), height: Math.max(0, bottom - top) };
  };

  for (let i = 0; i < controls.length; i++)
    for (const b of controls.slice(i + 1)) {
      const a = controls[i],
        r = painted(a),
        q = painted(b);
      if (
        !a.contains(b) &&
        !b.contains(a) &&
        Math.min(r.x + r.width, q.x + q.width) - Math.max(r.x, q.x) > 1 &&
        Math.min(r.y + r.height, q.y + q.height) - Math.max(r.y, q.y) > 1
      )
        overlaps.push([name(a), name(b)]);
    }
  const clipped = all
    .filter(
      (e) =>
        !e.closest('[role=img]') &&
        !e.matches('[role=region],textarea,main,canvas,progress,input') &&
        !/auto|scroll/.test(getComputedStyle(e).overflowX) &&
        e.scrollWidth > e.clientWidth + 2 &&
        e.clientWidth > 2 &&
        e.tagName !== 'svg' &&
        getComputedStyle(e).display !== 'inline',
    )
    .map((e) => [name(e), e.className, e.scrollWidth, e.clientWidth]);
  const small = all
    .filter(
      (e) =>
        (e.matches('input,select,textarea') || [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) &&
        parseFloat(getComputedStyle(e).fontSize) < 12,
    )
    .map(name);
  for (const e of all.filter((e) => e.matches('textarea,input:not([type=radio],[type=checkbox])'))) {
    if (e.scrollWidth > e.clientWidth + 3 || (e.closest('article,li') && e.scrollHeight > e.clientHeight + 4))
      clipped.push([name(e), e.clientWidth, e.scrollWidth, e.clientHeight, e.scrollHeight]);
  }
  const charts = all
    .filter((e) => e.matches('[role="img"] canvas'))
    .map((e) => ({
      ...rect(e),
      buffer: [e.width, e.height],
      painted: e
        .getContext('2d')
        .getImageData(0, 0, e.width, e.height)
        .data.some((x, i) => i % 4 === 0 && x > 0 && x < 170),
    }));
  const chartLabels = [];
  for (const e of all.filter((el) => el.matches('[role=img]') && el.querySelector('canvas'))) {
    const chart = window.getChart(e);
    const labels = chart
      .getZr()
      .storage.getDisplayList()
      .filter((el) => el.type === 'tspan' && !el.invisible && !el.ignore && el.style.text)
      .map((el) => {
        const r = el.getBoundingRect().clone();
        if (el.transform) r.applyTransform(el.transform);
        return { text: el.style.text, x: r.x, y: r.y, width: r.width, height: r.height };
      });
    for (const [i, a] of labels.entries()) {
      if (a.x < -2 || a.y < -2 || a.x + a.width > chart.getWidth() + 2 || a.y + a.height > chart.getHeight() + 2)
        clipped.push(['chart', a.text, a.x + a.width, chart.getWidth()]);
      for (const b of labels.slice(i + 1))
        if (
          Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x) > 1 &&
          Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y) > 1
        )
          overlaps.push(['chart', a.text, b.text]);
    }
    chartLabels.push(labels);
  }
  const broken = all.filter((el) => el.matches('img') && (!el.complete || !el.naturalWidth || !el.naturalHeight)).map(name);
  const sheet = document.querySelector('[data-sheet] article');
  if (sheet && innerWidth > 760 && Math.abs(sheet.offsetHeight - (sheet.offsetWidth * 9) / 16) > 3)
    clipped.push(['aspect', sheet.offsetWidth, sheet.offsetHeight]);

  const invalid = document.body.innerText.match(/综合交付分|五维检查|质检雷达|数据待核验|带看核验|形成取舍/g) ?? [];
  return {
    width: innerWidth,
    height: innerHeight,
    overflow: document.documentElement.scrollWidth - innerWidth,
    clipped,
    overlaps,
    small,
    charts,
    broken,
    invalid,
    sheet: sheet && rect(sheet),
    chartLabels,
  };
};
(async () => {
  await build();
  const browser = await puppeteer.launch({
    executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    pipe: true,
    headless: true,
    args: ['--disable-background-networking'],
  });
  const results = {
    browser: await browser.version(),
    mode: '真实 Chrome 渲染 SlideCanvas 与 ECharts，回放隔离路由的逐页结果',
    states: [],
    writes: [],
    errors: [],
  };
  try {
    const p = await browser.newPage();
    await p.setViewport({ width: 1440, height: 810, deviceScaleFactor: 2 });
    p.on('pageerror', (error) => results.errors.push(error.message));
    await p.setRequestInterception(true);
    p.on('request', (r) => {
      if (r.url().startsWith('data:')) return r.continue();
      const u = new URL(r.url());
      if (u.pathname === '/favicon.ico') return r.respond({ status: 204 });
      if (u.pathname === '/pitch')
        return r.respond({
          contentType: 'text/html',
          body:
            '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>' +
            css() +
            '</style><div id="root"></div><script type="module" src="/app.js"></script>',
        });
      if (u.pathname.includes('/colliers-media-library/')) {
        const media = D + '/../phase4b-evidence/' + path.basename(u.pathname);
        if (fs.existsSync(media)) return r.respond({ contentType: 'image/webp', body: fs.readFileSync(media) });
      }
      const asset = path.resolve(cwd + '/public', '.' + u.pathname);
      if (asset.startsWith(cwd + '/public/') && fs.existsSync(asset))
        return r.respond({
          contentType: asset.endsWith('.svg') ? 'image/svg+xml' : asset.endsWith('.mjs') ? 'text/javascript' : 'image/webp',
          body: fs.readFileSync(asset),
        });
      const file = buildDir + '/' + path.basename(u.pathname);
      if (fs.existsSync(file)) return r.respond({ contentType: 'text/javascript', body: fs.readFileSync(file) });
      console.log('missing', u.pathname.slice(0, 155));
      r.abort();
    });

    const fixture = read(D + '/handoff.json');
    const summary = read(D + '/all4-report.json').handoff.preview;
    const tools = ['comparison', 'economics'].map((name) => read(D + '/../phase4a-evidence/' + name + '.json'));
    await p.evaluateOnNewDocument((data) => Object.assign(window, data), { fixture, summary, tools });
    p.on('console', (m) => {
      if (m.type() === 'error') console.log(m.text().slice(0, 240));
    });
    p.setDefaultTimeout(18000);
    await p.goto('http://127.0.0.1/pitch');
    await p.waitForFunction(() => typeof window.renderSlide === 'function');
    if (!process.env.REP) {
      await p.evaluate(() => window.renderAnswer());
      const selector = 'a[aria-label="一键带入 PPT Studio 做提案"]';
      await p.waitForSelector(selector);
      await p.evaluate((sel) => {
        const link = document.querySelector(sel);
        link.addEventListener(
          'click',
          (event) => {
            event.preventDefault();
            window.startStudio(link.href);
          },
          { once: true },
        );
      }, selector);
      await p.click(selector);
      await p.waitForFunction(() => document.querySelector('textarea[aria-label="演示需求"]')?.value.includes('271.2'));
      const click = async (text) =>
        p.evaluate((t) => {
          const b = [...document.querySelectorAll('button')].find((b) => b.innerText.trim() === t && b.offsetWidth);
          if (!b || b.disabled) throw Error('missing button ' + t);
          b.click();
        }, text);
      await click('生成大纲');
      await p.waitForSelector('[aria-label="第 1 页标题"]');
      await click('生成 PPT');
      await p.waitForSelector('[aria-label="编辑工具"]');
      await p.waitForFunction(() => window.writes.some((x) => x.step === 'deck'));
      const trace = await p.evaluate(() => ({
        sent: window.sent.length,
        writes: window.writes,
        preview: window.preview,
        intake: window.intake,
      }));
      console.log('browser flow', trace.sent, trace.intake.scenario, trace.intake.pinnedBuildingIds);
      assert.equal(trace.sent, fixture.deck.slides.length);
      assert.equal(trace.preview.source.turnId, fixture.request.handoff.source.turnId);
      assert.equal(trace.preview.source.evidenceId, tools[0].result.evidence[0].evidenceId);
      assert.deepEqual(trace.intake.pinnedBuildingIds, summary.pinnedBuildingIds);
      assert.equal(trace.intake.prompt, summary.prompt);
      assert.equal(trace.intake.scenario, summary.selectedScenario);
      results.handoff = trace;
      await p.goto('http://127.0.0.1/pitch');
      await p.waitForFunction(() => typeof window.renderSlide === 'function');
    }
    const cases = [
      ['site', '商办选址', [4, 5]],
      ['landlord', '业主招商', [2, 7]],
      ['market', '市场季报', [3, 6]],
      ['hr', 'HR 通用商业 PPT', [2, 4]],
    ];
    for (const [name, label, indices] of cases) {
      const { deck } = JSON.parse(fs.readFileSync(D + '/' + name + '.json'));
      for (const index of indices) {
        const slide = deck.slides[index];
        await p.evaluate(
          (deck, index) => {
            window.renderSlide(deck, index);
            scrollTo(0, 0);
          },
          deck,
          index,
        );
        await p.waitForFunction(
          (title) => document.querySelector('[data-sheet] article')?.ariaLabel === title,
          {},
          slide.title,
        );
        if (['chart-insight', 'cost-model'].includes(slide.kind)) await p.waitForSelector('canvas', { visible: true });
        await p.evaluate(async () => {
          await document.fonts.ready;
          await Promise.all([...document.images].map((el) => el.decode().catch(() => {})));
          await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        });
        const result = await p.evaluate(audit);
        const extra = await p.evaluate(
          (expected) => {
            const frame = document.querySelector('article'),
              rect = frame.getBoundingClientRect();
            const ranges = [],
              walls = [],
              collisions = [],
              overflow = [];
            const walker = document.createTreeWalker(frame, NodeFilter.SHOW_TEXT);
            while (walker.nextNode()) {
              const n = walker.currentNode;
              if (
                !n.textContent.trim() ||
                n.parentElement.closest('svg,button,[hidden],style,script,details:not([open]) > :not(summary)')
              )
                continue;
              const range = document.createRange();
              range.selectNodeContents(n);
              const lines = [...range.getClientRects()].filter((r) => r.width > 2 && r.height > 2);
              if (lines.length > 6 || n.textContent.length > 160) walls.push(n.textContent.slice(0, 45));
              for (const r of lines) {
                if (r.left < rect.left - 1 || r.top < rect.top - 1 || r.right > rect.right + 1 || r.bottom > rect.bottom + 1)
                  overflow.push(n.textContent.slice(0, 40));
                for (const b of ranges)
                  if (
                    b.n !== n &&
                    Math.min(r.right, b.r.right) - Math.max(r.left, b.r.left) > 2 &&
                    Math.min(r.bottom, b.r.bottom) - Math.max(r.top, b.r.top) > 3
                  )
                    collisions.push([b.n.textContent.slice(0, 28), n.textContent.slice(0, 28)]);
                ranges.push({ r, n });
              }
            }
            const wrong =
              expected &&
              ![...frame.querySelectorAll('img')].some(
                (img) => img.currentSrc === expected.src && img.alt.includes(expected.alt),
              );
            return { textLines: ranges.length, walls, collisions, overflow, wrong: !!wrong };
          },
          slide.kind === 'spotlight' ? slide.image : null,
        );
        results.states.push({ name, label, index, title: slide.title, ...result, extra });
        const path = D + '/' + name + '-' + (index + 1) + '.png';
        await p.screenshot({ path });
        console.log(
          name,
          index,
          JSON.stringify({
            sheet: result.sheet,
            small: result.small,
            clip: result.clipped,
            overlap: result.overlaps,
            broken: result.broken,
            extra,
            charts: result.charts,
          }).slice(0, 900),
        );
        if (process.env.REP) break;
      }
      if (process.env.REP) break;
    }
    results.passed =
      results.states.length === 8 &&
      !results.errors.length &&
      results.states.every(
        (s) =>
          s.sheet?.width > 0 &&
          !s.overflow &&
          ![s.clipped, s.overlaps, s.small, s.invalid, s.broken, s.extra.walls, s.extra.collisions, s.extra.overflow].some(
            (list) => list.length,
          ) &&
          !s.extra.wrong &&
          s.charts.every((c) => c.painted),
      );
    if (!process.env.REP) {
      const board = await p.evaluate(
        async (slides) => {
          const canvas = document.createElement('canvas');
          canvas.width = 3840;
          canvas.height = 4760;
          const ctx = canvas.getContext('2d');
          ctx.fillStyle = '#e7ecf2';
          ctx.fillRect(0, 0, 3840, 4760);
          for (const [i, { label, url }] of slides.entries()) {
            const row = Math.floor(i / 2);
            const top = 124 + row * 1190;
            if (i % 2 === 0) {
              ctx.fillStyle = '#073978';
              ctx.font = 'bold 46px "PingFang SC",sans-serif';
              ctx.fillText(label, 56, top - 36);
              ctx.fillStyle = '#56718e';
              ctx.font = '32px Arial';
              ctx.textAlign = 'right';
              ctx.fillText('0' + (row + 1) + '  /  04', 3784, top - 36);
              ctx.textAlign = 'left';
            }
            const img = new Image();
            img.src = url;
            await img.decode();
            ctx.drawImage(img, 56 + (i % 2) * 1888, top, 1840, 1035);
          }
          return canvas.toDataURL().split(',')[1];
        },
        results.states.map(({ label, index, name }) => ({
          label,
          url: 'data:image/png;base64,' + fs.readFileSync(D + '/' + name + '-' + (index + 1) + '.png').toString('base64'),
        })),
      );
      fs.writeFileSync(D + '/four-scenarios-board.png', Buffer.from(board, 'base64'));
      assert(results.passed, 'See dom-audit.json');
    }
    await p.close();
  } catch (error) {
    console.error(
      await browser.pages().then(async (pages) => pages.at(-1).evaluate(() => document.body.innerText.slice(0, 480))),
    );
    throw error;
  } finally {
    fs.writeFileSync(D + '/dom-audit.json', JSON.stringify(results, null, 2));
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
