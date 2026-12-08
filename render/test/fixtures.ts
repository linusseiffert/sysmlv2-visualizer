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

/** Action flow: start → a1 (out pin) → fork → a2, a3 → join → done; flows between pins; lanes per performer. */
export function actionFlow(): Diagram {
  return {
    view: 'action', rootId: 'r', version: 1,
    nodes: [
      node('r', 'action', 0, { container: true, keyword: 'action def' }),
      node('r.start', 'control', 1, { parent: 'r', treeParent: 'r', keyword: 'start' }),
      node('r.a1', 'action', 1, { parent: 'r', treeParent: 'r', lane: 'ui' }),
      node('r.a1.out', 'port', 1, { parent: 'r.a1', treeParent: 'r', direction: 'out', keyword: 'parameter' }),
      node('r.f', 'control', 1, { parent: 'r', treeParent: 'r', keyword: 'fork' }),
      node('r.a2', 'action', 1, { parent: 'r', treeParent: 'r', lane: 'core' }),
      node('r.a2.in', 'port', 1, { parent: 'r.a2', treeParent: 'r', direction: 'in', keyword: 'parameter' }),
      node('r.a3', 'action', 1, { parent: 'r', treeParent: 'r', lane: 'store' }),
      node('r.j', 'control', 1, { parent: 'r', treeParent: 'r', keyword: 'join' }),
      node('r.done', 'control', 1, { parent: 'r', treeParent: 'r', keyword: 'done' }),
    ],
    edges: [
      { id: 's1', kind: 'succession', source: 'r.start', target: 'r.a1' },
      { id: 's2', kind: 'succession', source: 'r.a1', target: 'r.f' },
      { id: 's3', kind: 'succession', source: 'r.f', target: 'r.a2' },
      { id: 's4', kind: 'succession', source: 'r.f', target: 'r.a3' },
      { id: 's5', kind: 'succession', source: 'r.a2', target: 'r.j' },
      { id: 's6', kind: 'succession', source: 'r.a3', target: 'r.j' },
      { id: 's7', kind: 'succession', source: 'r.j', target: 'r.done' },
      { id: 'fl', kind: 'flow', source: 'r.a1.out', target: 'r.a2.in', label: 'Data' },
    ],
  };
}

/** Derived sequence: three lifelines, four activations in time order, three messages. */
export function sequence(): Diagram {
  return {
    view: 'sequence', rootId: 'S', version: 1, note: 'Derived from the action flow.',
    nodes: [
      node('L:a', 'lifeline', 0, { keyword: 'part', type: 'A' }),
      node('L:b', 'lifeline', 0, { keyword: 'part', type: 'B' }),
      node('L:c', 'lifeline', 0, { keyword: 'part', type: 'C' }),
      node('A:1', 'activation', 1, { treeParent: 'L:a', type: 'Acquire' }),
      node('A:2', 'activation', 1, { treeParent: 'L:b', type: 'Determine' }),
      node('A:3', 'activation', 1, { treeParent: 'L:c', type: 'Present' }),
      node('A:4', 'activation', 1, { treeParent: 'L:a', type: 'Store' }),
    ],
    edges: [
      { id: 'm1', kind: 'derivedMessage', source: 'A:1', target: 'A:2', label: 'data' },
      { id: 'm2', kind: 'derivedMessage', source: 'A:2', target: 'A:3', label: 'state' },
      { id: 'm3', kind: 'derivedMessage', source: 'A:2', target: 'A:4', label: 'state' },
    ],
  };
}

/** Packs diagrams into an overview like the server does: frames "F<i>|..." inside packages. */
export function overview(view: string, frames: { d: Diagram; pkg: string; wrap?: string }[], packages: [string, string | undefined][]): Diagram {
  const nodes: DiagramNode[] = packages.map(([id, parent]) => node(id, 'package', 0, { parent, treeParent: parent, container: true }));
  const edges: Diagram['edges'] = [];
  frames.forEach(({ d, pkg, wrap }, i) => {
    const pre = `F${i + 1}|`;
    const frame = wrap ? pre + 'frame' : undefined;
    if (wrap) nodes.push(node(frame!, wrap, 0, { parent: pkg, treeParent: pkg, container: true }));
    for (const n of d.nodes)
      nodes.push({ ...n, id: pre + n.id, parent: n.parent ? pre + n.parent : (frame ?? pkg), treeParent: n.treeParent ? pre + n.treeParent : (frame ?? pkg) });
    for (const e of d.edges) edges.push({ ...e, id: pre + e.id, source: pre + e.source, target: pre + e.target });
  });
  return { view, rootId: '$project', version: 1, overview: true, nodes, edges };
}
