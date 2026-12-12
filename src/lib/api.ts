/**
 * SkyTrack API Client
 * Connects to the existing SkyTrack Supabase backend.
 */

import { supabase } from './supabase'

const SUPABASE_BASE_URL =
  import.meta.env.VITE_SUPABASE_URL || 'https://cwtrrtbodqctntkpnjlv.supabase.co'

const SKYTRACK_API_URL =
  import.meta.env.VITE_SKYTRACK_API_URL || '/api/skytrack'

const SUPABASE_REST_URL =
  import.meta.env.VITE_SUPABASE_REST_URL ||
  `${SUPABASE_BASE_URL}/rest/v1`

const SUPABASE_ANON_KEY =
  import.meta.env.VITE_SUPABASE_ANON_KEY ||
  'sb_publishable_hvKs5JBFtNafLUmmsD0WHw_6mWC6oEc'

export const SESSION_EXPIRED_EVENT = 'skytrack:session_expired'

export function isSessionExpiredError(errorOrMessage: any): boolean {
  if (!errorOrMessage) return false
  const msg = typeof errorOrMessage === 'string'
    ? errorOrMessage
    : errorOrMessage?.message || errorOrMessage?.error || errorOrMessage?.code || ''
  
  const lower = String(msg).toLowerCase()
  return (
    lower.includes('session is invalid or expired') ||
    lower.includes('invalid_session') ||
    lower.includes('session_expired') ||
    lower.includes('your session is invalid') ||
    lower.includes('session has expired') ||
    lower.includes('jwt expired') ||
    lower.includes('token expired') ||
    lower === 'session_expired' ||
    lower === 'invalid_session'
  )
}

export function notifySessionExpired(message?: string) {
  try {
    sessionStorage.removeItem('skytrack_session')
    sessionStorage.removeItem('skytrack_admin_session')
    sessionStorage.setItem('skytrack_session_expired_notice', 'true')
  } catch (_) {}

  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent(SESSION_EXPIRED_EVENT, {
        detail: { message: message || 'Your session is invalid or expired.' }
      })
    )
  }
}

export interface SkyTrackEmployee {
  id?: string
  employeeId?: string
  employee_id?: string
  name?: string
  first_name?: string
  last_name?: string
  email?: string
  phone?: string
  role?: string
  role_name?: string
  user_role?: string
  isAdmin?: boolean
  is_admin?: boolean
  department?: string
  designation?: string
  joining_date?: string
  status?: string
  avatar_url?: string
  profile_photo_url?: string
  created_at?: string
  updated_at?: string
  reporting_manager_id?: string | null
  department_id?: string | null
  work_shift_id?: string | null
  [key: string]: any
}

export interface SkyTrackLoginResponse {
  success: boolean
  message?: string
  code?: string
  session?: {
    token?: string
    accessToken?: string
    access_token?: string
    expiresInSeconds?: number
    [key: string]: any
  }
  token?: string
  accessToken?: string
  access_token?: string
  employee?: SkyTrackEmployee
  user?: SkyTrackEmployee
  data?: {
    token?: string
    accessToken?: string
    access_token?: string
    employee?: SkyTrackEmployee
    user?: SkyTrackEmployee
    session?: {
      token?: string
      accessToken?: string
      access_token?: string
      expiresInSeconds?: number
      [key: string]: any
    }
    [key: string]: any
  }
  error?: string
}

export interface DashboardSummary {
  totalEmployees: number
  employeeGrowth: string | null
  presentToday: number
  presentPercentage: number
  onBreakToday: number
  absentToday: number
  absentPercentage: number
  onLeave: number
  pendingLeaveRequests: number
}

export interface DashboardAttendanceRecord {
  id: string
  name: string
  employeeId: string
  avatar: string | null
  initials?: string
  initialsBg?: string
  initialsColor?: string
  date: string
  startTime: string
  endTime: string
  status: 'Present' | 'Late' | 'Absent' | 'Half Day' | 'Leave' | 'On Break' | 'Completed'
  isLate?: boolean
  isOnBreak?: boolean
  breakStartedAt?: string | null
  breakDuration?: string
  // Detail for the full-width Dashboard list
  designation?: string | null
  department?: string | null
  shiftName?: string | null
  shiftHours?: string | null
  lateMinutes?: number | null
  breakMinutes?: number | null
  workedMinutes?: number | null
}

export interface DashboardLeaveRequest {
  id: string
  name: string
  employeeId: string
  dates: string
  type: string
  reason: string
  fullReason: string
  status: 'Pending' | 'Approved' | 'Rejected'
}

export interface DashboardRecentActivity {
  id: string
  user: string
  employeeId: string
  action: string
  badgeText?: string
  badgeColor?: string
  time: string
  timestamp: string
  activityType: 'start_work' | 'end_work' | 'leave_request' | 'break'
  icon: string
  iconBg: string
  iconColor: string
}

export interface DashboardData {
  admin: {
    name: string
    operationalDate: string
  }
  summary: DashboardSummary
  todayAttendance: DashboardAttendanceRecord[]
  pendingLeaveRequests: DashboardLeaveRequest[]
  recentActivity: DashboardRecentActivity[]
}

export interface Department {
  id: string
  department_name: string
  department_code?: string | null
  description?: string | null
  status: string
}

export interface WorkShift {
  id: string
  shift_name: string
  shift_code?: string | null
  start_time: string
  end_time: string
  break_minutes: number
  working_minutes: number
  status: string
}

export interface OrganizationManager {
  id: string
  employee_id: string
  name: string
  role: string
  status: string
}

export interface OrganizationData {
  departments: Department[]
  work_shifts: WorkShift[]
  managers: OrganizationManager[]
}

/**
 * Sends a login request to the existing SkyTrack Edge Function
 */
export async function loginWithSkyTrack(
  employeeId: string,
  password: string
): Promise<SkyTrackLoginResponse> {
  const cleanId = employeeId.trim()

  // 1. Direct Supabase Auth attempt if input is an email address
  if (cleanId.includes('@')) {
    try {
      const { data: authData, error: authError } = await supabase.auth.signInWithPassword({
        email: cleanId,
        password,
      })

      if (!authError && authData.session && authData.user) {
        const token = authData.session.access_token
        const profile = await getAdminProfile(token, authData.user.id)
        if (profile) {
          return {
            success: true,
            session: {
              token,
              accessToken: token,
              expiresInSeconds: authData.session.expires_in,
            },
            employee: profile,
          }
        }
      }
    } catch (directAuthErr) {
      console.warn('Direct Supabase email login fallback error:', directAuthErr)
    }
  }

  // 2. Query SkyTrack Edge Function with automated failover
  const payload = {
    action: 'login',
    employeeId: cleanId,
    password,
  }

  const directEdgeUrl = `${SUPABASE_BASE_URL}/functions/v1/skytrack-api`
  const endpointsToTry = [
    SKYTRACK_API_URL,
    SKYTRACK_API_URL !== directEdgeUrl ? directEdgeUrl : '/api/skytrack',
  ].filter(Boolean)

  let lastError: any = null

  for (const url of endpointsToTry) {
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          apikey: SUPABASE_ANON_KEY,
          Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
        },
        body: JSON.stringify(payload),
      })

      let data: any
      try {
        data = await response.json()
      } catch (err) {
        // Non-JSON response (e.g. static server returning index.html for 404) -> try next endpoint
        continue
      }

      if (!response.ok && data) {
        return {
          success: false,
          error: data.code || data.error || 'http_error',
          message: data.message || data.msg || 'Authentication failed.',
        }
      }

      return data as SkyTrackLoginResponse
    } catch (err: any) {
      lastError = err
      // Try next endpoint in list
    }
  }

  if (lastError) {
    throw lastError
  }

  throw new Error('Unable to connect to SkyTrack authentication servers.')
}

/**
 * Performs authenticated REST queries against Supabase
 */
async function fetchSupabaseRest<T = any>(
  path: string,
  token?: string
): Promise<T> {
  const headers: Record<string, string> = {
    apikey: SUPABASE_ANON_KEY,
    'Content-Type': 'application/json',
  }

  if (token) {
    headers['Authorization'] = `Bearer ${token}`
  }

  const response = await fetch(`${SUPABASE_REST_URL}/${path}`, {
    method: 'GET',
    headers,
  })

  if (!response.ok) {
    if (response.status === 401 || response.status === 403) {
      notifySessionExpired('Your session is invalid or expired.')
      throw new Error('SESSION_EXPIRED')
    }
    throw new Error(`Supabase query failed: ${response.statusText}`)
  }

  return response.json()
}

/**
 * Performs authenticated REST POST queries against Supabase
 */
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function isUuid(val?: string | null): boolean {
  if (!val) return false
  return UUID_REGEX.test(val.trim())
}

/**
 * Checks if the current time in IST (Asia/Kolkata) is at or past 11:59 PM (23:59)
 */
export function isCurrentTimePast1159(): boolean {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Kolkata',
      hour12: false,
      hour: 'numeric',
      minute: 'numeric',
    }).formatToParts(new Date())
    const h = Number(parts.find(p => p.type === 'hour')?.value ?? 0)
    const m = Number(parts.find(p => p.type === 'minute')?.value ?? 0)
    return h === 23 && m >= 59
  } catch {
    return false
  }
}

/**
 * Returns true if the target date has passed 11:59 PM (all past dates, or today if >= 23:59 IST)
 */
export function isDatePast1159(dateStr: string, todayIso: string): boolean {
  if (dateStr < todayIso) return true
  if (dateStr > todayIso) return false
  return isCurrentTimePast1159()
}

/**
 * Formats an ISO timestamp as a 12-hour time in the viewer's local timezone (e.g. 06:00 PM)
 */
export function formatTime(isoStr?: string | null): string {
  if (!isoStr) return '—'
  try {
    const d = new Date(isoStr)
    if (isNaN(d.getTime())) return '—'
    return d.toLocaleTimeString('en-US', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    })
  } catch {
    return '—'
  }
}

/** "10:00:00" -> minutes after midnight, or null */
function clockMinutes(time?: string | null): number | null {
  const m = /^(\d{1,2}):(\d{2})/.exec(time ?? '')
  return m ? Number(m[1]) * 60 + Number(m[2]) : null
}

/** "19:00:00" -> "7:00 PM" (shift times are office wall-clock times) */
function formatClock(time?: string | null): string {
  const minutes = clockMinutes(time)
  if (minutes === null) return '—'
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`
}

/** 372 -> "6h 12m", 45 -> "45m" */
export function formatMinutesShort(total?: number | null): string {
  if (total === null || total === undefined) return '—'
  const h = Math.floor(total / 60)
  const m = total % 60
  return h > 0 ? `${h}h ${String(m).padStart(2, '0')}m` : `${m}m`
}

/**
 * Cleans a contact value (phone or email) for display and editing.
 * The directory uses "—" as an empty placeholder; if that placeholder leaked into an
 * edit form it got saved in front of the real value (e.g. "—9876543210").
 * Strips leading dashes/whitespace and returns '' when nothing is left.
 */
export function cleanContactValue(value?: string | null): string {
  if (!value) return ''
  return String(value).replace(/^[\s\u2014\u2013-]+/, '').trim()
}

/**
 * Formats a Date object or date string (e.g. "2026-09-21") into "21 Sep 2026"
 */
export function formatDate(dateStr?: string | null): string {
  if (!dateStr) return ''
  try {
    const d = new Date(dateStr)
    if (isNaN(d.getTime())) return dateStr
    return d.toLocaleDateString('en-GB', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    })
  } catch {
    return dateStr
  }
}

/**
 * Formats full operational date (e.g. "Monday, 21 Sep 2026")
 */
function formatOperationalDate(d: Date): string {
  return d.toLocaleDateString('en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  })
}

export async function getOrganizationData(token: string): Promise<OrganizationData> {
  return fetchSkyTrackApi<OrganizationData>(token, { action: 'organization_data' })
}

export async function resolveReportingManagerNameFromOrg(
  token: string,
  reportingManagerId?: string | null
): Promise<string | null> {
  if (!reportingManagerId) return null
  const trimmed = String(reportingManagerId).trim()
  if (
    !trimmed ||
    trimmed.toLowerCase() === 'null' ||
    trimmed.toLowerCase() === 'undefined' ||
    trimmed.toLowerCase() === 'not assigned' ||
    trimmed.toLowerCase() === 'not_assigned'
  ) {
    return null
  }
  // If it's already a regular name (not a UUID and has letters and spaces)
  if (!isUuid(trimmed) && /^[a-zA-Z\s\.\,\'-]+$/.test(trimmed) && trimmed.length > 2 && trimmed.includes(' ')) {
    return trimmed
  }
  try {
    const org = await getOrganizationData(token).catch(() => null)
    if (org?.managers && Array.isArray(org.managers)) {
      const matched = org.managers.find(
        (m: any) =>
          (m.id && m.id.toLowerCase() === trimmed.toLowerCase()) ||
          (m.employee_id && m.employee_id.trim().toLowerCase() === trimmed.toLowerCase()) ||
          (m.auth_user_id && m.auth_user_id.toLowerCase() === trimmed.toLowerCase()) ||
          (m.name && m.name.trim().toLowerCase() === trimmed.toLowerCase())
      )
      if (matched?.name) {
        return matched.name.trim()
      }
    }
  } catch (err) {
    console.warn('Failed to resolve reporting manager from org:', err)
  }
  // Fallback: If trimmed is an assigned manager code (e.g. SKY001) rather than a UUID, return it directly
  if (!isUuid(trimmed) && trimmed.length >= 2) {
    return trimmed
  }
  return null
}

export async function updateEmployeeOrganization(
  token: string,
  employeeId: string,
  reportingManagerId: string | null,
  departmentId: string | null,
  workShiftId: string | null
): Promise<{ success: boolean; message?: string }> {
  const payload = {
    action: 'update_employee_organization',
    employeeId,
    reportingManagerId,
    departmentId,
    workShiftId
  }
  const response = await fetch(SKYTRACK_API_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${token}`
    },
    body: JSON.stringify(payload),
  })

  let data: any
  try {
    data = await response.json()
  } catch (err) {
    throw new Error('Invalid JSON response.')
  }

  if (!response.ok || !data.success) {
    if (
      response.status === 401 ||
      response.status === 403 ||
      data.error === 'invalid_session' ||
      isSessionExpiredError(data.message) ||
      isSessionExpiredError(data.error)
    ) {
      notifySessionExpired('Your session is invalid or expired.')
      throw new Error('SESSION_EXPIRED')
    }
    throw new Error(data.message || 'Failed to update organization data.')
  }
  return data
}

