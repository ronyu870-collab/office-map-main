import { getSessionFast } from '@/src/services/Auth';
import { withImpersonationHeaders } from '@/src/services/impersonationHeaders';
import { searchLeaseCompanies } from '@/src/services/leaseCompanyLookupClient';
import { extractDeal, apiOutput } from './dealExtraction';

export async function recognizeDeal(text: string, ctx: Parameters<typeof extractDeal>[1], signal: AbortSignal) {
  let result = extractDeal(text, ctx);
  let fallback = false;
  try {
    const session = await getSessionFast();
    const token = session?.session?.access_token;
    if (!token) throw new Error();
    signal.throwIfAborted();
    const buildingIds = result.values.flatMap((v) => (v.buildingId ? [v.buildingId] : [])).slice(0, 6);
    const response = await fetch('/api/lease-submission/parse-ai', {
      method: 'POST',
      cache: 'no-store',
      headers: withImpersonationHeaders({ Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }),
      body: JSON.stringify({ text, buildingIds }),
      signal: AbortSignal.any([signal, AbortSignal.timeout(18000)]),
    });
    if (!response.ok) throw new Error();
    const parsed = apiOutput.parse(await response.json());
    result = extractDeal(text, ctx, parsed.values);
  } catch {
    signal.throwIfAborted();
    fallback = true;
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
      result.notes.push('企业名称暂未与企业库核对。');
    }
  }
  signal.throwIfAborted();
  return { ...result, fallback };
}
