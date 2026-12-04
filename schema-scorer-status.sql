-- 查询某评分人在某分厂+周次下已经打过分、打过分项目 ID
create or replace function public.scorer_status(p_scorer text, p_branch bigint, p_week text)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'entry_ids',
    coalesce((
      select jsonb_agg(t.id)
      from (
        select distinct s.entry_id as id
        from public.scores s
        join public.entries e on e.id = s.entry_id
        where e.branch_id = p_branch
          and e.week = p_week
          and s.scorer = trim(coalesce(p_scorer, ''))
      ) t
    ), '[]'::jsonb)
  );
$$;

grant execute on function public.scorer_status(text, bigint, text) to anon, authenticated;
