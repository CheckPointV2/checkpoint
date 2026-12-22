'use strict';
// The Float window's room lookup (roomguide/float.js), run on the real room data.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const window = { matchMedia: () => ({ matches: false }) };
const ctx = vm.createContext({ window, document: {}, localStorage: { getItem: () => null, setItem() {} } });
const run = (f) => vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'roomguide', f), 'utf8'), ctx);
run('data.js');
ctx.RBAB_DATA = window.RBAB_DATA;
run('app.js');
run('float.js');
vm.runInContext('snapshotRoomVersions(); applyVersionToData("new");', ctx);
const lookup = window.CPRoomFloatLookup;
const nums = (q) => Array.from(lookup(q).list, (m) => m.room.room);

test('every full room number opens that room', () => {
  for (const b of Object.values(window.RBAB_DATA.buildings)) {
    for (const r of Object.values(b.rooms)) assert.equal(lookup(String(r.room)).exact.room.room, r.room);
  }
  assert.equal(lookup(' 2157 ').exact.room.icCode, 'D3B');
});

test('part of a number lists the rooms that start with it', () => {
  const list = nums('215');
  assert.ok(list.length > 1 && list.every((n) => String(n).startsWith('215')));
});

test('several pasted numbers list just those rooms', () => {
  assert.deepEqual(nums('2157,2158').sort(), [2157, 2158]);
  assert.deepEqual(nums('2157 9999'), [2157]);
});

test('words search type, bed and connection', () => {
  assert.equal(nums('twin dba').length, 19);
  assert.equal(nums('D3B').length, 18);
  assert.equal(nums('phy').length, 106);
});

test('empty or unknown text finds nothing', () => {
  assert.equal(nums('').length, 0);
  assert.equal(nums('9999').length, 0);
  assert.equal(nums('zzz').length, 0);
});

test('words also search view, balcony and connection, without false matches', () => {
  const rooms = Object.values(window.RBAB_DATA.buildings).flatMap((b) => Object.values(b.rooms));
  const withCode = (...c) => rooms.filter((r) => c.some((k) => r.codes.includes(k))).length;
  assert.equal(nums('balcony').length, withCode('BAL', 'S'));
  assert.equal(nums('no balcony').length, withCode('NBA'));
  assert.equal(nums('terrace').length, withCode('TER'));
  assert.equal(nums('interconnecting').length, 36);
  assert.equal(nums('twin').length, 63);              // same as the guide's own search
  assert.equal(nums('twin beds dba').length, 19);
  assert.equal(nums('room').length, 0);
});

test('room facts: every room lists each code once, and confirmed beds win', () => {
  const facts = window.CPRoomFloatFacts;
  const skip = new Set(['KGB', 'TWB', 'INT', 'ZMR', 'AMJ', 'MRM', 'GRD', '1ST', '2ND', '3RD', '4TH', '5TH', '6TH', '7TH', '8TH']);
  for (const b of Object.values(window.RBAB_DATA.buildings)) {
    for (const r of Object.values(b.rooms)) {
      const f = facts(r);
      const shown = Array.from(f.lines).flatMap((l) => Array.from(l.codes)).sort();
      assert.deepEqual(shown, Array.from(r.codes).filter((c) => !skip.has(c)).sort(), String(r.room));
      if (r.bed) assert.equal(f.bed, r.bed === 'King' ? 'King bed' : 'Twin beds', String(r.room));
    }
  }
  assert.equal(facts(lookup('2157').exact.room).bed, 'King bed');
});
