import { preferences } from './profile-storage.js';
const key = 'player-interface-motion';
const root = document.documentElement;
const toggle = document.getElementById('interface-motion');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
export const settle = 'cubic-bezier(.2,.78,.22,1)';
const layouts = new WeakMap();
const pageEffects = new WeakMap();

function syncMotion() {
  const enabled = preferences.getItem(key) !== 'false';
  root.dataset.motion = enabled && !reduced.matches ? 'on' : 'off';
  if (toggle) toggle.checked = enabled;
  if (!motionEnabled()) for (const animation of (document.getAnimations?.() || [])) animation.cancel();
  window.dispatchEvent(new Event('player-motion-change'));
}

reduced.addEventListener('change', syncMotion);
toggle?.addEventListener('change', () => {
  preferences.setItem(key, String(toggle.checked));
  syncMotion();
});
window.addEventListener('storage', event => {
  if (event.key === key) syncMotion();
});
syncMotion();

export function motionEnabled() {
  return root.dataset.motion === 'on';
}

// A second navigation can arrive before the first one has settled.
function enter(element, start, duration) {
  if (!element || !motionEnabled()) return;
  const previous = pageEffects.get(element);
  if (previous?.playState === 'running') {
    const current = element.ownerDocument.defaultView.getComputedStyle(element);
    for (const key of Object.keys(start)) start[key] = current[key];
  }
  previous?.cancel();
  pageEffects.set(element, element.animate([start, {}], { duration, easing: settle }));
}

export function animatePage(panel) {
  enter(panel, { opacity: .58, translate: '0 8px' }, 265);
}

export function animateScale(panel) {
  enter(panel, { scale: .987, opacity: .78 }, 235);
}

export function pressFeedback(control) {
  enter(control, { scale: .93, filter: 'brightness(.91)' }, 200);
}

export function animateTrackChange(title, artist) {
  enter(title, { translate: '0 5px', opacity: .42 }, 225);
  enter(artist, { translate: '0 6px', opacity: .36 }, 285);
}

export function animateLayout(container, selector, change, identity = item => item) {
  if (!container || !motionEnabled()) return change();
  const bounds = container.getBoundingClientRect();
  const viewport = container.ownerDocument.defaultView;
  const bottom = Math.min(bounds.bottom, viewport.innerHeight) + 32;
  const top = Math.max(bounds.top, 0) - 32;
  function visibleItems() {
    const cards = [];
    for (const item of container.querySelectorAll(selector)) {
      const rect = item.getBoundingClientRect();
      if (rect.top > bottom) break;
      if (rect.width && rect.height && rect.bottom >= top) cards.push([item, rect]);
      if (cards.length >= 60) break;
    }
    return cards;
  }
  const cards = visibleItems();
  for (const [item] of cards) layouts.get(item)?.cancel();
  change();
  const previous = new Map(cards.map(([item, rect]) => [identity(item), rect]));
  for (const [item, after] of visibleItems()) {
    const before = previous.get(identity(item));
    if (!before) {
      enter(item, { opacity: .5, translate: '0 6px' }, 220);
      continue;
    }
    if (!after.width || !after.height) continue;
    const dx = before.left - after.left;
    const dy = before.top - after.top;
    if (Math.abs(dx) + Math.abs(dy) + Math.abs(before.width - after.width) < 1) continue;
    layouts.set(item, item.animate([
      { transformOrigin: 'top left', transform: 'translate(' + dx + 'px,' + dy + 'px) scale(' + before.width / after.width + ',' + before.height / after.height + ')' },
      { transformOrigin: 'top left', transform: 'none' },
    ], { duration: Math.min(325, 210 + Math.hypot(dx, dy) * .32), easing: settle }));
  }
}
