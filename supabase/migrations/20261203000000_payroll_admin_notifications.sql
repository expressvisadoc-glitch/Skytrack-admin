-- Migration: 20261203000000_payroll_admin_notifications.sql
-- Description: Salary notifications for admins (web bell panel) and a clearer one for employees.
--   Depends on 20261027010000_payroll_salaries.sql, 20261027030000_payroll_runs.sql and
--   20261028000000_notifications.sql.
--
--   Employees (push + in-app inbox):
--     P5  "Salary updated": now says the new monthly gross and the date it applies from.
--   Admins (web bell panel; type prefix 'payroll_' opens the Payroll page):
--     PA5 payroll_salary_changed   - an employee's salary was added or changed (not sent to the admin who did it)
--     PA3 payroll_payslips_created - a month was locked for the first time: payslips created
--     PA4 payroll_payslips_revised - a reopened month was locked again: payslips revised
--     PA6 payroll_month_reopened   - a locked month was reopened for corrections (with the reason)
--   Every notification is sent at most once per recipient (dedupe key), like the rest of the system.

-- Indian digit grouping (12,34,567) for amounts in messages
CREATE OR REPLACE FUNCTION public.format_inr(p_amount NUMERIC)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT '₹' || CASE
    WHEN p_amount IS NULL THEN '0'
    WHEN round(p_amount) = p_amount THEN to_char(p_amount, 'FM99,99,99,99,999')
    ELSE to_char(p_amount, 'FM99,99,99,99,990.00')
  END;
$$;

-- Like notify_admins, but skips the admin who caused the event (they already know)
CREATE OR REPLACE FUNCTION public.notify_other_admins(
    p_actor UUID, p_type TEXT, p_title TEXT, p_body TEXT, p_data JSONB, p_dedupe TEXT
) RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_admin RECORD;
  v_count INTEGER := 0;
BEGIN
  FOR v_admin IN
    SELECT id FROM public.employees
    WHERE status = 'active' AND role IN ('admin', 'super_admin') AND id IS DISTINCT FROM p_actor
  LOOP
    IF public.notify(v_admin.id, 'admin', p_type, p_title, p_body, p_data, p_dedupe) THEN
      v_count := v_count + 1;
    END IF;
  END LOOP;
  RETURN v_count;
END;
$$;

-- Salary added or changed: the employee (P5) and the other admins (PA5)
CREATE OR REPLACE FUNCTION public.notifications_on_salary()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_name TEXT;
  v_code TEXT;
  v_by TEXT;
  v_from TEXT := to_char(NEW.effective_from, 'FMDD Mon YYYY');
BEGIN
  PERFORM public.notify(NEW.employee_id, 'employee', 'salary_updated', 'Salary updated',
    format('Your monthly salary is now %s, from %s.', public.format_inr(NEW.monthly_gross), v_from),
    jsonb_build_object('screen', 'home'), 'P5:' || NEW.id);

  SELECT name, employee_id INTO v_name, v_code FROM public.employees WHERE id = NEW.employee_id;
  SELECT name INTO v_by FROM public.employees WHERE id = NEW.created_by;
  PERFORM public.notify_other_admins(NEW.created_by, 'payroll_salary_changed', 'Salary updated',
    format('%s (%s): %s a month from %s%s.', COALESCE(v_name, 'An employee'), COALESCE(v_code, '-'),
           public.format_inr(NEW.monthly_gross), v_from,
           CASE WHEN v_by IS NOT NULL THEN ', set by ' || v_by ELSE '' END),
    jsonb_build_object('tab', 'payroll', 'employee_id', v_code), 'PA5:' || NEW.id);
  RETURN NULL;
END;
$$;

-- Month locked (payslips created / revised) or reopened: all admins
CREATE OR REPLACE FUNCTION public.notifications_on_payroll_run_event()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_month TEXT := to_char(NEW.month, 'FMMonth YYYY');
  v_by TEXT;
  v_total NUMERIC;
  v_count INTEGER;
  v_skipped INTEGER := COALESCE(jsonb_array_length(CASE WHEN jsonb_typeof(NEW.skipped) = 'array' THEN NEW.skipped END), 0);
BEGIN
  SELECT name INTO v_by FROM public.employees WHERE id = NEW.actor;

  IF NEW.event = 'locked' THEN
    -- The payslips of this version are already written (the event row is inserted after them)
    SELECT count(*), COALESCE(sum(net_pay), 0) INTO v_count, v_total
    FROM public.payslips WHERE month = NEW.month AND version = NEW.version;

    PERFORM public.notify_admins(
      CASE WHEN NEW.version = 1 THEN 'payroll_payslips_created' ELSE 'payroll_payslips_revised' END,
      CASE WHEN NEW.version = 1 THEN 'Payslips created' ELSE 'Payslips revised' END,
      format('%s%s for %s: %s %s, total net pay %s.%s',
             CASE WHEN NEW.version = 1 THEN 'Payslips created' ELSE 'Payslips revised (version ' || NEW.version || ')' END,
             CASE WHEN v_by IS NOT NULL THEN ' by ' || v_by ELSE '' END,
             v_month, v_count, CASE WHEN v_count = 1 THEN 'employee' ELSE 'employees' END,
             public.format_inr(v_total),
             CASE WHEN v_skipped > 0 THEN format(' %s skipped (no salary or work shift).', v_skipped) ELSE '' END),
      jsonb_build_object('tab', 'payroll', 'month', to_char(NEW.month, 'YYYY-MM')),
      format('PA3:%s:%s', NEW.month, NEW.version));
  ELSIF NEW.event = 'reopened' THEN
    PERFORM public.notify_admins('payroll_month_reopened', 'Payroll reopened',
      format('%s was reopened%s for corrections. Reason: %s', v_month,
             CASE WHEN v_by IS NOT NULL THEN ' by ' || v_by ELSE '' END, COALESCE(NEW.reason, '-')),
      jsonb_build_object('tab', 'payroll', 'month', to_char(NEW.month, 'YYYY-MM')),
      format('PA6:%s:%s', NEW.month, NEW.id));
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS notifications_payroll_run_event ON public.payroll_run_events;
CREATE TRIGGER notifications_payroll_run_event AFTER INSERT ON public.payroll_run_events
FOR EACH ROW EXECUTE FUNCTION public.notifications_on_payroll_run_event();

-- Server-only, like the other notification functions
DO $$
DECLARE
  fn TEXT;
BEGIN
  FOREACH fn IN ARRAY ARRAY[
    'public.notify_other_admins(uuid, text, text, text, jsonb, text)',
    'public.notifications_on_salary()',
    'public.notifications_on_payroll_run_event()'
  ] LOOP
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', fn);
  END LOOP;
END $$;
