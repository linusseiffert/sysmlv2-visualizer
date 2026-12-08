import { describe, expect, it } from 'vitest';
import ELK from 'elkjs/lib/elk.bundled.js';
import { filterDiagram, layoutGraph, layoutSequence, renderSvg, toSvgString, LIGHT, type ElkLike } from '../src/index.ts';
import { ALL, actionFlow, sequence } from './fixtures.ts';

const elk = new ELK() as unknown as ElkLike;
const opts = { routing: 'orthogonal' as const, bundle: false, labels: true };

describe('action flow layout', () => {
  it('puts input pins on the incoming side and output pins on the outgoing side', async () => {
    const lo = await layoutGraph(filterDiagram(actionFlow(), ALL), opts, elk);
    expect(lo.ports.find((p) => p.id === 'r.a1.out')?.side).toBe('S');
    expect(lo.ports.find((p) => p.id === 'r.a2.in')?.side).toBe('N');
    const right = await layoutGraph(filterDiagram(actionFlow(), ALL), { ...opts, direction: 'right' }, elk);
    expect(right.ports.find((p) => p.id === 'r.a1.out')?.side).toBe('E');
  });

  it('draws fork and join as bars across the flow', async () => {
    const lo = await layoutGraph(filterDiagram(actionFlow(), ALL), opts, elk);
    const fork = lo.nodes.find((n) => n.id === 'r.f')!;
    expect(fork.w).toBeGreaterThan(fork.h * 5);
  });

  it('places every action inside its swimlane, lanes side by side', async () => {
    const lo = await layoutGraph(filterDiagram(actionFlow(), ALL), { ...opts, lanes: true }, elk);
    const lanes = lo.lanes ?? [];
    expect(lanes.map((l) => l.label).sort()).toEqual(['core', 'store', 'ui']);
    for (const n of lo.nodes.filter((n) => n.node.lane)) {
      const band = lanes.find((l) => l.label === n.node.lane)!;
      expect(n.x, `${n.id} in lane ${band.label}`).toBeGreaterThanOrEqual(band.x - 1);
      expect(n.x + n.w).toBeLessThanOrEqual(band.x + band.w + 1);
    }
    const sorted = [...lanes].sort((a, b) => a.x - b.x);
    for (let i = 1; i < sorted.length; i++) expect(sorted[i].x).toBeGreaterThanOrEqual(sorted[i - 1].x + sorted[i - 1].w - 1);
  });
});

describe('sequence layout', () => {
  const lo = layoutSequence(filterDiagram(sequence(), ALL), opts);

  it('lays lifelines out as columns and activations in time order', () => {
    const heads = lo.nodes.filter((n) => n.node.kind === 'lifeline');
    expect(heads.map((n) => n.id)).toEqual(['L:a', 'L:b', 'L:c']);
    for (let i = 1; i < heads.length; i++) expect(heads[i].x).toBeGreaterThan(heads[i - 1].x + heads[i - 1].w);
    const acts = lo.nodes.filter((n) => n.node.kind === 'activation');
    for (let i = 1; i < acts.length; i++) expect(acts[i].y).toBeGreaterThan(acts[i - 1].y + acts[i - 1].h);
  });

  it('draws messages as horizontal arrows ending at the target activation', () => {
    const acts = new Map(lo.nodes.map((n) => [n.id, n]));
    for (const id of ['m1', 'm2', 'm3']) {
      const e = lo.edges.find((x) => x.id === id)!;
      const [a, b] = e.points;
      expect(a.y).toBe(b.y);
      const t = acts.get(e.edge.target)!;
      expect(b.y).toBeGreaterThanOrEqual(t.y);
      expect(b.y).toBeLessThanOrEqual(t.y + t.h);
      expect(Math.min(Math.abs(b.x - t.x), Math.abs(b.x - t.x - t.w))).toBeLessThan(1);
    }
  });

  it('renders the note and the lifelines into the SVG', () => {
    const svg = toSvgString(renderSvg(lo, { theme: LIGHT, standalone: true }));
    expect(svg).toContain('Derived from the action flow.');
    expect(lo.edges.filter((e) => e.edge.kind === 'lifeline')).toHaveLength(3);
  });

  it('lifts messages to the lifeline when a lifeline is collapsed', () => {
    const g = filterDiagram(sequence(), { ...ALL, collapsed: new Set(['L:c']) });
    const lo2 = layoutSequence(g, opts);
    const m2 = lo2.edges.find((e) => e.edge.target === 'L:c');
    expect(m2?.points).toHaveLength(2);
  });
});
