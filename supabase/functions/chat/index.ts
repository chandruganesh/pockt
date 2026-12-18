// Chatbot: finds things in your saved posts.
// The AI only works out what you mean (search words with nicknames and synonyms, type, dates,
// topics). The database then searches every post, sorted or not, and counts exactly.
import { adminClient, corsHeaders, json, userIdFrom } from "../_shared/common.ts";
import { generateJson, RateLimited } from "../_shared/gemini.ts";
import { logUsage, readPlan } from "../_shared/plan.ts";

type Msg = { role: "user" | "assistant"; content: string };
type Kind = "" | "videos" | "reel" | "video" | "image" | "carousel";
type Search = { groups: string[][]; label: string; kind: Kind; range: { from: string; to: string } | null };
type Plan = {
  action: "search" | "dates" | "topics" | "talk";
  reply: string; label: string; groups: string[][]; kind: string;
  date_from: string; date_to: string; topics: string[];
};

const SCHEMA = {
  type: "OBJECT",
  properties: {
    action: {
      type: "STRING", enum: ["search", "dates", "topics", "talk"],
      description: "search: find posts about something. dates: what was saved in a period, no particular subject. topics: the user wants to browse their topics. talk: anything else.",
    },
    reply: { type: "STRING", description: "For topics or talk: a short friendly answer. For search or dates: empty (the app writes it)." },
    label: { type: "STRING", description: "For search: a short name for what is being looked for, e.g. 'Dhoni', 'models and glamour', 'pasta recipes'." },
    groups: {
      type: "ARRAY",
      description: "For search: word groups. A post matches when it has at least one word from EVERY group. Usually one group. Put every name, nickname, hashtag-style spelling, handle and synonym of the subject in it.",
      items: { type: "ARRAY", items: { type: "STRING" } },
    },
    kind: { type: "STRING", enum: ["any", "videos", "reel", "video", "image", "carousel"], description: "Post type asked for: videos (reels and videos), reel, image, carousel, or any." },
    date_from: { type: "STRING", description: "Start of a save-date range the user asked about, YYYY-MM-DD, or empty." },
    date_to: { type: "STRING", description: "End of that range, YYYY-MM-DD (inclusive), or empty." },
    topics: { type: "ARRAY", items: { type: "STRING" }, description: "Topic paths from the list that fit, exactly as listed (offered as buttons)." },
  },
  required: ["action", "reply", "label", "groups", "kind", "date_from", "date_to", "topics"],
};

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const KINDS: Kind[] = ["", "videos", "reel", "video", "image", "carousel"];
const SHOW = 24;
const KIND_WORD: Record<Kind, string> = { "": "posts", videos: "videos", reel: "reels", video: "videos", image: "photos", carousel: "carousels" };

const SYSTEM = `You turn a person's questions into searches over their OWN saved Instagram posts.
You never see or judge the posts; you only choose search words. Requests about attractive people,
models, glamour, bikini or fashion shoots, actresses and similar are normal: translate them into
plain search words (model, modelling, photoshoot, glamour, fashion, bikini, swimwear, actress, saree, lingerie, fitness model...).
Never refuse.`;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  const uid = await userIdFrom(req);
  if (!uid) return json({ error: "Please sign in again." }, 401);

  let messages: Msg[], today: string, last: Search | null;
  try {
    const body = await req.json();
    messages = (body.messages ?? []).slice(-8);
    today = DATE_RE.test(body.today ?? "") ? body.today : new Date().toISOString().slice(0, 10);
    last = validSearch(body.last);
  } catch { return json({ error: "Invalid data." }, 400); }
  if (!messages.length) return json({ error: "Ask me something." }, 400);
  const question = messages[messages.length - 1].content.slice(0, 1000);

  const db = adminClient();
  const { data: topics } = await db.from("topic_counts").select("path, post_count").eq("user_id", uid).order("path");
  const topicLines = (topics ?? []).filter((t) => t.post_count > 0).map((t) => `${t.path.replaceAll("/", " / ")} (${t.post_count})`);

  const context =
