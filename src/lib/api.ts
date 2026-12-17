import { createClient, type Session } from "@supabase/supabase-js";
import type { ChatMessage, ImportResult, Kind, Post, Stats, SyncPayload, Topic } from "./types";
import { demoApi } from "./demo";

export type PostFilter = { topic?: string; kind?: Kind | "videos"; query?: string; limit?: number };

export interface Api {
  demo: boolean;
  getSession(): Promise<Session | null>;
  onAuthChange(cb: (s: Session | null) => void): () => void;
  signIn(email: string, password: string): Promise<void>;
  signUp(email: string, password: string): Promise<{ needsConfirm: boolean }>;
  signOut(): Promise<void>;
  topics(): Promise<Topic[]>;
  posts(filter?: PostFilter): Promise<Post[]>;
  postsByCodes(codes: string[]): Promise<Post[]>;
  stats(): Promise<Stats & { byKind: Record<Kind, number>; lastSync: string | null }>;
  importPayload(p: SyncPayload, onProgress: (done: number, total: number) => void): Promise<ImportResult>;
  sortStep(): Promise<{ sorted: number; remaining: number; rateLimited: boolean }>;
  chat(history: ChatMessage[]): Promise<{ reply: string; topics: string[]; posts: Post[] }>;
}

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

function supabaseApi(url: string, anonKey: string): Api {
  const sb = createClient(url, anonKey);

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
    thumb_path: string | null; status: Post["status"];
    saves: { saved_on: string }[]; post_topics: { topics: { path: string } | null }[];
  };
  const SELECT = "id, code, kind, username, summary, thumb_path, status, created_at, saves(saved_on), post_topics(topics(path))";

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
      savedDates: (r.saves ?? []).map((s) => s.saved_on).sort().reverse(),
      topics: (r.post_topics ?? []).map((pt) => pt.topics?.path).filter((p): p is string => !!p),
    }));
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

    async topics() {
      const { data, error } = await sb.from("topic_counts").select("path, name, parent_path, depth, post_count").order("path");
      if (error) throw error;
      return (data ?? []).map((t) => ({ path: t.path, name: t.name, parentPath: t.parent_path, depth: t.depth, count: t.post_count }));
    },

    async posts(filter = {}) {
      let q = sb.from("posts").select(SELECT).is("removed_at", null).order("created_at", { ascending: false }).limit(filter.limit ?? 200);
      if (filter.kind === "videos") q = q.in("kind", ["video", "reel"]);
      else if (filter.kind) q = q.eq("kind", filter.kind);
      if (filter.topic) {
        const { data: ids } = await sb.from("topics").select("id").or(`path.eq.${quote(filter.topic)},path.like.${quote(filter.topic + "/%")}`);
        const { data: links } = await sb.from("post_topics").select("post_id").in("topic_id", (ids ?? []).map((t) => t.id));
        const postIds = [...new Set((links ?? []).map((l) => l.post_id))];
        if (!postIds.length) return [];
        q = q.in("id", postIds.slice(0, 300));
      }
      if (filter.query) {
        const s = filter.query.replace(/[%,()]/g, " ").trim();
        if (s) q = q.or(`summary.ilike.%${s}%,username.ilike.%${s}%,caption.ilike.%${s}%`);
      }
      const { data, error } = await q;
      if (error) throw error;
      return toPosts(data as unknown as Row[]);
    },

    async postsByCodes(codes) {
      if (!codes.length) return [];
      const { data, error } = await sb.from("posts").select(SELECT).in("code", codes);
      if (error) throw error;
      const posts = await toPosts(data as unknown as Row[]);
      return codes.map((c) => posts.find((p) => p.code === c)).filter((p): p is Post => !!p);
    },

    async stats() {
      const [{ data, error }, { data: last }] = await Promise.all([
        sb.from("posts").select("kind, status").is("removed_at", null),
        sb.from("saves").select("saved_on").eq("source", "sync").order("saved_on", { ascending: false }).limit(1),
      ]);
      if (error) throw error;
      const byKind: Record<Kind, number> = { image: 0, carousel: 0, video: 0, reel: 0, post: 0 };
      const s = { total: 0, pending: 0, sorted: 0, failed: 0 };
      for (const r of data ?? []) { s.total++; s[r.status as "pending"]++; byKind[r.kind as Kind]++; }
      return { ...s, byKind, lastSync: last?.[0]?.saved_on ?? null };
    },

    async importPayload(p, onProgress) {
      const total = Math.max(1, p.items.length);
      const res: ImportResult = { added: 0, upgraded: 0, resaved: 0, removed: 0 };
      const chunk = 20;
      for (let i = 0; i < Math.max(p.items.length, 1); i += chunk) {
        const first = i === 0;
        const r = await call<ImportResult>("ingest", {
          source: p.items[0]?.saved ? "export" : "sync",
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
      const r = await call<{ reply: string; topics: string[]; posts: string[] }>("chat", {
        messages: history.map((m) => ({ role: m.role, content: m.content })),
      });
      return { reply: r.reply, topics: r.topics, posts: await this.postsByCodes(r.posts) };
    },
  };
}

function quote(v: string) {
  return `"${v.replace(/"/g, '\\"')}"`;
}

export const api: Api = url && anonKey ? supabaseApi(url, anonKey) : demoApi;
