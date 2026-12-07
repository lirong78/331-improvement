-- 投入金额 / 改善收益（选填）
-- 在 Supabase SQL Editor 执行一次

alter table public.entries
  add column if not exists invest_amount text not null default '';
alter table public.entries
  add column if not exists benefit text not null default '';

-- 单条提交（保留原 submit_entry，新增 v2 兼容旧页面）
create or replace function public.submit_entry_v2(
  p_branch_id bigint,
  p_module_id bigint,
  p_area_id bigint,
  p_project_type_id bigint,
  p_project_name text,
  p_model_no text,
  p_promoter text,
  p_before_content text,
  p_after_content text,
  p_invest_amount text,
  p_benefit text,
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
  v_invest text;
  v_benefit text;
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

  v_invest := trim(coalesce(p_invest_amount, ''));
  v_benefit := trim(coalesce(p_benefit, ''));
  if length(v_invest) > 100 or length(v_benefit) > 500 then
    raise exception '投入金额/改善收益过长';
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
    project_type_id, project_type_name, project_name,
    model_no, promoter, before_content, after_content, invest_amount, benefit,
    before_photos, after_photos, week, month, avg_score, score_count, final_score
  ) values (
    b.id, b.name, m.id, m.name, a.id, a.name,
    t.id, t.name, trim(p_project_name),
    trim(coalesce(p_model_no, '')), trim(coalesce(p_promoter, '')),
    trim(coalesce(p_before_content, '')), trim(coalesce(p_after_content, '')),
    v_invest, v_benefit,
    v_before, v_after, v_week, v_month, 0, 0, 0
  ) returning id into v_id;

  return jsonb_build_object('id', v_id, 'week', v_week, 'month', v_month);
end $$;
grant execute on function public.submit_entry_v2(bigint,bigint,bigint,bigint,text,text,text,text,text,text,text,jsonb,jsonb) to anon, authenticated;

-- 批量导入：同步支持投入金额 / 改善收益
create or replace function public.submit_entries_bulk(
  p_branch_id bigint,
  p_rows jsonb
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  b record;
  r jsonb;
  v_mod record;
  v_area record;
  v_type record;
  v_done timestamptz;
  v_week text;
  v_month text;
  v_id bigint;
  n int := 0;
  items jsonb := '[]'::jsonb;
  v_name text;
  v_model text;
  v_promoter text;
  v_before text;
  v_after text;
  v_invest text;
  v_benefit text;
begin
  select id, name into b from public.branches where id = p_branch_id;
  if b.id is null then
    raise exception '分厂不正确';
  end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    raise exception '导入数据格式不正确';
  end if;
  if jsonb_array_length(p_rows) = 0 then
    raise exception '没有可导入的数据';
  end if;
  if jsonb_array_length(p_rows) > 200 then
    raise exception '单次最多导入 200 条';
  end if;

  for r in select value from jsonb_array_elements(p_rows) loop
    n := n + 1;

    select id, name into v_mod
      from public.modules
      where id = (r->>'module_id')::bigint and branch_id = p_branch_id;
    select id, name into v_area
      from public.areas
      where id = (r->>'area_id')::bigint and branch_id = p_branch_id;
    select id, name into v_type
      from public.project_types
      where id = (r->>'project_type_id')::bigint;

    if v_mod.id is null or v_area.id is null or v_type.id is null then
      raise exception '第 % 行：模块/改善区域/项目类型不正确', n;
    end if;

    v_name := trim(coalesce(r->>'project_name', ''));
    v_model := trim(coalesce(r->>'model_no', ''));
    v_promoter := trim(coalesce(r->>'promoter', ''));
    v_before := trim(coalesce(r->>'before_content', ''));
    v_after := trim(coalesce(r->>'after_content', ''));
    v_invest := trim(coalesce(r->>'invest_amount', ''));
    v_benefit := trim(coalesce(r->>'benefit', ''));

    if length(v_name) = 0 then
      raise exception '第 % 行：项目名称不能为空', n;
    end if;
    if length(v_name) > 120 or length(v_model) > 50 or length(v_promoter) > 30 then
      raise exception '第 % 行：字段过长', n;
    end if;
    if length(v_before) > 2000 or length(v_after) > 2000 then
      raise exception '第 % 行：描述过长', n;
    end if;
    if length(v_invest) > 100 or length(v_benefit) > 500 then
      raise exception '第 % 行：投入金额/改善收益过长', n;
    end if;

    v_done := coalesce(nullif(r->>'completed_at', '')::timestamptz, now());
    v_week := public.sat_week_key(v_done);
    v_month := to_char(v_done at time zone 'Asia/Shanghai', 'YYYY-MM');

    insert into public.entries(
      branch_id, branch_name, module_id, module_name, area_id, area_name,
      project_type_id, project_type_name, project_name,
      model_no, promoter, before_content, after_content, invest_amount, benefit,
      before_photos, after_photos, week, month, avg_score, score_count, final_score
    ) values (
      b.id, b.name, v_mod.id, v_mod.name, v_area.id, v_area.name,
      v_type.id, v_type.name, v_name,
      v_model, v_promoter, v_before, v_after, v_invest, v_benefit,
      '[]'::jsonb, '[]'::jsonb, v_week, v_month, 0, 0, 0
    ) returning id into v_id;

    items := items || jsonb_build_object('id', v_id, 'week', v_week, 'month', v_month);
  end loop;

  return jsonb_build_object('inserted', n, 'items', items);
end $$;

grant execute on function public.submit_entries_bulk(bigint, jsonb) to anon, authenticated;
