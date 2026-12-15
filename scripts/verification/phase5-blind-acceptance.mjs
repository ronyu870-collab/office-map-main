import { execFileSync } from 'node:child_process';
import { createJiti } from 'jiti';
import { resolve } from 'node:path';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { randomUUID, randomInt } from 'node:crypto';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import JSZip from 'jszip';
import { Document, Packer, Paragraph } from 'docx';
import { launch } from 'puppeteer-core';
import { build } from 'vite';
import ExcelJS from 'exceljs';
import { inspectDeck, xmlDoc, jargon, leak, emptyCopy, office } from './phase5-artifact-audit.mjs';

globalThis.fetch = async () => {
  throw Error('Local fixtures only');
};
const executablePath = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
process.env.CHROME_EXECUTABLE_PATH = executablePath;
process.env.WYSIWYG_PDF_ADAPTER = 'local_chrome';
const dir = '/tmp/colliers-overhaul-state/phase5-evidence';
mkdirSync(dir, { recursive: true });
const save = (file, data) => writeFileSync(dir + '/' + file + '.json', JSON.stringify(data, null, 2));
// Route boundary only. The application handles the request schema, page generation and chained source receipts.
process.env.SUPABASE_SECRET_KEY = randomUUID();
const boundary = dir + '/isolated-pitch-http.cjs';
writeFileSync(
  boundary,
  `module.exports = {
  withPitchRequest: handler => handler,
  pitchWriting: () => undefined, pitchBriefWriting:()=>undefined, pitchEvidenceDirection:()=>undefined,
  pitchRefineWriting:()=>globalThis.fixtureWriter, pitchVisualWriting:()=>undefined,
  pitchRefineCoordinating:()=>undefined, pitchRefineEvidenceSelection:()=>undefined,
  pitchOutlineEditing:()=>globalThis.outlineProposal,
  pitchJson: (body, status=200) => Response.json(body,{status}),
};`,
);
const printProxy = dir + '/local-print.cjs';
writeFileSync(printProxy, 'module.exports = { wysiwygPdf: (...args) => globalThis.printAudit(...args) }');
const load = createJiti(import.meta.url, {
  fsCache: false,
  alias: {
    '@/src/lib/pitch-v2/http': boundary,
    '@/src/lib/pdf/wysiwygPdf': printProxy,
    '@': resolve('.'),
    'server-only': resolve('node_modules/next/dist/compiled/server-only/empty.js'),
  },
});
const printer = load(resolve('src/lib/pdf/wysiwygPdf.ts'));
assert.equal(await printer.findChrome(), executablePath);
let currentFile;
const printJobs = [];
globalThis.printAudit = async (html, options) => {
  const bytes = await printer.wysiwygPdf(html, options);
  printJobs.push({ name: currentFile, html });
  return bytes;
};
const lib = (name) => load(resolve('src/lib/pitch-v2/' + name + '.ts'));

const route = (name) => load(resolve('src/app/api/intelligence/pitch/v2/' + name + '/route.ts')).POST;
const { plannedSlideRequest, runPerSlide } = lib('per-slide-runner');

const { DAYS_PER_RENT_MONTH } = lib('cost-model');
const { planRequestSchema } = lib('outline-types');
const snapshot = JSON.parse(readFileSync(process.env.PITCH_BUILDING_SNAPSHOT ?? '../tmp/2026Q3_最新源数据.json'));
const { pack } = JSON.parse(readFileSync('private/quarterly-research/source/2026Q3/季度内容包/q3.json'));
const buildings = ['中信大厦', '环球金融中心', '世纪财富中心西塔'].map((name) => {
  const { id, grade, submarket } = snapshot.buildings.find((row) => row.name === name);
  const row = snapshot.submissions.find(
    (row) => row.building_id === id && +row.record_year === 2026 && +row.record_quarter === 3,
  );
  assert(row && row.asking_rent && row.management_fee);
  return {
    id,
    name,
    grade,
    submarket,
    quarterLabel: '2026-Q3',
    effectiveRent: row.net_effective_rent,
    managementFee: row.management_fee,
    rentPerSqmDay: row.asking_rent / DAYS_PER_RENT_MONTH,
    totalArea: row.total_area,
    vacantArea: row.vacant_area,
    vacancyRate: row.vacancy_rate / 100,
  };
});

const series = ['全市', 'CBD', '金融街', '中关村'].flatMap((name) => {
  const rows = [...pack.prior_disclosed, ...pack.metrics]
    .filter((row) => row.area === name)
    .sort((a, b) => a.period.localeCompare(b.period));
  return ['rent', 'vacancy'].map((metric) => ({
    name,
    metric,
    categories: rows.map((row) => row.period.replace('Q', '-Q')),
    values: rows.map((row) => parseFloat(row[metric]) / (metric === 'rent' ? 1 : 100)),
  }));
});
const ports = {
  readBuildingPhotos: async () => [],
  searchBuildings: async (query) =>
    buildings.filter(
      (row) =>
        (!query.buildingIds || query.buildingIds.includes(row.id)) &&
        (!query.keyword || row.name.includes(query.keyword)),
    ),
  getMarketTrends: async (targets) => {
    const rows = series.filter((item) =>
      (targets.length ? targets : ['北京']).some(
        (target) => target === item.name || (item.name === '全市' && target === '北京'),
      ),
    );
    return {
      quarterLabel: '2026-Q3',
      series: rows,
      headlineMetrics: rows.map((row) => ({
        label: row.name + (row.metric === 'rent' ? '净有效租金' : '空置率'),
        value:
          row.metric === 'rent' ? row.values.at(-1) + ' 元/㎡/月' : Number((row.values.at(-1) * 100).toFixed(2)) + '%',
        detail: '2026-Q3',
      })),
      sourceNote: '高力国际北京甲级写字楼季度研究',
    };
  },
  searchBrochureHighlights: async () => [],
  readTopic: async () => undefined,
  readAiReference: async () => undefined,
};
async function post(name, body) {
  const response = await route(name)({
    request: new Request('http://localhost/api/intelligence/pitch/v2/' + name, {
      method: 'POST',
      body: body instanceof FormData ? body : JSON.stringify(body),
    }),
    ports: () => ports,
    actor: { actorId: 'verification' },
    client: { rpc: () => ({ abortSignal: async () => ({ error: null }) }) },
  });
  const result = await response.json();
  assert.equal(response.status, 200, name + JSON.stringify(result).slice(0, 260));
  return result;
}

