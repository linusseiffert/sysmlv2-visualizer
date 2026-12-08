import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { DARK, LIGHT, edgeStyle, renderSvg, themeCss, type LaidOut, type VisibleNode } from '@sysmlviz/render';
import { toReact } from './vnode.tsx';

interface Props {
  layout: LaidOut | null;
  theme: 'light' | 'dark';
  edgeColors?: Record<string, string>;
  highlight: ReadonlySet<string>;
  /** Changes when the diagram root changes: triggers fit-to-view. */
  fitKey: string;
  busy: boolean;
  onSelect: (sel: { elementId?: string; nodeId?: string; edgeId?: string } | null) => void;
  onToggle: (nodeId: string) => void;
  onOpen: (elementId: string) => void;
}

interface View { x: number; y: number; k: number }

export function DiagramView({ layout, theme, edgeColors, highlight, fitKey, busy, onSelect, onToggle, onOpen }: Props) {
  const canvas = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<View>({ x: 0, y: 0, k: 1 });
  const [tip, setTip] = useState<{ x: number; y: number; text: string } | null>(null);
  const drag = useRef<{ x: number; y: number; vx: number; vy: number; moved: boolean } | null>(null);
  const fitted = useRef<string>('');

  const nodeById = useMemo(() => {
    const m = new Map<string, VisibleNode>();
    if (layout) {
      for (const n of layout.nodes) m.set(n.id, n.node);
      for (const p of layout.ports) m.set(p.id, p.node);
    }
    return m;
  }, [layout]);

  const svg = useMemo(() => {
    if (!layout) return null;
    const v = renderSvg(layout, { theme: theme === 'dark' ? DARK : LIGHT, cssVars: true, highlight });
    v.attrs.width = Math.ceil(layout.width);
    v.attrs.height = Math.ceil(layout.height);
    return toReact(v);
  }, [layout, theme, highlight]);

  const cssVars = useMemo(() => {
    const style: Record<string, string> = {};
    for (const decl of themeCss(theme === 'dark' ? DARK : LIGHT, edgeColors).split(';')) {
      const i = decl.indexOf(':');
      style[decl.slice(0, i)] = decl.slice(i + 1);
    }
    return style;
  }, [theme, edgeColors]);

  const fit = useCallback(() => {
    const el = canvas.current;
    if (!el || !layout) return;
    const r = el.getBoundingClientRect();
    const k = Math.min(1.25, (r.width - 32) / Math.max(1, layout.width), (r.height - 32) / Math.max(1, layout.height));
    setView({ k, x: (r.width - layout.width * k) / 2, y: Math.max(16, (r.height - layout.height * k) / 2) });
  }, [layout]);

  useLayoutEffect(() => {
    if (layout && fitted.current !== fitKey) {
      fitted.current = fitKey;
      fit();
    }
  }, [layout, fitKey, fit]);

  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const mx = e.clientX - r.left;
      const my = e.clientY - r.top;
      setView((v) => {
        const k = Math.min(4, Math.max(0.05, v.k * Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015))));
        return { k, x: mx - ((mx - v.x) / v.k) * k, y: my - ((my - v.y) / v.k) * k };
      });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  const target = (e: React.MouseEvent) => e.target as Element;

  const onClick = (e: React.MouseEvent) => {
    if (drag.current?.moved) return;
    const t = target(e);
    const toggle = t.closest('[data-toggle]');
    if (toggle) return onToggle(toggle.getAttribute('data-toggle')!);
    const row = t.closest('.row[data-element], .port-label[data-element]');
    if (row) return onSelect({ elementId: row.getAttribute('data-element')! });
    const node = t.closest('[data-node]');
    if (node) return onSelect({ elementId: node.getAttribute('data-element') ?? undefined, nodeId: node.getAttribute('data-node')! });
    const edge = t.closest('[data-edge]');
    if (edge) return onSelect({ elementId: edge.getAttribute('data-element') ?? undefined, edgeId: edge.getAttribute('data-edge')! });
    onSelect(null);
  };

  const onDoubleClick = (e: React.MouseEvent) => {
    const node = target(e).closest('[data-node]');
    const el = node?.getAttribute('data-element');
    if (el) onOpen(el);
  };

  const onMouseMove = (e: React.MouseEvent) => {
    const d = drag.current;
    if (d) {
      const dx = e.clientX - d.x;
      const dy = e.clientY - d.y;
      if (Math.abs(dx) + Math.abs(dy) > 3) d.moved = true;
      setView((v) => ({ ...v, x: d.vx + dx, y: d.vy + dy }));
      return;
    }
    const t = target(e);
    const nodeEl = t.closest('[data-node]');
    const edgeEl = nodeEl ? null : t.closest('[data-edge]');
    const r = canvas.current!.getBoundingClientRect();
    if (nodeEl) {
      const n = nodeById.get(nodeEl.getAttribute('data-node')!);
      if (n) {
        const head = `${n.keyword} ${n.name ?? ''}${n.type ? ' : ' + n.type : ''}${n.multiplicity ? ' ' + n.multiplicity : ''}`;
        setTip({ x: e.clientX - r.left, y: e.clientY - r.top, text: n.doc ? `${head}\n${n.doc}` : head });
        return;
      }
    } else if (edgeEl && layout) {
      const le = layout.edges.find((x) => x.id === edgeEl.getAttribute('data-edge'));
      if (le) {
        const st = edgeStyle(le.edge.kind);
        const name = (id: string) => nodeById.get(id)?.name ?? id;
        const text = `${st.label}${le.edge.label ? ': ' + le.edge.label : ''}\n${name(le.edge.source)} → ${name(le.edge.target)}${le.edge.count > 1 ? `\n${le.edge.count} connections (hidden ends)` : ''}`;
        setTip({ x: e.clientX - r.left, y: e.clientY - r.top, text });
        return;
      }
    }
    if (tip) setTip(null);
  };

  return (
    <div
      className={`canvas${busy ? ' busy' : ''}`}
      ref={canvas}
      onMouseDown={(e) => {
        if (e.button !== 0) return;
        drag.current = { x: e.clientX, y: e.clientY, vx: view.x, vy: view.y, moved: false };
      }}
      onMouseUp={() => setTimeout(() => (drag.current = null), 0)}
      onMouseLeave={() => {
        drag.current = null;
        setTip(null);
      }}
      onMouseMove={onMouseMove}
      onClick={onClick}
      onDoubleClick={onDoubleClick}
    >
      <div className="stage" style={{ ...cssVars, transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})` }}>
        {svg}
      </div>
      {tip && (
        <div className="tooltip" style={{ left: tip.x + 14, top: tip.y + 14 }}>
          {tip.text}
        </div>
      )}
      <div className="zoom">
        <button title="Zoom in" onClick={(e) => (e.stopPropagation(), setView((v) => zoomAt(v, canvas.current!, 1.25)))}>+</button>
        <button title="Zoom out" onClick={(e) => (e.stopPropagation(), setView((v) => zoomAt(v, canvas.current!, 0.8)))}>−</button>
        <button title="Fit to view" onClick={(e) => (e.stopPropagation(), fit())}>⤢</button>
        <span>{Math.round(view.k * 100)}%</span>
      </div>
      {!layout && !busy && <div className="empty">Select an element in the model tree to open a diagram.</div>}
      {layout && !busy && layout.nodes.length === 0 && <div className="empty">Nothing to show in this view for the selected element (or everything is filtered out).</div>}
    </div>
  );
}

function zoomAt(v: View, el: HTMLElement, f: number): View {
  const r = el.getBoundingClientRect();
  const mx = r.width / 2;
  const my = r.height / 2;
  const k = Math.min(4, Math.max(0.05, v.k * f));
  return { k, x: mx - ((mx - v.x) / v.k) * k, y: my - ((my - v.y) / v.k) * k };
}
