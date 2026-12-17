-- One-time retry: while the Gemini key had no usable credit (billing being set up),
-- sorting errors counted against posts and some ran out of tries. Billing problems no
-- longer count (see classify), so give every failed post a fresh start. Posts that
-- really can't be sorted fail again after 3 tries, costing a fraction of a cent.
update public.posts
set status = 'pending', attempts = 0, batch_name = null
where status = 'failed' and removed_at is null;