const seed = Number(process.env.BLIND_SEED ?? randomInt(1, 2 ** 31));
assert(Number.isSafeInteger(seed));
let state = seed;
function shuffle(items) {
  const result = items.slice();
  for (let i = result.length - 1; i; i--) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    const j = state % (i + 1);
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}
const report = {
  seed,
  passed: false,
  quarter: pack.source_version,
  scope:
    '本地角色模拟。楼宇快照与季度包为正式本地来源，HR、聊天与敏感哨兵为测试输入。登录、模型和数据库隔离，使用固定精修回包与本地预约回执。',
  files: {},
  veto: {},
  findings: [],
};
const record = () => save('blind-test-summary', report);
record();
const common = { authoring: 'guided', language: 'zh', commercialSources: true, themeId: 'colliers-official' };
async function generate(name, input) {
  const plan = await post('plan', planRequestSchema.parse(input));
  const deck = await runPerSlide({
    plan,
    signal: new AbortController().signal,
    generate: (raw) => post('generate-slide', plannedSlideRequest.parse(raw)),
    checkpoint: async (partial, i) => assert.equal(partial.slides.length, i + 1),
  });
  // Persist only the verification fixtures, without server-side source receipts.
  save(name + '-source', { input, slides: deck.slides });
  console.log(
    name,
    deck.slides.map((s) => s.id + ' ' + s.title),
  );
  assert(!deck.slides.some((s) => s.generationStatus === 'failed'));
  return deck;
}
const messages = shuffle([
  '[微信] 余顾问 10:45\n北京 CBD 办公选址，对比中信大厦、环球金融中心和世纪财富中心西塔。',
  '客户：预算每月 100 万元 / 约 2,000 平方米。',
  '……租期 36 个月，想看全租期成本和谈判策略。',
]);
const site = {
  ...common,
  scenario: 'site-selection',
  prompt: messages.join('\n\n'),
  pageCount: 10,
  pinnedBuildingIds: buildings.map((b) => b.id),
};
const interview = await post('interview', site);
console.log(interview.questions.map((q) => q.id));
assert(interview.questions.some((q) => q.id === 'move-date'));
const reply = await post('interview', {
  ...site,
  round: 2,
  askedQuestionIds: interview.questions.map((q) => q.id),
  answers: [{ questionId: 'move-date', text: '2027 年 3 月 31 日前交付' }],
});
assert(!reply.missing.includes('move-date'));
assert.match(JSON.stringify(reply.planInput), /2027/);
report.broker = { messages, questions: interview.questions, answer: reply.planInput.intake.answers };
const original = await generate('broker-site-selection', reply.planInput);
globalThis.fixtureWriter = async () => ({ 'insights.0.body': '先取得书面报价。租金为 99999 元。再核对免租条件。' });
const { deck: broker } = await post('refine', {
  deck: original,
  scope: 'slide',
  activeSlideId: 'summary',
  instruction: '精修本页的谈判建议',
});
const refined = broker.slides.find((s) => s.id === 'summary').insights[0].body;
assert.match(refined, /先取得书面报价/);
assert(!refined.includes('99999'));
assert.deepEqual(
  broker.slides.filter((s) => s.id !== 'summary'),
  original.slides.filter((s) => s.id !== 'summary'),
);
report.broker.refined = refined;
assert.equal(pack.source_version, '2026Q3');
const execPrompt = shuffle([
  'For a multinational CFO selecting a Beijing Grade A office in 2026Q3, explain quarterly net effective rent and vacancy changes citywide and selected submarkets including CBD, Financial Street and Zhongguancun.',
  'Advise a multinational CFO on Beijing Grade A office selection. Compare 2026Q3 effective rent and vacancy changes citywide and selected submarkets: CBD, Financial Street and Zhongguancun.',
])[0];
const exec = await generate('exec-market-brief', {
  ...common,
  language: 'en',
  scenario: 'quarterly-brief',
  themeId: 'pine-editorial',
  prompt: execPrompt,
});
const chapters = [
  ['组织规模', '年末在岗 1280 人，全年净增 86 人。'],
  ['研发团队', '研发团队共 620 人。'],
  ['产品团队', '产品团队共 214 人。'],
  ['职能支持', '职能支持部门有 108 人。'],
  ['团队协作', '跨组轮岗 39 人。'],
  ['人才梯队', '内部晋升 67 人。'],
  ['院校合作', '合作院校 32 所。'],
  ['校园宣讲', '举办校园宣讲 47 场。'],
  ['实习体验', '开放实习任务 58 项。'],
  ['申请人数', '收到简历 18420 份。'],
  ['简历筛选', '通过初筛 3620 人。'],
  ['在线测评', '参加测评 2710 人。'],
  ['技术面试', '通过专业面试 1350 人。'],
  ['业务终面', '进入终面 680 人。'],
  ['录用通知', '发出录用通知 420 份。'],
  ['签约结果', '签约 336 人，签约率 80%。'],
  ['报到进展', '实际报到 315 人。'],
  ['面试反馈', '反馈周期从 9 天降至 5 天。'],
  ['候选人体验', '候选人满意度为 94%。'],
  ['新人培养', '导师覆盖率达到 98%。'],
  ['试用期回顾', '试用期通过率为 96%。'],
  ['新员工课程', '开设入职课程 28 门。'],
  ['导师答疑', '完成导师答疑 116 场。'],
  ['新人实践', '完成实践项目 87 项。'],
  ['岗位认证', '获得岗位认证 259 人。'],
  ['团队分享', '举办团队分享 45 场。'],
  ['联合课程', '完成联合课程 13 门。'],
  ['校友交流', '邀请校友代表 72 人。'],
  ['专项复盘', '完成专项复盘 26 场。'],
  ['下年度计划', '计划新增合作院校 7 所。'],
];
const feedback = shuffle(['人力资源团队', '业务负责人', '校招团队']);
const word = new Document({
  sections: [
    {
      children: [
        new Paragraph('# 年度组织与校园招聘复盘'),
        ...chapters.flatMap(([title, body], i) => [
          new Paragraph({ text: '## ' + title, pageBreakBefore: i > 0 }),
          new Paragraph(body),
          new Paragraph(
            title +
              '由' +
              feedback[i % 3] +
              '统筹。' +
              [
                '根据团队反馈调整人才培养安排，优先补足关键岗位的专业能力。',
                '将学生的反馈纳入课程设计，围绕实际项目组织讨论和答疑。',
                '跟踪每位新同事的成长计划，并在季度回顾时确认后续支持。',
              ][i % 3],
          ),
        ]),
      ],
    },
  ],
});
const form = new FormData();
const hrFile = await Packer.toBuffer(word);
writeFileSync(dir + '/hr-input.docx', hrFile);
form.set(
  'input',
  JSON.stringify({
    ...common,
    commercialSources: false,
    scenario: 'general-business',
    themeId: 'warm-atelier',
    documentMode: 'faithful',
    prompt: '根据附件制作组织与校园招聘复盘，供业务负责人讨论。',
  }),
);
form.set('files', new File([hrFile], '年度组织与校园招聘复盘.docx'));
const docXml = await (await JSZip.loadAsync(hrFile)).file('word/document.xml').async('string');
assert.equal((docXml.match(/<w:pageBreakBefore(?:\s*\/>|\s+w:val="true"\s*\/>)/g) ?? []).length, 29);
const hrInput = await post('interview', form);
const hr = await generate('hr-general', hrInput.planInput);
const decks = { 'broker-site-selection': broker, 'exec-market-brief': exec, 'hr-general': hr };
for (const [name, deck] of Object.entries(decks)) {
  currentFile = name;
  writeFileSync(dir + '/' + name + '.pptx', await lib('export-pptx').exportPitchV2Pptx(deck, { edition: 'client' }));
  writeFileSync(dir + '/' + name + '.pdf', await lib('export-pdf').exportPitchV2Pdf(deck, { edition: 'client' }));
}

