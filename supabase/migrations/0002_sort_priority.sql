-- Sort newest saves first: higher priority = sorted sooner.
-- Set when a post arrives: the sync's time minus its position in the list (newest saves come first).
alter table public.posts add column if not exists priority bigint not null default 0;
create index if not exists posts_pending_priority on public.posts (status, priority desc) where status = 'pending';
