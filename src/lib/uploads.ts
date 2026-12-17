// Sends synced posts to the cloud in batches, in the background.
// The waiting posts are kept on this device (IndexedDB), so if the tab is closed or the phone
// locks, the upload carries on where it stopped the next time Pockt is open.
import { useSyncExternalStore } from "react";
import { api } from "./api";
import { startSorting } from "./sorting";
import type { ImportResult, SyncPayload } from "./types";

const DB = "pockt-uploads";
const STORE = "jobs";
const BATCH = 100;      // posts per request (the server takes up to 100)
const PARALLEL = 3;     // requests at the same time

type Job = {
  id: string;
  payload: SyncPayload;
  doneBatches: number[];
  result: ImportResult;
  createdAt: number;
};

export type UploadState = {
  running: boolean;
  done: number;          // posts sent so far (all waiting jobs)
  total: number;
  startedAt: number | null;
  sentThisRun: number;   // for the time estimate
  error: string | null;
  finished: { result: ImportResult; first: boolean } | null;
};

let state: UploadState = { running: false, done: 0, total: 0, startedAt: null, sentThisRun: 0, error: null, finished: null };
const listeners = new Set<() => void>();
const set = (s: Partial<UploadState>) => { state = { ...state, ...s }; listeners.forEach((l) => l()); };

export function useUploads(): UploadState {
  return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => state);
}

/** Seconds left, from the speed so far; null until there's enough to tell. */
export function secondsLeft(s: UploadState): number | null {
  if (!s.startedAt || s.sentThisRun < BATCH) return null;
  const perSec = s.sentThisRun / ((Date.now() - s.startedAt) / 1000);
  return perSec > 0 ? Math.round((s.total - s.done) / perSec) : null;
}

// ---------- storage ----------
function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: "id" });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const r = fn(t.objectStore(STORE));
    t.oncomplete = () => { db.close(); resolve(r.result); };
    t.onerror = () => { db.close(); reject(t.error); };
  });
}
const allJobs = () => tx<Job[]>("readonly", (s) => s.getAll() as IDBRequest<Job[]>);
const putJob = (j: Job) => tx("readwrite", (s) => s.put(j));
const deleteJob = (id: string) => tx("readwrite", (s) => s.delete(id));

// ---------- keep the screen on while uploading (where the browser allows it) ----------
type WakeLock = { release(): Promise<void> };
let wake: WakeLock | null = null;
async function keepAwake(on: boolean) {
  const nav = navigator as Navigator & { wakeLock?: { request(type: "screen"): Promise<WakeLock> } };
  try {
    if (on && !wake && nav.wakeLock && document.visibilityState === "visible") wake = await nav.wakeLock.request("screen");
    if (!on && wake) { await wake.release(); wake = null; }
  } catch { /* not allowed right now: fine */ }
}
// Only resume while someone is signed in (App turns this on).
let enabled = false;
export function setUploadsEnabled(on: boolean) { enabled = on; if (on) resumeUploads(); }
window.addEventListener("online", () => { if (enabled) resumeUploads(); });
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") {
    wake = null; // the browser drops the lock when hidden
    if (state.running) keepAwake(true);
    else if (enabled) resumeUploads();
  }
});

// ---------- the work ----------
/** Adds a sync (or an export file) to the queue and starts sending it. */
export async function enqueue(payload: SyncPayload) {
  const job: Job = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    payload,
    doneBatches: [],
    result: { added: 0, upgraded: 0, resaved: 0, removed: 0 },
    createdAt: Date.now(),
  };
  await putJob(job);
  set({ finished: null, error: null });
  await resumeUploads();
}

let runner: Promise<void> | null = null;

/** Continues any unfinished upload. Safe to call any time. */
export function resumeUploads(): Promise<void> {
  if (!runner) runner = run().finally(() => { runner = null; });
  return runner;
}

async function run() {
  let jobs: Job[];
  try { jobs = (await allJobs()).sort((a, b) => a.createdAt - b.createdAt); } catch { return; }
  if (!jobs.length) return;
  const count = (j: Job) => batchesOf(j).length;
  const doneOf = (j: Job) => j.doneBatches.reduce((n, b) => n + batchSize(j, b), 0);
  set({
    running: true, error: null, startedAt: Date.now(), sentThisRun: 0,
    total: jobs.reduce((n, j) => n + Math.max(1, j.payload.items.length), 0),
    done: jobs.reduce((n, j) => n + doneOf(j), 0),
  });
  keepAwake(true);
  let added = 0;
  try {
    for (const job of jobs) {
      const todo = batchesOf(job).filter((b) => !job.doneBatches.includes(b));
      let next = 0;
      let failure: Error | null = null;
      await Promise.all(Array.from({ length: Math.min(PARALLEL, todo.length) }, async () => {
        while (next < todo.length && !failure) {
          const b = todo[next++];
          try {
            const r = await sendBatch(job, b);
            job.doneBatches.push(b);
            job.result.added += r.added; job.result.upgraded += r.upgraded;
            job.result.resaved += r.resaved; job.result.removed += r.removed;
            added += r.added + r.upgraded;
            await putJob(job);
            const n = batchSize(job, b);
            set({ done: state.done + n, sentThisRun: state.sentThisRun + n });
            if (added >= 300 || state.done >= state.total) startSorting(); // posts show up while the rest uploads
          } catch (e) {
            failure = e instanceof Error ? e : new Error(String(e));
          }
        }
      }));
      if (failure) throw failure;
      await deleteJob(job.id);
      set({ finished: { result: job.result, first: job.payload.first } });
    }
    startSorting();
  } catch (e) {
    set({ error: friendly(e) });
  } finally {
    set({ running: false });
    keepAwake(false);
  }
}

function batchesOf(j: Job): number[] {
  return Array.from({ length: Math.max(1, Math.ceil(j.payload.items.length / BATCH)) }, (_, i) => i);
}
function batchSize(j: Job, b: number): number {
  return Math.max(1, Math.min(BATCH, j.payload.items.length - b * BATCH));
}

async function sendBatch(job: Job, b: number): Promise<ImportResult> {
  const p = job.payload;
  const part: SyncPayload = {
    ...p,
    items: p.items.slice(b * BATCH, (b + 1) * BATCH).map((it, i) => ({ ...it, o: b * BATCH + i })),
    resaved: b === 0 ? p.resaved : [],
    removed: b === 0 ? p.removed : [],
  };
  // A few retries for a weak connection; a sign-in problem stops straight away.
  for (let attempt = 0; ; attempt++) {
    try {
      return await api.importPayload(part, () => {});
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (/sign in/i.test(msg) || attempt >= 3) throw e;
      await new Promise((r) => setTimeout(r, 2000 * 2 ** attempt));
    }
  }
}

function friendly(e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e);
  if (/sign in/i.test(msg)) return "Please sign in again, then open this page. The upload continues from where it stopped.";
  if (/fetch|network|load failed/i.test(msg)) return "The connection dropped. The upload continues from where it stopped when you're back online.";
  return `Upload paused: ${msg}. It continues from where it stopped next time you open Pockt.`;
}

/** For tests and the "start over" button. */
export async function pendingCount(): Promise<number> {
  try { return (await allJobs()).reduce((n, j) => n + j.payload.items.length, 0); } catch { return 0; }
}
