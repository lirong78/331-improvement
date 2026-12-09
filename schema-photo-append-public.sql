-- 周度页面补录照片（本周项目免密钥）
-- 在 Supabase SQL Editor 执行一次

create or replace function public.append_entry_photos_public(
  p_entry_id bigint,
  p_before_photos jsonb,
  p_after_photos jsonb
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_entry record;
  v_before_new jsonb;
  v_after_new jsonb;
  v_before jsonb;
  v_after jsonb;
begin
  select * into v_entry from public.entries where id = p_entry_id;
  if v_entry.id is null then
    raise exception '项目不存在';
  end if;
  if v_entry.week <> public.sat_week_key(now()) then
    raise exception '只能补录本周项目';
  end if;

  v_before_new := coalesce(p_before_photos, '[]'::jsonb);
  v_after_new := coalesce(p_after_photos, '[]'::jsonb);
  if jsonb_typeof(v_before_new) <> 'array' or jsonb_typeof(v_after_new) <> 'array' then
    raise exception '照片数据格式不正确';
  end if;
  if exists (
    select 1 from jsonb_array_elements_text(v_before_new) x
    where x !~ '^https://[a-z0-9-]+\.supabase\.co/storage/v1/object/public/photos/[0-9]{4}-[0-9]{2}-[0-9]{2}/'
  ) or exists (
    select 1 from jsonb_array_elements_text(v_after_new) x
    where x !~ '^https://[a-z0-9-]+\.supabase\.co/storage/v1/object/public/photos/[0-9]{4}-[0-9]{2}-[0-9]{2}/'
  ) then
    raise exception '照片地址不正确';
  end if;

  v_before := coalesce(v_entry.before_photos, '[]'::jsonb) || v_before_new;
  v_after := coalesce(v_entry.after_photos, '[]'::jsonb) || v_after_new;
  if jsonb_array_length(v_before) > 4 or jsonb_array_length(v_after) > 4 then
    raise exception '改善前/改善后每组最多 4 张照片';
  end if;

  update public.entries
    set before_photos = v_before, after_photos = v_after
    where id = p_entry_id;

  return jsonb_build_object('before_photos', v_before, 'after_photos', v_after);
end $$;

grant execute on function public.append_entry_photos_public(bigint, jsonb, jsonb) to anon, authenticated;
