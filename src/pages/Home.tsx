import { useEffect, useState } from "react";
import { Icon } from "../components/Icon";
import { PostList } from "../components/PostCard";
import { api } from "../lib/api";
import { useSorting } from "../lib/sorting";
import { topicHref } from "../lib/router";
import type { Kind, Post, Topic } from "../lib/types";

type Stats = Awaited<ReturnType<typeof api.stats>>;

export function Home() {
  const [topics, setTopics] = useState<Topic[] | null>(null);
  const [recent, setRecent] = useState<Post[]>([]);
  const [stats, setStats] = useState<Stats | null>(null);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Post[] | null>(null);
  const sorting = useSorting();

  useEffect(() => {
    Promise.all([api.topics(), api.posts({ limit: 6 }), api.stats()]).then(([t, r, s]) => {
      setTopics(t); setRecent(r); setStats(s);
    }).catch(() => setTopics([]));
  }, [sorting.sorted]);

  useEffect(() => {
    const q = query.trim();
    if (!q) { setResults(null); return; }
    const t = setTimeout(() => api.posts({ query: q, limit: 50 }).then(setResults), 250);
    return () => clearTimeout(t);
  }, [query]);

  const roots = (topics ?? []).filter((t) => t.depth === 1 && t.count > 0);
  const childrenOf = (path: string) => (topics ?? []).filter((t) => t.parentPath === path && t.count > 0);
  const kinds: [Kind | "videos", string, string, number][] = stats ? [
    ["image", "Images", "image", stats.byKind.image],
    ["carousel", "Carousels", "layers", stats.byKind.carousel],
    ["videos", "Videos & reels", "play", stats.byKind.video + stats.byKind.reel],
  ] : [];

  return (
    <>
      <header className="page-head">
        <h1>Your stash</h1>
        {stats && <p className="muted">{stats.total} saved posts · {roots.length} topics</p>}
      </header>

      <form role="search" className="search" onSubmit={(e) => e.preventDefault()}>
        <Icon name="search" size={20} />
        <label htmlFor="q" className="sr-only">Search your saved posts</label>
        <input id="q" type="search" placeholder="Search posts, creators, topics" value={query} onChange={(e) => setQuery(e.target.value)} autoComplete="off" />
      </form>

      {results ? (
        <section aria-labelledby="results-h">
          <h2 id="results-h" className="section-title">{results.length} result{results.length === 1 ? "" : "s"}</h2>
          <PostList posts={results} empty="No saved posts match that. Try another word, or ask in Ask." />
        </section>
      ) : (
        <>
          {(sorting.running || (stats && stats.pending > 0)) && (
            <div className="notice" role="status">
              <strong>{sorting.waiting ? "Pausing for the free AI limit…" : "Sorting your posts…"}</strong>
              <span>{sorting.remaining || stats?.pending} left. You can keep browsing.</span>
            </div>
          )}

          {stats && stats.total === 0 && <Onboarding />}

          {stats && stats.total > 0 && (
            <section aria-labelledby="types-h">
              <h2 id="types-h" className="section-title">By type</h2>
              <div className="type-row">
                {kinds.map(([k, label, icon, n]) => (
                  <a key={k} className="type-card" href={`#/type/${k}`}>
                    <Icon name={icon} size={24} />
                    <span className="type-count">{n}</span>
                    <span>{label}</span>
                  </a>
                ))}
              </div>
            </section>
          )}

          {roots.length > 0 && (
            <section aria-labelledby="topics-h">
              <h2 id="topics-h" className="section-title">Topics</h2>
              <ul className="topic-cards">
                {roots.map((t) => (
                  <li key={t.path}>
                    <a className="topic-card" href={topicHref(t.path)}>
                      <span className="topic-card-head">
                        <span className="topic-card-name">{t.name}</span>
                        <span className="count" aria-label={`${t.count} posts`}>{t.count}</span>
                      </span>
                      <span className="topic-card-subs">{childrenOf(t.path).map((c) => c.name).join(" · ") || "Open"}</span>
                    </a>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {recent.length > 0 && (
            <section aria-labelledby="recent-h">
              <h2 id="recent-h" className="section-title">Recently saved</h2>
              <PostList posts={recent} />
            </section>
          )}
        </>
      )}
    </>
  );
}

function Onboarding() {
  return (
    <section className="card onboarding" aria-labelledby="start-h">
      <h2 id="start-h">Let's fill your stash</h2>
      <ol className="steps">
        <li className="done"><span className="step-dot"><Icon name="check" size={16} /></span>Create your account</li>
        <li><span className="step-dot">2</span>Add the sync shortcut to your browser (one time, about 2 minutes)</li>
        <li><span className="step-dot">3</span>Open instagram.com and tap the shortcut</li>
      </ol>
      <a className="btn btn-primary" href="#/sync">Set up sync</a>
    </section>
  );
}
