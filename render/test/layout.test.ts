import { describe, expect, it } from 'vitest';
import ELK from 'elkjs/lib/elk.bundled.js';
import { filterDiagram, layoutGraph, renderSvg, toSvgString, LIGHT, type ElkLike, type LaidOut, type LNode, type Pt } from '../src/index.ts';
import { ALL, general, interconnection } from './fixtures.ts';

const elk = new ELK() as unknown as ElkLike;
const opts = { routing: 'orthogonal' as const, bundle: false, labels: true };

const overlaps = (a: LNode, b: LNode) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** Length of the shared part of two axis-parallel segments (0 if not collinear). */
function sharedLength(a1: Pt, a2: Pt, b1: Pt, b2: Pt): number {
  const eps = 0.5;
  if (Math.abs(a1.y - a2.y) < eps && Math.abs(b1.y - b2.y) < eps && Math.abs(a1.y - b1.y) < eps) {
    return Math.min(Math.max(a1.x, a2.x), Math.max(b1.x, b2.x)) - Math.max(Math.min(a1.x, a2.x), Math.min(b1.x, b2.x));
  }
  if (Math.abs(a1.x - a2.x) < eps && Math.abs(b1.x - b2.x) < eps && Math.abs(a1.x - b1.x) < eps) {
    return Math.min(Math.max(a1.y, a2.y), Math.max(b1.y, b2.y)) - Math.max(Math.min(a1.y, a2.y), Math.min(b1.y, b2.y));
  }
  return 0;
}

function stackedEdges(lo: LaidOut): string[] {
  const out: string[] = [];
  const ends = new Map(lo.edges.map((e) => [e.id, [e.edge.source, e.edge.target]]));
  for (let i = 0; i < lo.edges.length; i++)
    for (let j = i + 1; j < lo.edges.length; j++) {
      const a = lo.edges[i];
      const b = lo.edges[j];
      // connections from the same port legitimately meet at that port
      if (ends.get(a.id)!.some((x) => ends.get(b.id)!.includes(x))) continue;
      for (let s = 1; s < a.points.length; s++)
        for (let t = 1; t < b.points.length; t++)
          if (sharedLength(a.points[s - 1], a.points[s], b.points[t - 1], b.points[t]) > 2) out.push(`${a.id}/${b.id}`);
    }
  return out;
}

describe('layoutGraph', () => {
  it('lays out nested parts without overlapping siblings or stacked connections', async () => {
    const lo = await layoutGraph(filterDiagram(interconnection(), ALL), opts, elk);
    expect(lo.nodes).toHaveLength(6);
    expect(lo.ports).toHaveLength(4);
    for (const a of lo.nodes)
      for (const b of lo.nodes)
        if (a !== b && a.node.parent === b.node.parent) expect(overlaps(a, b), `${a.id} overlaps ${b.id}`).toBe(false);
    for (const e of lo.edges) expect(e.points.length).toBeGreaterThanOrEqual(2);
    expect(stackedEdges(lo)).toEqual([]);
  });

  it('keeps ports on the border of their node', async () => {
    const lo = await layoutGraph(filterDiagram(interconnection(), ALL), opts, elk);
    const byId = new Map(lo.nodes.map((n) => [n.id, n]));
    for (const p of lo.ports) {
      const n = byId.get(p.node.parent!)!;
      const cx = p.x + p.w / 2;
      const cy = p.y + p.h / 2;
      const d = Math.min(Math.abs(cx - n.x), Math.abs(cx - n.x - n.w), Math.abs(cy - n.y), Math.abs(cy - n.y - n.h));
      expect(d, `${p.id} distance to border`).toBeLessThan(p.w);
    }
  });

  it('draws port definitions as boxes in the general view', async () => {
    const lo = await layoutGraph(filterDiagram(general(), ALL), opts, elk);
    expect(lo.ports).toHaveLength(0);
    expect(lo.nodes.map((n) => n.id)).toContain('P::Port');
  });

  it('supports every routing mode and renders a standalone SVG', async () => {
    for (const routing of ['orthogonal', 'splines', 'polyline'] as const) {
      const lo = await layoutGraph(filterDiagram(interconnection(), ALL), { ...opts, routing }, elk);
      const svg = toSvgString(renderSvg(lo, { theme: LIGHT, standalone: true }));
      expect(svg.startsWith('<svg') || svg.startsWith('<?xml')).toBe(true);
      expect(svg).toContain('Fuel');
    }
  });
});