export async function updateWorkShift(
  token: string,
  shiftId: string,
  startTime: string,
  endTime: string,
  workingMinutes: number,
  extra: { name?: string; breakMinutes?: number } = {}
) {
  // The server works out working minutes as span minus break; workingMinutes is kept for older servers
  return fetchSkyTrackApi<{ success: boolean; message?: string; shift: WorkShift }>(token, {
    action: 'admin_update_work_shift',
    shiftId,
    startTime,
    endTime,
    workingMinutes,
    ...extra,
  })
}

export interface WorkShiftInput {
  name: string
  startTime: string // HH:MM
  endTime: string // HH:MM
  breakMinutes: number
}

export async function createWorkShift(token: string, input: WorkShiftInput) {
  return fetchSkyTrackApi<{ success: boolean; message?: string; shift: WorkShift }>(token, {
    action: 'admin_create_work_shift',
    ...input,
  })
}

/** Refused (with the employees' names) while anyone still works on this shift */
export async function deleteWorkShift(token: string, shiftId: string) {
  return fetchSkyTrackApi<{ success: boolean; message?: string; archived?: boolean }>(token, {
    action: 'admin_delete_work_shift',
    shiftId,
  })
}

export async function createDepartment(token: string, name: string, description?: string) {
  return fetchSkyTrackApi<{ success: boolean; message?: string; department: Department }>(token, {
    action: 'admin_create_department',
    name,
    ...(description !== undefined ? { description } : {}),
  })
}

export async function updateDepartment(token: string, departmentId: string, name: string, description?: string) {
  return fetchSkyTrackApi<{ success: boolean; message?: string; department: Department }>(token, {
    action: 'admin_update_department',
    departmentId,
    name,
    ...(description !== undefined ? { description } : {}),
  })
}

/** Refused (with the employees' names) while anyone still works in this department */
export async function deleteDepartment(token: string, departmentId: string) {
  return fetchSkyTrackApi<{ success: boolean; message?: string; archived?: boolean }>(token, {
    action: 'admin_delete_department',
    departmentId,
  })
}

/**
 * Fetches and builds complete Dashboard operational data from real Supabase records
 */
export async function getAdminDashboardData(
  token: string,
  adminEmployee?: SkyTrackEmployee | null
): Promise<DashboardData> {
  const now = new Date()
  const todayIsoDate = now.toISOString().slice(0, 10) // "YYYY-MM-DD"
  const operationalDate = formatOperationalDate(now)

  // Fetch employees, today's attendance, and leaves concurrently
  const [employeesData, attendanceData, leavesData] = await Promise.all([
    fetchSupabaseRest<SkyTrackEmployee[]>('employees?select=*&order=name.asc', token),
    fetchSupabaseRest<any[]>(
      `attendance?attendance_date=eq.${todayIsoDate}&select=*,employees:employees(id,name,employee_id,profile_photo_url)`,
      token
    ),
    fetchSupabaseRest<any[]>(
      'leaves?select=*,employees:employees!leaves_employee_id_fkey(id,name,employee_id,profile_photo_url)&order=created_at.desc',
      token
    ),
  ])
  // Shift names and hours for the attendance list, from the server (work_shifts is not readable directly).
  // Optional detail: the dashboard still works without it.
  const shiftsData = await getOrganizationData(token).then((org) => org.work_shifts ?? []).catch((): WorkShift[] => [])
  const shiftsById = new Map<string, WorkShift>(shiftsData.map((ws) => [ws.id, ws]))

  const employees = employeesData || []
  const attendanceList = attendanceData || []
  const leavesList = leavesData || []

  // 1. Total Employees
  const totalEmployees = employees.length

  // Calculate growth (net additions in the past 30 days)
  const thirtyDaysAgo = new Date()
  thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30)
  const recentAdditions = employees.filter((emp) => {
    const dateStr = emp.joining_date || emp.created_at
    return dateStr ? new Date(dateStr) >= thirtyDaysAgo : false
  }).length
  const employeeGrowth = recentAdditions > 0 ? `+${recentAdditions}` : null

  // 2. Leaves Analysis (On Leave today & Pending Requests)
  const activeApprovedLeavesToday = leavesList.filter((lv) => {
    if (lv.status?.toLowerCase() !== 'approved') return false
    const from = lv.from_date || ''
    const to = lv.to_date || from
    return from <= todayIsoDate && to >= todayIsoDate
  })
  const onLeaveCount = activeApprovedLeavesToday.length

  const pendingLeaves = leavesList.filter(
    (lv) => lv.status?.toLowerCase() === 'pending'
  )
  const pendingLeaveRequestsCount = pendingLeaves.length

  // 3. Attendance Analysis (Present Today, On Break, & Absent Today)
  const presentRecords = attendanceList.filter((att) => {
    const status = (att.status || '').toLowerCase()
    return (
      status === 'present' ||
      status === 'late' ||
      status === 'half_day' ||
      status === 'half day' ||
      Boolean(att.check_in)
    )
  })
  const presentToday = presentRecords.length

  const onBreakToday = attendanceList.filter((att) => Boolean(att.break_started_at && !att.check_out)).length

  // Absent Today: Employees without check-in AND not on approved leave today
  const absentToday = Math.max(0, totalEmployees - presentToday - onLeaveCount)

  // Calculate percentages safely without division by zero
  const presentPercentage =
    totalEmployees > 0
      ? Math.round((presentToday / totalEmployees) * 1000) / 10
      : 0
  const absentPercentage =
    totalEmployees > 0
      ? Math.round((absentToday / totalEmployees) * 1000) / 10
      : 0

  // 4. Today's Attendance Table Records
  // Map all registered employees to show a complete status representation
  const todayAttendance: DashboardAttendanceRecord[] = employees.map((emp) => {
    const attRecord = attendanceList.find(
      (a) => a.employee_id === emp.id || a.employee_id === emp.employee_id
    )
    const isOnApprovedLeave = activeApprovedLeavesToday.some(
      (lv) => lv.employee_id === emp.id || lv.employee_id === emp.employee_id
    )

    const isOnBreak = Boolean(attRecord && attRecord.break_started_at && !attRecord.check_out)

    let status: DashboardAttendanceRecord['status'] = 'Absent'
    let startTime = '—'
    let endTime = '—'

    if (attRecord) {
      startTime = formatTime(attRecord.check_in)
      endTime = isOnBreak ? '— (On Break)' : formatTime(attRecord.check_out)
      const rawStatus = (attRecord.status || '').toLowerCase()
      if (isOnBreak) {
        status = 'On Break'
      } else if (attRecord.check_in && attRecord.check_out) {
        // Checked out for the day
        status = 'Completed'
      } else if (rawStatus === 'late') {
        status = 'Late'
      } else if (rawStatus === 'half_day' || rawStatus === 'half day') {
        status = 'Half Day'
      } else if (rawStatus === 'leave') {
        status = 'Leave'
      } else if (rawStatus === 'absent') {
        status = 'Absent'
      } else {
        status = 'Present'
      }
    } else if (isOnApprovedLeave) {
      status = 'Leave'
    } else {
      status = 'Absent'
    }

    const initials = emp.name
      ? emp.name
          .split(' ')
          .filter(Boolean)
          .map((n: string) => n[0])
          .slice(0, 2)
          .join('')
          .toUpperCase()
      : 'SK'

    const shift = emp.work_shift_id ? shiftsById.get(emp.work_shift_id) : null
    const shiftStartMinutes = clockMinutes(shift?.start_time)
    const checkIn = attRecord?.check_in ? new Date(attRecord.check_in) : null
    const checkOut = attRecord?.check_out ? new Date(attRecord.check_out) : null
    // Breaks: completed breaks plus the one in progress
    const breakSeconds =
      Number(attRecord?.total_break_seconds ?? (attRecord?.break_minutes ? attRecord.break_minutes * 60 : 0)) +
      (isOnBreak && attRecord?.break_started_at ? Math.max(0, (now.getTime() - new Date(attRecord.break_started_at).getTime()) / 1000) : 0)
    const workedMinutes = checkIn
      ? Math.max(0, Math.round(((checkOut ?? now).getTime() - checkIn.getTime()) / 60000 - breakSeconds / 60))
      : null
    const lateMinutes =
      checkIn && shiftStartMinutes !== null && (attRecord?.status || '').toLowerCase() === 'late'
        ? Math.max(0, checkIn.getHours() * 60 + checkIn.getMinutes() - shiftStartMinutes)
        : null

    return {
      designation: emp.designation ?? null,
      department: emp.department ?? null,
      shiftName: shift?.shift_name ?? null,
      shiftHours: shift ? `${formatClock(shift.start_time)} – ${formatClock(shift.end_time)}` : null,
      lateMinutes,
      breakMinutes: checkIn ? Math.round(breakSeconds / 60) : null,
      workedMinutes,
      id: attRecord?.id || emp.id || String(Math.random()),
      name: emp.name || 'Unnamed Employee',
      employeeId: emp.employee_id || emp.employeeId || '—',
      avatar: emp.profile_photo_url || emp.avatar_url || null,
      initials,
      date: formatDate(todayIsoDate),
      startTime,
      endTime,
      status,
      isLate: (attRecord?.status || '').toLowerCase() === 'late',
      isOnBreak,
      breakStartedAt: attRecord?.break_started_at ?? null,
    }
  })

  // 5. Pending Leave Requests
  const pendingLeaveRequests: DashboardLeaveRequest[] = pendingLeaves.map((lv) => {
    const emp = lv.employees || {}
    let dates = formatDate(lv.from_date)
    if (lv.to_date && lv.to_date !== lv.from_date) {
      dates = `${formatDate(lv.from_date)} → ${formatDate(lv.to_date)}`
    }

    return {
      id: lv.id,
      name: emp.name || 'Employee',
      employeeId: emp.employee_id || '—',
      dates,
      type: lv.leave_type || 'Leave',
      reason: lv.reason || 'No reason specified',
      fullReason: lv.reason || 'No reason specified',
      status: 'Pending',
    }
  })

  // 6. Recent Activity Feed (Derived strictly from real attendance and leave events)
  const activities: DashboardRecentActivity[] = []

  // Check-ins
  attendanceList.forEach((att) => {
    if (att.check_in) {
      const emp = att.employees || {}
      const time = formatTime(att.check_in)
      const isLate = (att.status || '').toLowerCase() === 'late'
      activities.push({
        id: `att-in-${att.id}`,
        user: emp.name || 'Employee',
        employeeId: emp.employee_id || '—',
        action: `started work at ${time}`,
        badgeText: isLate ? '(Late)' : undefined,
        badgeColor: isLate ? 'text-red-600 bg-red-50 border border-red-100' : undefined,
        time,
        timestamp: att.check_in,
        activityType: 'start_work',
        icon: isLate ? 'schedule' : 'login',
        iconBg: isLate ? 'bg-red-50' : 'bg-emerald-50',
        iconColor: isLate ? 'text-red-600 border-red-100' : 'text-emerald-600 border-emerald-100',
      })
    }

    if (att.check_out) {
      const emp = att.employees || {}
      const time = formatTime(att.check_out)
      const isHalf = (att.status || '').toLowerCase().includes('half')
      activities.push({
        id: `att-out-${att.id}`,
        user: emp.name || 'Employee',
        employeeId: emp.employee_id || '—',
        action: `ended work at ${time}`,
        badgeText: isHalf ? '(Half Day)' : undefined,
        badgeColor: isHalf ? 'text-slate-600 bg-slate-100 border border-slate-200' : undefined,
        time,
        timestamp: att.check_out,
        activityType: 'end_work',
        icon: 'logout',
        iconBg: 'bg-slate-100',
        iconColor: 'text-slate-700 border-slate-200',
      })
    }

    // Breaks
    if (att.break_started_at) {
      const emp = att.employees || {}
      const time = formatTime(att.break_started_at)
      const isCurrentlyOnBreak = !att.check_out
      activities.push({
        id: `att-break-${att.id}`,
        user: emp.name || 'Employee',
        employeeId: emp.employee_id || '—',
        action: isCurrentlyOnBreak ? `started break at ${time}` : `took break at ${time}`,
        badgeText: isCurrentlyOnBreak ? '(On Break)' : '(Break)',
        badgeColor: 'text-amber-700 bg-amber-50 border border-amber-200/60',
        time,
        timestamp: att.break_started_at,
        activityType: 'break',
        icon: 'coffee',
        iconBg: 'bg-amber-50',
        iconColor: 'text-amber-600 border-amber-100',
      })
    }
  })

  // Leave Submissions
  leavesList.forEach((lv) => {
    const emp = lv.employees || {}
    let dateRange = formatDate(lv.from_date)
    if (lv.to_date && lv.to_date !== lv.from_date) {
      dateRange = `${formatDate(lv.from_date)} - ${formatDate(lv.to_date)}`
    }
    const time = formatTime(lv.created_at)
    activities.push({
      id: `leave-sub-${lv.id}`,
      user: emp.name || 'Employee',
      employeeId: emp.employee_id || '—',
      action: `submitted ${lv.leave_type || 'Leave'} request (${dateRange})`,
      time,
      timestamp: lv.created_at || now.toISOString(),
      activityType: 'leave_request',
      icon: 'edit_calendar',
      iconBg: 'bg-red-50',
      iconColor: 'text-red-600 border-red-100',
    })
  })

  // Sort activities by timestamp descending
  activities.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
  const recentActivity = activities.slice(0, 10)

  // Admin Profile Name
  const adminName =
    adminEmployee?.name ||
    (adminEmployee?.first_name ? `${adminEmployee.first_name} ${adminEmployee.last_name || ''}`.trim() : null) ||
    'Admin'

  return {
    admin: {
      name: adminName,
      operationalDate,
    },
    summary: {
      totalEmployees,
      employeeGrowth,
      presentToday,
      presentPercentage,
      onBreakToday,
      absentToday,
      absentPercentage,
      onLeave: onLeaveCount,
      pendingLeaveRequests: pendingLeaveRequestsCount,
    },
    todayAttendance,
    pendingLeaveRequests,
    recentActivity,
  }
}

