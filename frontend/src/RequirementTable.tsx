import { useMemo, useState } from 'react';
import type { Diagram, DiagramNode } from '@sysmlviz/render';

/** One requirement (model element) with its traceability, derived from the requirements diagram. */
export interface RequirementRow {
  elementId: string;
  /** Position in the model (tree) order, for the default sort. */
  order: number;
  depth: number;
  id: string;
  name: string;
  definition: boolean;
  text: string;
  satisfiedBy: string[];
  verifiedBy: string[];
}

/**
 * Rows from the diagram: one per requirement element (a requirement shown both owned and as
 * inherited copy below a usage is one row). Satisfy/verify of a containing requirement also
 * count for its sub-requirements, marked "(via parent)".
 */
export function requirementRows(d: Diagram): RequirementRow[] {
  const byId = new Map(d.nodes.map((n) => [n.id, n]));
  const parentOf = new Map<string, string>();
  const into = new Map<string, { kind: string; source: string }[]>();
  for (const e of d.edges) {
    if (e.kind === 'containment') parentOf.set(e.target, e.source);
    if (e.kind === 'satisfy' || e.kind === 'verify') {
      if (!into.has(e.target)) into.set(e.target, []);
      into.get(e.target)!.push({ kind: e.kind, source: e.source });
    }
  }
  const label = (n: DiagramNode | undefined) => n?.name ?? n?.shortName ?? '?';
  const rows = new Map<string, RequirementRow>();
  let order = 0;
  for (const n of d.nodes) {
    if (n.kind !== 'requirement') continue;
    let row = rows.get(n.elementId);
    if (!row) {
      row = {
        elementId: n.elementId, order: order++, depth: n.depth, id: n.shortName ?? '', name: n.name ?? '',
        definition: !!n.definition, text: n.doc ?? '', satisfiedBy: [], verifiedBy: [],
      };
      rows.set(n.elementId, row);
    } else if (!n.inherited && n.depth < row.depth) row.depth = n.depth;
    // this box and its containing requirements
    for (let cur: string | undefined = n.id; cur; cur = parentOf.get(cur)) {
      for (const t of into.get(cur) ?? []) {
        const who = label(byId.get(t.source)) + (cur !== n.id ? ` (via ${label(byId.get(cur))})` : '');
        const list = t.kind === 'satisfy' ? row.satisfiedBy : row.verifiedBy;
        if (!list.includes(who)) list.push(who);
      }
    }
  }
  return [...rows.values()];
}

type Col = 'id' | 'name' | 'text' | 'satisfiedBy' | 'verifiedBy';
const COLS: [Col, string][] = [
  ['id', 'ID'],
  ['name', 'Name'],
  ['text', 'Text'],
  ['satisfiedBy', 'Satisfied by'],
  ['verifiedBy', 'Verified by'],
];

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
const cell = (r: RequirementRow, c: Col) => (Array.isArray(r[c]) ? (r[c] as string[]).join(', ') : String(r[c]));

export function toCsv(rows: RequirementRow[]): string {
  const q = (s: string) => (/[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  return [COLS.map(([, l]) => l), ...rows.map((r) => COLS.map(([c]) => cell(r, c)))].map((line) => line.map(q).join(',')).join('\n') + '\n';
}

interface Props {
  rows: RequirementRow[];
  selected: string | null;
  onSelect: (elementId: string) => void;
  onOpen: (elementId: string) => void;
}

/** Sortable requirements table: click a header to sort, again to reverse, a third time for model order. */
export function RequirementTable({ rows, selected, onSelect, onOpen }: Props) {
  const [sort, setSort] = useState<{ col: Col; dir: 1 | -1 } | null>(null);
  const sorted = useMemo(() => {
    if (!sort) return rows;
    const empty = (r: RequirementRow) => cell(r, sort.col) === '';
    return [...rows].sort((a, b) => {
      // empty cells last in both directions, so gaps (e.g. nothing satisfies it) stay together
      if (empty(a) !== empty(b)) return empty(a) ? 1 : -1;
      return sort.dir * collator.compare(cell(a, sort.col), cell(b, sort.col)) || a.order - b.order;
    });
  }, [rows, sort]);
  const click = (col: Col) =>
    setSort((s) => (!s || s.col !== col ? { col, dir: 1 } : s.dir === 1 ? { col, dir: -1 } : null));
  const minDepth = Math.min(...rows.map((r) => r.depth));

  if (!rows.length) return <div className="req-table-wrap muted pad">No requirements here.</div>;
  return (
    <div className="req-table-wrap">
      <table className="req-table">
        <thead>
          <tr>
            {COLS.map(([c, l]) => (
              <th key={c} onClick={() => click(c)} aria-sort={sort?.col === c ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none'} title="Sort (click again to reverse, a third time for model order)">
                {l}
                <span className="sort">{sort?.col === c ? (sort.dir === 1 ? '▲' : '▼') : ''}</span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {sorted.map((r) => (
            <tr key={r.elementId} className={selected === r.elementId ? 'selected' : ''} onClick={() => onSelect(r.elementId)} onDoubleClick={() => onOpen(r.elementId)}>
              <td className="id">{r.id}</td>
              <td className="name" style={sort ? undefined : { paddingLeft: 8 + 14 * (r.depth - minDepth) }}>
                {r.name}
                {r.definition && <span className="def">def</span>}
              </td>
              <td className="text">{r.text}</td>
              <td>{r.satisfiedBy.map((s) => <div key={s}>{s}</div>)}</td>
              <td>{r.verifiedBy.map((s) => <div key={s}>{s}</div>)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
