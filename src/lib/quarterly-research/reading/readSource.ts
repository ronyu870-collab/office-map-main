import 'server-only';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import {
  getPreviousResearchEdition, isResearchEdition, type ResearchEdition,
} from '@/src/config/quarterlyResearch';
import { matchFocusProjectsToBuildings } from '../flagshipAdapter';
import type { FocusProjectItem } from '../flagshipTypes';

const root = join(process.cwd(), 'private', 'quarterly-research');
const text = z.string();
const pair = z.tuple([text, text]);
const amount = z.number().nullish();
const cell = z.union([text, z.number()]).nullish();
const metric = z.object({
  area: text.min(1), period: text, source: text,
  stock_10k_sqm: cell, rent: cell, vacancy: cell,
  rent_qoq_reported: cell, rent_yoy_reported: cell,
  vacancy_qoq_reported: cell, vacancy_qoq_original: amount, vacancy_yoy_reported: cell,
  value_status: z.record(text, text),
});

const series = z.record(text, z.array(z.number().nonnegative().nullable()));
const group = z.object({ source: text, note: text });

// 只投影正式数据需要的字段。尤其不接收 history_rent、预测区域占比或整段原稿。
const editionSchema = z.object({
  pack: z.object({
    id: text, observation_period: text, title: text, scope: text,
    areas: z.array(text.min(1)), default_regions: z.array(text).default([]),
    metrics: z.array(metric), prior_disclosed: z.array(metric),
    industry: z.object({
      period: text, source: text, basis: text,
      items: z.array(z.object({ name: text, value: z.number().min(0).max(100).nullable(), status: text })),
    }),
    unit_notes: z.object({ rent: text }),
  }),
  report: z.object({
    id: text, previous_id: text, source_label: text,
    city: z.object({
      source: text, absorption: amount, absorption_previous: amount, absorption_ytd: amount,
      absorption_halfyear: amount, supply: amount, new_projects: amount,
    }),
    // 原表用 q2 表示“本期”、q1 表示“上期”，两者不是日历季度。
    demand_comparison: z.object({
      q2: z.array(z.tuple([text, z.number().nullable()])).optional(),
    }).optional(),
    stock: z.object({
      source: text, total: amount, grade_a: amount, premium: amount, regular: amount, grade_b: amount,
    }),
    grade_b: group.extend({
      headers: z.array(text).length(8),
      rows: z.array(z.tuple([text, cell, cell, cell, cell, cell, cell, cell])),
    }),
    forecast: z.object({
      source: text, years: z.array(text.regex(/^\d{4}F$/)), a: series, ab: series,
    }),
    cbd: group.extend({ projects: z.array(pair) }),
    lize: group.extend({ rows: z.array(z.tuple([text, text, text])) }),
    canal: group.extend({
      projects: z.array(pair), observation_period: text.optional(), stock: amount,
      rent_daily: amount, vacancy: amount,
    }),
    macro: z.object({ source: text, items: z.array(z.tuple([text, text, text, text])) }),
  }),
});

export type QuarterSource = z.infer<typeof editionSchema> & { edition: ResearchEdition };
export type SourceMetric = QuarterSource['pack']['metrics'][number];

export function parseCell(value: string | number | null | undefined): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  const raw = value?.trim();
  if (!raw || !/^[+-]?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?%?$/.test(raw)) return null;
  const number = Number(raw.replace(/[,%]/g, ''));
  return Number.isFinite(number) ? number : null;
}

export function reportedCell(row: SourceMetric | undefined, key:
  'rent' | 'vacancy' | 'stock_10k_sqm' | 'rent_qoq_reported' | 'rent_yoy_reported' |
  'vacancy_qoq_reported' | 'vacancy_yoy_reported',
): number | null {
  if (!row) return null;
  // Q3 原件只给租金与空置率水平加了性质标签，其他字段按其正式表头读取。
  const status = row.value_status[key];
  if ((key === 'vacancy' || key === 'rent' || status !== undefined) && status !== 'reported') return null;
  const value = parseCell(row[key]);
  if (key === 'vacancy' && value !== null && (value < 0 || value > 100)) return null;
  return value;
}

export function parseEmbeddedEdition(html: string): unknown {
  const match = html.match(/<script>\s*window\.RESEARCH_EDITIONS\s*=\s*(\{[\s\S]*?\})\s*;\s*<\/script>/);
  if (!match) throw new Error('未找到季报数据');
  const editions: unknown = JSON.parse(match[1]);
  return z.object({ '2026Q2': z.unknown() }).parse(editions)['2026Q2'];
}

export async function readSource(edition: ResearchEdition): Promise<QuarterSource> {
  if (!isResearchEdition(edition)) throw new Error('不支持的季报期次');
  const dir = join(root, 'source', edition, '季度内容包');
  const raw: unknown = edition === '2026Q3'
    ? JSON.parse(await readFile(join(dir, 'q3.json'), 'utf8'))
    : parseEmbeddedEdition(await readFile(join(root, '2026Q2.html'), 'utf8'));
  const { pack, report } = editionSchema.parse(raw);
  if (pack.id !== edition || pack.observation_period !== edition || report.id !== edition
    || report.previous_id !== getPreviousResearchEdition(edition)
    || pack.metrics.some(row => row.period !== edition)
    || new Set(pack.areas).size !== pack.areas.length || pack.areas.includes('全市')
    || new Set(pack.metrics.map(row => row.area)).size !== pack.metrics.length
    || new Set(pack.prior_disclosed.map(row => row.period + ':' + row.area)).size !== pack.prior_disclosed.length) {
    throw new Error('季报期次或指标不一致');
  }
  if (!report.canal.observation_period) {
    const meta = JSON.parse(await readFile(join(dir, 'metadata.json'), 'utf8'));
    report.canal.observation_period = z.object({ canal_observation_period: text.optional() })
      .parse(meta).canal_observation_period;
  }
  return { edition, pack, report };
}

export async function readFocusProjects(
  { report }: QuarterSource,
  client: SupabaseClient | null,
) {
  // 同一编号可能对应多个项目，名称须参与标识。运河项目没有地块编号。
  const projects: FocusProjectItem[] = [
    ...report.cbd.projects.map(([code, name]) => ({
      id: 'cbd:' + code + ':' + name, zone: 'cbd' as const,
      name, code, deliveryYear: null, linkedBuilding: null,
    })),
    ...report.lize.rows.map(([code, name, year]) => ({
      id: 'lize:' + code + ':' + name, zone: 'lize' as const,
      name, code, deliveryYear: year || null, linkedBuilding: null,
    })),
    ...report.canal.projects.map(([name, year]) => ({
      id: 'canal:' + name, zone: 'canal' as const,
      name, code: null, deliveryYear: year || null, linkedBuilding: null,
    })),
  ];
  const { matched, status } = await matchFocusProjectsToBuildings(projects, client);
  const group = (zone: FocusProjectItem['zone']) => ({
    source: report[zone].source,
    items: projects.filter(item => item.zone === zone)
      .map(item => ({ ...item, linkedBuilding: matched.get(item.id) ?? null })),
  });
  return {
    assetLinkStatus: status,
    cbd: { ...group('cbd'), note: report.cbd.note },
    lize: { ...group('lize'), note: report.lize.note },
    canal: group('canal'),
  };
}