export interface EmployeeDirectoryItem {
  id: string
  code: string
  employee_id: string
  name: string
  role: string
  designation?: string
  department: string
  email: string
  phone?: string
  joiningDate?: string
  /** Joining date as stored ('YYYY-MM-DD'), for editing; joiningDate above is formatted for display */
  joiningDateIso?: string | null
  avatar: string
  initials?: string
  initialsBg?: string
  initialsColor?: string
  attendanceToday: {
    type: 'present' | 'late' | 'absent' | 'half_day' | 'leave' | 'on_break'
    label: string
    time?: string
  }
  leaveStatus: {
    status: 'none' | 'pending' | 'approved'
    type?: string
  }
  accountStatus: 'Active' | 'Suspended' | 'Pending'
  filterCategory: 'present' | 'leave' | 'absent' | 'on_break'
  isOnBreak?: boolean
  breakStartedAt?: string | null
  reportingManagerId?: string | null
  departmentId?: string | null
  workShiftId?: string | null
}

export interface AttendanceHistoryItem {
  id: string
  date: string
  startTime: string
  endTime: string
  status: 'Present' | 'Week Off' | 'Late' | 'Half Day' | 'Leave' | 'Absent'
  hours?: string
  workedMinutes?: number | null
  breakMinutes?: number | null
}

export interface LeaveHistoryItem {
  id: string
  from: string
  to: string
  type: string
  reason: string
  status: 'Approved' | 'Pending' | 'Rejected'
}

/**
 * Fetches all employees with their live attendance & leave status
 */
export async function getEmployeesDirectory(
  token: string
): Promise<EmployeeDirectoryItem[]> {
  const now = new Date()
  const todayIsoDate = now.toISOString().slice(0, 10)

  const [employeesData, attendanceData, leavesData, deptsData] = await Promise.all([
    fetchSupabaseRest<SkyTrackEmployee[]>('employees?select=*&order=name.asc', token),
    fetchSupabaseRest<any[]>(
      `attendance?attendance_date=eq.${todayIsoDate}&select=*`,
      token
    ),
    fetchSupabaseRest<any[]>('leaves?select=*&order=created_at.desc', token),
    fetchSupabaseRest<any[]>('departments?select=*', token),
    fetchSupabaseRest<any[]>('work_shifts?select=*', token)
  ])

  const employees = employeesData || []
  const attendanceList = attendanceData || []
  const leavesList = leavesData || []

  return employees.map((emp) => {
    const attRecord = attendanceList.find(
      (a) => a.employee_id === emp.id || a.employee_id === emp.employee_id
    )

    const activeApprovedLeave = leavesList.find((lv) => {
      if (lv.employee_id !== emp.id && lv.employee_id !== emp.employee_id) return false
      if (lv.status?.toLowerCase() !== 'approved') return false
      const from = lv.from_date || ''
      const to = lv.to_date || from
      return from <= todayIsoDate && to >= todayIsoDate
    })

    const pendingLeave = leavesList.find((lv) => {
      if (lv.employee_id !== emp.id && lv.employee_id !== emp.employee_id) return false
      return lv.status?.toLowerCase() === 'pending'
    })

    const isOnBreak = Boolean(attRecord && attRecord.break_started_at && !attRecord.check_out)

    let attType: 'present' | 'late' | 'absent' | 'half_day' | 'leave' | 'on_break' = 'absent'
    let attLabel = 'Absent'
    let attTime: string | undefined = undefined

    if (attRecord) {
      const rawStatus = (attRecord.status || '').toLowerCase()
      if (isOnBreak) {
        attType = 'on_break'
        attLabel = 'On Break'
      } else if (rawStatus === 'late') {
        attType = 'late'
        attLabel = 'Late'
      } else if (rawStatus === 'half_day' || rawStatus === 'half day') {
        attType = 'half_day'
        attLabel = 'Half Day'
      } else if (rawStatus === 'leave') {
        attType = 'leave'
        attLabel = 'Leave'
      } else {
        attType = 'present'
        attLabel = 'Present'
      }
      attTime = formatTime(attRecord.check_in)
    } else if (activeApprovedLeave) {
      attType = 'leave'
      attLabel = 'Leave'
    } else {
      attType = 'absent'
      attLabel = 'Absent'
    }

    let leaveStatusObj: { status: 'none' | 'pending' | 'approved'; type?: string } = {
      status: 'none',
    }
    if (pendingLeave) {
      leaveStatusObj = {
        status: 'pending',
        type: pendingLeave.leave_type || 'Casual',
      }
    } else if (activeApprovedLeave) {
      leaveStatusObj = {
        status: 'approved',
        type: activeApprovedLeave.leave_type || 'Annual',
      }
    }

    let filterCategory: 'present' | 'leave' | 'absent' | 'on_break' = 'absent'
    if (isOnBreak) {
      filterCategory = 'on_break'
    } else if (attType === 'present' || attType === 'late' || attType === 'half_day') {
      filterCategory = 'present'
    } else if (attType === 'leave') {
      filterCategory = 'leave'
    } else {
      filterCategory = 'absent'
    }

    const rawAccountStatus = (emp.status || 'active').toLowerCase()
    const accountStatus: 'Active' | 'Suspended' | 'Pending' =
      rawAccountStatus === 'suspended'
        ? 'Suspended'
        : rawAccountStatus === 'pending'
        ? 'Pending'
        : 'Active'

    const initials = emp.name
      ? emp.name
          .split(' ')
          .filter(Boolean)
          .map((n: string) => n[0])
          .slice(0, 2)
          .join('')
          .toUpperCase()
      : 'SK'

    const employee_id = emp.employee_id || emp.employeeId || emp.code || ''
    return {
      id: emp.id || String(Math.random()),
      code: employee_id || '—',
      employee_id,
      name: emp.name || 'Unnamed Employee',
      role: emp.role || 'employee',
      designation: emp.designation || 'Field Personnel',
      department: emp.department_id ? (deptsData?.find(d => d.id === emp.department_id)?.department_name || emp.department) : (emp.department || 'Department Not Set'),
      email: cleanContactValue(emp.email) || '—',
      phone: cleanContactValue(emp.phone) || '—',
      joiningDate: emp.joining_date ? formatDate(emp.joining_date) : '—',
      joiningDateIso: emp.joining_date ? String(emp.joining_date).slice(0, 10) : null,
      avatar: emp.profile_photo_url || emp.avatar_url || '',
      initials,
      attendanceToday: {
        type: attType,
        label: attLabel,
        time: attTime,
      },
      leaveStatus: leaveStatusObj,
      accountStatus,
      filterCategory,
      reportingManagerId: emp.reporting_manager_id || null,
      departmentId: emp.department_id || null,
      workShiftId: emp.work_shift_id || null,
    }
  })
}

/**
 * Fetches complete attendance and leave history for a specific employee
 */
export async function getEmployeeHistory(
  token: string,
  employeeDbId: string
): Promise<{
  attendanceHistory: AttendanceHistoryItem[]
  leaveHistory: LeaveHistoryItem[]
}> {
  let resolvedUuid = employeeDbId
  if (!isUuid(employeeDbId)) {
    try {
      const emp = await fetchSupabaseRest<SkyTrackEmployee[]>(
        `employees?employee_id=eq.${employeeDbId}&select=id&limit=1`,
        token
      )
      if (emp?.[0]?.id) {
        resolvedUuid = emp[0].id
      }
    } catch (lookupErr) {
      console.warn('Error resolving employeeDbId to UUID:', lookupErr)
    }
  }

  const [attendanceData, leavesData] = await Promise.all([
    fetchSupabaseRest<any[]>(
      `attendance?employee_id=eq.${resolvedUuid}&order=attendance_date.desc&limit=30`,
      token
    ),
    fetchSupabaseRest<any[]>(
      `leaves?employee_id=eq.${resolvedUuid}&order=created_at.desc&limit=30`,
      token
    ),
  ])

  const attendanceList = attendanceData || []
  const leavesList = leavesData || []

  const attendanceHistory: AttendanceHistoryItem[] = attendanceList.map((att) => {
    let status: 'Present' | 'Week Off' | 'Late' | 'Half Day' | 'Leave' | 'Absent' =
      'Present'
    const rawStatus = (att.status || '').toLowerCase()
    if (rawStatus === 'late') status = 'Late'
    else if (rawStatus === 'half_day' || rawStatus === 'half day') status = 'Half Day'
    else if (rawStatus === 'week_off' || rawStatus === 'week off') status = 'Week Off'
    else if (rawStatus === 'leave') status = 'Leave'
    else if (rawStatus === 'absent') status = 'Absent'

    let hours: string | undefined
    if (att.worked_minutes != null) {
      const h = Math.floor(att.worked_minutes / 60)
      const m = att.worked_minutes % 60
      hours = `${h}h ${String(m).padStart(2, '0')}m`
    }

    return {
      id: att.id,
      date: formatDate(att.attendance_date),
      startTime: formatTime(att.check_in),
      endTime: formatTime(att.check_out),
      status,
      hours,
      workedMinutes: att.worked_minutes ?? null,
      breakMinutes: att.break_minutes ?? null,
    }
  })

  const leaveHistory: LeaveHistoryItem[] = leavesList.map((lv) => {
    let status: 'Approved' | 'Pending' | 'Rejected' = 'Pending'
    const rawStatus = (lv.status || '').toLowerCase()
    if (rawStatus === 'approved') status = 'Approved'
    else if (rawStatus === 'rejected') status = 'Rejected'

    return {
      id: lv.id,
      from: formatDate(lv.from_date),
      to: formatDate(lv.to_date || lv.from_date),
      type: lv.leave_type || 'Leave',
      reason: lv.reason || 'No reason provided',
      status,
    }
  })

  return {
    attendanceHistory,
    leaveHistory,
  }
}

export interface FullAttendanceRecord {
  id: string
  employeeDbId: string
  employeeId: string
  employeeName: string
  role: string
  department: string
  shiftStart?: string
  shiftEnd?: string
  avatar?: string
  initials?: string
  initialsBg?: string
  initialsColor?: string
  date: string
  startWork: string
  endWork: string
  status: 'Present' | 'Late' | 'Absent' | 'Half Day' | 'Leave' | 'On Break'
  isOnBreak: boolean
  breakStartedAt?: string | null
  totalBreakSeconds?: number | null
  workedMinutes?: number | null
  breakMinutes?: number | null
  activeHours?: string
  history: {
    date: string
    time: string
    status: 'Present' | 'Late' | 'Absent' | 'Half Day' | 'Leave'
  }[]
  joiningDate?: string
  created_at?: string
  email?: string
  phone?: string
  rawDate: string
  rawCheckIn?: string | null
  rawCheckOut?: string | null
  attendanceDbId?: string | null
  hasCheckedIn: boolean
  hasCheckedOut: boolean
}

/**
 * Accurately compute worked minutes taking into account breaks and historical unclosed punches
 */
function computeWorkedMinutes(att: any, targetDate: string, isToday: boolean): number {
  if (!att?.check_in) return 0
  const breakMins = att.break_minutes ?? (att.total_break_seconds ? Math.round(att.total_break_seconds / 60) : 0)
  if (att.worked_minutes != null && att.worked_minutes > 0) {
    return att.worked_minutes
  }
  const checkInTime = new Date(att.check_in).getTime()
  if (!Number.isFinite(checkInTime)) return 0

  if (att.check_out) {
    const checkOutTime = new Date(att.check_out).getTime()
    if (!Number.isFinite(checkOutTime)) return 0
    return Math.max(0, Math.floor((checkOutTime - checkInTime) / 60000) - breakMins)
  }

  if (isToday) {
    return Math.max(0, Math.floor((Date.now() - checkInTime) / 60000) - breakMins)
  }

  // Historical punch missing checkout: credit until shift end (18:00 IST / 12:30 UTC) minus breaks
  const [y, m, d] = targetDate.split('-').map(Number)
  const shiftEndUtc = Date.UTC(y, m - 1, d, 12, 30, 0)
  const grossEnd = Math.max(shiftEndUtc, checkInTime + 3600 * 1000)
  const grossMins = Math.max(0, Math.floor((grossEnd - checkInTime) / 60000))
  const netMins = Math.max(0, grossMins - breakMins)
  return netMins > 0 ? netMins : 60
}

