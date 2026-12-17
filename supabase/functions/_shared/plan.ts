// What kind of Gemini plan the key is on, and what the AI has cost so far.
import type { adminClient } from "./common.ts";
import { costOf, PLAN_OVERRIDE, type Usage } from "./gemini.ts";

type Db = ReturnType<typeof adminClient>;
export type Plan = { mode: "paid" | "free" | "unknown"; checkedAt: number };

/** "paid" once a batch job has been accepted (only paid keys can make them), "free" once one was refused. */
export async function readPlan(db: Db): Promise<Plan> {
  if (PLAN_OVERRIDE === "paid" || PLAN_OVERRIDE === "free") return { mode: PLAN_OVERRIDE, checkedAt: Date.now() };
  const { data } = await db.from("ai_state").select("value").eq("key", "plan").maybeSingle();
  const v = (data?.value ?? {}) as { mode?: Plan["mode"]; checked_at?: string };
  return { mode: v.mode ?? "unknown", checkedAt: v.checked_at ? Date.parse(v.checked_at) : 0 };
}

export async function savePlan(db: Db, mode: Plan["mode"], message?: string) {
  await db.from("ai_state").upsert({
    key: "plan", value: { mode, checked_at: new Date().toISOString(), ...(message ? { message: message.slice(0, 400) } : {}) },
    updated_at: new Date().toISOString(),
  });
}

/** The latest thing that went wrong with the AI, shown on the sorting page for a few hours. */
export async function noteProblem(db: Db, message: string) {
  await db.from("ai_state").upsert({
    key: "problem", value: { message: message.slice(0, 400), at: new Date().toISOString() }, updated_at: new Date().toISOString(),
  });
}

export async function logUsage(db: Db, userId: string, usage: Usage, posts: number, mode: "free" | "paid" | "batch") {
  const { error } = await db.from("ai_usage").insert({
    user_id: userId, model: usage.model, mode, posts,
    input_tokens: usage.input, output_tokens: usage.output,
    cost_usd: mode === "free" ? 0 : costOf(usage, mode === "batch"),
    batch_cost_usd: costOf(usage, true),
  });
  if (error) console.error("usage log:", error.message);
}
