-- Multi-site payroll: put a person's advance / shirt deductions on the site row
-- with the most income first, instead of the lowest source_row first.
-- Before, a small site row that happened to have a lower row number was
-- drained to 0 first (ศุภเกียรติ ธค69: ภูเขียว got 774.06 of a 5,500 advance
-- meant for โกสุมพิสัย). Per-person totals are unchanged; only the split moves.
CREATE OR REPLACE FUNCTION public.payroll_rebalance_employee_deductions(p_profile_id bigint, p_source_month text, p_advance numeric, p_shirt numeric)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_advance numeric := greatest(coalesce(p_advance,0),0);
  v_shirt numeric := greatest(coalesce(p_shirt,0),0);
  v_open boolean := public.payroll_month_is_open(p_source_month);
  v_total_available numeric := 0; v_remaining numeric; v_available numeric; v_apply numeric; v_first bigint; r record;
begin
  select coalesce(sum(greatest(coalesce(gross_amount,0) + coalesce(special_amount,0) - coalesce(withholding_amount,0),0)),0)
    into v_total_available from public.payroll_master_rows
   where profile_id = p_profile_id and source_month = p_source_month and is_active = true;
  if not v_open and v_advance + v_shirt > v_total_available + 0.005 then raise exception 'DEDUCTIONS_EXCEED_INCOME'; end if;

  select id into v_first from public.payroll_master_rows
   where profile_id = p_profile_id and source_month = p_source_month and is_active = true
   order by greatest(coalesce(gross_amount,0) + coalesce(special_amount,0) - coalesce(withholding_amount,0),0) desc,
            source_row nulls last, id
   limit 1;

  update public.payroll_master_rows set advance_deduction = 0, shirt_cost = 0, updated_at = now()
   where profile_id = p_profile_id and source_month = p_source_month and is_active = true;

  v_remaining := v_advance;
  for r in select id, greatest(coalesce(gross_amount,0) + coalesce(special_amount,0) - coalesce(withholding_amount,0),0) as available
             from public.payroll_master_rows
            where profile_id = p_profile_id and source_month = p_source_month and is_active = true
            order by 2 desc, source_row nulls last, id
  loop
    exit when v_remaining <= 0.005;
    v_apply := least(v_remaining, greatest(coalesce(r.available,0),0));
    if v_apply > 0 then update public.payroll_master_rows set advance_deduction = v_apply, updated_at = now() where id = r.id; v_remaining := v_remaining - v_apply; end if;
  end loop;
  if v_remaining > 0.005 and v_first is not null then
    update public.payroll_master_rows set advance_deduction = coalesce(advance_deduction,0) + v_remaining, updated_at = now() where id = v_first;
  end if;

  v_remaining := v_shirt;
  for r in select id, greatest(coalesce(gross_amount,0) + coalesce(special_amount,0) - coalesce(withholding_amount,0) - coalesce(advance_deduction,0),0) as available
             from public.payroll_master_rows
            where profile_id = p_profile_id and source_month = p_source_month and is_active = true
            order by 2 desc, source_row nulls last, id
  loop
    exit when v_remaining <= 0.005;
    v_apply := least(v_remaining, greatest(coalesce(r.available,0),0));
    if v_apply > 0 then update public.payroll_master_rows set shirt_cost = v_apply, updated_at = now() where id = r.id; v_remaining := v_remaining - v_apply; end if;
  end loop;
  if v_remaining > 0.005 and v_first is not null then
    update public.payroll_master_rows set shirt_cost = coalesce(shirt_cost,0) + v_remaining, updated_at = now() where id = v_first;
  end if;

  return jsonb_build_object('ok', true, 'profile_id', p_profile_id, 'source_month', p_source_month,
    'advance_applied', v_advance, 'shirt_applied', v_shirt, 'available_income', v_total_available);
end;
$function$;
