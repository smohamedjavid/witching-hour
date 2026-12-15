// The dial: a 24-hour clock face, midnight at the top, seven rings Monday (inner) to Sunday (outer).
// Returns SVG markup as a string. No DOM access here.

import { DIAL, polar, cellPath, arcPath, hourAngle } from './lib/geometry.js';
import { RAMP, PAGE, AMBER, INK, hatchColor, hatchWidth } from './lib/colors.js';
import { DAY_SHORT, DAY_NAMES, pad2 } from './lib/time.js';
import { esc } from './lib/esc.js';

const D = DIAL;
const f1 = (n) => Math.round(n * 10) / 10;

export function hatchDefs(prefix = 'hatch') {
  return RAMP.map(
    (_, k) =>
      `<pattern id="${prefix}-${k}" width="4.8" height="4.8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="4.8" stroke="${hatchColor(k)}" stroke-width="${hatchWidth(k)}"/></pattern>`,
  ).join('');
}

export const cellFill = (cell, prefix = 'hatch') => (cell.solid ? RAMP[cell.bin] : `url(#${prefix}-${cell.bin})`);
export const cellStroke = (cell) => hatchColor(cell.bin);

function sunGlyph(x, y) {
  let rays = '';
  for (let k = 0; k < 8; k++) {
    const a = (k * Math.PI) / 4;
    const [x1, y1] = [Math.sin(a) * 7.5, -Math.cos(a) * 7.5];
    const [x2, y2] = [Math.sin(a) * 11, -Math.cos(a) * 11];
    rays += `<line class="glyphline" x1="${f1(x1)}" y1="${f1(y1)}" x2="${f1(x2)}" y2="${f1(y2)}"/>`;
  }
  return `<g transform="translate(${f1(x)} ${f1(y)})"><circle class="glyph" r="5"/>${rays}</g>`;
}

function moonGlyph(x, y) {
  return `<g transform="translate(${f1(x)} ${f1(y)})"><circle class="glyph" r="8"/><circle cx="4.2" cy="-2.6" r="7" fill="${PAGE}"/></g>`;
}

/**
 * Hand, current-hour outline, the day's elapsed arc and the clock in the middle. `now` = { dow, hour, minute, label }
 * With `sweep`, the hand swings from midnight to the time now (CSS, see .sweep) after the rings have filled in.
 */
export function nowMarkup(now, { sweep = false } = {}) {
  if (!now) return '';
  const th = hourAngle(now.hour + now.minute / 60);
  const deg = f1((th * 180) / Math.PI);
  const [x1, y1] = polar(D.cx, D.cy, 74, th);
  const [x2, y2] = polar(D.cx, D.cy, D.rRim + 10, th);
  const rEl = D.rHole - 9;
  const elapsed = th > 0.02 ? `<path class="elapsed" pathLength="1" d="${arcPath(D.cx, D.cy, rEl, 0, th)}"/>` : '';
  return (
    `<g class="nowlayer${sweep ? ' sweep' : ''}" style="--a:${deg}deg">` +
    `<g class="nowmark"><path class="nowhalo" d="${cellPath(now.dow, now.hour)}"/><path class="nowcell" d="${cellPath(now.dow, now.hour)}"/></g>` +
    elapsed +
    `<g class="handg">` +
    `<line class="handhalo" x1="${f1(x1)}" y1="${f1(y1)}" x2="${f1(x2)}" y2="${f1(y2)}"/>` +
    `<line class="hand" x1="${f1(x1)}" y1="${f1(y1)}" x2="${f1(x2)}" y2="${f1(y2)}"/>` +
    `<circle class="handdot" cx="${f1(x2)}" cy="${f1(y2)}" r="5"/></g>` +
    `<g class="clockg"><text class="clock" x="${D.cx}" y="${D.cy + 6}" text-anchor="middle">${pad2(now.hour)}:${pad2(now.minute)}</text>` +
    `<text class="clocksub" x="${D.cx}" y="${D.cy + 30}" text-anchor="middle">${DAY_NAMES[now.dow]}, ${esc(now.zoneShort)}</text>` +
    `<text class="clocksub" x="${D.cx}" y="${D.cy - 38}" text-anchor="middle">now</text></g>` +
    `</g>`
  );
}

/**
 * cells: 168 x { bin, solid, nodata }
 * opts: { now, wake, bed, cursorSlot, intro, label }
 */
