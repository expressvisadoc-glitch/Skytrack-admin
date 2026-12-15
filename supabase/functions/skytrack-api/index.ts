import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
const supabaseServiceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

// =============================================================
// SUPABASE CLIENTS
// =============================================================

const adminClient = createClient(
  supabaseUrl,
  supabaseServiceRoleKey
);

const authClient = createClient(
  supabaseUrl,
  supabaseAnonKey
);

// =============================================================
// CORS CONFIGURATION & HELPERS
// =============================================================

function isAllowedOrigin(origin: string): boolean {
  if (!origin) return false;
  try {
    const url = new URL(origin);
    const host = url.hostname.toLowerCase();

    // 1. Localhost development
    if (host === "localhost" || host === "127.0.0.1") {
      return true;
    }

    // 2. Cloudflare Pages & Workers (*.pages.dev, *.workers.dev)
    if (host.endsWith(".pages.dev") || host.endsWith(".workers.dev")) {
      return true;
    }

    // 3. Organization domains & subdomains
    if (
      host.includes("skytrack") ||
      host.includes("skypass") ||
      host.includes("expressvisa")
    ) {
      return true;
    }

    // 4. Custom origins via environment variable
    const envAllowed = Deno.env.get("ALLOWED_ORIGINS");
    if (envAllowed) {
      const list = envAllowed.split(",").map((s) => s.trim().toLowerCase());
      if (list.includes(origin.toLowerCase()) || list.includes(host)) {
        return true;
      }
    }

    return false;
  } catch {
    return false;
  }
}

function getCorsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get("origin") || req.headers.get("Origin") || "";
  const allowed = isAllowedOrigin(origin);
  const originHeader = allowed ? origin : (origin || "http://localhost:5173");

  return {
    "Access-Control-Allow-Origin": originHeader,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info, accept",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin",
  };
}

// =============================================================
// MAIN SERVER
// =============================================================

Deno.serve(async (req) => {
  const corsHeaders = getCorsHeaders(req);

  // 1. Handle CORS preflight before method validation or request body parsing
  if (req.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: corsHeaders,
    });
  }

  // 2. Delegate to request handler
  try {
    const response = await handleRequest(req);

    // 3. Ensure CORS headers are attached to all normal and error responses
    for (const [key, value] of Object.entries(corsHeaders)) {
      response.headers.set(key, value);
    }

    return response;
  } catch (err) {
    console.error("Unhandled Edge Function error:", err);
    return new Response(
      JSON.stringify({
        success: false,
        error: "server_error",
        message: err instanceof Error ? err.message : "Internal server error"
      }),
      {
        status: 500,
        headers: {
          ...corsHeaders,
          "Content-Type": "application/json"
        }
      }
    );
  }
});

// =============================================================
// ORGANIZATION RESOLVERS (MANAGER, DEPARTMENT, WORK SHIFT)
// =============================================================

async function resolveReportingManagerName(reportingManagerId: string | null | undefined): Promise<string | null> {
  if (!reportingManagerId) return null;
  try {
    const trimmed = String(reportingManagerId).trim();
    if (
      !trimmed ||
      trimmed.toLowerCase() === "null" ||
      trimmed.toLowerCase() === "undefined" ||
      trimmed.toLowerCase() === "not assigned" ||
      trimmed.toLowerCase() === "not_assigned"
    ) {
      return null;
    }
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(trimmed);
    let q = adminClient.from("employees").select("name, employee_id");
    if (isUuid) {
      q = q.eq("id", trimmed);
    } else {
      q = q.ilike("employee_id", trimmed);
    }
    const { data: mgr, error } = await q.maybeSingle();
    if (!error && mgr?.name && String(mgr.name).trim()) {
      return String(mgr.name).trim();
    }
    // Fallback if UUID was stored as employee_id or vice versa
    const fallbackQ = isUuid 
      ? adminClient.from("employees").select("name").ilike("employee_id", trimmed)
      : adminClient.from("employees").select("name").eq("id", trimmed);
    const { data: fallbackMgr } = await fallbackQ.maybeSingle();
    if (fallbackMgr?.name && String(fallbackMgr.name).trim()) {
      return String(fallbackMgr.name).trim();
    }

    // Fallback: match auth_user_id in case auth user ID was saved
    if (isUuid) {
      const { data: authMgr } = await adminClient.from("employees").select("name").eq("auth_user_id", trimmed).maybeSingle();
      if (authMgr?.name && String(authMgr.name).trim()) {
        return String(authMgr.name).trim();
      }
    }

    // Fallback: match name directly in case manager name was saved in reporting_manager_id
    const { data: nameMgr } = await adminClient.from("employees").select("name").ilike("name", trimmed).maybeSingle();
    if (nameMgr?.name && String(nameMgr.name).trim()) {
      return String(nameMgr.name).trim();
    }

    // Fallback: If trimmed contains letters and spaces (e.g. "Dinesh Pillai" or "John Doe"), it's already a name
    if (!isUuid && /^[a-zA-Z\s\.\,\'-]+$/.test(trimmed) && trimmed.length > 2) {
      return trimmed;
    }

    // Fallback: If it's a manager code like SKY001 (not a UUID), return it so client displays the assigned code
    if (!isUuid && trimmed.length >= 2) {
      return trimmed;
    }

    return null;
  } catch (err) {
    console.warn("Failed to resolve reporting manager name:", err);
    return null;
  }
}

async function resolveDepartmentName(deptId: string | null | undefined, fallbackDept?: string | null): Promise<string | null> {
  if (fallbackDept && String(fallbackDept).trim()) return String(fallbackDept).trim();
  if (!deptId) return null;
  try {
    const trimmed = String(deptId).trim();
    if (!trimmed) return null;
    const { data, error } = await adminClient.from("departments").select("department_name").eq("id", trimmed).maybeSingle();
    if (!error && data?.department_name) return String(data.department_name).trim();
    return null;
  } catch (err) {
    return null;
  }
}

async function resolveWorkShiftName(shiftId: string | null | undefined): Promise<string | null> {
  if (!shiftId) return null;
  try {
    const trimmed = String(shiftId).trim();
    if (!trimmed) return null;
    const { data, error } = await adminClient.from("work_shifts").select("shift_name, start_time, end_time").eq("id", trimmed).maybeSingle();
    if (!error && data?.shift_name) {
      const name = String(data.shift_name).trim();
      if (data.start_time && data.end_time) {
        return `${name} (${String(data.start_time).slice(0, 5)} - ${String(data.end_time).slice(0, 5)})`;
      }
      return name;
    }
    return null;
  } catch (err) {
    return null;
  }
}

async function handleRequest(req: Request): Promise<Response> {
  try {
    if (req.method !== "POST") {
      return json(
        {
          success: false,
          error: "method_not_allowed",
          message: "Only POST requests are allowed."
        },
        405
      );
    }

    const body = await req.json();
    const action = String(body.action ?? body.a ?? "").trim().toLowerCase();

    // =========================================================
    // LOGIN & PUBLIC ACCESS
    // =========================================================

    if (action === "login" || (!action && (body.employeeId || body.employee_id || body.b) && (body.password || body.c))) {
      return await handleLogin(body);
    }

    // Signed out: "Forgot password" asks the administrators for a new password
    if (action === "password_reset_request") {
      return await handlePasswordResetRequest(body);
    }

    if (action === "public_holidays") {
      return await handlePublicHolidays();
    }

    // Called by pg_cron (public.notifications_request_dispatch) with the shared dispatch secret
    if (action === "notifications_dispatch") {
      return await handleNotificationsDispatch(req);
    }

    // =========================================================
    // AUTHENTICATION
    // =========================================================

    const authHeader = req.headers.get("Authorization");

    if (
      !authHeader ||
      !authHeader.startsWith("Bearer ")
    ) {
      return json(
        {
          success: false,
          error: "unauthorized",
          message: "Authorization token is required."
        },
        401
      );
    }

    const accessToken =
      authHeader.replace("Bearer ", "").trim();

    const {
      data: { user },
      error: userError
    } = await authClient.auth.getUser(accessToken);

    if (userError || !user) {
      return json(
        {
          success: false,
          error: "invalid_session",
          message: "Your session is invalid or expired."
        },
        401
      );
    }

    // =========================================================
    // FIND EMPLOYEE
    // =========================================================

    const {
      data: employeeData,
      error: employeeError
    } = await adminClient
      .from("employees")
      .select(`
        id,
        employee_id,
        name,
        email,
        role,
        status,
        auth_user_id,
        created_at,
        joining_date,
        profile_photo_url,
        reporting_manager_id,
        department_id,
        work_shift_id,
        department
      `)
      .eq("auth_user_id", user.id)
      .maybeSingle();

    if (employeeError) {
      console.error(
        "Employee lookup error:",
        employeeError
      );

      return json(
        {
          success: false,
          error: "database_error",
          message: "Unable to find employee account."
        },
        500
      );
    }

    let employee = employeeData;
    if (!employee && user.email) {
      const { data: empByEmail } = await adminClient
        .from("employees")
        .select(`
          id,
          employee_id,
          name,
          email,
          role,
          status,
          auth_user_id,
          created_at,
          joining_date,
          profile_photo_url,
          reporting_manager_id,
          department_id,
          work_shift_id,
          department
        `)
        .ilike("email", user.email)
        .maybeSingle();

      if (empByEmail) {
        employee = empByEmail;
        await adminClient
          .from("employees")
          .update({ auth_user_id: user.id })
          .eq("id", empByEmail.id);
      }
    }

    if (!employee) {
      return json(
        {
          success: false,
          error: "employee_not_found",
          message: "Employee account was not found."
        },
        404
      );
    }

    if (employee.status !== "active") {
      return json(
        {
          success: false,
          error: "employee_inactive",
          message: "This employee account is not active."
        },
        403
      );
    }

    // =========================================================
    // ATTENDANCE
    // =========================================================

    if (action === "attendance_today") {
      return await handleAttendanceToday(employee);
    }

    if (action === "start_work") {
      return await handleStartWork(employee, body);
    }

    if (action === "end_work") {
      return await handleEndWork(employee, body);
    }

    if (action === "undo_checkout") {
      return await handleUndoCheckout(employee);
    }

    if (action === "start_break") {
      return await handleStartBreak(employee, body);
    }

    if (action === "resume_work" || action === "end_break") {
      return await handleResumeWork(employee, body);
    }

    // =========================================================
    // NOTIFICATIONS
    // =========================================================

    if (action === "device_register") {
      return await handleDeviceRegister(employee, body);
    }

    if (action === "device_unregister") {
      return await handleDeviceUnregister(employee, body);
    }

    if (action === "notifications_list") {
      return await handleNotificationsList(employee, body);
    }

    if (action === "notifications_mark_read") {
      return await handleNotificationsMarkRead(employee, body);
    }

    if (action === "admin_payroll_lock") {
      return await handleAdminPayrollLock(employee, body);
    }

    if (action === "admin_payroll_reopen") {
      return await handleAdminPayrollReopen(employee, body);
    }

    if (action === "payslip_list" || action === "payslip_get") {
      return await handleMyPayslips(employee, action === "payslip_get" ? body : {});
    }

    if (action === "admin_payslip_get") {
      return await handleAdminPayslipGet(employee, body);
    }

    if (action === "admin_update_employee_details") {
      return await handleAdminUpdateEmployeeDetails(employee, body);
    }

    if (action === "admin_update_work_shift") {
      return await handleAdminUpdateWorkShift(employee, body);
    }

    if (action === "admin_create_work_shift") {
      return await handleAdminCreateWorkShift(employee, body);
    }

    if (action === "admin_delete_work_shift") {
      return await handleAdminDeleteWorkShift(employee, body);
    }

    if (action === "admin_create_department") {
      return await handleAdminCreateDepartment(employee, body);
    }

    if (action === "admin_update_department") {
      return await handleAdminUpdateDepartment(employee, body);
    }

    if (action === "admin_delete_department") {
      return await handleAdminDeleteDepartment(employee, body);
    }

    if (action === "salary_summary") {
      return await handleSalarySummary(employee, body);
    }

    if (action === "admin_salary_get") {
      return await handleAdminSalaryGet(employee, body);
    }

    if (action === "admin_salary_save") {
      return await handleAdminSalarySave(employee, body);
    }

    if (action === "admin_payroll_month") {
      return await handleAdminPayrollMonth(employee, body);
    }

    if (action === "admin_payroll_policy") {
      return await handleAdminPayrollPolicy(employee);
    }

    if (action === "admin_save_payroll_policy") {
      return await handleAdminSavePayrollPolicy(employee, body);
    }

    if (action === "attendance_monthly") {
      return await handleAttendanceMonthly(
        employee,
        body
      );
    }

    if (action === "attendance_feed" || action === "attendance_punches" || action === "attendance_activity") {
      return await handleAttendanceFeed(body);
    }

    if (action === "admin_undo_checkout") {
      return await handleAdminUndoCheckout(employee, body);
    }

    if (action === "admin_manual_attendance" || action === "admin_update_attendance") {
      return await handleAdminManualAttendance(employee, body);
    }

    if (action === "admin_set_break") {
      return await handleAdminSetBreak(employee, body);
    }

    // =========================================================
    // LEAVE
    // =========================================================

    if (action === "leave_history") {
      return await handleLeaveHistory(employee);
    }

    if (action === "leave_balance") {
      return await handleLeaveBalance(employee, body);
    }

    if (action === "leave_submit") {
      return await handleLeaveSubmit(
        employee,
        body
      );
    }

    if (action === "approve_leave") {
      return await handleApproveLeave(
        employee,
        body
      );
    }

    if (action === "reject_leave") {
      return await handleRejectLeave(
        employee,
        body
      );
    }

    if (action === "cancel_leave") {
      return await handleCancelLeave(
        employee,
        body
      );
    }

    if (action === "leave_balance_adjustment") {
      return await handleLeaveBalanceAdjustment(
        employee,
        body
      );
    }

    if (action === "create_employee") {
      return await handleCreateEmployee(employee, body);
    }

    if (action === "update_employee_role") {
      return await handleUpdateEmployeeRole(employee, body);
    }

    // =========================================================
    // PUBLIC HOLIDAYS
    // =========================================================

    if (action === "public_holidays") {
      return await handlePublicHolidays();
    }

    if (action === "seed_public_holidays") {
      return await handleSeedPublicHolidays(employee);
    }

    if (action === "delete_public_holiday" || action === "admin_delete_holiday") {
      return await handleDeletePublicHoliday(employee, body);
    }

    if (action === "save_public_holiday" || action === "upsert_public_holiday") {
      return await handleSavePublicHoliday(employee, body);
    }

    if (action === "organization_data") {
      return await handleOrganizationData(employee);
    }

    if (action === "update_employee_organization") {
      return await handleUpdateEmployeeOrganization(
        employee,
        body
      );
    }

    if (action === "update_employee_id") {
      return await handleUpdateEmployeeId(employee, body);
    }

    if (action === "delete_employee") {
      return await handleDeleteEmployee(employee, body, user);
    }

    if (action === "super_admin_change_employee_password") {
      return await handleSuperAdminChangeEmployeePassword(employee, body, user);
    }

    if (action === "change_own_password") {
      return await handleChangeOwnPassword(employee, body, user);
    }

    if (action === "update_profile_photo") {
      return await handleUpdateProfilePhoto(employee, body);
    }

    if (action === "get_profile") {
      return await handleGetProfile(employee);
    }

    // =========================================================
    // UNKNOWN ACTION
    // =========================================================

    return json(
      {
        success: false,
        error: "unsupported_action",
        message: `Unsupported action: ${action}`
      },
      400
    );

  } catch (error) {
    console.error(
      "Unexpected error:",
      error
    );

    return json(
      {
        success: false,
        error: "server_error",
        message:
          error instanceof Error
            ? error.message
            : "An unexpected server error occurred."
      },
      500
    );
  }
}

// =============================================================
// LOGIN
// =============================================================

async function handleLogin(body: any) {
  const employeeId =
    String(body.employeeId ?? body.employee_id ?? body.b ?? "").trim();

  const password =
    String(body.password ?? body.c ?? "");

  if (!employeeId || !password) {
    return json(
      {
        success: false,
        error: "missing_credentials",
        message:
          "Employee ID and password are required."
      },
      400
    );
  }

  // Find employee: safely check by email if it contains '@', else by employee_id then email
  let employee: any = null;
  let employeeError: any = null;

  if (employeeId.includes("@")) {
    const res = await adminClient
      .from("employees")
      .select(`
        id,
        employee_id,
        name,
        email,
        role,
        status,
        auth_user_id,
        created_at,
        joining_date,
        profile_photo_url,
        reporting_manager_id,
        department_id,
        work_shift_id,
        department
      `)
      .ilike("email", employeeId)
      .maybeSingle();
    employee = res.data;
    employeeError = res.error;
  } else {
    const res = await adminClient
      .from("employees")
      .select(`
        id,
        employee_id,
        name,
        email,
        role,
        status,
        auth_user_id,
        created_at,
        joining_date,
        profile_photo_url,
        reporting_manager_id,
        department_id,
        work_shift_id,
        department
      `)
      .ilike("employee_id", employeeId)
      .maybeSingle();
    employee = res.data;
    employeeError = res.error;

    if (!employee && !employeeError) {
      const emailRes = await adminClient
        .from("employees")
        .select(`
          id,
          employee_id,
          name,
          email,
          role,
          status,
          auth_user_id,
          created_at,
          joining_date,
          profile_photo_url,
          reporting_manager_id,
          department_id,
          work_shift_id,
          department
        `)
        .ilike("email", employeeId)
        .maybeSingle();
      employee = emailRes.data;
      employeeError = emailRes.error;
    }
  }

  if (employeeError) {
    console.error(
      "Employee lookup error:",
      employeeError
    );

    return json(
      {
        success: false,
        error: "database_error",
        message: "Unable to verify employee."
      },
      500
    );
  }

  if (!employee) {
    return json(
      {
        success: false,
        error: "invalid_credentials",
        message:
          "Invalid Employee ID or password."
      },
      401
    );
  }

  if (employee.status !== "active") {
    return json(
      {
        success: false,
        error: "employee_inactive",
        message:
          "This employee account is not active."
      },
      403
    );
  }

  let targetEmail = employee.email ? employee.email.trim().toLowerCase() : null;
  if (!targetEmail && employee.employee_id) {
    targetEmail = `${employee.employee_id.trim().toLowerCase()}@skytrack.internal`;
    try {
      await adminClient.from("employees").update({ email: targetEmail }).eq("id", employee.id);
      employee.email = targetEmail;
    } catch (e) {
      console.warn("Could not set fallback email on employee:", e);
    }
  }

  if (!targetEmail) {
    return json(
      {
        success: false,
        error: "account_not_configured",
        message:
          "Employee authentication is not configured (missing email)."
      },
      500
    );
  }

  let {
    data: authData,
    error: authError
  } =
    await authClient.auth.signInWithPassword({
      email: targetEmail,
      password
    });

  // Self-healing 1: Auto-confirm email if required by Supabase Auth project
  if (authError?.message?.toLowerCase().includes("email not confirmed")) {
    console.log("Auto-confirming email for", targetEmail);
    try {
      let uidToConfirm = employee.auth_user_id;
      if (!uidToConfirm) {
        const { data: userList } = await adminClient.auth.admin.listUsers();
        const found = userList?.users?.find(
          (u: any) => u.email?.toLowerCase() === targetEmail
        );
        if (found) {
          uidToConfirm = found.id;
        }
      }
      if (uidToConfirm) {
        await adminClient.auth.admin.updateUserById(uidToConfirm, { email_confirm: true });
        const retry = await authClient.auth.signInWithPassword({
          email: targetEmail,
          password
        });
        authData = retry.data;
        authError = retry.error;
      }
    } catch (e) {
      console.warn("Could not auto-confirm email:", e);
    }
  }

  // Self-healing 2: If auth user in auth.users has a different email, try that email
  if (authError && employee.auth_user_id) {
    try {
      const { data: authUserObj } = await adminClient.auth.admin.getUserById(employee.auth_user_id);
      const actualAuthEmail = authUserObj?.user?.email?.trim().toLowerCase();
      if (actualAuthEmail && actualAuthEmail !== targetEmail) {
        console.log("Retrying login with actual auth email:", actualAuthEmail);
        const retry = await authClient.auth.signInWithPassword({
          email: actualAuthEmail,
          password
        });
        if (retry.data?.session) {
          authData = retry.data;
          authError = null;
          await adminClient.from("employees").update({ email: actualAuthEmail }).eq("id", employee.id);
        }
      }
    } catch (e) {
      console.warn("Could not check auth user by id:", e);
    }
  }

  // Self-healing 3: Try internal fallback email if different
  if (authError && employee.employee_id) {
    const internalFallback = `${employee.employee_id.trim().toLowerCase()}@skytrack.internal`;
    if (targetEmail !== internalFallback) {
      try {
        const retry = await authClient.auth.signInWithPassword({
          email: internalFallback,
          password
        });
        if (retry.data?.session) {
          authData = retry.data;
          authError = null;
          await adminClient.from("employees").update({ email: internalFallback }).eq("id", employee.id);
        }
      } catch (e) {
        console.warn("Could not retry with internal fallback:", e);
      }
    }
  }

  if (
    authError ||
    !authData?.session ||
    !authData?.user
  ) {
    console.error(
      "Auth error for",
      employee.employee_id,
      targetEmail,
      ":",
      authError?.message || authError
    );

    return json(
      {
        success: false,
        error: "invalid_credentials",
        message:
          "Invalid Employee ID or password."
      },
      401
    );
  }

  // Self-healing 4: Sync auth_user_id if not set or mismatched
  if (
    authData.user.id !==
    employee.auth_user_id
  ) {
    console.log(
      "Syncing auth_user_id for employee",
      employee.id,
      "to",
      authData.user.id
    );

    await adminClient
      .from("employees")
      .update({ auth_user_id: authData.user.id })
      .eq("id", employee.id);
    employee.auth_user_id = authData.user.id;
  }

  const [managerName, departmentName, workShiftName] = await Promise.all([
    resolveReportingManagerName(employee.reporting_manager_id),
    resolveDepartmentName(employee.department_id, employee.department),
    resolveWorkShiftName(employee.work_shift_id)
  ]);

  return json({
    success: true,
    message: "Login successful.",

    session: {
      token:
        authData.session.access_token,
      expiresInSeconds:
        authData.session.expires_in
    },

    employee: {
      id: employee.id,
      employeeId:
        employee.employee_id,
      name:
        employee.name,
      email:
        employee.email,
      role:
        employee.role,
      createdAt:
        employee.created_at,
      joiningDate:
        employee.joining_date,
      profilePhotoUrl:
        employee.profile_photo_url || null,
      avatar:
        employee.profile_photo_url || null,
      managerName: managerName || null,
      manager_name: managerName || null,
      reportingManager: managerName || null,
      reporting_manager_name: managerName || null,
      reportingManagerId: employee.reporting_manager_id || null,
      reporting_manager_id: employee.reporting_manager_id || null,
      departmentName: departmentName || employee.department || null,
      department: departmentName || employee.department || null,
      workShiftName: workShiftName || null,
      work_shift_name: workShiftName || null
    }
  });
}

// =============================================================
// ATTENDANCE TODAY
// =============================================================

async function handleAttendanceToday(
  employee: any
) {
  const today =
    getUtcToday();

  const {
    data,
    error
  } = await adminClient
    .from("attendance")
    .select(`
      attendance_date,
      check_in,
      check_out,
      break_started_at,
      total_break_seconds,
      break_minutes,
      worked_minutes,
      status
    `)
    .eq("employee_id", employee.id)
    .eq(
      "attendance_date",
      today
    )
    .maybeSingle();

  if (error) {
    console.error(
      "attendance_today error:",
      error
    );

    return json(
      {
        success: false,
        message:
          "Unable to load today's attendance.",
        error: error.message
      },
      500
    );
  }

  if (!data) {
    return json({
      success: true,
      attendance: null
    });
  }

  const totalBreakSec = data.total_break_seconds ?? (data.break_minutes ? data.break_minutes * 60 : 0);

  return json({
    success: true,

    attendance: {
      date:
        data.attendance_date,

      checkIn:
        data.check_in,

      checkOut:
        data.check_out,

      breakStartedAt:
        data.break_started_at,

      totalBreakSeconds:
        totalBreakSec,

      status:
        data.status,

      hours:
        calculateHours(
          data.check_in,
          data.check_out,
          totalBreakSec,
          data.break_started_at
        )
    }
  });
}

// =============================================================
// UNDO CHECK-OUT (employee)
// An employee who checked out by mistake can undo it from the app, but only shortly afterwards:
// later than that, undoing would count the time spent away as work. Older check-outs stay with
// the admins ("Undo check-out" on the Attendance page).
// =============================================================

const UNDO_CHECKOUT_WINDOW_MINUTES = 15;

async function handleUndoCheckout(employee: any): Promise<Response> {
  try {
    // The latest check-out, found by time so the rule is the same around midnight
    const { data: rows, error: findError } = await adminClient
      .from("attendance").select("*")
      .eq("employee_id", employee.id)
      .not("check_out", "is", null)
      .order("check_out", { ascending: false })
      .limit(1);
    if (findError) {
      return json({ success: false, error: "database_error", message: findError.message }, 500);
    }
    const attendance = rows?.[0] ?? null;
    if (!attendance) {
      return json({ success: false, error: "nothing_to_undo", message: "There is no check-out to undo." }, 400);
    }

    const checkedOutAt = new Date(attendance.check_out).getTime();
    const minutesAgo = (Date.now() - checkedOutAt) / 60000;
    if (!Number.isFinite(minutesAgo) || minutesAgo > UNDO_CHECKOUT_WINDOW_MINUTES) {
      return json({
        success: false,
        error: "undo_window_passed",
        message: `A check-out can only be undone within ${UNDO_CHECKOUT_WINDOW_MINUTES} minutes. Ask your administrator to correct it.`
      }, 400);
    }

    const lockedDay = await lockedPayrollMonth(attendance.attendance_date);
    if (lockedDay) return payrollLockedResponse(lockedDay);

    // Only undo if nothing changed in between (a second tap or an admin edit)
    const { data: updated, error: updateError } = await adminClient
      .from("attendance")
      .update({ check_out: null, worked_minutes: null, updated_at: new Date().toISOString() })
      .eq("id", attendance.id)
      .eq("check_out", attendance.check_out)
      .select()
      .maybeSingle();
    if (updateError) {
      return json({ success: false, error: "update_failed", message: updateError.message }, 500);
    }
    if (!updated) {
      return json({ success: false, error: "nothing_to_undo", message: "This check-out has already been undone." }, 409);
    }

    const totalBreakSec = updated.total_break_seconds ?? (updated.break_minutes ? updated.break_minutes * 60 : 0);
    return json({
      success: true,
      message: "Check-out undone. You are working again.",
      attendance: {
        date: updated.attendance_date,
        employeeId: employee.employee_id,
        name: employee.name,
        login: formatTime(updated.check_in),
        logout: null,
        hours: calculateHours(updated.check_in, null, totalBreakSec, updated.break_started_at ?? null),
        status: updated.status
      }
    });
  } catch (error) {
    console.error("handleUndoCheckout error:", error);
    return json({
      success: false,
      error: "server_error",
      message: error instanceof Error ? error.message : "Failed to undo check-out."
    }, 500);
  }
}

// =============================================================
// START WORK
// =============================================================

async function handleStartWork(
  employee: any,
  body: any
) {
  // Offline taps arrive late: record them at the time the employee tapped
  const tap = readTapTime(body);
  if (tap.stale) return staleTapResponse();

  const {
    data,
    error
  } = await adminClient.rpc(
    "start_work",
    {
      p_employee_id:
        employee.id
    }
  );

  if (error) {
    console.error(
      "Start work RPC error:",
      error
    );

    return json(
      {
        success: false,
        error: "start_work_error",
        message: error.message,
        details:
          error.details ?? null,
        hint:
          error.hint ?? null,
        code:
          error.code ?? null
      },
      500
    );
  }

  let attendance =
    data?.[0] ?? null;

  if (!attendance) {
    return json(
      {
        success: false,
        error:
          "attendance_not_created",
        message:
          "Unable to create today's attendance."
      },
      500
    );
  }

  attendance = await applyTapTime("start_work", attendance, tap.time);

  const totalBreakSec = attendance.total_break_seconds ?? (attendance.break_minutes ? attendance.break_minutes * 60 : 0);

  await notifyLateCheckIn(employee.id);

  return json({
    success: true,
    message:
      "Work started successfully.",

    attendance: {
      date:
        attendance.attendance_date,

      employeeId:
        employee.employee_id,

      name:
        employee.name,

      login:
        formatTime(
          attendance.check_in
        ),

      logout:
        formatTime(
          attendance.check_out
        ),

      hours:
        calculateHours(
          attendance.check_in,
          attendance.check_out,
          totalBreakSec,
          attendance.break_started_at ?? null
        ),

      status:
        attendance.status
    }
  });
}

// =============================================================
// END WORK
// =============================================================

async function handleEndWork(
  employee: any,
  body: any
) {
  // Offline taps arrive late: record them at the time the employee tapped
  const tap = readTapTime(body);
  if (tap.stale) return staleTapResponse();

  const {
    data,
    error
  } = await adminClient.rpc(
    "end_work",
    {
      p_employee_id:
        employee.id
    }
  );

  if (error) {
    console.error(
      "End work RPC error:",
      error
    );

    return json(
      {
        success: false,
        error:
          "end_work_error",
        message:
          error.message,
        details:
          error.details ?? null,
        hint:
          error.hint ?? null,
        code:
          error.code ?? null
      },
      500
    );
  }

  let attendance =
    data?.[0] ?? null;

  if (!attendance) {
    return json(
      {
        success: false,
        error:
          "attendance_not_found",
        message:
          "No attendance record found for today."
      },
      404
    );
  }

  if (!attendance.check_out) {
    return json(
      {
        success: false,
        error:
          "attendance_not_ended",
        message:
          "Unable to end today's work."
      },
      500
    );
  }

  attendance = await applyTapTime("end_work", attendance, tap.time);

  const totalBreakSec = attendance.total_break_seconds ?? (attendance.break_minutes ? attendance.break_minutes * 60 : 0);

  return json({
    success: true,
    message:
      "Work ended successfully.",

    attendance: {
      date:
        attendance.attendance_date,

      employeeId:
        employee.employee_id,

      name:
        employee.name,

      login:
        formatTime(
          attendance.check_in
        ),

      logout:
        formatTime(
          attendance.check_out
        ),

      hours:
        calculateHours(
          attendance.check_in,
          attendance.check_out,
          totalBreakSec,
          attendance.break_started_at ?? null
        ),

      status:
        attendance.status
    }
  });
}

// =============================================================
// START BREAK
// =============================================================

async function handleStartBreak(
  employee: any,
  body: any
) {
  // Offline taps arrive late: record them at the time the employee tapped
  const tap = readTapTime(body);
  if (tap.stale) return staleTapResponse();

  const {
    data,
    error
  } = await adminClient.rpc(
    "start_break",
    {
      p_employee_id:
        employee.id
    }
  );

  if (error) {
    console.error(
      "start_break error:",
      error
    );

    return json(
      {
        success: false,
        message:
          error.message
      },
      400
    );
  }

  let attendance =
    data?.[0];

  if (!attendance) {
    return json(
      {
        success: false,
        message:
          "Unable to start break."
      },
      400
    );
  }

  attendance = await applyTapTime("start_break", attendance, tap.time);

  const totalBreakSec = attendance.total_break_seconds ?? (attendance.break_minutes ? attendance.break_minutes * 60 : 0);

  return json({
    success: true,
    message:
      "Break started.",

    attendance: {
      date:
        attendance.attendance_date,

      checkIn:
        attendance.check_in,

      checkOut:
        attendance.check_out,

      breakStartedAt:
        attendance.break_started_at,

      totalBreakSeconds:
        totalBreakSec,

      status:
        attendance.status
    }
  });
}

// =============================================================
// RESUME WORK
// =============================================================

async function handleResumeWork(
  employee: any,
  body: any
) {
  // Offline taps arrive late: record them at the time the employee tapped
  const tap = readTapTime(body);
  if (tap.stale) return staleTapResponse();

  const {
    data,
    error
  } = await adminClient.rpc(
    "resume_work",
    {
      p_employee_id:
        employee.id
    }
  );

  if (error) {
    console.error(
      "resume_work error:",
      error
    );

    return json(
      {
        success: false,
        message:
          error.message
      },
      400
    );
  }

  let attendance =
    data?.[0];

  if (!attendance) {
    return json(
      {
        success: false,
        message:
          "Unable to resume work."
      },
      400
    );
  }

  attendance = await applyTapTime("resume_work", attendance, tap.time);

  const totalBreakSec = attendance.total_break_seconds ?? (attendance.break_minutes ? attendance.break_minutes * 60 : 0);

  return json({
    success: true,
    message:
      "Work resumed.",

    attendance: {
      date:
        attendance.attendance_date,

      checkIn:
        attendance.check_in,

      checkOut:
        attendance.check_out,

      breakStartedAt:
        attendance.break_started_at,

      totalBreakSeconds:
        totalBreakSec,

      status:
        attendance.status
    }
  });
}

// =============================================================
// FORGOT PASSWORD (signed out)
// The employee enters their ID; every active admin gets a bell alert and sets a temporary password from the
// employee's profile. The reply is the same whether or not the ID exists, and one alert per employee per hour
// (dedupe key) stops repeated taps from flooding the panel.
// =============================================================

async function handlePasswordResetRequest(body: any): Promise<Response> {
  const code = String(body?.employeeId ?? body?.employee_id ?? "").trim().toUpperCase();
  if (!code || code.length > 40 || !/^[A-Z0-9_-]+$/.test(code)) {
    return json({ success: false, error: "invalid_request", message: "Enter your employee ID." }, 400);
  }
  const generic = json({
    success: true,
    message: "If this employee ID exists, your administrator has been told. They will give you a temporary password."
  });
  try {
    const { data: emp } = await adminClient
      .from("employees").select("id, employee_id, name, status").eq("employee_id", code).maybeSingle();
    if (!emp || String(emp.status ?? "").toLowerCase() !== "active") return generic;
    const hour = new Date().toISOString().slice(0, 13);
    const { error } = await adminClient.rpc("notify_admins", {
      p_type: "password_reset_request",
      p_title: "Password reset requested",
      p_body: `${emp.name ?? "An employee"} (${emp.employee_id}) asked for a new password. Set a temporary password from their profile.`,
      p_data: { tab: "employees", employee_id: emp.employee_id },
      p_dedupe: `PR:${emp.id}:${hour}`
    });
    if (error) console.error("password_reset_request notify error:", error);
  } catch (err) {
    console.error("password_reset_request failed:", err);
  }
  return generic;
}

function isAdminRole(employee: any): boolean {
  const role = String(employee?.role || "").toLowerCase();
  return role === "admin" || role === "super_admin";
}

/** A number from JSON or a numeric string; NaN for anything else */
function toFiniteNumber(value: unknown): number {
  if (typeof value === "number") return Number.isFinite(value) ? value : NaN;
  if (typeof value === "string" && /^\s*-?\d+(\.\d+)?\s*$/.test(value)) return Number(value);
  return NaN;
}

// =============================================================
// PAYROLL SETTINGS (docs/PAYROLL_PLAN.md)
// Week-off days, late grace / conversion and the office timezone live in
// public.payroll_policy. Late marks are decided by the attendance_late_mark trigger.
// =============================================================

const WEEKDAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

const LATE_PENALTY_MODES = ["marks", "per_minute"] as const;
const LATE_PER_MINUTE_BASES = ["pro_rata", "fixed"] as const;

const PAYROLL_POLICY_LIMITS = {
  lateGraceMinutes: { min: 0, max: 240 },
  lateMarksPerUnit: { min: 1, max: 31 },
  lateLopDaysPerUnit: { min: 0.01, max: 1 },
  latePerMinuteAmount: { min: 0, max: 10000 },
  latePerMinuteMaxMinutesPerDay: { min: 0, max: 1440 },
  maxBreakMinutes: { min: 5, max: 480 },
  maxWeekOffDays: 6,
  latePenaltyModes: LATE_PENALTY_MODES,
  latePerMinuteBases: LATE_PER_MINUTE_BASES
};

async function getWeekOffDays(): Promise<number[]> {
  const { data, error } = await adminClient
    .from("payroll_policy")
    .select("week_off_days")
    .eq("id", 1)
    .maybeSingle();

  if (error || !data) {
    // Keeps the previous Sunday-only behaviour if the settings row is unavailable
    console.error("payroll_policy lookup failed, using Sunday:", error);
    return [0];
  }
  return (data.week_off_days ?? []).map(Number);
}

function formatPayrollPolicy(row: any) {
  const weekOffDays = (row?.week_off_days ?? []).map(Number);
  return {
    weekOffDays,
    weekOffDayNames: weekOffDays.map((d: number) => WEEKDAY_NAMES[d]),
    lateGraceMinutes: Number(row?.late_grace_minutes),
    lateMarksPerUnit: Number(row?.late_marks_per_unit),
    lateLopDaysPerUnit: Number(row?.late_lop_days_per_unit),
    // Option 1 ("marks") charges groups of late marks; option 2 ("per_minute") charges every late minute
    latePenaltyMode: row?.late_penalty_mode ?? "marks",
    latePerMinuteBasis: row?.late_per_minute_basis ?? "pro_rata",
    latePerMinuteAmount: row?.late_per_minute_amount == null ? 0 : Number(row.late_per_minute_amount),
    latePerMinuteMaxMinutesPerDay:
      row?.late_per_minute_max_minutes_per_day == null ? 0 : Number(row.late_per_minute_max_minutes_per_day),
    officeTimezone: row?.office_timezone ?? null,
    // Only used for the "break exceeded" reminder; it does not change pay
    maxBreakMinutes: row?.max_break_minutes == null ? null : Number(row.max_break_minutes),
    updatedAt: row?.updated_at ?? null
  };
}

function payrollForbiddenResponse(): Response {
  return json({
    success: false,
    error: "forbidden",
    message: "Only administrators can manage payroll settings."
  }, 403);
}

async function describeEmployees(ids: (string | null | undefined)[]) {
  const unique = Array.from(new Set(ids.filter(Boolean))) as string[];
  const byId = new Map<string, any>();
  if (unique.length > 0) {
    const { data } = await adminClient
      .from("employees")
      .select("id, employee_id, name")
      .in("id", unique);
    for (const row of data ?? []) {
      byId.set(row.id, row);
    }
  }
  return (id: string | null | undefined) => {
    if (!id) return null;
    const row = byId.get(id);
    return { id, employeeId: row?.employee_id ?? null, name: row?.name ?? null };
  };
}

async function handleAdminPayrollPolicy(employee: any): Promise<Response> {
  if (!isAdminRole(employee)) {
    return payrollForbiddenResponse();
  }

  const { data, error } = await adminClient
    .from("payroll_policy")
    .select("*")
    .eq("id", 1)
    .maybeSingle();

  if (error || !data) {
    console.error("admin_payroll_policy error:", error);
    return json({
      success: false,
      error: error ? "database_error" : "payroll_policy_missing",
      message: "Unable to load the payroll settings."
    }, 500);
  }

  const { data: historyRows, error: historyError } = await adminClient
    .from("payroll_policy_history")
    .select("*")
    .order("changed_at", { ascending: false })
    .limit(10);

  if (historyError) {
    console.error("admin_payroll_policy history error:", historyError);
  }

  const describe = await describeEmployees([
    data.updated_by,
    ...(historyRows ?? []).map((h: any) => h.changed_by)
  ]);

  return json({
    success: true,
    policy: {
      ...formatPayrollPolicy(data),
      updatedBy: describe(data.updated_by)
    },
    history: (historyRows ?? []).map((h: any) => ({
      id: h.id,
      ...formatPayrollPolicy(h),
      changedAt: h.changed_at,
      changedBy: describe(h.changed_by)
    })),
    limits: PAYROLL_POLICY_LIMITS
  });
}

function isKnownTimezone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

function validatePayrollPolicyInput(body: any): { errors: string[]; value: any } {
  const errors: string[] = [];
  const input = body?.policy && typeof body.policy === "object" ? body.policy : body;

  const rawDays = input?.weekOffDays ?? input?.week_off_days;
  let weekOffDays: number[] = [];
  if (!Array.isArray(rawDays) || rawDays.some((d: unknown) => !Number.isInteger(d) || (d as number) < 0 || (d as number) > 6)) {
    errors.push("Week-off days must be a list of day numbers from 0 (Sunday) to 6 (Saturday).");
  } else {
    weekOffDays = Array.from(new Set(rawDays as number[])).sort((a, b) => a - b);
    if (weekOffDays.length > PAYROLL_POLICY_LIMITS.maxWeekOffDays) {
      errors.push("At least one day of the week must be a working day.");
    }
  }

  const grace = toFiniteNumber(input?.lateGraceMinutes ?? input?.late_grace_minutes);
  const marksPerUnit = toFiniteNumber(input?.lateMarksPerUnit ?? input?.late_marks_per_unit);
  const lopPerUnit = toFiniteNumber(input?.lateLopDaysPerUnit ?? input?.late_lop_days_per_unit);
  const timezone = input?.officeTimezone ?? input?.office_timezone;
  const rawMaxBreak = input?.maxBreakMinutes ?? input?.max_break_minutes;
  const maxBreak = rawMaxBreak === undefined || rawMaxBreak === null ? undefined : toFiniteNumber(rawMaxBreak);

  // Late-penalty option. Clients that do not send it keep whatever is stored (handled by the caller).
  const rawMode = input?.latePenaltyMode ?? input?.late_penalty_mode;
  const mode = rawMode === undefined || rawMode === null ? undefined : String(rawMode);
  const rawBasis = input?.latePerMinuteBasis ?? input?.late_per_minute_basis;
  const basis = rawBasis === undefined || rawBasis === null ? undefined : String(rawBasis);
  const rawPerMinute = input?.latePerMinuteAmount ?? input?.late_per_minute_amount;
  const perMinuteAmount =
    rawPerMinute === undefined || rawPerMinute === null ? undefined : toFiniteNumber(rawPerMinute);
  const rawPerMinuteCap = input?.latePerMinuteMaxMinutesPerDay ?? input?.late_per_minute_max_minutes_per_day;
  const perMinuteCap =
    rawPerMinuteCap === undefined || rawPerMinuteCap === null ? undefined : toFiniteNumber(rawPerMinuteCap);

  const { lateGraceMinutes, lateMarksPerUnit, lateLopDaysPerUnit, maxBreakMinutes } = PAYROLL_POLICY_LIMITS;
  if (!Number.isInteger(grace) || grace < lateGraceMinutes.min || grace > lateGraceMinutes.max) {
    errors.push(`Late grace must be a whole number from ${lateGraceMinutes.min} to ${lateGraceMinutes.max} minutes.`);
  }
  if (!Number.isInteger(marksPerUnit) || marksPerUnit < lateMarksPerUnit.min || marksPerUnit > lateMarksPerUnit.max) {
    errors.push(`Late marks per deduction must be a whole number from ${lateMarksPerUnit.min} to ${lateMarksPerUnit.max}.`);
  }
  if (
    !Number.isFinite(lopPerUnit) ||
    lopPerUnit < lateLopDaysPerUnit.min ||
    lopPerUnit > lateLopDaysPerUnit.max ||
    Math.round(lopPerUnit * 100) !== lopPerUnit * 100
  ) {
    errors.push("LOP days per deduction must be between 0.01 and 1 with at most two decimals.");
  }
  if (typeof timezone !== "string" || !timezone.trim() || !isKnownTimezone(timezone.trim())) {
    errors.push("Office timezone must be a valid IANA timezone such as Asia/Kolkata.");
  }
  if (maxBreak !== undefined && (!Number.isInteger(maxBreak) || maxBreak < maxBreakMinutes.min || maxBreak > maxBreakMinutes.max)) {
    errors.push(`Allowed break must be a whole number from ${maxBreakMinutes.min} to ${maxBreakMinutes.max} minutes.`);
  }

  const { latePerMinuteAmount, latePerMinuteMaxMinutesPerDay } = PAYROLL_POLICY_LIMITS;
  if (mode !== undefined && !LATE_PENALTY_MODES.includes(mode as typeof LATE_PENALTY_MODES[number])) {
    errors.push('Late penalty option must be "marks" (groups of late marks) or "per_minute" (every late minute).');
  }
  if (basis !== undefined && !LATE_PER_MINUTE_BASES.includes(basis as typeof LATE_PER_MINUTE_BASES[number])) {
    errors.push('Per-minute basis must be "pro_rata" (share of the day\'s pay) or "fixed" (a set amount).');
  }
  if (
    perMinuteAmount !== undefined &&
    (!Number.isFinite(perMinuteAmount) ||
      perMinuteAmount < latePerMinuteAmount.min ||
      perMinuteAmount > latePerMinuteAmount.max ||
      Math.round(perMinuteAmount * 100) !== perMinuteAmount * 100)
  ) {
    errors.push(
      `The per-minute deduction must be from ${latePerMinuteAmount.min} to ${latePerMinuteAmount.max} with at most two decimals.`
    );
  }
  if (
    perMinuteCap !== undefined &&
    (!Number.isInteger(perMinuteCap) ||
      perMinuteCap < latePerMinuteMaxMinutesPerDay.min ||
      perMinuteCap > latePerMinuteMaxMinutesPerDay.max)
  ) {
    errors.push(
      `The largest charged late minutes per day must be a whole number from ${latePerMinuteMaxMinutesPerDay.min} (no cap) to ${latePerMinuteMaxMinutesPerDay.max}.`
    );
  }
  if (mode === "per_minute" && basis === "fixed" && !(perMinuteAmount !== undefined && perMinuteAmount > 0)) {
    errors.push("Enter the rupees deducted per late minute.");
  }

  return {
    errors,
    value: {
      weekOffDays,
      grace,
      marksPerUnit,
      lopPerUnit,
      timezone: typeof timezone === "string" ? timezone.trim() : null,
      maxBreak,
      mode,
      basis,
      perMinuteAmount,
      perMinuteCap
    }
  };
}

async function handleAdminSavePayrollPolicy(employee: any, body: any): Promise<Response> {
  if (!isAdminRole(employee)) {
    return payrollForbiddenResponse();
  }

  const { errors, value } = validatePayrollPolicyInput(body);
  if (errors.length > 0) {
    return json({
      success: false,
      error: "invalid_payroll_policy",
      message: errors.join(" "),
      errors
    }, 400);
  }

  // Older clients do not send the allowed break or the late-penalty option: keep the stored values
  let maxBreak = value.maxBreak;
  let mode = value.mode;
  let basis = value.basis;
  let perMinuteAmount = value.perMinuteAmount;
  let perMinuteCap = value.perMinuteCap;
  if (
    maxBreak === undefined ||
    mode === undefined ||
    basis === undefined ||
    perMinuteAmount === undefined ||
    perMinuteCap === undefined
  ) {
    const { data: current } = await adminClient
      .from("payroll_policy")
      .select(
        "max_break_minutes, late_penalty_mode, late_per_minute_basis, late_per_minute_amount, late_per_minute_max_minutes_per_day"
      )
      .eq("id", 1)
      .maybeSingle();
    maxBreak = maxBreak ?? current?.max_break_minutes ?? 60;
    mode = mode ?? current?.late_penalty_mode ?? "marks";
    basis = basis ?? current?.late_per_minute_basis ?? "pro_rata";
    perMinuteAmount = perMinuteAmount ?? Number(current?.late_per_minute_amount ?? 0);
    perMinuteCap = perMinuteCap ?? Number(current?.late_per_minute_max_minutes_per_day ?? 0);
  }

  // A flat per-minute deduction needs an amount, whether it arrived now or was stored earlier
  if (mode === "per_minute" && basis === "fixed" && !(Number(perMinuteAmount) > 0)) {
    return json({
      success: false,
      error: "invalid_payroll_policy",
      message: "Enter the rupees deducted per late minute.",
      errors: ["Enter the rupees deducted per late minute."]
    }, 400);
  }

  const { data, error } = await adminClient.rpc(
    "save_payroll_policy",
    {
      p_admin_id: employee.id,
      p_week_off_days: value.weekOffDays,
      p_late_grace_minutes: value.grace,
      p_late_marks_per_unit: value.marksPerUnit,
      p_late_lop_days_per_unit: value.lopPerUnit,
      p_office_timezone: value.timezone,
      p_max_break_minutes: maxBreak,
      p_late_penalty_mode: mode,
      p_late_per_minute_basis: basis,
      p_late_per_minute_amount: perMinuteAmount,
      p_late_per_minute_max_minutes_per_day: perMinuteCap
    }
  );

  if (error) {
    console.error("admin_save_payroll_policy error:", error);
    if (error.code === "42501") {
      return payrollForbiddenResponse();
    }
    if (error.code === "23514" || error.code === "22023") {
      return json({
        success: false,
        error: "invalid_payroll_policy",
        message: "The payroll settings are outside the allowed values."
      }, 400);
    }
    return json({
      success: false,
      error: "database_error",
      message: "Unable to save the payroll settings."
    }, 500);
  }

  const row = Array.isArray(data) ? data[0] : data;
  return json({
    success: true,
    message: "Payroll settings saved. Late-mark rules apply to check-ins from now on; past days are not changed.",
    policy: {
      ...formatPayrollPolicy(row),
      updatedBy: {
        id: employee.id,
        employeeId: employee.employee_id ?? null,
        name: employee.name ?? null
      }
    }
  });
}

// =============================================================
// SALARIES & PAYROLL CALCULATION (docs/PAYROLL_PLAN.md, Phase 1)
// All figures come from public.compute_payroll(); salaries from public.salary_structures.
// Employees only ever receive their own figures; admin actions require admin / super_admin.
// =============================================================

const SALARY_LIMITS = { maxMonthlyGross: 10000000, noteMaxLength: 200 };
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Salary responses must not be stored by browsers or proxies
function privateJson(data: unknown, status = 200): Response {
  const response = json(data, status);
  response.headers.set("Cache-Control", "no-store");
  return response;
}

function parseMonth(value: unknown): string | null {
  const month = typeof value === "string" && value.trim() ? value.trim() : getUtcToday().slice(0, 7);
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return null;
  return month;
}

function isValidIsoDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

async function findEmployeeByIdOrCode(idOrCode: unknown) {
  const value = String(idOrCode ?? "").trim();
  if (!value) return null;
  const query = adminClient.from("employees").select("id, employee_id, name, status, role, joining_date");
  const { data } = UUID_PATTERN.test(value)
    ? await query.eq("id", value).maybeSingle()
    : await query.eq("employee_id", value).maybeSingle();
  return data ?? null;
}

function formatPayrollResult(r: any) {
  const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));
  return {
    status: r?.status ?? "error",
    month: r?.month ?? null,
    asOf: r?.as_of ?? null,
    isComplete: r?.is_complete === true,
    provisional: true,
    monthlyGross: num(r?.monthly_gross),
    workingDaysInMonth: num(r?.working_days_in_month),
    employedWorkingDays: num(r?.employed_working_days),
    paidWorkingDays: num(r?.paid_working_days),
    completedWorkingDays: num(r?.completed_working_days),
    presentDays: num(r?.present_days),
    perDayRate: num(r?.per_day_rate),
    earnedGross: num(r?.earned_gross),
    absenceDays: num(r?.absence_days),
    absenceAmount: num(r?.absence_amount),
    lopLeaveDays: num(r?.lop_leave_days),
    lopLeaveAmount: num(r?.lop_leave_amount),
    latePenaltyMode: r?.late_penalty_mode ?? "marks",
    lateMarks: num(r?.late_marks),
    lateMarksPerUnit: num(r?.late_marks_per_unit),
    lateLopDaysPerUnit: num(r?.late_lop_days_per_unit),
    lateMinutes: num(r?.late_minutes),
    lateDaysCharged: num(r?.late_days_charged),
    latePerMinuteBasis: r?.late_per_minute_basis ?? null,
    latePerMinuteAmount: num(r?.late_per_minute_amount),
    latePerMinuteRate: num(r?.late_per_minute_rate),
    latePerMinuteMaxMinutesPerDay: num(r?.late_per_minute_max_minutes_per_day),
    lateGraceMinutes: num(r?.late_grace_minutes),
    lateLopDays: num(r?.late_lop_days),
    lateAmount: num(r?.late_amount),
    totalLopDays: num(r?.total_lop_days),
    totalDeductions: num(r?.total_deductions),
    netPay: num(r?.net_pay),
    joiningDate: r?.joining_date ?? null,
    flags: r?.flags ?? [],
    days: (r?.days ?? []).map((d: any) => ({
      date: d.date,
      type: d.type,
      days: Number(d.days),
      amount: Number(d.amount),
      minutes: d.minutes === undefined || d.minutes === null ? null : Number(d.minutes)
    }))
  };
}

