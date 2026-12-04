-- ============================================================
-- 安全加固 + 滚动保留（默认保留最近 20 周）
-- 说明：
--   * 改善记录只能通过 submit_entry 写入，客户端不能伪造分数
--   * 照片只允许上传到 photos/<周>/ 下，单张 <=5MB，仅 jpg/png/webp
--   * 超过保留周数的项目/评分/照片可由前端自动清理
-- ============================================================
-- 容量优先：照片 <900MB 且数据库 <450MB 时不删任何数据；
-- 接近免费额度时才返回最旧一周，由前端从最旧周开始腾空间。当前周永不删除。
create or replace function public.retention_cutoff()
returns text language plpgsql stable security definer set search_path = public as $$
declare
  v_storage bigint;
  v_db bigint;
  v_oldest text;
  v_current text;
begin
  select coalesce(sum((metadata->>'size')::bigint), 0) into v_storage
  from storage.objects
  where bucket_id = 'photos';
  select pg_database_size(current_database()) into v_db;
  if v_storage < 900 * 1024 * 1024 and v_db < 450 * 1024 * 1024 then
    return '0000-01-01';
  end if;
  select min(week) into v_oldest from public.entries;
  v_current := public.sat_week_key(now());
  if v_oldest is null or v_oldest >= v_current then
    return '0000-01-01';
  end if;
  return v_oldest;
end $$;
grant execute on function public.retention_cutoff() to anon, authenticated;

-- 改善记录改为服务端写入，禁止客户端直接 insert
drop policy if exists entries_insert on public.entries;

create or replace function public.submit_entry(
  p_branch_id bigint,
  p_module_id bigint,
  p_area_id bigint,
  p_project_type_id bigint,
  p_project_name text,
  p_model_no text,
  p_promoter text,
  p_before_content text,
  p_after_content text,
  p_before_photos jsonb,
  p_after_photos jsonb
) returns jsonb language plpgsql security definer set search_path = public as $$
declare
  b record;
  m record;
  a record;
  t record;
  v_week text;
  v_month text;
  v_id bigint;
  v_before jsonb;
  v_after jsonb;
begin
  select id, name into b from public.branches where id = p_branch_id;
  select id, name into m from public.modules where id = p_module_id and branch_id = p_branch_id;
  select id, name into a from public.areas where id = p_area_id and branch_id = p_branch_id;
  select id, name into t from public.project_types where id = p_project_type_id;
  if b.id is null or m.id is null or a.id is null or t.id is null then
    raise exception '分厂/模块/改善区域/项目类型不正确';
  end if;
  if length(trim(coalesce(p_project_name, ''))) = 0 then
    raise exception '项目名称不能为空';
  end if;
  if length(p_project_name) > 120 or length(coalesce(p_model_no, '')) > 50
     or length(coalesce(p_promoter, '')) > 30 then
    raise exception '字段过长';
  end if;
  if length(coalesce(p_before_content, '')) > 2000
     or length(coalesce(p_after_content, '')) > 2000 then
    raise exception '描述过长';
  end if;

  v_before := coalesce(p_before_photos, '[]'::jsonb);
  v_after := coalesce(p_after_photos, '[]'::jsonb);
  if jsonb_typeof(v_before) <> 'array' or jsonb_typeof(v_after) <> 'array'
     or jsonb_array_length(v_before) > 4 or jsonb_array_length(v_after) > 4 then
    raise exception '照片数量不正确';
  end if;
  if exists (
    select 1 from jsonb_array_elements_text(v_before) x
    where x !~ '^https://[a-z0-9-]+\.supabase\.co/storage/v1/object/public/photos/[0-9]{4}-[0-9]{2}-[0-9]{2}/'
  ) or exists (
    select 1 from jsonb_array_elements_text(v_after) x
    where x !~ '^https://[a-z0-9-]+\.supabase\.co/storage/v1/object/public/photos/[0-9]{4}-[0-9]{2}-[0-9]{2}/'
  ) then
    raise exception '照片地址不正确';
  end if;

  v_week := public.sat_week_key(now());
  v_month := to_char(now() at time zone 'Asia/Shanghai', 'YYYY-MM');
  insert into public.entries(
    branch_id, branch_name, module_id, module_name, area_id, area_name,
    project_type_id, project_type_name, person_name, project_name,
    model_no, promoter, before_content, after_content,
    before_photos, after_photos, week, month, avg_score, score_count, final_score
  ) values (
    b.id, b.name, m.id, m.name, a.id, a.name,
    t.id, t.name, '', trim(p_project_name),
    trim(coalesce(p_model_no, '')), trim(coalesce(p_promoter, '')),
    trim(coalesce(p_before_content, '')), trim(coalesce(p_after_content, '')),
    v_before, v_after, v_week, v_month, 0, 0, 0
  ) returning id into v_id;

  return jsonb_build_object('id', v_id, 'week', v_week, 'month', v_month);
