import { readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import { evidence, record } from './phase08-runtime.mjs';

const read = name => JSON.parse(readFileSync(name, 'utf8'));
const batch = read('docs/building-photos/2026-11-05-batch.json');
const receipts = read('docs/building-photos/2026-11-05-upload-receipts.json').receipts;
const media = read('src/lib/media-library/manifest.snapshot.json').assets;
const footprints = read('public/data/building_footprints_report.json');
const inventory = [...footprints.matched_buildings.map(b => b.name), ...footprints.unmatched_buildings];
const photos = batch.photos.filter(photo => photo.photo_kind === 'exterior' && receipts.some(r =>
  r.id === photo.id && r.sha256 === photo.sha256 && r.storage_path === photo.storage_path && r.verified && r.signed_read_verified));
const known = new Set(photos.map(photo => photo.building_id));
const norm = value => value.normalize('NFKC').replace(/\s+/g, '').toLowerCase();
const names = new Set([...photos.map(p => p.building_name), '裕阜商务中心', '玉渊潭640'].map(norm));
const unconfirmed = inventory.filter(name => !names.has(norm(name)));
const research = 'data/submarket-research/2026-12-03/';
const markets = readdirSync(research).filter(f => f.endsWith('.json')).map(f => read(research + f));
const rows = markets.map(({ market, projects }) => {
  const ids = [...new Set(projects.map(p => p.buildingId).filter(Boolean))];
  return { market, projects: projects.length, ids, missing: ids.filter(id => !known.has(id)), noId: projects.filter(p => !p.buildingId).length };
});
const quarterly = 'private/quarterly-research/source/';
const editions = readdirSync(quarterly).filter(name => /^\d{4}Q[1-4]$/.test(name)).sort();
const packs = editions.map(id => {
  const dir = quarterly + id + '/季度内容包/';
  const json = dir + 'q' + id.at(-1) + '.json';
  return { id, html: existsSync(quarterly + '../' + id + '.html'), meta: read(dir + 'metadata.json'),
    pack: existsSync(json) ? read(json).pack : null };
});
const metrics = packs.flatMap(p => [...p.pack?.metrics ?? [], ...p.pack?.prior_disclosed ?? []]);
const byQuarter = packs.map(({ id, html, meta, pack }) => {
  const values = metrics.filter(m => m.period === id);
  const reported = values.filter(m => m.rent != null && m.vacancy != null && m.value_status?.rent === 'reported' && m.value_status?.vacancy === 'reported');
  return { id, html, independent: !!pack, reference: meta.supporting_data_edition,
    areas: [...new Set(reported.map(v => v.area))], absent: rows.filter(r => !reported.some(v => v.area === r.market)).map(r => r.market) };
});
const sql = `begin transaction read only;
with scope as (
  select id,name,submarket from public.buildings
  where is_active and tracking_scope='tracked' and merged_into_id is null
), periods as (
  select y,q from (values (2026,2),(2026,3)) t(y,q)
), photos as (
  select building_id,
    count(*) filter (where photo_kind='exterior') as exterior,
    count(*) filter (where photo_kind='interior') as interior,
    count(*) filter (where photo_kind='exterior' and storage_path is not null and sha256 is not null) as copies
  from public.building_photos where status='ready' group by building_id
)
select s.submarket,s.name,s.id,p.y,p.q,coalesce(f.exterior,0) as exterior,
  coalesce(f.interior,0) as interior,coalesce(f.copies,0) as copies,
  m.building_id is null as missing_quarter,m.net_effective_rent is null as missing_rent,
  m.vacancy_rate is null as missing_vacancy
from scope s cross join periods p
left join photos f on f.building_id=s.id
left join public.building_metrics m on m.building_id=s.id and m.record_year=p.y and m.record_quarter=p.q
  and m.is_locked and not m.is_draft
where coalesce(f.copies,0)=0 or coalesce(f.interior,0)=0 or m.net_effective_rent is null or m.vacancy_rate is null
order by s.submarket,s.name,p.y,p.q;
rollback;`;
const ids = new Set(rows.flatMap(row => row.ids));
const gaps = new Set(rows.flatMap(row => row.missing));
const description = [
  '# 楼宇实景图与季度数据缺口盘点清单', '',
  '先核对 ' + gaps.size + ' 个代表项目的外观图，再补齐逐栋、逐季的租金与空置率。仓库证据只覆盖历史批次和研究资料，线上缺口需按文末 SQL 核实。',
  '', '## 楼宇实景图', '',
  '- 2026-11-05 批次有 ' + batch.photos.length + ' 张外观图，' + photos.length + ' 张通过图片编号、路径、摘要及签名读取回执比对，涉及 ' + known.size + ' 栋。另有裕阜商务中心、玉渊潭640 两处早期试点，仅在名称比对中计入。',
  '- ' + photos.filter(p => Math.max(p.width, p.height) < 1000).length + ' 张外观图长边不足 1,000 像素，优先补高清图。11 月 9 日入口和大堂试点的 5 张候选未取得复用许可，暂不计入。',
  '- 媒体清单有 ' + media.length + ' 张素材，含商圈素材 ' + media.filter(a => a.category === 'beijing-submarkets').length + ' 张。具备明确楼宇编号的素材有 ' + media.filter(a => a.buildingId || a.building_id).length + ' 张。主题图不可替代单栋实景。',
  '', '### 各商圈代表项目与外观照片回执', '',
  '2026-12-03 研究包覆盖 ' + rows.length + ' 个商圈、' + ids.size + ' 个去重楼宇编号。下表以编号精确匹配，便于资料管理员逐项定位。',
  '', '| 商圈 | 代表项目 | 已匹配 | 待核对 | 缺少楼宇编号 |', '|---|---:|---:|---:|---:|',
  ...rows.map(r => '| ' + [r.market, r.projects, r.ids.length - r.missing.length, r.missing.length, r.noId].join(' | ') + ' |'),
  '', '## 季度数据', '',
  ...byQuarter.map(q => '- **' + q.id + '**　' + (q.html ? '有成稿。' : '缺少成稿。') + (q.independent ? '有独立指标包。' : '未见独立指标包，引用 ' + q.reference + ' 的披露记录。')
    + '租金和空置率同时有披露标记的区域为 ' + q.areas.length + ' 个，含全市等汇总口径。研究包中未按同名单列的商圈有 ' + (q.absent.join('、') || '无') + '。'),
  '- 2019Q1 至 2026Q1 的示意序列不计入正式季度数据。商圈汇总无法证明逐栋覆盖，尚未完结的季度也未按缺报处理。',
  '', '## 待核对明细', '',
  '### 代表项目编号', '', ...rows.filter(r => r.missing.length).map(r => '- ' + r.market + '　' + r.missing.join('、')),
  '', '### 楼宇轮廓清单中尚未匹配照片的名称', '',
  '轮廓报告含 ' + inventory.length + ' 条楼名，' + unconfirmed.length + ' 条未按名称匹配到上述回执或试点。别名、分座及更名均可能导致漏配。该名单与上面的编号清单有重合，不可相加。', '',
  ...Array.from({ length: Math.ceil(unconfirmed.length / 6) }, (_, i) => '- ' + unconfirmed.slice(i * 6, i * 6 + 6).join('、')),
  '', '## 生产上线前只读自查', '',
  '由具备查询权限的维护人员核对在追楼宇、已就绪照片和已锁定的正式季度记录。空值与零分开处理。私有副本的实际可读性和复用许可需另行核实。', '',
  '```sql', sql, '```', '',
  '来源为 public/data/building_footprints_report.json、docs/building-photos/、src/lib/media-library/manifest.snapshot.json、' + research + ' 与 ' + quarterly + '。', '',
].join('\n');
writeFileSync(evidence + '/../data-gaps.md', description);
writeFileSync(evidence + '/data-gaps.sql', sql + '\n');
record('data-gaps', { footprints: inventory.length, verifiedPhotos: photos.length, unconfirmed, markets: rows, byQuarter, representativeIds: ids.size, gaps: gaps.size });
