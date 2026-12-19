import test from 'node:test';
import assert from 'node:assert/strict';
import { EditHistory } from '../ui/edit-history.js';
import { PlaybackQueue } from '../ui/playback.js';

test('undo and redo run in order and branching disposes only abandoned edits', async () => {
  const history = new EditHistory();
  const events = [];
  const add = name => history.record(name, redo => events.push([name, redo]), () => events.push(['drop', name]));
  add('queue');
  add('file');
  await history.step();
  await history.step();
  await history.step(true);
  add('pin');
  assert.equal(await history.step(true), undefined);
  assert.deepEqual(events, [['file', false], ['queue', false], ['queue', true], ['drop', 'file']]);
});

test('file conflict leaves the edit available, concurrent undo cannot double-apply it', async () => {
  const history = new EditHistory();
  let called = 0;
  history.record('file', async () => { if (!called++) throw Error('conflict'); });
  await assert.rejects(history.step(), /conflict/);
  const retry = history.step();
  assert.equal(await history.step(), undefined);
  assert.equal(await retry, 'file');
  assert.equal(called, 2);
  assert.equal(await history.step(true), 'file');
});

test('history releases discarded handles after 50 changes', async () => {
  const history = new EditHistory();
  const dropped = [];
  for (let i = 0; i < 53; ++i) history.record(i, () => {}, () => dropped.push(i));
  assert.deepEqual(dropped, [0, 1, 2]);
  for (let i = 52; i >= 3; --i) assert.equal(await history.step(), i);
  assert.equal(await history.step(), undefined);
});

test('queue snapshot restores IDs, duplicate entries, cycle and pre-shuffle order', () => {
  const queue = new PlaybackQueue(false, 'all');
  const tracks = ['a', 'b', 'c', 'd'].map(path => ({ path }));
  queue.start(tracks, tracks[0]);
  queue.prependUpcoming([tracks[1], tracks[1]]);
  const original = queue.entries.map(e => e.id);
  queue.toggleShuffle();
  const snapshot = queue.snapshot();
  queue.clearUpcoming();
  queue.current.manual = true;
  queue.restoreSnapshot(snapshot);
  assert.deepEqual(queue.snapshot(), snapshot);
  assert.equal(queue.current.manual, false);
  assert.equal(queue.repeat, 'all');
  queue.toggleShuffle();
  assert.deepEqual(queue.entries.map(e => e.id), original);
  queue.removeCurrent(queue.current.id);
  queue.restoreSnapshot(snapshot);
  assert.deepEqual(queue.snapshot(), snapshot);
});
