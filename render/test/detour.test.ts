import { describe, expect, it } from 'vitest';
import { straightenDetours } from '../src/detour.ts';
import type { LEdge, LNode } from '../src/layout.ts';

const node = (id: string, x: number, y: number, w: number, h: number) => ({ id, x, y, w, h }) as unknown as LNode;
const edge = (points: { x: number; y: number }[]) => ({ id: 'e', points, spline: false, reversed: false, labels: [], junctions: [] }) as unknown as LEdge;

describe('straightenDetours', () => {
  it('replaces a run out to the side by a three-segment route', () => {
    const nodes = [node('a', 100, 0, 100, 50), node('b', 300, 200, 100, 50), node('bar', 80, 120, 100, 6)];
    // a (bottom 150,56) → b (top 350,194), detour via x = 10
    const e = edge([{ x: 150, y: 56 }, { x: 150, y: 70 }, { x: 10, y: 70 }, { x: 10, y: 180 }, { x: 350, y: 180 }, { x: 350, y: 194 }]);
    expect(straightenDetours([e], nodes, [], true)).toBe(1);
    expect(e.points).toHaveLength(4);
    expect(Math.min(...e.points.map((p) => p.x))).toBe(150);
    // the channel avoids the bar below a (y 120..126 at x 80..180)
    const c = e.points[1].y;
    expect(c < 116 || c > 130).toBe(true);
  });

  it('keeps a route that has no better alternative', () => {
    // a wall between source and target blocks every three-segment route
    const nodes = [node('wall', 0, 100, 500, 20)];
    const pts = [{ x: 150, y: 56 }, { x: 150, y: 70 }, { x: 600, y: 70 }, { x: 600, y: 180 }, { x: 350, y: 180 }, { x: 350, y: 194 }];
    const e = edge(pts.map((p) => ({ ...p })));
    expect(straightenDetours([e], nodes, [], true)).toBe(0);
    expect(e.points).toEqual(pts);
  });
});
