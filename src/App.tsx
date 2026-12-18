import { useEffect, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { Icon } from "./components/Icon";
import type { KindFilter } from "./components/Kinds";
import { api } from "./lib/api";
import { useRoute } from "./lib/router";
import { startSorting } from "./lib/sorting";
import { setUploadsEnabled } from "./lib/uploads";
import { UploadBar } from "./components/AppBits";
import { LibraryPage, SearchPage, TopicPage } from "./pages/Browse";
import { SortingPage } from "./pages/Sorting";
import { TopicsPage } from "./pages/Topics";
import { Chat } from "./pages/Chat";
import { Home } from "./pages/Home";
import { Settings } from "./pages/Settings";
import { SetNewPassword, SignIn } from "./pages/SignIn";
import { Sync } from "./pages/Sync";

const NAV = [
  { href: "#/", label: "Home", icon: "home", match: (p: string) => p === "/" || p.startsWith("/topic") || p.startsWith("/type") || p === "/library" || p === "/sorting" },
  { href: "#/chat", label: "Ask", icon: "chat", match: (p: string) => p === "/chat" || p.startsWith("/search/") },
  { href: "#/sync", label: "Sync", icon: "sync", match: (p: string) => p === "/sync" || p === "/import" },
  { href: "#/settings", label: "Settings", icon: "settings", match: (p: string) => p === "/settings" },
];

export default function App() {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  // Opened from a password-reset email (…/?reset=1&code=…).
  const [resetting, setResetting] = useState(() => new URLSearchParams(location.search).has("reset"));
  const [resetFailed, setResetFailed] = useState(false);
  const clearUrl = () => history.replaceState(null, "", location.pathname + (location.hash || "#/"));
  // The link didn't sign anyone in (expired, or opened in another browser): say so on the sign-in screen.
  useEffect(() => {
    if (session === null && resetting) { setResetFailed(true); setResetting(false); clearUrl(); }
  }, [session, resetting]);
  const route = useRoute();

  useEffect(() => {
    api.getSession().then(setSession);
    return api.onAuthChange(setSession);
  }, []);

  // Continue any upload that was interrupted (closed tab, locked phone, lost connection).
  useEffect(() => { setUploadsEnabled(!!session); }, [session]);

  // Continue sorting anything left over from last time.
  useEffect(() => {
    if (session && !api.demo) api.stats().then((s) => { if (s.pending > 0) startSorting(); }).catch(() => {});
  }, [session]);

  if (session === undefined) return <p className="loading" role="status">Loading…</p>;
  if (!session) return <SignIn resetLinkFailed={resetFailed} />;
  if (resetting) return <SetNewPassword onDone={() => { setResetting(false); clearUrl(); }} />;

  const p = route.path;
  let page;
  if (p.startsWith("/topic/")) page = <TopicPage path={decodeURIComponent(p.slice(7))} />;
  else if (p.startsWith("/type/")) page = <LibraryPage kind={p.slice(6) as KindFilter} />;
  else if (p === "/library") page = <LibraryPage />;
  else if (p.startsWith("/search/")) page = <SearchPage encoded={p.slice(8)} />;
  else if (p === "/topics") page = <TopicsPage />;
  else if (p === "/sorting") page = <SortingPage />;
  else if (p === "/chat") page = <Chat />;
  else if (p === "/sync") page = <Sync autoReceive={false} />;
  else if (p === "/import") page = <Sync autoReceive />;
  else if (p === "/settings") page = <Settings session={session} />;
  else page = <Home />;

  return (
    <>
      <a href="#main" className="skip" onClick={(e) => { e.preventDefault(); document.getElementById("main")?.focus(); }}>Skip to content</a>
      {api.demo && <p className="demo-banner">Demo mode with sample posts. Connect Supabase to use your own saves.</p>}
      {p !== "/sync" && p !== "/import" && <UploadBar />}
      <main id="main" tabIndex={-1} className="page">{page}</main>
      <nav className="tabbar" aria-label="Main">
        {NAV.map((n) => {
          const active = n.match(p);
          return (
            <a key={n.href} href={n.href} aria-current={active ? "page" : undefined} className={active ? "active" : ""}>
              <Icon name={n.icon} size={24} />
              <span>{n.label}</span>
            </a>
          );
        })}
      </nav>
    </>
  );
}
