type Metric = {
  record_year: number;
  record_quarter: number;
  is_draft?: boolean | null;
  total_area?: unknown;
};

export function validArea(value: unknown): number {
  const area = typeof value === 'string' ? Number(value) : value;
  return typeof area === 'number' && Number.isFinite(area) && area > 0 ? area : 0;
}

export function formatArea(value: unknown) {
  const area = validArea(value);
  return area ? area.toLocaleString('zh-CN', { maximumFractionDigits: 10 }) : '未知';
}

// Only the immediately preceding quarter is a comparison, even if an older
// quarter supplies the last usable denominator.
export function resolveStockArea(master: unknown, history: readonly Metric[], lastYear: number, lastQuarter: number) {
  const masterArea = validArea(master);
  const lastPeriod = lastYear * 4 + lastQuarter;
  let period = 0;
  let historicalArea = 0;
  for (const metric of history) {
    if (!Number.isInteger(metric.record_year) || ![1, 2, 3, 4].includes(metric.record_quarter)) continue;
    const key = metric.record_year * 4 + metric.record_quarter;
    const area = validArea(metric.total_area);
    if (metric.is_draft === true || !area || !(key <= lastPeriod && key > period)) continue;
    period = key;
    historicalArea = area;
  }
  return {
    totalArea: masterArea || historicalArea,
    differentPreviousArea: masterArea && period === lastPeriod && historicalArea !== masterArea ? historicalArea : null,
  };
}

export function resolveAdminArea(
  projectArea: unknown, prior: { total_area?: unknown } | undefined,
  previous: { total_area?: unknown; is_draft?: boolean | null } | null, future: boolean,
) {
  const master = validArea(projectArea);
  const submitted = validArea(prior?.total_area);
  if (future) return { totalArea: submitted || master, correctArea: false };
  const reference = previous?.is_draft === true ? 0 : validArea(previous?.total_area);
  return {
    totalArea: master || submitted || reference,
    correctArea: Boolean(prior && master && master !== submitted),
  };
}

type BuildingArea = { id: string; total_area?: unknown };

export function verifiedMasterAreas(displayed: readonly BuildingArea[], latest: readonly BuildingArea[]) {
  const areas = new Map(latest.map(row => [row.id, validArea(row.total_area)]));
  if (areas.size !== latest.length || areas.size !== displayed.length || displayed.some(row => !areas.has(row.id))) {
    throw new Error('部分楼宇的主档面积无法核实，请重试或核对填报范围。');
  }
  return areas;
}

export function changedMasterAreas(
  displayed: readonly BuildingArea[], latest: readonly BuildingArea[], opened?: ReadonlyMap<string, number>,
) {
  const areas = verifiedMasterAreas(displayed, latest);
  return displayed.filter(row => {
    const current = areas.get(row.id);
    return validArea(row.total_area) !== current || (opened?.has(row.id) && opened.get(row.id) !== current);
  });
}