async function computePayroll(employeeDbId: string, month: string) {
  return await adminClient.rpc("compute_payroll", {
    p_employee_id: employeeDbId,
    p_month: `${month}-01`,
    p_as_of: getUtcToday()
  });
}

// Employee: own provisional salary for a month (default: current month)
async function handleSalarySummary(employee: any, body: any): Promise<Response> {
  const month = parseMonth(body?.month);
  if (!month) {
    return privateJson({ success: false, error: "invalid_month", message: "Month must be in YYYY-MM format." }, 400);
  }

  const { data, error } = await computePayroll(employee.id, month);
  if (error) {
    console.error("salary_summary error:", error);
    return privateJson({
      success: false,
      error: "salary_unavailable",
      message: "Unable to calculate your salary right now. Please try again."
    }, 500);
  }

  return privateJson({ success: true, salary: formatPayrollResult(data) });
}

async function salaryHistoryFor(employeeDbId: string) {
  const { data, error } = await adminClient
    .from("salary_structures")
    .select("id, monthly_gross, effective_from, note, created_by, created_at")
    .eq("employee_id", employeeDbId)
    .order("effective_from", { ascending: false })
    .order("created_at", { ascending: false });

  if (error) throw error;
  const describe = await describeEmployees((data ?? []).map((row: any) => row.created_by));
  return (data ?? []).map((row: any) => ({
    id: row.id,
    monthlyGross: Number(row.monthly_gross),
    effectiveFrom: row.effective_from,
    note: row.note ?? null,
    createdAt: row.created_at,
    createdBy: describe(row.created_by)
  }));
}

async function handleAdminSalaryGet(employee: any, body: any): Promise<Response> {
  if (!isAdminRole(employee)) return payrollForbiddenResponse();

  const target = await findEmployeeByIdOrCode(body?.employeeId ?? body?.employee_id);
  if (!target) {
    return privateJson({ success: false, error: "employee_not_found", message: "Employee not found." }, 404);
  }

  try {
    const history = await salaryHistoryFor(target.id);
    const { data, error } = await computePayroll(target.id, getUtcToday().slice(0, 7));
    if (error) throw error;
    return privateJson({
      success: true,
      employee: { id: target.id, employeeId: target.employee_id, name: target.name, joiningDate: target.joining_date },
      history,
      currentMonth: formatPayrollResult(data),
      limits: SALARY_LIMITS
    });
  } catch (error) {
    console.error("admin_salary_get error:", error);
    return privateJson({ success: false, error: "database_error", message: "Unable to load the salary." }, 500);
  }
}

async function handleAdminSalarySave(employee: any, body: any): Promise<Response> {
  if (!isAdminRole(employee)) return payrollForbiddenResponse();

  const target = await findEmployeeByIdOrCode(body?.employeeId ?? body?.employee_id);
  if (!target) {
    return privateJson({ success: false, error: "employee_not_found", message: "Employee not found." }, 404);
  }

  const errors: string[] = [];
  const gross = toFiniteNumber(body?.monthlyGross ?? body?.monthly_gross);
  const effectiveFrom = body?.effectiveFrom ?? body?.effective_from;
  const note = body?.note ?? null;

  if (!Number.isFinite(gross) || gross <= 0 || gross > SALARY_LIMITS.maxMonthlyGross || Math.round(gross * 100) !== gross * 100) {
    errors.push(`Monthly gross must be a positive amount up to ${SALARY_LIMITS.maxMonthlyGross} with at most two decimals.`);
  }
  if (!isValidIsoDate(effectiveFrom)) {
    errors.push("Effective date must be a valid date (YYYY-MM-DD).");
  }
  if (note !== null && (typeof note !== "string" || note.trim().length > SALARY_LIMITS.noteMaxLength)) {
    errors.push(`Note must be text of at most ${SALARY_LIMITS.noteMaxLength} characters.`);
  }
  if (errors.length > 0) {
    return privateJson({ success: false, error: "invalid_salary", message: errors.join(" "), errors }, 400);
  }

  const { error } = await adminClient.rpc("add_salary_structure", {
    p_admin_id: employee.id,
    p_employee_id: target.id,
    p_monthly_gross: gross,
    p_effective_from: effectiveFrom,
    p_note: typeof note === "string" ? note.trim() : null
  });

  if (error) {
    console.error("admin_salary_save error:", error);
    if (error.code === "42501") return payrollForbiddenResponse();
    if (isPayrollLockError(error)) return payrollLockErrorResponse(error);
    if (error.code === "23514") {
      return privateJson({ success: false, error: "invalid_salary", message: "The salary is outside the allowed range." }, 400);
    }
    return privateJson({ success: false, error: "database_error", message: "Unable to save the salary." }, 500);
  }

  try {
    const history = await salaryHistoryFor(target.id);
    return privateJson({
      success: true,
      message: `Salary saved for ${target.name}. It applies from ${effectiveFrom}.`,
      history
    });
  } catch (historyError) {
    console.error("admin_salary_save history error:", historyError);
    return privateJson({ success: true, message: "Salary saved.", history: [] });
  }
}

