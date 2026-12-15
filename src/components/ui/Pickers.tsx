import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { Popover } from './Popover'
import { useIsPhone } from './useIsPhone'

/*
 * Themed replacements for the browser's <select>, date, month and time inputs. Each one is a button that opens a
 * popover on desktop and a bottom sheet on phones, works with the keyboard, and follows the light and dark themes.
 * Values keep the native formats (YYYY-MM-DD, YYYY-MM, HH:MM in 24 hours) so callers only swap the element.
 */

const DEFAULT_FIELD =
  'w-full h-11 px-3.5 rounded-xl bg-slate-50 border border-slate-200 text-xs font-semibold text-slate-800 hover:bg-white focus:bg-white focus:outline-none focus:border-red-500 focus:ring-2 focus:ring-red-500/15 transition-all'

const pad = (n: number) => String(n).padStart(2, '0')
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const WEEKDAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su']

function todayIso(): string {
  const d = new Date()
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

function parseIso(value?: string | null): { y: number; m: number; d: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value ?? '')
  if (!match) return null
  return { y: Number(match[1]), m: Number(match[2]) - 1, d: Number(match[3]) }
}

function toIso(y: number, m: number, d: number): string {
  const date = new Date(y, m, d)
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

function formatPickerDate(value?: string | null): string {
  const p = parseIso(value)
  if (!p) return ''
  return new Date(p.y, p.m, p.d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
}

function formatPickerTime(value?: string | null): string {
  const match = /^(\d{1,2}):(\d{2})/.exec(value ?? '')
  if (!match) return ''
  const h = Number(match[1])
  return `${pad(h % 12 || 12)}:${match[2]} ${h < 12 ? 'AM' : 'PM'}`
}

function Chevron({ open }: { open: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={`material-symbols-outlined text-[18px] text-slate-400 shrink-0 transition-transform duration-150 ${open ? 'rotate-180' : ''}`}
    >
      expand_more
    </span>
  )
}

/** Keeps native form validation (`required`) working for a picker inside a <form> */
function RequiredShadow({ value, required, label }: { value: string; required?: boolean; label?: string }) {
  if (!required) return null
  return (
    <input
      tabIndex={-1}
      aria-hidden="true"
      required
      value={value}
      onChange={() => {}}
      title={label}
      className="absolute inset-x-0 bottom-0 h-px w-full opacity-0 pointer-events-none"
    />
  )
}

interface TriggerProps {
  id?: string
  ariaLabel?: string
  className?: string
  disabled?: boolean
  open: boolean
  onToggle: () => void
  onKeyDown?: (e: KeyboardEvent<HTMLButtonElement>) => void
  icon?: string
  text: ReactNode
  placeholder?: boolean
  triggerRef: React.RefObject<HTMLButtonElement | null>
  hasPopup: 'listbox' | 'dialog'
}

function Trigger({ id, ariaLabel, className, disabled, open, onToggle, onKeyDown, icon, text, placeholder, triggerRef, hasPopup }: TriggerProps) {
  return (
    <button
      ref={triggerRef}
      id={id}
      type="button"
      disabled={disabled}
      aria-label={ariaLabel}
      aria-haspopup={hasPopup}
      aria-expanded={open}
      onClick={onToggle}
      onKeyDown={onKeyDown}
      className={`${className ?? DEFAULT_FIELD} flex items-center justify-between gap-2 text-left cursor-pointer disabled:cursor-not-allowed disabled:opacity-50`}
    >
      <span className="flex items-center gap-2 min-w-0">
        {icon && <span aria-hidden="true" className="material-symbols-outlined text-[17px] text-red-600 shrink-0">{icon}</span>}
        <span className={`truncate ${placeholder ? 'text-slate-400 font-medium' : ''}`}>{text}</span>
      </span>
      <Chevron open={open} />
    </button>
  )
}

// ---------------------------------------------------------------------------------------------------------------
// Select
// ---------------------------------------------------------------------------------------------------------------

export interface SelectOption {
  value: string
  label: string
  description?: string
  disabled?: boolean
}

interface SelectProps {
  value: string
  onChange: (value: string) => void
  options: SelectOption[]
  placeholder?: string
  id?: string
  'aria-label'?: string
  className?: string
  disabled?: boolean
  required?: boolean
  /** Shows a filter box; on by default for long lists */
  searchable?: boolean
  /** Heading of the phone sheet; defaults to aria-label or placeholder */
  title?: string
  icon?: string
  /** Text on the trigger instead of the selected option's label */
  displayValue?: ReactNode
  menuWidth?: number | 'anchor'
}

export function Select({
  value,
  onChange,
  options,
  placeholder = 'Select…',
  id,
  'aria-label': ariaLabel,
  className,
  disabled,
  required,
  searchable,
  title,
  icon,
  displayValue,
  menuWidth = 'anchor',
}: SelectProps) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(-1)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const listRef = useRef<HTMLUListElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const isPhone = useIsPhone()
  const listId = useId()
  const showSearch = searchable ?? options.length > 8

  const selected = options.find((o) => o.value === value)
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return options
    return options.filter((o) => o.label.toLowerCase().includes(q) || o.description?.toLowerCase().includes(q))
  }, [options, query])

  const openMenu = () => {
    if (disabled) return
    setQuery('')
    setActive(Math.max(0, options.findIndex((o) => o.value === value)))
    setOpen(true)
  }
  const close = () => setOpen(false)
  const choose = (opt: SelectOption) => {
    if (opt.disabled) return
    onChange(opt.value)
    setOpen(false)
    triggerRef.current?.focus()
  }

  useEffect(() => {
    if (!open) return
    const t = window.setTimeout(() => {
      if (showSearch && !isPhone) searchRef.current?.focus()
      else listRef.current?.focus()
      listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
    }, 0)
    return () => window.clearTimeout(t)
  }, [open, showSearch, isPhone])

  useEffect(() => {
    listRef.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [active])

  const move = (delta: number) => {
    if (filtered.length === 0) return
    let next = active
    for (let i = 0; i < filtered.length; i++) {
      next = (next + delta + filtered.length) % filtered.length
      if (!filtered[next].disabled) break
    }
    setActive(next)
  }

  const typeahead = useRef({ text: '', at: 0 })
  const onListKey = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); move(1) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); move(-1) }
    else if (e.key === 'Home') { e.preventDefault(); setActive(0) }
    else if (e.key === 'End') { e.preventDefault(); setActive(filtered.length - 1) }
    else if (e.key === 'Enter' || (e.key === ' ' && !showSearch)) {
      e.preventDefault()
      const opt = filtered[active]
      if (opt) choose(opt)
    } else if (e.key === 'Tab') close()
    else if (!showSearch && e.key.length === 1) {
      const now = Date.now()
      typeahead.current.text = now - typeahead.current.at > 700 ? e.key : typeahead.current.text + e.key
      typeahead.current.at = now
      const idx = filtered.findIndex((o) => o.label.toLowerCase().startsWith(typeahead.current.text.toLowerCase()))
      if (idx >= 0) setActive(idx)
    }
  }

  const onTriggerKey = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (!open && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      e.preventDefault()
      openMenu()
    }
  }

  return (
    <span className="relative block min-w-0">
      <Trigger
        id={id}
        ariaLabel={ariaLabel}
        className={className}
        disabled={disabled}
        open={open}
        onToggle={() => (open ? close() : openMenu())}
        onKeyDown={onTriggerKey}
        icon={icon}
        text={displayValue ?? selected?.label ?? placeholder}
        placeholder={!selected && !displayValue}
        triggerRef={triggerRef}
        hasPopup="listbox"
      />
      <RequiredShadow value={value} required={required} label={ariaLabel ?? placeholder} />
      <Popover open={open} onClose={close} anchorRef={triggerRef} title={title ?? ariaLabel ?? placeholder} width={menuWidth}>
        <div className="flex flex-col">
          {showSearch && (
            <div className="sticky top-0 z-10 p-2 bg-white border-b border-slate-100">
              <div className="relative">
                <span aria-hidden="true" className="material-symbols-outlined absolute left-2.5 top-1/2 -translate-y-1/2 text-[17px] text-slate-400">search</span>
                <input
                  ref={searchRef}
                  value={query}
                  onChange={(e) => { setQuery(e.target.value); setActive(0) }}
                  onKeyDown={onListKey}
                  placeholder="Search…"
                  aria-controls={listId}
                  aria-label="Search options"
                  className="w-full h-9 pl-8 pr-3 rounded-lg bg-slate-50 border border-slate-200 text-xs font-medium text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-red-500 focus:ring-2 focus:ring-red-500/15"
                />
              </div>
            </div>
          )}
          <ul
            ref={listRef}
            id={listId}
            role="listbox"
            tabIndex={-1}
            aria-label={ariaLabel ?? title ?? placeholder}
            aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined}
            onKeyDown={onListKey}
            className="p-1.5 flex flex-col gap-0.5 focus:outline-none"
          >
            {filtered.length === 0 ? (
              <li className="px-3 py-6 text-center text-xs text-slate-400">No matches</li>
            ) : (
              filtered.map((opt, i) => {
                const isSel = opt.value === value
                const isActive = i === active
                return (
                  <li
                    key={opt.value || `__empty-${i}`}
                    id={`${listId}-${i}`}
                    data-index={i}
                    role="option"
                    aria-selected={isSel}
                    aria-disabled={opt.disabled || undefined}
                    onMouseEnter={() => setActive(i)}
                    onClick={() => choose(opt)}
                    className={`flex items-center justify-between gap-3 px-3 rounded-xl cursor-pointer select-none ${isPhone ? 'py-3 text-sm' : 'py-2 text-xs'} ${
                      opt.disabled
                        ? 'opacity-40 cursor-not-allowed'
                        : isSel
                          ? 'bg-red-50 text-red-700 font-bold'
                          : isActive
                            ? 'bg-slate-100 text-slate-900 font-semibold'
                            : 'text-slate-700 font-medium'
                    }`}
                  >
                    <span className="flex flex-col min-w-0">
                      <span className="truncate">{opt.label}</span>
                      {opt.description && <span className="text-[11px] font-medium text-slate-400 truncate">{opt.description}</span>}
                    </span>
                    {isSel && <span aria-hidden="true" className="material-symbols-outlined text-[17px] text-red-600 shrink-0">check</span>}
                  </li>
                )
              })
            )}
          </ul>
        </div>
      </Popover>
    </span>
  )
}

