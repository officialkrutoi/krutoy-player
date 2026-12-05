import { motionEnabled } from './motion.js';

export const queueRowSelector = '[data-queue-entry], [data-room-queue-id]';
export const queueRowId = row => row.dataset.queueEntry ?? row.dataset.roomQueueId;
const animations = new WeakMap();
const dragMotion = () => motionEnabled('Drag') && !matchMedia('(prefers-reduced-motion: reduce)').matches;

export function animateQueueChange(content, change) {
  if (!dragMotion() || content.hidden || !content.childElementCount) return change();
  const pane = content.closest('.now-panel');
  const { top, bottom } = pane.getBoundingClientRect();
  function visibleRows() {
    return [...content.querySelectorAll(queueRowSelector)].flatMap(row => {
      const rect = row.getBoundingClientRect();
      return rect.height && rect.bottom >= top - 48 && rect.top <= bottom + 48 ? [[row, rect.top]] : [];
    });
  }
  const previous = new Map(visibleRows().map(([row, position]) => [queueRowId(row), position]));
  const known = new Set([...content.querySelectorAll(queueRowSelector)].map(queueRowId));
  change();
  for (const [row, position] of visibleRows()) {
    animations.get(row)?.cancel();
    const before = previous.get(queueRowId(row));
    const added = !known.has(queueRowId(row));
    const distance = before === undefined ? 0 : before - position;
    if (added || Math.abs(distance) >= 1) {
      animations.set(row, row.animate([
        { opacity: added ? .45 : 1, transform: 'translateY(' + (added ? -6 : distance) + 'px)' },
        { opacity: 1, transform: 'none' },
      ], { duration: 180, easing: 'cubic-bezier(.2,.7,.3,1)' }));
    }
  }
}

export function scrollQueue(content, event) {
  const pane = content.closest('.now-panel');
  const bounds = pane.getBoundingClientRect();
  if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) return false;
  const delta = event.clientY < bounds.top + 32 ? -12 : event.clientY > bounds.bottom - 38 ? 12 : 0;
  const prior = pane.scrollTop;
  pane.scrollTop += delta;
  return prior !== pane.scrollTop;
}

