// Demo mode: runs the whole app on sample data when no Supabase project is configured.
import type { Session } from "@supabase/supabase-js";
import type { Api, PostFilter } from "./api";
import { parseDateRange, postInRange, postUndated } from "./dates";
import type { ChatTopic, Kind, Post, PostSort, SaveInfo, Topic } from "./types";

const SAMPLE: [Kind, string, string, string, string[]][] = [
  ["reel", "techwithnila", "Prompt engineering tips: give the model a role, examples and an output format.", "Technology/AI/Prompt engineering", ["2026-12-14"]],
  ["carousel", "ml.daily", "Visual guide to how transformers and attention work, in 8 slides.", "Technology/AI/How models work", ["2026-12-12"]],
  ["reel", "buildwithai", "Building a small AI agent that reads your email and drafts replies.", "Technology/AI/Agents", ["2026-12-15"]],
  ["image", "devops.notes", "Cheat sheet of the most used Docker and Kubernetes commands.", "Technology/DevOps/Containers", ["2026-12-03"]],
  ["carousel", "cloudcraft", "CI/CD pipeline explained step by step with GitHub Actions.", "Technology/DevOps/CI-CD", ["2026-11-28"]],
  ["reel", "cloudcraft", "AWS vs GCP vs Azure free tiers compared in one minute.", "Technology/Cloud", ["2026-12-09"]],
  ["carousel", "dsa.bytes", "Sliding window pattern with 5 classic interview problems.", "Technology/DSA/Patterns", ["2026-12-01", "2026-12-16"]],
  ["image", "dsa.bytes", "Big-O cheat sheet for common data structures.", "Technology/DSA/Complexity", ["2026-11-20"]],
  ["reel", "codewithraj", "How CPU caches work and why memory layout matters.", "Technology/Computer Architecture", ["2026-11-30"]],
  ["video", "frontend.fm", "React Server Components explained with a real example.", "Technology/Development/Web", ["2026-12-10"]],
  ["carousel", "learnin.public", "A 30-day plan to learn system design from scratch.", "Technology/Learning/Roadmaps", ["2026-12-11"]],
  ["image", "eatwell.chart", "Weekly vegetarian high-protein diet chart.", "Well-being/Physical/Health/Diet charts", ["2026-12-08"]],
  ["reel", "liftlab", "Push-pull-legs gym routine for beginners, 3 days a week.", "Well-being/Physical/Health/Gym routines", ["2026-12-13"]],
  ["reel", "homefit.daily", "15-minute no-equipment full body workout.", "Well-being/Physical/Health/Workouts", ["2026-12-05"]],
  ["video", "yoga.with.mira", "Morning yoga flow for lower back pain.", "Well-being/Physical/Health/Yoga", ["2026-12-02"]],
  ["carousel", "nutrient.map", "Which vitamins and minerals help with energy, and where to get them.", "Well-being/Physical/Health/Nutrients", ["2026-11-25"]],
  ["image", "nutrient.map", "Iron-rich foods chart and what helps absorb iron.", "Well-being/Physical/Health/Nutrients", ["2026-12-06"]],
  ["reel", "supp.science", "Creatine: what the research says and how much to take.", "Well-being/Physical/Health/Supplements", ["2026-12-04"]],
  ["reel", "calm.minds", "Box breathing: a 2-minute practice to calm anxiety.", "Well-being/Mental/Practices", ["2026-12-14"]],
  ["carousel", "mindful.reads", "7 habits that improve focus, from a neuroscientist.", "Well-being/Mental/Improving your mind", ["2026-12-07"]],
  ["image", "journal.prompts", "Evening journaling prompts for reflection.", "Well-being/Mental/Practices", ["2026-11-29"]],
  ["reel", "street.eats", "Best filter coffee spots in Bengaluru.", "Food/Cafes", ["2026-12-15"]],
  ["carousel", "wander.light", "Two-day itinerary for Pondicherry on a budget.", "Travel/Itineraries", ["2026-12-01"]],
  ["image", "money.simple", "50/30/20 budgeting rule explained.", "Finance/Budgeting", ["2026-11-27"]],
];

const COLORS: Record<string, [string, string]> = {
  Technology: ["#2f5d50", "#7fb7a4"],
  "Well-being": ["#8a4b2f", "#e2a37f"],
  Food: ["#7a5b14", "#e6c46a"],
  Travel: ["#2c4f7c", "#8fb3e0"],
  Finance: ["#4b3f72", "#a99be0"],
};

