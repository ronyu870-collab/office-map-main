import 'server-only';
import { z } from 'zod';
import { cleanCompanyName, normalizeCompanyName, normalizeCompanyTaxId, validCompanyName, type CompanyCandidate } from './names';

// Alibaba Cloud Marketplace cmapi00070066, 企业开票信息查询V3-支持模糊查询.
// https://market.aliyun.com/apimarket/detail/cmapi00070066?endpoint=c45740d9ca284440920dad40f0a39a7b
const defaultEndpoint = 'https://qykptt.market.alicloudapi.com/enterprise/invoice/title';
const missingKey = '官方查询暂不可用，可先从标准库选填或手动填写。';
const unavailable = '官方查询暂不可用，您仍可手动填写。';
const responseSchema = z.object({
  code: z.union([z.string(), z.number()]).transform(String),
  data: z.object({ detail: z.object({ items: z.array(z.unknown()).optional() }).optional() }).nullish(),
});
const itemSchema = z.object({ enterpriseName: z.string(), taxNo: z.string().nullish() });

type OfficialLookup = { configured: false; message: string } |
  { configured: true; candidates: CompanyCandidate[]; message?: string };

export async function lookupOfficialCompanies(query: string, options: {
  fetcher?: typeof fetch;
  signal?: AbortSignal;
  env?: { ALIYUN_INVOICE_LOOKUP_APPCODE?: string; ALIYUN_INVOICE_LOOKUP_URL?: string };
} = {}): Promise<OfficialLookup> {
  const env = options.env ?? process.env;
  const appCode = env.ALIYUN_INVOICE_LOOKUP_APPCODE?.trim();
  if (!appCode) return { configured: false, message: missingKey };
  const name = cleanCompanyName(query);
  if (!validCompanyName(name)) return { configured: true, candidates: [], message: '请核对企业名称。' };
  try {
    const url = new URL(env.ALIYUN_INVOICE_LOOKUP_URL?.trim() || defaultEndpoint);
    if (url.protocol !== 'https:' || url.username || url.password || url.hash) throw new Error('INVALID_INVOICE_URL');
    url.searchParams.set('enterpriseName', name);
    url.searchParams.set('page', '1');
    url.searchParams.set('pageSize', '8');
    const timeout = AbortSignal.timeout(8500);
    const response = await (options.fetcher ?? fetch)(url, {
      method: 'GET', headers: { Authorization: 'APPCODE ' + appCode, Accept: 'application/json' },
      cache: 'no-store', redirect: 'error', signal: options.signal ? AbortSignal.any([timeout, options.signal]) : timeout,
    });
    if (!response.ok) throw new Error('INVOICE_UNAVAILABLE');
    const data = responseSchema.parse(await response.json());
    if (data.code === '20806') return { configured: true, candidates: [] };
    if (data.code !== '0') throw new Error('INVOICE_UNAVAILABLE');
    const candidates = new Map<string, CompanyCandidate>();
    for (const raw of data.data?.detail?.items?.slice(0, 8) ?? []) {
      const row = itemSchema.safeParse(raw);
      if (!row.success) continue;
      const canonicalName = cleanCompanyName(row.data.enterpriseName);
      if (!validCompanyName(canonicalName)) continue;
      const id = normalizeCompanyTaxId(row.data.taxNo ?? '');
      const taxId = /^[A-Z0-9]{15,20}$/.test(id) ? id : undefined;
      candidates.set(normalizeCompanyName(canonicalName) + ':' + (taxId ?? ''), {
        canonicalName, ...(taxId ? { taxId } : {}),
      });
    }
    return { configured: true, candidates: [...candidates.values()] };
  } catch {
    return { configured: true, candidates: [], message: unavailable };
  }
}
