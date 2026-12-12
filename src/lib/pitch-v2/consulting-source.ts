import { pitchDocumentPair } from './document-copy';
import type { MarkdownBlock } from './markdown-deck';
import { pitchCopy, type PitchLanguage } from './locale';

type Node = { heading: string; body: string };
type Table = Extract<MarkdownBlock, { kind: 'table' }>;
const empty = /^(?:\s*|—|-|N\/A)$/i;
const level = /^(超高|较高|中高|中低|较低|高|中|低)(.+?)$|^(.+?)(超高|较高|中高|中低|较低|高|低)$/u;

function dimension(label: string) {
  const english = /^(low|high)\s+([a-z][a-z -]{1,36})$/i.exec(label.trim());
  if (english) return { name: english[2].trim(), high: english[1].toLowerCase() === 'high' };
  const match = level.exec(label.trim());
  return match && { name: (match[2] ?? match[3]).trim(), high: !/低/.test(match[1] ?? match[4]) };
}

function quadrantNodes(title: string, nodes: Node[]) {
  if (nodes.length !== 4) return;
  const explicit = /(?:横轴|X\s*轴)\s*[：:]\s*([^；;，,）)]+)[；;，,]\s*(?:纵轴|Y\s*轴)\s*[：:]\s*([^；;）)]+)/iu.exec(title);
  const axes = { x: explicit?.[1]?.trim() ?? '', y: explicit?.[2]?.trim() ?? '' };
  const positioned: Node[] = [];
  for (const node of nodes) {
    const label = node.heading.split(/[（(]/)[0].replace(/^(左上|右上|左下|右下)[\s、：:]*/, '');
    const dimensions = (phrase: string) => phrase
      .replace(/^(低|高)([^高低×✕／/、，,]+)(低|高)([^高低×✕／/、，,]+)$/u, '$1$2×$3$4')
      .split(/\s*[×✕／/、，,]\s*/).map(dimension);
    let pair = dimensions(label);
    if (pair.length !== 2 || !pair.every(Boolean)) {
      pair = dimensions(node.body.split(/[；;。.!！]/u)[0]);
    }
    if (axes.x && pair[1]?.name === axes.x && pair[0]?.name === axes.y) pair.reverse();
    const literal = /^(左上|右上|左下|右下)/.exec(node.heading);
    let index: number;
    if (pair.length === 2 && pair[0] && pair[1]) {
      if (!explicit && ((axes.x && axes.x !== pair[0].name) || (axes.y && axes.y !== pair[1].name))) return;
      axes.x ||= pair[0].name;
      axes.y ||= pair[1].name;
      index = Number(pair[0].high) + (pair[1].high ? 0 : 2);
    } else if (literal && explicit) index = ['左上', '右上', '左下', '右下'].indexOf(literal[1]);
    else return;
    if (positioned[index]) return;
    positioned[index] = node;
  }
  const focus = positioned.findIndex(node => /首选|优先锁定|优先推进|高价值区|preferred|first choice/i.test(node.heading + ' ' + node.body));
  return { axes, nodes: positioned, ...(focus >= 0 && { focusIndex: focus }) };
}

function stageNode({ heading, body }: Node) {
  const time = /^(第?\s*\d+(?:\s*[-–至~]\s*\d+)?\s*(?:周|月|季)|[WMQ]\d+(?:[-–][WMQ]?\d+)?|(?:Week|Month)\s+\d+(?:[-–]\d+)?)$/i;
  const action = pitchDocumentPair.exec(body);
  const parts = body.split(/(?:[；;。]\s*|\n)(?=(?:交付物?|产出|机制|SLA|节奏|里程碑|Deliverable|Output|Cadence)\s*[：:])/i);
  const period = time.test(heading.trim()) && action ? heading : undefined;
  const periodInTitle = heading.match(/[（(]([^）)]+)[）)]$/);
  return {
    heading: period ? action![1] : periodInTitle && time.test(periodInTitle[1]) ? heading.slice(0, periodInTitle.index).trim() : heading,
    body: period && action ? (pitchDocumentPair.exec(parts[0])?.[3] ?? parts[0]) : parts[0],
    period: period ?? (periodInTitle && time.test(periodInTitle[1]) ? periodInTitle[1] : undefined),
    output: parts.length > 1 ? parts.slice(1).join('；') : undefined,
  };
}

