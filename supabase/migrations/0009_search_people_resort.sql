-- Whole-library search for Ask and the library, people and keywords per post,
-- and a re-sort of posts sorted under the old, narrower topic tree.

alter table public.posts add column if not exists people text[] not null default '{}';
alter table public.posts add column if not exists keywords text[] not null default '{}';
alter table public.posts add column if not exists tags_text text;           -- people, keywords and topic paths
alter table public.posts add column if not exists sort_version int not null default 1;

-- Posts already sorted can be searched by their topics straight away.
update public.posts p set tags_text = x.t
from (
  select pt.post_id, string_agg(replace(t.path, '/', ' '), ' ') as t
  from public.post_topics pt join public.topics t on t.id = pt.topic_id
  group by pt.post_id
) x
where x.post_id = p.id;

-- Everything search looks at, lower case, punctuation turned into spaces
-- (so "#msdhoni" and "@mahi7781" match "msdhoni" and "mahi7781").
alter table public.posts add column if not exists doc text generated always as (
  regexp_replace(lower(
    coalesce(username, '') || ' ' || coalesce(caption, '') || ' ' ||
    coalesce(summary, '') || ' ' || coalesce(tags_text, '')
  ), '[[:punct:]]', ' ', 'g')
) stored;

-- Sorting queue now includes posts due for a re-sort.
create or replace function public.backlog_users(p_min int)
returns table (user_id uuid, n bigint)
language sql stable security definer set search_path = public as $$
  select p.user_id, count(*) from public.posts p
  where p.batch_name is null
    and ((p.status = 'pending' and p.attempts < 3) or (p.status = 'sorted' and p.sort_version < 2))
  group by p.user_id having count(*) >= p_min
  order by 2 desc
$$;

-- Posts matching a search. p_groups is a list of word groups: a post matches when, for
-- every group, it contains at least one of the group's words, e.g.
-- [["dhoni","msd","thala","mahi7781"]] or [["model","photoshoot"],["saree"]].
-- Words under 4 letters must match a whole word; longer ones may sit inside a word.
-- Returns whole post rows, so callers can filter, sort, page and count as with the table.
create or replace function public.search_posts(p_groups jsonb, p_user uuid default null)
returns setof public.posts
language sql stable security invoker set search_path = public as $$
  -- A GET request (used for counting) passes the list as a JSON string: read it as JSON.
  with input as (
    select case jsonb_typeof(p_groups)
             when 'array' then p_groups
             when 'string' then case when left(p_groups #>> '{}', 1) = '[' then (p_groups #>> '{}')::jsonb else '[]'::jsonb end
             else '[]'::jsonb end as g
  ),
  groups as (
    select g.ord, array_agg(w.word) filter (where w.word <> '') as words
    from input, jsonb_array_elements(case when jsonb_typeof(input.g) = 'array' then input.g else '[]'::jsonb end)
         with ordinality as g(val, ord)
    cross join lateral (
      select btrim(regexp_replace(lower(x), '[[:punct:]]', ' ', 'g')) as word
      from jsonb_array_elements_text(case when jsonb_typeof(g.val) = 'array' then g.val else '[]'::jsonb end) as x
    ) w
    group by g.ord
  )
  select p.* from public.posts p
  where p.user_id = coalesce(p_user, auth.uid())
    and p.removed_at is null
    and exists (select 1 from groups where words is not null)
    and not exists (
      select 1 from groups g
      where g.words is not null
        and not exists (
          select 1 from unnest(g.words) as w
          where case when length(w) < 4
                     then (' ' || p.doc || ' ') like ('% ' || w || ' %')
                     else p.doc like ('%' || w || '%') end
        )
    )
$$;
revoke all on function public.search_posts(jsonb, uuid) from public;
grant execute on function public.search_posts(jsonb, uuid) to authenticated, service_role;
