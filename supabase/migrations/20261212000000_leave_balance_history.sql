-- Leave balance history: record leave that is added, not only leave that is used.
--
-- Before this, the monthly allocation (+1 casual every month, +1 sick every odd month) only raised
-- employee_leave_balances.allocated_days, so the history in leave_balance_transactions showed
-- deductions and admin adjustments but never the monthly credits.
--
-- 1. The monthly allocation writes an 'accrual' row for every credit it gives (once per month).
-- 2. Past credits are backfilled: one row per monthly run that credited the employee (from the
--    cron history), plus an 'Opening balance' row for leave allocated before the monthly job ran.
-- Safe to run more than once.

-- One credit per employee, leave type and month
CREATE UNIQUE INDEX IF NOT EXISTS leave_balance_transactions_accrual_once
  ON public.leave_balance_transactions (employee_id, leave_type, reference_id)
  WHERE transaction_type = 'accrual';

CREATE INDEX IF NOT EXISTS leave_balance_transactions_employee_created
  ON public.leave_balance_transactions (employee_id, created_at DESC);

CREATE OR REPLACE FUNCTION public.allocate_monthly_employee_leaves()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
    v_month date := date_trunc('month', current_date)::date;
    v_month_label text := trim(to_char(date_trunc('month', current_date), 'FMMonth YYYY'));
    v_reference text := 'ACCRUAL-' || to_char(date_trunc('month', current_date), 'YYYY-MM');
    v_sick_month boolean;
    v_credited integer;
    emp record;
BEGIN
    /*
      Sick leave is allocated every 2 months:
      January, March, May, July, September, November.
    */
    v_sick_month :=
        EXTRACT(MONTH FROM v_month)::integer % 2 = 1;

    FOR emp IN
        SELECT id
        FROM public.employees
        WHERE status = 'active'
    LOOP

        /*
          CASUAL LEAVE
          +1 every month
        */
        INSERT INTO public.employee_leave_balances (
            employee_id,
            leave_type,
            allocated_days,
            adjusted_days,
            used_days,
            last_allocation_month
        )
        VALUES (
            emp.id,
            'casual',
            1,
            0,
            0,
            v_month
        )
        ON CONFLICT (employee_id, leave_type)
        DO UPDATE SET
            allocated_days =
                public.employee_leave_balances.allocated_days + 1,
            last_allocation_month = v_month,
            updated_at = now()
        WHERE
            public.employee_leave_balances.last_allocation_month
            IS DISTINCT FROM v_month;

        GET DIAGNOSTICS v_credited = ROW_COUNT;
        IF v_credited > 0 THEN
            INSERT INTO public.leave_balance_transactions (employee_id, leave_type, transaction_type, days, reference_id, reason)
            VALUES (emp.id, 'casual', 'accrual', 1, v_reference, 'Monthly casual leave for ' || v_month_label)
            ON CONFLICT (employee_id, leave_type, reference_id) WHERE transaction_type = 'accrual' DO NOTHING;
        END IF;


        /*
          SICK LEAVE
          +1 every 2 months
        */
        IF v_sick_month THEN

            INSERT INTO public.employee_leave_balances (
                employee_id,
                leave_type,
                allocated_days,
                adjusted_days,
                used_days,
                last_allocation_month
            )
            VALUES (
                emp.id,
                'sick',
                1,
                0,
                0,
                v_month
            )
            ON CONFLICT (employee_id, leave_type)
            DO UPDATE SET
                allocated_days =
                    public.employee_leave_balances.allocated_days + 1,
                last_allocation_month = v_month,
                updated_at = now()
            WHERE
                public.employee_leave_balances.last_allocation_month
                IS DISTINCT FROM v_month;

            GET DIAGNOSTICS v_credited = ROW_COUNT;
            IF v_credited > 0 THEN
                INSERT INTO public.leave_balance_transactions (employee_id, leave_type, transaction_type, days, reference_id, reason)
                VALUES (emp.id, 'sick', 'accrual', 1, v_reference, 'Sick leave for ' || v_month_label)
                ON CONFLICT (employee_id, leave_type, reference_id) WHERE transaction_type = 'accrual' DO NOTHING;
            END IF;

        END IF;

    END LOOP;
END;
$function$;

-- ---------------------------------------------------------------------------------------------
-- Backfill
-- ---------------------------------------------------------------------------------------------

-- Monthly credits already given: one per successful run of the monthly job that the balance row
-- existed for (or was created by), up to the row's last allocation month.
WITH runs AS (
  SELECT date_trunc('month', d.start_time AT TIME ZONE 'UTC')::date AS month,
         min(d.end_time) AS finished_at
  FROM cron.job_run_details d
  JOIN cron.job j ON j.jobid = d.jobid
  WHERE j.jobname = 'skytrack-monthly-leave-allocation'
    AND d.status = 'succeeded'
  GROUP BY 1
)
INSERT INTO public.leave_balance_transactions (employee_id, leave_type, transaction_type, days, reference_id, reason, created_at)
SELECT b.employee_id,
       b.leave_type,
       'accrual',
       1,
       'ACCRUAL-' || to_char(r.month, 'YYYY-MM'),
       CASE b.leave_type WHEN 'casual' THEN 'Monthly casual leave for ' ELSE 'Sick leave for ' END
         || trim(to_char(r.month, 'FMMonth YYYY')),
       r.month::timestamp AT TIME ZONE 'UTC'
FROM public.employee_leave_balances b
JOIN runs r
  ON b.created_at <= r.finished_at
 AND r.month <= b.last_allocation_month
 AND (b.leave_type = 'casual' OR EXTRACT(MONTH FROM r.month)::integer % 2 = 1)
ON CONFLICT (employee_id, leave_type, reference_id) WHERE transaction_type = 'accrual' DO NOTHING;

-- Leave allocated before the monthly job ran (or set when the employee was added)
INSERT INTO public.leave_balance_transactions (employee_id, leave_type, transaction_type, days, reference_id, reason, created_at)
SELECT b.employee_id,
       b.leave_type,
       'accrual',
       b.allocated_days - coalesce(c.credited, 0),
       'OPENING',
       'Opening balance',
       b.created_at
FROM public.employee_leave_balances b
LEFT JOIN (
  SELECT employee_id, leave_type, sum(days) AS credited
  FROM public.leave_balance_transactions
  WHERE transaction_type = 'accrual' AND reference_id LIKE 'ACCRUAL-%'
  GROUP BY 1, 2
) c ON c.employee_id = b.employee_id AND c.leave_type = b.leave_type
WHERE b.allocated_days - coalesce(c.credited, 0) > 0
ON CONFLICT (employee_id, leave_type, reference_id) WHERE transaction_type = 'accrual' DO NOTHING;
