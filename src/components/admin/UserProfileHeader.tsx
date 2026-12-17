'use client'

import Link from 'next/link'
import { ArrowLeft, ClipboardList, Clock, KeyRound, Mail, Phone, ScanEye, ShieldCheck } from 'lucide-react'
import { Badge, Button } from '@/src/components/ui'
import { getUserRoleLabel } from '@/src/types/auth'
import { useAdminEditProtection } from './AdminEditProtection'
import { profileActionClass, profileAuditHref } from './UserActivityOverview'
import { useStartUserSimulation } from './useStartUserSimulation'

function initialsOf(name: string) {
  const clean = name.trim()
  if (!clean) return 'U'
  if (/[\u4e00-\u9fff]/.test(clean)) return clean.slice(-2)
  const parts = clean.split(/\s+/).filter(Boolean)
  return parts.length >= 2 ? (parts[0][0] + parts[1][0]).toUpperCase() : clean.slice(0, 2).toUpperCase()
}

export function UserProfileHeader({
  id,
  name,
  englishName,
  title,
  email,
  phone,
  role,
  disabled,
  offboarded,
  isDormant,
  mustChangePassword,
  hasActiveSession,
  lastLogin,
  createdAt,
  operatorId,
  busy,
  onClose,
}: {
  id: string
  name: string
  englishName?: string | null
  title?: string | null
  email: string | null
  phone?: string | null
  role: string | null
  disabled: boolean
  offboarded?: boolean
  isDormant?: boolean
  mustChangePassword?: boolean
  hasActiveSession?: boolean
  lastLogin: string
  createdAt?: string | null
  operatorId?: string
  busy: boolean
  onClose: () => void
}) {
  const { simulate, entering, error, isImpersonating } = useStartUserSimulation(operatorId)
  const { requestNavigation } = useAdminEditProtection()
  const canSimulate = operatorId && operatorId !== id && !disabled && !offboarded && !!role && !isImpersonating

  return (
    <header className="rounded-xl border border-[var(--cd-color-border)] bg-[var(--cd-color-surface)] p-5">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
        <button type="button" className={`-ml-2 gap-1.5 ${profileActionClass}`} onClick={onClose} disabled={busy}>
          <ArrowLeft size={16} aria-hidden="true" />
          返回用户列表
        </button>
        <div className="flex flex-wrap items-center gap-2">
          {canSimulate && (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className="min-h-9"
              disabled={busy || Boolean(entering)}
              onClick={() => void requestNavigation(() => { void simulate({ id, name, disabled }) })}
            >
              <ScanEye size={15} aria-hidden="true" />
              {entering ? '正在进入…' : '模拟该用户视角'}
            </Button>
          )}
          <Link
            href={profileAuditHref(id)}
            prefetch={false}
            className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-[var(--cd-color-border)] bg-white px-3 text-sm font-medium text-slate-700 transition hover:bg-slate-50 hover:text-[var(--cd-color-brand)] focus-visible:outline-2 focus-visible:outline-[var(--cd-color-brand)]"
          >
            <ClipboardList size={15} aria-hidden="true" />
            查看全部审计
          </Link>
        </div>
      </div>

      <div className="flex flex-wrap items-start gap-4">
        <div
          aria-hidden="true"
          className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-xl text-sm font-semibold ${
            offboarded || disabled
              ? 'bg-slate-100 text-slate-500'
              : role === 'admin'
                ? 'bg-[#003e7e]/10 text-[#003e7e]'
                : 'bg-slate-100 text-slate-700'
          }`}
        >
          {initialsOf(name)}
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
            <h2 id="selected-user-name" className="break-words text-xl font-semibold tracking-tight text-slate-900">
              {name}
            </h2>
            {englishName && englishName !== name && (
              <span className="text-sm font-normal text-slate-600">{englishName}</span>
            )}
            {title && (
              <span className="rounded-md bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">{title}</span>
            )}
          </div>

          <div className="mt-2.5 flex flex-wrap items-center gap-2">
            <Badge tone={role === 'admin' ? 'brand' : 'neutral'}>{getUserRoleLabel(role)}</Badge>
            <Badge tone={offboarded ? 'danger' : disabled ? 'neutral' : 'success'}>
              {offboarded ? '已离职' : disabled ? '已停用' : '正常'}
            </Badge>
            {mustChangePassword && !disabled && !offboarded && (
              <span className="inline-flex items-center gap-1 rounded-full bg-sky-50 px-2.5 py-0.5 text-xs font-medium text-sky-800">
                <KeyRound size={12} aria-hidden="true" />
                待首次改密
              </span>
            )}
            {isDormant && !disabled && !offboarded && (
              <span className="inline-flex items-center rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-medium text-amber-900">
                超180天未登录
              </span>
            )}
            {hasActiveSession && !disabled && !offboarded && (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-700">
                <ShieldCheck size={12} aria-hidden="true" />
                当前已登录
              </span>
            )}
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs text-slate-600">
            {email && (
              <span className="inline-flex items-center gap-1.5 break-all">
                <Mail size={13} aria-hidden="true" className="shrink-0 text-slate-400" />
                {email}
              </span>
            )}
            {phone && (
              <span className="inline-flex items-center gap-1.5 tabular-nums">
                <Phone size={13} aria-hidden="true" className="shrink-0 text-slate-400" />
                {phone}
              </span>
            )}
            <span className="inline-flex items-center gap-1.5 tabular-nums">
              <Clock size={13} aria-hidden="true" className="shrink-0 text-slate-400" />
              最近登录 · {lastLogin}
            </span>
            {createdAt && (
              <span className="tabular-nums text-slate-500">建号 · {createdAt}</span>
            )}
          </div>
        </div>
      </div>

      {error && <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
    </header>
  )
}