const { commercialExcel } = load(resolve('src/features/colliers-ai/server/commercialExcel.ts'));
const { briefPdf } = load(resolve('src/features/colliers-ai/server/briefPdfHtml.ts'));
const filename = (name) => dir + '/' + name;
function result(columns, rows) {
  return {
    operation: 'compare',
    parameters: { period: { year: 2026, quarter: 3 } },
    limitations: [],
    table: {
      id: 'comparison',
      columns: columns.map(([key, label, unit]) => ({ key, label, unit })),
      rows: rows.map((row, i) => ({
        entityId: String(i),
        cells: Object.fromEntries(
          columns.map(([key], j) => {
            const value = row[j];
            return [
              key,
              {
                sourceIds: [],
                ...(value === null
                  ? { kind: 'unknown', state: 'missing', reason: 'missing' }
                  : typeof value === 'number'
                    ? { kind: 'number', value: { numeric: value } }
                    : { kind: 'text', value }),
              },
            ];
          }),
        ),
      })),
    },
  };
}
const propertyRows = buildings.map((b, i) => [
  b.name,
  b.effectiveRent,
  b.vacancyRate,
  987654 + i,
  '保密样本甲',
  [0, null, 2][i],
]);
const data = result(
  [
    ['name', '楼宇'],
    ['rent', '净有效租金', 'CNY/m2/month'],
    ['vacancy', '空置率', 'ratio'],
    ['privatePrice', '内部底价', 'CNY'],
    ['list', '受限租户明细'],
    ['free', '假设免租期', 'month'],
  ],
  propertyRows,
);
data.limitations = ['目标面积 2,000 ㎡，租期 36 个月。免租期仅作情景测算。', '内部备注 严禁外传甲'];
const marketNames = { 全市: 'Citywide', CBD: 'CBD', 金融街: 'Financial Street', 中关村: 'Zhongguancun' };
const marketRows = pack.metrics
  .filter((r) => Object.hasOwn(marketNames, r.area))
  .map((r) => [marketNames[r.area], +r.rent, parseFloat(r.vacancy) / 100]);
const english = result(
  [
    ['name', 'Market'],
    ['rent', 'Net effective rent', 'CNY/m2/month'],
    ['vacancy', 'Vacancy', 'ratio'],
  ],
  marketRows,
);
for (const edition of ['client', 'internal']) {
  const name = 'broker-ai-' + edition;
  currentFile = name;
  writeFileSync(filename(name + '.xlsx'), await commercialExcel(data, edition, '北京 CBD 选址对比'));
  writeFileSync(
    filename(name + '.pdf'),
    await briefPdf(
      data,
      '北京 CBD 办公选址对比',
      '世纪财富中心西塔的全租期成本最低，建议优先看房。\n## 下一步\n请业主书面确认能否在 2027 年 3 月 31 日前交付。\n## 内部备注\n严禁外传甲',
      undefined,
      edition,
    ),
  );
}
currentFile = 'exec-en-brief';
writeFileSync(
  filename('exec-en-brief.pdf'),
  await briefPdf(
    english,
    'Beijing Grade A offices | CFO briefing',
    'Citywide effective rent fell from RMB 208.2 to RMB 199.66 per m² per month. Vacancy rose from 17.5% to 19.8%. The CBD saw a larger increase in vacancy than the city overall.\n## Next steps\nSeek competing offers in the CBD. Compare incentives and fit-out costs before signing a lease.',
  ),
);

