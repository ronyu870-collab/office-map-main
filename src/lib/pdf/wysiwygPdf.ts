import { constants } from 'node:fs';
import { access } from 'node:fs/promises';
import { z } from 'zod';
import { fitPitchPrintFrames } from './pitch-print-layout';

export const printInput = z.strictObject({ html: z.string().min(1).max(2_000_000) });
export const pdfAdapter = z.enum(['trigger_headless_chromium', 'local_chrome', 'cloud_browser_rendering']);
type Adapter = z.infer<typeof pdfAdapter>;
export function configuredPdfAdapter() {
  return pdfAdapter.parse(process.env.WYSIWYG_PDF_ADAPTER
    ?? (process.env.NODE_ENV === 'production' ? 'trigger_headless_chromium' : 'local_chrome'));
}
type PrintOptions = {
  adapter?: Adapter;
  cloud?: { vendor: 'cloudflare' | 'browserless'; classification: 'public'; redacted: true };
};

export async function findChrome(env = process.env) {
  for (const path of [env.CHROME_EXECUTABLE_PATH, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium', '/opt/google/chrome/chrome', '/usr/bin/google-chrome',
    '/usr/bin/chromium', '/usr/bin/chromium-browser']) {
    if (path && await access(path, constants.X_OK).then(() => true, () => false)) return path;
  }
  throw Error('CHROME_NOT_INSTALLED');
}

const printCss = '<style>@page{size:A4;margin:0}thead{display:table-header-group}tr,figure,img,svg{break-inside:avoid}h1,h2,h3{break-after:avoid}html{print-color-adjust:exact;-webkit-print-color-adjust:exact}</style>';
const policy = '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; img-src data:; font-src data:; base-uri \'none\'; form-action \'none\'">';
function printable(html: string) {
  return policy + printCss + html;
}
const pdfOptions = { printBackground: true, preferCSSPageSize: true, displayHeaderFooter: false };

export function chromeLaunchOptions(executablePath: string, container = false) {
  return { executablePath, headless: true, pipe: true,
    args: ['--disable-background-networking', '--disable-dev-shm-usage', ...(container ? ['--no-sandbox'] : [])] };
}

export async function withLocalChromePrinter<T>(render: (print: (html: string) => Promise<Buffer>) => Promise<T>, container = false) {
  const puppeteer = await import('puppeteer-core');
  const browser = await puppeteer.launch(chromeLaunchOptions(await findChrome(), container));
  try {
    const page = await browser.newPage();
    await page.setJavaScriptEnabled(false);
    await page.setRequestInterception(true);
    page.on('request', request => {
      void (request.url().startsWith('data:') ? request.continue() : request.abort());
    });
    await page.emulateMediaType('print');
    return await render(async html => {
      await page.setContent(printable(printInput.parse({ html }).html), { waitUntil: 'load', timeout: 15_000 });
      if (html.includes('data-pitch-page="')) {
        const overflow = await page.evaluate(fitPitchPrintFrames);
        if (overflow.length) throw Error('PITCH_TEXT_OVERFLOW:' + overflow.join(','));
      }
      return Buffer.from(await page.pdf({ ...pdfOptions, timeout: 30_000 }));
    });
  } finally {
    await browser.close();
  }
}

export function printLocalChrome(html: string, container = false) {
  return withLocalChromePrinter(print => print(html), container);
}

async function printCloud(html: string, cloud: PrintOptions['cloud']) {
  // No implicit fallback from an internal print job. Only a trusted, pre-redacted public export may opt in.
  if (cloud?.classification !== 'public' || cloud.redacted !== true || !['cloudflare', 'browserless'].includes(cloud.vendor)
    || /(?:\b(?:password|authorization|api[_-]?key|access[_-]?token)\s*[:=]|\b(?:sk-|sb_secret_|eyJ)[\w-]{12,}|-----BEGIN [A-Z ]*PRIVATE KEY)/i.test(html)
    || /<\s*(?:script|iframe|object|embed|base|meta\b[^>]*http-equiv)|(?:https?:|file:|javascript:|@import)|[\w.+-]+@[\w.-]+\.\w+|1[3-9]\d{9}/i.test(html)) {
    throw Error('PDF_CLOUD_DISCLOSURE_DENIED');
  }
  const cf = cloud.vendor === 'cloudflare';
  const token = cf ? process.env.CLOUDFLARE_API_TOKEN : process.env.BROWSERLESS_TOKEN;
  const account = process.env.CLOUDFLARE_ACCOUNT_ID;
  if (!token || cf && !/^[a-f0-9]{32}$/i.test(account ?? '')) throw Error('PDF_CLOUD_UNCONFIGURED');
  const url = cf ? 'https://api.cloudflare.com/client/v4/accounts/' + account + '/browser-rendering/pdf'
    : 'https://production-sfo.browserless.io/pdf?token=' + encodeURIComponent(token);
  const response = await fetch(url, {
    method: 'POST', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(45_000),
    headers: { 'Content-Type': 'application/json', ...(cf && { Authorization: 'Bearer ' + token }) },
    body: JSON.stringify({ html: printable(html), [cf ? 'pdfOptions' : 'options']: pdfOptions }),
  }).catch(() => { throw Error('PDF_CLOUD_UNAVAILABLE'); });
  if (!response.ok) throw Error('PDF_CLOUD_UNAVAILABLE');
  return Buffer.from(await response.arrayBuffer());
}

export async function wysiwygPdf(html: string, options: PrintOptions = {}) {
  const payload = printInput.parse({ html });
  const adapter = options.adapter ?? configuredPdfAdapter();
  let bytes: Buffer;
  if (adapter === 'local_chrome') bytes = await printLocalChrome(html);
  else if (adapter === 'cloud_browser_rendering') bytes = await printCloud(html, options.cloud);
  else {
    const { tasks, runs } = await import('@trigger.dev/sdk');
    const handle = await tasks.trigger('wysiwyg-pdf', payload);
    const run = await runs.poll(handle.id, { pollIntervalMs: 1000 });
    if (!run.isSuccess) throw Error('PDF_TASK_FAILED');
    bytes = Buffer.from(z.object({ base64: z.string() }).parse(run.output).base64, 'base64');
  }
  if (bytes.subarray(0, 5).toString() !== '%PDF-') throw Error('PDF_INVALID_OUTPUT');
  return bytes;
}
