import { z } from 'zod';

const MAX_AREA = 1_000_000;
export const IMPORT_ROW_LIMIT = 500;
const level = z.number().int().min(-20).max(200).refine(value => value !== 0);
const name = z.string().trim().min(1).max(20).refine(value => !/[\p{Cc}]/u.test(value));
const area = z.number().min(0.01).max(MAX_AREA)
  .refine(value => Math.abs(value - Math.round(value * 100) / 100) < 1e-9);
const status = z.enum(['occupied', 'vacant', 'other', 'unknown']);

export const requestSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('create_tower'), tower: name, start: level, end: level,
    skip: z.array(level).max(200), floorArea: area,
  }).strict(),
  z.object({
    action: z.literal('import_units'), rows: z.array(z.object({
      tower: name, level, floorArea: area.nullable(), unit: z.string().trim().min(1).max(50),
      area: area.nullable(), status, tenant: z.string().trim().max(200),
      notes: z.string().trim().max(1000),
    }).strict()).min(1).max(IMPORT_ROW_LIMIT),
  }).strict(),
]);

export type Initialization = z.infer<typeof requestSchema>;
export type ImportUnit = Extract<Initialization, { action: 'import_units' }>['rows'][number];
const unitSchema = requestSchema.options[1].shape.rows.element;

type Existing = {
  towers: { id: string; code: string; display_name: string }[];
  floors: { id: string; tower_id: string; floor_code: string; floor_area_sqm: number | string | null }[];
  spaces: { floor_id: string; unit_code: string }[];
};
export type PreviewRow = {
  row: number;
  label: string;
  data: ImportUnit | null;
  error?: string;
};

export const floorCode = (value: number) => value < 0 ? 'B' + -value : String(value);

export function readFloorLevel(input: string) {
  const value = input.trim().toUpperCase();
  if (/^B[1-9]\d*$/.test(value)) return -Number(value.slice(1));
  return /^-?[1-9]\d*F?$/.test(value) ? Number(value.replace(/F$/, '')) : NaN;
}

export function readRequestedFloors(start: number, end: number, skip: number[]) {
  if (start > end || skip.some(n => n < start || n > end)) return [];
  const floors = [];
  for (let n = start; n <= end; n++) if (n !== 0 && !skip.includes(n)) floors.push(n);
  return floors;
}

const lower = (value: string) => value.toLowerCase();
const pair = (...parts: (string | number)[]) => JSON.stringify(parts);

export function checkImportRows(rows: PreviewRow[], existing: Existing): PreviewRow[] {
  const knownUnits = new Set(existing.spaces.map(s => pair(s.floor_id, lower(s.unit_code))));
  const existingFloors = new Map(existing.floors.map(f => [pair(f.tower_id, f.floor_code), f]));
  const plannedArea = new Map<string, number>();
  const seen = new Set<string>();
  return rows.map(row => {
    if (!row.data || row.error) return row;
    const { tower, level, unit, floorArea } = row.data;
    const byCode = existing.towers.find(t => lower(t.code) === lower(tower));
    const matches = byCode ? [byCode] : existing.towers.filter(t => [t.code, t.display_name].some(value => lower(value) === lower(tower)));
    if (matches.length > 1) return { ...row, error: '楼座名称对应多个楼座，请填写楼座编号' };
    const towerKey = matches[0]?.id ?? lower(tower);
    const key = pair(towerKey, level);
    const unitKey = pair(towerKey, level, lower(unit));
    const knownFloor = existingFloors.get(pair(towerKey, floorCode(level)));
    if (knownFloor && knownUnits.has(pair(knownFloor.id, lower(unit)))) return { ...row, error: '该单元已存在' };
    if (seen.has(unitKey)) return { ...row, error: '表内单元重复' };
    if (floorArea !== null && knownFloor && (knownFloor.floor_area_sqm === null || Number(knownFloor.floor_area_sqm) !== floorArea)) {
      return { ...row, error: '楼层面积与现有记录不一致' };
    }
    if (floorArea !== null && plannedArea.has(key) && plannedArea.get(key) !== floorArea) {
      return { ...row, error: '同一楼层填写了不同面积' };
    }
    if (floorArea !== null) plannedArea.set(key, floorArea);
    seen.add(unitKey);
    return row;
  });
}

export const IMPORT_HEADERS = ['楼座', '楼层', '楼层面积（㎡）', '单元', '单元面积（㎡）', '租赁状态', '租户 / 用途', '备注'];
export const IMPORT_SHEET = '楼层与单元';
export const IMPORT_STATUS = { occupied: '已租', vacant: '空置', other: '其他用途', unknown: '待确认' } as const;

function decimal(value: string) {
  if (!value) return null;
  return /^\d+(\.\d{1,2})?$/.test(value) ? Number(value) : NaN;
}

export function parseImportRow(row: number, values: unknown[]): PreviewRow {
  if (values.some(value => value != null && typeof value !== 'number' && typeof value !== 'string')) {
    return { row, label: '单元格格式有误', data: null, error: '请将公式和链接转换为普通文本或数值' };
  }
  const [tower = '', label = '', floorArea = '', unit = '', unitArea = '', state = '', tenant = '', notes = ''] =
    values.map(value => String(value ?? '').trim());
  const display = [tower, label, unit].filter(Boolean).join(' · ') || '未填写识别信息';
  const occupancy = Object.entries(IMPORT_STATUS).find(([, localized]) => localized === state)?.[0];
  const parsed = unitSchema.safeParse({
    tower, level: readFloorLevel(label), floorArea: decimal(floorArea), unit, area: decimal(unitArea),
    status: !state ? 'unknown' : occupancy, tenant, notes,
  });
  if (parsed.success) return { row, label: display, data: parsed.data };
  const messages: Record<string, string> = {
    tower: '填写楼座名称（最多 20 字）',
    level: '核对楼层编号',
    floorArea: '核对楼层面积',
    unit: '填写单元名称（最多 50 字）',
    area: '核对单元面积',
    status: '核对租赁状态',
    tenant: '租户名称过长',
    notes: '备注过长',
  };
  const error = parsed.error.issues.map(issue => messages[String(issue.path[0])]).filter(Boolean).join('，');
  return { row, label: display, data: null, error };
}
