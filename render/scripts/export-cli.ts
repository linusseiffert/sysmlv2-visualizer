// Server-side export: reads {diagram, options, format} as JSON on stdin and writes the finished
// SVG or PDF to stdout. The backend runs it per export request (GET .../diagram?format=svg|pdf),
// so files come from the same renderer as the UI.
import ELK from 'elkjs/lib/elk.bundled.js';
import {
  filterDiagram, layoutGraph, layoutOverview, layoutSequence, renderSvg, toPdf, toSvgString, LIGHT,
  type Diagram, type LayoutOptions, type Routing,
} from '../src/index.ts';

interface ExportOptions {
  depth?: number;
  hide?: string[];
  hideKinds?: string[];
  routing?: Routing;
  direction?: 'down' | 'right';
  compact?: boolean;
  labels?: boolean;
  bundle?: boolean;
  lanes?: boolean;
}

const chunks: Buffer[] = [];
for await (const c of process.stdin) chunks.push(c as Buffer);
const { diagram: d, options: o = {}, format } = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
  diagram: Diagram; options?: ExportOptions; format: 'svg' | 'pdf';
};

const g = filterDiagram(d, {
  maxDepth: o.depth ?? 99,
  collapsed: new Set(),
  hiddenKinds: new Set(o.hideKinds ?? []),
  hiddenEdgeKinds: new Set(o.hide ?? []),
  compact: o.compact ?? true,
});
const opts: LayoutOptions = {
  routing: o.routing ?? 'orthogonal',
  bundle: o.bundle ?? false,
  labels: o.labels ?? true,
  // the same defaults as the UI: requirement trees grow left to right
  direction: o.direction ?? (d.view === 'requirement' ? 'right' : 'down'),
  lanes: o.lanes ?? false,
};
const lo = g.overview
  ? await layoutOverview(g, opts, new ELK())
  : d.view === 'sequence'
    ? layoutSequence(g, opts)
    : await layoutGraph(g, opts, new ELK());
const svg = renderSvg(lo, { theme: LIGHT, standalone: true, title: d.title });
process.stdout.write(format === 'pdf' ? toPdf(svg) : toSvgString(svg));
