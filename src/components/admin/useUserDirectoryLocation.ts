'use client'

import { useState } from 'react'
import { useWorkspaceSearch, writeWorkspaceLocation } from '@/src/components/ui/useWorkspaceSearch'
import type { SortField, SortDirection } from './userDirectoryHelpers'

const statuses = ['all', 'active', 'disabled', 'offboarded', 'dormant', 'pending_password'] as const
const roles = ['all', 'admin', 'editor', 'viewer'] as const
const sorts = ['smart', 'name', 'role', 'buildings', 'last_login'] as const satisfies readonly SortField[]
export type StatusFilter = typeof statuses[number]
export type RoleFilter = typeof roles[number]

type Parameters = {
  userId: string | null
  filter: StatusFilter | null
  role: RoleFilter | null
  sort: SortField | null
  direction: SortDirection | null
  search: 'local' | null
  expanded: 'departed' | null
}

export function useUserDirectoryLocation(initialDormant: boolean, initialUserId: string | null, searchKey: string | null) {
  const url = new URLSearchParams(useWorkspaceSearch())
  const linked = url.get('section') === 'users'
  const [local, setLocal] = useState(() => {
    const params = new URLSearchParams()
    if (initialDormant) params.set('filter', 'dormant')
    if (initialUserId) params.set('userId', initialUserId)
    return params
  })
  const query = linked ? url : local
  // Names, addresses and phone numbers stay out of history and referrer URLs.
  const [text, setText] = useState(() => {
    try { return searchKey ? sessionStorage.getItem(searchKey) ?? '' : '' } catch { return '' }
  })

  const search = query.get('search') === 'local' || (!query.has('filter') && !query.has('userId')) ? text : ''

  function update(patch: Partial<Parameters>) {
    const next = linked ? new URLSearchParams(window.location.search) : new URLSearchParams(local)
    // Carry a restored search through the next filter change or profile visit.
    if (search && !('search' in patch)) next.set('search', 'local')
    for (const [key, value] of Object.entries(patch)) {
      if (value) next.set(key, value)
      else next.delete(key)
    }
    if (!linked) setLocal(next)
    else if (next.toString() !== url.toString()) {
      writeWorkspaceLocation(window.location.pathname + '?' + next + window.location.hash, true)
    }
  }

  function changeText(value: string) {
    setText(value)
    try {
      if (searchKey && value) sessionStorage.setItem(searchKey, value)
      else if (searchKey) sessionStorage.removeItem(searchKey)
    } catch { /* In-memory search still works without storage. */ }
  }

  return {
    userId: query.get('userId'),
    statusFilter: statuses.find(value => value === query.get('filter')) ?? 'all',
    roleFilter: roles.find(value => value === query.get('role')) ?? 'all',
    sortField: sorts.find(value => value === query.get('sort')) ?? 'smart',
    sortDirection: query.get('direction') === 'asc' ? 'asc' as const : 'desc' as const,
    offboardedExpanded: query.get('expanded') === 'departed',
    search,
    changeText,
    update,
  }
}
