export type Kind = "image" | "carousel" | "video" | "reel" | "post";

export type Post = {
  id: string;
  code: string;
  kind: Kind;
  username: string | null;
  summary: string | null;
  thumbUrl: string | null;
  status: "pending" | "sorted" | "failed";
  saves: SaveInfo[]; // newest first
  topics: string[]; // paths like "Well-being/Physical/Health/Yoga"
  takenAt?: string | null; // when the creator posted it
  sortedAt?: string | null; // when Pockt sorted it into topics
};

/** Order for post lists. */
/** A whole-library search: every group must match one of its words. Made by Ask, opened by "See all". */
export type SearchSpec = {
  groups: string[][]; label: string;
  kind: "" | "videos" | "reel" | "video" | "image" | "carousel";
  range: DateRange | null;
};

export type PostSort = "saved_desc" | "saved_asc" | "posted_desc" | "posted_asc" | "sorted_desc";

/** The sorting dashboard's numbers (see supabase/migrations/0006). */
export type SortingOverview = {
  total: number; sorted: number; pending: number; failed: number;
  /** Sorted before Pockt started recording when. */
  untracked: number;
  by_day: { day: string; n: number }[];
  by_type: { kind: Kind; sorted: number; waiting: number }[];
  /** By the month posts were saved (known or estimated dates only). */
  by_month: { month: string; sorted: number; waiting: number }[];
};

/** The Gemini key's plan as the server last found it ("paid" once Google accepted a batch job). */
export type AiPlan = "paid" | "free" | "unknown";

/** What the AI has cost, from the server's own record of every request. US$. */
export type AiSpend = {
  plan: AiPlan | null; plan_note: string | null;
  problem: string | null; problem_at: string | null;
  spent: number; spent_today: number; posts: number; batch_posts: number; requests: number;
  tokens_in: number; tokens_out: number;
  /** Recent average cost of one post in Batch mode; null until something was sorted. */
  batch_per_post: number | null;
  queued: number; batches: number; oldest_batch: string | null;
};

/** When a post was saved, and how sure we are (see supabase/migrations/0001_init.sql). */
export type SaveInfo = { at: string; after: string | null; precision: "exact" | "window" | "estimated" | "unknown" };

export type DateRange = { from: string; to: string }; // YYYY-MM-DD, inclusive

export type Topic = {
  path: string;
  name: string;
  parentPath: string | null;
  depth: number;
  count: number;
};

/** One saved post as sent by the sync shortcut or read from the Instagram export. */
export type SyncItem = {
  c: string;
  k: Kind;
  u?: string | null;
  cap?: string | null;
  ts?: number | null;
  th?: string | null;
  img?: string[];
  v?: string | null;
  saved?: number | null;
  o?: number; // position in the whole sync, added when uploading
};

export type SyncPayload = {
  app: "pockt";
  v: 1;
  at: string;
  prev?: string | null;
  full: boolean;
  first: boolean;
  items: SyncItem[];
  resaved: string[];
  removed: string[];
  /** The Instagram account the shortcut ran in (for "Continue as @name"). */
  user?: { username: string; pic: string | null } | null;
  /** Sent with "Send what I have so far": more of the same sync follows. */
  partial?: boolean;
};

export type Stats = { total: number; pending: number; sorted: number; failed: number };

export type ChatTopic = { path: string; count?: number };
export type ChatMessage = {
  role: "user" | "assistant";
  content: string;
  topics?: ChatTopic[];
  posts?: Post[];
  range?: DateRange | null;
  undated?: number; // posts whose save date isn't known, left out of a date search
  /** For a search answer: every match counts here, and "See all" opens them. */
  search?: SearchSpec | null;
  total?: number;
};

export type ImportResult = { added: number; upgraded: number; resaved: number; removed: number };

export function instagramUrl(p: Pick<Post, "code" | "kind">): string {
  return `https://www.instagram.com/${p.kind === "reel" ? "reel" : "p"}/${p.code}/`;
}

export const KIND_LABEL: Record<Kind, string> = {
  image: "Image",
  carousel: "Carousel",
  video: "Video",
  reel: "Reel",
  post: "Post",
};

export function topicName(path: string): string {
  const parts = path.split("/");
  return parts[parts.length - 1];
}
