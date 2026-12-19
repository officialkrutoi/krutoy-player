// Only explicit edits enter this history. Browsing, seeking and automatic playback stay independent.
export class EditHistory {
  #past = [];
  #future = [];
  #busy = false;

  record(label, apply, dispose) {
    for (const edit of this.#future.splice(0)) edit.dispose?.();
    this.#past.push({ label, apply, dispose });
    if (this.#past.length > 50) this.#past.shift().dispose?.();
  }

  async step(redo = false) {
    if (this.#busy) return;
    const source = redo ? this.#future : this.#past;
    const edit = source.at(-1);
    if (!edit) return;
    this.#busy = true;
    try {
      await edit.apply(redo);
      source.pop();
      (redo ? this.#past : this.#future).push(edit);
      return edit.label;
    } finally { this.#busy = false; }
  }
}
