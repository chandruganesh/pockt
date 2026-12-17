import { useEffect, useMemo, useRef, useState } from "react";
import { BOOKMARKLET_SOURCE } from "../generated/bookmarklet";
import { SyncStatus } from "../components/AppBits";
import { Icon } from "../components/Icon";
import { api } from "../lib/api";
import { ImportError, parseImportText, readImportFile } from "../lib/importer";
import { appBaseUrl, instagramInBrowserUrl, isStandalone, onReturnToApp } from "../lib/pwa";
import { useSorting } from "../lib/sorting";
import { rememberInstagram } from "../lib/account";
import { enqueue, resumeUploads, secondsLeft, useUploads } from "../lib/uploads";
import type { ImportResult, SyncPayload } from "../lib/types";

type Device = "iphone" | "android" | "computer";

function detectDevice(): Device {
  const ua = navigator.userAgent;
  if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return "iphone";
  if (/Android/.test(ua)) return "android";
  return "computer";
}

type Phase =
  | { kind: "idle" }
  | { kind: "importing"; done: number; total: number; eta: number | null }
  | { kind: "done"; result: ImportResult; first: boolean }
  | { kind: "error"; message: string; retry?: boolean };

export function Sync({ autoReceive }: { autoReceive: boolean }) {
  const [device, setDevice] = useState<Device>(detectDevice);
  const [copied, setCopied] = useState<string | null>(null);
  const [ownPhase, setPhase] = useState<Phase>({ kind: "idle" });
  const up = useUploads();
  // What to show: a problem reading the data, else the background upload's progress.
  const phase: Phase = ownPhase.kind === "error" ? ownPhase
    : up.running ? { kind: "importing", done: up.done, total: up.total, eta: secondsLeft(up) }
    : up.error ? { kind: "error", message: up.error, retry: true }
    : up.finished ? { kind: "done", result: up.finished.result, first: up.finished.first }
    : ownPhase;
  const [manual, setManual] = useState("");
  const [showManual, setShowManual] = useState(false);
  const sorting = useSorting();
  const fileRef = useRef<HTMLInputElement>(null);
  const exportRef = useRef<HTMLInputElement>(null);
  const standalone = isStandalone();
  const [lastSync, setLastSync] = useState<string | null | undefined>(undefined);

  // The sync itself happens in the browser; when you come back to the app, show the result.
  useEffect(() => {
    const load = () => api.stats().then((s) => setLastSync(s.lastSync)).catch(() => setLastSync(null));
    load();
    return onReturnToApp(load);
  }, [phase.kind]);

  const bookmarklet = useMemo(
    () => "javascript:" + encodeURIComponent(BOOKMARKLET_SOURCE.replace("__APP_URL__", appBaseUrl())).replace(/'/g, "%27"),
    [],
  );

  async function importPayload(p: SyncPayload) {
    setPhase({ kind: "idle" });
    try {
      rememberInstagram(p.user);
      await enqueue(p); // saved on this device first, then sent in batches in the background
    } catch (e) {
      setPhase({ kind: "error", message: e instanceof Error ? e.message : String(e) });
    }
  }

  // Direct hand-off from the shortcut running on instagram.com.
  useEffect(() => {
    if (!autoReceive) return;
    let got = false;
    const on = (ev: MessageEvent) => {
      if (got || !/^https:\/\/(www\.)?instagram\.com$/.test(ev.origin)) return;
      const data = ev.data as SyncPayload;
      if (!data || data.app !== "pockt") return;
      got = true;
      (ev.source as Window | null)?.postMessage("pockt:received", ev.origin);
      rememberInstagram(data.user);
      importPayload(data);
    };
    window.addEventListener("message", on);
    return () => window.removeEventListener("message", on);
  }, [autoReceive]);

  async function copy(text: string, what: string) {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement("textarea");
      ta.value = text; document.body.appendChild(ta); ta.select(); document.execCommand("copy"); ta.remove();
    }
    setCopied(what);
    setTimeout(() => setCopied(null), 2500);
  }

  async function pasteFromClipboard() {
    try {
      const text = await navigator.clipboard.readText();
      importPayload(parseImportText(text));
    } catch (e) {
      if (e instanceof ImportError) setPhase({ kind: "error", message: e.message });
      else setShowManual(true); // browser didn't allow reading the clipboard: let them paste by hand
    }
  }

  async function fromFile(f: File | undefined) {
    if (!f) return;
    try { importPayload(await readImportFile(f)); }
    catch (e) { setPhase({ kind: "error", message: e instanceof Error ? e.message : String(e) }); }
  }

  const receiving = autoReceive && phase.kind === "idle";

  return (
    <>
      <header className="page-head">
        <h1>Sync from Instagram</h1>
        <p className="muted">Bring in what you've saved. Only new saves are fetched each time.</p>
      </header>

      {/* ---------- Receiving / status ---------- */}
      {(receiving || phase.kind !== "idle") && (
        <section className="card status-card" aria-live="polite">
          {receiving && (
            <>
              <h2>Waiting for your saves…</h2>
              <p>If they don't arrive in a few seconds, tap below. The shortcut copied them for you.</p>
              <button type="button" className="btn btn-primary" onClick={pasteFromClipboard}><Icon name="paste" />Paste sync data</button>
            </>
          )}
          {phase.kind === "importing" && (
            <>
              <h2>Adding your saves…</h2>
              <Progress value={phase.done} max={phase.total}
                label={`${phase.done.toLocaleString()} of ${phase.total.toLocaleString()} · ${Math.floor((phase.done / Math.max(1, phase.total)) * 100)}%${phase.eta != null ? ` · ${formatDuration(phase.eta)} left` : ""}`} />
              <p className="muted small">
                New posts appear in Pockt as they arrive. Keep this page open until it finishes; if it gets closed,
                it carries on from where it stopped next time you open Pockt in this browser.
              </p>
            </>
          )}
          {phase.kind === "done" && (
            <>
              <h2><Icon name="check" /> Sync complete</h2>
              <p>
                {phase.result.added} new post{phase.result.added === 1 ? "" : "s"}
                {phase.result.resaved > 0 && `, ${phase.result.resaved} saved again`}
                {phase.result.upgraded > 0 && `, ${phase.result.upgraded} filled in`}
                {phase.result.removed > 0 && `, ${phase.result.removed} no longer saved`}.
              </p>
              {sorting.running && (
                <p>{sorting.waiting ? "Pausing for the free AI limit, then continuing…" : sorting.remaining > 0 ? `Sorting into topics… ${sorting.remaining} left.` : "Sorting into topics…"} You can leave this page.</p>
              )}
              {standalone ? (
                <a className="btn btn-primary" href="#/">See your Pockt</a>
              ) : (
                <>
                  <p className="back-to-app"><b>All set. Go back to the Pockt app on your home screen.</b> Your new posts are already there. You can close this tab.</p>
                  <a className="btn" href="#/">Or view them here</a>
                </>
              )}
            </>
          )}
          {phase.kind === "error" && (
            <>
              <h2>That didn't work</h2>
              <p>{phase.message}</p>
              <button type="button" className="btn" onClick={() => { setPhase({ kind: "idle" }); if (phase.retry) resumeUploads(); }}>
                {phase.retry ? "Continue" : "Try again"}
              </button>
            </>
          )}
        </section>
      )}

      {/* ---------- Sync now (from the home-screen app) ---------- */}
      {standalone && lastSync !== null && (
        <section className="card sync-now" aria-labelledby="sn">
          <h2 id="sn">Sync now</h2>
          {lastSync !== undefined && <SyncStatus lastSync={lastSync} showButton={false} />}
          <ol className="howto">
            <li>
              Open Instagram in your browser:
              <a className="btn btn-primary" href={instagramInBrowserUrl(device)} target="_blank" rel="noopener noreferrer">
                <Icon name="external" />Open instagram.com in {device === "iphone" ? "Safari" : device === "android" ? "Chrome" : "your browser"}
              </a>
              <span className="muted small">
                If the Instagram app opens instead, open {device === "iphone" ? "Safari" : "Chrome"} yourself and type <b>instagram.com</b>.{" "}
                <button type="button" className="link-btn inline" onClick={() => copy("instagram.com", "ig2")}>{copied === "ig2" ? "Copied" : "Copy it"}</button>
              </span>
            </li>
            <li>{device === "android" ? <>Tap the address bar, type <b>Pockt sync</b>, and tap the bookmark.</> : <>Open your bookmarks and tap <b>Pockt sync</b>.</>}</li>
            <li>Tap <b>Get new saves</b>, then <b>Send to Pockt</b>.</li>
            <li>Come back to this app. New posts show up here on their own.</li>
          </ol>
        </section>
      )}

      {/* ---------- Step 1: shortcut ---------- */}
      {standalone && lastSync !== null ? (
        <details className="card">
          <summary><h2>First time? Set up the sync shortcut</h2></summary>
                <div className="segmented" role="tablist" aria-label="Your device">
          {([["iphone", "iPhone / iPad"], ["android", "Android"], ["computer", "Computer"]] as [Device, string][]).map(([d, label]) => (
            <button key={d} type="button" role="tab" id={`tab-${d}`} aria-selected={device === d} aria-controls="device-panel"
              className={device === d ? "on" : ""} onClick={() => setDevice(d)}>{label}</button>
          ))}
        </div>
        <div id="device-panel" role="tabpanel" aria-labelledby={`tab-${device}`}>
          {device === "computer" ? (
            <ol className="howto">
              <li>Show your bookmarks bar (Ctrl/⌘ + Shift + B).</li>
              <li>Drag this button onto the bookmarks bar:
                <div className="drag-wrap">
                  {/* React blocks javascript: links, so the href is set directly on the element. */}
                  <a className="btn btn-primary bookmarklet" ref={(el) => { el?.setAttribute("href", bookmarklet); }} onClick={(e) => { e.preventDefault(); alert("Drag this button to your bookmarks bar instead of clicking it."); }}>Pockt sync</a>
                </div>
              </li>
            </ol>
          ) : (
            <ol className="howto">
              <li>
                Copy the shortcut:
                <button type="button" className="btn btn-primary" onClick={() => copy(bookmarklet, "shortcut")}>
                  <Icon name={copied === "shortcut" ? "check" : "copy"} />{copied === "shortcut" ? "Copied" : "Copy shortcut"}
                </button>
              </li>
              {device === "iphone" ? (
                <>
                  <li>In Safari, tap <b>Share</b> → <b>Add Bookmark</b>. Name it <b>Pockt sync</b> and tap Save.</li>
                  <li>Tap the <b>Bookmarks</b> button → <b>Edit</b> → tap <b>Pockt sync</b>.</li>
                  <li>Clear the address field, paste the shortcut, and tap Done.</li>
                </>
              ) : (
                <>
                  <li>In Chrome, tap <b>⋮</b> → the <b>☆ star</b> to bookmark this page.</li>
                  <li>Tap <b>Edit</b> on the message that appears (or open ⋮ → Bookmarks and edit it).</li>
                  <li>Name it <b>Pockt sync</b>, replace the URL with the shortcut you copied, and save.</li>
                </>
              )}
            </ol>
          )}
        </div>
        </details>
      ) : (
        <section className="card" aria-labelledby="s1">
        <h2 id="s1"><span className="step-num">1</span>Add the sync shortcut <span className="muted small">(one time)</span></h2>
        <div className="segmented" role="tablist" aria-label="Your device">
          {([["iphone", "iPhone / iPad"], ["android", "Android"], ["computer", "Computer"]] as [Device, string][]).map(([d, label]) => (
            <button key={d} type="button" role="tab" id={`tab-${d}`} aria-selected={device === d} aria-controls="device-panel"
              className={device === d ? "on" : ""} onClick={() => setDevice(d)}>{label}</button>
          ))}
        </div>
        <div id="device-panel" role="tabpanel" aria-labelledby={`tab-${device}`}>
          {device === "computer" ? (
            <ol className="howto">
              <li>Show your bookmarks bar (Ctrl/⌘ + Shift + B).</li>
              <li>Drag this button onto the bookmarks bar:
                <div className="drag-wrap">
                  {/* React blocks javascript: links, so the href is set directly on the element. */}
                  <a className="btn btn-primary bookmarklet" ref={(el) => { el?.setAttribute("href", bookmarklet); }} onClick={(e) => { e.preventDefault(); alert("Drag this button to your bookmarks bar instead of clicking it."); }}>Pockt sync</a>
                </div>
              </li>
            </ol>
          ) : (
            <ol className="howto">
              <li>
                Copy the shortcut:
                <button type="button" className="btn btn-primary" onClick={() => copy(bookmarklet, "shortcut")}>
                  <Icon name={copied === "shortcut" ? "check" : "copy"} />{copied === "shortcut" ? "Copied" : "Copy shortcut"}
                </button>
              </li>
              {device === "iphone" ? (
                <>
                  <li>In Safari, tap <b>Share</b> → <b>Add Bookmark</b>. Name it <b>Pockt sync</b> and tap Save.</li>
                  <li>Tap the <b>Bookmarks</b> button → <b>Edit</b> → tap <b>Pockt sync</b>.</li>
                  <li>Clear the address field, paste the shortcut, and tap Done.</li>
                </>
              ) : (
                <>
                  <li>In Chrome, tap <b>⋮</b> → the <b>☆ star</b> to bookmark this page.</li>
                  <li>Tap <b>Edit</b> on the message that appears (or open ⋮ → Bookmarks and edit it).</li>
                  <li>Name it <b>Pockt sync</b>, replace the URL with the shortcut you copied, and save.</li>
                </>
              )}
            </ol>
          )}
        </div>
        </section>
      )}

      {/* ---------- Step 2: run it ---------- */}
      {!(standalone && lastSync !== null) && (
      <section className="card" aria-labelledby="s2">
        <h2 id="s2"><span className="step-num">2</span>Run it on Instagram</h2>
        <ol className="howto">
          <li>
            In this browser, go to <b>instagram.com</b> and log in. Type it in the address bar, so it doesn't open the Instagram app.
            <button type="button" className="btn" onClick={() => copy("instagram.com", "ig")}>
              <Icon name={copied === "ig" ? "check" : "copy"} />{copied === "ig" ? "Copied" : "Copy “instagram.com”"}
            </button>
          </li>
          {device === "iphone" && <li>Tap the <b>Bookmarks</b> button and tap <b>Pockt sync</b>.</li>}
          {device === "android" && <li>Tap the address bar, type <b>Pockt sync</b>, and tap the bookmark that appears in the suggestions.</li>}
          {device === "computer" && <li>Click <b>Pockt sync</b> on your bookmarks bar.</li>}
          <li>Tap <b>Get new saves</b>, wait for it to finish, then tap <b>Send to Pockt</b>. This app opens and adds them.</li>
        </ol>
        <p className="muted small">Your Instagram password never leaves Instagram. The shortcut reads your Saved list slowly, like you scrolling it yourself.</p>
      </section>
      )}

      {/* ---------- Manual import ---------- */}
      <section className="card" aria-labelledby="s3">
        <h2 id="s3">Didn't arrive automatically?</h2>
        <div className="btn-row">
          <button type="button" className="btn" onClick={pasteFromClipboard}><Icon name="paste" />Paste sync data</button>
          <button type="button" className="btn" onClick={() => fileRef.current?.click()}><Icon name="upload" />Upload sync file</button>
        </div>
        <input ref={fileRef} type="file" accept=".json,application/json" hidden onChange={(e) => fromFile(e.target.files?.[0])} />
        {showManual && (
          <form onSubmit={(e) => { e.preventDefault(); try { importPayload(parseImportText(manual)); } catch (err) { setPhase({ kind: "error", message: (err as Error).message }); } }}>
            <label htmlFor="manual">Your browser didn't let us read the clipboard. Long-press below, tap Paste, then Import.</label>
            <textarea id="manual" rows={3} value={manual} onChange={(e) => setManual(e.target.value)} />
            <button className="btn btn-primary" type="submit" disabled={!manual.trim()}>Import</button>
          </form>
        )}
      </section>

      {/* ---------- Export fallback ---------- */}
      <details className="card">
        <summary><h2>Or upload your Instagram data export</h2></summary>
        <p>Slower and less detailed, but it works without the shortcut. It also fills in the exact date you saved each post.</p>
        <ol className="howto">
          <li>In Instagram: <b>Settings → Accounts Center → Your information and permissions → Download your information</b>.</li>
          <li>Choose <b>Some of your information → Saved</b>, format <b>JSON</b>, and request it. Instagram emails you when it's ready.</li>
          <li>Upload the ZIP file (or the <code>saved_posts.json</code> file inside it) here.</li>
        </ol>
        <button type="button" className="btn" onClick={() => exportRef.current?.click()}><Icon name="upload" />Upload export</button>
        <input ref={exportRef} type="file" accept=".zip,.json,application/zip,application/json" hidden onChange={(e) => fromFile(e.target.files?.[0])} />
        <p className="muted small">Posts from the export are sorted using only the creator and the link, until the next shortcut sync fills in their images and videos.</p>
      </details>
    </>
  );
}

function Progress({ value, max, label }: { value: number; max: number; label: string }) {
  return (
    <div className="progress-wrap">
      <div className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={max} aria-valuenow={value} aria-label="Import progress">
        <div style={{ width: `${max ? (value / max) * 100 : 0}%` }} />
      </div>
      <span className="muted small">{label}</span>
    </div>
  );
}

function formatDuration(sec: number): string {
  if (sec < 60) return "under a minute";
  const min = Math.round(sec / 60);
  if (min < 60) return `about ${min} min`;
  const h = Math.floor(min / 60), m = min % 60;
  return m ? `about ${h} h ${m} min` : `about ${h} h`;
}
