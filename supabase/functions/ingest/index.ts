// Receives saved posts from the web app (sync shortcut or Instagram export),
// stores new posts and save dates, and keeps one small thumbnail per post.
import { adminClient, corsHeaders, json, userIdFrom } from "../_shared/common.ts";

type Item = {
  c: string;                // post code
  k: "image" | "carousel" | "video" | "reel" | "post";
  u?: string | null;        // username
  cap?: string | null;      // caption (optional hint for sorting)
  ts?: number | null;       // when the post was published (unix seconds)
  th?: string | null;       // thumbnail link
  img?: string[];           // image links
  v?: string | null;        // video link
  saved?: number | null;    // when it was saved (unix seconds), known only from the export
};

type Body = {
  source: "sync" | "export";
  items: Item[];
  resaved?: string[];
  removed?: string[];
};

const CODE_RE = /^[A-Za-z0-9_-]{5,64}$/;
const MAX_ITEMS = 50;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  const uid = await userIdFrom(req);
  if (!uid) return json({ error: "Please sign in again." }, 401);

  let body: Body;
  try { body = await req.json(); } catch { return json({ error: "Invalid data." }, 400); }
  const items = (body.items ?? []).filter((i) => i && CODE_RE.test(i.c)).slice(0, MAX_ITEMS);
  const source = body.source === "export" ? "export" : "sync";
  const today = new Date().toISOString().slice(0, 10);
  const db = adminClient();

  // Existing posts among these codes.
  const codes = items.map((i) => i.c);
  const { data: existing, error: exErr } = await db
    .from("posts").select("id, code, has_media, status").eq("user_id", uid).in("code", codes.length ? codes : [""]);
  if (exErr) return json({ error: exErr.message }, 500);
  const byCode = new Map((existing ?? []).map((p) => [p.code, p]));

  let added = 0, upgraded = 0;
  const saveRows: { user_id: string; post_id: string; saved_on: string; source: string }[] = [];

  await Promise.all(items.map(async (item) => {
    const hasMedia = !!(item.th || item.img?.length || item.v);
    const media = { img: (item.img ?? []).slice(0, 4), v: item.v ?? null, th: item.th ?? null };
    const prev = byCode.get(item.c);
    let postId = prev?.id as string | undefined;

    if (!prev) {
      const { data, error } = await db.from("posts").insert({
        user_id: uid,
        code: item.c,
        kind: item.k,
        username: item.u ?? null,
        caption: item.cap ?? null,
        taken_at: item.ts ? new Date(item.ts * 1000).toISOString() : null,
        media,
        has_media: hasMedia,
      }).select("id").single();
      if (error) { console.error(error.message); return; }
      postId = data.id;
      added++;
    } else if (hasMedia && !prev.has_media) {
      // Post first came from the export; now we have its media, so sort it again properly.
      await db.from("posts").update({
        kind: item.k, username: item.u ?? null, caption: item.cap ?? null, media, has_media: true,
        status: "pending", attempts: 0, removed_at: null,
      }).eq("id", prev.id);
      upgraded++;
    } else {
      await db.from("posts").update({ removed_at: null }).eq("id", prev.id);
    }

    if (postId && item.th && (!prev || !prev.has_media)) {
      await storeThumb(db, uid, item.c, item.th).then((path) =>
        path ? db.from("posts").update({ thumb_path: path }).eq("id", postId!) : null
      );
    }
    if (postId) {
      const savedOn = item.saved ? new Date(item.saved * 1000).toISOString().slice(0, 10) : today;
      saveRows.push({ user_id: uid, post_id: postId, saved_on: savedOn, source });
    }
  }));

  // Saved again: add today's date to posts we already have.
  const resaved = (body.resaved ?? []).filter((c) => CODE_RE.test(c)).slice(0, 500);
  if (resaved.length) {
    const { data } = await db.from("posts").select("id").eq("user_id", uid).in("code", resaved);
    for (const p of data ?? []) saveRows.push({ user_id: uid, post_id: p.id, saved_on: today, source });
  }
  if (saveRows.length) {
    // Same post on the same date is a duplicate and is skipped.
    await db.from("saves").upsert(saveRows, { onConflict: "post_id,saved_on", ignoreDuplicates: true });
  }

  // No longer in Saved: keep the post, but hide it.
  const removed = (body.removed ?? []).filter((c) => CODE_RE.test(c)).slice(0, 2000);
  if (removed.length) {
    await db.from("posts").update({ removed_at: new Date().toISOString() }).eq("user_id", uid).in("code", removed);
  }

  return json({ added, upgraded, resaved: resaved.length, removed: removed.length });
});

async function storeThumb(db: ReturnType<typeof adminClient>, uid: string, code: string, url: string) {
  try {
    if (!/^https:\/\/[^/]*(cdninstagram\.com|fbcdn\.net)\//.test(url)) return null;
    const res = await fetch(url);
    if (!res.ok) return null;
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.byteLength > 400_000) return null; // thumbnails only
    const path = `${uid}/${code}.jpg`;
    const { error } = await db.storage.from("thumbs").upload(path, bytes, {
      contentType: res.headers.get("content-type") ?? "image/jpeg",
      upsert: true,
    });
    return error ? null : path;
  } catch {
    return null;
  }
}
