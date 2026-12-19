/* CheckPoint — PDF Converter: layout logic (no DOM, no libraries).
   Turns positioned text pieces from one PDF page into lines, columns and rows,
   and builds a .docx (Word) file. Used by convert/app.js in the browser and by
   tests/convert-layout.test.js in Node.

   Input "items" are { str, x, top, w, h } in page units, top measured downward. */
(function (root) {
  "use strict";

  function median(nums) {
    if (!nums.length) return 0;
    const s = nums.slice().sort((a, b) => a - b);
    const m = s.length >> 1;
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  }

  /* ---------- lines: items whose vertical centres line up ---------- */
  function groupLines(items) {
    const pieces = items
      .filter((it) => it && typeof it.str === "string" && it.str.trim() !== "" && it.w >= 0 && it.h > 0)
      .map((it) => ({ str: it.str, x: it.x, w: it.w, h: it.h, yc: it.top + it.h / 2 }))
      .sort((a, b) => a.yc - b.yc || a.x - b.x);
    const lines = [];
    for (const p of pieces) {
      const line = lines[lines.length - 1];
      if (line && Math.abs(p.yc - line.yc) <= Math.max(1.5, 0.45 * Math.min(p.h, line.h))) {
        line.items.push(p);
        line.yc = (line.yc * (line.items.length - 1) + p.yc) / line.items.length;
        line.h = Math.max(line.h, p.h);
      } else {
        lines.push({ yc: p.yc, h: p.h, items: [p] });
      }
    }
    lines.forEach((l) => l.items.sort((a, b) => a.x - b.x));
    return lines;
  }

  /* ---------- segments: pieces close enough to be one phrase ---------- */
  function segmentLine(line) {
    const segs = [];
    for (const it of line.items) {
      const seg = segs[segs.length - 1];
      const gap = seg ? it.x - seg.x1 : Infinity;
      if (seg && gap < 0.6 * Math.max(it.h, seg.h)) {
        const needsSpace = gap > 0.12 * it.h && !/\s$/.test(seg.text) && !/^\s/.test(it.str);
        seg.text += (needsSpace ? " " : "") + it.str;
        seg.x1 = Math.max(seg.x1, it.x + it.w);
        seg.h = Math.max(seg.h, it.h);
      } else {
        segs.push({ text: it.str, x0: it.x, x1: it.x + it.w, h: it.h });
      }
    }
    segs.forEach((s) => { s.text = s.text.replace(/\s+/g, " ").trim(); });
    return segs.filter((s) => s.text !== "");
  }

  /* ---------- columns: vertical bands of the page that tabular lines share ----------
     Only lines with 2+ separate phrases are used to find the columns, so titles
     and paragraphs do not glue columns together. */
  function detectColumns(lines) {
    const tab = lines.filter((l) => l.segs.length >= 2);
    if (!tab.length) return [];
    const all = tab.flatMap((l) => l.segs);
    const minX = Math.floor(Math.min(...all.map((s) => s.x0)));
    const maxX = Math.ceil(Math.max(...all.map((s) => s.x1)));
    const width = Math.max(1, maxX - minX);
    const cover = new Array(width + 1).fill(0);
    for (const s of all) {
      for (let x = Math.floor(s.x0) - minX; x <= Math.ceil(s.x1) - minX; x++) cover[x]++;
    }
    const limit = Math.floor(0.08 * tab.length); // a few stray wide cells may cross a gap
    const minGap = Math.max(2, 0.35 * median(all.map((s) => s.h)));
    const cols = [];
    let start = null, gapRun = 0;
    for (let x = 0; x <= width; x++) {
      if (cover[x] > limit) {
        if (start === null) start = x;
        else if (gapRun >= minGap) { cols.push([start, x - gapRun - 1]); start = x; }
        gapRun = 0;
      } else if (start !== null) {
        gapRun++;
      }
    }
    if (start !== null) cols.push([start, width - gapRun]);
    return cols.map(([a, b]) => ({ x0: a + minX, x1: b + minX }));
  }

  function columnFor(seg, cols) {
    const c = (seg.x0 + seg.x1) / 2;
    let best = 0, bestD = Infinity;
    cols.forEach((col, i) => {
      const d = c < col.x0 ? col.x0 - c : c > col.x1 ? c - col.x1 : 0;
      if (d < bestD) { bestD = d; best = i; }
    });
    return best;
  }

  /* ---------- a page -> { rows, cols, lines } ----------
     rows: array of string arrays, one per text line, all the same length. */
  function pageToRows(items) {
    const lines = groupLines(items);
    lines.forEach((l) => { l.segs = segmentLine(l); });
    const used = lines.filter((l) => l.segs.length);
    const cols = detectColumns(used);
    const n = Math.max(1, cols.length);
    const pageW = cols.length ? cols[cols.length - 1].x1 - cols[0].x0 : 0;
    const rows = used.map((l) => {
      const row = new Array(n).fill("");
      if (l.segs.length === 1 && cols.length > 1) {
        const s = l.segs[0];
        // a title or sentence running across most of the table goes in the first column
        const idx = (s.x1 - s.x0) > 0.5 * pageW ? 0 : columnFor(s, cols);
        row[idx] = s.text;
      } else {
        for (const s of l.segs) {
          const i = cols.length ? columnFor(s, cols) : 0;
          row[i] = row[i] ? row[i] + " " + s.text : s.text;
        }
      }
      return row;
    });
    // drop columns that ended up empty
    const keep = [];
    for (let i = 0; i < n; i++) if (rows.some((r) => r[i] !== "")) keep.push(i);
    const trimmed = rows.map((r) => keep.map((i) => r[i]));
    return { rows: trimmed, columns: keep.length, tabularLines: used.filter((l) => l.segs.length >= 2).length };
  }

  /* ---------- cell value: numbers stay numbers ---------- */
  function toCellValue(text) {
    const t = String(text).trim();
    if (!/^[-+(]?\s*\d[\d,]*(\.\d+)?\s*\)?$/.test(t)) return t;
    if (/^0\d/.test(t.replace(/^[-+(]\s*/, ""))) return t;            // leading zero: keep as text (codes)
    if (t.includes(",") && !/^[-+(]?\s*\d{1,3}(,\d{3})+(\.\d+)?\s*\)?$/.test(t)) return t; // odd commas
    const neg = /^\(.*\)$/.test(t) || t.startsWith("-");
    const n = Number(t.replace(/[(),+\s-]/g, ""));
    if (!Number.isFinite(n)) return t;
    return neg ? -n : n;
  }

  /* ---------- Word (.docx) ---------- */
  function xmlEsc(s) {
    return String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]))
      // characters XML 1.0 does not allow
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "");
  }
  const run = (text) => `<w:r><w:t xml:space="preserve">${xmlEsc(text)}</w:t></w:r>`;
  const para = (text) => `<w:p>${text ? run(text) : ""}</w:p>`;

  function table(rows) {
    const n = Math.max(...rows.map((r) => r.length));
    const border = '<w:top w:val="single" w:sz="4" w:space="0" w:color="BFBFBF"/><w:left w:val="single" w:sz="4" w:space="0" w:color="BFBFBF"/><w:bottom w:val="single" w:sz="4" w:space="0" w:color="BFBFBF"/><w:right w:val="single" w:sz="4" w:space="0" w:color="BFBFBF"/><w:insideH w:val="single" w:sz="4" w:space="0" w:color="BFBFBF"/><w:insideV w:val="single" w:sz="4" w:space="0" w:color="BFBFBF"/>';
    let xml = `<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblBorders>${border}</w:tblBorders><w:tblLayout w:type="autofit"/></w:tblPr><w:tblGrid>`;
    for (let i = 0; i < n; i++) xml += '<w:gridCol w:w="1000"/>';
    xml += "</w:tblGrid>";
    for (const r of rows) {
      xml += "<w:tr>";
      for (let i = 0; i < n; i++) xml += `<w:tc><w:tcPr><w:tcW w:w="0" w:type="auto"/></w:tcPr>${para(r[i] || "")}</w:tc>`;
      xml += "</w:tr>";
    }
    return xml + "</w:tbl>";
  }

  /* pages: [{ rows }] from pageToRows. Lines with 2+ filled cells that follow each
     other become a Word table; everything else becomes ordinary paragraphs. */
  function documentXml(pages) {
    let body = "";
    pages.forEach((pg, pi) => {
      if (pi > 0) body += '<w:p><w:r><w:br w:type="page"/></w:r></w:p>';
      let block = [];
      const flush = () => {
        if (block.length >= 2) body += table(block) + "<w:p/>";
        else block.forEach((r) => { body += para(r.filter(Boolean).join("    ")); });
        block = [];
      };
      for (const r of pg.rows) {
        if (r.filter((c) => c !== "").length >= 2) block.push(r);
        else { flush(); body += para(r.filter(Boolean).join(" ")); }
      }
      flush();
      if (!pg.rows.length) body += para("");
    });
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' + body +
      '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="709" w:footer="709" w:gutter="0"/></w:sectPr>' +
      "</w:body></w:document>";
  }

  /* minimal zip writer (stored, no compression) — enough for a .docx */
  const CRC_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
    return t;
  })();
  function crc32(bytes) {
    let c = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }
  function zip(files) { // files: [{ name, data: string }]
    const enc = new TextEncoder();
    const parts = [], central = [];
    let offset = 0;
    const u16 = (v) => [v & 255, (v >>> 8) & 255];
    const u32 = (v) => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255];
    for (const f of files) {
      const name = enc.encode(f.name), data = enc.encode(f.data), crc = crc32(data);
      const common = [...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0x21), ...u32(crc), ...u32(data.length), ...u32(data.length), ...u16(name.length), ...u16(0)];
      const local = new Uint8Array([...u32(0x04034b50), ...common]);
      parts.push(local, name, data);
      central.push(new Uint8Array([...u32(0x02014b50), ...u16(20), ...common, ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(offset)]), name);
      offset += local.length + name.length + data.length;
    }
    const cdSize = central.reduce((n, p) => n + p.length, 0);
    const end = new Uint8Array([...u32(0x06054b50), ...u16(0), ...u16(0), ...u16(files.length), ...u16(files.length), ...u32(cdSize), ...u32(offset), ...u16(0)]);
    const all = [...parts, ...central, end];
    const out = new Uint8Array(all.reduce((n, p) => n + p.length, 0));
    let o = 0;
    for (const p of all) { out.set(p, o); o += p.length; }
    return out;
  }

  function buildDocx(pages) {
    return zip([
      { name: "[Content_Types].xml", data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>' },
      { name: "_rels/.rels", data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>' },
      { name: "word/document.xml", data: documentXml(pages) },
    ]);
  }

  const api = { groupLines, segmentLine, detectColumns, pageToRows, toCellValue, documentXml, buildDocx, crc32 };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.CPConvertLayout = api;
})(typeof window !== "undefined" ? window : globalThis);