/**
 * Fetches attendance records and employee history for the Attendance module
 */
export async function getDailyAttendance(
  token: string,
  targetDateStr?: string
): Promise<{
  records: FullAttendanceRecord[]
  counts: {
    all: number
    present: number
    onBreak: number
    late: number
    absent: number
    halfDay: number
    leave: number
  }
}> {
  const todayIso = new Date().toISOString().slice(0, 10)
  const targetDate = targetDateStr || todayIso
  const isTargetToday = targetDate === todayIso

  const [employeesData, attendanceData, leavesData, allRecentAttendance, deptsData, shiftsData] =
    await Promise.all([
      fetchSupabaseRest<SkyTrackEmployee[]>('employees?select=*&order=name.asc', token),
      fetchSupabaseRest<any[]>(
        `attendance?attendance_date=eq.${targetDate}&select=*`,
        token
      ),
      fetchSupabaseRest<any[]>('leaves?select=*&order=created_at.desc', token),
      fetchSupabaseRest<any[]>(
        'attendance?select=*&order=attendance_date.desc&limit=150',
        token
      ),
      fetchSupabaseRest<any[]>('departments?select=*', token),
      fetchSupabaseRest<any[]>('work_shifts?select=*', token)
    ])

  const employees = employeesData || []
  const attendanceList = attendanceData || []
  const leavesList = leavesData || []
  const recentAttendanceList = allRecentAttendance || []

  let presentCount = 0
  let onBreakCount = 0
  let lateCount = 0
  let halfDayCount = 0
  let leaveCount = 0
  let absentCount = 0

  const records: FullAttendanceRecord[] = employees.map((emp) => {
    const attRecord = attendanceList.find(
      (a) => a.employee_id === emp.id || a.employee_id === emp.employee_id
    )

    const activeApprovedLeave = leavesList.find((lv) => {
      if (lv.employee_id !== emp.id && lv.employee_id !== emp.employee_id) return false
      if (lv.status?.toLowerCase() !== 'approved') return false
      const from = lv.from_date || ''
      const to = lv.to_date || from
      return from <= targetDate && to >= targetDate
    })

    const isOnBreak = Boolean(attRecord && attRecord.break_started_at && !attRecord.check_out)

    let status: 'Present' | 'Late' | 'Absent' | 'Half Day' | 'Leave' | 'On Break' = 'Absent'
    let startWork = '—'
    let endWork = '—'
    let workedMinutes: number | null = null
    let breakMinutes: number | null = null
    let activeHours: string | undefined

    if (attRecord && attRecord.check_in) {
      startWork = formatTime(attRecord.check_in)
      const past1159 = isDatePast1159(targetDate, todayIso)
      if (attRecord.check_out) {
        endWork = formatTime(attRecord.check_out)
      } else if (isOnBreak) {
        endWork = '— (On Break)'
      } else {
        endWork = past1159 ? '06:00 PM' : '— (In Progress)'
      }

      breakMinutes = attRecord.break_minutes ?? (attRecord.total_break_seconds ? Math.round(attRecord.total_break_seconds / 60) : 0)
      workedMinutes = computeWorkedMinutes(attRecord, targetDate, isTargetToday)
      const h = Math.floor(workedMinutes / 60)
      const m = workedMinutes % 60
      activeHours = `${h}h ${String(m).padStart(2, '0')}m`

      const rawStatus = (attRecord.status || '').toLowerCase()
      if (isOnBreak) {
        status = 'On Break'
        onBreakCount++
      } else if (rawStatus === 'late') {
        status = 'Late'
        lateCount++
      } else if (rawStatus === 'half_day' || rawStatus === 'half day') {
        status = 'Half Day'
        halfDayCount++
      } else {
        status = 'Present'
        presentCount++
      }
    } else if (activeApprovedLeave) {
      status = 'Leave'
      leaveCount++
    } else {
      status = 'Absent'
      absentCount++
    }

    // Build history items for this specific employee
    const empPastAttendance = recentAttendanceList.filter(
      (a) => a.employee_id === emp.id || a.employee_id === emp.employee_id
    )

    const history = empPastAttendance.slice(0, 5).map((a) => {
      const isHistoryItemToday = a.attendance_date === todayIso
      const dateLabel = isHistoryItemToday ? `${formatDate(a.attendance_date)} (Today)` : formatDate(a.attendance_date)
      const inTime = formatTime(a.check_in)
      const past1159 = isDatePast1159(a.attendance_date, todayIso)
      const outTime = a.check_out ? formatTime(a.check_out) : isHistoryItemToday && !past1159 ? 'Ongoing' : '06:00 PM'
      const timeStr = a.check_out || past1159 ? `${inTime} — ${outTime}` : `${inTime} (${outTime})`

      let histStatus: 'Present' | 'Late' | 'Absent' | 'Half Day' | 'Leave' = 'Present'
      const raw = (a.status || '').toLowerCase()
      if (raw === 'late') histStatus = 'Late'
      else if (raw === 'half_day' || raw === 'half day') histStatus = 'Half Day'
      else if (raw === 'leave' && !a.check_in) histStatus = 'Leave'
      else if (raw === 'absent' && !a.check_in) histStatus = 'Absent'

      return {
        date: dateLabel,
        time: timeStr,
        status: histStatus,
      }
    })

    const initials = emp.name
      ? emp.name
          .split(' ')
          .filter(Boolean)
          .map((n: string) => n[0])
          .slice(0, 2)
          .join('')
          .toUpperCase()
      : 'SK'

    let shiftStart = '09:00 AM'
    let shiftEnd = '06:00 PM'
    if (emp.shift_id && shiftsData) {
      const shift = shiftsData.find(s => s.id === emp.shift_id)
      if (shift) {
        if (shift.start_time) shiftStart = shift.start_time.substring(0, 5) // HH:MM
        if (shift.end_time) shiftEnd = shift.end_time.substring(0, 5)
      }
    }

    return {
      id: attRecord?.id || emp.id || String(Math.random()),
      employeeDbId: emp.id || '',
      employeeId: emp.employee_id || emp.employeeId || '—',
      employeeName: emp.name || 'Unnamed Employee',
      role: emp.designation || emp.role || 'Field Personnel',
      department: emp.department_id ? (deptsData?.find(d => d.id === emp.department_id)?.department_name || emp.department) : (emp.department || 'Department Not Set'),
      shiftStart,
      shiftEnd,
      avatar: emp.profile_photo_url || emp.avatar_url || undefined,
      initials,
      date: formatDate(targetDate),
      startWork,
      endWork,
      status,
      workedMinutes,
      breakMinutes,
      activeHours,
      history,
      joiningDate: emp.joining_date || emp.created_at,
      created_at: emp.created_at,
      email: emp.email,
      phone: cleanContactValue(emp.phone) || undefined,
      rawDate: targetDate,
      rawCheckIn: attRecord?.check_in ?? null,
      rawCheckOut: attRecord?.check_out ?? null,
      attendanceDbId: attRecord?.id ?? null,
      hasCheckedIn: Boolean(attRecord?.check_in),
      hasCheckedOut: Boolean(attRecord?.check_out),
      isOnBreak,
      breakStartedAt: attRecord?.break_started_at ?? null,
      totalBreakSeconds: attRecord?.total_break_seconds ?? null,
    }
  })

  return {
    records,
    counts: {
      all: employees.length,
      present: presentCount,
      onBreak: onBreakCount,
      late: lateCount,
      absent: absentCount,
      halfDay: halfDayCount,
      leave: leaveCount,
    },
  }
}

export interface MonthlyAttendanceDay {
  date: string
  dayOfWeek: string
  dayNumber: number
  status: 'present' | 'late' | 'working' | 'half_day' | 'leave' | 'weekend' | 'holiday' | 'absent' | 'incomplete' | 'upcoming'
  statusLabel: string
  checkIn: string
  checkOut: string
  rawCheckIn?: string | null
  rawCheckOut?: string | null
  /** The check-out actually recorded, never an assumed end of shift */
  recordedCheckOut?: string | null
  /** A break was started and never ended */
  isOnBreak?: boolean
  breakMinutes: number
  breakFormatted: string
  workedMinutes: number
  hours: string
  isSunday: boolean
  isHoliday: boolean
  isLeave: boolean
  leaveType?: string
  holidayName?: string
  notes?: string
}

export interface MonthlyAttendanceSummary {
  month: string
  monthName: string
  requiredWorkingDays: number
  presentDays: number
  absentDays: number
  leaveDays: number
  holidayDays: number
  sundayDays: number
  presentPercent: number
  totalWorkedMinutes: number
  totalHours: string
  averageHours: string
  totalBreakMinutes: number
  overtimeHours: string
  targetHours: string
  differenceFormatted: string
}

export interface EmployeeMonthlyAttendanceResult {
  employee: {
    id: string
    employeeId: string
    name: string
    role: string
    department: string
    joiningDate?: string
    created_at?: string
    avatar?: string
    email?: string
    phone?: string
  }
  month: string
  monthName: string
  availableMonths: { value: string; label: string }[]
  summary: MonthlyAttendanceSummary
  days: MonthlyAttendanceDay[]
}

/**
 * Computes the selectable months starting strictly from the employee's added/joining date up to the current month.
 */
export function getSelectableMonthsForEmployee(joiningOrCreatedDate?: string | null): { value: string; label: string }[] {
  const now = new Date()
  const currentYear = now.getFullYear()
  const currentMonth = now.getMonth() // 0-indexed

  let startYear = currentYear
  let startMonth = currentMonth

  if (joiningOrCreatedDate) {
    const d = new Date(joiningOrCreatedDate)
    if (!isNaN(d.getFullYear()) && !isNaN(d.getMonth())) {
      startYear = d.getFullYear()
      startMonth = d.getMonth()
    }
  }

  // Ensure start is not in future
  if (startYear > currentYear || (startYear === currentYear && startMonth > currentMonth)) {
    startYear = currentYear
    startMonth = currentMonth
  }

  const months: { value: string; label: string }[] = []
  let y = startYear
  let m = startMonth

  while (y < currentYear || (y === currentYear && m <= currentMonth)) {
    const val = `${y}-${String(m + 1).padStart(2, '0')}`
    const dateObj = new Date(Date.UTC(y, m, 1))
    const label = dateObj.toLocaleDateString('en-US', {
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC',
    })
    months.push({ value: val, label })
    m++
    if (m > 11) {
      m = 0
      y++
    }
  }

  // Return descending (newest month first)
  return months.reverse()
}

/**
 * Fetches complete monthly attendance for a specific employee with selectable months starting from joining date.
 */
