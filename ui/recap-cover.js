const covers = new Map();

export function playbackCover(year) {
  if (covers.has(year)) return covers.get(year);
  const canvas = document.createElement('canvas');
  const size = canvas.width = canvas.height = 512;
  const ctx = canvas.getContext('2d');
  const background = ctx.createLinearGradient(64, 0, 488, size);
  background.addColorStop(0, '#fdf172');
  background.addColorStop(.42, '#ff8156');
  background.addColorStop(1, '#e0528d');
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, size, size);

  ctx.save();
  ctx.translate(367, 141);
  ctx.rotate(-.28);
  ctx.scale(1.3, .72);
  ctx.fillStyle = '#22203b';
  ctx.beginPath();
  ctx.arc(0, 0, 199, 0, Math.PI * 2);
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = '#fdf17269';
  for (let radius = 62; radius < 198; radius += 12) {
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.fillStyle = '#fcf39a';
  ctx.beginPath();
  ctx.arc(0, 0, 56, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#22203b';
  for (const [index, length] of [19, 34, 49, 31, 16].entries()) {
    ctx.fillRect((index - 2) * 11 - 3, -length / 2, 6, length);
  }
  ctx.restore();

  ctx.strokeStyle = '#33203955';
  ctx.lineWidth = 2;
  ctx.strokeRect(21, 21, size - 42, size - 42);
  ctx.fillStyle = '#22203b';
  ctx.font = '800 18px "Segoe UI", sans-serif';
  ctx.fillText('КРУТОЙ PLAYER', 36, 57);
  ctx.font = '900 44px "Segoe UI", sans-serif';
  ctx.fillText('YOUR PLAYBACK', 34, 333, 443);
  ctx.font = '900 148px "Segoe UI Black", "Arial Black", sans-serif';
  ctx.fillText(String(year), 30, 458, 449);
  const image = canvas.toDataURL('image/png');
  covers.set(year, image);
  return image;
}

export function recapPlaylistYear(playlist) {
  return playlist?.recapYear || Number(/^recap-(?:playback|preview)-(\d{4})$/.exec(playlist?.id)?.[1]) || 0;
}
