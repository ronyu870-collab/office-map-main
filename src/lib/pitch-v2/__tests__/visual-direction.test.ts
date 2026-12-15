// @vitest-environment node
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { mediaSnapshot } from '@/src/lib/media-library/catalog';
import { isMediaImageUrl, snapshotMediaPrefix } from '@/src/lib/media-library/urls';
import { planPitchOutline } from '../planner';
import { generateDeckFromOutline } from '../generator';
import { exportPitchV2Pptx, readPitchImage } from '../export-pptx';
import { exportPitchV2Pdf } from '../export-pdf';
import { layoutPitchPage } from '../themes';
import { editorialVisual, restoreStrategyLayout, scheduleVisualAnchors } from '../editorial-visuals';
import type { PitchSlide } from '../types';
import { withPitchUploadedPhotos } from '../uploaded-photos';
import { pitchSlideImages } from '../image-source';
import { auditPitchDeck } from '../visual-audit';
import type { PitchDataPort } from '../server-data';
import sharp from 'sharp';
import JSZip from 'jszip';
import { PDFDocument } from 'pdf-lib';

const ports: PitchDataPort = { searchBuildings: async () => [], getMarketTrends: async () => undefined,
  readTopic: async () => ({ title: '', caption: '', sections: [], available: false }),
  readAiReference: async () => ({ title: '', caption: '', sections: [], buildingIds: [] }), searchBrochureHighlights: async () => [] };

