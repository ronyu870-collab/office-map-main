import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import JSZip from 'jszip';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { generateDeckFromOutline, generatePitchSlide } from '@/src/lib/pitch-v2/generator';
import { plannedSlideRequest } from '@/src/lib/pitch-v2/per-slide-runner';
import { generateRequestSchema, planRequestSchema } from '@/src/lib/pitch-v2/outline-types';
import { planPitchOutline } from '@/src/lib/pitch-v2/planner';
import type { PitchDataPort } from '@/src/lib/pitch-v2/server-data';
import { PitchWorkbench } from '../PitchWorkbench';
import { pitchHeaders, pitchRequest } from '../client';

vi.mock('../client', async original => {
  const client = await original<typeof import('../client')>();
  return { ...client, pitchHeaders: vi.fn(client.pitchHeaders), pitchRequest: vi.fn() };
});

const api = vi.mocked(pitchRequest);
const source = [
  '# 校招执行计划', '面向校招团队', '## 岗位分配',
  '| 岗位 | 名额 | 员工手机号 |', '| --- | --- | --- |', '| 技术 & 数据 | 12 | 13800138000 |',
  '微信账号：campus_contact_abc',
].join('\n');
const ports = {
  searchBuildings: vi.fn(), readHandoff: vi.fn(), getMarketTrends: vi.fn(), searchBrochureHighlights: vi.fn(),
  readAiReference: vi.fn(), readTopic: vi.fn(),
} satisfies PitchDataPort;

beforeEach(() => {
  window.history.replaceState(null, '', '/intelligence/pitch');
  localStorage.clear();
  sessionStorage.clear();
  vi.stubGlobal('indexedDB', undefined);
  vi.mocked(pitchHeaders).mockReset();
  api.mockReset();
  vi.mocked(pitchHeaders).mockResolvedValue({Authorization:"Bearer synthetic-session"});
  vi.stubGlobal('fetch', async (_url:string, init:RequestInit) => {
    if(!init.body) return Response.json({organizationId:'test',items:[]});
    const {id,revision}=JSON.parse(String(init.body));
    return Response.json({id,revision:revision+1});
  });
  api.mockImplementation(async (path, body) => {
    if (path === 'generate-slide') {
      const {plan, pageId}=plannedSlideRequest.parse(body);
      return await generatePitchSlide(plan,pageId,ports,{}) as never;
    }
    if (path === 'plan') return await planPitchOutline(planRequestSchema.parse(body), ports) as never;
    if (path === 'generate') {
      const input = generateRequestSchema.parse(body);
      if ('plan' in input) return await generateDeckFromOutline(input.plan, ports) as never;
    }
    throw new Error('Unexpected test request ' + path);
  });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

async function openNewDraft(userId: string) {
  const view = render(<PitchWorkbench userId={userId} />);
  fireEvent.click(await screen.findByRole('button', { name: '新建演示' }));
  return view;
}

// jsdom renders both the responsive reading preview and the editable sheet.
function editableSheet() {
  const sheets = document.querySelectorAll<HTMLElement>('[data-sheet]');
  expect(sheets).toHaveLength(1);
  return within(sheets[0]);
}

async function generateFromBlueprint() {
  fireEvent.click(await screen.findByRole('button', { name: '生成大纲' }));
  expect(await screen.findByRole('heading', { name: /^演示大纲/ })).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: '生成 PPT' }));
  await screen.findByRole('group',{name:'编辑工具'}, {timeout:4000});
}

