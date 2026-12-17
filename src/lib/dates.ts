import type { DateRange, Post, SaveInfo } from "./types";

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const pad = (n: number) => String(n).padStart(2, "0");

/** YYYY-MM-DD in the phone's own time zone. */
export function ymd(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
function parseYmd(s: string): Date {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, m - 1, d);
}
const lastDay = (y: number, m: number) => new Date(y, m + 1, 0).getDate();

const dayFmt = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" });
const dayYearFmt = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric" });
const timeFmt = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });

function day(d: Date, withYear: boolean) {
  return (withYear ? dayYearFmt : dayFmt).format(d);
}

/** "Saved 3 Oct, 2:32 pm", "Saved 28 Oct – 3 Nov", "Saved around 3 Oct" or "Saved before 11 Dec". */
export function describeSave(s: SaveInfo): string {
  const at = new Date(s.at);
  const otherYear = at.getFullYear() !== new Date().getFullYear();
  if (s.precision === "exact") return `Saved ${day(at, otherYear)}, ${timeFmt.format(at)}`;
  if (s.precision === "unknown") return `Saved before ${day(at, otherYear)}`;
  // Worked out from the order of saves and when posts were published; it's the earliest possible day.
  if (s.precision === "estimated") return `Saved around ${day(at, otherYear)}`;
  if (s.after) {
    const after = new Date(s.after);
    if (ymd(after) === ymd(at)) return `Saved ${day(at, otherYear)}`;
    return `Saved ${day(after, false)} – ${day(at, otherYear)}`;
  }
  return `Saved by ${day(at, otherYear)}`;
}

export function describeRange(r: DateRange): string {
  const a = parseYmd(r.from), b = parseYmd(r.to);
  const sameYear = a.getFullYear() === b.getFullYear();
  return `${day(a, !sameYear)} – ${day(b, true)}`;
}

/** A save counts in a range by the date it was recorded; saves with an unknown date never match. */
export function saveInRange(s: SaveInfo, r: DateRange): boolean {
  if (s.precision === "unknown") return false;
  const d = ymd(new Date(s.at));
  return d >= r.from && d <= r.to;
}
export const postInRange = (p: Post, r: DateRange) => p.saves.some((s) => saveInRange(s, r));
export const postUndated = (p: Post) => p.saves.length > 0 && p.saves.every((s) => s.precision === "unknown");

/** Quick ranges for the date filter. */
export function presetRange(id: string, today = new Date()): DateRange | null {
  const t = ymd(today);
  const back = (days: number) => { const d = new Date(today); d.setDate(d.getDate() - days); return ymd(d); };
  const y = today.getFullYear(), m = today.getMonth();
  switch (id) {
    case "7d": return { from: back(6), to: t };
    case "30d": return { from: back(29), to: t };
    case "month": return { from: `${y}-${pad(m + 1)}-01`, to: t };
    case "lastmonth": {
      const lm = m === 0 ? 11 : m - 1, ly = m === 0 ? y - 1 : y;
      return { from: `${ly}-${pad(lm + 1)}-01`, to: `${ly}-${pad(lm + 1)}-${pad(lastDay(ly, lm))}` };
    }
    case "year": return { from: `${y}-01-01`, to: t };
    default: return null;
  }
}

/**
 * Finds a date range in everyday words: "between 1st October 2026 and November 2026",
 * "from oct to nov", "in september", "last month", "since march", "last 2 weeks".
 * Used in demo mode; the live assistant uses the AI for this.
 */
export function parseDateRange(text: string, today = new Date()): DateRange | null {
  const q = text.toLowerCase().replace(/(\d+)(st|nd|rd|th)\b/g, "$1");
  const y0 = today.getFullYear();
  const mon = "(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
  const monthIdx = (s: string) => MONTHS.findIndex((m) => m.startsWith(s.slice(0, 3)));
  // One date: "1 october 2026", "october 1 2026", "october 2026", "october"
  const point = `(?:(\\d{1,2})\\s+${mon}|${mon}\\s+(\\d{1,2})(?!\\d)|${mon})(?:,?\\s+(\\d{4}))?`;
  const toDate = (m: RegExpMatchArray, offset: number, end: boolean) => {
    const dayA = m[offset], monA = m[offset + 1], monB = m[offset + 2], dayB = m[offset + 3], monC = m[offset + 4], year = m[offset + 5];
    const month = monthIdx(monA ?? monB ?? monC);
    const y = year ? Number(year) : y0;
    const d = dayA ?? dayB;
    const dd = d ? Number(d) : end ? lastDay(y, month) : 1;
    return `${y}-${pad(month + 1)}-${pad(Math.min(dd, lastDay(y, month)))}`;
  };

  const between = q.match(new RegExp(`(?:between|from)\\s+${point}\\s*(?:to|and|till|until|-|–)\\s*${point}`));
  if (between) {
    let from = toDate(between, 1, false), to = toDate(between, 7, true);
    // "Nov to Feb" without years: the start is in the previous year.
    if (from > to && !between[6] && !between[12]) from = `${Number(from.slice(0, 4)) - 1}${from.slice(4)}`;
    return { from, to };
  }
  const since = q.match(new RegExp(`(?:since|after)\\s+${point}`));
  if (since) return { from: toDate(since, 1, false), to: ymd(today) };
  const before = q.match(new RegExp(`before\\s+${point}`));
  if (before) return { from: "2010-01-01", to: toDate(before, 1, false) };

  const lastN = q.match(/(?:last|past)\s+(\d+)\s+(day|week|month)s?/);
  if (lastN) {
    const n = Number(lastN[1]), d = new Date(today);
    if (lastN[2] === "day") d.setDate(d.getDate() - n + 1);
    else if (lastN[2] === "week") d.setDate(d.getDate() - n * 7 + 1);
    else d.setMonth(d.getMonth() - n);
    return { from: ymd(d), to: ymd(today) };
  }
  if (/\btoday\b/.test(q)) return { from: ymd(today), to: ymd(today) };
  if (/\byesterday\b/.test(q)) { const d = new Date(today); d.setDate(d.getDate() - 1); return { from: ymd(d), to: ymd(d) }; }
  if (/\b(this|past|last)\s+week\b/.test(q)) return presetRange("7d", today);
  if (/\bthis month\b/.test(q)) return presetRange("month", today);
  if (/\blast month\b/.test(q)) return presetRange("lastmonth", today);
  if (/\bthis year\b/.test(q)) return presetRange("year", today);

  const single = q.match(new RegExp(`(?:in|during|of|from|on)\\s+${point}`));
  if (single) {
    const from = toDate(single, 1, false), to = toDate(single, 1, true);
    if (single[1] || single[4]) return { from, to: from }; // a specific day
    return { from, to };
  }
  return null;
}
