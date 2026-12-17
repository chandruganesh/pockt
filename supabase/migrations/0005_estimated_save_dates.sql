-- Instagram doesn't say when a post was saved, so a first sync can't know save dates.
-- But the sync reads saves in order (newest first, kept in posts.priority), and a post
-- can't be saved before it was published, nor before anything saved earlier than it.
-- So each save happened on or after the latest publish date among itself and every
-- post saved before it. People mostly save posts soon after they appear, which makes
-- that date a close estimate. Estimated dates are labeled as such in the app, and an
-- exact date from Instagram's export replaces them.

do $$
declare c text;
begin
  for c in select conname from pg_constraint
           where conrelid = 'public.saves'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%precision%'
  loop
    execute format('alter table public.saves drop constraint %I', c);
  end loop;
end $$;
alter table public.saves add constraint saves_precision_check
  check (precision in ('exact', 'window', 'estimated', 'unknown'));

create index if not exists posts_user_priority on public.posts (user_id, priority desc);

create or replace function public.estimate_save_dates(p_user uuid)
returns integer
language plpgsql security invoker set search_path = public as $$
declare changed integer;
begin
  with ordered as materialized (
    select p.id,
           max(p.taken_at) over (order by p.priority, p.id rows between unbounded preceding and current row) as earliest
    from public.posts p
    where p.user_id = p_user
  ),
  target as materialized (
    select s.id, o.earliest
    from public.saves s
    join ordered o on o.id = s.post_id
    where s.user_id = p_user and s.precision in ('unknown', 'estimated') and o.earliest is not null
      and (s.precision = 'unknown' or s.saved_at is distinct from o.earliest)
  )
  update public.saves s
     set saved_at = t.earliest, saved_on = (t.earliest at time zone 'utc')::date, precision = 'estimated', saved_after = null
    from target t
   where s.id = t.id
     -- the same post saved twice on one day is a duplicate; leave such rows alone
     and not exists (select 1 from public.saves d where d.post_id = s.post_id and d.id <> s.id
                     and d.saved_on = (t.earliest at time zone 'utc')::date);
  get diagnostics changed = row_count;
  return changed;
end $$;

revoke all on function public.estimate_save_dates(uuid) from public;
grant execute on function public.estimate_save_dates(uuid) to service_role;

-- Estimate for everyone who already has posts.
select public.estimate_save_dates(u.user_id) from (select distinct user_id from public.posts) u;

-- range_summary: say how many dates in a range are estimates.
create or replace function public.range_estimated(p_user uuid, p_from timestamptz, p_to timestamptz, p_topics text[] default '{}')
returns bigint
language sql stable security invoker set search_path = public as $$
  select count(distinct s.post_id) from public.saves s
  join public.posts_in_range(p_user, p_from, p_to, p_topics) h on h.post_id = s.post_id
  where s.user_id = p_user and s.precision = 'estimated' and s.saved_at >= p_from and s.saved_at < p_to
    and not exists (select 1 from public.saves x where x.post_id = s.post_id and x.precision in ('exact', 'window')
                    and x.saved_at >= p_from and x.saved_at < p_to)
$$;
revoke all on function public.range_estimated(uuid, timestamptz, timestamptz, text[]) from public;
grant execute on function public.range_estimated(uuid, timestamptz, timestamptz, text[]) to authenticated, service_role;
