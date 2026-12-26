'use client'

import Link from 'next/link'
import { Check, Lock, SlidersHorizontal } from 'lucide-react'
import { usePermissionContext } from '@/src/lib/system-config/client'
import { evaluatePermission, explainPermission, type Capability } from '@/src/lib/permissions'
import { Button } from '@/src/components/ui'
import { useSettingsSave } from './useSettingsSave'

type EditorEditableKey =
  | 'building_library'
  | 'building_photo_previews'
  | 'lease_expiry'
  | 'company_lookup'
  | 'ppt_studio'
  | 'knowledge'

const MATRIX_ROWS: ReadonlyArray<{
  key: Capability
  label: string
  description: string
  editorEditable?: EditorEditableKey
}> = [
  { key: 'business_read', label: '业务数据查阅', description: '地图、楼宇详情、研究报告与云盘资料' },
  { key: 'business_write', label: '业务数据填报', description: '季度填报、租赁成交登记与草稿' },
  { key: 'building_photo_previews', label: '楼宇图片预览', description: '地图与楼宇卡片内浏览实景照片', editorEditable: 'building_photo_previews' },
  { key: 'lease_expiry', label: '租约到期线索', description: '查看与跟进预计到期租约', editorEditable: 'lease_expiry' },
  { key: 'company_lookup', label: '企业名称核验', description: '成交填报时调用企业主体校验', editorEditable: 'company_lookup' },
  { key: 'ai_chat', label: 'Colliers AI 对话', description: '智能问答、市场趋势与楼宇对比' },
  { key: 'building_library', label: 'AI 查询楼宇资料', description: 'AI 对话中检索公开楼宇参数', editorEditable: 'building_library' },
  { key: 'knowledge', label: 'AI 知识库检索', description: 'AI 对话中检索已授权内部文档', editorEditable: 'knowledge' },
  { key: 'ppt_studio', label: 'PPT Studio', description: '制作与导出客户提案演示文稿', editorEditable: 'ppt_studio' },
  { key: 'manage', label: '系统管理后台', description: '用户、分配、数据维护与审计中心' },
]