const audits = {};
const lines = ['copy', 'customer', 'figures', 'geometry', 'emptyOrOffTopic'];
for (const key of lines) report.veto[key] = 0;
function check(key, ok, where, detail) {
  if (ok) return;
  report.veto[key]++;
  report.findings.push({ key, where, detail });
  record();
}
const compact = (text) => text.replace(/[\s,\u00ad]/g, '');
function copyCheck(name, text, xml = '') {
  const client = !name.includes('internal');
  check('copy', !jargon.test(text), name, text.match(jargon)?.[0]);
  check(
    'emptyOrOffTopic',
    !emptyCopy.test(text) && !emptyCopy.test(xml),
    name,
    (text + '\n' + xml).match(emptyCopy)?.[0],
  );
  if (client) check('customer', !leak.test(text + '\n' + xml), name, (text + '\n' + xml).match(leak)?.[0]);
  else
    check(
      'customer',
      /987,?654/.test(text) && text.includes('保密样本甲') && text.includes('严禁外传甲'),
      name,
      'missing private controls',
    );
  if (name.startsWith('exec'))
    check('copy', !/[\p{Script=Han}]/u.test(text), name, text.match(/.{0,10}\p{Script=Han}.{0,10}/u)?.[0]);
  if (name.startsWith('hr')) check('emptyOrOffTopic', !office.test(text), name, text.match(office)?.[0]);
}

function compareFacts(name, text) {
  const normalized = compact(text);
  const must = (values) => {
    for (const value of values) check('figures', normalized.includes(compact(value)), name, value);
  };
  if (name.startsWith('hr')) must(chapters.flat());
  if (name.startsWith('broker')) {
    must(['2026Q3'.replace('6Q', name.includes('site') ? '6-Q' : '6Q'), '36个月', '2,000㎡', '元/㎡/月']);
    for (const row of propertyRows) must([row[0], String(row[1]), Number((row[2] * 100).toFixed(2)) + '%']);
    if (name.includes('site')) must(['先取得书面报价', '再核对免租条件']);
  }
  if (name.startsWith('exec')) {
    must(name.includes('market') ? ['2026-Q3', '2026-Q2', 'RMB/m²/mo'] : ['2026Q3', 'CNY/m²/month']);
    for (const [area, rent, vacancy] of marketRows)
      must([area, String(rent), Number((vacancy * 100).toFixed(2)) + '%']);
  }
}
for (const [name, deck] of Object.entries(decks)) {
  const audit = (audits[name] = await inspectDeck(readFileSync(filename(name + '.pptx'))));
  const { pages, fonts, issues, text, xml, charts } = audit;
  const count = name.startsWith('broker') ? 10 : deck.slides.length;
  if (name.startsWith('broker')) {
    const costs = charts[0][0];
    for (const b of buildings) {
      const total = ((b.rentPerSqmDay * DAYS_PER_RENT_MONTH + b.managementFee) * 2000 * 36) / 10000;
      check(
        'figures',
        Math.abs(costs.values[costs.categories.indexOf(b.name)] - total) < 1e-6,
        name + ' lease cost',
        b.name,
      );
    }
  }
  assert.equal(pages.length, count);
  check('geometry', !issues.length, name, issues);
  copyCheck(name + '.pptx', text + '\n' + JSON.stringify(charts), xml);
  compareFacts(name + '.pptx', text + ' ' + JSON.stringify(charts));
  report.files[name + '.pptx'] = { pages: pages.length, fonts, shapes: pages.flatMap((p) => p.boxes).length, issues };
}
const seriesValues = (metric, cross) =>
  series
    .filter((s) => s.metric === metric)
    .map((s) => ({
      name: marketNames[s.name],
      categories: s.categories,
      values: s.values.map((n) => Number((n * (metric === 'rent' ? 1 : 100)).toPrecision(15))),
    }))
    .reduce(
      (list, row) =>
        cross
          ? [
              {
                name: '2026-Q3',
                categories: [...(list[0]?.categories ?? []), row.name],
                values: [...(list[0]?.values ?? []), row.values.at(-1)],
              },
            ]
          : [...list, row],
      [],
    );
