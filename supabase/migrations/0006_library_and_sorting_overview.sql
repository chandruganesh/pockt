-- When each post was sorted, for the sorting dashboard. Posts sorted before this
-- column existed have no time and are reported as such, not guessed.
alter table public.posts add column if not exists sorted_at timestamptz;
create index if not exists posts_user_sorted_at on public.posts (user_id, sorted_at desc) where sorted_at is not null;
create index if not exists posts_user_taken on public.posts (user_id, taken_at desc);

-- Everything the sorting dashboard shows, in one call. p_tz: the phone's time zone,
-- so "sorted per day" uses the user's own days.
create or replace function public.sorting_overview(p_tz text default 'UTC', p_days int default 30)
returns jsonb
language sql stable security invoker set search_path = public as $$
  with mine as (
    select p.id, p.kind, p.status, p.sorted_at
    from public.posts p where p.user_id = auth.uid() and p.removed_at is null
  ),
  saved as (  -- each post's latest known (or estimated) save time
    select s.post_id, max(s.saved_at) as at from public.saves s
    where s.user_id = auth.uid() and s.precision <> 'unknown' group by s.post_id
  ),
  months as (
    select to_char(date_trunc('month', sv.at at time zone p_tz), 'YYYY-MM') as month,
           count(*) filter (where m.status = 'sorted') as sorted,
           count(*) filter (where m.status <> 'sorted') as waiting
    from mine m join saved sv on sv.post_id = m.id
    group by 1
  )
  select jsonb_build_object(
    'total', (select count(*) from mine),
    'sorted', (select count(*) from mine where status = 'sorted'),
    'pending', (select count(*) from mine where status = 'pending'),
    'failed', (select count(*) from mine where status = 'failed'),
    'untracked', (select count(*) from mine where status = 'sorted' and sorted_at is null),
    'by_day', coalesce((
      select jsonb_agg(jsonb_build_object('day', d::date, 'n', coalesce(c.n, 0)) order by d)
      from generate_series((now() at time zone p_tz)::date - (p_days - 1), (now() at time zone p_tz)::date, interval '1 day') d
      left join (select (sorted_at at time zone p_tz)::date as day, count(*) as n from mine
                 where sorted_at is not null group by 1) c on c.day = d::date), '[]'::jsonb),
    'by_type', coalesce((
      select jsonb_agg(jsonb_build_object('kind', kind, 'sorted', s, 'waiting', w) order by s + w desc)
      from (select kind, count(*) filter (where status = 'sorted') s, count(*) filter (where status <> 'sorted') w
            from mine group by kind) t), '[]'::jsonb),
    'by_month', coalesce((
      select jsonb_agg(jsonb_build_object('month', month, 'sorted', sorted, 'waiting', waiting) order by month)
      from (select * from months order by month desc limit 12) last12), '[]'::jsonb)
  )
$$;

revoke all on function public.sorting_overview(text, int) from public;
grant execute on function public.sorting_overview(text, int) to authenticated, service_role;
