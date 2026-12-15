// Line breaking for the share card, with the width measure passed in so it can be tested without a canvas.

/**
 * Break text into lines no wider than maxWidth. A word wider than a whole line is cut by characters.
 * When there are more than maxLines lines, the last one ends with an ellipsis. measure(text) returns a width.
 */
export function wrapLines(measure, text, maxWidth, maxLines = Infinity) {
  const words = String(text || '').split(/\s+/).filter(Boolean);
  const lines = [];
  let line = '';
  const push = (s) => lines.push(s);
  for (let w of words) {
    while (measure(w) > maxWidth && w.length > 1) {
      let cut = w.length - 1;
      while (cut > 1 && measure(w.slice(0, cut)) > maxWidth) cut--;
      if (line) {
        push(line);
        line = '';
      }
      push(w.slice(0, cut));
      w = w.slice(cut);
    }
    const t = line ? line + ' ' + w : w;
    if (line && measure(t) > maxWidth) {
      push(line);
      line = w;
    } else line = t;
  }
  if (line) push(line);
  if (lines.length > maxLines) {
    const kept = lines.slice(0, maxLines);
    let last = kept[maxLines - 1].replace(/[\s.,;:]+$/, '');
    while (last.length > 1 && measure(last + '…') > maxWidth) last = last.slice(0, -1);
    kept[maxLines - 1] = last + '…';
    return kept;
  }
  return lines;
}
