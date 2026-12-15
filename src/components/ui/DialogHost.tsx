import { useEffect, useRef, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { settle, snapshot, subscribe } from './dialogs'

/** Shows confirmDialog()/alertDialog() requests (ui/dialogs.ts) one at a time. Mounted once in main.tsx. */
export function DialogHost() {
  const items = useSyncExternalStore(subscribe, snapshot, snapshot)
  const current = items[0]
  const confirmRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!current) return
    const previous = document.activeElement as HTMLElement | null
    confirmRef.current?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        settle(current.id, current.kind === 'alert')
      }
    }
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('keydown', onKey)
      previous?.focus?.()
    }
  }, [current])

  if (!current || typeof document === 'undefined') return null
  const danger = current.tone === 'danger'

  return createPortal(
    <div
      className="fixed inset-0 z-[110] flex items-end sm:items-center justify-center bg-slate-900/40 backdrop-blur-sm p-3 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) settle(current.id, current.kind === 'alert')
      }}
    >
      <div
        role={current.kind === 'confirm' ? 'alertdialog' : 'dialog'}
        aria-modal="true"
        aria-labelledby={`dlg-title-${current.id}`}
        aria-describedby={`dlg-msg-${current.id}`}
        className="w-full max-w-sm rounded-3xl bg-white border border-slate-200/80 shadow-2xl p-5 sm:p-6 flex flex-col gap-4"
      >
        <div className="flex items-start gap-3">
          <div
            className={`w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 ${
              danger || current.kind === 'alert' ? 'bg-red-50 text-red-600' : 'bg-slate-100 text-slate-700'
            }`}
          >
            <span className="material-symbols-outlined text-[20px]">
              {current.kind === 'alert' ? 'error' : danger ? 'warning' : 'help'}
            </span>
          </div>
          <div className="flex flex-col gap-1 min-w-0">
            <h2 id={`dlg-title-${current.id}`} className="text-base font-bold text-slate-900 tracking-tight">
              {current.title}
            </h2>
            <p id={`dlg-msg-${current.id}`} className="text-sm text-slate-500 leading-relaxed break-words">
              {current.message}
            </p>
          </div>
        </div>
        <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
          {current.kind === 'confirm' && (
            <button
              type="button"
              onClick={() => settle(current.id, false)}
              className="h-11 sm:h-10 px-4 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-sm sm:text-xs font-bold transition-colors cursor-pointer"
            >
              {current.cancelLabel}
            </button>
          )}
          <button
            ref={confirmRef}
            type="button"
            onClick={() => settle(current.id, true)}
            className={`h-11 sm:h-10 px-4 rounded-xl text-white text-sm sm:text-xs font-bold transition-colors cursor-pointer ${
              danger ? 'bg-gradient-to-r from-red-500 to-rose-600 hover:from-red-600 hover:to-rose-700 shadow-md shadow-red-500/25' : 'bg-slate-800 hover:bg-slate-900'
            }`}
          >
            {current.confirmLabel}
          </button>
        </div>
      </div>
    </div>,
    document.body
  )
}
