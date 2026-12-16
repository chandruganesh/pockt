// Keeps asking the server to sort pending posts while the app is open.
// (A scheduled job on the server also does this when the app is closed, if set up.)
import { useSyncExternalStore } from "react";
import { api } from "./api";

export type SortState = { running: boolean; remaining: number; sorted: number; waiting: boolean; error: string | null };

let state: SortState = { running: false, remaining: 0, sorted: 0, waiting: false, error: null };
const listeners = new Set<() => void>();
const set = (s: Partial<SortState>) => { state = { ...state, ...s }; listeners.forEach((l) => l()); };

export function useSorting(): SortState {
  return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => state);
}

export async function startSorting() {
  if (state.running) return;
  set({ running: true, sorted: 0, error: null, waiting: false });
  try {
    for (let rounds = 0; rounds < 500; rounds++) {
      const r = await api.sortStep();
      set({ remaining: r.remaining, sorted: state.sorted + r.sorted, waiting: r.rateLimited });
      if (r.remaining === 0) break;
      if (r.rateLimited || r.sorted === 0) await new Promise((res) => setTimeout(res, 60_000)); // free-tier pause
    }
  } catch (e) {
    set({ error: e instanceof Error ? e.message : String(e) });
  } finally {
    set({ running: false, waiting: false });
  }
}
