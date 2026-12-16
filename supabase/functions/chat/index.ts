// Chatbot: answers questions about your saved posts using your topic tree,
// and replies with tappable topics and posts.
import { adminClient, corsHeaders, json, userIdFrom } from "../_shared/common.ts";
import { generateJson, RateLimited } from "../_shared/gemini.ts";

type Msg = { role: "user" | "assistant"; content: string };

const SCHEMA = {
  type: "OBJECT",
  properties: {
    reply: { type: "STRING", description: "Short, friendly answer. Ask a follow-up question when the request is broad." },
    topics: { type: "ARRAY", items: { type: "STRING" }, description: "Topic paths to offer as buttons, exactly as listed." },
    posts: { type: "ARRAY", items: { type: "STRING" }, description: "Post codes to show, exactly as listed. Max 12." },
  },
  required: ["reply", "topics", "posts"],
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  const uid = await userIdFrom(req);
  if (!uid) return json({ error: "Please sign in again." }, 401);

  let messages: Msg[];
  try { messages = ((await req.json()).messages ?? []).slice(-8); } catch { return json({ error: "Invalid data." }, 400); }
  if (!messages.length) return json({ error: "Ask me something." }, 400);

  const db = adminClient();
  const [{ data: topics }, { data: posts }] = await Promise.all([
    db.from("topic_counts").select("path, post_count").eq("user_id", uid).order("path"),
    db.from("posts")
      .select("code, kind, username, summary, post_topics(topics(path))")
      .eq("user_id", uid).eq("status", "sorted").is("removed_at", null)
      .order("created_at", { ascending: false }).limit(400),
  ]);

  const topicLines = (topics ?? []).filter((t) => t.post_count > 0).map((t) => `${t.path.replaceAll("/", " / ")} (${t.post_count})`);
  const postLines = (posts ?? []).map((p) => {
    // deno-lint-ignore no-explicit-any
    const paths = (p.post_topics as any[] ?? []).map((pt) => pt.topics?.path).filter(Boolean).join("; ");
    return `${p.code} | ${p.kind} | @${p.username ?? "?"} | ${paths} | ${p.summary ?? ""}`;
  });

  const context =
`The user's saved Instagram posts, sorted into topics.

TOPICS (path and number of posts):
${topicLines.join("\n") || "(none yet)"}

POSTS (code | type | creator | topics | summary):
${postLines.join("\n") || "(none yet)"}

How to answer:
- If the question is broad (e.g. "anything about learning?"), say what you found and offer the matching topics as buttons; don't list posts yet.
- If the question is specific, or the user picked a topic, return the matching post codes.
- Only use topic paths and post codes from the lists above. If nothing matches, say so kindly and suggest close topics.
- Keep replies to 1–3 sentences.

CONVERSATION:
${messages.map((m) => `${m.role === "user" ? "User" : "Assistant"}: ${m.content.slice(0, 1000)}`).join("\n")}`;

  try {
    const out = await generateJson<{ reply: string; topics: string[]; posts: string[] }>(
      [{ text: context }], SCHEMA, "You help someone find things in their saved Instagram posts.");
    const validTopics = new Set((topics ?? []).map((t) => t.path));
    const validPosts = new Set((posts ?? []).map((p) => p.code));
    return json({
      reply: out.reply,
      topics: (out.topics ?? []).map((t) => t.split("/").map((s) => s.trim()).join("/")).filter((t) => validTopics.has(t)).slice(0, 10),
      posts: (out.posts ?? []).filter((c) => validPosts.has(c)).slice(0, 12),
    });
  } catch (e) {
    if (e instanceof RateLimited) {
      return json({ reply: "I've hit the free AI limit for the moment. Try again in a minute, or browse your topics meanwhile.", topics: [], posts: [] });
    }
    console.error(e);
    return json({ error: "The assistant couldn't answer right now." }, 500);
  }
});