export async function getEmployeeMonthlyAttendance(
  token: string,
  employeeIdentifier: string,
  targetMonth?: string
): Promise<EmployeeMonthlyAttendanceResult> {
  // 1. Fetch employee record safely based on whether employeeIdentifier is a UUID
  const isIdUuid = isUuid(employeeIdentifier)
  const employeeQuery = isIdUuid
    ? `employees?or=(id.eq.${employeeIdentifier},employee_id.eq.${employeeIdentifier})&select=*&limit=1`
    : `employees?employee_id=eq.${employeeIdentifier}&select=*&limit=1`

  const empData = await fetchSupabaseRest<SkyTrackEmployee[]>(
    employeeQuery,
    token
  )
  const emp = empData?.[0]
  if (!emp) {
    throw new Error(`Employee with ID ${employeeIdentifier} not found.`)
  }

  // 2. Compute available months starting from the day employee was added
  const availableMonths = getSelectableMonthsForEmployee(emp.joining_date || emp.created_at)
  const selectedMonth = targetMonth && availableMonths.some(m => m.value === targetMonth)
    ? targetMonth
    : availableMonths[0]?.value || new Date().toISOString().slice(0, 7)

  const selectedMonthLabel = availableMonths.find(m => m.value === selectedMonth)?.label || selectedMonth

  // 3. Try edge function first
  try {
    const res = await fetchSkyTrackApi<any>(token, {
      action: 'attendance_monthly',
      employeeId: emp.employee_id || emp.id,
      month: selectedMonth,
    })

    if (res && res.success) {
      const todayIso = new Date().toISOString().slice(0, 10)
      const summary = res.summary || {}
      const mappedDays: MonthlyAttendanceDay[] = (res.attendance || []).map((att: any) => {
        const d = new Date(att.date + 'T12:00:00')
        const dayNumber = !isNaN(d.getDate()) ? d.getDate() : 1
        const dayOfWeek = !isNaN(d.getDay())
          ? d.toLocaleDateString('en-US', { weekday: 'short' })
          : ''

        const hasPunch = Boolean(att.login || att.check_in)
        const past1159 = isDatePast1159(att.date, todayIso)
        const autoCheckOutIso = `${att.date}T12:30:00.000Z`
        const effectiveCheckOutIso = att.check_out || (hasPunch && past1159 ? autoCheckOutIso : null)

        let resolvedStatus = att.status || 'present'
        if (hasPunch && (resolvedStatus === 'leave' || resolvedStatus === 'absent' || resolvedStatus === 'incomplete')) {
          resolvedStatus = 'present'
        }

        let statusLabel = 'Present'
        if (resolvedStatus === 'working' && !past1159) statusLabel = 'Working Live'
        else if (resolvedStatus === 'late') statusLabel = 'Late'
        else if (resolvedStatus === 'half_day') statusLabel = 'Half Day'
        else if (resolvedStatus === 'leave') statusLabel = 'Approved Leave'
        else if (resolvedStatus === 'holiday') statusLabel = 'Public Holiday'
        else if (resolvedStatus === 'weekend') statusLabel = 'Week Off'
        else if (resolvedStatus === 'absent') statusLabel = 'Absent'
        else if (resolvedStatus === 'incomplete') statusLabel = 'Present'
        else if (hasPunch && !att.logout && !att.check_out && !past1159) {
          statusLabel = 'Working Live'
        } else if (hasPunch) {
          statusLabel = 'Present'
        }

        const breakMins = att.breakMinutes ?? (att.total_break_seconds ? Math.round(att.total_break_seconds / 60) : (att.break_minutes ?? 0))
        let workedMinutes = att.workedMinutes ?? 0
        let hours = att.hours || '0h 00m'

        if (hasPunch && (workedMinutes <= 0 || hours === '0h 00m' || hours === '00:00')) {
          workedMinutes = computeWorkedMinutes(
            { check_in: att.check_in, check_out: effectiveCheckOutIso, break_minutes: breakMins, total_break_seconds: att.total_break_seconds },
            att.date,
            att.date === todayIso && !past1159
          )
          hours = `${Math.floor(workedMinutes / 60)}h ${String(workedMinutes % 60).padStart(2, '0')}m`
        }

        const breakFormatted = (att.breakFormatted && att.breakFormatted !== '0m')
          ? att.breakFormatted
          : (breakMins > 0 ? `${Math.floor(breakMins / 60)}h ${String(breakMins % 60).padStart(2, '0')}m` : '0m')

        const formattedCheckOut = (resolvedStatus === 'working' && !past1159)
          ? 'Active / In Progress'
          : (effectiveCheckOutIso
              ? formatTime(effectiveCheckOutIso)
              : (att.logout && att.logout !== '00:00' ? att.logout : '—'))

        return {
          date: att.date,
          dayOfWeek,
          dayNumber,
          status: resolvedStatus,
          statusLabel,
          checkIn: att.check_in ? formatTime(att.check_in) : (att.login || '—'),
          checkOut: formattedCheckOut,
          rawCheckIn: att.check_in,
          rawCheckOut: effectiveCheckOutIso,
          // Older servers only send the effective check-out, which may be an assumed end of shift
          recordedCheckOut: 'recorded_check_out' in att ? (att.recorded_check_out ?? null) : (att.check_out ?? null),
          isOnBreak: Boolean(att.break_started_at && !att.check_out),
          breakMinutes: breakMins,
          breakFormatted,
          workedMinutes,
          hours,
          isSunday: resolvedStatus === 'weekend',
          isHoliday: resolvedStatus === 'holiday',
          isLeave: resolvedStatus === 'leave',
          notes: att.notes || (resolvedStatus === 'working' && !past1159 ? 'Shift currently in progress' : undefined),
        }
      })

      const presentCountFromDays = mappedDays.filter(d => d.status === 'present' || d.status === 'working' || d.checkIn !== '—').length
      const totalMinsFromDays = mappedDays.reduce((acc, d) => acc + (d.workedMinutes || 0), 0)
      const resolvedPresentDays = Math.max(summary.presentDays ?? summary.present_days ?? 0, presentCountFromDays)
      const resolvedWorkedMins = Math.max(summary.totalWorkedMinutes ?? summary.total_worked_minutes ?? 0, totalMinsFromDays)
      const resolvedTotalHours = `${Math.floor(resolvedWorkedMins / 60)}h ${String(resolvedWorkedMins % 60).padStart(2, '0')}m`
      const resolvedAvgHours = resolvedPresentDays > 0
        ? `${Math.floor(Math.floor(resolvedWorkedMins / resolvedPresentDays) / 60)}h ${String(Math.floor(resolvedWorkedMins / resolvedPresentDays) % 60).padStart(2, '0')}m`
        : '0h 00m'

      return {
        employee: {
          id: emp.id || '',
          employeeId: emp.employee_id || emp.employeeId || '—',
          name: emp.name || 'Unnamed Employee',
          role: emp.designation || emp.role || 'Employee',
          department: emp.department || 'Department Not Set',
          joiningDate: emp.joining_date || emp.created_at,
          created_at: emp.created_at,
          avatar: emp.profile_photo_url || emp.avatar_url,
          email: emp.email,
          phone: cleanContactValue(emp.phone) || undefined,
        },
        month: selectedMonth,
        monthName: selectedMonthLabel,
        availableMonths,
        summary: {
          month: selectedMonth,
          monthName: selectedMonthLabel,
          requiredWorkingDays: summary.workingDays ?? summary.required_working_days ?? 0,
          presentDays: resolvedPresentDays,
          absentDays: summary.absentDays ?? summary.absent_days ?? 0,
          leaveDays: summary.leaveDays ?? summary.leave_days ?? 0,
          holidayDays: summary.public_holiday_days ?? 0,
          sundayDays: summary.sunday_days ?? 0,
          presentPercent: summary.presentPercent ?? summary.present_percent ?? 0,
          totalWorkedMinutes: resolvedWorkedMins,
          totalHours: resolvedTotalHours,
          averageHours: resolvedAvgHours,
          totalBreakMinutes: summary.totalBreakMinutes ?? summary.total_break_minutes ?? 0,
          overtimeHours: summary.overtimeFormatted ?? summary.overtime_formatted ?? '0h 00m',
          targetHours: summary.target_hours_formatted ?? summary.targetHoursFormatted ?? '0h 00m',
          differenceFormatted: summary.differenceFormatted ?? summary.difference_formatted ?? '0h 00m',
        },
        days: mappedDays,
      }
    }
  } catch (edgeErr) {
    console.warn('Edge function attendance_monthly fallback to Supabase REST:', edgeErr)
  }

  // 4. Robust Fallback: Build directly from Supabase REST
  const [yearStr, monthNumStr] = selectedMonth.split('-')
  const y = parseInt(yearStr, 10)
  const m = parseInt(monthNumStr, 10)
  const monthStart = `${selectedMonth}-01`
  const nextMonthDate = new Date(Date.UTC(y, m, 1))
  const nextMonthStart = nextMonthDate.toISOString().slice(0, 10)
  const todayIso = new Date().toISOString().slice(0, 10)

  const [attRows, leaveRows, holidayRows] = await Promise.all([
    fetchSupabaseRest<any[]>(
      `attendance?employee_id=eq.${emp.id}&attendance_date=gte.${monthStart}&attendance_date=lt.${nextMonthStart}&order=attendance_date.desc`,
      token
    ),
    fetchSupabaseRest<any[]>(
      `leaves?employee_id=eq.${emp.id}&status=eq.approved&from_date=lte.${nextMonthStart}&to_date=gte.${monthStart}`,
      token
    ),
    fetchSupabaseRest<any[]>(
      `public_holidays?status=eq.published&holiday_date=gte.${monthStart}&holiday_date=lt.${nextMonthStart}`,
      token
    ),
  ])

  const attendanceList = attRows || []
  const leavesList = leaveRows || []
  const holidaysList = holidayRows || []

  const attMap = new Map<string, any>()
  for (const a of attendanceList) {
    attMap.set(a.attendance_date, a)
  }

  const holidaySet = new Map<string, string>()
  for (const h of holidaysList) {
    holidaySet.set(String(h.holiday_date).slice(0, 10), h.holiday_name || 'Public Holiday')
  }

  const addedDateIso = (emp.joining_date || emp.created_at || '1970-01-01').slice(0, 10)
  const days: MonthlyAttendanceDay[] = []

  let totalWorkedMins = 0
  let totalBreakMins = 0
  let presentDaysCount = 0
  let requiredWorkingDays = 0
  let absentDaysCount = 0
  let leaveDaysCount = 0
  let holidayDaysCount = 0
  let sundayDaysCount = 0

  // Iterate days of month up to today (or end of month if past month)
  const lastDayOfMonth = new Date(y, m, 0).getDate()
  for (let dayNum = 1; dayNum <= lastDayOfMonth; dayNum++) {
    const curDateStr = `${selectedMonth}-${String(dayNum).padStart(2, '0')}`
    if (curDateStr < addedDateIso) continue // Skip dates prior to employee added
    if (curDateStr > todayIso) break // Skip future dates for daily attendance

    const dateObj = new Date(curDateStr + 'T12:00:00')
    const isSunday = dateObj.getDay() === 0
    const dayOfWeek = dateObj.toLocaleDateString('en-US', { weekday: 'short' })
    const holidayName = holidaySet.get(curDateStr)
    const isHoliday = Boolean(holidayName)

    const matchingLeave = leavesList.find((lv) => {
      const from = lv.from_date || ''
      const to = lv.to_date || from
      return from <= curDateStr && to >= curDateStr
    })
    const isLeave = Boolean(matchingLeave)

    const att = attMap.get(curDateStr)
    const hasPunch = Boolean(att?.check_in)
    const past1159 = isDatePast1159(curDateStr, todayIso)
    const isToday = curDateStr === todayIso
    const isWorking = hasPunch && !att?.check_out && isToday && !past1159
    const autoCheckOutIso = `${curDateStr}T12:30:00.000Z`
    const effectiveCheckOut = att?.check_out || (hasPunch && past1159 ? autoCheckOutIso : null)

    let status: MonthlyAttendanceDay['status'] = 'absent'
    let statusLabel = 'Absent'

    if (att?.check_in && (att?.check_out || past1159)) {
      status = 'present'
      statusLabel = 'Present'
      presentDaysCount++
    } else if (isWorking) {
      status = 'working'
      statusLabel = 'Working Live'
      presentDaysCount++
    } else if (hasPunch) {
      status = 'present'
      statusLabel = 'Present'
      presentDaysCount++
    } else if (isLeave) {
      status = 'leave'
      statusLabel = matchingLeave?.leave_type ? `${matchingLeave.leave_type} Leave` : 'Approved Leave'
      leaveDaysCount++
    } else if (isSunday) {
      status = 'weekend'
      statusLabel = 'Week Off'
      sundayDaysCount++
    } else if (isHoliday) {
      status = 'holiday'
      statusLabel = holidayName || 'Public Holiday'
      holidayDaysCount++
    } else {
      status = 'absent'
      statusLabel = 'Absent'
      absentDaysCount++
    }

    if (!isSunday && !isLeave && !isHoliday) {
      requiredWorkingDays++
    }

    const breakM = att?.break_minutes ?? (att?.total_break_seconds ? Math.round(att.total_break_seconds / 60) : 0)
    let workedMins = 0
    if (hasPunch) {
      workedMins = computeWorkedMinutes(
        { check_in: att?.check_in, check_out: effectiveCheckOut, break_minutes: breakM, total_break_seconds: att?.total_break_seconds },
        curDateStr,
        isToday && !past1159
      )
    }

    totalWorkedMins += workedMins
    totalBreakMins += breakM

    const hoursStr = `${Math.floor(workedMins / 60)}h ${String(workedMins % 60).padStart(2, '0')}m`
    const breakStr = breakM > 0
      ? `${Math.floor(breakM / 60)}h ${String(breakM % 60).padStart(2, '0')}m`
      : '0m'

    days.push({
      date: curDateStr,
      dayOfWeek,
      dayNumber: dayNum,
      status,
      statusLabel,
      checkIn: formatTime(att?.check_in),
      checkOut: isWorking ? 'Active / In Progress' : (effectiveCheckOut ? formatTime(effectiveCheckOut) : (hasPunch && past1159 ? '06:00 PM' : '—')),
      rawCheckIn: att?.check_in,
      rawCheckOut: effectiveCheckOut,
      breakMinutes: breakM,
      breakFormatted: breakStr,
      workedMinutes: workedMins,
      hours: hoursStr,
      isSunday,
      isHoliday,
      isLeave,
      leaveType: matchingLeave?.leave_type,
      holidayName,
      notes: isWorking ? 'Shift currently in progress' : undefined,
    })
  }

  // Reverse so newest dates are first
  days.reverse()

  const totalHours = `${Math.floor(totalWorkedMins / 60)}h ${String(totalWorkedMins % 60).padStart(2, '0')}m`
  const avgMins = presentDaysCount > 0 ? Math.floor(totalWorkedMins / presentDaysCount) : 0
  const avgHours = `${Math.floor(avgMins / 60)}h ${String(avgMins % 60).padStart(2, '0')}m`
  const targetMins = requiredWorkingDays * 480
  const targetHours = `${Math.floor(targetMins / 60)}h 00m`
  const diffMins = totalWorkedMins - targetMins
  const differenceFormatted = diffMins >= 0
    ? `+${Math.floor(diffMins / 60)}h ${String(diffMins % 60).padStart(2, '0')}m`
    : `-${Math.floor(Math.abs(diffMins) / 60)}h ${String(Math.abs(diffMins) % 60).padStart(2, '0')}m`
  const overtimeHours = diffMins > 0
    ? `${Math.floor(diffMins / 60)}h ${String(diffMins % 60).padStart(2, '0')}m`
    : '0h 00m'
  const presentPercent = requiredWorkingDays > 0 ? Math.round((presentDaysCount / requiredWorkingDays) * 100) : 0

  return {
    employee: {
      id: emp.id || '',
      employeeId: emp.employee_id || emp.employeeId || '—',
      name: emp.name || 'Unnamed Employee',
      role: emp.designation || emp.role || 'Employee',
      department: emp.department || 'Department Not Set',
      joiningDate: emp.joining_date || emp.created_at,
      created_at: emp.created_at,
      avatar: emp.profile_photo_url || emp.avatar_url,
      email: emp.email,
      phone: cleanContactValue(emp.phone) || undefined,
    },
    month: selectedMonth,
    monthName: selectedMonthLabel,
    availableMonths,
    summary: {
      month: selectedMonth,
      monthName: selectedMonthLabel,
      requiredWorkingDays,
      presentDays: presentDaysCount,
      absentDays: absentDaysCount,
      leaveDays: leaveDaysCount,
      holidayDays: holidayDaysCount,
      sundayDays: sundayDaysCount,
      presentPercent,
      totalWorkedMinutes: totalWorkedMins,
      totalHours,
      averageHours: avgHours,
      totalBreakMinutes: totalBreakMins,
      overtimeHours,
      targetHours,
      differenceFormatted,
    },
    days,
  }
}

