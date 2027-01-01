// Installed by WebView2 before any package script. No Tauri or host objects.
(() => {
  'use strict';
  function disable(target, key) {
    if (key in target) {
      try { Object.defineProperty(target, key, { value: undefined, configurable: false, writable: false }); }
      catch { /* The host still denies permissions, downloads and navigation. */ }
    }
  }
  for (const name of ['RTCPeerConnection', 'webkitRTCPeerConnection', 'RTCIceTransport', 'WebTransport',
    'WebSocket', 'Worker', 'SharedWorker', 'showOpenFilePicker', 'showSaveFilePicker', 'showDirectoryPicker',
    'open', 'print', 'EyeDropper', 'Notification', 'PaymentRequest']) disable(window, name);
  for (const key of ['usb', 'bluetooth', 'hid', 'serial', 'clipboard', 'mediaDevices', 'geolocation',
    'serviceWorker', 'credentials', 'presentation', 'sendBeacon']) disable(Navigator.prototype, key);
  disable(HTMLInputElement.prototype, 'showPicker');
  // The DOM capture handler cannot observe detached elements. Deny their
  // scripted activation as well, even with a real user gesture. The browser
  // interception installed by the host is independent defense in depth.
  const nativeClick = HTMLElement.prototype.click;
  const nativeDispatch = EventTarget.prototype.dispatchEvent;
  const apply = Reflect.apply;
  const inputType = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'type').get;
  const eventType = Object.getOwnPropertyDescriptor(Event.prototype, 'type').get;
  const CancelEvent = Event;
  const isFile = element => {
    try { return apply(inputType, element, []) === 'file'; } catch { return false; }
  };
  const isClick = event => {
    try { return apply(eventType, event, []) === 'click'; } catch { return false; }
  };
  const denyFile = element => apply(nativeDispatch, element, [new CancelEvent('cancel', { bubbles: true })]);
  Object.defineProperty(HTMLElement.prototype, 'click', {
    configurable: false, writable: false, value: function() {
      if (isFile(this)) { denyFile(this); return; }
      return apply(nativeClick, this, []);
    },
  });
  Object.defineProperty(EventTarget.prototype, 'dispatchEvent', {
    configurable: false, writable: false, value: function(event) {
      if (isFile(this) && isClick(event)) { denyFile(this); return false; }
      return apply(nativeDispatch, this, [event]);
    },
  });
  for (const type of ['drop', 'dragover', 'paste', 'copy', 'cut', 'click']) {
    window.addEventListener(type, event => {
      if (type !== 'click' || event.composedPath().some(isFile)) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    }, true);
  }
  // WebView2 can report successful suspension while a debugger keeps intervals
  // running. Gate standard page timers as well, preserving one-shot time left.
  const timeout = window.setTimeout.bind(window);
  const interval = window.setInterval.bind(window);
  const cancel = window.clearTimeout.bind(window);
  const jobs = new Map();
  let sleeping = false, serial = 0;
  function arm(id, job) {
    job.deadline = performance.now() + job.delay;
    job.native = (job.loop ? interval : timeout)(() => {
      if (sleeping || !jobs.has(id)) return;
      if (!job.loop) jobs.delete(id);
      job.fn.apply(window, job.args);
    }, job.delay);
  }
  function schedule(loop, fn, delay, args) {
    if (typeof fn !== 'function') throw TypeError('Only callbacks are allowed by the local scene policy');
    const job = { loop, fn, delay: Math.max(0, Number(delay) | 0), args, native: 0 };
    const id = ++serial;
    jobs.set(id, job);
    if (!sleeping) arm(id, job);
    return id;
  }
  window.setTimeout = (fn, delay, ...args) => schedule(false, fn, delay, args);
  window.setInterval = (fn, delay, ...args) => schedule(true, fn, delay, args);
  window.clearInterval = window.clearTimeout = id => {
    const job = jobs.get(Number(id));
    if (job) { cancel(job.native); jobs.delete(Number(id)); }
  };
  Object.defineProperty(window, '__kpSleep', { value(hidden) {
    if (sleeping === hidden) return true;
    sleeping = hidden;
    if (hidden) head = tail;
    for (const [id, job] of jobs) {
      if (!hidden) arm(id, job);
      else {
        cancel(job.native);
        if (!job.loop) job.delay = Math.max(0, job.deadline - performance.now());
      }
    }
    return true;
  }});
  // The sibling WebView cannot bubble input into the player's document.
  // Keep only trusted gestures in a private, bounded queue. Never accept an
  // action name, message, DOM attribute or JS-supplied event from scene code.
  // Return at most one byte per host poll. No inbound WebMessage channel.
  const queue = Object.create(null);
  let head = 0, tail = 0;
  const keys = Object.create(null);
  Object.assign(keys, {
    Escape: 1, Space: 2, ArrowLeft: 6, ArrowRight: 7,
    KeyR: 8, KeyS: 9, KeyF: 10, KeyE: 11, KeyH: 12, KeyM: 13,
  });
  // Read native values with the original getters. A package can replace
  // MouseEvent.prototype.button or modifier accessors after document creation.
  const getter = (type, key) => Object.getOwnPropertyDescriptor(type.prototype, key).get;
  const buttonOf = getter(MouseEvent, 'button');
  const codeOf = getter(KeyboardEvent, 'code');
  const modifiers = type => ['ctrlKey', 'altKey', 'shiftKey', 'metaKey'].map(k => getter(type, k));
  const mouseMods = modifiers(MouseEvent), keyMods = modifiers(KeyboardEvent);
  function enqueue(event, code, mods) {
    if (!code || sleeping || tail - head >= 12) return;
    let mask = 0;
    for (let i = 0; i < 4; i++) if (apply(mods[i], event, [])) mask |= 16 << i;
    queue[tail++ % 12] = code | mask;
  }
  function takeInput() {
    if (head === tail || sleeping) return 'ok';
    return queue[head++ % 12];
  }
  window.addEventListener('mousedown', event => {
    if (!event.isTrusted || event.defaultPrevented) return;
    const button = apply(buttonOf, event, []);
    if (button === 3 || button === 4) {
      event.preventDefault();
      enqueue(event, button + 1, mouseMods);
    } else if (button === 1) enqueue(event, 3, mouseMods);
  }, true);
  window.addEventListener('keydown', event => {
    if (!event.isTrusted || event.defaultPrevented || event.isComposing || event.repeat) return;
    const code = keys[apply(codeOf, event, [])];
    if (!code || (code !== 1 && event.target.closest?.('input,select,textarea,button,a,[contenteditable]'))) return;
    // Unmodified letter shortcuts are owned by the Player's bundled views.
    // An imported scene keeps its local keyboard controls.
    if (code !== 1 && !bundled) return;
    enqueue(event, code, keyMods);
  }, true);
  let bundled = false;
  // Context loss is distinct from a broken package. A scene that handles its own
  // restoration gets a short grace period; otherwise the host remounts it.
  let lostAt = null, scriptError = false, warned = false, invalid = 0;
  window.addEventListener('webglcontextlost', () => { lostAt ??= performance.now(); }, true);
  window.addEventListener('webglcontextrestored', () => { lostAt = null; }, true);
  window.addEventListener('error', event => { if (event.error || event.target instanceof HTMLScriptElement) scriptError = true; }, true);
  window.addEventListener('unhandledrejection', () => { scriptError = true; });
  Object.defineProperty(window, '__kpScene', { value(signal, trustedScene) {
    bundled = trustedScene === true;
    if (signal === null) return takeInput();
    window.dispatchEvent(new CustomEvent('krutoy:frame', { detail: Object.freeze(signal) }));
    if (lostAt !== null && performance.now() - lostAt > 700) return 'context-lost';
    const body = document.body;
    const content = Boolean(Array.from(body?.children || [])
      .some(el => !['SCRIPT','STYLE','LINK','TEMPLATE','NOSCRIPT'].includes(el.tagName)) || body?.innerText.trim());
    if (document.readyState === 'complete' && !content) invalid++;
    else invalid = 0;
    if (scriptError && !content) return 'script-error';
    if (invalid >= 8) return 'empty-scene';
    // Imported HTML may report a failed optional resource (e.g. analytics) while
    // rendering correctly; don't throw it out merely for a caught/optional error.
    if (scriptError && !warned) { warned = true; return 'script-warning'; }
    return takeInput();
  }});
})();
