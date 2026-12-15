import { type PayrollMonthRow, type SalaryDay } from '../lib/api'
import { formatDays, formatMinutes, lateDeductionDetail } from '../lib/salary'
import { openEmployeeScreen } from '../lib/navigation'

export type DayDetail =
  | { status: 'loading' }
  | { status: 'ready'; days: SalaryDay[] }
  | { status: 'unavailable' }
  | { status: 'error'; message: string }

const DAY_REASON: Record<SalaryDay['type'], { label: string; icon: string; tone: string }> = {
  absent: { label: 'Absent', icon: 'person_off', tone: 'bg-rose-50 text-rose-700 border-rose-200/70' },
  lop_leave: { label: 'Unpaid leave', icon: 'event_busy', tone: 'bg-purple-50 text-purple-700 border-purple-200/70' },
  late: { label: 'Late check-in', icon: 'schedule', tone: 'bg-amber-50 text-amber-800 border-amber-200/80' },
}

function dayReason(day: SalaryDay, perMinute: boolean): string {
  if (day.type === 'absent') {
    return day.days < 1 ? `No check-in · ${formatDays(day.days)} day deducted` : 'No check-in recorded · full day deducted'
  }
  if (day.type === 'lop_leave') {
    return day.days < 1 ? `Leave without pay · half day` : 'Leave without pay · full day'
  }
  if (perMinute) return day.minutes ? `${formatMinutes(day.minutes)} late · charged per minute` : 'Late · charged per minute'
  return day.minutes ? `${formatMinutes(day.minutes)} late · counts as a late mark` : 'Counts as a late mark'
}

function dayLabel(iso: string): { weekday: string; date: string } {
  const d = new Date(`${iso.slice(0, 10)}T12:00:00`)
  if (isNaN(d.getTime())) return { weekday: '', date: iso }
  return {
    weekday: d.toLocaleDateString('en-GB', { weekday: 'short' }),
    date: d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }),
  }
}

