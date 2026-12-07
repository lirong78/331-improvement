-- 批量导入：按完成时间自动匹配周次（周五 14:00 切周）
-- 在 Supabase SQL Editor 执行一次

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

    if length(v_name) = 0 then
      raise exception '第 % 行：项目名称不能为空', n;
    end if;
    if length(v_name) > 120 or length(v_model) > 50 or length(v_promoter) > 30 then
      raise exception '第 % 行：字段过长', n;
    end if;
    if length(v_before) > 2000 or length(v_after) > 2000 then
      raise exception '第 % 行：描述过长', n;
    end if;

    v_done := coalesce(nullif(r->>'completed_at', '')::timestamptz, now());
    v_week := public.sat_week_key(v_done);
    v_month := to_char(v_done at time zone 'Asia/Shanghai', 'YYYY-MM');

    insert into public.entries(
      branch_id, branch_name, module_id, module_name, area_id, area_name,
      project_type_id, project_type_name, project_name,
      model_no, promoter, before_content, after_content,
      before_photos, after_photos, week, month, avg_score, score_count, final_score
    ) values (
      b.id, b.name, v_mod.id, v_mod.name, v_area.id, v_area.name,
      v_type.id, v_type.name, v_name,
      v_model, v_promoter, v_before, v_after,
      '[]'::jsonb, '[]'::jsonb, v_week, v_month, 0, 0, 0
    ) returning id into v_id;

    items := items || jsonb_build_object('id', v_id, 'week', v_week, 'month', v_month);
  end loop;

  return jsonb_build_object('inserted', n, 'items', items);
end $$;

grant execute on function public.submit_entries_bulk(bigint, jsonb) to anon, authenticated;