const diagnosis = '现场连续观察记录显示，访客从入口到前台平均需要经过三次方向确认，临街转角的视线被展柜遮挡，第一次到访的客户往往会在休息区询问接待地点。工作日午后会议需求集中，接待团队需要在不同楼层之间临时调配空间，路演设备与日常会务交叉使用导致调试占用了正式会议时间。物业运营团队反馈，露台和共享区的使用时段与活动排期缺乏衔接，场地预约记录难以直接反馈给招商人员，客户参观时常遇到场景尚未布置完成的情况。访谈中接待同事还指出，跨楼层送客需要重新办理临时通行手续，不同入口对临时访客的指引各自使用一套简称，客户离场后再次返回时容易走错梯厅。参观记录目前按活动归档，招商主管难以看到同一客户在不同触点给出的具体改进意见。建议先串联入口接待、会议展示与共享空间的运营排期，再安排分批改造。';
const stress = '现有研发团队分散在不同实验区，样件交接需要经过公共走廊，测试结束后的记录又由工程师重新录入，重复搬运既占用人员时间也增加了追溯难度。每批样件进入测试台前需要完成接口校验，台架与高压设备的维护窗口却分别排定，两个团队往往在试验当天才发现时间冲突，使设备空转与排队同时发生。试验人员提出先对照工作班次绘制样件在场内的流动路径，把交接和检测安排在相邻区域，并在设备停机窗口集中清点耗材，减少下一班次重复开机准备。调试完成后需将设备配置、样件版本与结果一并归档，方便跨团队复核已完成的测试条件。项目负责人建议优先统一排期口径并建立共享的样件交接记录，待验证运行连续性后再决定扩建规模。';
const samples = {
  chaoyang: `# 朝阳存量改造与招商
## 招商接待先梳理访客动线
- 首访：登记常见问题并补齐指引
- 复访：根据企业需求定制参观路线
- 签约：逐项确认交付边界
## 访客体验诊断
${diagnosis}
## 招商破局三支柱
- 客群分层：先明确不同租户的到访目的
- 动线改造：安排接待团队走访全程
- 运营共创：由招商经理参与场地排期
## 四大空间触点
- 首层大堂：让到访者第一时间找到接待位置
- 路演会议室：连接项目展示和闭门交流
- 露台花园：安排小型客户活动与午间休憩
- 办公样板层：展示可调整的工位组合`,
  energy: `# 新能源研发中心决策
## 一句话结论
建议优先共用研发设备，预计节省 580 万元。
## 联调与测试的协作瓶颈
${stress}
## 研发产品线
- 电池系统：联合验证热管理结构
- 电驱系统：并行开展总成测试
- 控制软件：提前核验台架接口
## 实施责任
- 试验组：维护设备排期
- 研发组：归档样件记录
- 项目组：跟踪联调结果`,
  office: `# 选址现金流与交付决策
## 租赁成本调整
| 项目 | 金额（万元） |
| --- | ---: |
| 基准牌价 | 4200 |
| 免租折让 | -580 |
| 目标净支出 | 3620 |
## 候选楼宇深度比选
| 楼宇 | 年度预算 | 交付重点 |
| --- | --- | --- |
| 云帆大厦（首选） | 620 万元 | 分期装修 |
| 岸线广场 | 680 万元 | 整层交付 |
| 启程大厦 | 700 万元 | 预留扩租 |
## 决策建议
建议优先签署分期交付条款，再启动工程采购。
## 三大空间触点
- 大堂入口：分离客户与员工动线
- 办公样板层：核验机电接口
- 露台花园：核对运营开放时段
## 租期与交付约束
- 工程条件：先审电力增容方案
- 投入边界：冻结装修采购范围
- 启用安排：按实验区交付状态排期
## 阶段筛选
- 初步搜集（24家）：核验项目业态
- 实地踏勘（12家）：复核通勤与装卸通路
- 商务谈判（3家）：比较现金流和交付风险
## 分阶段推进计划
- 第1周｜踏勘：工程团队完成现场核对；交付：踏勘报告
- 第2周｜比选：财务复核同口径成本；交付：比选建议
- 第3周｜谈判：法务明确责任边界；交付：商务条款
## 成本口径统一
- 物业费：按租赁面积单列计收
- 免租期：核对是否计入物业费
- 装修期：核验起算日并归档
## 备选方案的退出条件
- 工期：取得场地交付承诺
- 审批：书面明确施工报备责任
- 转租：复核提前退出的费用
## 总部交通评估
| 方式 | 通勤占比 |
| --- | ---: |
| 地铁 | 63% |
| 公交 | 25% |
| 驾车 | 12% |
## 预算决策建议
建议以 3620 万元作为商务谈判的目标净支出。
## 搬迁运营责任
- 信息团队：核对机房切换时间
- 行政团队：落实搬迁通行证
- 业务团队：排定客户接待窗口
## 三大交付触点
- 前台接待：核对闸机分区与访客权限
- 路演区：现场联调展示终端
- 屋顶花园：查验休息区的移交清单
## 场地使用趋势
| 季度 | 需求工位（个） | 使用率（%） |
| --- | ---: | ---: |
| Q1 | 240 | 70 |
| Q2 | 280 | 78 |
| Q3 | 310 | 82 |`,
  finance: `# 季度经营复盘与利润分析
## 收入和利润趋势
| 季度 | 营收（万元） | 毛利率（%） |
| --- | ---: | ---: |
| Q1 | 820 | 22 |
| Q2 | 960 | 25 |
| Q3 | 1050 | 26 |
## 经营决策建议
建议优先保障高贡献业务的交付，稳住 26% 毛利率。
## 应收账款安排
- 销售：按合同核对交付节点
- 财务：明确开票与收款计划
- 法务：复核账期内重点合同
## 资源分配
- 区域团队：逐项核对投入产出
- 业务负责人：跟踪重点客户订单
- 财务经理：更新滚动预算`,
  hr: `# 人力资源与校园招聘
## 校园招聘转化
- 简历初筛（800人）：按岗位能力要求筛选
- 技术面试（200人）：安排专业技能测试
- 发放录用（80人）：确认岗位与入职时间
## 人才决策建议
建议优先保障导师时间，让校招生入职后进入真实项目。
## 校招培养安排
- 入职：由直属经理明确工作目标
- 轮岗：由导师安排项目实践
- 复盘：由校招生汇报独立成果
## 校园接触计划
- 高校老师：沟通专业培养方向
- 校园大使：组织学生答疑
- 面试官：评价岗位能力`,
};