// Admin: every employee's figures for a month (active employees plus anyone with attendance that month)
async function handleAdminPayrollMonth(employee: any, body: any): Promise<Response> {
  if (!isAdminRole(employee)) return payrollForbiddenResponse();

  const month = parseMonth(body?.month);
  if (!month) {
    return privateJson({ success: false, error: "invalid_month", message: "Month must be in YYYY-MM format." }, 400);
  }

  // Run status and lock history
  const run = await getPayrollRun(month);
  const { data: eventRows } = await adminClient
    .from("payroll_run_events")
    .select("*")
    .eq("month", `${month}-01`)
    .order("created_at", { ascending: false });
  const describeActor = await describeEmployees((eventRows ?? []).map((e: any) => e.actor));
  const runInfo = {
    status: run?.status ?? "open",
    version: run?.current_version ?? 0,
    lockedAt: run?.status === "locked" ? run.locked_at : null,
    canLock: run?.status !== "locked" && `${month}-01` < `${getUtcToday().slice(0, 7)}-01`,
    events: (eventRows ?? []).map((e: any) => ({
      event: e.event,
      version: e.version,
      reason: e.reason ?? null,
      payslipCount: e.payslip_count ?? null,
      skipped: e.skipped ?? [],
      at: e.created_at,
      by: describeActor(e.actor)
    }))
  };

  // Locked month: frozen payslip figures
  if (run?.status === "locked") {
    const { data: slips, error: slipsError } = await adminClient
      .from("payslips")
      .select("*")
      .eq("month", `${month}-01`)
      .eq("version", run.current_version);
    if (slipsError) {
      console.error("admin_payroll_month payslips error:", slipsError);
      return privateJson({ success: false, error: "database_error", message: "Unable to load payroll." }, 500);
    }
    const lockEvent = (eventRows ?? []).find((e: any) => e.event === "locked" && e.version === run.current_version);
    const rows = [
      ...(slips ?? []).map((row: any) => {
        const p = formatPayslip(row);
        // Keep the day list: the admin payroll table expands a row to show which days reduced pay and why
        return {
          employee: { ...p.employee, status: "active", joiningDate: null },
          salary: p.salary,
          payslip: { payslipNumber: p.payslipNumber, version: p.version, generatedAt: p.generatedAt }
        };
      }),
      ...((lockEvent?.skipped ?? []) as any[]).map((sk: any) => ({
        employee: { id: sk.employee_id, employeeId: sk.employee_id, name: sk.name, designation: null, status: "active", joiningDate: null },
        salary: { status: sk.status, flags: [] },
        payslip: null
      }))
    ].sort((a: any, b: any) => String(a.employee.name).localeCompare(String(b.employee.name)));
    return privateJson({ success: true, month, asOf: run.locked_at, run: runInfo, rows });
  }

  const [year, monthNumber] = month.split("-").map(Number);
  const nextMonth = new Date(Date.UTC(year, monthNumber, 1)).toISOString().slice(0, 10);

  const { data: employees, error: employeesError } = await adminClient
    .from("employees")
    .select("id, employee_id, name, status, role, designation, joining_date, work_shift_id");
  const { data: attendanceRows, error: attendanceError } = await adminClient
    .from("attendance")
    .select("employee_id")
    .gte("attendance_date", `${month}-01`)
    .lt("attendance_date", nextMonth);

  if (employeesError || attendanceError) {
    console.error("admin_payroll_month error:", employeesError ?? attendanceError);
    return privateJson({ success: false, error: "database_error", message: "Unable to load payroll." }, 500);
  }

  const withAttendance = new Set((attendanceRows ?? []).map((row: any) => row.employee_id));
  const included = (employees ?? [])
    .filter((e: any) => e.status === "active" || withAttendance.has(e.id))
    .sort((a: any, b: any) => String(a.name).localeCompare(String(b.name)));

  const rows = await Promise.all(included.map(async (e: any) => {
    const { data, error } = await computePayroll(e.id, month);
    const result = error ? null : formatPayrollResult(data);
    const flags = [...(result?.flags ?? [])];
    if (!e.work_shift_id) flags.push("no_shift");
    if (error) {
      console.error("compute_payroll failed for", e.employee_id, error);
      flags.push("calculation_failed");
    }
    const summary = result ?? ({} as any);
    return {
      employee: {
        id: e.id,
        employeeId: e.employee_id,
        name: e.name,
        designation: e.designation ?? null,
        status: e.status,
        joiningDate: e.joining_date ?? null
      },
      salary: result ? { ...summary, flags } : { status: "error", flags }
    };
  }));

  return privateJson({ success: true, month, asOf: getUtcToday(), run: runInfo, rows });
}

// =============================================================
// MONTH CLOSE & PAYSLIPS (docs/PAYROLL_PLAN.md, Phase 2)
// lock_payroll_month() freezes every employee's figures into versioned payslips; while a month is
// locked the database refuses changes that would alter its pay (SQLSTATE 'PLOCK'). Handlers check
// first so admins get a clear 409 instead of a partial change.
// =============================================================

function monthLabel(month: string): string {
  return new Date(`${month.slice(0, 7)}-01T12:00:00Z`).toLocaleDateString("en-GB", {
    month: "long",
    year: "numeric",
    timeZone: "UTC"
  });
}

/** First locked payroll month overlapping [from, to] as "YYYY-MM", or null. */
async function lockedPayrollMonth(from: string, to: string = from): Promise<string | null> {
  if (!isValidIsoDate(from) || !isValidIsoDate(to)) return null;
  const { data, error } = await adminClient.rpc("payroll_locked_month_between", { p_from: from, p_to: to });
  if (error) {
    // The database guard still enforces the lock
    console.error("payroll_locked_month_between failed:", error);
    return null;
  }
  return data ? String(data).slice(0, 7) : null;
}

function payrollLockedResponse(month: string): Response {
  return json({
    success: false,
    error: "payroll_month_locked",
    month,
    message: `Payroll for ${monthLabel(month)} is locked. Reopen it on the Payroll page before making changes.`
  }, 409);
}

function isPayrollLockError(error: any): boolean {
  return error?.code === "PLOCK";
}

function payrollLockErrorResponse(error: any): Response {
  return json({
    success: false,
    error: "payroll_month_locked",
    message: String(error?.message ?? "This payroll month is locked.")
  }, 409);
}

function formatPayslip(row: any) {
  const snapshot = row?.snapshot ?? {};
  const employeeInfo = snapshot.employee ?? {};
  return {
    payslipNumber: row.payslip_number,
    month: String(row.month).slice(0, 7),
    version: Number(row.version),
    generatedAt: row.generated_at,
    companyName: snapshot.company_name ?? null,
    employee: {
      id: employeeInfo.id ?? row.employee_id,
      employeeId: employeeInfo.employee_id ?? null,
      name: employeeInfo.name ?? null,
      designation: employeeInfo.designation ?? null,
      department: employeeInfo.department ?? null
    },
    salary: { ...formatPayrollResult(snapshot), provisional: false }
  };
}

async function getPayrollRun(month: string) {
  const { data } = await adminClient
    .from("payroll_runs")
    .select("*")
    .eq("month", `${month}-01`)
    .maybeSingle();
  return data ?? null;
}

async function handleAdminPayrollLock(employee: any, body: any): Promise<Response> {
  if (!isAdminRole(employee)) return payrollForbiddenResponse();
  const month = typeof body?.month === "string" ? body.month.trim() : "";
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
    return json({ success: false, error: "invalid_month", message: "Month must be in YYYY-MM format." }, 400);
  }

  const { data, error } = await adminClient.rpc("lock_payroll_month", { p_admin_id: employee.id, p_month: `${month}-01` });
  if (error) {
    console.error("admin_payroll_lock error:", error);
    if (error.code === "42501") return payrollForbiddenResponse();
    if (error.code === "PLOCK" || error.code === "22023") {
      return json({ success: false, error: error.code === "PLOCK" ? "already_locked" : "cannot_lock", message: error.message }, error.code === "PLOCK" ? 409 : 400);
    }
    return json({ success: false, error: "database_error", message: "Unable to lock payroll." }, 500);
  }

  const skipped = (data?.skipped ?? []) as any[];
  return json({
    success: true,
    message: `Payroll for ${monthLabel(month)} locked. ${data?.payslip_count ?? 0} payslip(s) issued (version ${data?.version}).` +
      (skipped.length ? ` ${skipped.length} employee(s) without a payslip.` : ""),
    month,
    version: data?.version ?? null,
    payslipCount: data?.payslip_count ?? 0,
    skipped
  });
}

async function handleAdminPayrollReopen(employee: any, body: any): Promise<Response> {
  if (!isAdminRole(employee)) return payrollForbiddenResponse();
  const month = typeof body?.month === "string" ? body.month.trim() : "";
  const reason = typeof body?.reason === "string" ? body.reason.trim() : "";
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
    return json({ success: false, error: "invalid_month", message: "Month must be in YYYY-MM format." }, 400);
  }
  if (reason.length < 5 || reason.length > 500) {
    return json({ success: false, error: "reason_required", message: "Enter a reason of 5 to 500 characters to reopen payroll." }, 400);
  }

  const { data, error } = await adminClient.rpc("reopen_payroll_month", {
    p_admin_id: employee.id,
    p_month: `${month}-01`,
    p_reason: reason
  });
  if (error) {
    console.error("admin_payroll_reopen error:", error);
    if (error.code === "42501") return payrollForbiddenResponse();
    if (error.code === "22023") return json({ success: false, error: "cannot_reopen", message: error.message }, 400);
    return json({ success: false, error: "database_error", message: "Unable to reopen payroll." }, 500);
  }

  return json({
    success: true,
    message: `Payroll for ${monthLabel(month)} reopened. Make corrections, then lock it again to issue version ${Number(data?.version ?? 0) + 1}.`,
    month,
    version: data?.version ?? null
  });
}

// Employee: own payslips for locked months (current version only)
async function handleMyPayslips(employee: any, body: any): Promise<Response> {
  const { data: runs, error: runsError } = await adminClient
    .from("payroll_runs")
    .select("month, current_version")
    .eq("status", "locked");
  if (runsError) {
    console.error("payslip_list runs error:", runsError);
    return privateJson({ success: false, error: "database_error", message: "Unable to load payslips." }, 500);
  }
  const current = new Map((runs ?? []).map((r: any) => [String(r.month).slice(0, 10), Number(r.current_version)]));
  if (current.size === 0) {
    return privateJson({ success: true, payslips: [] });
  }

  const requested = typeof body?.month === "string" && body.month.trim() ? body.month.trim() : null;
  let query = adminClient
    .from("payslips")
    .select("*")
    .eq("employee_id", employee.id)
    .in("month", Array.from(current.keys()))
    .order("month", { ascending: false });
  if (requested) query = query.eq("month", `${requested}-01`);

  const { data, error } = await query;
  if (error) {
    console.error("payslip_list error:", error);
    return privateJson({ success: false, error: "database_error", message: "Unable to load payslips." }, 500);
  }

  const payslips = (data ?? [])
    .filter((row: any) => current.get(String(row.month).slice(0, 10)) === Number(row.version))
    .map(formatPayslip);

  if (requested) {
    return payslips.length
      ? privateJson({ success: true, payslip: payslips[0] })
      : privateJson({ success: false, error: "payslip_not_found", message: "No payslip is available for that month." }, 404);
  }

  return privateJson({
    success: true,
    payslips: payslips.map((p: any) => ({
      payslipNumber: p.payslipNumber,
      month: p.month,
      version: p.version,
      generatedAt: p.generatedAt,
      netPay: p.salary.netPay
    }))
  });
}

async function handleAdminPayslipGet(employee: any, body: any): Promise<Response> {
  if (!isAdminRole(employee)) return payrollForbiddenResponse();
  const target = await findEmployeeByIdOrCode(body?.employeeId ?? body?.employee_id);
  const month = typeof body?.month === "string" ? body.month.trim() : "";
  if (!target || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
    return privateJson({ success: false, error: "invalid_request", message: "Employee and month (YYYY-MM) are required." }, 400);
  }

  let query = adminClient
    .from("payslips")
    .select("*")
    .eq("employee_id", target.id)
    .eq("month", `${month}-01`)
    .order("version", { ascending: false });
  const version = toFiniteNumber(body?.version);
  if (Number.isInteger(version)) query = query.eq("version", version);

  const { data, error } = await query.limit(1).maybeSingle();
  if (error) {
    console.error("admin_payslip_get error:", error);
    return privateJson({ success: false, error: "database_error", message: "Unable to load the payslip." }, 500);
  }
  if (!data) {
    return privateJson({ success: false, error: "payslip_not_found", message: "No payslip for that employee and month." }, 404);
  }
  return privateJson({ success: true, payslip: formatPayslip(data) });
}

// =============================================================
// ADMIN EMPLOYEE / SHIFT UPDATES
// These replace direct table writes from the web app; employees and work_shifts are
// read-only for signed-in users (20261027020000_rls_hardening.sql).
// =============================================================

const EMPLOYEE_EDITABLE_STATUSES = ["active", "inactive", "suspended", "pending", "terminated"];
const MAX_PROFILE_PHOTO_LENGTH = 500_000; // same limit as update_profile_photo; clients compress first

async function handleAdminUpdateEmployeeDetails(employee: any, body: any): Promise<Response> {
  if (!isAdminRole(employee)) {
    return json({ success: false, error: "forbidden", message: "Only administrators can edit employee details." }, 403);
  }

  const target = await findEmployeeByIdOrCode(body?.employeeId ?? body?.employee_id ?? body?.id);
  if (!target) {
    return json({ success: false, error: "employee_not_found", message: "Employee not found." }, 404);
  }
  if (target.role === "super_admin" && employee.role !== "super_admin" && target.id !== employee.id) {
    return json({ success: false, error: "forbidden", message: "Only a super admin can edit a super admin's details." }, 403);
  }

  const input = body?.updates && typeof body.updates === "object" ? body.updates : body;
  const updates: Record<string, unknown> = {};
  const errors: string[] = [];
  const text = (key: string, max: number, required = false) => {
    if (input?.[key] === undefined) return;
    const value = input[key];
    if (value !== null && typeof value !== "string") {
      errors.push(`${key} must be text.`);
      return;
    }
    const trimmed = typeof value === "string" ? value.trim() : "";
    if (required && !trimmed) {
      errors.push(`${key} cannot be empty.`);
      return;
    }
    if (trimmed.length > max) {
      errors.push(`${key} must be at most ${max} characters.`);
      return;
    }
    updates[key] = trimmed || null;
  };

  text("name", 120, true);
  text("designation", 120);
  text("department", 120);
  text("phone", 30);
  text("email", 254);
  // "—" is the web app's empty placeholder; never store it in front of a number
  if (typeof updates.phone === "string") {
    updates.phone = updates.phone.replace(/^[\s\u2014\u2013-]+/, "").trim() || null;
  }
  if (input?.joining_date !== undefined) {
    const raw = input.joining_date;
    if (raw === null || raw === "") {
      updates.joining_date = null;
    } else if (typeof raw !== "string" || !isValidIsoDate(raw.trim()) || raw.trim() < "2000-01-01") {
      errors.push("joining_date must be a valid date (YYYY-MM-DD) from 2000 onwards.");
    } else {
      updates.joining_date = raw.trim();
    }
  }
  if (typeof updates.email === "string" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(updates.email)) {
    errors.push("email must be a valid email address.");
  }
  if (input?.department_id !== undefined) {
    if (input.department_id !== null && !UUID_PATTERN.test(String(input.department_id))) {
      errors.push("department_id must be a valid id.");
    } else {
      updates.department_id = input.department_id;
    }
  }
  if (input?.status !== undefined) {
    const status = String(input.status).toLowerCase();
    if (!EMPLOYEE_EDITABLE_STATUSES.includes(status)) {
      errors.push(`status must be one of ${EMPLOYEE_EDITABLE_STATUSES.join(", ")}.`);
    } else if (target.id === employee.id && status !== "active") {
      errors.push("You cannot deactivate your own account.");
    } else {
      updates.status = status;
    }
  }
  if (input?.profile_photo_url !== undefined) {
    const photo = input.profile_photo_url;
    if (photo !== null && (typeof photo !== "string" || photo.length > MAX_PROFILE_PHOTO_LENGTH)) {
      errors.push("Profile photo is too large. Image must be compressed before saving (max 500 KB).");
    } else {
      updates.profile_photo_url = photo || null;
    }
  }

  if (errors.length > 0) {
    return json({ success: false, error: "invalid_employee_details", message: errors.join(" "), errors }, 400);
  }
  if (Object.keys(updates).length === 0) {
    return json({ success: false, error: "nothing_to_update", message: "No changes were provided." }, 400);
  }

  const { data, error } = await adminClient
    .from("employees")
    .update({ ...updates, updated_at: new Date().toISOString() })
    .eq("id", target.id)
    .select("*")
    .single();

  if (error) {
    console.error("admin_update_employee_details error:", error);
    const duplicate = error.code === "23505";
    return json({
      success: false,
      error: duplicate ? "duplicate_value" : "update_failed",
      message: duplicate ? "Another employee already uses that value." : "Unable to update employee details."
    }, duplicate ? 409 : 500);
  }

  return json({ success: true, message: "Employee details updated.", employee: data });
}

// =============================================================
// WORK SHIFTS AND DEPARTMENTS (ADMIN)
// work_shifts and departments are read-only for signed-in users (rls_hardening); every change goes
// through these actions. The organization list shows active rows only, so "delete" removes the row,
// or archives it (status 'inactive') when other records still point to it. Creating a name that was
// archived brings that row back instead of making a duplicate.
// =============================================================

const SHIFT_TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/;
const ORG_NAME_MAX = 80;
const ORG_CODE_PATTERN = /^[A-Z0-9][A-Z0-9_-]{0,19}$/;
// Employees who still work here: their shift or department cannot be deleted from under them
const ORG_ASSIGNED_STATUSES = ["active", "pending", "suspended"];

function orgForbidden(what: string): Response {
  return json({ success: false, error: "forbidden", message: `Only administrators can manage ${what}.` }, 403);
}

function cleanOrgName(value: unknown): string {
  return String(value ?? "").replace(/\s+/g, " ").trim();
}

/** "Morning Shift" -> "MORNING-SHIFT" (A-Z, 0-9, '-', at most 20 characters) */
function orgCodeFromName(name: string): string {
  const code = name.toUpperCase().replace(/[^A-Z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 20).replace(/-+$/g, "");
  return code || "ITEM";
}

/** A code no other row uses: CODE, CODE-2, CODE-3 ... */
async function uniqueOrgCode(table: "work_shifts" | "departments", column: string, wanted: string, exceptId?: string): Promise<string> {
  const { data } = await adminClient.from(table).select(`id, ${column}`);
  const taken = new Set((data ?? []).filter((r: any) => r.id !== exceptId).map((r: any) => String(r[column] ?? "").toUpperCase()));
  if (!taken.has(wanted)) return wanted;
  for (let n = 2; n < 1000; n++) {
    const suffix = `-${n}`;
    const candidate = wanted.slice(0, 20 - suffix.length) + suffix;
    if (!taken.has(candidate)) return candidate;
  }
  return `${wanted.slice(0, 12)}-${Date.now().toString(36).toUpperCase()}`.slice(0, 20);
}

function minutesOf(time: string): number {
  const [h, m] = time.split(":").map(Number);
  return h * 60 + m;
}

function asDbTime(time: string): string {
  return time.length === 5 ? `${time}:00` : time;
}

/**
 * Validates a shift's times and break. Working minutes are always the span minus the break (an
 * overnight shift wraps past midnight), so the break is never paid as work.
 */
function validateShiftTimes(startRaw: unknown, endRaw: unknown, breakRaw: unknown, errors: string[]) {
  const start = String(startRaw ?? "").trim();
  const end = String(endRaw ?? "").trim();
  const breakMinutes = breakRaw === undefined || breakRaw === null || breakRaw === "" ? 0 : toFiniteNumber(breakRaw);
  if (!SHIFT_TIME_PATTERN.test(start)) errors.push("Start time must be HH:MM.");
  if (!SHIFT_TIME_PATTERN.test(end)) errors.push("End time must be HH:MM.");
  if (!Number.isInteger(breakMinutes) || breakMinutes < 0 || breakMinutes > 240) {
    errors.push("Break must be a whole number of minutes from 0 to 240.");
  }
  let workingMinutes = 0;
  if (SHIFT_TIME_PATTERN.test(start) && SHIFT_TIME_PATTERN.test(end)) {
    let span = minutesOf(end) - minutesOf(start);
    if (span <= 0) span += 24 * 60;
    if (start.slice(0, 5) === end.slice(0, 5)) errors.push("Start and end time cannot be the same.");
    workingMinutes = span - (Number.isInteger(breakMinutes) ? breakMinutes : 0);
    if (workingMinutes < 30) errors.push("The shift must have at least 30 working minutes after the break.");
  }
  return { start, end, breakMinutes, workingMinutes };
}

/** Employees still assigned (active, pending or suspended), for a clear "move them first" message */
async function assignedEmployees(column: "work_shift_id" | "department_id", id: string) {
  const { data, error } = await adminClient
    .from("employees")
    .select("employee_id, name, status")
    .eq(column, id);
  if (error) throw error;
  const all = data ?? [];
  const working = all.filter((e: any) => ORG_ASSIGNED_STATUSES.includes(String(e.status ?? "").toLowerCase()));
  return { working, total: all.length };
}

function namesPreview(rows: any[]): string {
  const names = rows.slice(0, 5).map((e: any) => `${e.name ?? "Unnamed"} (${e.employee_id ?? "-"})`);
  return rows.length > 5 ? `${names.join(", ")} and ${rows.length - 5} more` : names.join(", ");
}

/** Removes the row; archives it instead when past records or former employees still refer to it */
async function deleteOrArchive(table: "work_shifts" | "departments", id: string, keepForHistory: boolean) {
  if (!keepForHistory) {
    const { error } = await adminClient.from(table).delete().eq("id", id);
    if (!error) return { archived: false, error: null };
    if (error.code !== "23503") return { archived: false, error };
  }
  // departments has no updated_at column; work_shifts does
  const archive = table === "work_shifts" ? { status: "inactive", updated_at: new Date().toISOString() } : { status: "inactive" };
  const { error } = await adminClient.from(table).update(archive).eq("id", id);
  return { archived: true, error };
}

async function handleAdminCreateWorkShift(employee: any, body: any): Promise<Response> {
  if (!isAdminRole(employee)) return orgForbidden("work shifts");

  const errors: string[] = [];
  const name = cleanOrgName(body?.name ?? body?.shiftName ?? body?.shift_name);
  if (!name) errors.push("Shift name is required.");
  if (name.length > ORG_NAME_MAX) errors.push(`Shift name must be at most ${ORG_NAME_MAX} characters.`);
  const requestedCode = String(body?.code ?? body?.shiftCode ?? "").trim().toUpperCase();
  if (requestedCode && !ORG_CODE_PATTERN.test(requestedCode)) errors.push("Code may use A-Z, 0-9, '-' and '_' (at most 20).");
  const times = validateShiftTimes(body?.startTime ?? body?.start_time, body?.endTime ?? body?.end_time,
    body?.breakMinutes ?? body?.break_minutes, errors);
  if (errors.length > 0) {
    return json({ success: false, error: "invalid_work_shift", message: errors.join(" "), errors }, 400);
  }

  const { data: existing, error: lookupError } = await adminClient
    .from("work_shifts").select("id, shift_name, status").ilike("shift_name", name);
  if (lookupError) {
    console.error("admin_create_work_shift lookup error:", lookupError);
    return json({ success: false, error: "create_failed", message: "Unable to create the work shift." }, 500);
  }
  const same = (existing ?? []).find((r: any) => String(r.shift_name).toLowerCase() === name.toLowerCase());
  if (same && String(same.status).toLowerCase() === "active") {
    return json({ success: false, error: "duplicate_value", message: `A shift named "${same.shift_name}" already exists.` }, 409);
  }

  const values = {
    shift_name: name,
    start_time: asDbTime(times.start),
    end_time: asDbTime(times.end),
    break_minutes: times.breakMinutes,
    working_minutes: times.workingMinutes,
    status: "active",
    updated_at: new Date().toISOString()
  };

  // A deleted (archived) shift with this name comes back with the new times
  const request = same
    ? adminClient.from("work_shifts").update(values).eq("id", same.id).select("*").single()
    : adminClient.from("work_shifts").insert({
        ...values,
        shift_code: await uniqueOrgCode("work_shifts", "shift_code", requestedCode || orgCodeFromName(name))
      }).select("*").single();
  const { data, error } = await request;
  if (error) {
    console.error("admin_create_work_shift error:", error);
    const duplicate = error.code === "23505";
    return json({
      success: false,
      error: duplicate ? "duplicate_value" : "create_failed",
      message: duplicate ? "Another shift already uses that name or code." : "Unable to create the work shift."
    }, duplicate ? 409 : 500);
  }
  return json({ success: true, message: same ? "Work shift restored with the new times." : "Work shift created.", shift: data });
}

async function handleAdminUpdateWorkShift(employee: any, body: any): Promise<Response> {
  if (!isAdminRole(employee)) return orgForbidden("work shifts");

  const shiftId = String(body?.shiftId ?? body?.id ?? "").trim();
  const errors: string[] = [];
  if (!UUID_PATTERN.test(shiftId)) errors.push("A valid shift id is required.");

  const { data: current } = UUID_PATTERN.test(shiftId)
    ? await adminClient.from("work_shifts").select("*").eq("id", shiftId).maybeSingle()
    : { data: null };
  if (UUID_PATTERN.test(shiftId) && !current) {
    return json({ success: false, error: "shift_not_found", message: "Work shift not found." }, 404);
  }

  const nameInput = body?.name ?? body?.shiftName ?? body?.shift_name;
  const name = nameInput === undefined ? null : cleanOrgName(nameInput);
  if (name !== null && !name) errors.push("Shift name cannot be empty.");
  if (name && name.length > ORG_NAME_MAX) errors.push(`Shift name must be at most ${ORG_NAME_MAX} characters.`);
  // Older admin pages send only the times; the break then stays as it is
  const breakInput = body?.breakMinutes ?? body?.break_minutes ?? current?.break_minutes ?? 0;
  const times = validateShiftTimes(body?.startTime ?? body?.start_time, body?.endTime ?? body?.end_time, breakInput, errors);
  if (errors.length > 0) {
    return json({ success: false, error: "invalid_work_shift", message: errors.join(" "), errors }, 400);
  }

  if (name && name.toLowerCase() !== String(current.shift_name).toLowerCase()) {
    const { data: clash } = await adminClient.from("work_shifts").select("id, shift_name, status").ilike("shift_name", name);
    if ((clash ?? []).some((r: any) => r.id !== shiftId && String(r.status).toLowerCase() === "active" &&
        String(r.shift_name).toLowerCase() === name.toLowerCase())) {
      return json({ success: false, error: "duplicate_value", message: `A shift named "${name}" already exists.` }, 409);
    }
  }

  const { data, error } = await adminClient
    .from("work_shifts")
    .update({
      ...(name ? { shift_name: name } : {}),
      start_time: asDbTime(times.start),
      end_time: asDbTime(times.end),
      break_minutes: times.breakMinutes,
      working_minutes: times.workingMinutes,
      updated_at: new Date().toISOString()
    })
    .eq("id", shiftId)
    .select("*")
    .maybeSingle();

  if (error) {
    console.error("admin_update_work_shift error:", error);
    const duplicate = error.code === "23505";
    return json({
      success: false,
      error: duplicate ? "duplicate_value" : "update_failed",
      message: duplicate ? "Another shift already uses that name." : "Unable to update the work shift."
    }, duplicate ? 409 : 500);
  }
  if (!data) {
    return json({ success: false, error: "shift_not_found", message: "Work shift not found." }, 404);
  }

  return json({
    success: true,
    message: "Work shift updated. Late marks use the new start time from the next check-in.",
    shift: data
  });
}

async function handleAdminDeleteWorkShift(employee: any, body: any): Promise<Response> {
  if (!isAdminRole(employee)) return orgForbidden("work shifts");
  const shiftId = String(body?.shiftId ?? body?.id ?? "").trim();
  if (!UUID_PATTERN.test(shiftId)) {
    return json({ success: false, error: "invalid_work_shift", message: "A valid shift id is required." }, 400);
  }
  const { data: shift } = await adminClient.from("work_shifts").select("id, shift_name, status").eq("id", shiftId).maybeSingle();
  if (!shift || String(shift.status).toLowerCase() !== "active") {
    return json({ success: false, error: "shift_not_found", message: "Work shift not found." }, 404);
  }

  try {
    const { working, total } = await assignedEmployees("work_shift_id", shiftId);
    if (working.length > 0) {
      return json({
        success: false,
        error: "shift_in_use",
        message: `${working.length} ${working.length === 1 ? "employee is" : "employees are"} on "${shift.shift_name}": ${namesPreview(working)}. Move them to another shift first.`,
        employees: working.map((e: any) => e.employee_id)
      }, 409);
    }
    // Late marks keep their shift for history (ON DELETE SET NULL would lose it): archive when used
    const { count: lateMarks } = await adminClient
      .from("attendance_late_marks").select("id", { count: "exact", head: true }).eq("shift_id", shiftId);
    const { archived, error } = await deleteOrArchive("work_shifts", shiftId, total > 0 || (lateMarks ?? 0) > 0);
    if (error) throw error;
    return json({
      success: true,
      archived,
      message: archived
        ? `"${shift.shift_name}" was removed from the list. It is kept in past attendance records.`
        : `"${shift.shift_name}" was deleted.`
    });
  } catch (err) {
    console.error("admin_delete_work_shift error:", err);
    return json({ success: false, error: "delete_failed", message: "Unable to delete the work shift." }, 500);
  }
}

async function handleAdminCreateDepartment(employee: any, body: any): Promise<Response> {
  if (!isAdminRole(employee)) return orgForbidden("departments");
  const errors: string[] = [];
  const name = cleanOrgName(body?.name ?? body?.departmentName ?? body?.department_name);
  if (!name) errors.push("Department name is required.");
  if (name.length > ORG_NAME_MAX) errors.push(`Department name must be at most ${ORG_NAME_MAX} characters.`);
  const requestedCode = String(body?.code ?? body?.departmentCode ?? "").trim().toUpperCase();
  if (requestedCode && !ORG_CODE_PATTERN.test(requestedCode)) errors.push("Code may use A-Z, 0-9, '-' and '_' (at most 20).");
  const description = body?.description === undefined ? null : String(body.description ?? "").trim();
  if (description && description.length > 300) errors.push("Description must be at most 300 characters.");
  if (errors.length > 0) {
    return json({ success: false, error: "invalid_department", message: errors.join(" "), errors }, 400);
  }

  const { data: existing, error: lookupError } = await adminClient
    .from("departments").select("id, department_name, status").ilike("department_name", name);
  if (lookupError) {
    console.error("admin_create_department lookup error:", lookupError);
    return json({ success: false, error: "create_failed", message: "Unable to add the department." }, 500);
  }
  const same = (existing ?? []).find((r: any) => String(r.department_name).toLowerCase() === name.toLowerCase());
  if (same && String(same.status).toLowerCase() === "active") {
    return json({ success: false, error: "duplicate_value", message: `A department named "${same.department_name}" already exists.` }, 409);
  }

  const values = { department_name: name, description: description || null, status: "active" };
  const request = same
    ? adminClient.from("departments").update(values).eq("id", same.id).select("*").single()
    : adminClient.from("departments").insert({
        ...values,
        department_code: await uniqueOrgCode("departments", "department_code", requestedCode || orgCodeFromName(name))
      }).select("*").single();
  const { data, error } = await request;
  if (error) {
    console.error("admin_create_department error:", error);
    const duplicate = error.code === "23505";
    return json({
      success: false,
      error: duplicate ? "duplicate_value" : "create_failed",
      message: duplicate ? "Another department already uses that name or code." : "Unable to add the department."
    }, duplicate ? 409 : 500);
  }
  return json({ success: true, message: same ? "Department restored." : "Department added.", department: data });
}

async function handleAdminUpdateDepartment(employee: any, body: any): Promise<Response> {
  if (!isAdminRole(employee)) return orgForbidden("departments");
  const departmentId = String(body?.departmentId ?? body?.id ?? "").trim();
  const errors: string[] = [];
  if (!UUID_PATTERN.test(departmentId)) errors.push("A valid department id is required.");
  const name = cleanOrgName(body?.name ?? body?.departmentName ?? body?.department_name);
  if (!name) errors.push("Department name is required.");
  if (name.length > ORG_NAME_MAX) errors.push(`Department name must be at most ${ORG_NAME_MAX} characters.`);
  const description = body?.description === undefined ? undefined : String(body.description ?? "").trim();
  if (description && description.length > 300) errors.push("Description must be at most 300 characters.");
  if (errors.length > 0) {
    return json({ success: false, error: "invalid_department", message: errors.join(" "), errors }, 400);
  }

  const { data: current } = await adminClient.from("departments").select("*").eq("id", departmentId).maybeSingle();
  if (!current || String(current.status).toLowerCase() !== "active") {
    return json({ success: false, error: "department_not_found", message: "Department not found." }, 404);
  }
  if (name.toLowerCase() !== String(current.department_name).toLowerCase()) {
    const { data: clash } = await adminClient.from("departments").select("id, department_name, status").ilike("department_name", name);
    if ((clash ?? []).some((r: any) => r.id !== departmentId && String(r.status).toLowerCase() === "active" &&
        String(r.department_name).toLowerCase() === name.toLowerCase())) {
      return json({ success: false, error: "duplicate_value", message: `A department named "${name}" already exists.` }, 409);
    }
  }

  const { data, error } = await adminClient
    .from("departments")
    .update({
      department_name: name,
      ...(description !== undefined ? { description: description || null } : {})
    })
    .eq("id", departmentId)
    .select("*")
    .single();
  if (error) {
    console.error("admin_update_department error:", error);
    const duplicate = error.code === "23505";
    return json({
      success: false,
      error: duplicate ? "duplicate_value" : "update_failed",
      message: duplicate ? "Another department already uses that name." : "Unable to update the department."
    }, duplicate ? 409 : 500);
  }

  // Employees also keep the department name as text (older screens and exports read it)
  if (data.department_name !== current.department_name) {
    const { error: syncError } = await adminClient
      .from("employees")
      .update({ department: data.department_name, updated_at: new Date().toISOString() })
      .eq("department_id", departmentId);
    if (syncError) console.error("admin_update_department employee name sync error:", syncError);
  }
  return json({ success: true, message: "Department updated.", department: data });
}

async function handleAdminDeleteDepartment(employee: any, body: any): Promise<Response> {
  if (!isAdminRole(employee)) return orgForbidden("departments");
  const departmentId = String(body?.departmentId ?? body?.id ?? "").trim();
  if (!UUID_PATTERN.test(departmentId)) {
    return json({ success: false, error: "invalid_department", message: "A valid department id is required." }, 400);
  }
  const { data: dept } = await adminClient.from("departments").select("id, department_name, status").eq("id", departmentId).maybeSingle();
  if (!dept || String(dept.status).toLowerCase() !== "active") {
    return json({ success: false, error: "department_not_found", message: "Department not found." }, 404);
  }

  try {
    const { working, total } = await assignedEmployees("department_id", departmentId);
    if (working.length > 0) {
      return json({
        success: false,
        error: "department_in_use",
        message: `${working.length} ${working.length === 1 ? "employee is" : "employees are"} in "${dept.department_name}": ${namesPreview(working)}. Move them to another department first.`,
        employees: working.map((e: any) => e.employee_id)
      }, 409);
    }
    const { archived, error } = await deleteOrArchive("departments", departmentId, total > 0);
    if (error) throw error;
    return json({
      success: true,
      archived,
      message: archived
        ? `"${dept.department_name}" was removed from the list. Former employees keep it in their records.`
        : `"${dept.department_name}" was deleted.`
    });
  } catch (err) {
    console.error("admin_delete_department error:", err);
    return json({ success: false, error: "delete_failed", message: "Unable to delete the department." }, 500);
  }
}

// =============================================================
// OFFLINE TAPS: RECORD THE TIME THE EMPLOYEE TAPPED
// The app saves each check-in / break / check-out tap on the phone and sends it when it has a
// network, with "clientTime" (when it was tapped) and "clientSentAt" (the phone's clock when sent,
// used to correct a phone whose clock is wrong). The attendance functions stamp the server's time;
// applyTapTime moves that stamp back to the tap. Older apps send neither field: nothing changes.
// =============================================================

const TAP_MIN_DELAY_MS = 60 * 1000;        // sent within a minute: the server time is good enough
const TAP_MAX_FUTURE_MS = 2 * 60 * 1000;   // tolerance for small clock differences

function officeDate(d: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit"
  }).format(d);
}

