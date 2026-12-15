import {
  addRecords, addSheet, createWorkbook, formats, safeDivideFormula, safeSumFormula,
  styleCell, writeFormulaCell, type ExcelRow,
} from '@/src/lib/excel';
import {
  areaCheck, areaNumber, selectFloorRows, unitLayout,
  type PlanFloor, type PlanSpace, type SpaceFilter,
} from './stackingPlanModel';

export type StackingRentStep = {
  start: string | null;
  end: string | null;
  face_rent_monthly?: number | null;
  monthly_total_rent?: number | null;
  area_sqm?: number | null;
  unit?: string;
};
export type ExportableSpace = PlanSpace & {
  lease_steps: StackingRentStep[];
  notes: string;
};
export type ExportableTower = { id: string; code: string; display_name: string };

type ExportInput<S extends ExportableSpace> = {
  projectName: string;
  towers: ExportableTower[];
  floors: PlanFloor[];
  spaces: S[];
  sourceDate: string | null;
  sourceTitle: string;
  originalArchived: boolean;
  scope: 'visible' | 'all';
  filter: SpaceFilter;
  search: string;
};

const protect = (value: string | null | undefined) => {
  const v = value ?? '';
  return /^\s*[=+\-@]/.test(v) ? "'" + v : v;
};
const num = (value: number | string | null | undefined) => areaNumber(value);
const sumArea = (spaces: PlanSpace[], status: PlanSpace['occupancy_status']) =>
  spaces.filter(s => s.occupancy_status === status)
    .reduce((sum, s) => sum + (num(s.area_sqm) ?? 0), 0);

/** Source-labelled records. Each rent step stays in its own row. */
export function createStackingExcelRecords<S extends ExportableSpace>(input: ExportInput<S>) {
  const floorRecords: Record<string, string | number | null>[] = [];
  const spaceRecords: Record<string, string | number | null>[] = [];
  const rentRecords: Record<string, string | number | null>[] = [];
  const floorInputs: { complete: S[]; visible: S[] }[] = [];
  const date = input.sourceDate ?? '未知';
  const origin = protect(input.sourceTitle);
  const archive = input.originalArchived ? '已归档' : '未归档';
  for (const tower of input.towers) {
    const towerFloors = input.floors.filter(f => f.tower_id === tower.id);
    const ids = new Set(towerFloors.map(f => f.id));
    const towerSpaces = input.spaces.filter(s => ids.has(s.floor_id));
    const rows = selectFloorRows(
      towerFloors, towerSpaces,
      input.scope === 'all' ? 'all' : input.filter,
      input.scope === 'all' ? '' : input.search,
    );
    for (const { floor, spaces } of rows) {
      const complete = towerSpaces.filter(s => s.floor_id === floor.id);
      const check = areaCheck(floor, complete);
      const base = {
        '项目': protect(input.projectName),
        '楼座': protect(tower.display_name),
        '楼层': protect(floor.floor_code),
        '楼层用途': protect(floor.use_type),
        '数据截至': date,
        '来源': origin,
      };
      floorInputs.push({ complete, visible: spaces });
      floorRecords.push({
        ...base,
        '楼层参考面积(㎡)': num(floor.floor_area_sqm),
        '已录入单元总面积(㎡)': check.recorded,
        '本次导出单元面积(㎡)': spaces.reduce((sum, s) => sum + (num(s.area_sqm) ?? 0), 0),
        '完整来源已租面积(㎡)': sumArea(complete, 'occupied'),
        '完整来源空置面积(㎡)': sumArea(complete, 'vacant'),
        '面积待核差额(㎡)': check.gap,
        '超额面积(㎡)': check.overallocated || null,
        '面积未知单元数': check.missingUnitAreas,
        '单元数(导出范围)': spaces.length,
      });
      for (const space of spaces) {
        const shared = {
          ...base, '单元': protect(space.unit_code),
          '租户 / 用途': protect(space.tenant_name),
          '单元面积(㎡)': num(space.area_sqm),
          '来源标注状态': {
            occupied: '已租', vacant: '空置', other: '其他用途', unknown: '待确认',
          }[space.occupancy_status],
          '核验状态': space.verification_status === 'verified' ? '已核验' : '未逐项核验',
        };
        spaceRecords.push({
          ...shared,
          '租金阶段数': space.lease_steps?.length ?? 0,
          '原始文件': archive,
          '备注': protect(space.notes),
        });
        for (const [index, step] of (space.lease_steps ?? []).entries()) {
          rentRecords.push({
            ...shared,
            '租金阶段': index + 1,
            '开始日期': step.start === null ? null : protect(step.start),
            '结束日期': step.end === null ? null : protect(step.end),
            '表面租金(元/㎡/月)': num(step.face_rent_monthly),
            '月总租金(元/月)': num(step.monthly_total_rent),
            '阶段面积(㎡)': num(step.area_sqm),
            '原图计价单位': protect(step.unit),
          });
        }
      }
    }
  }
  return { floorRecords, spaceRecords, rentRecords, floorInputs };
}



