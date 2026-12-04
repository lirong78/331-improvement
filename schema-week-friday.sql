-- 周统计节点：每周五 14:00（Asia/Shanghai）
create or replace function public.sat_week_key(p_ts timestamptz)
returns text language sql stable set search_path = public, extensions as $$
  with x as (
    select (p_ts at time zone 'Asia/Shanghai') as lt
  ),
  y as (
    select lt,
      date_trunc('day', lt)
        - make_interval(days => ((extract(dow from lt)::int - 5 + 7) % 7))
        + interval '14 hours' as cand
    from x
  )
  select to_char(
    (case when cand > lt then cand - interval '7 days' else cand end)::date,
    'YYYY-MM-DD'
  ) from y;
$$;
grant execute on function public.sat_week_key(timestamptz) to anon, authenticated;

-- 按提交时间重算历史记录的周次
update public.entries
set week = public.sat_week_key(created_at);