function readTapTime(body: any, now: Date = new Date()): { time: Date | null; stale: boolean } {
  const raw = body?.clientTime ?? body?.client_time;
  if (raw === undefined || raw === null || raw === "") return { time: null, stale: false };
  let tapped = new Date(String(raw));
  if (Number.isNaN(tapped.getTime())) return { time: null, stale: false };

  // Phone clock off by some minutes or hours: shift the tap by the same amount
  const sentRaw = body?.clientSentAt ?? body?.client_sent_at;
  const sent = sentRaw ? new Date(String(sentRaw)) : null;
  if (sent && !Number.isNaN(sent.getTime())) {
    tapped = new Date(tapped.getTime() + (now.getTime() - sent.getTime()));
  }

  if (tapped.getTime() > now.getTime() + TAP_MAX_FUTURE_MS) return { time: null, stale: false };
  if (officeDate(tapped) !== officeDate(now)) return { time: null, stale: true };
  if (now.getTime() - tapped.getTime() < TAP_MIN_DELAY_MS) return { time: null, stale: false };
  return { time: tapped, stale: false };
}

function staleTapResponse(): Response {
  return json({
    success: false,
    error: "action_date_passed",
    message: "This was tapped on an earlier day while offline and can't be added to today. Ask your admin to correct that day."
  }, 409);
}

function ms(value: unknown): number | null {
  if (!value) return null;
  const t = new Date(String(value)).getTime();
  return Number.isNaN(t) ? null : t;
}

/**
 * Moves the time the attendance function just recorded back to the tap. Only ever moves it
 * earlier, never before the previous step (check-in, the previous break), so totals stay valid.
 * Best effort: if anything fails, the server's own time stays.
 */
async function applyTapTime(action: string, attendance: any, tapped: Date | null): Promise<any> {
  if (!tapped || !attendance) return attendance;
  try {
    let row = attendance;
    if (!row.id) {
      const { data } = await adminClient.from("attendance").select("*")
        .eq("employee_id", attendance.employee_id).eq("attendance_date", attendance.attendance_date).maybeSingle();
      if (!data) return attendance;
      row = data;
    }
    const tap = tapped.getTime();
    const tapIso = tapped.toISOString();
    const checkIn = ms(row.check_in);
    const nowIso = new Date().toISOString();
    const breakSec = Number(row.total_break_seconds ?? (row.break_minutes ? row.break_minutes * 60 : 0)) || 0;

    // Latest break row, to keep a correction from overlapping an earlier break
    const { data: breaks } = await adminClient.from("attendance_breaks")
      .select("id, break_start, break_end, break_minutes")
      .eq("attendance_id", row.id).order("break_start", { ascending: false }).limit(2);
    const latest = breaks?.[0] ?? null;

    let patch: Record<string, unknown> | null = null;

    if (action === "start_work") {
      const recorded = checkIn;
      if (recorded !== null && tap < recorded) patch = { check_in: tapIso };
    } else if (action === "end_work") {
      const recorded = ms(row.check_out);
      const lastBreakEnd = ms(latest?.break_end);
      const floor = Math.max(checkIn ?? 0, lastBreakEnd ?? 0);
      if (recorded !== null && tap < recorded && tap > floor && checkIn !== null) {
        const worked = Math.max(0, Math.floor((tap - checkIn) / 60000) - Math.round(breakSec / 60));
        patch = { check_out: tapIso, worked_minutes: worked };
      }
    } else if (action === "start_break") {
      const recorded = ms(row.break_started_at);
      const previousEnd = ms(breaks?.[1]?.break_end);
      const floor = Math.max(checkIn ?? 0, previousEnd ?? 0);
      if (recorded !== null && tap < recorded && tap >= floor) {
        patch = { break_started_at: tapIso };
        if (latest && !latest.break_end) {
          await adminClient.from("attendance_breaks").update({ break_start: tapIso, updated_at: nowIso }).eq("id", latest.id);
        }
      }
    } else if (action === "resume_work") {
      const start = ms(latest?.break_start);
      const end = ms(latest?.break_end);
      if (latest && start !== null && end !== null && tap < end && tap >= start) {
        const removedSec = Math.round((end - tap) / 1000);
        const total = Math.max(0, breakSec - removedSec);
        await adminClient.from("attendance_breaks").update({
          break_end: tapIso,
          break_minutes: Math.round((tap - start) / 60000),
          updated_at: nowIso
        }).eq("id", latest.id);
        patch = { total_break_seconds: total, break_minutes: Math.round(total / 60) };
      }
    }

    if (!patch) return row;
    const { data: updated, error } = await adminClient.from("attendance")
      .update({ ...patch, updated_at: nowIso }).eq("id", row.id).select().single();
    if (error) {
      console.error(`applyTapTime ${action} error:`, error);
      return row;
    }
    console.log(`applyTapTime: ${action} for attendance ${row.id} recorded at ${tapIso}`);
    return updated ?? row;
  } catch (err) {
    console.error(`applyTapTime ${action} failed:`, err);
    return attendance;
  }
}

function isPast1159(dateString: string): boolean {
  const todayIndia = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(new Date());
  const dateOnly = String(dateString).slice(0, 10);
  if (dateOnly < todayIndia) return true;
  if (dateOnly > todayIndia) return false;
  const now = new Date();
  const indiaTimeStr = now.toLocaleTimeString("en-US", {
    timeZone: "Asia/Kolkata",
    hour12: false,
    hour: "2-digit",
    minute: "2-digit"
  });
  const [h, m] = indiaTimeStr.split(":").map(Number);
  return h === 23 && m >= 59;
}

// =============================================================
// ATTENDANCE FEED / PUNCH FEED (FOR NOTIFICATION PANEL)
// =============================================================

async function handleAttendanceFeed(body: any) {
  const limit = Math.min(Math.max(Number(body?.limit ?? 50), 1), 200);
  const dateFilter = body?.date ? String(body.date) : null;

  let query = adminClient
    .from("attendance")
    .select(`
      id,
      employee_id,
      attendance_date,
      check_in,
      check_out,
      status,
      worked_minutes,
      break_minutes,
      total_break_seconds,
      created_at,
      employees (
        id,
        name,
        employee_id,
        profile_photo_url,
        designation,
        department_id
      )
    `)
    .not("check_in", "is", null)
    .order("check_in", { ascending: false })
    .limit(limit);

  if (dateFilter) {
    query = query.eq("attendance_date", dateFilter);
  }

  const { data: attendanceRows, error: attError } = await query;

  if (attError) {
    console.error("Attendance feed query error:", attError);
    return json({
      success: false,
      error: "database_error",
      message: "Failed to fetch attendance punch feed.",
      details: attError.message
    }, 500);
  }

  const events: any[] = [];

  for (const row of attendanceRows ?? []) {
    const emp = row.employees || {};
    const employeeName = emp.name || "Employee";
    const employeeCode = emp.employee_id || "—";
    const avatar = emp.profile_photo_url || null;
    const designation = emp.designation || "Field Officer";

    // 1. Check-in event
    if (row.check_in) {
      const isLate = (row.status || "").toLowerCase() === "late";
      events.push({
        id: `cin-${row.id}`,
        attendanceId: row.id,
        type: "check_in",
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
        status: isLate ? "Late" : "On Time",
        badge: isLate ? "Late Check-in" : "Checked In",
        badgeColor: isLate ? "amber" : "emerald"
      });
    }

    // 2. Check-out event
    const isPast1159Date = isPast1159(row.attendance_date);
    const [y, m, d] = String(row.attendance_date).slice(0, 10).split("-").map(Number);
    const autoCheckoutUtc = new Date(Date.UTC(y, m - 1, d, 12, 30, 0)).toISOString();
    const effectiveCheckOut = row.check_out || (isPast1159Date ? autoCheckoutUtc : null);

    if (effectiveCheckOut) {
      let workedMins = row.worked_minutes;
      const breakSec = row.total_break_seconds ?? ((row.break_minutes ?? 0) * 60);

      if ((workedMins == null || workedMins <= 0) && row.check_in) {
        const diffMs = Math.max(0, new Date(effectiveCheckOut).getTime() - new Date(row.check_in).getTime());
        const totalSec = Math.floor(diffMs / 1000);
        workedMins = Math.max(1, Math.round((totalSec - breakSec) / 60));
      }

      const durationText = formatWorkedDuration(
        row.check_in,
        effectiveCheckOut,
        workedMins,
        Math.round(breakSec / 60)
      );

      events.push({
        id: `cout-${row.id}`,
        attendanceId: row.id,
        type: "check_out",
        employeeId: employeeCode,
        employeeDbId: row.employee_id,
        employeeName,
        avatar,
        designation,
        timestamp: effectiveCheckOut,
        checkInTime: row.check_in,
        checkOutTime: effectiveCheckOut,
        timeFormatted: formatTime(effectiveCheckOut),
        date: row.attendance_date,
        workedMinutes: workedMins ?? 0,
        workedDuration: durationText,
        status: "Shift Completed",
        badge: "Checked Out",
        badgeColor: "blue"
      });
    }
  }

  events.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());

  return json({
    success: true,
    total: events.length,
    events
  });
}

// =============================================================
// PUBLIC HOLIDAYS
// =============================================================

const MANDATORY_INDIAN_KERALA_HOLIDAYS = [
  // 2026 Mandatory Indian & Kerala Public Holidays
  { code: 'HOL-IN-2026-001', name: 'Republic Day', date: '2026-01-26', type: 'gazetted', notes: 'Mandatory central statutory closure across operations (Republic Day)' },
  { code: 'HOL-IN-2026-002', name: 'Maha Shivratri', date: '2026-02-15', type: 'gazetted', notes: 'Gazetted holiday for Maha Shivratri' },
  { code: 'HOL-IN-2026-003', name: 'Id-ul-Fitr (Ramzan)', date: '2026-03-20', type: 'gazetted', notes: 'Mandatory statutory closure in Kerala (Id-ul-Fitr)' },
  { code: 'HOL-IN-2026-004', name: 'Good Friday', date: '2026-04-03', type: 'gazetted', notes: 'Mandatory statutory closure in Kerala (Good Friday)' },
  { code: 'HOL-IN-2026-005', name: 'Dr. B.R. Ambedkar Jayanti / Vishu', date: '2026-04-14', type: 'gazetted', notes: 'Mandatory statutory closure in Kerala (Vishu / Ambedkar Jayanti)' },
  { code: 'HOL-IN-2026-006', name: 'May Day (International Workers\' Day)', date: '2026-05-01', type: 'gazetted', notes: 'Mandatory statutory closure across Kerala and operations (May Day)' },
  { code: 'HOL-IN-2026-007', name: 'Bakrid (Id-ul-Zuha)', date: '2026-05-27', type: 'gazetted', notes: 'Mandatory statutory closure in Kerala (Bakrid)' },
  { code: 'HOL-IN-2026-008', name: 'Muharram', date: '2026-06-26', type: 'gazetted', notes: 'Gazetted holiday for Muharram' },
  { code: 'HOL-IN-2026-009', name: 'Independence Day', date: '2026-08-15', type: 'gazetted', notes: 'Mandatory central statutory closure across operations (Independence Day)' },
  { code: 'HOL-IN-2026-010', name: 'First Onam', date: '2026-08-25', type: 'gazetted', notes: 'Kerala State festival holiday (First Onam)' },
  { code: 'HOL-IN-2026-011', name: 'Thiruvonam', date: '2026-08-26', type: 'gazetted', notes: 'Mandatory statutory closure in Kerala (Thiruvonam)' },
  { code: 'HOL-IN-2026-012', name: 'Third Onam / Milad-un-Nabi', date: '2026-08-27', type: 'gazetted', notes: 'Kerala State festival / Gazetted holiday (Third Onam / Prophet\'s Birthday)' },
  { code: 'HOL-IN-2026-013', name: 'Fourth Onam / Sree Narayana Guru Jayanti', date: '2026-08-28', type: 'gazetted', notes: 'Kerala State festival holiday (Sree Narayana Guru Jayanti)' },
  { code: 'HOL-IN-2026-014', name: 'Sree Narayana Guru Samadhi', date: '2026-09-21', type: 'gazetted', notes: 'Kerala State holiday (Sree Narayana Guru Samadhi)' },
  { code: 'HOL-IN-2026-015', name: 'Mahatma Gandhi Jayanti', date: '2026-10-02', type: 'gazetted', notes: 'Mandatory central statutory closure across operations (Gandhi Jayanti)' },
  { code: 'HOL-IN-2026-016', name: 'Mahanavami (Ayudha Pooja)', date: '2026-10-19', type: 'gazetted', notes: 'Kerala State / Gazetted holiday for Mahanavami' },
  { code: 'HOL-IN-2026-017', name: 'Vijayadashami (Dussehra)', date: '2026-10-20', type: 'gazetted', notes: 'Kerala State / Gazetted holiday for Vijayadashami' },
  { code: 'HOL-IN-2026-018', name: 'Deepavali (Diwali)', date: '2026-11-08', type: 'gazetted', notes: 'Gazetted festival holiday for Deepavali' },
  { code: 'HOL-IN-2026-019', name: 'Christmas', date: '2026-12-25', type: 'gazetted', notes: 'Mandatory statutory closure across operations (Christmas)' },

  // 2027 Upcoming Mandatory Indian & Kerala Public Holidays
  { code: 'HOL-IN-2027-001', name: 'New Year\'s Day', date: '2027-01-01', type: 'restricted', notes: 'Optional roster choice for regional hubs (New Year\'s Day)' },
  { code: 'HOL-IN-2027-002', name: 'Republic Day', date: '2027-01-26', type: 'gazetted', notes: 'Mandatory central statutory closure across operations (Republic Day)' },
  { code: 'HOL-IN-2027-003', name: 'Maha Shivratri', date: '2027-03-06', type: 'gazetted', notes: 'Gazetted holiday for Maha Shivratri' },
  { code: 'HOL-IN-2027-004', name: 'Id-ul-Fitr (Ramzan)', date: '2027-03-10', type: 'gazetted', notes: 'Mandatory statutory closure in Kerala (Id-ul-Fitr)' },
  { code: 'HOL-IN-2027-005', name: 'Good Friday', date: '2027-03-26', type: 'gazetted', notes: 'Mandatory statutory closure in Kerala (Good Friday)' },
  { code: 'HOL-IN-2027-006', name: 'Dr. B.R. Ambedkar Jayanti / Vishu', date: '2027-04-14', type: 'gazetted', notes: 'Mandatory statutory closure in Kerala (Vishu / Ambedkar Jayanti)' },
  { code: 'HOL-IN-2027-007', name: 'May Day (International Workers\' Day)', date: '2027-05-01', type: 'gazetted', notes: 'Mandatory statutory closure across Kerala and operations (May Day)' },
  { code: 'HOL-IN-2027-008', name: 'Bakrid (Id-ul-Zuha)', date: '2027-05-16', type: 'gazetted', notes: 'Mandatory statutory closure in Kerala (Bakrid)' },
  { code: 'HOL-IN-2027-009', name: 'Muharram', date: '2027-07-16', type: 'gazetted', notes: 'Gazetted holiday for Muharram' },
  { code: 'HOL-IN-2027-010', name: 'Independence Day', date: '2027-08-15', type: 'gazetted', notes: 'Mandatory central statutory closure across operations (Independence Day)' },
  { code: 'HOL-IN-2027-011', name: 'Thiruvonam (Onam)', date: '2027-09-13', type: 'gazetted', notes: 'Mandatory statutory closure in Kerala (Thiruvonam)' },
  { code: 'HOL-IN-2027-012', name: 'Third Onam / Sree Narayana Guru Jayanti', date: '2027-09-14', type: 'gazetted', notes: 'Kerala State festival holiday (Sree Narayana Guru Jayanti)' },
  { code: 'HOL-IN-2027-013', name: 'Sree Narayana Guru Samadhi', date: '2027-09-21', type: 'gazetted', notes: 'Kerala State holiday (Sree Narayana Guru Samadhi)' },
  { code: 'HOL-IN-2027-014', name: 'Mahatma Gandhi Jayanti', date: '2027-10-02', type: 'gazetted', notes: 'Mandatory central statutory closure across operations (Gandhi Jayanti)' },
  { code: 'HOL-IN-2027-015', name: 'Mahanavami (Ayudha Pooja)', date: '2027-10-09', type: 'gazetted', notes: 'Kerala State / Gazetted holiday for Mahanavami' },
  { code: 'HOL-IN-2027-016', name: 'Vijayadashami (Dussehra)', date: '2027-10-10', type: 'gazetted', notes: 'Kerala State / Gazetted holiday for Vijayadashami' },
  { code: 'HOL-IN-2027-017', name: 'Deepavali (Diwali)', date: '2027-10-29', type: 'gazetted', notes: 'Gazetted festival holiday for Deepavali' },
  { code: 'HOL-IN-2027-018', name: 'Christmas', date: '2027-12-25', type: 'gazetted', notes: 'Mandatory statutory closure across operations (Christmas)' },
];

async function seedHolidaysInternal() {
  for (const item of MANDATORY_INDIAN_KERALA_HOLIDAYS) {
    const { data: existing } = await adminClient
      .from("public_holidays")
      .select("id")
      .eq("holiday_date", item.date)
      .maybeSingle();

    if (!existing) {
      const { data: inserted, error } = await adminClient
        .from("public_holidays")
        .insert({
          holiday_code: item.code,
          holiday_name: item.name,
          holiday_date: item.date,
          holiday_type: item.type,
          is_paid: true,
          status: "published",
          notes: item.notes
        })
        .select()
        .single();

      if (!error && inserted?.id) {
        const branches = ["dl", "mh", "ka", "kl", "ts"].map(b => ({
          holiday_id: inserted.id,
          branch_code: b
        }));
        await adminClient.from("public_holiday_branches").insert(branches);
      }
    }
  }
}

async function handleSeedPublicHolidays(employee: any) {
  try {
    await ensureAdmin(employee);
    await seedHolidaysInternal();
    return await handlePublicHolidays();
  } catch (err: any) {
    return json({ success: false, message: err.message }, 500);
  }
}

async function handleDeletePublicHoliday(employee: any, body: any) {
  try {
    await ensureAdmin(employee);

    const id = body.id || body.holiday_id || body.holidayId;
    const date = body.date || body.holiday_date || body.holidayDate;
    const code = body.code || body.holiday_code || body.holidayCode;
    const name = body.name || body.holiday_name || body.holidayName;

    if (!id && !date && !code && !name) {
      return json(
        {
          success: false,
          error: "missing_parameter",
          message: "Please specify the holiday ID, date, code, or name to delete."
        },
        400
      );
    }

    const idsToDelete = new Set<string>();

    if (id && typeof id === "string" && id.includes("-")) {
      idsToDelete.add(id);
    }

    // Search by ID, code, or date
    let query = adminClient.from("public_holidays").select("id, holiday_code, holiday_date, holiday_name");
    if (id) {
      query = query.eq("id", id);
    } else if (code) {
      query = query.eq("holiday_code", code);
    } else if (date) {
      query = query.eq("holiday_date", date);
    }

    const { data: matched } = await query;
    if (matched && Array.isArray(matched)) {
      for (const m of matched) {
        if (m.id) idsToDelete.add(m.id);
      }
    }

    // Also match by date if available
    if (date) {
      const { data: dateMatches } = await adminClient
        .from("public_holidays")
        .select("id")
        .eq("holiday_date", date);
      if (dateMatches) {
        for (const m of dateMatches) {
          if (m.id) idsToDelete.add(m.id);
        }
      }
    }

    // Refuse while the payroll month of any matched holiday is locked
    if (idsToDelete.size > 0 || date) {
      const { data: holidayRows } = await adminClient
        .from("public_holidays")
        .select("holiday_date")
        .in("id", Array.from(idsToDelete).length ? Array.from(idsToDelete) : ["00000000-0000-0000-0000-000000000000"]);
      const datesToCheck = new Set<string>((holidayRows ?? []).map((h: any) => String(h.holiday_date).slice(0, 10)));
      if (date) datesToCheck.add(String(date).slice(0, 10));
      for (const d of datesToCheck) {
        const lockedForDelete = await lockedPayrollMonth(d);
        if (lockedForDelete) return payrollLockedResponse(lockedForDelete);
      }
    }

    // 1. Delete associated branches first
    for (const hid of idsToDelete) {
      await adminClient
        .from("public_holiday_branches")
        .delete()
        .eq("holiday_id", hid);
    }

    // 2. Delete from public_holidays
    if (idsToDelete.size > 0) {
      await adminClient
        .from("public_holidays")
        .delete()
        .in("id", Array.from(idsToDelete));
    }

    // Fallback: direct delete by date or code or id
    if (date) {
      await adminClient
        .from("public_holidays")
        .delete()
        .eq("holiday_date", date);
    }
    if (code) {
      await adminClient
        .from("public_holidays")
        .delete()
        .eq("holiday_code", code);
    }
    if (id) {
      await adminClient
        .from("public_holidays")
        .delete()
        .eq("id", id);
    }

    // 3. Delete from official_public_holidays if table exists
    try {
      if (id) {
        await adminClient.from("official_public_holidays").delete().eq("id", id);
      }
      if (date) {
        await adminClient.from("official_public_holidays").delete().eq("holiday_date", date);
      }
      if (code) {
        await adminClient.from("official_public_holidays").delete().eq("holiday_code", code);
      }
    } catch (_) {
      // Table may not exist
    }

    return json({
      success: true,
      message: `Holiday ${name ? `"${name}" ` : ""}deleted successfully.`
    });
  } catch (err: any) {
    return json({ success: false, message: err.message }, 500);
  }
}

