// Sorts pending posts into the topic tree with Gemini.
// Called by the web app while it's open, and by a scheduled job in the background.
// Sends several posts per AI request (their small thumbnails), newest saves first.
//
// Free key: direct requests, paced to stay inside the free limits.
// Paid key: a big backlog goes to Google as Batch jobs (half price, results usually within hours),
// and direct requests handle the trickle of new saves quickly.
import { encodeBase64 } from "jsr:@std/encoding@1/base64";
import { adminClient, corsHeaders, isServiceCall, json, sleep, userIdFrom } from "../_shared/common.ts";
import {
  batchUsage, buildRequest, createBatch, deleteBatch, GEMINI_DELAY_MS, GeminiError, generateJson, getBatch, RESORT_MODEL,
  PAID_DELAY_MS, type Part, PLAN_OVERRIDE, RateLimited, answerFrom,
} from "../_shared/gemini.ts";
import { TAXONOMY } from "../_shared/taxonomy.ts";
import { logUsage, noteProblem, type Plan, readPlan, savePlan } from "../_shared/plan.ts";

type Db = ReturnType<typeof adminClient>;

const GROUP = Number(Deno.env.get("CLASSIFY_GROUP") ?? "10");        // posts per direct AI request
const REQUESTS = Number(Deno.env.get("CLASSIFY_REQUESTS") ?? "4");   // direct AI requests per call (free key)
const PAID_REQUESTS = 16;                                             // ...and on a paid key
const BATCH_GROUP = 25;            // posts per request inside a batch (fewer repeats of the topic list)
const BATCH_MIN = 100;             // a backlog this big goes to batches on a paid key
const BATCH_MAX_POSTS = 800;
const BATCH_MAX_BYTES = 14_000_000; // Google takes up to 20 MB of inline requests
const MAX_RUNNING = 3;             // batches waiting at Google at once
const PLAN_RECHECK_MS = 30 * 60_000;
const BATCH_GIVE_UP_MS = 72 * 3600_000;
const MAX_DEPTH = 5;
const TIME_BUDGET_MS = 110_000; // stop starting new work before the function's time limit
const SYSTEM = "You organise a person's saved social media posts into a tidy, consistent topic tree.";
const COLUMNS = "id,user_id,code,kind,username,caption,summary,thumb_path,attempts,has_media,media,status,sort_version";
/** Re-sorts send no pictures, so far more posts fit in one request. */
const RESORT_GROUP = 50;
/** Posts sorted with an older version of the rules are sorted again (wider topic tree, people, keywords). */
const SORT_VERSION = 2;
/** Waiting posts, and sorted ones due for a re-sort. */
const QUEUE = `and(status.eq.pending,attempts.lt.3),and(status.eq.sorted,sort_version.lt.${SORT_VERSION})`;

type Post = {
  id: string; user_id: string; code: string; kind: string; username: string | null;
  caption: string | null; thumb_path: string | null; attempts: number; has_media: boolean;
  media: { img?: string[]; th?: string | null }; status: string; sort_version: number; summary: string | null;
};
type Answer = { posts: { code: string; summary: string; topics: string[]; people?: string[]; keywords?: string[] }[] };
type BatchRow = {
  name: string; user_id: string; model: string; groups: string[][]; state: "running" | "ready";
  results: ({ answer: Answer } | { error: string })[] | null; applied: number; created_at: string;
};

