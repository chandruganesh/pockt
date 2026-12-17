// Home-screen app helpers: install prompt, "am I installed?", platform, and the offline cache.
import { useSyncExternalStore } from "react";

type InstallEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: "accepted" | "dismissed" }> };

let deferred: InstallEvent | null = null;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); deferred = e as InstallEvent; notify(); });
window.addEventListener("appinstalled", () => { deferred = null; notify(); });

export const isStandalone = (): boolean =>
  window.matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;

export type Platform = "iphone" | "android" | "computer";
export function platform(): Platform {
  const ua = navigator.userAgent;
  if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return "iphone";
  if (/Android/.test(ua)) return "android";
  return "computer";
}

/** True when the browser offers its own one-tap install (Chrome, Edge, Samsung Internet). */
export function useCanPromptInstall(): boolean {
  return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => !!deferred);
}

export async function promptInstall(): Promise<boolean> {
  if (!deferred) return false;
  await deferred.prompt();
  const { outcome } = await deferred.userChoice;
  deferred = null; notify();
  return outcome === "accepted";
}

/** Opens instagram.com in the phone's browser (not the Instagram app), as far as the platform allows. */
export function instagramInBrowserUrl(p: Platform): string {
  if (p === "android") return "intent://www.instagram.com/#Intent;scheme=https;package=com.android.chrome;S.browser_fallback_url=https%3A%2F%2Fwww.instagram.com%2F;end";
  if (p === "iphone") return "x-safari-https://www.instagram.com/"; // opens Safari on recent iOS versions
  return "https://www.instagram.com/";
}

export function registerServiceWorker() {
  if (!("serviceWorker" in navigator) || import.meta.env.DEV) return;
  window.addEventListener("load", () => { navigator.serviceWorker.register("sw.js").catch(() => {}); });
}

/** Small local copy of what the home screen shows, so it appears instantly and offline. */
export function readCache<T>(key: string): T | null {
  try { return JSON.parse(localStorage.getItem(`pockt:cache:${key}`) ?? "null"); } catch { return null; }
}
export function writeCache(key: string, value: unknown) {
  try { localStorage.setItem(`pockt:cache:${key}`, JSON.stringify(value)); } catch { /* storage full or blocked */ }
}

/** Re-runs a refresh when the user comes back to the app (e.g. after syncing in the browser). */
export function onReturnToApp(cb: () => void): () => void {
  const on = () => { if (document.visibilityState === "visible") cb(); };
  document.addEventListener("visibilitychange", on);
  window.addEventListener("focus", on);
  return () => { document.removeEventListener("visibilitychange", on); window.removeEventListener("focus", on); };
}

/** Where the app lives, without a trailing slash: "https://name.github.io/pockt" or "https://pockt.app". */
export function appBaseUrl(): string {
  return (window.location.origin + window.location.pathname).replace(/\/(index\.html)?$/, "");
}
