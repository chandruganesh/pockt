-- Pockt database schema.
-- Run this once in Supabase → SQL Editor (or with `supabase db push`).

-- One row per saved Instagram post, per user. Media is fetched and sorted once.
create table if not exists public.posts (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references auth.users (id) on delete cascade,
  code          text not null,                 -- Instagram post ID from the link, e.g. C8xYz12AbCd
  kind          text not null check (kind in ('image', 'carousel', 'video', 'reel', 'post')), -- 'post' = type unknown (export only),
  username      text,
  caption       text,
  taken_at      timestamptz,
  thumb_path    text,                          -- path in the "thumbs" storage bucket
  media         jsonb not null default '{}',   -- temporary media links used for sorting; cleared afterwards
  has_media     boolean not null default false, -- false for export-only posts until a sync fills them in
  status        text not null default 'pending' check (status in ('pending', 'sorted', 'failed')),
  attempts      int not null default 0,
  summary       text,                          -- one-line description written by the AI
  removed_at    timestamptz,                   -- set when a full re-check finds you unsaved it
  created_at    timestamptz not null default now(),
  unique (user_id, code)
);

-- One row each time a post was saved. Same post on different dates = several rows.
-- How exact the date is depends on where it came from:
--   exact   = Instagram's data export: the real date and time you saved it
--   window  = a sync: saved after the previous sync (saved_after) and by this sync (saved_at)
--   unknown = the first sync: saved some time before saved_at
create table if not exists public.saves (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users (id) on delete cascade,
  post_id     uuid not null references public.posts (id) on delete cascade,
  saved_at    timestamptz not null,
  saved_after timestamptz,
  precision   text not null default 'window' check (precision in ('exact', 'window', 'unknown')),
  saved_on    date not null,                    -- saved_at's date, for finding duplicates
  source      text not null default 'sync',     -- 'sync' or 'export'
  unique (post_id, saved_on)                    -- same post twice on the same date = duplicate, dropped
);
create index if not exists saves_user_saved_at on public.saves (user_id, saved_at);

-- Topic tree, stored by path: 'Well-being/Physical/Health/Yoga'.
create table if not exists public.topics (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users (id) on delete cascade,
  path        text not null,
  name        text not null,
  parent_path text,
  depth       int not null,
  unique (user_id, path)
);

create table if not exists public.post_topics (
  post_id  uuid not null references public.posts (id) on delete cascade,
  topic_id uuid not null references public.topics (id) on delete cascade,
  user_id  uuid not null references auth.users (id) on delete cascade,
  primary key (post_id, topic_id)
);

create index if not exists posts_user_status on public.posts (user_id, status);
create index if not exists post_topics_topic on public.post_topics (topic_id);
create index if not exists saves_post on public.saves (post_id);

-- Row level security: everyone sees only their own rows.
alter table public.posts       enable row level security;
alter table public.saves       enable row level security;
alter table public.topics      enable row level security;
alter table public.post_topics enable row level security;

do $$
declare t text;
begin
  foreach t in array array['posts', 'saves', 'topics', 'post_topics'] loop
    execute format('drop policy if exists own_rows on public.%I', t);
    execute format(
      'create policy own_rows on public.%I for all using (auth.uid() = user_id) with check (auth.uid() = user_id)', t);
  end loop;
end $$;

-- Topic list with post counts, including posts in sub-topics.
create or replace view public.topic_counts with (security_invoker = true) as
select t.id, t.user_id, t.path, t.name, t.parent_path, t.depth,
  (select count(distinct pt.post_id)
     from public.post_topics pt
     join public.topics t2 on t2.id = pt.topic_id
     join public.posts p on p.id = pt.post_id and p.removed_at is null
    where t2.user_id = t.user_id
      and (t2.path = t.path or t2.path like t.path || '/%')) as post_count
from public.topics t;

-- Private bucket for small thumbnails (about 20–40 KB each).
insert into storage.buckets (id, name, public)
values ('thumbs', 'thumbs', false)
on conflict (id) do nothing;

drop policy if exists "read own thumbs" on storage.objects;
create policy "read own thumbs" on storage.objects for select
  using (bucket_id = 'thumbs' and (storage.foldername(name))[1] = auth.uid()::text);
