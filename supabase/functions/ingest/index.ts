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
  o?: number;               // position in the whole sync (0 = most recently saved)
};

type Body = {
  source: "sync" | "export";
  at?: string;              // when the sync ran
  first?: boolean;          // first sync: we can't know when older posts were saved
  prev?: string | null;     // time of the previous sync: new saves happened after it
  items: Item[];
  resaved?: string[];
  removed?: string[];
};

const CODE_RE = /^[A-Za-z0-9_-]{5,64}$/;
const MAX_ITEMS = 100;
const THUMB_CONCURRENCY = 8;

// Postgres rejects text with half an emoji (a lone surrogate) or a NUL character.
// Captions cut short by an older sync shortcut can contain both.
const cleanText = (s: unknown, max: number): string | null => {
  if (typeof s !== "string" || !s) return null;
  const chars = Array.from(s.replace(/\u0000/g, "")).slice(0, max).join("");
  return chars.replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, "") || null;
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  const uid = await userIdFrom(req);
  if (!uid) return json({ error: "Please sign in again." }, 401);

  let body: Body;
  try { body = await req.json(); } catch { return json({ error: "Invalid data." }, 400); }
  // One entry per code (the same post twice in one batch is a duplicate).
  const seen = new Set<string>();
  const items = (body.items ?? []).filter((i) => i && CODE_RE.test(i.c) && !seen.has(i.c) && !!seen.add(i.c)).slice(0, MAX_ITEMS);
  const source = body.source === "export" ? "export" : "sync";
  const now = new Date();
  const prevSync = body.prev && !isNaN(Date.parse(body.prev)) && Date.parse(body.prev) < now.getTime() ? new Date(body.prev) : null;
  const syncSave = (): SaveRow["when"] => body.first || !prevSync
    ? { saved_at: now.toISOString(), saved_after: null, precision: "unknown" }
    : { saved_at: now.toISOString(), saved_after: prevSync.toISOString(), precision: "window" };
  const db = adminClient();
  // Newest syncs first, and within a sync, the most recently saved first.
  const syncAt = body.at && !isNaN(Date.parse(body.at)) ? Date.parse(body.at) : now.getTime();
  const priorityOf = (item: Item, i: number) => syncAt - Math.max(0, Math.min(item.o ?? i, 10_000_000));
  const mediaOf = (item: Item) => ({ img: (item.img ?? []).slice(0, 4), v: item.v ?? null, th: item.th ?? null });
  const hasMedia = (item: Item) => !!(item.th || item.img?.length || item.v);

  // Posts we already have among these codes.
  const codes = items.map((i) => i.c);
  const { data: existing, error: exErr } = await db
    .from("posts").select("id, code, has_media").eq("user_id", uid).in("code", codes.length ? codes : [""]);
  if (exErr) return json({ error: exErr.message }, 500);
  const byCode = new Map((existing ?? []).map((p) => [p.code as string, p]));

  // 1. New posts, in one go.
  const fresh = items.filter((i) => !byCode.has(i.c));
  const ids = new Map<string, string>((existing ?? []).map((p) => [p.code as string, p.id as string]));
  if (fresh.length) {
    const rows = fresh.map((item, i) => ({
      priority: priorityOf(item, i),
      user_id: uid,
      code: item.c,
      kind: item.k,
      username: cleanText(item.u, 100),
      caption: cleanText(item.cap, 600),
      taken_at: item.ts ? new Date(item.ts * 1000).toISOString() : null,
      media: mediaOf(item),
      has_media: hasMedia(item),
    }));
    const insert = (batch: typeof rows) =>
      db.from("posts").upsert(batch, { onConflict: "user_id,code", ignoreDuplicates: true }).select("id, code");
    const { data, error } = await insert(rows);
    if (!error) {
      for (const p of data ?? []) ids.set(p.code, p.id);
    } else {
      // One unreadable post shouldn't block the rest: try them one by one,
      // then without caption and media, and skip any that still fail.
      console.warn("bulk insert failed, retrying one by one:", error.message);
      await pool(rows, 8, async (row) => {
        let r = await insert([row]);
        if (r.error) r = await insert([{ ...row, caption: null, media: { img: [], v: null, th: row.media.th }, has_media: !!row.media.th }]);
        if (r.error) { console.warn("skipped post", row.code, r.error.message); return; }
        for (const p of r.data ?? []) ids.set(p.code, p.id);
      });
      if (!ids.size && fresh.length === items.length) return json({ error: error.message }, 500);
    }
  }
  const added = fresh.filter((i) => ids.has(i.c)).length;

  // 2. Posts that first came from the export and now have media: sort them again properly.
  const upgrades = items.filter((i) => byCode.get(i.c) && !byCode.get(i.c)!.has_media && hasMedia(i));
  await pool(upgrades, 4, (item) => db.from("posts").update({
    kind: item.k, username: cleanText(item.u, 100), caption: cleanText(item.cap, 600),
    media: mediaOf(item), has_media: true, status: "pending", attempts: 0, removed_at: null,
  }).eq("id", byCode.get(item.c)!.id));

  // 3. Still saved: no longer hidden.
  const stillSaved = (existing ?? []).map((p) => p.id as string);
  if (stillSaved.length) await db.from("posts").update({ removed_at: null }).in("id", stillSaved).not("removed_at", "is", null);

  // 4. One small thumbnail per new or upgraded post, a few at a time.
  const needThumb = [...fresh, ...upgrades].filter((i) => i.th && ids.has(i.c));
  await pool(needThumb, THUMB_CONCURRENCY, async (item) => {
    const path = await storeThumb(db, uid, item.c, item.th!);
    if (path) await db.from("posts").update({ thumb_path: path }).eq("id", ids.get(item.c)!);
  });

  // 5. Save dates.
  const saveRows: SaveRow[] = [];
  for (const item of items) {
    const postId = ids.get(item.c);
    if (!postId) continue;
    const when: SaveRow["when"] = item.saved
      ? { saved_at: new Date(item.saved * 1000).toISOString(), saved_after: null, precision: "exact" }
      : syncSave();
    saveRows.push({ post_id: postId, when });
  }

  // Saved again: add a new save to posts we already have.
  const resaved = (body.resaved ?? []).filter((c) => CODE_RE.test(c)).slice(0, 500);
  if (resaved.length) {
    const { data } = await db.from("posts").select("id").eq("user_id", uid).in("code", resaved);
    for (const p of data ?? []) saveRows.push({ post_id: p.id, when: syncSave() });
  }
  await storeSaves(db, uid, source, saveRows);
  // A first sync can't know save dates: estimate them from save order and publish dates.
  if (saveRows.some((r) => r.when.precision === "unknown")) {
    const { error: estErr } = await db.rpc("estimate_save_dates", { p_user: uid });
    if (estErr) console.warn("estimating save dates failed:", estErr.message);
  }

  // No longer in Saved: keep the post, but hide it.
  const removed = (body.removed ?? []).filter((c) => CODE_RE.test(c)).slice(0, 2000);
  if (removed.length) {
    await db.from("posts").update({ removed_at: new Date().toISOString() }).eq("user_id", uid).in("code", removed);
  }

  return json({ added, upgraded: upgrades.length, resaved: resaved.length, removed: removed.length });
});

