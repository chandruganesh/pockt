import { useEffect, useRef, useState } from "react";
import { api } from "../lib/api";
import { describeSave } from "../lib/dates";
import { topicHref } from "../lib/router";
import { instagramUrl, KIND_LABEL, topicName, type DateRange, type Post, type PostSort, type SearchSpec } from "../lib/types";
import { usePagedPosts } from "../lib/usePagedPosts";
import { DateFilter } from "./DateFilter";
import { Icon } from "./Icon";
import { KindTabs, type KindFilter } from "./Kinds";
import { PostCard } from "./PostCard";

type View = { mode: "grid" | "list"; cols: 2 | 4 | 6 };
const VIEW_KEY = "pockt:view";

const SORTS: [PostSort, string][] = [
  ["saved_desc", "Newest saved first"],
  ["saved_asc", "Oldest saved first"],
  ["posted_desc", "Newest posted first"],
  ["posted_asc", "Oldest posted first"],
];

function readView(): View {
  try {
    const v = JSON.parse(localStorage.getItem(VIEW_KEY) ?? "");
    if ((v.mode === "grid" || v.mode === "list") && [2, 4, 6].includes(v.cols)) return v;
  } catch { /* default */ }
  return { mode: "grid", cols: 2 };
}

/**
 * Every saved post that matches: type tabs, sort, date range, and a choice of
 * grid (2, 4 or 6 across) or list. Used for all saves, each type, and each topic.
 */
export function Library({ topic, search, kind: initialKind = "", sortable = true }: { topic?: string; search?: SearchSpec; kind?: KindFilter; sortable?: boolean }) {
  const [kind, setKind] = useState<KindFilter>(initialKind);
  const [range, setRange] = useState<DateRange | null>(search?.range ?? null);
  const [sort, setSort] = useState<PostSort>("saved_desc");
  const [view, setView] = useState<View>(readView);
  const paged = usePagedPosts({ topic, search: search ? { ...search, range: null } : undefined, kind: kind || undefined, range, sort });

  useEffect(() => { setKind(initialKind); }, [initialKind]);
  useEffect(() => { localStorage.setItem(VIEW_KEY, JSON.stringify(view)); }, [view]);

  const sortLabel = SORTS.find(([s]) => s === sort)?.[1].toLowerCase();
  return (
    <section className="library" aria-label="Saved posts">
      <KindTabs value={kind} onChange={setKind} />

      <div className="lib-tools">
        {sortable && (
          <label className="sort-select">
            <span className="sr-only">Sort</span>
            <select value={sort} onChange={(e) => setSort(e.target.value as PostSort)}>
              {SORTS.map(([s, label]) => <option key={s} value={s}>{label}</option>)}
            </select>
          </label>
        )}
        <div className="view-toggle" role="radiogroup" aria-label="View">
          <button type="button" role="radio" aria-checked={view.mode === "grid"} aria-label="Grid" className={view.mode === "grid" ? "on" : ""} onClick={() => setView((v) => ({ ...v, mode: "grid" }))}><Icon name="grid" size={18} /></button>
          <button type="button" role="radio" aria-checked={view.mode === "list"} aria-label="List" className={view.mode === "list" ? "on" : ""} onClick={() => setView((v) => ({ ...v, mode: "list" }))}><Icon name="list" size={18} /></button>
        </div>
        {view.mode === "grid" && (
          <div className="view-toggle" role="radiogroup" aria-label="Tiles per row">
            {([2, 4, 6] as const).map((n) => (
              <button key={n} type="button" role="radio" aria-checked={view.cols === n} aria-label={`${n} per row`} className={view.cols === n ? "on" : ""} onClick={() => setView((v) => ({ ...v, cols: n }))}>{n}</button>
            ))}
          </div>
        )}
      </div>

      <DateFilter value={range} onChange={setRange} />

      <p className="lib-count" role="status">
        {paged.total === null ? "Counting…" : `${paged.total.toLocaleString()} post${paged.total === 1 ? "" : "s"}`}
        {sortable && paged.total ? ` · ${sortLabel}` : ""}
      </p>

      <Posts {...paged} view={view} empty={range ? "Nothing saved in those dates." : "No posts of this type here."} />
    </section>
  );
}

