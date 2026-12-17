import { choosePreset, PRESETS, setTheme, useTheme, type Mode } from "../lib/theme";
import { Icon } from "./Icon";

/** Pick a theme, or your own two colours, plus dark / light / auto. */
export function ThemePicker({ compact = false }: { compact?: boolean }) {
  const t = useTheme();
  const custom = t.preset === "custom";
  return (
    <div className="theme-picker">
      <div className="swatches" role="radiogroup" aria-label="Theme">
        {PRESETS.map((p) => (
          <button key={p.id} type="button" role="radio" aria-checked={t.preset === p.id}
            className={`swatch${t.preset === p.id ? " on" : ""}`} onClick={() => choosePreset(p)}
            style={{ "--sa": p.accent, "--sb": p.accent2 } as React.CSSProperties}>
            <span className={`swatch-orb${p.mode === "light" ? " light" : ""}`} aria-hidden="true" />
            <span className="swatch-name">{p.name}</span>
            {!compact && <span className="swatch-vibe">{p.vibe}</span>}
            {t.preset === p.id && <span className="swatch-check" aria-hidden="true"><Icon name="check" size={14} /></span>}
          </button>
        ))}
        <button type="button" role="radio" aria-checked={custom} className={`swatch${custom ? " on" : ""}`}
          onClick={() => setTheme({ preset: "custom" })}
          style={{ "--sa": t.accent, "--sb": t.accent2 } as React.CSSProperties}>
          <span className="swatch-orb custom" aria-hidden="true" />
          <span className="swatch-name">Your colours</span>
          {!compact && <span className="swatch-vibe">Pick any two</span>}
          {custom && <span className="swatch-check" aria-hidden="true"><Icon name="check" size={14} /></span>}
        </button>
      </div>

      {custom && (
        <div className="custom-colors">
          <label className="color-field">
            <input type="color" value={t.accent} onChange={(e) => setTheme({ accent: e.target.value })} />
            <span>Main colour</span>
          </label>
          <label className="color-field">
            <input type="color" value={t.accent2} onChange={(e) => setTheme({ accent2: e.target.value })} />
            <span>Second colour</span>
          </label>
        </div>
      )}

      <div className="picker-row">
        <span className="picker-label" id="mode-l">Mode</span>
        <div className="segmented" role="radiogroup" aria-labelledby="mode-l">
          {(["dark", "light", "auto"] as Mode[]).map((m) => (
            <button key={m} type="button" role="radio" aria-checked={t.mode === m} className={t.mode === m ? "on" : ""}
              onClick={() => setTheme({ mode: m })}>
              {m === "dark" ? "Dark" : m === "light" ? "Light" : "Match phone"}
            </button>
          ))}
        </div>
      </div>

      {!compact && (
        <label className="toggle">
          <span>
            <b>Glow effects</b>
            <span className="muted small">Moving light in the background. Turn off to save battery.</span>
          </span>
          <input type="checkbox" role="switch" checked={t.effects} onChange={(e) => setTheme({ effects: e.target.checked })} />
        </label>
      )}
    </div>
  );
}