export function reorderQueueRow(row, content, { picked, drop, loadMore }) {
  row.setAttribute('data-queue-reorderable', '');
  row.addEventListener('pointerdown', event => {
    if (event.button !== 0 || !event.isPrimary || event.ctrlKey || event.shiftKey
        || event.target.closest('.queue-row-actions')) return;
    const doc = row.ownerDocument;
    const { pointerId, clientX, clientY } = event;
    const controller = new AbortController();
    const options = { signal: controller.signal };
    let moving;
    let lastEvent;
    let frame;
    const shifted = new Map();
    const movement = new WeakMap();
    function shift(item, offset) {
      const animate = dragMotion();
      const start = animate ? doc.defaultView.getComputedStyle(item).translate : null;
      movement.get(item)?.cancel();
      const end = offset ? '0px ' + offset + 'px' : 'none';
      if (offset) item.style.translate = end;
      else item.style.removeProperty('translate');
      if (animate && start !== end && item.isConnected) {
        movement.set(item, item.animate([{ translate: start }, { translate: end }], {
          duration: 165, easing: 'cubic-bezier(.2,.7,.3,1)',
        }));
      }
    }
    function clear() {
      for (const item of shifted.keys()) {
        shift(item, 0);
        delete item.dataset.reorderPreview;
      }
      shifted.clear();
    }
    function move(pointer) {
      const hit = doc.elementFromPoint(pointer.clientX, pointer.clientY);
      if (!content.contains(hit)) { clear(); return null; }
      // Offsets stay stable while translated rows animate between slots.
      const y = pointer.clientY - content.getBoundingClientRect().top - content.clientTop;
      const slots = [...content.querySelectorAll(queueRowSelector)].map(item => ({
        item, top: item.offsetTop, height: item.offsetHeight, moving: moving.has(queueRowId(item)),
      }));
      const selected = slots.filter(slot => slot.moving);
      const remaining = slots.filter(slot => !slot.moving);
      if (!selected.length || !remaining.length) { clear(); return null; }
      let index = remaining.findIndex(slot => y < slot.top + slot.height / 2);
      if (index < 0) index = remaining.length;
      const after = index === remaining.length;
      const target = (after ? remaining.at(-1) : remaining[index]).item;
      remaining.splice(index, 0, ...selected);
      let top = slots[0].top;
      const gap = slots[1].top - top - slots[0].height;
      for (const slot of remaining) {
        const offset = top - slot.top;
        if (shifted.get(slot.item) !== offset) {
          shift(slot.item, offset);
          shifted.set(slot.item, offset);
        }
        if (slot.moving) slot.item.dataset.reorderPreview = 'moving';
        top += slot.height + gap;
      }
      return { target, after, changed: remaining.some((slot, i) => slot !== slots[i]) };
    }
    function scroll() {
      if (!row.isConnected) return finish(null, false);
      if (scrollQueue(content, lastEvent)) {
        loadMore?.(lastEvent);
        move(lastEvent);
      }
      frame = requestAnimationFrame(scroll);
    }
    function suppressClick(event) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
    function finish(pointer, commit) {
      if (pointer && pointer.pointerId !== pointerId) return;
      controller.abort();
      cancelAnimationFrame(frame);
      if (!moving) return;
      delete doc.body.dataset.queueReordering;
      setTimeout(() => doc.removeEventListener('click', suppressClick, true), 0);
      const placement = commit && row.isConnected && move(pointer);
      if (!placement?.changed) return clear();
      const result = drop(moving, queueRowId(placement.target), placement.after);
      if (result?.then) {
        void result.then(accepted => { if (!accepted) clear(); }, clear);
        setTimeout(clear, 1800);
      } else clear();
    }
    doc.addEventListener('pointermove', pointer => {
      if (pointer.pointerId !== pointerId) return;
      if (!(pointer.buttons & 1) || !row.isConnected) return finish(pointer, false);
      if (!moving) {
        if (Math.hypot(pointer.clientX - clientX, pointer.clientY - clientY) < 5) return;
        moving = new Set(picked());
        if (!moving.size) { moving = null; return finish(pointer, false); }
        if (pointer.isTrusted) row.setPointerCapture(pointerId);
        doc.body.dataset.queueReordering = '';
        doc.addEventListener('click', suppressClick, true);
        frame = requestAnimationFrame(scroll);
      }
      pointer.preventDefault();
      lastEvent = pointer;
      move(pointer);
    }, options);
    doc.addEventListener('pointerup', pointer => finish(pointer, true), options);
    doc.addEventListener('pointercancel', pointer => finish(pointer, false), options);
    row.addEventListener('lostpointercapture', pointer => finish(pointer, false), options);
    doc.addEventListener('dragstart', event => { if (row.contains(event.target)) event.preventDefault(); }, options);
    doc.defaultView.addEventListener('blur', () => finish(null, false), options);
  });
}

export function queueInsertPreview(content, tracks, createRow) {
  const group = content.ownerDocument.createElement('div');
  group.className = 'queue-insert-preview';
  group.setAttribute('aria-hidden', 'true');
  const rows = content.ownerDocument.createElement('div');
  group.append(rows);
  let beforeId;
  let visible = false;
  let removal;
  function restore() {
    if (!visible) return;
    const before = [...content.querySelectorAll(queueRowSelector)].find(row => queueRowId(row) === beforeId);
    const anchor = before || content.querySelector(':scope > .more-button');
    if (group.parentNode !== content || group.nextElementSibling !== anchor) content.insertBefore(group, anchor);
  }
  return {
    group,
    get visible() { return visible; },
    restore,
    show(before) {
      if (!rows.childElementCount) rows.append(...tracks.map(createRow));
      beforeId = before;
      clearTimeout(removal);
      visible = true;
      restore();
      if (!group.hasAttribute('data-visible')) {
        // Establish the collapsed layout before revealing the rows.
        group.getBoundingClientRect();
        group.setAttribute('data-visible', '');
      }
    },
    hide() {
      visible = false;
      clearTimeout(removal);
      group.removeAttribute('data-visible');
      if (!dragMotion()) group.remove();
      else if (group.isConnected) removal = setTimeout(() => group.remove(), 180);
    },
  };
}
