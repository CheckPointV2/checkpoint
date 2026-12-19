'use strict';
// PDF Converter: table detection, number handling and the Word file builder.
const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../convert/layout.js');

// helper: a text piece at (x, top) with font size h; width ~ 0.5em per character
const piece = (str, x, top, h = 10) => ({ str, x, top, w: str.length * h * 0.5, h });

test('rebuilds a simple table: header + rows, columns aligned', () => {
  const items = [];
  const cols = [40, 120, 300, 420];
  const data = [['Room', 'Guest', 'Arrival', 'Nights'], ['2003', 'Smith John', '20/12/2026', '3'], ['2158', 'Al Mansouri', '21/12/2026', '12']];
  data.forEach((row, r) => row.forEach((cell, c) => items.push(piece(cell, cols[c], 100 + r * 18))));
  const { rows, columns } = L.pageToRows(items);
  assert.equal(columns, 4);
  assert.deepEqual(rows, data);
});

test('words of one cell that come as separate pieces stay together', () => {
  const items = [piece('Room', 40, 100), piece('Guest', 120, 100), piece('Al', 40, 118), piece('Mansouri', 52, 118), piece('Smith', 120, 118)];
  // "Al" + "Mansouri" are 2pt apart: one phrase; then a big gap to "Smith"
  const { rows } = L.pageToRows(items);
  assert.deepEqual(rows[1], ['Al Mansouri', 'Smith']);
});

test('a wide title line does not break the columns and lands in the first column', () => {
  const items = [piece('IN-HOUSE GUESTS REPORT  RIXOS BAB AL BAHR  ALL BUILDINGS', 40, 60, 12)];
  [['2003', 'KGA', '2'], ['2005', 'DBA', '1']].forEach((row, r) => row.forEach((cell, c) => items.push(piece(cell, [40, 200, 380][c], 100 + r * 18))));
  const { rows, columns } = L.pageToRows(items);
  assert.equal(columns, 3);
  assert.equal(rows[0][0], 'IN-HOUSE GUESTS REPORT RIXOS BAB AL BAHR ALL BUILDINGS');
  assert.deepEqual(rows[1], ['2003', 'KGA', '2']);
});

test('pieces on the same line with slightly different baselines are one line', () => {
  const items = [piece('2003', 40, 100), piece('KGA', 200, 101.5), piece('Twin', 300, 99)];
  assert.equal(L.pageToRows(items).rows.length, 1);
});

test('numbers stay numbers, codes and dates stay text', () => {
  assert.equal(L.toCellValue('2003'), 2003);
  assert.equal(L.toCellValue('1,234.50'), 1234.5);
  assert.equal(L.toCellValue('-12'), -12);
  assert.equal(L.toCellValue('(400)'), -400);
  assert.equal(L.toCellValue('0123'), '0123');
  assert.equal(L.toCellValue('20/12/2026'), '20/12/2026');
  assert.equal(L.toCellValue('12:30'), '12:30');
  assert.equal(L.toCellValue('1,2,3'), '1,2,3');
  assert.equal(L.toCellValue('KGA'), 'KGA');
});

test('Word file: valid zip with the three required parts, tables and page breaks', () => {
  const pages = [
    { rows: [['Arrivals'], ['Room', 'Guest'], ['2003', 'Smith & Co <VIP>']] },
    { rows: [['Page two text']] },
  ];
  const xml = L.documentXml(pages);
  assert.match(xml, /<w:tbl>/);
  assert.match(xml, /Smith &amp; Co &lt;VIP&gt;/);
  assert.match(xml, /<w:br w:type="page"\/>/);
  const bytes = L.buildDocx(pages);
  const text = Buffer.from(bytes).toString('latin1');
  assert.equal(text.slice(0, 4), 'PK\u0003\u0004');
  for (const part of ['[Content_Types].xml', '_rels/.rels', 'word/document.xml']) assert.ok(text.includes(part), part);
  assert.ok(text.includes('PK\u0005\u0006'), 'zip end record');
});

test('crc32 matches the standard value', () => {
  assert.equal(L.crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
});
