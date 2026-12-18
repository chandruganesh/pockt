import { appBaseUrl } from "./pwa";
import { createClient, type Session } from "@supabase/supabase-js";
import type { AiPlan, AiSpend, ChatMessage, SearchSpec, ChatTopic, DateRange, ImportResult, Kind, Post, PostSort, SaveInfo, SortingOverview, Stats, SyncPayload, Topic } from "./types";
import { ymd } from "./dates";
import { demoApi } from "./demo";

/** range: only posts saved in these dates (posts with an unknown save date are left out). */
export type PostFilter = { topic?: string; kind?: Kind | "videos"; query?: string; search?: SearchSpec | null; range?: DateRange | null; limit?: number; offset?: number; sort?: PostSort; status?: "sorted" };
export type ChatReply = { reply: string; topics: ChatTopic[]; posts: Post[]; range: DateRange | null; undated: number; total: number; search: SearchSpec | null };

export type SortStepResult = { sorted: number; remaining: number; rateLimited: boolean; queued?: number; plan?: AiPlan };

export interface Api {
  demo: boolean;
  getSession(): Promise<Session | null>;
  onAuthChange(cb: (s: Session | null) => void): () => void;
  signIn(email: string, password: string): Promise<void>;
  signUp(email: string, password: string): Promise<{ needsConfirm: boolean }>;
  signOut(): Promise<void>;
  /** Emails a link to set a new password; it opens Pockt in this browser. */
  sendPasswordReset(email: string): Promise<void>;
  setNewPassword(password: string): Promise<void>;
  topics(): Promise<Topic[]>;
  posts(filter?: PostFilter): Promise<Post[]>;
  postsByCodes(codes: string[]): Promise<Post[]>;
  stats(): Promise<Stats & { byKind: Record<Kind, number>; lastSync: string | null }>;
  lastSync(): Promise<string | null>;
  /** How many posts match a filter (same filters as posts()). */
  countPosts(filter?: PostFilter): Promise<number>;
  sortingOverview(): Promise<SortingOverview>;
  aiSpend(): Promise<AiSpend>;
  /** Posts saved in a date range per topic (sub-topics counted in their parents). */
  rangeTopicCounts(range: DateRange, within?: string): Promise<Record<string, number>>;
  importPayload(p: SyncPayload, onProgress: (done: number, total: number) => void): Promise<ImportResult>;
  sortStep(): Promise<SortStepResult>;
  chat(history: ChatMessage[]): Promise<ChatReply>;
}

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

/** A date range as times, using the phone's own time zone for day boundaries. */
function rangeBounds(range: DateRange) {
  const from = new Date(range.from + "T00:00:00").toISOString();
  const to = new Date(new Date(range.to + "T00:00:00").getTime() + 86_400_000).toISOString();
  return { from, to };
}

