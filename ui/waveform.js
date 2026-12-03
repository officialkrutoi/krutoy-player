export function waveformControl(input, onSeek) {
  const frame = input.closest('.waveform-control');
  const canvas = frame.querySelector('canvas');
  const tooltip = frame.querySelector('.waveform-tooltip');
  const context = canvas.getContext('2d');
  let time = 0;
  let duration = 0;
  let peaks = [];
  let hover = null;
  let pointer = null;
  let bars = [];
  let processed;
  let barWidth = 0;
  let measuredWidth = 0;
  let measuredHeight = 0;
  let measuredPeaks;
  let drawPending = false;
  let accent;
  let effectAccent;
  let accentChanging = false;
  const root = frame.ownerDocument.documentElement;
  function readPalette() {
    const style = getComputedStyle(root);
    accent = style.getPropertyValue('--theme-accent').trim() || '#ffffff';
    const background = root.style.getPropertyValue('--panel').trim() || '#141414';
    effectAccent = 'color-mix(in srgb, ' + accent + ' 56%, ' + background + ')';
  }
  readPalette();

  function scheduleDraw() {
    if (drawPending) return;
    drawPending = true;
    requestAnimationFrame(() => {
      drawPending = false;
      if (accentChanging) readPalette();
      draw();
      if (accentChanging) {
        accentChanging = root.getAnimations().some(animation => animation.transitionProperty === '--theme-accent');
        if (accentChanging) scheduleDraw();
      }
    });
  }

  function draw() {
    const { clientWidth: width, clientHeight: height } = frame;
    if (!width || !height) return;
    const ratio = window.devicePixelRatio || 1;
    const bitmapWidth = Math.round(width * ratio);
    const bitmapHeight = Math.round(height * ratio);
    if (canvas.width !== bitmapWidth || canvas.height !== bitmapHeight) {
      canvas.width = bitmapWidth;
      canvas.height = bitmapHeight;
    }
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, width, height);
    const played = duration > 0 ? Math.min(1, time / duration) * width : 0;
    const baseline = Math.floor(height * 0.72);
    if (!peaks.length) {
      context.fillStyle = '#454545';
      context.fillRect(0, baseline - 2, width, 2);
      context.fillStyle = accent;
      context.fillRect(0, baseline - 2, played, 2);
    } else {
      if (measuredWidth !== width || measuredHeight !== height || measuredPeaks !== peaks) {
        measuredWidth = width;
        measuredHeight = height;
        measuredPeaks = peaks;
        const count = Math.max(1, Math.min(peaks.length, Math.floor(width / 3)));
        const pitch = width / count;
        barWidth = Math.max(1, pitch - 1.2);
        bars = Array.from({ length: count }, (_, bar) => {
          const first = Math.floor(bar * peaks.length / count);
          const last = Math.floor((bar + 1) * peaks.length / count);
          let peak = 0;
          for (let index = first; index < last; index++) peak = Math.max(peak, peaks[index]);
          const x = bar * pitch;
          const body = Math.max(1, (peak / 255) * (baseline - 3));
          const reflection = Math.max(1, body * 0.3);
          return { x, body, reflection };
        });
      }
      for (let i = 0; i < bars.length; i++) {
        const { x, body, reflection } = bars[i];
        let wetBody = body;
        if (processed) {
          const first = Math.floor(i * processed.length / bars.length);
          const last = Math.ceil((i + 1) * processed.length / bars.length);
          let sum = 0, samples = 0;
          for (let j = first; j < last; j++) {
            if (!Number.isFinite(processed[j])) continue;
            sum += processed[j];
            samples++;
          }
          if (samples) wetBody = Math.max(1, Math.min(baseline - 3, body * sum / samples));
        }
        if (wetBody > body) {
          context.fillStyle = effectAccent;
          context.fillRect(x, baseline - wetBody, barWidth, wetBody);
        }
        context.fillStyle = x < played ? accent : hover !== null && x < hover * width ? '#9c9c9c' : '#656565';
        context.fillRect(x, baseline - body, barWidth, body);
        context.globalAlpha = 0.35;
        context.fillRect(x, baseline + 2, barWidth, reflection);
        context.globalAlpha = 1;
        if (wetBody < body) {
          context.fillStyle = effectAccent;
          context.fillRect(x, baseline - wetBody, Math.max(1, barWidth * 0.58), wetBody);
        }
      }
    }
    if (hover !== null) {
      context.fillStyle = '#ecf2e7';
      context.fillRect(Math.min(width - 1, hover * width), 1, 1, height - 2);
    }
  }

  function movePointer(event) {
    if (!duration) return;
    const { left, width } = frame.getBoundingClientRect();
    if (!width) return;
    hover = Math.max(0, Math.min(1, (event.clientX - left) / width));
    const seconds = hover * duration;
    const whole = Math.floor(seconds);
    tooltip.textContent = Math.floor(whole / 60) + ':' + String(whole % 60).padStart(2, '0');
    tooltip.style.left = Math.max(23, Math.min(width - 23, hover * width)) + 'px';
    tooltip.hidden = false;
    if (pointer === event.pointerId) onSeek(seconds);
    scheduleDraw();
  }

  function clearHover() {
    hover = null;
    tooltip.hidden = true;
    scheduleDraw();
  }

  input.addEventListener('pointerdown', event => {
    if (!duration || event.button !== 0) return;
    event.preventDefault();
    if (document.activeElement === input) input.blur();
    input.setPointerCapture(event.pointerId);
    pointer = event.pointerId;
    movePointer(event);
  });
  input.addEventListener('pointermove', movePointer);
  input.addEventListener('lostpointercapture', () => {
    pointer = null;
    clearHover();
  });
  input.addEventListener('pointerleave', () => { if (pointer === null) clearHover(); });
  new ResizeObserver(scheduleDraw).observe(frame);
  window.addEventListener('player-theme-change', ({ detail }) => {
    accentChanging = Boolean(detail?.animateAccent);
    if (!accentChanging) readPalette();
    scheduleDraw();
  });

  return {
    setProcessed(levels) {
      processed = levels;
      if (frame.getClientRects().length) scheduleDraw();
    },
    update(position, total, levels) {
      if (levels !== peaks || duration !== total) {
        peaks = levels;
        duration = total;
        hover = null;
        tooltip.hidden = true;
        scheduleDraw();
      }
      if (time !== position) {
        time = position;
        scheduleDraw();
      }
      const state = peaks.length ? 'ready' : 'empty';
      if (frame.dataset.waveform !== state) frame.dataset.waveform = state;
    },
  };
}