// ---------------------------------------------------------------------------------------------------------------
// Date picker
// ---------------------------------------------------------------------------------------------------------------

interface DatePickerProps {
  value: string
  onChange: (value: string) => void
  min?: string
  max?: string
  id?: string
  'aria-label'?: string
  placeholder?: string
  className?: string
  disabled?: boolean
  required?: boolean
  /** Shows a Clear button (only when not required) */
  clearable?: boolean
  icon?: string | null
  title?: string
}

export function DatePicker({
  value,
  onChange,
  min,
  max,
  id,
  'aria-label': ariaLabel,
  placeholder = 'Select date',
  className,
  disabled,
  required,
  clearable = false,
  icon = 'calendar_today',
  title,
}: DatePickerProps) {
  const [open, setOpen] = useState(false)
  const triggerRef = useRef<HTMLButtonElement>(null)

  return (
    <span className="relative block min-w-0">
      <Trigger
        id={id}
        ariaLabel={ariaLabel}
        className={className}
        disabled={disabled}
        open={open}
        onToggle={() => setOpen((v) => !v)}
        icon={icon ?? undefined}
        text={formatPickerDate(value) || placeholder}
        placeholder={!value}
        triggerRef={triggerRef}
        hasPopup="dialog"
      />
      <RequiredShadow value={value} required={required} label={ariaLabel ?? placeholder} />
      <Popover open={open} onClose={() => setOpen(false)} anchorRef={triggerRef} title={title ?? ariaLabel ?? 'Choose a date'} width={308}>
        <CalendarPanel
          value={value}
          min={min}
          max={max}
          clearable={clearable && !required}
          onPick={(v) => {
            onChange(v)
            setOpen(false)
            triggerRef.current?.focus()
          }}
        />
      </Popover>
    </span>
  )
}