function funnel(title: string, stages: { heading: string; body: string; value: number; unit: string }[], language: PitchLanguage) {
  if (stages.length < 2 || stages.length > 5 || !stages[0].value || stages.some((stage, i) =>
    !Number.isFinite(stage.value) || stage.value < 0 || stage.unit !== stages[0].unit || i && stage.value > stages[i - 1].value)) return;
  const unit = stages[0].unit || pitchCopy(language, '项', 'items');
  return { title, kind: 'funnel-stages', variant: 'stage-taper', diagram: {
    nodes: stages.map(({ heading, body }) => ({ heading, body })), focusIndex: stages.length - 1,
    measure: { label: pitchCopy(language, '阶段数量', 'Stage volume'), unit, values: stages.map(stage => stage.value) },
  } };
}

export function consultingTable(title: string, table: Table, language: PitchLanguage) {
  const { headers, rows } = table;
  const column = (pattern: RegExp) => headers.findIndex(name => pattern.test(name));
  const stage = column(/阶段|环节|stage|phase/i), action = column(/核心动作|核心行动|活动|行动|任务描述|action|activity/i);
  const period = column(/周期|时间窗|period|duration/i), output = column(/交付|产出|机制|SLA|deliverable|output|cadence/i);
  const role = column(/层级|层名|角色|层次|tier|layer/i), duty = column(/职责|权责|能力|responsibilit|capabilit/i);
  if (role >= 0 && duty >= 0 || stage >= 0 && action >= 0) {
    const layered = role >= 0 && duty >= 0;
    return { kind: layered ? 'layered-architecture' : 'process-flow', variant: layered ? 'layer-stack' : 'stage-sequence',
      diagram: { nodes: rows.map(row => ({ heading: row[layered ? role : stage], body: row[layered ? duty : action],
        period: period >= 0 && !layered ? row[period] : undefined, output: output >= 0 ? row[output] : undefined })) } };
  }
  const measure = column(/数量|人数|机会数|count|volume|applicants/i);
  const condition = column(/条件|筛选|淘汰|标准|criterion|criteria|filter/i);
  if (stage >= 0 && measure >= 0 && condition >= 0) {
    const unit = headers[measure].match(/[（(](.+?)[)）]/)?.[1] ?? (/人数/.test(headers[measure]) ? '人' : '');
    return funnel(title, rows.map(row => {
      const cell = /^([\d,]+(?:\.\d+)?)\s*(\D*)$/.exec(row[measure].trim());
      return { heading: row[stage], body: row[condition], value: cell ? Number(cell[1].replaceAll(',', '')) : NaN, unit: cell?.[2] || unit };
    }), language);
  }
  const track = column(/工作流|工作线|workstream/i), owner = column(/责任方|负责人|owner/i);
  if (track >= 0) {
    const periods = headers.flatMap((name, index) => index !== track && index !== owner ? [{ name, index }] : []);
    if (periods.length < 3 || periods.length > 6 || !periods.every(p => /周|月|季|^(?:W|M|Q)\s*\d|week|month|quarter/i.test(p.name))) return;
    return { kind: 'workstream-roadmap', variant: 'swimlane-gantt', periods: periods.map(p => p.name), streams: rows.map(row => {
      const tasks: { label: string; start: number; span: number; milestone?: boolean }[] = [];
      periods.forEach(({ index }, position) => {
        const label = row[index];
        if (!label || empty.test(label)) return;
        const last = tasks.at(-1);
        if (last?.label === label && last.start + last.span === position) {
          last.span++;
          last.milestone = undefined;
        }
        else tasks.push({ label, start: position, span: 1, milestone: /审批|评审|签约|验收|批准|approval|sign.off|milestone/i.test(label) || undefined });
      });
      return { name: row[track], owner: owner >= 0 ? row[owner] : undefined, tasks };
    }) };
  }
}

