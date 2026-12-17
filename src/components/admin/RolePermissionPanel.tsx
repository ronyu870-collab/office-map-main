'use client'

import Link from 'next/link'
import { Check, Lock, ShieldCheck, SlidersHorizontal } from 'lucide-react'
import { usePermissionContext } from '@/src/lib/system-config/client'
import { evaluatePermission, explainPermission, type Capability } from '@/src/lib/permissions'
import { Badge, Button } from '@/src/components/ui'
import { useSettingsSave } from './useSettingsSave'

const EDITOR_TOGGLES = [
  ['building_library', 'AI 查询楼宇资料', '允许在 AI 中检索公开楼宇参数'],
  ['building_photo_previews', '楼宇图片预览', '在地图与楼宇详情中查看楼宇实景图'],
  ['lease_expiry', '租约到期线索', '查看并跟进预计到期租约线索'],
  ['company_lookup', '企业名称核验', '填报成交时调用企业名称校验'],
  ['ppt_studio', 'PPT 制作', '使用 PPT Studio 制作客户方案'],
  ['knowledge', 'AI 知识库', '在 AI 对话中检索已授权内部文档'],
] as const

const MATRIX_ROWS: ReadonlyArray<{ key: Capability; label: string; description: string }> = [
  { key: 'business_read', label: '业务数据查阅', description: '地图探索、楼宇详情、研究报告、云盘资料查阅' },
  { key: 'business_write', label: '业务数据填报', description: '季度数据填报、租赁成交登记与草稿保存' },
  { key: 'building_photo_previews', label: '楼宇图片预览', description: '在地图与楼宇卡片中浏览实景照片' },
  { key: 'lease_expiry', label: '租约到期线索', description: '查看和跟进租约到期清单' },
  { key: 'company_lookup', label: '企业名称核验', description: '成交填报时的企业主体匹配' },
  { key: 'ai_chat', label: 'Colliers AI 对话', description: '智能问答、市场趋势与楼宇对比分析' },
  { key: 'knowledge', label: 'AI 知识库检索', description: '基于已授权楼书与内部文档的问答' },
  { key: 'ppt_studio', label: 'PPT Studio', description: '制作与导出客户提案演示文稿' },
  { key: 'manage', label: '系统管理后台', description: '用户管理、任务分配、数据维护与审计中心' },
]

function MatrixCell({ allowed, reason }: { allowed: boolean; reason: string }) {
  if (allowed) {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-700">
        <Check size={13} strokeWidth={2.2} aria-hidden="true" />
        已开放
      </span>
    )
  }
  return (
    <span className="inline-flex items-center gap-1 text-xs text-slate-500" title={reason}>
      <Lock size={12} aria-hidden="true" className="shrink-0 text-slate-400" />
      <span>{reason}</span>
    </span>
  )
}

