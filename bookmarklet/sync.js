// Pockt sync shortcut (bookmarklet).
// Runs on instagram.com while you are logged in, reads your Saved section with your own
// session, and hands only what's new to the Pockt web app.
//
// It relies on Instagram's private web API, which can change without notice.
// __APP_URL__ is replaced with the web app's address when the shortcut is generated.
(function () {
  var APP_URL = "__APP_URL__"; // where the app lives, e.g. https://name.github.io/pockt
  var APP_ORIGIN = APP_URL.replace(/^(https?:\/\/[^\/]+).*$/, "$1");
  var STORE = "pockt:v1";
  var PAGE_DELAY_MS = 1500; // go slowly: one page of saves every 1.5 s
  var STOP_AFTER_KNOWN = 10; // stop once 10 known posts in a row are in their old order

  if (!/(^|\.)instagram\.com$/.test(location.hostname)) {
    if (confirm("Open instagram.com first, log in, then tap this shortcut again.\n\nGo to Instagram now?")) {
      location.href = "https://www.instagram.com/";
    }
    return;
  }
  if (document.getElementById("pockt-panel")) return;

  // ---------- small UI panel ----------
  var panel = document.createElement("div");
  panel.id = "pockt-panel";
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-modal", "true");
  panel.setAttribute("aria-labelledby", "pockt-title");
  panel.style.cssText =
    "position:fixed;inset:auto 12px 12px 12px;z-index:2147483647;max-width:440px;margin:0 auto;" +
    "background:#fff;color:#1b1b1f;border-radius:18px;padding:20px;font:16px/1.45 -apple-system,system-ui,sans-serif;" +
    "box-shadow:0 12px 40px rgba(0,0,0,.35)";
  panel.innerHTML =
    '<h2 id="pockt-title" style="margin:0 0 6px;font-size:19px">Pockt sync</h2>' +
    '<p id="pockt-status" aria-live="polite" style="margin:0 0 14px"></p>' +
    '<div id="pockt-progress" style="height:8px;background:#eee;border-radius:99px;overflow:hidden;margin:0 0 16px">' +
    '<div style="height:100%;width:0;background:#2f5d50;transition:width .3s"></div></div>' +
    '<div id="pockt-actions" style="display:flex;flex-direction:column;gap:10px"></div>';
  document.body.appendChild(panel);
  var statusEl = panel.querySelector("#pockt-status");
  var barEl = panel.querySelector("#pockt-progress div");
  var actionsEl = panel.querySelector("#pockt-actions");

  function setStatus(text, pct) {
    statusEl.textContent = text;
    if (pct != null) barEl.style.width = Math.max(4, Math.min(100, pct)) + "%";
  }
  function button(label, primary, onClick) {
    var b = document.createElement("button");
    b.type = "button";
    b.textContent = label;
    b.style.cssText =
      "min-height:48px;border-radius:12px;font:600 16px system-ui,sans-serif;cursor:pointer;" +
      (primary ? "background:#2f5d50;color:#fff;border:0" : "background:#fff;color:#1b1b1f;border:1.5px solid #c9c9cf");
    b.onclick = onClick;
    actionsEl.appendChild(b);
    return b;
  }
  function clearActions() { actionsEl.innerHTML = ""; }
  function close() { panel.remove(); }

  // ---------- saved state kept on instagram.com in this browser ----------
  function load() {
    try { return JSON.parse(localStorage.getItem(STORE)) || { order: [], lastPayload: null, lastSyncAt: null }; }
    catch (e) { return { order: [], lastPayload: null, lastSyncAt: null }; }
  }
  function save(state) {
    try { localStorage.setItem(STORE, JSON.stringify(state)); } catch (e) { /* storage full: next sync re-checks */ }
  }
  var state = load();

  // ---------- Instagram data ----------
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  function pickImage(m, maxWidth) {
    var c = (m.image_versions2 && m.image_versions2.candidates) || [];
    if (!c.length) return null;
    var sorted = c.slice().sort(function (a, b) { return a.width - b.width; });
    for (var i = 0; i < sorted.length; i++) if (sorted[i].width >= maxWidth) return sorted[i].url;
    return sorted[sorted.length - 1].url;
  }
  function pickVideo(m) {
    var v = m.video_versions || [];
    if (!v.length) return null;
    // smallest file is enough for the AI to understand the video
    return v.slice().sort(function (a, b) { return (a.width || 0) - (b.width || 0); })[0].url;
  }
  function toItem(m) {
    var kind = m.media_type === 8 ? "carousel" : m.media_type === 2 ? (m.product_type === "clips" ? "reel" : "video") : "image";
    var item = {
      c: m.code,
      k: kind,
      u: m.user && m.user.username,
      cap: m.caption && m.caption.text ? m.caption.text.slice(0, 600) : null,
      ts: m.taken_at || null,
      th: pickImage(m, 320),
      img: [],
      v: null,
    };
    if (kind === "carousel") {
      (m.carousel_media || []).slice(0, 4).forEach(function (cm) {
        var u = pickImage(cm, 640);
        if (u) item.img.push(u);
        if (!item.v && cm.media_type === 2) item.v = pickVideo(cm);
      });
    } else if (kind === "image") {
      var u = pickImage(m, 640);
      if (u) item.img.push(u);
    } else {
      item.v = pickVideo(m);
    }
    return item;
  }

  async function fetchPage(maxId) {
    var url = "/api/v1/feed/saved/posts/" + (maxId ? "?max_id=" + encodeURIComponent(maxId) : "");
    var res = await fetch(url, {
      credentials: "include",
      headers: { "X-IG-App-ID": "936619743392459", "X-Requested-With": "XMLHttpRequest" },
    });
    if (res.status === 401 || res.status === 403) throw new Error("login");
    if (res.status === 429) throw new Error("slow");
    if (!res.ok) throw new Error("http " + res.status);
    return res.json();
  }

  // Longest increasing run of old positions = posts still in their old order.
  // Known posts outside it moved up, which means you saved them again.
  function lisMembers(positions) {
    var n = positions.length, len = new Array(n), prev = new Array(n), best = -1;
    for (var i = 0; i < n; i++) {
      len[i] = 1; prev[i] = -1;
      for (var j = 0; j < i; j++) {
        if (positions[j] < positions[i] && len[j] + 1 > len[i]) { len[i] = len[j] + 1; prev[i] = j; }
      }
      if (best < 0 || len[i] > len[best]) best = i;
    }
    var keep = {};
    for (var k = best; k >= 0; k = prev[k]) keep[k] = true;
    return keep;
  }

  async function run(full) {
    clearActions();
    var oldPos = {};
    state.order.forEach(function (code, i) { oldPos[code] = i; });
    var firstSync = state.order.length === 0;
    var seen = [];        // codes in the order Instagram shows them now
    var fresh = [];       // full items for posts never seen before
    var knownSeen = [];   // {code, idx} for known posts met on the way
    var knownItems = {};  // code -> item, in case it turns out to be a re-save
    var maxId = null, page = 0, stoppedEarly = false;

    try {
      while (true) {
        page++;
        setStatus("Reading your saved posts… page " + page + " (" + seen.length + " so far)", Math.min(90, page * 6));
        var data = await fetchPage(maxId);
        var items = data.items || [];
        for (var i = 0; i < items.length; i++) {
          var m = items[i].media;
          if (!m || !m.code) continue;
          seen.push(m.code);
          if (oldPos[m.code] === undefined) {
            fresh.push(toItem(m));
          } else {
            knownSeen.push({ code: m.code, pos: oldPos[m.code] });
            knownItems[m.code] = { c: m.code };
          }
        }
        if (!full && !firstSync && knownSeen.length >= STOP_AFTER_KNOWN) {
          var tail = knownSeen.slice(-STOP_AFTER_KNOWN);
          var inOrder = tail.every(function (x, j) { return j === 0 || tail[j - 1].pos < x.pos; });
          if (inOrder) { stoppedEarly = true; break; }
        }
        if (!data.more_available || !data.next_max_id) break;
        maxId = data.next_max_id;
        await sleep(PAGE_DELAY_MS);
      }
    } catch (e) {
      var msg = e.message === "login"
        ? "Instagram says you're not logged in here. Log in on instagram.com in this browser, then tap the shortcut again."
        : e.message === "slow"
          ? "Instagram asked us to slow down. Wait 10–15 minutes and try again — nothing was lost."
          : "Something went wrong reading your saves (" + e.message + "). Instagram may have changed its site. Try again later.";
      setStatus(msg, 100);
      button("Close", true, close);
      return;
    }

    // Which known posts moved up (saved again)?
    var keep = lisMembers(knownSeen.map(function (x) { return x.pos; }));
    var resaved = knownSeen.filter(function (_, i) { return !keep[i]; }).map(function (x) { return x.code; });

    // Posts no longer in Saved (only knowable when the whole list was read).
    var removed = [];
    if (!stoppedEarly && !firstSync) {
      var now = {};
      seen.forEach(function (c) { now[c] = true; });
      removed = state.order.filter(function (c) { return !now[c]; });
    }

    // New order = what we read now, then the rest of the old order.
    var seenSet = {};
    seen.forEach(function (c) { seenSet[c] = true; });
    var rest = stoppedEarly ? state.order.filter(function (c) { return !seenSet[c]; }) : [];
    state.order = seen.concat(rest);

    // A previous sync that never reached the app is folded into this one, so nothing is lost.
    // (Sending something twice is harmless: the app removes duplicates.)
    var carry = state.lastPayload && !state.lastPayload.sent ? state.lastPayload : null;
    var carried = 0;
    if (carry) {
      var freshCodes = {};
      fresh.forEach(function (it) { freshCodes[it.c] = true; });
      var old = (carry.items || []).filter(function (it) { return !freshCodes[it.c]; });
      carried = old.length + (carry.resaved || []).length;
      fresh = old.concat(fresh);
      resaved = unique((carry.resaved || []).concat(resaved));
      removed = unique((carry.removed || []).filter(function (c) { return !seenSet[c]; }).concat(removed));
    }

    var nowIso = new Date().toISOString();
    var payload = {
      app: "pockt",
      v: 1,
      at: nowIso,
      // New saves happened between this and now (from the unsent sync's start, if one was carried over).
      prev: carry ? carry.prev || null : state.lastSyncAt || null,
      full: !stoppedEarly,
      first: firstSync || !!(carry && carry.first),
      items: fresh,
      resaved: resaved,
      removed: removed,
      sent: false,
    };
    state.lastPayload = payload;
    state.lastSyncAt = nowIso;
    save(state);

    var summary = fresh.length + " new, " + resaved.length + " saved again" +
      (removed.length ? ", " + removed.length + " no longer saved" : "") + "." +
      (carried ? " This includes " + carried + " from a sync that wasn't sent yet." : "");
    if (!fresh.length && !resaved.length && !removed.length) {
      setStatus("You're up to date. No new saves since your last sync.", 100);
      button("Close", true, close);
      button("Check everything again", false, function () { run(true); });
      return;
    }
    setStatus("Done reading. " + summary + " Tap below to send them to Pockt.", 100);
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

  function markSent(payload) {
    if (state.lastPayload && state.lastPayload.at === payload.at) { state.lastPayload.sent = true; save(state); }
  }
  function unique(list) {
    var seen = {};
    return list.filter(function (c) { if (seen[c]) return false; seen[c] = true; return true; });
  }

  function offerHandoff(payload) {
    clearActions();
    var json = JSON.stringify(payload);
    button("Send to Pockt", true, function () {
      var copied = copyText(json);
      // Try direct hand-off first; the copied text is the backup.
      var w = window.open(APP_URL + "/#/import?via=message", "_blank");
      var tries = 0;
      var timer = setInterval(function () {
        tries++;
        try { if (w) w.postMessage(payload, APP_ORIGIN); } catch (e) { /* window blocked: clipboard backup */ }
        if (tries > 20) clearInterval(timer);
      }, 500);
      window.addEventListener("message", function (ev) {
        if (ev.origin === APP_ORIGIN && ev.data === "pockt:received") { clearInterval(timer); markSent(payload); }
      });
      setStatus(copied
        ? "Opening Pockt. If it asks, tap “Paste sync data” there."
        : "Opening Pockt. If nothing arrives there, come back and tap “Download file”.", 100);
    });
    button("Download file instead", false, function () {
      var blob = new Blob([json], { type: "application/json" });
      var a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "pockt-sync-" + payload.at.slice(0, 10) + ".json";
      document.body.appendChild(a); a.click(); a.remove();
      markSent(payload);
    });
    button("Close", false, close);
  }

  // ---------- start ----------
  if (state.order.length === 0) {
    setStatus("First sync: this reads all your saved posts. It goes slowly to stay gentle on your account — about 1–2 minutes per 300 saves. Keep this tab open.", 0);
  } else {
    setStatus("Ready to fetch what you saved since last time.", 0);
  }
  button(state.order.length ? "Get new saves" : "Start first sync", true, function () { run(false); });
  if (state.order.length) button("Check everything again", false, function () { run(true); });
  if (state.lastPayload) button("Resend last sync", false, function () { offerHandoff(state.lastPayload); setStatus("Resending your last sync.", 100); });
  button("Cancel", false, close);
})();
