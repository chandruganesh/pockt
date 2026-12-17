import { useEffect, useState } from "react";
import { DateFilter } from "../components/DateFilter";
import { Icon } from "../components/Icon";
import { KindTabs, type KindFilter } from "../components/Kinds";
import { PostList } from "../components/PostCard";
import { api } from "../lib/api";
import { topicHref } from "../lib/router";
import type { DateRange, Post, Topic } from "../lib/types";

/** A topic at any depth: breadcrumbs, its sub-topics, and the posts inside it. */
export function TopicPage({ path }: { path: string }) {
  const [topics, setTopics] = useState<Topic[]>([]);
  const [posts, setPosts] = useState<Post[] | null>(null);
  const [kind, setKind] = useState<KindFilter>("");
  const [range, setRange] = useState<DateRange | null>(null);

  useEffect(() => { api.topics().then(setTopics); }, []);
  useEffect(() => {
    setPosts(null);
    api.posts({ topic: path, kind: kind || undefined, range }).then(setPosts);
  }, [path, kind, range]);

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
        {current && <p className="muted">{current.count} post{current.count === 1 ? "" : "s"}</p>}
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
        {posts ? <PostList posts={posts} empty={range ? "Nothing saved here in those dates." : "No posts of this type here."} /> : <p className="muted" role="status">Loading…</p>}
      </section>
    </>
  );
}

/** Everything of one type: images, carousels, or videos & reels. */
export function TypePage({ kind }: { kind: KindFilter }) {
  const [value, setValue] = useState<KindFilter>(kind);
  const [posts, setPosts] = useState<Post[] | null>(null);
  const [range, setRange] = useState<DateRange | null>(null);
  useEffect(() => { setPosts(null); api.posts({ kind: value || undefined, range }).then(setPosts); }, [value, range]);
  return (
    <>
      <nav aria-label="Breadcrumb" className="crumbs"><ol><li><a href="#/">Home</a></li><li><span aria-current="page">By type</span></li></ol></nav>
      <header className="page-head"><h1>By type</h1></header>
      <KindTabs value={value} onChange={setValue} />
      <DateFilter value={range} onChange={setRange} />
      {posts ? <PostList posts={posts} empty={range ? "Nothing saved in those dates." : undefined} /> : <p className="muted" role="status">Loading…</p>}
    </>
  );
}
