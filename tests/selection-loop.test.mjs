import test from 'node:test';
import assert from 'node:assert/strict';
import { PlaybackQueue } from '../ui/playback.js';

const tracks = ['a', 'b', 'c', 'd', 'e'].map(path => ({ path }));

test('whole queue loop preserves current and rotates upcoming entries without history', () => {
  const q = new PlaybackQueue(false, 'off');
  assert.equal(q.loopQueue(), undefined);
  q.setRepeat('off');
  const current = q.start(tracks.slice(0, 4), tracks[2]);
  const [next] = q.upcoming;
  assert.equal(q.loopQueue(), current);
  q.add(tracks[4]);
  const added = q.upcoming.at(-1);

  assert.equal(q.select(next.id), next);
  assert.deepEqual(q.upcoming, [added, current]);
  assert.equal(q.target(-1), current);
  assert.equal(q.select(added.id), added);
  assert.deepEqual(q.upcoming, [current, next]);
  assert.equal(q.select(current.id), current);
  assert.deepEqual(q.upcoming, [next, added]);
});

test('queue before playback and single track loop', () => {
  const q = new PlaybackQueue(false, 'off');
  q.add(tracks[0]);
  const first = q.loopQueue();
  assert.equal(q.select(first.id), first);
  assert.equal(q.target(1), first);
  assert.equal(q.target(-1), first);
});

test('loop selected queue rows in display order and discard unrelated entries', () => {
  const q = new PlaybackQueue(false, 'one');
  q.start(tracks);
  const [b, , d] = q.upcoming;
  assert.equal(q.loopSelection([], new Set([d.id, b.id])), b);
  assert.deepEqual(q.entries, [b, d]);
  assert.equal(q.target(-1), d);
  for (const entry of [d, b, d]) {
    assert.equal(q.target(1), entry);
    assert.equal(q.select(entry.id), entry);
    assert.equal(q.entries[0], entry);
  }
  assert.equal(q.repeat, 'all');
});

test('loop from the chosen list replaces the queue, including its manual tail', () => {
  const q = new PlaybackQueue(true, 'off');
  q.add(tracks[4]);
  const first = q.loopSelection(tracks.slice(1, 3));
  assert.equal(first.track, tracks[1]);
  assert.deepEqual(q.entries.map(entry => entry.track), tracks.slice(1, 3));
  q.select(q.target(1).id);
  assert.equal(q.target(1), first);
  q.start([tracks[0]]);
  assert.equal(q.loopingSelection, true);
  assert.deepEqual(q.upcoming, []);
});

test('ordinary insertion joins a selection loop and jumping rotates all passed entries', () => {
  const q = new PlaybackQueue(false, 'off');
  const first = q.loopSelection(tracks.slice(0, 3));
  const [second, third] = q.upcoming;
  q.add(tracks[3]);
  q.add(tracks[4], true);
  const [insertedNext, , , insertedLast] = q.upcoming;

  q.select(third.id);
  assert.equal(q.current, third);
  assert.deepEqual(q.upcoming, [insertedLast, first, insertedNext, second]);
  assert.equal(q.target(1), insertedLast);
  assert.equal(q.target(-1), second);
  assert.equal(q.select(insertedNext.id), insertedNext);
  assert.deepEqual(q.upcoming, [second, third, insertedLast, first]);
  assert.equal(q.loopingSelection, true);
});

test('mode changes preserve rotated queue and current entry', () => {
  const q = new PlaybackQueue(false, 'off');
  const first = q.loopSelection(tracks.slice(0, 2));
  const [second] = q.upcoming;
  q.select(second.id);
  for (let i = 0; i < 20; i++) {
    for (const mode of ['one', 'off', 'all']) {
      q.setRepeat(mode);
      assert.equal(q.current, second);
      assert.deepEqual(q.entries, [second, first]);
      assert.equal(q.target(-1), mode === 'off' ? undefined : first);
      assert.equal(q.loopingSelection, mode !== 'off');
    }
  }
});

test('restore preserves order with shuffle and repeat enabled', () => {
  const q = new PlaybackQueue(true, 'one');
  q.restore(tracks[2], [[tracks[1], true], [tracks[0], false]]);
  assert.deepEqual(q.upcoming.map(e => [e.track, e.manual]), [[tracks[1], true], [tracks[0], false]]);
  assert.equal(q.current.track, tracks[2]);
});

test('stale selection leaves queue unchanged and clearing a single-item loop disables it', () => {
  const q = new PlaybackQueue(false, 'off');
  const current = q.start(tracks);
  const upcoming = q.upcoming;
  assert.equal(q.loopSelection([], new Set([upcoming[0].id, 999])), undefined);
  assert.equal(q.current, current);
  assert.deepEqual(q.upcoming, upcoming);

  const only = q.loopSelection([tracks[1]]);
  assert.equal(q.target(1), only);
  q.clearUpcoming();
  assert.equal(q.loopingSelection, false);
  assert.equal(q.current, only);
  assert.equal(q.target(1), undefined);
});

