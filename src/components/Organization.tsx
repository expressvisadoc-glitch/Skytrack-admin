import { useState, useEffect, useCallback } from 'react'
import { useAuth } from '../contexts/AuthContext'
import {
  getOrganizationData,
  updateWorkShift,
  createWorkShift,
  deleteWorkShift,
  createDepartment,
  updateDepartment,
  deleteDepartment,
  type Department,
  type WorkShift,
} from '../lib/api'
import { EmptyState } from './EmptyState'
import { SkeletonPage } from './Skeleton'
import { TimePicker } from './ui/Pickers'

type ShiftForm = { name: string; startTime: string; endTime: string; breakMinutes: string }
type DeptForm = { name: string; description: string }

const EMPTY_SHIFT: ShiftForm = { name: '', startTime: '09:00', endTime: '18:00', breakMinutes: '60' }
const EMPTY_DEPT: DeptForm = { name: '', description: '' }

/** Working minutes = span (overnight wraps past midnight) minus the break; null while the form is incomplete */
function workingMinutesOf(form: ShiftForm): number | null {
  if (!/^\d{2}:\d{2}$/.test(form.startTime) || !/^\d{2}:\d{2}$/.test(form.endTime)) return null
  const [sh, sm] = form.startTime.split(':').map(Number)
  const [eh, em] = form.endTime.split(':').map(Number)
  let span = eh * 60 + em - (sh * 60 + sm)
  if (span <= 0) span += 24 * 60
  const brk = Number(form.breakMinutes || 0)
  if (!Number.isInteger(brk) || brk < 0) return null
  return span - brk
}

function formatMinutes(total: number): string {
  const h = Math.floor(total / 60)
  const m = total % 60
  return m ? `${h} h ${m} min` : `${h} h`
}

function formatShiftTime(timeStr: string) {
  const [h, m] = timeStr.split(':')
  const hour = parseInt(h, 10)
  const ampm = hour >= 12 ? 'PM' : 'AM'
  const h12 = hour % 12 || 12
  return `${h12}:${m} ${ampm}`
}

const inputClass =
  'h-9 px-3 rounded-md border border-slate-200 text-sm font-medium bg-white focus:outline-none focus:border-red-500 focus:ring-1 focus:ring-red-500'
const labelClass = 'text-[11px] font-bold text-slate-500 uppercase'
const iconButton =
  'w-8 h-8 rounded-lg bg-white border border-slate-200 flex items-center justify-center text-slate-500 transition-colors cursor-pointer disabled:opacity-50'