const SCHEMA = {
  type: "OBJECT",
  properties: {
    posts: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          code: { type: "STRING", description: "The post's code, exactly as given." },
          summary: { type: "STRING", description: "One short sentence (under 15 words): what this post is about." },
          topics: { type: "ARRAY", description: "1–3 topic paths from broad to specific, levels separated by ' / '.", items: { type: "STRING" } },
          people: { type: "ARRAY", description: "Named people shown or discussed (celebrities, athletes, creators), full common names. Empty if none.", items: { type: "STRING" } },
          keywords: { type: "ARRAY", description: "3–6 short search words: subject, nicknames, teams, style, e.g. MSD, Thala, CSK.", items: { type: "STRING" } },
        },
        required: ["code", "summary", "topics", "people", "keywords"],
      },
    },
  },
  required: ["posts"],
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  const service = isServiceCall(req);
  const uid = service ? null : await userIdFrom(req);
  if (!service && !uid) return json({ error: "Please sign in again." }, 401);

  const started = Date.now();
  const timeLeft = () => TIME_BUDGET_MS - (Date.now() - started);
  const db = adminClient();
  let plan = await readPlan(db);
  let sorted = 0, rateLimited = false;
  const topics = new Map<string, TopicCache>();

  // 1. Finished batches: file their posts.
  try {
    sorted += await collectBatches(db, uid, topics, timeLeft);
  } catch (e) {
    if (e instanceof RateLimited) rateLimited = true;
    else console.error("collect:", errText(e));
  }

  // 2. A big backlog goes to Google as half-price batches, when the key is on a paid plan.
  const { data: backlog } = await db.rpc("backlog_users", { p_min: BATCH_MIN });
  const bigBacklog = ((backlog ?? []) as { user_id: string }[]).map((r) => r.user_id).filter((u) => !uid || u === uid);
  for (const userId of bigBacklog) {
    if (timeLeft() < 60_000) break;
    if (plan.mode !== "paid") {
      if (PLAN_OVERRIDE === "free" || Date.now() - plan.checkedAt < PLAN_RECHECK_MS) break;
      plan = await checkPlan(db, plan);
      if (plan.mode !== "paid") break;
    }
    const { count: running } = await db.from("ai_batches").select("name", { count: "exact", head: true }).in("state", ["running", "ready"]);
    if ((running ?? 0) >= MAX_RUNNING) break;
    try {
      await sendBatch(db, userId, await topicsOf(db, userId, topics));
    } catch (e) {
      const message = errText(e);
      console.error("batch:", message);
      await noteProblem(db, `Couldn't start a batch: ${message}`);
      // Refused outright (for example, the credit ran out): check the plan again later.
      if (!PLAN_OVERRIDE && (e instanceof RateLimited || (e instanceof GeminiError && e.status < 500))) {
        await savePlan(db, "free", message);
        plan = { mode: "free", checkedAt: Date.now() };
      }
      break;
    }
  }

  // 3. Direct requests: everything on a free key; on a paid key, people without a big backlog (new saves).
  const paid = plan.mode === "paid";
  const skip = paid ? new Set(bigBacklog) : new Set<string>();
  if (!(uid && skip.has(uid))) {
    let q = db.from("posts").select(COLUMNS)
      .or(QUEUE).is("batch_name", null)
      .order("status", { ascending: true }).order("priority", { ascending: false }).order("created_at", { ascending: true })
      .limit(GROUP * (paid ? PAID_REQUESTS : REQUESTS));
    if (uid) q = q.eq("user_id", uid);
    else if (skip.size) q = q.not("user_id", "in", `(${[...skip].join(",")})`);
    const { data: posts, error } = await q;
    if (error) return json({ error: error.message }, 500);

    // Each request holds posts of one person only (their own topic tree).
    const groups: Post[][] = [];
    const byUser = new Map<string, Post[]>();
    for (const p of posts as Post[]) byUser.set(p.user_id, [...(byUser.get(p.user_id) ?? []), p]);
    for (const list of byUser.values()) for (let i = 0; i < list.length; i += GROUP) groups.push(list.slice(i, i + GROUP));

    for (const [i, group] of groups.entries()) {
      if (timeLeft() < 15_000) break;
      if (i > 0) await sleep(paid ? PAID_DELAY_MS : GEMINI_DELAY_MS);
      const userId = group[0].user_id;
      try {
        const cache = await topicsOf(db, userId, topics);
        const parts = await partsFor(db, group, cache.known);
        const { answer, usage } = await generateJson<Answer>(parts, SCHEMA, SYSTEM);
        await logUsage(db, userId, usage, group.length, paid ? "paid" : "free");
        sorted += await applyAnswer(db, group, answer, cache);
      } catch (e) {
        const message = errText(e);
        if (e instanceof RateLimited) {
          rateLimited = true;
          if (paid) await noteProblem(db, message); // on a paid key this usually means the credit ran out
          break;
        }
        console.error(message);
        await noteProblem(db, message);
        // Key, billing or Google-side trouble isn't the posts' fault: stop and try again later.
        const account = /billing|credit|prepay|payment|precondition|permission|quota|exhausted|suspended|api key/i.test(message);
        if (!(e instanceof GeminiError) || account || e.status === 401 || e.status === 403 || e.status >= 500) {
          rateLimited = true; // the app waits a minute before asking again
          break;
        }
        for (const post of group) await failed(db, post);
        break; // one refused request per call at most, in case the cause isn't the posts
      }
    }
  }

  let remainingQ = db.from("posts").select("id", { count: "exact", head: true }).or(QUEUE);
  if (uid) remainingQ = remainingQ.eq("user_id", uid);
  let queuedQ = db.from("posts").select("id", { count: "exact", head: true }).not("batch_name", "is", null);
  if (uid) queuedQ = queuedQ.eq("user_id", uid);
  const [{ count }, { count: queued }] = await Promise.all([remainingQ, queuedQ]);
  return json({ sorted, remaining: count ?? 0, rateLimited, queued: queued ?? 0, plan: plan.mode });
});