async function handleSavePublicHoliday(employee: any, body: any) {
  try {
    await ensureAdmin(employee);

    const id = body.id || body.holiday_id || body.holidayId;
    const name = (body.name || body.holiday_name || body.holidayName || "").trim();
    const date = body.date || body.holiday_date || body.holidayDate;
    const type = body.type || body.holiday_type || body.holidayType || "gazetted";
    const notes = body.notes || (type === "gazetted" ? "Mandatory central statutory closure across operations" : "Optional roster choice for regional hubs");
    const branches = body.branches || ["dl", "mh", "ka", "kl", "ts"];

    if (!name || !date) {
      return json({ success: false, message: "Holiday name and date are required." }, 400);
    }

    // Holidays change working days: refuse while the payroll month is locked (old and new date)
    const holidayDates = [String(date).slice(0, 10)];
    if (id) {
      const { data: existingHoliday } = await adminClient.from("public_holidays").select("holiday_date").eq("id", id).maybeSingle();
      if (existingHoliday?.holiday_date) holidayDates.push(String(existingHoliday.holiday_date).slice(0, 10));
    }
    for (const d of holidayDates) {
      const lockedForHoliday = await lockedPayrollMonth(d);
      if (lockedForHoliday) return payrollLockedResponse(lockedForHoliday);
    }

    if (id) {
      // Update existing holiday
      const { error: updateErr } = await adminClient
        .from("public_holidays")
        .update({
          holiday_name: name,
          holiday_date: date,
          holiday_type: type,
          notes: notes,
          updated_at: new Date().toISOString()
        })
        .eq("id", id);

      if (updateErr) throw updateErr;

      // Update branch mappings
      if (Array.isArray(branches) && branches.length > 0) {
        await adminClient.from("public_holiday_branches").delete().eq("holiday_id", id);
        const branchRecords = branches.filter((b: string) => b !== "pan-india").map((b: string) => ({
          holiday_id: id,
          branch_code: b
        }));
        if (branchRecords.length > 0) {
          await adminClient.from("public_holiday_branches").insert(branchRecords);
        }
      }

      return json({ success: true, message: `Updated "${name}" successfully.` });
    } else {
      // Insert new holiday
      const currentYear = new Date(date).getFullYear() || new Date().getFullYear();
      const code = body.code || body.holiday_code || `HOL-IN-${currentYear}-${Date.now().toString().slice(-4)}`;

      const { data: inserted, error: insertErr } = await adminClient
        .from("public_holidays")
        .insert({
          holiday_code: code,
          holiday_name: name,
          holiday_date: date,
          holiday_type: type,
          is_paid: true,
          status: "published",
          notes: notes
        })
        .select()
        .single();

      if (insertErr) throw insertErr;

      if (inserted?.id) {
        const branchList = Array.isArray(branches) && branches.length > 0
          ? branches.filter((b: string) => b !== "pan-india")
          : ["dl", "mh", "ka", "kl", "ts"];
        const branchRecords = branchList.map((b: string) => ({
          holiday_id: inserted.id,
          branch_code: b
        }));
        if (branchRecords.length > 0) {
          await adminClient.from("public_holiday_branches").insert(branchRecords);
        }
      }

      return json({ success: true, message: `Created "${name}" successfully.`, holiday: inserted });
    }
  } catch (err: any) {
    return json({ success: false, message: err.message }, 500);
  }
}

async function handlePublicHolidays() {
  let {
    data: companyHolidays,
    error: companyError
  } = await adminClient
    .from("public_holidays")
    .select(`
      id,
      holiday_code,
      holiday_name,
      holiday_date,
      holiday_type,
      status
    `)
    .eq("status", "published")
    .order(
      "holiday_date",
      {
        ascending: true
      }
    );

  if (companyError) {
    console.error(
      "Public holidays fetch error:",
      companyError
    );

    return json(
      {
        success: false,
        error:
          "public_holidays_error",
        message:
          "Unable to retrieve public holidays.",
        details:
          companyError.message
      },
      500
    );
  }

  // Auto-seed mandatory holidays if database is empty
  if (!companyHolidays || companyHolidays.length === 0) {
    try {
      await seedHolidaysInternal();
      const refetched = await adminClient
        .from("public_holidays")
        .select(`
          id,
          holiday_code,
          holiday_name,
          holiday_date,
          holiday_type,
          status
        `)
        .eq("status", "published")
        .order("holiday_date", { ascending: true });

      if (refetched.data) {
        companyHolidays = refetched.data;
      }
    } catch (seedErr) {
      console.error("Auto-seeding mandatory holidays failed:", seedErr);
    }
  }

  const {
    data: officialHolidays,
    error: officialError
  } = await adminClient
    .from("official_public_holidays")
    .select(`
      id,
      holiday_code,
      holiday_name,
      holiday_date,
      holiday_type
    `)
    .order(
      "holiday_date",
      {
        ascending: true
      }
    );

  if (officialError) {
    console.warn(
      "Official holidays query failed:",
      officialError
    );
  }

  const combined = [
    ...(officialHolidays ?? []),
    ...(companyHolidays ?? [])
  ];

  const uniqueMap =
    new Map<string, any>();

  for (const holiday of combined) {
    if (
      !holiday?.holiday_date
    ) {
      continue;
    }

    if (
      !uniqueMap.has(
        holiday.holiday_date
      )
    ) {
      uniqueMap.set(
        holiday.holiday_date,
        holiday
      );
    }
  }

  const holidays =
    Array.from(
      uniqueMap.values()
    )
      .sort(
        (a, b) =>
          a.holiday_date.localeCompare(
            b.holiday_date
          )
      )
      .map(
        (holiday: any) => ({
          id:
            holiday.id,

          date:
            holiday.holiday_date,

          name:
            holiday.holiday_name,

          category:
            holiday.holiday_type ===
            "gazetted"
              ? "Gazetted Holiday"
              : "Restricted Holiday"
        })
      );

  return json({
    success: true,
    message:
      "Public holidays retrieved successfully.",
    holidays
  });
}

// =============================================================
// LEAVE HISTORY
// =============================================================

async function handleLeaveHistory(
  employee: any
) {
  const {
    data,
    error
  } = await adminClient
    .from("leaves")
    .select(`
      id,
      request_id,
      employee_id,
      from_date,
      to_date,
      leave_type,
      reason,
      leave_days,
      paid_leave_days,
      lop_days,
      status,
      approved_by,
      approved_at,
      manager_comment,
      created_at,
      updated_at
    `)
    .eq(
      "employee_id",
      employee.id
    )
    .order(
      "created_at",
      {
        ascending: false
      }
    );

  if (error) {
    console.error(
      "Leave history error:",
      error
    );

    return json(
      {
        success: false,
        error:
          "leave_history_error",
        message:
          "Unable to retrieve leave history.",
        details:
          error.message,
        code:
          error.code ?? null
      },
      500
    );
  }

  const managerName = await resolveReportingManagerName(employee.reporting_manager_id);

  return json({
    success: true,
    message:
      "Leave history retrieved successfully.",

    leaves:
      (data ?? []).map(
        formatLeave
      ),
    managerName: managerName || null,
    manager_name: managerName || null,
    reportingManager: managerName || null,
    reporting_manager_name: managerName || null,
    reportingManagerId: employee.reporting_manager_id || null,
    reporting_manager_id: employee.reporting_manager_id || null
  });
}

// =============================================================
// LEAVE SUBMIT
// =============================================================

async function handleLeaveSubmit(
  employee: any,
  body: any
) {
  const from =
    String(
      body.from ??
      body.fromDate ??
      ""
    ).trim();

  const to =
    String(
      body.to ??
      body.toDate ??
      ""
    ).trim();

  const type =
    String(
      body.type ??
      body.leaveType ??
      ""
    ).trim();

  const reason =
    String(
      body.reason ?? ""
    ).trim();

  if (!from || !to) {
    return json(
      {
        success: false,
        error:
          "INVALID_DATE",
        message:
          "Leave dates are required."
      },
      400
    );
  }

  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(from) ||
    !/^\d{4}-\d{2}-\d{2}$/.test(to)
  ) {
    return json(
      {
        success: false,
        error:
          "INVALID_DATE",
        message:
          "Dates must use YYYY-MM-DD format."
      },
      400
    );
  }

  if (from > to) {
    return json(
      {
        success: false,
        error:
          "INVALID_DATE",
        message:
          "From date cannot be after To date."
      },
      400
    );
  }

  if (!type) {
    return json(
      {
        success: false,
        error:
          "INVALID_LEAVE_TYPE",
        message:
          "Leave type is required."
      },
      400
    );
  }

  if (reason.length < 3) {
    return json(
      {
        success: false,
        error:
          "INVALID_REASON",
        message:
          "Please provide a valid reason."
      },
      400
    );
  }

  const {
    data: overlappingLeaves,
    error: overlapError
  } = await adminClient
    .from("leaves")
    .select(`
      id,
      request_id,
      from_date,
      to_date,
      status
    `)
    .eq(
      "employee_id",
      employee.id
    )
    .in(
      "status",
      [
        "pending",
        "approved"
      ]
    )
    .lte(
      "from_date",
      to
    )
    .gte(
      "to_date",
      from
    );

  if (overlapError) {
    console.error(
      "Leave overlap check error:",
      overlapError
    );

    return json(
      {
        success: false,
        error:
          "database_error",
        message:
          "Unable to validate leave dates.",
        details:
          overlapError.message,
        code:
          overlapError.code ?? null
      },
      500
    );
  }

  if (
    overlappingLeaves &&
    overlappingLeaves.length > 0
  ) {
    return json(
      {
        success: false,
        error:
          "OVERLAPPING_LEAVE",
        message:
          "These dates overlap an existing leave request."
      },
      409
    );
  }

  const requestId =
    `LV-${new Date().getFullYear()}-${crypto
      .randomUUID()
      .replaceAll("-", "")
      .substring(0, 8)
      .toUpperCase()}`;

  let canonicalLeaveType = type.trim();
  const lowerLt = canonicalLeaveType.toLowerCase();
  if (lowerLt.includes("sick")) {
    canonicalLeaveType = "sick";
  } else if (lowerLt.includes("casual")) {
    canonicalLeaveType = "casual";
  } else if (lowerLt.includes("lop") || lowerLt.includes("loss") || lowerLt.includes("pay") || lowerLt.includes("unpaid")) {
    canonicalLeaveType = "lop";
  }

  const {
    data: leave,
    error: insertError
  } = await adminClient
    .from("leaves")
    .insert({
      request_id:
        requestId,

      employee_id:
        employee.id,

      from_date:
        from,

      to_date:
        to,

      leave_type:
        canonicalLeaveType,

      reason:
        reason,

      status:
        "pending"
    })
    .select(`
      id,
      request_id,
      employee_id,
      from_date,
      to_date,
      leave_type,
      reason,
      leave_days,
      paid_leave_days,
      lop_days,
      status,
      approved_by,
      approved_at,
      manager_comment,
      created_at,
      updated_at
    `)
    .single();

  if (insertError) {
    console.error(
      "Leave insert error:",
      insertError
    );

    return json(
      {
        success: false,
        error:
          "leave_submit_error",
        message:
          "Unable to submit leave request.",
        details:
          insertError.message,
        code:
          insertError.code ?? null
      },
      500
    );
  }

  return json({
    success: true,
    message:
      "Leave request submitted successfully.",
    leave:
      formatLeave(leave)
  });
}

// =============================================================
// LEAVE APPROVAL
// =============================================================

async function handleApproveLeave(
  employee: any,
  body: any
): Promise<Response> {
  try {
    await ensureAdmin(employee);

    const requestId = String(
      body.requestId ??
      body.request_id ??
      ""
    ).trim();

    const managerComment =
      body.managerComment ??
      body.manager_comment ??
      null;

    if (!requestId) {
      return json({
        success: false,
        error: "missing_request_id",
        message: "Leave request ID is required."
      }, 400);
    }

    // 1. Fetch leave request by UUID or request_id
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(requestId);
    let leaveReq: any = null;
    let fetchErr: any = null;

    if (isUuid) {
      const res = await adminClient
        .from("leaves")
        .select("*")
        .eq("id", requestId)
        .maybeSingle();
      leaveReq = res.data;
      fetchErr = res.error;
    }

    if (!leaveReq && !fetchErr) {
      const res = await adminClient
        .from("leaves")
        .select("*")
        .eq("request_id", requestId)
        .maybeSingle();
      leaveReq = res.data;
      fetchErr = res.error;
    }

    if (fetchErr) {
      return json({
        success: false,
        error: "database_error",
        message: fetchErr.message
      }, 500);
    }

    if (!leaveReq) {
      return json({
        success: false,
        error: "leave_not_found",
        message: "Leave request not found."
      }, 404);
    }

    // Only a pending request can be approved. Approving an already-decided one used to fall through to
    // the direct-approval fallback below, which re-spent the balance and turned LOP days back into paid days.
    const currentStatus = String(leaveReq.status ?? "").toLowerCase();
    if (currentStatus !== "pending") {
      return json({
        success: false,
        error: "leave_not_pending",
        status: currentStatus,
        message: currentStatus === "approved"
          ? "This leave request has already been approved."
          : `This leave request is ${currentStatus || "not pending"} and cannot be approved.`
      }, 409);
    }

    // Approving changes pay for the leave's dates: refuse while that payroll month is locked
    const lockedForApproval = await lockedPayrollMonth(String(leaveReq.from_date ?? "").slice(0, 10), String(leaveReq.to_date ?? leaveReq.from_date ?? "").slice(0, 10));
    if (lockedForApproval) return payrollLockedResponse(lockedForApproval);

    // 2. Normalize leave type to avoid check constraint violations on employee_leave_balances
    const rawType = String(leaveReq.leave_type ?? "").toLowerCase();
    const isHalfDay = rawType.includes("half");
    let canonicalType: "casual" | "sick" | "lop" = "casual";
    if (rawType.includes("sick")) {
      canonicalType = "sick";
    } else if (rawType.includes("lop") || rawType.includes("loss") || rawType.includes("pay") || rawType.includes("unpaid")) {
      canonicalType = "lop";
    } else {
      canonicalType = "casual";
    }

    // Sync normalized type to leaves row if it differed
    if (leaveReq.leave_type !== canonicalType) {
      await adminClient
        .from("leaves")
        .update({ leave_type: canonicalType })
        .eq("id", leaveReq.id);
      leaveReq.leave_type = canonicalType;
    }

    // 3. Try standard RPC if it's casual or sick
    let rpcSuccess = false;
    let rpcData: any = null;
    if (canonicalType === "casual" || canonicalType === "sick") {
      try {
        const { data, error } = await adminClient.rpc(
          "approve_leave_request",
          {
            p_request_id: leaveReq.request_id || leaveReq.id,
            p_approved_by: employee.id,
            p_manager_comment: managerComment
          }
        );
        if (!error && data) {
          rpcSuccess = true;
          rpcData = data;
        } else if (error) {
          console.warn("approve_leave_request RPC returned error, using direct approval fallback:", error.message);
        }
      } catch (rpcErr) {
        console.warn("approve_leave_request RPC threw exception, using direct approval fallback:", rpcErr);
      }
    }

    if (rpcSuccess && rpcData) {
      return json({
        success: true,
        message: "Leave request approved successfully.",
        leave: formatLeave(rpcData)
      });
    }

    // 4. Safe Direct Approval Fallback (Guarantees zero constraint violation)
    let daysCount = Number(leaveReq.leave_days ?? 0);
    if (!daysCount || daysCount <= 0) {
      if (isHalfDay) {
        daysCount = 0.5;
      } else if (leaveReq.from_date && leaveReq.to_date) {
        const fromD = new Date(leaveReq.from_date);
        const toD = new Date(leaveReq.to_date);
        let count = 0;
        const cur = new Date(fromD);
        while (cur <= toD) {
          if (cur.getUTCDay() !== 0) {
            count++;
          }
          cur.setUTCDate(cur.getUTCDate() + 1);
        }
        daysCount = count > 0 ? count : 1;
      } else {
        daysCount = 1;
      }
    }

    // Paid days can never exceed the balance left; the rest is loss of pay (same rule as
    // approve_leave_request(), so the fallback can never pay for days the employee has not got).
    let balanceRow: any = null;
    if (canonicalType === "casual" || canonicalType === "sick") {
      const { data } = await adminClient
        .from("employee_leave_balances")
        .select("*")
        .eq("employee_id", leaveReq.employee_id)
        .eq("leave_type", canonicalType)
        .maybeSingle();
      balanceRow = data ?? null;
    }

    let paidDays: number;
    let lopDays: number;
    if (canonicalType === "lop") {
      paidDays = 0;
      lopDays = daysCount;
    } else {
      const available = balanceRow
        ? Math.max(0, Number(
            balanceRow.balance_days ??
            (Number(balanceRow.allocated_days ?? 0) + Number(balanceRow.adjusted_days ?? 0) - Number(balanceRow.used_days ?? 0))
          ))
        : daysCount;   // no balance row yet: one is created below with the usual allocation
      paidDays = Math.min(daysCount, available);
      lopDays = Math.round((daysCount - paidDays) * 100) / 100;
    }

    const { data: updatedLeave, error: leaveUpdateErr } = await adminClient
      .from("leaves")
      .update({
        status: "approved",
        approved_by: employee.id,
        approved_at: new Date().toISOString(),
        manager_comment: managerComment ?? leaveReq.manager_comment,
        leave_days: daysCount,
        paid_leave_days: paidDays,
        lop_days: lopDays,
        updated_at: new Date().toISOString()
      })
      .eq("id", leaveReq.id)
      .select()
      .single();

    if (leaveUpdateErr) {
      return json({
        success: false,
        error: "leave_approval_failed",
        message: leaveUpdateErr.message
      }, 500);
    }

    // Update employee_leave_balances only for paid leave ('casual' or 'sick')
    if (canonicalType === "casual" || canonicalType === "sick") {
      try {
        const existingBal = balanceRow;

        if (existingBal) {
          const newUsed = Number(existingBal.used_days ?? 0) + paidDays;
          const { error: usedError } = await adminClient
            .from("employee_leave_balances")
            .update({
              used_days: newUsed,
              updated_at: new Date().toISOString()
            })
            .eq("id", existingBal.id);
          // Same history row approve_leave_request() writes
          if (!usedError && paidDays > 0) {
            await adminClient.from("leave_balance_transactions").insert({
              employee_id: leaveReq.employee_id,
              leave_type: canonicalType,
              transaction_type: "approval",
              days: paidDays,
              reference_id: leaveReq.request_id ?? null,
              reason: "Paid leave used for approved leave",
              created_by: employee.id
            });
          }
        } else {
          const alloc = canonicalType === "casual" ? 12 : 6;
          await adminClient
            .from("employee_leave_balances")
            .insert({
              employee_id: leaveReq.employee_id,
              leave_type: canonicalType,
              allocated_days: alloc,
              used_days: paidDays,
              adjusted_days: 0
            });
        }
      } catch (balErr) {
        console.warn("Could not update employee leave balance:", balErr);
      }
    }

    return json({
      success: true,
      message: "Leave request approved successfully.",
      leave: formatLeave(updatedLeave || leaveReq)
    });

  } catch (error) {
    return json({
      success: false,
      error: "approve_leave_failed",
      message:
        error instanceof Error
          ? error.message
          : "Failed to approve leave request."
    }, 500);
  }
}

// =============================================================
// LEAVE REJECTION
// =============================================================

async function handleRejectLeave(
  employee: any,
  body: any
): Promise<Response> {
  try {
    await ensureAdmin(employee);

    const suppliedId = String(
      body.requestId ??
      body.request_id ??
      body.id ??
      ""
    ).trim();

    const managerComment =
      body.managerComment ??
      body.manager_comment ??
      null;

    if (!suppliedId) {
      return json({
        success: false,
        error: "missing_request_id",
        message: "Leave request ID is required."
      }, 400);
    }

    let leaveRecord: any = null;

    const {
      data: requestIdLeave,
      error: requestIdError
    } = await adminClient
      .from("leaves")
      .select(`
        id,
        request_id,
        employee_id,
        leave_type,
        from_date,
        to_date,
        status
      `)
      .eq("request_id", suppliedId)
      .maybeSingle();

    if (requestIdLeave) {
      leaveRecord = requestIdLeave;
    }

    if (!leaveRecord) {
      const {
        data: uuidLeave,
        error: uuidError
      } = await adminClient
        .from("leaves")
        .select(`
          id,
          request_id,
          employee_id,
          leave_type,
          from_date,
          to_date,
          status
        `)
        .eq("id", suppliedId)
        .maybeSingle();

      if (uuidLeave) {
        leaveRecord = uuidLeave;
      }
    }

    if (!leaveRecord) {
      return json({
        success: false,
        error: "leave_not_found",
        message: "Leave request could not be found.",
        suppliedId
      }, 404);
    }

    if (leaveRecord.status !== "pending") {
      return json({
        success: false,
        error: "leave_not_pending",
        message: `This leave request is already ${leaveRecord.status}.`,
        requestId: leaveRecord.request_id,
        status: leaveRecord.status
      }, 400);
    }

    const requestId = leaveRecord.request_id;

    const { data, error } = await adminClient.rpc(
      "reject_leave_request",
      {
        p_request_id: requestId,
        p_approved_by: employee.id,
        p_manager_comment: managerComment
      }
    );

    if (error) {
      return json({
        success: false,
        error: "reject_leave_request_failed",
        message: error.message,
        code: error.code ?? null,
        details: error.details ?? null,
        hint: error.hint ?? null,
        requestId
      }, 400);
    }

    return json({
      success: true,
      message: "Leave request rejected successfully.",
      leave: formatLeave(data)
    });

  } catch (error) {
    return json({
      success: false,
      error: "reject_leave_failed",
      message:
        error instanceof Error
          ? error.message
          : "Failed to reject leave request."
    }, 500);
  }
}

// =============================================================
// LEAVE CANCELLATION
// =============================================================

async function handleCancelLeave(
  employee: any,
  body: any
): Promise<Response> {
  try {
    const suppliedId = String(
      body.requestId ??
      body.request_id ??
      body.id ??
      ""
    ).trim();

    const managerComment =
      body.managerComment ??
      body.manager_comment ??
      null;

    if (!suppliedId) {
      return json({
        success: false,
        error: "missing_request_id",
        message: "Leave request ID is required."
      }, 400);
    }

    let leaveRecord: any = null;

    const { data: requestIdLeave } = await adminClient
      .from("leaves")
      .select(`
        id,
        request_id,
        employee_id,
        leave_type,
        from_date,
        to_date,
        leave_days,
        paid_leave_days,
        lop_days,
        status,
        manager_comment
      `)
      .eq("request_id", suppliedId)
      .maybeSingle();

    if (requestIdLeave) {
      leaveRecord = requestIdLeave;
    }

    if (!leaveRecord) {
      const { data: uuidLeave } = await adminClient
        .from("leaves")
        .select(`
          id,
          request_id,
          employee_id,
          leave_type,
          from_date,
          to_date,
          leave_days,
          paid_leave_days,
          lop_days,
          status,
          manager_comment
        `)
        .eq("id", suppliedId)
        .maybeSingle();

      if (uuidLeave) {
        leaveRecord = uuidLeave;
      }
    }

    if (!leaveRecord) {
      return json({
        success: false,
        error: "leave_not_found",
        message: "Leave request could not be found.",
        suppliedId
      }, 404);
    }

    const currentStatus = String(leaveRecord.status ?? "").toLowerCase();

    if (currentStatus === "cancelled") {
      return json({
        success: false,
        error: "already_cancelled",
        message: "This leave request is already cancelled.",
        status: leaveRecord.status
      }, 400);
    }

    const role = String(employee?.role ?? "").toLowerCase();
    const isAdmin = role === "admin" || role === "super_admin" || employee?.is_admin === true;
    const isOwner = employee.id === leaveRecord.employee_id;

    if (!isAdmin && !isOwner) {
      return json({
        success: false,
        error: "forbidden",
        message: "You are not authorized to cancel this leave request."
      }, 403);
    }

    // Employees can only cancel their own leaves when in pending state
    if (!isAdmin && isOwner && currentStatus !== "pending") {
      return json({
        success: false,
        error: "leave_not_pending",
        message: `Only pending leave requests can be cancelled by an employee. This request is already ${leaveRecord.status}.`,
        status: leaveRecord.status
      }, 400);
    }

    // Admins can cancel leaves in pending or approved state
    if (isAdmin && currentStatus !== "pending" && currentStatus !== "approved") {
      return json({
        success: false,
        error: "invalid_status",
        message: `Leave request in status '${leaveRecord.status}' cannot be cancelled.`,
        status: leaveRecord.status
      }, 400);
    }

    // Cancelling an approved leave changes pay: refuse while that payroll month is locked
    // (checked before the balance refund below so nothing is half-done)
    if (currentStatus === "approved") {
      const lockedForCancel = await lockedPayrollMonth(String(leaveRecord.from_date ?? "").slice(0, 10), String(leaveRecord.to_date ?? leaveRecord.from_date ?? "").slice(0, 10));
      if (lockedForCancel) return payrollLockedResponse(lockedForCancel);
    }

    // If the leave was approved, refund the deducted paid leave days from employee's leave balance
    if (currentStatus === "approved") {
      const refundDays = Number(leaveRecord.paid_leave_days ?? leaveRecord.leave_days ?? 0);
      const leaveType = String(leaveRecord.leave_type ?? "").toLowerCase();

      if (refundDays > 0 && (leaveType === "casual" || leaveType === "sick")) {
        const { data: balanceRecord } = await adminClient
          .from("employee_leave_balances")
          .select("*")
          .eq("employee_id", leaveRecord.employee_id)
          .eq("leave_type", leaveType)
          .maybeSingle();

        if (balanceRecord) {
          const currentUsed = Number(balanceRecord.used_days ?? 0);
          const newUsed = Math.max(0, currentUsed - refundDays);

          const { error: refundError } = await adminClient
            .from("employee_leave_balances")
            .update({
              used_days: newUsed,
              updated_at: new Date().toISOString()
            })
            .eq("id", balanceRecord.id);

          // Show the returned days in the leave balance history
          if (!refundError && currentUsed - newUsed > 0) {
            await adminClient.from("leave_balance_transactions").insert({
              employee_id: leaveRecord.employee_id,
              leave_type: leaveType,
              transaction_type: "reversal",
              days: currentUsed - newUsed,
              reference_id: leaveRecord.request_id ?? null,
              reason: "Paid leave returned for cancelled leave",
              created_by: employee.id
            });
          }
        }
      }
    }

    // Update leave status to cancelled
    const finalComment = managerComment ?? (isAdmin ? "Cancelled by Administrator" : "Cancelled by Employee");
    const { data: updatedLeave, error: updateError } = await adminClient
      .from("leaves")
      .update({
        status: "cancelled",
        manager_comment: finalComment,
        updated_at: new Date().toISOString()
      })
      .eq("id", leaveRecord.id)
      .select(`
        id,
        request_id,
        employee_id,
        from_date,
        to_date,
        leave_type,
        reason,
        leave_days,
        paid_leave_days,
        lop_days,
        status,
        approved_by,
        approved_at,
        manager_comment,
        created_at,
        updated_at
      `)
      .single();

    if (updateError) {
      return json({
        success: false,
        error: "cancel_leave_failed",
        message: updateError.message
      }, 500);
    }

    return json({
      success: true,
      message: "Leave request cancelled successfully.",
      leave: formatLeave(updatedLeave)
    });

  } catch (error) {
    return json({
      success: false,
      error: "cancel_leave_failed",
      message: error instanceof Error ? error.message : "Failed to cancel leave request."
    }, 500);
  }
}

// =============================================================
// LEAVE BALANCE
// =============================================================

async function handleLeaveBalance(
  caller: any,
  body: any = {}
) {
  // Admins can read any employee's balance (employeeId = row id or employee code); everyone else reads their own.
  // Without this the admin portal showed the admin's own balance for every employee, so leave adjustments
  // looked like they had not been saved.
  let employee = caller;
  const requestedId = String(body?.employeeId ?? body?.employee_id ?? "").trim();
  if (requestedId && requestedId !== caller.id && requestedId.toLowerCase() !== String(caller.employee_id ?? "").toLowerCase()) {
    if (!isAdminRole(caller)) {
      return json({ success: false, error: "forbidden", message: "You can only view your own leave balance." }, 403);
    }
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(requestedId);
    const { data: target, error: targetError } = await adminClient
      .from("employees")
      .select("id, employee_id, reporting_manager_id")
      .eq(isUuid ? "id" : "employee_id", requestedId)
      .maybeSingle();
    if (targetError) {
      return json({ success: false, error: "leave_balance_error", message: "Unable to load leave balance." }, 500);
    }
    if (!target) {
      return json({ success: false, error: "employee_not_found", message: "Employee not found." }, 404);
    }
    employee = target;
  }

  const {
    data,
    error
  } = await adminClient
    .from("employee_leave_balances")
    .select(`
      leave_type,
      allocated_days,
      adjusted_days,
      used_days,
      balance_days
    `)
    .eq(
      "employee_id",
      employee.id
    );

  if (error) {
    return json(
      {
        success: false,
        error:
          "leave_balance_error",
        message:
          "Unable to load leave balance.",
        details:
          error.message
      },
      500
    );
  }

  const casual =
    data?.find(
      item =>
        item.leave_type ===
        "casual"
    );

  const sick =
    data?.find(
      item =>
        item.leave_type ===
        "sick"
    );

  const managerName = await resolveReportingManagerName(employee.reporting_manager_id);
  const history = await loadLeaveBalanceHistory(employee.id);

  return json({
    success: true,

    balance: {
      casual:
        formatLeaveBalance(
          casual
        ),

      sick:
        formatLeaveBalance(
          sick
        )
    },
    managerName: managerName || null,
    manager_name: managerName || null,
    reportingManager: managerName || null,
    reporting_manager_name: managerName || null,
    reportingManagerId: employee.reporting_manager_id || null,
    reporting_manager_id: employee.reporting_manager_id || null,
    // Newest first: leave added (monthly credits, opening balance, admin adjustments, cancelled
    // leave returned) and leave used
    history
  });
}

