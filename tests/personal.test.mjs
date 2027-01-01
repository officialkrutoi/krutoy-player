import test from 'node:test';
import assert from 'node:assert/strict';
import { personalEdits } from '../ui/personal-edits.js';
import { readFileSync } from 'node:fs';

test('manual art and fields outlive a rescan, independent of regenerated images and duplicate titles', () => {
  const a = personalEdits(null, 'art');
  const track = {path:'A', title:'Same', artist:'X',albumArtist:'X',cover:'cache'};
  const other = { ...track, path:'B' };
  const album = {id:'Y',title:'Same',tracks:[track, other]};
  const image = '1'.repeat(64)+'.jpg';
  a.set('track',track,{image, title:'Title',artist:'N',album:'Manual'});
  a.set('artist',album,{image});
  a.set('album',album,{image:'a'.repeat(64)+'.png'});
  const b = personalEdits(a.serialize(),'art');
  for(const item of album.tracks) { b.metadata(item); b.trackArt(item); }
  b.artwork(album);
  assert.equal(track.title,'Title');
  assert.equal(track.artist,'N');
  assert.equal(track.albumArtist,'N');
  assert.equal(track.album,'Manual');
  assert.equal(other.title,'Same');
  assert.equal(other.cover,'cache');
  assert.equal(track.path,'A');
  assert.equal(track.cover,b.image('artist',album));
  assert.equal(album.cover,b.image('album',album));
  assert.notEqual(track.cover,album.cover);
  b.original(track);
  assert.equal(track.cover,'cache');
  b.set('track',track,null);
  assert.equal(b.image('track',track),null);
  assert.ok(b.image('album',album));
  assert.equal(personalEdits('[["track:A",{"image":"../file.jpg"}]]','art').image('track',track),null);
});

test('backup policy covers local UI controls and excludes service keys', () => {
  const keys = new Set(readFileSync('src-tauri/src/database/profile_keys.txt','utf8').trim().split(/\s+/));
  for (const file of ['main','panels','theme','settings','normalization','motion','shortcuts','visualizer']) {
    const source = readFileSync('ui/'+file+'.js','utf8');
    for (const [,key] of source.matchAll(/preferences\.(?:get|set|remove)Item\('([^']+)'/g)) {
      assert.equal(keys.has(key), key !== 'scene-legacy-migration-warning' && !/^(?:popup-|discord-|room-)/.test(key), key);
    }
  }
  for(const key of keys) assert.doesNotMatch(key,/discord|room-|token|endpoint|telegram|popup-room/i);
});