/** Errors from the database client are plain objects, not Error. */
function errText(e: unknown): string {
  if (e instanceof Error) return e.message;
  if (e && typeof e === "object" && "message" in e) return String((e as { message: unknown }).message);
  return String(e);
}

// ---------- Plan check ----------

/** Only paid keys can make batch jobs, so a tiny one tells the plan. It's cancelled straight away. */
async function checkPlan(db: Db, current: Plan): Promise<Plan> {
  try {
    const { name } = await createBatch(() => [{
      key: "check",
      request: buildRequest([{ text: "Reply with ok: true." }], { type: "OBJECT", properties: { ok: { type: "BOOLEAN" } } }),
    }], "pockt-plan-check");
    await deleteBatch(name);
    await savePlan(db, "paid");
    return { mode: "paid", checkedAt: Date.now() };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    if (e instanceof RateLimited || (e instanceof GeminiError && e.status < 500)) {
      await savePlan(db, "free", message);
      return { mode: "free", checkedAt: Date.now() };
    }
    console.error("plan check:", message); // Google hiccup: try again next time
    return current;
  }
}

// ---------- Batches ----------

async function sendBatch(db: Db, userId: string, cache: TopicCache) {
  const { data, error } = await db.from("posts").select(COLUMNS)
    .eq("user_id", userId).or(QUEUE).is("batch_name", null)
    .order("status", { ascending: true }).order("priority", { ascending: false }).order("created_at", { ascending: true })
    .limit(BATCH_MAX_POSTS);
  if (error) throw new Error(error.message);
  // New posts come first; once they are done, re-sorts go in their own cheaper, text-only batches.
  const all = (data ?? []) as Post[];
  const resort = all[0]?.status === "sorted";
  const posts = all.filter((p) => (p.status === "sorted") === resort);
  const size = resort ? RESORT_GROUP : BATCH_GROUP;
  const groups: Post[][] = [];
  for (let i = 0; i < posts.length; i += size) groups.push(posts.slice(i, i + size));

  // Build requests (pictures included) until the size limit.
  const built: { group: Post[]; parts: Part[] }[] = [];
  let bytes = 0;
  for (let i = 0; i < groups.length; i += 4) {
    const chunk = await Promise.all(groups.slice(i, i + 4).map(async (group) => ({ group, parts: await partsFor(db, group, cache.known) })));
    let full = false;
    for (const b of chunk) {
      const size = b.parts.reduce((s, p) => s + ("text" in p ? p.text.length : p.inline_data.data.length), 0) + 2000;
      if (built.length && bytes + size > BATCH_MAX_BYTES) { full = true; break; }
      built.push(b);
      bytes += size;
    }
    if (full) break;
  }
  if (!built.length) return;

  const { name, model } = await createBatch(
    (model) => built.map((b, i) => ({ key: String(i), request: buildRequest(b.parts, SCHEMA, SYSTEM, model) })),
    `pockt-${resort ? "resort" : "sort"}-${built.reduce((n, b) => n + b.group.length, 0)}-posts`,
    resort ? RESORT_MODEL : undefined,
  );
  const { error: rowErr } = await db.from("ai_batches").insert({
    name, user_id: userId, model, groups: built.map((b) => b.group.map((p) => p.id)), state: "running",
  });
  if (rowErr) {
    await deleteBatch(name); // can't track it, so don't pay for it
    throw new Error(rowErr.message);
  }
  const ids = built.flatMap((b) => b.group.map((p) => p.id));
  for (let i = 0; i < ids.length; i += 100) {
    await db.from("posts").update({ batch_name: name }).in("id", ids.slice(i, i + 100));
  }
}

