export class PlaybackQueue {
  entries = [];
  position = -1;
  #nextId = 0;
  #original = [];
  #lastShuffleStart;
  #playedThisCycle = new Set();
  #cycleLast;
  get loopingSelection() {
    return this.repeat !== 'off';
  }

  loopQueue() {
    return this.setRepeat('all');
  }

  setRepeat(mode) {
    const changed = this.repeat !== mode;
    this.repeat = mode;
    if (!this.loopingSelection || !this.entries.length) {
      if (changed) this.#resetCycle();
      return;
    }
    // Keep only the playing row and the visible queue. Earlier rows belong to history.
    if (this.position > 0) {
      this.entries = this.entries.slice(this.position);
      this.position = 0;
      const live = new Set(this.entries.map(entry => entry.id));
      this.#original = this.#original.filter(id => live.has(id));
    }

    if (changed) this.#resetCycle();
    return this.entries[0];
  }

  loopSelection(tracks, ids = new Set()) {
    const picked = ids.size ? this.entries.filter((entry, index) => index >= this.position && ids.has(entry.id)) : [];
    if (ids.size !== picked.length || picked.some(entry => entry.track.roomTransfer) || (!tracks.length && !picked.length)) return;
    this.entries = picked.length ? picked : tracks.map(track => this.#entry(track, false));
    this.#original = this.entries.map(entry => entry.id);
    this.position = 0;
    this.setRepeat(this.entries.length === 1 ? 'one' : 'all');
    this.#resetCycle();
    return this.current;
  }

  constructor(shuffle, repeat) {
    this.shuffle = shuffle;
    this.repeat = repeat;
  }

  snapshot() {
    return {
      entries: this.entries.map(({ id, track, manual }) => ({ id, track, manual })),
      position: this.position, repeat: this.repeat, shuffle: this.shuffle,
      original: [...this.#original], played: [...this.#playedThisCycle], cycleLast: this.#cycleLast,
    };
  }

  restoreSnapshot(state) {
    this.entries = state.entries.map(entry => ({ ...entry }));
    this.position = state.position;
    this.repeat = state.repeat;
    this.shuffle = state.shuffle;
    this.#original = [...state.original];
    this.#playedThisCycle = new Set(state.played);
    this.#cycleLast = state.cycleLast;
  }

  get current() {
    return this.entries[this.position];
  }

  get upcoming() {
    return this.entries.slice(this.position + 1);
  }

  start(tracks, track) {
    if (!track) {
      if (!tracks.length) return undefined;
      track = tracks[0];
      if (this.shuffle) {
        const candidates = tracks.filter(item => item.path !== this.#lastShuffleStart);
        const choices = candidates.length ? candidates : tracks;
        track = choices[Math.floor(Math.random() * choices.length)];
        this.#lastShuffleStart = track.path;
      }
    }
    const pending = this.loopingSelection ? [] : this.upcoming.filter(entry => entry.manual);
    this.entries = tracks.map(item => this.#entry(item, false));
    this.position = this.entries.findIndex(entry => entry.track === track);
    this.entries.push(...pending);
    this.#original = this.entries.map(entry => entry.id);
    if (this.shuffle) {
      const [current] = this.entries.splice(this.position, 1);
      this.entries.unshift(current);
      this.position = 0;
      this.#shuffleUpcoming();
    }
    if (this.loopingSelection && this.position > 0) this.select(this.current.id);
    this.#resetCycle();
    return this.current;
  }

  restore(current, upcoming) {
    this.entries = [this.#entry(current, false), ...upcoming.map(([track, manual]) => this.#entry(track, manual))];
    this.position = 0;
    this.#original = this.entries.map(entry => entry.id);
    this.#resetCycle();
    return this.current;
  }

  add(track, playNext = false) {
    const position = playNext ? this.position + 1 : this.entries.length;
    this.insert([track], position);
  }

  prependUpcoming(tracks) {
    this.insert(tracks, this.position + 1);
  }

  prependHistory(tracks) {
    if (!this.current || !tracks.length) return;
    const entries = tracks.map(track => this.#entry(track, false));
    this.entries.unshift(...entries);
    this.#original.unshift(...entries.map(entry => entry.id));
    this.position += entries.length;
  }

  beforeCurrent(track) {
    if (!this.current) {
      this.insert([track], 0);
      return this.entries[0];
    }
    const previous = this.entries[this.position - 1];
    if (previous?.track === track) return previous;
    const entry = this.#entry(track, false);
    const originalPosition = this.#original.indexOf(this.current.id);
    this.#original.splice(originalPosition, 0, entry.id);
    this.entries.splice(this.position, 0, entry);
    return entry;
  }

  insert(tracks, position = this.entries.length, manual = true) {
    const entries = tracks.map(track => this.#entry(track, manual));
    const neighbor = this.entries[position];
    this.entries.splice(position, 0, ...entries);
    const originalPosition = neighbor ? this.#original.indexOf(neighbor.id) : this.#original.length;
    this.#original.splice(originalPosition, 0, ...entries.map(entry => entry.id));
  }

  appendCollection(tracks) {
    const queued = new Set(this.entries.slice(Math.max(0, this.position)).map(entry => entry.track.path));
    const additions = [];
    for (const track of tracks) {
      if (queued.has(track.path)) continue;
      queued.add(track.path);
      additions.push(track);
    }
    if (!additions.length) return 0;
    const start = this.entries.length;
    this.insert(additions, start, false);
    if (this.shuffle) this.#shuffleFrom(start);
    return additions.length;
  }

  select(id) {
    const position = this.entries.findIndex(entry => entry.id === id);
    if (position < 0) return undefined;
    if (this.loopingSelection && position > 0) {
      this.entries = this.entries.slice(position).concat(this.entries.slice(0, position));
      this.position = 0;
    } else this.position = position;
    this.#recordCycleEntry();
    return this.current;
  }

  remove(id) {
    this.removeUpcoming(new Set([id]));
  }

  removeCurrent(id) {
    if (this.current?.id !== id) return;
    this.entries.splice(this.position, 1);
    this.position--;
    this.#forgetRemoved(new Set([id]));
    return this.upcoming.find(entry => entry.track.roomTransfer?.state !== 'error');
  }

  removeUpcoming(ids) {
    const removed = new Set(this.upcoming.filter(entry => ids.has(entry.id)).map(entry => entry.id));
    if (!removed.size) return;
    this.#replaceUpcoming(this.upcoming.filter(entry => !removed.has(entry.id)));
    this.#forgetRemoved(removed);
  }

  removeOtherEntries(ids) {
    const current = this.current;
    const removed = new Set(this.entries.filter(entry => entry !== current && ids.has(entry.id)).map(entry => entry.id));
    if (!removed.size) return;
    this.entries = this.entries.filter(entry => !removed.has(entry.id));
    this.position = current ? this.entries.indexOf(current) : -1;
    this.#forgetRemoved(removed);
  }

  #forgetRemoved(removed) {
    this.#original = this.#original.filter(id => !removed.has(id));
    for (const id of removed) this.#playedThisCycle.delete(id);
    if (removed.has(this.#cycleLast)) this.#cycleLast = Array.from(this.#playedThisCycle).at(-1);
  }

  clearUpcoming() {
    this.setRepeat('off');
    this.entries = this.current ? [this.current] : [];
    this.position = this.entries.length - 1;
    this.#original = this.entries.map(entry => entry.id);
  }

  moveBeside(id, anchorId, after) {
    return this.moveGroupBeside(new Set([id]), anchorId, after);
  }

  moveGroupBeside(ids, anchorId, after) {
    const upcoming = this.upcoming;
    const moved = upcoming.filter(entry => ids.has(entry.id));
    if (!moved.length || ids.has(anchorId)) return [];
    const remaining = upcoming.filter(entry => !ids.has(entry.id));
    const anchor = remaining.findIndex(entry => entry.id === anchorId);
    if (anchor < 0) return [];
    remaining.splice(anchor + Number(after), 0, ...moved);
    this.#replaceUpcoming(remaining);
    const orderedIds = moved.map(entry => entry.id);
    const movedIds = new Set(orderedIds);
    this.#original = this.#original.filter(id => !movedIds.has(id));
    this.#original.splice(this.#original.indexOf(anchorId) + Number(after), 0, ...orderedIds);
    return orderedIds;
  }

  target(step) {
    if (this.loopingSelection) {
      const size = this.entries.length;
      for (let i = 1; i <= size; i++) {
        const entry = this.entries[(this.position + step * i + size) % size];
        if (entry.track.roomTransfer?.state !== 'error') return entry;
      }
      return;
    }
    return this.entries[this.position + step];
  }

  next() {
    const next = this.target(1);
    if (!this.shuffle || this.repeat !== 'all' || !this.current || this.current.id !== this.#cycleLast) return next;

    const playable = this.entries.filter(entry => entry.track.roomTransfer?.state !== 'error');
    if (playable.length < 2 || playable.some(entry => !this.#playedThisCycle.has(entry.id))) return next;

    // At the end of a full pass each playable entry already has a place in the previous order.
    const playableIds = new Set(playable.map(entry => entry.id));
    const previous = [...this.#playedThisCycle].filter(id => playableIds.has(id));
    this.#shuffleFrom(0, playable);
    if (playable.length > 2 && playable[0] === this.current) {
      const other = 1 + Math.floor(Math.random() * (playable.length - 1));
      [playable[0], playable[other]] = [playable[other], playable[0]];
    }
    if (playable.every((entry, index) => entry.id === previous[index])) {
      const last = playable.length - 1;
      [playable[last - 1], playable[last]] = [playable[last], playable[last - 1]];
    }
    // Leave the queue intact if the next entry still has to finish transferring.
    if (playable[0].track.roomTransfer) return next;
    this.entries = [...playable, ...this.entries.filter(entry => !playableIds.has(entry.id))];
    this.position = 0;
    this.#resetCycle();
    return this.current;
  }

  toggleShuffle() {
    this.shuffle = !this.shuffle;
    if (this.shuffle) {
      this.#shuffleUpcoming();
    } else {
      const rank = new Map(this.#original.map((id, index) => [id, index]));
      this.#replaceUpcoming(this.upcoming.sort((a, b) => rank.get(a.id) - rank.get(b.id)));
    }
    this.#resetCycle();
  }

  #resetCycle() {
    this.#playedThisCycle.clear();
    this.#cycleLast = undefined;
    this.#recordCycleEntry();
  }

  #recordCycleEntry() {
    if (this.shuffle && this.repeat === 'all' && this.current && !this.#playedThisCycle.has(this.current.id)) {
      this.#playedThisCycle.add(this.current.id);
      this.#cycleLast = this.current.id;
    }
  }

  #entry(track, manual) {
    return { id: this.#nextId++, track, manual };
  }

  #replaceUpcoming(entries) {
    this.entries = [...this.entries.slice(0, this.position + 1), ...entries];
  }

  #shuffleUpcoming() {
    this.#shuffleFrom(this.position + 1);
  }

  #shuffleFrom(start, entries = this.entries) {
    for (let index = entries.length - 1; index > start; index--) {
      const other = start + Math.floor(Math.random() * (index - start + 1));
      [entries[index], entries[other]] = [entries[other], entries[index]];
    }
  }
}