export interface LeaveSubmissionRecord {
  id: string
  leaveDbId: string
  requestId?: string
  request_id?: string
  employeeId: string
  employeeName: string
  role: string
  shift: string
  avatar: string
  fromDate: string
  fromDay: string
  toDate: string
  toDay: string
  type: 'Casual' | 'Sick' | 'Half Day' | 'Annual' | string
  reason: string
  submittedDate: string
  submittedTime: string
  duration: string
  status: 'Pending' | 'Approved' | 'Rejected' | 'Cancelled'
  rawStatus: string
  approvedBy?: string
  approvedAt?: string
  managerComment?: string
  leaveDays?: number
  paidLeaveDays?: number
  lopDays?: number
}

function formatDayOfWeek(dateStr?: string | null): string {
  if (!dateStr) return ''
  try {
    const d = new Date(dateStr)
    if (isNaN(d.getTime())) return ''
    return d.toLocaleDateString('en-US', { weekday: 'long' })
  } catch {
    return ''
  }
}

function normalizeLeaveType(typeStr?: string | null): 'Casual' | 'Sick' | 'Half Day' | 'Annual' | string {
  if (!typeStr) return 'Casual'
  const t = typeStr.trim().toLowerCase()
  if (t.includes('sick')) return 'Sick'
  if (t.includes('half')) return 'Half Day'
  if (t.includes('annual')) return 'Annual'
  if (t.includes('casual')) return 'Casual'
  return typeStr.replace(/leave/i, '').trim() || 'Casual'
}

/**
 * Fetches all leave submissions joined with employee records
 */
export async function getLeaveSubmissions(
  token: string
): Promise<LeaveSubmissionRecord[]> {
  const leavesData = await fetchSupabaseRest<any[]>(
    'leaves?select=*,employees:employees!leaves_employee_id_fkey(id,name,employee_id,designation,department,profile_photo_url)&order=created_at.desc',
    token
  )

  const leavesList = leavesData || []

  return leavesList.map((lv) => {
    const emp = lv.employees || {}
    const type = normalizeLeaveType(lv.leave_type)
    const isHalfDay = type === 'Half Day'

    const fromDayOfWeek = formatDayOfWeek(lv.from_date)
    const toDayOfWeek = formatDayOfWeek(lv.to_date || lv.from_date)

    const fromDay = fromDayOfWeek ? `${fromDayOfWeek} • ${isHalfDay ? 'Afternoon' : 'Full Day'}` : 'Full Day'
    const toDay = toDayOfWeek ? `${toDayOfWeek} • ${isHalfDay ? 'Afternoon' : 'Full Day'}` : 'Full Day'

    // Compute working days duration
    let duration = '1 Working Day'
    if (isHalfDay) {
      duration = '0.5 Working Day'
    } else if (lv.from_date && lv.to_date) {
      try {
        const d1 = new Date(lv.from_date)
        const d2 = new Date(lv.to_date)
        const diffTime = Math.abs(d2.getTime() - d1.getTime())
        const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24)) + 1
        duration = `${diffDays} Working Day${diffDays > 1 ? 's' : ''}`
      } catch {
        duration = '1 Working Day'
      }
    }

    let status: 'Pending' | 'Approved' | 'Rejected' | 'Cancelled' = 'Pending'
    const rawStatus = (lv.status || 'pending').toLowerCase()
    if (rawStatus === 'approved') status = 'Approved'
    else if (rawStatus === 'rejected') status = 'Rejected'
    else if (rawStatus === 'cancelled') status = 'Cancelled'

    const defaultAvatar = `https://ui-avatars.com/api/?name=${encodeURIComponent(
      emp.name || 'User'
    )}&background=f1f5f9&color=475569&bold=true`

    return {
      id: lv.id,
      leaveDbId: lv.id,
      requestId: lv.request_id || undefined,
      request_id: lv.request_id || undefined,
      employeeId: emp.employee_id || '—',
      employeeName: emp.name || 'Unnamed Employee',
      role: emp.designation || 'Field Officer',
      shift: 'Shift A',
      avatar: emp.profile_photo_url || defaultAvatar,
      fromDate: formatDate(lv.from_date),
      fromDay,
      toDate: formatDate(lv.to_date || lv.from_date),
      toDay,
      type,
      reason: lv.reason || 'No reason specified',
      submittedDate: formatDate(lv.created_at),
      submittedTime: formatTime(lv.created_at),
      duration,
      status,
      rawStatus,
      approvedBy: lv.approved_by,
      approvedAt: lv.approved_at,
      managerComment: lv.manager_comment,
      leaveDays: lv.leave_days || 0,
      paidLeaveDays: lv.paid_leave_days || 0,
      lopDays: lv.lop_days || 0,
    }
  })
}

/**
 * Fetches latest admin user and employee profile using the authenticated token
 */
export async function getAdminProfile(
  token: string,
  employeeIdOrDbId?: string
): Promise<SkyTrackEmployee | null> {
  const supabaseUrl = SUPABASE_BASE_URL

  let authUser: any = null
  let tokenEmail: string | null = null
  let tokenSub: string | null = null

  // Extract from JWT token
  try {
    const parts = token.split('.')
    if (parts.length === 3) {
      const base64Url = parts[1]
      const base64 = base64Url.replace(/-/g, '+').replace(/_/g, '/')
      const jsonPayload = decodeURIComponent(
        atob(base64)
          .split('')
          .map((c) => '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2))
          .join('')
      )
      const payload = JSON.parse(jsonPayload)
      tokenEmail = payload.email || null
      tokenSub = payload.sub || null
    }
  } catch {
    // Ignore token parse error
  }

  // Fetch /auth/v1/user
  try {
    const authRes = await fetch(`${supabaseUrl}/auth/v1/user`, {
      method: 'GET',
      headers: {
        apikey: SUPABASE_ANON_KEY,
        Authorization: `Bearer ${token}`,
      },
    })
    if (authRes.ok) {
      authUser = await authRes.json()
    }
  } catch {
    // Ignore auth fetch error
  }

  const effectiveEmail = authUser?.email || tokenEmail || ''
  const effectiveSub = authUser?.id || tokenSub || ''

  // Build filter query for employees table safely avoiding casting non-UUIDs to UUID
  const filters: string[] = []
  if (employeeIdOrDbId) {
    if (isUuid(employeeIdOrDbId)) {
      filters.push(`id.eq.${employeeIdOrDbId}`)
    }
    filters.push(`employee_id.eq.${employeeIdOrDbId}`)
  }
  if (effectiveSub) {
    if (isUuid(effectiveSub)) {
      filters.push(`id.eq.${effectiveSub}`)
    }
    filters.push(`employee_id.eq.${effectiveSub}`)
  }
  if (effectiveEmail) {
    filters.push(`email.eq.${effectiveEmail}`)
  }

  let empRecord: SkyTrackEmployee | null = null
  if (filters.length > 0) {
    try {
      const data = await fetchSupabaseRest<SkyTrackEmployee[]>(
        `employees?or=(${filters.join(',')})&limit=1`,
        token
      )
      empRecord = data?.[0] || null
    } catch (err) {
      console.warn('Could not fetch employee record:', err)
    }
  }
  
  let deptName = empRecord?.department || 'Department Not Set'
  if (empRecord?.department_id) {
    try {
      const depts = await fetchSupabaseRest<any[]>(`departments?id=eq.${empRecord.department_id}&select=department_name`, token)
      if (depts && depts.length > 0) {
        deptName = depts[0].department_name
      }
    } catch (err) {
      console.warn('Could not fetch department name:', err)
    }
  }

  let managerName: string | null = null
  if (empRecord?.reporting_manager_id) {
    try {
      managerName = await resolveReportingManagerNameFromOrg(token, empRecord.reporting_manager_id)
    } catch (err) {
      console.warn('Could not resolve reporting manager name in getAdminProfile:', err)
    }
  }

  return {
    ...(empRecord || {}),
    id: empRecord?.id || effectiveSub || '',
    employee_id: empRecord?.employee_id || empRecord?.id || '—',
    name: empRecord?.name || authUser?.user_metadata?.name || 'Administrator',
    email: empRecord?.email || effectiveEmail || '',
    role: empRecord?.designation || empRecord?.role || 'System Administrator',
    designation: empRecord?.designation || empRecord?.role || 'System Administrator',
    department: deptName,
    profile_photo_url: empRecord?.profile_photo_url || undefined,
    reporting_manager_id: empRecord?.reporting_manager_id || null,
    reportingManagerId: empRecord?.reporting_manager_id || null,
    reporting_manager_name: managerName || empRecord?.reporting_manager_name || null,
    managerName: managerName || empRecord?.managerName || null,
    manager_name: managerName || empRecord?.manager_name || null,
    reportingManager: managerName || empRecord?.reportingManager || null
  }
}

/**
 * Updates administrator password using Supabase Auth
 */
export async function updateAdminPassword(
  token: string,
  newPassword: string
): Promise<void> {
  const supabaseUrl = SUPABASE_BASE_URL
  const response = await fetch(`${supabaseUrl}/auth/v1/user`, {
    method: 'PUT',
    headers: {
      apikey: SUPABASE_ANON_KEY,
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ password: newPassword }),
  })

  if (!response.ok) {
    let errMsg = 'Failed to update password.'
    try {
      const errData = await response.json()
      errMsg = errData?.message || errData?.msg || errData?.error_description || errMsg
    } catch {
      // ignore
    }
    throw new Error(errMsg)
  }
}

export interface UpdateEmployeePayload {
  name?: string
  email?: string
  phone?: string
  designation?: string
  department?: string
  department_id?: string | null
  status?: string
  profile_photo_url?: string
  /** 'YYYY-MM-DD'; null clears it */
  joining_date?: string | null
}

/**
 * Updates an employee's details in the Supabase employees table
 */
export async function updateEmployeeDetails(
  token: string,
  employeeDbId: string,
  updates: UpdateEmployeePayload
): Promise<SkyTrackEmployee> {
  // Employees are read-only for signed-in users; changes go through the Edge Function (admin only)
  const res = await fetchSkyTrackApi<{ success: boolean; employee: SkyTrackEmployee }>(token, {
    action: 'admin_update_employee_details',
    employeeId: employeeDbId,
    updates,
  })
  return res.employee
}




export interface CreateEmployeeResponse {
  success: boolean
  message?: string
  employee?: {
    id: string
    employee_id: string
    name: string
    email: string
    role?: string
    status?: string
    [key: string]: any
  }
  [key: string]: any
}

export async function createEmployee(
  token: string,
  payload: {
    name: string
    email: string
    password?: string
  }
): Promise<CreateEmployeeResponse> {
  return fetchSkyTrackApi(token, {
    action: 'create_employee',
    ...payload,
  })
}

export async function updateEmployeeRole(
  token: string,
  employeeId: string,
  role: 'employee' | 'admin'
): Promise<{ success: boolean; message: string }> {
  return fetchSkyTrackApi(token, {
    action: 'update_employee_role',
    employeeId,
    role,
  })
}

export async function updateEmployeeId(
  token: string,
  targetId: string,
  newEmployeeId: string
): Promise<{ success: boolean; message: string; employee?: any }> {
  return fetchSkyTrackApi(token, {
    action: 'update_employee_id',
    targetId,
    newEmployeeId,
  })
}

export async function deleteEmployee(
  token: string,
  targetEmployeeId: string,
  password: string
): Promise<{ success: boolean; message: string }> {
  return fetchSkyTrackApi(token, {
    action: 'delete_employee',
    targetEmployeeId,
    password,
  })
}

export async function superAdminChangeEmployeePassword(
  token: string,
  targetEmployeeId: string,
  newPassword: string,
  adminPassword: string
): Promise<{ success: boolean; message: string }> {
  return fetchSkyTrackApi(token, {
    action: 'super_admin_change_employee_password',
    targetEmployeeId,
    newPassword,
    adminPassword,
  })
}

// --- LEAVE MANAGEMENT API INTEGRATION ---

export interface SkyTrackLeave {
  id: string
  requestId: string
  employeeId: string
  fromDate: string
  toDate: string
  leaveType: 'casual' | 'sick' | string
  reason?: string | null

  leaveDays: number
  paidLeaveDays: number
  lopDays: number

  status: string
  approvedBy?: string | null
  approvedAt?: string | null
  managerComment?: string | null
  createdAt: string
  updatedAt: string
}