interface CalendarPanelProps {
  value: string
  min?: string
  max?: string
  clearable?: boolean
  onPick: (value: string) => void
}

export function CalendarPanel({ value, min, max, clearable, onPick }: CalendarPanelProps) {
  const isPhone = useIsPhone()
  const today = todayIso()
  const start = parseIso(value) ?? parseIso(max && today > max ? max : min && today < min ? min : today)!
  const [view, setView] = useState({ y: start.y, m: start.m })
  const [focus, setFocus] = useState(toIso(start.y, start.m, start.d))
  const [mode, setMode] = useState<'days' | 'months'>('days')
  const gridRef = useRef<HTMLDivElement>(null)

  const inRange = (iso: string) => (!min || iso >= min) && (!max || iso <= max)

  // Monday-first grid of 6 weeks
  const cells = useMemo(() => {
    const first = new Date(view.y, view.m, 1)
    const offset = (first.getDay() + 6) % 7
    return Array.from({ length: 42 }, (_, i) => {
      const d = new Date(view.y, view.m, 1 - offset + i)
      return { iso: toIso(d.getFullYear(), d.getMonth(), d.getDate()), day: d.getDate(), inMonth: d.getMonth() === view.m }
    })
  }, [view])

  useEffect(() => {
    if (mode !== 'days') return
    const t = window.setTimeout(() => {
      const btn = gridRef.current?.querySelector<HTMLButtonElement>(`[data-iso="${focus}"]`)
      btn?.focus({ preventScroll: true })
    }, 0)
    return () => window.clearTimeout(t)
  }, [focus, mode, view])

  const shiftMonth = (delta: number) => {
    const d = new Date(view.y, view.m + delta, 1)
    setView({ y: d.getFullYear(), m: d.getMonth() })
  }

  const moveFocus = (days: number) => {
    const p = parseIso(focus)!
    const next = toIso(p.y, p.m, p.d + days)
    const np = parseIso(next)!
    setFocus(next)
    if (np.m !== view.m || np.y !== view.y) setView({ y: np.y, m: np.m })
  }

  const onGridKey = (e: KeyboardEvent) => {
    const map: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }
    if (map[e.key] !== undefined) {
      e.preventDefault()
      moveFocus(map[e.key])
    } else if (e.key === 'PageUp' || e.key === 'PageDown') {
      e.preventDefault()
      const p = parseIso(focus)!
      const next = toIso(p.y, p.m + (e.key === 'PageUp' ? -1 : 1), Math.min(p.d, 28))
      const np = parseIso(next)!
      setFocus(next)
      setView({ y: np.y, m: np.m })
    }
  }

  const minYM = min ? min.slice(0, 7) : null
  const maxYM = max ? max.slice(0, 7) : null
  const prevDisabled = !!minYM && `${view.y}-${pad(view.m + 1)}` <= minYM
  const nextDisabled = !!maxYM && `${view.y}-${pad(view.m + 1)}` >= maxYM
  const cell = isPhone ? 'h-11' : 'h-9'

  return (
    <div className="p-3 select-none">
      <div className="flex items-center justify-between gap-2 mb-2">
        <button
          type="button"
          onClick={() => setMode((m) => (m === 'days' ? 'months' : 'days'))}
          className="flex items-center gap-1 px-2 py-1.5 rounded-lg text-sm font-bold text-slate-900 hover:bg-slate-100 cursor-pointer"
          aria-label={mode === 'days' ? 'Choose month and year' : 'Back to days'}
        >
          {MONTHS[view.m]} {view.y}
          <span aria-hidden="true" className={`material-symbols-outlined text-[18px] text-slate-400 transition-transform ${mode === 'months' ? 'rotate-180' : ''}`}>expand_more</span>
        </button>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => (mode === 'days' ? shiftMonth(-1) : setView((v) => ({ ...v, y: v.y - 1 })))}
            disabled={mode === 'days' ? prevDisabled : !!minYM && view.y <= Number(minYM.slice(0, 4))}
            aria-label={mode === 'days' ? 'Previous month' : 'Previous year'}
            className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-500 hover:bg-slate-100 hover:text-slate-900 disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
          >
            <span className="material-symbols-outlined text-[20px]">chevron_left</span>
          </button>
          <button
            type="button"
            onClick={() => (mode === 'days' ? shiftMonth(1) : setView((v) => ({ ...v, y: v.y + 1 })))}
            disabled={mode === 'days' ? nextDisabled : !!maxYM && view.y >= Number(maxYM.slice(0, 4))}
            aria-label={mode === 'days' ? 'Next month' : 'Next year'}
            className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-500 hover:bg-slate-100 hover:text-slate-900 disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
          >
            <span className="material-symbols-outlined text-[20px]">chevron_right</span>
          </button>
        </div>
      </div>

      {mode === 'months' ? (
        <MonthGrid
          year={view.y}
          selected={value ? value.slice(0, 7) : null}
          min={minYM}
          max={maxYM}
          onPick={(ym) => {
            const [y, m] = ym.split('-').map(Number)
            setView({ y, m: m - 1 })
            setFocus(toIso(y, m - 1, 1))
            setMode('days')
          }}
        />
      ) : (
        <>
          <div className="grid grid-cols-7 mb-1" aria-hidden="true">
            {WEEKDAYS.map((w) => (
              <span key={w} className="h-7 flex items-center justify-center text-[10.5px] font-bold text-slate-400 uppercase">{w}</span>
            ))}
          </div>
          <div ref={gridRef} role="grid" aria-label={`${MONTHS[view.m]} ${view.y}`} onKeyDown={onGridKey} className="grid grid-cols-7 gap-0.5">
            {cells.map((c) => {
              const isSel = c.iso === value
              const isToday = c.iso === today
              const enabled = inRange(c.iso)
              return (
                <button
                  key={c.iso}
                  type="button"
                  data-iso={c.iso}
                  tabIndex={c.iso === focus ? 0 : -1}
                  disabled={!enabled}
                  aria-pressed={isSel}
                  aria-label={new Date(`${c.iso}T12:00:00`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
                  onClick={() => onPick(c.iso)}
                  onFocus={() => setFocus(c.iso)}
                  className={`${cell} rounded-xl text-xs flex items-center justify-center transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-red-500/40 ${
                    isSel
                      ? 'bg-gradient-to-br from-red-500 to-rose-600 text-white font-bold shadow-sm shadow-red-500/25'
                      : !enabled
                        ? 'text-slate-300 cursor-not-allowed'
                        : `cursor-pointer hover:bg-slate-100 ${c.inMonth ? 'text-slate-800 font-semibold' : 'text-slate-400 font-medium'} ${isToday ? 'ring-1 ring-inset ring-red-300 text-red-600 font-bold' : ''}`
                  }`}
                >
                  {c.day}
                </button>
              )
            })}
          </div>
        </>
      )}

      <div className="flex items-center justify-between gap-2 mt-3 pt-2.5 border-t border-slate-100">
        {clearable ? (
          <button type="button" onClick={() => onPick('')} className="px-2.5 py-1.5 rounded-lg text-xs font-bold text-slate-500 hover:text-slate-800 hover:bg-slate-100 cursor-pointer">
            Clear
          </button>
        ) : <span />}
        <button
          type="button"
          disabled={!inRange(today)}
          onClick={() => onPick(today)}
          className="px-3 py-1.5 rounded-lg text-xs font-bold text-red-600 hover:bg-red-50 disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
        >
          Today
        </button>
      </div>
    </div>
  )
}

