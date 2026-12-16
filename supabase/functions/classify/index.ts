// Sorts pending posts into the topic tree with Gemini.
// Called by the web app while it's open, and by a scheduled job in the background.
// Works through a few posts per call, paced to stay inside Gemini's free tier.
import { encodeBase64 } from "jsr:@std/encoding@1/base64";
import { adminClient, corsHeaders, isServiceCall, json, sleep, userIdFrom } from "../_shared/common.ts";
import { GEMINI_DELAY_MS, generateJson, type Part, RateLimited, SEED_TOPICS } from "../_shared/gemini.ts";

const BATCH = Number(Deno.env.get("CLASSIFY_BATCH") ?? "6");
const MAX_VIDEO_BYTES = 12 * 1024 * 1024;
const MAX_DEPTH = 5;

type Post = {
  id: string; user_id: string; code: string; kind: string; username: string | null;
  caption: string | null; thumb_path: string | null; attempts: number; has_media: boolean;
  media: { img?: string[]; v?: string | null; th?: string | null };
};

const SCHEMA = {
  type: "OBJECT",
  properties: {
    summary: { type: "STRING", description: "One short sentence: what this post is about and why someone saved it." },
    topics: {
      type: "ARRAY",
      description: "1–2 topic paths from broad to specific, levels separated by ' / '.",
      items: { type: "STRING" },
    },
  },
  required: ["summary", "topics"],
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  const service = isServiceCall(req);
  const uid = service ? null : await userIdFrom(req);
  if (!service && !uid) return json({ error: "Please sign in again." }, 401);

  const db = adminClient();
  let q = db.from("posts").select("id,user_id,code,kind,username,caption,thumb_path,attempts,has_media,media")
    .eq("status", "pending").lt("attempts", 3).order("created_at", { ascending: true }).limit(BATCH);
  if (uid) q = q.eq("user_id", uid);
  const { data: posts, error } = await q;
  if (error) return json({ error: error.message }, 500);

  let sorted = 0, rateLimited = false;
  const pathsByUser = new Map<string, string[]>();

  for (const [i, post] of (posts as Post[]).entries()) {
    if (i > 0) await sleep(GEMINI_DELAY_MS);
    try {
      if (!pathsByUser.has(post.user_id)) {
        const { data } = await db.from("topics").select("path").eq("user_id", post.user_id);
        pathsByUser.set(post.user_id, (data ?? []).map((t) => t.path.replaceAll("/", " / ")));
      }
      const known = pathsByUser.get(post.user_id)!;
      const result = await classify(db, post, known);
      const paths = normalisePaths(result.topics);
      if (!paths.length) throw new Error("no topic returned");

      const topicIds: string[] = [];
      for (const path of paths) topicIds.push(await ensureTopic(db, post.user_id, path, known));
      await db.from("post_topics").delete().eq("post_id", post.id);
      await db.from("post_topics").insert(topicIds.map((topic_id) => ({ post_id: post.id, topic_id, user_id: post.user_id })));
      await db.from("posts").update({
        status: "sorted", summary: result.summary.slice(0, 300), media: {}, attempts: post.attempts + 1,
      }).eq("id", post.id);
      sorted++;
    } catch (e) {
      if (e instanceof RateLimited) { rateLimited = true; break; }
      console.error(post.code, e);
      const attempts = post.attempts + 1;
      await db.from("posts").update({ attempts, status: attempts >= 3 ? "failed" : "pending" }).eq("id", post.id);
    }
  }

  let remainingQ = db.from("posts").select("id", { count: "exact", head: true }).eq("status", "pending").lt("attempts", 3);
  if (uid) remainingQ = remainingQ.eq("user_id", uid);
  const { count } = await remainingQ;
  return json({ sorted, remaining: count ?? 0, rateLimited });
});

async function classify(db: ReturnType<typeof adminClient>, post: Post, known: string[]) {
  const parts: Part[] = [];
  const tree = (known.length ? known : SEED_TOPICS).join("\n");
  parts.push({
    text:
`Sort this saved Instagram ${post.kind} into a topic tree.

Existing topic paths (reuse these exact names whenever they fit):
${tree}

Rules:
- Give 1 path, or 2 if the post clearly covers two different subjects.
- Go from broad to specific, 2 to ${MAX_DEPTH} levels, e.g. "Well-being / Physical / Health / Yoga".
- Create a new branch only when nothing existing fits. Keep names short, in Title Case or as shown.
- Judge mainly from the images, video and spoken audio. Text in images counts.

Creator: @${post.username ?? "unknown"}
Link: https://www.instagram.com/${post.kind === "reel" ? "reel" : "p"}/${post.code}/
${post.caption ? `Caption (a hint only): ${post.caption.slice(0, 600)}` : "No caption available."}
${post.has_media ? "" : "No media is available for this post: judge from the creator and link only, and keep the path broad."}`,
  });

  // Video first (most informative), then images, then the stored thumbnail as a fallback.
  if (post.media?.v) {
    const video = await fetchBytes(post.media.v, MAX_VIDEO_BYTES);
    if (video) parts.push({ inline_data: { mime_type: video.type || "video/mp4", data: encodeBase64(video.bytes) } });
  }
  let images = 0;
  for (const url of post.media?.img ?? []) {
    const img = await fetchBytes(url, 2_000_000);
    if (img) { parts.push({ inline_data: { mime_type: img.type || "image/jpeg", data: encodeBase64(img.bytes) } }); images++; }
  }
  if (parts.length === 1 && post.thumb_path) {
    const { data } = await db.storage.from("thumbs").download(post.thumb_path);
    if (data) parts.push({ inline_data: { mime_type: "image/jpeg", data: encodeBase64(new Uint8Array(await data.arrayBuffer())) } });
  }
  return await generateJson<{ summary: string; topics: string[] }>(parts, SCHEMA,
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
    p.split("/").map((s) => s.trim().replace(/\s+/g, " ").slice(0, 40)).filter(Boolean).slice(0, MAX_DEPTH)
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
