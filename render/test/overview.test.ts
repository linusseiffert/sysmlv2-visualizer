import { describe, expect, it } from 'vitest';
import ELK from 'elkjs/lib/elk.bundled.js';
import { filterDiagram, layoutOverview, type ElkLike, type LNode } from '../src/index.ts';
import { ALL, interconnection, overview, sequence } from './fixtures.ts';

const elk = new ELK() as unknown as ElkLike;
const opts = { routing: 'orthogonal' as const, bundle: false, labels: true };
const inside = (a: LNode, b: LNode) => a.x >= b.x - 0.5 && a.y >= b.y - 0.5 && a.x + a.w <= b.x + b.w + 0.5 && a.y + a.h <= b.y + b.h + 0.5;
const overlap = (a: LNode, b: LNode) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

describe('overview layout', () => {
  const d = overview('interconnection', [
    { d: interconnection(), pkg: 'P:A' },
    { d: interconnection(), pkg: 'P:A' },
    { d: interconnection(), pkg: 'P:B' },
  ], [['P:A', undefined], ['P:B', 'P:A']]);

  it('nests frames in their packages without overlaps', async () => {
    const lo = await layoutOverview(filterDiagram(d, ALL), opts, elk);
    const by = new Map(lo.nodes.map((n) => [n.id, n]));
    const frames = ['F1|r', 'F2|r', 'F3|r'].map((id) => by.get(id)!);
    expect(inside(frames[0], by.get('P:A')!)).toBe(true);
    expect(inside(frames[2], by.get('P:B')!)).toBe(true);
    expect(inside(by.get('P:B')!, by.get('P:A')!)).toBe(true);
    expect(overlap(frames[0], frames[1])).toBe(false);
    expect(overlap(frames[1], by.get('P:B')!)).toBe(false);
    // every node of a frame stays inside the frame
    for (const n of lo.nodes) if (n.id.startsWith('F1|') && n.id !== 'F1|r') expect(inside(n, frames[0])).toBe(true);
    expect(lo.edges.filter((e) => e.id.startsWith('F3|'))).toHaveLength(interconnection().edges.length);
  });

  it('wraps frames into rows instead of one long line', async () => {
    const many = overview('interconnection', Array.from({ length: 9 }, () => ({ d: interconnection(), pkg: 'P:A' })), [['P:A', undefined]]);
    const lo = await layoutOverview(filterDiagram(many, ALL), opts, elk);
    expect(lo.width / lo.height).toBeLessThan(4);
  });

  it('shows a collapsed package as a closed box', async () => {
    const lo = await layoutOverview(filterDiagram(d, { ...ALL, collapsed: new Set(['P:B']) }), opts, elk);
    expect(lo.nodes.some((n) => n.id.startsWith('F3|'))).toBe(false);
    expect(lo.nodes.find((n) => n.id === 'P:B')?.container).toBe(false);
  });

  it('frames sequence diagrams, keeping the time order', async () => {
    const s = overview('sequence', [{ d: sequence(), pkg: 'P:A', wrap: 'action' }, { d: sequence(), pkg: 'P:A', wrap: 'action' }], [['P:A', undefined]]);
    const lo = await layoutOverview(filterDiagram(s, ALL), opts, elk);
    const by = new Map(lo.nodes.map((n) => [n.id, n]));
    const f1 = by.get('F1|frame')!;
    expect(f1.container).toBe(true);
    for (const id of ['F1|L:a', 'F1|A:1', 'F1|A:4']) expect(inside(by.get(id)!, f1)).toBe(true);
    expect(by.get('F1|A:4')!.y).toBeGreaterThan(by.get('F1|A:1')!.y);
    expect(overlap(f1, by.get('F2|frame')!)).toBe(false);
    expect(lo.edges.filter((e) => e.edge.kind === 'lifeline')).toHaveLength(6);
  });
});