export function Organization() {
  const { token } = useAuth()
  const [departments, setDepartments] = useState<Department[]>([])
  const [shifts, setShifts] = useState<WorkShift[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [errorMsg, setErrorMsg] = useState('')
  const [successMsg, setSuccessMsg] = useState('')
  const [busy, setBusy] = useState(false)

  // Shifts: 'new' = the add form; an id = editing that shift
  const [shiftEditing, setShiftEditing] = useState<string | null>(null)
  const [shiftForm, setShiftForm] = useState<ShiftForm>(EMPTY_SHIFT)
  const [shiftConfirmDelete, setShiftConfirmDelete] = useState<string | null>(null)

  // Departments: same pattern
  const [deptEditing, setDeptEditing] = useState<string | null>(null)
  const [deptForm, setDeptForm] = useState<DeptForm>(EMPTY_DEPT)
  const [deptConfirmDelete, setDeptConfirmDelete] = useState<string | null>(null)

  const load = useCallback(async () => {
    if (!token) return
    const data = await getOrganizationData(token)
    setDepartments(data.departments)
    setShifts(data.work_shifts)
  }, [token])

  useEffect(() => {
    if (!token) return
    // isLoading starts true; only the first load shows the skeleton
    getOrganizationData(token)
      .then((data) => {
        setDepartments(data.departments)
        setShifts(data.work_shifts)
      })
      .catch((err) => {
        console.error(err)
        setErrorMsg('Failed to load organization data')
      })
      .finally(() => setIsLoading(false))
  }, [token])

  /** Runs a change, shows its result and reloads the lists */
  const run = async (action: () => Promise<{ message?: string }>, fallback: string, after?: () => void) => {
    setBusy(true)
    setErrorMsg('')
    setSuccessMsg('')
    try {
      const res = await action()
      setSuccessMsg(res?.message || fallback)
      after?.()
      await load()
      setTimeout(() => setSuccessMsg(''), 4000)
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error && err.message ? err.message : 'Something went wrong. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  // ---------------- Shifts ----------------
  const startNewShift = () => {
    setShiftEditing('new')
    setShiftForm(EMPTY_SHIFT)
    setShiftConfirmDelete(null)
  }
  const startEditShift = (shift: WorkShift) => {
    setShiftEditing(shift.id)
    setShiftForm({
      name: shift.shift_name,
      startTime: shift.start_time.substring(0, 5),
      endTime: shift.end_time.substring(0, 5),
      breakMinutes: String(shift.break_minutes ?? 0),
    })
    setShiftConfirmDelete(null)
  }
  const cancelShift = () => {
    setShiftEditing(null)
    setShiftForm(EMPTY_SHIFT)
  }
  const saveShift = () => {
    if (!token || !shiftEditing) return
    const working = workingMinutesOf(shiftForm)
    if (!shiftForm.name.trim()) return setErrorMsg('Enter a shift name.')
    if (working === null || working < 30) return setErrorMsg('The shift needs at least 30 working minutes after the break.')
    const input = {
      name: shiftForm.name.trim(),
      startTime: shiftForm.startTime,
      endTime: shiftForm.endTime,
      breakMinutes: Number(shiftForm.breakMinutes || 0),
    }
    if (shiftEditing === 'new') {
      run(() => createWorkShift(token, input), 'Work shift created.', cancelShift)
    } else {
      run(
        () => updateWorkShift(token, shiftEditing, `${input.startTime}:00`, `${input.endTime}:00`, working, {
          name: input.name,
          breakMinutes: input.breakMinutes,
        }),
        'Work shift updated.',
        cancelShift
      )
    }
  }
  const removeShift = (shift: WorkShift) => {
    if (!token) return
    run(() => deleteWorkShift(token, shift.id), 'Work shift deleted.', () => setShiftConfirmDelete(null))
  }

  // ---------------- Departments ----------------
  const startNewDept = () => {
    setDeptEditing('new')
    setDeptForm(EMPTY_DEPT)
    setDeptConfirmDelete(null)
  }
  const startEditDept = (dept: Department) => {
    setDeptEditing(dept.id)
    setDeptForm({ name: dept.department_name, description: dept.description ?? '' })
    setDeptConfirmDelete(null)
  }
  const cancelDept = () => {
    setDeptEditing(null)
    setDeptForm(EMPTY_DEPT)
  }
  const saveDept = () => {
    if (!token || !deptEditing) return
    const name = deptForm.name.trim()
    if (!name) return setErrorMsg('Enter a department name.')
    const description = deptForm.description.trim()
    if (deptEditing === 'new') {
      run(() => createDepartment(token, name, description), 'Department added.', cancelDept)
    } else {
      run(() => updateDepartment(token, deptEditing, name, description), 'Department updated.', cancelDept)
    }
  }
  const removeDept = (dept: Department) => {
    if (!token) return
    run(() => deleteDepartment(token, dept.id), 'Department deleted.', () => setDeptConfirmDelete(null))
  }

  if (isLoading) {
    return <SkeletonPage cards={2} />
  }

  const shiftPreview = workingMinutesOf(shiftForm)

  const shiftFormView = (
    <div className="flex flex-col gap-3 p-3 glass-panel rounded-lg border border-slate-200/70" data-shift-form>
      <div className="flex flex-col gap-1.5">
        <label htmlFor="shift-name" className={labelClass}>Shift name</label>
        <input id="shift-name" value={shiftForm.name} maxLength={80} placeholder="e.g. Morning Shift"
          onChange={(e) => setShiftForm({ ...shiftForm, name: e.target.value })} className={inputClass} />
      </div>
      <div className="grid grid-cols-3 gap-3">
        <div className="flex flex-col gap-1.5">
          <label htmlFor="shift-start" className={labelClass}>From</label>
          <TimePicker id="shift-start" aria-label="Shift starts" value={shiftForm.startTime}
            onChange={(v) => setShiftForm({ ...shiftForm, startTime: v })} className={`w-full ${inputClass}`} />
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor="shift-end" className={labelClass}>To</label>
          <TimePicker id="shift-end" aria-label="Shift ends" value={shiftForm.endTime}
            onChange={(v) => setShiftForm({ ...shiftForm, endTime: v })} className={`w-full ${inputClass}`} />
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor="shift-break" className={labelClass}>Break (min)</label>
          <input id="shift-break" type="number" min={0} max={240} step={5} value={shiftForm.breakMinutes}
            onChange={(e) => setShiftForm({ ...shiftForm, breakMinutes: e.target.value })} className={inputClass} />
        </div>
      </div>
      <p className="text-[12px] text-slate-500" data-shift-preview>
        {shiftPreview === null
          ? 'Enter the times to see the working hours.'
          : shiftPreview < 30
            ? 'Too short: at least 30 working minutes are needed after the break.'
            : `${formatMinutes(shiftPreview)} working${shiftForm.endTime <= shiftForm.startTime ? ' (ends the next day)' : ''}. Late marks and pay use the start time and these hours.`}
      </p>
      <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
        <button type="button" onClick={cancelShift} disabled={busy}
          className="px-3 py-1.5 rounded-lg text-xs font-semibold text-slate-600 hover:bg-slate-100 transition-colors cursor-pointer">
          Cancel
        </button>
        <button type="button" onClick={saveShift} disabled={busy} data-shift-save
          className="px-4 py-1.5 rounded-lg text-xs font-bold text-white bg-red-600 hover:bg-red-700 shadow-sm transition-all cursor-pointer disabled:opacity-60">
          {busy ? 'Saving…' : shiftEditing === 'new' ? 'Create Shift' : 'Save Shift'}
        </button>
      </div>
    </div>
  )

  const deptFormView = (
    <div className="flex flex-col gap-3 p-3 glass-panel rounded-lg border border-slate-200/70" data-dept-form>
      <div className="flex flex-col gap-1.5">
        <label htmlFor="dept-name" className={labelClass}>Department name</label>
        <input id="dept-name" value={deptForm.name} maxLength={80} placeholder="e.g. Visa Processing"
          onChange={(e) => setDeptForm({ ...deptForm, name: e.target.value })} className={inputClass} />
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor="dept-description" className={labelClass}>Description (optional)</label>
        <input id="dept-description" value={deptForm.description} maxLength={300}
          onChange={(e) => setDeptForm({ ...deptForm, description: e.target.value })} className={inputClass} />
      </div>
      <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
        <button type="button" onClick={cancelDept} disabled={busy}
          className="px-3 py-1.5 rounded-lg text-xs font-semibold text-slate-600 hover:bg-slate-100 transition-colors cursor-pointer">
          Cancel
        </button>
        <button type="button" onClick={saveDept} disabled={busy} data-dept-save
          className="px-4 py-1.5 rounded-lg text-xs font-bold text-white bg-red-600 hover:bg-red-700 shadow-sm transition-all cursor-pointer disabled:opacity-60">
          {busy ? 'Saving…' : deptEditing === 'new' ? 'Add Department' : 'Save Department'}
        </button>
      </div>
    </div>
  )

  const confirmView = (label: string, onYes: () => void, onNo: () => void) => (
    <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-lg bg-red-50 border border-red-200" role="alertdialog" aria-label={`Delete ${label}?`}>
      <span className="text-[13px] font-semibold text-red-700">Delete “{label}”?</span>
      <div className="flex items-center gap-2">
        <button type="button" onClick={onNo} disabled={busy}
          className="px-3 py-1.5 rounded-lg text-xs font-semibold text-slate-600 hover:bg-white transition-colors cursor-pointer">
          Keep
        </button>
        <button type="button" onClick={onYes} disabled={busy} data-confirm-delete
          className="px-3 py-1.5 rounded-lg text-xs font-bold text-white bg-red-600 hover:bg-red-700 shadow-sm cursor-pointer disabled:opacity-60">
          {busy ? 'Deleting…' : 'Delete'}
        </button>
      </div>
    </div>
  )

  return (
    <main className="relative w-full pt-20 sm:pt-28 px-4 sm:px-8 pb-14 min-h-screen">
      <div className="max-w-5xl mx-auto flex flex-col gap-6">
        {/* Page Breadcrumb & Title */}
        <div className="flex flex-col gap-2">
          <div className="flex items-center gap-2">
            <span className="px-2.5 py-0.5 rounded-md bg-red-50 text-red-700 text-[11px] font-bold tracking-wider uppercase border border-red-200/60">
              ORGANIZATION
            </span>
            <span className="text-slate-300 text-xs font-semibold">•</span>
            <span className="text-slate-500 text-[11px] font-semibold tracking-wider uppercase">
              DEPARTMENTS & SHIFTS
            </span>
          </div>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-1">
            <div>
              <h1 className="text-2xl font-bold text-slate-900 tracking-tight">Organization Configuration</h1>
              <p className="text-[13.5px] text-slate-500 mt-0.5">
                Add, edit and delete departments and work shifts.
              </p>
            </div>
          </div>
        </div>

        {errorMsg && (
          <div role="alert" className="p-4 rounded-xl bg-red-50 border border-red-200 text-red-700 text-sm font-medium flex items-start gap-2">
            <span className="material-symbols-outlined text-[18px]">error</span>
            <span className="flex-1">{errorMsg}</span>
            <button type="button" onClick={() => setErrorMsg('')} aria-label="Dismiss" className="text-red-500 hover:text-red-700 cursor-pointer">
              <span className="material-symbols-outlined text-[18px]">close</span>
            </button>
          </div>
        )}

        {successMsg && (
          <div role="status" className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 text-sm font-medium flex items-center gap-2 animate-in fade-in">
            <span className="material-symbols-outlined text-[18px]">check_circle</span>
            {successMsg}
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Departments */}
          <section className="glass-panel rounded-2xl border border-slate-200/70 shadow-[0_1px_3px_rgba(0,0,0,0.03)] p-6 flex flex-col" data-section="departments">
            <div className="flex items-center gap-3 pb-5 border-b border-slate-100">
              <div className="w-9 h-9 rounded-xl bg-blue-50 border border-blue-100 text-blue-600 flex items-center justify-center">
                <span className="material-symbols-outlined text-[20px]">corporate_fare</span>
              </div>
              <div className="flex-1">
                <h2 className="text-[16px] font-bold text-slate-900 tracking-tight">Departments</h2>
                <p className="text-[12px] text-slate-500">{departments.length} active</p>
              </div>
              {deptEditing !== 'new' && (
                <button type="button" onClick={startNewDept} disabled={busy} data-add-dept
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-bold text-white bg-red-600 hover:bg-red-700 shadow-sm cursor-pointer disabled:opacity-60">
                  <span className="material-symbols-outlined text-[16px]">add</span>
                  Add
                </button>
              )}
            </div>

            <div className="pt-4 flex flex-col gap-3 flex-1">
              {deptEditing === 'new' && deptFormView}
              {departments.length === 0 && deptEditing !== 'new' ? (
                <EmptyState compact icon="corporate_fare" title="No departments yet" />
              ) : (
                departments.map((dept) => (
                  <div key={dept.id} className="p-4 rounded-xl bg-slate-50/80 border border-slate-100 flex flex-col gap-3" data-dept-row={dept.department_name}>
                    <div className="flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <span className="font-semibold text-slate-800">{dept.department_name}</span>
                        {dept.description && <p className="text-[12px] text-slate-500 truncate">{dept.description}</p>}
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {dept.department_code && (
                          <span className="px-2 py-1 bg-white rounded text-[11px] font-bold text-slate-500 border border-slate-200">{dept.department_code}</span>
                        )}
                        {deptEditing !== dept.id && (
                          <>
                            <button type="button" onClick={() => startEditDept(dept)} disabled={busy} aria-label={`Edit ${dept.department_name}`}
                              className={`${iconButton} hover:text-red-600 hover:bg-red-50`}>
                              <span className="material-symbols-outlined text-[17px]">edit</span>
                            </button>
                            <button type="button" onClick={() => { setDeptConfirmDelete(dept.id); setDeptEditing(null) }} disabled={busy}
                              aria-label={`Delete ${dept.department_name}`} className={`${iconButton} hover:text-red-600 hover:bg-red-50`}>
                              <span className="material-symbols-outlined text-[17px]">delete</span>
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                    {deptEditing === dept.id && deptFormView}
                    {deptConfirmDelete === dept.id &&
                      confirmView(dept.department_name, () => removeDept(dept), () => setDeptConfirmDelete(null))}
                  </div>
                ))
              )}
            </div>
          </section>

          {/* Work Shifts */}
          <section className="glass-panel rounded-2xl border border-slate-200/70 shadow-[0_1px_3px_rgba(0,0,0,0.03)] p-6 flex flex-col" data-section="shifts">
            <div className="flex items-center gap-3 pb-5 border-b border-slate-100">
              <div className="w-9 h-9 rounded-xl bg-amber-50 border border-amber-100 text-amber-600 flex items-center justify-center">
                <span className="material-symbols-outlined text-[20px]">schedule</span>
              </div>
              <div className="flex-1">
                <h2 className="text-[16px] font-bold text-slate-900 tracking-tight">Work Shifts</h2>
                <p className="text-[12px] text-slate-500">{shifts.length} active · timings, breaks and working hours</p>
              </div>
              {shiftEditing !== 'new' && (
                <button type="button" onClick={startNewShift} disabled={busy} data-add-shift
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-bold text-white bg-red-600 hover:bg-red-700 shadow-sm cursor-pointer disabled:opacity-60">
                  <span className="material-symbols-outlined text-[16px]">add</span>
                  New shift
                </button>
              )}
            </div>

            <div className="pt-4 flex flex-col gap-4 flex-1">
              {shiftEditing === 'new' && shiftFormView}
              {shifts.length === 0 && shiftEditing !== 'new' ? (
                <EmptyState compact icon="schedule" title="No work shifts yet" />
              ) : (
                shifts.map((shift) => {
                  const isEditing = shiftEditing === shift.id
                  return (
                    <div key={shift.id} className="p-4 rounded-xl bg-slate-50/80 border border-slate-100 flex flex-col gap-3" data-shift-row={shift.shift_name}>
                      <div className="flex items-center justify-between gap-3">
                        <span className="font-bold text-slate-800 text-[15px]">{shift.shift_name}</span>
                        {!isEditing && (
                          <div className="flex items-center gap-2">
                            <button type="button" onClick={() => startEditShift(shift)} disabled={busy} aria-label={`Edit ${shift.shift_name}`}
                              className={`${iconButton} hover:text-red-600 hover:bg-red-50`}>
                              <span className="material-symbols-outlined text-[17px]">edit</span>
                            </button>
                            <button type="button" onClick={() => { setShiftConfirmDelete(shift.id); setShiftEditing(null) }} disabled={busy}
                              aria-label={`Delete ${shift.shift_name}`} className={`${iconButton} hover:text-red-600 hover:bg-red-50`}>
                              <span className="material-symbols-outlined text-[17px]">delete</span>
                            </button>
                          </div>
                        )}
                      </div>

                      {isEditing ? (
                        shiftFormView
                      ) : (
                        <div className="flex flex-wrap items-center gap-2">
                          <div className="px-2.5 py-1 bg-white rounded-md border border-slate-200 text-xs font-semibold text-slate-700">
                            {formatShiftTime(shift.start_time)} – {formatShiftTime(shift.end_time)}
                          </div>
                          <div className="px-2.5 py-1 bg-white rounded-md border border-slate-200 text-xs font-semibold text-slate-600">
                            {shift.break_minutes ? `${shift.break_minutes} min break` : 'No break'}
                          </div>
                          <div className="px-2.5 py-1 bg-emerald-50 rounded-md border border-emerald-100 text-xs font-bold text-emerald-600">
                            {formatMinutes(shift.working_minutes)} working
                          </div>
                        </div>
                      )}
                      {shiftConfirmDelete === shift.id &&
                        confirmView(shift.shift_name, () => removeShift(shift), () => setShiftConfirmDelete(null))}
                    </div>
                  )
                })
              )}
            </div>
          </section>
        </div>
      </div>
    </main>
  )
}
