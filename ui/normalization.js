import { preferences } from './profile-storage.js';
export function loudnessCorrection(lufs, peak) {
  if (!Number.isFinite(lufs) || lufs <= -70) return 0;
  const desired = -14 - lufs;
  return Math.min(desired, Number.isFinite(peak) ? -1 - peak : 0);
}

const sleepPreset = {
  low: -3, high: -5, threshold: -28, knee: 12, ratio: 5, attack: 0.004, release: 0.65, output: -5,
};
const presets = {
  off: {},
  work: {
    low: -2, high: -1, threshold: -23, knee: 16, ratio: 3, attack: 0.012, release: 0.45, output: 1.5,
  },
  sleep: sleepPreset,
  tv: { ...sleepPreset, high: -6, highFrequency: 7000, output: 0 },
};
function presetDefaults(name) {
  return name === 'off'
    ? { low: 0, high: 0, threshold: 0, knee: 0, ratio: 1, attack: 0.012, release: 0.45, output: 0, enabled: false }
    : { ...presets[name], enabled: true };
}

export function setupNormalization(elements, toggle, status, presetPicker, effectsStatus) {
  let context;
  let gain;
  let effects;
  let meters;
  let analysis;
  let audioUnavailable = false;

  toggle.checked = preferences.getItem('normalize-volume') === 'true';
  const savedPreset = preferences.getItem('effects-preset');
  presetPicker.value = Object.hasOwn(presets, savedPreset) ? savedPreset : 'off';
  function currentPreset() { return presetDefaults(presetPicker.value); }

  function updateGain(immediate = false) {
    const albumMode = Number.isFinite(analysis?.albumLufs);
    const lufs = albumMode ? analysis.albumLufs : analysis?.integratedLufs;
    const peak = albumMode ? analysis.albumPeakDb : analysis?.truePeakDb;
    const measured = Number.isFinite(lufs) && lufs > -70;
    const correction = toggle.checked ? loudnessCorrection(lufs, peak) : 0;
    if (gain) {
      gain.gain.cancelScheduledValues(context.currentTime);
      const level = 10 ** (correction / 20);
      if (immediate) gain.gain.setValueAtTime(level, context.currentTime);
      else gain.gain.setTargetAtTime(level, context.currentTime, 0.025);
    }
    if (!toggle.checked) status.textContent = 'Выравнивание между треками выключено.';
    else if (audioUnavailable) status.textContent = 'Не удалось подключить выравнивание звука.';
    else if (measured) status.textContent = (albumMode ? 'Поправка для альбома: ' : 'Поправка для текущего трека: ') + (correction > 0 ? '+' : '') + correction.toFixed(1) + ' дБ.';
    else status.textContent = 'Поправка применяется после измерения громкости звуковой дорожки.';
  }

  function applyPreset(immediate = false) {
    const preset = currentPreset();
    effectsStatus.hidden = !audioUnavailable;
    effectsStatus.textContent = audioUnavailable ? 'Не удалось подключить обработку звука.' : '';
    if (!effects) return;
    const { bass, treble, compressor, dry, wet } = effects;
    const now = context.currentTime;
    const smooth = (param, value) => {
      param.cancelScheduledValues(now);
      if (immediate) param.setValueAtTime(value, now);
      else param.setTargetAtTime(value, now, 0.015);
    };
    if (preset.enabled) {
      smooth(bass.gain, preset.low);
      smooth(treble.frequency, preset.highFrequency ?? 3600);
      smooth(treble.gain, preset.high);
      for (const param of ['threshold', 'knee', 'ratio', 'attack', 'release']) {
        smooth(compressor[param], preset[param]);
      }
    }
    smooth(dry.gain, preset.enabled ? 0 : 1);
    smooth(wet.gain, preset.enabled ? 10 ** (preset.output / 20) : 0);
  }

  function activate() {
    if (audioUnavailable || (!context && !toggle.checked && !currentPreset().enabled)) return;
    try {
      if (!context) {
        context = new AudioContext();
        gain = context.createGain();
        const dry = context.createGain();
        const wet = context.createGain();
        const bass = context.createBiquadFilter();
        const treble = context.createBiquadFilter();
        const compressor = context.createDynamicsCompressor();
        bass.type = 'lowshelf';
        bass.frequency.value = 110;
        treble.type = 'highshelf';
        const output = context.createGain();
        const inputMeter = context.createAnalyser();
        const outputMeter = context.createAnalyser();
        inputMeter.fftSize = outputMeter.fftSize = 2048;
        gain.connect(inputMeter);
        gain.connect(dry).connect(output);
        gain.connect(bass).connect(treble).connect(compressor).connect(wet).connect(output);
        output.connect(outputMeter).connect(context.destination);
        meters = { inputMeter, outputMeter, buffer: new Float32Array(inputMeter.fftSize) };
        effects = { bass, treble, compressor, dry, wet };
        applyPreset(true);
        for (const element of elements) context.createMediaElementSource(element).connect(gain);
      }
      if (context.state === 'suspended') context.resume().catch(() => {});
    } catch {
      audioUnavailable = true;
      applyPreset();
    }
    updateGain();
  }

  toggle.addEventListener('change', () => {
    preferences.setItem('normalize-volume', String(toggle.checked));
    if (toggle.checked) activate();
    else updateGain();
  });
  presetPicker.addEventListener('change', () => {
    preferences.setItem('effects-preset', presetPicker.value);
    activate();
    applyPreset();
  });
  updateGain();
  applyPreset();

  return {
    activate,
    level() {
      if (!meters || context.state !== 'running') return null;
      const { outputMeter, buffer } = meters;
      outputMeter.getFloatTimeDomainData(buffer);
      let squares = 0;
      for (const value of buffer) squares += value * value;
      return Math.min(1, Math.sqrt(squares / buffer.length) * 4);
    },
    measurePreset() {
      if (!meters || context.state !== 'running' || !currentPreset().enabled) return null;
      const { inputMeter, outputMeter, buffer } = meters;
      const rms = meter => {
        meter.getFloatTimeDomainData(buffer);
        let squares = 0;
        for (const value of buffer) squares += value * value;
        return Math.sqrt(squares / buffer.length);
      };
      const input = rms(inputMeter);
      return input > .001 ? Math.min(4, rms(outputMeter) / input) : null;
    },
    get enabled() { return toggle.checked; },
    setAnalysis(value, immediate = false) {
      analysis = value;
      updateGain(immediate);
    },
  };
}
