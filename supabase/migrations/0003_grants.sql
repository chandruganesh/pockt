-- Newer Supabase projects no longer give the API roles access to new tables
-- automatically. Grant it explicitly; row-level security still limits each
-- signed-in person to their own rows.
grant usage on schema public to authenticated, service_role;
grant select, insert, update, delete on public.posts, public.saves, public.topics, public.post_topics
  to authenticated, service_role;
grant select on public.topic_counts to authenticated, service_role;
grant usage, select on all sequences in schema public to authenticated, service_role;
