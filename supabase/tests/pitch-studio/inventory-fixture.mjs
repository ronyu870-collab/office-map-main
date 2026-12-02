import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { ADMIN } from './database.mjs';

export async function installPitchInventoryFixture(db) {
  const migrations = [
    '20261030025403_historical_project_materials.sql',
    '20261030080736_historical_material_data_only.sql',
    '20261105073001_support_word_project_originals.sql',
  ];
  for (const file of migrations) {
    await db.setup.query(await readFile(new URL('../../migrations/' + file, import.meta.url), 'utf8'));
  }
}

export async function grantPitchInventory(db, actor = ADMIN, maxAgeDays = 14) {
  await db.setup.query(`
    insert into private.pitch_proposal_inventory_grants(user_id,valid_until,granted_by,max_age_days)
    values($1,clock_timestamp()+interval '1 day',$2,$3)
    on conflict(user_id) do update set enabled=true,valid_until=excluded.valid_until,max_age_days=excluded.max_age_days
  `, [actor, ADMIN, maxAgeDays]);
}

export async function insertPitchInventoryBuilding(db, city, submarket = 'CBD') {
  const id = randomUUID();
  await db.setup.query("insert into public.buildings(id,name,city,submarket,grade) values($1,$2,$3,$4,'A')",
    [id, '隔离销控楼宇 ' + id.slice(0, 8), city, submarket]);
  return id;
}

export async function insertPitchInventoryMaterial(db, buildingId, {
  ageDays = 0, series = 'availability', status = 'ready', asOf = true, dateConfirmed = true,
  details = [{ floor_unit: '10A', area_sqm: 650, area_basis: '建筑面积', asking_rent: 230,
    management_fee: 0, rent_basis: 'month', rent_unit: 'sqm', availability_status: '空置', price_note: '报价不含物业费' }],
} = {}) {
  const id = randomUUID();
  const hash = createHash('sha256').update(id).digest('hex');
  const { rows: [{ material_date: date }] } = await db.setup.query(
    "select ((statement_timestamp() at time zone 'Asia/Shanghai')::date-$1::integer)::text material_date", [ageDays]);
  const extraction = {
    schema_version: 2,
    source_timing: {
      as_of: asOf ? { value: date, evidence: '隔离数据截至日期' } : null,
      received: { value: date, evidence: '隔离资料收到日期' },
      document_date_evidence: '隔离文档首页日期',
    },
    extraction: { method: 'codex-document', reviewed: true, user_date_confirmed: dateConfirmed, source_sha256: hash, uncertainties: [] },
  };
  await db.setup.query(`
    insert into public.building_sales_materials
      (id,building_id,title,document_date,source,original_name,storage_path,mime_type,file_size,source_sha256,extraction_sha256,
      extraction,series_key,data_date,details,status,published_at,archived_at)
    values($1,$2,'隔离业主销控',$3,'合成业主','synthetic.pdf',$4,'application/pdf',10,$5,$5,
      $6,$7,$8,$9,$10,case when $10<>'pending' then clock_timestamp() end,case when $10='archived' then clock_timestamp() end)
  `, [id, buildingId, date, buildingId + '/' + id + '/original.pdf', hash, extraction, series,
    asOf ? date : null, JSON.stringify(details), status]);
  return id;
}

export function pitchInventoryPin(coverage, row, scope) {
  return {
    id: 'proposal-inventory',
    entityId: row.buildingId,
    binding: {
      domain: 'business', policyVersion: 'pitch-inventory/1', permissionRevision: coverage.permissionRevision,
      dataVersion: row.version, dataAsOf: row.dataAsOf, disclosure: 'internal',
    },
    results: [],
    inventory: {
      scope, materialId: row.materialId, rowIndex: row.rowIndex, version: row.version,
      dataAsOf: row.dataAsOf, validThrough: row.validThrough,
    },
  };
}

export function pitchInventorySource(row) {
  return {
    id: randomUUID(), kind: 'record', label: row.sourceLabel, recordId: row.materialId,
    locator: 'building_sales_materials/' + row.materialId + '/' + row.rowIndex,
    version: row.version, sha256: row.version, dataAsOf: row.dataAsOf,
  };
}
