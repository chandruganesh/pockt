// Sorts pending posts into the topic tree with Gemini.
// Called by the web app while it's open, and by a scheduled job in the background.
// Sends several posts per AI request (their small thumbnails), newest saves first,
// paced to stay inside Gemini's free tier.
import { encodeBase64 } from "jsr:@std/encoding@1/base64";
import { adminClient, corsHeaders, isServiceCall, json, sleep, userIdFrom } from "../_shared/common.ts";
import { GEMINI_DELAY_MS, generateJson, type Part, RateLimited, SEED_TOPICS } from "../_shared/gemini.ts";

const GROUP = Number(Deno.env.get("CLASSIFY_GROUP") ?? "10");        // posts per AI request
const REQUESTS = Number(Deno.env.get("CLASSIFY_REQUESTS") ?? "4");   // AI requests per call
const MAX_DEPTH = 5;
const TIME_BUDGET_MS = 110_000; // stop starting new requests before the function's time limit

type Post = {
  id: string; user_id: string; code: string; kind: string; username: string | null;
  caption: string | null; thumb_path: string | null; attempts: number; has_media: boolean;
  media: { img?: string[]; th?: string | null };
};
type Answer = { posts: { code: string; summary: string; topics: string[] }[] };

const SCHEMA = {
  type: "OBJECT",
  properties: {
    posts: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          code: { type: "STRING", description: "The post's code, exactly as given." },
          summary: { type: "STRING", description: "One short sentence: what this post is about and why someone saved it." },
          topics: { type: "ARRAY", description: "1–2 topic paths from broad to specific, levels separated by ' / '.", items: { type: "STRING" } },
        },
        required: ["code", "summary", "topics"],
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
  const db = adminClient();
  let q = db.from("posts").select("id,user_id,code,kind,username,caption,thumb_path,attempts,has_media,media")
    .eq("status", "pending").lt("attempts", 3)
    .order("priority", { ascending: false }).order("created_at", { ascending: true })
    .limit(GROUP * REQUESTS);
  if (uid) q = q.eq("user_id", uid);
  const { data: posts, error } = await q;
  if (error) return json({ error: error.message }, 500);

  // Each request holds posts of one person only (their own topic tree).
  const groups: Post[][] = [];
  const byUser = new Map<string, Post[]>();
  for (const p of posts as Post[]) byUser.set(p.user_id, [...(byUser.get(p.user_id) ?? []), p]);
  for (const list of byUser.values()) for (let i = 0; i < list.length; i += GROUP) groups.push(list.slice(i, i + GROUP));

  let sorted = 0, rateLimited = false;
  const pathsByUser = new Map<string, string[]>();
  for (const [i, group] of groups.entries()) {
    if (Date.now() - started > TIME_BUDGET_MS) break;
    if (i > 0) await sleep(GEMINI_DELAY_MS);
    const userId = group[0].user_id;
    try {
      if (!pathsByUser.has(userId)) {
        const { data } = await db.from("topics").select("path").eq("user_id", userId);
        pathsByUser.set(userId, (data ?? []).map((t) => t.path.replaceAll("/", " / ")));
      }
      const known = pathsByUser.get(userId)!;
      const answer = await classifyGroup(db, group, known);
      const byCode = new Map(answer.posts.map((a) => [a.code.trim(), a]));
      for (const post of group) {
        const a = byCode.get(post.code);
        const paths = a ? normalisePaths(a.topics) : [];
        if (!a || !paths.length) { await failed(db, post); continue; }
        const topicIds: string[] = [];
        for (const path of paths) topicIds.push(await ensureTopic(db, userId, path, known));
        await db.from("post_topics").delete().eq("post_id", post.id);
        await db.from("post_topics").insert(topicIds.map((topic_id) => ({ post_id: post.id, topic_id, user_id: userId })));
        await db.from("posts").update({
          status: "sorted", sorted_at: new Date().toISOString(),
          summary: Array.from((a.summary ?? "").replace(/\u0000/g, "")).slice(0, 300).join(""), media: {}, attempts: post.attempts + 1,
        }).eq("id", post.id);
        sorted++;
      }
    } catch (e) {
      if (e instanceof RateLimited) { rateLimited = true; break; }
      console.error(e instanceof Error ? e.message : e);
      for (const post of group) await failed(db, post);
    }
  }

  let remainingQ = db.from("posts").select("id", { count: "exact", head: true }).eq("status", "pending").lt("attempts", 3);
  if (uid) remainingQ = remainingQ.eq("user_id", uid);
  const { count } = await remainingQ;
  return json({ sorted, remaining: count ?? 0, rateLimited });
});

async function failed(db: ReturnType<typeof adminClient>, post: Post) {
  const attempts = post.attempts + 1;
  await db.from("posts").update({ attempts, status: attempts >= 3 ? "failed" : "pending" }).eq("id", post.id);
}

async function classifyGroup(db: ReturnType<typeof adminClient>, group: Post[], known: string[]): Promise<Answer> {
  const tree = (known.length ? known : SEED_TOPICS).join("\n");
  const parts: Part[] = [{
    text:
`Sort these ${group.length} saved Instagram posts into one person's topic tree.

Existing topic paths (reuse these exact names whenever they fit):
${tree}

Rules:
- For each post give 1 path, or 2 if it clearly covers two different subjects.
- Go from broad to specific, 2 to ${MAX_DEPTH} levels, e.g. "Well-being / Physical / Health / Yoga".
- Create a new branch only when nothing existing fits. Keep names short, in Title Case or as shown.
- Judge mainly from the images (text in images counts). Captions are hints only.
- Answer for every post, using its code exactly as given.

The posts follow. Each starts with a line "POST <code>", then its picture(s).`,
  }];

  // Small thumbnails, read in parallel: the stored one, plus up to 2 more carousel slides while their links work.
  const images = await Promise.all(group.map(async (post) => {
    const list: { bytes: Uint8Array; type: string }[] = [];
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
        (images[i].length ? "" : "\nNo picture available: judge from the creator and caption, and keep the path broad."),
    });
    for (const img of images[i]) parts.push({ inline_data: { mime_type: img.type || "image/jpeg", data: encodeBase64(img.bytes) } });
  });

  return await generateJson<Answer>(parts, SCHEMA,
    "You organise a person's saved social media posts into a tidy, consistent topic tree.");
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

function normalisePaths(raw: string[]): string[][] {
  return (raw ?? []).slice(0, 2).map((p) =>
    p.split("/").map((s) => s.trim().replace(/\s+/g, " ").replace(/\u0000/g, "")).map((s) => Array.from(s).slice(0, 40).join("")).filter(Boolean).slice(0, MAX_DEPTH)
  ).filter((p) => p.length > 0);
}

/** Creates the topic and all its parents if needed; returns the leaf topic id. */
async function ensureTopic(db: ReturnType<typeof adminClient>, userId: string, levels: string[], known: string[]) {
  let leafId = "";
  for (let d = 1; d <= levels.length; d++) {
    const path = levels.slice(0, d).join("/");
    const row = {
      user_id: userId, path, name: levels[d - 1], depth: d,
      parent_path: d > 1 ? levels.slice(0, d - 1).join("/") : null,
    };
    const { data, error } = await db.from("topics").upsert(row, { onConflict: "user_id,path" }).select("id").single();
    if (error) throw error;
    leafId = data.id;
    const shown = path.replaceAll("/", " / ");
    if (!known.includes(shown)) known.push(shown);
  }
  return leafId;
}
