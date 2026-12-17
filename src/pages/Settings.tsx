import type { Session } from "@supabase/supabase-js";
import { InstallCard } from "../components/AppBits";
import { ThemePicker } from "../components/ThemePicker";
import { api } from "../lib/api";
import { isStandalone } from "../lib/pwa";

export function Settings({ session }: { session: Session | null }) {
  return (
    <>
      <header className="page-head"><h1>Settings</h1></header>

      <section className="card" aria-labelledby="look-h">
        <h2 id="look-h">Appearance</h2>
        <p className="muted">Make it yours. Pick a theme or your own colours; everything else adapts.</p>
        <ThemePicker />
      </section>

      <section className="card" aria-labelledby="acc-h">
        <h2 id="acc-h">Account</h2>
        <p>{api.demo ? "Demo mode: sample data, nothing is saved." : `Signed in as ${session?.user.email ?? ""}`}</p>
        {!api.demo && <button type="button" className="btn" onClick={() => api.signOut()}>Sign out</button>}
      </section>

      {isStandalone()
        ? <section className="card"><h2>Home-screen app</h2><p className="ok">You're using SaveStash as an app.</p></section>
        : <InstallCard dismissable={false} />}

      <section className="card" aria-labelledby="know-h">
        <h2 id="know-h">Good to know</h2>
        <ul className="plain-list">
          <li><b>Instagram's rules:</b> automated access to Instagram goes against its terms, even for your own data. The shortcut reads slowly and only your own Saved list, but a small risk of warnings or temporary limits remains.</li>
          <li><b>Your login stays with Instagram.</b> SaveStash never sees your Instagram password.</li>
          <li><b>What's sent for sorting:</b> post links, captions and temporary copies of images and videos go to our server and Google's Gemini AI (free tier), which may use them to improve Google's products. Full images and videos are deleted after sorting; only a small thumbnail is kept.</li>
          <li><b>Private accounts:</b> posts from private accounts sync only while you still follow them.</li>
          <li><b>If sync stops working,</b> Instagram may have changed its site. Use the export upload until the shortcut is updated.</li>
          <li><b>Space on your phone:</b> almost none. Everything lives in the cloud; thumbnails load only when shown.</li>
        </ul>
      </section>
    </>
  );
}
