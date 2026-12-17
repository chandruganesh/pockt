// Chatbot: answers questions about your saved posts using your topic tree and save dates,
// and replies with tappable topics and posts.
// The AI reads the question (including dates like "between 1 Oct and Nov 2026");
// the filtering and counting by date is done here, exactly, not by the AI.
import { adminClient, corsHeaders, json, userIdFrom } from "../_shared/common.ts";
import { generateJson, RateLimited } from "../_shared/gemini.ts";

type Msg = { role: "user" | "assistant"; content: string };
type Save = { saved_at: string; precision: "exact" | "window" | "unknown" };
type Row = { code: string; kind: string; username: string | null; summary: string | null; saves: Save[]; post_topics: { topics: { path: string } | null }[] };

const SCHEMA = {
  type: "OBJECT",
  properties: {
    reply: { type: "STRING", description: "Short, friendly answer. Ask a follow-up question when the request is broad." },
    date_from: { type: "STRING", description: "Start of a save-date range the user asked about, YYYY-MM-DD, or empty." },
    date_to: { type: "STRING", description: "End of that range, YYYY-MM-DD (inclusive), or empty." },
    topics: { type: "ARRAY", items: { type: "STRING" }, description: "Topic paths to offer as buttons, or to limit a date search to, exactly as listed." },
    posts: { type: "ARRAY", items: { type: "STRING" }, description: "Post codes to show, exactly as listed. Max 12." },
  },
  required: ["reply", "date_from", "date_to", "topics", "posts"],
};

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  const uid = await userIdFrom(req);
  if (!uid) return json({ error: "Please sign in again." }, 401);

  let messages: Msg[], today: string;
  try {
    const body = await req.json();
    messages = (body.messages ?? []).slice(-8);
    today = DATE_RE.test(body.today ?? "") ? body.today : new Date().toISOString().slice(0, 10);
  } catch { return json({ error: "Invalid data." }, 400); }
  if (!messages.length) return json({ error: "Ask me something." }, 400);

  const db = adminClient();
  const [{ data: topics }, { data: rows }] = await Promise.all([
    db.from("topic_counts").select("path, post_count").eq("user_id", uid).order("path"),
    db.from("posts")
      .select("code, kind, username, summary, saves(saved_at, precision), post_topics(topics(path))")
      .eq("user_id", uid).eq("status", "sorted").is("removed_at", null)
      .order("created_at", { ascending: false }).limit(600),
  ]);
  const posts = (rows ?? []) as unknown as Row[];
  const pathsOf = (p: Row) => (p.post_topics ?? []).map((pt) => pt.topics?.path).filter((x): x is string => !!x);
  const savedText = (p: Row) => (p.saves ?? []).map((s) =>
    s.precision === "unknown" ? `before ${s.saved_at.slice(0, 10)}` : s.saved_at.slice(0, 10)).join(", ");

  const topicLines = (topics ?? []).filter((t) => t.post_count > 0).map((t) => `${t.path.replaceAll("/", " / ")} (${t.post_count})`);
  const postLines = posts.slice(0, 400).map((p) =>
    `${p.code} | ${p.kind} | @${p.username ?? "?"} | ${pathsOf(p).join("; ")} | saved ${savedText(p)} | ${p.summary ?? ""}`);

  const context =
`Today is ${today}. The user's saved Instagram posts, sorted into topics.

TOPICS (path and number of posts):
${topicLines.join("\n") || "(none yet)"}

POSTS (code | type | creator | topics | when saved | summary):
${postLines.join("\n") || "(none yet)"}

How to answer:
- If the user mentions when they saved things ("between 1 Oct and Nov 2026", "last month", "in September", "this week"),
  fill date_from and date_to with that range (a whole month when only a month is named; the current year when no year is given).
  Also fill topics if they limit it to a subject. The app lists and counts the posts itself, so keep the reply short.
- If the question is broad (e.g. "anything about learning?"), say what you found and offer the matching topics as buttons; don't list posts yet.
- If the question is specific, or the user picked a topic, return the matching post codes.
- Only use topic paths and post codes from the lists above. If nothing matches, say so kindly and suggest close topics.
- Keep replies to 1–3 sentences.

CONVERSATION:
${messages.map((m) => `${m.role === "user" ? "User" : "Assistant"}: ${m.content.slice(0, 1000)}`).join("\n")}`;

  try {
    const out = await generateJson<{ reply: string; date_from: string; date_to: string; topics: string[]; posts: string[] }>(
      [{ text: context }], SCHEMA, "You help someone find things in their saved Instagram posts.");
    const validTopics = new Set((topics ?? []).map((t) => t.path));
    const chosenTopics = (out.topics ?? []).map((t) => t.split("/").map((s) => s.trim()).join("/")).filter((t) => validTopics.has(t));

    // ----- Date question: filter and group here, exactly -----
    if (DATE_RE.test(out.date_from) && DATE_RE.test(out.date_to)) {
      const range = out.date_from <= out.date_to ? { from: out.date_from, to: out.date_to } : { from: out.date_to, to: out.date_from };
      const inTopic = (p: Row) => !chosenTopics.length || pathsOf(p).some((x) => chosenTopics.some((t) => x === t || x.startsWith(t + "/")));
      const matches = posts.filter((p) => inTopic(p) && (p.saves ?? []).some((s) =>
        s.precision !== "unknown" && s.saved_at.slice(0, 10) >= range.from && s.saved_at.slice(0, 10) <= range.to));
      const undated = posts.filter((p) => inTopic(p) && (p.saves ?? []).length > 0 && p.saves.every((s) => s.precision === "unknown")).length;
      const groups = groupByTopic(matches.map(pathsOf), chosenTopics);
      return json({
        reply: matches.length
          ? `You saved ${matches.length} post${matches.length === 1 ? "" : "s"} in that time${chosenTopics.length ? " on that topic" : ""}. Here they are by topic:`
          : "I couldn't find anything you saved in that time.",
        range,
        topics: groups,
        posts: matches.length <= 12 ? matches.map((p) => p.code) : [],
        undated,
      });
    }

    // ----- Everything else -----
    const validPosts = new Set(posts.map((p) => p.code));
    return json({
      reply: out.reply,
      range: null,
      topics: chosenTopics.slice(0, 10).map((path) => ({ path })),
      posts: (out.posts ?? []).filter((c) => validPosts.has(c)).slice(0, 12),
      undated: 0,
    });
  } catch (e) {
    if (e instanceof RateLimited) {
      return json({ reply: "I've hit the free AI limit for the moment. Try again in a minute, or browse your topics meanwhile.", range: null, topics: [], posts: [], undated: 0 });
    }
    console.error(e);
    return json({ error: "The assistant couldn't answer right now." }, 500);
  }
});

/**
 * Counts posts per topic, at the level that best splits them: top-level topics,
 * or one level down when everything sits under one topic (or a topic was chosen).
 */
function groupByTopic(postPaths: string[][], within: string[]) {
  const base = within.length === 1 ? within[0].split("/").length : 0;
  const count = (depth: number) => {
    const m = new Map<string, number>();
    for (const paths of postPaths) {
      const seen = new Set<string>();
      for (const p of paths) {
        const parts = p.split("/");
        seen.add(parts.slice(0, Math.min(depth, parts.length)).join("/"));
      }
      for (const k of seen) m.set(k, (m.get(k) ?? 0) + 1);
    }
    return m;
  };
  let groups = count(base + 1);
  if (groups.size === 1) groups = count(base + 2);
  return [...groups.entries()].sort((a, b) => b[1] - a[1]).map(([path, n]) => ({ path, count: n }));
}
