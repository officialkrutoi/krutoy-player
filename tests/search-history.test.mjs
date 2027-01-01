import assert from 'node:assert/strict';
import test from 'node:test';
import { artistKey } from '../ui/artist-credits.js';
import { readSearchHistory, rememberResult, resolveResult } from '../ui/search-history.js';

const result = (kind, id, title = 'Twin') => ({ kind, id, title, detail: '' });
const track = result('track', 'C:\\A.mp3');
const other = result('track', 'C:\\B.mp3');
const album = result('album', 'a');
const artist = result('artist', 'a');
const index = { tracks: new Map([[track.id, { path: track.id, title: 'Changed' }]]),
  albums: [album], artists: [artist], artistKey };

test('text never enters history, even on legacy profile reload', () => {
  const objects = [track, album, artist];
  for (const query of ['n', '', 'z'.repeat(500), 'qpu777?!']) {
    assert.deepEqual(readSearchHistory(JSON.stringify([query])), []);
    assert.deepEqual(rememberResult(objects, query), objects);
    assert.deepEqual(readSearchHistory(JSON.stringify([query, track]), JSON.stringify(objects)), objects);
  }
});

test('recover IDs after legacy rollback or a malformed primary key', () => {
  for (const raw of [null, 'no', '{}', '["n"]']) {
    assert.deepEqual(readSearchHistory(raw, JSON.stringify([null, track, result('playlist','a'), album])), [track, album]);
  }
});

test('selected entity moves to front by kind and ID only', () => {
  const selected = rememberResult([track, album, artist], other);
  const edited = { ...track, title: 'Edited' };
  assert.deepEqual(rememberResult(selected, edited), [edited, other, album, artist]);
});

test('100 entity limit excludes legacy text', () => {
  const entries = Array.from({length:110}, (_,i)=>result('track',String(i)));
  assert.deepEqual(readSearchHistory(JSON.stringify(['n', ...entries])),entries.slice(0,100));
});

test('resolve current metadata by library key, independently of rank and display name', () => {
  assert.equal(resolveResult(track, index).title, 'Changed');
  assert.equal(resolveResult(album, index), album);
  assert.equal(resolveResult(artist, index), artist);
  assert.equal(resolveResult(other, index), undefined);
  for (const kind of ['track', 'album', 'artist', 'bad']) {
    assert.equal(resolveResult(result(kind, 'gone'), index), undefined);
  }
});

test('one unambiguous legacy key resolves, collisions never select the first match', () => {
  const merged = { ...album, aliases: ['old'] };
  const old = result('album', 'old');
  assert.equal(resolveResult(old, { ...index, albums: [merged] }), merged);
  assert.equal(resolveResult(old, { ...index, albums: [merged, { ...merged, id: 'b' }] }), undefined);
  assert.equal(resolveResult(old, { ...index, albums: [merged, old] }), old);
  const credit = { ...artist, aliases: ['Old  Name'] };
  assert.equal(resolveResult(result('artist', 'old name'), { ...index, artists: [credit] }), credit);
});
