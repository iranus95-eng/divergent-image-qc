-- Work-site list for the employee Android app (Location Finder / Divergent Field Tools 6.22+).
-- The app calls rpc app_work_sites() on start and falls back to its built-in list.
-- To add a site later: insert a row here (and add the <option> in index.html for ตรวจสอบงาน).
-- 2026-12-31: 31 sites won for 2570 active; the 11 lost sites set is_active=false.
alter table public.sites add column if not exists sort_order int;
select setval(pg_get_serial_sequence('public.sites','id'), (select max(id) from public.sites));

insert into public.sites (site_code, site_name, sort_order, is_active)
values
  ('PHUWIANG', 'การไฟฟ้าส่วนภูมิภาคอำเภอภูเวียง', 1, true),
  ('KRANUAN', 'การไฟฟ้าส่วนภูมิภาคสาขากระนวน', 2, true),
  ('NONGSONGHONG', 'การไฟฟ้าส่วนภูมิภาคสาขาหนองสองห้อง', 3, true),
  ('BANFANG', 'การไฟฟ้าส่วนภูมิภาคอำเภอบ้านฝาง', 4, true),
  ('MANCHAKHIRI', 'การไฟฟ้าส่วนภูมิภาคสาขามัญจาคีรี', 5, true),
  ('CHAIYAPHUM', 'การไฟฟ้าส่วนภูมิภาคจังหวัดชัยภูมิ', 6, true),
  ('PRAKHONCHAI', 'การไฟฟ้าส่วนภูมิภาคสาขาประโคนชัย', 7, true),
  ('PHUTTHAISONG', 'การไฟฟ้าส่วนภูมิภาคสาขาพุทไธสง', 8, true),
  ('SUNGNOEN', 'การไฟฟ้าส่วนภูมิภาคสาขาสูงเนิน', 9, true),
  ('BUAYAI', 'การไฟฟ้าส่วนภูมิภาคอำเภอบัวใหญ่', 10, true),
  ('NONGBUNMAK', 'การไฟฟ้าส่วนภูมิภาคอำเภอหนองบุญมาก', 11, true),
  ('PHON', 'การไฟฟ้าส่วนภูมิภาคสาขาพล', 12, true),
  ('CHUMPHAE', 'การไฟฟ้าส่วนภูมิภาคสาขาชุมแพ', 13, true),
  ('KHONKAEN', 'การไฟฟ้าส่วนภูมิภาคจังหวัดขอนแก่น', 14, true),
  ('NONGRUEA', 'การไฟฟ้าส่วนภูมิภาคสาขาหนองเรือ', 15, true),
  ('BANPHAI', 'การไฟฟ้าส่วนภูมิภาคสาขาบ้านไผ่', 16, true),
  ('YASOTHON', 'การไฟฟ้าส่วนภูมิภาคจังหวัดยโสธร', 17, true),
  ('AMNATCHAROEN', 'การไฟฟ้าส่วนภูมิภาคจังหวัดอำนาจเจริญ', 18, true),
  ('PAKTHONGCHAI', 'การไฟฟ้าส่วนภูมิภาคสาขาปักธงชัย', 19, true),
  ('PHIMAI', 'การไฟฟ้าส่วนภูมิภาคสาขาพิมาย', 20, true),
  ('CHOKCHAI', 'การไฟฟ้าส่วนภูมิภาคสาขาโชคชัย', 21, true),
  ('PAKCHONG', 'การไฟฟ้าส่วนภูมิภาคสาขาปากช่อง', 22, true),
  ('CHAKKARAT', 'การไฟฟ้าส่วนภูมิภาคสาขาจักราช', 23, true),
  ('KHONBURI', 'การไฟฟ้าส่วนภูมิภาคสาขาครบุรี', 24, true),
  ('KORAT3', 'การไฟฟ้าส่วนภูมิภาคสาขาเมืองนครราชสีมา 3', 25, true),
  ('NANGRONG', 'การไฟฟ้าส่วนภูมิภาคสาขานางรอง', 26, true),
  ('SATUEK', 'การไฟฟ้าส่วนภูมิภาคสาขาสตึก', 27, true),
  ('BANKRUAT', 'การไฟฟ้าส่วนภูมิภาคสาขาบ้านกรวด', 28, true),
  ('LAHANSAI', 'การไฟฟ้าส่วนภูมิภาคสาขาละหานทราย', 29, true),
  ('SANGKHA', 'การไฟฟ้าส่วนภูมิภาคสาขาสังขะ', 30, true),
  ('THATUM', 'การไฟฟ้าส่วนภูมิภาคสาขาท่าตูม', 31, true)
on conflict (site_code) do update
  set site_name = excluded.site_name, sort_order = excluded.sort_order, is_active = true, updated_at = now();

update public.sites set is_active = false, updated_at = now()
where site_code in ('UDON','KOSUM','PHUKHIAO','CHATTURAT','KAENGKHRO','NONGKI','KORAT2','CHUMPHUANG','NONTHAI','KANTHARALAK','PRATHAI');

create or replace function public.app_work_sites()
returns table(site_code text, site_name text)
language sql stable security definer set search_path = public as $$
  select s.site_code::text, s.site_name::text
  from public.sites s
  where s.is_active = true
  order by s.sort_order nulls last, s.site_name
$$;
grant execute on function public.app_work_sites() to anon, authenticated;
