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
