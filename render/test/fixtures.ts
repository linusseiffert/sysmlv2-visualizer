import type { Diagram, DiagramNode } from '../src/model.ts';

const node = (id: string, kind: string, depth: number, extra: Partial<DiagramNode> = {}): DiagramNode => ({
  id, elementId: `E:${id}`, depth, kind, keyword: kind, name: id.split('.').pop(), ...extra,
});

/**
 * Interconnection-style diagram:
 *   r ─┬─ a (port a.out) ─┬─ a1 (port a1.o)
 *      │                   └─ a2
 *      ├─ b (port b.in)
 *      └─ c (port c.in)
 * flows: a.out→b.in, a.out→c.in, a1.o→b.in ; connection a2→c
 */
export function interconnection(): Diagram {
  const nodes: DiagramNode[] = [
    node('r', 'part', 0, { container: true }),
    node('a', 'part', 1, { parent: 'r', treeParent: 'r', container: true }),
    node('a.out', 'port', 1, { parent: 'a', treeParent: 'r', direction: 'out' }),
    node('a1', 'part', 2, { parent: 'a', treeParent: 'a' }),
    node('a1.o', 'port', 2, { parent: 'a1', treeParent: 'a', direction: 'out' }),
    node('a2', 'part', 2, { parent: 'a', treeParent: 'a' }),
    node('b', 'part', 1, { parent: 'r', treeParent: 'r' }),
    node('b.in', 'port', 1, { parent: 'b', treeParent: 'r', direction: 'in' }),
    node('c', 'part', 1, { parent: 'r', treeParent: 'r' }),
    node('c.in', 'port', 1, { parent: 'c', treeParent: 'r', direction: 'in' }),
  ];
  return {
    view: 'interconnection', rootId: 'r', version: 1, nodes,
    edges: [
      { id: 'f1', kind: 'flow', source: 'a.out', target: 'b.in', label: 'Fuel' },
      { id: 'f2', kind: 'flow', source: 'a.out', target: 'c.in', label: 'Fuel' },
      { id: 'f3', kind: 'flow', source: 'a1.o', target: 'b.in' },
      { id: 'c1', kind: 'connection', source: 'a2', target: 'c' },
    ],
  };
}

/** General-view diagram with a port definition (must be a box, not a border port). */
export function general(): Diagram {
  return {
    view: 'general', rootId: '$project', version: 1,
    nodes: [
      node('P', 'package', 0, { container: true }),
      node('P::Port', 'port', 1, { parent: 'P', treeParent: 'P', definition: true, keyword: 'port def' }),
      node('P::A', 'part', 1, { parent: 'P', treeParent: 'P', definition: true, keyword: 'part def' }),
      node('P::B', 'part', 1, { parent: 'P', treeParent: 'P', definition: true, keyword: 'part def' }),
    ],
    edges: [{ id: 's1', kind: 'specialization', source: 'P::B', target: 'P::A' }],
  };
}

export const ALL = { maxDepth: 99, collapsed: new Set<string>(), hiddenKinds: new Set<string>(), hiddenEdgeKinds: new Set<string>(), compact: false };