it.each(['paste', 'plain', 'md', 'txt', 'docx'])('opens a blueprint and editable canvas from %s', async format => {
  await openNewDraft("general-markdown");
  const field = await screen.findByRole('textbox', { name: '演示需求' });
  if (format === 'paste' || format === 'plain') fireEvent.change(field, { target: { value: format === 'plain' ? source.replace(/^#{1,6} +/gm, '') : source } });
  else {
    fireEvent.change(field, { target: { value: '按高力模板生成 PPT' } });
    const bytes = format === 'docx' ? await new JSZip().file('word/document.xml',
      '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>'
      + source.split('\n').map(line => '<w:p><w:r><w:t>' + line.replaceAll('&', '&amp;') + '</w:t></w:r></w:p>').join('')
      + '</w:body></w:document>').generateAsync({ type: 'arraybuffer' }) : new TextEncoder().encode(source).buffer;
    const file = Object.assign(new File([bytes], `校招.${format}`), { arrayBuffer: async () => bytes });
    fireEvent.change(screen.getByLabelText('选择资料'), { target: { files: [file] } });
  }
  expect(await screen.findByRole('radio', { name: /保留原文排版/ })).toBeVisible();
  await generateFromBlueprint();
  expect(await screen.findByRole('textbox', { name: '方案标题' })).toHaveValue('校招执行计划');
  expect(screen.queryByText('再确认几个细节')).not.toBeInTheDocument();
  expect(api.mock.calls.map(([path]) => path)).toEqual(['plan', ...Array(screen.getAllByRole('button',{name:/^第 \d+ 页 /}).length).fill('generate-slide')]);
  expect(JSON.stringify(api.mock.calls)).not.toMatch(/13800138000|campus_contact_abc/);
  expect(screen.queryByDisplayValue(/campus_contact_abc/)).not.toBeInTheDocument();
  for (const read of Object.values(ports)) expect(read).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '大纲' }));
  expect(await screen.findByRole('textbox', { name: '第 2 页标题' })).toHaveValue('岗位分配');
});

it('goes straight to the outline for a short training request', async () => {
  await openNewDraft('general-guidance');
  fireEvent.change(await screen.findByRole('textbox',{name:'演示需求'}),{target:{value:'做一份新员工入职培训 PPT'}});
  fireEvent.click(screen.getByRole('button',{name:'生成大纲'}));
  expect(await screen.findByRole('textbox',{name:'第 1 页标题'})).toBeEnabled();
  expect(api.mock.calls.map(([path])=>path)).toEqual(['plan']);
  expect(api.mock.calls[0][1]).toMatchObject({scenario:'general-business',commercialSources:false});
});

it('shows every cell on the two HR table pages and adds a generic row', async () => {
  await openNewDraft("general-wide-table");
  const headers = ['岗位', '组别', '学历', '批次', '主管', '流程', '状态', '反馈'];
  const rows = Array.from({ length: 7 }, (_, i) => headers.map((_, j) => `HR${i + 1}C${j + 1}`));
  const markdown = ['# 校招表格', '---', '## 岗位汇总',
    ...[headers, headers.map(() => '---'), ...rows].map(row => '| ' + row.join(' | ') + ' |')].join('\n');
  fireEvent.change(await screen.findByRole('textbox', { name: '演示需求' }), { target: { value: markdown } });
  await generateFromBlueprint();
  const directory = within(await screen.findByRole('navigation', { name: '切换页面' }));
  for (const [i, body] of [rows.slice(0, 4), rows.slice(4)].entries()) {
    fireEvent.click(directory.getByRole('button', { name: new RegExp(`岗位汇总（${i + 1}/2）`) }));
    const canvas = editableSheet().getByRole('article', { name: `岗位汇总（${i + 1}/2）` });
    const table = within(canvas).getByRole('table');
    expect(within(table).getAllByRole('columnheader')).toHaveLength(8);
    expect(within(table).getAllByRole('row')).toHaveLength(body.length + 1);
    for (const value of [...headers, ...body.flat()]) expect(within(table).getByDisplayValue(value)).toBeVisible();
    expect(canvas.textContent).not.toMatch(/楼宇|候选楼/);
    expect(within(canvas).queryAllByLabelText(/楼宇|候选楼/)).toEqual([]);
  }
  const canvas = within(editableSheet().getByRole('article', { name: '岗位汇总（2/2）' }));
  fireEvent.click(canvas.getByRole('button', { name: '新增一行' }));
  expect(canvas.getByDisplayValue('新增项目')).toBeVisible();
  expect(canvas.getAllByRole('row')).toHaveLength(5);
  expect(canvas.queryByDisplayValue('待核验楼宇')).not.toBeInTheDocument();
});

const englishMarkdown = '# Campus onboarding\n## First day\nBring a badge and a laptop';
const chineseMarkdown = '# 校招入职安排\n## 报到事项\n带齐材料并到北京办公楼入职报到';

it.each([
  [englishMarkdown, chineseMarkdown, '校招入职安排', '报到事项', '带齐材料并到北京办公楼入职报到', 'zh-CN'],
  [chineseMarkdown, englishMarkdown, 'Campus onboarding', 'First day', 'Bring a badge and a laptop', 'en'],
])('re-detects the language after replacing the brief instead of reusing the generated language', async (first, second, title, page, body, language) => {
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  try {
    await openNewDraft("general-language-switch");
    fireEvent.change(await screen.findByRole('textbox', { name: '演示需求' }), { target: { value: first } });
    await generateFromBlueprint();
    fireEvent.click(await screen.findByRole('button', { name: '大纲' }));
    fireEvent.click(screen.getByRole('button', { name: '需求' }));
    fireEvent.change(screen.getByRole('textbox', { name: '演示需求' }), { target: { value: second } });
    await generateFromBlueprint();
    const cover = await editableSheet().findByRole('article', { name: title });
    expect(cover).toHaveAttribute('lang', language);
    const secondRequest = api.mock.calls.filter(([path]) => path === 'plan')[1][1];
    expect(secondRequest).toMatchObject({ prompt: second, language: undefined });
    fireEvent.click(within(screen.getByRole('navigation', { name: '切换页面' })).getByRole('button', { name: new RegExp(page) }));
    expect(within(editableSheet().getByRole('article', { name: page })).getByDisplayValue(body)).toBeVisible();
  } finally {
    vi.mocked(window.confirm).mockRestore();
  }
});

it('keeps an explicitly selected language after replacing the source', async () => {
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  try {
    await openNewDraft("general-language-locked");
    fireEvent.change(await screen.findByRole('textbox', { name: '演示需求' }), { target: { value: englishMarkdown } });
    fireEvent.change(screen.getByRole('combobox', { name: '语言' }), { target: { value: 'en' } });
    await generateFromBlueprint();
    fireEvent.click(await screen.findByRole('button', { name: '大纲' }));
    fireEvent.click(screen.getByRole('button', { name: '需求' }));
    fireEvent.change(screen.getByRole('textbox', { name: '演示需求' }), {
      target: { value: '# Onboarding briefing\n## 报到事项\nBring a badge and a laptop' },
    });
    expect(screen.getByRole('combobox', { name: '语言' })).toHaveValue('en');
    await generateFromBlueprint();
    expect(await editableSheet().findByRole('article', { name: 'Onboarding briefing' })).toHaveAttribute('lang', 'en');
    expect(api.mock.calls.filter(([path]) => path === 'plan')[1][1]).toMatchObject({ language: 'en' });
  } finally {
    vi.mocked(window.confirm).mockRestore();
  }
});

it('uses the newest attachment to detect the language when the brief stays the same', async () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
  const attach = (name: string, markdown: string) => {
    const bytes = new TextEncoder().encode(markdown).buffer;
    const file = Object.assign(new File([bytes], name), { arrayBuffer: async () => bytes });
    fireEvent.change(screen.getByLabelText('选择资料'), { target: { files: [file] } });
  };
  await openNewDraft("general-attachment-language");
  fireEvent.change(await screen.findByRole('textbox', { name: '演示需求' }), { target: { value: '按高力模板生成 PPT' } });
  attach('onboarding.md', englishMarkdown);
  await generateFromBlueprint();
  expect(await editableSheet().findByRole('article', { name: 'Campus onboarding' })).toHaveAttribute('lang', 'en');
  fireEvent.click(screen.getByRole('button', { name: '大纲' }));
  fireEvent.click(screen.getByRole('button', { name: '需求' }));
  fireEvent.click(screen.getByRole('button', { name: '移除资料 onboarding.md' }));
  attach('报到.md', chineseMarkdown);
  await generateFromBlueprint();
  expect(await editableSheet().findByRole('article', { name: '校招入职安排' })).toHaveAttribute('lang', 'zh-CN');
  expect(api.mock.calls.filter(([path]) => path === 'plan')[1][1]).toMatchObject({
    language: undefined, intake: { materials: [{ name: '报到.md', text: chineseMarkdown }] },
  });
  confirm.mockRestore();
});