/** Checks batches at Google, saves finished results, then files their posts while time allows. */
async function collectBatches(db: Db, uid: string | null, topics: Map<string, TopicCache>, timeLeft: () => number): Promise<number> {
  let q = db.from("ai_batches").select("name,user_id,model,groups,state,results,applied,created_at")
    .in("state", ["running", "ready"]).order("created_at", { ascending: true });
  if (uid) q = q.eq("user_id", uid);
  const { data, error } = await q;
  if (error) throw error;
  let sorted = 0;
  for (const b of (data ?? []) as BatchRow[]) {
    if (timeLeft() < 20_000) break;
    if (b.state === "running") {
      const status = await getBatch(b.name);
      if (status.state === "running") {
        if (Date.now() - Date.parse(b.created_at) > BATCH_GIVE_UP_MS) await releaseBatch(db, b.name, "Google took too long");
        continue;
      }
      if (status.state === "failed") {
        await releaseBatch(db, b.name, status.message);
        await noteProblem(db, `A batch didn't finish: ${status.message}`);
        continue;
      }
      // Results are in the same order as the requests; keys are a safety net.
      const results: BatchRow["results"] = b.groups.map(() => ({ error: "no answer" }));
      for (const [i, r] of status.results.entries()) {
        const at = r.key !== null && /^\d+$/.test(r.key) ? Number(r.key) : i;
        if (at >= results.length) continue;
        if (r.error || !r.data) { results[at] = { error: r.error ?? "no answer" }; continue; }
        try {
          results[at] = { answer: answerFrom<Answer>(r.data) };
          await logUsage(db, b.user_id, batchUsage(b.model, r.data), b.groups[at].length, "batch");
        } catch (e) {
          results[at] = { error: e instanceof Error ? e.message : "unreadable answer" };
        }
      }
      await db.from("ai_batches").update({ state: "ready", results, finished_at: new Date().toISOString() }).eq("name", b.name);
      await deleteBatch(b.name);
      b.state = "ready";
      b.results = results;
    }

    // File the posts, one request's worth at a time.
    const cache = await topicsOf(db, b.user_id, topics);
    let at = b.applied;
    for (; at < b.groups.length && timeLeft() > 15_000; at++) {
      const { data: rows } = await db.from("posts").select(COLUMNS).in("id", b.groups[at]).eq("batch_name", b.name);
      const group = (rows ?? []) as Post[];
      const r = b.results?.[at];
      if (group.length) {
        if (r && "answer" in r) sorted += await applyAnswer(db, group, r.answer, cache);
        else for (const post of group) await failed(db, post);
      }
      await db.from("ai_batches").update({ applied: at + 1 }).eq("name", b.name);
    }
    if (at >= b.groups.length) {
      await db.from("ai_batches").update({ state: "done", results: null }).eq("name", b.name);
      await db.from("posts").update({ batch_name: null }).eq("batch_name", b.name); // anything left goes back in the queue
    }
  }
  return sorted;
}

async function releaseBatch(db: Db, name: string, why: string) {
  await db.from("posts").update({ batch_name: null }).eq("batch_name", name);
  await db.from("ai_batches").update({ state: "failed", error: why.slice(0, 300), finished_at: new Date().toISOString() }).eq("name", name);
}

// ---------- Filing posts ----------

