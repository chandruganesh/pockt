import { useEffect, useState } from "react";
import { Icon } from "../components/Icon";
import { type KindFilter } from "../components/Kinds";
import { Library } from "../components/Library";
import { api } from "../lib/api";
import { topicHref } from "../lib/router";
import type { Topic } from "../lib/types";

/** A topic at any depth: breadcrumbs, its sub-topics, and the posts inside it. */
export function TopicPage({ path }: { path: string }) {
  const [topics, setTopics] = useState<Topic[]>([]);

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
        <Library topic={path} />
      </section>
    </>
  );
}

/** Every saved post, or one type of post, with sort, dates and view options. */
export function LibraryPage({ kind = "" }: { kind?: KindFilter }) {
  return (
    <>
      <nav aria-label="Breadcrumb" className="crumbs"><ol><li><a href="#/">Home</a></li><li><span aria-current="page">Your saves</span></li></ol></nav>
      <header className="page-head"><h1>Your saves</h1></header>
      <Library kind={kind} />
    </>
  );
}
