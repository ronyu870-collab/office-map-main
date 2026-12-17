'use client'

import * as React from 'react'
import Link from 'next/link'
import { Check, ClipboardList, Clock, Copy, KeyRound, Mail, Phone, ScanEye, ShieldCheck } from 'lucide-react'
import { Badge, Button } from '@/src/components/ui'
import { getUserRoleLabel } from '@/src/types/auth'
import { useAdminEditProtection } from './AdminEditProtection'
import { profileAuditHref } from './UserActivityOverview'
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
  internalNumber,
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
}: {
  id: string
  name: string
  englishName?: string | null
  title?: string | null
  internalNumber?: string | null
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
}) {
  const { simulate, entering, error, isImpersonating } = useStartUserSimulation(operatorId)
  const { requestNavigation } = useAdminEditProtection()
  const [copiedContact, setCopiedContact] = React.useState(false)
  const canSimulate = operatorId && operatorId !== id && !disabled && !offboarded && !!role && !isImpersonating

  const copyContact = async () => {
    const text = [name, englishName && englishName !== name ? englishName : null, title, email, phone].filter(Boolean).join(' · ')
    try {
      await navigator.clipboard.writeText(text)
      setCopiedContact(true)
      window.setTimeout(() => setCopiedContact(false), 1800)
    } catch { /* ignore */ }
  }

  return (
    <header className="rounded-xl border border-[var(--cd-color-border)] bg-[var(--cd-color-surface)] px-4 py-3.5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3.5">
          <div
            aria-hidden="true"
            className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-sm font-semibold ${
              offboarded || disabled
                ? 'bg-slate-100 text-slate-500'
                : role === 'admin'
                  ? 'bg-[#003e7e]/10 text-[#003e7e]'
                  : 'bg-slate-100 text-slate-700'
            }`}
          >
            {initialsOf(name)}
          </div>

          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <h2 id="selected-user-name" className="text-lg font-semibold leading-tight text-slate-900">
                {name}
              </h2>
              {englishName && englishName !== name && (
                <span className="text-sm text-slate-600">{englishName}</span>
              )}
              {title && (
                <span className="text-xs text-slate-500">· {title}</span>
              )}
              {internalNumber && (
                <span className="text-xs tabular-nums text-slate-500">({internalNumber})</span>
              )}
              <Badge tone={role === 'admin' ? 'brand' : 'neutral'}>{getUserRoleLabel(role)}</Badge>
              <Badge tone={offboarded ? 'danger' : disabled ? 'neutral' : 'success'}>
                {offboarded ? '已离职' : disabled ? '已停用' : '正常'}
              </Badge>
              {mustChangePassword && !disabled && !offboarded && (
                <span className="inline-flex items-center gap-1 rounded bg-sky-50 px-2 py-0.5 text-xs font-medium text-sky-800">
                  <KeyRound size={11} aria-hidden="true" />
                  待改密
                </span>
              )}
              {isDormant && !disabled && !offboarded && (
                <span className="inline-flex items-center rounded bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-900">
                  超180天未登录
                </span>
              )}
              {hasActiveSession && !disabled && !offboarded && (
                <span className="inline-flex items-center gap-1 rounded bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700">
                  <ShieldCheck size={11} aria-hidden="true" />
                  在线
                </span>
              )}
            </div>

            <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
              {email && (
                <span className="inline-flex items-center gap-1 break-all">
                  <Mail size={12} aria-hidden="true" className="shrink-0 text-slate-400" />
                  {email}
                </span>
              )}
              {phone && (
                <span className="inline-flex items-center gap-1 tabular-nums">
                  <Phone size={12} aria-hidden="true" className="shrink-0 text-slate-400" />
                  {phone}
                </span>
              )}
              <span className="inline-flex items-center gap-1 tabular-nums">
                <Clock size={12} aria-hidden="true" className="shrink-0 text-slate-400" />
                最近登录 {lastLogin}
              </span>
              {createdAt && <span className="tabular-nums text-slate-500">建号 {createdAt}</span>}
            </div>
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => void copyContact()}
            className="inline-flex h-8 items-center gap-1 rounded-lg border border-[var(--cd-color-border)] bg-white px-2.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-[var(--cd-color-brand)]"
          >
            {copiedContact ? <Check size={13} className="text-emerald-600" aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}
            {copiedContact ? '已复制' : '复制名片'}
          </button>
          {canSimulate && (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className="h-8"
              disabled={busy || Boolean(entering)}
              onClick={() => void requestNavigation(() => { void simulate({ id, name, disabled }) })}
            >
              <ScanEye size={14} aria-hidden="true" />
              {entering ? '正在进入…' : '模拟该用户视角'}
            </Button>
          )}
          <Link
            href={profileAuditHref(id)}
            prefetch={false}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--cd-color-border)] bg-white px-2.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 hover:text-[var(--cd-color-brand)] focus-visible:outline-2 focus-visible:outline-[var(--cd-color-brand)]"
          >
            <ClipboardList size={14} aria-hidden="true" />
            查看全部审计
          </Link>
        </div>
      </div>

      {error && <p role="alert" className="mt-2.5 rounded-lg bg-red-50 px-3 py-1.5 text-xs text-red-700">{error}</p>}
    </header>
  )
}