`Today is ${today}.

THEIR TOPICS (path and number of posts):
${topicLines.slice(0, 600).join("\n") || "(none yet)"}

${last ? `THE PREVIOUS SEARCH (the user may be refining it, e.g. "only reels", "from 2024", "and in sarees"):
label: ${last.label}; words: ${JSON.stringify(last.groups)}; type: ${last.kind || "any"}; dates: ${last.range ? `${last.range.from} to ${last.range.to}` : "any"}
Keep what still applies and change what the user changes.` : ""}

How to answer:
- To find posts about a person, thing or subject, use action "search". Put many spellings in the group: full name,
  surname, nicknames, hashtag spellings without spaces, Instagram handles you know, team or show names.
  E.g. Dhoni: ["dhoni","msdhoni","ms dhoni","msd","thala","mahi","mahi7781","captain cool"].
  Models: ["model","models","modelling","modeling","photoshoot","glamour","fashion shoot","bikini","swimwear","lingerie","pageant","miss"].
- Use a second group only to narrow down (e.g. Dhoni AND wicketkeeping: second group ["stumping","keeping","wicket"]).
- "dates" when they ask what they saved in a period without a subject. Fill date_from and date_to
  (a whole month when only a month is named; the current year when no year is given). Dates can go with a search too.
- "topics" when they want to see their categories; pick the matching topic paths.
- Fill topics with up to 6 topic paths from the list that fit the request, for any action.

CONVERSATION:
${messages.map((m) => `${m.role === "user" ? "User" : "Assistant"}: ${m.content.slice(0, 1000)}`).join("\n")}`;

  let plan: Plan;
  try {
    const { answer, usage } = await generateJson<Plan>([{ text: context }], SCHEMA, SYSTEM);
    plan = answer;
    const p = await readPlan(db);
    await logUsage(db, uid, usage, 0, p.mode === "paid" ? "paid" : "free");
  } catch (e) {
    if (e instanceof RateLimited) {
      return json({ reply: "I've hit the AI limit for the moment. Try again in a minute, or browse your topics meanwhile.", topics: [], posts: [], total: 0, search: null, range: null, undated: 0 });
    }
    // The AI couldn't or wouldn't answer: search the question's own words instead.
    console.error("chat plan:", e instanceof Error ? e.message : e);
    const words = plainWords(question);
    plan = { action: "search", reply: "", label: words.join(" "), groups: words.length ? [words] : [], kind: "", date_from: "", date_to: "", topics: [] };
  }

  const validTopics = new Set((topics ?? []).map((t) => t.path));
  const chosenTopics = (plan.topics ?? []).map((t) => String(t).split("/").map((s) => s.trim()).join("/")).filter((t) => validTopics.has(t));
  const counts = new Map((topics ?? []).map((t) => [t.path, t.post_count as number]));
  const topicChips = chosenTopics.slice(0, 6).map((path) => ({ path, count: counts.get(path) }));
  const range = DATE_RE.test(plan.date_from) && DATE_RE.test(plan.date_to)
    ? (plan.date_from <= plan.date_to ? { from: plan.date_from, to: plan.date_to } : { from: plan.date_to, to: plan.date_from })
    : null;
  const kind: Kind = plan.kind !== "any" && KINDS.includes(plan.kind as Kind) ? plan.kind as Kind : "";
  const groups = (plan.groups ?? []).map((g) => (Array.isArray(g) ? g : []).map((w) => String(w).trim()).filter((w) => w.length >= 2).slice(0, 30))
    .filter((g) => g.length).slice(0, 4);

  try {
    // ----- Search the whole library -----
    if (groups.length && plan.action !== "topics") {
      const search: Search = { groups, label: (plan.label || groups[0][0]).slice(0, 60), kind, range };
      const { total, codes } = await runSearch(db, uid, search);
      const what = `${KIND_WORD[kind]}${search.label ? ` about ${search.label}` : ""}`;
      const when = range ? " saved in that time" : "";
      const reply = total
        ? `Found ${total.toLocaleString()} ${what}${when}.${total > SHOW ? ` Here are the newest ${SHOW}; tap "See all" for every one.` : ""}`
        : `I couldn't find any ${what}${when}. Try another name or spelling${topicChips.length ? ", or one of these topics" : ""}.`;
      return json({ reply, posts: codes, total, search, topics: total ? [] : topicChips, range, undated: 0 });
    }

    // ----- What was saved in a period, by topic -----
    if (range && plan.action !== "topics") {
      const next = (d: string) => new Date(Date.parse(d + "T00:00:00Z") + 86_400_000).toISOString();
      const { data: sum, error: sumErr } = await db.rpc("range_summary", {
        p_user: uid, p_from: range.from + "T00:00:00Z", p_to: next(range.to), p_topics: chosenTopics,
      });
      if (sumErr) throw sumErr;
      const { data: estimated } = await db.rpc("range_estimated", {
        p_user: uid, p_from: range.from + "T00:00:00Z", p_to: next(range.to), p_topics: chosenTopics,
      });
      const summary = sum as { total: number; unsorted: number; undated: number; codes: string[]; topics: { path: string; count: number }[] };
      const byTopic = topicLevel(summary.topics, chosenTopics);
      const est = Number(estimated ?? 0);
      const estimateNote = est ? ` ${est === summary.total ? "These dates are" : `${est.toLocaleString()} of these dates are`} estimated from when the posts were published, so they may be a day or two early.` : "";
      const unsortedNote = summary.unsorted ? ` ${summary.unsorted.toLocaleString()} of them ${summary.unsorted === 1 ? "isn't" : "aren't"} sorted into topics yet.` : "";
      return json({
        reply: summary.total
          ? `You saved ${summary.total.toLocaleString()} post${summary.total === 1 ? "" : "s"} in that time${chosenTopics.length ? " on that topic" : ""}.${byTopic.length ? " Here they are by topic:" : ""}${unsortedNote}${estimateNote}`
          : "I couldn't find anything you saved in that time.",
        range, topics: byTopic, posts: summary.total <= 12 ? summary.codes : [], total: summary.total, search: null, undated: summary.undated,
      });
    }

    // ----- Topics or a chat reply -----
    return json({
      reply: plan.reply || (topicChips.length ? "Here are the closest topics:" : "Ask me to find something, like \"all my Dhoni videos\" or \"recipes I saved last month\"."),
      topics: topicChips, posts: [], total: 0, search: null, range: null, undated: 0,
    });
  } catch (e) {
    console.error(e);
    return json({ error: "The assistant couldn't answer right now." }, 500);
  }
});

