// Trusted UI owns transport and file selection. Only the bundled disc receives a bounded raster artwork.
export function setupVisualizer({ byId, native, preferences, notify, open, back, available, metadata, signal }) {
  const button = byId('scene-open');
  const layer = byId('scene-layer');
  const viewport = byId('scene-viewport');
  const source = byId('scene-source');
  const state = byId('scene-state');
  const image = byId('scene-image');
  const config = byId('scene-options');
  const picker = byId('scene-import');
  const background = byId('scene-background');
  const light = byId('scene-light');
  const quality = byId('scene-quality');
  const invoke = (cmd, params) => native.core.invoke(cmd, params);
  const trace = event => void native?.core?.invoke('visual_trace', { event }).catch(() => {});
  let active = false, ready = false, sleeping = false, selecting = false, discarded = false;
  let reset = 0, revision = 0, loading, poll, pending, last;
  let changed = false, lastCheck = 0;
  let retries = 0, healthySince = 0, retryTimer, recovering = false, failing = false;
  let artKey, artVersion = 0, artAbort;
  // Convert the already-authorized local artwork to a small raster. No paths or
  // network URLs ever cross into an imported scene or the bundled disc.
  async function sendArtwork(force = false) {
    if (!active || !ready || hidden() || source.value !== 'disc') return;
    const url = metadata().image || null;
    if (!force && artKey === url) return;
    artKey = url;
    const version = ++artVersion, ticket = revision;
    artAbort?.();
    let artwork = null;
    if (typeof url === 'string' && /^(?:https?:\/\/asset\.localhost(?:[/:]|$)|asset:|blob:|data:image\/)/i.test(url)) {
      const img = new Image();img.crossOrigin = 'anonymous';
      try {
        const loaded = await new Promise(resolve => {
          let timer;
          const finish = result => {clearTimeout(timer);img.onload=img.onerror=null;resolve(result);};
          artAbort=()=>{img.removeAttribute('src');finish(false);};
          img.onload=()=>finish(true);img.onerror=()=>finish(false);timer=setTimeout(()=>finish(false),4000);img.src=url;
        });
        if (loaded && img.naturalWidth && img.naturalHeight && version===artVersion && ticket===revision) {
          const canvas=document.createElement('canvas');canvas.width=canvas.height=512;
          const ctx=canvas.getContext('2d');const side=Math.min(img.naturalWidth,img.naturalHeight);
          ctx.fillStyle='#151b28';ctx.fillRect(0,0,512,512);
          ctx.drawImage(img,(img.naturalWidth-side)/2,(img.naturalHeight-side)/2,side,side,0,0,512,512);
          artwork=canvas.toDataURL('image/jpeg',.88);
        }
      } catch {} finally {img.removeAttribute('src');}
    }
    if (version!==artVersion || ticket!==revision || !active || !ready || source.value!=='disc') return;
    artAbort=undefined;
    try {await invoke('scene_artwork',{artwork,revision:version});trace(artwork?'disc.artwork.sent':'disc.artwork.fallback');}
    catch {if(ticket===revision&&active)trace('disc.artwork.failed');}
  }
  const hidden = () => document.hidden || config.open || picker.open || selecting || sleeping;
  const finite = (value, fallback = 0) => Number.isFinite(value) ? value : fallback;

  function bounds() {
    const rect = viewport.getBoundingClientRect();
    const px = v => Math.round(v * devicePixelRatio);
    return { x: px(rect.left), y: px(rect.top), width: px(rect.width), height: px(rect.height) };
  }

  function refresh() {
    button.hidden = !native || !available();
    if (!active) return;
    if (!available()) { void back(); return; }
    const track = metadata();
    byId('scene-track').querySelector('strong').textContent = track.title || 'Сейчас играет';
    byId('scene-track').querySelector('small').textContent = track.artist || '3D-сцена';
    const blur = background.value === 'blur' && track.image;
    if (blur && image.getAttribute('src') !== track.image) image.src = track.image;
    if (!blur) image.removeAttribute('src');
    image.hidden = !blur;
    byId('scene-hint').hidden = source.value === 'imported';
    byId('scene-reset').disabled = source.value === 'imported';
    void sendArtwork();
  }
  image.onerror = () => { image.hidden = true; };

  async function send() {
    if (!active || !ready || hidden() || pending || recovering || failing) return;
    const current = signal();
    const payload = {
      playing: Boolean(current.playing), position: Math.max(0, finite(current.position)),
      level: Math.min(1, Math.max(0, finite(current.level))),
      quality: Math.min(2, Math.max(0, Math.round(finite(Number(quality.value))))),
      light: finite(Number(light.value), 1), reset, blur: background.value === 'blur',
    };
    const next = JSON.stringify(payload);
    const now = performance.now();
    // On pause the existing 10 Hz poll only drains input. Dispatch state
    // changes immediately and keep the slower health check for idle scenes.
    const inputOnly = !changed && next === last && now - lastCheck < 1000;
    if (!inputOnly) lastCheck = now;
    last = next;
    changed = false;
    const ticket = revision;
    pending = invoke('scene_signal', { signal: inputOnly ? null : payload });
    try { await pending; } catch { if (active && ticket === revision) recover('signal-ipc'); }
    finally { pending = undefined; }
  }

  function position() {
    if (!active || recovering || failing) return;
    const isHidden = hidden();
    clearInterval(poll);
    if (discarded && !isHidden) { void mount(); return; }
    if (!ready) return;
    const ticket = revision;
    void invoke('position_scene', { bounds: bounds(), hidden: isHidden }).catch(() => {
      if (ticket === revision) recover('position-ipc');
    });
    if (!isHidden) {
      changed = true;
      void send();
      void sendArtwork();
      poll = setInterval(send, 100);
    }
  }

  function fail(reason = 'unknown') {
    if (!active || failing) return;
    failing = true;
    recovering = ready = discarded = false;
    revision++;
    clearTimeout(loading); clearTimeout(retryTimer); clearInterval(poll);
    console.warn('[3D] stopped:', reason);
    const imported = source.value === 'imported';
    // Preserve the imported snapshot, but return to the known-good default next time.
    if (imported) {
      source.value = 'builtin';
      preferences.setItem(source.id, 'builtin');
    }
    state.textContent = '\u0421\u0446\u0435\u043d\u0430 \u043d\u0435 \u0437\u0430\u043f\u0443\u0441\u0442\u0438\u043b\u0430\u0441\u044c';
    void (async () => {
      await invoke('close_scene').catch(() => {});
      if (!active || !failing) return;
      await back();
      if (active && failing) { await new Promise(resolve => setTimeout(resolve, 120)); await back(); }
      notify((imported
        ? '\u041d\u0435 \u0443\u0434\u0430\u043b\u043e\u0441\u044c \u043e\u0442\u043a\u0440\u044b\u0442\u044c HTML-\u0441\u0446\u0435\u043d\u0443.'
        : '\u041d\u0435 \u0443\u0434\u0430\u043b\u043e\u0441\u044c \u0432\u043e\u0441\u0441\u0442\u0430\u043d\u043e\u0432\u0438\u0442\u044c 3D.') + ' (' + reason + ')');
    })();
  }

  function recover(reason) {
    if (!active || recovering || failing) return;
    // A transient renderer/context outage is recoverable. Bound retries to avoid
    // a restart loop if the backend is unavailable. Re-arm only after stable use.
    if (healthySince && performance.now() - healthySince > 20000) retries = 0;
    if (retries >= 2) { fail(reason); return; }
    retries++;
    healthySince = 0;
    ready = discarded = false;
    recovering = true;
    const ticket = ++revision;
    clearTimeout(loading); clearInterval(poll); clearTimeout(retryTimer);
    state.textContent = '\u0412\u043e\u0441\u0441\u0442\u0430\u043d\u043e\u0432\u043b\u0435\u043d\u0438\u0435 3D\u2026';
    console.warn('[3D] recovering:', reason, retries);
    void invoke('close_scene').catch(() => {}).then(() => {
      if (!active || ticket !== revision) return;
      retryTimer = setTimeout(() => {
        retryTimer = undefined;
        if (!active || ticket !== revision) return;
        recovering = false;
        if (hidden()) { discarded = true; position(); }
        else void mount();
      }, 350);
    });
  }

  async function mount(manual = false) {
    const ticket = ++revision;
    clearTimeout(loading); clearTimeout(retryTimer);
    clearInterval(poll);
    ready = discarded = recovering = failing = false;
    artAbort?.(); artAbort=undefined; artVersion++; artKey=undefined;
    healthySince = 0;
    if (manual) retries = 0;
    last = null;
    refresh();
    state.textContent = '\u0417\u0430\u0433\u0440\u0443\u0437\u043a\u0430 \u0441\u0446\u0435\u043d\u044b\u2026';
    loading = setTimeout(() => { if (ticket === revision) recover('startup-timeout'); }, 15000);
    try {
      await listening;
      if (!active || ticket !== revision) return;
      await invoke('open_scene', { imported: source.value === 'imported', disc: source.value === 'disc', bounds: bounds() });
    } catch { if (ticket === revision) fail('open-scene'); }
  }

  const listening = native?.event?.listen('scene-status', ({ payload }) => {
    if (!active || failing || typeof payload !== 'string') return;
    trace('status.' + payload);
    if (payload === 'failed' || payload.startsWith('failed:')) { fail(payload); return; }
    if (payload.startsWith('recover:')) { recover(payload); return; }
    if (payload.startsWith('notice:')) { console.warn('[3D]', payload); return; }
    if (payload === 'reload') void mount();
    if (payload === 'discarded') {
      discarded = true;
      ready = false;
      position();
    }
    if (payload === 'escape' && !picker.open && !config.open) void back();
    if (payload === 'ready' && !recovering) {
      clearTimeout(loading);
      state.textContent = '';
      ready = true;
      healthySince = performance.now();
      position();
    }
    if (payload === 'resume') { sleeping = false; position(); }
    if (payload === 'suspend') { sleeping = true; position(); }
  });

  function setupChoice(name) {
    const element = byId(name);
    const saved = preferences.getItem(name);
    if (saved !== null && (element.type === 'range' || [...element.options].some(o => o.value === saved && !o.hidden))) element.value = saved;
    element.addEventListener('change', () => {
      preferences.setItem(name, element.value);
      if (element === source) void mount(true);
      else refresh();
    });
  }
  function showSource(name) {
    const imported=Array.from(source.options).find(o=>o.value==='imported');
    imported.hidden = !name;
    imported.textContent = name ? 'HTML · ' + name.slice(0, 42) : 'Моя сцена';
  }
  showSource(preferences.getItem('scene-filename'));
  const migrationWarning = preferences.getItem('scene-legacy-migration-warning');
  if (migrationWarning) queueMicrotask(() => notify(migrationWarning));
  for (const setting of [source, background, quality, light]) setupChoice(setting.id);

  function dialog(element) {
    if (!active || selecting) return;
    element.returnValue = 'cancel';
    element.showModal();
    position();
  }
  picker.addEventListener('close', async () => {
    const mode = picker.returnValue;
    if (!active || !['folder', 'file'].includes(mode)) { position(); return; }
    selecting = true;
    const ticket = revision;
    try {
      const file = await invoke('import_scene', { single: mode === 'file' });
      if (file) {
        preferences.setItem('scene-filename', file);
        showSource(file);
        source.value = 'imported';
        preferences.setItem(source.id, source.value);
        if (active && ticket === revision) await mount(true);
      }
    } catch (error) {
      if (active) {
        byId('scene-import-error').textContent = String(error);
        picker.returnValue = 'cancel';
        picker.showModal();
      }
    } finally { selecting = false; position(); }
  });
  config.addEventListener('close', () => {
    if (config.returnValue === 'reset') reset++;
    refresh();
    position();
  });
  button.onclick = event => { trace(event.isTrusted ? 'scene-open.trusted' : 'scene-open.synthetic'); return open(); };
  byId('scene-back').onclick = event => { trace(event.isTrusted ? 'scene-back.trusted' : 'scene-back.synthetic'); return back(); };
  byId('scene-load').onclick = () => { byId('scene-import-error').textContent = ''; dialog(picker); };
  byId('scene-config').onclick = () => dialog(config);
  byId('scene-reload').onclick = () => mount(true);
  document.addEventListener('visibilitychange', position);
  window.addEventListener('resize', position);
  new ResizeObserver(position).observe(viewport);
  refresh();
  return {
    get active() { return active; },
    chooseDisc() { source.value='disc'; preferences.setItem(source.id,'disc'); if(active)void mount(true); },
    refresh,
    start() {
      trace('scene.start');
      active = true;
      sleeping = false;
      layer.hidden = false;
      document.body.classList.add('scene-active');
      byId('full-seek').setAttribute('aria-label', 'Перемотка трека');
      byId('full-volume').setAttribute('aria-label', 'Громкость');
      void mount(true);
    },
    async stop() {
      if (!active) return;
      trace('scene.stop');
      active = ready = recovering = failing = discarded = false;
      revision++; artAbort?.(); artAbort=undefined; artVersion++; artKey=undefined;
      clearInterval(poll);
      clearTimeout(loading); clearTimeout(retryTimer);
      for (const dialog of [config, picker]) if (dialog.open) dialog.close('cancel');
      await invoke('close_scene').catch(console.warn);
      layer.hidden = true;
      document.body.classList.remove('scene-active');
      byId('full-seek').setAttribute('aria-label', 'Перемотка клипа');
      byId('full-volume').setAttribute('aria-label', 'Громкость клипа');
      image.removeAttribute('src');
      state.textContent = '';
      refresh();
    },
  };
}
