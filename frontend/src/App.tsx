import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  LIGHT, filterDiagram, layoutGraph, layoutOverview, layoutSequence, renderSvg, reuseLayout, toPdf, toSvgString,
  type Diagram, type LaidOut, type LayoutOptions, type ModelInfo, type Routing, type Source, type TreeNode,
} from '@sysmlviz/render';
import { api, type ProjectSettings } from './api.ts';
import { elk } from './elk.ts';
import { DiagramView } from './DiagramView.tsx';
import { LegendPanel } from './LegendPanel.tsx';
import { NewProjectDialog } from './NewProjectDialog';
import { ProjectMenu } from './ProjectMenu';
import { TreePanel } from './TreePanel.tsx';
import { EditorPanel, type RevealRequest } from './EditorPanel.tsx';
import { RequirementTable, requirementRows, toCsv } from './RequirementTable.tsx';

/** How often the open project is checked for files changed outside the app. */
const POLL_MS = 1000;

const VIEWS: [string, string][] = [
  ['general', 'General'],
  ['interconnection', 'Interconnection'],
  ['action', 'Action flow'],
  ['state', 'State machine'],
  ['sequence', 'Sequence'],
  ['case', 'Cases'],
  ['requirement', 'Requirements'],
];

// ------------------------------------------------------------------ persisted preferences

interface Prefs {
  theme: 'light' | 'dark';
  routing: Routing;
  direction: 'down' | 'right';
  /** Direction of the requirements view (its own setting: requirement trees are wide). */
  reqDirection: 'down' | 'right';
  bundle: boolean;
  labels: boolean;
  compact: boolean;
  lock: boolean;
  lanes: boolean;
  editorHeight: number;
  showEditor: boolean;
  showTree: boolean;
  /** Requirements view: graph or table. */
  reqTable: boolean;
}

const DEFAULT_PREFS: Prefs = {
  theme: window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light',
  routing: 'orthogonal',
  direction: 'down',
  reqDirection: 'right',
  bundle: false,
  labels: true,
  compact: true,
  lock: false,
  lanes: false,
  editorHeight: 300,
  showEditor: true,
  showTree: true,
  reqTable: false,
};

function loadPrefs(): Prefs {
  try {
    return { ...DEFAULT_PREFS, ...JSON.parse(localStorage.getItem('sysmlviz.prefs') ?? '{}') };
  } catch {
    return DEFAULT_PREFS;
  }
}

/** Per-diagram view state (depth, collapsed nodes, hidden kinds), kept per project/view/root. */
interface DiagramState {
  depth?: number;
  collapsed: string[];
  hiddenKinds: string[];
  hiddenEdgeKinds: string[];
}

const stateKey = (p: string, v: string, r: string) => `sysmlviz.d.${p}|${v}|${r}`;
function loadDiagramState(key: string): DiagramState {
  try {
    return { collapsed: [], hiddenKinds: [], hiddenEdgeKinds: [], ...JSON.parse(localStorage.getItem(key) ?? '{}') };
  } catch {
    return { collapsed: [], hiddenKinds: [], hiddenEdgeKinds: [] };
  }
}

