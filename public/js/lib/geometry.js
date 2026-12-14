// Dial geometry. Pure. Angles run clockwise from the top (midnight at 12 o'clock), in radians.

export const DIAL = {
  size: 740,
  cx: 370,
  cy: 370,
  rHole: 128,
  ringW: 24.5,
  rings: 7,
  rRim: 308,
  rNumerals: 336,
  rDay: 354,
  gap: 1.4, // visible space between cells, in px of the 740 box
};

export const polar = (cx, cy, r, theta) => [cx + r * Math.sin(theta), cy - r * Math.cos(theta)];

const f = (n) => Math.round(n * 100) / 100;

/** SVG path of a ring segment between radii r0..r1 and angles a0..a1, inset by `gap` on every side. */
export function segmentPath(cx, cy, r0, r1, a0, a1, gap = DIAL.gap) {
  const ri = r0 + gap / 2;
  const ro = r1 - gap / 2;
  const ai0 = a0 + gap / 2 / ro;
  const ai1 = a1 - gap / 2 / ro;
  const bi0 = a0 + gap / 2 / ri;
  const bi1 = a1 - gap / 2 / ri;
  const [x0, y0] = polar(cx, cy, ro, ai0);
  const [x1, y1] = polar(cx, cy, ro, ai1);
  const [x2, y2] = polar(cx, cy, ri, bi1);
  const [x3, y3] = polar(cx, cy, ri, bi0);
  return `M${f(x0)} ${f(y0)}A${f(ro)} ${f(ro)} 0 0 1 ${f(x1)} ${f(y1)}L${f(x2)} ${f(y2)}A${f(ri)} ${f(ri)} 0 0 0 ${f(x3)} ${f(y3)}Z`;
}

/** Open arc path at radius r from angle a0 to a1 (clockwise). */
export function arcPath(cx, cy, r, a0, a1) {
  const [x0, y0] = polar(cx, cy, r, a0);
  const [x1, y1] = polar(cx, cy, r, a1);
  const large = (((a1 - a0) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI) > Math.PI ? 1 : 0;
  return `M${f(x0)} ${f(y0)}A${r} ${r} 0 ${large} 1 ${f(x1)} ${f(y1)}`;
}

/** Angle of a clock time (hours may be fractional) on the 24 hour face. */
export const hourAngle = (hours) => ((hours % 24) / 24) * 2 * Math.PI;

/** Ring (0 = Monday, innermost) and hour that a point inside the dial belongs to, or null outside the rings. */
export function cellAt(x, y, d = DIAL) {
  const dx = x - d.cx;
  const dy = d.cy - y;
  const r = Math.hypot(dx, dy);
  const ring = Math.floor((r - d.rHole) / d.ringW);
  if (ring < 0 || ring >= d.rings) return null;
  let theta = Math.atan2(dx, dy);
  if (theta < 0) theta += 2 * Math.PI;
  const hour = Math.floor((theta / (2 * Math.PI)) * 24) % 24;
  return { ring, hour };
}

export const cellPath = (ring, hour, d = DIAL) =>
  segmentPath(d.cx, d.cy, d.rHole + ring * d.ringW, d.rHole + (ring + 1) * d.ringW, hourAngle(hour), hourAngle(hour + 1), d.gap);
