/* Room Guide — Float window (CheckPoint only, New view only).
   A small always-on-top window for looking rooms up while working in Opera.
   Uses the browser's Document Picture-in-Picture window (Chrome / Edge on a
   computer). The window belongs to this tab: closing or reloading the tab closes it.
   Loaded after roomguide/app.js and shares its data and search helpers. It adds its
   own button, so roomguide/index.html and app.js (which the team site is built from)
   stay free of it. */
(function () {
  const MAX_RESULTS = 60;
  const FULL = { width: 360, height: 560 };
  const MINI_HEIGHT = 130; // same number as the media query in float.css
  const SIZE_KEY = "rbab-float-size"; // the full size to go back to after the small bar
  const QUICK = ["Twin", "Twin DBA", "Twin KGA", "D3A", "D3B", "D3C", "PHY"];
  const ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 11V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h5"/><rect x="13" y="14" width="9" height="7" rx="1.5"/></svg>';

  /* ---------- lookup and room facts (no DOM, covered by tests/roomguide-float.test.js) ---------- */
  const FILLER = new Set(["room", "rooms", "bed", "beds", "view", "with", "and"]);
  // Left out of the word search: beds and interconnecting come from the guide's own confirmed
  // fields (the INT tag does not match the real pairs), and "No Balcony" must not answer "balcony".
  const NOT_BY_LABEL = new Set(["KGB", "TWB", "INT", "NBA", "SA"]);

  function wordMatches(m, w) {
    if (roomMatchesWords(m, w)) return true;
    if (w.length >= 5 && "interconnecting".startsWith(w)) return m.room.connecting != null;
    return (m.room.codes || []).some((c) => {
      if (c === "INT") return false;
      if (c.toLowerCase() === w) return true;
      if (NOT_BY_LABEL.has(c) || !GLOSSARY[c] || w.length < 3) return false;
      return GLOSSARY[c].label.toLowerCase().split(/[^a-z0-9]+/).some((t) => t.startsWith(w));
    });
  }

  // Returns { exact } for one full room number, otherwise { list }.
  // Several numbers at once (pasted from Opera with commas or spaces) list just those rooms.
  // Words can be a type, bed, connection, building, view, balcony, floor... in any order.
  function lookup(query) {
    const words = String(query).toLowerCase().replace(/\bno balcony\b/g, "nba").trim().split(/[\s,;/]+/).filter(Boolean);
    if (!words.length) return { list: [] };
    const all = allRoomsFlat();
    if (words.every((w) => /^\d+$/.test(w))) {
      if (words.length > 1) return { list: all.filter((m) => words.includes(String(m.room.room))) };
      const exact = all.find((m) => String(m.room.room) === words[0]);
      return exact ? { exact } : { list: all.filter((m) => String(m.room.room).startsWith(words[0])) };
    }
    const useful = words.filter((w) => !FILLER.has(w));
    return { list: useful.length ? all.filter((m) => useful.every((w) => wordMatches(m, w))) : [] };
  }
  window.CPRoomFloatLookup = lookup;

  // The feature codes sorted into fixed lines, so each answer is always in the same place.
  // Building, floor and INT are dropped: the window already shows those from better sources.
  const LINES = [
    { name: "View", codes: { COS: "Corniche sea", BEA: "Beach", POO: "Pool", GAR: "Garden", MAN: "Main entrance", ROA: "Road", CAV: "Car park" } },
    { name: "Outside", codes: { BAL: "Balcony", S: "Small balcony", TER: "Terrace", NBA: "No balcony" } },
    { name: "Extra bed", codes: { "1EXBED": "Space for 1", "2EXBED": "Space for 2", SA: "No space, small room" } },
  ];
  const SHOWN_ELSEWHERE = new Set(["KGB", "TWB", "INT", "ZMR", "AMJ", "MRM", "GRD", "1ST", "2ND", "3RD", "4TH", "5TH", "6TH", "7TH", "8TH"]);

  function facts(r) {
    const codes = r.codes || [];
    const has = (c) => codes.includes(c);
    const known = roomBed(r); // confirmed bed type (DBA / KGA / KGAOV); other rooms use their bed codes
    const bed = known ? bedLabel(known)
      : has("KGB") && has("TWB") ? "King and twin"
      : has("KGB") ? "King bed" : has("TWB") ? "Twin beds" : null;
    const lines = LINES.map((l) => {
      const found = codes.filter((c) => l.codes[c]);
      return { name: l.name, text: found.map((c) => l.codes[c]).join(", "), codes: found };
    }).filter((l) => l.codes.length);
    const rest = codes.filter((c) => !SHOWN_ELSEWHERE.has(c) && !LINES.some((l) => l.codes[c]));
    if (rest.length) lines.push({ name: "Also", text: rest.map((c) => (GLOSSARY[c] ? GLOSSARY[c].label : c)).join(", "), codes: rest });
    return { bed, lines };
  }
  window.CPRoomFloatFacts = facts;

  /* ---------- window ---------- */
  let pip = null;      // the open float window, or null
  let opening = false; // a second click while the window is still opening is ignored
  let btn = null;
  let results = null;  // the list on screen, or the one the open room came from
  let index = -1;      // the open room's place in that list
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
      pip = await window.documentPictureInPicture.requestWindow(FULL);
    } catch (e) {
      console.error(e);
      window.CPToast && window.CPToast("The browser blocked the float window");
      return;
    } finally {
      opening = false;
    }
    build();
    updateButton();
    pip.addEventListener("pagehide", () => { pip = null; results = null; updateButton(); });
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
        <input id="flInput" type="text" autocomplete="off" spellcheck="false" aria-label="Find a room" placeholder="Room number, or twin sea view">
        <button type="button" id="flClear" aria-label="Clear" title="Clear (Esc)">✕</button>
        <button type="button" id="flSum" title="Open the full window"></button>
        <button type="button" id="flSize"></button>
      </div>
      <main id="flBody" class="fl-body"></main>
      <nav id="flRecent" class="fl-recent" aria-label="Recently viewed"></nav>`;

    const input = el("#flInput");
    input.addEventListener("input", () => run(input.value));
    el("#flClear").addEventListener("click", () => search(""));
    el("#flSum").addEventListener("click", expand);
    el("#flSize").addEventListener("click", () => (isMini() ? expand() : minimise()));
    pip.addEventListener("resize", updateSizeButton);
    updateSizeButton();
    doc.addEventListener("keydown", onKey);
    // Coming back from Opera: the old number is selected, so typing replaces it.
    pip.addEventListener("focus", readyToType);
    showHome();
    pip.focus();
    readyToType();
  }

  /* ---------- small bar <-> full window ----------
     The browser sets the smallest size (about 240 x 62 plus its own title bar) and only
     lets the window change size on a click or key press, so it cannot shrink by itself. */
  function isMini() { return pip.innerHeight < MINI_HEIGHT; }
  function minimise() {
    try { localStorage.setItem(SIZE_KEY, JSON.stringify([pip.outerWidth, pip.outerHeight])); } catch (e) {}
    resize(1, 1);
  }
  function expand() {
    let size = null;
    try { size = JSON.parse(localStorage.getItem(SIZE_KEY)); } catch (e) {}
    const frame = pip.outerHeight - pip.innerHeight;
    if (Array.isArray(size) && size[1] - frame >= MINI_HEIGHT) resize(size[0], size[1]);
    else resize(FULL.width + pip.outerWidth - pip.innerWidth, FULL.height + frame);
  }
  function resize(w, h) {
    try { pip.resizeTo(w, h); } catch (e) { console.error(e); }
    readyToType();
  }
  function updateSizeButton() {
    const mini = isMini();
    const b = el("#flSize");
    b.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true"><path d="${mini ? "M6 9l6 6 6-6" : "M5 12h14"}"/></svg>`;
    b.title = mini ? "Open the full window (Enter)" : "Shrink to a small bar (Esc)";
    b.setAttribute("aria-label", b.title);
  }
  // The answer in two short lines, shown beside the search box in the small bar.
  function setSummary(top, bottom) {
    el("#flSum").innerHTML = `<b>${top}</b><span>${bottom}</span>`;
  }

  function readyToType() {
    if (!pip) return;
    const input = el("#flInput");
    input.focus({ preventScroll: true });
    input.select();
  }
  function search(value) {
    el("#flInput").value = value;
    run(value);
    readyToType();
  }

  function run(value) {
    results = null;
    el("#flClear").classList.toggle("show", !!value);
    if (!value.trim()) { showHome(); return; }
    const found = lookup(value);
    if (found.exact) { showRoom(found.exact); readyToType(); }
    else if (!found.list.length) {
      setSummary("No match", "Check the number");
      setBody('<p class="fl-hint"><b>No matching room.</b><br>Check the number, or search words like "twin", "sea", "terrace" or "D3B".</p>');
      if (/^\d{4,}$/.test(value.trim())) readyToType(); // a full number: the next one replaces it
    } else { results = { all: found.list, list: found.list, building: null }; showList(); }
  }

  function onKey(e) {
    const input = el("#flInput");
    if (e.key === "Escape") { e.preventDefault(); if (input.value) search(""); else if (!isMini()) minimise(); return; }
    if (e.key === "Enter" && e.target === input && isMini()) { expand(); return; }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      const by = e.key === "ArrowDown" ? 1 : -1;
      const rows = els(".fl-row");
      if (rows.length) { e.preventDefault(); mark(highlight + by); }
      else if (results && index >= 0) { e.preventDefault(); step(by); }
      return;
    }
    if (e.key === "Enter" && e.target === input) {
      const row = els(".fl-row")[Math.max(highlight, 0)];
      if (row) row.click();
      return;
    }
    // Typing anywhere in the window goes to the search box.
    if (e.target !== input && e.key.length === 1 && e.key !== " " && !e.ctrlKey && !e.metaKey && !e.altKey) readyToType();
  }

  function mark(i) {
    const rows = els(".fl-row");
    highlight = Math.max(0, Math.min(rows.length - 1, i));
    rows.forEach((r, n) => r.classList.toggle("hl", n === highlight));
    rows[highlight].scrollIntoView({ block: "nearest" });
  }

  function step(by) {
    const next = results.list[index + by];
    if (!next) return;
    index += by;
    showRoom(next);
    readyToType();
  }

  /* ---------- screens ---------- */
  function setBody(html) {
    highlight = -1;
    index = -1;
    const body = el("#flBody");
    body.innerHTML = html;
    body.scrollTop = 0;
    // A room number anywhere on the screen opens that room, as if it had been typed.
    body.querySelectorAll("[data-room]").forEach((b) => b.addEventListener("click", () => search(b.dataset.room)));
    showRecent(null);
  }

  function rowHtml(m, attr) {
    const bed = roomBed(m.room);
    return `<button type="button" class="fl-row" ${attr}>
      <b>${m.room.room}</b><span class="fl-row-type"><i style="background:${typeColor(m.room.type)}"></i>${m.room.type}</span>
      <span class="fl-row-info">${bed ? `<em class="${bed === "Twin" ? "twin" : ""}">${bed}</em>` : ""}${linkShort(m.room)}</span>
      <span class="fl-row-where">${m.buildingLabel}</span>
    </button>`;
  }
  function linkShort(r) {
    if (r.connecting != null) return `<span>${r.icCode || "Inter"} ${r.connecting}</span>`;
    return r.physical != null ? `<span>PHY ${r.physical}</span>` : "";
  }

  function recentRooms() { return getRecent().map((r) => lookup(r.r).exact).filter(Boolean); }

  // Bottom strip while a room is open; the start screen lists the same rooms in full.
  function showRecent(current) {
    const nav = el("#flRecent");
    const list = current == null ? [] : recentRooms().filter((m) => m.room.room !== current);
    nav.innerHTML = list.length ? `<span>Recent</span>${list.map((m) => `<button type="button">${m.room.room}</button>`).join("")}` : "";
    nav.querySelectorAll("button").forEach((b) => b.addEventListener("click", () => search(b.textContent)));
  }

  function showHome() {
    const recent = recentRooms();
    setSummary("Room Guide", "Type a number");
    setBody(`<div class="fl-label">Quick search</div>
      <div class="fl-chips">${QUICK.map((q) => `<button type="button" class="fl-chip" data-q="${q}">${q}</button>`).join("")}</div>
      ${recent.length ? `<div class="fl-label">Recent rooms</div>${recent.map((m) => rowHtml(m, `data-room="${m.room.room}"`)).join("")}`
        : '<p class="fl-hint">Type a room number. It opens on the last digit.</p>'}`);
    els("[data-q]").forEach((b) => b.addEventListener("click", () => search(b.dataset.q)));
  }

  function showList(at) {
    const { all, list, building } = results;
    const count = (k) => all.filter((m) => m.building === k).length;
    const tabs = RBAB_DATA.buildingOrder.filter(count);
    const tab = (k, label, n) => `<button type="button" data-tab="${k}" aria-pressed="${(building || "") === k}">${label} <span>${n}</span></button>`;
    const more = list.length - MAX_RESULTS;
    setSummary(`${list.length} room${list.length === 1 ? "" : "s"}`, "Enter to see");
    setBody(`${tabs.length > 1
      ? `<div class="fl-tabs">${tab("", "All", all.length)}${tabs.map((k) => tab(k, buildingData(k).label, count(k))).join("")}</div>`
      : `<div class="fl-label">${all.length} room${all.length === 1 ? "" : "s"} in ${all[0].buildingLabel}</div>`}
      ${list.slice(0, MAX_RESULTS).map((m, i) => rowHtml(m, `data-i="${i}"`)).join("")}
      ${more > 0 ? `<p class="fl-hint">+${more} more. Add a word to narrow it down.</p>` : ""}`);
    els("[data-tab]").forEach((b) => b.addEventListener("click", () => {
      const k = b.dataset.tab || null;
      results = { all, building: k, list: k ? all.filter((m) => m.building === k) : all };
      showList();
      readyToType();
    }));
    els("[data-i]").forEach((b) => b.addEventListener("click", () => {
      const i = Number(b.dataset.i);
      showRoom(list[i], i);
      readyToType();
    }));
    if (at != null && at < MAX_RESULTS) mark(at);
  }

  function linkTile(r) {
    const n = r.connecting != null ? r.connecting : r.physical;
    if (n == null) return '<div class="fl-tile"><small>Interconnecting</small><b class="none">None</b></div>';
    const other = findRoomAnyBuilding(n).room;
    const bed = facts(other).bed;
    return `<button type="button" class="fl-tile fl-tile-link ${r.connecting != null ? "ic" : "phy"}" data-room="${n}" title="Open room ${n}">
      <small>${r.connecting != null ? `Interconnecting${r.icCode ? ` · ${r.icCode}` : ""}` : "PHY · not in system"}</small>
      <b>${n} <span aria-hidden="true">→</span></b>
      <small>${other.type}${bed ? ` · ${bed}` : ""}</small>
    </button>`;
  }

  function showRoom(m, at) {
    const r = m.room;
    const place = at != null ? at : index;
    const oldType = r._v.old.type;
    const { bed, lines } = facts(r);
    setSummary(`${r.type}${bed ? ` · ${bed.replace(/ beds?$/, "").replace(" and twin", " + Twin")}` : ""}`,
      r.connecting != null ? `${r.icCode || "Inter"} ${r.connecting}` : r.physical != null ? `PHY ${r.physical}` : "Not connected");
    const url = (path) => new URL(path, document.baseURI).href;
    addRecent(m.building, r.room);
    if (activeRoom == null) renderRecent(); // keep the list on the main page in step
    setBody(`
      ${results ? `<div class="fl-nav">
        <button type="button" id="flBack">← All ${results.list.length} rooms</button>
        <span><button type="button" id="flPrev" aria-label="Previous room" ${place === 0 ? "disabled" : ""}>‹</button>${place + 1} of ${results.list.length}<button type="button" id="flNext" aria-label="Next room" ${place === results.list.length - 1 ? "disabled" : ""}>›</button></span>
      </div>` : ""}
      <div class="fl-room">
        <div class="fl-id">
          <div class="fl-head"><h1>${r.room}</h1><span class="fl-type"><i style="background:${typeColor(r.type)}"></i>${r.type}</span></div>
          <div class="fl-name">${r.description === TYPE_DESC[r.type] ? r.description : titleCase(r.description) || r.type}</div>
          <div class="fl-where">${m.buildingLabel}, ${buildingData(m.building).floors[r.floor].label}${oldType !== r.type ? ` · was ${oldType}` : ""}</div>
        </div>
        <div class="fl-tiles">
          <div class="fl-tile ${bed === "Twin beds" ? "twin" : ""}"><small>Bed</small><b class="${bed ? "" : "none"}">${bed || "Not listed"}</b></div>
          ${linkTile(r)}
        </div>
        ${r.hasPhoto
          ? `<div class="fl-photo" style="background-image:url('${url(thumbPath(m.building, r.room))}')"><img alt="View from room ${r.room}" src="${url(imgPath(m.building, r.room))}"></div>`
          : '<div class="fl-nophoto">No photo yet</div>'}
        <dl class="fl-lines">${lines.map((l) => `<div><dt>${l.name}</dt><dd>${l.text}</dd><dd class="code">${l.codes.join(" ")}</dd></div>`).join("")}</dl>
      </div>`);
    showRecent(r.room);
    if (results) {
      index = place;
      el("#flBack").addEventListener("click", () => { showList(place); readyToType(); });
      el("#flPrev").addEventListener("click", () => step(-1));
      el("#flNext").addEventListener("click", () => step(1));
    }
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