const official = ['rent', 'vacancy', 'rent', 'vacancy'].map((metric, i) => seriesValues(metric, i >= 2));
check(
  'figures',
  JSON.stringify(official) === JSON.stringify(audits['exec-market-brief'].charts),
  'exec charts',
  audits['exec-market-brief'].charts,
);
report.executive = {
  prompt: execPrompt,
  source: pack.source_version,
  expected: official,
  points: official.flat().flatMap((r) => r.values).length,
};
report.hr = {
  sourcePages: chapters.length,
  coreFacts: chapters.flatMap(([, s]) => s.match(/\d+\s*(?:人|天|场|所|项|份|门|%)/g) ?? []),
};
record();
const excelAudit = {};
for (const edition of ['client', 'internal']) {
  const name = 'broker-ai-' + edition + '.xlsx';
  const bytes = readFileSync(filename(name));
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(bytes);
  const zip = await JSZip.loadAsync(bytes);
  const xml = (await Promise.all(zip.file(/\.xml$/).map((f) => f.async('string')))).join('\n');
  const cells = [],
    formulas = [];
  const sheet = book.getWorksheet('数据');
  const col = edition === 'client' ? 'D' : 'F';
  assert.equal(sheet.getCell(col + '3').value, 0);
  assert.equal(sheet.getCell(col + '4').value, null);
  assert.equal(sheet.getCell(col + '5').value, 2);
  const columns = edition === 'client' ? [0, 1, 2, 5] : [0, 1, 2, 3, 4, 5];
  for (const [i, row] of propertyRows.entries())
    for (const [k, j] of columns.entries()) assert.equal(sheet.getCell(i + 3, k + 1).value, row[j]);
  for (const [i, ws] of book.worksheets.entries()) {
    const raw = xmlDoc(await zip.file('xl/worksheets/sheet' + (i + 1) + '.xml').async('string'));
    let seen = 0;
    ws.eachRow((row) =>
      row.eachCell((cell) => {
        cells.push(
          typeof cell.value === 'number' && cell.numFmt.includes('%')
            ? Number((cell.value * 100).toFixed(2)) + '%'
            : cell.text,
        );
        if (!cell.formula) return;
        seen++;
        const c = raw.querySelector('c[r="' + cell.address + '"]');
        assert.equal(c.querySelector('f').textContent, cell.formula);
        const v = c.querySelector('v')?.textContent;
        assert(v && Number.isFinite(+v) && +v === cell.result);
        const label = ws.getCell('A' + cell.row).text;
        const idx = sheet.getRow(2).values.indexOf(label);
        assert(idx > 0);
        const numbers = propertyRows.map((r) => r[columns[idx - 1]]).filter((n) => typeof n === 'number');
        const expected = cell.col === 2 ? numbers.length : numbers.reduce((s, n) => s + n, 0) / numbers.length;
        assert(Math.abs(expected - Number(v)) < 1e-8);
        assert.match(cell.formula, /^IFERROR\(/);
        if (cell.col === 3) assert(cell.formula.includes('(B' + cell.row + ')<>0'));
        formulas.push({ sheet: ws.name, address: cell.address, formula: cell.formula, cached: +v, expected });
      }),
    );
    assert.equal(seen, raw.querySelectorAll('f').length);
    if (i === 0) assert(!raw.querySelector('c[r="' + col + '4"] v, c[r="' + col + '4"] f, c[r="' + col + '4"] is'));
  }
  assert(formulas.length >= 6);
  assert.doesNotMatch(xml, /#DIV\/0!|#VALUE!|#NAME\?|_xlfn\.|t="e"/i);
  copyCheck(name, cells.join('\n'), xml);
  compareFacts(name, cells.join('\n'));
  excelAudit[name] = { formulas, blank: col + '4', zero: col + '3', sheets: book.worksheets.length };
  report.files[name] = { formulas: formulas.length };
}
save('excel-audit', excelAudit);
record();
console.log(
  'jobs',
  printJobs.map((j) => j.name),
);
const printTables = {};
assert.equal(new Set(printJobs.map((j) => j.name)).size, 6);
const chrome = await launch({ executablePath, headless: true, pipe: true, args: ['--disable-background-networking'] });
try {
  report.chrome = await chrome.version();
  const page = await chrome.newPage();
  await page.emulateMediaType('print');
  await page.setJavaScriptEnabled(false);
  for (const { name, html } of printJobs) {
    const slide = !!decks[name];
    await page.setViewport({ width: slide ? 1280 : 680, height: slide ? 720 : 1010 });
    await page.setContent(html);
    const tables = await page.evaluate(() =>
      [...(document.querySelectorAll('article').length ? document.querySelectorAll('article') : [document.body])].map(
        (page) => [...page.querySelectorAll('tr')].map((row) => [...row.cells].map((c) => c.innerText)),
      ),
    );
    (printTables[name] ??= []).push(...tables);
    const graphics = await page.evaluate(() =>
      [...document.querySelectorAll('article')].map((article) =>
        [...article.querySelectorAll('.plot')].map((plot) => plot.textContent),
      ),
    );
    if (name === 'broker-site-selection')
      for (const chart of graphics.flat().filter((t) => t.includes('中信大厦'))) {
        for (const b of buildings) check('figures', compact(chart).includes(b.name), name + ' chart labels', b.name);
      }
    const bad = await page.evaluate(() => {
      const result = [];
      for (const el of document.querySelectorAll('.copy,.mark,th,td,h1,p,footer,section,figure')) {
        if (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1)
          result.push([
            el.tagName,
            el.textContent.slice(0, 80),
            el.scrollWidth - el.clientWidth,
            el.scrollHeight - el.clientHeight,
          ]);
      }
      for (const img of document.images)
        if (!img.complete || !img.naturalWidth || !img.naturalHeight) result.push('image');
      return result;
    });
    check('geometry', bad.length === 0, name + ' print DOM', bad);
  }
  await verifyReader(chrome);
} finally {
  await chrome.close();
}
async function verifyReader(browser) {
  const { approvedReading } = load(resolve('src/lib/pitch-shared/workspace/client-share-source.ts'));
  const { renderScenePng } = load(resolve('src/lib/pitch/render/svg.ts'));
  const { DEFAULT_THEME } = load(resolve('src/lib/pitch/design/theme.ts'));
  const { slideSceneSchema } = load(resolve('src/lib/pitch/contracts/scene.ts'));
  const { sanitizeForClientEdition } = load(resolve('src/lib/shared-intelligence/delivery/index.ts'));
  const table = sanitizeForClientEdition({
    columns: ['楼宇', '净有效租金（元/㎡/月）', '空置率', '内部底价', '受限租户明细'],
    rows: propertyRows.map(([name, rent, vacancy, price, tenant]) => [
      name,
      String(rent),
      Number((vacancy * 100).toFixed(2)) + '%',
      String(price),
      tenant,
    ]),
    internalNotes: '机密口播',
  });
  copyCheck('client-share data', JSON.stringify(table));
  const shareId = randomUUID();
  const title = '首轮看房优先比较交付时间';
  const scene = slideSceneSchema.parse({
    protocol: 'colliers-pitch/1',
    layoutId: 'data-table',
    layoutVersion: 1,
    themeId: DEFAULT_THEME.id,
    themeVersion: DEFAULT_THEME.version,
    width: 13.333333,
    height: 7.5,
    elements: [
      { kind: 'text', role: 'title', bold: true, text: title, x: 0.75, y: 0.6, w: 11.5, h: 0.85 },
      {
        kind: 'text',
        role: 'body',
        bold: false,
        text: '建议先看世纪财富中心西塔，再核对各项目的连续可租面积和交付日期。',
        x: 0.75,
        y: 1.6,
        w: 11.5,
        h: 0.85,
      },
      {
        kind: 'table',
        ...table,
        columnWidths: [3.5, 4, 4],
        rowHeights: [0.72, 0.72, 0.72, 0.72],
        x: 0.75,
        y: 2.7,
        w: 11.5,
        h: 2.88,
      },
    ],
  });

  const src =
    'data:image/webp;base64,' +
    (
      await sharp(await renderScenePng(scene, DEFAULT_THEME, []))
        .webp()
        .toBuffer()
    ).toString('base64');
  const pageModel = {
    id: 'one',
    title,
    palette: { canvas: '#f7f8f5', ink: '#1b383f', accent: '#256076', line: '#dce6e7', soft: '#eef4f5' },
    marks: [{ kind: 'image', box: { x: 0, y: 0, w: 960, h: 540 }, media: { src, alt: title, fit: 'contain' } }],
    reading: approvedReading(scene, title, false),
    interaction: { kind: 'closing-contact' },
  };
  const deck = lib('presentation').presentationDeckSchema.parse({
    format: 'pitch-v2-presentation/1',
    title: '北京办公室选址 · 看房清单',
    tourBuildings: buildings.map((b) => b.name),
    slides: [{ ...pageModel, id: 'intro', interaction: undefined }, pageModel],
  });
  const entry = 'virtual:reader';
  const bundle = await build({
    configFile: false,
    envDir: false,
    logLevel: 'error',
    resolve: { alias: { '@': process.cwd() } },
    build: { write: false, minify: false, rollupOptions: { input: entry } },
    plugins: [
      {
        name: 'reader',
        resolveId(id) {
          if (id === entry) return '\0' + id;
        },
        load(id) {
          if (id === '\0' + entry)
            return [
              'import {createRoot} from "react-dom/client"; import {createElement} from "react";',
              'import {PitchPresentation,PitchShareMessage} from "@/src/components/pitch-v2/PitchPresentation";',
              'const status=location.hash.slice(1);',
              'createRoot(document.querySelector("main")).render(status ? createElement(PitchShareMessage,{status}):createElement(PitchPresentation,' +
                JSON.stringify({
                  mode: 'client',
                  deck,
                  expiresAt: new Date(Date.now() + 3600000).toISOString(),
                  shareId,
                  allowTourBooking: true,
                  allowPdf: true,
                }) +
                '));',
            ].join('\n');
        },
      },
    ],
  });
  if (!('output' in bundle)) throw Error('Unexpected browser bundle');
  const chunks = bundle.output;

  const submissions = [],
    errors = [],
    captures = [];
  const selectedBuilding = shuffle(buildings)[0].name;
  const endpoint = load(resolve('src/app/api/intelligence/pitch/shared/[shareId]/tour-request/route.ts')).POST;
  const { accessShare } = load(resolve('src/lib/pitch-shared/workspace/share-access.ts'));
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://fixture.invalid';
  let status = 'ready';
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    assert.equal(url.origin, process.env.NEXT_PUBLIC_SUPABASE_URL);
    const params = JSON.parse(init.body);
    assert.equal(params.p_share, shareId);
    if (url.pathname.endsWith('/pitch_workspace_v2_share_read'))
      return Response.json({
        status,
        edition: 'client',
        deck,
        expiresAt: new Date(Date.now() + 3600000).toISOString(),
      });
    assert(url.pathname.endsWith('/pitch_v2_tour_request'));
    submissions.push(params);
    return Response.json(null);
  };
  const page = await browser.newPage();
  const defaultAgent = await browser.userAgent();
  page.setDefaultTimeout(7500);
  page.on('pageerror', (err) => errors.push(String(err)));
  await page.setRequestInterception(true);
  page.on('request', async (req) => {
    const path = new URL(req.url()).pathname;
    if (path === '/') {
      const css = chunks
        .filter((c) => c.fileName.endsWith('.css'))
        .map((c) => '<link rel="stylesheet" href="/' + c.fileName + '">')
        .join('');
      const js = chunks.find((c) => c.type === 'chunk' && c.isEntry);
      await req.respond({
        contentType: 'text/html;charset=utf-8',
        body:
          '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>*{box-sizing:border-box}body{margin:0}</style>' +
          css +
          '<main></main><script type="module" src="/' +
          js.fileName +
          '"></script>',
      });
    } else if (path === '/api/intelligence/pitch/shared/' + shareId + '/tour-request') {
      const response = await endpoint(
        new Request(req.url(), { method: req.method(), headers: req.headers(), body: req.postData() }),
        { params: Promise.resolve({ shareId }) },
      );
      if (response.status !== 204) errors.push('tour status ' + response.status);
      await req.respond({ status: response.status });
    } else if (path.endsWith('/telemetry')) await req.respond({ status: 204 });
    else if (req.url().startsWith('data:')) await req.continue();
    else {
      const chunk = chunks.find((c) => '/' + c.fileName === path);
      if (!chunk) {
        await req.abort();
        return;
      }
      await req.respond({
        contentType: chunk.type === 'chunk' ? 'text/javascript' : 'text/css',
        body: chunk.type === 'chunk' ? chunk.code : chunk.source,
      });
    }
  });
  for (const width of [1440, 390, 1920, 2560]) {
    const mobile = width === 390;
    const capture = async (state) => {
      const result = await page.evaluate(async () => {
        await document.fonts.ready;
        await Promise.all([...document.images].map((img) => img.decode()));
        const visible = [...document.body.querySelectorAll('*')].filter((el) => {
          const box = el.getBoundingClientRect();
          return box.width > 0 && box.height > 0 && getComputedStyle(el).visibility !== 'hidden';
        });
        const printed = visible.filter(
          (el) =>
            [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) || el.matches('input,select'),
        );
        const overflow = visible
          .filter((el) => {
            const r = el.getBoundingClientRect();
            return (
              r.right > innerWidth + 1 ||
              r.left < -1 ||
              (el.scrollWidth > el.clientWidth + 1 &&
                el.clientWidth > 0 &&
                el.matches('dt,dd,h1,h2,p,button,summary,select'))
            );
          })
          .map((el) => el.tagName + el.textContent.slice(0, 25));
        return {
          width: document.documentElement.scrollWidth,
          content: document.body.innerText,
          minFont: Math.min(...printed.map((el) => parseFloat(getComputedStyle(el).fontSize))),
          overflow,
          image: document.querySelector('article img')?.getBoundingClientRect().width,
        };
      });
      const id = 'share-' + width + '-' + state;
      copyCheck(id, result.content);
      check('geometry', result.width === width && !result.overflow.length && result.minFont >= 12, id, result);
      captures.push({ id, ...result });
      await page.screenshot({ path: filename(id + '.png'), fullPage: true });
      return result;
    };
    await page.setUserAgent(
      mobile
        ? 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 MicroMessenger/8.0.49'
        : defaultAgent,
    );
    await page.setViewport({
      width,
      height: mobile ? 844 : Math.round(width * 0.625),
      deviceScaleFactor: width <= 1440 ? 2 : 1,
      isMobile: mobile,
      hasTouch: mobile,
    });
    status = 'ready';
    assert.equal((await accessShare(shareId)).status, 'ready');
    await page.goto('https://reader.example/');
    await page.waitForSelector('nav button:not([disabled])');
    const reading = await capture('reading');
    if (mobile) {
      assert.equal(reading.image, 0);
      for (const row of table.rows) for (const v of row) assert(reading.content.includes(v));
    } else assert(reading.image > 320);
    if (width > 1440) continue;
    await page.evaluate(() =>
      [...document.querySelectorAll('nav button')].find((el) => el.textContent === '预约看房').click(),
    );
    await page.waitForSelector('details[open] input', { visible: true });
    await page.evaluate(
      (name) =>
        [...document.querySelectorAll('label')]
          .find((el) => el.textContent.trim() === name)
          .querySelector('input')
          .click(),
      selectedBuilding,
    );
    await page.select('select', 'flexible');
    await page.type('[name=name]', 'Chen');
    await page.type('[name=company]', 'Sample Co');
    await page.type('[name=contact]', 'chen-wechat');
    await capture('form');
    await page.click('button[type=submit]');
    await page
      .waitForFunction(() => document.body.innerText.includes('已收到您的看房预约'))
      .catch((err) => {
        throw Error(err + ' ' + errors.join());
      });
    await capture('receipt');
    for (const [state, label] of [
      ['expired', '已过期'],
      ['revoked', '已撤销'],
    ]) {
      status = state;
      const access = await accessShare(shareId);
      assert.equal(access.status, status);
      await page.goto('https://reader.example/?state=' + state + '#' + access.status);
      await page.waitForSelector('h1');
      const message = await capture(state);
      assert(message.content.includes(label) && message.content.includes('联系项目顾问'));
      assert.equal(await page.$('article,form'), null);
    }
  }
  assert.deepEqual(errors, []);
  assert.equal(submissions.length, 2);
  for (const row of submissions) {
    assert.deepEqual(row.p_buildings, [selectedBuilding]);
    assert.deepEqual(
      [row.p_name, row.p_company, row.p_contact, row.p_slot],
      ['Chen', 'Sample Co', 'chen-wechat', 'flexible'],
    );
  }
  report.reader = { captures, selectedBuilding, submissions: submissions.length };
  record();
}

const briefs = ['broker-ai-client', 'broker-ai-internal', 'exec-en-brief'];
const groups = ['broker-site-selection', 'hr-general', 'exec-market-brief'];
const raster = {};
const runPdf = (binary, args) =>
  execFileSync('/opt/homebrew/bin/' + binary, args, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
for (const name of [...briefs, ...groups]) {
  const pdf = filename(name + '.pdf');
  const count = Number(/^Pages:\s+(\d+)/m.exec(runPdf('pdfinfo', [pdf]))?.[1]);
  assert.equal(count, decks[name]?.slides.length ?? 1, name);
  assert.equal(printTables[name].length, count);
  const text = runPdf('pdftotext', ['-layout', '-enc', 'UTF-8', pdf, '-']);
  writeFileSync(filename(name + '.txt'), text);
  const pages = text.split('\f');
  if (!pages.at(-1).trim()) pages.pop();
  assert.equal(pages.length, count);
  copyCheck(name + '.pdf', text);
  // Layout mode interleaves adjacent headers when a unit wraps. Check cell order in the PDF content stream.
  const raw = runPdf('pdftotext', ['-raw', '-enc', 'UTF-8', pdf, '-']).split('\f');
  compareFacts(name + '.pdf', raw.join('\n'));
  const prefix = filename(name + '-page');
  runPdf('pdftoppm', ['-png', '-r', '150', pdf, prefix]);
  raster[name] = [];
  const observations = [];
  for (const [i, page] of pages.entries()) {
    const png = prefix + '-' + String(i + 1).padStart(String(count).length, '0') + '.png';
    const image = sharp(png);
    const { width, height } = await image.metadata();
    assert(width >= 1200 && height >= 1100);
    const stats = await image.greyscale().stats();
    check(
      'emptyOrOffTopic',
      stats.channels[0].stdev > 1 && page.trim().length > 0 && !/[\uFFFD\u0000\u25a1]/u.test(page),
      name + ' page ' + (i + 1),
      page,
    );
    const rows = printTables[name][i];
    for (const row of rows)
      for (const cell of row) {
        check('figures', compact(raw[i]).includes(compact(cell)), name + ' table / ' + (i + 1), cell);
      }
    const chart = decks[name]?.slides[i].chart;
    if (chart)
      for (const category of chart.categories)
        check('figures', compact(raw[i]).includes(compact(category)), name + ' chart / ' + (i + 1), category);
    if (decks[name])
      check(
        'emptyOrOffTopic',
        compact(page).includes(compact(decks[name].slides[i].title)),
        name + ' heading / ' + (i + 1),
        decks[name].slides[i].title,
      );
    raster[name].push(png);
    observations.push({ page: i + 1, width, height, characters: page.trim().length, tableRows: rows.length });
  }
  report.files[name + '.pdf'] = {
    pages: count,
    dpi: 150,
    printBatches: printJobs.filter((j) => j.name === name).length,
    observations,
  };
  record();
}

// One DrawingML point equals one pixel on the geometry board. Preserve the original PNGs separately.
const palette = { decoration: '#dce3e7', image: '#c88c44', graphic: '#198278', text: '#246498', group: '#9174ab' };
function geometry({ boxes }, width, height) {
  const rects = boxes
    .map(
      ({ x, y, w, h, kind }) =>
        '<rect x="' +
        x +
        '" y="' +
        y +
        '" width="' +
        w +
        '" height="' +
        h +
        '" stroke="' +
        palette[kind] +
        '" fill="' +
        palette[kind] +
        '" fill-opacity=".16"/>',
    )
    .join('');
  return Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" width="' +
      width +
      '" height="' +
      height +
      '"><rect width="100%" height="100%" fill="white"/>' +
      '<rect x="10%" y="10%" width="80%" height="80%" fill="none" stroke="#a8524b" stroke-dasharray="7 5"/>' +
      rects +
      '</svg>',
  );
}
function label(value, width, large = false) {
  return Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" width="' +
      width +
      '" height="56"><text x="0" y="37" font-family="Arial" font-weight="' +
      (large ? 700 : 400) +
      '" font-size="' +
      (large ? 30 : 22) +
      '" fill="' +
      (large ? '#16374a' : '#335669') +
      '">' +
      value +
      '</text></svg>',
  );
}
async function board(name, sections, cols, tileWidth) {
  const gap = 28,
    width = cols * tileWidth + (cols + 1) * gap;
  const layers = [];
  let y = gap;
  for (const { heading, items } of sections) {
    layers.push({ input: label(heading, width - 2 * gap, true), left: gap, top: y });
    y += 64;
    for (let j = 0; j < items.length; j += cols) {
      let height = 0;
      for (const [i, { title, src }] of items.slice(j, j + cols).entries()) {
        const left = gap + (gap + tileWidth) * i;
        const { data, info } = await sharp(src)
          .resize({ width: tileWidth })
          .png()
          .toBuffer({ resolveWithObject: true });
        layers.push({ input: label(title, tileWidth), left, top: y }, { input: data, left, top: y + 60 });
        height = Math.max(height, info.height);
      }
      y += height + gap + 60;
    }
  }
  const output = await sharp({ create: { width, height: y, channels: 3, background: '#eaf0f3' } })
    .composite(layers)
    .png()
    .toFile(filename(name + '.png'));
  report.files[name + '.png'] = { width: output.width, height: output.height };
}
const sections = groups.map((name) => {
  const { pages, fonts, issues, width, height } = audits[name];
  const count = pages.reduce((sum, p) => sum + p.boxes.length, 0);
  const heading = [
    name,
    pages.length + ' slides',
    count + ' objects',
    fonts.join(' / '),
    '10% inset',
    issues.length + ' geometry or font issues',
  ].join('    |    ');
  return { name, heading, pages, width, height };
});
await board(
  'ai-pdf-board',
  [
    {
      heading: 'Colliers AI     /     Chrome print     /     150 dpi',
      items: briefs.flatMap((name) => raster[name].map((src) => ({ title: name + '.pdf', src }))),
    },
  ],
  3,
  1200,
);
await board(
  'ppt-export-board',
  sections.map(({ name, heading }) => ({
    heading,
    items: raster[name].map((src, i) => ({ title: name + '   /   ' + (i + 1), src })),
  })),
  4,
  960,
);
await board(
  'pptx-ooxml-geometry-board',
  sections.map(({ name, heading, pages, width, height }) => ({
    heading,
    items: pages.map((p, i) => ({
      title: name + '   /   ' + (i + 1) + '     1 pt = 1 px',
      src: geometry(p, width, height),
    })),
  })),
  4,
  960,
);
const shareStates = ['reading', 'form', 'receipt', 'expired', 'revoked'];
const shareRow = (width, states) => ({
  heading: (width === 390 ? 'WeChat viewport' : 'Desktop Chrome') + '    /    ' + width + ' px',
  items: states.map((state) => ({ title: state, src: filename('share-' + width + '-' + state + '.png') })),
});
await board(
  'client-share-1440-390-board',
  [
    shareRow(1440, shareStates.slice(0, 3)),
    shareRow(390, shareStates.slice(0, 3)),
    shareRow(390, shareStates.slice(3)),
    shareRow(1440, shareStates.slice(3)),
  ],
  3,
  900,
);
report.passed = report.findings.length === 0;
record();
console.log('Veto checks', report.veto);
assert.deepEqual(report.findings, []);
