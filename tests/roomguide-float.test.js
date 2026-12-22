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
