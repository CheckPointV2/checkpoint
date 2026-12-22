/* Room Guide — Float window (CheckPoint only, New view only).
   A small always-on-top window for looking rooms up while working in Opera.
   Uses the browser's Document Picture-in-Picture window (Chrome / Edge on a
   computer). The window belongs to this tab: closing or reloading the tab closes it.
   Loaded after roomguide/app.js and shares its data and search helpers. It adds its
   own button, so roomguide/index.html and app.js (which the team site is built from)
   stay free of it. */
(function () {
  const MAX_RESULTS = 60;
  const ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 11V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h5"/><rect x="13" y="14" width="9" height="7" rx="1.5"/></svg>';

  /* ---------- lookup (no DOM, covered by tests/roomguide-float.test.js) ---------- */
  // Returns { exact } for one full room number, otherwise { list }.
  // Several numbers at once (pasted from Opera with commas or spaces) list just those rooms.
  function lookup(query) {
    const words = String(query).trim().split(/[\s,;/]+/).filter(Boolean);
    if (!words.length) return { list: [] };
    const all = allRoomsFlat();
    if (words.every((w) => /^\d+$/.test(w))) {
      if (words.length > 1) return { list: all.filter((m) => words.includes(String(m.room.room))) };
      const exact = all.find((m) => String(m.room.room) === words[0]);
      return exact ? { exact } : { list: all.filter((m) => String(m.room.room).startsWith(words[0])) };
    }
    return { list: all.filter((m) => roomMatchesWords(m, words.join(" "))) };
  }
  window.CPRoomFloatLookup = lookup;

  /* ---------- window ---------- */
  let pip = null;      // the open float window, or null
  let opening = false; // a second click while the window is still opening is ignored
  let btn = null;
  let lastList = null; // results to go back to from a room opened out of a list
  let highlight = -1;

  const el = (sel) => pip.document.querySelector(sel);
  const els = (sel) => Array.from(pip.document.querySelectorAll(sel));

  async function open() {
    if (!("documentPictureInPicture" in window)) {
      window.CPToast && window.CPToast("Float needs Chrome or Edge on a computer");
      return;
    }
    if (opening) return;
    opening = true;
    try {
      pip = await window.documentPictureInPicture.requestWindow({ width: 360, height: 600 });
    } catch (e) {
      console.error(e);
      window.CPToast && window.CPToast("The browser blocked the float window");
      return;
    } finally {
      opening = false;
    }
    build();
    updateButton();
    pip.addEventListener("pagehide", () => { pip = null; lastList = null; updateButton(); });
  }
  function close() { if (pip) pip.close(); }

  function syncLook() {
    if (!pip) return;
    const from = document.documentElement, to = pip.document.documentElement;
    to.dataset.theme = from.dataset.theme || "light";
    to.classList.toggle("cp-motion-off", from.classList.contains("cp-motion-off"));
  }

  function build() {
    const doc = pip.document;
    doc.title = "Room Guide";
    doc.documentElement.lang = "en";
    const addCSS = (href) => new Promise((done) => {
      const link = doc.createElement("link");
      link.rel = "stylesheet";
      link.href = new URL(href, document.baseURI).href;
      link.onload = link.onerror = done;
      doc.head.appendChild(link);
    });
    // Stay invisible until our own styles are in; fonts may arrive later (or never, offline).
    doc.body.style.opacity = "0";
    Promise.all(["shared/tokens.css", "roomguide/style.css", "roomguide/float.css"].map(addCSS))
      .then(() => { doc.body.style.opacity = ""; });
    const fonts = document.querySelector('link[rel="stylesheet"][href*="fonts.googleapis.com"]');
    if (fonts) addCSS(fonts.href);
    syncLook();
    doc.body.className = "fl";
    doc.body.innerHTML = `
      <div class="fl-search">
        <input id="flInput" type="text" autocomplete="off" spellcheck="false" aria-label="Find a room" placeholder="Room #, or twin / DBA / D3B / PHY">
        <button type="button" id="flClear" aria-label="Clear" title="Clear (Esc)">✕</button>
      </div>
      <main id="flBody" class="fl-body"></main>`;

    const input = el("#flInput");
    input.addEventListener("input", () => run(input.value));
    el("#flClear").addEventListener("click", reset);
    doc.addEventListener("keydown", onKey);
    // Coming back from Opera: the old number is selected, so typing replaces it.
    pip.addEventListener("focus", readyToType);
    showHome();
    pip.focus();
    readyToType();
  }

  function readyToType() {
    if (!pip) return;
    const input = el("#flInput");
    input.focus({ preventScroll: true });
    input.select();
  }
  function reset() {
    el("#flInput").value = "";
    run("");
    readyToType();
  }

  function run(value) {
    lastList = null;
    el("#flClear").classList.toggle("show", !!value);
    if (!value.trim()) { showHome(); return; }
    const found = lookup(value);
    if (found.exact) { showRoom(found.exact); readyToType(); }
    else showList(found.list);
  }

  function onKey(e) {
    const input = el("#flInput");
    if (e.key === "Escape") { e.preventDefault(); reset(); return; }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      const rows = els(".fl-row");
      if (!rows.length) return;
      e.preventDefault();
      highlight = Math.max(0, Math.min(rows.length - 1, highlight + (e.key === "ArrowDown" ? 1 : -1)));
      rows.forEach((r, i) => r.classList.toggle("hl", i === highlight));
      rows[highlight].scrollIntoView({ block: "nearest" });
      return;
    }
    if (e.key === "Enter" && e.target === input) {
      const rows = els(".fl-row");
      const row = rows[highlight] || (rows.length === 1 ? rows[0] : null);
      if (row) row.click();
      return;
    }
    // Typing anywhere in the window goes to the search box.
    if (e.target !== input && e.key.length === 1 && e.key !== " " && !e.ctrlKey && !e.metaKey && !e.altKey) readyToType();
  }

  /* ---------- screens ---------- */
  function setBody(html) {
    highlight = -1;
    const body = el("#flBody");
    body.innerHTML = html;
    body.scrollTop = 0;
    els("[data-room]").forEach((b) => b.addEventListener("click", () => {
      const m = lookup(b.dataset.room).exact;
      if (m) { showRoom(m); readyToType(); }
    }));
  }

  function recentHtml(skip) {
    const chips = getRecent().filter((r) => String(r.r) !== String(skip) && findRoomAnyBuilding(r.r))
      .map((r) => `<button type="button" class="fl-chip" data-room="${r.r}">${r.r}</button>`).join("");
    return chips ? `<div class="fl-label">Recently viewed</div><div class="fl-chips">${chips}</div>` : "";
  }

  function showHome() {
    setBody(`<p class="fl-hint">Type a room number. The room opens on the last digit.</p>${recentHtml()}`);
  }

  function showList(list) {
    if (!list.length) { setBody('<p class="fl-hint">No matching room</p>'); return; }
    lastList = list;
    const more = list.length > MAX_RESULTS ? `<p class="fl-hint">+${list.length - MAX_RESULTS} more. Type more to narrow it down.</p>` : "";
    setBody(`<div class="fl-label">${list.length} room${list.length === 1 ? "" : "s"}</div>` +
      list.slice(0, MAX_RESULTS).map((m) => {
        const bed = roomBed(m.room);
        return `<button type="button" class="fl-row" data-room="${m.room.room}">
          <b>${m.room.room}</b>
          <span>${m.buildingLabel} · ${m.room.type}${bed ? ` · ${bed}` : ""}${searchLinkLabel(m.room)}</span>
        </button>`;
      }).join("") + more);
  }

  function linkHtml(r) {
    if (r.connecting != null) {
      return `<div class="fl-link fl-ic">Interconnecting with <button type="button" data-room="${r.connecting}">${r.connecting}</button>${r.icCode ? ` · <b>${r.icCode}</b>` : ""}</div>`;
    }
    if (r.physical != null) {
      return `<div class="fl-link">Physically connected to <button type="button" data-room="${r.physical}">${r.physical}</button> · <b>PHY</b><small>Not configured in the system</small></div>`;
    }
    return '<div class="fl-none">Not interconnecting</div>';
  }

  function showRoom(m) {
    const r = m.room;
    const bed = roomBed(r);
    const oldType = r._v.old.type;
    const floor = buildingData(m.building).floors[r.floor].label;
    const back = lastList;
    addRecent(m.building, r.room);
    if (activeRoom == null) renderRecent(); // keep the list on the main page in step
    const tags = (r.codes || []).map((c) => {
      const g = GLOSSARY[c];
      const meaning = g ? `${g.label}${g.conf === "low" ? " (unconfirmed)" : ""}` : "";
      return `<li><b>${c}</b>${meaning ? ` ${meaning}` : ""}</li>`;
    }).join("");
    setBody(`
      ${back ? `<button type="button" class="fl-back" id="flBack">← Back to ${back.length} rooms</button>` : ""}
      <div class="fl-head">
        <h1>${r.room}</h1>
        <span class="fl-type"><i style="background:${typeColor(r.type)}"></i>${r.type}</span>
      </div>
      <div class="fl-name">${r.description === TYPE_DESC[r.type] ? r.description : titleCase(r.description) || r.type}</div>
      <div class="fl-where">${m.buildingLabel} · ${floor}${oldType !== r.type ? ` · Old code ${oldType}` : ""}</div>
      ${bed ? `<div class="fl-bed fl-bed-${bed.toLowerCase()}">${bedLabel(bed)}</div>` : ""}
      ${linkHtml(r)}
      ${r.hasPhoto ? `<img class="fl-photo" alt="View from room ${r.room}" src="${new URL(imgPath(m.building, r.room), document.baseURI).href}">` : ""}
      ${tags ? `<div class="fl-label">Room features</div><ul class="fl-tags">${tags}</ul>` : ""}
      ${recentHtml(r.room)}`);
    if (back) el("#flBack").addEventListener("click", () => { showList(back); readyToType(); });
  }

  /* ---------- button in the Room Guide header ---------- */
  function updateButton() {
    if (!btn) return;
    btn.style.display = isNew() ? "" : "none"; // the Old view stays exactly as it was
    btn.innerHTML = `${ICON} ${pip ? "Close Float" : "Float"}`;
    btn.title = pip ? "Close the small window" : "Open a small room search window that stays on top of Opera";
  }

  window.CPMountRoomFloat = function () {
    if (btn || isTouch) return; // phones and tablets cannot keep a window on top
    btn = document.createElement("button");
    btn.type = "button";
    btn.className = "text-btn";
    btn.id = "floatBtn";
    btn.addEventListener("click", () => (pip ? close() : open()));
    $("#overviewBtn").before(btn);
    // Runs after the switch's own handler, so isNew() is already up to date here.
    $$("#rgVersion button").forEach((b) => b.addEventListener("click", () => {
      if (!isNew()) close();
      updateButton();
    }));
    if (window.CPOnThemeChange) window.CPOnThemeChange(syncLook);
    if (window.CPPrefs) window.CPPrefs.onChange(syncLook);
    updateButton();
  };
})();
