// Minimal Gemini API client (Google AI Studio).
// Model and pacing are configurable because Google changes free-tier models and limits.
// Free-tier readings from late 2026: Flash-Lite ~15 requests/min and ~500/day; Flash only ~20/day.

const BASE = (Deno.env.get("GEMINI_BASE_URL") ?? "https://generativelanguage.googleapis.com/v1beta").replace(/\/$/, "");
const FALLBACK_MODELS = ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-2.5-flash-lite"];
const configured = Deno.env.get("GEMINI_MODEL");
// The model to try first; if Google has retired it (404), the next one is used.
const MODELS = configured ? [configured, ...FALLBACK_MODELS.filter((m) => m !== configured)] : FALLBACK_MODELS;
let workingModel: string | null = null;

/** Pause between AI requests. ~4.5 s keeps under 15 a minute on the free tier; paid plans use PAID_DELAY_MS. */
export const GEMINI_DELAY_MS = Number(Deno.env.get("GEMINI_DELAY_MS") ?? "4500");
export const PAID_DELAY_MS = 300;
/** "paid" or "free" to skip detection; empty means Pockt finds out by itself. */
export const PLAN_OVERRIDE = (Deno.env.get("GEMINI_PLAN") ?? "").trim().toLowerCase();

// US$ per million tokens (input, output) at standard price; Batch is half. Unknown models use the first row.
const PRICES: Record<string, [number, number]> = {
  "gemini-3.5-flash-lite": [0.30, 2.50],
  "gemini-3.1-flash-lite": [0.25, 1.50],
  "gemini-2.5-flash-lite": [0.10, 0.40],
};
export function costOf(u: Usage, batch: boolean): number {
  const [inp, out] = PRICES[u.model] ?? PRICES["gemini-3.5-flash-lite"];
  return ((u.input * inp + u.output * out) / 1e6) * (batch ? 0.5 : 1);
}

// Cost savers, both on by default. Thumbnails are about 240 px wide, so low resolution
// (280 tokens a picture instead of 1,120) loses nothing. Each is dropped if a model refuses it.
let lowResolution = Deno.env.get("GEMINI_IMAGE_RESOLUTION") !== "default";
let minimalThinking = true;

export class RateLimited extends Error {}
export class GeminiError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

export type Part =
  | { text: string }
  | { inline_data: { mime_type: string; data: string } };
export type Usage = { model: string; input: number; output: number };

/** The body of one generateContent request. */
export function buildRequest(parts: Part[], schema: Record<string, unknown>, system?: string) {
  return {
    ...(system ? { system_instruction: { parts: [{ text: system }] } } : {}),
    contents: [{ role: "user", parts }],
    generationConfig: {
      temperature: 0.2, responseMimeType: "application/json", responseSchema: schema,
      ...(lowResolution ? { mediaResolution: "MEDIA_RESOLUTION_LOW" } : {}),
      ...(minimalThinking ? { thinkingConfig: { thinkingLevel: "MINIMAL" } } : {}),
    },
  };
}

/** When a model refuses one of the cost savers, turns it off and says so (the caller then retries). */
function dropRefusedOption(status: number, body: string): boolean {
  if (status !== 400) return false;
  const t = body.toLowerCase();
  if (minimalThinking && t.includes("thinking")) { minimalThinking = false; return true; }
  if (lowResolution && /media.?resolution/.test(t)) { lowResolution = false; return true; }
  // A refusal that names neither: try once without both, in case Google worded it differently.
  if (!blanketTried && (minimalThinking || lowResolution) && /config|argument|field|unknown name/.test(t)) {
    blanketTried = true;
    console.error("Gemini refused a request; retrying without the cost savers:", body);
    minimalThinking = false; lowResolution = false;
    return true;
  }
  return false;
}
let blanketTried = false;

async function send(path: string, init: RequestInit): Promise<Response> {
  const key = Deno.env.get("GEMINI_API_KEY");
  if (!key) throw new Error("GEMINI_API_KEY is not set");
  return await fetch(`${BASE}/${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", "x-goog-api-key": key },
  });
}

/** Google's own error sentence when there is one, else the start of the body. */
function googleMessage(text: string): string {
  try {
    const m = JSON.parse(text)?.error?.message;
    if (typeof m === "string" && m) return m.slice(0, 400);
  } catch { /* not JSON */ }
  return text.slice(0, 300);
}

function usageFrom(model: string, data: Record<string, any> | undefined): Usage {
  const u = data?.usageMetadata ?? {};
  return {
    model,
    input: Number(u.promptTokenCount ?? 0),
    output: Number(u.candidatesTokenCount ?? 0) + Number(u.thoughtsTokenCount ?? 0),
  };
}

/** Reads the JSON answer out of a generateContent response. */
export function answerFrom<T>(data: Record<string, any> | undefined): T {
  const text = data?.candidates?.[0]?.content?.parts?.map((p: { text?: string }) => p.text ?? "").join("");
  if (!text) throw new Error("Gemini returned no answer");
  return JSON.parse(text) as T;
}

/** Runs `attempt` with each model until one exists, retrying once per refused cost saver. */
async function withModel<T>(attempt: (model: string) => Promise<Response>, done: (res: Response, model: string) => Promise<T>): Promise<T> {
  const candidates = workingModel ? [workingModel] : MODELS;
  let lastError = "";
  for (const model of candidates) {
    for (let tries = 0; tries < 3; tries++) {
      const res = await attempt(model);
      if (res.status === 404) { lastError = `${model} isn't available`; break; } // retired or not offered: next model
      if (res.ok) { workingModel = model; return await done(res, model); }
      const body = googleMessage(await res.text());
      if (dropRefusedOption(res.status, body)) continue;
      if (res.status === 429) throw new RateLimited(body);
      throw new GeminiError(`Gemini ${res.status}: ${body}`, res.status);
    }
  }
  throw new Error(`No Gemini model worked (${lastError}). Set GEMINI_MODEL to one listed in AI Studio.`);
}

