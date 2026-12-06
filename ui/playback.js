export class PlaybackQueue {
  entries = [];
  position = -1;
  #nextId = 0;
  #original = [];
  #lastShuffleStart;

  constructor(shuffle, repeat) {
    this.shuffle = shuffle;
    this.repeat = repeat;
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
    const pending = this.upcoming.filter(entry => entry.manual);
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
    return this.current;
  }

  add(track, playNext = false) {
    const position = playNext ? this.position + 1 : this.entries.length;
    this.insert([track], position);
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

  insert(tracks, position = this.entries.length) {
    const entries = tracks.map(track => this.#entry(track, true));
    const neighbor = this.entries[position];
    this.entries.splice(position, 0, ...entries);
    const originalPosition = neighbor ? this.#original.indexOf(neighbor.id) : this.#original.length;
    this.#original.splice(originalPosition, 0, ...entries.map(entry => entry.id));
  }

  select(id) {
    const position = this.entries.findIndex(entry => entry.id === id);
    if (position < 0) return undefined;
    this.position = position;
    return this.current;
  }

  remove(id) {
    this.removeUpcoming(new Set([id]));
  }

  removeUpcoming(ids) {
    const removed = new Set(this.upcoming.filter(entry => ids.has(entry.id)).map(entry => entry.id));
    if (!removed.size) return;
    this.#replaceUpcoming(this.upcoming.filter(entry => !removed.has(entry.id)));
    this.#original = this.#original.filter(id => !removed.has(id));
  }

  clearUpcoming() {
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
    const next = this.position + step;
    if (this.entries[next]) return this.entries[next];
    if (this.repeat !== 'all' || !this.current) return undefined;
    return step > 0 ? this.entries[0] : this.entries.at(-1);
  }

  toggleShuffle() {
    this.shuffle = !this.shuffle;
    if (this.shuffle) {
      this.#shuffleUpcoming();
    } else {
      const rank = new Map(this.#original.map((id, index) => [id, index]));
      this.#replaceUpcoming(this.upcoming.sort((a, b) => rank.get(a.id) - rank.get(b.id)));
    }
  }

  #entry(track, manual) {
    return { id: this.#nextId++, track, manual };
  }

  #replaceUpcoming(entries) {
    this.entries = [...this.entries.slice(0, this.position + 1), ...entries];
  }

  #shuffleUpcoming() {
    const entries = this.upcoming;
    for (let index = entries.length - 1; index > 0; index--) {
      const other = Math.floor(Math.random() * (index + 1));
      [entries[index], entries[other]] = [entries[other], entries[index]];
    }
    this.#replaceUpcoming(entries);
  }
}
