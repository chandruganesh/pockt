// Pockt sync shortcut (bookmarklet).
// Runs on instagram.com while you are logged in, reads your Saved section with your own
// session, and hands only what's new to the Pockt web app.
//
// - Progress is saved as it reads (IndexedDB on instagram.com), so a refresh or a "slow down"
//   from Instagram continues where it stopped instead of starting over.
// - "Send what I have so far" hands over what's been read, then reading can continue.
//
// It relies on Instagram's private web API, which can change without notice.
// __APP_URL__ is replaced with the web app's address when the shortcut is generated.
(function () {
  var APP_URL = "__APP_URL__"; // where the app lives, e.g. https://name.github.io/pockt
  var APP_ORIGIN = APP_URL.replace(/^(https?:\/\/[^\/]+).*$/, "$1");
  var STORE = "pockt:v1";        // small state in localStorage: known order, last sync time, account
  var IDB = "pockt-sync";        // bigger state in IndexedDB: the run in progress and the outbox
  var PAGE_DELAY_MS = 1500;      // go slowly: one page of saves every 1.5 s
  var STOP_AFTER_KNOWN = 10;     // stop once 10 known posts in a row are in their old order
  var SLOW_WAITS = [5, 10, 15, 20]; // minutes to wait when Instagram says "slow down"
  var COPY_LIMIT = 800000;       // only copy small syncs to the clipboard (big ones can freeze the page)

  if (!/(^|\.)instagram\.com$/.test(location.hostname)) {
    if (confirm("Open instagram.com first, log in, then tap this shortcut again.\n\nGo to Instagram now?")) {
      location.href = "https://www.instagram.com/";
    }
    return;
  }
  if (document.getElementById("pockt-sync-host")) return;

  // ---------- panel (in a shadow root, so Instagram's styles can't change it) ----------
  var host = document.createElement("div");
  host.id = "pockt-sync-host";
  host.style.cssText = "position:fixed;inset:auto 0 0 0;z-index:2147483647;";
  var root = host.attachShadow({ mode: "open" });
  root.innerHTML =
    "<style>" +
    ":host{all:initial}" +
    ".panel{box-sizing:border-box;margin:0 12px 12px;max-width:460px;margin-left:auto;margin-right:auto;" +
    "background:#0d1017;color:#f5f7fb;border:1px solid rgba(255,255,255,.12);border-radius:22px;padding:20px;" +
    "font:16px/1.5 -apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,system-ui,sans-serif;" +
    "box-shadow:0 18px 50px rgba(0,0,0,.55),0 0 40px rgba(124,92,255,.25)}" +
    ".head{display:flex;align-items:center;gap:12px;margin:0 0 10px}" +
    ".orb{width:30px;height:30px;border-radius:50%;flex:none;background:radial-gradient(circle at 30% 30%,#b7fff0,#3ee6c1 35%,#7c5cff 80%);box-shadow:0 0 18px rgba(62,230,193,.55)}" +
    "h2{margin:0;font-size:20px;font-weight:800;letter-spacing:-.01em;color:#fff}" +
    "h2 b{background:linear-gradient(90deg,#3ee6c1,#7c5cff);-webkit-background-clip:text;background-clip:text;color:transparent}" +
    ".status{margin:0 0 12px;color:#f5f7fb;font-weight:500}" +
    ".bar{position:relative;height:12px;background:rgba(255,255,255,.1);border-radius:99px;overflow:hidden;margin:0 0 8px}" +
    ".fill{height:100%;width:0;border-radius:99px;background:linear-gradient(90deg,#3ee6c1,#7c5cff,#ff6ad5,#3ee6c1);background-size:300% 100%;" +
    "animation:flow 3s linear infinite;transition:width .4s ease}" +
    ".bar.unknown .fill{width:35%!important;animation:flow 3s linear infinite,slide 1.6s ease-in-out infinite}" +
    "@keyframes flow{from{background-position:0 0}to{background-position:300% 0}}" +
    "@keyframes slide{0%{transform:translateX(-100%)}100%{transform:translateX(300%)}}" +
    ".stats{display:flex;flex-wrap:wrap;gap:6px 14px;margin:0 0 14px;font-size:14px;color:#c9d2e3;font-variant-numeric:tabular-nums}" +
    ".stats b{color:#fff}" +
    ".actions{display:flex;flex-direction:column;gap:10px}" +
    "button{min-height:50px;border-radius:14px;font:700 16px -apple-system,system-ui,sans-serif;cursor:pointer;padding:0 16px}" +
    "button.primary{border:0;color:#06110d;background:linear-gradient(135deg,#3ee6c1,#7c5cff);box-shadow:0 6px 22px rgba(124,92,255,.35)}" +
    "button.secondary{background:rgba(255,255,255,.06);color:#fff;border:1.5px solid rgba(255,255,255,.22)}" +
    "button:focus-visible{outline:3px solid #fff;outline-offset:2px}" +
    ".note{margin:12px 0 0;font-size:13px;color:#aab4c8}" +
    "@media (prefers-reduced-motion:reduce){.fill,.bar.unknown .fill{animation:none}}" +
    "</style>" +
    '<div class="panel" role="dialog" aria-modal="true" aria-labelledby="pockt-title">' +
    '<div class="head"><span class="orb" aria-hidden="true"></span><h2 id="pockt-title">Pockt <b>sync</b></h2></div>' +
    '<p id="pockt-status" class="status" aria-live="polite"></p>' +
    '<div class="bar" id="pockt-bar" role="progressbar" aria-label="Sync progress" aria-valuemin="0" aria-valuemax="100"><div class="fill"></div></div>' +
    '<div class="stats" id="pockt-stats"></div>' +
    '<div class="actions" id="pockt-actions"></div>' +
    '<p class="note" id="pockt-note"></p>' +
    "</div>";
  document.body.appendChild(host);
  var statusEl = root.getElementById("pockt-status");
  var barEl = root.getElementById("pockt-bar");
  var fillEl = barEl.firstChild;
  var statsEl = root.getElementById("pockt-stats");
  var actionsEl = root.getElementById("pockt-actions");
  var noteEl = root.getElementById("pockt-note");

  function setStatus(text, pct) {
    statusEl.textContent = text;
    if (pct === undefined) return;
    if (pct === null) { barEl.classList.add("unknown"); barEl.removeAttribute("aria-valuenow"); return; }
    barEl.classList.remove("unknown");
    var v = Math.max(2, Math.min(100, pct));
    fillEl.style.width = v + "%";
    barEl.setAttribute("aria-valuenow", String(Math.round(v)));
  }
  function setStats(parts) {
    statsEl.innerHTML = "";
    parts.forEach(function (p) {
      var s = document.createElement("span");
      if (p[1] != null) { var b = document.createElement("b"); b.textContent = p[1]; s.appendChild(b); s.appendChild(document.createTextNode(" " + p[0])); }
      else s.textContent = p[0];
      statsEl.appendChild(s);
    });
  }
  function setNote(text) { noteEl.textContent = text || ""; }
  function button(label, primary, onClick) {
    var b = document.createElement("button");
    b.type = "button";
    b.className = primary ? "primary" : "secondary";
    b.textContent = label;
    b.onclick = onClick;
    actionsEl.appendChild(b);
    return b;
  }
  function clearActions() { actionsEl.innerHTML = ""; }
  function close() { stopRequested = true; host.remove(); }
  var fmt = function (n) { return Number(n).toLocaleString(); };
  function duration(sec) {
    if (sec < 60) return "under a minute";
    var min = Math.round(sec / 60);
    if (min < 60) return "about " + min + " min";
    var h = Math.floor(min / 60), m = min % 60;
    return "about " + h + " h" + (m ? " " + m + " min" : "");
  }

  // ---------- small state: localStorage ----------
  function load() {
    var empty = { order: [], lastSyncAt: null, user: null };
    try {
      var s = JSON.parse(localStorage.getItem(STORE)) || empty;
      delete s.lastPayload; // older versions kept the whole last sync here
      return s;
    } catch (e) { return empty; }
  }
  function save() {
    try { localStorage.setItem(STORE, JSON.stringify({ order: state.order, lastSyncAt: state.lastSyncAt, user: state.user })); }
    catch (e) { /* storage full: next sync re-checks */ }
  }
  var state = load();

  // ---------- bigger state: IndexedDB ----------
  // "meta": the run in progress; "pages": what each page held; "outbox": the last result, until sent.
  function openDb() {
    return new Promise(function (resolve, reject) {
      var req = indexedDB.open(IDB, 1);
      req.onupgradeneeded = function () {
        var db = req.result;
        db.createObjectStore("kv");
        db.createObjectStore("pages");
      };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error); };
    });
  }
  var dbp = openDb();
  function idb(store, mode, fn) {
    return dbp.then(function (db) {
      return new Promise(function (resolve, reject) {
        var t = db.transaction(store, mode);
        var r = fn(t.objectStore(store));
        t.oncomplete = function () { resolve(r && r.result); };
        t.onerror = function () { reject(t.error); };
      });
    });
  }
  var kvGet = function (k) { return idb("kv", "readonly", function (s) { return s.get(k); }); };
  var kvPut = function (k, v) { return idb("kv", "readwrite", function (s) { return s.put(v, k); }); };
  var kvDel = function (k) { return idb("kv", "readwrite", function (s) { return s.delete(k); }); };
  var pagePut = function (i, v) { return idb("pages", "readwrite", function (s) { return s.put(v, i); }); };
  var pagesAll = function () { return idb("pages", "readonly", function (s) { return s.getAll(); }); };
  var pagesClear = function () { return idb("pages", "readwrite", function (s) { return s.clear(); }); };

  // ---------- Instagram data ----------
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  var IG_HEADERS = { "X-IG-App-ID": "936619743392459", "X-Requested-With": "XMLHttpRequest" };

  function pickImage(m, minWidth) {
    var c = (m.image_versions2 && m.image_versions2.candidates) || [];
    if (!c.length) return null;
    var sorted = c.slice().sort(function (a, b) { return a.width - b.width; });
    for (var i = 0; i < sorted.length; i++) if (sorted[i].width >= minWidth) return sorted[i].url;
    return sorted[sorted.length - 1].url;
  }
  // Only what Pockt needs: a small thumbnail (the AI sorts from it), up to 3 carousel slides.
  function toItem(m) {
    var kind = m.media_type === 8 ? "carousel" : m.media_type === 2 ? (m.product_type === "clips" ? "reel" : "video") : "image";
    var cover = kind === "carousel" && m.carousel_media && m.carousel_media[0] ? m.carousel_media[0] : m;
    var item = {
      c: m.code,
      k: kind,
      u: m.user && m.user.username,
      cap: m.caption && m.caption.text ? Array.from(m.caption.text.replace(/\u0000/g, "")).slice(0, 300).join("") : null,
      ts: m.taken_at || null,
      th: pickImage(m, 240) || pickImage(cover, 240),
      img: [],
    };
    if (kind === "carousel") {
      (m.carousel_media || []).slice(1, 4).forEach(function (cm) {
        var u = pickImage(cm, 240);
        if (u) item.img.push(u);
      });
    }
    return item;
  }

  async function getJson(url) {
    var res = await fetch(url, { credentials: "include", headers: IG_HEADERS });
    if (res.status === 401 || res.status === 403) throw new Error("login");
    if (res.status === 429) throw new Error("slow");
    if (!res.ok) throw new Error("http " + res.status);
    return res.json();
  }
  function fetchPage(maxId) {
    return getJson("/api/v1/feed/saved/posts/" + (maxId ? "?max_id=" + encodeURIComponent(maxId) : ""));
  }
  // Best effort: how many saves there are (for a percentage), and whose account this is.
  async function fetchTotal() {
    try {
      var d = await getJson("/api/v1/collections/list/?collection_types=%5B%22ALL_MEDIA_AUTO_COLLECTION%22%5D&include_public_only=0&get_cover_media_lists=false&max_id=");
      var all = (d.items || []).filter(function (c) { return c.collection_type === "ALL_MEDIA_AUTO_COLLECTION"; })[0];
      var n = all && (all.collection_media_count || all.media_count);
      return typeof n === "number" && n > 0 ? n : null;
    } catch (e) { return null; }
  }
  async function fetchUser() {
    try {
      var d = await getJson("/api/v1/accounts/current_user/?edit=true");
      var u = d && d.user;
      return u && u.username ? { username: u.username, pic: u.profile_pic_url || null } : null;
    } catch (e) { return null; }
  }

  // Positions of known posts that are still in their old order (longest increasing run, n log n).
  // Known posts outside it moved up, which means you saved them again.
  function lisMembers(pos) {
    var tails = [], tailIdx = [], prev = new Array(pos.length);
    for (var i = 0; i < pos.length; i++) {
      var lo = 0, hi = tails.length;
      while (lo < hi) { var mid = (lo + hi) >> 1; if (tails[mid] < pos[i]) lo = mid + 1; else hi = mid; }
      prev[i] = lo > 0 ? tailIdx[lo - 1] : -1;
      tails[lo] = pos[i]; tailIdx[lo] = i;
    }
    var keep = {};
    for (var k = tailIdx[tails.length - 1]; k !== undefined && k >= 0; k = prev[k]) keep[k] = true;
    return keep;
  }
  function unique(list) {
    var seen = {};
    return list.filter(function (c) { if (seen[c]) return false; seen[c] = true; return true; });
  }

  // ---------- reading ----------
  var stopRequested = false, sendRequested = false;

  async function startRun(full) {
    await pagesClear();
    var meta = {
      startedAt: new Date().toISOString(),
      prev: state.lastSyncAt || null,
      first: state.order.length === 0,
      full: !!full,
      cursor: null,
      pages: 0,
      read: 0,
      fresh: 0,
      sentPages: 0,       // pages already handed to Pockt with "Send what I have so far"
      total: null,
      done: false,
    };
    await kvPut("meta", meta);
    read(meta);
  }

  async function read(meta) {
    clearActions();
    stopRequested = false; sendRequested = false;
    setNote("Keep this tab open and on screen. If it gets interrupted, tap the shortcut again to continue.");
    button("Send what I have so far", false, function () {
      sendRequested = true;
      setStatus("Finishing this page, then sending…");
    });
    button("Pause", false, function () { stopRequested = true; setStatus("Pausing after this page…"); });

    if (meta.total == null && (meta.first || meta.full)) meta.total = await fetchTotal();
    if (!state.user) { state.user = await fetchUser(); save(); }

    var oldPos = {};
    state.order.forEach(function (code, i) { oldPos[code] = i; });
    var knownSeen = [];
    if (!meta.full && !meta.first) {
      // Restore known posts met so far (to decide when to stop early).
      (await pagesAll()).forEach(function (p) { knownSeen = knownSeen.concat(p.known); });
    }
    var t0 = Date.now(), readAtStart = meta.read;
    var slowTries = 0;

    while (true) {
      if (stopRequested) { await kvPut("meta", meta); return paused(meta); }
      if (sendRequested) { await kvPut("meta", meta); return sendSoFar(meta); }
      showReading(meta, t0, readAtStart);
      var data;
      try {
        data = await fetchPage(meta.cursor);
        slowTries = 0;
      } catch (e) {
        await kvPut("meta", meta);
        if (e.message === "slow" && slowTries < SLOW_WAITS.length) {
          await waitOut(SLOW_WAITS[slowTries++], meta);
          if (stopRequested) return paused(meta);
          continue;
        }
        return failed(e, meta);
      }
      var page = { codes: [], items: [], known: [] };
      (data.items || []).forEach(function (it) {
        var m = it.media;
        if (!m || !m.code) return;
        page.codes.push(m.code);
        if (oldPos[m.code] === undefined) page.items.push(toItem(m));
        else page.known.push({ code: m.code, pos: oldPos[m.code] });
      });
      await pagePut(meta.pages, page);
      meta.pages++;
      meta.read += page.codes.length;
      meta.fresh += page.items.length;
      knownSeen = knownSeen.concat(page.known);
      meta.cursor = data.next_max_id || null;

      var end = !data.more_available || !data.next_max_id;
      if (!end && !meta.full && !meta.first && knownSeen.length >= STOP_AFTER_KNOWN) {
        var tail = knownSeen.slice(-STOP_AFTER_KNOWN);
        if (tail.every(function (x, j) { return j === 0 || tail[j - 1].pos < x.pos; })) { meta.stoppedEarly = true; end = true; }
      }
      if (end) { meta.done = true; await kvPut("meta", meta); return finish(meta); }
      await kvPut("meta", meta);
      await sleep(PAGE_DELAY_MS);
    }
  }

  function showReading(meta, t0, readAtStart) {
    var elapsed = (Date.now() - t0) / 1000;
    var rate = elapsed > 5 ? (meta.read - readAtStart) / elapsed : 0; // posts per second, this session
    var parts = [["read", fmt(meta.read)], ["new", fmt(meta.fresh)]];
    if (meta.total) {
      var pct = Math.min(99, (meta.read / meta.total) * 100);
      setStatus("Reading your saved posts… " + Math.floor(pct) + "%", pct);
      parts[0] = ["of " + fmt(meta.total) + " read", fmt(meta.read)];
      parts.push([rate > 0 ? duration((meta.total - meta.read) / rate) + " left" : "working out time left…", null]);
    } else {
      setStatus(meta.first || meta.full ? "Reading your saved posts…" : "Looking for new saves…", null);
      if (rate > 0) parts.push([fmt(Math.round(rate * 60)) + " a minute", null]);
    }
    setStats(parts);
  }

  async function waitOut(minutes, meta) {
    var until = Date.now() + minutes * 60000;
    while (Date.now() < until && !stopRequested) {
      var s = Math.ceil((until - Date.now()) / 1000);
      setStatus("Instagram asked us to slow down. Continuing by itself in " + Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0") + ". Nothing is lost.");
      setStats([["read so far", fmt(meta.read)]]);
      await sleep(1000);
    }
  }

  function paused(meta) {
    clearActions();
    setStatus("Paused. " + fmt(meta.read) + " posts read so far are kept.");
    setNote("Tap the shortcut again any time to continue from here.");
    button("Continue", true, function () { read(meta); });
    if (meta.fresh > 0) button("Send what I have so far", false, function () { sendSoFar(meta); });
    button("Close", false, close);
  }

  function failed(e, meta) {
    clearActions();
    var msg = e.message === "login"
      ? "Instagram says you're not logged in here. Log in on instagram.com in this browser, then tap the shortcut again. Your progress is kept."
      : e.message === "slow"
        ? "Instagram still wants us to wait. Try again in an hour. Your progress (" + fmt(meta.read) + " read) is kept."
        : "Something went wrong reading your saves (" + e.message + "). Your progress is kept; try again in a while.";
    setStatus(msg);
    setNote("");
    button("Try again", true, function () { read(meta); });
    if (meta.fresh > 0) button("Send what I have so far", false, function () { sendSoFar(meta); });
    button("Close", false, close);
  }

  // Hands over the new posts read since the last hand-off; reading can continue afterwards.
  async function sendSoFar(meta) {
    var pages = await pagesAll();
    var items = [];
    for (var i = meta.sentPages; i < pages.length; i++) items = items.concat(pages[i].items);
    var merged = await withUnsent({ items: items, resaved: [], removed: [], prev: meta.prev, first: meta.first }, {});
    var payload = {
      app: "pockt", v: 1, at: new Date().toISOString(), prev: merged.prev, full: false, first: merged.first,
      items: merged.items, resaved: merged.resaved, removed: merged.removed, user: state.user, partial: true,
    };
    meta.sentPages = pages.length;
    await kvPut("meta", meta);
    await kvPut("outbox", { payload: payload, sent: false });
    clearActions();
    setStatus(fmt(payload.items.length) + " new posts ready. After sending, come back here and tap “Continue reading”.");
    offerHandoff(payload, function () { read(meta); });
  }

  // Folds a result that never reached Pockt into this one, so nothing is lost.
  // (Sending a post twice is harmless: Pockt removes duplicates.)
  async function withUnsent(r, seenSet) {
    var box = null;
    try { box = await kvGet("outbox"); } catch (e) { /* no storage */ }
    if (!box || box.sent) return Object.assign({ carried: 0 }, r);
    var codes = {};
    r.items.forEach(function (it) { codes[it.c] = true; });
    var old = (box.payload.items || []).filter(function (it) { return !codes[it.c]; });
    return {
      items: old.concat(r.items),
      resaved: unique((box.payload.resaved || []).concat(r.resaved)),
      removed: unique((box.payload.removed || []).filter(function (c) { return !seenSet[c]; }).concat(r.removed)),
      prev: box.payload.prev !== undefined ? box.payload.prev : r.prev, // the older window covers both
      first: r.first || !!box.payload.first,
      carried: old.length + (box.payload.resaved || []).length,
    };
  }

  async function finish(meta) {
    setStatus("Done reading. Putting it together…", 100);
    var pages = await pagesAll();
    var seen = [], fresh = [], knownSeen = [];
    pages.forEach(function (p, i) {
      seen = seen.concat(p.codes);
      knownSeen = knownSeen.concat(p.known);
      if (i >= meta.sentPages) fresh = fresh.concat(p.items);
    });

    var keep = lisMembers(knownSeen.map(function (x) { return x.pos; }));
    var resaved = knownSeen.filter(function (_, i) { return !keep[i]; }).map(function (x) { return x.code; });

    var seenSet = {};
    seen.forEach(function (c) { seenSet[c] = true; });
    var removed = [];
    if (!meta.stoppedEarly && !meta.first) removed = state.order.filter(function (c) { return !seenSet[c]; });

    var merged = await withUnsent({ items: fresh, resaved: resaved, removed: removed, prev: meta.prev, first: meta.first }, seenSet);
    fresh = merged.items; resaved = merged.resaved; removed = merged.removed;
    meta.prev = merged.prev; meta.first = merged.first;
    var carried = merged.carried;

    var rest = meta.stoppedEarly ? state.order.filter(function (c) { return !seenSet[c]; }) : [];
    state.order = seen.concat(rest);
    state.lastSyncAt = meta.startedAt;
    save();

    var payload = {
      app: "pockt", v: 1, at: new Date().toISOString(), prev: meta.prev, full: !meta.stoppedEarly, first: meta.first,
      items: fresh, resaved: resaved, removed: removed, user: state.user,
    };
    await kvPut("outbox", { payload: payload, sent: false });
    await kvDel("meta");
    await pagesClear();

    clearActions();
    setStats([]);
    setNote("");
    if (!fresh.length && !resaved.length && !removed.length) {
      await kvPut("outbox", { payload: payload, sent: true });
      setStatus("You're up to date. No new saves since your last sync.", 100);
      button("Close", true, close);
      button("Check everything again", false, function () { startRun(true); });
      return;
    }
    setStatus("Done reading. " + fmt(fresh.length) + " new, " + fmt(resaved.length) + " saved again" +
      (removed.length ? ", " + fmt(removed.length) + " no longer saved" : "") + "." +
      (carried ? " Includes " + fmt(carried) + " from a sync that wasn't sent yet." : "") +
      " Tap below to send them to Pockt.", 100);
    offerHandoff(payload);
  }

  // ---------- hand the results to the web app ----------
  // Synchronous copy, so it still counts as part of the tap (Safari requires this).
  function copyText(text) {
    var ok = false;
    try {
      var ta = document.createElement("textarea");
      ta.value = text; ta.setAttribute("readonly", ""); ta.style.position = "fixed"; ta.style.opacity = "0";
      document.body.appendChild(ta); ta.select(); ta.setSelectionRange(0, text.length);
      ok = document.execCommand("copy");
      ta.remove();
    } catch (e) { /* ignore */ }
    if (!ok && navigator.clipboard) { navigator.clipboard.writeText(text).catch(function () {}); ok = true; }
    return ok;
  }

  async function markSent(payload) {
    var box = await kvGet("outbox");
    if (box && box.payload.at === payload.at) { box.sent = true; await kvPut("outbox", box); }
  }

  function offerHandoff(payload, after) {
    clearActions();
    var json = JSON.stringify(payload);
    var big = json.length > COPY_LIMIT;
    button("Send to Pockt", true, function () {
      var copied = !big && copyText(json);
      // Hand over directly; for small syncs the copied text is the backup.
      var w = window.open(APP_URL + "/#/import?via=message", "_blank");
      var tries = 0;
      var timer = setInterval(function () {
        tries++;
        try { if (w) w.postMessage(payload, APP_ORIGIN); } catch (e) { /* window blocked */ }
        if (tries > 40) clearInterval(timer);
      }, 500);
      window.addEventListener("message", function (ev) {
        if (ev.origin === APP_ORIGIN && ev.data === "pockt:received") {
          clearInterval(timer);
          markSent(payload);
          setStatus("Pockt has them. It's adding them in the background.");
        }
      });
      setStatus(copied
        ? "Opening Pockt. If it asks, tap “Paste sync data” there."
        : "Opening Pockt. If nothing arrives there, come back and tap “Download file instead”.");
    });
    button("Download file instead", false, function () {
      var blob = new Blob([json], { type: "application/json" });
      var a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "pockt-sync-" + payload.at.slice(0, 10) + ".json";
      document.body.appendChild(a); a.click(); a.remove();
      markSent(payload);
      setStatus("Saved as a file. In Pockt, open Sync → “Didn't arrive automatically?” → Choose file.");
    });
    if (after) button("Continue reading", false, after);
    else button("Close", false, close);
  }

  // ---------- start ----------
  (async function start() {
    var meta = null, box = null;
    try { meta = await kvGet("meta"); box = await kvGet("outbox"); } catch (e) { /* no storage: works without resume */ }
    clearActions();
    if (meta && !meta.done) {
      setStatus("You have a sync in progress: " + fmt(meta.read) + " posts read, " + fmt(meta.fresh) + " new.", meta.total ? (meta.read / meta.total) * 100 : 0);
      button("Continue where I left off", true, function () { read(meta); });
      if (meta.fresh > 0) button("Send what I have so far", false, function () { sendSoFar(meta); });
      button("Start over", false, function () { startRun(meta.full); });
    } else if (state.order.length === 0) {
      setStatus("First sync: this reads all your saved posts. It goes slowly to stay gentle on your account, about 1 minute per 500 saves. You can pause and continue any time.", 0);
      button("Start first sync", true, function () { startRun(false); });
    } else {
      setStatus("Ready to fetch what you saved since last time.", 0);
      button("Get new saves", true, function () { startRun(false); });
      button("Check everything again", false, function () { startRun(true); });
    }
    if (box && !box.sent && !(meta && !meta.done)) {
      button("Send last sync again (" + fmt(box.payload.items.length) + " posts)", false, function () {
        setStatus("Resending your last sync.", 100);
        offerHandoff(box.payload);
      });
    }
    button("Cancel", false, close);
  })();
})();
