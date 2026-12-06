let hideTimer;
let firstDeadline = 0;
let hovered = false;
let pendingVolume;
let senderName;
let volumeTimer;
const volume = document.getElementById('popup-volume');
const percent = document.getElementById('popup-percent');
const play = document.getElementById('popup-play');

function syncControls() {
  const playing = localStorage.getItem('popup-playing') === 'true';
  const guest = localStorage.getItem('popup-room-guest') === 'true';
  let navigation;
  try { navigation = JSON.parse(localStorage.getItem('popup-room-navigation')); } catch {}
  for (const control of document.querySelectorAll('[data-direction]:not([data-direction="play"])')) {
    control.disabled = guest && !navigation?.[control.dataset.direction];
  }
  let room;
  try { room = JSON.parse(localStorage.getItem('popup-room-status')); } catch {}
  document.getElementById('popup-caption').textContent = senderName ? 'Транслирует ' + senderName : room ? 'Комната · ' + (room.hostName || 'Ведущий') : 'Сейчас играет';
  const listeners = document.getElementById('popup-listeners');
  listeners.hidden = !room;
  listeners.textContent = room ? 'Слушают ' + room.listeners + ' · в комнате ' + room.members : '';
  play.textContent = playing ? 'Ⅱ' : '▶';
  play.title = playing ? 'Пауза' : 'Воспроизвести';
  play.setAttribute('aria-label', play.title);
  if (!volume.matches(':active') && pendingVolume === undefined) {
    volume.value = Math.round(Number(localStorage.getItem('volume') ?? 0.8) * 100);
    percent.textContent = volume.value + '%';
  }
}
window.addEventListener('storage', event => {
  if (['popup-playing', 'popup-room-guest', 'popup-room-status', 'popup-room-navigation', 'volume'].includes(event.key)) syncControls();
});
volume.addEventListener('input', () => { percent.textContent = volume.value + '%'; });
function sendVolume() {
  clearTimeout(volumeTimer);
  const value = Number(volume.value);
  pendingVolume = value;
  window.__TAURI__.core.invoke('popup_volume', { percent: value }).then(() => {
    if (pendingVolume === value) pendingVolume = undefined;
  }).catch(error => {
    if (pendingVolume === value) pendingVolume = undefined;
    syncControls();
    console.warn(error);
  });
}
volume.addEventListener('change', sendVolume);
document.addEventListener('wheel', event => {
  if (!event.deltaY) return;
  event.preventDefault();
  volume.value = Math.max(0, Math.min(100, Number(volume.value) - Math.sign(event.deltaY) * (event.ctrlKey ? 1 : 5)));
  percent.textContent = volume.value + '%';
  pendingVolume = Number(volume.value);
  clearTimeout(volumeTimer);
  volumeTimer = setTimeout(sendVolume, 60);
}, { passive: false });
document.getElementById('popup-close').addEventListener('click', () => {
  clearTimeout(hideTimer);
  window.__TAURI__.core.invoke('hide_track_popup').catch(console.warn);
});

function scheduleHide() {
  clearTimeout(hideTimer);
  hideTimer = setTimeout(() => {
    if (hovered) return;
    window.__TAURI__.core.invoke('hide_track_popup').catch(console.warn);
  }, Math.max(2000, firstDeadline - performance.now()));
}
document.body.addEventListener('pointerenter', () => { hovered = true; });
document.body.addEventListener('pointerleave', () => {
  hovered = false;
  scheduleHide();
});

window.showTrack = ({ title, artist, cover, manual, sender }) => {
  senderName = sender;
  syncControls();
  document.getElementById('title').textContent = title;
  document.getElementById('artist').textContent = artist;
  const image = document.querySelector('img');
  image.hidden = !cover;
  if (cover) image.src = cover;
  else image.removeAttribute('src');
  hovered = document.body.matches(':hover');
  firstDeadline = performance.now() + (manual ? 2000 : 5000);
  scheduleHide();
};
document.querySelector('img').addEventListener('error', event => { event.target.hidden = true; });
document.querySelector('.art').addEventListener('click', () => {
  window.__TAURI__.core.invoke('popup_transport', { direction: 'focus' }).catch(console.warn);
});
document.body.addEventListener('contextmenu', event => {
  event.preventDefault();
  window.__TAURI__.core.invoke('popup_transport', { direction: 'bind' }).catch(console.warn);
});
document.body.addEventListener('click', event => {
  if (event.target.closest('.art, button, input, .popup-volume')) return;
  window.__TAURI__.core.invoke('popup_transport', { direction: 'play' }).catch(console.warn);
});
for (const control of document.querySelectorAll('[data-direction]')) {
  control.addEventListener('click', () => {
    window.__TAURI__.core.invoke('popup_transport', { direction: control.dataset.direction }).catch(console.warn);
  });
}
