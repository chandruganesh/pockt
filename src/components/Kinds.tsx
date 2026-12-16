import type { Kind } from "../lib/types";

export type KindFilter = "" | Kind | "videos";
const OPTIONS: [KindFilter, string][] = [["", "All"], ["image", "Images"], ["carousel", "Carousels"], ["videos", "Videos & reels"]];

export function KindTabs({ value, onChange }: { value: KindFilter; onChange: (k: KindFilter) => void }) {
  return (
    <div className="segmented" role="radiogroup" aria-label="Type of post">
      {OPTIONS.map(([k, label]) => (
        <button key={k} type="button" role="radio" aria-checked={value === k} className={value === k ? "on" : ""} onClick={() => onChange(k)}>
          {label}
        </button>
      ))}
    </div>
  );
}
