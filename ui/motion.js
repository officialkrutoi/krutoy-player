import { preferences } from './profile-storage.js';
const key = 'player-interface-motion';
const root = document.documentElement;
const toggle = document.getElementById('interface-motion');
const layouts = new WeakMap();
const pageEffects = new WeakMap();

function syncMotion() {
  const enabled = preferences.getItem(key) !== 'false';
  root.dataset.motion = enabled ? 'on' : 'off';
  if (toggle) toggle.checked = enabled;
  if (!enabled) for (const animation of (document.getAnimations?.() || [])) animation.cancel();
  window.dispatchEvent(new Event('player-motion-change'));
}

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

export function animatePage(panel) {
  pageEffects.get(panel)?.cancel();
  if (!motionEnabled()) return;
  pageEffects.set(panel, panel.animate(
    [{ opacity: 0.35, transform: 'translateY(5px)' }, { opacity: 1, transform: 'none' }],
    { duration: 170, easing: 'ease-out' },
  ));
}

export function animateScale(panel) {
  pageEffects.get(panel)?.cancel();
  if (!motionEnabled()) return;
  pageEffects.set(panel, panel.animate(
    [{ transformOrigin: 'top left', scale: .992, opacity: .92 }, { transformOrigin: 'top left', scale: 1, opacity: 1 }],
    { duration: 135, easing: 'ease-out' },
  ));
}

export function pressFeedback(control) {
  if (!control || !motionEnabled()) return;
  pageEffects.get(control)?.cancel();
  pageEffects.set(control, control.animate(
    [{ scale: .965, filter: 'brightness(.87)' }, { scale: 1, filter: 'none' }],
    { duration: 140, easing: 'ease-out' },
  ));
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
    if (!before) continue;
    if (!after.width || !after.height) continue;
    const dx = before.left - after.left;
    const dy = before.top - after.top;
    if (Math.abs(dx) + Math.abs(dy) + Math.abs(before.width - after.width) < 1) continue;
    layouts.set(item, item.animate([
      { transformOrigin: 'top left', transform: 'translate(' + dx + 'px,' + dy + 'px) scale(' + before.width / after.width + ',' + before.height / after.height + ')' },
      { transformOrigin: 'top left', transform: 'none' },
    ], { duration: 180, easing: 'cubic-bezier(.2,.7,.3,1)' }));
  }
}