function Posts({ posts, more, loading, error, showMore, retry, view, empty }: ReturnType<typeof usePagedPosts> & { view: View; empty: string }) {
  const sentinel = useRef<HTMLDivElement>(null);
  // Load the next page as the end comes into view; the button stays for anyone who prefers it.
  useEffect(() => {
    const el = sentinel.current;
    if (!el || !more || error) return;
    const io = new IntersectionObserver((e) => { if (e[0].isIntersecting) showMore(); }, { rootMargin: "600px" });
    io.observe(el);
    return () => io.disconnect();
  }, [more, error, showMore, posts?.length]);

  if (!posts) return <p className="muted" role="status">Loading…</p>;
  if (!posts.length && !error) return <p className="empty">{empty}</p>;
  return (
    <>
      {view.mode === "list" ? (
        <ul className="post-rows">{posts.map((p) => <li key={p.id}><PostRow post={p} /></li>)}</ul>
      ) : view.cols === 2 ? (
        <div className="post-list">{posts.map((p) => <PostCard key={p.id} post={p} />)}</div>
      ) : (
        <ul className={`post-tiles cols-${view.cols}`}>{posts.map((p) => <li key={p.id}><PostTile post={p} /></li>)}</ul>
      )}
      {error && <p className="notice" role="alert">{error} <button type="button" className="link-btn" onClick={retry}>Try again</button></p>}
      {more && !error && (
        <div ref={sentinel}>
          <button type="button" className="btn show-more" onClick={showMore} disabled={loading}>
            {loading ? "Loading…" : `Show more (${posts.length.toLocaleString()} shown)`}
          </button>
        </div>
      )}
    </>
  );
}

const kindIcon = (p: Post) => (p.kind === "reel" || p.kind === "video" ? "play" : p.kind === "carousel" ? "layers" : "image");
const by = (p: Post) => (p.username ? `@${p.username}` : "Unknown creator");
const label = (p: Post) => `${KIND_LABEL[p.kind]} by ${by(p)}${p.summary ? `: ${p.summary}` : ""}. Opens in Instagram.`;
const posted = (p: Post) => p.takenAt ? `Posted ${new Date(p.takenAt).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })}` : null;

function openProps(p: Post) {
  return {
    href: api.demo ? "#" : instagramUrl(p), target: "_blank", rel: "noopener noreferrer", "aria-label": label(p),
    onClick: api.demo ? (e: React.MouseEvent) => { e.preventDefault(); alert("Demo post. In the real app, this opens the post in the Instagram app."); } : undefined,
  };
}

/** A small square, for 4 or 6 across: just the picture and its type. */
function PostTile({ post }: { post: Post }) {
  return (
    <a className="post-tile" {...openProps(post)}>
      {post.thumbUrl ? <img src={post.thumbUrl} alt="" loading="lazy" decoding="async" /> : <span className="post-tile-empty"><Icon name={kindIcon(post)} size={20} /></span>}
      <span className="post-tile-kind" aria-hidden="true"><Icon name={kindIcon(post)} size={11} /></span>
    </a>
  );
}

/** One line per post: picture, creator, description, dates and topics. */
export function PostRow({ post }: { post: Post }) {
  const save = post.saves[0] ? describeSave(post.saves[0]) : null;
  return (
    <div className="post-row">
      <a className="post-row-link" {...openProps(post)}>
        <span className="post-row-thumb">
          {post.thumbUrl ? <img src={post.thumbUrl} alt="" loading="lazy" decoding="async" /> : <Icon name={kindIcon(post)} size={20} />}
          <span className="post-tile-kind" aria-hidden="true"><Icon name={kindIcon(post)} size={10} /></span>
        </span>
        <span className="post-row-text">
          <span className="post-row-by">{by(post)}</span>
          <span className="post-row-summary">{post.summary ?? (post.status === "pending" ? "Not sorted yet" : "No description yet")}</span>
          <span className="post-row-meta">{[save, posted(post)].filter(Boolean).join(" · ")}</span>
        </span>
      </a>
      {post.topics.length > 0 && (
        <p className="post-row-topics">
          {post.topics.slice(0, 2).map((t) => <a key={t} className="tag" href={topicHref(t)}>#{topicName(t).replace(/\s+/g, "")}</a>)}
        </p>
      )}
    </div>
  );
}
