import { createBidPage } from '../bid-pages';
import { createCommercialTemplate } from '../commercial-templates';
import { pitchLocationFromCandidates } from '../location-catalog';
import { pitchCopy, type PitchLanguage } from '../locale';
import { pitchDeckSchema } from '../types';

export async function batch31Deck(language: PitchLanguage = 'zh') {
  const tr = (zh: string, en: string) => pitchCopy(language, zh, en);
  const renewal = createBidPage('renewal-relocation', 'renewal', language);
  const mep = createBidPage('mep-esg', 'mep', language);
  const spread = createBidPage('monograph-spread', 'spread', language);
  if (renewal.kind !== 'renewal-relocation' || mep.kind !== 'mep-esg' || spread.kind !== 'monograph-spread') throw new Error('模板类型不匹配');
  renewal.title = tr('搬迁的三年净支出更低', 'Relocation lowers the three-year cost');
  renewal.plans[0] = { ...renewal.plans[0], occupancy: 1320, fitOut: 265, disruption: 40, incentives: 85 };
  renewal.plans[1] = { ...renewal.plans[1], occupancy: 1000, fitOut: 450, disruption: 70, incentives: 166 };
  renewal.sourceNote = tr('示例测算 · 两方案均按 36 个月，含搬迁及停工成本', 'Illustrative 36-month costs, including move and downtime');
  mep.title = tr('新风、候梯与认证决定带看顺序', 'Air, lift wait and certification set tour priorities');
  mep.buildings = [tr('候选楼宇 A', 'Building A'), tr('候选楼宇 B', 'Building B'), tr('候选楼宇 C', 'Building C')];
  mep.preferred = 0;
  mep.rows = [
    { label: tr('净高', 'Clear height'), values: ['2.9 m', '2.7 m', '2.8 m'] },
    { label: tr('空调及新风', 'HVAC & fresh air'), values: ['45 m³/h · p', '30 m³/h · p', '36 m³/h · p'] },
    { label: tr('早高峰候梯', 'Peak lift wait'), values: [tr('约 30 秒', '≈30 sec'), tr('约 55 秒', '≈55 sec'), tr('约 45 秒', '≈45 sec')] },
    { label: tr('承重及配电', 'Load & power'), values: ['3.5 kN/m² · 100 VA/m²', '3.0 kN/m² · 80 VA/m²', '3.0 kN/m² · 90 VA/m²'] },
    { label: 'LEED · WELL', values: [tr('铂金 / 金级', 'Platinum / Gold'), tr('金级 / —', 'Gold / —'), tr('金级 / 银级', 'Gold / Silver')] },
  ];
  mep.verification = tr('工作日 9 点实测低区候梯，核对新风实测值及认证证书',
    'Time the low-zone lifts at 9 am and check airflow readings and certificates');
  mep.sourceNote = tr('示例规格', 'Illustrative specifications');
  spread.title = tr('建国商务中心', 'Jianguo Business Centre');
  spread.positioning = tr('北京 CBD · 总部办公', 'Beijing CBD · Headquarters offices');
  spread.facts = spread.facts.map((fact, i) => ({ ...fact, value: ['2,350 m²', '3.0 m', '2026', tr('LEED 金级', 'LEED Gold')][i] })) as typeof spread.facts;
  spread.sourceNote = tr('示例楼宇与图片', 'Illustrative building and photography');

  const candidates = [
    { name: tr('国贸三期 A 座', 'China World Tower A'), lng: 116.458154, lat: 39.912298 },
    { name: tr('中信大厦', 'CITIC Tower'), lng: 116.466276, lat: 39.912916 },
    { name: tr('嘉里中心', 'Kerry Centre'), lng: 116.45963, lat: 39.914045 },
  ];
  const catalog = await pitchLocationFromCandidates(candidates, language);
  const location = {
    ...createCommercialTemplate('location-schematic', 'location', tr('国贸与金台夕照覆盖三栋候选楼宇', 'Guomao and Jintai Xizhao serve the shortlist')),
    ...catalog,
    routes: catalog.routes.slice(0, 2).map(route => ({ ...route,
      points: route.points.map(stop => ({
        ...stop, station: stop.lat === undefined || stop.lng === undefined ? undefined
          : stop.lat > 39.916 && stop.lat < 39.917 ? tr('金台夕照', 'Jintai Xizhao')
          : stop.lat > 39.908 && stop.lat < 39.910 && stop.lng > 116.459 && stop.lng < 116.463 ? tr('国贸', 'Guomao') : undefined,
      })),
    })),
    commuteRings: [{ ...candidates[0], radiusMeters: 700, mode: 'walk', minutes: 10 },
      { ...candidates[0], radiusMeters: 1250, mode: 'metro', minutes: 15 }],
    insights: [
      { heading: tr('国贸三期 A 座', 'China World Tower A'), body: tr('优先核对国贸站至大堂的早高峰动线', 'Check peak-hour access from Guomao to the lobby') },
      { heading: tr('嘉里中心与中信大厦', 'Kerry Centre and CITIC Tower'), body: tr('带看时从金台夕照站分两路实走', 'Walk both approaches from Jintai Xizhao during the tour') },
    ],
    commutes: [{ label: tr('通勤圈口径', 'Catchment basis'), value: tr('直线半径', 'Straight-line radius') }],
    sourceNote: tr('楼宇和站点采用北京地图目录坐标 · 通勤半径为示例', 'Beijing map directory coordinates · Illustrative radii'),
  };
  return pitchDeckSchema.parse({ title: tr('北京办公选址四页样稿', 'Beijing office selection'), themeId: 'warm-atelier', language,
    slides: [renewal, mep, spread, location] });
}
