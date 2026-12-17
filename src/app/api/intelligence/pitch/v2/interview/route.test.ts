// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import JSZip from 'jszip';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import * as XLSX from 'xlsx';
import { dataAuthority, identity } from '@/src/features/colliers-ai/server/testFixture';
import { generateDeckFromOutline } from '@/src/lib/pitch-v2/generator';
import { planPitchOutline } from '@/src/lib/pitch-v2/planner';
import type { PitchDataPort } from '@/src/lib/pitch-v2/server-data';
import { POST } from './route';

const mocks = vi.hoisted(() => ({
  create: vi.fn(), verify: vi.fn(), authority: vi.fn(), check: vi.fn(), ports: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@supabase/supabase-js', () => ({ createClient: mocks.create }));
vi.mock('@/src/lib/business-core', async original => ({
  ...await original<typeof import('@/src/lib/business-core')>(),
  verifyQueryIdentity: mocks.verify, loadDataAuthority: mocks.authority,
}));
vi.mock('@/src/lib/pitch-v2/server-data', () => ({
  checkPitchAuthority: mocks.check, createPitchDataPort: mocks.ports,
}));

beforeEach(() => {
  vi.stubEnv('PITCH_STUDIO_ENABLED', 'true');
  vi.stubEnv('PITCH_STUDIO_V2_ENABLED', 'true');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://test.invalid');
  vi.stubEnv('SUPABASE_SECRET_KEY', 'local-test-service');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'local-test-public');
  vi.stubEnv('AI_QUERY_AUDIT_KEY_ID', '');
  mocks.verify.mockResolvedValue(identity());
  mocks.authority.mockResolvedValue(dataAuthority);
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.resetAllMocks(); });

const url = 'https://test.invalid/api/intelligence/pitch/v2/interview';
const auth = { Authorization: 'Bearer fixture-token' };

it('在耗用输入和查询前验证身份与权限，成功响应不缓存', async () => {
  const anonymous = await POST(new Request(url, { method: 'POST', body: 'not JSON' }));
  expect(anonymous.status).toBe(401);
  expect(mocks.authority).not.toHaveBeenCalled();

  mocks.authority.mockResolvedValueOnce({ ...dataAuthority, grants: [] });
  const denied = await POST(new Request(url, { method: 'POST', headers: auth, body: '{}' }));
  expect(denied.status).toBe(403);
  expect(mocks.check).not.toHaveBeenCalled();

  const ready = await POST(new Request(url, { method: 'POST', headers: auth,
    body: JSON.stringify({ prompt: '项目复盘', skip: true }) }));
  expect(ready.status).toBe(200);
  expect(ready.headers.get('cache-control')).toBe('private, no-store');
  expect(await ready.json()).toMatchObject({ status: 'ready', planInput: { scenario: 'general-business' } });
  expect(mocks.check).toHaveBeenCalledOnce();
  expect(mocks.ports).not.toHaveBeenCalled();
});

it('读取 Word 与会议纪要文本，合并重复附件并提示空表', async () => {
  const archive = new JSZip();
  archive.file('[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>');
  archive.file('word/document.xml',
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>拍板事项：批准运营资源。</w:t></w:r></w:p></w:body></w:document>');
  const word = new Blob([await archive.generateAsync({ type: 'arraybuffer' })],
    { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
  const form = new FormData();
  form.set('input', JSON.stringify({ prompt: '做个季度汇报', skip: true }));
  form.append('files', word, '审阅记录.docx');
  form.append('files', word, '审阅记录副本.docx');
  form.append('files', new Blob([',,\n,,'], { type: 'text/csv' }), '空表.csv');
  form.append('files', new Blob(['核心成果：已交付两批资源'], { type: 'text/plain' }), '纪要.txt');

  const response = await POST(new Request(url, { method: 'POST', headers: auth, body: form }));
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ status: 'ready', planInput: { intake: { materials: [
    { name: '审阅记录.docx', text: '拍板事项：批准运营资源。' }, { name: '纪要.txt', text: '核心成果：已交付两批资源' },
  ] } }, notices: [expect.objectContaining({ code: 'duplicate-material' }), expect.objectContaining({ code: 'empty-material' })] });
});

it('拒绝超限与畸形请求，保留同批未超限的完整附件', async () => {
  const tooLarge = await POST(new Request(url, { method: 'POST', headers: auth, body: '0'.repeat(3 * 1024 * 1024 + 1) }));
  expect(tooLarge.status).toBe(413);
  const malformed = await POST(new Request(url, { method: 'POST', headers: auth, body: '{"round":3}' }));
  expect(malformed.status).toBe(400);
  const form = new FormData();
  form.set('input', JSON.stringify({ prompt: '项目复盘', skip: true }));
  form.append('files', new Blob(['开头：项目成果。\n', '内容。'.repeat(40_001), '\n末尾：改进计划。']), '长纪要.txt');
  form.append('files', new Blob(['现场记录：已对齐验收条件。']), '现场.txt');
  const response = await POST(new Request(url, { method: 'POST', headers: auth, body: form }));
  expect(response.status).toBe(200);
  const body = await response.json();
  expect(body.notices).toContainEqual(expect.objectContaining({ code: 'material-limited' }));
  expect(body.planInput.intake.materials).toEqual([{ name: '长纪要.txt', text: expect.stringMatching(/^开头：项目成果。[\s\S]*末尾：改进计划。$/) }, { name: '现场.txt', text: '现场记录：已对齐验收条件。' }]);
});

it('先移除私密段落再截取长附件，尾部保密内容不会进入大纲资料', async () => {
  const form = new FormData();
  form.set('input', JSON.stringify({ prompt: '项目复盘', skip: true }));
  form.append('files', new Blob(['公开进展。\n', '内容。'.repeat(4100), '\n内部备注：\n', '内部正文。'.repeat(2200),
    '\n这是一串应当清除的内容 CODE-7128。']), '长纪要.txt');
  const response = await POST(new Request(url, { method: 'POST', headers: auth, body: form }));
  expect(response.status).toBe(200);
  const body = await response.json();
  expect(body.planInput.privateBrief).toBe(true);
  expect(body.notices).toContainEqual(expect.objectContaining({ code: 'private-material' }));
  expect(JSON.stringify(body)).not.toContain('CODE-7128');
});

it('接受只有附件的需求，从原生 PDF 和 Excel 读取可追溯内容', async () => {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  pdf.addPage().drawText('Audience: Regional leadership', { x: 60, y: 620, size: 12, font });
  const sheet = XLSX.utils.aoa_to_sheet([['Project scope', 'Northern region pilot'], ['Actual results', 'Training delivered']]);
  const workbook = XLSX.utils.book_new(sheet, 'Evidence');
  const form = new FormData();
  form.set('input', JSON.stringify({ prompt: '', scenario: 'project-review', language: 'en', skip: true }));
  form.append('files', new Blob([Uint8Array.from(await pdf.save())], { type: 'application/pdf' }), 'Committee.pdf');
  form.append('files', new Blob([XLSX.write(workbook, { type: 'array', bookType: 'xlsx' })]), 'Evidence.xlsx');
  const response = await POST(new Request(url, { method: 'POST', headers: auth, body: form }));
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
    status: 'ready', planInput: { intake: { materials: [
      { name: 'Committee.pdf', text: expect.stringContaining('Audience: Regional leadership') },
      { name: 'Evidence.xlsx', text: expect.stringContaining('Actual results\tTraining delivered') },
    ] } },
  });
});

it('真实 CSV 的公开团队列进入成稿，空值不移列，私密列及私密文件不出稿', async () => {
  const form = new FormData();
  form.set('input', JSON.stringify({ prompt: '做项目复盘', pageCount: 12, skip: true }));
  form.append('files', new Blob(['成员台账,,,\n姓名,职位,职责,客户联系人\n林雨,项目经理,,王某甲\n唐沐,,合同审核,王某乙\n高青,分析员,复核数据,王某丙']), '公开成员.csv');
  form.append('files', new Blob(['姓名：应排除的名字\n成果：应排除的业绩']), '仅内部-敏感资料.txt');
  const response = await POST(new Request(url, { method: 'POST', headers: auth, body: form }));
  expect(response.status).toBe(200);
  const { planInput, notices } = await response.json();
  expect(notices).toContainEqual(expect.objectContaining({ code: 'private-material' }));
  expect(JSON.stringify(planInput)).not.toMatch(/王某[甲乙丙]|应排除/);
  const ports = {} as PitchDataPort;
  const deck = await generateDeckFromOutline(await planPitchOutline(planInput, ports), ports);
  const team = deck.slides.find(slide => slide.id === 'team');
  expect(team).toMatchObject({ kind: 'team-roster', members: expect.arrayContaining([
    expect.objectContaining({ name: '林雨', title: '项目经理' }),
    expect.objectContaining({ name: '唐沐', roleTag: '合同审核' }),
    expect.objectContaining({ name: '高青', title: '分析员', roleTag: '复核数据' }),
  ]) });
  expect(JSON.stringify(deck)).not.toMatch(/王某[甲乙丙]|应排除|待补充/);
});

it('Excel 隐藏个人联系列、正文邮箱和含邮箱的文件名，保留其他单元格', async () => {
  const sheet = XLSX.utils.aoa_to_sheet([
    ['交付结果', 'Email address', '客户全名', '负责人手机号', '数量'],
    ['已完成培训 sam@example.test', 'email-column@example.test', '姓名联系字段甲', '16500123456', '27 场'],
  ]);
  const workbook = XLSX.utils.book_new(sheet, 'Evidence');
  const form = new FormData();
  form.set('input', JSON.stringify({ prompt: '项目复盘', skip: true }));
  form.append('files', new Blob([XLSX.write(workbook, { type: 'array', bookType: 'xlsx' })]), '回顾附件 owner@example.test.xlsx');
  const response = await POST(new Request(url, { method: 'POST', headers: auth, body: form }));
  expect(response.status).toBe(200);
  const body = await response.json();
  expect(body.planInput.intake.materials[0].text).toContain('27 场');
  expect(body.planInput.intake.materials[0].text).toContain('已完成培训');
  expect(JSON.stringify(body)).not.toMatch(/example\.test|Email address|客户全名|姓名联系字段甲|16500123456|负责人手机号/);
});

it('访谈超时会向真实鉴权上下文构造的端口传递取消信号', async () => {
  vi.useFakeTimers();
  let readSignal: AbortSignal | undefined;
  const aborted = vi.fn();
  mocks.ports.mockImplementation(({ request }: { request: Request }) => {
    readSignal = request.signal;
    return {
      searchBuildings: () => new Promise((_resolve, reject) => readSignal?.addEventListener('abort', () => {
        aborted();
        reject(readSignal?.reason);
      }, { once: true })),
    };
  });
  const response = POST(new Request(url, { method: 'POST', headers: auth,
    body: JSON.stringify({ prompt: '选址方案，商圈：金融街', skip: true }) }));
  await vi.waitFor(() => expect(mocks.ports).toHaveBeenCalledOnce());
  await vi.advanceTimersByTimeAsync(14_000);
  expect(await (await response).json()).toMatchObject({ status: 'ready', notices: [{ code: 'data-unavailable' }] });
  expect(aborted).toHaveBeenCalledOnce();
  expect(readSignal?.aborted).toBe(true);
});
