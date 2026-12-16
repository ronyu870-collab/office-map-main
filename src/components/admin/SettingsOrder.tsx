'use client'

import { useRef, type ReactNode } from 'react'
import { ArrowDown, ArrowUp, GripVertical } from 'lucide-react'

export const field = 'min-h-11 min-w-0 max-w-full rounded-lg bg-slate-50 px-3 text-sm text-slate-900 ring-1 ring-slate-300 focus:outline-blue-700'
export function SettingsOrder<T>({ rows, change, render, label }: {
  rows: T[]; change: (rows: T[]) => void; render: (row: T, index: number) => ReactNode; label: (row: T) => string
}) {
  const dragging = useRef<number | null>(null)
  function move(from: number, to: number) {
    const next = [...rows]
    next.splice(to, 0, ...next.splice(from, 1))
    change(next)
  }
  return <ol className="divide-y divide-slate-200">
    {rows.map((row, index) => <li key={label(row)} draggable
      onDragStart={() => { dragging.current = index }}
      onDragEnd={() => { dragging.current = null }}
      onDragOver={event => event.preventDefault()}
      onDrop={event => { event.preventDefault(); if (dragging.current !== null) move(dragging.current, index) }}
      className="flex min-w-0 flex-wrap items-center gap-2 py-2">
      <GripVertical className="hidden cursor-grab text-slate-600 sm:block" size={16} aria-hidden />
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-3">{render(row, index)}</div>
      <div className="flex">
        {([-1, 1] as const).map(delta => <button key={delta} type="button" aria-label={label(row) + (delta < 0 ? '上移' : '下移')}
          className="grid size-11 place-items-center rounded-lg text-blue-900 hover:bg-blue-100 disabled:text-slate-400"
          disabled={index + delta < 0 || index + delta >= rows.length} onClick={() => move(index, index + delta)}>
          {delta < 0 ? <ArrowUp size={17} /> : <ArrowDown size={17} />}
        </button>)}
      </div>
    </li>)}
  </ol>
}
