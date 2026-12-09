import { useEffect, useMemo, useRef, useState } from 'react';
import type { TreeNode } from '@sysmlviz/render';

interface Props {
  tree: TreeNode[];
  selectedRoot: string;
  /** Open the element as diagram root: in the given view, or else in the current one. */
  onOpen: (id: string, view?: string) => void;
  onReveal: (n: TreeNode) => void;
}

const VIEW_SHORT: Record<string, string> = {
  general: 'G', interconnection: 'I', action: 'A', state: 'SM', sequence: 'S', case: 'C', requirement: 'R',
};
const VIEW_TITLE: Record<string, string> = {
  general: 'General view', interconnection: 'Interconnection view', action: 'Action flow view', state: 'State machine view',
  sequence: 'Sequence view', case: 'Case view', requirement: 'Requirements view',
};

export function TreePanel({ tree, selectedRoot, onOpen, onReveal }: Props) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<Set<string>>(() => new Set(tree.map((t) => t.id)));
  const q = query.trim().toLowerCase();
  const body = useRef<HTMLDivElement>(null);
  const scrollPending = useRef(false);

  // the diagram root (also when opened by double-click deep inside a diagram): unfold its
  // ancestors and scroll it into view
  useEffect(() => {
    if (selectedRoot === '$project') return;
    const path: string[] = [];
    const find = (nodes: TreeNode[]): boolean => {
      for (const n of nodes) {
        if (n.id === selectedRoot) return true;
        path.push(n.id);
        if (find(n.children)) return true;
        path.pop();
      }
      return false;
    };
    if (!find(tree)) return;
    setOpen((s) => (path.every((id) => s.has(id)) ? s : new Set([...s, ...path])));
    scrollPending.current = true;
  }, [selectedRoot, tree]);
  // after the unfolded rows are rendered
  useEffect(() => {
    if (!scrollPending.current) return;
    const row = body.current?.querySelector('.tree-row.selected');
    if (!row) return;
    scrollPending.current = false;
    row.scrollIntoView({ block: 'nearest' });
  });

  const matches = useMemo(() => {
    if (!q) return null;
    const keep = new Set<string>();
    const walk = (n: TreeNode, path: string[]): boolean => {
      let hit = (n.name ?? '').toLowerCase().includes(q) || (n.shortName ?? '').toLowerCase().includes(q);
      for (const c of n.children) if (walk(c, [...path, n.id])) hit = true;
      if (hit) keep.add(n.id);
      return hit;
    };
    tree.forEach((t) => walk(t, []));
    return keep;
  }, [tree, q]);

  const render = (n: TreeNode, depth: number) => {
    if (matches && !matches.has(n.id)) return null;
    const isOpen = matches ? true : open.has(n.id);
    const hasKids = n.children.length > 0;
    return (
      <div key={n.id}>
        <div
          className={`tree-row${selectedRoot === n.id ? ' selected' : ''}`}
          style={{ paddingLeft: 6 + depth * 14 }}
          onClick={() => n.views.length && onOpen(n.id)}
          title={`${n.keyword} ${n.name ?? ''}`}
        >
          <span
            className={`twisty${hasKids ? '' : ' none'}`}
            onClick={(e) => {
              e.stopPropagation();
              setOpen((s) => {
                const t = new Set(s);
                if (t.has(n.id)) t.delete(n.id);
                else t.add(n.id);
                return t;
              });
            }}
          >
            {hasKids ? (isOpen ? '▾' : '▸') : ''}
          </span>
          <span className={`kind-dot kind-${n.kind}`} />
          <span className="tree-kw">{n.keyword}</span>
          <span className="tree-name">
            {n.shortName ? <span className="muted">&lt;{n.shortName}&gt; </span> : null}
            {n.name}
          </span>
          <span className="tree-actions">
            {n.views.map((v) => (
              <button key={v} title={VIEW_TITLE[v] ?? v} onClick={(e) => (e.stopPropagation(), onOpen(n.id, v))}>
                {VIEW_SHORT[v] ?? v[0].toUpperCase()}
              </button>
            ))}
            {n.source && (
              <button title="Show in editor" onClick={(e) => (e.stopPropagation(), onReveal(n))}>
                ✎
              </button>
            )}
          </span>
        </div>
        {hasKids && isOpen && n.children.map((c) => render(c, depth + 1))}
      </div>
    );
  };

  return (
    <div className="tree">
      <input className="search" placeholder="Filter elements…" value={query} onChange={(e) => setQuery(e.target.value)} />
      <div className="tree-body" ref={body}>
        <div
          className={`tree-row${selectedRoot === '$project' ? ' selected' : ''}`}
          style={{ paddingLeft: 6 }}
          onClick={() => onOpen('$project')}
        >
          <span className="twisty none" />
          <span className="kind-dot kind-package" />
          <span className="tree-name">Whole model</span>
        </div>
        {tree.map((t) => render(t, 0))}
      </div>
    </div>
  );
}