it('clears a live office handoff when the brief changes to Chinese HR Markdown', async () => {
  const buildingId = '11111111-1111-4111-8111-111111111111';
  render(<PitchWorkbench userId="general-office-switch" handoff={{
    source: { kind: 'buildings', buildingIds: [buildingId] }, language: 'en',
  }} />);
  const field = await screen.findByRole('textbox', { name: '演示需求' });
  expect(screen.getByText(/已带入选择的 1 栋楼/)).toBeVisible();
  fireEvent.change(field, { target: { value: chineseMarkdown } });
  expect(screen.queryByText(/已带入选择的 1 栋楼/)).not.toBeInTheDocument();
  await generateFromBlueprint();
  expect(await editableSheet().findByRole('article', { name: '校招入职安排' })).toHaveAttribute('lang', 'zh-CN');
  expect(api.mock.calls.map(([path]) => path)).toEqual(['plan', ...Array(screen.getAllByRole('button',{name:/^第 \d+ 页 /}).length).fill('generate-slide')]);
  expect(JSON.stringify(api.mock.calls)).not.toContain(buildingId);
  expect(api.mock.calls[0][1]).toMatchObject({ scenario: 'general-business', commercialSources:false });
});

it.each([
  [503, '云端暂不可用，已存本机'],
  [401, '登录已过期，重新登录后可继续同步'],
] as const)('remembers the document mode and submits the restored choice with the generation request after HTTP %i', async (status, notice) => {
  vi.mocked(pitchHeaders).mockResolvedValue({ Authorization: 'Bearer synthetic-session' });
  const transport = vi.fn(async () => new Response(null, { status }));
  vi.stubGlobal('fetch', transport);
  const userId = 'document-mode-draft';
  const first = await openNewDraft(userId);
  const field = await screen.findByRole('textbox', { name: '演示需求' });
  fireEvent.change(field, { target: { value: source } });
  expect(screen.getByRole('radio', { name: /保留原文排版/ })).not.toBeChecked();
  fireEvent.click(screen.getByRole('radio', { name: /保留原文排版/ }));
  expect(screen.getByRole('radio', { name: /保留原文排版/ })).toBeChecked();
  expect(await screen.findByText(notice)).toBeVisible();
  expect(transport).toHaveBeenCalledWith('/api/intelligence/pitch/v2/drafts', expect.objectContaining({ method: 'GET' }));
  first.unmount();

  render(<PitchWorkbench userId={userId} />);
  expect(await screen.findByRole('radio', { name: /保留原文排版/ })).toBeChecked();
  fireEvent.click(screen.getByRole('radio', { name: /AI 深度策划与润色/ }));
  expect(screen.getByRole('radio', { name: /保留原文排版/ })).not.toBeChecked();
  fireEvent.click(screen.getByRole('radio', { name: /保留原文排版/ }));
  fireEvent.click(screen.getByRole('button',{name:'生成大纲'}));
  fireEvent.click(await screen.findByRole('button',{name:'生成 PPT'}));
  expect(await screen.findByRole('group', { name: '编辑工具' }, { timeout: 4000 })).toBeVisible();
  expect(await screen.findByRole('textbox', { name: '方案标题' })).toHaveValue('校招执行计划');
  expect((await screen.findByText(notice)).closest('[role="status"]')).toBeVisible();
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  const pages = screen.getAllByRole('button', { name: /^第 \d+ 页 / });
  expect(pages.length).toBeGreaterThan(1);
  expect(api.mock.calls.map(([path]) => path)).toEqual(['plan', ...Array(pages.length).fill('generate-slide')]);
  expect(api.mock.calls.find(([path]) => path === 'generate-slide')?.[1]).toMatchObject({
    plan: { scenario: 'general-business', documentMode: 'faithful' },
  });
  expect(screen.queryByText('已按原稿排版，未能完成 AI 润色。')).not.toBeInTheDocument();
});

it('uses the standard editor workflow for documents, including editing and download', async () => {
  render(<PitchWorkbench userId="local-editor" />);
  fireEvent.click(await screen.findByRole('button', { name: '新建演示' }));
  fireEvent.change(await screen.findByRole('textbox', { name: '演示需求' }), { target: { value: source } });
  await generateFromBlueprint();
  const title = await screen.findByRole('textbox', { name: '方案标题' });
  fireEvent.change(title, { target: { value: '个人校招安排' } });
  expect(title).toHaveValue('个人校招安排');
  fireEvent.click(screen.getByText('一键导出'));
  expect(screen.getByRole('button', { name: 'PPTX' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'PDF' })).toBeVisible();
  expect(api.mock.calls.map(([path]) => path)).toEqual(['plan', ...Array(screen.getAllByRole('button',{name:/^第 \d+ 页 /}).length).fill('generate-slide')]);
});
