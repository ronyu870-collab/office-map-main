import * as React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { buildListResult } from '@/src/lib/intelligence/query/result';
import { resultViewSchema } from '@/src/lib/intelligence/query/presentation';
import { fixture } from '@/src/lib/intelligence/query/__tests__/fixtures';
import { QueryClientError } from '@/src/services/queryClientErrors';
const client = vi.hoisted(() => ({ download: vi.fn(), reportDelivery: vi.fn() }));
vi.mock('@/src/services/trustedQueryClient', () => ({ trustedQueryClient: client }));
import { HomeQueryResult } from '../HomeQueryResult';

const scope = { actorId: 'owner', effectiveId: 'owner', sessionId: 'session', targetId: null };
const requestId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
function result() {
  const raw = buildListResult(fixture(), []);
  return resultViewSchema.parse({ ...raw, parameters: { ...raw.parameters,
    agentExport: { version: 'agent-export/1', format: 'xlsx', singleSheet: false, matchedRows: 40, exportedRows: 40 } },
    table: { ...raw.table, rows: Array.from({ length: 40 }, (_, i) => ({ ...raw.table.rows[i % 4], entityId: 'row' + i })) } });
}
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal('URL', class extends URL { static createObjectURL = vi.fn(() => 'blob:synthetic'); static revokeObjectURL = vi.fn(); });
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  client.reportDelivery.mockResolvedValue(true);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
it('delivers a real download operation beside a collapsed answer; reports dispatch without claiming saved', async () => {
  const value = result(), file = { blob: new Blob(['synthetic downloaded bytes']), filename: 'query.xlsx' };
  client.download.mockResolvedValue(file);
  render(<HomeQueryResult result={value} presentation="compact" requestId={requestId} scope={scope} internalExport />);
  expect(screen.queryByRole('table')).not.toBeInTheDocument();
  expect(client.download).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '下载 Excel' }));
  await waitFor(() => expect(HTMLAnchorElement.prototype.click).toHaveBeenCalledOnce());
  expect(client.download).toHaveBeenCalledWith(scope, { requestId, resultId: value.resultId, action: 'export', format: 'xlsx' }, expect.any(AbortSignal));
  expect(client.reportDelivery).toHaveBeenCalledWith(scope, file, 'browser_download_dispatched');
  expect(screen.getByText('已发起下载')).not.toHaveTextContent('已保存');
});
it.each([
  [new QueryClientError('identity', 'server details', 'sign_in'), /重新登录/],
  [new QueryClientError('service', 'server details', 'csv_alternative'), /改用 CSV/],
  [new Error('internal failure'), /请稍后从当前结果或历史记录继续操作/],
])('preserves the attachment and shows the next download action', async (error, guidance) => {
  client.download.mockRejectedValue(error);
  render(<HomeQueryResult result={result()} presentation="compact" requestId={requestId} scope={scope} internalExport />);
  fireEvent.click(screen.getByRole('button', { name: '下载 Excel' }));
  await screen.findByText(guidance);
  expect(screen.queryByText(error.message)).not.toBeInTheDocument();
  expect(client.reportDelivery).not.toHaveBeenCalledWith(expect.anything(), expect.anything(), 'browser_download_dispatched');
  expect(HTMLAnchorElement.prototype.click).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: '下载 Excel' })).toBeEnabled();
});

it('renders a restored exported list as one attachment and one interactive table without a card per building', async () => {
  render(<HomeQueryResult result={result()} requestId={requestId} scope={scope} internalExport />);
  expect(screen.queryByRole('searchbox')).not.toBeInTheDocument();
  fireEvent.click(screen.getByText(/查看数据明细/));
  await screen.findByRole('searchbox', { name: '搜索本次结果' });
  expect(screen.getAllByRole('table')).toHaveLength(1);
  expect(screen.getByRole('region', { name: '本条回答生成的文件' }).compareDocumentPosition(screen.getByRole('table')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(screen.queryByRole('region', { name: '图表与分析' })).not.toBeInTheDocument();
  expect(screen.queryAllByRole('article')).toHaveLength(0);
  expect(screen.getAllByRole('button', { name: '下载 Excel' })).toHaveLength(1);
  expect(screen.queryByText(/服务器已生成/)).not.toBeInTheDocument();
  expect(screen.queryByText('已找到 40 栋楼宇。')).not.toBeInTheDocument();
});
