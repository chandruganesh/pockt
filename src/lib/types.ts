export type Kind = "image" | "carousel" | "video" | "reel" | "post";

export type Post = {
  id: string;
  code: string;
  kind: Kind;
  username: string | null;
  summary: string | null;
  thumbUrl: string | null;
  status: "pending" | "sorted" | "failed";
  savedDates: string[]; // YYYY-MM-DD, newest first
  topics: string[]; // paths like "Well-being/Physical/Health/Yoga"
};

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
};

export type SyncPayload = {
  app: "savestash";
  v: 1;
  at: string;
  full: boolean;
  first: boolean;
  items: SyncItem[];
  resaved: string[];
  removed: string[];
};

export type Stats = { total: number; pending: number; sorted: number; failed: number };

export type ChatMessage = { role: "user" | "assistant"; content: string; topics?: string[]; posts?: Post[] };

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