export function consultingNarrative(title: string, nodes: Node[], language: PitchLanguage) {
  const matrix = quadrantNodes(title, nodes);
  if (matrix) return { title: title.replace(/\s*[（(](?:横轴|X\s*轴).*$/iu, ''), kind: 'matrix-2x2', variant: 'strategy-quadrants', diagram: matrix };
  if (/案例|复盘|case|STAR/i.test(title)) {
    const find = (pattern: RegExp) => nodes.find(node => pattern.test(node.heading))?.body;
    const challenge = find(/背景|情境|挑战|situation|challenge/i);
    const task = find(/^任务$|^task$/i);
    const strategy = find(/行动|做法|策略|action|strategy/i);
    const outcome = find(/成果|结果|成效|result|outcome/i);
    if (challenge && strategy && outcome) {
      const facts = nodes.filter(node => !/背景|情境|挑战|任务|行动|做法|策略|成果|结果|成效|客户|situation|challenge|action|strategy|task|result|outcome|client/i.test(node.heading) && /\d/.test(node.body))
        .map(node => ({ label: node.heading, value: node.body }));
      if (!facts.length) {
        for (const clause of outcome.split(/[，,；;。]/u)) {
          const metric = /^([^\d]{2,20}?)\s*([+−-]?[\d,.]+(?:\.\d+)?\s*(?:%|％|万元|个月|天|周|人|㎡|小时))$/u.exec(clause.trim());
          if (metric) facts.push({ label: metric[1].trim(), value: metric[2] });
        }
      }
      return { kind: 'case-study', variant: 'editorial-case', client: find(/^客户|^client/i) ?? title, facts,
        challenge: [challenge, task].filter(Boolean).join('\n'), strategy, outcome };
    }
  }
  if (nodes.length < 2) return;
  if (nodes.length === 2 && (/权衡|利弊|现状.{0,5}目标|双面|trade.off|pros and cons/i.test(title)
    || /^(优势|现状|收益|现况|current|benefits)/i.test(nodes[0].heading) && /^(顾虑|劣势|目标|风险|代价|target|risks)/i.test(nodes[1].heading))) {
    return { kind: 'pros-cons-split', variant: 'paired-columns', diagram: { nodes: nodes.map(stageNode) } };
  }
  const counts = nodes.map(node => {
    const count = /^(.*?)\s*[（(]\s*([\d,]+)\s*(栋|家|个|项|人|份|名|例|单|sites?|buildings?|people|candidates?|leads?)\s*[)）]$/iu.exec(node.heading);
    return { ...node, heading: count?.[1] ?? node.heading, unit: count?.[3] ?? '', value: count ? Number(count[2].replaceAll(',', '')) : NaN };
  });
  if (/筛选|转化|招聘|尽调|漏斗|funnel|pipeline|screening/i.test(title)) {
    const result = funnel(title, counts, language);
    if (result) return result;
  }
  if (nodes.length <= 5 && (nodes.every(node => /层|tier|level|layer/i.test(node.heading))
      || /组织架构|组织分工|治理机制|governance|organi[sz]ation/i.test(title))) {
    return { kind: 'layered-architecture', variant: 'layer-stack', diagram: { nodes: nodes.map(stageNode) } };
  }
  const cycle = /飞轮|反馈闭环|闭环方法|循环方法|flywheel|feedback loop/i.test(title);
  if (cycle || /流程|阶段|推进计划|实施路径|培养路径|process|steps|rollout|phases/i.test(title)) {
    return { kind: 'process-flow', variant: cycle ? 'method-cycle' : 'stage-sequence', diagram: { nodes: nodes.map(stageNode) } };
  }
}