// =============================================================
// LEAVE BALANCE HISTORY
// =============================================================

const SHORT_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function shortLeaveDate(iso: string): string {
  const [y, m, d] = String(iso).slice(0, 10).split("-").map(Number);
  return y && m && d ? `${d} ${SHORT_MONTHS[m - 1]} ${y}` : String(iso);
}

function leaveDatesLabel(from?: string | null, to?: string | null): string | null {
  if (!from) return null;
  const a = shortLeaveDate(from);
  const b = to && String(to).slice(0, 10) !== String(from).slice(0, 10) ? shortLeaveDate(to) : null;
  return b ? `${a} – ${b}` : a;
}

/**
 * Leave balance history for one employee, newest first. Each item: kind (credit | used | returned |
 * adjustment), title, description, signed days (+ adds to the balance, - takes from it), leave type
 * and date. Never fails the caller: on error it returns an empty list.
 */
async function loadLeaveBalanceHistory(employeeId: string): Promise<any[]> {
  try {
    const { data: rows, error } = await adminClient
      .from("leave_balance_transactions")
      .select("id, leave_type, transaction_type, days, reference_id, reason, created_at")
      .eq("employee_id", employeeId)
      .order("created_at", { ascending: false })
      .limit(200);
    if (error || !rows) return [];

    const requestIds = [...new Set(rows
      .filter((r: any) => (r.transaction_type === "approval" || r.transaction_type === "reversal") && r.reference_id)
      .map((r: any) => String(r.reference_id)))];
    const leaveDates = new Map<string, { from: string | null; to: string | null }>();
    if (requestIds.length) {
      const { data: leaves } = await adminClient
        .from("leaves")
        .select("request_id, from_date, to_date")
        .in("request_id", requestIds);
      for (const l of leaves ?? []) leaveDates.set(String(l.request_id), { from: l.from_date, to: l.to_date });
    }

    return rows.map((r: any) => {
      const days = Math.abs(Number(r.days ?? 0));
      const typeLabel = r.leave_type === "sick" ? "Sick" : "Casual";
      const ref = r.reference_id ? String(r.reference_id) : null;
      const dates = ref ? leaveDatesLabel(leaveDates.get(ref)?.from, leaveDates.get(ref)?.to) : null;
      let kind: string, title: string, description: string | null, signed: number;
      switch (r.transaction_type) {
        case "approval":
          kind = "used"; title = "Leave taken"; signed = -days;
          description = [dates ? `${typeLabel} leave on ${dates}` : `${typeLabel} leave`, ref].filter(Boolean).join(" · ");
          break;
        case "reversal":
          kind = "returned"; title = "Leave cancelled"; signed = days;
          description = [dates ? `Days returned for ${dates}` : "Days returned", ref].filter(Boolean).join(" · ");
          break;
        case "manual_adjustment":
          signed = Number(r.days ?? 0);
          kind = "adjustment"; title = signed >= 0 ? "Added by admin" : "Removed by admin";
          description = r.reason ? String(r.reason) : null;
          break;
        default: // accrual
          kind = "credit";
          signed = days;
          title = ref === "OPENING" ? "Opening balance" : "Monthly credit";
          description = ref === "OPENING" ? `${typeLabel} leave given before monthly credits started` : (r.reason ? String(r.reason) : null);
      }
      return {
        id: r.id,
        kind,
        title,
        description,
        leaveType: r.leave_type,
        leave_type: r.leave_type,
        days: signed,
        reference: ref,
        date: r.created_at,
        created_at: r.created_at
      };
    });
  } catch (e) {
    console.warn("Could not load leave balance history:", e);
    return [];
  }
}

// =============================================================
// LEAVE BALANCE ADJUSTMENT
// =============================================================

async function handleLeaveBalanceAdjustment(
  employee: any,
  body: any
) {
  ensureAdmin(employee);

  const targetEmployeeId =
    String(
      body.employeeId ?? ""
    ).trim();

  const leaveType =
    String(
      body.leaveType ?? ""
    ).trim();

  const adjustment =
    Number(body.days);

  const reason =
    String(
      body.reason ?? ""
    ).trim();

  if (!targetEmployeeId) {
    return json(
      {
        success: false,
        error:
          "missing_employee_id",
        message:
          "Employee ID is required."
      },
      400
    );
  }

  if (
    leaveType !== "casual" &&
    leaveType !== "sick"
  ) {
    return json(
      {
        success: false,
        error:
          "invalid_leave_type",
        message:
          "Leave type must be casual or sick."
      },
      400
    );
  }

  if (
    !Number.isFinite(
      adjustment
    ) ||
    adjustment === 0
  ) {
    return json(
      {
        success: false,
        error:
          "invalid_adjustment",
        message:
          "Adjustment must be a non-zero number."
      },
      400
    );
  }

  if (!reason) {
    return json(
      {
        success: false,
        error:
          "missing_reason",
        message:
          "Adjustment reason is required."
      },
      400
    );
  }

  const {
    data: existing,
    error: findError
  } = await adminClient
    .from("employee_leave_balances")
    .select("*")
    .eq(
      "employee_id",
      targetEmployeeId
    )
    .eq(
      "leave_type",
      leaveType
    )
    .maybeSingle();

  if (findError) {
    return json(
      {
        success: false,
        error:
          "leave_balance_error",
        message:
          "Unable to find employee leave balance."
      },
      500
    );
  }

  let balance =
    existing;

  if (!balance) {
    const {
      data: created,
      error: createError
    } = await adminClient
      .from(
        "employee_leave_balances"
      )
      .insert({
        employee_id:
          targetEmployeeId,

        leave_type:
          leaveType
      })
      .select()
      .single();

    if (createError) {
      return json(
        {
          success: false,
          error:
            "leave_balance_create_error",
          message:
            "Unable to create employee leave balance."
        },
        500
      );
    }

    balance =
      created;
  }

  const currentAdjusted =
    Number(
      balance.adjusted_days ?? 0
    );

  const allocated =
    Number(
      balance.allocated_days ?? 0
    );

  const used =
    Number(
      balance.used_days ?? 0
    );

  const newAdjustedDays =
    currentAdjusted +
    adjustment;

  const rawBalance =
    allocated +
    newAdjustedDays -
    used;

  if (rawBalance < 0) {
    return json(
      {
        success: false,
        error:
          "negative_balance",
        message:
          "Adjustment would make the leave balance negative."
      },
      400
    );
  }

  const {
    data: updated,
    error: updateError
  } = await adminClient
    .from(
      "employee_leave_balances"
    )
    .update({
      adjusted_days:
        newAdjustedDays,

      updated_at:
        new Date().toISOString()
    })
    .eq(
      "id",
      balance.id
    )
    .select()
    .single();

  if (updateError) {
    return json(
      {
        success: false,
        error:
          "leave_balance_update_error",
        message:
          "Unable to update leave balance."
      },
      500
    );
  }

  await adminClient
    .from(
      "leave_balance_transactions"
    )
    .insert({
      employee_id:
        targetEmployeeId,

      leave_type:
        leaveType,

      transaction_type:
        "manual_adjustment",

      days:
        adjustment,

      reason:
        reason,

      created_by:
        employee.id
    });

  return json({
    success: true,

    balance: {
      allocated:
        Number(
          updated.allocated_days ?? 0
        ),

      adjusted:
        Number(
          updated.adjusted_days ?? 0
        ),

      used:
        Number(
          updated.used_days ?? 0
        ),

      balance:
        Math.max(
          0,
          Number(
            updated.balance_days ??
            rawBalance
          )
        )
    }
  });
}

// =============================================================
// CREATE EMPLOYEE
// =============================================================

async function handleCreateEmployee(
  creator: any,
  body: any
) {
  ensureAdmin(creator);

  const name = String(
    body.name ?? ""
  ).trim();

  const email = String(
    body.email ?? ""
  ).trim()
  .toLowerCase();

  const password = String(
    body.password ?? ""
  );

  if (!name) {
    return json({
      success: false,
      error: "missing_name",
      message: "Employee name is required."
    }, 400);
  }

  if (!email) {
    return json({
      success: false,
      error: "missing_email",
      message: "Email is required."
    }, 400);
  }

  if (!password || password.length < 6) {
    return json({
      success: false,
      error: "invalid_password",
      message: "Password must be at least 6 characters."
    }, 400);
  }

  const { data: existingEmail, error: emailCheckError } =
    await adminClient
      .from("employees")
      .select("id, email")
      .eq("email", email)
      .maybeSingle();

  if (emailCheckError) {
    return json({
      success: false,
      error: "email_check_failed",
      message: "Unable to verify the email address."
    }, 500);
  }

  if (existingEmail) {
    return json({
      success: false,
      error: "email_exists",
      message: "This email is already assigned to an employee."
    }, 409);
  }

  const {
    data: latestEmployee,
    error: latestEmployeeError
  } = await adminClient
    .from("employees")
    .select("employee_id")
    .like("employee_id", "SKY%")
    .order("employee_id", {
      ascending: false
    })
    .limit(1)
    .maybeSingle();

  let nextNumber = 1;

  if (latestEmployee?.employee_id) {
    const match =
      String(latestEmployee.employee_id)
        .match(/^SKY(\d+)$/);

    if (match) {
      nextNumber =
        Number(match[1]) + 1;
    }
  }

  const employeeId =
    `SKY${String(nextNumber).padStart(3, "0")}`;

  const {
    data: authData,
    error: authError
  } = await adminClient.auth.admin.createUser({
    email,
    password,
    email_confirm: true
  });

  if (authError || !authData.user) {
    return json({
      success: false,
      error: "auth_user_creation_failed",
      message:
        authError?.message ??
        "Unable to create authentication account."
    }, 500);
  }

  const authUserId = authData.user.id;

  const {
    data: newEmployee,
    error: employeeError
  } = await adminClient
    .from("employees")
    .insert({
      employee_id: employeeId,
      name,
      email,
      auth_user_id: authUserId,
      role: "employee",
      status: "active"
    })
    .select(`
      id,
      employee_id,
      name,
      email,
      role,
      status,
      auth_user_id
    `)
    .single();

  if (employeeError) {
    await adminClient.auth.admin.deleteUser(authUserId);

    return json({
      success: false,
      error: "employee_creation_failed",
      message:
        "Employee record could not be created."
    }, 500);
  }

  return json({
    success: true,
    message: "Employee created successfully.",
    employee: {
      id: newEmployee.id,
      employeeId: newEmployee.employee_id,
      name: newEmployee.name,
      email: newEmployee.email,
      role: newEmployee.role,
      status: newEmployee.status
    }
  });
}

// =============================================================
// MONTHLY ATTENDANCE (FULL COMPATIBILITY FOR ANDROID & ADMIN)
// =============================================================

async function handleAttendanceMonthly(
  employee: any,
  body: any
): Promise<Response> {
  try {
    const month = String(body?.month ?? "").trim();

    if (!/^\d{4}-\d{2}$/.test(month)) {
      return json({
        success: false,
        error: "invalid_month",
        message: "Month must be in YYYY-MM format."
      }, 400);
    }

    let targetEmployee = employee;
    const requestedEmpId = String(body?.employeeId ?? body?.employee_id ?? "").trim();
    if (requestedEmpId) {
      const isReqUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(requestedEmpId);
      let empQuery = adminClient.from("employees").select("*");
      if (isReqUuid) {
        empQuery = empQuery.or(`id.eq.${requestedEmpId},employee_id.eq.${requestedEmpId}`);
      } else {
        empQuery = empQuery.eq("employee_id", requestedEmpId);
      }
      const { data: foundEmp } = await empQuery.maybeSingle();
      if (foundEmp) {
        targetEmployee = foundEmp;
      }
    }

    function getMonthStart(monthValue: string): string {
      return `${monthValue}-01`;
    }

    function getNextMonthStart(monthValue: string): string {
      const [year, monthNumber] = monthValue.split("-").map(Number);
      const date = new Date(Date.UTC(year, monthNumber, 1));
      return date.toISOString().slice(0, 10);
    }

    function addDays(dateString: string, days: number): string {
      const [year, monthNumber, day] = dateString.split("-").map(Number);
      const date = new Date(Date.UTC(year, monthNumber - 1, day));
      date.setUTCDate(date.getUTCDate() + days);
      return date.toISOString().slice(0, 10);
    }

    // Week-off days come from the payroll settings (0 = Sunday … 6 = Saturday)
    const weekOffDays = await getWeekOffDays();

    function isWeekOff(dateString: string): boolean {
      const [year, monthNumber, day] = dateString.split("-").map(Number);
      const date = new Date(Date.UTC(year, monthNumber - 1, day));
      return weekOffDays.includes(date.getUTCDay());
    }

    const monthStart = getMonthStart(month);
    const nextMonthStart = getNextMonthStart(month);
    const todayDate = getUtcToday();

    const configuredDailyMinutes = Number(
      Deno.env.get("SKYTRACK_DAILY_REQUIRED_MINUTES") ?? "480"
    );

    const dailyRequiredMinutes =
      Number.isFinite(configuredDailyMinutes) &&
      configuredDailyMinutes > 0
        ? configuredDailyMinutes
        : 480;

    const dailyRequiredSeconds = dailyRequiredMinutes * 60;

    // 1. Fetch attendance records
    const {
      data: attendanceRows,
      error: attendanceError
    } = await adminClient
      .from("attendance")
      .select(`
        id,
        employee_id,
        attendance_date,
        check_in,
        check_out,
        status,
        worked_minutes,
        break_minutes,
        break_started_at,
        total_break_seconds,
        notes
      `)
      .eq("employee_id", targetEmployee.id)
      .gte("attendance_date", monthStart)
      .lt("attendance_date", nextMonthStart)
      .order("attendance_date", { ascending: true });

    if (attendanceError) {
      console.error("Attendance monthly query failed:", attendanceError);
      return json({
        success: false,
        error: "attendance_monthly_failed",
        message: attendanceError.message
      }, 500);
    }

    // Auto-close any unclosed past shifts past 11:59 directly in database
    for (const row of attendanceRows ?? []) {
      const rowDate = String(row.attendance_date).slice(0, 10);
      if (row.check_in && !row.check_out && isPast1159(rowDate)) {
        const [y, m, d] = rowDate.split("-").map(Number);
        const autoCheckoutUtc = new Date(Date.UTC(y, m - 1, d, 12, 30, 0)).toISOString();
        const checkInTime = new Date(row.check_in).getTime();
        const totalBreakSec = Math.max(0, Number(row.total_break_seconds ?? ((row.break_minutes ?? 0) * 60)));
        let workedMinutes = 0;
        if (Number.isFinite(checkInTime)) {
          const grossSec = Math.max(0, Math.floor((new Date(autoCheckoutUtc).getTime() - checkInTime) / 1000));
          workedMinutes = Math.max(1, Math.round((grossSec - totalBreakSec) / 60));
        }
        adminClient
          .from("attendance")
          .update({
            check_out: autoCheckoutUtc,
            worked_minutes: workedMinutes,
            status: row.status === "late" || row.status === "half_day" ? row.status : "present",
            updated_at: new Date().toISOString()
          })
          .eq("id", row.id)
          .then();

        row.check_out = autoCheckoutUtc;
        row.worked_minutes = workedMinutes;
      }
    }

    // 2. Fetch approved leaves
    const {
      data: leaveRows
    } = await adminClient
      .from("leaves")
      .select(`
        id,
        request_id,
        employee_id,
        leave_type,
        from_date,
        to_date,
        leave_days,
        paid_leave_days,
        lop_days,
        status
      `)
      .eq("employee_id", targetEmployee.id)
      .eq("status", "approved")
      .lte("from_date", addDays(nextMonthStart, -1))
      .gte("to_date", monthStart);

    const approvedLeaveDates = new Set<string>();
    for (const leave of leaveRows ?? []) {
      if (!leave.from_date || !leave.to_date) continue;
      let cur = leave.from_date;
      while (cur <= leave.to_date) {
        if (cur >= monthStart && cur < nextMonthStart) {
          approvedLeaveDates.add(cur);
        }
        cur = addDays(cur, 1);
      }
    }

    // 3. Fetch public holidays
    const {
      data: holidayRows
    } = await adminClient
      .from("public_holidays")
      .select(`
        id,
        holiday_name,
        holiday_date,
        holiday_type,
        status
      `)
      .eq("status", "published")
      .gte("holiday_date", monthStart)
      .lt("holiday_date", nextMonthStart);

    const publicHolidayDates = new Set<string>();
    for (const holiday of holidayRows ?? []) {
      if (holiday.holiday_date) {
        publicHolidayDates.add(String(holiday.holiday_date).slice(0, 10));
      }
    }

    // 4. Map attendance by date
    const attendanceMap = new Map<string, any>();
    for (const row of attendanceRows ?? []) {
      const date = String(row.attendance_date).slice(0, 10);
      attendanceMap.set(date, row);
    }

    // 5. Robust calculateActiveSeconds function
    function calculateActiveSeconds(
      att: any,
      attDate: string
    ): number {
      if (!att?.check_in) {
        return 0;
      }

      const totalBreakSec = Math.max(
        0,
        Number(att.total_break_seconds ?? (att.break_minutes ? att.break_minutes * 60 : 0))
      );

      // If worked_minutes is already calculated and > 0, use it
      if (att.worked_minutes != null && att.worked_minutes > 0) {
        return att.worked_minutes * 60;
      }

      const checkInTime = new Date(att.check_in).getTime();
      if (!Number.isFinite(checkInTime)) {
        return 0;
      }

      // CASE 1: Completed attendance
      if (att.check_out) {
        const checkOutTime = new Date(att.check_out).getTime();
        if (!Number.isFinite(checkOutTime)) {
          return 0;
        }

        const elapsedSeconds = Math.max(0, Math.floor((checkOutTime - checkInTime) / 1000));
        const netSeconds = Math.max(0, elapsedSeconds - totalBreakSec);
        if (netSeconds <= 0 && checkOutTime > checkInTime) {
          return 60; // Guarantee minimum 1 minute
        }
        return netSeconds;
      }

      // CASE 2: Currently open attendance for TODAY
      if (attDate === todayDate) {
        let endTime = Date.now();
        if (att.break_started_at) {
          const breakStarted = new Date(att.break_started_at).getTime();
          if (Number.isFinite(breakStarted)) {
            endTime = breakStarted;
          }
        }
        const elapsedSeconds = Math.max(0, Math.floor((endTime - checkInTime) / 1000));
        return Math.max(0, elapsedSeconds - totalBreakSec);
      }

      // CASE 3: Historical attendance missing checkout
      // Employee checked in on a past day but forgot to check out.
      // Credit hours from check-in up to shift end (18:00 IST / 12:30 UTC on that date) minus total break seconds.
      const [year, month, day] = attDate.split("-").map(Number);
      // 18:00 IST corresponds to 12:30 UTC
      const shiftEndUtc = Date.UTC(year, month - 1, day, 12, 30, 0);
      const grossEnd = Math.max(shiftEndUtc, checkInTime + 3600 * 1000);
      const elapsedSeconds = Math.max(0, Math.floor((grossEnd - checkInTime) / 1000));
      const netSeconds = Math.max(0, elapsedSeconds - totalBreakSec);
      return netSeconds > 0 ? netSeconds : 60;
    }

    const daily: any[] = [];
    const attendanceList: any[] = [];

    const employeeCreatedDate = (targetEmployee.joining_date || targetEmployee.created_at
      ? String(targetEmployee.joining_date || targetEmployee.created_at).slice(0, 10)
      : "1970-01-01");

    let totalActiveSeconds = 0;
    let totalBreakSecondsAll = 0;
    let requiredWorkingDays = 0;
    let elapsedRequiredWorkingDays = 0;
    let approvedLeaveDays = 0;
    let publicHolidayDays = 0;
    let sundayDays = 0;
    let completedAttendanceDays = 0;
    let incompleteAttendanceDays = 0;

    let currentDate = monthStart;

    while (currentDate < nextMonthStart) {
      // 1. Skip any dates before the employee was created / joined
      if (currentDate < employeeCreatedDate) {
        currentDate = addDays(currentDate, 1);
        continue;
      }

      const sunday = isWeekOff(currentDate); // week-off day (response keys keep the "sunday" names)
      const isApprovedLeave = approvedLeaveDates.has(currentDate);
      const isPublicHoliday = publicHolidayDates.has(currentDate);
      const att = attendanceMap.get(currentDate) ?? null;
      const isPastOrToday = currentDate <= todayDate;

      if (sunday) sundayDays++;
      if (isApprovedLeave) approvedLeaveDays++;
      if (isPublicHoliday && !sunday) publicHolidayDays++;

      const isRequiredWorkingDay = !sunday && !isApprovedLeave && !isPublicHoliday;
      if (isRequiredWorkingDay) {
        requiredWorkingDays++;
        if (isPastOrToday) {
          elapsedRequiredWorkingDays++;
        }
      }

      const activeSeconds = calculateActiveSeconds(att, currentDate);
      totalActiveSeconds += activeSeconds;

      const rowBreakSec = att ? Math.max(0, Number(att.total_break_seconds ?? (att.break_minutes ? att.break_minutes * 60 : 0))) : 0;
      totalBreakSecondsAll += rowBreakSec;

      const hasPunch = Boolean(att?.check_in);
      const isPast1159Date = isPast1159(currentDate);
      const [y, m, d] = currentDate.split("-").map(Number);
      const autoCheckoutUtc = new Date(Date.UTC(y, m - 1, d, 12, 30, 0)).toISOString();
      const effectiveCheckOut = att?.check_out ?? (hasPunch && isPast1159Date ? autoCheckoutUtc : null);

      const isCompleted = Boolean(hasPunch && effectiveCheckOut);
      const isWorking = hasPunch && !effectiveCheckOut && currentDate === todayDate;

      if (isCompleted) {
        completedAttendanceDays++;
      }
      if (isWorking) {
        incompleteAttendanceDays++;
      }

      const activeMinutes = Math.round(activeSeconds / 60);
      const activeHours = Math.floor(activeSeconds / 3600);
      const activeRemainingMinutes = Math.floor((activeSeconds % 3600) / 60);

      // Prioritize actual punches: if employee punched in, mark as present/working
      const statusStr = isCompleted
        ? (att?.status || "present")
        : (isWorking
            ? "working"
            : (hasPunch
                ? (att?.status || "present")
                : (isApprovedLeave
                    ? "leave"
                    : (sunday
                        ? "weekend"
                        : (isPublicHoliday
                            ? "holiday"
                            : (isPastOrToday ? "absent" : "upcoming"))))));

      // 1. Android DTO item - ONLY include past or today's dates (NO future dates)
      if (isPastOrToday) {
        attendanceList.push({
          date: currentDate,
          attendanceDate: currentDate,
          attendance_date: currentDate,
          employeeId: targetEmployee.employee_id,
          employee_id: targetEmployee.employee_id,
          name: targetEmployee.name ?? "",
          login: formatTime(att?.check_in ?? null),
          logout: formatTime(effectiveCheckOut ?? null),
          check_in: att?.check_in ?? null,
          check_out: effectiveCheckOut ?? null,
          // What is actually stored, for admin correction screens (check_out above may be an assumed end of shift)
          recorded_check_out: att?.check_out ?? null,
          break_started_at: att?.break_started_at ?? null,
          hours: formatDuration(activeMinutes),
          active_formatted: formatDuration(activeMinutes),
          breakFormatted: formatDuration(Math.round(rowBreakSec / 60)),
          break_formatted: formatDuration(Math.round(rowBreakSec / 60)),
          status: statusStr,
          workedMinutes: activeMinutes,
          worked_minutes: activeMinutes,
          breakMinutes: Math.round(rowBreakSec / 60),
          break_minutes: Math.round(rowBreakSec / 60)
        });

        // 2. Daily analytics item
        daily.push({
          attendance_date: currentDate,
          is_sunday: sunday,
          is_public_holiday: isPublicHoliday,
          is_approved_leave: isApprovedLeave,
          is_required_working_day: isRequiredWorkingDay,
          check_in: att?.check_in ?? null,
          check_out: effectiveCheckOut ?? null,
          break_started_at: att?.break_started_at ?? null,
          total_break_seconds: rowBreakSec,
          status: att?.status ?? statusStr,
          active_seconds: Math.round(activeSeconds),
          active_minutes: activeMinutes,
          active_hours: activeHours,
          active_remaining_minutes: activeRemainingMinutes,
          attendance_complete: isCompleted,
          attendance_incomplete: isWorking
        });
      }

      currentDate = addDays(currentDate, 1);
    }

    const requiredSeconds = requiredWorkingDays * dailyRequiredSeconds;
    const differenceSeconds = totalActiveSeconds - requiredSeconds;
    const remainingRequiredSeconds = Math.max(0, requiredSeconds - totalActiveSeconds);
    const overtimeSeconds = Math.max(0, totalActiveSeconds - requiredSeconds);

    const totalActiveMins = Math.floor(totalActiveSeconds / 60);
    const totalHoursFormatted = formatDuration(totalActiveMins);

    let averageHoursFormatted = "0h 00m";
    const effectivePresentDays = completedAttendanceDays + incompleteAttendanceDays;
    if (effectivePresentDays > 0) {
      const avgMins = Math.floor(totalActiveMins / effectivePresentDays);
      averageHoursFormatted = formatDuration(avgMins);
    }

    const absentDaysCount = Math.max(0, elapsedRequiredWorkingDays - effectivePresentDays);
    const presentPercent = requiredWorkingDays > 0 ? Math.round((effectivePresentDays / requiredWorkingDays) * 100) : 0;

    // Sort attendance descending (newest dates first) for Android timeline
    attendanceList.sort((a, b) => b.date.localeCompare(a.date));

    return json({
      success: true,
      message: "Monthly attendance loaded.",
      month,
      employee: {
        id: targetEmployee.id,
        employee_id: targetEmployee.employee_id,
        name: targetEmployee.name,
        created_at: targetEmployee.created_at,
        joining_date: targetEmployee.joining_date
      },
      summary: {
        month,
        workingDays: requiredWorkingDays,
        working_days: requiredWorkingDays,
        required_working_days: requiredWorkingDays,
        presentDays: effectivePresentDays,
        present_days: effectivePresentDays,
        presentPercent: presentPercent,
        present_percent: presentPercent,
        completed_attendance_days: completedAttendanceDays,
        absentDays: absentDaysCount,
        absent_days: absentDaysCount,
        incompleteDays: incompleteAttendanceDays,
        incomplete_days: incompleteAttendanceDays,
        incomplete_attendance_days: incompleteAttendanceDays,
        leaveDays: approvedLeaveDays,
        leave_days: approvedLeaveDays,
        approved_leave_days: approvedLeaveDays,
        public_holiday_days: publicHolidayDays,
        sunday_days: sundayDays,
        totalHours: totalHoursFormatted,
        total_hours: totalHoursFormatted,
        total_active_formatted: totalHoursFormatted,
        averageHours: averageHoursFormatted,
        average_hours: averageHoursFormatted,
        average_active_formatted: averageHoursFormatted,
        totalWorkedMinutes: totalActiveMins,
        total_worked_minutes: totalActiveMins,
        total_active_minutes: totalActiveMins,
        totalBreakMinutes: Math.floor(totalBreakSecondsAll / 60),
        total_break_minutes: Math.floor(totalBreakSecondsAll / 60),
        total_active_seconds: Math.round(totalActiveSeconds),
        total_active_hours: Math.floor(totalActiveSeconds / 3600),
        total_active_hours_decimal: Math.round((totalActiveSeconds / 3600) * 100) / 100,
        daily_required_minutes: dailyRequiredMinutes,
        required_seconds: requiredSeconds,
        required_hours: requiredWorkingDays * (dailyRequiredMinutes / 60),
        required_hours_decimal: Math.round((requiredWorkingDays * (dailyRequiredMinutes / 60)) * 100) / 100,
        required_hours_formatted: formatDuration(Math.round(requiredSeconds / 60)),
        targetHoursFormatted: formatDuration(Math.round(requiredSeconds / 60)),
        target_hours_formatted: formatDuration(Math.round(requiredSeconds / 60)),
        remaining_required_seconds: remainingRequiredSeconds,
        remaining_required_formatted: formatDuration(Math.round(remainingRequiredSeconds / 60)),
        overtime_seconds: overtimeSeconds,
        overtime_formatted: formatDuration(Math.round(overtimeSeconds / 60)),
        overtimeFormatted: overtimeSeconds > 0 ? formatDuration(Math.round(overtimeSeconds / 60)) : "0h 00m",
        difference_seconds: Math.round(differenceSeconds),
        difference_formatted: differenceSeconds >= 0
          ? `+${formatDuration(Math.round(differenceSeconds / 60))}`
          : `-${formatDuration(Math.round(Math.abs(differenceSeconds) / 60))}`,
        differenceFormatted: differenceSeconds >= 0
          ? `+${formatDuration(Math.round(differenceSeconds / 60))}`
          : `-${formatDuration(Math.round(Math.abs(differenceSeconds) / 60))}`
      },
      attendance: attendanceList,
      daily,
      calculation_rules: {
        weekly_off: weekOffDays.map((d) => WEEKDAY_NAMES[d]).join(", ") || "None",
        week_off_days: weekOffDays,
        saturday_is_working_day: !weekOffDays.includes(6),
        daily_required_minutes: dailyRequiredMinutes,
        approved_leave_excluded: true,
        public_holidays_excluded: true,
        pending_leave_excluded: true,
        rejected_leave_excluded: true,
        historical_missing_checkout: "excluded_from_active_hours",
        today_missing_checkout: "calculated_until_current_time",
        break_time_deducted: true
      }
    });

  } catch (error) {
    console.error("handleAttendanceMonthly error:", error);
    return json({
      success: false,
      error: "attendance_monthly_failed",
      message: error instanceof Error ? error.message : "Failed to calculate monthly attendance."
    }, 500);
  }
}

