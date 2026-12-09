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