function parseHash(): { project?: string; view?: string; root?: string } {
  const [project, view, ...rest] = location.hash.replace(/^#\/?/, '').split('/');
  return { project: project ? decodeURIComponent(project) : undefined, view: view || undefined, root: rest.length ? decodeURIComponent(rest.join('/')) : undefined };
}

/** Nearest containing element that can be opened, or the whole model at the top. */
function parentOf(tree: TreeNode[], id: string): { id: string; name: string } {
  const walk = (nodes: TreeNode[], parent: TreeNode | undefined): TreeNode | null | undefined => {
    for (const n of nodes) {
      if (n.id === id) return parent ?? null;
      const r = walk(n.children, n.views.length ? n : parent);
      if (r !== undefined) return r;
    }
    return undefined;
  };
  const p = walk(tree, undefined);
  return p ? { id: p.id, name: `${p.keyword} ${p.name ?? p.id}` } : { id: '$project', name: 'Whole model' };
}

function findTree(tree: TreeNode[], id: string): TreeNode | undefined {
  for (const n of tree) {
    if (n.id === id) return n;
    const c = findTree(n.children, id);
    if (c) return c;
  }
  return undefined;
}

// ------------------------------------------------------------------ app

export function App() {
  const [prefs, setPrefs] = useState<Prefs>(loadPrefs);
  const setPref = <K extends keyof Prefs>(k: K, v: Prefs[K]) => setPrefs((p) => ({ ...p, [k]: v }));
  useEffect(() => localStorage.setItem('sysmlviz.prefs', JSON.stringify(prefs)), [prefs]);
  useEffect(() => {
    document.documentElement.dataset.theme = prefs.theme;
  }, [prefs.theme]);

  const initial = useMemo(parseHash, []);
  const [projects, setProjects] = useState<string[] | null>(null);
  const [hiddenProjects, setHiddenProjects] = useState<string[]>([]);
  const [project, setProject] = useState<string | undefined>(initial.project);
  const [model, setModel] = useState<ModelInfo | null>(null);
  const [settings, setSettings] = useState<ProjectSettings>({});
  const [view, setView] = useState(initial.view ?? 'general');
  const [root, setRoot] = useState(initial.root ?? '$project');
  const [diagram, setDiagram] = useState<Diagram | null>(null);
  const [dstate, setDstate] = useState<DiagramState>({ collapsed: [], hiddenKinds: [], hiddenEdgeKinds: [] });
  const [layout, setLayout] = useState<LaidOut | null>(null);
  /** Project, view and root the shown layout belongs to: a new one is fitted to the window. */
  const [layoutKey, setLayoutKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [cursorEl, setCursorEl] = useState<string | null>(null);
  const [reveal, setReveal] = useState<RevealRequest | null>(null);
  const prevLayout = useRef<LaidOut | null>(null);
  const layoutSeq = useRef(0);
  const revealSeq = useRef(0);

  // projects
  useEffect(() => {
    api.projects().then((ps) => {
      setProjects(ps);
      // a link to a project that no longer exists opens the first one at its top
      if (!(initial.project && ps.includes(initial.project))) setRoot('$project');
      setProject((cur) => (cur && ps.includes(cur) ? cur : ps[0]));
    }).catch((e) => setError(e.message));
    api.hiddenProjects().then(setHiddenProjects).catch(() => setHiddenProjects([]));
  }, []);

  useEffect(() => {
    if (!project) return;
    setModel(null);
    setDiagram(null);
    setLayout(null);
    prevLayout.current = null;
    api.model(project).then(setModel).catch((e) => setError(e.message));
    api.settings(project).then(setSettings).catch(() => setSettings({}));
  }, [project]);

  // URL ↔ state: every navigation (element, view, project) is a history entry, so the browser's
  // back/forward buttons and edited URLs work; automatic corrections replace the entry instead
  const replaceNav = useRef(true);
  useEffect(() => {
    if (!project) return;
    const h = `#/${encodeURIComponent(project)}/${view}/${encodeURIComponent(root)}`;
    const replace = replaceNav.current;
    replaceNav.current = false;
    if (location.hash === h) return;
    if (replace) history.replaceState(null, '', h);
    else history.pushState(null, '', h);
  }, [project, view, root]);
  const projectsRef = useRef<string[] | null>(null);
  projectsRef.current = projects;
  useEffect(() => {
    const onPop = () => {
      const h = parseHash();
      if (!h.project || (projectsRef.current && !projectsRef.current.includes(h.project))) return;
      fallbackToGeneral.current = false;
      prevLayout.current = null;
      setSelected(null);
      setProject(h.project);
      setView(h.view ?? 'general');
      setRoot(h.root ?? '$project');
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  // diagram data (refetched when the model changes)
  const dkey = project ? stateKey(project, view, root) : '';
  useEffect(() => {
    if (dkey) setDstate(loadDiagramState(dkey));
  }, [dkey]);
  useEffect(() => {
    if (dkey) localStorage.setItem(dkey, JSON.stringify(dstate));
  }, [dkey, dstate]);

  // set when navigating to another element: if the current view has nothing to show there,
  // fall back to the general view (an explicitly chosen view stays, even when empty)
  const fallbackToGeneral = useRef(false);

  useEffect(() => {
    if (!project || !model) return;
    let cancelled = false;
    setBusy(true);
    api.diagram(project, view, root)
      .then((d) => {
        if (cancelled) return;
        const fallback = fallbackToGeneral.current && view !== 'general';
        fallbackToGeneral.current = false;
        if (fallback && d.nodes.length === 0) {
          replaceNav.current = true; // the fallback replaces the entry of the empty view
          setView('general');
          return;
        }
        setDiagram(d);
        setError(null);
      })
      .catch((e) => {
        if (cancelled) return;
        if (fallbackToGeneral.current && view !== 'general') {
          fallbackToGeneral.current = false;
          replaceNav.current = true; // the fallback replaces the entry of the empty view
          setView('general');
          return;
        }
        setError(e.message);
      })
      .finally(() => !cancelled && setBusy(false));
    return () => {
      cancelled = true;
    };
  }, [project, view, root, model?.version]);

  const maxAvail = useMemo(() => (diagram ? Math.max(0, ...diagram.nodes.map((n) => n.depth)) : 0), [diagram]);
  const depth = dstate.depth ?? (diagram && diagram.nodes.length > 160 ? Math.min(2, maxAvail) : maxAvail);

  const graph = useMemo(() => {
    if (!diagram) return null;
    return filterDiagram(diagram, {
      maxDepth: depth,
      collapsed: new Set(dstate.collapsed),
      hiddenKinds: new Set(dstate.hiddenKinds),
      hiddenEdgeKinds: new Set(dstate.hiddenEdgeKinds),
      compact: prefs.compact,
    });
  }, [diagram, depth, dstate, prefs.compact]);

  // layout (in the ELK worker); "lock" reuses the previous geometry when only hiding things
  useEffect(() => {
    if (!graph) return;
    const direction = graph.view === 'requirement' ? prefs.reqDirection : prefs.direction;
    const opts: LayoutOptions = { routing: prefs.routing, bundle: prefs.bundle, labels: prefs.labels, direction, lanes: prefs.lanes };
    // the old layout stays visible until the new one is ready, so the fit waits for this key
    const key = `${project}|${diagram?.view}|${diagram?.rootId}`;
    const show = (lo: LaidOut) => {
      setLayout(lo);
      setLayoutKey(key);
    };
    // a layout still running for an earlier graph (e.g. the old diagram with the new view's
    // filter state) must not replace this one when it finishes
    const seq = ++layoutSeq.current;
    if (graph.view === 'sequence' && !graph.overview) {
      // sequence diagrams have their own (synchronous, fast) layout
      const lo = layoutSequence(graph, opts);
      show(lo);
      prevLayout.current = lo;
      setBusy(false);
      return;
    }
    if (prefs.lock && prevLayout.current) {
      const r = reuseLayout(prevLayout.current, graph, opts);
      if (r) {
        show(r);
        setBusy(false);
        return;
      }
    }
    setBusy(true);
    (graph.overview ? layoutOverview(graph, opts, elk()) : layoutGraph(graph, opts, elk()))
      .then((lo) => {
        if (seq !== layoutSeq.current) return;
        show(lo);
        prevLayout.current = lo;
      })
      .catch((e) => setError(`Layout failed: ${e.message ?? e}`))
      .finally(() => seq === layoutSeq.current && setBusy(false));
  }, [graph, prefs.routing, prefs.bundle, prefs.labels, prefs.direction, prefs.reqDirection, prefs.lock, prefs.lanes]);

  // ------------------------------------------------------------------ interactions

  const openRoot = useCallback((id: string, v: string) => {
    setRoot(id);
    setView(v);
    setSelected(null);
    prevLayout.current = null;
  }, []);

  const sourceOf = useCallback(
    (elementId: string): Source | undefined => {
      if (diagram) {
        for (const n of diagram.nodes) {
          if (n.elementId === elementId && n.source) return n.source;
          for (const c of n.compartments ?? []) for (const l of c.lines) if (l.elementId === elementId && l.source) return l.source;
        }
        for (const e of diagram.edges) if (e.elementId === elementId && e.src) return e.src;
      }
      return model ? findTree(model.tree, elementId)?.source : undefined;
    },
    [diagram, model],
  );

  /** Jump to the source text; explicit "show in editor" actions also open a hidden editor. */
  const revealSource = (s: Source | undefined, open = false) => {
    if (!s) return;
    if (open && !prefs.showEditor) setPref('showEditor', true);
    setReveal({ file: s.file, offset: s.offset, length: s.length, seq: ++revealSeq.current });
  };

  const onSelect = (sel: { elementId?: string } | null) => {
    setSelected(sel?.elementId ?? null);
    if (sel?.elementId) revealSource(sourceOf(sel.elementId));
  };

  /**
   * Double click in a diagram or click in the tree: the same view at the element's level (general
   * if that shows nothing there). A view badge in the tree passes its view explicitly.
   */
  const navigate = (elementId: string, explicitView?: string) => {
    if (elementId !== '$project') {
      const t = model && findTree(model.tree, elementId);
      if (!t || !t.views.length) return;
    }
    const v = explicitView ?? view;
    if (elementId === root && v === view) return;
    fallbackToGeneral.current = !explicitView;
    openRoot(elementId, v);
  };
  const chooseView = (v: string) => {
    fallbackToGeneral.current = false;
    setView(v);
  };

  const onCursor = useCallback(
    (file: string, offset: number) => {
      if (!diagram) return;
      let best: { id: string; len: number } | null = null;
      const consider = (id: string | undefined, s: Source | undefined) => {
        if (!id || !s || s.file !== file) return;
        if (offset >= s.offset && offset <= s.offset + s.length && (!best || s.length < best.len)) best = { id, len: s.length };
      };
      for (const n of diagram.nodes) {
        consider(n.elementId, n.source);
        for (const c of n.compartments ?? []) for (const l of c.lines) consider(l.elementId, l.source);
      }
      for (const e of diagram.edges) consider(e.elementId, e.src);
      setCursorEl((best as { id: string } | null)?.id ?? null);
    },
    [diagram],
  );

  const highlight = useMemo(() => new Set([selected, cursorEl].filter(Boolean) as string[]), [selected, cursorEl]);

  const toggleCollapsed = (id: string) =>
    setDstate((s) => ({ ...s, collapsed: s.collapsed.includes(id) ? s.collapsed.filter((x) => x !== id) : [...s.collapsed, id] }));
  const toggleSet = (key: 'hiddenKinds' | 'hiddenEdgeKinds') => (kinds: string[], hide: boolean) =>
    setDstate((s) => {
      const set = new Set(s[key]);
      for (const k of kinds) (hide ? set.add(k) : set.delete(k));
      return { ...s, [key]: [...set] };
    });

  const setEdgeColor = (kind: string, color: string | undefined) => {
    if (!project) return;
    const edgeColors = { ...(settings.edgeColors ?? {}) };
    if (color) edgeColors[kind] = color;
    else delete edgeColors[kind];
    const next = { ...settings, edgeColors };
    setSettings(next);
    api.saveSettings(project, next).catch((e) => setError(e.message));
  };

  const asTable = view === 'requirement' && prefs.reqTable;
  const reqRows = useMemo(() => (asTable && diagram ? requirementRows(diagram) : []), [asTable, diagram]);
  const exportCsv = () =>
    download(new Blob([toCsv(reqRows)], { type: 'text/csv' }), `${diagram?.title ?? 'requirements'}-requirements.csv`);

  const exportSvg = () => {
    if (!layout) return;
    const svg = toSvgString(renderSvg(layout, { theme: LIGHT, standalone: true, edgeColors: settings.edgeColors, title: diagram?.title }));
    download(new Blob([svg], { type: 'image/svg+xml' }), `${diagram?.title ?? 'diagram'}-${view}.svg`);
  };
  const exportPdf = () => {
    if (!layout) return;
    const pdf = toPdf(renderSvg(layout, { theme: LIGHT, standalone: true, edgeColors: settings.edgeColors, title: diagram?.title }));
    download(new Blob([pdf as BlobPart], { type: 'application/pdf' }), `${diagram?.title ?? 'diagram'}-${view}.pdf`);
  };
  const exportPng = async () => {
    if (!layout) return;
    const svg = toSvgString(renderSvg(layout, { theme: LIGHT, standalone: true, edgeColors: settings.edgeColors }));
    const img = new Image();
    img.src = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
    await img.decode();
    const scale = Math.min(3, 16000 / Math.max(layout.width, layout.height));
    const c = document.createElement('canvas');
    c.width = Math.ceil(layout.width * scale);
    c.height = Math.ceil(layout.height * scale);
    const ctx = c.getContext('2d')!;
    ctx.scale(scale, scale);
    ctx.drawImage(img, 0, 0);
    c.toBlob((b) => b && download(b, `${diagram?.title ?? 'diagram'}-${view}.png`), 'image/png');
  };

  const [newOpen, setNewOpen] = useState(false);
  /** Another project: its whole model (elements of the previous one do not exist there). */
  const switchProject = (name: string | undefined) => {
    if (name === project) return;
    setProject(name);
    setRoot('$project');
    setSelected(null);
    fallbackToGeneral.current = false;
  };
  const createProject = async (name: string, link?: string, writable?: boolean) => {
    await api.createProject(name, link, writable); // errors are shown in the dialog
    setProjects((p) => [...(p ?? []), name].sort());
    switchProject(name);
    setNewOpen(false);
  };
  const setWritable = async (name: string, writable: boolean) => {
    try {
      await api.setWritable(name, writable);
      if (name === project) setModel(await api.model(name));
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const removeProject = async (name: string) => {
    const linked = name === project && !!model?.linkedTo;
    const files = name === project && model ? model.files.length : undefined;
    const msg = linked
      ? `Remove the linked project "${name}"?\n\nOnly the link is removed; the folder and its files stay untouched.`
      : `Delete the project "${name}"${files !== undefined ? ` and its ${files} file${files === 1 ? '' : 's'}` : ''} permanently?\n\nThis cannot be undone. (To only take it out of the list, use "Hide project" instead.)`;
    if (!window.confirm(msg)) return;
    try {
      const r = await api.removeProject(name);
      setProjects(r.projects);
      setHiddenProjects(r.hidden);
      if (project === name) switchProject(r.projects[0]);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  // auto-refresh: files changed outside the app (IDE, mounted volume) are re-read and redrawn,
  // keeping view, zoom and position
  const [externalSeq, setExternalSeq] = useState(0);
  const modelVersion = useRef<number | undefined>(undefined);
  modelVersion.current = model?.version;
  useEffect(() => {
    if (!project) return;
    let busyPoll = false;
    const id = window.setInterval(async () => {
      if (busyPoll || document.hidden || modelVersion.current === undefined) return;
      busyPoll = true;
      try {
        const { version } = await api.version(project);
        if (version !== modelVersion.current) {
          const mi = await api.model(project);
          if (mi.project !== project) return;
          setModel(mi);
          setExternalSeq((n) => n + 1);
        }
      } catch {
        /* server busy or restarting: try again next tick */
      } finally {
        busyPoll = false;
      }
    }, POLL_MS);
    return () => window.clearInterval(id);
  }, [project]);

  /** Hide/show only changes the list; the files stay on the server. */
  const hideProject = async (name: string) => {
    if (!window.confirm(`Hide project "${name}"?\n\nIts files stay on the server. You can show it again from the project options menu.`)) return;
    try {
      const r = await api.setHidden(name, true);
      setProjects(r.projects);
      setHiddenProjects(r.hidden);
      if (project === name) switchProject(r.projects[0]);
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const showProject = async (name: string) => {
    try {
      const r = await api.setHidden(name, false);
      setProjects(r.projects);
      setHiddenProjects(r.hidden);
      switchProject(name);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  // details of the selected element
  const details = useMemo(() => {
    if (!selected || !diagram) return null;
    const n = diagram.nodes.find((x) => x.elementId === selected);
    if (n) return { keyword: n.keyword, name: n.name, shortName: n.shortName, type: n.type, multiplicity: n.multiplicity, doc: n.doc, source: n.source, inherited: n.inherited, direction: n.direction };
    const e = diagram.edges.find((x) => x.elementId === selected);
    if (e) return { keyword: e.kind, name: e.label, source: e.src };
    for (const nn of diagram.nodes)
      for (const c of nn.compartments ?? [])
        for (const l of c.lines) if (l.elementId === selected) return { keyword: c.title, name: l.text, source: l.source };
    return null;
  }, [selected, diagram]);

  const rootNode = model && root !== '$project' ? findTree(model.tree, root) : undefined;
  const up = model && root !== '$project' ? parentOf(model.tree, root) : null;
  // the level above, always in the same view
  const goUp = () => up && navigate(up.id, view);
  const goUpRef = useRef(goUp);
  goUpRef.current = goUp;
  useEffect(() => {
    // Backspace goes up a level, unless typing somewhere (editor, inputs)
    const key = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.key !== 'Backspace' || e.altKey || e.ctrlKey || e.metaKey || t.closest('input, textarea, select, [contenteditable], .monaco-editor')) return;
      e.preventDefault();
      goUpRef.current();
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);
  // every view can be opened at every level: where the element has no such diagram itself, the
  // server returns an overview of the diagrams of the elements below it
  const views = VIEWS.map(([v]) => v);
  const ownViews = root === '$project' ? ['general'] : (rootNode?.views ?? []);
  const errors = model?.diagnostics.filter((d) => d.severity === 'error').length ?? 0;

  // editor split drag
  const startResize = (e: React.MouseEvent) => {
    const y0 = e.clientY;
    const h0 = prefs.editorHeight;
    const move = (ev: MouseEvent) => setPref('editorHeight', Math.max(80, Math.min(window.innerHeight - 200, h0 - (ev.clientY - y0))));
    const up = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };

  return (
    <div className={`app${prefs.showTree ? '' : ' no-tree'}`} style={{ ['--editor-h' as string]: `${prefs.editorHeight}px` }}>
      <header className="topbar">
        <span className="brand">SysML v2 Visualizer</span>
        <select value={project ?? ''} onChange={(e) => switchProject(e.target.value)} title="Project">
          {projects?.length === 0 && <option value="">(no projects)</option>}
          {(projects ?? []).map((p) => (
            <option key={p}>{p}</option>
          ))}
        </select>
        <ProjectMenu
          project={project}
          linked={!!model?.linkedTo}
          readOnly={!!model?.readOnly}
          onWritable={setWritable}
          hidden={hiddenProjects}
          onHide={hideProject}
          onShow={showProject}
          onRemove={removeProject}
        />
        {model?.linkedTo && (
          <span className="linked-badge" title={`Linked folder${model.readOnly ? ' (read-only)' : ' (read-write: the app saves into it)'}: ${model.linkedTo}`}>
            linked · {model.readOnly ? 'read-only' : 'read-write'}
          </span>
        )}
        <button className="icon-btn" onClick={() => setNewOpen(true)} title="New project" aria-label="New project">
          <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
            <path d="M6 1.5v9M1.5 6h9" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
          </svg>
          <span className="btn-label">Project</span>
        </button>
        <div className="views">
          {VIEWS.map(([v, label]) => (
            <button
              key={v}
              className={view === v ? 'active' : ''}
              disabled={!views.includes(v)}
              onClick={() => chooseView(v)}
              title={ownViews.includes(v) ? `${label} view of this element` : `${label} views of all elements below`}
            >
              {label}
            </button>
          ))}
        </div>
        {!!model?.modelViews?.length && (
          <label className="model-views" title="Views defined in the model (view usages)">
            <select
              aria-label="Model views"
              value={model.modelViews.some((m) => m.id === root) ? root : ''}
              onChange={(e) => {
                const m = model.modelViews!.find((x) => x.id === e.target.value);
                if (!m) return;
                fallbackToGeneral.current = false;
                openRoot(m.id, m.view);
              }}
            >
              <option value="">Model views…</option>
              {model.modelViews.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}{m.owner ? ` (${m.owner})` : ''}
                </option>
              ))}
            </select>
          </label>
        )}
        <button
          className="icon-btn"
          onClick={goUp}
          disabled={!up}
          title={up ? `Up to ${up.name} (Backspace)` : 'Already at the whole model'}
          aria-label="Up one level"
        >
          <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
            <path d="M6 10.5V2M2.5 5.5 6 2l3.5 3.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          Up
        </button>
        <span className="title">
          {root === '$project' ? 'Whole model' : `${rootNode?.keyword ?? ''} ${rootNode?.name ?? root}`}
        </span>
        <span className="spacer" />
        {model && (
          <span className={`status${errors ? ' bad' : ''}`} title={`parse ${model.parseMs} ms, validate ${model.validateMs} ms`}>
            {errors ? `${errors} error${errors > 1 ? 's' : ''}` : 'model ok'}
          </span>
        )}
        <div className="panel-toggles" role="group" aria-label="Panels">
          <button className={prefs.showTree ? 'active' : ''} aria-pressed={prefs.showTree} onClick={() => setPref('showTree', !prefs.showTree)} title="Show or hide the model tree">
            Tree
          </button>
          <button className={prefs.showEditor ? 'active' : ''} aria-pressed={prefs.showEditor} onClick={() => setPref('showEditor', !prefs.showEditor)} title="Show or hide the code editor">
            Code
          </button>
        </div>
        {asTable ? (
          <button onClick={exportCsv} disabled={!reqRows.length} title="Download the table as CSV">CSV</button>
        ) : (<>
          <button onClick={exportSvg} disabled={!layout} title="Download SVG">SVG</button>
          <button onClick={exportPdf} disabled={!layout} title="Download PDF (vector, page size = diagram)">PDF</button>
          <button onClick={exportPng} disabled={!layout} title="Download PNG">PNG</button>
        </>)}
        <button onClick={() => setPref('theme', prefs.theme === 'dark' ? 'light' : 'dark')} title="Toggle theme">
          {prefs.theme === 'dark' ? '☀' : '☾'}
        </button>
      </header>

      <aside className="left" hidden={!prefs.showTree}>{model ? <TreePanel tree={model.tree} selectedRoot={root} onOpen={navigate} onReveal={(n) => revealSource(n.source, true)} /> : <div className="muted pad">{projects?.length === 0 ? 'No projects. Create one with “+ Project” or show a hidden one from the “…” menu.' : 'Loading model…'}</div>}</aside>

      <main className="center">
        <div className="toolbar">
          {view === 'requirement' && (<>
            <div className="seg" role="group" aria-label="Requirements as graph or table">
              <button className={!prefs.reqTable ? 'active' : ''} aria-pressed={!prefs.reqTable} onClick={() => setPref('reqTable', false)}>Graph</button>
              <button className={prefs.reqTable ? 'active' : ''} aria-pressed={prefs.reqTable} onClick={() => setPref('reqTable', true)}>Table</button>
            </div>
            {!asTable && <span className="sep" />}
          </>)}
          {!asTable && (<>
          <label title="Depth: how many nesting levels are shown">
            Depth
            <input type="range" min={0} max={Math.max(1, maxAvail)} value={Math.min(depth, maxAvail)} onChange={(e) => setDstate((s) => ({ ...s, depth: Number(e.target.value) }))} />
            <span className="num">{Math.min(depth, maxAvail)}/{maxAvail}</span>
          </label>
          <button onClick={() => setDstate((s) => ({ ...s, collapsed: [] , depth: maxAvail }))} title="Show all levels">Expand all</button>
          <button onClick={() => setDstate((s) => ({ ...s, collapsed: [], depth: 1 }))} title="Show first level only">Collapse all</button>
          {view !== 'sequence' && (<>
          <span className="sep" />
          <label>
            Routing
            <select value={prefs.routing} onChange={(e) => setPref('routing', e.target.value as Routing)}>
              <option value="orthogonal">Orthogonal</option>
              <option value="splines">Splines</option>
              <option value="polyline">Polyline</option>
            </select>
          </label>
          <label>
            Direction
            <select
              value={view === 'requirement' ? prefs.reqDirection : prefs.direction}
              onChange={(e) => setPref(view === 'requirement' ? 'reqDirection' : 'direction', e.target.value as 'down' | 'right')}
              title={view === 'requirement' ? 'The requirements view keeps its own direction' : undefined}
            >
              <option value="down">Top → bottom</option>
              <option value="right">Left → right</option>
            </select>
          </label>
          <label title="Several connections from one port: separate lanes or one shared trunk">
            Fan-out
            <select value={prefs.bundle ? 'bundle' : 'separate'} onChange={(e) => setPref('bundle', e.target.value === 'bundle')}>
              <option value="separate">Separate lines</option>
              <option value="bundle">Shared trunk</option>
            </select>
          </label>
          </>)}
          <label className="check"><input type="checkbox" checked={prefs.labels} onChange={(e) => setPref('labels', e.target.checked)} />Labels</label>
          {view === 'general' && (
            <label className="check" title="Fold usages into their owner and draw definition-to-definition composition">
              <input type="checkbox" checked={prefs.compact} onChange={(e) => setPref('compact', e.target.checked)} />Compact
            </label>
          )}
          {view === 'action' && (
            <label className="check" title="Arrange actions in swimlanes by the part that performs them">
              <input type="checkbox" checked={prefs.lanes} onChange={(e) => setPref('lanes', e.target.checked)} />Swimlanes
            </label>
          )}
          {view !== 'sequence' && (
            <label className="check" title="Keep positions when hiding elements (no re-layout)">
              <input type="checkbox" checked={prefs.lock} onChange={(e) => setPref('lock', e.target.checked)} />Lock layout
            </label>
          )}
          </>)}
          {asTable && <span className="muted small">{reqRows.length} requirement{reqRows.length === 1 ? '' : 's'} · click a row to show it in the text, double-click to open it</span>}
          {layout && !asTable && <span className="stats">{layout.nodes.length + layout.ports.length} elements · {layout.edges.length} connections · layout {layout.ms} ms</span>}
        </div>
        <div className="diagram-area">
          {asTable ? (
            <RequirementTable rows={reqRows} selected={selected} onSelect={(id) => onSelect({ elementId: id })} onOpen={(id) => navigate(id)} />
          ) : (
          <DiagramView
            layout={layout}
            theme={prefs.theme}
            edgeColors={settings.edgeColors}
            highlight={highlight}
            fitKey={layoutKey}
            busy={busy}
            onSelect={onSelect}
            onToggle={toggleCollapsed}
            onOpen={navigate}
          />
          )}
          {error && (
            <div className="error-toast" onClick={() => setError(null)} title="Dismiss">
              {error}
            </div>
          )}
        </div>
        {/* hidden, not unmounted: open files, undo history and pending saves survive */}
        <div className="resizer" onMouseDown={startResize} hidden={!prefs.showEditor} />
        {project && model && (
          <div className="editor-wrap" hidden={!prefs.showEditor}>
          <EditorPanel
            project={project}
            files={model.files}
            readOnly={!!model.readOnly}
            linkedTo={model.linkedTo}
            externalSeq={externalSeq}
            diagnostics={model.diagnostics}
            modelVersion={model.version}
            theme={prefs.theme}
            reveal={reveal}
            onSaved={setModel}
            onCursor={onCursor}
            onError={setError}
          />
          </div>
        )}
      </main>

      <aside className="right">
        {graph && (
          <LegendPanel
            theme={prefs.theme}
            edgeKinds={graph.edgeKinds}
            nodeKinds={graph.nodeKinds}
            hiddenEdgeKinds={new Set(dstate.hiddenEdgeKinds)}
            hiddenKinds={new Set(dstate.hiddenKinds)}
            edgeColors={settings.edgeColors}
            onToggleEdge={toggleSet('hiddenEdgeKinds')}
            onToggleKind={toggleSet('hiddenKinds')}
            onColor={setEdgeColor}
          />
        )}
        <div className="details">
          <div className="panel-title">Details</div>
          {!details && <div className="muted small">Click an element to see its details. Double-click opens it as diagram root.</div>}
          {details && (
            <div>
              <div className="muted small">«{details.keyword}»{details.inherited ? ' · inherited' : ''}</div>
              <div className="details-name">
                {details.shortName && <span className="muted">&lt;{details.shortName}&gt; </span>}
                {details.name}
              </div>
              {details.type && <div><span className="muted">type</span> {details.type}</div>}
              {details.multiplicity && <div><span className="muted">multiplicity</span> {details.multiplicity}</div>}
              {details.direction && <div><span className="muted">direction</span> {details.direction}</div>}
              {details.doc && <p className="doc">{details.doc}</p>}
              {details.source && (
                <button className="link" onClick={() => revealSource(details.source, true)}>
                  {details.source.file}:{details.source.line}
                </button>
              )}
            </div>
          )}
          {diagram?.viewpoint && (
            <div className="viewpoint">
              {diagram.viewpoint.split('\n\n').map((block, i) => {
                const [head, ...rest] = block.split('\n');
                return (
                  <div key={i}>
                    <div className="details-name">{head}</div>
                    {rest.map((l, j) => {
                      const m = /^(Stakeholders|Concerns): (.*)$/.exec(l);
                      return m ? <div key={j}><span className="muted">{m[1].toLowerCase()}</span> {m[2]}</div> : <p key={j} className="doc">{l}</p>;
                    })}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </aside>
      {newOpen && <NewProjectDialog onCreate={createProject} onClose={() => setNewOpen(false)} />}
    </div>
  );
}

function download(blob: Blob, name: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name.replace(/[^\w.-]+/g, '_');
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