// =============================================================
// FORMAT LEAVE
// =============================================================

function formatLeave(leave: any) {
  if (!leave) return null;

  return {
    id: leave.id,
    requestId: leave.request_id,
    employeeId: leave.employee_id,
    fromDate: leave.from_date,
    toDate: leave.to_date,
    leaveType: leave.leave_type,
    reason: leave.reason ?? null,
    leaveDays: Number(leave.leave_days ?? 0),
    paidLeaveDays: Number(leave.paid_leave_days ?? 0),
    lopDays: Number(leave.lop_days ?? 0),
    status: leave.status,
    approvedBy: leave.approved_by ?? null,
    approvedAt: leave.approved_at ?? null,
    managerComment: leave.manager_comment ?? null,
    createdAt: leave.created_at,
    updatedAt: leave.updated_at
  };
}

// =============================================================
// SUPER ADMIN CHECK
// =============================================================

function ensureSuperAdmin(employee: any) {
  if (!employee || employee.role !== "super_admin") {
    throw new Error("Super admin access required");
  }
}

// =============================================================
// ADMIN CHECK
// =============================================================

function ensureAdmin(employee: any) {
  const role = String(employee?.role || "").toLowerCase();
  if (role !== "admin" && role !== "super_admin") {
    throw new Error("You are not authorized to perform this action");
  }
}

// =============================================================
// LEAVE BALANCE FORMAT
// =============================================================

function formatLeaveBalance(balance: any) {
  const allocated = Number(balance?.allocated_days ?? 0);
  const adjusted = Number(balance?.adjusted_days ?? 0);
  const used = Number(balance?.used_days ?? 0);
  const calculatedBalance = allocated + adjusted - used;

  return {
    allocated,
    adjusted,
    used,
    balance: Math.max(0, Number(balance?.balance_days ?? calculatedBalance))
  };
}

// =============================================================
// DATE HELPERS
// =============================================================

// Attendance rows are dated with the UTC date (the attendance RPCs use current_date on a UTC
// database), so every "today" lookup uses the UTC date as well. Clients convert times for display.
function getUtcToday(): string {
  return new Date().toISOString().slice(0, 10);
}

// =============================================================
// ORGANIZATION DATA HANDLER
// =============================================================

async function handleOrganizationData(employee: any): Promise<Response> {
  try {
    const [
      departmentsResult,
      shiftsResult,
      managersResult
    ] = await Promise.all([
      adminClient
        .from("departments")
        .select(`
          id,
          department_name,
          department_code,
          description,
          status
        `)
        .eq("status", "active")
        .order("department_name", { ascending: true }),

      adminClient
        .from("work_shifts")
        .select(`
          id,
          shift_name,
          shift_code,
          start_time,
          end_time,
          break_minutes,
          working_minutes,
          status
        `)
        .eq("status", "active")
        .order("start_time", { ascending: true }),

      adminClient
        .from("employees")
        .select(`
          id,
          employee_id,
          name,
          role,
          status
        `)
        .eq("status", "active")
        .order("name", { ascending: true })
    ]);

    if (departmentsResult.error) throw departmentsResult.error;
    if (shiftsResult.error) throw shiftsResult.error;
    if (managersResult.error) throw managersResult.error;

    return json({
      success: true,
      departments: departmentsResult.data ?? [],
      work_shifts: shiftsResult.data ?? [],
      managers: managersResult.data ?? []
    });

  } catch (error) {
    return json({
      success: false,
      error: "organization_data_failed",
      message: error instanceof Error ? error.message : "Failed to load organization data."
    }, 500);
  }
}

async function handleUpdateEmployeeOrganization(employee: any, body: any): Promise<Response> {
  try {
    await ensureAdmin(employee);

    const employeeId = String(body.employeeId ?? body.employee_id ?? "").trim();
    const reportingManagerId = body.reportingManagerId ?? body.reporting_manager_id ?? null;
    const departmentId = body.departmentId ?? body.department_id ?? null;
    const workShiftId = body.workShiftId ?? body.work_shift_id ?? null;

    if (!employeeId) {
      return json({
        success: false,
        error: "missing_employee_id",
        message: "Employee ID is required."
      }, 400);
    }

    let departmentName: string | null = null;
    if (departmentId) {
      const { data: deptData } = await adminClient
        .from("departments")
        .select("department_name")
        .eq("id", departmentId)
        .maybeSingle();
      if (deptData?.department_name) {
        departmentName = deptData.department_name;
      }
    } else if (body.department) {
      departmentName = String(body.department).trim();
    }

    const updateFields: Record<string, any> = {
      reporting_manager_id: reportingManagerId,
      department_id: departmentId,
      work_shift_id: workShiftId,
      updated_at: new Date().toISOString()
    };
    if (departmentName !== null) {
      updateFields.department = departmentName;
    }

    const isEmpUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(employeeId);
    let updateQuery = adminClient.from("employees").update(updateFields);
    if (isEmpUuid) {
      updateQuery = updateQuery.eq("id", employeeId);
    } else {
      updateQuery = updateQuery.ilike("employee_id", employeeId);
    }
    const { data: updatedEmployee, error: updateError } = await updateQuery
      .select(`
        id,
        employee_id,
        name,
        email,
        role,
        status,
        department,
        reporting_manager_id,
        department_id,
        work_shift_id
      `)
      .single();

    if (updateError) {
      return json({
        success: false,
        error: "employee_organization_update_failed",
        message: updateError.message
      }, 400);
    }

    return json({
      success: true,
      message: "Employee organization details updated successfully.",
      employee: updatedEmployee
    });

  } catch (error) {
    return json({
      success: false,
      error: "employee_organization_update_failed",
      message: error instanceof Error ? error.message : "Failed to update employee organization details."
    }, 500);
  }
}

async function handleUpdateEmployeeRole(employee: any, body: any) {
  ensureSuperAdmin(employee);

  const { employeeId, role } = body;

  if (!employeeId) {
    throw new Error("Employee ID is required");
  }

  if (!["employee", "admin"].includes(role)) {
    throw new Error("Invalid role");
  }

  const { data: targetEmployee, error: targetError } = await adminClient
    .from("employees")
    .select("id, employee_id, name, email, role, status")
    .eq("employee_id", employeeId)
    .maybeSingle();

  if (targetError) throw new Error(targetError.message);
  if (!targetEmployee) throw new Error("Employee not found");
  if (targetEmployee.id === employee.id) throw new Error("You cannot change your own role");
  if (targetEmployee.role === "super_admin") throw new Error("Super admin role cannot be changed here");

  const { data, error } = await adminClient
    .from("employees")
    .update({
      role,
      updated_at: new Date().toISOString()
    })
    .eq("id", targetEmployee.id)
    .select(`
      id,
      employee_id,
      name,
      email,
      role,
      status
    `)
    .single();

  if (error) throw new Error(error.message);

  return json({
    success: true,
    employee: data
  });
}

async function handleUpdateEmployeeId(employee: any, body: any): Promise<Response> {
  try {
    await ensureAdmin(employee);

    const targetId = String(body.targetId || "").trim();
    const newEmployeeId = String(body.newEmployeeId || "").trim();

    if (!targetId) {
      return json({ success: false, message: "Target employee UUID is required." }, 400);
    }

    if (!newEmployeeId) {
      return json({ success: false, message: "New Employee ID is required." }, 400);
    }

    const { data: existing, error: checkError } = await adminClient
      .from("employees")
      .select("id")
      .eq("employee_id", newEmployeeId)
      .maybeSingle();

    if (checkError) {
      return json({ success: false, message: checkError.message }, 500);
    }

    if (existing && existing.id !== targetId) {
      return json({ success: false, message: "Employee ID is already assigned to another employee." }, 400);
    }

    const { data: targetEmployee, error: targetError } = await adminClient
      .from("employees")
      .select("id, employee_id")
      .eq("id", targetId)
      .maybeSingle();

    if (targetError || !targetEmployee) {
      return json({ success: false, message: "Employee not found." }, 404);
    }

    const { error: updateError } = await adminClient
      .from("employees")
      .update({
        employee_id: newEmployeeId,
        updated_at: new Date().toISOString()
      })
      .eq("id", targetId);

    if (updateError) {
      return json({ success: false, message: updateError.message }, 500);
    }

    return json({
      success: true,
      message: "Employee ID updated successfully.",
      employee: {
        id: targetId,
        employee_id: newEmployeeId
      }
    });
  } catch (error) {
    return json({
      success: false,
      message: error instanceof Error ? error.message : "Failed to update Employee ID."
    }, 500);
  }
}

async function handleDeleteEmployee(caller: any, body: any, authUser: any): Promise<Response> {
  try {
    ensureAdmin(caller);

    const targetEmployeeId = String(body.targetEmployeeId ?? body.employeeId ?? body.targetId ?? "").trim();
    const password = String(body.password ?? "").trim();

    if (!targetEmployeeId) {
      return json({
        success: false,
        error: "missing_target_id",
        message: "Target employee ID is required."
      }, 400);
    }

    if (!password) {
      return json({
        success: false,
        error: "missing_password",
        message: "Administrator password is required."
      }, 400);
    }

    // 1. Prevent deleting self
    if (caller.id === targetEmployeeId || caller.employee_id === targetEmployeeId) {
      return json({
        success: false,
        error: "cannot_delete_self",
        message: "You cannot delete your own account."
      }, 400);
    }

    // 2. Fetch the target employee
    const { data: targetEmployee, error: targetError } = await adminClient
      .from("employees")
      .select("id, name, employee_id, role, auth_user_id")
      .eq("id", targetEmployeeId)
      .maybeSingle();

    if (targetError) {
      return json({
        success: false,
        error: "database_error",
        message: targetError.message
      }, 500);
    }

    if (!targetEmployee) {
      return json({
        success: false,
        error: "employee_not_found",
        message: "Employee not found."
      }, 404);
    }

    // 3. Super Admin accounts are protected and cannot be deleted
    if (targetEmployee.role === "super_admin") {
      return json({
        success: false,
        error: "forbidden",
        message: "Super Admin accounts are protected and cannot be deleted."
      }, 403);
    }

    // Payslips and attendance in locked payroll months must be kept: refuse before anything is removed
    const { data: hasPayrollRecords, error: payrollCheckError } = await adminClient.rpc(
      "employee_has_payroll_records",
      { p_employee_id: targetEmployee.id }
    );
    if (payrollCheckError || hasPayrollRecords) {
      if (payrollCheckError) console.error("employee_has_payroll_records failed:", payrollCheckError);
      return json({
        success: false,
        error: "has_payroll_records",
        message: payrollCheckError
          ? "Unable to confirm payroll records for this employee. Please try again."
          : "This employee has issued payslips or locked payroll months and cannot be deleted. Set their status to inactive instead."
      }, 409);
    }

    // 4. Verify calling admin / super admin password
    const adminEmail = caller.email || authUser?.email;
    if (!adminEmail) {
      return json({
        success: false,
        error: "admin_email_missing",
        message: "Administrator email not found for authentication."
      }, 500);
    }

    const { data: authData, error: authError } = await authClient.auth.signInWithPassword({
      email: adminEmail,
      password: password
    });

    if (authError || !authData.user) {
      return json({
        success: false,
        error: "invalid_password",
        message: "The password is wrong."
      }, 401);
    }

    // 5. Password is verified! Perform deletion:
    // Nullify reporting manager references pointing to target
    await adminClient
      .from("employees")
      .update({ reporting_manager_id: null })
      .eq("reporting_manager_id", targetEmployee.id);

    // Delete attendance records
    await adminClient
      .from("attendance")
      .delete()
      .eq("employee_id", targetEmployee.id);

    // Update leaves approved by this employee to null
    await adminClient
      .from("leaves")
      .update({ approved_by: null })
      .eq("approved_by", targetEmployee.id);

    // Delete leaves records
    await adminClient
      .from("leaves")
      .delete()
      .eq("employee_id", targetEmployee.id);

    // Delete leave balance records
    await adminClient
      .from("leave_balance_transactions")
      .delete()
      .eq("employee_id", targetEmployee.id);

    await adminClient
      .from("leave_accruals")
      .delete()
      .eq("employee_id", targetEmployee.id);

    await adminClient
      .from("employee_leave_balances")
      .delete()
      .eq("employee_id", targetEmployee.id);

    // Delete the employee record from public.employees
    const { error: deleteError } = await adminClient
      .from("employees")
      .delete()
      .eq("id", targetEmployee.id);

    if (deleteError) {
      return json({
        success: false,
        error: "delete_failed",
        message: deleteError.message
      }, 500);
    }

    // If the employee has an auth user, delete from auth.users
    if (targetEmployee.auth_user_id) {
      try {
        await adminClient.auth.admin.deleteUser(targetEmployee.auth_user_id);
      } catch (authDelErr) {
        console.warn("Could not delete auth user:", authDelErr);
      }
    }

    return json({
      success: true,
      message: `Employee "${targetEmployee.name}" has been permanently deleted.`
    });

  } catch (error) {
    return json({
      success: false,
      error: "delete_employee_failed",
      message: error instanceof Error ? error.message : "Failed to delete employee."
    }, 500);
  }
}

async function handleSuperAdminChangeEmployeePassword(
  caller: any,
  body: any,
  authUser?: any
) {
  try {
    const role = String(caller?.role ?? "").toLowerCase();
    const isSuperAdmin = role === "super_admin";

    // 1. Strict Super Admin role enforcement
    if (!isSuperAdmin) {
      return json({
        success: false,
        error: "forbidden",
        message: "Only Super Admins have permission to change employee passwords."
      }, 403);
    }

    const targetEmployeeId = String(body.targetEmployeeId ?? body.target_employee_id ?? "").trim();
    const newPassword = String(body.newPassword ?? body.new_password ?? "").trim();
    const adminPassword = String(body.adminPassword ?? body.admin_password ?? body.password ?? "").trim();

    if (!targetEmployeeId) {
      return json({
        success: false,
        error: "missing_target_employee_id",
        message: "Target employee ID is required."
      }, 400);
    }

    if (!newPassword || newPassword.length < 6) {
      return json({
        success: false,
        error: "invalid_new_password",
        message: "New password must be at least 6 characters."
      }, 400);
    }

    if (!adminPassword) {
      return json({
        success: false,
        error: "missing_admin_password",
        message: "Super Admin password is required for 2FA verification."
      }, 400);
    }

    // 2. Fetch target employee (safely checks UUID id, employee_id, and email without throwing PostgREST uuid format errors)
    let targetEmployee: any = null;
    let targetError: any = null;

    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(targetEmployeeId);
    if (isUuid) {
      const res = await adminClient
        .from("employees")
        .select("id, name, employee_id, email, auth_user_id, role")
        .eq("id", targetEmployeeId)
        .maybeSingle();
      targetEmployee = res.data;
      targetError = res.error;
    }

    if (!targetEmployee && !targetError) {
      const res = await adminClient
        .from("employees")
        .select("id, name, employee_id, email, auth_user_id, role")
        .ilike("employee_id", targetEmployeeId)
        .maybeSingle();
      targetEmployee = res.data;
      targetError = res.error;
    }

    if (!targetEmployee && !targetError && targetEmployeeId.includes("@")) {
      const res = await adminClient
        .from("employees")
        .select("id, name, employee_id, email, auth_user_id, role")
        .ilike("email", targetEmployeeId)
        .maybeSingle();
      targetEmployee = res.data;
      targetError = res.error;
    }

    if (targetError) {
      return json({
        success: false,
        error: "database_error",
        message: targetError.message
      }, 500);
    }

    if (!targetEmployee) {
      return json({
        success: false,
        error: "employee_not_found",
        message: "Target employee not found."
      }, 404);
    }

    // 3. 2FA Verification: Verify calling super admin's password against Supabase auth
    const adminEmail = caller.email || authUser?.email;
    if (!adminEmail) {
      return json({
        success: false,
        error: "admin_email_missing",
        message: "Super Admin email not found for authentication."
      }, 500);
    }

    const { data: authData, error: authError } = await authClient.auth.signInWithPassword({
      email: adminEmail.trim().toLowerCase(),
      password: adminPassword
    });

    if (authError || !authData.user) {
      return json({
        success: false,
        error: "invalid_password",
        message: "The password is wrong."
      }, 401);
    }

    // 4. Update the target employee's password in Supabase Auth
    let finalEmail = String(targetEmployee.email ?? "").trim().toLowerCase();
    if (!finalEmail && targetEmployee.employee_id) {
      finalEmail = `${targetEmployee.employee_id.trim().toLowerCase()}@skytrack.internal`;
    }

    let authUserId = targetEmployee.auth_user_id;
    let authUserRecord: any = null;

    if (authUserId) {
      try {
        const { data: existingUser } = await adminClient.auth.admin.getUserById(authUserId);
        if (existingUser?.user) {
          authUserRecord = existingUser.user;
        }
      } catch {
        authUserRecord = null;
      }
    }

    // If auth_user_id was missing or not found in auth.users, search by email
    if (!authUserRecord && finalEmail) {
      try {
        const { data: userList } = await adminClient.auth.admin.listUsers();
        const existingAuth = userList?.users?.find(
          (u: any) => u.email?.toLowerCase() === finalEmail
        );
        if (existingAuth) {
          authUserRecord = existingAuth;
          authUserId = existingAuth.id;
        }
      } catch (e) {
        console.warn("Could not search auth users by email:", e);
      }
    }

    if (authUserRecord && authUserId) {
      const updatePayload: any = {
        password: newPassword,
        email_confirm: true
      };
      if (finalEmail) {
        updatePayload.email = finalEmail;
      }

      const { error: updateError } = await adminClient.auth.admin.updateUserById(
        authUserId,
        updatePayload
      );

      if (updateError) {
        console.warn("Error updating user with email, trying password only:", updateError);
        const { error: retryError } = await adminClient.auth.admin.updateUserById(
          authUserId,
          {
            password: newPassword,
            email_confirm: true
          }
        );

        if (retryError) {
          return json({
            success: false,
            error: "password_update_failed",
            message: retryError.message
          }, 500);
        }
      }

      await adminClient
        .from("employees")
        .update({
          auth_user_id: authUserId,
          email: finalEmail || targetEmployee.email
        })
        .eq("id", targetEmployee.id);
    } else {
      // Create new auth user
      const { data: newAuth, error: createError } = await adminClient.auth.admin.createUser({
        email: finalEmail,
        password: newPassword,
        email_confirm: true
      });

      if (createError || !newAuth?.user) {
        return json({
          success: false,
          error: "auth_user_creation_failed",
          message: createError?.message || "Failed to create authentication user."
        }, 500);
      }

      await adminClient
        .from("employees")
        .update({
          auth_user_id: newAuth.user.id,
          email: finalEmail
        })
        .eq("id", targetEmployee.id);
    }

    if (targetEmployee.id !== caller.id) {
      await createNotification(
        targetEmployee.id,
        "password_changed",
        "Password changed",
        "Your password was changed by an administrator. If you did not expect this, contact HR.",
        { screen: "profile" },
        `S1:${Date.now()}`
      );
    }

    return json({
      success: true,
      message: `Password for ${targetEmployee.name || targetEmployee.employee_id} has been updated successfully.`
    });

  } catch (error) {
    console.error("Super Admin change password error:", error);
    return json({
      success: false,
      error: "change_password_failed",
      message: error instanceof Error ? error.message : "Failed to change employee password."
    }, 500);
  }
}

// =============================================================
// ATTENDANCE / TIME HELPERS
// =============================================================

function formatWorkedDuration(
  checkIn?: string | null,
  checkOut?: string | null,
  storedMinutes?: number | null,
  breakMinutes?: number | null
): string {
  let netMinutes = storedMinutes != null && storedMinutes > 0 ? storedMinutes : 0;

  if (netMinutes <= 0 && checkIn && checkOut) {
    try {
      const startMs = new Date(checkIn).getTime();
      const endMs = new Date(checkOut).getTime();
      const diffMs = Math.max(0, endMs - startMs);
      const totalSec = Math.floor(diffMs / 1000);
      const breakSec = (breakMinutes ?? 0) * 60;
      const netSec = Math.max(0, totalSec - breakSec);

      if (netSec < 60) {
        return netSec > 0 ? `${netSec}s` : "1m";
      }
      netMinutes = Math.round(netSec / 60);
    } catch {
      netMinutes = 0;
    }
  }

  if (netMinutes <= 0) {
    return "1m";
  }

  const hours = Math.floor(netMinutes / 60);
  const minutes = netMinutes % 60;

  if (hours > 0) {
    return `${hours}h ${String(minutes).padStart(2, "0")}m`;
  }
  return `${minutes}m`;
}

function formatDuration(totalMinutes: number): string {
  const safeMinutes = Math.max(0, Math.round(totalMinutes));
  const hours = Math.floor(safeMinutes / 60);
  const minutes = safeMinutes % 60;
  return `${hours}h ${String(minutes).padStart(2, "0")}m`;
}

function formatTime(value: string | null): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;

  return date.toLocaleTimeString("en-IN", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "Asia/Kolkata"
  });
}

function calculateHours(
  checkIn: string | null,
  checkOut: string | null,
  totalBreakSeconds = 0,
  breakStartedAt: string | null = null
): string {
  if (!checkIn) return "0h 00m";

  const start = new Date(checkIn).getTime();
  if (!Number.isFinite(start)) return "0h 00m";

  let end = checkOut ? new Date(checkOut).getTime() : Date.now();

  if (breakStartedAt && !checkOut) {
    const breakStart = new Date(breakStartedAt).getTime();
    if (Number.isFinite(breakStart)) {
      end = breakStart;
    }
  }

  if (!Number.isFinite(end)) return "0h 00m";

  const elapsedSeconds = Math.max(0, Math.floor((end - start) / 1000));
  const netSeconds = Math.max(0, elapsedSeconds - Math.max(0, Number(totalBreakSeconds)));
  const totalMinutes = Math.floor(netSeconds / 60);

  return formatDuration(totalMinutes);
}

// =============================================================
// PROFILE PHOTO MANAGEMENT
// =============================================================

// Any signed-in employee changes their own password: the current password is checked first, and the new one must
// meet the same rules the app shows (8+ characters, upper and lower case, a digit and a symbol).
async function handleChangeOwnPassword(employee: any, body: any, authUser?: any) {
  try {
    const currentPassword = String(body.currentPassword ?? body.current_password ?? "");
    const newPassword = String(body.newPassword ?? body.new_password ?? "");

    if (!currentPassword || !newPassword) {
      return json({
        success: false,
        error: "missing_password",
        message: "Enter your current password and a new password."
      }, 400);
    }

    const meetsPolicy =
      newPassword.length >= 8 &&
      newPassword.length <= 72 &&
      /[a-z]/.test(newPassword) &&
      /[A-Z]/.test(newPassword) &&
      /\d/.test(newPassword) &&
      /[^A-Za-z0-9]/.test(newPassword);
    if (!meetsPolicy) {
      return json({
        success: false,
        error: "weak_password",
        message: "Use at least 8 characters with upper and lower case letters, a number and a symbol."
      }, 400);
    }

    if (newPassword === currentPassword) {
      return json({
        success: false,
        error: "same_password",
        message: "The new password must be different from your current password."
      }, 400);
    }

    const email = String(employee?.email || authUser?.email || "").trim().toLowerCase();
    const authUserId = employee?.auth_user_id || authUser?.id;
    if (!email || !authUserId) {
      return json({
        success: false,
        error: "account_not_configured",
        message: "Your sign-in account is not set up. Please contact your admin."
      }, 400);
    }

    // 400 (not 401) so the app does not read a wrong current password as an expired session
    const { data: verified, error: verifyError } = await authClient.auth.signInWithPassword({
      email,
      password: currentPassword
    });
    if (verifyError || !verified?.user || verified.user.id !== authUserId) {
      return json({
        success: false,
        error: "wrong_current_password",
        message: "Your current password is incorrect."
      }, 400);
    }

    const { error: updateError } = await adminClient.auth.admin.updateUserById(authUserId, {
      password: newPassword
    });
    if (updateError) {
      console.error("Change own password failed:", updateError.message);
      return json({
        success: false,
        error: "password_update_failed",
        message: "Your password could not be changed. Please try again."
      }, 500);
    }

    await createNotification(
      employee.id,
      "password_changed",
      "Password changed",
      "Your SkyTrack password was changed. If this was not you, contact HR immediately.",
      { screen: "profile" },
      `PW:${employee.id}:${Date.now()}`
    );

    return json({
      success: true,
      message: "Your password has been changed."
    });
  } catch (error) {
    console.error("Change own password error:", error);
    return json({
      success: false,
      error: "change_password_failed",
      message: "Your password could not be changed. Please try again."
    }, 500);
  }
}

async function handleUpdateProfilePhoto(employee: any, body: any) {
  try {
    const rawPhoto = body.photo ?? body.profilePhoto ?? body.profile_photo_url ?? null;
    const photo = typeof rawPhoto === "string" && rawPhoto.trim().length > 0 ? rawPhoto.trim() : null;

    // Reject uncompressed payloads larger than 500KB to protect DB storage
    if (photo && photo.length > 500000) {
      return json(
        {
          success: false,
          error: "payload_too_large",
          message: "Profile photo is too large. Image must be compressed before saving."
        },
        400
      );
    }

    const { error: updateError } = await adminClient
      .from("employees")
      .update({
        profile_photo_url: photo,
        updated_at: new Date().toISOString()
      })
      .eq("id", employee.id);

    if (updateError) {
      console.error("Profile photo update error:", updateError);
      return json(
        {
          success: false,
          error: "database_error",
          message: "Failed to update profile photo in database.",
          details: updateError.message
        },
        500
      );
    }

    return json({
      success: true,
      message: photo ? "Profile photo updated successfully." : "Profile photo removed.",
      profilePhotoUrl: photo
    });
  } catch (err) {
    console.error("Unexpected error updating profile photo:", err);
    return json(
      {
        success: false,
        error: "server_error",
        message: err instanceof Error ? err.message : "An unexpected server error occurred."
      },
      500
    );
  }
}

async function handleGetProfile(employee: any) {
  try {
    const { data: emp, error } = await adminClient
      .from("employees")
      .select(`
        id,
        employee_id,
        name,
        email,
        role,
        status,
        created_at,
        joining_date,
        profile_photo_url,
        reporting_manager_id,
        department_id,
        work_shift_id,
        department
      `)
      .eq("id", employee.id)
      .maybeSingle();

    if (error || !emp) {
      return json(
        {
          success: false,
          error: "not_found",
          message: "Employee profile not found."
        },
        404
      );
    }

    const [managerName, departmentName, workShiftName] = await Promise.all([
      resolveReportingManagerName(emp.reporting_manager_id),
      resolveDepartmentName(emp.department_id, emp.department),
      resolveWorkShiftName(emp.work_shift_id)
    ]);

    return json({
      success: true,
      employee: {
        id: emp.id,
        employeeId: emp.employee_id,
        name: emp.name,
        email: emp.email,
        role: emp.role,
        createdAt: emp.created_at,
        joiningDate: emp.joining_date,
        profilePhotoUrl: emp.profile_photo_url || null,
        avatar: emp.profile_photo_url || null,
        managerName: managerName || null,
        manager_name: managerName || null,
        reportingManager: managerName || null,
        reporting_manager_name: managerName || null,
        reportingManagerId: emp.reporting_manager_id || null,
        reporting_manager_id: emp.reporting_manager_id || null,
        departmentName: departmentName || emp.department || null,
        department: departmentName || emp.department || null,
        workShiftName: workShiftName || null,
        work_shift_name: workShiftName || null
      }
    });
  } catch (err) {
    return json(
      {
        success: false,
        error: "server_error",
        message: "Failed to fetch profile."
      },
      500
    );
  }
}

// =============================================================
// ADMIN ATTENDANCE MANAGEMENT (UNDO CHECKOUT & MANUAL PUNCH)
// =============================================================