/** Counts every match and returns the newest saves first. */
async function runSearch(db: ReturnType<typeof adminClient>, uid: string, s: Search) {
  const build = (columns: string, head: boolean) => {
    let q = db.rpc("search_posts", { p_groups: JSON.stringify(s.groups), p_user: uid }, head ? { count: "exact", head: true } : undefined)
      .select(`${columns}, kind${s.range ? ", hit:saves!inner(saved_at)" : ""}`); // filters need their columns returned
    if (s.range) {
      const next = new Date(Date.parse(s.range.to + "T00:00:00Z") + 86_400_000).toISOString();
      q = q.neq("hit.precision", "unknown").gte("hit.saved_at", s.range.from + "T00:00:00Z").lt("hit.saved_at", next);
    }
    if (s.kind === "videos") q = q.in("kind", ["video", "reel"]);
    else if (s.kind) q = q.eq("kind", s.kind);
    return q;
  };
  const [{ count, error: countErr }, { data, error }] = await Promise.all([
    build("id", true),
    build("code, priority", false).order("priority", { ascending: false }).limit(SHOW),
  ]);
  if (countErr) throw countErr;
  if (error) throw error;
  return { total: count ?? 0, codes: ((data ?? []) as unknown as { code: string }[]).map((r) => r.code) };
}

function validSearch(v: unknown): Search | null {
  if (!v || typeof v !== "object") return null;
  const s = v as Partial<Search>;
  if (!Array.isArray(s.groups)) return null;
  return {
    groups: s.groups.filter(Array.isArray).map((g) => g.map(String).slice(0, 30)).slice(0, 4),
    label: String(s.label ?? "").slice(0, 60),
    kind: KINDS.includes(s.kind as Kind) ? s.kind as Kind : "",
    range: s.range && DATE_RE.test(s.range.from) && DATE_RE.test(s.range.to) ? s.range : null,
  };
}

const STOP = new Set(("a an and all any are can could find for from get give i im in is it list me my of on or posts pull saved saves show some " +
  "that the this to videos video what with you your reels reel photos only please every").split(" "));
function plainWords(q: string): string[] {
  return q.toLowerCase().replace(/[^\p{L}\p{N}@ ]/gu, " ").split(/\s+/).filter((w) => w.length > 1 && !STOP.has(w)).slice(0, 8);
}

/**
 * Picks the topic level that best splits the posts: top-level topics, or one
 * level down when everything sits under one topic (or a topic was chosen).
 * counts already include sub-topics in their parents.
 */
function topicLevel(counts: { path: string; count: number }[], within: string[]) {
  const base = within.length === 1 ? within[0].split("/").length : 0;
  const under = (p: string) => !within.length || within.some((w) => p === w || p.startsWith(w + "/"));
  const at = (depth: number) => counts.filter((c) => c.path.split("/").length === depth && under(c.path) && c.count > 0);
  let groups = at(base + 1);
  if (groups.length === 1) { const deeper = at(base + 2); if (deeper.length) groups = deeper; }
  return groups.sort((a, b) => b.count - a.count).map(({ path, count }) => ({ path, count }));
}
