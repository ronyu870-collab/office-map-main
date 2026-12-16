// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';
import { chromeLaunchOptions, wysiwygPdf } from './wysiwygPdf';

vi.mock('server-only', () => ({}));
vi.mock('@trigger.dev/sdk', () => ({ tasks: { trigger: vi.fn(async () => ({ id: 'job' })) },
  runs: { poll: vi.fn(async () => ({ isSuccess: true, output: { base64: Buffer.from('%PDF-1').toString('base64') } })) } }));
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

it('本地打印和阅读器共用管道启动，仅显式指定容器时才关闭沙箱', () => {
  const options = chromeLaunchOptions('/test/chrome');
  expect(options).toMatchObject({ executablePath: '/test/chrome', headless: true, pipe: true });
  expect(options.args).toContain('--disable-dev-shm-usage');
  expect(options.args).not.toContain('--no-sandbox');
  expect(chromeLaunchOptions('/test/chrome', true).args).toContain('--no-sandbox');
});

it('生产默认使用独立 Trigger 容器', async () => {
  vi.stubEnv('NODE_ENV', 'production');
  expect((await wysiwygPdf('<p>北京</p>')).toString()).toBe('%PDF-1');
});
it('无明确脱敏标记、有联系方式或外链时禁止云端发送', async () => {
  const fetcher = vi.fn();
  vi.stubGlobal('fetch', fetcher);
  const adapter = 'cloud_browser_rendering';
  await expect(wysiwygPdf('内部文件', { adapter })).rejects.toThrow('DENIED');
  for (const html of ['password=fixture', 'name@example.org', '<img src="https://example.org">']) {
    await expect(wysiwygPdf(html, { adapter, cloud: { vendor: 'cloudflare', classification: 'public', redacted: true } })).rejects.toThrow('DENIED');
  }
  expect(fetcher).not.toHaveBeenCalled();
});
it.each(['cloudflare', 'browserless'] as const)('校验 %s REST 打印参数及 PDF 签名', async vendor => {
  vi.stubEnv('CLOUDFLARE_ACCOUNT_ID', 'a'.repeat(32));
  vi.stubEnv('CLOUDFLARE_API_TOKEN', 'fixture');
  vi.stubEnv('BROWSERLESS_TOKEN', 'fixture');
  const fetcher = vi.fn(async (_url: string, init: RequestInit) => {
    expect(JSON.parse(String(init.body))[vendor === 'cloudflare' ? 'pdfOptions' : 'options']).toMatchObject({ preferCSSPageSize: true });
    return new Response('<html/>');
  });
  vi.stubGlobal('fetch', fetcher);
  await expect(wysiwygPdf('公开数据', { adapter: 'cloud_browser_rendering', cloud: { vendor, classification: 'public', redacted: true } }))
    .rejects.toThrow('INVALID_OUTPUT');
  expect(fetcher).toHaveBeenCalledOnce();
});