/** Runs fn over items, at most `limit` at a time. */
async function pool<T>(items: T[], limit: number, fn: (item: T) => PromiseLike<unknown>) {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const item = items[next++];
      try { await fn(item); } catch (e) { console.error(e instanceof Error ? e.message : e); }
    }
  }));
}

type SaveRow = {
  post_id: string;
  when: { saved_at: string; saved_after: string | null; precision: "exact" | "window" | "estimated" | "unknown" };
};

/**
 * Stores save dates. An exact date (from Instagram's export) replaces a rougher sync date
 * for the same save: one whose window it falls in, or an "unknown" one it comes before.
 * The same post saved twice on the same date is a duplicate and is skipped.
 */
async function storeSaves(db: ReturnType<typeof adminClient>, uid: string, source: string, rows: SaveRow[]) {
  if (!rows.length) return;
  const exact = rows.filter((r) => r.when.precision === "exact");
  if (exact.length) {
    const { data: rough } = await db.from("saves").select("id, post_id, saved_at, saved_after, precision")
      .in("post_id", exact.map((r) => r.post_id)).neq("precision", "exact");
    const DAY = 86_400_000;
    const replace = (rough ?? []).filter((old) => exact.some((r) => {
      if (r.post_id !== old.post_id) return false;
      // An estimate is only a stand-in until the real date is known.
      if (old.precision === "estimated") return true;
      const t = Date.parse(r.when.saved_at);
      return t <= Date.parse(old.saved_at) + DAY && (!old.saved_after || t >= Date.parse(old.saved_after) - DAY);
    }));
    if (replace.length) await db.from("saves").delete().in("id", replace.map((r) => r.id));
  }
  await db.from("saves").upsert(rows.map((r) => ({
    user_id: uid,
    post_id: r.post_id,
    saved_at: r.when.saved_at,
    saved_after: r.when.saved_after,
    precision: r.when.precision,
    saved_on: r.when.saved_at.slice(0, 10),
    source,
  })), { onConflict: "post_id,saved_on", ignoreDuplicates: true });
}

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
