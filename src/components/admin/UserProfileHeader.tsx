'use client'

import Link from 'next/link'
import { ArrowLeft, ClipboardList, ScanEye } from 'lucide-react'
import { Badge, Button } from '@/src/components/ui'
import { getUserRoleLabel } from '@/src/types/auth'
import { useAdminEditProtection } from './AdminEditProtection'
import { profileActionClass, profileAuditHref } from './UserActivityOverview'
import { useStartUserSimulation } from './useStartUserSimulation'

export function UserProfileHeader({ id, name, email, role, disabled, offboarded, lastLogin, operatorId, busy, onClose }: {
  id: string; name: string; email: string | null; role: string | null; disabled: boolean; offboarded?: boolean;
  lastLogin: string; operatorId?: string; busy: boolean; onClose: () => void;
}) {
  const { simulate, entering, error, isImpersonating } = useStartUserSimulation(operatorId)
  const { requestNavigation } = useAdminEditProtection()
  const canSimulate = operatorId && operatorId !== id && !disabled && !offboarded && !!role && !isImpersonating
  return <header className="pb-6">
    <button type="button" className={`mb-3 -ml-2 gap-2 ${profileActionClass}`} onClick={onClose} disabled={busy}>
      <ArrowLeft size={16} aria-hidden="true" />返回用户列表
    </button>
    <div className="flex flex-wrap items-start justify-between gap-x-5 gap-y-4">
      <div className="min-w-0">
        <h2 id="selected-user-name" className="break-words text-xl font-semibold text-slate-900">{name}</h2>
        {email && <p className="mt-1 break-all text-sm text-slate-700">{email}</p>}
        <div className="mt-3 flex flex-wrap items-center gap-2 text-sm text-slate-700">
          <Badge tone="neutral">{getUserRoleLabel(role)}</Badge>
          <Badge tone={disabled ? 'neutral' : 'success'}>{offboarded ? '已离职' : disabled ? '已停用' : '正常'}</Badge>
          <span className="basis-full sm:basis-auto">最近登录 · {lastLogin}</span>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        {canSimulate && <Button type="button" variant="secondary" className="min-h-11" disabled={busy || Boolean(entering)}
          onClick={() => void requestNavigation(() => { void simulate({ id, name, disabled }) })}>
          <ScanEye size={16} aria-hidden="true" />{entering ? '正在进入…' : '模拟该用户视角'}
        </Button>}
        <Link href={profileAuditHref(id)} prefetch={false} className={`gap-2 ${profileActionClass}`}>
          <ClipboardList size={16} aria-hidden="true" />查看全部审计
        </Link>
      </div>
    </div>
    {error && <p role="alert" className="mt-3 text-sm text-red-700">{error}</p>}
  </header>
}