/**
 * A native editable double-tower diagram, rather than a flattened record table
 * or an embedded screenshot. Each occupied segment is an Excel merged cell.
 * Unknown / uncovered floor area is kept neutral and is NEVER called vacant.
 */
export const STACKING_DIAGRAM_COLUMNS = 24;
export type StackingDiagramLayout = {
  rows: (string | number | null)[][];
  merges: { s: { r: number; c: number }; e: { r: number; c: number } }[];
  styles: Record<string, number>;
  heights: number[];
  widths: number[];
};

const diagramColumn = (index: number) => {
  let n = index + 1;
  let result = '';
  while (n > 0) {
    n -= 1;
    result = String.fromCharCode(65 + n % 26) + result;
    n = Math.floor(n / 26);
  }
  return result;
};

const diagramRef = (row: number, column: number) =>
  diagramColumn(column) + String(row + 1);

const diagramName = (space: PlanSpace) => space.tenant_name?.trim()
  || (space.occupancy_status === 'vacant' ? '空置'
    : space.occupancy_status === 'other' ? '其他用途'
      : space.occupancy_status === 'unknown' ? '待确认' : space.unit_code);

const diagramArea = (value: number | string | null | undefined) => {
  const area = num(value);
  return area === null ? '—' : area.toLocaleString('zh-CN', { maximumFractionDigits: 2 }) + '㎡';
};

/** Allocate at least one visible cell per recorded unit; remaining cells are proportional. */
function diagramWidths(weights: number[], capacity: number): number[] {
  if (!weights.length) return [];
  if (weights.length >= capacity) return weights.map((_, i) => i < capacity ? 1 : 0);
  const valid = weights.map(w => Math.max(w, 0.001));
  const sum = valid.reduce((a, b) => a + b, 0);
  const remaining = capacity - valid.length;
  const shares = valid.map(w => remaining * w / sum);
  const widths = shares.map(v => 1 + Math.floor(v));
  let extra = capacity - widths.reduce((a, b) => a + b, 0);
  shares.map((v, i) => ({ i, fraction: v - Math.floor(v) }))
    .sort((a, b) => b.fraction - a.fraction || a.i - b.i)
    .forEach(item => { if (extra > 0) { widths[item.i] += 1; extra -= 1; } });
  return widths;
}

