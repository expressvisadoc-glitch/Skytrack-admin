import { useMemo, useState } from 'react'
import type { LeaveBalanceHistoryItem } from '../lib/api'
import { EmptyState } from './EmptyState'

interface LeaveBalanceHistoryProps {
  items: LeaveBalanceHistoryItem[]
  isLoading?: boolean
  /** Card classes, so the admin page and the employee portal can each use their own card style */
  className?: string
  /** Shown under the title */
  subtitle?: string
  emptyDescription?: string
}

const PAGE = 12

const KIND_STYLE: Record<string, { icon: string; tint: string }> = {
  credit: { icon: 'add_circle', tint: 'bg-emerald-50 text-emerald-600' },
  returned: { icon: 'undo', tint: 'bg-emerald-50 text-emerald-600' },
  adjustment: { icon: 'tune', tint: 'bg-slate-100 text-slate-600' },
  used: { icon: 'event_busy', tint: 'bg-red-50 text-red-600' },
}

function formatDays(days: number): string {
  const abs = Math.abs(days)
  const n = Number.isInteger(abs) ? String(abs) : abs.toFixed(1).replace(/\.0$/, '')
  return `${days >= 0 ? '+' : '−'}${n} ${abs === 1 ? 'day' : 'days'}`
}

function monthKey(iso: string): string {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })
}

function dayLabel(iso: string): string {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })
}

/**
 * Leave balance history: leave added (monthly credits, opening balance, admin adjustments, cancelled
 * leave returned) and leave used, newest first and grouped by month.
 */
export function LeaveBalanceHistory({
  items,
  isLoading = false,
  className = 'w-full rounded-2xl glass-panel border border-slate-200/70 shadow-sm p-6',
  subtitle = 'Leave added each month and leave used',
  emptyDescription = 'Monthly leave credits, adjustments and leave taken will appear here.',
}: LeaveBalanceHistoryProps) {
  const [filter, setFilter] = useState<'all' | 'casual' | 'sick'>('all')
  const [showAll, setShowAll] = useState(false)

  const filtered = useMemo(
    () => items.filter((i) => filter === 'all' || i.leaveType === filter),
    [items, filter]
  )
  const visible = showAll ? filtered : filtered.slice(0, PAGE)

  const groups = useMemo(() => {
    const out: { month: string; rows: LeaveBalanceHistoryItem[] }[] = []
    for (const row of visible) {
      const m = monthKey(row.date)
      const last = out[out.length - 1]
      if (last && last.month === m) last.rows.push(row)
      else out.push({ month: m, rows: [row] })
    }
    return out
  }, [visible])

  return (
    <div className={className}>
      <div className="flex flex-col md:flex-row md:items-center justify-between pb-4 mb-4 border-b border-slate-100 gap-3">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-red-50 text-red-600 flex items-center justify-center">
            <span className="material-symbols-outlined text-lg" aria-hidden="true">history</span>
          </div>
          <div>
            <h2 className="text-lg font-bold text-slate-900 leading-tight">Leave Balance History</h2>
            <span className="text-[11px] text-slate-400 font-medium">{subtitle}</span>
          </div>
        </div>
        <div className="flex items-center gap-1.5" role="tablist" aria-label="Leave type">
          {(['all', 'casual', 'sick'] as const).map((f) => (
            <button
              key={f}
              type="button"
              role="tab"
              aria-selected={filter === f}
              onClick={() => { setFilter(f); setShowAll(false) }}
              className={`px-3 py-1 rounded-full text-xs font-bold transition-colors cursor-pointer ${
                filter === f ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              {f === 'all' ? 'All' : f === 'casual' ? 'Casual' : 'Sick'}
            </button>
          ))}
        </div>
      </div>

      {isLoading ? (
        <div className="space-y-3" aria-busy="true">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-12 rounded-xl bg-slate-100 animate-pulse" />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <EmptyState compact icon="history" title="No leave history yet" description={emptyDescription} />
      ) : (
        <div className="space-y-5">
          {groups.map((g) => (
            <div key={g.month} className="space-y-1">
              <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-400 px-1">{g.month}</h3>
              <ul className="divide-y divide-slate-100">
                {g.rows.map((row) => {
                  const style = KIND_STYLE[row.kind] ?? KIND_STYLE.adjustment
                  const positive = row.days >= 0
                  return (
                    <li key={row.id} className="flex items-center gap-3 py-2.5 px-1">
                      <div className={`w-9 h-9 shrink-0 rounded-xl flex items-center justify-center ${style.tint}`}>
                        <span className="material-symbols-outlined text-[18px]" aria-hidden="true">{style.icon}</span>
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-sm font-bold text-slate-900">{row.title}</span>
                          <span className="text-[10px] font-bold uppercase tracking-wide text-slate-500 bg-slate-100 border border-slate-200/60 px-1.5 py-0.5 rounded-md">
                            {row.leaveType === 'sick' ? 'Sick' : 'Casual'}
                          </span>
                        </div>
                        {row.description && (
                          <p className="text-xs text-slate-500 truncate" title={row.description}>{row.description}</p>
                        )}
                      </div>
                      <div className="text-right shrink-0">
                        <div className={`text-sm font-extrabold font-mono ${positive ? 'text-emerald-600' : 'text-red-600'}`}>
                          {formatDays(row.days)}
                        </div>
                        <div className="text-[11px] text-slate-400 font-medium">{dayLabel(row.date)}</div>
                      </div>
                    </li>
                  )
                })}
              </ul>
            </div>
          ))}
          {filtered.length > PAGE && (
            <button
              type="button"
              onClick={() => setShowAll((v) => !v)}
              className="w-full h-9 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold transition-colors cursor-pointer"
            >
              {showAll ? 'Show less' : `Show all ${filtered.length}`}
            </button>
          )}
        </div>
      )}
    </div>
  )
}
