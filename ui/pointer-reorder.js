import { motionEnabled, settle } from './motion.js';

export const queueRowSelector = '[data-queue-entry], [data-room-queue-id]';
export const queueRowId = row => row.dataset.queueEntry ?? row.dataset.roomQueueId;
export const queueTrackKey = (title, artist) => JSON.stringify([title, artist || '']);
const animatedRows = queueRowSelector + ', [data-room-pending-entry], .queue-current, .track-history-row, .queue-insert-preview, .queue-preview-row';
const animationId = row => queueRowId(row) ?? row.dataset.roomPendingEntry;
const animations = new WeakMap();

export function animateQueueChange(content, change) {
  if (!motionEnabled() || content.hidden || !content.childElementCount) return change();
  const pane = content.closest('.now-panel');
  function visibleRows(captureMotion = false) {
    const { top, bottom } = pane.getBoundingClientRect();
    const preview = content.querySelector('.queue-insert-preview')?.getBoundingClientRect();
    return [...content.querySelectorAll(animatedRows)].flatMap(row => {
      const rect = row.getBoundingClientRect();
      if (!rect.height || rect.bottom < top - 48 || rect.top > bottom + 48) return [];
      if (row.matches('.queue-preview-row') && (!preview?.height || rect.top >= preview.bottom || rect.bottom <= preview.top)) return [];
      const animation = animations.get(row);
      const opacity = captureMotion && animation && (animation.pending || animation.playState === 'running')
        ? Number(row.ownerDocument.defaultView.getComputedStyle(row).opacity) : undefined;
      return [{ row, top: rect.top, id: animationId(row), track: row.dataset.queueTrack, opacity }];
    });
  }
  const oldCurrent = content.querySelector('.queue-current');
  const previousMode = content.querySelector('.queue-loop')?.dataset.mode;
  const prior = visibleRows(true);
  const currentPosition = prior.find(item => item.row === oldCurrent);
  const entries = new Map(prior.filter(item => item.id !== undefined).map(item => [item.id, item]));
  const history = new Map(prior.filter(item => item.row.matches('.track-history-row')).map(item => [item.track, item]));
  const previews = prior.filter(item => item.row.matches('.queue-preview-row'));
  const known = new Set([...content.querySelectorAll(queueRowSelector + ', [data-room-pending-entry]')].map(animationId));
  for (const { row } of prior) animations.get(row)?.cancel();
  change();
  const current = content.querySelector('.queue-current');
  const looping = content.classList.contains('in-cycle');
  const repeatButton = content.querySelector('.queue-loop');
  if (previousMode && repeatButton && previousMode !== repeatButton.dataset.mode) {
    repeatButton.querySelector('svg')?.animate([{ opacity: .55 }, { opacity: 1 }],
      { duration: 190, easing: settle });
  }
  const trackChanged = (oldCurrent?.dataset.queueCurrentEntry !== current?.dataset.queueCurrentEntry
    || oldCurrent?.dataset.queueTrack !== current?.dataset.queueTrack);
  let arrivals = 0;
  for (const { row, top, id, track } of visibleRows()) {
    if (looping && trackChanged && (row === current || (id != null && id === oldCurrent?.dataset.queueCurrentEntry))) {
      // Bring the previous song back at the tail without flying over the other rows.
      const entering = row === current;
      animations.set(row, row.animate([
        { opacity: 0, transform: entering ? 'translateY(10px) scale(.985)' : 'translateX(-10px) scale(.985)' },
        { opacity: 1, transform: 'none' },
      ], { duration: 290, delay: entering ? 0 : 42, fill: 'backwards', easing: settle }));
      continue;
    }
    let before;
    let appear = false;
    if (row === current) {
      if (trackChanged) {
        before = entries.get(row.dataset.queueCurrentEntry) ?? history.get(track);
        appear = true;
      } else {
        before = currentPosition;
        if (before?.opacity === undefined) continue;
      }
    } else if (row.matches('.track-history-row')) {
      before = trackChanged && track === currentPosition?.track ? currentPosition : history.get(track);
      if (!trackChanged && before?.opacity === undefined) continue;
      appear = trackChanged && !before;
    } else if (row.matches('.queue-insert-preview')) {
      before = prior.find(item => item.row === row);
    } else if (id !== undefined) {
      before = entries.get(id);
      if (!before && trackChanged && id === oldCurrent?.dataset.queueCurrentEntry) before = currentPosition;
      if (!before && !known.has(id)) {
        const index = previews.findIndex(preview => preview.track === track);
        if (index >= 0) [before] = previews.splice(index, 1);
        appear = !before;
      }
    } else continue;
    const distance = before ? before.top - top : appear ? 7 : 0;
    if (!appear && Math.abs(distance) < 1 && before?.opacity === undefined) continue;
    const opacity = Number(row.ownerDocument.defaultView.getComputedStyle(row).opacity);
    const startOpacity = before?.opacity ?? (appear ? opacity * .45 : opacity);
    const fade = Math.abs(startOpacity - opacity) >= .02;
    if (Math.abs(distance) < 1 && !fade) continue;
    const from = { transform: 'translateY(' + distance + 'px)' };
    const to = { transform: 'none' };
    if (fade) {
      from.opacity = startOpacity;
      to.opacity = opacity;
    }
    const delay = appear && !before ? Math.min(arrivals++, 4) * 14 : 0;
    animations.set(row, row.animate([from, to], {
      duration: Math.min(310, 210 + Math.abs(distance) * .55), delay, fill: 'backwards', easing: settle,
    }));
  }
}

