/*
 * Themed stand-ins for window.confirm() and window.alert(). Call confirmDialog()/alertDialog() from anywhere;
 * <DialogHost /> (mounted once in main.tsx) shows them one at a time.
 */

export interface DialogRequest {
  id: number
  kind: 'confirm' | 'alert'
  title: string
  message: string
  confirmLabel: string
  cancelLabel: string
  tone: 'danger' | 'default'
  resolve: (ok: boolean) => void
}

export interface ConfirmOptions {
  title?: string
  message: string
  confirmLabel?: string
  cancelLabel?: string
  tone?: 'danger' | 'default'
}

let queue: DialogRequest[] = []
let nextId = 1
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())

function push(req: Omit<DialogRequest, 'id' | 'resolve'>): Promise<boolean> {
  return new Promise((resolve) => {
    queue = [...queue, { ...req, id: nextId++, resolve }]
    emit()
  })
}

export function confirmDialog(options: ConfirmOptions | string): Promise<boolean> {
  const o = typeof options === 'string' ? { message: options } : options
  return push({
    kind: 'confirm',
    title: o.title ?? 'Are you sure?',
    message: o.message,
    confirmLabel: o.confirmLabel ?? 'Confirm',
    cancelLabel: o.cancelLabel ?? 'Cancel',
    tone: o.tone ?? 'default',
  })
}

export function alertDialog(message: string, title = 'Something went wrong'): Promise<void> {
  return push({ kind: 'alert', title, message, confirmLabel: 'OK', cancelLabel: '', tone: 'default' }).then(() => undefined)
}

export function settle(id: number, ok: boolean) {
  const req = queue.find((r) => r.id === id)
  queue = queue.filter((r) => r.id !== id)
  emit()
  req?.resolve(ok)
}

export const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => listeners.delete(l)
}
export const snapshot = () => queue
