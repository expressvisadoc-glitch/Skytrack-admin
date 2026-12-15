import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { useIsPhone } from './useIsPhone'

interface PopoverProps {
  open: boolean
  onClose: () => void
  anchorRef: RefObject<HTMLElement | null>
  children: ReactNode
  /** Heading of the phone bottom sheet */
  title?: string
  /** Panel width on desktop; 'anchor' matches the trigger's width (at least minWidth) */
  width?: number | 'anchor'
  minWidth?: number
  labelledBy?: string
}

const GAP = 6
const MARGIN = 8

/**
 * Floating panel for the themed pickers. On desktop it hangs under its trigger (or above it when there is no room
 * below) and follows it on scroll and resize; on phones it is a bottom sheet over a dimmed page. Closes on Escape or
 * an outside tap.
 */
export function Popover({ open, onClose, anchorRef, children, title, width = 'anchor', minWidth = 220, labelledBy }: PopoverProps) {
  const isPhone = useIsPhone()
  const panelRef = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ top: number; left: number; width: number; maxHeight: number } | null>(null)

  const place = useCallback(() => {
    const anchor = anchorRef.current
    const panel = panelRef.current
    if (!anchor || !panel) return
    const r = anchor.getBoundingClientRect()
    const vw = window.innerWidth
    const vh = window.innerHeight
    const w = Math.min(vw - MARGIN * 2, width === 'anchor' ? Math.max(r.width, minWidth) : width)
    const natural = panel.scrollHeight
    const below = vh - r.bottom - GAP - MARGIN
    const above = r.top - GAP - MARGIN
    const placeAbove = natural > below && above > below
    const maxHeight = Math.max(160, placeAbove ? above : below)
    const h = Math.min(natural, maxHeight)
    const top = placeAbove ? r.top - GAP - h : r.bottom + GAP
    const left = Math.min(Math.max(MARGIN, r.left), vw - w - MARGIN)
    setPos({ top, left, width: w, maxHeight })
  }, [anchorRef, width, minWidth])

  useLayoutEffect(() => {
    if (!open || isPhone) return
    place()
  }, [open, isPhone, place, children])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        onClose()
        anchorRef.current?.focus()
      }
    }
    const onPointer = (e: PointerEvent) => {
      const t = e.target as Node
      if (panelRef.current?.contains(t) || anchorRef.current?.contains(t)) return
      onClose()
    }
    const onScroll = (e: Event) => {
      if (panelRef.current && e.target instanceof Node && panelRef.current.contains(e.target)) return
      if (!isPhone) place()
    }
    // Reposition, never close: phones resize the window when the keyboard opens (e.g. typing in a search box)
    const onResize = () => {
      if (!isPhone) place()
    }
    document.addEventListener('keydown', onKey, true)
    document.addEventListener('pointerdown', onPointer, true)
    window.addEventListener('scroll', onScroll, true)
    window.addEventListener('resize', onResize)
    return () => {
      document.removeEventListener('keydown', onKey, true)
      document.removeEventListener('pointerdown', onPointer, true)
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('resize', onResize)
    }
  }, [open, onClose, anchorRef, place, isPhone])

  // Phone sheet: keep the page behind it still
  useEffect(() => {
    if (!open || !isPhone) return
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = prev
    }
  }, [open, isPhone])

  if (!open || typeof document === 'undefined') return null

  if (isPhone) {
    return createPortal(
      <div className="fixed inset-0 z-[100]" data-popover-root>
        <div className="absolute inset-0 bg-slate-900/40 backdrop-blur-[2px] animate-in fade-in duration-150" onClick={onClose} aria-hidden="true" />
        <div
          ref={panelRef}
          role="dialog"
          aria-modal="true"
          aria-label={labelledBy ? undefined : title}
          aria-labelledby={labelledBy}
          className="absolute inset-x-0 bottom-0 max-h-[80dvh] flex flex-col rounded-t-3xl bg-white border-t border-slate-200 shadow-[0_-12px_40px_rgba(15,23,42,0.18)] pb-[env(safe-area-inset-bottom)] animate-in slide-in-from-bottom-4 duration-200"
        >
          <div className="flex justify-center pt-2.5 pb-1" aria-hidden="true">
            <span className="w-10 h-1 rounded-full bg-slate-200" />
          </div>
          {title && (
            <div className="flex items-center justify-between px-5 pt-1 pb-2">
              <span className="text-sm font-bold text-slate-900">{title}</span>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close"
                className="w-9 h-9 -mr-2 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 flex items-center justify-center cursor-pointer"
              >
                <span className="material-symbols-outlined text-[20px]">close</span>
              </button>
            </div>
          )}
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">{children}</div>
        </div>
      </div>,
      document.body
    )
  }

  return createPortal(
    <div
      ref={panelRef}
      data-popover-root
      role="dialog"
      aria-label={labelledBy ? undefined : title}
      aria-labelledby={labelledBy}
      style={pos ? { top: pos.top, left: pos.left, width: pos.width, maxHeight: pos.maxHeight } : { top: -9999, left: -9999, width: width === 'anchor' ? minWidth : width }}
      className="fixed z-[100] overflow-y-auto overscroll-contain rounded-2xl bg-white border border-slate-200/90 shadow-[0_16px_40px_-8px_rgba(15,23,42,0.22),0_2px_6px_rgba(15,23,42,0.06)] animate-in fade-in zoom-in-95 duration-100"
    >
      {children}
    </div>,
    document.body
  )
}