afterEach(() => { vi.unstubAllGlobals(); });
for (const [key, prompt] of Object.entries(samples)) it('生成并审查 ' + key, async () => {
  const plan = await planPitchOutline({ prompt, scenario: 'general-document', documentMode: 'enrich', commercialSources: false }, ports);
  const deck = await generateDeckFromOutline(plan, ports);
  const pages = deck.slides;
  const layouts = pages.map((slide, i) => layoutPitchPage(deck, slide, i));
  const photos = pages.flatMap(pitchSlideImages).flatMap(photo => photo && isMediaImageUrl(photo.src) ? photo.src : []);
  expect(new Set(photos).size).toBe(photos.length);
  const output = process.env.PITCH_VISUAL_OUTPUT;
  if (output) {
    const imageRoot = process.env.PITCH_VISUAL_QA_MEDIA!;
    vi.stubGlobal('fetch', async (url: string) => {
      if (!isMediaImageUrl(url, snapshotMediaPrefix)) throw new Error('Unexpected remote resource');
      const bytes = await readFile(join(imageRoot, url.slice(snapshotMediaPrefix.length)));
      return new Response(new Uint8Array(bytes), { headers: { 'content-type': 'image/webp' } });
    });
    if (process.env.PITCH_VISUAL_WEB) {
      const { createElement } = await import('react');
      const { renderToStaticMarkup } = await import('react-dom/server');
      const { SlideCanvas } = await import('@/src/components/pitch-v2/SlideCanvas');
      const classes = (await import('@/src/components/pitch-v2/pitch-v2.module.css')).default;
      const rawCss = await readFile(join(process.cwd(), 'src/components/pitch-v2/pitch-v2.module.css'), 'utf8');
      const css = rawCss.replace(/\.([a-zA-Z_][a-zA-Z_0-9-]*)/g, (_, name: string) => '.' + classes[name]);
      for (const [i, slide] of pages.entries()) {
        if (!['open-columns', 'photo-essay', 'decision-hero', 'photo-comparison', 'photo-points'].includes(slide.variant)) continue;
        const view = renderToStaticMarkup(createElement(SlideCanvas, { slide, themeId: deck.themeId, deckTitle: deck.title,
          scenario: deck.scenario, language: deck.language, pageNumber: i + 1, onChange: () => {} }));
        await writeFile(join(process.env.PITCH_VISUAL_WEB, key + '-' + (i + 1) + '.html'),
          '<!doctype html><meta charset="utf-8"><style>*{box-sizing:border-box}body{margin:0;font-family:sans-serif}main{container-type:inline-size}' + css + '</style><main>' + view + '</main>');
      }
    }
    const pptx = await exportPitchV2Pptx(deck);
    const pdf = await exportPitchV2Pdf(deck);
    const pkg = await JSZip.loadAsync(pptx, { checkCRC32: true });
    expect(pkg.file(/^ppt\/slides\/slide\d+\.xml$/)).toHaveLength(pages.length);
    expect((await PDFDocument.load(pdf)).getPageCount()).toBe(pages.length);
    await Promise.all([writeFile(join(output, key + '.pptx'), pptx), writeFile(join(output, key + '.pdf'), pdf)]);
  }
  expect(auditPitchDeck(deck).filter(item => item.kind === 'text-overflow')).toEqual([]);
  const variants = pages.map(page => page.variant);
  if (key === 'chaoyang') {
    expect(variants[3], variants.join(',')).toBe('open-columns');
    expect(pages[3].speakerNotes).toContain(diagnosis);
    expect(pages[4].kind).not.toBe('project-highlights');
    expect(variants[5]).toBe('photo-essay');
    const gallery = pages[5];
    const media = pitchSlideImages(gallery);
    expect(media).toHaveLength(4);
    expect(new Set(media.map(photo => mediaSnapshot.find(asset => asset.publicUrl === photo!.src)?.tone)).size).toBe(1);
    const marks = layouts[4].marks.flatMap(m => m.kind === 'text' ? m.text : []);
    expect(marks.filter(text => text === pages[4].title)).toHaveLength(1);
    expect(marks).not.toContain('商圈环境参考');
    const uploaded = withPitchUploadedPhotos(deck, plan, [{ name: '露台花园.jpg', photo: 'data:image/jpeg;base64,YWJj', photoTone: 'light' }]);
    const picked = uploaded.slides[5];
    expect(picked.variant).toBe('photo-essay');
    expect(pitchSlideImages(picked)).toHaveLength(4);
    expect(pitchSlideImages(picked)[2]?.origin).toBe('client-upload');
    for (const photo of pitchSlideImages(picked)) if (photo?.origin !== 'client-upload')
      expect(mediaSnapshot.find(asset => asset.publicUrl === photo?.src)?.tone).toBe('light');
  } else if (key === 'energy') {
    expect(variants.slice(2, 4), variants.join(',')).toEqual(['decision-hero', 'open-columns']);
    expect(pages[3].speakerNotes).toContain(stress);
    expect(layouts[3].marks.some(m => m.kind === 'text' && m.text.includes('…'))).toBe(false);
  } else if (key === 'office') {
    expect(pages).toHaveLength(17);
    expect(variants).toContain('photo-comparison');
    const body = pages.filter(page => !['cover', 'closing-contact', 'agenda', 'chapter-divider'].includes(page.kind));
    expect(body.filter(page => pitchSlideImages(page).length || !['comparison', 'freeform', 'key-points'].includes(page.kind)).length / body.length).toBeGreaterThanOrEqual(.65);
  } else {
    const hero = pages.find(page => page.variant === 'decision-hero')!;
    expect(pitchSlideImages(hero)[0]?.src).toMatch(key === 'hr' ? /functional-general|corporate-business/ : /industry-finance-law/);
    if (key === 'hr') expect(pitchSlideImages(pages[0])[0]).toMatchObject({
      src: '/brand/colliers/brand-3d-blue.jpg', alt: expect.stringContaining('几何'),
    });
  }
}, 90_000);