export interface SkyTrackLeaveBalance {
  allocated: number
  adjusted: number
  used: number
  balance: number
}

export interface SkyTrackEmployeeLeaveBalance {
  casual: SkyTrackLeaveBalance
  sick: SkyTrackLeaveBalance
}

async function fetchSkyTrackApi<T = any>(token: string, payload: any): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    apikey: SUPABASE_ANON_KEY,
    Authorization: `Bearer ${token}`,
  }

  const directEdgeUrl = `${SUPABASE_BASE_URL}/functions/v1/skytrack-api`
  const endpointsToTry = [
    SKYTRACK_API_URL,
    SKYTRACK_API_URL !== directEdgeUrl ? directEdgeUrl : '/api/skytrack',
  ].filter(Boolean)

  let lastError: any = null

  for (const url of endpointsToTry) {
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
      })

      let data: any
      try {
        data = await response.json()
      } catch (err) {
        continue
      }

      if (!response.ok || data.success === false) {
        const errorMsg = data?.message || data?.error || 'SkyTrack API request failed.'
        if (
          response.status === 401 ||
          response.status === 403 ||
          data?.error === 'invalid_session' ||
          data?.error === 'unauthorized' ||
          isSessionExpiredError(errorMsg)
        ) {
          notifySessionExpired(errorMsg)
          throw new Error('Your session is invalid or expired.')
        }
        throw new Error(errorMsg)
      }

      return data as T
    } catch (err: any) {
      if (isSessionExpiredError(err)) {
        notifySessionExpired(err?.message)
        throw err
      }
      lastError = err
    }
  }

  if (isSessionExpiredError(lastError)) {
    notifySessionExpired(lastError?.message)
  }
  throw lastError || new Error('SkyTrack API request failed.')
}

export async function submitLeave(
  token: string,
  fromDate: string,
  toDate: string,
  leaveType: 'casual' | 'sick' | string,
  reason?: string
): Promise<{ success: boolean; leave: SkyTrackLeave }> {
  return fetchSkyTrackApi(token, {
    action: 'leave_submit',
    fromDate,
    toDate,
    leaveType,
    reason,
  })
}

export async function getLeaveHistory(
  token: string
): Promise<{ success: boolean; data: SkyTrackLeave[] }> {
  return fetchSkyTrackApi(token, {
    action: 'leave_history',
  })
}

/** One change to an employee's leave balance; days is + when leave was added, - when it was used */
export interface LeaveBalanceHistoryItem {
  id: string
  kind: 'credit' | 'used' | 'returned' | 'adjustment'
  title: string
  description: string | null
  leaveType: 'casual' | 'sick'
  days: number
  reference: string | null
  date: string
}

export async function getLeaveBalance(
  token: string,
  employeeId?: string
): Promise<{ success: boolean; balance: SkyTrackEmployeeLeaveBalance; history?: LeaveBalanceHistoryItem[] }> {
  return fetchSkyTrackApi(token, {
    action: 'leave_balance',
    employeeId,
  })
}

export async function approveLeave(
  token: string,
  requestId: string,
  managerComment?: string
): Promise<{ success: boolean; leave?: SkyTrackLeave }> {
  return fetchSkyTrackApi(token, {
    action: 'approve_leave',
    requestId,
    managerComment,
  })
}

export async function rejectLeave(
  token: string,
  requestId: string,
  managerComment?: string
): Promise<{ success: boolean; leave?: SkyTrackLeave }> {
  return fetchSkyTrackApi(token, {
    action: 'reject_leave',
    requestId,
    managerComment,
  })
}

export async function cancelLeave(
  token: string,
  requestId: string,
  managerComment?: string
): Promise<{ success: boolean; leave?: SkyTrackLeave; message?: string }> {
  return fetchSkyTrackApi(token, {
    action: 'cancel_leave',
    requestId,
    managerComment,
  })
}

export async function adjustLeaveBalance(
  token: string,
  employeeId: string,
  leaveType: 'casual' | 'sick' | string,
  days: number,
  reason: string
): Promise<{ success: boolean }> {
  return fetchSkyTrackApi(token, {
    action: 'leave_balance_adjustment',
    employeeId,
    leaveType,
    days,
    reason,
  })
}

export async function searchGlobal(
  token: string,
  query: string
): Promise<{ success: boolean; results: any[] }> {
  return fetchSkyTrackApi(token, {
    action: 'search',
    query,
  })
}

export interface AttendancePunchEvent {
  id: string
  attendanceId: string
  type: 'check_in' | 'check_out'
  employeeId: string
  employeeDbId?: string
  employeeName: string
  avatar: string | null
  designation: string
  department?: string
  timestamp: string
  checkInTime?: string | null
  checkOutTime?: string | null
  timeFormatted: string | null
  date: string
  status: string
  badge: string
  badgeColor?: string
  workedMinutes?: number
  workedDuration?: string
}

export function formatWorkedDuration(
  checkIn?: string | null,
  checkOut?: string | null,
  storedMinutes?: number | null,
  breakMinutes?: number | null
): string {
  let netMinutes = storedMinutes != null && storedMinutes > 0 ? storedMinutes : 0

  if (netMinutes <= 0 && checkIn && checkOut) {
    try {
      const start = new Date(checkIn).getTime()
      const end = new Date(checkOut).getTime()
      const diffMs = Math.max(0, end - start)
      const totalSec = Math.floor(diffMs / 1000)
      const breakSec = (breakMinutes ?? 0) * 60
      const netSec = Math.max(0, totalSec - breakSec)

      if (netSec < 60) {
        return netSec > 0 ? `${netSec}s` : '1m'
      }
      netMinutes = Math.round(netSec / 60)
    } catch {
      netMinutes = 0
    }
  }

  if (netMinutes <= 0) {
    return '1m'
  }

  const hours = Math.floor(netMinutes / 60)
  const mins = netMinutes % 60

  if (hours > 0) {
    return `${hours}h ${String(mins).padStart(2, '0')}m`
  }
  return `${mins}m`
}

export async function getAttendancePunchFeed(
  token: string,
  limit: number = 50
): Promise<AttendancePunchEvent[]> {
  // 1. Try backend Edge Function
  try {
    const res = await fetchSkyTrackApi<{ success: boolean; events: AttendancePunchEvent[] }>(token, {
      action: 'attendance_feed',
      limit,
    })
    if (res && res.success && Array.isArray(res.events)) {
      return res.events
    }
  } catch (err) {
    console.warn('Backend attendance_feed fallback to Supabase REST:', err)
  }

  // 2. Direct Supabase REST fallback
  try {
    const rawData = await fetchSupabaseRest<any[]>(
      `attendance?select=id,employee_id,attendance_date,check_in,check_out,status,worked_minutes,employees:employees(id,name,employee_id,profile_photo_url,designation)&not.check_in.is.null&order=check_in.desc&limit=${limit}`,
      token
    )

    const events: AttendancePunchEvent[] = []
    for (const row of rawData || []) {
      const emp = row.employees || {}
      const employeeName = emp.name || 'Employee'
      const employeeCode = emp.employee_id || '—'
      const avatar = emp.profile_photo_url || null
      const designation = emp.designation || 'Field Staff'

      if (row.check_in) {
        const isLate = (row.status || '').toLowerCase() === 'late'
        events.push({
          id: `cin-${row.id}`,
          attendanceId: row.id,
          type: 'check_in',
          employeeId: employeeCode,
          employeeDbId: row.employee_id,
          employeeName,
          avatar,
          designation,
          timestamp: row.check_in,
          checkInTime: row.check_in,
          checkOutTime: row.check_out,
          timeFormatted: formatTime(row.check_in),
          date: row.attendance_date,
          status: isLate ? 'Late' : 'On Time',
          badge: isLate ? 'Late Check-in' : 'Checked In',
          badgeColor: isLate ? 'amber' : 'emerald',
        })
      }

      if (row.check_out) {
        const durationText = formatWorkedDuration(
          row.check_in,
          row.check_out,
          row.worked_minutes,
          row.break_minutes
        )
        const workedMins = row.worked_minutes || 0
        events.push({
          id: `cout-${row.id}`,
          attendanceId: row.id,
          type: 'check_out',
          employeeId: employeeCode,
          employeeDbId: row.employee_id,
          employeeName,
          avatar,
          designation,
          timestamp: row.check_out,
          checkInTime: row.check_in,
          checkOutTime: row.check_out,
          timeFormatted: formatTime(row.check_out),
          date: row.attendance_date,
          workedMinutes: workedMins,
          workedDuration: durationText,
          status: 'Shift Completed',
          badge: 'Checked Out',
          badgeColor: 'blue',
        })
      }
    }

    events.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
    return events
  } catch (err) {
    console.error('Failed to query attendance feed via REST fallback:', err)
    return []
  }
}

export async function fetchPublicHolidaysApi(token: string): Promise<{ success: boolean; holidays: any[] }> {
  return fetchSkyTrackApi(token, {
    action: 'public_holidays',
  })
}

export async function seedPublicHolidays(token: string): Promise<{ success: boolean; message: string; holidays?: any[] }> {
  return fetchSkyTrackApi(token, {
    action: 'seed_public_holidays',
  })
}

export async function deletePublicHoliday(
  token: string,
  holiday: { id?: string; date?: string; code?: string; name?: string }
): Promise<{ success: boolean; message: string }> {
  return fetchSkyTrackApi(token, {
    action: 'delete_public_holiday',
    ...holiday,
  })
}

export async function savePublicHoliday(
  token: string,
  holiday: {
    id?: string
    name: string
    date: string
    type?: 'gazetted' | 'restricted'
    notes?: string
    branches?: string[]
  }
): Promise<{ success: boolean; message: string; holiday?: any }> {
  return fetchSkyTrackApi(token, {
    action: 'save_public_holiday',
    ...holiday,
  })
}

/**
 * Converts a date string ('YYYY-MM-DD') and a time typed in the viewer's local timezone ('HH:mm')
 * to a UTC ISO-8601 timestamp
 */
export function timeToIso(dateStr: string, timeStr: string): string {
  if (!dateStr || !timeStr) return ''
  const trimmedTime = timeStr.trim()
  const formattedTime = trimmedTime.length === 5 ? `${trimmedTime}:00` : trimmedTime
  const local = new Date(`${dateStr}T${formattedTime}`)
  return isNaN(local.getTime()) ? '' : local.toISOString()
}

/**
 * Converts an ISO timestamp to 'HH:mm' in the viewer's local timezone for <input type="time">
 */
