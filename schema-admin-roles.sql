-- ============================================================
-- 管理权限分离：苏州工厂（全局） + 各分厂（本分厂）
-- 工厂密码 = settings.admin_key_hash（默认 331331）
-- 分厂密码 = branch_credentials（工厂负责设置）
-- ============================================================
create table if not exists public.branch_credentials (
  branch_id bigint primary key references public.branches(id) on delete cascade,
  key_hash text not null,
  updated_at timestamptz not null default now()
);
alter table public.branch_credentials enable row level security;

create or replace function public.admin_exec(p_key text, p_op text, p_payload jsonb)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  h text;
  v_role text;
  v_admin_branch bigint;
  v_branch_of_row bigint;
  v_id bigint;
  v_name text;
  v_week text;
  v_type bigint;
  v_mod bigint;
  v_area bigint;
  v_type_name text;
  v_mod_name text;
  v_area_name text;
  v_entry record;
  rec record;
begin
  select value into h from public.settings where key = 'admin_key_hash';
  if h is not null and crypt(coalesce(p_key, ''), h) = h then
    v_role := 'factory';
  else
    select bc.branch_id into v_admin_branch
    from public.branch_credentials bc
    where crypt(coalesce(p_key, ''), bc.key_hash) = bc.key_hash
    limit 1;
    if v_admin_branch is null then
      raise exception '密钥不正确';
    end if;
    v_role := 'branch';
  end if;

  if p_op = 'verify' then
    if v_role = 'factory' then
      return jsonb_build_object('ok', true, 'role', 'factory', 'branch_id', null, 'branch_name', '苏州工厂');
    end if;
    select name into v_name from public.branches where id = v_admin_branch;
    return jsonb_build_object('ok', true, 'role', 'branch', 'branch_id', v_admin_branch, 'branch_name', v_name);
  end if;

  -- 修改工厂密码（仅工厂）
  if p_op = 'change_key' then
    if v_role <> 'factory' then raise exception '只有工厂可以修改密码'; end if;
    v_name := trim(coalesce(p_payload->>'newKey', ''));
    if length(v_name) < 4 then raise exception '新密钥至少 4 位'; end if;
    update public.settings set value = crypt(v_name, gen_salt('bf')) where key = 'admin_key_hash';
    return jsonb_build_object('ok', true);
  end if;

  -- 分厂密码维护（仅工厂）
  if p_op = 'set_branch_key' then
    if v_role <> 'factory' then raise exception '只有工厂可以维护分厂密码'; end if;
    v_id := (p_payload->>'branchId')::bigint;
    v_name := trim(coalesce(p_payload->>'newKey', ''));
    if length(v_name) < 4 then raise exception '分厂密码至少 4 位'; end if;
    if not exists (select 1 from public.branches where id = v_id) then raise exception '分厂不存在'; end if;
    if h is not null and crypt(v_name, h) = h then
      raise exception '分厂密码不能与工厂密码相同';
    end if;
    if exists (
      select 1 from public.branch_credentials bc
      where bc.branch_id <> v_id and crypt(v_name, bc.key_hash) = bc.key_hash
    ) then
      raise exception '该密码已被其他分厂使用';
    end if;
    insert into public.branch_credentials(branch_id, key_hash, updated_at)
    values (v_id, crypt(v_name, gen_salt('bf')), now())
    on conflict (branch_id)
    do update set key_hash = excluded.key_hash, updated_at = now();
    return jsonb_build_object('ok', true);
  end if;

  if p_op = 'branch_key_status' then
    if v_role <> 'factory' then raise exception '无权限'; end if;
    return jsonb_build_object(
      'items',
      coalesce((
        select jsonb_agg(jsonb_build_object(
          'branch_id', b.id,
          'branch_name', b.name,
          'has_key', bc.branch_id is not null,
          'updated_at', bc.updated_at
        ) order by b.id)
        from public.branches b
        left join public.branch_credentials bc on bc.branch_id = b.id
      ), '[]'::jsonb)
    );
  end if;

  -- 分厂 / 项目类型（仅工厂）
  if p_op in ('branch_create', 'type_create') then
    if v_role <> 'factory' then raise exception '只有工厂可以维护分厂和项目类型'; end if;
    v_name := trim(coalesce(p_payload->>'name', ''));
    if v_name = '' then raise exception '名称不能为空'; end if;
    if p_op = 'branch_create' then
      insert into public.branches(name) values (v_name);
    else
      insert into public.project_types(name) values (v_name);
    end if;
    return jsonb_build_object('ok', true);
  end if;

  if p_op in ('branch_rename', 'type_rename') then
    if v_role <> 'factory' then raise exception '只有工厂可以维护分厂和项目类型'; end if;
    v_id := (p_payload->>'id')::bigint;
    v_name := trim(coalesce(p_payload->>'name', ''));
    if v_name = '' then raise exception '名称不能为空'; end if;
    if p_op = 'branch_rename' then
      update public.branches set name = v_name where id = v_id;
    else
      update public.project_types set name = v_name where id = v_id;
    end if;
    return jsonb_build_object('ok', true);
  end if;

  if p_op in ('branch_delete', 'type_delete') then
    if v_role <> 'factory' then raise exception '只有工厂可以维护分厂和项目类型'; end if;
    v_id := (p_payload->>'id')::bigint;
    if p_op = 'branch_delete' then
      delete from public.branches where id = v_id;
    else
      delete from public.project_types where id = v_id;
    end if;
    return jsonb_build_object('ok', true);
  end if;

  -- 模块 / 改善区域（分厂只能维护自己的）
  if p_op in ('module_create', 'area_create') then
    v_id := (p_payload->>'branchId')::bigint;
    if v_role = 'branch' and v_id <> v_admin_branch then raise exception '只能维护本分厂的内容'; end if;
    v_name := trim(coalesce(p_payload->>'name', ''));
    if v_name = '' then raise exception '名称不能为空'; end if;
    if p_op = 'module_create' then
      insert into public.modules(branch_id, name) values (v_id, v_name);
    else
      insert into public.areas(branch_id, name) values (v_id, v_name);
    end if;
    return jsonb_build_object('ok', true);
  end if;

  if p_op in ('module_rename', 'area_rename', 'module_delete', 'area_delete') then
    v_id := (p_payload->>'id')::bigint;
    if p_op like 'module%' then
      select branch_id into v_branch_of_row from public.modules where id = v_id;
    else
      select branch_id into v_branch_of_row from public.areas where id = v_id;
    end if;
    if v_branch_of_row is null then raise exception '数据不存在'; end if;
    if v_role = 'branch' and v_branch_of_row <> v_admin_branch then raise exception '只能维护本分厂的内容'; end if;
    if p_op in ('module_rename', 'area_rename') then
      v_name := trim(coalesce(p_payload->>'name', ''));
      if v_name = '' then raise exception '名称不能为空'; end if;
      if p_op = 'module_rename' then
        update public.modules set name = v_name where id = v_id;
      else
        update public.areas set name = v_name where id = v_id;
      end if;
    else
      if p_op = 'module_delete' then
        delete from public.modules where id = v_id;
      else
        delete from public.areas where id = v_id;
      end if;
    end if;
    return jsonb_build_object('ok', true);
  end if;

  -- 开始评分（分厂只能开自己的）
  if p_op = 'start_scoring' then
    v_id := (p_payload->>'branchId')::bigint;
    if v_role = 'branch' and v_id <> v_admin_branch then raise exception '只能为本分厂开启评分'; end if;
    v_week := trim(coalesce(p_payload->>'week', ''));
    insert into public.scoring_sessions(branch_id, week, started_at, expires_at)
    values (v_id, v_week, now(), now() + interval '30 minutes')
    on conflict (branch_id, week)
    do update set started_at = excluded.started_at, expires_at = excluded.expires_at;
    return jsonb_build_object('ok', true, 'expires_at', now() + interval '30 minutes', 'remaining_seconds', 1800);
  end if;

  -- 打分明细（分厂只能看自己的）
  if p_op = 'score_details' then
    v_id := (p_payload->>'branchId')::bigint;
    if v_role = 'branch' and v_id <> v_admin_branch then raise exception '只能查看本分厂的打分明细'; end if;
    v_week := trim(coalesce(p_payload->>'week', ''));
    return jsonb_build_object(
      'items',
      coalesce((
        select jsonb_agg(jsonb_build_object(
          'entry_id', s.entry_id, 'scorer', s.scorer, 'score', s.score,
          'created_at', s.created_at, 'project_name', en.project_name
        ) order by en.id, s.scorer)
        from public.scores s
        join public.entries en on en.id = s.entry_id
        where en.branch_id = v_id and en.week = v_week
      ), '[]'::jsonb),
      'main_scorer',
      coalesce((select main_scorer from public.scoring_configs where branch_id = v_id and week = v_week), ''),
      'finals',
      coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', en.id, 'project_name', en.project_name,
          'final_score', en.final_score, 'avg_score', en.avg_score,
          'score_count', en.score_count
        ) order by en.id)
        from public.entries en
        where en.branch_id = v_id and en.week = v_week
      ), '[]'::jsonb)
    );
  end if;

  -- 主评分人（分厂只能设自己的）
  if p_op = 'set_main_scorer' then
    v_id := (p_payload->>'branchId')::bigint;
    if v_role = 'branch' and v_id <> v_admin_branch then raise exception '只能设置本分厂的主评分人'; end if;
    v_week := trim(coalesce(p_payload->>'week', ''));
    v_name := trim(coalesce(p_payload->>'mainScorer', ''));
    if v_name = '' then
      delete from public.scoring_configs where branch_id = v_id and week = v_week;
    else
      insert into public.scoring_configs(branch_id, week, main_scorer, updated_at)
      values (v_id, v_week, v_name, now())
      on conflict (branch_id, week)
      do update set main_scorer = excluded.main_scorer, updated_at = now();
    end if;
    for rec in select id from public.entries where branch_id = v_id and week = v_week loop
      perform public.recalc_entry_score(rec.id);
    end loop;
    return jsonb_build_object('ok', true, 'main_scorer', v_name);
  end if;

  -- 项目修改 / 删除（当周；分厂只能改自己的）
  if p_op in ('entry_update', 'entry_delete') then
    v_id := (p_payload->>'id')::bigint;
    select * into v_entry from public.entries where id = v_id;
    if not found then raise exception '改善项目不存在'; end if;
    if v_role = 'branch' and v_entry.branch_id <> v_admin_branch then raise exception '只能维护本分厂的项目'; end if;
    if v_entry.week <> public.sat_week_key(now()) then raise exception '只能修改或删除当周的项目'; end if;
    if p_op = 'entry_delete' then
      delete from public.entries where id = v_id;
      return jsonb_build_object('ok', true);
    end if;
    v_type := (p_payload->>'projectTypeId')::bigint;
    v_mod := (p_payload->>'moduleId')::bigint;
    v_area := (p_payload->>'areaId')::bigint;
    select name into v_type_name from public.project_types where id = v_type;
    select name into v_mod_name from public.modules where id = v_mod and branch_id = v_entry.branch_id;
    select name into v_area_name from public.areas where id = v_area and branch_id = v_entry.branch_id;
    if v_type_name is null or v_mod_name is null or v_area_name is null then
      raise exception '项目类型/模块/改善区域不正确';
    end if;
    update public.entries set
      project_name = coalesce(nullif(trim(p_payload->>'projectName'), ''), project_name),
      project_type_id = v_type, project_type_name = v_type_name,
      module_id = v_mod, module_name = v_mod_name,
      area_id = v_area, area_name = v_area_name,
      model_no = coalesce(p_payload->>'modelNo', ''),
      promoter = coalesce(p_payload->>'promoter', ''),
      before_content = coalesce(p_payload->>'beforeContent', before_content),
      after_content = coalesce(p_payload->>'afterContent', after_content)
    where id = v_id;
    return jsonb_build_object('ok', true);
  end if;

  raise exception '未知操作: %', p_op;
end $$;

create or replace function public.end_scoring(p_key text, p_branch bigint, p_week text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  h text;
  v_role text;
  v_admin_branch bigint;
begin
  select value into h from public.settings where key = 'admin_key_hash';
  if h is not null and crypt(coalesce(p_key, ''), h) = h then
    v_role := 'factory';
  else
    select bc.branch_id into v_admin_branch
    from public.branch_credentials bc
    where crypt(coalesce(p_key, ''), bc.key_hash) = bc.key_hash
    limit 1;
    if v_admin_branch is null then raise exception '密钥不正确'; end if;
    v_role := 'branch';
  end if;
  if v_role = 'branch' and p_branch <> v_admin_branch then
    raise exception '只能结束本分厂的评分';
  end if;
  update public.scoring_sessions set expires_at = now()
  where branch_id = p_branch and week = p_week;
  return jsonb_build_object('ok', true);
end $$;

grant execute on function public.admin_exec(text, text, jsonb) to anon, authenticated;
grant execute on function public.end_scoring(text, bigint, text) to anon, authenticated;
