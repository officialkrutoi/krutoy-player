import test from 'node:test';
import assert from 'node:assert/strict';
import { PlaybackQueue } from '../ui/playback.js';

const tracks = ['a', 'b', 'c', 'd', 'e'].map(path => ({ path }));

test('whole queue loop preserves current entry, skips history and includes new additions', () => {
  const q = new PlaybackQueue(false, 'off');
  assert.equal(q.loopQueue(), undefined);
  const current = q.start(tracks.slice(0, 4), tracks[2]);
  assert.equal(q.loopQueue(), current);
  q.add(tracks[4]);
  for (const track of [tracks[3], tracks[4], tracks[2], tracks[3], tracks[4]]) {
    assert.equal(q.select(q.target(1).id).track, track);
  }
  q.stopSelectionLoop();
  assert.equal(q.target(1), undefined);
});

test('queue before playback and single track loop', () => {
  const q = new PlaybackQueue(false, 'off');
  q.add(tracks[0]);
  const first = q.loopQueue();
  q.select(first.id);
  assert.equal(q.target(1), first);
  assert.equal(q.target(-1), first);
});

test('loop selected queue rows in display order, preserve unrelated entries and repeat mode', () => {
  const q = new PlaybackQueue(false, 'one');
  q.start(tracks);
  const [b, c, d, e] = q.upcoming;
  assert.equal(q.loopSelection([], new Set([d.id, b.id])), b);
  assert.equal(q.target(-1), d);
  for (const entry of [d, b, d]) {
    assert.equal(q.target(1), entry);
    q.select(entry.id);
  }
  q.stopSelectionLoop();
  assert.equal(q.repeat, 'one');
  assert.deepEqual(q.upcoming, [c, e]);
});

test('loop only the chosen list even with shuffle and a manual tail', () => {
  const q = new PlaybackQueue(true, 'off');
  q.add(tracks[4]);
  const first = q.loopSelection(tracks.slice(1, 3));
  assert.equal(first.track, tracks[1]);
  q.select(q.target(1).id);
  assert.equal(q.target(1), first);
  q.start([tracks[0]]);
  assert.equal(q.repeat, 'off');
  assert.deepEqual(q.upcoming.map(entry => entry.track), [tracks[4]]);
});

test('stale selection leaves queue unchanged and single item wraps', () => {
  const q = new PlaybackQueue(false, 'off');
  const current = q.start(tracks);
  assert.equal(q.loopSelection([], new Set([q.upcoming[0].id, 999])), undefined);
  assert.equal(q.current, current);
  const only = q.loopSelection([tracks[1]]);
  assert.equal(q.target(1), only);
  q.select(q.upcoming[0].id);
  assert.equal(q.loopingSelection, false);
});
