'use client'

import * as React from 'react'
import Link from 'next/link'
import { Check, ClipboardList, Clock, Copy, KeyRound, Mail, Phone, ScanEye } from 'lucide-react'
import { Button } from '@/src/components/ui'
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
  const unavailable = Boolean(offboarded || disabled)
  const canSimulate = operatorId && operatorId !== id && !unavailable && !!role && !isImpersonating

  const copyContact = async () => {
    const text = [name, englishName && englishName !== name ? englishName : null, title, email, phone].filter(Boolean).join(' · ')
    try {
      await navigator.clipboard.writeText(text)
      setCopiedContact(true)
      window.setTimeout(() => setCopiedContact(false), 1800)
    } catch { /* ignore */ }
  }

  return (
    <header className="rounded-xl border border-[#e8ecf2] bg-white px-5 py-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3.5">
          <div
            aria-hidden="true"
            className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-[13px] font-semibold tracking-tight ${
              unavailable
                ? 'bg-slate-100 text-slate-400'
                : role === 'admin'
                  ? 'bg-[#eaf1fb] text-[#003e7e]'
                  : 'bg-[#f2f5f9] text-[#334155]'
            }`}
          >
            {initialsOf(name)}
          </div>

          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
              <h2 id="selected-user-name" className="text-[17px] font-semibold leading-tight tracking-[-0.015em] text-[#111827]">
                {name}
              </h2>
              {englishName && englishName !== name && (
                <span className="text-[13.5px] font-normal text-[#6b7280]">{englishName}</span>
              )}
              {title && (
                <span className="text-[13px] text-[#6b7280]">· {title}</span>
              )}
              {internalNumber && (
                <span className="text-[12px] tabular-nums text-[#9ca3af]">{internalNumber}</span>
              )}
              <span className={`rounded-full px-2 py-0.5 text-[12px] font-medium ${role === 'admin' ? 'bg-[#eef4fb] text-[#003e7e]' : 'bg-[#f3f5f8] text-[#4b5563]'}`}>
                {getUserRoleLabel(role)}
              </span>
              <span className="inline-flex items-center gap-1.5 text-[12.5px] text-[#4b5563]">
                <span className={`h-1.5 w-1.5 rounded-full ${offboarded ? 'bg-rose-400' : disabled ? 'bg-amber-500' : 'bg-emerald-500'}`} />
                {offboarded ? '已离职' : disabled ? '临时停用' : '在职'}
              </span>
              {mustChangePassword && !unavailable && (
                <span className="inline-flex items-center gap-1 rounded-full bg-sky-50 px-2 py-0.5 text-[12px] font-medium text-sky-700">
                  <KeyRound size={11} aria-hidden="true" />
                  待改密
                </span>
              )}
              {isDormant && !unavailable && (
                <span className="inline-flex items-center rounded-full bg-amber-50 px-2 py-0.5 text-[12px] font-medium text-amber-700">
                  超180天未登录
                </span>
              )}
              {hasActiveSession && !unavailable && (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[12px] font-medium text-emerald-700">
                  在线
                </span>
              )}
            </div>

            <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-[12.5px] text-[#6b7280]">
              {email && (
                <span className="inline-flex items-center gap-1.5 break-all">
                  <Mail size={12} aria-hidden="true" className="shrink-0 text-[#9ca3af]" />
                  {email}
                </span>
              )}
              {phone && (
                <span className="inline-flex items-center gap-1.5 tabular-nums">
                  <Phone size={12} aria-hidden="true" className="shrink-0 text-[#9ca3af]" />
                  {phone}
                </span>
              )}
              <span className="inline-flex items-center gap-1.5 tabular-nums">
                <Clock size={12} aria-hidden="true" className="shrink-0 text-[#9ca3af]" />
                最近登录 {lastLogin}
              </span>
              {createdAt && <span className="tabular-nums text-[#9ca3af]">建号 {createdAt}</span>}
            </div>
          </div>
        </div>

        <div className="grid w-full min-w-0 max-w-full grid-cols-2 items-center gap-1.5 max-sm:[&>*]:justify-center sm:flex sm:w-auto sm:flex-wrap">
          <button
            type="button"
            onClick={() => void copyContact()}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[12.5px] font-medium text-[#4b5563] transition hover:bg-[#f3f5f8] hover:text-[#111827] focus-visible:outline-2 focus-visible:outline-[var(--cd-color-brand)]"
          >
            {copiedContact ? <Check size={13} className="text-emerald-600" aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}
            {copiedContact ? '已复制' : '复制名片'}
          </button>
          {canSimulate && (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className="h-8 border-[#e2e7ef] bg-white text-[12.5px] font-medium text-[#1f2937] shadow-none hover:bg-[#f8fafc] max-sm:order-first max-sm:col-span-2"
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
            className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[12.5px] font-medium text-[#4b5563] transition hover:bg-[#f3f5f8] hover:text-[#003e7e] focus-visible:outline-2 focus-visible:outline-[var(--cd-color-brand)]"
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
