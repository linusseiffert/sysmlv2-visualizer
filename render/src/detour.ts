import type { LEdge, LNode, LPort, Pt } from './layout.ts';

/**
 * Swimlane layouts keep the lane columns with ELK's interactive node placement, which gives the
 * dummy nodes of edges spanning several layers no position: such edges run out to the side of the
 * container and back. This pass replaces those detours by the best three-segment orthogonal route
 * (out of the source, across on one channel, into the target) that crosses no node and does not
 * run along another edge; it keeps the original route if there is none.
 *
 * Works in "flow down" coordinates; {@code down = false} (left-to-right flow) swaps the axes.
 */
export function straightenDetours(edges: LEdge[], nodes: LNode[], ports: LPort[], down: boolean): number {
  const sw = (p: Pt): Pt => (down ? p : { x: p.y, y: p.x });
  const boxes = [
    ...nodes.map((n) => box(sw({ x: n.x, y: n.y }), sw({ x: n.x + n.w, y: n.y + n.h }))),
    ...ports.map((p) => box(sw({ x: p.x, y: p.y }), sw({ x: p.x + p.w, y: p.y + p.h }))),
  ];
  const routes = edges.map((e) => e.points.map(sw));
  let changed = 0;
  edges.forEach((e, i) => {
    if (e.spline || e.junctions.length || e.points.length < 4) return;
    const pts = routes[i];
    const a = pts[0], b = pts[pts.length - 1];
    if (b.y - a.y < 24) return;
    const lo = Math.min(a.x, b.x), hi = Math.max(a.x, b.x);
    const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
    const excess = Math.max(0, lo - Math.min(...xs)) + Math.max(0, Math.max(...xs) - hi)
      + Math.max(0, a.y - Math.min(...ys)) + Math.max(0, Math.max(...ys) - b.y);
    if (excess < 30) return;
    // the boxes the edge must enter or leave anyway (its nodes, their ancestors)
    const obstacles = boxes.filter((r) => !inside(a, r) && !inside(b, r));
    const others = routes.filter((_, j) => j !== i);
    const channels = horizontals(pts).map((s) => s.y);
    let best: { route: Pt[]; score: number } | null = null;
    for (let c = a.y + 10; c <= b.y - 10; c += 2) {
      const route = a.x === b.x ? [a, b] : [a, { x: a.x, y: c }, { x: b.x, y: c }, b];
      if (segments(route).some((s) => obstacles.some((r) => hits(s, r)))) continue;
      if (segments(route).some((s) => others.some((o) => segments(o).some((t) => runsAlong(s, t, a, b))))) continue;
      const crossings = segments(route).reduce((n, s) => n + others.reduce((m, o) => m + segments(o).filter((t) => crosses(s, t)).length, 0), 0);
      // ties: the channel nearest to one ELK used for this edge (it spaces the edges of a channel)
      const score = crossings * 1000 + Math.min(...channels.map((y) => Math.abs(y - c)), 999);
      if (!best || score < best.score) best = { route, score };
      if (a.x === b.x) break;
    }
    if (!best) return;
    routes[i] = best.route;
    e.points = best.route.map(sw);
    changed++;
  });
  return changed;
}

interface Box { x0: number; y0: number; x1: number; y1: number }
interface Seg { a: Pt; b: Pt }

const box = (p: Pt, q: Pt): Box => ({ x0: Math.min(p.x, q.x), y0: Math.min(p.y, q.y), x1: Math.max(p.x, q.x), y1: Math.max(p.y, q.y) });
const inside = (p: Pt, r: Box) => p.x >= r.x0 - 1 && p.x <= r.x1 + 1 && p.y >= r.y0 - 1 && p.y <= r.y1 + 1;

function segments(pts: Pt[]): Seg[] {
  const out: Seg[] = [];
  for (let i = 1; i < pts.length; i++) out.push({ a: pts[i - 1], b: pts[i] });
  return out;
}

function horizontals(pts: Pt[]): { y: number }[] {
  return segments(pts).filter((s) => Math.abs(s.a.y - s.b.y) < 0.5).map((s) => ({ y: s.a.y }));
}

/** Axis-parallel segment through the interior of a box (with a small margin around nodes). */
function hits(s: Seg, r: Box): boolean {
  const m = 4;
  const x0 = Math.min(s.a.x, s.b.x), x1 = Math.max(s.a.x, s.b.x);
  const y0 = Math.min(s.a.y, s.b.y), y1 = Math.max(s.a.y, s.b.y);
  return x1 > r.x0 - m && x0 < r.x1 + m && y1 > r.y0 - m && y0 < r.y1 + m;
}

/** Collinear overlap with another edge (closer than 4 px), except where both leave the same point. */
function runsAlong(s: Seg, t: Seg, a: Pt, b: Pt): boolean {
  const sh = Math.abs(s.a.y - s.b.y) < 0.5, th = Math.abs(t.a.y - t.b.y) < 0.5;
  const sv = Math.abs(s.a.x - s.b.x) < 0.5, tv = Math.abs(t.a.x - t.b.x) < 0.5;
  const overlap = (p0: number, p1: number, q0: number, q1: number) =>
    Math.min(Math.max(p0, p1), Math.max(q0, q1)) - Math.max(Math.min(p0, p1), Math.min(q0, q1)) > 1;
  const shared = (p: Pt) => (Math.abs(p.x - a.x) < 1 && Math.abs(p.y - a.y) < 1) || (Math.abs(p.x - b.x) < 1 && Math.abs(p.y - b.y) < 1);
  if (shared(t.a) || shared(t.b)) return false;
  if (sh && th) return Math.abs(s.a.y - t.a.y) < 4 && overlap(s.a.x, s.b.x, t.a.x, t.b.x);
  if (sv && tv) return Math.abs(s.a.x - t.a.x) < 4 && overlap(s.a.y, s.b.y, t.a.y, t.b.y);
  return false;
}

/** Proper crossing of a horizontal and a vertical segment. */
function crosses(s: Seg, t: Seg): boolean {
  const h = Math.abs(s.a.y - s.b.y) < 0.5 ? s : Math.abs(t.a.y - t.b.y) < 0.5 ? t : null;
  const v = h === s ? t : s;
  if (!h || Math.abs(v.a.x - v.b.x) >= 0.5 || h === v) return false;
  const x = v.a.x, y = h.a.y;
  return x > Math.min(h.a.x, h.b.x) + 0.5 && x < Math.max(h.a.x, h.b.x) - 0.5 && y > Math.min(v.a.y, v.b.y) + 0.5 && y < Math.max(v.a.y, v.b.y) - 0.5;
}
