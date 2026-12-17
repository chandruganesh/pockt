import { useEffect, useRef, useState } from "react";
import { Icon } from "../components/Icon";
import { PostCard } from "../components/PostCard";
import { api } from "../lib/api";
import { topicName, type ChatMessage, type Topic } from "../lib/types";

const STARTERS = ["Is there anything about learning?", "What did I save about health?", "Show me workout reels", "Anything on AI?"];
const STORE = "savestash:chat";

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
      setMessages([...next, { role: "assistant", content: r.reply, topics: r.topics, posts: r.posts }]);
    } catch (e) {
      setMessages([...next, { role: "assistant", content: `Sorry, I couldn't answer that. ${e instanceof Error ? e.message : ""}` }]);
    } finally {
      setBusy(false);
    }
  }

  // Tapping a topic doesn't need the AI: show its sub-topics, or its posts.
  async function openTopic(path: string) {
    const subs = topics.filter((t) => t.parentPath === path && t.count > 0);
    const user: ChatMessage = { role: "user", content: topicName(path) };
    if (subs.length > 1) {
      setMessages((m) => [...m, user, { role: "assistant", content: `What about ${topicName(path)}?`, topics: [...subs.map((s) => s.path), `${path}|all`] }]);
      return;
    }
    const realPath = path.replace(/\|all$/, "");
    const posts = await api.posts({ topic: realPath, limit: 30 });
    setMessages((m) => [...m, user, {
      role: "assistant",
      content: posts.length ? `Here ${posts.length === 1 ? "is 1 post" : `are ${posts.length} posts`} about ${topicName(realPath)}. Tap one to open it in Instagram.` : "Nothing saved there yet.",
      posts,
    }]);
  }

  return (
    <div className="chat">
      <header className="page-head">
        <span className="orb big" aria-hidden="true" />
        <h1>Ask your <span className="grad">stash</span></h1>
        <p className="muted">Ask in your own words. Tap a topic to narrow down, then a post to open it in Instagram.</p>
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
            <p className="bubble"><span className="sr-only">{m.role === "user" ? "You: " : "SaveStash: "}</span>{m.content}</p>
            {m.topics && m.topics.length > 0 && (
              <div className="chip-row">
                {m.topics.map((t) => (
                  <button key={t} type="button" className="chip" onClick={() => openTopic(t)}>
                    {t.endsWith("|all") ? `All of ${topicName(t.slice(0, -4))}` : topicName(t)}
                  </button>
                ))}
              </div>
            )}
            {m.posts && m.posts.length > 0 && <div className="post-list">{m.posts.map((p) => <PostCard key={p.id} post={p} />)}</div>}
          </div>
        ))}
        {busy && <div className="msg msg-assistant"><span className="orb thinking" aria-hidden="true" /><p className="bubble typing" role="status">Looking through your saves…</p></div>}
        <div ref={endRef} />
      </div>

      <form className="composer" onSubmit={(e) => { e.preventDefault(); ask(text); }}>
        <label htmlFor="ask" className="sr-only">Ask about your saved posts</label>
        <input id="ask" value={text} onChange={(e) => setText(e.target.value)} placeholder="e.g. anything about yoga?" autoComplete="off" enterKeyHint="send" />
        <button type="submit" className="btn btn-primary btn-icon" disabled={!text.trim() || busy} aria-label="Send">
          <Icon name="send" size={20} />
        </button>
      </form>
      {messages.length > 0 && <button type="button" className="link-btn" onClick={() => setMessages([])}>Start over</button>}
    </div>
  );
}