/** The expanded part of a payroll row: what was deducted, on which days, and why. */
export function PayrollDayDetail({
  row,
  detail,
  amount,
  onRetry,
}: {
  row: PayrollMonthRow
  detail?: DayDetail
  amount: (value?: number | null) => string
  onRetry: () => void
}) {
  const { salary, employee } = row
  const perMinute = salary.latePenaltyMode === 'per_minute'
  const lateMarksMode = !perMinute

  const summary = [
    { key: 'absent', label: 'Absences', detail: `${formatDays(salary.absenceDays)} day${salary.absenceDays === 1 ? '' : 's'}`, value: salary.absenceAmount },
    { key: 'lop', label: 'Unpaid leave', detail: `${formatDays(salary.lopLeaveDays)} day${salary.lopLeaveDays === 1 ? '' : 's'}`, value: salary.lopLeaveAmount },
    { key: 'late', label: 'Late check-ins', detail: lateDeductionDetail(salary), value: salary.lateAmount },
  ]

  return (
    <div className="sticky left-0 w-full max-w-[calc(100vw-2rem)] lg:max-w-none p-3 sm:p-4 flex flex-col gap-4 cursor-default" onClick={(e) => e.stopPropagation()}>
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-2.5">
        {summary.map((item) => (
          <div key={item.key} className="flex items-start justify-between gap-3 px-3.5 py-2.5 rounded-xl bg-white/80 border border-slate-200/70">
            <div className="flex flex-col min-w-0">
              <span className="text-[10.5px] font-bold text-slate-400 uppercase tracking-wider">{item.label}</span>
              <span className="text-xs text-slate-600 mt-0.5">{item.detail}</span>
            </div>
            <span className={`text-sm font-bold whitespace-nowrap ${(item.value ?? 0) > 0 ? 'text-red-600' : 'text-slate-400'}`}>
              {(item.value ?? 0) > 0 ? `−${amount(item.value)}` : '—'}
            </span>
          </div>
        ))}
        <div className="flex items-start justify-between gap-3 px-3.5 py-2.5 rounded-xl bg-slate-800 text-white">
          <div className="flex flex-col min-w-0">
            <span className="text-[10.5px] font-bold text-slate-300 uppercase tracking-wider">Total deducted</span>
            <span className="text-xs text-slate-300 mt-0.5">{formatDays(salary.totalLopDays)} day{salary.totalLopDays === 1 ? '' : 's'} of pay</span>
          </div>
          <span className="text-sm font-extrabold whitespace-nowrap">{(salary.totalDeductions ?? 0) > 0 ? `−${amount(salary.totalDeductions)}` : amount(0)}</span>
        </div>
      </div>

      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-3">
          <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Days that reduced pay</span>
          <button
            type="button"
            onClick={() => openEmployeeScreen('attendance', employee.employeeId)}
            className="inline-flex items-center gap-1 text-xs font-bold text-red-600 hover:text-red-700 cursor-pointer"
          >
            Open attendance
            <span className="material-symbols-outlined text-[15px]">arrow_forward</span>
          </button>
        </div>

        {!detail || detail.status === 'loading' ? (
          <div className="flex flex-col gap-1.5" aria-busy="true" aria-label="Loading days">
            {[0, 1, 2].map((i) => (
              <div key={i} className="h-11 rounded-xl bg-slate-100 animate-pulse" />
            ))}
          </div>
        ) : detail.status === 'error' ? (
          <div className="flex items-center justify-between gap-3 px-3.5 py-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700">
            <span>{detail.message}</span>
            <button type="button" onClick={onRetry} className="font-bold cursor-pointer">Retry</button>
          </div>
        ) : detail.status === 'unavailable' ? (
          <p className="px-3.5 py-3 rounded-xl bg-slate-50 border border-slate-200/70 text-xs text-slate-500">
            The day-by-day list for this month is not available yet. Open attendance to see each day.
          </p>
        ) : detail.days.length === 0 ? (
          <p className="px-3.5 py-3 rounded-xl bg-emerald-50 border border-emerald-200/70 text-xs font-semibold text-emerald-700">
            No absences, unpaid leave or late check-ins this month.
          </p>
        ) : (
          <ul className="flex flex-col gap-1.5">
            {[...detail.days]
              .sort((a, b) => a.date.localeCompare(b.date))
              .map((day) => {
                const reason = DAY_REASON[day.type] ?? DAY_REASON.absent
                const label = dayLabel(day.date)
                const charged = day.amount > 0
                return (
                  <li
                    key={`${day.date}-${day.type}`}
                    className="flex items-center gap-3 px-2.5 sm:px-3 py-2 rounded-xl bg-white/80 border border-slate-200/70"
                  >
                    <span className="w-12 shrink-0 flex flex-col items-center justify-center rounded-lg bg-slate-50 border border-slate-100 py-1">
                      <span className="text-[9.5px] font-bold text-slate-400 uppercase leading-none">{label.weekday}</span>
                      <span className="text-xs font-bold text-slate-800 leading-tight mt-0.5">{label.date}</span>
                    </span>
                    <span className="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-2.5 min-w-0 flex-1">
                      <span className={`inline-flex items-center gap-1 self-start px-2 py-0.5 rounded-full border text-[11px] font-bold ${reason.tone}`}>
                        <span className="material-symbols-outlined text-[13px]">{reason.icon}</span>
                        {reason.label}
                      </span>
                      <span className="text-xs text-slate-500 min-w-0">{dayReason(day, perMinute)}</span>
                    </span>
                    <span className={`text-xs font-bold whitespace-nowrap ${charged ? 'text-red-600' : 'text-slate-400'}`}>
                      {charged ? `−${amount(day.amount)}` : day.type === 'late' && lateMarksMode ? 'Late mark' : '—'}
                    </span>
                  </li>
                )
              })}
          </ul>
        )}
        {lateMarksMode && (salary.lateMarks ?? 0) > 0 && (
          <p className="text-[11px] text-slate-400">
            Late marks are charged together, not per day: {lateDeductionDetail(salary)}
            {(salary.lateAmount ?? 0) > 0 ? ` = −${amount(salary.lateAmount)}` : ''}.
          </p>
        )}
      </div>
    </div>
  )
}
