-- 分厂验收通知模板：各分厂可自行维护时间、参与人员、正文
-- 在 Supabase SQL Editor 执行一次

create table if not exists public.branch_notice_templates (
  branch_id bigint primary key references public.branches(id) on delete cascade,
  accept_time text not null default '下午15:00',
  participants text not null default '厂长 各主管 IE',
  template text not null default '',
  updated_at timestamptz not null default now()
);
alter table public.branch_notice_templates enable row level security;

create or replace function public.get_notice_template(p_branch_id bigint)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'accept_time', coalesce(t.accept_time, '下午15:00'),
    'participants', coalesce(t.participants, '厂长 各主管 IE'),
    'template', coalesce(t.template, '')
  )
  from (select p_branch_id as id) x
  left join public.branch_notice_templates t on t.branch_id = x.id;
$$;
grant execute on function public.get_notice_template(bigint) to anon, authenticated;

create or replace function public.admin_set_notice_template(
  p_key text,
  p_branch_id bigint,
  p_accept_time text,
  p_participants text,
  p_template text
) returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  h text;
  v_role text;
  v_admin_branch bigint;
  v_time text;
  v_people text;
  v_tpl text;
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

  if v_role = 'branch' and p_branch_id <> v_admin_branch then
    raise exception '只能维护本分厂的验收通知模板';
  end if;

  v_time := trim(coalesce(p_accept_time, '下午15:00'));
  v_people := trim(coalesce(p_participants, '厂长 各主管 IE'));
  v_tpl := trim(coalesce(p_template, ''));
  if length(v_time) > 50 or length(v_people) > 200 or length(v_tpl) > 4000 then
    raise exception '模板内容过长';
  end if;

  insert into public.branch_notice_templates(branch_id, accept_time, participants, template, updated_at)
  values (p_branch_id, v_time, v_people, v_tpl, now())
  on conflict (branch_id)
  do update set accept_time = excluded.accept_time,
                participants = excluded.participants,
                template = excluded.template,
                updated_at = now();

  return jsonb_build_object('ok', true);
end $$;
grant execute on function public.admin_set_notice_template(text, bigint, text, text, text) to anon, authenticated;

-- 新版：只维护验收星期、验收时间、参与人员、结尾文字
alter table public.branch_notice_templates
  add column if not exists footer text not null default '改善无大小，付诸于行动，落实于现场。';
alter table public.branch_notice_templates
  add column if not exists accept_weekday smallint not null default 4;

create or replace function public.get_notice_settings(p_branch_id bigint)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'accept_time', coalesce(t.accept_time, '下午15:00'),
    'accept_weekday', coalesce(t.accept_weekday, 4),
    'participants', coalesce(t.participants, '厂长 各主管 IE'),
    'footer', coalesce(t.footer, '改善无大小，付诸于行动，落实于现场。')
  )
  from (select p_branch_id as id) x
  left join public.branch_notice_templates t on t.branch_id = x.id;
$$;
grant execute on function public.get_notice_settings(bigint) to anon, authenticated;

create or replace function public.admin_set_notice_settings(
  p_key text,
  p_branch_id bigint,
  p_accept_time text,
  p_participants text,
  p_footer text
) returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  h text;
  v_role text;
  v_admin_branch bigint;
  v_time text;
  v_people text;
  v_footer text;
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

  if v_role = 'branch' and p_branch_id <> v_admin_branch then
    raise exception '只能维护本分厂的验收通知设置';
  end if;

  v_time := trim(coalesce(p_accept_time, '下午15:00'));
  v_people := trim(coalesce(p_participants, '厂长 各主管 IE'));
  v_footer := trim(coalesce(p_footer, '改善无大小，付诸于行动，落实于现场。'));
  if length(v_time) > 50 or length(v_people) > 200 or length(v_footer) > 500 then
    raise exception '内容过长';
  end if;

  insert into public.branch_notice_templates(branch_id, accept_time, participants, footer, updated_at)
  values (p_branch_id, v_time, v_people, v_footer, now())
  on conflict (branch_id)
  do update set accept_time = excluded.accept_time,
                participants = excluded.participants,
                footer = excluded.footer,
                updated_at = now();

  return jsonb_build_object('ok', true);
end $$;
grant execute on function public.admin_set_notice_settings(text, bigint, text, text, text) to anon, authenticated;

create or replace function public.admin_set_notice_settings_v2(
  p_key text,
  p_branch_id bigint,
  p_accept_time text,
  p_accept_weekday int,
  p_participants text,
  p_footer text
) returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  h text;
  v_role text;
  v_admin_branch bigint;
  v_time text;
  v_weekday int;
  v_people text;
  v_footer text;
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

  if v_role = 'branch' and p_branch_id <> v_admin_branch then
    raise exception '只能维护本分厂的验收通知设置';
  end if;

  v_time := trim(coalesce(p_accept_time, '下午15:00'));
  v_weekday := coalesce(p_accept_weekday, 4);
  if v_weekday < 1 or v_weekday > 7 then
    raise exception '验收星期不正确';
  end if;
  v_people := trim(coalesce(p_participants, '厂长 各主管 IE'));
  v_footer := trim(coalesce(p_footer, '改善无大小，付诸于行动，落实于现场。'));
  if length(v_time) > 50 or length(v_people) > 200 or length(v_footer) > 500 then
    raise exception '内容过长';
  end if;

  insert into public.branch_notice_templates(branch_id, accept_time, accept_weekday, participants, footer, updated_at)
  values (p_branch_id, v_time, v_weekday, v_people, v_footer, now())
  on conflict (branch_id)
  do update set accept_time = excluded.accept_time,
                accept_weekday = excluded.accept_weekday,
                participants = excluded.participants,
                footer = excluded.footer,
                updated_at = now();

  return jsonb_build_object('ok', true);
end $$;
grant execute on function public.admin_set_notice_settings_v2(text, bigint, text, int, text, text) to anon, authenticated;


-- 评分时长改为 1 小时
-- 在 Supabase SQL Editor 执行一次

create or replace function public.start_scoring_60(
  p_key text,
  p_branch_id bigint,
  p_week text
) returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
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
    if v_admin_branch is null then
      raise exception '密钥不正确';
    end if;
    v_role := 'branch';
  end if;

  if v_role = 'branch' and p_branch_id <> v_admin_branch then
    raise exception '只能为本分厂开启评分';
  end if;

  insert into public.scoring_sessions(branch_id, week, started_at, expires_at)
  values (p_branch_id, trim(coalesce(p_week, '')), now(), now() + interval '60 minutes')
  on conflict (branch_id, week)
  do update set started_at = excluded.started_at, expires_at = excluded.expires_at;

  return jsonb_build_object(
    'ok', true,
    'expires_at', now() + interval '60 minutes',
    'remaining_seconds', 3600
  );
end $$;

grant execute on function public.start_scoring_60(text, bigint, text) to anon, authenticated;

