// Deterministic text measurement (same result in the browser and in Node exports).
// Widths are Helvetica AFM metrics; diagrams render with Helvetica/Arial/Liberation Sans,
// which are metric-compatible, so measured boxes match the drawn text.

const W = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, // ' '..'/'
  556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, // '0'..'?'
  1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, // '@'..'O'
  667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, // 'P'..'_'
  333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, // '`'..'o'
  556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584, // 'p'..'~'
];

export const FONT_FAMILY = "Helvetica, Arial, 'Liberation Sans', sans-serif";

/**
 * Greedy word wrap to maxWidth; at most maxLines lines, the last one ending in "…" when text
 * was cut. Words longer than a line are broken.
 */
export function wrapText(text: string, size: number, maxWidth: number, maxLines: number): string[] {
  const words = text.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  const lines: string[] = [];
  let cur = '';
  let i = 0;
  for (; i < words.length; i++) {
    let w = words[i];
    while (textWidth(w, size) > maxWidth && w.length > 1) {
      // break an over-long word
      let k = w.length - 1;
      while (k > 1 && textWidth(w.slice(0, k), size) > maxWidth) k--;
      if (cur) { lines.push(cur); cur = ''; }
      if (lines.length >= maxLines) break;
      lines.push(w.slice(0, k));
      w = w.slice(k);
    }
    if (lines.length >= maxLines) break;
    const next = cur ? `${cur} ${w}` : w;
    if (textWidth(next, size) <= maxWidth) cur = next;
    else {
      lines.push(cur);
      cur = w;
      if (lines.length >= maxLines) break;
    }
  }
  if (cur && lines.length < maxLines) { lines.push(cur); cur = ''; i = words.length; }
  const cut = i < words.length || cur !== '';
  if (cut && lines.length) {
    let last = lines[lines.length - 1];
    while (last.length > 1 && textWidth(last + ' …', size) > maxWidth) last = last.slice(0, -1);
    lines[lines.length - 1] = last.replace(/\s+$/, '') + ' …';
  }
  return lines;
}

export function textWidth(text: string, size: number, bold = false): number {
  let units = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c >= 32 && c <= 126) units += W[c - 32];
    else if (c === 0xab || c === 0xbb) units += 556; // « »
    else units += c > 0x2e80 ? 1000 : 600;
  }
  return (units / 1000) * size * (bold ? 1.08 : 1);
}