test('shuffle and repeat all change the order only after a full pass', t => {
  const random = t.mock.method(Math, 'random', () => 0);
  const q = new PlaybackQueue(true, 'all');
  q.loopSelection(tracks.slice(0, 4));
  const firstPass = [...q.entries];

  for (const entry of firstPass.slice(1)) {
    assert.equal(q.next(), entry);
    q.select(entry.id);
  }
  const boundaryOrder = [...q.entries];
  assert.equal(q.target(1), firstPass[0]);
  assert.equal(q.target(-1), firstPass.at(-2));
  assert.deepEqual(q.entries, boundaryOrder);
  assert.equal(random.mock.callCount(), 0);

  const secondPass = [q.next()];
  assert.notEqual(secondPass[0], firstPass.at(-1));
  q.select(secondPass[0].id);
  for (let i = 1; i < firstPass.length; i++) {
    const entry = q.next();
    secondPass.push(q.select(entry.id));
  }
  assert.equal(secondPass.length, new Set(secondPass).size);
  assert.deepEqual(new Set(secondPass), new Set(firstPass));
  assert.notDeepEqual(secondPass, firstPass);
});

test('next leaves the queue in place with shuffle and repeat off or one', t => {
  const random = t.mock.method(Math, 'random', () => 0);
  for (const mode of ['off', 'one']) {
    const q = new PlaybackQueue(true, mode);
    q.restore(tracks[0], tracks.slice(1, 4).map(track => [track, false]));
    for (const entry of q.upcoming) q.select(entry.id);
    const order = [...q.entries];
    assert.equal(q.next(), mode === 'off' ? undefined : q.target(1));
    assert.deepEqual(q.entries, order);
  }
  assert.equal(random.mock.callCount(), 0);
});

test('removing the playing entry advances to its successor without requeuing it', () => {
  for (const mode of ['off', 'one', 'all']) {
    const q = new PlaybackQueue(false, mode);
    q.start(tracks.slice(0, 3));
    const [first, removed, successor] = q.entries;
    q.select(removed.id);
    assert.equal(q.removeCurrent(removed.id), successor);
    assert.equal(q.select(successor.id), successor);
    assert.equal(q.current, successor);
    assert.equal(q.target(-1), first);
    assert.equal(q.target(1), mode === 'off' ? undefined : first);
    assert.deepEqual(new Set(q.entries), new Set([first, successor]));
  }
});

test('deleting files removes past and future occurrences while preserving current playback', () => {
  const q = new PlaybackQueue(false, 'off');
  q.start([tracks[0], tracks[1], tracks[0], tracks[2]]);
  const [past, current, repeated, next] = q.entries;
  q.select(current.id);
  q.removeOtherEntries(new Set([past.id, repeated.id]));
  assert.equal(q.current, current);
  assert.deepEqual(q.entries, [current, next]);
  assert.equal(q.target(-1), undefined);
  assert.equal(q.target(1), next);
  q.setRepeat('all');
  assert.equal(q.select(next.id), next);
  assert.equal(q.target(1), current);
});

test('prepend full collections without replacing playback, history or pending entries', () => {
  for (const repeat of ['off', 'one', 'all']) {
    const queue = new PlaybackQueue(false, repeat);
    const current = queue.start(tracks.slice(0, 3), tracks[1]);
    const history = queue.entries.slice(0, queue.position);
    queue.insert(Array.from({ length: 30 }, () => tracks[4]));
    const tail = queue.upcoming;
    const album = tracks.slice(0, 3);
    const playlist = [tracks[4], tracks[3]];
    queue.prependUpcoming(album);
    queue.prependUpcoming(playlist);
    assert.equal(queue.current, current);
    assert.equal(queue.repeat, repeat);
    assert.deepEqual(queue.entries.slice(0, queue.position), history);
    assert.deepEqual(queue.upcoming.slice(0, 5).map(e => e.track), [...playlist, ...album]);
    assert.deepEqual(queue.upcoming.slice(5), tail);
    assert.equal(queue.next().track, playlist[0]);
    assert.equal(new Set(queue.entries.map(e => e.id)).size, queue.entries.length);
  }
});

test('prepend works before playback and preserves order with shuffle enabled', () => {
  const queue = new PlaybackQueue(true, 'off');
  queue.prependUpcoming(tracks);
  assert.equal(queue.current, undefined);
  assert.deepEqual(queue.upcoming.map(e => e.track), tracks);
  queue.select(queue.next().id);
  queue.prependUpcoming(tracks);
  assert.deepEqual(queue.upcoming.slice(0, tracks.length).map(e => e.track), tracks);
});
