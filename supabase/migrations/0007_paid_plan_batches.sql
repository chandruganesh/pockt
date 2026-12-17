-- Paid Gemini keys: half-price Batch jobs for big backlogs, and a record of what the AI costs.

-- Posts waiting in a batch at Google (so they aren't sent twice).
alter table public.posts add column if not exists batch_name text;
create index if not exists posts_batch on public.posts (batch_name) where batch_name is not null;
create index if not exists posts_queue on public.posts (user_id, priority desc)
  where status = 'pending' and batch_name is null;

-- Every AI request: tokens and cost. batch_cost_usd is what it would cost in Batch mode,
-- so the sorting page can estimate the rest of the backlog.
create table if not exists public.ai_usage (
  id             bigserial primary key,
  user_id        uuid not null references auth.users (id) on delete cascade,
  at             timestamptz not null default now(),
  model          text not null,
  mode           text not null check (mode in ('free', 'paid', 'batch')),
  posts          int not null default 0,
  input_tokens   bigint not null default 0,
  output_tokens  bigint not null default 0,
  cost_usd       numeric(12, 6) not null default 0,
  batch_cost_usd numeric(12, 6) not null default 0
);
create index if not exists ai_usage_user_at on public.ai_usage (user_id, at desc);

-- Batch jobs at Google. groups: the post ids of each request, in request order.
create table if not exists public.ai_batches (
  name        text primary key,
  user_id     uuid not null references auth.users (id) on delete cascade,
  model       text not null,
  groups      jsonb not null,
  state       text not null default 'running' check (state in ('running', 'ready', 'done', 'failed')),
  results     jsonb,
  applied     int not null default 0,
  error       text,
  created_at  timestamptz not null default now(),
  finished_at timestamptz
);
create index if not exists ai_batches_open on public.ai_batches (created_at) where state in ('running', 'ready');

-- Server-wide notes: the key's plan, and the latest AI problem.
create table if not exists public.ai_state (
  key        text primary key,
  value      jsonb not null,
  updated_at timestamptz not null default now()
);

-- Only the server functions touch these tables; people read their part through ai_spend().
alter table public.ai_usage enable row level security;
alter table public.ai_batches enable row level security;
alter table public.ai_state enable row level security;
grant select, insert, update, delete on public.ai_usage, public.ai_batches, public.ai_state to service_role;
grant usage, select on sequence public.ai_usage_id_seq to service_role;

-- People with at least p_min posts waiting outside a batch.
create or replace function public.backlog_users(p_min int)
returns table (user_id uuid, n bigint)
language sql stable security definer set search_path = public as $$
  select p.user_id, count(*) from public.posts p
  where p.status = 'pending' and p.attempts < 3 and p.batch_name is null
  group by p.user_id having count(*) >= p_min
  order by 2 desc
$$;
revoke all on function public.backlog_users(int) from public;
grant execute on function public.backlog_users(int) to service_role;

-- What the AI has cost the signed-in person, the plan, and what's waiting at Google.
create or replace function public.ai_spend(p_tz text default 'UTC')
returns jsonb
language sql stable security definer set search_path = public as $$
  with mine as (select * from public.ai_usage where user_id = auth.uid()),
  recent as (select * from mine where posts > 0 order by at desc limit 300)
  select jsonb_build_object(
    'plan', (select value->>'mode' from public.ai_state where key = 'plan'),
    'plan_note', (select value->>'message' from public.ai_state where key = 'plan'),
    'problem', (select value->>'message' from public.ai_state where key = 'problem' and updated_at > now() - interval '6 hours'),
    'problem_at', (select updated_at from public.ai_state where key = 'problem' and updated_at > now() - interval '6 hours'),
    'spent', coalesce((select sum(cost_usd) from mine), 0),
    'spent_today', coalesce((select sum(cost_usd) from mine where (at at time zone p_tz)::date = (now() at time zone p_tz)::date), 0),
    'posts', coalesce((select sum(posts) from mine), 0),
    'batch_posts', coalesce((select sum(posts) from mine where mode = 'batch'), 0),
    'requests', (select count(*) from mine),
    'tokens_in', coalesce((select sum(input_tokens) from mine), 0),
    'tokens_out', coalesce((select sum(output_tokens) from mine), 0),
    'batch_per_post', (select sum(batch_cost_usd) / nullif(sum(posts), 0) from recent),
    'queued', (select count(*) from public.posts where user_id = auth.uid() and batch_name is not null),
    'batches', (select count(*) from public.ai_batches where user_id = auth.uid() and state in ('running', 'ready')),
    'oldest_batch', (select min(created_at) from public.ai_batches where user_id = auth.uid() and state in ('running', 'ready'))
  )
$$;
revoke all on function public.ai_spend(text) from public;
grant execute on function public.ai_spend(text) to authenticated, service_role;
