/* Room Guide — Float window (New view only).
   A small always-on-top window beside Opera: type a room number, see the bed type and the
   photo of the view. Nothing else, on purpose (owner's choice, Dec 2026).
   Uses the browser's Document Picture-in-Picture window (Chrome / Edge on a computer). The
   window belongs to this tab: closing or reloading the tab closes it.
   Used by CheckPoint (loaded from shared/app.js) and by the team Room Guide (added by
   tools/roomguide/port_to_team_site.py). It is loaded after app.js, shares its data and adds
   its own button, so nothing in it may depend on the CheckPoint hub being there. */
(function () {
  const NORMAL = { width: 320, height: 236 };
  const MINI_HEIGHT = 130; // same number as the media query in float.css
  const CSS_URL = new URL("float.css", document.currentScript ? document.currentScript.src : "http://localhost/").href;
  const SIZE_KEY = "rbab-float-size-2"; // the size to go back to after the small bar

  // Icons: Lucide (ISC licence).
  const icon = (paths, size, width) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${width || 1.75}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
  const SINGLE = icon('<path d="M3 20v-8a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v8"/><path d="M5 10V6a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v4"/><path d="M3 18h18"/>', 19);
  const DOUBLE = icon('<path d="M2 20v-8a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v8"/><path d="M4 10V6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v4"/><path d="M12 4v6"/><path d="M2 18h20"/>', 23);
  const BUTTON = icon('<path d="M21 11V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h5"/><rect x="13" y="14" width="9" height="7" rx="1.5"/>', 14, 2);

  /* ---------- lookup and bed (no DOM, covered by tests/roomguide-float.test.js) ---------- */
  // The first room number in what was typed or pasted; anything else is ignored.
  function lookup(text) {
    const n = (String(text).match(/\d{4,}/) || [])[0];
    const found = n && findRoomAnyBuilding(n);
    return found || null;
  }
  // Posting Interface numbers (1033-1039, 1133-1139) are not rooms, so they get no bed.
  function isGuestRoom(r) { return r.type !== "PI"; }
  // Confirmed bed type (DBA / KGA / KGAOV) first; other rooms use their KGB / TWB codes.
  function bedOf(r) {
    if (!isGuestRoom(r)) return null;
    const known = roomBed(r);
    if (known) return bedLabel(known);
    const king = r.codes.includes("KGB"), twin = r.codes.includes("TWB");
    return king && twin ? "King + twin" : king ? "King bed" : twin ? "Twin beds" : null;
  }
  window.CPRoomFloat = { lookup, bedOf };

  /* ---------- window ---------- */
  let pip = null;      // the open float window, or null
  let opening = false; // a second click while the window is still opening is ignored
  let btn = null;
  let current = null;  // the room on screen
  let full = null;     // the full photo window, or null
  let fullPinned = false; // opened by a click: stays when the mouse leaves the photo
  let hoverTimer = null;
  let noteShown = false;  // the pop-ups note is shown once per float window, not on every photo

  const el = (sel) => pip.document.querySelector(sel);
  const url = (path) => new URL(path, document.baseURI).href;
  const stored = (key) => { try { return JSON.parse(localStorage.getItem(key)); } catch (e) { return null; } };

  async function open() {
    if (!("documentPictureInPicture" in window)) {
      say("Float needs Chrome or Edge on a computer");
      return;
    }
    if (opening) return;
    opening = true;
    try {
      // The browser reopens the window where it was last left. The first time, ask for our own
      // size instead, or devices that used the earlier, bigger version would get that size.
      pip = await window.documentPictureInPicture.requestWindow({ ...NORMAL, preferInitialWindowPlacement: !stored(SIZE_KEY) });
    } catch (e) {
      console.error(e);
      say("The browser blocked the Float window");
      return;
    } finally {
      opening = false;
    }
    noteShown = false;
    build();
    updateButton();
    pip.addEventListener("pagehide", () => { closeFull(); pip = null; current = null; updateButton(); });
  }
  // CheckPoint has its own toast; the team site does not, so there the button says it for a moment.
  function say(text) {
    if (window.CPToast) { window.CPToast(text); return; }
    btn.textContent = text;
    setTimeout(updateButton, 4000);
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
    doc.head.insertAdjacentHTML("beforeend", '<meta name="color-scheme" content="light dark">');
    const addCSS = (href) => new Promise((done) => {
      const link = doc.createElement("link");
      link.rel = "stylesheet";
      link.href = href;
      link.onload = link.onerror = done;
      doc.head.appendChild(link);
    });
    // Stay invisible until our own style is in; the font may arrive later (or never, offline).
    doc.body.style.opacity = "0";
    addCSS(CSS_URL).then(() => { doc.body.style.opacity = ""; });
    addCSS("https://fonts.googleapis.com/css2?family=Hanken+Grotesk:wght@500;600;700&display=swap");
    syncLook();
    doc.body.className = "fl";
    doc.body.innerHTML = `
      <header class="fl-bar">
        <input id="flInput" type="text" inputmode="numeric" autocomplete="off" spellcheck="false" aria-label="Room number" placeholder="Room">
        <div id="flBed" class="fl-bed" role="status"></div>
        <button type="button" id="flSize"></button>
      </header>
      <main id="flView" class="fl-view"></main>`;

    const input = el("#flInput");
    input.addEventListener("input", () => run(input.value));
    el("#flSize").addEventListener("click", () => (isMini() ? expand() : minimise()));
    pip.addEventListener("resize", updateSizeButton);
    doc.addEventListener("keydown", onKey);
    // Coming back from Opera: the old number is selected, so typing replaces it.
    pip.addEventListener("focus", () => { closeFull(); readyToType(); });
    updateSizeButton();
    run("");
    if (!stored(SIZE_KEY)) saveSize();
    pip.focus();
    readyToType();
  }

  /* ---------- small bar <-> normal window ----------
     The browser sets the smallest size (240 x 62 plus its own title bar) and only lets the
     window change size on a click or key press: not on hover, and not when Opera is clicked. */
  function isMini() { return pip.innerHeight < MINI_HEIGHT; }
  function saveSize() {
    if (isMini()) return;
    try { localStorage.setItem(SIZE_KEY, JSON.stringify([pip.outerWidth, pip.outerHeight])); } catch (e) {}
  }
  function minimise() { saveSize(); resize(1, 1); }
  function expand() {
    const size = stored(SIZE_KEY);
    const frame = pip.outerHeight - pip.innerHeight;
    if (Array.isArray(size) && size[1] - frame >= MINI_HEIGHT) resize(size[0], size[1]);
    else resize(NORMAL.width + pip.outerWidth - pip.innerWidth, NORMAL.height + frame);
  }
  function resize(w, h) {
    try { pip.resizeTo(w, h); } catch (e) { console.error(e); }
    readyToType();
  }
  function updateSizeButton() {
    const mini = isMini();
    const b = el("#flSize");
    b.innerHTML = icon(mini ? '<path d="m6 9 6 6 6-6"/>' : '<path d="m18 15-6-6-6 6"/>', 18, 2);
    b.title = mini ? "Show the photo (Enter)" : "Hide the photo (Esc)";
    b.setAttribute("aria-label", b.title);
  }

  function readyToType() {
    if (!pip) return;
    const input = el("#flInput");
    input.focus({ preventScroll: true });
    input.select();
  }

  function onKey(e) {
    const input = el("#flInput");
    if (e.key === "Escape") {
      e.preventDefault();
      if (input.value) { input.value = ""; run(""); } else if (!isMini()) minimise();
    } else if (e.key === "Enter" && e.target === input) {
      if (isMini()) expand();
    } else if (e.target !== input && /^\d$/.test(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey) {
      readyToType(); // typing anywhere in the window goes to the number
    }
  }

  /* ---------- the room ---------- */
  function run(text) {
    const found = lookup(text);
    if (found && current && found.room === current.room && String(found.room.room) === text) return;
    current = found;
    dimFull(!found);
    if (found) { showRoom(found); return; }
    const missing = /\d{4,}/.test(text);
    setBed(missing ? "Not found" : "", "");
    el("#flView").innerHTML = `<p>${missing ? "There is no room with this number" : "Type a room number"}</p>`;
    if (missing) readyToType();
  }

  function setBed(text, icons) {
    const box = el("#flBed");
    box.innerHTML = `${icons}<span>${text}</span>`;
    box.classList.toggle("none", !icons);
  }

  function showRoom({ building, room }) {
    const bed = bedOf(room);
    setBed(bed || (isGuestRoom(room) ? "Not listed" : "Not a room"), { "King bed": DOUBLE, "Twin beds": SINGLE + SINGLE, "King + twin": DOUBLE + SINGLE }[bed] || "");
    el("#flInput").value = room.room;
    readyToType();
    addRecent(building, room.room);
    if (activeRoom == null) renderRecent(); // keep the list on the main page in step

    const view = el("#flView");
    if (!room.hasPhoto) { closeFull(); view.innerHTML = `<p>${isGuestRoom(room) ? "No photo of this view yet" : "This number is a posting account"}</p>`; return; }
    view.innerHTML = `<button type="button" class="fl-photo" aria-label="Open the full photo of room ${room.room}"><img alt="View from room ${room.room}"></button>`;
    const photo = view.firstElementChild, img = photo.firstElementChild;
    // The small copy of the photo is on screen almost at once; the sharp one replaces it when it arrives.
    photo.style.backgroundImage = `url("${url(thumbPath(building, room.room))}")`;
    if (full && !full.closed) fillFull(room, url(thumbPath(building, room.room)), 1);
    img.addEventListener("load", () => {
      photo.style.setProperty("--keep", keepHeight(img));
      img.classList.add("ready");
      if (full && !full.closed && current && current.room === room) fillFull(room, img.src, keepHeight(img)); // next room typed while the full photo is open
    });
    img.addEventListener("error", () => { if (current && current.room === room) { closeFull(); view.innerHTML = "<p>The photo did not load. Check the connection.</p>"; } });
    img.src = url(imgPath(building, room.room));
    // Mouse on the photo opens it in full, mouse away closes it. The short wait ignores a mouse just passing by.
    // Timers belong to the float window: the browser slows them down in this tab when Opera covers it.
    photo.addEventListener("pointerenter", () => {
      pip.clearTimeout(hoverTimer);
      hoverTimer = pip.setTimeout(() => { if (!full || full.closed) openFull(room, img, false); }, 200);
    });
    photo.addEventListener("pointerleave", () => { pip.clearTimeout(hoverTimer); if (!fullPinned) closeFull(); });
    photo.addEventListener("click", () => { pip.clearTimeout(hoverTimer); openFull(room, img, true); });
  }

  // Many photos end in a white strip with the room number and time. Returns how much of the
  // height is real picture (0.7 to 1), so the strip can be cropped off.
  function keepHeight(img) {
    try {
      const W = 40, H = 200;
      const c = document.createElement("canvas");
      c.width = W; c.height = H;
      const g = c.getContext("2d", { willReadFrequently: true });
      g.drawImage(img, 0, 0, W, H);
      const px = g.getImageData(0, 0, W, H).data;
      let row = H;
      for (; row > H * 0.7; row--) {
        let white = 0;
        for (let x = 0; x < W; x++) { const i = ((row - 1) * W + x) * 4; if (Math.min(px[i], px[i + 1], px[i + 2]) > 228) white++; }
        if (white < W * 0.7) break;
      }
      return row === H ? 1 : (row - 2) / H;
    } catch (e) { return 1; }
  }

  /* ---------- full photo ----------
     A separate window, because the float window itself cannot grow on hover, and growing it near
     a screen edge would move it for good. Browsers open a window without a click only if pop-ups are
     allowed for the site (or right after typing), and only from the Room Guide tab, so that is tried second. */
  function openFull(room, img, pinned) {
    if (!pip || !img.naturalWidth) return;
    closeFull();
    const screen = pip.screen; // the monitor the float window is on
    const ratio = img.naturalWidth / (img.naturalHeight * keepHeight(img));
    const w = Math.round(Math.min(img.naturalWidth, screen.availWidth * 0.8, screen.availHeight * 0.8 * ratio));
    const h = Math.round(w / ratio);
    const left = Math.round((screen.availLeft || 0) + (screen.availWidth - w) / 2);
    const top = Math.round((screen.availTop || 0) + (screen.availHeight - h) / 2);
    const args = ["", "_blank", `popup,width=${w},height=${h},left=${left},top=${top}`];
    const win = pip.open(...args) || window.open(...args);
    if (!win) { showBlocked(); return; }
    noteShown = true;
    const note = el(".fl-note");
    if (note) note.remove();
    full = win;
    fullPinned = pinned;
    win.document.body.style.cssText = "margin:0;height:100vh;overflow:hidden;background:#15191E;cursor:zoom-out";
    win.document.body.innerHTML = '<img style="display:block;width:100%;object-fit:cover;object-position:top">';
    fillFull(room, img.src, keepHeight(img));
    let typed = "";
    win.addEventListener("click", back);
    win.addEventListener("keydown", (e) => {
      if (!pip) return;
      // The next room number can be typed straight away: it goes to the float window, not to Opera.
      if (/^\d$/.test(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey) {
        typed = typed.length >= 4 ? e.key : typed + e.key;
        el("#flInput").value = typed;
        run(typed);
      } else if (e.key === "Escape") back();
    });
    win.addEventListener("blur", () => { if (full === win) closeFull(); });
    win.focus();
  }
  function fillFull(room, src, keep) {
    const big = full.document.querySelector("img");
    full.document.title = `Room ${room.room}`;
    big.alt = `View from room ${room.room}`;
    big.style.height = `${100 / keep}%`;
    big.src = src;
  }
  // While the next number is being typed, the photo on screen is still the last room's: fade it.
  function dimFull(on) {
    if (full && !full.closed) full.document.querySelector("img").style.opacity = on ? "0.15" : "1";
  }
  function back() { closeFull(); if (pip) { pip.focus(); readyToType(); } }
  function closeFull() {
    const win = full;
    full = null;
    fullPinned = false;
    if (win && !win.closed) win.close();
  }
  function showBlocked() {
    const photo = el(".fl-photo");
    if (!photo || noteShown) return;
    noteShown = true;
    photo.insertAdjacentHTML("beforeend", '<span class="fl-note">Click to open. To open on hover, allow pop-ups for this site.</span>');
  }

  /* ---------- button in the Room Guide header ---------- */
  function updateButton() {
    if (!btn) return;
    btn.style.display = isNew() ? "" : "none"; // the Old view stays exactly as it was
    btn.innerHTML = `${BUTTON} ${pip ? "Close Float" : "Float"}`;
    btn.title = pip ? "Close the small window" : "Open a small window that stays on top of Opera: view photo and bed type";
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
    new MutationObserver(syncLook).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "class"] });
    window.addEventListener("pagehide", closeFull);
    updateButton();
  };
})();
