-- 提前结束评分窗口（需要管理密钥）
create or replace function public.end_scoring(p_key text, p_branch bigint, p_week text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  h text;
begin
  select value into h from public.settings where key = 'admin_key_hash';
  if h is null or crypt(coalesce(p_key, ''), h) <> h then
    raise exception '密钥不正确';
  end if;
  update public.scoring_sessions
  set expires_at = now()
  where branch_id = p_branch and week = p_week;
  return jsonb_build_object('ok', true);
end $$;

grant execute on function public.end_scoring(text, bigint, text) to anon, authenticated;
