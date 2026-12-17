import { useState } from "react";
import { describeRange, presetRange, ymd } from "../lib/dates";
import type { DateRange } from "../lib/types";

const PRESETS: [string, string][] = [
  ["", "All time"], ["7d", "Last 7 days"], ["30d", "Last 30 days"], ["month", "This month"],
  ["lastmonth", "Last month"], ["year", "This year"], ["custom", "Pick dates"],
];

/** "When did I save it?" filter. Posts with an unknown save date only show under All time. */
export function DateFilter({ value, onChange }: { value: DateRange | null; onChange: (r: DateRange | null) => void }) {
  const [preset, setPreset] = useState("");
  const today = ymd(new Date());
  const [from, setFrom] = useState(value?.from ?? "");
  const [to, setTo] = useState(value?.to ?? today);

  function pick(id: string) {
    setPreset(id);
    if (id === "custom") { if (from && to) onChange(order(from, to)); return; }
    onChange(presetRange(id));
  }
  function custom(f: string, t: string) {
    setFrom(f); setTo(t);
    if (f && t) onChange(order(f, t));
  }

  return (
    <div className="date-filter">
      <label className="date-select">
        <span className="sr-only">Saved when</span>
        <select value={preset} onChange={(e) => pick(e.target.value)}>
          {PRESETS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select>
      </label>
      {preset === "custom" && (
        <div className="date-custom">
          <label>From <input type="date" value={from} max={today} onChange={(e) => custom(e.target.value, to)} /></label>
          <label>To <input type="date" value={to} max={today} onChange={(e) => custom(from, e.target.value)} /></label>
        </div>
      )}
      {value && <p className="muted small" role="status">Saved {describeRange(value)}</p>}
    </div>
  );
}

const order = (a: string, b: string): DateRange => (a <= b ? { from: a, to: b } : { from: b, to: a });
