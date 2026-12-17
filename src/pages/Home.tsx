import { useEffect, useState } from "react";
import { InstallCard, SyncStatus } from "../components/AppBits";
import { Icon } from "../components/Icon";
import { PostList } from "../components/PostCard";
import { api } from "../lib/api";
import { onReturnToApp, readCache, writeCache } from "../lib/pwa";
import { topicHref } from "../lib/router";
import { useSorting } from "../lib/sorting";
import type { Kind, Post, Topic } from "../lib/types";

type Stats = Awaited<ReturnType<typeof api.stats>>;

function greeting() {
  const h = new Date().getHours();
  return h < 5 ? "Up late" : h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
}

export function Home() {
  // Last known topics and counts show instantly (and offline) while fresh data loads.
  const [topics, setTopics] = useState<Topic[] | null>(() => readCache<Topic[]>("topics"));
  const [recent, setRecent] = useState<Post[]>([]);
  const [stats, setStats] = useState<Stats | null>(() => readCache<Stats>("stats"));
  const [tick, setTick] = useState(0);
  const [offline, setOffline] = useState(false);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Post[] | null>(null);
  const sorting = useSorting();

  useEffect(() => {
    Promise.all([api.topics(), api.posts({ limit: 6 }), api.stats()]).then(([t, r, s]) => {
      setTopics(t); setRecent(r); setStats(s); setOffline(false);
      writeCache("topics", t); writeCache("stats", s);
    }).catch(() => { setOffline(true); setTopics((t) => t ?? []); });
  }, [sorting.sorted, tick]);

  // Coming back from a sync in the browser: refresh so the new posts appear.
  useEffect(() => onReturnToApp(() => setTick((n) => n + 1)), []);

  useEffect(() => {
    const q = query.trim();
    if (!q) { setResults(null); return; }
    const t = setTimeout(() => api.posts({ query: q, limit: 50 }).then(setResults), 250);
    return () => clearTimeout(t);
  }, [query]);

  const roots = (topics ?? []).filter((t) => t.depth === 1 && t.count > 0).sort((a, b) => b.count - a.count);
  const childrenOf = (path: string) => (topics ?? []).filter((t) => t.parentPath === path && t.count > 0);
  const kinds: [Kind | "videos", string, string, number][] = stats ? [
    ["image", "Images", "image", stats.byKind.image],
    ["carousel", "Carousels", "layers", stats.byKind.carousel],
    ["videos", "Videos & reels", "play", stats.byKind.video + stats.byKind.reel],
  ] : [];

  return (
    <>
      <header className="hero">
        <div className="hero-top">
          <p className="eyebrow">{greeting()}</p>
          <a className="icon-btn" href="#/settings" aria-label="Change theme"><Icon name="palette" size={20} /></a>
        </div>
        <h1 className="hero-title">Your <span className="grad">Pockt</span></h1>
        {stats && (
          <dl className="hero-stats">
            <div><dt>Saved</dt><dd>{stats.total}</dd></div>
            <div><dt>Topics</dt><dd>{(topics ?? []).filter((t) => t.count > 0).length}</dd></div>
            <div><dt>Sorted</dt><dd>{stats.total ? Math.round((stats.sorted / stats.total) * 100) : 0}%</dd></div>
          </dl>
        )}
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
          {offline && <p className="notice" role="status">You're offline. Showing your last saved topics; posts load when you're back online.</p>}
          {(sorting.running || (stats && stats.pending > 0)) && (
            <div className="notice pulse" role="status">
              <strong>{sorting.waiting ? "Pausing for the AI's limit, then continuing…" : "Sorting your posts into topics…"}</strong>
              <span>{sortingLine(stats, sorting.remaining)}</span>
            </div>
          )}
          {stats && stats.total > 0 && <SyncStatus lastSync={stats.lastSync} />}
          <InstallCard />

          {stats && stats.total === 0 && <Onboarding />}

          {stats && stats.total > 0 && (
            <section aria-labelledby="types-h">
              <h2 id="types-h" className="section-title">By type</h2>
              <div className="type-row">
                {kinds.map(([k, label, icon, n]) => (
                  <a key={k} className="type-card" href={`#/type/${k}`}>
                    <span className="type-icon"><Icon name={icon} size={20} /></span>
                    <span className="type-count">{n}</span>
                    <span className="type-label">{label}</span>
                  </a>
                ))}
              </div>
            </section>
          )}

          {roots.length > 0 && (
            <section aria-labelledby="topics-h">
              <h2 id="topics-h" className="section-title">Topics</h2>
              <ul className="bento">
                {roots.map((t, i) => (
                  <li key={t.path} className={i === 0 ? "wide" : ""} style={{ "--mix": `${(i * 37) % 100}%` } as React.CSSProperties}>
                    <a className="topic-card" href={topicHref(t.path)}>
                      <span className="topic-card-count" aria-label={`${t.count} posts`}>{t.count}</span>
                      <span className="topic-card-name">{t.name}</span>
                      <span className="topic-card-subs">
                        {childrenOf(t.path).slice(0, i === 0 ? 6 : 3).map((c) => <span key={c.path}>{c.name}</span>)}
                      </span>
                      <span className="topic-card-arrow" aria-hidden="true"><Icon name="chevron" size={18} /></span>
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
      <h2 id="start-h">Let's fill your Pockt</h2>
      <ol className="steps">
        <li className="done"><span className="step-dot"><Icon name="check" size={16} /></span>Create your account</li>
        <li><span className="step-dot">2</span>Pick a look you like in <a href="#/settings">Settings</a></li>
        <li><span className="step-dot">3</span>Add the sync shortcut to your browser (about 2 minutes)</li>
        <li><span className="step-dot">4</span>Open instagram.com and tap the shortcut</li>
      </ol>
      <a className="btn btn-primary" href="#/sync">Set up sync</a>
    </section>
  );
}

// Free Gemini (Flash-Lite): about 500 requests a day × 10 posts each.
const FREE_POSTS_PER_DAY = 5000;

function sortingLine(stats: { total: number; pending: number; sorted: number } | null, remaining: number): string {
  const left = remaining || stats?.pending || 0;
  if (!stats || !stats.total) return `${left.toLocaleString()} left. You can keep browsing.`;
  const done = stats.total - left;
  const pct = Math.floor((done / stats.total) * 100);
  const days = left / FREE_POSTS_PER_DAY;
  const eta = left < 300 ? "" : days < 1 ? " Done within a day on the free plan." : ` About ${Math.ceil(days)} days on the free plan.`;
  return `${done.toLocaleString()} of ${stats.total.toLocaleString()} sorted (${pct}%). Newest saves go first.${eta} You can browse everything meanwhile.`;
}
