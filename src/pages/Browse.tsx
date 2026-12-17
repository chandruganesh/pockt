import { useEffect, useState } from "react";
import { DateFilter } from "../components/DateFilter";
import { Icon } from "../components/Icon";
import { KindTabs, type KindFilter } from "../components/Kinds";
import { PostList } from "../components/PostCard";
import { api } from "../lib/api";
import { usePagedPosts } from "../lib/usePagedPosts";
import { topicHref } from "../lib/router";
import type { DateRange, Topic } from "../lib/types";

/** A topic at any depth: breadcrumbs, its sub-topics, and the posts inside it. */
export function TopicPage({ path }: { path: string }) {
  const [topics, setTopics] = useState<Topic[]>([]);
  const [kind, setKind] = useState<KindFilter>("");
  const [range, setRange] = useState<DateRange | null>(null);
  const paged = usePagedPosts({ topic: path, kind: kind || undefined, range });

  useEffect(() => { api.topics().then(setTopics).catch(() => {}); }, []);

  const parts = path.split("/");
  const current = topics.find((t) => t.path === path);
  const subs = topics.filter((t) => t.parentPath === path && t.count > 0);

  return (
    <>
      <nav aria-label="Breadcrumb" className="crumbs">
        <ol>
          <li><a href="#/">Home</a></li>
          {parts.map((name, i) => {
            const p = parts.slice(0, i + 1).join("/");
            const last = i === parts.length - 1;
            return <li key={p}>{last ? <span aria-current="page">{name}</span> : <a href={topicHref(p)}>{name}</a>}</li>;
          })}
        </ol>
      </nav>
      <header className="page-head">
        <h1>{parts[parts.length - 1]}</h1>
        {current && <p className="muted">{current.count.toLocaleString()} post{current.count === 1 ? "" : "s"}</p>}
      </header>

      {subs.length > 0 && (
        <section aria-labelledby="subs-h">
          <h2 id="subs-h" className="section-title">Narrow down</h2>
          <ul className="sub-list">
            {subs.map((t) => (
              <li key={t.path}>
                <a href={topicHref(t.path)} className="sub-item">
                  <span>{t.name}</span>
                  <span className="count">{t.count}</span>
                  <Icon name="chevron" size={18} />
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section aria-labelledby="posts-h">
        <h2 id="posts-h" className="section-title">{subs.length ? "All posts in this topic" : "Posts"}</h2>
        <KindTabs value={kind} onChange={setKind} />
        <DateFilter value={range} onChange={setRange} />
        <Paged {...paged} empty={range ? "Nothing saved here in those dates." : "No posts of this type here."} />
      </section>
    </>
  );
}

/** Everything of one type: images, carousels, or videos & reels. */
export function TypePage({ kind }: { kind: KindFilter }) {
  const [value, setValue] = useState<KindFilter>(kind);
  const [range, setRange] = useState<DateRange | null>(null);
  const paged = usePagedPosts({ kind: value || undefined, range });
  return (
    <>
      <nav aria-label="Breadcrumb" className="crumbs"><ol><li><a href="#/">Home</a></li><li><span aria-current="page">By type</span></li></ol></nav>
      <header className="page-head"><h1>By type</h1></header>
      <KindTabs value={value} onChange={setValue} />
      <DateFilter value={range} onChange={setRange} />
      <Paged {...paged} empty={range ? "Nothing saved in those dates." : undefined} />
    </>
  );
}

/** A post list that grows a page at a time. */
function Paged({ posts, more, loading, error, showMore, retry, empty }: ReturnType<typeof usePagedPosts> & { empty?: string }) {
  if (!posts) return <p className="muted" role="status">Loading…</p>;
  return (
    <>
      {posts.length > 0 || !error ? <PostList posts={posts} empty={empty} /> : null}
      {error && <p className="notice" role="alert">{error} <button type="button" className="link-btn" onClick={retry}>Try again</button></p>}
      {more && !error && (
        <button type="button" className="btn show-more" onClick={showMore} disabled={loading}>
          {loading ? "Loading…" : `Show more (${posts.length.toLocaleString()} shown)`}
        </button>
      )}
    </>
  );
}