function ReadOnlyCell({ allowed, reason }: { allowed: boolean; reason: string }) {
  if (allowed) {
    return (
      <span className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-emerald-700">
        <Check size={13} strokeWidth={2.2} aria-hidden="true" />
        已开放
      </span>
    )
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-[12.5px] text-[#9ca3af]">
      <Lock size={11} aria-hidden="true" className="shrink-0" />
      {reason}
    </span>
  )
}

export function RolePermissionPanel() {
  const context = usePermissionContext()
  const { busy, save, message } = useSettingsSave()
  if (!evaluatePermission(context, 'manage')) return null

  const { role_ai_policy: policy, module_flags: flags } = context.config
  const open = flags.ai_entry === 'role_based' && policy.editor.ai_chat
  const ai = explainPermission({ ...context, role: 'editor' }, 'ai_chat')
  const adminAi = explainPermission({ ...context, role: 'admin' }, 'ai_chat')

  return (
    <section className="overflow-hidden rounded-xl border border-[#e8ecf2] bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#eff2f6] bg-white px-5 py-3.5">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[12.5px] text-[#6b7280]">
          <span className="text-[14px] font-semibold tracking-[-0.01em] text-[#111827]">角色权限矩阵</span>
          <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[12px] font-medium ${ai.allowed ? 'bg-emerald-50 text-emerald-700' : 'bg-[#f3f5f8] text-[#4b5563]'}`}>
            <span className={`h-1.5 w-1.5 rounded-full ${ai.allowed ? 'bg-emerald-500' : 'bg-slate-400'}`} />
            {ai.allowed ? 'AI 已向全体编辑开放' : adminAi.allowed ? 'AI 仅管理员可用' : adminAi.reason}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className={`h-1.5 w-1.5 rounded-full ${context.aiPaused ? 'bg-amber-500' : 'bg-emerald-500'}`} />
            {context.aiPaused ? '全局急停已开启' : '急停未开启'}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className={`h-1.5 w-1.5 rounded-full ${context.budgetExhausted ? 'bg-rose-500' : 'bg-emerald-500'}`} />
            {context.budgetExhausted ? 'AI 预算已用尽' : '预算可用'}
          </span>
          {message && <span role="status" className="font-medium text-[#003e7e]">{message}</span>}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" className="h-8 rounded-lg px-3 text-[12.5px]" disabled={busy || flags.ai_entry === 'off'} onClick={() => void save({ editorAi: !open })}>
            {open ? '将 AI 限为管理员可用' : '向全体编辑开放 AI'}
          </Button>
          <Link
            href="/admin?section=settings"
            prefetch={false}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[12.5px] font-medium text-[#4b5563] transition hover:bg-[#f3f5f8] hover:text-[#111827]"
          >
            <SlidersHorizontal size={13} aria-hidden="true" />
            全站总开关
          </Link>
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full min-w-[680px] border-collapse text-left">
          <thead className="bg-[#fafbfc] text-[12px] font-medium text-[#6b7280]">
            <tr>
              <th className="w-[36%] border-b border-[#eff2f6] px-5 py-2.5">功能模块</th>
              <th className="w-[21%] border-b border-[#eff2f6] px-4 py-2.5">查看用户</th>
              <th className="w-[26%] border-b border-[#eff2f6] px-4 py-2.5">编辑用户（可勾选调整）</th>
              <th className="w-[17%] border-b border-[#eff2f6] px-5 py-2.5">管理员</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#f2f4f8]">
            {MATRIX_ROWS.map(row => {
              const viewerState = explainPermission({ ...context, role: 'viewer' }, row.key)
              const editorState = explainPermission({ ...context, role: 'editor' }, row.key)
              const adminState = explainPermission({ ...context, role: 'admin' }, row.key)
              const editKey = row.editorEditable

              return (
                <tr key={row.key} className="transition hover:bg-[#f8fafd]">
                  <td className="px-5 py-2.5">
                    <span className="text-[13.5px] font-medium text-[#111827]">{row.label}</span>
                    <span className="ml-2.5 text-[12.5px] text-[#6b7280]">{row.description}</span>
                  </td>
                  <td className="px-4 py-2.5">
                    <ReadOnlyCell {...viewerState} />
                  </td>
                  <td className="px-4 py-2.5">
                    {editKey ? (() => {
                      const page = editKey !== 'knowledge' && editKey !== 'building_library'
                      const restricted = page
                        ? flags[editKey] === 'off' || (flags[editKey] === 'admin_only' && policy.viewer[editKey])
                        : editKey === 'knowledge' && !open
                      const checked = policy.editor[editKey] && (page ? flags[editKey] === 'role_based' : !restricted)
                      return (
                        <label className={`inline-flex items-center gap-2 text-[12.5px] ${restricted ? 'cursor-not-allowed text-[#9ca3af]' : 'cursor-pointer text-[#374151]'}`}>
                          <input
                            type="checkbox"
                            aria-label={row.label}
                            disabled={busy || restricted}
                            checked={checked}
                            onChange={event => void save(page
                              ? { editorPage: editKey, enabled: event.target.checked }
                              : { key: 'role_ai_policy', value: { ...policy, editor: { ...policy.editor, [editKey]: event.target.checked } } })}
                            className="h-3.5 w-3.5 rounded border-slate-300 accent-[#003e7e]"
                          />
                          <span className={editorState.allowed ? 'font-medium text-emerald-700' : 'text-[#6b7280]'}>
                            {editorState.allowed ? '已向编辑开放' : checked || restricted ? editorState.reason : '未向编辑开放'}
                          </span>
                        </label>
                      )
                    })() : row.key === 'ai_chat' ? (
                      <label className={`inline-flex items-center gap-2 text-[12.5px] ${flags.ai_entry === 'off' ? 'cursor-not-allowed text-[#9ca3af]' : 'cursor-pointer text-[#374151]'}`}>
                        <input
                          type="checkbox"
                          aria-label={row.label}
                          disabled={busy || flags.ai_entry === 'off'}
                          checked={open}
                          onChange={() => void save({ editorAi: !open })}
                          className="h-3.5 w-3.5 rounded border-slate-300 accent-[#003e7e]"
                        />
                        <span className={ai.allowed ? 'font-medium text-emerald-700' : 'text-[#6b7280]'}>
                          {ai.allowed ? '已向编辑开放' : ai.reason}
                        </span>
                      </label>
                    ) : (
                      <ReadOnlyCell {...editorState} />
                    )}
                  </td>
                  <td className="px-5 py-2.5">
                    <ReadOnlyCell {...adminState} />
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </section>
  )
}