function MonthGrid({ year, selected, min, max, onPick }: { year: number; selected: string | null; min: string | null; max: string | null; onPick: (ym: string) => void }) {
  const isPhone = useIsPhone()
  const now = new Date()
  const current = `${now.getFullYear()}-${pad(now.getMonth() + 1)}`
  return (
    <div className="grid grid-cols-3 gap-1.5">
      {MONTHS.map((name, i) => {
        const ym = `${year}-${pad(i + 1)}`
        const enabled = (!min || ym >= min) && (!max || ym <= max)
        const isSel = ym === selected
        return (
          <button
            key={ym}
            type="button"
            disabled={!enabled}
            aria-pressed={isSel}
            onClick={() => onPick(ym)}
            className={`${isPhone ? 'h-12' : 'h-10'} rounded-xl text-xs transition-colors ${
              isSel
                ? 'bg-gradient-to-br from-red-500 to-rose-600 text-white font-bold shadow-sm shadow-red-500/25'
                : !enabled
                  ? 'text-slate-300 cursor-not-allowed'
                  : `font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer ${ym === current ? 'ring-1 ring-inset ring-red-300 text-red-600' : ''}`
            }`}
          >
            {name.slice(0, 3)}
          </button>
        )
      })}
    </div>
  )
}

// ---------------------------------------------------------------------------------------------------------------
// Month picker
// ---------------------------------------------------------------------------------------------------------------

