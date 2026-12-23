'use strict';
// The Float window's room lookup and bed type (roomguide/float.js), run on the real room data.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const window = { matchMedia: () => ({ matches: false }) };
const ctx = vm.createContext({ window, URL, document: {}, localStorage: { getItem: () => null, setItem() {} } });
const run = (f) => vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'roomguide', f), 'utf8'), ctx);
run('data.js');
ctx.RBAB_DATA = window.RBAB_DATA;
run('app.js');
run('float.js');
vm.runInContext('snapshotRoomVersions(); applyVersionToData("new");', ctx);
const { lookup, bedOf } = window.CPRoomFloat;
const rooms = Object.values(window.RBAB_DATA.buildings).flatMap((b) => Object.values(b.rooms));

test('every room number finds its own room, also when pasted with spaces or commas', () => {
  for (const r of rooms) assert.equal(lookup(String(r.room)).room.room, r.room);
  assert.equal(lookup(' 2157 ').room.room, 2157);
  assert.equal(lookup('2157,2158').room.room, 2157);
});

test('part of a number, an unknown number or words find nothing', () => {
  for (const t of ['', '215', '9999', '21577', 'twin']) assert.equal(lookup(t), null, t);
});

test('posting accounts are not shown with a bed', () => {
  assert.equal(bedOf(lookup('1033').room), null);
});

test('confirmed beds win; other rooms use their bed codes', () => {
  const count = {};
  for (const r of rooms) {
    const bed = bedOf(r);
    if (r.bed) assert.equal(bed, r.bed === 'King' ? 'King bed' : 'Twin beds', String(r.room));
    else count[bed] = (count[bed] || 0) + 1;
  }
  const other = rooms.filter((r) => !r.bed && r.type !== 'PI');
  const both = other.filter((r) => r.codes.includes('KGB') && r.codes.includes('TWB')).length;
  assert.equal(count['King + twin'], both);
  assert.equal(bedOf(lookup('2060').room), 'Twin beds');
  assert.equal(bedOf(lookup('2157').room), 'King bed');
});