export function isoToTimeInput(isoStr?: string | null): string {
  if (!isoStr) return ''
  const d = new Date(isoStr)
  if (isNaN(d.getTime())) return ''
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

/**
 * Returns the current local time formatted as 'HH:mm' for <input type="time">
 */
export function getCurrentTimeInput(): string {
  const d = new Date()
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

/**
 * Undoes an employee's check out, clearing check_out and restoring active session status
 */
export async function adminUndoCheckOut(
  token: string,
  params: {
    employeeDbId: string
    date: string // 'YYYY-MM-DD'
    attendanceDbId?: string | null
  }
): Promise<{ success: boolean; message?: string }> {
  // Server only: a direct database write would bypass validation and could report success without
  // changing anything. fetchSkyTrackApi throws with the server's message on failure.
  return fetchSkyTrackApi(token, {
    action: 'admin_undo_checkout',
    employeeId: params.employeeDbId,
    date: params.date,
  })
}

/**
 * Corrects one employee's break time for one day: either sets a new total (breakMinutes) or adds/
 * removes minutes (adjustMinutes, + or -). Any break still running is closed, so someone who forgot
 * to select "Resume work" is no longer stuck on break. Break rows can only be written server-side.
 *
 * Deliberately NOT sent through fetchSkyTrackApi: that helper signs the admin out on some error
 * replies, and a server without this action must produce an error message, not a logout.
 */
export async function adminSetBreak(
  token: string,
  params: { employeeDbId: string; date: string; breakMinutes?: number; adjustMinutes?: number }
): Promise<{ success: boolean; message?: string; previousBreakMinutes?: number; breakMinutes?: number; closedOpenBreak?: boolean }> {
  const payload = {
    action: 'admin_set_break',
    employeeId: params.employeeDbId,
    date: params.date,
    ...(params.adjustMinutes !== undefined ? { adjustMinutes: params.adjustMinutes } : { breakMinutes: params.breakMinutes }),
  }
  const directEdgeUrl = `${SUPABASE_BASE_URL}/functions/v1/skytrack-api`
  const urls = [...new Set([SKYTRACK_API_URL, directEdgeUrl].filter(Boolean))]
  let lastError = 'Could not reach the SkyTrack server.'
  for (const url of urls) {
    let data: any
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${token}` },
        body: JSON.stringify(payload),
      })
      data = await res.json()
    } catch {
      continue
    }
    if (data?.success) return data
    if (data?.error === 'unsupported_action' || /unsupported action|unknown action/i.test(String(data?.message ?? ''))) {
      throw new Error('Break correction is not available on the server yet. Ask your developer to deploy the latest SkyTrack server update.')
    }
    lastError = data?.message || data?.error || lastError
    break
  }
  throw new Error(lastError)
}

/**
 * Manually sets or updates an employee's Check In and/or Check Out time
 */
export async function adminSetAttendance(
  token: string,
  params: {
    employeeDbId: string
    date: string // 'YYYY-MM-DD'
    checkIn?: string | null // ISO timestamp or null
    checkOut?: string | null // ISO timestamp or null
    attendanceDbId?: string | null
  }
): Promise<{ success: boolean; message?: string }> {
  // Server only: lateness, worked minutes and validation happen there, and a direct database write
  // could report success without changing anything. fetchSkyTrackApi throws with the server's message.
  return fetchSkyTrackApi(token, {
    action: 'admin_manual_attendance',
    employeeId: params.employeeDbId,
    date: params.date,
    checkIn: params.checkIn,
    checkOut: params.checkOut,
  })
}

// =============================================================
// EMPLOYEE WORKSPACE API METHODS
// =============================================================

export interface EmployeeTodayAttendance {
  date: string
  checkIn: string | null
  checkOut: string | null
  breakStartedAt: string | null
  totalBreakSeconds: number
  status: string | null
  hours: string | null
}

export interface EmployeeMonthlySummary {
  month: string
  workingDays: number
  presentDays: number
  presentPercent: number
  completed_attendance_days?: number
  absentDays: number
  incompleteDays?: number
  leaveDays: number
  public_holiday_days?: number
  sunday_days?: number
  totalHours: string
  averageHours: string
  totalWorkedMinutes?: number
}

export interface EmployeeMonthlyAttendanceRecord {
  date: string
  attendanceDate?: string
  name?: string
  employeeId?: string
  login: string | null
  logout: string | null
  check_in?: string | null
  check_out?: string | null
  hours: string
  breakFormatted: string
  status: string
  workedMinutes?: number
  breakMinutes?: number
}

export interface PublicHolidayItem {
  id: string
  name: string
  date: string
  type: 'gazetted' | 'restricted' | string
}

export async function getEmployeeTodayAttendance(token: string): Promise<{
  success: boolean
  attendance: EmployeeTodayAttendance | null
  message?: string
}> {
  return fetchSkyTrackApi(token, {
    action: 'attendance_today',
  })
}

export async function startWork(token: string): Promise<{
  success: boolean
  message?: string
  attendance?: any
}> {
  return fetchSkyTrackApi(token, {
    action: 'start_work',
  })
}

export async function endWork(token: string): Promise<{
  success: boolean
  message?: string
  attendance?: any
}> {
  return fetchSkyTrackApi(token, {
    action: 'end_work',
  })
}

export async function startBreak(token: string): Promise<{
  success: boolean
  message?: string
  attendance?: any
}> {
  return fetchSkyTrackApi(token, {
    action: 'start_break',
  })
}

export async function resumeWork(token: string): Promise<{
  success: boolean
  message?: string
  attendance?: any
}> {
  return fetchSkyTrackApi(token, {
    action: 'resume_work',
  })
}

/** An admin named in payroll history (who changed a setting or salary) */
export interface AdminRef {
  id: string
  employeeId: string | null
  name: string | null
}

/** How a late check-in affects pay. Option 1 = groups of late marks, option 2 = every late minute. */
export type LatePenaltyMode = 'marks' | 'per_minute'
/** A late minute is worth a share of the day's pay ('pro_rata') or a set amount ('fixed'). */
export type LatePerMinuteBasis = 'pro_rata' | 'fixed'

export interface PayrollPolicy {
  weekOffDays: number[]
  weekOffDayNames: string[]
  lateGraceMinutes: number
  lateMarksPerUnit: number
  lateLopDaysPerUnit: number
  latePenaltyMode: LatePenaltyMode
  latePerMinuteBasis: LatePerMinuteBasis
  /** Rupees per late minute when latePerMinuteBasis is 'fixed' */
  latePerMinuteAmount: number
  /** Largest number of late minutes charged on one day; 0 = no cap */
  latePerMinuteMaxMinutesPerDay: number
  officeTimezone: string
  /** Only used for the "break exceeded" reminder; null on history entries saved before it existed */
  maxBreakMinutes: number | null
  updatedAt: string | null
  updatedBy: AdminRef | null
}

export interface PayrollPolicyHistoryEntry extends Omit<PayrollPolicy, 'updatedBy'> {
  id: string
  changedAt: string
  changedBy: AdminRef | null
}

export interface PayrollPolicyInput {
  weekOffDays: number[]
  lateGraceMinutes: number
  lateMarksPerUnit: number
  lateLopDaysPerUnit: number
  latePenaltyMode: LatePenaltyMode
  latePerMinuteBasis: LatePerMinuteBasis
  latePerMinuteAmount: number
  latePerMinuteMaxMinutesPerDay: number
  officeTimezone: string
  maxBreakMinutes: number
}

export async function getPayrollPolicy(token: string): Promise<{
  success: boolean
  policy: PayrollPolicy
  history: PayrollPolicyHistoryEntry[]
}> {
  return fetchSkyTrackApi(token, {
    action: 'admin_payroll_policy',
  })
}

export async function savePayrollPolicy(token: string, policy: PayrollPolicyInput): Promise<{
  success: boolean
  message?: string
  policy: PayrollPolicy
}> {
  return fetchSkyTrackApi(token, {
    action: 'admin_save_payroll_policy',
    ...policy,
  })
}

/** In-app notification (docs/NOTIFICATIONS.md). Admin notifications are shown in the web bell panel. */
export interface AppNotification {
  id: string
  type: string
  title: string
  body: string
  data: { tab?: string; screen?: string; [key: string]: unknown }
  createdAt: string
  readAt: string | null
}

export async function getNotifications(
  token: string,
  options: { audience?: 'employee' | 'admin'; limit?: number; before?: string; excludeTypes?: string[] } = {},
): Promise<{ success: boolean; notifications: AppNotification[]; unreadCount: number; hasMore: boolean }> {
  return fetchSkyTrackApi(token, {
    action: 'notifications_list',
    ...options,
  })
}

export async function markNotificationsRead(
  token: string,
  options: { audience?: 'employee' | 'admin'; ids?: string[]; all?: boolean },
): Promise<{ success: boolean; updated: number }> {
  return fetchSkyTrackApi(token, {
    action: 'notifications_mark_read',
    ...options,
  })
}

export interface SalaryDay {
  date: string
  type: 'absent' | 'lop_leave' | 'late'
  days: number
  amount: number
  /** Late days only: the minutes charged (per-minute option) or the minutes recorded (marks option) */
  minutes?: number | null
}

/** Result of the backend's compute_payroll(). Figures are provisional until payroll is locked. */
export interface SalarySummary {
  status: 'ok' | 'no_salary' | 'not_employed' | 'no_working_days' | 'error'
  month: string | null
  asOf: string | null
  isComplete: boolean
  provisional: boolean
  monthlyGross: number | null
  workingDaysInMonth: number | null
  employedWorkingDays: number | null
  paidWorkingDays: number | null
  completedWorkingDays: number | null
  presentDays: number | null
  perDayRate: number | null
  earnedGross: number | null
  absenceDays: number | null
  absenceAmount: number | null
  lopLeaveDays: number | null
  lopLeaveAmount: number | null
  latePenaltyMode: LatePenaltyMode
  lateMarks: number | null
  lateMarksPerUnit: number | null
  lateLopDaysPerUnit: number | null
  /** Per-minute option: total late minutes charged this month */
  lateMinutes: number | null
  /** Per-minute option: how many days carried a late deduction */
  lateDaysCharged: number | null
  latePerMinuteBasis: LatePerMinuteBasis | null
  latePerMinuteAmount: number | null
  /** Per-minute option: rupees per minute actually applied (per-day rate ÷ shift minutes when pro-rata) */
  latePerMinuteRate: number | null
  latePerMinuteMaxMinutesPerDay: number | null
  lateGraceMinutes: number | null
  lateLopDays: number | null
  lateAmount: number | null
  totalLopDays: number | null
  totalDeductions: number | null
  netPay: number | null
  joiningDate: string | null
  flags: string[]
  days?: SalaryDay[]
}

export interface SalaryHistoryEntry {
  id: string
  monthlyGross: number
  effectiveFrom: string
  note: string | null
  createdAt: string
  createdBy: AdminRef | null
}

export interface PayrollMonthRow {
  employee: {
    id: string
    employeeId: string
    name: string
    designation: string | null
    status: string
    joiningDate: string | null
  }
  salary: SalarySummary
  /** Present when the month is locked and this employee has a payslip */
  payslip?: { payslipNumber: string; version: number; generatedAt: string } | null
}

export interface PayrollRunEvent {
  event: 'locked' | 'reopened'
  version: number
  reason: string | null
  payslipCount: number | null
  skipped: { employee_id: string; name: string; status: string }[]
  at: string
  by: AdminRef | null
}

export interface PayrollRunInfo {
  status: 'open' | 'locked'
  version: number
  lockedAt: string | null
  canLock: boolean
  events: PayrollRunEvent[]
}

export interface Payslip {
  payslipNumber: string
  month: string
  version: number
  generatedAt: string
  companyName: string | null
  employee: {
    id: string
    employeeId: string | null
    name: string | null
    designation: string | null
    department: string | null
  }
  salary: SalarySummary
}

export interface PayslipListItem {
  payslipNumber: string
  month: string
  version: number
  generatedAt: string
  netPay: number | null
}

export async function getMySalarySummary(token: string, month?: string): Promise<{
  success: boolean
  salary: SalarySummary
}> {
  return fetchSkyTrackApi(token, {
    action: 'salary_summary',
    ...(month ? { month } : {}),
  })
}

export async function getEmployeeSalary(token: string, employeeId: string): Promise<{
  success: boolean
  history: SalaryHistoryEntry[]
  currentMonth: SalarySummary
}> {
  return fetchSkyTrackApi(token, {
    action: 'admin_salary_get',
    employeeId,
  })
}

export async function saveEmployeeSalary(
  token: string,
  input: { employeeId: string; monthlyGross: number; effectiveFrom: string; note?: string | null }
): Promise<{ success: boolean; message?: string; history: SalaryHistoryEntry[] }> {
  return fetchSkyTrackApi(token, {
    action: 'admin_salary_save',
    ...input,
  })
}

export async function getPayrollMonth(token: string, month: string): Promise<{
  success: boolean
  month: string
  asOf: string
  run: PayrollRunInfo
  rows: PayrollMonthRow[]
}> {
  return fetchSkyTrackApi(token, {
    action: 'admin_payroll_month',
    month,
  })
}

export async function lockPayrollMonth(token: string, month: string): Promise<{
  success: boolean
  message?: string
  version: number
  payslipCount: number
  skipped: { employee_id: string; name: string; status: string }[]
}> {
  return fetchSkyTrackApi(token, { action: 'admin_payroll_lock', month })
}

export async function reopenPayrollMonth(token: string, month: string, reason: string): Promise<{
  success: boolean
  message?: string
}> {
  return fetchSkyTrackApi(token, { action: 'admin_payroll_reopen', month, reason })
}

export async function getMyPayslips(token: string): Promise<{ success: boolean; payslips: PayslipListItem[] }> {
  return fetchSkyTrackApi(token, { action: 'payslip_list' })
}

export async function getMyPayslip(token: string, month: string): Promise<{ success: boolean; payslip: Payslip }> {
  return fetchSkyTrackApi(token, { action: 'payslip_get', month })
}

export async function getEmployeePayslip(
  token: string,
  employeeId: string,
  month: string,
  version?: number
): Promise<{ success: boolean; payslip: Payslip }> {
  return fetchSkyTrackApi(token, {
    action: 'admin_payslip_get',
    employeeId,
    month,
    ...(version ? { version } : {}),
  })
}

export function formatRupees(amount?: number | null, withPaise = false): string {
  if (amount === null || amount === undefined || !Number.isFinite(amount)) return '—'
  return amount.toLocaleString('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: withPaise ? 2 : 0,
    maximumFractionDigits: withPaise ? 2 : 0,
  })
}

export async function getPublicHolidaysList(token: string): Promise<{
  success: boolean
  holidays: PublicHolidayItem[]
}> {
  return fetchSkyTrackApi(token, {
    action: 'public_holidays',
  })
}

export async function getEmployeeProfile(token: string): Promise<{
  success: boolean
  employee: {
    id?: string
    employeeId: string
    name: string
    email: string
    role: string
    designation?: string
    department?: string
    createdAt?: string
    joiningDate?: string
    profilePhotoUrl?: string | null
    avatar?: string | null
    managerName?: string | null
    manager_name?: string | null
    reportingManager?: string | null
    reporting_manager_name?: string | null
    reportingManagerId?: string | null
    reporting_manager_id?: string | null
    departmentName?: string | null
    workShiftName?: string | null
    work_shift_name?: string | null
  }
}> {
  const res = await fetchSkyTrackApi<any>(token, {
    action: 'get_profile',
  })

  if (res && res.success && res.employee) {
    const emp = res.employee
    const repId = emp.reportingManagerId || emp.reporting_manager_id
    const currentMgr = emp.managerName || emp.reporting_manager_name || emp.manager_name || emp.reportingManager

    // If manager name is missing, blank, or raw UUID, resolve using organization_data
    if ((!currentMgr || isUuid(currentMgr) || currentMgr.toLowerCase() === 'not assigned') && repId) {
      try {
        const resolvedName = await resolveReportingManagerNameFromOrg(token, repId)
        const finalName = resolvedName || (!isUuid(repId) ? repId : null)
        if (finalName) {
          emp.managerName = finalName
          emp.reporting_manager_name = finalName
          emp.manager_name = finalName
          emp.reportingManager = finalName
        }
      } catch (err) {
        console.warn('Failed to resolve manager name in getEmployeeProfile:', err)
      }
    }
  }

  return res
}

