import { preferences } from './profile-storage.js';
import { animateLayout, motionEnabled } from './motion.js';

const original = ['library', 'browse', 'now'];
const dividerSize = 8;
const split = (axis, first, second, ratio = .5) => ({ axis, first, second, ratio });
const panelIds = element => element.dataset.dockPanel || [...element.querySelectorAll('[data-dock-panel]')]
  .map(panel => panel.dataset.dockPanel);

export function setupPanels(workspace, leftHandle, rightHandle, documents) {
  const panels = Object.fromEntries(original.map((id, i) => [id, workspace.querySelectorAll('.panel')[i]]));
  const titles = { library: 'Медиатека', browse: 'Треки', now: 'Сейчас играет' };
  const floating = new Map();
  const opening = new Set();
  const detachSetting = document.getElementById('floating-panels');
  detachSetting.checked = preferences.getItem('floating-panels') === 'true';
  detachSetting.addEventListener('change', () => {
    preferences.setItem('floating-panels', String(detachSetting.checked));
    if (!detachSetting.checked) for (const id of original) returnPanel(id);
    refresh();
  });
  const defaults = () => {
    const width = Math.max(900, workspace.clientWidth);
    const left = Number(preferences.getItem('panel-left')) || 290;
    const right = Number(preferences.getItem('panel-right')) || 340;
    return split('x', 'library', split('x', 'browse', 'now', 1 - right / (width - left)), left / width);
  };
  let layout;
  try { layout = JSON.parse(preferences.getItem('dock-layout')); } catch {}
  layout ||= defaults();
  let dragging;
  let hint;
  let renderedLayout;
  let renderedPanels;
  let savedSizes;
  try { savedSizes = JSON.parse(preferences.getItem('dock-default-sizes')) || {}; } catch { savedSizes = {}; }
  let savedExpanded;
  try { savedExpanded = JSON.parse(preferences.getItem('dock-hover-sizes')) || {}; } catch { savedExpanded = {}; }
  const expandedSizes = { ...savedExpanded };
  const sizeMenu = document.createElement('div');
  sizeMenu.className = 'album-context dock-size-menu';
  sizeMenu.hidden = true;
  const rememberNormal = document.createElement('button');
  const rememberExpanded = document.createElement('button');
  rememberNormal.type = rememberExpanded.type = 'button';
  rememberNormal.textContent = 'Запомнить обычный размер';
  rememberExpanded.textContent = 'Запомнить расширенный размер';
  sizeMenu.append(rememberNormal, rememberExpanded);
  document.body.append(sizeMenu);

  function save() { preferences.setItem('dock-layout', JSON.stringify(layout)); }

  function remove(tree, id) {
    if (typeof tree === 'string') return tree === id ? null : tree;
    const first = remove(tree.first, id);
    const second = remove(tree.second, id);
    return first && second ? { ...tree, first, second } : first || second;
  }

  function insert(tree, target, id, edge, size) {
    if (typeof tree !== 'string') return { ...tree, first: insert(tree.first, target, id, edge, size), second: insert(tree.second, target, id, edge, size) };
    if (tree !== target) return tree;
    const before = edge === 'left' || edge === 'top';
    return { ...split(edge === 'left' || edge === 'right' ? 'x' : 'y', before ? id : tree, before ? tree : id), initialSize: size, before };
  }

  function dock(id, target, edge) {
    if (id === target) return;
    const rect = panels[id].getBoundingClientRect();
    const size = edge === 'left' || edge === 'right' ? rect.width : rect.height;
    if (floating.has(id)) returnPanel(id);
    layout = insert(remove(layout, id), target, id, edge, size);
    animateLayout(workspace, '[data-dock-panel]', refresh);
    save();
  }

  function returnPanel(id) {
    const child = floating.get(id);
    if (child) {
      documents.delete(child.document);
      floating.delete(id);
      refresh();
    }
    if (child || opening.delete(id)) {
      window.__TAURI__.core.invoke('close_panel_window', { panel: id }).catch(console.warn);
    }
  }

  function detach(id) {
    if (!detachSetting.checked || floating.has(id) || opening.has(id)) return;
    const remaining = remove(layout, id);
    if (!remaining || !window.__TAURI__) return;
    const { width, height } = panels[id].getBoundingClientRect();
    const child = window.open(new URL('./panel-window.html?panel=' + id, document.baseURI), 'panel-' + id,
      'popup,width=' + Math.round(width) + ',height=' + Math.round(height));
    if (!child) return;
    opening.add(id);
    let attempts = 0;
    function mount() {
      if (!detachSetting.checked || !opening.has(id)) return;
      if (child.closed) { opening.delete(id); return; }
      let doc;
      try { doc = child.document; } catch {}
      if (doc?.readyState !== 'complete' || !doc.body?.classList.contains('floating-panel')) {
        if (++attempts < 100) setTimeout(mount, 30);
        else {
          opening.delete(id);
          window.__TAURI__.core.invoke('close_panel_window', { panel: id }).catch(() => child.close());
        }
        return;
      }
      opening.delete(id);
      doc.title = 'Крутой Player — ' + titles[id];
      doc.documentElement.lang = 'ru';
      doc.body.className = 'floating-panel';
      const stylesheet = doc.createElement('link');
      stylesheet.rel = 'stylesheet';
      stylesheet.href = new URL('./style.css', document.baseURI).href;
      doc.head.append(stylesheet);
      floating.set(id, child);
      documents.add(doc);
      window.dispatchEvent(new CustomEvent('player-panel-mounted', { detail: doc }));
      refresh();
      const watcher = setInterval(() => {
        if (!child.closed) return;
        clearInterval(watcher);
        documents.delete(doc);
        if (floating.get(id) !== child) return;
        floating.delete(id);
        refresh();
      }, 200);
    }
    mount();
  }

  function dropTarget(event) {
    const panel = document.elementFromPoint(event.clientX, event.clientY)?.closest('.workspace [data-dock-panel]');
    const target = original.find(id => panels[id] === panel);
    if (!target || target === dragging) return null;
    const rect = panel.getBoundingClientRect();
    const x = (event.clientX - rect.left) / rect.width;
    const y = (event.clientY - rect.top) / rect.height;
    const edges = [['left', x], ['right', 1 - x], ['top', y], ['bottom', 1 - y]];
    const edge = edges.sort((a, b) => a[1] - b[1])[0][0];
    return { panel, target, edge };
  }

  for (const id of original) {
    const panel = panels[id];
    panel.dataset.dockPanel = id;
    const header = panel.querySelector('.panel-head, .browse-nav');
    const bar = document.createElement('div');
    bar.className = 'dock-actions';
    bar.hidden = !detachSetting.checked;
    const grip = document.createElement('button');
    grip.type = 'button';
    grip.textContent = '⠿';
    grip.className = 'dock-grip';
    grip.title = 'Перетащить панель к краю другой панели';
    grip.setAttribute('aria-label', grip.title);
    grip.addEventListener('pointerdown', event => {
      if (event.button !== 0 || !detachSetting.checked || floating.has(id)) return;
      event.preventDefault();
      grip.setPointerCapture(event.pointerId);
      dragging = id;
    });
    grip.addEventListener('pointermove', event => {
      if (!grip.hasPointerCapture(event.pointerId)) return;
      const hit = dropTarget(event);
      if (hint === hit?.panel && hint?.dataset.dockEdge === hit?.edge) return;
      if (hint) delete hint.dataset.dockEdge;
      hint = hit?.panel;
      if (hint) hint.dataset.dockEdge = hit.edge;
    });
    grip.addEventListener('pointerup', event => {
      if (!grip.hasPointerCapture(event.pointerId)) return;
      const hit = dropTarget(event);
      clearHint();
      if (hit) dock(id, hit.target, hit.edge);
    });
    grip.addEventListener('lostpointercapture', clearHint);
    const pop = document.createElement('button');
    pop.type = 'button';
    pop.hidden = !detachSetting.checked;
    pop.textContent = '↗';
    pop.title = 'Открепить панель';
    pop.setAttribute('aria-label', pop.title);
    pop.addEventListener('click', () => {
      if (floating.has(id)) returnPanel(id);
      else detach(id);
    });
    bar.append(grip, pop);
    header.append(bar);
  }

  function clearHint() {
    if (hint) delete hint.dataset.dockEdge;
    hint = dragging = null;
  }

  const renderedSplits = new WeakMap();
  const hoverSetting = document.getElementById('hover-panels');
  const libraryList = panels.library.querySelector('#library-list');
  const coverSize = panels.library.querySelector('#library-size');
  const libraryFilter = panels.library.querySelector('.library-filter');
  const libraryTabs = libraryFilter.querySelector('.library-switch');
  hoverSetting.checked = preferences.getItem('hover-panels') === 'true';
  let hoverPanel;
  let pendingHover;
  let hoverTimer;
  let focusedDivider;
  let coverGrid;
  let coverGridRelease;
  const coverCards = () => [...libraryList.querySelectorAll(':scope > .library-album')];

  function canExpand(id) {
    return id === 'library'
      && !document.body.dataset.albumFullscreen && !document.body.classList.contains('clip-fullscreen')
      && !document.fullscreenElement && workspace.contains(panels[id]);
  }

  function horizontalLayout(id) {
    const side = panels[id];
    let root = side;
    while (renderedSplits.get(root.parentElement)?.axis === 'x') root = root.parentElement;
    if (root === side || !root.contains(panels.browse) || !root.clientWidth) return null;
    const lanes = new Map();
    function read(element, width) {
      const branch = renderedSplits.get(element);
      if (branch?.axis !== 'x') return lanes.set(element, width);
      const available = Math.max(0, width - dividerSize);
      const first = available * branch.ratio();
      read(branch.first, first);
      read(branch.second, available - first);
    }
    read(root, root.clientWidth);
    const center = [...lanes.keys()].find(lane => lane.contains(panels.browse));
    return { root, side, center, lanes };
  }

  function captureCoverGrid() {
    if (['compact', 'list'].includes(libraryList.dataset.view)) return;
    const cards = coverCards();
    if (!cards.length) return;
    const style = getComputedStyle(libraryList);
    const widths = style.gridTemplateColumns.split(/\s+/).filter(value => parseFloat(value) > 0);
    if (!widths.length) return;
    const columns = widths.length;
    const gap = parseFloat(style.columnGap) || 0;
    const rows = cards.filter((_, index) => index % columns === 0);
    const scrollTop = libraryList.scrollTop;
    const first = Math.max(0, rows.findIndex(card => card.offsetTop + card.offsetHeight > scrollTop));
    const bottom = scrollTop + libraryList.clientHeight;
    const last = rows.findIndex(card => card.offsetTop >= bottom);
    return {
      cards, widths, columns, first, end: last < 0 ? rows.length : last, bottom,
      pitch: parseFloat(widths[0]) + gap, headerHeight: libraryFilter.offsetHeight, tabsWidth: libraryTabs.offsetWidth,
    };
  }

  function placeCoverGrid(growth, cardsChanged = false) {
    if (!coverGrid) return;
    const { cards, widths, columns, first, end, pitch, headerHeight, tabsWidth, bottom } = coverGrid;
    const extra = Math.max(0, Math.floor((growth + 0.5) / pitch));
    if (!cardsChanged && coverGrid.extra === extra) return;
    coverGrid.extra = extra;
    libraryList.dataset.hoverGrid = '';
    panels.library.style.setProperty('--hover-library-columns', [...widths, ...Array(extra).fill(widths[0])].join(' '));
    panels.library.style.setProperty('--hover-library-header', headerHeight + 'px');
    panels.library.style.setProperty('--hover-library-tabs-width', tabsWidth + 'px');
    panels.library.style.setProperty('--hover-library-bottom', bottom + 'px');
    const fixed = Math.min(end * columns, cards.length);
    const extraCards = Math.min((end - first) * extra, cards.length - fixed);
    function place(card, row, column) {
      card.style.setProperty('--hover-cover-row', String(row + 1));
      card.style.setProperty('--hover-cover-column', String(column + 1));
    }
    // Keep the compact grid through the last visible row and fill the new column from the following items.
    for (let index = 0; index < fixed; index++) {
      place(cards[index], Math.floor(index / columns), index % columns);
    }
    for (let index = 0; index < extraCards; index++) {
      place(cards[fixed + index], first + Math.floor(index / extra), columns + index % extra);
    }
    const start = fixed + extraCards;
    for (let index = start; index < cards.length; index++) {
      const offset = index - start;
      place(cards[index], end + Math.floor(offset / (columns + extra)), offset % (columns + extra));
    }
  }

  function unfreezeCoverGrid() {
    clearTimeout(coverGridRelease);
    coverGridRelease = undefined;
    if (!coverGrid) return;
    delete libraryList.dataset.hoverGrid;
    panels.library.style.removeProperty('--hover-library-columns');
    panels.library.style.removeProperty('--hover-library-header');
    panels.library.style.removeProperty('--hover-library-tabs-width');
    panels.library.style.removeProperty('--hover-library-bottom');
    for (const card of coverGrid.cards) {
      card.style.removeProperty('--hover-cover-row');
      card.style.removeProperty('--hover-cover-column');
    }
    coverGrid = undefined;
  }

  function visitSplits(element, run) {
    const branch = renderedSplits.get(element);
    if (!branch) return;
    run(element, branch);
    visitSplits(branch.first, run);
    visitSplits(branch.second, run);
  }

  function applyHoverLayout(keepCoversDuringCollapse = false) {
    workspace.toggleAttribute('data-hover-panels', hoverSetting.checked);
    if (!sizeMenu.hidden) return;
    const geometry = hoverSetting.checked && canExpand(hoverPanel) && horizontalLayout(hoverPanel);
    const ratios = new Map();
    function apply(element) {
      if (geometry.lanes.has(element)) return geometry.lanes.get(element);
      const group = renderedSplits.get(element);
      const first = apply(group.first);
      const second = apply(group.second);
      ratios.set(element, String(first / Math.max(1, first + second)));
      return first + second + dividerSize;
    }
    if (geometry) {
      clearTimeout(coverGridRelease);
      coverGridRelease = undefined;
      const { root, side, center, lanes } = geometry;
      const base = lanes.get(side);
      const centerWidth = lanes.get(center);
      coverGrid ||= captureCoverGrid();
      const desired = expandedSizes.library ?? base + (coverGrid?.pitch || Number(coverSize.value) + 26);
      const growth = Math.max(0, Math.min(desired - base, centerWidth - 170));
      placeCoverGrid(growth);
      lanes.set(side, base + growth);
      lanes.set(center, centerWidth - growth);
      apply(root);
    } else if (coverGrid && keepCoversDuringCollapse && motionEnabled()
        && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      coverGridRelease ??= setTimeout(unfreezeCoverGrid, 225);
    } else unfreezeCoverGrid();
    visitSplits(workspace.firstElementChild, (element, branch) => {
      if (branch.axis !== 'x') return;
      const ratio = ratios.get(element);
      if (ratio) {
        if (element.style.getPropertyValue('--dock-hover-ratio') !== ratio) element.style.setProperty('--dock-hover-ratio', ratio);
      } else element.style.removeProperty('--dock-hover-ratio');
    });
  }

  function clearHoverLayout(keepCoversDuringCollapse = false) {
    clearTimeout(hoverTimer);
    hoverPanel = pendingHover = undefined;
    applyHoverLayout(keepCoversDuringCollapse === true);
  }

  function closeSizeMenu(focus = false) {
    if (sizeMenu.hidden) return;
    sizeMenu.hidden = true;
    workspace.removeAttribute('data-size-menu-open');
    if (focus) focusedDivider?.focus({ preventScroll: true });
    focusedDivider = undefined;
    applyHoverLayout();
  }
  document.addEventListener('pointerdown', event => {
    if (sizeMenu.hidden || sizeMenu.contains(event.target)
        || (event.button === 2 && event.target.closest('.splitter'))) return;
    closeSizeMenu();
  });
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || sizeMenu.hidden) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    closeSizeMenu(true);
  }, true);

  hoverSetting.addEventListener('change', () => {
    preferences.setItem('hover-panels', String(hoverSetting.checked));
    clearHoverLayout();
  });
  workspace.addEventListener('pointermove', event => {
    if (!hoverSetting.checked || !sizeMenu.hidden || event.buttons || event.pointerType !== 'mouse') return;
    if (event.target.closest('.splitter')) {
      clearTimeout(hoverTimer);
      pendingHover = hoverPanel;
      return;
    }
    const panel = event.target.closest('[data-dock-panel]')?.dataset.dockPanel;
    const eligible = canExpand(panel) ? panel : undefined;
    if (eligible === pendingHover) return;
    clearTimeout(hoverTimer);
    pendingHover = eligible;
    if (eligible === hoverPanel) return;
    hoverTimer = setTimeout(() => {
      hoverPanel = eligible;
      applyHoverLayout(!eligible);
    }, 140);
  });
  workspace.addEventListener('pointerleave', () => {
    if (sizeMenu.hidden && !workspace.hasAttribute('data-hover-resizing')) clearHoverLayout(true);
  });
  document.addEventListener('pointermove', event => {
    if (hoverPanel && !event.buttons && !workspace.contains(event.target) && sizeMenu.hidden) clearHoverLayout(true);
  });
  workspace.addEventListener('pointerdown', () => {
    clearTimeout(hoverTimer);
    pendingHover = hoverPanel;
  }, true);
  window.addEventListener('blur', () => {
    closeSizeMenu();
    workspace.removeAttribute('data-hover-resizing');
    clearHoverLayout();
  });
  document.addEventListener('fullscreenchange', clearHoverLayout);
  new ResizeObserver(() => clearHoverLayout()).observe(workspace);
  const hoverInputs = new MutationObserver(records => {
    if (!hoverPanel && !coverGrid) return;
    if (!canExpand(hoverPanel) || records.some(record => record.type === 'attributes')) {
      clearHoverLayout();
    } else if (coverGrid) {
      coverGrid.cards = coverCards();
      placeCoverGrid(coverGrid.extra * coverGrid.pitch, true);
    }
  });
  hoverInputs.observe(libraryList, { attributeFilter: ['style', 'data-view'], childList: true });
  const clampRatio = value => Math.max(.12, Math.min(.88, value));

  function render(tree, visible, afterMount) {
    if (typeof tree === 'string') return visible.has(tree) ? panels[tree] : null;
    const first = render(tree.first, visible, afterMount);
    const second = render(tree.second, visible, afterMount);
    if (!first || !second) return first || second;
    const group = document.createElement('div');
    group.className = 'dock-split dock-' + tree.axis;
    const handle = document.createElement('div');
    handle.className = 'splitter';
    handle.tabIndex = 0;
    handle.setAttribute('role', 'separator');
    handle.setAttribute('aria-orientation', tree.axis === 'x' ? 'vertical' : 'horizontal');
    handle.setAttribute('aria-label', 'Размер панелей');
    handle.title = 'Перетащи для изменения размера. Правый клик — запомнить размер. Двойной клик — восстановить.';
    const horizontal = tree.axis === 'x';
    const extent = () => (horizontal ? group.clientWidth : group.clientHeight) - dividerSize;
    const sizeKey = JSON.stringify([tree.axis, panelIds(first), panelIds(second)]);
    const update = value => {
      tree.ratio = clampRatio(value);
      group.style.setProperty('--dock-ratio', String(tree.ratio));
      handle.setAttribute('aria-valuenow', Math.round(tree.ratio * 100));
    };
    renderedSplits.set(group, { axis: tree.axis, first, second, update, ratio: () => tree.ratio });

    function adjacentExpandedPanel() {
      if (!horizontal || !hoverSetting.checked) return undefined;
      function edge(element, side) {
        const branch = renderedSplits.get(element);
        return branch?.axis === 'x' ? edge(branch[side], side) : element.dataset.dockPanel;
      }
      const choices = [edge(first, 'second'), edge(second, 'first')].filter(id => canExpand(id) && horizontalLayout(id));
      return choices.includes(hoverPanel) ? hoverPanel : choices[0];
    }

    function resizeFromCurrentLayout() {
      const available = Math.max(1, extent());
      const fixed = [
        { element: first, keepFirst: true },
        { element: second, keepFirst: false },
      ].flatMap(({ element, keepFirst }) => {
        const child = renderedSplits.get(element);
        if (child?.axis !== tree.axis) return [];
        const far = keepFirst ? child.first : child.second;
        return [{ child, keepFirst, pixels: horizontal ? far.offsetWidth : far.offsetHeight }];
      });
      // Leave enough space for the far panel and the minimum width of its neighbor.
      const minimum = keepFirst => {
        const space = fixed.find(item => item.keepFirst === keepFirst);
        return space ? (space.pixels / .88 + dividerSize) / available : .12;
      };
      const low = Math.max(.12, Math.min(tree.ratio, minimum(true)));
      const high = Math.min(.88, Math.max(tree.ratio, 1 - minimum(false)));
      return value => {
        const ratio = Math.max(low, Math.min(high, value));
        update(ratio);
        for (const { child, keepFirst, pixels } of fixed) {
          const space = Math.max(1, available * (keepFirst ? ratio : 1 - ratio) - dividerSize);
          child.update(keepFirst ? pixels / space : 1 - pixels / space);
        }
      };
    }
    update(tree.ratio);
    if (Number.isFinite(tree.initialSize)) {
      afterMount.push(() => {
        const ratio = tree.initialSize / Math.max(1, extent());
        update(tree.before ? ratio : 1 - ratio);
        delete tree.initialSize;
        delete tree.before;
      });
    }
    let gesture;
    let resizeFrame = 0;
    handle.addEventListener('pointerdown', event => {
      if (event.button !== 0 || !event.isPrimary || document.getElementById('cover-viewer')?.open) return;
      closeSizeMenu();
      cancelAnimationFrame(resizeFrame);
      const side = adjacentExpandedPanel();
      gesture = { coordinate: horizontal ? event.clientX : event.clientY };
      if (side && side === hoverPanel) {
        gesture.side = side;
        gesture.width = panels[side].getBoundingClientRect().width;
        gesture.direction = first.contains(panels[side]) ? 1 : -1;
      }
      handle.setPointerCapture(event.pointerId);
    });
    handle.addEventListener('pointermove', event => {
      if (!gesture || !handle.hasPointerCapture(event.pointerId)) return;
      if (document.getElementById('cover-viewer')?.open) {
        handle.releasePointerCapture(event.pointerId);
        return;
      }
      const coordinate = horizontal ? event.clientX : event.clientY;
      const distance = coordinate - gesture.coordinate;
      if (!gesture.changed && Math.abs(distance) < 2) return;
      workspace.setAttribute('data-hover-resizing', '');
      if (gesture.side) {
        expandedSizes[gesture.side] = gesture.width + gesture.direction * distance;
        applyHoverLayout();
      } else {
        if (!gesture.changed) {
          clearHoverLayout();
          gesture.ratio = tree.ratio;
          gesture.extent = Math.max(1, extent());
          gesture.resize = resizeFromCurrentLayout();
        }
        gesture.resize(gesture.ratio + distance / gesture.extent);
      }
      gesture.changed = true;
    });
    handle.addEventListener('lostpointercapture', () => {
      workspace.removeAttribute('data-hover-resizing');
      if (gesture?.changed && !gesture.side) save();
      gesture = undefined;
    });
    handle.addEventListener('contextmenu', event => {
      event.preventDefault();
      if (document.getElementById('cover-viewer')?.open) return;
      clearTimeout(hoverTimer);
      pendingHover = hoverPanel;
      const side = adjacentExpandedPanel();
      const normalSize = horizontal ? first.offsetWidth : first.offsetHeight;
      const expandedSize = side && panels[side].offsetWidth;
      const frozen = [];
      visitSplits(workspace.firstElementChild, (element, branch) => {
        if (branch.axis !== 'x' || !element.clientWidth) return;
        frozen.push([element, branch.first.getBoundingClientRect().width / Math.max(1, element.clientWidth - dividerSize)]);
      });
      workspace.setAttribute('data-size-menu-open', '');
      for (const [element, ratio] of frozen) element.style.setProperty('--dock-hover-ratio', String(ratio));
      focusedDivider = handle;
      rememberExpanded.hidden = !side;
      sizeMenu.hidden = false;
      sizeMenu.style.left = Math.max(4, Math.min(event.clientX, innerWidth - sizeMenu.offsetWidth - 4)) + 'px';
      sizeMenu.style.top = Math.max(4, Math.min(event.clientY, innerHeight - sizeMenu.offsetHeight - 4)) + 'px';
      rememberNormal.onclick = () => {
        savedSizes[sizeKey] = normalSize;
        preferences.setItem('dock-default-sizes', JSON.stringify(savedSizes));
        closeSizeMenu(true);
      };
      rememberExpanded.onclick = () => {
        if (!side) return;
        savedExpanded[side] = expandedSizes[side] = expandedSize;
        preferences.setItem('dock-hover-sizes', JSON.stringify(savedExpanded));
        closeSizeMenu(true);
      };
      rememberNormal.focus({ preventScroll: true });
    });
    handle.addEventListener('dblclick', () => {
      const side = adjacentExpandedPanel();
      if (side && side === hoverPanel) {
        expandedSizes[side] = savedExpanded[side];
        applyHoverLayout();
        return;
      }
      const saved = savedSizes[sizeKey];
      cancelAnimationFrame(resizeFrame);
      const start = tree.ratio;
      const target = Number.isFinite(saved) ? saved / Math.max(1, extent()) : .5;
      const resize = resizeFromCurrentLayout();
      if (!motionEnabled()) {
        resize(target);
        save();
        return;
      }
      const started = performance.now();
      function tick(now) {
        if (!group.isConnected) return;
        const progress = motionEnabled() ? Math.min(1, (now - started) / 265) : 1;
        resize(start + (target - start) * (1 - (1 - progress) ** 3));
        if (progress < 1) resizeFrame = requestAnimationFrame(tick);
        else save();
      }
      resizeFrame = requestAnimationFrame(tick);
    });
    handle.addEventListener('keydown', event => {
      const keys = tree.axis === 'x' ? ['ArrowLeft', 'ArrowRight'] : ['ArrowUp', 'ArrowDown'];
      if (!keys.includes(event.key)) return;
      event.preventDefault();
      event.stopPropagation();
      cancelAnimationFrame(resizeFrame);
      const direction = event.key === keys[0] ? -1 : 1;
      const side = adjacentExpandedPanel();
      if (side && side === hoverPanel) {
        const sign = first.contains(panels[side]) ? 1 : -1;
        expandedSizes[side] = panels[side].offsetWidth + sign * direction * extent() * .025;
        applyHoverLayout();
        return;
      }
      resizeFromCurrentLayout()(tree.ratio + direction * .025);
      save();
    });
    group.append(first, handle, second);
    return group;
  }

  function refresh() {
    const full = document.body.dataset.albumFullscreen;
    const visible = new Set(original.filter(id => !floating.has(id)));
    if (full && !document.body.classList.contains('clip-fullscreen')) {
      visible.clear();
      const id = full === 'library' ? 'library' : 'browse';
      if (floating.has(id)) {
        const child = floating.get(id);
        documents.delete(child.document);
        floating.delete(id);
        window.__TAURI__.core.invoke('close_panel_window', { panel: id }).catch(() => child.close());
      }
      if (!floating.has(id)) visible.add(id);
    } else if (document.body.classList.contains('track-page-wide') && !document.body.classList.contains('clip-fullscreen') && visible.size > 1) {
      visible.delete('now');
    }
    const visibleKey = [...visible].join(',');
    if (renderedLayout !== layout || renderedPanels !== visibleKey) {
      closeSizeMenu();
      renderedLayout = layout;
      renderedPanels = visibleKey;
      const afterMount = [];
      const subtree = render(layout, visible, afterMount);
      workspace.replaceChildren(...[subtree].filter(Boolean));
      afterMount.forEach(apply => apply());
    }
    for (const id of original) {
      if (visible.has(id)) continue;
      const child = floating.get(id);
      if (child && !child.closed) {
        if (panels[id].ownerDocument !== child.document) child.document.body.append(panels[id]);
        const source = document.documentElement;
        const target = child.document.documentElement;
        if (target.dataset.motion !== 'off' && source.dataset.motion === 'off') {
          for (const effect of child.document.getAnimations()) effect.cancel();
        }
        target.dataset.theme = source.dataset.theme;
        target.toggleAttribute('data-track-accent-motion', source.hasAttribute('data-track-accent-motion'));
        for (const [setting, value] of Object.entries(source.dataset)) {
          if (setting.startsWith('motion')) target.dataset[setting] = value;
        }
        for (const prop of source.style) {
          const value = source.style.getPropertyValue(prop);
          if (target.style.getPropertyValue(prop) !== value) target.style.setProperty(prop, value);
        }
      } else {
        panels[id].hidden = !(id === 'now' && full === 'album' && document.body.classList.contains('side-panel-open'));
        if (panels[id].parentNode !== workspace) workspace.append(panels[id]);
      }
    }
    for (const id of visible) panels[id].hidden = false;
    for (const [id] of floating) {
      panels[id].hidden = false;
      const pop = panels[id].querySelector('.dock-actions button:last-child');
      pop.hidden = false;
      pop.textContent = '↙';
      pop.title = 'Вернуть панель';
      pop.setAttribute('aria-label', pop.title);
    }
    if (full || document.body.classList.contains('clip-fullscreen') || !visible.has(hoverPanel)) clearHoverLayout();
    else applyHoverLayout();
    for (const id of original.filter(id => !floating.has(id))) {
      const bar = panels[id].querySelector('.dock-actions');
      bar.hidden = !detachSetting.checked;
      const pop = bar.lastElementChild;
      pop.hidden = !detachSetting.checked;
      pop.textContent = '↗';
      pop.title = 'Открепить панель';
      pop.setAttribute('aria-label', pop.title);
    }
  }

  leftHandle.remove();
  rightHandle.remove();
  refresh();
  window.returnDockPanel = returnPanel;
  refresh.returnPanel = returnPanel;
  return refresh;
}