async function applyAnswer(db: Db, group: Post[], answer: Answer, cache: TopicCache): Promise<number> {
  const byCode = new Map((answer.posts ?? []).map((a) => [String(a.code ?? "").trim(), a]));
  let sorted = 0;
  await pool(group, 5, async (post) => {
    const a = byCode.get(post.code);
    const paths = a ? normalisePaths(a.topics) : [];
    if (!a || !paths.length) { await failed(db, post); return; }
    const topicIds: string[] = [];
    for (const path of paths) topicIds.push(await ensureTopic(db, post.user_id, path, cache));
    await db.from("post_topics").delete().eq("post_id", post.id);
    await db.from("post_topics").insert([...new Set(topicIds)].map((topic_id) => ({ post_id: post.id, topic_id, user_id: post.user_id })));
    const people = cleanList(a.people, 6, 60);
    const keywords = cleanList(a.keywords, 8, 40);
    await db.from("posts").update({
      status: "sorted", sorted_at: new Date().toISOString(), batch_name: null,
      // A batch sent before the wider tree shipped answers without keywords: keep it queued for a re-sort.
      sort_version: Array.isArray(a.keywords) || post.attempts >= 2 ? SORT_VERSION : 1,
      summary: clip(a.summary ?? "", 300), media: {}, attempts: post.attempts + 1, people, keywords,
      // What search reads besides caption, creator and summary.
      tags_text: clip([...people, ...keywords, ...paths.map((p) => p.join(" "))].join(" "), 1000),
    }).eq("id", post.id);
    sorted++;
  });
  return sorted;
}

/** Runs fn over items, a few at a time. */
async function pool<T>(items: T[], size: number, fn: (item: T) => Promise<void>) {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
    while (next < items.length) await fn(items[next++]);
  }));
}

function clip(s: string, max: number) {
  return Array.from(String(s).replace(/\u0000/g, "")).slice(0, max).join("");
}
function cleanList(raw: unknown, max: number, len: number): string[] {
  const out = new Set<string>();
  for (const v of Array.isArray(raw) ? raw : []) {
    const t = clip(String(v).replace(/\s+/g, " ").trim(), len);
    if (t) out.add(t);
  }
  return [...out].slice(0, max);
}

async function failed(db: Db, post: Post) {
  // A re-sort that fails keeps the post's earlier topics.
  if (post.status === "sorted") {
    await db.from("posts").update({ sort_version: SORT_VERSION, batch_name: null }).eq("id", post.id);
    return;
  }
  const attempts = post.attempts + 1;
  await db.from("posts").update({ attempts, status: attempts >= 3 ? "failed" : "pending", batch_name: null }).eq("id", post.id);
}

