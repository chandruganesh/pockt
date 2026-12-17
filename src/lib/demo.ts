// Demo mode: runs the whole app on sample data when no Supabase project is configured.
import type { Session } from "@supabase/supabase-js";
import type { Api } from "./api";
import type { Kind, Post, Topic } from "./types";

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

const POSTS: Post[] = SAMPLE.map(([kind, username, summary, topic, dates], i) => ({
  id: `demo-${i}`,
  code: `DEMO${String(i).padStart(4, "0")}xyz`,
  kind,
  username,
  summary,
  topics: [topic],
  savedDates: [...dates].sort().reverse(),
  status: "sorted",
  thumbUrl: thumb(kind, topic, i),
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
  async signOut() {},
  async topics() { return allTopics(); },
  async posts(filter = {}) {
    let list = POSTS;
    if (filter.topic) list = list.filter((p) => inTopic(p, filter.topic!));
    if (filter.kind === "videos") list = list.filter((p) => p.kind === "video" || p.kind === "reel");
    else if (filter.kind) list = list.filter((p) => p.kind === filter.kind);
    if (filter.query) {
      const s = filter.query.toLowerCase();
      list = list.filter((p) => p.summary!.toLowerCase().includes(s) || p.username!.includes(s) || p.topics.some((t) => t.toLowerCase().includes(s)));
    }
    return [...list].sort((a, b) => b.savedDates[0].localeCompare(a.savedDates[0])).slice(0, filter.limit ?? 200);
  },
  async postsByCodes(codes) { return codes.map((c) => POSTS.find((p) => p.code === c)!).filter(Boolean); },
  async stats() {
    const byKind: Record<Kind, number> = { image: 0, carousel: 0, video: 0, reel: 0, post: 0 };
    POSTS.forEach((p) => byKind[p.kind]++);
    return { total: POSTS.length, pending: 0, sorted: POSTS.length, failed: 0, byKind, lastSync: daysAgo(3) };
  },
  async importPayload(p, onProgress) {
    const total = p.items.length || 1;
    for (let i = 0; i <= total; i += 5) { onProgress(Math.min(i, total), total); await wait(150); }
    return { added: p.items.length, upgraded: 0, resaved: p.resaved.length, removed: p.removed.length };
  },
  async sortStep() { await wait(600); return { sorted: 0, remaining: 0, rateLimited: false }; },
  async chat(history) {
    await wait(500);
    const last = history[history.length - 1]?.content ?? "";
    const r = demoChat(last);
    return { reply: r.reply, topics: r.topics, posts: r.codes.map((c) => POSTS.find((p) => p.code === c)!).slice(0, 12) };
  },
};