interface MonthPickerProps {
  value: string
  onChange: (value: string) => void
  min?: string
  max?: string
  id?: string
  'aria-label'?: string
  className?: string
  disabled?: boolean
  icon?: string | null
}

function formatPickerMonth(value?: string | null): string {
  const match = /^(\d{4})-(\d{2})/.exec(value ?? '')
  if (!match) return ''
  return `${MONTHS[Number(match[2]) - 1]} ${match[1]}`
}

export function MonthPicker({ value, onChange, min, max, id, 'aria-label': ariaLabel, className, disabled, icon = 'calendar_month' }: MonthPickerProps) {
  const [open, setOpen] = useState(false)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const [year, setYear] = useState(() => Number((value || todayIso()).slice(0, 4)))

  const toggle = () => {
    if (!open) setYear(Number((value || todayIso()).slice(0, 4)))
    setOpen((v) => !v)
  }

  return (
    <span className="relative block min-w-0">
      <Trigger
        id={id}
        ariaLabel={ariaLabel}
        className={className}
        disabled={disabled}
        open={open}
        onToggle={toggle}
        icon={icon ?? undefined}
        text={formatPickerMonth(value) || 'Select month'}
        placeholder={!value}
        triggerRef={triggerRef}
        hasPopup="dialog"
      />
      <Popover open={open} onClose={() => setOpen(false)} anchorRef={triggerRef} title={ariaLabel ?? 'Choose a month'} width={280}>
        <div className="p-3 select-none">
          <div className="flex items-center justify-between mb-2">
            <span className="px-2 text-sm font-bold text-slate-900">{year}</span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setYear((y) => y - 1)}
                disabled={!!min && year <= Number(min.slice(0, 4))}
                aria-label="Previous year"
                className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-500 hover:bg-slate-100 disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
              >
                <span className="material-symbols-outlined text-[20px]">chevron_left</span>
              </button>
              <button
                type="button"
                onClick={() => setYear((y) => y + 1)}
                disabled={!!max && year >= Number(max.slice(0, 4))}
                aria-label="Next year"
                className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-500 hover:bg-slate-100 disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
              >
                <span className="material-symbols-outlined text-[20px]">chevron_right</span>
              </button>
            </div>
          </div>
          <MonthGrid
            year={year}
            selected={value || null}
            min={min ?? null}
            max={max ?? null}
            onPick={(ym) => {
              onChange(ym)
              setOpen(false)
              triggerRef.current?.focus()
            }}
          />
        </div>
      </Popover>
    </span>
  )
}

