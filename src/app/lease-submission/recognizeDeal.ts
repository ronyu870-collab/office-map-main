import { getSessionFast } from '@/src/services/Auth';
import { withImpersonationHeaders } from '@/src/services/impersonationHeaders';
import { searchLeaseCompanies } from '@/src/services/leaseCompanyLookupClient';
import { extractDeal, apiOutput } from './dealExtraction';

export async function recognizeDeal(text: string, ctx: Parameters<typeof extractDeal>[1], signal: AbortSignal) {
  let result = extractDeal(text, ctx);
  let fallback = false;
  if (result.scope === 'multiple_deals') return { ...result, fallback: true };
  let reason = '服务异常';
  try {
    const session = await getSessionFast();
    const token = session?.session?.access_token;
    if (!token) { reason = '请先登录'; throw new Error(); }
    signal.throwIfAborted();
    const buildingIds = [...new Set(result.values.flatMap(v => [
      ...(v.buildingId ? [v.buildingId] : []), ...(v.candidates ?? []).map(b => b.id),
    ]))].slice(0, 10);
    const response = await fetch('/api/lease-submission/parse-ai', {
      method: 'POST',
      cache: 'no-store',
      headers: withImpersonationHeaders({ Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }),
      body: JSON.stringify({ text, buildingIds }),
      signal: AbortSignal.any([signal, AbortSignal.timeout(28000)]),
    });
    if (!response.ok) {
      const { code } = await response.json().catch(() => ({}));
      const reasons: Record<string,string> = { permission: '权限不足', budget: '已达预算上限', timeout: '请求超时', format: '结果格式解析失败' };
      reason = reasons[code] ?? ([401,403].includes(response.status) ? '权限不足' : '服务异常');
      throw new Error();
    }
    const payload = await response.json();
    const parsed = apiOutput.safeParse(payload);
    if (!parsed.success) {
      if (payload?.deal_scope === 'multiple_deals') return { ...extractDeal(text,ctx,[], 'multiple_deals'), fallback };
      reason = '结果格式解析失败';
      throw new Error();
    }
    result = extractDeal(text, ctx, parsed.data.values, parsed.data.deal_scope);
  } catch (error) {
    signal.throwIfAborted();
    fallback = true;
    if (error instanceof SyntaxError) reason = '结果格式解析失败';
    if (error instanceof Error && /Timeout|Abort/.test(error.name)) reason = '请求超时';
    result.notes.unshift('AI 识别' + reason + '，已切换本地规则解析。');
  }
  const company = result.values.find((v) => v.field === 'company');
  if (company) {
    try {
      const query = String(company.value);
      const { suggestions } = await searchLeaseCompanies(
        query,
        AbortSignal.any([signal, AbortSignal.timeout(2200)]),
      );
      const names = [
        ...new Set(
          suggestions
            .filter((s) => s.company === query || s.matchedFullName === query || s.relation === 'same_company')
            .map((s) => s.company),
        ),
      ];
      if (names.length === 1) company.value = company.display = names[0];
      else if (suggestions.length) {
        company.confidence = 'low';
        company.uncertainReason = '企业库有相近名称，请核对';
      }
    } catch {
      signal.throwIfAborted();
      if (company.confidence === 'high') company.confidence = 'medium';
      company.uncertainReason = '企业库暂不可用，请核对企业名称';
    }
  }
  signal.throwIfAborted();
  return { ...result, fallback };
}