async function handleAdminUndoCheckout(employee: any, body: any): Promise<Response> {
  try {
    ensureAdmin(employee);

    const targetEmployeeId = String(body.employeeId ?? body.employee_id ?? "").trim();
    const date = String(body.date ?? body.attendance_date ?? getUtcToday()).trim();

    if (!targetEmployeeId) {
      return json({
        success: false,
        error: "missing_employee_id",
        message: "Employee ID is required."
      }, 400);
    }

    const lockedDay = await lockedPayrollMonth(date);
    if (lockedDay) return payrollLockedResponse(lockedDay);

    let employeeDbId = targetEmployeeId;
    const isReqUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(targetEmployeeId);
    if (!isReqUuid) {
      const { data: empRecord } = await adminClient
        .from("employees")
        .select("id")
        .eq("employee_id", targetEmployeeId)
        .maybeSingle();
      if (empRecord?.id) {
        employeeDbId = empRecord.id;
      }
    }

    const { data: attendance, error: findError } = await adminClient
      .from("attendance")
      .select("*")
      .eq("employee_id", employeeDbId)
      .eq("attendance_date", date)
      .maybeSingle();

    if (findError) {
      return json({
        success: false,
        error: "database_error",
        message: findError.message
      }, 500);
    }

    if (!attendance) {
      return json({
        success: false,
        error: "attendance_not_found",
        message: "No attendance record found for this employee on the specified date."
      }, 404);
    }

    // Restore status based on check_in
    let restoredStatus = attendance.status;
    if (attendance.check_in) {
      if (restoredStatus === "absent" || !restoredStatus) {
        restoredStatus = "present";
      }
    }

    const { data: updated, error: updateError } = await adminClient
      .from("attendance")
      .update({
        check_out: null,
        worked_minutes: null,
        status: restoredStatus,
        updated_at: new Date().toISOString()
      })
      .eq("id", attendance.id)
      .select()
      .single();

    if (updateError) {
      return json({
        success: false,
        error: "update_failed",
        message: updateError.message
      }, 500);
    }

    await notifyAttendanceEditedByAdmin(employee, updated?.employee_id, date);

    return json({
      success: true,
      message: "Check-out undone successfully. Employee is now marked in progress.",
      attendance: updated
    });
  } catch (error) {
    console.error("handleAdminUndoCheckout error:", error);
    return json({
      success: false,
      error: "server_error",
      message: error instanceof Error ? error.message : "Failed to undo check-out."
    }, 500);
  }
}

/**
 * Admin correction of a day's break time.
 *
 * Used when an employee forgot to select "Resume work" (or End break) and reports their real break
 * length. The admin enters the TOTAL break for that day. Any break still running is closed, so the
 * employee is no longer stuck "On Break" and can check out. Worked minutes are recalculated when
 * the day already has a check-out.
 */
async function handleAdminSetBreak(employee: any, body: any): Promise<Response> {
  const role = String(employee?.role || "").toLowerCase();
  if (role !== "admin" && role !== "super_admin") {
    return json({ success: false, error: "forbidden", message: "Only administrators can change break time." }, 400);
  }

  try {
    const targetEmployeeId = String(body.employeeId ?? body.employee_id ?? "").trim();
    const date = String(body.date ?? body.attendance_date ?? "").trim();
    // Either a new total ("breakMinutes") or a change to the current total ("adjustMinutes", + or -).
    const hasAdjust = body.adjustMinutes !== undefined && body.adjustMinutes !== null;
    const requestedTotal = Number(body.breakMinutes ?? body.break_minutes);
    const adjustMinutes = Number(body.adjustMinutes);

    if (!targetEmployeeId || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return json({ success: false, error: "invalid_request", message: "Employee and date are required." }, 400);
    }
    if (hasAdjust) {
      if (!Number.isInteger(adjustMinutes) || adjustMinutes === 0 || Math.abs(adjustMinutes) > 720) {
        return json({ success: false, error: "invalid_adjust_minutes", message: "Enter a change between 1 and 720 minutes." }, 400);
      }
    } else if (!Number.isInteger(requestedTotal) || requestedTotal < 0 || requestedTotal > 720) {
      return json({ success: false, error: "invalid_break_minutes", message: "Break must be a whole number of minutes between 0 and 720." }, 400);
    }

    let employeeDbId = targetEmployeeId;
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(targetEmployeeId)) {
      const { data: empRecord } = await adminClient
        .from("employees").select("id").eq("employee_id", targetEmployeeId).maybeSingle();
      if (empRecord?.id) employeeDbId = empRecord.id;
    }

    const { data: attendance, error: findError } = await adminClient
      .from("attendance").select("*")
      .eq("employee_id", employeeDbId).eq("attendance_date", date).maybeSingle();
    if (findError) {
      return json({ success: false, error: "database_error", message: findError.message }, 500);
    }
    if (!attendance || !attendance.check_in) {
      return json({ success: false, error: "attendance_not_found", message: "There is no check-in for this employee on that date. Set the check-in first." }, 404);
    }

    const currentBreakMinutes = attendance.break_minutes ??
      (attendance.total_break_seconds ? Math.round(attendance.total_break_seconds / 60) : 0);
    const breakMinutes = hasAdjust ? currentBreakMinutes + adjustMinutes : requestedTotal;
    if (breakMinutes < 0) {
      return json({
        success: false,
        error: "break_below_zero",
        message: `Can't remove ${Math.abs(adjustMinutes)} minutes: only ${currentBreakMinutes} minutes of break are recorded.`,
      }, 400);
    }

    // A break cannot be longer than the time the person was checked in.
    const nowIso = new Date().toISOString();
    const endIso = attendance.check_out ?? nowIso;
    const spanMinutes = Math.floor((new Date(endIso).getTime() - new Date(attendance.check_in).getTime()) / 60000);
    if (breakMinutes > Math.max(0, spanMinutes)) {
      return json({
        success: false,
        error: "break_exceeds_shift",
        message: `Break can't be longer than the time checked in (${Math.max(0, spanMinutes)} minutes).`,
      }, 400);
    }

    // Close any break left running, so the employee is no longer stuck on break.
    const { data: breakRows } = await adminClient
      .from("attendance_breaks").select("id, break_end, break_minutes")
      .eq("attendance_id", attendance.id).order("break_start", { ascending: true });
    const rows = breakRows ?? [];
    const closedTotal = rows.filter((r: any) => r.break_end).reduce((sum: number, r: any) => sum + Number(r.break_minutes ?? 0), 0);
    // Decided before anything is written, so later updates cannot change the answer.
    const openRows = rows.filter((r: any) => !r.break_end);
    const wasOnBreak = openRows.length > 0 || Boolean(attendance.break_started_at);
    let remaining = Math.max(0, breakMinutes - closedTotal);
    for (const row of openRows) {
      const { error: closeError } = await adminClient
        .from("attendance_breaks")
        .update({ break_end: endIso, break_minutes: remaining, updated_at: nowIso })
        .eq("id", row.id);
      if (closeError) {
        return json({ success: false, error: "update_failed", message: closeError.message }, 500);
      }
      remaining = 0;
    }

    let workedMinutes: number | null = attendance.worked_minutes ?? null;
    if (attendance.check_out) {
      workedMinutes = Math.max(0, spanMinutes - breakMinutes);
    }

    const previousBreakMinutes = currentBreakMinutes;

    const { data: updated, error: updateError } = await adminClient
      .from("attendance")
      .update({
        break_minutes: breakMinutes,
        total_break_seconds: breakMinutes * 60,
        break_started_at: null,
        worked_minutes: workedMinutes,
        updated_at: nowIso,
      })
      .eq("id", attendance.id)
      .select()
      .single();
    if (updateError) {
      return json({ success: false, error: "update_failed", message: updateError.message }, 500);
    }

    console.log(`admin_set_break: ${employee?.employee_id ?? employee?.id} set break for attendance ${attendance.id} ` +
      `(${date}) from ${previousBreakMinutes} to ${breakMinutes} min; open breaks closed: ${openRows.length}`);
    await notifyAttendanceEditedByAdmin(employee, updated?.employee_id ?? attendance.employee_id, date);

    return json({
      success: true,
      message: "Break time updated.",
      previousBreakMinutes,
      breakMinutes,
      closedOpenBreak: wasOnBreak,
      attendance: updated,
    });
  } catch (error) {
    console.error("handleAdminSetBreak error:", error);
    return json({ success: false, error: "server_error", message: error instanceof Error ? error.message : "Failed to update break time." }, 500);
  }
}

async function handleAdminManualAttendance(employee: any, body: any): Promise<Response> {
  try {
    ensureAdmin(employee);

    const targetEmployeeId = String(body.employeeId ?? body.employee_id ?? "").trim();
    const date = String(body.date ?? body.attendance_date ?? getUtcToday()).trim();
    const rawCheckIn = body.checkIn ?? body.check_in;
    const rawCheckOut = body.checkOut ?? body.check_out;

    if (!targetEmployeeId) {
      return json({
        success: false,
        error: "missing_employee_id",
        message: "Employee ID is required."
      }, 400);
    }

    const lockedDay = await lockedPayrollMonth(date);
    if (lockedDay) return payrollLockedResponse(lockedDay);

    let employeeDbId = targetEmployeeId;
    const isReqUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(targetEmployeeId);
    if (!isReqUuid) {
      const { data: empRecord } = await adminClient
        .from("employees")
        .select("id")
        .eq("employee_id", targetEmployeeId)
        .maybeSingle();
      if (empRecord?.id) {
        employeeDbId = empRecord.id;
      }
    }

    const { data: existing } = await adminClient
      .from("attendance")
      .select("*")
      .eq("employee_id", employeeDbId)
      .eq("attendance_date", date)
      .maybeSingle();

    const finalCheckIn = rawCheckIn !== undefined ? rawCheckIn : existing?.check_in ?? null;
    const finalCheckOut = rawCheckOut !== undefined ? rawCheckOut : existing?.check_out ?? null;

    let workedMinutes: number | null = null;
    if (finalCheckIn && finalCheckOut) {
      const breakSec = existing?.total_break_seconds ?? (existing?.break_minutes ? existing.break_minutes * 60 : 0);
      const inMs = new Date(finalCheckIn).getTime();
      const outMs = new Date(finalCheckOut).getTime();
      if (outMs > inMs) {
        workedMinutes = Math.max(0, Math.floor((outMs - inMs) / 60000) - Math.round(breakSec / 60));
      }
    }

    // Late / on-time is decided in the database (attendance_late_mark trigger) from the
    // employee's shift whenever the check-in is set or changed.
    let status = body.status || existing?.status || "present";
    if (finalCheckIn && status === "absent") {
      status = "present";
    }

    let resultRecord: any;
    if (existing) {
      const { data: updated, error: updateError } = await adminClient
        .from("attendance")
        .update({
          check_in: finalCheckIn,
          check_out: finalCheckOut,
          worked_minutes: workedMinutes,
          status,
          updated_at: new Date().toISOString()
        })
        .eq("id", existing.id)
        .select()
        .single();

      if (updateError) {
        if (isPayrollLockError(updateError)) return payrollLockErrorResponse(updateError);
        return json({ success: false, error: "update_failed", message: updateError.message }, 500);
      }
      resultRecord = updated;
    } else {
      const { data: inserted, error: insertError } = await adminClient
        .from("attendance")
        .insert({
          employee_id: employeeDbId,
          attendance_date: date,
          check_in: finalCheckIn,
          check_out: finalCheckOut,
          worked_minutes: workedMinutes,
          status: status || "present",
          break_minutes: 0,
          total_break_seconds: 0,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString()
        })
        .select()
        .single();

      if (insertError) {
        if (isPayrollLockError(insertError)) return payrollLockErrorResponse(insertError);
        return json({ success: false, error: "insert_failed", message: insertError.message }, 500);
      }
      resultRecord = inserted;
    }

    // Re-read so the response includes the status set by the late-mark trigger
    const { data: refreshed } = await adminClient
      .from("attendance")
      .select("*")
      .eq("id", resultRecord.id)
      .maybeSingle();

    await notifyAttendanceEditedByAdmin(employee, resultRecord.employee_id, date);

    return json({
      success: true,
      message: "Attendance recorded successfully.",
      attendance: refreshed ?? resultRecord
    });
  } catch (error) {
    console.error("handleAdminManualAttendance error:", error);
    return json({
      success: false,
      error: "server_error",
      message: error instanceof Error ? error.message : "Failed to record attendance."
    }, 500);
  }
}

// =============================================================
// NOTIFICATIONS (docs/NOTIFICATIONS.md)
// public.notifications rows come from database triggers, the pg_cron tick (notifications_tick) and the
// hooks below. Employee rows are pushed to phones through Firebase Cloud Messaging by
// notifications_dispatch, which pg_cron calls with the shared dispatch secret. Admin rows are shown only
// in the web bell panel. Every hook is best effort: a notification failure never fails the action.
// =============================================================

const NOTIFICATION_LIMITS = {
  pageSize: 30,
  maxPageSize: 100,
  maxPushAttempts: 3,
  dispatchBatch: 100,
  maxDevicesPerEmployee: 5,
  maxIdsPerRequest: 200
};
const NOTIFICATION_TYPE_PATTERN = /^[a-z_]{1,40}$/;

async function createNotification(
  recipientId: string,
  type: string,
  title: string,
  body: string,
  data: Record<string, unknown>,
  dedupeKey: string
): Promise<void> {
  try {
    const { error } = await adminClient.rpc("notify", {
      p_recipient: recipientId,
      p_audience: "employee",
      p_type: type,
      p_title: title,
      p_body: body,
      p_data: data,
      p_dedupe: dedupeKey
    });
    if (error) {
      console.error(`notify ${type} error:`, error);
    }
  } catch (err) {
    console.error(`notify ${type} failed:`, err);
  }
}

// A3 / A4: late check-in and "one more late mark" (decided in the database from the late mark)
async function notifyLateCheckIn(employeeId: string): Promise<void> {
  try {
    const { error } = await adminClient.rpc("notify_late_check_in", { p_employee_id: employeeId });
    if (error) {
      console.error("notify_late_check_in error:", error);
    }
  } catch (err) {
    console.error("notify_late_check_in failed:", err);
  }
}

// A9: an admin entered or changed the employee's attendance
async function notifyAttendanceEditedByAdmin(admin: any, recipientId: string | null | undefined, date: string) {
  if (!recipientId || recipientId === admin.id || !isValidIsoDate(date)) {
    return;
  }
  const label = new Date(`${date}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
  // One notification per day edited within 10 minutes, so a series of corrections is not repeated
  const bucket = Math.floor(Date.now() / 600000);
  await createNotification(
    recipientId,
    "attendance_updated",
    "Attendance updated",
    `Your attendance for ${label} was updated by an admin.`,
    { screen: "monthly", date },
    `A9:${date}:${bucket}`
  );
}

function formatNotification(row: any) {
  return {
    id: row.id,
    type: row.type,
    title: row.title,
    body: row.body,
    data: row.data ?? {},
    createdAt: row.created_at,
    readAt: row.read_at ?? null
  };
}

// Employees read their own notifications; admins can also read the admin feed (audience "admin")
function resolveNotificationAudience(employee: any, body: any): "employee" | "admin" | null {
  const audience = String(body?.audience ?? "employee");
  if (audience === "employee") return "employee";
  if (audience === "admin" && isAdminRole(employee)) return "admin";
  return null;
}

function parseNotificationTypes(value: unknown): string[] | null {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > 50) return null;
  const types = value.map((t) => String(t));
  return types.every((t) => NOTIFICATION_TYPE_PATTERN.test(t)) ? types : null;
}

async function handleNotificationsList(employee: any, body: any): Promise<Response> {
  const audience = resolveNotificationAudience(employee, body);
  if (!audience) {
    return json({ success: false, error: "forbidden", message: "Only administrators can read admin notifications." }, 403);
  }
  const excludeTypes = parseNotificationTypes(body?.excludeTypes);
  if (excludeTypes === null) {
    return json({ success: false, error: "invalid_request", message: "excludeTypes must be a list of notification types." }, 400);
  }
  const requested = Number(body?.limit ?? NOTIFICATION_LIMITS.pageSize);
  const limit = Number.isInteger(requested) && requested > 0
    ? Math.min(requested, NOTIFICATION_LIMITS.maxPageSize)
    : NOTIFICATION_LIMITS.pageSize;
  const before = body?.before ? String(body.before) : null;
  if (before && Number.isNaN(Date.parse(before))) {
    return json({ success: false, error: "invalid_request", message: "before must be a timestamp." }, 400);
  }

  let listQuery = adminClient
    .from("notifications")
    .select("id, type, title, body, data, created_at, read_at")
    .eq("recipient_id", employee.id)
    .eq("audience", audience)
    .order("created_at", { ascending: false })
    .limit(limit + 1);
  let unreadQuery = adminClient
    .from("notifications")
    .select("id", { count: "exact", head: true })
    .eq("recipient_id", employee.id)
    .eq("audience", audience)
    .is("read_at", null);
  if (excludeTypes.length > 0) {
    const list = `(${excludeTypes.join(",")})`;
    listQuery = listQuery.not("type", "in", list);
    unreadQuery = unreadQuery.not("type", "in", list);
  }
  if (before) {
    listQuery = listQuery.lt("created_at", new Date(before).toISOString());
  }

  const [{ data, error }, { count, error: countError }] = await Promise.all([listQuery, unreadQuery]);
  if (error || countError) {
    console.error("notifications_list error:", error ?? countError);
    return json({ success: false, error: "database_error", message: "Unable to load notifications." }, 500);
  }

  const rows = data ?? [];
  return privateJson({
    success: true,
    notifications: rows.slice(0, limit).map(formatNotification),
    unreadCount: count ?? 0,
    hasMore: rows.length > limit
  });
}

async function handleNotificationsMarkRead(employee: any, body: any): Promise<Response> {
  const audience = resolveNotificationAudience(employee, body);
  if (!audience) {
    return json({ success: false, error: "forbidden", message: "Only administrators can read admin notifications." }, 403);
  }
  const all = body?.all === true;
  const ids = Array.isArray(body?.ids) ? body.ids.map((id: unknown) => String(id)) : [];
  if (!all && (ids.length === 0 || ids.length > NOTIFICATION_LIMITS.maxIdsPerRequest || !ids.every((id: string) => UUID_PATTERN.test(id)))) {
    return json({ success: false, error: "invalid_request", message: "Send notification ids or all: true." }, 400);
  }

  let query = adminClient
    .from("notifications")
    .update({ read_at: new Date().toISOString() })
    .eq("recipient_id", employee.id)
    .eq("audience", audience)
    .is("read_at", null);
  if (!all) {
    query = query.in("id", ids);
  }
  const { data, error } = await query.select("id");
  if (error) {
    console.error("notifications_mark_read error:", error);
    return json({ success: false, error: "database_error", message: "Unable to update notifications." }, 500);
  }
  return json({ success: true, updated: (data ?? []).length });
}

async function handleDeviceRegister(employee: any, body: any): Promise<Response> {
  const token = String(body?.token ?? "").trim();
  const platform = String(body?.platform ?? "android").trim().toLowerCase();
  const appVersion = body?.appVersion ?? body?.app_version;
  if (token.length < 20 || token.length > 4096 || /\s/.test(token)) {
    return json({ success: false, error: "invalid_token", message: "A valid device token is required." }, 400);
  }
  if (platform !== "android") {
    return json({ success: false, error: "invalid_platform", message: "Only Android devices are supported." }, 400);
  }
  if (appVersion !== undefined && appVersion !== null && (typeof appVersion !== "string" || appVersion.length > 40)) {
    return json({ success: false, error: "invalid_request", message: "appVersion must be text up to 40 characters." }, 400);
  }

  const now = new Date().toISOString();
  // A phone signed in by another employee moves to that employee
  const { error } = await adminClient
    .from("device_tokens")
    .upsert({
      token,
      employee_id: employee.id,
      platform,
      app_version: appVersion ?? null,
      last_seen_at: now
    }, { onConflict: "token" });
  if (error) {
    console.error("device_register error:", error);
    return json({ success: false, error: "database_error", message: "Unable to register this device." }, 500);
  }

  // Keep only the most recent devices per employee
  const { data: devices } = await adminClient
    .from("device_tokens")
    .select("token")
    .eq("employee_id", employee.id)
    .order("last_seen_at", { ascending: false });
  const stale = (devices ?? []).slice(NOTIFICATION_LIMITS.maxDevicesPerEmployee).map((d: any) => d.token);
  if (stale.length > 0) {
    await adminClient.from("device_tokens").delete().in("token", stale);
  }

  return json({ success: true });
}

async function handleDeviceUnregister(employee: any, body: any): Promise<Response> {
  const token = String(body?.token ?? "").trim();
  if (!token) {
    return json({ success: false, error: "invalid_token", message: "A device token is required." }, 400);
  }
  const { error } = await adminClient
    .from("device_tokens")
    .delete()
    .eq("token", token)
    .eq("employee_id", employee.id);
  if (error) {
    console.error("device_unregister error:", error);
    return json({ success: false, error: "database_error", message: "Unable to unregister this device." }, 500);
  }
  return json({ success: true });
}

// ---------- Push delivery (Firebase Cloud Messaging HTTP v1) ----------

function constantTimeEqual(a: string, b: string): boolean {
  const left = new TextEncoder().encode(a);
  const right = new TextEncoder().encode(b);
  let diff = left.length ^ right.length;
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    diff |= (left[i] ?? 0) ^ (right[i] ?? 0);
  }
  return diff === 0;
}

type FcmAccount = { projectId: string; clientEmail: string; privateKey: string; tokenUri: string };

// Returns the service account, or what is wrong with the secret (never its content)
function readFcmAccount(): { account: FcmAccount | null; problem: string | null } {
  const raw = Deno.env.get("FCM_SERVICE_ACCOUNT_JSON")?.trim();
  if (!raw) return { account: null, problem: "fcm_not_configured" };
  let parsed: any;
  try {
    parsed = JSON.parse(raw);
    // Also accept the JSON pasted as a quoted string
    if (typeof parsed === "string") parsed = JSON.parse(parsed);
  } catch {
    return { account: null, problem: "fcm_secret_invalid_json" };
  }
  const missing = ["project_id", "client_email", "private_key"].filter((k) => !parsed?.[k]);
  if (missing.length > 0) {
    return { account: null, problem: `fcm_secret_missing_${missing.join("_")}` };
  }
  return {
    account: {
      projectId: parsed.project_id,
      clientEmail: parsed.client_email,
      privateKey: parsed.private_key,
      tokenUri: parsed.token_uri || "https://oauth2.googleapis.com/token"
    },
    problem: null
  };
}

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

let fcmAccessToken: { value: string; expiresAt: number } | null = null;

async function getFcmAccessToken(account: FcmAccount): Promise<string> {
  if (fcmAccessToken && fcmAccessToken.expiresAt > Date.now() + 60000) {
    return fcmAccessToken.value;
  }

  const pem = account.privateKey.replace(/-----[^-]+-----/g, "").replace(/\s+/g, "");
  const der = Uint8Array.from(atob(pem), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey(
    "pkcs8",
    der,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const now = Math.floor(Date.now() / 1000);
  const encoder = new TextEncoder();
  const header = base64UrlEncode(encoder.encode(JSON.stringify({ alg: "RS256", typ: "JWT" })));
  const claims = base64UrlEncode(encoder.encode(JSON.stringify({
    iss: account.clientEmail,
    scope: "https://www.googleapis.com/auth/firebase.messaging",
    aud: account.tokenUri,
    iat: now,
    exp: now + 3600
  })));
  const signature = new Uint8Array(
    await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, encoder.encode(`${header}.${claims}`))
  );
  const assertion = `${header}.${claims}.${base64UrlEncode(signature)}`;

  const response = await fetch(account.tokenUri, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion
    })
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || !result.access_token) {
    throw new Error(`FCM auth failed (${response.status}): ${result.error_description ?? result.error ?? "no token"}`);
  }
  fcmAccessToken = {
    value: result.access_token,
    expiresAt: Date.now() + Number(result.expires_in ?? 3600) * 1000
  };
  return fcmAccessToken.value;
}

type PushResult = "sent" | "invalid_token" | "retry";

async function sendFcmMessage(
  account: FcmAccount,
  accessToken: string,
  token: string,
  row: any,
  employeeCode: string
): Promise<{ result: PushResult; detail?: string }> {
  // Data-only message: the app decides whether to show it (the in-app notification setting, and only
  // while this employee is signed in on the phone)
  const data: Record<string, string> = {
    id: String(row.id),
    employee: employeeCode,
    type: String(row.type),
    title: String(row.title),
    body: String(row.body),
    screen: String(row.data?.screen ?? "home")
  };
  const response = await fetch(`https://fcm.googleapis.com/v1/projects/${account.projectId}/messages:send`, {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${accessToken}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      message: {
        token,
        data,
        android: { priority: "HIGH", ttl: "21600s" }
      }
    })
  });
  if (response.ok) {
    return { result: "sent" };
  }
  const payload = await response.json().catch(() => ({}));
  const codes: string[] = (payload?.error?.details ?? []).map((d: any) => d?.errorCode).filter(Boolean);
  const detail = `${response.status} ${codes.join(",") || payload?.error?.status || ""}`.trim();
  if (codes.includes("UNREGISTERED") || (response.status === 400 && codes.includes("INVALID_ARGUMENT"))) {
    return { result: "invalid_token", detail };
  }
  if (response.status === 401) {
    fcmAccessToken = null;
  }
  return { result: "retry", detail };
}

async function handleNotificationsDispatch(req: Request): Promise<Response> {
  const secret = Deno.env.get("NOTIFICATIONS_DISPATCH_SECRET") ?? "";
  const provided = req.headers.get("x-skytrack-dispatch-secret") ?? "";
  if (secret.length < 16 || !constantTimeEqual(provided, secret)) {
    return json({ success: false, error: "forbidden", message: "Not allowed." }, 403);
  }

  const { data: claimed, error } = await adminClient.rpc("claim_push_notifications", {
    p_limit: NOTIFICATION_LIMITS.dispatchBatch
  });
  if (error) {
    console.error("claim_push_notifications error:", error);
    return json({ success: false, error: "database_error", message: "Unable to read pending notifications." }, 500);
  }
  const rows: any[] = claimed ?? [];
  if (rows.length === 0) {
    return json({ success: true, sent: 0, skipped: 0, failed: 0 });
  }

  const finish = (ids: string[], status: string, pushError: string | null) =>
    ids.length === 0
      ? Promise.resolve()
      : adminClient
        .from("notifications")
        .update({
          push_status: status,
          push_error: pushError,
          ...(status === "sent" ? { pushed_at: new Date().toISOString() } : {})
        })
        .in("id", ids)
        .then(({ error: updateError }) => {
          if (updateError) console.error("notification status update error:", updateError);
        });

  const { account, problem } = readFcmAccount();
  if (!account) {
    console.error("Push not sent:", problem);
    await finish(rows.map((r) => r.id), "skipped", problem);
    return json({ success: true, sent: 0, skipped: rows.length, failed: 0, reason: problem });
  }

  const recipientIds = Array.from(new Set(rows.map((r) => r.recipient_id)));
  const { data: devices } = await adminClient
    .from("device_tokens")
    .select("token, employee_id")
    .in("employee_id", recipientIds);
  const { data: recipients } = await adminClient
    .from("employees")
    .select("id, employee_id")
    .in("id", recipientIds);
  const codeByEmployee = new Map<string, string>((recipients ?? []).map((e: any) => [e.id, String(e.employee_id ?? "")]));
  const tokensByEmployee = new Map<string, string[]>();
  for (const device of devices ?? []) {
    const list = tokensByEmployee.get(device.employee_id) ?? [];
    list.push(device.token);
    tokensByEmployee.set(device.employee_id, list);
  }

  let accessToken: string;
  try {
    accessToken = await getFcmAccessToken(account);
  } catch (err) {
    console.error(err);
    const message = err instanceof Error ? err.message.slice(0, 300) : "fcm_auth_failed";
    // Leave them pending (retried after the claim lapses) until the attempt limit
    await finish(rows.filter((r) => r.push_attempts >= NOTIFICATION_LIMITS.maxPushAttempts).map((r) => r.id), "failed", message);
    await finish(rows.filter((r) => r.push_attempts < NOTIFICATION_LIMITS.maxPushAttempts).map((r) => r.id), "pending", message);
    return json({ success: false, error: "fcm_auth_failed", message: "Push service authentication failed." }, 502);
  }

  const sent: string[] = [];
  const noDevice: string[] = [];
  const failed: string[] = [];
  const retry: string[] = [];
  const invalidTokens = new Set<string>();
  let lastError: string | null = null;

  for (const row of rows) {
    const tokens = (tokensByEmployee.get(row.recipient_id) ?? []).filter((t) => !invalidTokens.has(t));
    if (tokens.length === 0) {
      noDevice.push(row.id);
      continue;
    }
    let delivered = false;
    let retryable = false;
    for (const token of tokens) {
      try {
        const { result, detail } = await sendFcmMessage(account, accessToken, token, row, codeByEmployee.get(row.recipient_id) ?? "");
        if (result === "sent") delivered = true;
        if (result === "invalid_token") invalidTokens.add(token);
        if (result === "retry") {
          retryable = true;
          lastError = detail ?? null;
        }
      } catch (err) {
        retryable = true;
        lastError = err instanceof Error ? err.message.slice(0, 300) : "send_failed";
      }
    }
    if (delivered) sent.push(row.id);
    else if (!retryable) noDevice.push(row.id);
    else if (row.push_attempts >= NOTIFICATION_LIMITS.maxPushAttempts) failed.push(row.id);
    else retry.push(row.id);
  }

  if (invalidTokens.size > 0) {
    await adminClient.from("device_tokens").delete().in("token", Array.from(invalidTokens));
  }
  await Promise.all([
    finish(sent, "sent", null),
    finish(noDevice, "skipped", "no_device"),
    finish(failed, "failed", lastError),
    finish(retry, "pending", lastError)
  ]);

  return json({ success: true, sent: sent.length, skipped: noDevice.length, failed: failed.length, retrying: retry.length });
}

// =============================================================
// JSON RESPONSE
// =============================================================

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json"
    }
  });
}