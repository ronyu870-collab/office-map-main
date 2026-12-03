import { createHash } from 'node:crypto';
import { readFile, readdir, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import {
  SUBMARKET_COVER_BUCKET, SUBMARKET_COVER_CONTENT_TYPES, SUBMARKET_COVER_SLUGS, versionedSubmarketCoverPath,
} from '../../src/lib/submarket-covers/model.ts';
import { inspectSubmarketCover, MAX_SUBMARKET_COVER_BYTES } from '../../src/lib/submarket-covers/upload.ts';

async function main() {
  const { values } = parseArgs({ options: {
    check: { type: 'boolean' },
    'dry-run': { type: 'boolean' },
    apply: { type: 'boolean' },
    dir: { type: 'string' },
    market: { type: 'string' },
  } });
  if (!values.dir?.trim() || [values.check, values['dry-run'], values.apply].filter(Boolean).length !== 1) {
    throw new Error('用法  upload-covers.mjs --check | --dry-run | --apply  --dir <目录> [--market CBD]');
  }
  const markets = Object.entries(SUBMARKET_COVER_SLUGS).filter(([market]) => values.market === undefined || values.market === market);
  if (!markets.length) throw new Error('找不到指定商圈');
  const files = await readdir(values.dir, { withFileTypes: true });
  const candidates = new Set(files.filter(file => file.isFile()).map(file => file.name));
  const plan = [];
  for (const [market, slug] of markets) {
    const matching = Object.keys(SUBMARKET_COVER_CONTENT_TYPES).filter(ext => candidates.has(slug + '.' + ext));
    if (matching.length !== 1) throw new Error(market + '须有且仅有一张 ' + slug + '.webp/.jpg/.jpeg/.png');
    const [ext] = matching;
    const filename = resolve(values.dir, slug + '.' + ext);
    const { size } = await stat(filename);
    if (size === 0 || size > MAX_SUBMARKET_COVER_BYTES) throw new Error(market + '封面必须非空且不超过 2 MiB');
    const bytes = await readFile(filename);
    const cover = await inspectSubmarketCover(bytes, market, ext);
    const path = versionedSubmarketCoverPath(market, cover.sha256, ext);
    plan.push({ market, filename, bytes, path, contentType: SUBMARKET_COVER_CONTENT_TYPES[ext], ...cover });
  }

  if (values.check) {
    console.log('封面校验通过：' + plan.map(item => item.market + '（' + item.bytes.length + ' 字节）').join('、'));
    return;
  }
  if (values['dry-run']) {
    console.log('预演：只显示上传与资料更新计划');
    for (const item of plan) {
      console.log(item.market + '  ' + item.filename + '（' + item.bytes.length + ' 字节） → ' + SUBMARKET_COVER_BUCKET + '/' + item.path);
      console.log('  map_submarket_profiles.cover_storage_path = ' + item.path);
    }
    return;
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const secret = process.env.SUPABASE_SECRET_KEY;
  if (!url || !secret) throw new Error('请设置 NEXT_PUBLIC_SUPABASE_URL 和 SUPABASE_SECRET_KEY');
  const { createClient } = await import('@supabase/supabase-js');
  const admin = createClient(url, secret, { auth: { autoRefreshToken: false, persistSession: false } });
  const profiles = admin.from('map_submarket_profiles');
  const { data: rows, error: readError } = await profiles.select('submarket,cover_storage_path').in('submarket', plan.map(item => item.market));
  if (readError) throw new Error('无法读取商圈封面字段，请检查迁移和数据库连接');
  const existing = new Map(rows.map(row => [row.submarket, row.cover_storage_path]));
  const missing = plan.filter(item => !existing.has(item.market));
  if (missing.length) throw new Error('找不到商圈资料：' + missing.map(item => item.market).join('、'));

  const bucket = admin.storage.from(SUBMARKET_COVER_BUCKET);
  for (const { market, bytes, path, contentType, sha256, width, height } of plan) {
    const previousPath = existing.get(market);
    if (previousPath === path) {
      console.log(market + ' 封面已关联，跳过');
      continue;
    }

    const { error: uploadError } = await bucket.upload(path, bytes, { contentType, upsert: false });
    if (uploadError) {
      if (uploadError.status !== 409 && !['409', 'Duplicate', 'ResourceAlreadyExists'].includes(uploadError.statusCode)) {
        throw new Error(market + '封面上传失败：' + uploadError.message);
      }
      const { data: stored, error: downloadError } = await bucket.download(path);
      if (downloadError || stored?.size !== bytes.length
        || createHash('sha256').update(Buffer.from(await stored.arrayBuffer())).digest('hex') !== sha256) {
        throw new Error(market + '无法验证已有封面对象的完整哈希：' + path);
      }
    }

    const { error: updateError, data: changed } = await admin.rpc('update_submarket_cover', {
      p_market: market, p_previous_path: previousPath, p_next_path: path,
      p_sha256: sha256, p_bytes: bytes.length, p_width: width, p_height: height,
    });
    if (updateError) throw new Error(market + '封面已保存，资料关联或审计失败：' + updateError.message);
    console.log(market + (changed ? ' 封面已关联并记录审计' : ' 封面已关联，跳过'));
  }
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