export function dialMarkup(cells, opts) {
  const { now, wake, bed, cursorSlot, intro, label } = opts;
  let out = `<svg class="dial${intro ? ' intro' : ''}" id="dial" viewBox="0 0 ${D.size} ${D.size}" role="application" aria-roledescription="clock-face chart" aria-label="${esc(label)}" tabindex="0">`;
  out += `<defs>${hatchDefs()}</defs>`;

  // bezel
  out += `<g class="frame">`;
  // the rim is a chart's scale border: ink and paper blocks, one pair per two hours
  const rScale = D.rRim + 3;
  const circ = 2 * Math.PI * rScale;
  out += `<circle class="scale" cx="${D.cx}" cy="${D.cy}" r="${rScale}" stroke-dasharray="${f1(circ / 24)} ${f1(circ / 24)}" transform="rotate(-90 ${D.cx} ${D.cy})"/>`;
  out += `<circle class="rim" cx="${D.cx}" cy="${D.cy}" r="${D.rRim}"/><circle class="rim" cx="${D.cx}" cy="${D.cy}" r="${D.rRim + 6}"/>`;
  for (let h = 0; h < 24; h++) {
    const a = hourAngle(h);
    const long = h % 6 === 0;
    const [x1, y1] = polar(D.cx, D.cy, D.rRim + 6, a);
    const [x2, y2] = polar(D.cx, D.cy, D.rRim + (long ? 15 : 9), a);
    out += `<line class="tick" x1="${f1(x1)}" y1="${f1(y1)}" x2="${f1(x2)}" y2="${f1(y2)}"/>`;
    const [tx, ty] = polar(D.cx, D.cy, D.rNumerals, hourAngle(h + 0.5));
    out += `<text class="rimnum${h % 3 === 0 ? '' : ' minor'}" x="${f1(tx)}" y="${f1(ty + 5)}" text-anchor="middle">${pad2(h)}</text>`;
  }
  // the visitor's own day (solid magenta arc) and night (dotted), with a sun at waking and a moon at bedtime
  if (Number.isInteger(wake) && Number.isInteger(bed) && wake !== bed) {
    const aw = hourAngle(wake);
    let ab = hourAngle(bed);
    let aw2 = aw;
    if (ab <= aw2) ab += 2 * Math.PI;
    out += `<path class="wakearc" d="${arcPath(D.cx, D.cy, D.rDay, aw2, ab)}"/>`;
    out += `<path class="sleeparc" d="${arcPath(D.cx, D.cy, D.rDay, ab, aw2 + 2 * Math.PI)}"/>`;
    const [sx, sy] = polar(D.cx, D.cy, D.rDay, aw);
    const [mx, my] = polar(D.cx, D.cy, D.rDay, hourAngle(bed));
    out += sunGlyph(sx, sy) + moonGlyph(mx, my);
  }
  out += `</g>`;

  // cells
  out += `<g class="cells">`;
  for (let ring = 0; ring < D.rings; ring++) {
    for (let h = 0; h < 24; h++) {
      const slot = ring * 24 + h;
      const c = cells[slot];
      const style = `style="--r:${ring};--h:${h}"`;
      const d = cellPath(ring, h);
      if (c.nodata) {
        out += `<path class="cell nodata" data-slot="${slot}" d="${d}" ${style}/>`;
      } else if (c.solid) {
        const low = c.standout === 'low';
        out += `<path class="cell${low ? ' low' : ''}" data-slot="${slot}" d="${d}" fill="${RAMP[c.bin]}"${low ? ` stroke="${INK}" stroke-width="1.8"` : ''} ${style}/>`;
      } else {
        out += `<path class="cell hatched" data-slot="${slot}" d="${d}" fill="url(#hatch-${c.bin})" stroke="${cellStroke(c)}" ${style}/>`;
      }
    }
  }
  out += `</g>`;

  // day names on the midnight radius
  out += `<g class="ringlabels" aria-hidden="true">`;
  for (let ring = 0; ring < D.rings; ring++) {
    const y = D.cy - (D.rHole + (ring + 0.5) * D.ringW) + 4;
    out += `<text class="ringlabel" x="${D.cx + 5}" y="${f1(y)}">${DAY_SHORT[ring]}</text>`;
  }
  out += `</g>`;

  out += `<g id="nowg">${nowMarkup(now, { sweep: !!intro })}</g>`;
  out += `<path class="cursor" id="cursor" d="${cursorSlot != null && cursorSlot >= 0 ? cellPath(Math.floor(cursorSlot / 24), cursorSlot % 24) : ''}"/>`;
  out += `</svg>`;
  return out;
}

/** The skeleton for a pool with no usable cells: outlines only. */
export function emptyCells() {
  return Array.from({ length: 168 }, () => ({ bin: 0, solid: false, nodata: true }));
}

/** A tiny ramp swatch row plus the solid / hatched sample, for the legend. */
export function legendSvg(lowWord, highWord) {
  const w = 26;
  let s = `<svg class="legend-svg" width="${w * 6 + 4}" height="26" viewBox="0 0 ${w * 6 + 4} 26" role="img" aria-label="Colour scale from ${lowWord} to ${highWord}"><defs>${hatchDefs('lh')}</defs>`;
  RAMP.forEach((c, k) => {
    s += `<rect x="${k * w + 2}" y="2" width="${w - 2}" height="22" fill="${c}"${k === 0 ? ' stroke="#B4C6CC" stroke-width="0.8"' : ''}/>`;
  });
  s += `</svg>`;
  return s;
}

export const sampleCells = (bin = 4) =>
  `<svg class="samples" width="104" height="22" viewBox="0 0 104 22" aria-hidden="true"><defs>${hatchDefs('ls')}</defs><rect x="1" y="1" width="26" height="20" fill="${RAMP[bin]}"/><rect x="37" y="1" width="26" height="20" fill="url(#ls-${bin})" stroke="${hatchColor(bin)}" stroke-width="0.8"/><rect x="74" y="2" width="26" height="18" fill="${RAMP[0]}" stroke="${INK}" stroke-width="1.8"/></svg>`;

export { AMBER };
