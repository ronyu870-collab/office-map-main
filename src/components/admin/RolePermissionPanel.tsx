'use client'

import { usePermissionContext } from '@/src/lib/system-config/client'
import { evaluatePermission } from '@/src/lib/permissions'
import { Button } from '@/src/components/ui'
import { useSettingsSave } from './useSettingsSave'

const pages = [
  ['building_library', 'AI 查询楼宇资料'], ['building_photo_previews', '楼宇图片预览'], ['lease_expiry', '租约到期'],
  ['company_lookup', '企业名称核验'], ['ppt_studio', 'PPT 制作'], ['knowledge', 'AI 知识库'],
] as const

export function RolePermissionPanel() {
  const context = usePermissionContext()
  const { busy, save, message } = useSettingsSave()
  if (!evaluatePermission(context, 'manage')) return null
  const { role_ai_policy: policy, module_flags: flags } = context.config
  const open = flags.ai_entry === 'role_based' && policy.editor.ai_chat
  return <details className="max-h-[50dvh] shrink-0 overflow-y-auto rounded-xl bg-[#eaf1f6] px-4 text-sm text-slate-800">
    <summary className="cursor-pointer py-3 font-semibold">
      角色权限规则
      <span className="ml-3 inline-block font-normal">{flags.ai_entry === 'off' ? 'AI 入口已关闭' : open ? 'AI 已向全体编辑开放' : 'AI 仅管理员可用'}</span>
    </summary>
    <div className="space-y-3 pb-4">
      <p>查看（Viewer）可查阅业务资料。管理员（Admin）统一管理全站。</p>
      <h3 className="font-semibold">编辑（Editor）</h3>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        <Button disabled={busy || flags.ai_entry === 'off'} onClick={() => void save({ editorAi: !open })}>
          {open ? '将 AI 限为管理员可用' : '向全体编辑开放 AI'}
        </Button>
        <span>{context.aiPaused ? '全局急停已开启' : '全局急停未开启'} · {context.budgetExhausted ? '预算已用尽' : '预算可用'}</span>
        <span role="status">{message}</span>
      </div>
      <div className="grid grid-cols-2 gap-x-3 sm:flex sm:flex-wrap sm:gap-x-6">
        {pages.map(([key, label]) => {
          const page = key !== 'knowledge' && key !== 'building_library'
          const restricted = page ? flags[key] === 'off' || (flags[key] === 'admin_only' && policy.viewer[key]) : key === 'knowledge' && !open
          const checked = policy.editor[key] && (page ? flags[key] === 'role_based' : !restricted)
          return <label key={key} className="flex min-h-11 flex-wrap items-center gap-x-2">
            <input type="checkbox" disabled={busy || restricted} checked={checked}
              onChange={event => void save(page ? { editorPage: key, enabled: event.target.checked } : { key: 'role_ai_policy', value: {
                ...policy, editor: { ...policy.editor, [key]: event.target.checked },
              } })} />
            {label}{restricted && <span className="text-slate-700">未开放</span>}
          </label>
        })}
      </div>
      <p>勾选后向全体编辑开放。全站关闭的入口需先在系统设置中启用。</p>
    </div>
  </details>
}
