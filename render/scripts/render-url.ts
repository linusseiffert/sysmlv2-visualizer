// Dev helper: fetch a diagram from a running backend, lay it out and write an SVG.
// node render/scripts/render-url.ts <project> <view> <elementId> <out.svg> [depth] [routing] [compact]
// env: API (backend URL), LANES=1 (swimlanes), DIR=down|right, ELK_OPTS (JSON overrides)
import ELK from 'elkjs/lib/elk.bundled.js';
import { writeFileSync } from 'node:fs';
import { filterDiagram, layoutGraph, layoutOverview, layoutSequence, renderSvg, toSvgString, LIGHT, type Diagram, type Routing } from '../src/index.ts';

const [project, view, element, out, depth = '99', routing = 'orthogonal', compact = 'true'] = process.argv.slice(2);
const base = process.env.API ?? 'http://localhost:8080';
const url = `${base}/api/projects/${encodeURIComponent(project)}/diagram?view=${view}&element=${encodeURIComponent(element)}`;
const d = (await (await fetch(url)).json()) as Diagram;
const g = filterDiagram(d, { maxDepth: Number(depth), collapsed: new Set(), hiddenKinds: new Set(), hiddenEdgeKinds: new Set(), compact: compact === 'true' });
const opts = {
  routing: routing as Routing, bundle: false, labels: true, lanes: process.env.LANES === '1',
  direction: (process.env.DIR ?? 'down') as 'down' | 'right',
  elk: process.env.ELK_OPTS ? JSON.parse(process.env.ELK_OPTS) : undefined,
};
const lo = g.overview ? await layoutOverview(g, opts, new ELK()) : d.view === 'sequence' ? layoutSequence(g, opts) : await layoutGraph(g, opts, new ELK());
writeFileSync(out, toSvgString(renderSvg(lo, { theme: LIGHT, standalone: true, title: d.title })));
console.log(`${d.title}: ${g.nodes.length} nodes, ${g.edges.length} edges, layout ${lo.ms} ms -> ${out}`);