end $$;
grant execute on function public.submit_entry(bigint,bigint,bigint,bigint,text,text,text,text,text,jsonb,jsonb) to anon, authenticated;

-- 照片存储：只允许 photos/<周>/文件名，<=5MB，jpg/png/webp
drop policy if exists photos_insert on storage.objects;
create policy photos_insert on storage.objects
  for insert to anon, authenticated
  with check (
    bucket_id = 'photos'
    and name ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}/[A-Za-z0-9._-]+$'
    and coalesce((metadata->>'size')::bigint, 0) between 1 and 5242880
    and coalesce(metadata->>'mimetype', '') in ('image/jpeg', 'image/png', 'image/webp')
  );

-- 只允许删除容量不足时选中的最旧一周照片
drop policy if exists photos_delete_old on storage.objects;
create policy photos_delete_old on storage.objects
  for delete to anon, authenticated
  using (
    bucket_id = 'photos'
    and (storage.foldername(name))[1] <= public.retention_cutoff()
  );

-- 查询容量不足时需要清理的最旧一周照片
create or replace function public.maintenance_old_photos()
returns jsonb language sql stable security definer set search_path = public as $$
  with old as (
    select before_photos, after_photos
    from public.entries
    where week <= public.retention_cutoff()
  ),
  urls as (
    select jsonb_array_elements_text(coalesce(before_photos, '[]'::jsonb)) as u from old
    union all
    select jsonb_array_elements_text(coalesce(after_photos, '[]'::jsonb)) as u from old
  ),
  paths as (
    select regexp_replace(u, '^.*/storage/v1/object/public/photos/', '') as p
    from urls
    where u ~ '/storage/v1/object/public/photos/[0-9]{4}-[0-9]{2}-[0-9]{2}/'
  )
  select jsonb_build_object(
    'cutoff', public.retention_cutoff(),
    'paths', coalesce(jsonb_agg(distinct p), '[]'::jsonb)
  ) from paths;
$$;
grant execute on function public.maintenance_old_photos() to anon, authenticated;

-- 删除容量不足时选中的最旧一周项目、评分、主评分人、评分窗口
create or replace function public.maintenance_purge_old()
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  cut text;
  n int;
begin
  cut := public.retention_cutoff();
  delete from public.entries where week <= cut;
  get diagnostics n = row_count;
  delete from public.scoring_configs where week <= cut;
  delete from public.scoring_sessions where week <= cut;
  return jsonb_build_object('ok', true, 'cutoff', cut, 'deleted_entries', n);
end $$;
grant execute on function public.maintenance_purge_old() to anon, authenticated;

-- 工厂密码修改：禁止与任一分厂密码相同
create or replace function public.change_factory_key(p_key text, p_new text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  h text;
  v_new text;
begin
  select value into h from public.settings where key = 'admin_key_hash';
  if h is null or crypt(coalesce(p_key, ''), h) <> h then
    raise exception '密钥不正确';
  end if;
  v_new := trim(coalesce(p_new, ''));
  if length(v_new) < 4 then
    raise exception '新密钥至少 4 位';
  end if;
  if exists (
    select 1 from public.branch_credentials bc
    where crypt(v_new, bc.key_hash) = bc.key_hash
  ) then
    raise exception '工厂密码不能与分厂密码相同';
  end if;
  update public.settings
  set value = crypt(v_new, gen_salt('bf'))
  where key = 'admin_key_hash';
  return jsonb_build_object('ok', true);
end $$;
grant execute on function public.change_factory_key(text, text) to anon, authenticated;
