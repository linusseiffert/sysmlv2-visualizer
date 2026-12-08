import { DARK, EDGE_GROUPS, EDGE_STYLES, LIGHT, NODE_KINDS, edgeColor, type EdgeStyle } from '@sysmlviz/render';

interface Props {
  theme: 'light' | 'dark';
  edgeKinds: Map<string, number>;
  nodeKinds: Map<string, number>;
  hiddenEdgeKinds: ReadonlySet<string>;
  hiddenKinds: ReadonlySet<string>;
  edgeColors?: Record<string, string>;
  onToggleEdge: (kinds: string[], hide: boolean) => void;
  onToggleKind: (kinds: string[], hide: boolean) => void;
  onColor: (kind: string, color: string | undefined) => void;
}

/** Line sample drawn with the same stroke, dash and arrowheads as in the diagram. */
function Swatch({ st, color }: { st: EdgeStyle; color: string }) {
  const tri = (x: number, dir: 1 | -1, filled: boolean, closed = true) =>
    `M${x},${6} L${x - 7 * dir},${2} L${x - 7 * dir},${10}${closed ? ' Z' : ''}${filled ? '' : ''}`;
  const head = st.targetMarker;
  const tail = st.sourceMarker;
  return (
    <svg width="44" height="12" className="swatch" aria-hidden>
      <line x1={tail.startsWith('diamond') ? 10 : 2} x2={head === 'none' ? 42 : 36} y1="6" y2="6" stroke={color} strokeWidth={st.width ?? 1.6} strokeDasharray={st.dash} />
      {tail.startsWith('diamond') && <path d="M1,6 L5.5,2.5 L10,6 L5.5,9.5 Z" stroke={color} strokeWidth="1.2" fill={tail === 'diamondFilled' ? color : 'var(--panel)'} />}
      {head === 'arrowFilled' && <path d={tri(43, 1, true)} fill={color} />}
      {head === 'arrowOpen' && <path d={tri(43, 1, false, false)} fill="none" stroke={color} strokeWidth="1.3" />}
      {(head === 'triangleHollow' || head === 'triangleHollowDot') && (
        <path d={tri(43, 1, false)} fill="var(--panel)" stroke={color} strokeWidth="1.2" />
      )}
      {head === 'triangleHollowDot' && <rect x="37.5" y="5" width="2" height="2" fill={color} />}
    </svg>
  );
}

export function LegendPanel(p: Props) {
  const theme = p.theme === 'dark' ? DARK : LIGHT;
  const presentEdges = EDGE_STYLES.filter((s) => p.edgeKinds.has(s.kind) && !s.hidden);
  const presentKinds = NODE_KINDS.filter((k) => p.nodeKinds.has(k.kind));
  return (
    <div className="legend">
      <div className="panel-title">Connections</div>
      {presentEdges.length === 0 && <div className="muted small">No connections in this diagram.</div>}
      {EDGE_GROUPS.map(({ group, label }) => {
        const styles = presentEdges.filter((s) => s.group === group);
        if (!styles.length) return null;
        const allHidden = styles.every((s) => p.hiddenEdgeKinds.has(s.kind));
        return (
          <div key={group} className="legend-group">
            <label className="legend-group-head">
              <input
                type="checkbox"
                checked={!allHidden}
                ref={(el) => {
                  if (el) el.indeterminate = !allHidden && styles.some((s) => p.hiddenEdgeKinds.has(s.kind));
                }}
                onChange={() => p.onToggleEdge(styles.map((s) => s.kind), !allHidden)}
              />
              {label}
            </label>
            {styles.map((s) => {
              const hidden = p.hiddenEdgeKinds.has(s.kind);
              const color = edgeColor(s.kind, theme, p.edgeColors);
              return (
                <div key={s.kind} className={`legend-row${hidden ? ' off' : ''}`}>
                  <button className="legend-toggle" title={hidden ? 'Show' : 'Hide'} onClick={() => p.onToggleEdge([s.kind], !hidden)}>
                    <Swatch st={s} color={color} />
                    <span className="legend-label">{s.label}</span>
                    <span className="count">{p.edgeKinds.get(s.kind)}</span>
                  </button>
                  <label className="color-pick" title="Change color (saved in the project)">
                    <input type="color" value={toHex(color)} onChange={(e) => p.onColor(s.kind, e.target.value)} />
                  </label>
                  {p.edgeColors?.[s.kind] && (
                    <button className="reset" title="Reset to default color" onClick={() => p.onColor(s.kind, undefined)}>↺</button>
                  )}
                </div>
              );
            })}
          </div>
        );
      })}
      <div className="panel-title" style={{ marginTop: 14 }}>Elements</div>
      {presentKinds.map((k) => {
        const hidden = p.hiddenKinds.has(k.kind);
        return (
          <label key={k.kind} className={`legend-row kind${hidden ? ' off' : ''}`}>
            <input type="checkbox" checked={!hidden} onChange={() => p.onToggleKind([k.kind], !hidden)} />
            <span className={`kind-dot kind-${k.kind}`} />
            <span className="legend-label">{k.label}</span>
            <span className="count">{p.nodeKinds.get(k.kind)}</span>
          </label>
        );
      })}
    </div>
  );
}

function toHex(c: string): string {
  return /^#[0-9a-f]{6}$/i.test(c) ? c : '#888888';
}