it('retries a temporary CDN failure before embedding a real WebP', async () => {
  const bytes = await sharp({ create: { width: 32, height: 24, channels: 3, background: '#deb887' } }).webp().toBuffer();
  const fetch = vi.fn().mockResolvedValueOnce(new Response(null, { status: 503 })).mockResolvedValueOnce(
    new Response(new Uint8Array(bytes), { headers: { 'content-type': 'image/webp' } }));
  vi.stubGlobal('fetch', fetch);
  expect((await readPitchImage(snapshotMediaPrefix + 'functional-general/retry-spec.webp')).buffer).toEqual(bytes);
  expect(fetch).toHaveBeenCalledTimes(2);
});

it('restores duplicated strategy headings in older drafts and respects a locked page', () => {
  const points = ['定位', '动线', '运营'].map(heading => ({ heading, body: heading + '由招商经理跟进' }));
  const page: PitchSlide = { id: 'legacy', kind: 'project-highlights', variant: 'hero-pillars', title: '破局三支柱',
    projectName: '破局三支柱', positioning: '—', specs: points.map(item => ({ label: item.heading, value: '—' })), highlights: points };
  expect(restoreStrategyLayout(page)).toMatchObject({ kind: 'key-points', points });
  const locked = { ...page, locked: true };
  expect(restoreStrategyLayout(locked)).toBe(locked);
  const notes = Array.from({length: 8}, (_, i): PitchSlide => ({ id: String(i), kind: 'key-points', variant: 'structured-grid', title: '运营', points }));
  const scheduled = scheduleVisualAnchors(notes);
  for (let i = 2; i < scheduled.length; i++) {
    const window = scheduled.slice(i - 2, i + 1);
    expect(window.some(page => page.variant === 'photo-points')).toBe(true);
    expect(new Set(window.map(page => page.variant)).size).toBeGreaterThan(1);
  }
  const dense = '研发团队需要同步场地使用时间并登记每次联调结果'.repeat(13);
  const visual = editorialVisual('协同诊断', [{kind:'text',text:dense}]);
  expect(visual).toMatchObject({ variant: 'open-columns', speakerNotes: dense });
});
