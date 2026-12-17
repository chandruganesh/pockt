import { api } from "../lib/api";
import { topicHref } from "../lib/router";
import { instagramUrl, KIND_LABEL, topicName, type Post } from "../lib/types";
import { Icon } from "./Icon";

const fmt = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" });
const fmtDate = (d: string) => fmt.format(new Date(d + "T00:00:00"));

export function PostCard({ post }: { post: Post }) {
  const kindIcon = post.kind === "reel" || post.kind === "video" ? "play" : post.kind === "carousel" ? "layers" : "image";
  const by = post.username ? `@${post.username}` : "Unknown creator";
  const label = `${KIND_LABEL[post.kind]} by ${by}${post.summary ? `: ${post.summary}` : ""}. Opens in Instagram.`;
  return (
    <article className="post">
      <a className="post-link" href={api.demo ? "#" : instagramUrl(post)} target="_blank" rel="noopener noreferrer"
        aria-label={label}
        onClick={api.demo ? (e) => { e.preventDefault(); alert("Demo post. In the real app, this opens the post in the Instagram app."); } : undefined}>
        <div className="post-thumb">
          {post.thumbUrl
            ? <img src={post.thumbUrl} alt="" loading="lazy" decoding="async" />
            : <div className="post-thumb-empty"><Icon name={kindIcon} size={34} /></div>}
          <span className="kind-badge"><Icon name={kindIcon} size={13} />{KIND_LABEL[post.kind]}</span>
          <span className="post-open" aria-hidden="true"><Icon name="external" size={15} /></span>
          <span className="post-by">{by}</span>
        </div>
        <div className="post-body">
          <p className="post-summary">{post.summary ?? (post.status === "pending" ? "Sorting…" : "No description yet")}</p>
          {post.savedDates.length > 0 && <p className="post-meta">Saved {post.savedDates.map(fmtDate).join(" · ")}</p>}
        </div>
      </a>
      {post.topics.length > 0 && (
        <p className="post-topics">
          {post.topics.map((t) => <a key={t} className="tag" href={topicHref(t)}>#{topicName(t).replace(/\s+/g, "")}</a>)}
        </p>
      )}
    </article>
  );
}

export function PostList({ posts, empty }: { posts: Post[]; empty?: string }) {
  if (!posts.length) return <p className="empty">{empty ?? "Nothing here yet."}</p>;
  return <div className="post-list">{posts.map((p) => <PostCard key={p.id} post={p} />)}</div>;
}
