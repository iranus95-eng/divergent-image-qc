-- Manual payroll profiles: saving the profile must not rewrite every area row of the batch.
-- The old trigger copied the profile's site_name, rate_per_unit and is_active onto all of the
-- employee's rows in the open batch on every save. That turned a multi-site employee's rows into
-- one site and switched rows the user had removed (is_active=false) back on.
-- Now only the shared fields (name, bank, national ID) are copied; is_active is copied only when
-- the profile's own is_active changes. Site and rate stay per area row (payroll-web-api syncRates).
create or replace function public.sync_manual_payroll_profile_to_master()
returns trigger
language plpgsql
security definer
set search_path = public
as $function$
declare
  next_row integer; existing_nid text; new_nid text; v_month text;
begin
  if coalesce(new.source_month,'') <> 'MANUAL' then return new; end if;
  v_month := public.payroll_current_month();
  new_nid := regexp_replace(coalesce(new.national_id,''),'\D','','g');
  if exists (select 1 from public.payroll_master_rows where profile_id = new.id and source_month = v_month) then
    select national_id into existing_nid from public.payroll_master_rows where profile_id = new.id and source_month = v_month limit 1;
    update public.payroll_master_rows
       set employee_name = new.employee_name, bank_name = new.bank_name, bank_account = new.bank_account,
           is_active = case when tg_op = 'UPDATE' and new.is_active is distinct from old.is_active
                            then new.is_active else is_active end,
           national_id = case
             when length(regexp_replace(coalesce(existing_nid,''),'\D','','g')) = 13 then existing_nid
             when length(new_nid) = 13 then new_nid
             when new.national_id_last4 is not null then '*********'||new.national_id_last4
             else existing_nid end,
           updated_at = now()
     where profile_id = new.id and source_month = v_month;
  elsif tg_op = 'INSERT' then
    select coalesce(max(source_row),0)+1 into next_row from public.payroll_master_rows where source_month = v_month;
    insert into public.payroll_master_rows(source_month,source_row,profile_id,employee_name,national_id,
      bank_name,bank_account,site_name,rate_per_unit,is_active,updated_at)
    values (v_month,next_row,new.id,new.employee_name,
      case when length(new_nid)=13 then new.national_id
           when new.national_id_last4 is not null then '*********'||new.national_id_last4 else null end,
      new.bank_name,new.bank_account,new.site_name,new.rate_per_unit,new.is_active,now());
  end if;
  return new;
end;
$function$;
