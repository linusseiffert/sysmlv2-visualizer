// Wire format of the backend (mirrors backend/src/main/java/sysmlviz/Dto.java).

export interface Source {
  file: string;
  offset: number;
  length: number;
  line: number;
}

export interface Line {
  text: string;
  elementId?: string;
  inherited?: boolean;
  source?: Source;
}

export interface Compartment {
  title: string;
  lines: Line[];
  /** Long text (requirement text): wrapped to the box width, a few lines at most. */
  wrap?: boolean;
}

export interface DiagramNode {
  id: string;
  elementId: string;
  parent?: string;
  treeParent?: string;
  depth: number;
  kind: string;
  keyword: string;
  name?: string;
  shortName?: string;
  type?: string;
  multiplicity?: string;
  definition?: boolean;
  /** Swimlane (performing part) in the action flow view. */
  lane?: string;
  inherited?: boolean;
  conjugated?: boolean;
  reference?: boolean;
  isAbstract?: boolean;
  container?: boolean;
  direction?: 'in' | 'out' | 'inout';
  compartments?: Compartment[];
  doc?: string;
  source?: Source;
}

export interface DiagramEdge {
  id: string;
  kind: string;
  source: string;
  target: string;
  label?: string;
  elementId?: string;
  inherited?: boolean;
  src?: Source;
}

export interface Diagram {
  view: string;
  rootId: string;
  title?: string;
  /** Explanation shown with the diagram (e.g. how a sequence was derived). */
  note?: string;
  /** Model-defined view: its viewpoints (stakeholders, concerns) as text. */
  viewpoint?: string;
  /** One frame per element below the root, grouped in package frames. */
  overview?: boolean;
  version: number;
  nodes: DiagramNode[];
  edges: DiagramEdge[];
}

export interface Diagnostic {
  file: string;
  severity: 'error' | 'warning' | 'info';
  message: string;
  line: number;
  column: number;
  offset: number;
  length: number;
}

export interface TreeNode {
  id: string;
  name?: string;
  shortName?: string;
  keyword: string;
  kind: string;
  views: string[];
  children: TreeNode[];
  source?: Source;
}

export interface ModelInfo {
  project: string;
  version: number;
  files: string[];
  /** Linked project: the folder its files are read from (read-only in the app). */
  linkedTo?: string;
  readOnly?: boolean;
  tree: TreeNode[];
  diagnostics: Diagnostic[];
  /** Views defined in the model (view usages) with the diagram type they open. */
  modelViews?: { id: string; name: string; view: string; owner?: string }[];
  parseMs: number;
  validateMs: number;
}

/** Port usages are drawn on their owner's border; port definitions are ordinary boxes. */
export function isPort(n: Pick<DiagramNode, 'kind' | 'definition' | 'parent'>): boolean {
  // a port usage opened as the diagram root has no owner to sit on: it is drawn as a box
  return n.kind === 'port' && !n.definition && n.parent != null;
}
