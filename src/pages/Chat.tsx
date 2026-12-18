import { useEffect, useRef, useState } from "react";
import { Icon } from "../components/Icon";
import { PostCard } from "../components/PostCard";
import { api } from "../lib/api";
import { describeRange } from "../lib/dates";
import { searchHref } from "./Browse";
import { topicName, type ChatMessage, type DateRange, type Topic } from "../lib/types";

const STARTERS = [
  "Show all my cricket videos",
  "Find every recipe I saved",
  "What did I save last month?",
  "Show my topics",
];
const STORE = "pockt:chat";

export function Chat() {
  const [messages, setMessages] = useState<ChatMessage[]>(() => {
    try { return JSON.parse(sessionStorage.getItem(STORE) ?? "[]"); } catch { return []; }
  });
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [topics, setTopics] = useState<Topic[]>([]);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => { api.topics().then(setTopics); }, []);
  useEffect(() => {
    sessionStorage.setItem(STORE, JSON.stringify(messages.slice(-30)));
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages]);

  async function ask(question: string) {
    const q = question.trim();
    if (!q || busy) return;
    const next: ChatMessage[] = [...messages, { role: "user", content: q }];
    setMessages(next);
    setText("");
    setBusy(true);
    try {
      const r = await api.chat(next);
      setMessages([...next, { role: "assistant", content: r.reply, topics: r.topics, posts: r.posts, range: r.range, undated: r.undated, search: r.search, total: r.total }]);
    } catch (e) {
      setMessages([...next, { role: "assistant", content: `Sorry, I couldn't answer that. ${e instanceof Error ? e.message : ""}` }]);
    } finally {
      setBusy(false);
    }
  }

  // Tapping a topic doesn't need the AI: show its sub-topics, or its posts. A date range carries over.
  async function openTopic(path: string, range: DateRange | null = null) {
    const realPath = path.replace(/\|all$/, "");
    const user: ChatMessage = { role: "user", content: topicName(realPath) };
    if (!path.endsWith("|all")) {
      const subs = topics.filter((t) => t.parentPath === path && t.count > 0);
      if (subs.length > 1) {
        let chips = subs.map((s) => ({ path: s.path, count: s.count as number | undefined }));
        if (range) {
          // Only sub-topics that have saves in the range, with counts for the range.
          const counts = await api.rangeTopicCounts(range, path);
          chips = subs.map((s) => ({ path: s.path, count: counts[s.path] ?? 0 })).filter((c) => c.count > 0);
        }
        if (chips.length > 1) {
          setMessages((m) => [...m, user, { role: "assistant", content: `What about ${topicName(path)}?`, topics: [...chips, { path: `${path}|all` }], range }]);
          return;
        }
      }
    }
    const posts = await api.posts({ topic: realPath, range, limit: 30 });
    const when = range ? ` saved ${describeRange(range)}` : "";
    const tap = posts.length === 1 ? "Tap it" : "Tap one";
    setMessages((m) => [...m, user, {
      role: "assistant",
      content: posts.length
        ? `Here ${posts.length === 1 ? "is 1 post" : `are ${posts.length} posts`} about ${topicName(realPath)}${when}. ${tap} to open it in Instagram.`
        : `Nothing about ${topicName(realPath)}${when}.`,
      posts, range,
    }]);
  }

  return (
    <div className="chat">
      <header className="page-head">
        <span className="orb big" aria-hidden="true" />
        <h1>Ask your <span className="grad">Pockt</span></h1>
        <p className="muted">Ask in your own words. It searches all your saves, including ones not sorted yet. Then say "only reels" or "from 2024" to narrow down.</p>
      </header>

      <div className="chat-log" role="log" aria-live="polite" aria-label="Conversation">
        {messages.length === 0 && (
          <div className="starters">
            <p className="muted">Try one of these:</p>
            {STARTERS.map((s) => <button key={s} type="button" className="chip" onClick={() => ask(s)}>{s}</button>)}
          </div>
        )}
        {messages.map((m, i) => (
          <div key={i} className={`msg msg-${m.role}`}>
            {m.role === "assistant" && <span className="orb" aria-hidden="true" />}
            <div className="bubble">
              {m.range && <p className="range-head"><Icon name="calendar" size={13} />{describeRange(m.range)}</p>}
              <p><span className="sr-only">{m.role === "user" ? "You: " : "Pockt: "}</span>{m.content}</p>
              {!!m.undated && (
                <p className="note">
                  {m.undated} more {m.undated === 1 ? "post was" : "posts were"} saved before your first sync, so the exact date isn't known.
                  Upload your Instagram export once (Sync → Instagram export) to fill in exact dates.
                </p>
              )}
            </div>
            {m.topics && m.topics.length > 0 && (
              <div className="chip-row">
                {m.topics.map((t) => (
                  <button key={t.path} type="button" className="chip" onClick={() => openTopic(t.path, m.range ?? null)}
                    aria-label={t.count != null ? `${topicName(t.path.replace(/\|all$/, ""))}, ${t.count} post${t.count === 1 ? "" : "s"}` : undefined}>
                    {t.path.endsWith("|all") ? `All of ${topicName(t.path.slice(0, -4))}` : topicName(t.path)}
                    {t.count != null && <span className="chip-count" aria-hidden="true">{t.count}</span>}
                  </button>
                ))}
              </div>
            )}
            {m.posts && m.posts.length > 0 && <div className="post-list">{m.posts.map((p) => <PostCard key={p.id} post={p} />)}</div>}
            {m.search && !!m.total && (
              <a className="btn btn-primary see-all" href={searchHref(m.search)}>
                {m.total > (m.posts?.length ?? 0) ? `See all ${m.total.toLocaleString()}` : "Open as a grid"}
                <Icon name="grid" size={16} />
              </a>
            )}
          </div>
        ))}
        {busy && <div className="msg msg-assistant"><span className="orb thinking" aria-hidden="true" /><p className="bubble typing" role="status">Looking through your saves…</p></div>}
        <div ref={endRef} />
      </div>

      <form className="composer" onSubmit={(e) => { e.preventDefault(); ask(text); }}>
        <label htmlFor="ask" className="sr-only">Ask about your saved posts</label>
        <input id="ask" value={text} onChange={(e) => setText(e.target.value)} placeholder="e.g. all my Dhoni videos" autoComplete="off" enterKeyHint="send" />
        <button type="submit" className="btn btn-primary btn-icon" disabled={!text.trim() || busy} aria-label="Send">
          <Icon name="send" size={20} />
        </button>
      </form>
      {messages.length > 0 && <button type="button" className="link-btn" onClick={() => setMessages([])}>Start over</button>}
    </div>
  );
}