export function RolePermissionPanel() {
  const context = usePermissionContext()
  const { busy, save, message } = useSettingsSave()
  if (!evaluatePermission(context, 'manage')) return null

  const { role_ai_policy: policy, module_flags: flags } = context.config
  const open = flags.ai_entry === 'role_based' && policy.editor.ai_chat

  return (
    <div className="space-y-4">
      <section className="rounded-xl border border-[var(--cd-color-border)] bg-[var(--cd-color-surface)] p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 max-w-2xl">
            <div className="flex flex-wrap items-center gap-2.5">
              <ShieldCheck size={18} className="shrink-0 text-[var(--cd-color-brand)]" aria-hidden="true" />
              <h3 className="text-base font-semibold text-slate-900">编辑用户（Editor）能力开关</h3>
              <Badge tone={open ? 'success' : 'neutral'}>
                {flags.ai_entry === 'off' ? 'AI 入口已关闭' : open ? 'AI 已向全体编辑开放' : 'AI 仅管理员可用'}
              </Badge>
            </div>
            <p className="mt-1.5 text-sm leading-relaxed text-slate-600">
              调整后即时对全体「编辑用户」生效。查看用户（Viewer）固定为只读查阅；管理员（Admin）拥有全站管理权限。
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <Button disabled={busy || flags.ai_entry === 'off'} onClick={() => void save({ editorAi: !open })}>
              {open ? '将 AI 限为管理员可用' : '向全体编辑开放 AI'}
            </Button>
            <Link
              href="/admin?section=settings"
              prefetch={false}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-[var(--cd-color-border)] bg-[var(--cd-color-surface)] px-3 text-sm font-medium text-slate-700 transition hover:bg-slate-50"
            >
              <SlidersHorizontal size={14} aria-hidden="true" />
              全站总开关
            </Link>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-slate-100 pt-3.5 text-xs text-slate-600">
          <span className="inline-flex items-center gap-1.5">
            <span className={`h-2 w-2 rounded-full ${context.aiPaused ? 'bg-amber-500' : 'bg-emerald-500'}`} />
            {context.aiPaused ? '全局急停已开启' : '全局急停未开启'}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className={`h-2 w-2 rounded-full ${context.budgetExhausted ? 'bg-rose-500' : 'bg-emerald-500'}`} />
            {context.budgetExhausted ? 'AI 预算已用尽' : 'AI 预算可用'}
          </span>
          {message && <span role="status" className="font-medium text-[var(--cd-color-brand)]">{message}</span>}
        </div>

        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {EDITOR_TOGGLES.map(([key, label, desc]) => {
            const page = key !== 'knowledge' && key !== 'building_library'
            const restricted = page
              ? flags[key] === 'off' || (flags[key] === 'admin_only' && policy.viewer[key])
              : key === 'knowledge' && !open
            const checked = policy.editor[key] && (page ? flags[key] === 'role_based' : !restricted)
            return (
              <label
                key={key}
                className={`flex min-h-[4.25rem] items-start gap-3 rounded-lg border px-3.5 py-3 transition ${
                  restricted
                    ? 'cursor-not-allowed border-slate-200/80 bg-slate-50/80 opacity-75'
                    : checked
                      ? 'cursor-pointer border-[#003e7e]/25 bg-[#003e7e]/[0.03] hover:border-[#003e7e]/40'
                      : 'cursor-pointer border-slate-200 bg-white hover:border-slate-300'
                }`}
              >
                <input
                  type="checkbox"
                  disabled={busy || restricted}
                  checked={checked}
                  onChange={event => void save(page
                    ? { editorPage: key, enabled: event.target.checked }
                    : { key: 'role_ai_policy', value: { ...policy, editor: { ...policy.editor, [key]: event.target.checked } } })}
                  className="mt-0.5 h-4 w-4 shrink-0 rounded border-slate-300 accent-[#003e7e]"
                />
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-2 text-sm font-medium text-slate-900">
                    {label}
                    {restricted && <span className="rounded bg-slate-200/80 px-1.5 py-0.5 text-xs font-normal text-slate-600">受总开关限制</span>}
                  </span>
                  <span className="mt-0.5 block text-xs leading-relaxed text-slate-600">{desc}</span>
                </span>
              </label>
            )
          })}
        </div>
      </section>

      <section className="overflow-hidden rounded-xl border border-[var(--cd-color-border)] bg-[var(--cd-color-surface)]">
        <div className="border-b border-slate-100 px-5 py-3.5">
          <h3 className="text-sm font-semibold text-slate-900">三类角色生效权限对照</h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] border-collapse text-left text-sm">
            <thead className="bg-slate-50/80 text-xs font-semibold text-slate-600">
              <tr>
                <th className="border-b border-slate-200 px-5 py-3">功能模块</th>
                <th className="border-b border-slate-200 px-4 py-3">查看用户</th>
                <th className="border-b border-slate-200 px-4 py-3">编辑用户</th>
                <th className="border-b border-slate-200 px-5 py-3">管理员</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {MATRIX_ROWS.map(row => {
                const viewerState = explainPermission({ ...context, role: 'viewer' }, row.key)
                const editorState = explainPermission({ ...context, role: 'editor' }, row.key)
                const adminState = explainPermission({ ...context, role: 'admin' }, row.key)
                return (
                  <tr key={row.key} className="hover:bg-slate-50/50">
                    <td className="px-5 py-3">
                      <div className="font-medium text-slate-900">{row.label}</div>
                      <div className="mt-0.5 text-xs text-slate-600">{row.description}</div>
                    </td>
                    <td className="px-4 py-3"><MatrixCell {...viewerState} /></td>
                    <td className="px-4 py-3"><MatrixCell {...editorState} /></td>
                    <td className="px-5 py-3"><MatrixCell {...adminState} /></td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  )
}
