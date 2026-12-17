import { useEffect, useMemo, useState } from "react";
import { Icon } from "../components/Icon";
import { api } from "../lib/api";
import { topicHref } from "../lib/router";
import type { Topic } from "../lib/types";

type Order = "most" | "az" | "fewest";
const ORDERS: [Order, string][] = [["most", "Most posts"], ["az", "A–Z"], ["fewest", "Fewest"]];

/** Every topic as a tree: branches open and close, with post counts and a bar for size. */
export function TopicsPage() {
  const [topics, setTopics] = useState<Topic[] | null>(null);
  const [error, setError] = useState(false);
  const [order, setOrder] = useState<Order>("most");
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<Set<string>>(new Set());

  useEffect(() => { api.topics().then((t) => setTopics(t.filter((x) => x.count > 0))).catch(() => setError(true)); }, []);

  const children = useMemo(() => {
    const m = new Map<string | null, Topic[]>();
    for (const t of topics ?? []) m.set(t.parentPath, [...(m.get(t.parentPath) ?? []), t]);
    const cmp = (a: Topic, b: Topic) => order === "az" ? a.name.localeCompare(b.name) : order === "most" ? b.count - a.count || a.name.localeCompare(b.name) : a.count - b.count || a.name.localeCompare(b.name);
    for (const list of m.values()) list.sort(cmp);
    return m;
  }, [topics, order]);

  // Searching shows matching topics with their branches opened.
  const q = query.trim().toLowerCase();
  const visible = useMemo(() => {
    if (!q || !topics) return null;
    const keep = new Set<string>();
    for (const t of topics) if (t.name.toLowerCase().includes(q)) {
      const parts = t.path.split("/");
      for (let i = 1; i <= parts.length; i++) keep.add(parts.slice(0, i).join("/"));
    }
    return keep;
  }, [q, topics]);

  const roots = children.get(null) ?? [];
  const biggest = Math.max(1, ...roots.map((t) => t.count));
  const withKids = (topics ?? []).filter((t) => children.has(t.path)).map((t) => t.path);
  const toggle = (path: string) => setOpen((s) => { const n = new Set(s); if (n.has(path)) n.delete(path); else n.add(path); return n; });

  return (
    <>
      <nav aria-label="Breadcrumb" className="crumbs"><ol><li><a href="#/">Home</a></li><li><span aria-current="page">Topics</span></li></ol></nav>
      <header className="page-head">
        <h1>Topics</h1>
        {topics && <p className="muted">{topics.length.toLocaleString()} topic{topics.length === 1 ? "" : "s"} in {roots.length} main branch{roots.length === 1 ? "" : "es"}</p>}
      </header>

      {error && <p className="notice" role="alert">Couldn't load topics. Check your connection and try again.</p>}
      {topics && topics.length === 0 && (
        <p className="empty">No topics yet. They appear here as Pockt sorts your posts; see progress under <a href="#/sorting">Sorted</a>.</p>
      )}
      {!topics && !error && <p className="muted" role="status">Loading…</p>}

      {topics && topics.length > 0 && (
        <>
          <form role="search" className="search" onSubmit={(e) => e.preventDefault()}>
            <Icon name="search" size={20} />
            <label htmlFor="tq" className="sr-only">Find a topic</label>
            <input id="tq" type="search" placeholder="Find a topic" value={query} onChange={(e) => setQuery(e.target.value)} autoComplete="off" />
          </form>
          <div className="lib-tools">
            <div className="segmented" role="radiogroup" aria-label="Order topics by">
              {ORDERS.map(([o, label]) => (
                <button key={o} type="button" role="radio" aria-checked={order === o} className={order === o ? "on" : ""} onClick={() => setOrder(o)}>{label}</button>
              ))}
            </div>
            {!visible && (
              open.size < withKids.length
                ? <button type="button" className="link-btn" onClick={() => setOpen(new Set(withKids))}>Open all</button>
                : <button type="button" className="link-btn" onClick={() => setOpen(new Set())}>Close all</button>
            )}
          </div>

          {visible && visible.size === 0 && <p className="empty">No topic matches “{query}”.</p>}
          <ul className="tree" role="list">
            {roots.filter((t) => !visible || visible.has(t.path)).map((t) => (
              <Branch key={t.path} topic={t} tree={children} open={open} toggle={toggle} visible={visible} scale={biggest} />
            ))}
          </ul>
        </>
      )}
    </>
  );
}

/** One topic; its bar shows its size against its parent (main branches: against the biggest). */
function Branch({ topic, tree, open, toggle, visible, scale }: {
  topic: Topic; tree: Map<string | null, Topic[]>; open: Set<string>; toggle: (p: string) => void; visible: Set<string> | null; scale: number;
}) {
  const kids = (tree.get(topic.path) ?? []).filter((t) => !visible || visible.has(t.path));
  const isOpen = visible ? kids.length > 0 : open.has(topic.path);
  const pct = Math.max(2, Math.round((topic.count / scale) * 100));
  const groupId = `t-${topic.path.replace(/[^a-z0-9]/gi, "-")}`;
  return (
    <li className={`branch depth-${Math.min(topic.depth, 4)}`}>
      <div className="branch-row">
        {kids.length > 0 || (!visible && (tree.get(topic.path)?.length ?? 0) > 0) ? (
          <button type="button" className="branch-toggle" aria-expanded={isOpen} aria-controls={groupId}
            aria-label={`${isOpen ? "Close" : "Open"} ${topic.name}`} onClick={() => toggle(topic.path)}>
            <Icon name="chevron" size={16} />
          </button>
        ) : <span className="branch-leaf" aria-hidden="true" />}
        <a className="branch-link" href={topicHref(topic.path)}>
          <span className="branch-name">{topic.name}</span>
          <span className="branch-bar" aria-hidden="true"><span style={{ width: `${pct}%` }} /></span>
        </a>
        <span className="branch-count" aria-label={`${topic.count.toLocaleString()} posts`}>{topic.count.toLocaleString()}</span>
      </div>
      {isOpen && kids.length > 0 && (
        <ul id={groupId} className="tree" role="list">
          {kids.map((k) => <Branch key={k.path} topic={k} tree={tree} open={open} toggle={toggle} visible={visible} scale={Math.max(1, topic.count)} />)}
        </ul>
      )}
    </li>
  );
}