export function createStackingDiagramLayout<S extends ExportableSpace>(
  input: ExportInput<S>,
): StackingDiagramLayout {
  const positions = Array.from({ length: Math.max(2, input.towers.length) },
    (_, index) => ({ floor: 27 * index + 1, area: 27 * index + 2, first: 27 * index + 3 }));
  const columns = 27 * positions.length;
  const towerRows = input.towers.map(tower => {
    const local = input.floors.filter(f => f.tower_id === tower.id);
    const floorIds = new Set(local.map(f => f.id));
    const localUnits = input.spaces.filter(s => floorIds.has(s.floor_id));
    const matched = selectFloorRows(local, localUnits,
      input.scope === 'all' ? 'all' : input.filter,
      input.scope === 'all' ? '' : input.search);
    const ids = new Set(matched.flatMap(item => item.spaces.map(space => space.id)));
    return { tower, floors: [...local].sort((a, b) => b.level_order - a.level_order),
      units: localUnits, visible: ids };
  });
  const height = Math.max(1, ...towerRows.map(t => t.floors.length));
  const rows: (string | number | null)[][] = Array.from({ length: height + 9 },
    () => Array.from({ length: columns }, () => null));
  const heights = rows.map(() => 27);
  const widths = Array.from({ length: columns }, () => 4.25);
  const merges: StackingDiagramLayout['merges'] = [];
  const styles: Record<string, number> = {};
  heights[0] = 32;
  heights[1] = 14;
  heights[2] = 21;
  heights[3] = 29;
  heights[4] = 28;
  widths[0] = 3;
  for (const pos of positions) {
    if (pos.floor > 1) widths[pos.floor - 1] = 4;
    widths[pos.floor] = 8;
    widths[pos.area] = 14;
  }
  const place = (row: number, start: number, end: number, value: string | number | null, style: number) => {
    rows[row][start] = value;
    for (let c = start; c <= end; c++) styles[diagramRef(row, c)] = style;
    if (end > start) merges.push({ s: { r: row, c: start }, e: { r: row, c: end } });
  };
  place(0, 1, columns - 1, protect(input.projectName) + '  ·  Stacking Plan', 1);
  place(2, 1, columns - 1, input.towers.map(t => protect(t.display_name)).join('  /  ') + '  ·  租赁堆叠图', 2);
  towerRows.forEach((group, index) => {
    const pos = positions[index];
    const end = pos.first + STACKING_DIAGRAM_COLUMNS - 1;
    place(3, pos.floor, end, protect(group.tower.display_name), 2);
    place(4, pos.floor, pos.floor, '楼层', 3);
    place(4, pos.area, pos.area, '建筑面积（㎡）', 3);
    place(4, pos.first, end, '租户 / 单元面积', 3);
    for (const [floorIndex, floor] of group.floors.entries()) {
      const row = 5 + floorIndex;
      heights[row] = Math.max(heights[row], 32);
      place(row, pos.floor, pos.floor,
        protect(floor.floor_code.startsWith('B') ? floor.floor_code : floor.floor_code + 'F'), 4);
      place(row, pos.area, pos.area, num(floor.floor_area_sqm), 10);
      const fullUnits = group.units.filter(s => s.floor_id === floor.id);
      const shown = fullUnits.filter(s => group.visible.has(s.id));
      if (!shown.length) {
        place(row, pos.first, end, '', 9);
        continue;
      }
      const layout = unitLayout(floor, shown, input.scope === 'visible');
      const parts = shown.map(s => ({ space: s, weight: layout.items.find(item => item.id === s.id)?.weight ?? 1 }));
      const remaining = layout.residual > 0.1 ? [{ space: null, weight: layout.residual }] : [];
      const allParts: { space: S | null; weight: number }[] = [...parts, ...remaining];
      const allocations = diagramWidths(allParts.map(p => p.weight), STACKING_DIAGRAM_COLUMNS);
      let col = pos.first;
      for (let k = 0; k < allParts.length && col <= end; k++) {
        const part = allParts[k];
        const width = allocations[k];
        if (!width) continue;
        if (!part.space) {
          place(row, col, Math.min(end, col + width - 1), '', 9);
        } else {
          const statusStyle = {
            occupied: 5, vacant: 6, other: 7, unknown: 8,
          }[part.space.occupancy_status];
          place(row, col, Math.min(end, col + width - 1),
            protect(diagramName(part.space) + ' · ' + diagramArea(part.space.area_sqm)), statusStyle);
        }
        col += width;
      }
      if (col <= end) place(row, col, end, '', 9);
    }
    // Merge only consecutive, confidently full-floor same-name labels.
    // This groups the picture, not the legal lease identity or underlying rows.
    const fullFloorTenant = (floor: PlanFloor) => {
      const units = group.units.filter(unit => unit.floor_id === floor.id
        && group.visible.has(unit.id));
      if (units.length !== 1) return null;
      const tenant = units[0];
      const area = num(tenant.area_sqm);
      const reference = num(floor.floor_area_sqm);
      if (tenant.occupancy_status !== 'occupied' || !tenant.tenant_name?.trim()
        || area === null || reference === null || Math.abs(area - reference) > 0.5) return null;
      return { name: tenant.tenant_name.trim(), area, level: floor.level_order };
    };
    for (let i = 0; i < group.floors.length;) {
      const first = fullFloorTenant(group.floors[i]);
      if (!first) { i += 1; continue; }
      let endIndex = i + 1;
      let totalArea = first.area;
      let previousLevel = first.level;
      while (endIndex < group.floors.length) {
        const next = fullFloorTenant(group.floors[endIndex]);
        if (!next || next.name.toLocaleLowerCase() !== first.name.toLocaleLowerCase()
          || next.level !== previousLevel - 1) break;
        totalArea += next.area;
        previousLevel = next.level;
        endIndex += 1;
      }
      if (endIndex - i > 1) {
        const firstRow = 5 + i;
        const lastRow = 5 + endIndex - 1;
        for (let k = merges.length - 1; k >= 0; k--) {
          const m = merges[k];
          if (m.s.r >= firstRow && m.e.r <= lastRow
            && m.s.c >= pos.first && m.e.c <= end) merges.splice(k, 1);
        }
        rows[firstRow][pos.first] = protect(first.name + ' · ' +
          totalArea.toLocaleString('zh-CN', { maximumFractionDigits: 2 }) + '㎡');
        for (let k = firstRow + 1; k <= lastRow; k++) rows[k][pos.first] = null;
        merges.push({ s: { r: firstRow, c: pos.first }, e: { r: lastRow, c: end } });
      }
      i = endIndex;
    }
  });
  const legendRow = height + 6;
  heights[legendRow] = 26;
  place(legendRow, 1, 4, '已租', 5);
  place(legendRow, 5, 8, '空置', 6);
  place(legendRow, 9, 13, '其他用途', 7);
  place(legendRow, 14, 18, '待确认', 8);
  return { rows, merges, styles, heights, widths };
}