// ---------------------------------------------------------------------------------------------------------------
// Time picker
// ---------------------------------------------------------------------------------------------------------------

interface TimePickerProps {
  value: string
  onChange: (value: string) => void
  id?: string
  'aria-label'?: string
  placeholder?: string
  className?: string
  disabled?: boolean
  required?: boolean
  /** Minute steps offered in the list (the current value is always kept) */
  minuteStep?: number
  icon?: string | null
}

export function TimePicker({
  value,
  onChange,
  id,
  'aria-label': ariaLabel,
  placeholder = 'Select time',
  className,
  disabled,
  required,
  minuteStep = 5,
  icon = 'schedule',
}: TimePickerProps) {
  const [open, setOpen] = useState(false)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const isPhone = useIsPhone()
  const panelRef = useRef<HTMLDivElement>(null)

  const match = /^(\d{1,2}):(\d{2})/.exec(value)
  const h24 = match ? Number(match[1]) : null
  const min = match ? Number(match[2]) : null
  const isPm = h24 !== null && h24 >= 12
  const h12 = h24 === null ? null : h24 % 12 || 12

  const minutes = useMemo(() => {
    const list = Array.from({ length: Math.ceil(60 / minuteStep) }, (_, i) => i * minuteStep)
    if (min !== null && !list.includes(min)) list.push(min)
    return list.sort((a, b) => a - b)
  }, [minuteStep, min])

  const set = (next: { h12?: number; min?: number; pm?: boolean }) => {
    const hh = next.h12 ?? h12 ?? 9
    const mm = next.min ?? min ?? 0
    const pm = next.pm ?? (h24 === null ? hh < 7 || hh === 12 : isPm)
    const hour = (hh % 12) + (pm ? 12 : 0)
    onChange(`${pad(hour)}:${pad(mm)}`)
  }

  useEffect(() => {
    if (!open) return
    const t = window.setTimeout(() => {
      panelRef.current?.querySelectorAll('[aria-selected="true"]').forEach((el) => el.scrollIntoView({ block: 'center' }))
    }, 0)
    return () => window.clearTimeout(t)
  }, [open])

  const colCls = `flex flex-col gap-0.5 overflow-y-auto overscroll-contain p-1 ${isPhone ? 'h-56' : 'h-48'} [scrollbar-width:none]`
  const itemCls = (sel: boolean) =>
    `shrink-0 ${isPhone ? 'h-11 text-sm' : 'h-8 text-xs'} rounded-lg flex items-center justify-center tabular-nums cursor-pointer transition-colors ${
      sel ? 'bg-gradient-to-br from-red-500 to-rose-600 text-white font-bold shadow-sm shadow-red-500/25' : 'text-slate-700 font-semibold hover:bg-slate-100'
    }`

  const now = () => {
    const d = new Date()
    onChange(`${pad(d.getHours())}:${pad(d.getMinutes())}`)
  }

  return (
    <span className="relative block min-w-0">
      <Trigger
        id={id}
        ariaLabel={ariaLabel}
        className={className}
        disabled={disabled}
        open={open}
        onToggle={() => setOpen((v) => !v)}
        icon={icon ?? undefined}
        text={formatPickerTime(value) || placeholder}
        placeholder={!value}
        triggerRef={triggerRef}
        hasPopup="dialog"
      />
      <RequiredShadow value={value} required={required} label={ariaLabel ?? placeholder} />
      <Popover open={open} onClose={() => setOpen(false)} anchorRef={triggerRef} title={ariaLabel ?? 'Choose a time'} width={248}>
        <div ref={panelRef} className="p-2 select-none">
          <div className="grid grid-cols-[1fr_1fr_0.9fr] gap-1">
            <div role="listbox" aria-label="Hour" className={colCls}>
              {Array.from({ length: 12 }, (_, i) => i + 1).map((h) => (
                <button key={h} type="button" role="option" aria-selected={h === h12} onClick={() => set({ h12: h })} className={itemCls(h === h12)}>
                  {pad(h)}
                </button>
              ))}
            </div>
            <div role="listbox" aria-label="Minute" className={`${colCls} border-x border-slate-100`}>
              {minutes.map((m) => (
                <button key={m} type="button" role="option" aria-selected={m === min} onClick={() => set({ min: m })} className={itemCls(m === min)}>
                  {pad(m)}
                </button>
              ))}
            </div>
            <div role="listbox" aria-label="AM or PM" className="flex flex-col gap-1 p-1">
              {(['AM', 'PM'] as const).map((p) => {
                const sel = h24 !== null && (p === 'PM') === isPm
                return (
                  <button key={p} type="button" role="option" aria-selected={sel} onClick={() => set({ pm: p === 'PM' })} className={itemCls(sel)}>
                    {p}
                  </button>
                )
              })}
            </div>
          </div>
          <div className="flex items-center justify-between gap-2 mt-2 pt-2 border-t border-slate-100">
            <button type="button" onClick={now} className="px-2.5 py-1.5 rounded-lg text-xs font-bold text-slate-500 hover:text-slate-800 hover:bg-slate-100 cursor-pointer">
              Now
            </button>
            <button
              type="button"
              onClick={() => { setOpen(false); triggerRef.current?.focus() }}
              className="px-3.5 py-1.5 rounded-lg text-xs font-bold bg-slate-800 hover:bg-slate-900 text-white cursor-pointer"
            >
              Done
            </button>
          </div>
        </div>
      </Popover>
    </span>
  )
}
