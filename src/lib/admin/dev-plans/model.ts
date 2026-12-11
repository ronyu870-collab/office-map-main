import { z } from 'zod';
import type { ProjectId } from '@/src/types/projectRoadmap';

export const DEV_PLAN_MODULES = {
  map: '市场地图', lease: '租赁成交', update: '季度填报', research: '研究报告中心',
  pitch: 'Pitch Studio', ppt: 'PPT Studio', ai: 'Colliers AI', oss: '研究资料库',
  admin: '管理后台', data: '底层数据', general: '通用',
} as const;
export const DEV_PLAN_STATUS = {
  ready: '就绪可跑', draft: '想法草稿', in_progress: '进行中', done: '已完成', paused: '暂缓',
} as const;
export const DEV_PLAN_PRIORITY = { high: '高', medium: '中', low: '低' } as const;
export const DEV_PLAN_EFFORT = { small: '轻改', medium: '中等', large: '大活' } as const;
export const DEV_PLAN_PROJECTS = {
  'building-base': '楼宇与市场底盘', 'lease-base': '租赁成交底盘', 'ops-base': '运营底盘',
  'q4-report': '季度报告', 'annual-report': '年度报告', 'research-center': '研究报告中心',
  'pitch-ppt': 'Pitch / PPT Studio', 'ai-hub': 'Colliers AI', 'lead-gen': '线索挖掘',
  'client-archive': '客户档案', 'deal-execution': '交易执行', 'external-intel': '外部情报',
} as const;
const roadmapByModule: Partial<Record<keyof typeof DEV_PLAN_MODULES, ProjectId>> = {
  map: 'building-base', data: 'building-base', lease: 'lease-base', update: 'q4-report',
  research: 'research-center', pitch: 'pitch-ppt', ppt: 'pitch-ppt', ai: 'ai-hub',
  oss: 'ops-base', admin: 'ops-base',
};

export function isRoadmapProject(value: string | null): value is ProjectId {
  return Boolean(value && Object.hasOwn(DEV_PLAN_PROJECTS, value));
}

export function planRoadmapProject(plan: Pick<PlanFields, 'roadmap_project_id' | 'module'>) {
  return plan.roadmap_project_id ?? roadmapByModule[plan.module] ?? null;
}

export const IMAGE_EXTENSIONS = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' } as const;
export const IMAGE_BUCKET = 'admin-dev-plan-images';
export const IMAGE_MAX_BYTES = 10 * 1024 * 1024;
export const IMAGE_MAX_COUNT = 12;

export const planFields = z.object({
  title: z.string().trim().min(1).max(180),
  module: z.enum(Object.keys(DEV_PLAN_MODULES) as [keyof typeof DEV_PLAN_MODULES, ...Array<keyof typeof DEV_PLAN_MODULES>]),
  roadmap_project_id: z.enum(Object.keys(DEV_PLAN_PROJECTS) as [keyof typeof DEV_PLAN_PROJECTS, ...Array<keyof typeof DEV_PLAN_PROJECTS>]).nullable(),
  status: z.enum(['ready', 'draft', 'in_progress', 'done', 'paused']),
  priority: z.enum(['high', 'medium', 'low']),
  effort: z.enum(['small', 'medium', 'large']),
  prompt_body: z.string().max(100_000),
  notes: z.string().max(30_000),
  sort_order: z.number().int().min(0).max(1),
}).strict();
export const planUpdate = planFields.partial().extend({ updated_at: z.iso.datetime({ offset: true }) }).strict();
export const imageInput = z.object({
  file_name: z.string().min(1).max(255),
  mime_type: z.enum(['image/png', 'image/jpeg', 'image/webp', 'image/gif']),
  size_bytes: z.number().int().positive().max(IMAGE_MAX_BYTES),
}).strict();
export const imageOrder = z.object({
  updated_at: z.iso.datetime({ offset: true }),
  images: z.array(z.object({ id: z.uuid(), caption: z.string().max(240) })).max(IMAGE_MAX_COUNT),
}).strict();

export type PlanFields = z.output<typeof planFields>;
export type DevPlan = PlanFields & {
  id: string;
  plan_code: string;
  source_issue_id: string | null;
  created_at: string;
  updated_at: string;
  images: PlanImage[];
};
export type PlanImage = z.output<typeof imageInput> & { id: string; caption: string; sort_order: number };
export type ImageMime = PlanImage['mime_type'];

export const EMPTY_PLAN: PlanFields = {
  title: '', module: 'general', roadmap_project_id: null, status: 'ready', priority: 'medium',
  effort: 'medium', prompt_body: '', notes: '', sort_order: 0,
};

export function safeName(name: string, fallback: string) {
  return Array.from(name.normalize('NFC').replace(/[^\p{L}\p{N}_.-]+/gu, '-').replace(/^[.\s-]+|[.\s-]+$/g, '')).slice(0, 70).join('') || fallback;
}

export function safeImageName(name: string, mime: ImageMime) {
  return safeName(name.replace(/\.[^.]+$/, ''), 'screenshot') + '.' + IMAGE_EXTENSIONS[mime];
}

export function devPlanHref(id?: string, project?: ProjectId | null) {
  const params = new URLSearchParams({ section: 'pm', tab: 'plans' });
  if (project) params.set('project', project);
  if (id) params.set('plan', id);
  return '/admin?' + params.toString();
}
