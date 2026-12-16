// Minimal Gemini API client (Google AI Studio free tier).
// Model and pacing are configurable because Google changes free-tier models and limits.

export const GEMINI_MODEL = Deno.env.get("GEMINI_MODEL") ?? "gemini-2.5-flash";
export const GEMINI_DELAY_MS = Number(Deno.env.get("GEMINI_DELAY_MS") ?? "7000");

export class RateLimited extends Error {}

export type Part =
  | { text: string }
  | { inline_data: { mime_type: string; data: string } };

export async function generateJson<T>(
  parts: Part[],
  schema: Record<string, unknown>,
  system?: string,
): Promise<T> {
  const key = Deno.env.get("GEMINI_API_KEY");
  if (!key) throw new Error("GEMINI_API_KEY is not set");
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({
        ...(system ? { system_instruction: { parts: [{ text: system }] } } : {}),
        contents: [{ role: "user", parts }],
        generationConfig: {
          temperature: 0.2,
          responseMimeType: "application/json",
          responseSchema: schema,
        },
      }),
    },
  );
  if (res.status === 429) throw new RateLimited("Gemini free-tier limit reached");
  if (!res.ok) throw new Error(`Gemini ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const data = await res.json();
  const text = data?.candidates?.[0]?.content?.parts?.map((p: { text?: string }) => p.text ?? "").join("");
  if (!text) throw new Error("Gemini returned no answer");
  return JSON.parse(text) as T;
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
