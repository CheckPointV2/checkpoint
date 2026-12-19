/* CheckPoint — PDF Converter: PDF -> Excel (.xlsx) or Word (.docx), entirely in
   the browser (files never leave the device). Text PDFs are read with pdf.js;
   pages without text (scans) are read with OCR (tesseract.js). Layout logic is
   in convert/layout.js. */
(function () {
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const L = () => window.CPConvertLayout;

  // Same libraries / versions the hub already uses elsewhere.
  const LIB = {
    pdf: "https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.min.js",
    pdfWorker: "https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js",
    xlsx: "https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js",
    ocr: "https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js",
    ocrWorker: "https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/worker.min.js",
    ocrCore: "https://cdn.jsdelivr.net/npm/tesseract.js-core@5.1.1",
    ocrLang: "https://cdn.jsdelivr.net/npm/@tesseract.js-data/eng@1.0.0/4.0.0_best_int",
  };
  const PREF_KEY = "cp_convert_prefs_v1";
  const MIN_TEXT_CHARS = 15; // fewer than this on a page = treat it as a scan

  let container = null;
  let files = []; // { id, file, status, pages:[{rows, ocr}], error, progress }
  let prefs = loadPrefs();
  let previewId = null, previewPage = 0;

  function loadPrefs() {
    try { return Object.assign({ format: "xlsx", oneSheet: false, ocr: true }, JSON.parse(localStorage.getItem(PREF_KEY)) || {}); }
    catch (e) { return { format: "xlsx", oneSheet: false, ocr: true }; }
  }
  function savePrefs() { try { localStorage.setItem(PREF_KEY, JSON.stringify(prefs)); } catch (e) {} }
  function esc(s) { return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }
  function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }

  const loading = {};
  function loadScript(src) {
    if (loading[src]) return loading[src];
    loading[src] = new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = src; s.onload = resolve;
      s.onerror = () => { delete loading[src]; reject(new Error("Could not load " + src.split("/").slice(-1)[0] + " (check the internet connection)")); };
      document.head.appendChild(s);
    });
    return loading[src];
  }
  async function ensurePdf() {
    if (!window.pdfjsLib) await loadScript(LIB.pdf);
    window.pdfjsLib.GlobalWorkerOptions.workerSrc = LIB.pdfWorker;
    return window.pdfjsLib;
  }
  async function ensureXlsx() { if (!window.XLSX) await loadScript(LIB.xlsx); return window.XLSX; }

  let ocrWorker = null;
  async function ensureOcr() {
    if (ocrWorker) return ocrWorker;
    if (!window.Tesseract) await loadScript(LIB.ocr);
    ocrWorker = await window.Tesseract.createWorker("eng", 1, { workerPath: LIB.ocrWorker, corePath: LIB.ocrCore, langPath: LIB.ocrLang });
    return ocrWorker;
  }

  /* ---------- reading a PDF ---------- */
  async function readPage(page, useOcr, onStatus) {
    const vp = page.getViewport({ scale: 1 });
    const content = await page.getTextContent();
    const items = content.items.filter((it) => it.str !== undefined).map((it) => {
      const t = it.transform;
      const h = Math.hypot(t[2], t[3]) || it.height || 10;
      return { str: it.str, x: t[4], top: vp.height - t[5] - h, w: it.width, h };
    });
    const chars = items.reduce((n, it) => n + it.str.trim().length, 0);
    if (chars >= MIN_TEXT_CHARS || !useOcr) return { rows: L().pageToRows(items).rows, ocr: false };

    onStatus("Reading scanned page (OCR)…");
    const scale = 2;
    const v2 = page.getViewport({ scale });
    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(v2.width); canvas.height = Math.ceil(v2.height);
    await page.render({ canvasContext: canvas.getContext("2d"), viewport: v2 }).promise;
    const worker = await ensureOcr();
    const { data } = await worker.recognize(canvas);
    const words = (data.words || []).filter((w) => w.text && w.text.trim() && w.confidence > 30).map((w) => ({
      str: w.text, x: w.bbox.x0 / scale, top: w.bbox.y0 / scale,
      w: (w.bbox.x1 - w.bbox.x0) / scale, h: Math.max(1, (w.bbox.y1 - w.bbox.y0) / scale),
    }));
    return { rows: L().pageToRows(words).rows, ocr: true };
  }

  async function processFile(entry) {
    entry.status = "working"; entry.progress = "Opening…"; renderList();
    try {
      const pdfjs = await ensurePdf();
      const buf = await entry.file.arrayBuffer();
      let doc;
      try {
        doc = await pdfjs.getDocument({ data: buf, isEvalSupported: false }).promise; // CVE-2024-4367 mitigation
      } catch (err) {
        if (err && err.name === "PasswordException") throw new Error("This PDF is password-protected. Remove the password first, then try again.");
        throw new Error("This file could not be read as a PDF.");
      }
      entry.pages = [];
      for (let i = 1; i <= doc.numPages; i++) {
        entry.progress = `Page ${i} of ${doc.numPages}`; renderList();
        const page = await doc.getPage(i);
        entry.pages.push(await readPage(page, prefs.ocr, (msg) => { entry.progress = `Page ${i} of ${doc.numPages} · ${msg}`; renderList(); }));
      }
      const hasText = entry.pages.some((p) => p.rows.length);
      entry.status = hasText ? "done" : "error";
      if (!hasText) entry.error = prefs.ocr ? "No readable text found in this PDF." : "No text found. It looks like a scan: turn on \"Read scanned pages\" and convert again.";
      if (hasText && previewId === null) { previewId = entry.id; previewPage = 0; }
    } catch (err) {
      entry.status = "error"; entry.error = err.message || String(err);
    }
    renderList(); renderPreview();
  }

  /* ---------- outputs ---------- */
  function baseName(entry) { return entry.file.name.replace(/\.pdf$/i, "") || "converted"; }

  function sheetFrom(XLSX, rows) {
    const aoa = rows.map((r) => r.map((c) => L().toCellValue(c)));
    const ws = XLSX.utils.aoa_to_sheet(aoa.length ? aoa : [[""]]);
    const n = Math.max(1, ...rows.map((r) => r.length));
    ws["!cols"] = Array.from({ length: n }, (_, i) => ({ wch: Math.min(60, Math.max(8, ...rows.map((r) => String(r[i] || "").length + 2))) }));
    return ws;
  }

  async function downloadXlsx(entry) {
    const XLSX = await ensureXlsx();
    const wb = XLSX.utils.book_new();
    if (prefs.oneSheet || entry.pages.length === 1) {
      const rows = [];
      entry.pages.forEach((p, i) => { if (i > 0 && rows.length) rows.push([]); rows.push(...p.rows); });
      XLSX.utils.book_append_sheet(wb, sheetFrom(XLSX, rows), "Pages");
    } else {
      entry.pages.forEach((p, i) => XLSX.utils.book_append_sheet(wb, sheetFrom(XLSX, p.rows), `Page ${i + 1}`));
    }
    XLSX.writeFile(wb, baseName(entry) + ".xlsx");
  }

  function downloadDocx(entry) {
    const bytes = L().buildDocx(entry.pages);
    const blob = new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = baseName(entry) + ".docx";
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }

  async function download(entry) {
    try { prefs.format === "docx" ? downloadDocx(entry) : await downloadXlsx(entry); }
    catch (err) { entry.status = "error"; entry.error = err.message || String(err); renderList(); }
  }

  /* ---------- UI ---------- */
  function addFiles(list) {
    const pdfs = Array.from(list).filter((f) => /\.pdf$/i.test(f.name) || f.type === "application/pdf");
    const skipped = list.length - pdfs.length;
    pdfs.forEach((f) => files.push({ id: uid(), file: f, status: "queued", pages: [] }));
    $("#cvNote", container).textContent = skipped ? `${skipped} file(s) skipped: only PDF files can be converted.` : "";
    renderList();
    (async () => { for (const e of files.filter((x) => x.status === "queued")) await processFile(e); })();
  }

  function renderList() {
    if (!container) return;
    const list = $("#cvList", container);
    if (!files.length) { list.innerHTML = ""; $("#cvAllBtn", container).hidden = true; return; }
    const label = prefs.format === "docx" ? "Word" : "Excel";
    list.innerHTML = files.map((e) => {
      const ocr = e.pages.some((p) => p.ocr);
      const meta = e.status === "done"
        ? `${e.pages.length} page${e.pages.length === 1 ? "" : "s"}${ocr ? " · scanned pages read with OCR, please check" : ""}`
        : e.status === "error" ? `<span class="cv-err">${esc(e.error)}</span>` : esc(e.progress || "Waiting…");
      return `<div class="cv-file ${e.id === previewId ? "is-active" : ""}" data-id="${e.id}">
        <div class="cv-file-main">
          <div class="cv-file-name">${esc(e.file.name)}</div>
          <div class="cv-file-meta">${meta}</div>
        </div>
        <div class="cv-file-actions">
          ${e.status === "done" ? `<button class="cp-btn cv-prev" type="button">Preview</button><button class="cp-btn cp-btn-primary cv-dl" type="button">Download ${label}</button>` : ""}
          ${e.status === "working" ? `<span class="cv-spin" aria-hidden="true"></span>` : ""}
          <button class="cp-btn cv-rm" type="button" aria-label="Remove ${esc(e.file.name)}">✕</button>
        </div>
      </div>`;
    }).join("");
    $("#cvAllBtn", container).hidden = files.filter((e) => e.status === "done").length < 2;
    $("#cvAllBtn", container).textContent = `Download all as ${label}`;
    $$(".cv-file", list).forEach((row) => {
      const e = files.find((x) => x.id === row.dataset.id);
      row.querySelector(".cv-dl")?.addEventListener("click", () => download(e));
      row.querySelector(".cv-prev")?.addEventListener("click", () => { previewId = e.id; previewPage = 0; renderList(); renderPreview(); });
      row.querySelector(".cv-rm").addEventListener("click", () => {
        files = files.filter((x) => x !== e);
        if (previewId === e.id) previewId = files.find((x) => x.status === "done")?.id ?? null;
        renderList(); renderPreview();
      });
    });
  }

  function renderPreview() {
    if (!container) return;
    const box = $("#cvPreview", container);
    const e = files.find((x) => x.id === previewId && x.status === "done");
    if (!e) { box.hidden = true; box.innerHTML = ""; return; }
    box.hidden = false;
    const pg = e.pages[previewPage] || e.pages[0];
    const rows = pg.rows.slice(0, 80);
    const n = Math.max(1, ...rows.map((r) => r.length));
    const tabs = e.pages.length > 1
      ? `<div class="cv-tabs">${e.pages.map((_, i) => `<button type="button" class="cv-tab ${i === previewPage ? "active" : ""}" data-p="${i}">Page ${i + 1}</button>`).join("")}</div>` : "";
    box.innerHTML = `
      <div class="cv-prev-head"><b>Preview</b> · ${esc(e.file.name)}${pg.ocr ? ' · <span class="cv-ocr">OCR</span>' : ""}</div>
      ${tabs}
      ${rows.length ? `<div class="cv-table-wrap"><table class="cv-table"><tbody>${rows.map((r) => `<tr>${Array.from({ length: n }, (_, i) => `<td>${esc(r[i] || "")}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`
        : `<div class="cv-empty">No text on this page.</div>`}
      ${pg.rows.length > 80 ? `<div class="cv-more">Showing the first 80 of ${pg.rows.length} rows. The download has them all.</div>` : ""}`;
    $$(".cv-tab", box).forEach((b) => b.addEventListener("click", () => { previewPage = Number(b.dataset.p); renderPreview(); }));
  }

  function render() {
    container.innerHTML = `
      <div class="cv-wrap">
        <div class="cv-head">
          <h1 class="cp-serif">PDF Converter</h1>
          <p class="cv-sub">Turn a PDF into an Excel or Word file. Files stay on this device: nothing is uploaded.</p>
        </div>

        <div class="cv-card">
          <div class="cv-format" role="radiogroup" aria-label="Convert to">
            <button type="button" role="radio" data-f="xlsx">Excel (.xlsx)</button>
            <button type="button" role="radio" data-f="docx">Word (.docx)</button>
          </div>

          <label class="cv-drop" id="cvDrop">
            <input type="file" id="cvInput" accept="application/pdf,.pdf" multiple hidden>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M7 3h7l5 5v13H7z"/><path d="M14 3v5h5"/><path d="M12 11v6m0 0l-2.5-2.5M12 17l2.5-2.5"/></svg>
            <span class="cv-drop-main">Drop PDF files here or <u>choose files</u></span>
            <span class="cv-drop-sub">Several at once is fine</span>
          </label>

          <div class="cv-opts">
            <label class="cv-opt" id="cvOneSheetWrap"><input type="checkbox" id="cvOneSheet"> All pages on one sheet</label>
            <label class="cv-opt"><input type="checkbox" id="cvOcr"> Read scanned pages (OCR, slower)</label>
          </div>
          <div class="cv-note" id="cvNote"></div>
        </div>

        <div class="cv-list" id="cvList"></div>
        <button class="cp-btn cp-btn-primary cv-all" id="cvAllBtn" type="button" hidden>Download all</button>
        <div class="cv-preview" id="cvPreview" hidden></div>

        <p class="cv-foot">Works best on PDFs made by a computer (Opera reports, exported lists). Fonts, colours and pictures are not copied, only the text and tables. Password-protected PDFs are not supported.</p>
      </div>`;

    const syncFormat = () => {
      $$(".cv-format button", container).forEach((b) => {
        const on = b.dataset.f === prefs.format;
        b.classList.toggle("active", on); b.setAttribute("aria-checked", on ? "true" : "false");
      });
      $("#cvOneSheetWrap", container).hidden = prefs.format !== "xlsx";
      renderList();
    };
    $$(".cv-format button", container).forEach((b) => b.addEventListener("click", () => { prefs.format = b.dataset.f; savePrefs(); syncFormat(); }));
    const one = $("#cvOneSheet", container), ocr = $("#cvOcr", container);
    one.checked = prefs.oneSheet; ocr.checked = prefs.ocr;
    one.addEventListener("change", () => { prefs.oneSheet = one.checked; savePrefs(); });
    ocr.addEventListener("change", () => { prefs.ocr = ocr.checked; savePrefs(); });

    const input = $("#cvInput", container), drop = $("#cvDrop", container);
    input.addEventListener("change", () => { addFiles(input.files); input.value = ""; });
    ["dragenter", "dragover"].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add("over"); }));
    ["dragleave", "drop"].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove("over"); }));
    drop.addEventListener("drop", (e) => { if (e.dataTransfer && e.dataTransfer.files.length) addFiles(e.dataTransfer.files); });
    $("#cvAllBtn", container).addEventListener("click", async () => {
      for (const e of files.filter((x) => x.status === "done")) { await download(e); await new Promise((r) => setTimeout(r, 400)); }
    });
    syncFormat();
    renderList(); renderPreview();
  }

  window.CPMountConvert = function (mountContainer) {
    container = mountContainer;
    render();
  };
})();
