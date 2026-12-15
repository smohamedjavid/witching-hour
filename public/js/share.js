// The share card (drawn on a canvas, saved as PNG) and the calendar download.

import { DIAL, cellPath, hourAngle, polar } from './lib/geometry.js';
import { RAMP, PAGE, INK, AMBER, hatchColor, hatchWidth } from './lib/colors.js';
import { wrapLines } from './lib/wraptext.js';

const D = DIAL;

function hatchPattern(ctx, color, width = 2) {
  const t = document.createElement('canvas');
  t.width = 6;
  t.height = 6;
  const c = t.getContext('2d');
  c.strokeStyle = color;
  c.lineWidth = width;
  c.beginPath();
  c.moveTo(-1, 7);
  c.lineTo(7, -1);
  c.moveTo(-1, 1);
  c.lineTo(1, -1);
  c.moveTo(5, 7);
  c.lineTo(7, 5);
  c.stroke();
  return ctx.createPattern(t, 'repeat');
}

/**
 * cells: 168 x { bin, solid, nodata }. info: { title, subtitle, sentence }.
 */
export async function drawShareCard(canvas, cells, info) {
  try {
    await Promise.all([document.fonts.load('600 40px Besley'), document.fonts.load('500 40px Besley'), document.fonts.load('400 24px "Libre Franklin"'), document.fonts.load('600 24px "Libre Franklin"')]);
  } catch {
    /* fall back to system fonts */
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('no canvas');
  const W = canvas.width;
  const H = canvas.height;
  ctx.fillStyle = PAGE;
  ctx.fillRect(0, 0, W, H);

  // dial on the left
  const scale = 0.8;
  ctx.save();
  ctx.translate(26, 20);
  ctx.scale(scale, scale);
  const patterns = RAMP.map((_, k) => hatchPattern(ctx, hatchColor(k), hatchWidth(k)));
  for (let ring = 0; ring < D.rings; ring++) {
    for (let h = 0; h < 24; h++) {
      const c = cells[ring * 24 + h];
      const p = new Path2D(cellPath(ring, h));
      if (c.nodata) {
        ctx.strokeStyle = '#B4C6CC';
        ctx.lineWidth = 1;
        ctx.stroke(p);
      } else if (c.solid) {
        ctx.fillStyle = RAMP[c.bin];
        ctx.fill(p);
        if (c.standout === 'low') {
          ctx.strokeStyle = INK;
          ctx.lineWidth = 2.2;
          ctx.stroke(p);
        }
      } else {
        ctx.fillStyle = patterns[c.bin];
        ctx.fill(p);
        ctx.strokeStyle = hatchColor(c.bin);
        ctx.lineWidth = 1;
        ctx.stroke(p);
      }
    }
  }
  ctx.fillStyle = INK;
  ctx.font = '500 19px Besley, Georgia, serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (let h = 0; h < 24; h += 3) {
    const [x, y] = polar(D.cx, D.cy, D.rNumerals - 4, hourAngle(h + 0.5));
    ctx.fillText(String(h).padStart(2, '0'), x, y);
  }
  ctx.strokeStyle = INK;
  ctx.lineWidth = 6;
  for (let h = 0; h < 24; h += 2) {
    ctx.beginPath();
    ctx.arc(D.cx, D.cy, D.rRim + 3, hourAngle(h) - Math.PI / 2, hourAngle(h + 1) - Math.PI / 2);
    ctx.stroke();
  }
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(D.cx, D.cy, D.rRim, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(D.cx, D.cy, D.rRim + 6, 0, Math.PI * 2);
  ctx.stroke();
  ctx.lineWidth = 1.2;
  for (let h = 0; h < 24; h++) {
    const a = hourAngle(h);
    const [x1, y1] = polar(D.cx, D.cy, D.rRim + 6, a);
    const [x2, y2] = polar(D.cx, D.cy, D.rRim + (h % 6 === 0 ? 14 : 9), a);
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  }
  ctx.fillStyle = AMBER;
  ctx.beginPath();
  ctx.arc(D.cx, D.cy, 5, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = INK;
  ctx.font = '500 38px Besley, Georgia, serif';
  ctx.fillText(info.center || '24 h', D.cx, D.cy - 24);
  ctx.font = '400 15px "Libre Franklin", sans-serif';
  ctx.fillStyle = '#48606F';
  ctx.fillText('Mon inner to Sun outer', D.cx, D.cy + 32);
  ctx.restore();

  // text on the right. Every block is wrapped to the column, so nothing can run off the edge.
  const x = 660;
  const w = W - x - 52;
  const fit = (font, text, maxLines) => {
    ctx.font = font;
    return wrapLines((t) => ctx.measureText(t).width, text, w, maxLines);
  };
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#48606F';
  ctx.font = '600 22px "Libre Franklin", sans-serif';
  ctx.fillText('Witching Hour', x, 74);

  ctx.fillStyle = INK;
  let titleFont = '600 52px Besley, Georgia, serif';
  let titleStep = 64;
  let titleLines = fit(titleFont, info.title, 3);
  if (titleLines.length > 2) {
    titleFont = '600 40px Besley, Georgia, serif';
    titleStep = 50;
    titleLines = fit(titleFont, info.title, 2);
  }
  ctx.font = titleFont;
  let y = 150;
  for (const l of titleLines) {
    ctx.fillText(l, x, y);
    y += titleStep;
  }
  ctx.fillStyle = '#48606F';
  const subLines = fit('400 21px "Libre Franklin", sans-serif', info.subtitle, 2);
  y -= 14;
  for (const l of subLines) {
    ctx.fillText(l, x, y);
    y += 28;
  }
  y += 14;

  // the foot: legend and source, wrapped, anchored to the bottom edge
  const foot = [
    ...fit('400 18px "Libre Franklin", sans-serif', 'Solid: stands out from luck. Dark outline: reliably low. Hatched: could be luck.', 3),
    ...fit('400 18px "Libre Franklin", sans-serif', 'Past hours only. Not advice. Data by CoinGecko API', 2),
  ];
  const footTop = H - 36 - foot.length * 26;
  ctx.font = '400 18px "Libre Franklin", sans-serif';
  foot.forEach((l, i) => ctx.fillText(l, x, footTop + 18 + i * 26));

  // the finding: the fullest version that fits, at the largest size that fits
  const room = footTop - 24 - y;
  const options = info.candidates && info.candidates.length ? info.candidates : [info.sentence];
  let chosen = null;
  search: for (const text of options) {
    for (const size of [29, 26, 23, 21]) {
      const step = Math.round(size * 1.38);
      const lines = fit(`400 ${size}px "Libre Franklin", sans-serif`, text, Infinity);
      if (lines.length * step <= room) {
        chosen = { size, step, lines };
        break search;
      }
    }
  }
  if (!chosen) {
    const size = 21;
    const step = Math.round(size * 1.38);
    chosen = { size, step, lines: fit(`400 ${size}px "Libre Franklin", sans-serif`, options[options.length - 1], Math.max(1, Math.floor(room / step))) };
  }
  ctx.fillStyle = INK;
  ctx.font = `400 ${chosen.size}px "Libre Franklin", sans-serif`;
  for (const l of chosen.lines) {
    ctx.fillText(l, x, y + chosen.size);
    y += chosen.step;
  }
}

export function download(filename, blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function canvasToBlob(canvas) {
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('no image'))), 'image/png'));
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  }
}
