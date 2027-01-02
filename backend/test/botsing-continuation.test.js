const test = require('node:test');
const assert = require('node:assert/strict');
const { openingPlaylist, continuationPlaylist } = require('../src/botsing-continuation');

const url = n => `/voice-data/loto-voice-hatnoitiep-${n}.mp3`;

const maygira = '/voice-data/loto-voice-maygira.mp3';

test('opening plays zero, one and maygira once each, in that order', () => {
  assert.deepEqual(openingPlaylist(() => true), [url(0), url(1), maygira]);
  assert.deepEqual(openingPlaylist(file => file !== 'loto-voice-hatnoitiep-1.mp3'), [url(0), maygira]);
});

test('only multiples of four play a single two-or-three clip instead of maygira', () => {
  for (const n of [4, 8, 12, 16]) {
    assert.deepEqual(continuationPlaylist(n, () => true, () => 0), [url(2)]);
    assert.deepEqual(continuationPlaylist(n, () => true, () => 0.99), [url(3)]);
  }
  for (const n of [1, 2, 3, 5, 6, 7, 9, 13]) {
    assert.deepEqual(continuationPlaylist(n, () => true, () => 0.99), [maygira, maygira, maygira]);
  }
  assert.deepEqual(continuationPlaylist(4, file => file.endsWith('-3.mp3')), [url(3)]);
  assert.deepEqual(continuationPlaylist(4, file => file.includes('maygira'), () => 0.5), [maygira, maygira]);
  assert.deepEqual(continuationPlaylist(5, () => false), []);
});
