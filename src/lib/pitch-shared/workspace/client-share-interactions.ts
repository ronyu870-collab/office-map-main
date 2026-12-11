import type { SlideContent } from '../../pitch/contracts/content';
import type { SceneElement, SlideScene } from '../../pitch/contracts/scene';
import { clientInteractionSchema, priceClientLease, trialLeaseSchema, type TrialLease } from '@/src/lib/pitch-v2/client-interactions';
import { tourBuildingSchema } from '@/src/lib/pitch-v2/client-share';
import { YUAN_PER_WAN } from '@/src/lib/pitch-v2/cost-model';
import { pitchCanvas } from '@/src/lib/pitch-v2/themes';

type Table = Extract<SceneElement, { kind: 'table' }>;
type Chart = Extract<SceneElement, { kind: 'chart' }>;
type Entry = { content: SlideContent; scene: SlideScene };
const normalize = (value: string) => value.normalize('NFKC').replace(/\s+/g, '').toLowerCase();
const column = (table: Table, labels: string[]) => table.columns.findIndex(value => labels.includes(normalize(value)));
const candidateBuilding = ['候选楼宇', '候选项目', '备选楼宇', '带看楼宇', 'candidatebuilding', 'shortlistedproperty'];
const building = ['楼宇', '楼宇名称', '写字楼', 'building', 'property', ...candidateBuilding];
const shortlistHeading = /^(?:(?:选址)?候选(?:楼宇|项目|方案)|首轮带看对象|(?:location|building|property) shortlist|shortlisted (?:buildings|properties))(?:$|[\s：:｜|（(])/i;
const referenceHeading = /对标|市场参照|可比案例|benchmark|market comparison|comparables/i;
const money = ['万元', 'rmb10k', 'rmb×10k'];
const costHeading = /成本|支出|谈判|免租|租赁条款|cost|spend|rent.free|negotiation/i;
const floorHeading = /叠楼|销控|楼层|stacking|floor/i;
const contactHeading = /^(?:联系(?:我们|方式|(?:项目)?顾问(?:团队)?)?|顾问团队|项目联系|封底联系|预约(?:首轮)?带看|closing[- ]contact|contact(?: us| your advisor)?|book (?:a|the first) tour)(?:$|[\s：:｜|（(])/i;

function readNumber(value: unknown) {
  if (typeof value === 'number') return value;
  if (typeof value !== 'string') return undefined;
  const normalized = normalize(value).replace(/[,，]/g, '');
  return /^[-+]?\d+(?:\.\d+)?$/.test(normalized) ? Number(normalized) : undefined;
}

function asBox(element: Pick<SceneElement, 'x' | 'y' | 'w' | 'h'>, scene: SlideScene) {
  return { x: element.x / scene.width * pitchCanvas.width, y: element.y / scene.height * pitchCanvas.height,
    w: element.w / scene.width * pitchCanvas.width, h: element.h / scene.height * pitchCanvas.height };
}

function reviewedTables({ content, scene }: Entry) {
  return scene.elements.filter((element): element is Table => element.kind === 'table').filter(table =>
    content.blocks.some(block => block.kind === 'table' && JSON.stringify(block.columns) === JSON.stringify(table.columns)
      && table.rows.every(row => block.rows.some(source => JSON.stringify(row) === JSON.stringify(source)))));
}

function approvedLease(table: Table) {
  const indices = [
    building, ['面积(m2)', 'area(m2)'], ['租期(月)', 'term(months)'],
    ['租金(元/m2/天)', 'rent(rmb/m2/day)'], ['物业费(元/m2/月)', 'fees(rmb/m2/month)'],
    ['免租(月)', 'rent-free(months)'], ['年递增(%)', 'annualescalation(%)'], ['装修(元/m2)', 'fit-out(rmb/m2)'],
  ].map(labels => column(table, labels));
  if (indices.includes(-1) || table.rows.length > 6) return;
  const [name, area, term, rent, fee, free, escalation, fitOut] = indices;
  const areaSqm = readNumber(table.rows[0][area]);
  if (table.rows.some(row => readNumber(row[area]) !== areaSqm || readNumber(row[term]) !== 36)) return;
  const lease = trialLeaseSchema.safeParse({ areaSqm, candidates: table.rows.map(row => ({
    buildingName: row[name], quoteRentPerSqmDay: readNumber(row[rent]),
    managementFeePerSqmMonth: readNumber(row[fee]), rentFreeMonths: readNumber(row[free]),
    annualEscalationPct: readNumber(row[escalation]), fitOutPerSqm: readNumber(row[fitOut]),
  })) });
  if (lease.success && new Set(lease.data.candidates.map(candidate => candidate.buildingName)).size === table.rows.length) return lease.data;
}

const componentNames = {
  recurringCost: ['租金与物业费', '租金及物业费', '租金物业', '经常性支出', '持续支出', '租金+物业费', 'rent&fees', 'rentandfees', 'recurringcost'],
  totalRent: ['租金', '租金支出', 'rent'],
  totalManagementFee: ['物业费', '物业费支出', 'managementfee', 'servicecharge'],
  fitOutCost: ['装修', '装修投入', '装修支出', '一次性装修', 'fit-out', 'fitout'],
} as const;
type Component = keyof typeof componentNames;

function sameApprovedAmount(value: number | null, expected: number) {
  // Only arithmetic noise is tolerated. The saved chart values have no declared rounding precision.
  return value !== null && value >= 0 && Math.abs(value - expected) <= 8 * Number.EPSILON * Math.max(1, Math.abs(expected));
}

function reconciledStack(chart: Chart, lease: TrialLease) {
  if (new Set(chart.categories).size !== chart.categories.length) return false;
  const components = chart.series.map(({ name }) => (Object.keys(componentNames) as Component[]).find(component =>
    (componentNames[component] as readonly string[]).includes(normalize(name))));
  const scope = new Set(components);
  if (!(scope.has('fitOutCost') && (components.length === 2 && scope.has('recurringCost')
    || components.length === 3 && scope.has('totalRent') && scope.has('totalManagementFee')))) return false;
  const byBuilding = new Map(priceClientLease(lease).map(row => [row.buildingName, row]));
  return chart.categories.every((name, index) => {
    const row = byBuilding.get(name);
    return row && components.every((component, series) =>
      component && sameApprovedAmount(chart.series[series].values[index], row[component] / YUAN_PER_WAN));
  });
}

function floorDetails(entry: Entry, tables: Table[]) {
  const { scene, content } = entry;
  if (scene.layoutId !== 'stacking-plan' && !floorHeading.test(content.title)) return;
  for (const table of tables) {
    const level = column(table, ['楼层', 'floor']);
    const area = column(table, ['单层面积(m2)', '面积(m2)', '单层面积', 'area(m2)', 'area']);
    const status = column(table, ['租赁状态', '状态', 'status']);
    if ([level, area, status].includes(-1)) continue;
    let y = table.y + table.rowHeights[0];
    const floors = table.rows.flatMap((row, i) => {
      const h = table.rowHeights[i + 1];
      const box = asBox({ x: table.x, y, w: table.w, h }, scene);
      y += h;
      const current = typeof row[status] === 'string' ? normalize(row[status]) : '';
      const label = typeof row[level] === 'number' ? `${row[level]} 层` : row[level];
      if (typeof label === 'string' && /^(?:[bfl]?\d{1,3}(?:层|f)?|g[/]?f|首层|地下一层)$/i.test(normalize(label))
        && ['可租', '目标', '目标楼层', '可租整层', '目标整层', 'available', 'target'].includes(current)) {
        return [{ label,
          area: readNumber(row[area]),
          status: ['目标', '目标楼层', '目标整层', 'target'].includes(current) ? 'target' : 'available', box }];
      }
      return [];
    });
    if (floors.length) return { kind: 'stacking-plan', floors };
  }
}

export function approvedClientInteractions(entries: Entry[]) {
  const tables = entries.map(reviewedTables);
  const leases = [...new Map(tables.flat().map(approvedLease).filter(lease => lease !== undefined)
    .map(lease => [JSON.stringify(lease), lease])).values()];
  const buildingNames = new Set<string>();
  entries.forEach(({ content, scene }, index) => {
    const headings = [content.title, content.subtitle ?? ''];
    const shortlist = scene.layoutId === 'location-shortlist' || scene.composition === 'location-shortlist' || headings.some(title => shortlistHeading.test(title));
    for (const table of tables[index]) {
      const explicit = column(table, candidateBuilding);
      const nameColumn = explicit !== -1 ? explicit : shortlist && !headings.some(title => referenceHeading.test(title)) ? column(table, building) : -1;
      if (nameColumn === -1) continue;
      for (const row of table.rows) {
        const parsed = tourBuildingSchema.safeParse(row[nameColumn]);
        if (parsed.success) buildingNames.add(parsed.data);
      }
    }
  });

  const interactions = entries.map((entry, index) => {
    const { content, scene } = entry;
    if (index === entries.length - 1 && (scene.layoutId === 'closing-contact' || scene.composition === 'closing-contact' || contactHeading.test(content.title.trim()))) {
      return clientInteractionSchema.parse({ kind: 'closing-contact' });
    }
    const floor = floorDetails(entry, tables[index]);
    if (floor) {
      const validated = clientInteractionSchema.safeParse(floor);
      return validated.success ? validated.data : undefined;
    }
    if (!costHeading.test(content.title) && !['cost-model', 'cost-waterfall', 'executive-summary'].includes(scene.layoutId)) return;
    const chart = scene.elements.find((element): element is Extract<SceneElement, { kind: 'chart' }> =>
      element.kind === 'chart' && element.series.every(series => money.includes(normalize(series.unit)))
      && content.blocks.some(block => block.kind === 'chart' && JSON.stringify(block.categories) === JSON.stringify(element.categories)
        && JSON.stringify(block.series) === JSON.stringify(element.series)));
    if (!chart) return;
    const box = asBox(chart, scene);
    if (chart.chartType === 'stacked-column') {
      const matching = leases.filter(lease => reconciledStack(chart, lease));
      const pageLease = tables[index].map(approvedLease).find(lease => lease && reconciledStack(chart, lease));
      const lease = pageLease ?? (matching.length === 1 ? matching[0] : undefined);
      if (!lease) return;
      const candidates = chart.categories.flatMap(name => lease.candidates.filter(candidate => candidate.buildingName === name));
      const kind = scene.layoutId === 'executive-summary' || /摘要|summary/i.test(content.title) ? 'executive-summary' : 'cost-model';
      const validated = clientInteractionSchema.safeParse({ kind, box, areaSqm: lease.areaSqm, candidates });
      return validated.success ? validated.data : undefined;
    }
    const [startLabel, ...labels] = chart.categories;
    const [startValue, ...values] = chart.series[0].values;
    if (chart.series.length !== 1 || !/原方案|原报价|baseline|original/i.test(startLabel ?? '')) return;
    const endLabel = labels.pop();
    const endValue = values.pop();
    if (!endLabel || !/目标|谈判后|target|negotiated/i.test(endLabel) || startValue === null || endValue == null ||
      values.some(value => value === null) || !sameApprovedAmount(endValue, startValue + values.reduce<number>((sum, value) => sum + (value ?? 0), 0))) return;
    // An explicit building name in the approved slide binds the quoted rent to the bridge.
    const matching = leases.flatMap(lease => lease.candidates.filter(candidate =>
      [content.title, content.subtitle].some(text => text?.includes(candidate.buildingName)))
      .map(candidate => ({ areaSqm: lease.areaSqm, candidates: [candidate] })));
    if (matching.length !== 1 || !sameApprovedAmount(startValue, priceClientLease(matching[0])[0].totalCost / YUAN_PER_WAN)) return;
    const validated = clientInteractionSchema.safeParse({ kind: 'cost-waterfall', ...matching[0], box,
      start: { label: startLabel, value: startValue }, endLabel, adjustments: labels.map((label, i) => ({ label, value: values[i] })) });
    return validated.success ? validated.data : undefined;
  });
  return { interactions, tourBuildings: [...buildingNames].slice(0, 30) };
}
