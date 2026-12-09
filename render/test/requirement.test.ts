import { describe, expect, it } from 'vitest';
import ELK from 'elkjs/lib/elk.bundled.js';
import { filterDiagram, layoutGraph, renderSvg, toSvgString, LIGHT, type Diagram, type ElkLike } from '../src/index.ts';
import { textWidth, wrapText } from '../src/text.ts';
import { ALL } from './fixtures.ts';

const elk = new ELK() as unknown as ElkLike;
const LONG = 'The turbine shall deliver at least 5 MW of electrical power at rated wind speed, measured at the grid connection point under standard conditions and in every season of the year.';

describe('wrapText', () => {
  it('wraps within the width and cuts after the line limit with an ellipsis', () => {
    const lines = wrapText(LONG, 11, 200, 4);
    expect(lines).toHaveLength(4);
    for (const l of lines) expect(textWidth(l, 11)).toBeLessThanOrEqual(200);
    expect(lines[3].endsWith('…')).toBe(true);
  });
  it('keeps short text on one line without ellipsis', () => {
    expect(wrapText('Also in part load.', 11, 200, 4)).toEqual(['Also in part load.']);
  });
});

const diagram: Diagram = {
  view: 'requirement', rootId: '$project', version: 1,
  nodes: [
    { id: 'R', elementId: 'R', depth: 1, kind: 'requirement', keyword: 'requirement', name: 'reqs', type: 'Reqs',
      compartments: [{ title: 'text', wrap: true, lines: [{ text: LONG, elementId: 'R' }] }] },
    { id: 'R/A', elementId: 'A', treeParent: 'R', depth: 2, kind: 'requirement', keyword: 'requirement', name: 'power', shortName: 'P-01', inherited: true },
    { id: 'P', elementId: 'P', depth: 1, kind: 'part', keyword: 'part', name: 'turbine' },
  ],
  edges: [
    { id: 'c', kind: 'containment', source: 'R', target: 'R/A' },
    { id: 's', kind: 'satisfy', source: 'P', target: 'R' },
  ],
};

describe('requirements diagram', () => {
  it('wraps the requirement text and draws containment and satisfy', async () => {
    const g = filterDiagram(diagram, { ...ALL, compact: false });
    const lo = await layoutGraph(g, { routing: 'orthogonal', bundle: false, labels: true }, elk);
    const box = lo.nodes.find((n) => n.id === 'R')!;
    const text = box.content.compartments.find((c) => c.title === 'text')!;
    expect(text.rows.length).toBe(4);
    expect(box.w).toBeLessThan(320);
    // satisfy points upward: the requirement sits above the satisfying part
    expect(box.y).toBeLessThan(lo.nodes.find((n) => n.id === 'P')!.y);
    const svg = toSvgString(renderSvg(lo, { theme: LIGHT, standalone: true }));
    expect(svg).toContain('m-containment-s');
    expect(svg).toContain('«satisfy»');
    expect(svg).toContain('^&lt;P-01&gt; power');
  });
});

describe('state machine diagram', () => {
  it('keeps self transitions and draws regions dashed', async () => {
    const d: Diagram = {
      view: 'state', rootId: 'S', version: 1,
      nodes: [
        { id: 's', elementId: 'S', depth: 0, kind: 'state', keyword: 'state def', name: 'S', definition: true, container: true },
        { id: 's.r', elementId: 'R', parent: 's', treeParent: 's', depth: 1, kind: 'region', keyword: 'region', name: 'r', container: true },
        { id: 's.r.a', elementId: 'A', parent: 's.r', treeParent: 's.r', depth: 2, kind: 'state', keyword: '', name: 'a' },
        { id: 's.r.b', elementId: 'B', parent: 's.r', treeParent: 's.r', depth: 2, kind: 'state', keyword: '', name: 'b' },
      ],
      edges: [
        { id: 't1', kind: 'transition', source: 's.r.a', target: 's.r.b', label: 'Go [x > 0] / act' },
        { id: 't2', kind: 'transition', source: 's.r.b', target: 's.r.b', label: 'Tick' },
      ],
    };
    const g = filterDiagram(d, { ...ALL, compact: false });
    expect(g.edges.map((e) => e.id).sort()).toEqual(['t1', 't2']);
    const lo = await layoutGraph(g, { routing: 'orthogonal', bundle: false, labels: true }, elk);
    expect(lo.edges.find((e) => e.edge.id === 't2')!.points.length).toBeGreaterThan(2);
    // a state shows its name only (no «» keyword row)
    expect(lo.nodes.find((n) => n.id === 's.r.a')!.content.header.map((r) => r.text)).toEqual(['a']);
    const svg = toSvgString(renderSvg(lo, { theme: LIGHT, standalone: true }));
    expect(svg).toContain('Go [x &gt; 0] / act');
    expect(svg).toMatch(/kind-region[^>]*>\s*<rect[^>]*stroke-dasharray="5 4"/);
  });
});

describe('PDF export', () => {
  it('writes a valid one-page PDF with the diagram text', async () => {
    const { toPdf } = await import('../src/pdf.ts');
    const g = filterDiagram(diagram, { ...ALL, compact: false });
    const lo = await layoutGraph(g, { routing: 'orthogonal', bundle: false, labels: true }, elk);
    const bytes = toPdf(renderSvg(lo, { theme: LIGHT, standalone: true, title: 'Reqs' }));
    const s = new TextDecoder('latin1').decode(bytes);
    expect(s.startsWith('%PDF-1.4')).toBe(true);
    expect(s).toContain(`/MediaBox [0 0 ${Math.ceil(lo.width)} ${Math.ceil(lo.height)}]`);
    expect(s).toContain('(\\253satisfy\\273) Tj'); // «satisfy» in WinAnsi
    expect(s).toContain('/Title (Reqs)');
    // xref offsets point at the objects
    const xref = Number(/startxref\n(\d+)/.exec(s)![1]);
    expect(s.slice(xref, xref + 4)).toBe('xref');
    const first = Number(/\n0000000000 65535 f \n(\d{10})/.exec(s)![1]);
    expect(s.slice(first, first + 7)).toBe('1 0 obj');
  });
});