const floorHeaders = [
  '项目', '楼座', '楼层', '楼层用途', '数据截至', '来源',
  '楼层参考面积(㎡)', '已录入单元总面积(㎡)', '本次导出单元面积(㎡)',
  '完整来源已租面积(㎡)', '完整来源空置面积(㎡)', '面积待核差额(㎡)',
  '超额面积(㎡)', '面积未知单元数', '单元数(导出范围)', '楼层空置率',
];

const sumKnown = (numbers: (number | null)[]) => {
  const known = numbers.filter((number): number is number => number !== null);
  return known.length ? known.reduce((sum, number) => sum + number, 0) : null;
};

function addStackingSummaryFormulas<S extends ExportableSpace>(
  workbook: ReturnType<typeof createWorkbook>,
  summary: ReturnType<typeof addSheet>,
  detail: ReturnType<typeof addSheet>,
  records: ReturnType<typeof createStackingExcelRecords<S>>,
  scope: 'visible' | 'all',
) {
  // Filtered reports retain the full-floor vacancy basis without exposing any
  // omitted tenants. The unfiltered report recalculates straight from details.
  const basisRows: ExcelRow[] = [['单元面积（㎡）', '租赁状态']];
  const knownByColumn = new Map<string, (number | null)[]>();
  const remember = (column: string, result: number | null) => {
    const values = knownByColumn.get(column) ?? [];
    values.push(result);
    knownByColumn.set(column, values);
  };
  let currentDetailRow = 2;
  const empty = 'IFERROR("","")';
  const ref = (sheet: string, column: string, first: number, length: number) =>
    "'" + sheet + "'!" + column + first + ':' + column + (first + length - 1);
  for (const [index, { complete, visible }] of records.floorInputs.entries()) {
    const row = index + 2;
    const full = scope === 'all';
    const first = full ? currentDetailRow : basisRows.length + 1;
    const visibleArea = visible.length ? ref(detail.name, 'I', currentDetailRow, visible.length) : null;
    const statusFor = { occupied: '已租', vacant: '空置', other: '其他用途', unknown: '待确认' };
    if (!full) complete.forEach(space => basisRows.push([num(space.area_sqm), statusFor[space.occupancy_status]]));
    currentDetailRow += visible.length;
    const completeArea = complete.length ? ref(full ? detail.name : '完整面积口径', full ? 'I' : 'A', first, complete.length) : null;
    const completeStatus = complete.length ? ref(full ? detail.name : '完整面积口径', full ? 'J' : 'B', first, complete.length) : null;
    const recordedArea = sumKnown(complete.map(space => num(space.area_sqm)));
    const floorArea = records.floorRecords[index][floorHeaders[6]] as number | null;
    const write = (column: string, formula: string, result: number | null, format: string = formats.currency) => {
      writeFormulaCell(summary.getCell(column + row), formula, result, format);
      remember(column, result);
    };
    write('H', completeArea ? safeSumFormula(completeArea) : empty, recordedArea);
    write('I', visibleArea ? safeSumFormula(visibleArea) : empty, sumKnown(visible.map(space => num(space.area_sqm))));
    const sumStatus = (column: string, status: 'occupied' | 'vacant') => {
      const selected = complete.filter(space => space.occupancy_status === status);
      const result = selected.length ? sumKnown(selected.map(space => num(space.area_sqm)).filter(value => value !== 0))
        : recordedArea === null ? null : 0;
      const label = '"' + statusFor[status] + '"';
      const formula = completeArea && completeStatus
        ? 'IFERROR(IF(COUNT(' + completeArea + ')=0,"",IF(AND(COUNTIF(' + completeStatus + ',' + label
          + ')>0,COUNTIFS(' + completeStatus + ',' + label + ',' + completeArea + ',">0")=0),"",SUMIF('
          + completeStatus + ',' + label + ',' + completeArea + '))),"")'
        : empty;
      write(column, formula, result);
      return result;
    };
    sumStatus('J', 'occupied');
    const vacant = sumStatus('K', 'vacant');
    const rate = vacant !== null && floorArea && complete.every(space =>
      space.occupancy_status !== 'unknown'
      && (space.occupancy_status !== 'vacant' || (num(space.area_sqm) ?? 0) > 0))
      ? vacant / floorArea : null;
    const rateFormula = completeArea && completeStatus
      ? 'IFERROR(IF(AND(ISNUMBER(K' + row + '),ISNUMBER(G' + row + '),G' + row
        + '>0,COUNTIF(' + completeStatus + ',"待确认")=0,COUNTIFS(' + completeStatus + ',"空置",'
        + completeArea + ',">0")=COUNTIF(' + completeStatus + ',"空置")),K' + row + '/G' + row + ',""),"")'
      : empty;
    write('P', rateFormula, rate, formats.precisePercent);
    for (const [column, header] of [['G', 6], ['L', 11], ['M', 12], ['N', 13], ['O', 14]] as const) {
      remember(column, records.floorRecords[index][floorHeaders[header]] as number | null);
    }
  }
  if (scope !== 'all') {
    const basis = addSheet(workbook, '完整面积口径', basisRows);
    basis.state = 'hidden';
  }

  const last = records.floorRecords.length + 1;
  const total = last + 1;
  const totalRow = summary.getRow(total);
  totalRow.height = 26;
  totalRow.getCell(1).value = scope === 'all' ? '整楼总计' : '所列楼层合计';
  for (let c = 1; c <= floorHeaders.length; c++) styleCell(totalRow.getCell(c), 'total', c >= 7);
  for (const column of 'GHIJKLMNO') {
    writeFormulaCell(summary.getCell(column + total),
      last > 1 ? safeSumFormula(column + '2:' + column + last) : empty,
      sumKnown(knownByColumn.get(column) ?? []), 'NO'.includes(column) ? formats.integer : formats.currency);
  }
  const totalArea = sumKnown(knownByColumn.get('G') ?? []);
  const totalVacant = sumKnown(knownByColumn.get('K') ?? []);
  const hasAllRates = last > 1 && knownByColumn.get('P')?.every(value => value !== null);
  const totalRate = last > 1
    ? 'IFERROR(IF(COUNT(P2:P' + last + ')=' + (last - 1) + ','
      + safeDivideFormula('K' + total, 'G' + total) + ',""),"")'
    : empty;
  writeFormulaCell(summary.getCell('P' + total), totalRate,
    hasAllRates && totalArea && totalVacant !== null ? totalVacant / totalArea : null, formats.precisePercent);
}

