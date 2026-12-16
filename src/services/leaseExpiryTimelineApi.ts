import type { ExpiryPage, SourceKind } from '@/src/lib/leaseExpiry/contracts';
import { withImpersonationHeaders } from './impersonationHeaders';
import { LeaseReviewError } from './leaseExpiryApi';

async function request(token: string, params: URLSearchParams, signal?: AbortSignal) {
  const response = await fetch(`/api/lease-transactions/expiry?${params}`, {
    signal, cache: 'no-store', headers: withImpersonationHeaders({ Authorization: `Bearer ${token}` }),
  });
  if (!response.ok) {
    const body = await response.json();
    throw new LeaseReviewError(body.error || '到期记录读取失败，请重试', response.status);
  }
  return response;
}

export async function listLeaseExpiries(token: string, page: number, signal?: AbortSignal, assignedTo = '', source: SourceKind = 'live'): Promise<ExpiryPage> {
  const params = new URLSearchParams({ page: String(page), scope: 'window', source });
  if (assignedTo) params.set('assignedTo', assignedTo);
  return (await request(token, params, signal)).json();
}

export async function downloadLeaseExpiries(token: string, assignedTo: string, asOf: string, source: SourceKind = 'live') {
  const params = new URLSearchParams({ scope: 'window', source, format: 'xlsx' });
  if (assignedTo) params.set('assignedTo', assignedTo);
  const response = await request(token, params);
  const { default: saveAs } = await import('file-saver');
  saveAs(await response.blob(), `租约到期线索-${asOf}.xlsx`);
}