function supabaseApi(url: string, anonKey: string): Api {
  // PKCE: sign-in links come back as ?code=…, which leaves the #/ page address alone.
  const sb = createClient(url, anonKey, { auth: { flowType: "pkce" } });

  async function call<T>(fn: string, body: Record<string, unknown>): Promise<T> {
    const { data, error } = await sb.functions.invoke(fn, { body });
    if (error) {
      let msg = error.message;
      try { msg = (await (error as { context?: Response }).context?.json())?.error ?? msg; } catch { /* keep msg */ }
      throw new Error(msg);
    }
    return data as T;
  }

  type Row = {
    id: string; code: string; kind: Kind; username: string | null; summary: string | null;
    thumb_path: string | null; status: Post["status"]; taken_at?: string | null; sorted_at?: string | null;
    saves: { saved_at: string; saved_after: string | null; precision: SaveInfo["precision"] }[]; post_topics: { topics: { path: string } | null }[];
  };
  const SELECT = "id, code, kind, username, summary, thumb_path, status, created_at, taken_at, sorted_at, saves(saved_at, saved_after, precision), post_topics(topics(path))";

  async function toPosts(rows: Row[]): Promise<Post[]> {
    const paths = rows.map((r) => r.thumb_path).filter((p): p is string => !!p);
    const signed = new Map<string, string>();
    if (paths.length) {
      const { data } = await sb.storage.from("thumbs").createSignedUrls(paths, 60 * 60);
      for (const s of data ?? []) if (s.path && s.signedUrl) signed.set(s.path, s.signedUrl);
    }
    return rows.map((r) => ({
      id: r.id, code: r.code, kind: r.kind, username: r.username, summary: r.summary, status: r.status,
      thumbUrl: r.thumb_path ? signed.get(r.thumb_path) ?? null : null,
      saves: (r.saves ?? []).map((s) => ({ at: s.saved_at, after: s.saved_after, precision: s.precision }))
        .sort((a, b) => b.at.localeCompare(a.at)),
      topics: (r.post_topics ?? []).map((pt) => pt.topics?.path).filter((p): p is string => !!p),
      takenAt: r.taken_at ?? null, sortedAt: r.sorted_at ?? null,
    }));
  }

  const ORDERS: Record<PostSort, [string, boolean][]> = {
    saved_desc: [["priority", false], ["created_at", false]],
    saved_asc: [["priority", true], ["created_at", true]],
    posted_desc: [["taken_at", false]],
    posted_asc: [["taken_at", true]],
    sorted_desc: [["sorted_at", false], ["priority", false]],
  };

  /** A posts query with the filter applied, or null when nothing can match. Date and topic
   *  filters are joins in the database, so they work at any size. */
  async function filtered(filter: PostFilter, columns: string, countOnly = false) {
    let select = columns;
    if (filter.range) select += ", hit:saves!inner(saved_at)";
    if (filter.topic) select += ", tp:post_topics!inner(topic_id)";
    const opts = countOnly ? { count: "exact" as const, head: true } : undefined;
    // A search goes through the database function, which returns post rows that filter like the table.
    let q = filter.search?.groups.length
      // (PostgREST can only filter and sort a function's rows by columns it also returns.
      //  The words go as JSON text: a count request sends them in the address, which can't carry a list.)
      ? sb.rpc("search_posts", { p_groups: JSON.stringify(filter.search.groups) }, opts).select(withColumns(select, ["kind", "status", "priority", "created_at", "taken_at", "sorted_at"]))
      : sb.from("posts").select(select, opts).is("removed_at", null);
    if (filter.range) {
      const { from, to } = rangeBounds(filter.range);
      q = q.neq("hit.precision", "unknown").gte("hit.saved_at", from).lt("hit.saved_at", to);
    }
    if (filter.kind === "videos") q = q.in("kind", ["video", "reel"]);
    else if (filter.kind) q = q.eq("kind", filter.kind);
    if (filter.status) q = q.eq("status", filter.status);
    if (filter.topic) {
      const { data: ids, error } = await sb.from("topics").select("id").or(`path.eq.${quote(filter.topic)},path.like.${quote(filter.topic + "/%")}`);
      if (error) throw error;
      if (!ids?.length) return null;
      q = q.in("tp.topic_id", ids.map((t) => t.id));
    }
    if (filter.query) {
      const s = filter.query.replace(/[%,()]/g, " ").trim();
      if (s) q = q.or(`summary.ilike.%${s}%,username.ilike.%${s}%,caption.ilike.%${s}%`);
    }
    // Wrapped: a query is a "thenable", so returning it bare from an async function would run it.
    return { q };
  }

  return {
    demo: false,
    async getSession() { return (await sb.auth.getSession()).data.session; },
    onAuthChange(cb) {
      const { data } = sb.auth.onAuthStateChange((_e, s) => cb(s));
      return () => data.subscription.unsubscribe();
    },
    async signIn(email, password) {
      const { error } = await sb.auth.signInWithPassword({ email, password });
      if (error) throw new Error(error.message === "Invalid login credentials" ? "Wrong email or password." : error.message);
    },
    async signUp(email, password) {
      const { data, error } = await sb.auth.signUp({ email, password });
      if (error) throw new Error(error.message);
      return { needsConfirm: !data.session };
    },
    async signOut() { await sb.auth.signOut(); },
    async sendPasswordReset(email) {
      const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: `${appBaseUrl()}/?reset=1` });
      if (error) throw new Error(/rate limit/i.test(error.message) ? "Too many emails just now. Try again in an hour." : error.message);
    },
    async setNewPassword(password) {
      const { error } = await sb.auth.updateUser({ password });
      if (error) throw new Error(error.message);
    },

    async topics() {
      const { data, error } = await sb.from("topic_counts").select("path, name, parent_path, depth, post_count").order("path");
      if (error) throw error;
      return (data ?? []).map((t) => ({ path: t.path, name: t.name, parentPath: t.parent_path, depth: t.depth, count: t.post_count }));
    },

    async posts(filter = {}) {
      const limit = filter.limit ?? 60, offset = filter.offset ?? 0;
      const f = await filtered(filter, SELECT);
      if (!f) return [];
      const ordered = ORDERS[filter.sort ?? "saved_desc"].reduce(
        (acc, [col, ascending]) => acc.order(col, { ascending, nullsFirst: false }), f.q);
      const { data, error } = await ordered.order("id").range(offset, offset + limit - 1);
      if (error) throw error;
      return toPosts(data as unknown as Row[]);
    },

    async countPosts(filter = {}) {
      const f = await filtered(filter, "id", true);
      if (!f) return 0;
      const { count, error } = await f.q;
      if (error) throw error;
      return count ?? 0;
    },

    async aiSpend() {
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
      const { data, error } = await sb.rpc("ai_spend", { p_tz: tz });
      if (error) throw error;
      const d = data as Record<string, unknown>;
      const num = (k: string) => Number(d[k] ?? 0);
      return {
        ...(d as AiSpend),
        spent: num("spent"), spent_today: num("spent_today"), posts: num("posts"), batch_posts: num("batch_posts"),
        requests: num("requests"), tokens_in: num("tokens_in"), tokens_out: num("tokens_out"),
        queued: num("queued"), batches: num("batches"),
        batch_per_post: d.batch_per_post == null ? null : Number(d.batch_per_post),
      };
    },

    async sortingOverview() {
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
      const { data, error } = await sb.rpc("sorting_overview", { p_tz: tz, p_days: 30 });
      if (error) throw error;
      return data as SortingOverview;
    },

    async rangeTopicCounts(range, within) {
      const { data: { session } } = await sb.auth.getSession();
      if (!session) throw new Error("Please sign in again.");
      const { from, to } = rangeBounds(range);
      const { data, error } = await sb.rpc("range_summary", { p_user: session.user.id, p_from: from, p_to: to, p_topics: within ? [within] : [] });
      if (error) throw error;
      const out: Record<string, number> = {};
      for (const t of (data as { topics: { path: string; count: number }[] }).topics) out[t.path] = t.count;
      return out;
    },

    async postsByCodes(codes) {
      if (!codes.length) return [];
      const { data, error } = await sb.from("posts").select(SELECT).in("code", codes);
      if (error) throw error;
      const posts = await toPosts(data as unknown as Row[]);
      return codes.map((c) => posts.find((p) => p.code === c)).filter((p): p is Post => !!p);
    },

    async stats() {
      // Counted in the database: the API returns at most 1,000 rows, so never count rows here.
      const [{ data, error }, lastSync] = await Promise.all([sb.rpc("post_stats"), this.lastSync()]);
      if (error) throw error;
      const byKind: Record<Kind, number> = { image: 0, carousel: 0, video: 0, reel: 0, post: 0 };
      const s = { total: 0, pending: 0, sorted: 0, failed: 0 };
      for (const r of (data ?? []) as { kind: Kind; status: "pending" | "sorted" | "failed"; n: number }[]) {
        const n = Number(r.n);
        s.total += n; s[r.status] += n; byKind[r.kind] += n;
      }
      return { ...s, byKind, lastSync };
    },

    async lastSync() {
      const { data, error } = await sb.from("saves").select("saved_at").eq("source", "sync").order("saved_at", { ascending: false }).limit(1);
      if (error) throw error;
      return data?.[0] ? ymd(new Date(data[0].saved_at)) : null;
    },

    async importPayload(p, onProgress) {
      const total = Math.max(1, p.items.length);
      const res: ImportResult = { added: 0, upgraded: 0, resaved: 0, removed: 0 };
      const chunk = 100; // the server takes up to 100 per request
      for (let i = 0; i < Math.max(p.items.length, 1); i += chunk) {
        const first = i === 0;
        const r = await call<ImportResult>("ingest", {
          source: p.items[0]?.saved ? "export" : "sync",
          at: p.at,
          first: p.first,
          prev: p.prev ?? null,
          items: p.items.slice(i, i + chunk),
          resaved: first ? p.resaved : [],
          removed: first ? p.removed : [],
        });
        res.added += r.added; res.upgraded += r.upgraded; res.resaved += r.resaved; res.removed += r.removed;
        onProgress(Math.min(i + chunk, total), total);
      }
      return res;
    },

    sortStep() { return call("classify", {}); },

    async chat(history) {
      // The latest search, so "only reels" or "from 2024" can refine it.
      const last = [...history].reverse().find((m) => m.role === "assistant" && m.search)?.search ?? null;
      const r = await call<{ reply: string; topics: ChatTopic[]; posts: string[]; range: DateRange | null; undated: number; total?: number; search?: SearchSpec | null }>("chat", {
        messages: history.map((m) => ({ role: m.role, content: m.content })),
        today: ymd(new Date()),
        last,
      });
      return {
        reply: r.reply, topics: r.topics ?? [], posts: await this.postsByCodes(r.posts ?? []), range: r.range ?? null,
        undated: r.undated ?? 0, total: r.total ?? 0, search: r.search ?? null,
      };
    },
  };
}

/** Adds columns to a select list unless already there. */
function withColumns(select: string, cols: string[]) {
  const have = new Set(select.split(",").map((c) => c.trim()));
  return [select, ...cols.filter((c) => !have.has(c))].join(", ");
}

function quote(v: string) {
  return `"${v.replace(/"/g, '\\"')}"`;
}

export const api: Api = url && anonKey ? supabaseApi(url, anonKey) : demoApi;