function thumb(kind: Kind, topic: string, i: number): string {
  const root = topic.split("/")[0];
  const [a, b] = COLORS[root] ?? ["#444", "#999"];
  const mark = kind === "reel" || kind === "video"
    ? `<circle cx="160" cy="150" r="34" fill="#fff" opacity=".9"/><path d="M150 132l28 18-28 18z" fill="${a}"/>`
    : kind === "carousel"
      ? `<rect x="118" y="110" width="70" height="80" rx="10" fill="#fff" opacity=".55"/><rect x="132" y="102" width="70" height="80" rx="10" fill="#fff" opacity=".9"/>`
      : `<rect x="118" y="108" width="84" height="84" rx="12" fill="#fff" opacity=".9"/><circle cx="142" cy="132" r="9" fill="${a}"/><path d="M122 186l28-30 18 18 14-12 18 24z" fill="${a}"/>`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 320"><defs><linearGradient id="g${i}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs><rect width="320" height="320" fill="url(#g${i})"/>${mark}</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

// Save dates for the samples: some exact (from the export), some from syncs, a few unknown (first sync).
const SCHEDULE: (string | null)[] = [
  "2026-10-03T09:14", "2026-10-07T21:40", "2026-12-15", "2026-10-12T18:05", "2026-11-02", "2026-10-21T07:55",
  "2026-11-18", "2026-09-14T22:10", null, "2026-11-25", "2026-10-29T13:30", "2026-11-08T08:20",
  "2026-12-13", "2026-10-16T19:45", "2026-11-11", null, "2026-11-21T10:05", "2026-09-28T23:12",
  "2026-12-14", "2026-10-24T06:50", null, "2026-11-30", "2026-09-05T17:25", "2026-11-14T12:00",
];
function savesFor(i: number): SaveInfo[] {
  const at = SCHEDULE[i];
  const list: SaveInfo[] = at === null
    ? [{ at: "2026-09-01T12:00:00", after: null, precision: "unknown" }]
    : at.includes("T")
      ? [{ at: at + ":00", after: null, precision: "exact" }]
      : [{ at: at + "T12:00:00", after: shift(at, -5) + "T12:00:00", precision: "window" }];
  if (i === 6) list.unshift({ at: "2026-12-16T12:00:00", after: "2026-12-14T12:00:00", precision: "window" }); // saved again
  return list;
}
function shift(date: string, days: number) {
  const d = new Date(date + "T12:00:00"); d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

const POSTS: Post[] = SAMPLE.map(([kind, username, summary, topic], i) => ({
  id: `demo-${i}`,
  code: `DEMO${String(i).padStart(4, "0")}xyz`,
  kind,
  username,
  summary,
  topics: [topic],
  saves: savesFor(i),
  status: "sorted",
  thumbUrl: thumb(kind, topic, i),
  takenAt: new Date(Date.parse(savesFor(i)[0].at) - ((i * 7) % 40) * 86_400_000).toISOString(),
  // Spread over the last two weeks so the sorting dashboard has something to show.
  sortedAt: new Date(Date.now() - ((i * 5) % 14) * 86_400_000).toISOString(),
}));

function allTopics(): Topic[] {
  const counts = new Map<string, Set<string>>();
  for (const p of POSTS) for (const t of p.topics) {
    const parts = t.split("/");
    for (let d = 1; d <= parts.length; d++) {
      const path = parts.slice(0, d).join("/");
      if (!counts.has(path)) counts.set(path, new Set());
      counts.get(path)!.add(p.id);
    }
  }
  return [...counts.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([path, ids]) => {
    const parts = path.split("/");
    return { path, name: parts[parts.length - 1], parentPath: parts.length > 1 ? parts.slice(0, -1).join("/") : null, depth: parts.length, count: ids.size };
  });
}

function demoFilter(filter: PostFilter): Post[] {
  let list = POSTS;
  if (filter.topic) list = list.filter((p) => inTopic(p, filter.topic!));
  if (filter.range) list = list.filter((p) => postInRange(p, filter.range!));
  if (filter.kind === "videos") list = list.filter((p) => p.kind === "video" || p.kind === "reel");
  else if (filter.kind) list = list.filter((p) => p.kind === filter.kind);
  if (filter.status) list = list.filter((p) => p.status === filter.status);
  if (filter.search?.groups.length) {
    const doc = (p: Post) => `${p.username} ${p.summary} ${p.topics.join(" ")}`.toLowerCase();
    list = list.filter((p) => filter.search!.groups.every((g) => g.some((w) => doc(p).includes(w.toLowerCase()))));
  }
  if (filter.query) {
    const s = filter.query.toLowerCase();
    list = list.filter((p) => p.summary!.toLowerCase().includes(s) || p.username!.includes(s) || p.topics.some((t) => t.toLowerCase().includes(s)));
  }
  return list;
}

function sortDemo(list: Post[], sort: PostSort = "saved_desc"): Post[] {
  const key = (p: Post) => sort.startsWith("posted") ? p.takenAt ?? "" : sort === "sorted_desc" ? p.sortedAt ?? "" : p.saves[0].at;
  const asc = sort.endsWith("_asc");
  return [...list].sort((a, b) => (asc ? 1 : -1) * key(a).localeCompare(key(b)));
}

const inTopic = (p: Post, topic: string) => p.topics.some((t) => t === topic || t.startsWith(topic + "/"));
const daysAgo = (n: number) => { const d = new Date(); d.setDate(d.getDate() - n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

const DEMO_SESSION = { user: { email: "demo@example.com" } } as unknown as Session;

// Simple stand-in for the AI assistant, so the chat flow can be tried without any setup.
function demoChat(question: string): { reply: string; topics: string[]; codes: string[] } {
  const q = question.toLowerCase();
  const topics = allTopics();
  const exact = topics.find((t) => q.includes(`“${t.path.toLowerCase()}”`) || q === `show me ${t.path.toLowerCase()}`);
  if (exact) {
    const subs = topics.filter((t) => t.parentPath === exact.path);
    if (subs.length > 1) return { reply: `${exact.name} has ${exact.count} posts. Which part?`, topics: subs.map((t) => t.path), codes: [] };
    return { reply: `Here's what you saved about ${exact.name}.`, topics: [], codes: POSTS.filter((p) => inTopic(p, exact.path)).map((p) => p.code) };
  }
  if (/learn|study|course|teach/.test(q)) {
    const offer = ["Technology/AI", "Technology/DSA", "Technology/Development", "Technology/Cloud", "Technology/DevOps", "Technology/Learning", "Well-being/Mental/Improving your mind", "Well-being/Physical/Health"];
    return { reply: "Yes, you've saved quite a few things you can learn from. What do you want to learn about?", topics: offer, codes: [] };
  }
  const words = q.split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !["the", "any", "about", "there", "have", "what", "something", "anything", "posts", "post", "saved", "show", "with"].includes(w));
  const hitTopics = topics.filter((t) => words.some((w) => t.path.toLowerCase().includes(w)));
  if (hitTopics.length) {
    const top = hitTopics.filter((t) => !hitTopics.some((o) => o !== t && t.path.startsWith(o.path + "/")));
    if (top.length === 1 && topics.some((t) => t.parentPath === top[0].path)) {
      return { reply: `Yes, you have ${top[0].count} posts about ${top[0].name}. Which part interests you?`, topics: topics.filter((t) => t.parentPath === top[0].path).map((t) => t.path), codes: [] };
    }
    return { reply: "Here's what I found.", topics: [], codes: POSTS.filter((p) => top.some((t) => inTopic(p, t.path))).map((p) => p.code) };
  }
  const hits = POSTS.filter((p) => words.some((w) => p.summary!.toLowerCase().includes(w) || p.username!.includes(w)));
  if (hits.length) return { reply: `I found ${hits.length} saved post${hits.length > 1 ? "s" : ""} that match.`, topics: [], codes: hits.map((p) => p.code) };
  return { reply: "I couldn't find anything on that. Here are your main topics:", topics: topics.filter((t) => t.depth === 1).map((t) => t.path), codes: [] };
}

export const demoApi: Api = {
  demo: true,
  async getSession() { return DEMO_SESSION; },
  onAuthChange() { return () => {}; },
  async signIn() {},
  async signUp() { return { needsConfirm: false }; },
  async sendPasswordReset() { await wait(400); },
  async setNewPassword() { await wait(400); },
  async signOut() {},
  async topics() { return allTopics(); },
  async posts(filter = {}) {
    const offset = filter.offset ?? 0;
    return sortDemo(demoFilter(filter), filter.sort).slice(offset, offset + (filter.limit ?? 60));
  },
  async countPosts(filter = {}) { return demoFilter(filter).length; },
  async sortingOverview() {
    const day = (iso: string) => iso.slice(0, 10);
    const days = [...Array(30)].map((_, i) => daysAgo(29 - i));
    const byKind = new Map<Kind, { sorted: number; waiting: number }>();
    const byMonth = new Map<string, { sorted: number; waiting: number }>();
    for (const p of POSTS) {
      const k = byKind.get(p.kind) ?? { sorted: 0, waiting: 0 }; k.sorted++; byKind.set(p.kind, k);
      const known = p.saves.find((s) => s.precision !== "unknown");
      if (known) { const m = known.at.slice(0, 7); const e = byMonth.get(m) ?? { sorted: 0, waiting: 0 }; e.sorted++; byMonth.set(m, e); }
    }
    return {
      total: POSTS.length, sorted: POSTS.length, pending: 0, failed: 0, untracked: 0,
      by_day: days.map((d) => ({ day: d, n: POSTS.filter((p) => p.sortedAt && day(p.sortedAt) === d).length })),
      by_type: [...byKind.entries()].map(([kind, v]) => ({ kind, ...v })).sort((a, b) => b.sorted - a.sorted),
      by_month: [...byMonth.entries()].sort(([a], [b]) => a.localeCompare(b)).slice(-12).map(([month, v]) => ({ month, ...v })),
    };
  },
  async lastSync() { return "2026-12-16"; },
  async aiSpend() {
    return {
      plan: "free", plan_note: null, problem: null, problem_at: null,
      spent: 0, spent_today: 0, posts: POSTS.length, batch_posts: 0, requests: 2, tokens_in: 9_400, tokens_out: 1_300,
      batch_per_post: 0.00011, queued: 0, batches: 0, oldest_batch: null,
    };
  },
  async rangeTopicCounts(range, within) {
    const out: Record<string, number> = {};
    for (const p of POSTS.filter((p) => postInRange(p, range) && (!within || inTopic(p, within)))) {
      const seen = new Set<string>();
      for (const t of p.topics) { const parts = t.split("/"); for (let i = 1; i <= parts.length; i++) seen.add(parts.slice(0, i).join("/")); }
      for (const k of seen) out[k] = (out[k] ?? 0) + 1;
    }
    return out;
  },
  async postsByCodes(codes) { return codes.map((c) => POSTS.find((p) => p.code === c)!).filter(Boolean); },
  async stats() {
    const byKind: Record<Kind, number> = { image: 0, carousel: 0, video: 0, reel: 0, post: 0 };
    POSTS.forEach((p) => byKind[p.kind]++);
    return { total: POSTS.length, pending: 0, sorted: POSTS.length, failed: 0, byKind, lastSync: "2026-12-16" };
  },
  async importPayload(p, onProgress) {
    const total = p.items.length || 1;
    await wait(250);
    onProgress(total, total);
    return { added: p.items.length, upgraded: 0, resaved: p.resaved.length, removed: p.removed.length };
  },
  async sortStep() { await wait(600); return { sorted: 0, remaining: 0, rateLimited: false }; },
  async chat(history) {
    await wait(500);
    const last = history[history.length - 1]?.content ?? "";
    const range = parseDateRange(last);
    if (range) {
      // Same behaviour as the live assistant: exact filtering by date, grouped by topic.
      const words = last.toLowerCase().split(/[^a-z]+/).filter((w) => w.length > 3);
      const topicHit = allTopics().filter((t) => words.some((w) => t.name.toLowerCase().startsWith(w))).map((t) => t.path);
      const inScope = (p: Post) => !topicHit.length || topicHit.some((t) => inTopic(p, t));
      const matches = POSTS.filter((p) => inScope(p) && postInRange(p, range));
      const undated = POSTS.filter((p) => inScope(p) && postUndated(p)).length;
      return {
        reply: matches.length
          ? `You saved ${matches.length} post${matches.length === 1 ? "" : "s"} in that time${topicHit.length ? " on that topic" : ""}. Here they are by topic:`
          : "I couldn't find anything you saved in that time.",
        range, undated,
        topics: groupByTopic(matches, topicHit.length === 1 ? topicHit[0] : null),
        posts: matches.length <= 12 ? matches : [],
        total: matches.length, search: null,
      };
    }
    // A word search across every sample post, like the live one.
    const words = last.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 3 && !["show", "find", "posts", "saved", "videos", "pull", "about"].includes(w));
    if (words.length) {
      const search = { groups: [words], label: words.join(" "), kind: "" as const, range: null };
      const hits = sortDemo(demoFilter({ search }));
      if (hits.length) {
        return { reply: `Found ${hits.length} posts of ${search.label}.`, topics: [], posts: hits.slice(0, 24), range: null, undated: 0, total: hits.length, search };
      }
    }
    const r = demoChat(last);
    return { reply: r.reply, topics: r.topics.map((path) => ({ path })), posts: r.codes.map((c) => POSTS.find((p) => p.code === c)!).slice(0, 12), range: null, undated: 0, total: 0, search: null };
  },
};

function groupByTopic(posts: Post[], within: string | null): ChatTopic[] {
  const base = within ? within.split("/").length : 0;
  const count = (depth: number) => {
    const m = new Map<string, number>();
    for (const p of posts) {
      const keys = new Set(p.topics.map((t) => t.split("/").slice(0, depth).join("/")));
      keys.forEach((k) => m.set(k, (m.get(k) ?? 0) + 1));
    }
    return m;
  };
  let groups = count(base + 1);
  if (groups.size === 1) groups = count(base + 2);
  return [...groups.entries()].sort((a, b) => b[1] - a[1]).map(([path, count]) => ({ path, count }));
}
