import { useCallback, useEffect, useRef, useState } from "react";
import { api, type PostFilter } from "./api";
import type { Post } from "./types";

const PAGE = 60;

/** Posts for a filter, a page at a time, plus how many match in all. Reloads when the filter changes. */
export function usePagedPosts(filter: Omit<PostFilter, "limit" | "offset">) {
  const key = JSON.stringify(filter);
  const [posts, setPosts] = useState<Post[] | null>(null);
  const [total, setTotal] = useState<number | null>(null);
  const [more, setMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const current = useRef(key);
  const busy = useRef(false);

  const load = useCallback(async (offset: number) => {
    if (busy.current && offset > 0) return; // one page at a time
    const asked = key;
    busy.current = true; setLoading(true); setError(null);
    try {
      const page = await api.posts({ ...(JSON.parse(asked) as PostFilter), limit: PAGE, offset });
      if (current.current !== asked) return;
      setPosts((p) => (offset === 0 ? page : [...(p ?? []), ...page]));
      setMore(page.length === PAGE);
    } catch {
      if (current.current === asked) { setError("Couldn't load posts. Check your connection and try again."); setPosts((p) => p ?? []); }
    } finally {
      if (current.current === asked) { busy.current = false; setLoading(false); }
    }
  }, [key]);

  useEffect(() => {
    current.current = key; busy.current = false;
    setPosts(null); setMore(false); setTotal(null);
    load(0);
    api.countPosts(JSON.parse(key) as PostFilter).then((n) => { if (current.current === key) setTotal(n); }).catch(() => {});
  }, [key, load]);

  return { posts, total, more, loading, error, showMore: () => load(posts?.length ?? 0), retry: () => load(posts?.length ?? 0) };
}
