import { useUploads } from "../lib/uploads";
import { useState } from "react";
import { isStandalone, platform, promptInstall, useCanPromptInstall } from "../lib/pwa";
import { Icon } from "./Icon";

const DISMISS_KEY = "pockt:install-dismissed";

/** "Add Pockt to your home screen": one tap where the browser allows it, clear steps elsewhere. */
export function InstallCard({ dismissable = true }: { dismissable?: boolean }) {
  const canPrompt = useCanPromptInstall();
  const [hidden, setHidden] = useState(() => {
    try { return dismissable && localStorage.getItem(DISMISS_KEY) === "1"; } catch { return false; }
  });
  const [done, setDone] = useState(false);
  if (isStandalone() || hidden) return null;
  const p = platform();
  const inSafari = /Safari/.test(navigator.userAgent) && !/CriOS|FxiOS|EdgiOS/.test(navigator.userAgent);

  return (
    <section className="card install-card" aria-labelledby="install-h">
      <h2 id="install-h"><img src="icon.svg" alt="" width={36} height={36} className="app-icon" />Use Pockt like an app</h2>
      <p>Add it to your home screen: its own icon, full screen, no browser bars.</p>
      {done ? (
        <p className="ok" role="status"><Icon name="check" size={18} /> Added. Open Pockt from your home screen.</p>
      ) : canPrompt ? (
        <button type="button" className="btn btn-primary" onClick={async () => setDone(await promptInstall())}>
          <Icon name="upload" />Install app
        </button>
      ) : p === "iphone" ? (
        <ol className="howto">
          {!inSafari && <li>Open this page in <b>Safari</b>. Other browsers on iPhone may not offer this option.</li>}
          <li>Tap the <b>Share</b> button <span className="share-glyph" aria-hidden="true"><Icon name="upload" size={16} /></span> at the bottom of Safari.</li>
          <li>Scroll down and tap <b>Add to Home Screen</b>, then <b>Add</b>.</li>
        </ol>
      ) : p === "android" ? (
        <ol className="howto">
          <li>Tap <b>⋮</b> at the top right of Chrome.</li>
          <li>Tap <b>Add to Home screen</b> (or <b>Install app</b>), then <b>Install</b>.</li>
        </ol>
      ) : (
        <p className="muted">In Chrome or Edge, click the install icon at the right end of the address bar.</p>
      )}
      {dismissable && !done && (
        <button type="button" className="link-btn" onClick={() => { try { localStorage.setItem(DISMISS_KEY, "1"); } catch { /* ignore */ } setHidden(true); }}>
          Not now
        </button>
      )}
    </section>
  );
}

/** "Last synced 3 days ago" with a Sync now button. Nudges after a week. */
export function SyncStatus({ lastSync, showButton = true }: { lastSync: string | null; showButton?: boolean }) {
  const days = lastSync ? daysSince(lastSync) : null;
  const stale = days === null || days >= 7;
  const when = days === null ? "Not synced yet" : days === 0 ? "Synced today" : days === 1 ? "Synced yesterday" : `Synced ${days} days ago`;
  return (
    <div className={`sync-status${stale ? " stale" : ""}`}>
      <span><Icon name="sync" size={18} /> {when}</span>
      {showButton && <a className="btn btn-small" href="#/sync">Sync now</a>}
    </div>
  );
}

function daysSince(date: string): number {
  const [y, m, d] = date.split("-").map(Number);
  const then = new Date(y, m - 1, d);
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.max(0, Math.round((today.getTime() - then.getTime()) / 86_400_000));
}

/** Small progress strip shown on every page while synced posts are still uploading. */
export function UploadBar() {
  const up = useUploads();
  if (!up.running && !up.error) return null;
  const pct = Math.floor((up.done / Math.max(1, up.total)) * 100);
  return (
    <a className={`upload-bar${up.error ? " paused" : ""}`} href="#/sync" role="status">
      <span className="upload-bar-fill" style={{ width: `${pct}%` }} aria-hidden="true" />
      <span className="upload-bar-text">
        {up.error ? "Upload paused. Tap to continue." : `Adding your saves… ${up.done.toLocaleString()} of ${up.total.toLocaleString()} (${pct}%)`}
      </span>
    </a>
  );
}
