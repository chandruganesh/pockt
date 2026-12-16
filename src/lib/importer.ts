import { unzipSync, strFromU8 } from "fflate";
import type { SyncItem, SyncPayload } from "./types";

const LINK_RE = /instagram\.com\/(?:[A-Za-z0-9_.]+\/)?(p|reel|reels|tv)\/([A-Za-z0-9_-]{5,64})/;

export class ImportError extends Error {}

/** Accepts the sync shortcut's data (pasted text or file) or Instagram's official export (JSON or ZIP). */
export async function readImportFile(file: File): Promise<SyncPayload> {
  const buf = new Uint8Array(await file.arrayBuffer());
  if (file.name.toLowerCase().endsWith(".zip") || (buf[0] === 0x50 && buf[1] === 0x4b)) {
    let files: Record<string, Uint8Array>;
    try {
      files = unzipSync(buf, { filter: (f) => /saved_posts.*\.json$/i.test(f.name) || /saved_collections.*\.json$/i.test(f.name) });
    } catch {
      throw new ImportError("That ZIP file couldn't be opened.");
    }
    const names = Object.keys(files);
    if (!names.length) {
      throw new ImportError("No saved posts found in that ZIP. When downloading from Instagram, choose “Saved” and the JSON format.");
    }
    const items = names.flatMap((n) => itemsFromExport(JSON.parse(strFromU8(files[n]))));
    return fromExport(items);
  }
  return parseImportText(strFromU8(buf));
}

export function parseImportText(text: string): SyncPayload {
  let data: unknown;
  try {
    data = JSON.parse(text.trim());
  } catch {
    throw new ImportError("That doesn't look like sync data. Run the sync shortcut on instagram.com, then try again.");
  }
  if (data && typeof data === "object" && (data as SyncPayload).app === "savestash") return data as SyncPayload;
  const items = itemsFromExport(data);
  if (!items.length) throw new ImportError("No saved posts found in that file.");
  return fromExport(items);
}

function fromExport(items: SyncItem[]): SyncPayload {
  // Same post on the same date = duplicate.
  const seen = new Set<string>();
  const unique = items.filter((i) => {
    const key = `${i.c}|${i.saved ? new Date(i.saved * 1000).toISOString().slice(0, 10) : ""}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return { app: "savestash", v: 1, at: new Date().toISOString(), full: false, first: false, items: unique, resaved: [], removed: [] };
}

/** Walks Instagram's export JSON and pulls out every saved post link, its creator and when it was saved. */
function itemsFromExport(data: unknown): SyncItem[] {
  const out: SyncItem[] = [];
  const walk = (node: unknown, username: string | null) => {
    if (Array.isArray(node)) { node.forEach((n) => walk(n, username)); return; }
    if (!node || typeof node !== "object") return;
    const obj = node as Record<string, unknown>;
    const name = typeof obj.title === "string" && obj.title ? obj.title : username;
    if (typeof obj.href === "string") {
      const m = obj.href.match(LINK_RE);
      if (m) {
        out.push({
          c: m[2],
          k: m[1].startsWith("reel") ? "reel" : "post",
          u: name,
          saved: typeof obj.timestamp === "number" ? obj.timestamp : null,
        });
      }
    }
    for (const v of Object.values(obj)) if (v && typeof v === "object") walk(v, name);
  };
  walk(data, null);
  return out;
}