/** The request for one group: instructions, then each post's line and pictures. */
async function partsFor(db: Db, group: Post[], known: string[]): Promise<Part[]> {
  const tree = [...new Set([...TAXONOMY, ...known])].sort().join("\n");
  const parts: Part[] = [{
    text:
`Sort these ${group.length} saved Instagram posts into one person's topic tree.

Existing topic paths (reuse these exact names whenever they fit):
${tree}

Rules:
- For each post give 1 to 3 paths: one for its main subject, more when it clearly fits other branches too
  (e.g. a cricket player's photoshoot: "Sports / Cricket / Players / MS Dhoni" and "Entertainment / Glamour / Photoshoots").
- Be specific: go 3 to ${MAX_DEPTH} levels deep. When one famous person is the main subject, add them as the last level.
- Reuse existing names exactly. Add a new branch under the closest existing one when nothing fits well,
  rather than using a vague parent. Keep names short, in Title Case or as shown.
- Judge mainly from the images (text in images counts). Captions are hints only.
  A post without pictures may have an earlier description of its picture: trust that description.
- people: name every recognisable public figure shown or discussed. keywords: words someone would search with,
  including nicknames, teams, places and styles (e.g. model, photoshoot, bikini, saree, gym, recipe).
- Describe plainly; you are filing the person's own saved posts.
- Answer for every post, using its code exactly as given.

The posts follow. Each starts with a line "POST <code>", then its picture(s).`,
  }];

  // Small thumbnails, read in parallel: the stored one, plus up to 2 more carousel slides while their links work.
  const images = await Promise.all(group.map(async (post) => {
    const list: { bytes: Uint8Array; type: string }[] = [];
    if (post.status === "sorted") return list; // a re-sort: its earlier description stands in for the picture
    if (post.thumb_path) {
      const { data } = await db.storage.from("thumbs").download(post.thumb_path);
      if (data) list.push({ bytes: new Uint8Array(await data.arrayBuffer()), type: "image/jpeg" });
    }
    if (post.kind === "carousel") {
      for (const url of (post.media?.img ?? []).slice(0, 2)) {
        const img = await fetchBytes(url, 400_000);
        if (img) list.push(img);
      }
    }
    if (!list.length && post.media?.th) {
      const img = await fetchBytes(post.media.th, 400_000);
      if (img) list.push(img);
    }
    return list;
  }));

  group.forEach((post, i) => {
    parts.push({
      text: `POST ${post.code}\nType: ${post.kind} by @${post.username ?? "unknown"}\n` +
        (post.caption ? `Caption (hint): ${post.caption.slice(0, 300)}` : "No caption.") +
        (images[i].length ? ""
          : post.status === "sorted" && post.summary ? `\nEarlier description of the picture: ${post.summary}`
          : "\nNo picture available: judge from the creator and caption, and keep the path broad."),
    });
    for (const img of images[i]) parts.push({ inline_data: { mime_type: img.type || "image/jpeg", data: encodeBase64(img.bytes) } });
  });
  return parts;
}

async function fetchBytes(url: string, max: number) {
  try {
    if (!/^https:\/\/[^/]*(cdninstagram\.com|fbcdn\.net)\//.test(url)) return null;
    const res = await fetch(url);
    if (!res.ok) return null; // link expired
    const len = Number(res.headers.get("content-length") ?? "0");
    if (len > max) return null;
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.byteLength > max) return null;
    return { bytes, type: res.headers.get("content-type") ?? "" };
  } catch {
    return null;
  }
}

// ---------- Topics ----------

type TopicCache = { ids: Map<string, string>; known: string[] };

/** One person's whole topic tree (read in pages: the API returns at most 1,000 rows at a time). */
async function topicsOf(db: Db, userId: string, cache: Map<string, TopicCache>): Promise<TopicCache> {
  const hit = cache.get(userId);
  if (hit) return hit;
  const ids = new Map<string, string>();
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from("topics").select("id,path").eq("user_id", userId).order("path").range(from, from + 999);
    if (error) throw error;
    for (const t of data ?? []) ids.set(t.path, t.id);
    if (!data || data.length < 1000) break;
  }
  const entry = { ids, known: [...ids.keys()].map((p) => p.replaceAll("/", " / ")) };
  cache.set(userId, entry);
  return entry;
}

function normalisePaths(raw: string[]): string[][] {
  return (raw ?? []).slice(0, 3).map((p) =>
    String(p).split("/").map((s) => s.trim().replace(/\s+/g, " ").replace(/\u0000/g, "")).map((s) => Array.from(s).slice(0, 40).join("")).filter(Boolean).slice(0, MAX_DEPTH)
  ).filter((p) => p.length > 0);
}

/** Creates the topic and all its parents if needed; returns the leaf topic id. */
async function ensureTopic(db: Db, userId: string, levels: string[], cache: TopicCache) {
  let leafId = "";
  for (let d = 1; d <= levels.length; d++) {
    const path = levels.slice(0, d).join("/");
    const known = cache.ids.get(path);
    if (known) { leafId = known; continue; }
    const row = {
      user_id: userId, path, name: levels[d - 1], depth: d,
      parent_path: d > 1 ? levels.slice(0, d - 1).join("/") : null,
    };
    const { data, error } = await db.from("topics").upsert(row, { onConflict: "user_id,path" }).select("id").single();
    if (error) throw error;
    leafId = data.id;
    if (!cache.ids.has(path)) cache.known.push(path.replaceAll("/", " / ")); // another post may have just added it
    cache.ids.set(path, leafId);
  }
  return leafId;
}