export function scrollQueue(content, event, elapsed) {
  const pane = content.closest('.now-panel');
  const bounds = pane.getBoundingClientRect();
  if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) return false;
  const edge = 44;
  const depth = Math.max(0, edge - (bounds.bottom - event.clientY)) - Math.max(0, edge - (event.clientY - bounds.top));
  if (!depth) return false;
  const delta = Math.sign(depth) * Math.max(1, (depth / edge) ** 2 * Math.min(elapsed, 32) * 1.05);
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
    const { pointerId, clientY } = event;
    const grab = clientY - row.getBoundingClientRect().top;
    let nudged = false;
    const controller = new AbortController();
    const options = { signal: controller.signal };
    let moving;
    let lastEvent;
    let frame;
    const shifted = new Map();
    const movement = new WeakMap();
    const landing = new Map();
    function shift(item, offset) {
      const animate = motionEnabled();
      const start = animate ? doc.defaultView.getComputedStyle(item).translate : null;
      movement.get(item)?.cancel();
      const end = offset ? '0px ' + offset + 'px' : 'none';
      if (offset) item.style.translate = end;
      else item.style.removeProperty('translate');
      if (animate && start !== end && item.isConnected) {
        movement.set(item, item.animate([{ translate: start }, { translate: end }], {
          duration: moving.has(queueRowId(item)) ? 140 : 205, easing: settle,
        }));
      }
    }
    function clear() {
      for (const item of shifted.keys()) {
        shift(item, 0);
        delete item.dataset.reorderPreview;
      }
      shifted.clear();
      landing.clear();
    }
    function move(pointer) {
      const bounds = content.closest('.now-panel').getBoundingClientRect();
      if (pointer.clientX < bounds.left || pointer.clientX > bounds.right
          || pointer.clientY < bounds.top || pointer.clientY > bounds.bottom) { clear(); return null; }
      // Offsets stay stable while translated rows animate between slots.
      const desired = pointer.clientY - content.getBoundingClientRect().top - content.clientTop - grab;
      const y = desired + row.offsetHeight / 2;
      const slots = [...content.querySelectorAll(queueRowSelector)].map(item => ({
        item, top: item.offsetTop, height: item.offsetHeight, moving: moving.has(queueRowId(item)),
      }));
      const selected = slots.filter(slot => slot.moving);
      const remaining = slots.filter(slot => !slot.moving);
      if (!selected.length) { clear(); return null; }
      // Compare against the midpoint between slots, independent of animated neighbours.
      let index = remaining.findIndex(slot => {
        const threshold = slot.top + slot.height / 2;
        return y < threshold + (slot.top < row.offsetTop ? 1 : -1) * row.offsetHeight / 2;
      });
      if (index < 0) index = remaining.length;
      const after = index === remaining.length;
      const target = (after ? remaining.at(-1) : remaining[index])?.item;
      remaining.splice(index, 0, ...selected);
      let top = slots[0].top;
      const gap = slots.length > 1 ? slots[1].top - top - slots[0].height : 0;
      // Preserve the grab point between slots. Give the ends a little resistance.
      const last = slots.at(-1);
      const clamped = Math.max(top, Math.min(last.top + last.height - row.offsetHeight, desired));
      const overflow = desired - clamped;
      const dragTop = clamped + (motionEnabled() ? 20 * Math.tanh(overflow / 40) : 0);
      const anchorIndex = selected.findIndex(slot => slot.item === row);
      const above = selected.slice(0, anchorIndex).reduce((sum, slot) => sum + slot.height + gap, 0);
      let floating = dragTop - above;
      for (const slot of remaining) {
        const offset = (slot.moving ? floating : top) - slot.top;
        if (slot.moving) {
          if (!shifted.has(slot.item)) {
            animations.get(slot.item)?.cancel();
            movement.get(slot.item)?.cancel();
            slot.item.dataset.reorderPreview = 'moving';
          }
          slot.item.style.translate = '0px ' + offset + 'px';
          landing.set(slot.item, top - slot.top);
          floating += slot.height + gap;
        } else if (shifted.get(slot.item) !== offset) {
          shift(slot.item, offset);
        }
        shifted.set(slot.item, offset);
        top += slot.height + gap;
      }
      return { target, after, changed: Boolean(target) && remaining.some((slot, i) => slot !== slots[i]) };
    }
    let lastScroll = 0;
    function scroll(now) {
      if (!row.isConnected) return finish(null, false);
      const elapsed = now - lastScroll;
      lastScroll = now;
      if (scrollQueue(content, lastEvent, elapsed)) {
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
      if (!moving) {
        if (nudged) row.style.removeProperty('translate');
        return;
      }
      delete doc.body.dataset.queueReordering;
      setTimeout(() => doc.removeEventListener('click', suppressClick, true), 0);
      const placement = commit && row.isConnected && move(pointer);
      if (!placement?.changed) return clear();
      const result = drop(moving, queueRowId(placement.target), placement.after);
      if (result?.then) {
        // Settle into the proposed slot while waiting for the host.
        for (const [item, offset] of landing) shift(item, offset);
        void result.then(accepted => { if (!accepted) clear(); }, clear);
        setTimeout(clear, 1800);
      } else clear();
    }
    doc.addEventListener('pointermove', pointer => {
      if (pointer.pointerId !== pointerId) return;
      if (!(pointer.buttons & 1) || !row.isConnected) return finish(pointer, false);
      if (!moving) {
        // Follow even tiny movements without stealing a click or a double click.
        const dy = pointer.clientY - clientY;
        if (Math.abs(dy) < 3) {
          if (dy || nudged) row.style.translate = '0px ' + dy + 'px';
          nudged = true;
          return;
        }
        if (nudged) row.style.removeProperty('translate');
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
  function restore(animate = false) {
    if (!visible) return;
    const before = [...content.querySelectorAll(queueRowSelector)].find(row => queueRowId(row) === beforeId);
    const anchor = before || content.querySelector(':scope > .more-button');
    if (group.parentNode !== content || group.nextElementSibling !== anchor) {
      const place = () => content.insertBefore(group, anchor);
      if (animate && group.parentNode === content && motionEnabled()) animateQueueChange(content, place);
      else place();
    }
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
      restore(true);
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
      if (!motionEnabled()) group.remove();
      else if (group.isConnected) removal = setTimeout(() => group.remove(), 230);
    },
  };
}
