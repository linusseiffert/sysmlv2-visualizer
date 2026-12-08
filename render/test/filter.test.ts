import { describe, expect, it } from 'vitest';
import { filterDiagram, isPort } from '../src/index.ts';
import { ALL, general, interconnection } from './fixtures.ts';

const ids = (xs: { id: string }[]) => xs.map((x) => x.id).sort();

describe('filterDiagram', () => {
  it('shows everything with no filters', () => {
    const g = filterDiagram(interconnection(), ALL);
    expect(g.nodes).toHaveLength(10);
    expect(g.edges).toHaveLength(4);
    expect(g.maxDepthAvailable).toBe(2);
    expect(g.edgeKinds.get('flow')).toBe(3);
  });

  it('hides deeper levels and lifts their connections to the visible ancestor', () => {
    const g = filterDiagram(interconnection(), { ...ALL, maxDepth: 1 });
    expect(ids(g.nodes)).not.toContain('a1');
    expect(ids(g.nodes)).not.toContain('a1.o');
    const lifted = g.edges.filter((e) => e.lifted);
    expect(lifted.map((e) => [e.source, e.target]).sort()).toEqual([['a', 'b.in'], ['a', 'c']]);
  });

  it('hides connection kinds without touching the nodes', () => {
    const g = filterDiagram(interconnection(), { ...ALL, hiddenEdgeKinds: new Set(['flow']) });
    expect(ids(g.edges)).toEqual(['c1']);
    expect(g.nodes).toHaveLength(10);
  });

  it('collapsing a node hides its nested parts but keeps its own ports', () => {
    const g = filterDiagram(interconnection(), { ...ALL, collapsed: new Set(['a']) });
    const visible = ids(g.nodes);
    expect(visible).toContain('a.out');
    expect(visible).not.toContain('a1');
    expect(g.nodes.find((n) => n.id === 'a')?.collapsed).toBe(true);
  });

  it('merges connections that lift onto the same pair', () => {
    const d = interconnection();
    d.edges.push({ id: 'f4', kind: 'flow', source: 'a1.o', target: 'b.in' });
    const g = filterDiagram(d, { ...ALL, maxDepth: 1 });
    const merged = g.edges.find((e) => e.lifted && e.target === 'b.in');
    expect(merged?.count).toBe(2);
  });

  it('hides element kinds from the legend filter', () => {
    const g = filterDiagram(interconnection(), { ...ALL, hiddenKinds: new Set(['port']) });
    expect(g.nodes.some((n) => n.kind === 'port')).toBe(false);
  });
});

describe('isPort', () => {
  it('treats port usages as border ports and port definitions as boxes', () => {
    const d = general();
    expect(isPort(d.nodes.find((n) => n.id === 'P::Port')!)).toBe(false);
    expect(isPort(interconnection().nodes.find((n) => n.id === 'b.in')!)).toBe(true);
  });
});