export async function generateJson<T>(
  parts: Part[],
  schema: Record<string, unknown>,
  system?: string,
): Promise<{ answer: T; usage: Usage }> {
  return await withModel(
    (model) => send(`models/${model}:generateContent`, { method: "POST", body: JSON.stringify(buildRequest(parts, schema, system)) }),
    async (res, model) => {
      const data = await res.json();
      return { answer: answerFrom<T>(data), usage: usageFrom(model, data) };
    },
  );
}

// ---------- Batch mode (paid plans only, half price, results usually within minutes to hours) ----------

export type BatchItem = { request: ReturnType<typeof buildRequest>; key: string };

/** Submits a batch job; returns its name (e.g. "batches/abc123") and the model it uses. */
export async function createBatch(items: () => BatchItem[], label: string): Promise<{ name: string; model: string }> {
  return await withModel(
    (model) => {
      const list = items(); // built afresh each try, so a refused cost saver is left out
      return send(`models/${model}:batchGenerateContent`, {
        method: "POST",
        body: JSON.stringify({
          batch: {
            displayName: label,
            inputConfig: { requests: { requests: list.map((i) => ({ request: i.request, metadata: { key: i.key } })) } },
          },
        }),
      });
    },
    async (res, model) => {
      const op = await res.json();
      const name = op?.metadata?.name ?? op?.name;
      if (!name) throw new Error("Gemini didn't name the batch");
      return { name: String(name).replace(/^operations\//, "batches/"), model };
    },
  );
}

export type BatchStatus =
  | { state: "running" }
  | { state: "failed"; message: string }
  | { state: "succeeded"; results: { key: string | null; data?: Record<string, any>; error?: string }[] };

export async function getBatch(name: string): Promise<BatchStatus> {
  const res = await send(name, { method: "GET" });
  if (!res.ok) {
    const body = googleMessage(await res.text());
    if (res.status === 404) return { state: "failed", message: "Gemini no longer has this batch" };
    if (res.status === 429) throw new RateLimited(body);
    throw new GeminiError(`Gemini ${res.status}: ${body}`, res.status);
  }
  const data = await res.json();
  const meta = data?.metadata ?? data;
  const state = String(meta?.state ?? "");
  if (/FAILED|CANCELLED|EXPIRED/.test(state)) {
    return { state: "failed", message: data?.error?.message ?? state.replace(/^(BATCH|JOB)_STATE_/, "").toLowerCase() };
  }
  if (!/SUCCEEDED/.test(state) && !data?.done) return { state: "running" };
  const holder = data?.response?.inlinedResponses ?? data?.response?.output?.inlinedResponses ??
    meta?.output?.inlinedResponses ?? data?.dest?.inlinedResponses;
  const list: any[] = Array.isArray(holder) ? holder : holder?.inlinedResponses ?? [];
  if (data?.error && !list.length) return { state: "failed", message: data.error.message ?? "batch failed" };
  return {
    state: "succeeded",
    results: list.map((r) => ({
      key: r?.metadata?.key ?? null,
      data: r?.response,
      error: r?.error ? String(r.error.message ?? "failed") : undefined,
    })),
  };
}

export function batchUsage(model: string, data: Record<string, any> | undefined): Usage {
  return usageFrom(model, data);
}

/** Removes a finished or unwanted batch from Google's side. Best effort. */
export async function deleteBatch(name: string) {
  try { await send(name, { method: "DELETE" }); } catch { /* not important */ }
}

/** Topic tree used as a starting point, from the app's original brief. The AI adds branches as needed. */
export const SEED_TOPICS = [
  "Technology / AI",
  "Technology / DevOps",
  "Technology / Cloud",
  "Technology / Development",
  "Technology / DSA",
  "Technology / Computer Architecture",
  "Technology / Learning",
  "Well-being / Physical / Health / Diet charts",
  "Well-being / Physical / Health / Gym routines",
  "Well-being / Physical / Health / Workouts",
  "Well-being / Physical / Health / Yoga",
  "Well-being / Physical / Health / Nutrients",
  "Well-being / Physical / Health / Supplements",
  "Well-being / Mental / Practices",
  "Well-being / Mental / Improving your mind",
];
