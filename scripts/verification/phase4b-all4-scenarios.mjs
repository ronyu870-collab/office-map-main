import { execFileSync } from 'node:child_process';
import { createJiti } from 'jiti';
import { resolve } from 'node:path';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { randomUUID, createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import JSZip from 'jszip';
import { JSDOM } from 'jsdom';

const dir = '/tmp/colliers-overhaul-state/phase4b-final';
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
const load = createJiti(import.meta.url, {
  fsCache: false,
  alias: {
    '@/src/lib/pitch-v2/http': boundary,
    '@': resolve('.'),
    'server-only': resolve('node_modules/next/dist/compiled/server-only/empty.js'),
  },
});
const lib = (name) => load(resolve('src/lib/pitch-v2/' + name + '.ts'));
const { readPitchBriefDocument } = lib('brief-files');
const route = (name) => load(resolve('src/app/api/intelligence/pitch/v2/' + name + '/route.ts')).POST;
const { plannedSlideRequest, runPerSlide } = lib('per-slide-runner');

const { DAYS_PER_RENT_MONTH } = lib('cost-model');
const { planRequestSchema } = lib('outline-types');
const snapshot = JSON.parse(readFileSync(process.env.PITCH_BUILDING_SNAPSHOT ?? '../tmp/2026Q3_最新源数据.json'));
const { pack } = JSON.parse(readFileSync('private/quarterly-research/source/2026Q3/季度内容包/q3.json'));
const photoPath = process.env.PITCH_CITIC_PHOTO ?? dir + '/../phase4b-evidence/citic.jpg';
const original = 'https://upload.wikimedia.org/wikipedia/commons/b/ba/China_Zun_in_2020_%28cropped%29.jpg';
if (!existsSync(photoPath)) {
  const response = await fetch(original, { signal: AbortSignal.timeout(45000) });
  assert.equal(response.status, 200, 'Provide an offline copy of the referenced image via PITCH_CITIC_PHOTO');
  writeFileSync(dir + '/citic.jpg', new Uint8Array(await response.arrayBuffer()));
}
const photo = await sharp(existsSync(photoPath) ? photoPath : dir + '/citic.jpg')
  .rotate()
  .resize({ height: 1200 })
  .webp({ quality: 82 })
  .toBuffer();
const photoSrc = 'data:image/webp;base64,' + photo.toString('base64');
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
    ...(name === '中信大厦' && { photoSrc }),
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
const report = {
  passed: false,
  model: '本机隔离模型，精修返回固定 JSON，正式模型、登录与云存储未接入',
  sources: {
    market: pack.source_version,
    building: '北京 2026Q3 本地收数快照',
    photo: original,
    sha256: createHash('sha256').update(photo).digest('hex'),
  },
  cases: [],
};
const record = () => save('all4-report', report);
const ports = {
  readBuildingPhotos: async (ids) =>
    ids.includes(buildings[0].id)
      ? [{ buildingId: buildings[0].id, buildingName: '中信大厦', caption: '北京中信大厦', dataUrl: photoSrc }]
      : [],
  searchBuildings: async (query) =>
    buildings.filter(
      (row) =>
        (!query.buildingIds || query.buildingIds.includes(row.id)) && (!query.keyword || row.name.includes(query.keyword)),
    ),
  getMarketTrends: async (targets) => {
    const rows = series.filter((item) =>
      targets.some((target) => target === item.name || (item.name === '全市' && target === '北京')),
    );
    return {
      quarterLabel: '2026-Q3',
      series: rows,
      headlineMetrics: rows.map((row) => ({
        label: row.name + (row.metric === 'rent' ? '净有效租金' : '空置率'),
        value: row.metric === 'rent' ? row.values.at(-1) + ' 元/㎡/月' : Number((row.values.at(-1) * 100).toFixed(2)) + '%',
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
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
    ports: () => ports,
    actor: { actorId: 'verification' },
  });
  const result = await response.json();
  assert.equal(response.status, 200, name + JSON.stringify(result).slice(0, 260));
  return result;
}
const common = { commercialSources: true, authoring: 'guided', language: 'zh', themeId: 'colliers-official', pageCount: 12 };
const site = {
  ...common,
  scenario: 'site-selection',
  prompt:
    '北京 CBD 办公选址提案，面积 2,000 平方米，租期 36 个月。对比中信大厦、环球金融中心和世纪财富中心西塔，分析季度租金走势、全租期成本和谈判策略。',
  pinnedBuildingIds: buildings.map((row) => row.id),
};
const landlord = {
  ...common,
  scenario: 'landlord-leasing',
  themeId: 'swiss-slate',
  prompt: '为中信大厦做单楼招商竞标，比较同商圈竞品、租金和免租策略，提供去化节奏及团队执行计划。',
  pinnedBuildingIds: [buildings[0].id],
  intake: { answers: [{ id: 'property', value: '中信大厦' }], materials: [] },
};
const market = {
  ...common,
  scenario: 'quarterly-brief',
  themeId: 'pine-editorial',
  prompt: '2026Q3 北京甲级写字楼市场季报，分析全市与重点子市场 CBD、金融街、中关村的净有效租金、空置率与商圈对比。',
};
const hrSource =
  '# 2026 年组织与校园招聘复盘\n\n## 组织与人员结构\n年末在岗 1280 人，全年净增 86 人。研发团队共 620 人，产品团队共 214 人。\n管理岗位继续优先从内部选拔。技术岗位新增需求集中在基础平台与应用研发团队。\n\n## 校园招聘进展\n合作院校 32 所，收到简历 18420 份。通过初筛 3620 人，进入终面 680 人。\n校招团队与业务部门一起设计实习任务，让候选人了解真实工作内容。\n\n## 录用与报到\n发出录用通知 420 份，签约 336 人，签约率 80%。实际报到 315 人。\n签约后由导师逐一联系新同事，提前说明入职材料和培养安排。\n\n## 招聘流程与体验\n面试反馈周期从 9 天降至 5 天。候选人满意度为 94%。\n高峰期的面试排期仍是主要瓶颈。业务部门应在宣讲前确定面试官名单和每周可用时段。\n\n## 新人培养与留任\n导师覆盖率达到 98%，试用期通过率为 96%。\n新员工在入职首月完成岗位实践，由直属主管与导师共同回顾学习情况。\n\n## 下一年度行动\n优先补齐研发和产品岗位。招聘团队每月回看各阶段转化，业务负责人按季度复核用人需求。\n延续校企实习合作，把学生反馈纳入下一轮课程设计。';
const word = new JSZip();
word.file(
  '[Content_Types].xml',
  '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
);
word.file(
  '_rels/.rels',
  '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
);
word.file(
  'word/document.xml',
  '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' +
    hrSource
      .split('\n')
      .map((line) => '<w:p><w:r><w:t>' + line + '</w:t></w:r></w:p>')
      .join('') +
    '</w:body></w:document>',
);

globalThis.DOMParser = new JSDOM().window.DOMParser;
const file = new File([await word.generateAsync({ type: 'nodebuffer' })], '2026人力复盘.docx');
const material = await readPitchBriefDocument(file);
const hr = {
  documentMode: 'faithful',
  authoring: 'guided',
  commercialSources: false,
  language: 'zh',
  themeId: 'warm-atelier',
  scenario: 'general-business',
  prompt: '根据附件制作组织与校园招聘复盘，供业务负责人讨论。',
  intake: { answers: [], materials: [{ name: file.name, text: material.text }] },
};
async function generate(name, input, edited) {
  const plan = edited ?? (await post('plan', planRequestSchema.parse(input)));
  const pages = [],
    steps = [];
  const deck = await runPerSlide({
    plan,
    signal: new AbortController().signal,
    generate: async (raw) => {
      const page = plannedSlideRequest.parse(raw);
      const result = await post('generate-slide', page);
      pages.push(result);
      return result;
    },
    checkpoint: async (partial, i) => {
      assert.equal(partial.slides.length, i + 1);
      steps.push(partial.slides.at(-1).id);
    },
  });
  const slides = deck.slides.map(({ id, kind, title, generationStatus, failureMessage, variant }) => ({
    id,
    kind,
    title,
    variant,
    generationStatus,
    failureMessage,
  }));
  const item = {
    name,
    slides,
    steps,
    failed: slides.filter((row) => row.generationStatus === 'failed').length,
    banned: JSON.stringify(deck.slides).match(/数据待核验|带看核验|形成取舍|本页未生成/g) ?? [],
  };
  report.cases.push(item);
  record();
  save(name, { request: input, plan, deck, pages });
  console.log(
    name,
    slides.map((s) => s.kind + ' ' + s.title + (s.generationStatus ? ' ' + s.failureMessage : '')),
    plan.candidates.map((row) => row.name),
  );
  return { plan, deck };
}
const first = await generate('site', site);
const owner = await generate('landlord', landlord);
const quarter = await generate('market', market);
const people = await generate('hr', hr);

const hrText = JSON.stringify(people.deck.slides);
const officeWords =
  hrText.match(/写字楼|商办|空置率|租金|CBD|带看|业主报价|商圈|楼宇|租期|物业费|甲级办公|选址|去化|免租/gi) ?? [];
const counts = hrSource.match(/\d+(?:\.\d+)?%?/g);
const missing = counts.filter((n) => !hrText.match(/\d+(?:\.\d+)?%?/g).includes(n));
report.hr = { counts, missing, officeWords };
record();
assert.deepEqual(officeWords, []);
assert.deepEqual(missing, []);
const charts = quarter.deck.slides.filter((s) => s.chart).map((s) => s.chart);
assert.equal(charts.length, 4);
let sampled = 0;
for (const chart of charts)
  for (const line of chart.series)
    for (const [i, value] of line.values.entries()) {
      const metric = chart.unit.includes('空置') ? 'vacancy' : 'rent';
      const district = chart.type === 'line' ? line.name : chart.categories[i];
      const period = chart.type === 'line' ? chart.categories[i] : line.name;
      const row = series.find((s) => s.name === district && s.metric === metric);
      assert(Math.abs(row.values[row.categories.indexOf(period)] * (metric === 'rent' ? 1 : 100) - value) < 1e-7);
      sampled++;
    }
report.market = { sampled, charts };
for (const deck of [first.deck, owner.deck]) {
  const pages = deck.slides.filter((s) => s.kind === 'spotlight');
  assert.equal(pages[0].image.src, photoSrc);
  assert(pages.slice(1).every((s) => !s.image));
}
record();
const { variantSlide } = load(resolve('src/components/pitch-v2/slide-templates.ts'));
globalThis.fixtureWriter = async () => ({ 'insights.0.body': '先取得书面报价。租金为 99999 元。再核对免租条件。' });
const refined = await post('refine', {
  deck: first.deck,
  scope: 'slide',
  activeSlideId: 'summary',
  instruction: '精修本页的谈判建议',
});
const fixed = refined.deck.slides[3].insights[0].body;
console.log('repair', refined.summary, fixed);
assert(fixed.includes('先取得书面报价') && !fixed.includes('99999') && fixed.includes('再核对免租条件'));
refined.deck.slides[3] = variantSlide(refined.deck.slides[3], 'wide-chart');
assert.equal(refined.deck.slides[3].variant, 'wide-chart');
globalThis.fixtureWriter = async ({ slots }) =>
  Object.fromEntries(
    slots
      .filter((s) => /^s(9|10)\.title$/.test(s.path))
      .map((s) => [s.path, s.path === 's9.title' ? '把免租与交付条件写入报价' : '按签约日期倒排看房计划']),
  );
const polished = await post('refine', {
  deck: refined.deck,
  scope: 'deck',
  activeSlideId: 'summary',
  instruction: '润色全稿，突出谈判重点',
});
console.log(
  'polished',
  polished.summary,
  polished.deck.slides.map((s) => s.title),
);
assert.equal(polished.deck.slides[9].title, '把免租与交付条件写入报价');
assert.equal(polished.deck.slides[10].title, '按签约日期倒排看房计划');
globalThis.outlineProposal = {
  pages: [
    1,
    2,
    3,
    5,
    4,
    6,
    7,
    8,
    9,
    11,
    { kind: 'timeline', title: '签约前的准备', purpose: '按计划确认交付条件', variant: 'horizontal-milestones' },
    12,
  ].map((page) => (typeof page === 'number' ? { page } : page)),
};
const edit = await post('outline-edit', {
  scenario: 'site-selection',
  language: 'zh',
  instruction: '删除谈判页，增加一页行动计划并调换顺序',
  slides: first.plan.slides,
});
const newPlan = { ...first.plan, slides: edit.slides };
const regenerated = await generate('revised', site, newPlan);
const reconciled = lib('regenerate').preserveEditedPages(polished.deck, regenerated.deck, first.plan, newPlan);
assert(!reconciled.slides.some((s) => s.id === 'delivery'));
assert(reconciled.slides.some((s) => s.title === '签约前的准备'));
assert.equal(reconciled.slides[4].insights[0].body, fixed);
assert.equal(reconciled.slides[4].variant, 'wide-chart');
const hard = (deck) =>
  deck.slides
    .filter((s) => ['cost-model', 'comparison', 'spotlight', 'chart-insight'].includes(s.kind))
    .map(({ id, chart, columns, options, image, candidates, assumptions, metrics }) => ({
      id,
      chart,
      columns,
      options,
      image,
      candidates,
      assumptions,
      metrics,
    }))
    .sort((a, b) => a.id.localeCompare(b.id));
for (const deck of [refined.deck, polished.deck, reconciled]) assert.deepEqual(hard(deck), hard(first.deck));
report.refinement = {
  fixed,
  variant: reconciled.slides[4].variant,
  polished: polished.deck.slides.slice(9, 11).map((s) => s.title),
  reordered: reconciled.slides.map((s) => s.id),
  retained: hard(reconciled).map((s) => s.id),
};
save('reconciled', reconciled);
record();
const [comparison, economics] = ['comparison', 'economics'].map((name) =>
  JSON.parse(readFileSync(dir + '/../phase4a-evidence/' + name + '.json')),
);
const receipts = [comparison, economics].map((item) => ({
  tool: item.tool,
  question: economics.question,
  summary: '丽泽全期节省 271.2 万元。',
  result: {
    ...item.result,
    parameters: item === economics ? { areaSqm: 2000, termMonths: 36 } : {},
    dataVersion: item.result.evidence[0].sourceVersion,
  },
  chart: item.result.chart,
  charts: item.result.charts,
  periodKey: '2026-Q3',
  periodLabel: '2026-Q3',
}));
const projection = lib('server-handoff').projectPitchTurn(receipts);
const candidates = comparison.result.table.rows.map(({ entityId: id, cells }) => ({
  id,
  name: cells.name.value,
  submarket: cells.submarket.value,
  grade: cells.grade.value,
  quarterLabel: '2026-Q3',
  effectiveRent: cells.netEffectiveRent.value.numeric,
  totalArea: cells.totalArea.value.numeric,
}));
ports.searchBuildings = async (query) =>
  candidates.filter((row) => !query.buildingIds || query.buildingIds.includes(row.id));
ports.readHandoff = async () => projection;
const { evidenceId, digest } = comparison.result.evidence[0];
const navigation = {
  source: { kind: 'ai-evidence', turnId: randomUUID(), conversationId: randomUUID(), evidenceId, digest },
};
const { handoff } = lib('handoff').pitchEntryInput(
  new URL('http://localhost/intelligence/pitch#add-to-pitch=' + encodeURIComponent(JSON.stringify(navigation))),
);
assert.deepEqual(handoff, navigation);
const preview = await post('plan', { previewHandoff: handoff });
console.log('preview', preview);
assert(preview.prompt.includes('271.2'));
assert.deepEqual(
  preview.pinnedBuildingIds,
  candidates.map((s) => s.id),
);
const linked = await generate('handoff', {
  ...common,
  scenario: preview.selectedScenario,
  prompt: preview.prompt,
  pinnedBuildingIds: preview.pinnedBuildingIds,
  handoff,
  pageCount: 9,
});
const totals = linked.deck.slides
  .find((s) => s.options?.[0]?.values?.totalTermCost)
  ?.options.map((o) => o.values.totalTermCost);
assert.deepEqual(totals, [15816000, 13104000]);
assert.equal(linked.plan.assumptions.termMonths, 36);
assert.equal(linked.plan.assumptions.areaSqm, 2000);
const executive = linked.deck.slides.find((s) => s.kind === 'executive-summary');
assert(executive.verdict.includes('271.2'));
assert.equal(executive.metrics.find((m) => m.label === '测算租期').value, '36 个月');
assert.deepEqual(
  linked.deck.slides.filter((s) => s.id.startsWith('handoff-reference-') && s.chart).map((s) => s.chart.series[0].values),
  receipts.flatMap((r) => r.charts.map((c) => (c.series?.[0]?.points ?? c.points).map((p) => p.y))),
);
assert(!linked.deck.slides.some((s) => s.kind === 'cost-model'));
for (const page of projection.pages) {
  const actual = linked.deck.slides.find((s) => s.id === page.id);
  assert.deepEqual(actual?.chart, page.chart);
  assert.deepEqual(actual?.options, page.options);
}
report.handoff = {
  source: '阶段 4A 隔离问答数据回放',
  preview,
  totals,
  metrics: executive.metrics,
  pages: projection.pages.length,
};
assert(report.cases.every((item) => !item.failed && !item.banned.length));
record();

execFileSync(process.execPath, [resolve('scripts/verification/phase4b-board.mjs')], { stdio: 'inherit' });
const audit = JSON.parse(readFileSync(dir + '/dom-audit.json'));
assert(audit.passed && audit.handoff);
report.browser = {
  version: audit.browser,
  slides: audit.states.length,
  autoFilled: audit.handoff.intake.prompt === preview.prompt,
  delivered: audit.handoff.sent,
};
// Exercise the native Office writer against the same four decks. Never request external media.
const { exportPitchV2Pptx } = lib('export-pptx');
const network = globalThis.fetch;
const outputs = [];
try {
  globalThis.fetch = async (url) => {
    const path = dir + '/../phase4b-evidence/' + new URL(url).pathname.split('/').at(-1);
    return existsSync(path)
      ? new Response(readFileSync(path), { headers: { 'content-type': 'image/webp' } })
      : new Response('', { status: 404 });
  };
  for (const [name, { deck }] of Object.entries({ site: first, landlord: owner, market: quarter, hr: people })) {
    const bytes = await exportPitchV2Pptx(deck);
    const packageFile = await JSZip.loadAsync(bytes);
    const pages = Object.keys(packageFile.files).filter((path) => /^ppt\/slides\/slide\d+\.xml$/.test(path));
    assert.equal(pages.length, deck.slides.length);
    const raw = (await Promise.all(pages.map((path) => packageFile.files[path].async('string')))).join('\n');
    const copy = raw.replace(/<[^>]*>/g, '').replace(/\s/g, '');
    const item = {
      name,
      pages: pages.length,
      bytes: bytes.length,
      images: Object.keys(packageFile.files).filter((path) => /^ppt\/media\/.+/.test(path)).length,
    };
    if (name === 'hr') {
      item.missing = counts.filter((n) => !copy.includes(n));
      item.contamination =
        copy.match(/写字楼|商办|空置率|租金|CBD|带看|业主报价|商圈|楼宇|租期|物业费|甲级办公|选址|去化|免租/gi) ?? [];
      assert.deepEqual(item.missing, []);
      assert.deepEqual(item.contamination, []);
    }
    outputs.push(item);
    writeFileSync(dir + '/' + name + '.pptx', bytes);
    writeFileSync(dir + '/' + name + '-export.txt', copy);
  }
} finally {
  globalThis.fetch = network;
}
report.files = outputs;
save('pptx-audit', outputs);
report.passed = true;
record();