/**
 * Single workbook constructor used by the actual download path and binary tests.
 * This keeps filters, source disclosure and spreadsheet structure in one place.
 */
export function buildStackingWorkbook<S extends ExportableSpace>(
  input: ExportInput<S>,
) {
  const records = createStackingExcelRecords(input);
  const workbook = createWorkbook();
  const diagram = createStackingDiagramLayout(input);
  const sheet = addSheet(workbook, '楼宇租赁堆叠图', diagram.rows, {
    widths: diagram.widths, headerRow: 5, roles: { 1: 'title', 3: 'group', 4: 'group' },
  });
  diagram.heights.forEach((height, i) => { sheet.getRow(i + 1).height = height; });
  const fills: Record<number, string> = { 5: 'DCEAF4', 6: 'EEF1F5', 7: 'E6EFE7', 8: 'F6EDDB', 9: 'F2F5F8' };
  for (const [address, style] of Object.entries(diagram.styles)) {
    const cell = sheet.getCell(address);
    if (style === 4) styleCell(cell, 'total');
    if (style >= 3) cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    if (fills[style]) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF' + fills[style] } };
  }
  for (const { s, e } of diagram.merges) sheet.mergeCells(s.r + 1, s.c + 1, e.r + 1, e.c + 1);
  Object.assign(sheet.pageSetup, {
    paperSize: 8, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 1,
    margins: { left: 0.25, right: 0.25, top: 0.4, bottom: 0.4, header: 0.15, footer: 0.15 },
  });

  const addDetails = (rows: Record<string, string | number | null>[], name: string, headers: string[]) =>
    addRecords(workbook, name, rows, rows.length ? undefined : headers);
  const summary = addSheet(workbook, '楼层汇总',
    [floorHeaders, ...records.floorRecords.map(record => floorHeaders.map(header => record[header]))],
    { autoFilter: true, freezeColumns: 3, widths: [22, 16, 12, 14, 14, 24, 21, 21, 21, 21, 21, 19, 16, 16, 16, 15] });
  const detail = addDetails(records.spaceRecords, '空间租赁明细', [
    '项目', '楼座', '楼层', '楼层用途', '数据截至', '来源', '单元', '租户 / 用途', '单元面积(㎡)', '来源标注状态',
  ]);
  addStackingSummaryFormulas(workbook, summary, detail, records, input.scope);
  addDetails(records.rentRecords, '租金阶段明细',
    ['项目', '楼座', '楼层', '单元', '租金阶段', '开始日期', '结束日期',
      '表面租金(元/㎡/月)', '月总租金(元/月)']);
  const label = {
    all: '全部状态', occupied: '已租', vacant: '空置',
    other: '其他用途', unknown: '待确认',
  }[input.filter];
  const scopeDescription = input.scope === 'all' ? '全部已建模单元'
    : '当前筛选（状态：' + label + '；搜索：' + (input.search.trim() || '无') + '）';
  addSheet(workbook, '口径与来源', [
    ['项目说明', '具体内容'],
    ['项目', protect(input.projectName)],
    ['楼座', input.towers.map(t => protect(t.display_name)).join('、')],
    ['来源资料截至日期', input.sourceDate ?? '未知'],
    ['来源资料标题', protect(input.sourceTitle)],
    ['导出范围', protect(scopeDescription)],
    ['核验状态', '租户、租期、状态与面积按来源录入；明细列记录逐项核验状态'],
    ['空置与面积', '标注空置不代表可立即出租；未知面积、楼层差额不得直接推定为空置'],
    ['空置率', '空置单元面积除以楼层参考面积。参考面积、单元状态或空置单元面积缺失时，楼层及整楼空置率留空；空置面积仍汇总已知部分。'],
    ['租金口径', '原图表面月租金与月总租金分别列示，均不等于净有效租金'],
    ['原始文件', input.originalArchived ? '已私有归档' : '尚未归档'],
  ], { widths: [27, 92] });
  return workbook;
}
