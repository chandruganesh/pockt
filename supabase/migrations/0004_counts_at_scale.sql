-- Counting and date lookups done inside the database, so they stay right and
-- fast with tens of thousands of posts (the API returns at most 1,000 rows).
create index if not exists posts_user_created on public.posts (user_id, created_at desc);
create index if not exists post_topics_post on public.post_topics (post_id);

-- Home screen numbers: posts by type and sorting status.
create or replace function public.post_stats()
returns table (kind text, status text, n bigint)
language sql stable security invoker set search_path = public as $$
  select p.kind, p.status, count(*) from public.posts p
  where p.user_id = auth.uid() and p.removed_at is null
  group by p.kind, p.status
$$;

-- Posts saved in a time window, optionally only within some topics (and their sub-topics).
-- Row-level security keeps people to their own rows; the server passes p_user explicitly.
create or replace function public.posts_in_range(p_user uuid, p_from timestamptz, p_to timestamptz, p_topics text[] default '{}')
returns table (post_id uuid)
language sql stable security invoker set search_path = public as $$
  select distinct s.post_id
  from public.saves s
  join public.posts p on p.id = s.post_id and p.removed_at is null
  where s.user_id = p_user and s.precision <> 'unknown' and s.saved_at >= p_from and s.saved_at < p_to
    and (cardinality(p_topics) = 0 or exists (
      select 1 from public.post_topics pt join public.topics t on t.id = pt.topic_id
      where pt.post_id = s.post_id and exists (
        select 1 from unnest(p_topics) want where t.path = want or t.path like want || '/%')))
$$;

-- For a date question: how many posts, how many per topic, a few codes to show,
-- and how many posts in those topics have no known save date.
create or replace function public.range_summary(p_user uuid, p_from timestamptz, p_to timestamptz, p_topics text[] default '{}')
returns jsonb
language sql stable security invoker set search_path = public as $$
  with hits as (select post_id from public.posts_in_range(p_user, p_from, p_to, p_topics)),
  topic_hits as (
    select t.path, count(distinct h.post_id) as n
    from hits h
    join public.post_topics pt on pt.post_id = h.post_id
    join public.topics t2 on t2.id = pt.topic_id
    join public.topics t on t.user_id = p_user and (t2.path = t.path or t2.path like t.path || '/%')
    group by t.path
  ),
  undated as (
    select count(*) as n from public.posts p
    where p.user_id = p_user and p.removed_at is null
      and exists (select 1 from public.saves s where s.post_id = p.id)
      and not exists (select 1 from public.saves s where s.post_id = p.id and s.precision <> 'unknown')
      and (cardinality(p_topics) = 0 or exists (
        select 1 from public.post_topics pt join public.topics t on t.id = pt.topic_id
        where pt.post_id = p.id and exists (
          select 1 from unnest(p_topics) want where t.path = want or t.path like want || '/%')))
  )
  select jsonb_build_object(
    'total', (select count(*) from hits),
    'unsorted', (select count(*) from hits h join public.posts p on p.id = h.post_id where p.status <> 'sorted'),
    'topics', coalesce((select jsonb_agg(jsonb_build_object('path', path, 'count', n)) from topic_hits), '[]'::jsonb),
    'codes', coalesce((select jsonb_agg(code) from (
      select p.code from hits h join public.posts p on p.id = h.post_id order by p.created_at desc limit 12) c), '[]'::jsonb),
    'undated', (select n from undated)
  )
$$;

revoke all on function public.post_stats() from public;
revoke all on function public.posts_in_range(uuid, timestamptz, timestamptz, text[]) from public;
revoke all on function public.range_summary(uuid, timestamptz, timestamptz, text[]) from public;
grant execute on function public.post_stats() to authenticated, service_role;
grant execute on function public.posts_in_range(uuid, timestamptz, timestamptz, text[]) to authenticated, service_role;
grant execute on function public.range_summary(uuid, timestamptz, timestamptz, text[]) to authenticated, service_role;
