// Edge and element kind catalogue: grouping for the legend/filter, notation and colors.
//
// Color rule (validated with the dataviz palette checker): only three hues stay
// distinguishable for colour-vision-deficient readers when every pair can sit side by
// side, so each view uses at most the three safe hues c1-c3 for its most common edge
// kinds. Related subtypes share a hue and differ in line style; traceability and
// dependency-like kinds are neutral grey, dashed, and always carry their «keyword».
// Identity is therefore never colour-alone: dash pattern, arrowheads and labels differ.

export type EdgeGroup = 'structural' | 'interconnection' | 'traceability' | 'behavioral' | 'case';
export type ColorSlot = 'c1' | 'c2' | 'c3' | 'neutral';
export type Marker =
  | 'none'
  | 'triangleHollow'
  | 'triangleHollowDot'
  | 'diamondFilled'
  | 'diamondHollow'
  | 'circlePlus'
  | 'arrowFilled'
  | 'arrowOpen';

export interface EdgeStyle {
  kind: string;
  group: EdgeGroup;
  label: string;
  color: ColorSlot;
  dash?: string;
  width?: number;
  sourceMarker: Marker;
  targetMarker: Marker;
  /** Guillemet keyword drawn as (part of) the edge label, e.g. «satisfy». */
  keyword?: string;
  /** In top-down layouts the target is placed above the source (e.g. specialization, satisfy). */
  upward?: boolean;
  /** Drawing aid, not a model relationship: not listed in the legend/filter. */
  hidden?: boolean;
}

const S = (s: EdgeStyle) => s;

export const EDGE_STYLES: EdgeStyle[] = [
  // structural
  S({ kind: 'composition', group: 'structural', label: 'Composition', color: 'c1', sourceMarker: 'diamondFilled', targetMarker: 'none' }),
  S({ kind: 'reference', group: 'structural', label: 'Reference', color: 'c1', dash: '6 3', sourceMarker: 'diamondHollow', targetMarker: 'none' }),
  S({ kind: 'specialization', group: 'structural', label: 'Specialization', color: 'c2', sourceMarker: 'none', targetMarker: 'triangleHollow', upward: true }),
  S({ kind: 'containment', group: 'structural', label: 'Containment', color: 'c1', sourceMarker: 'circlePlus', targetMarker: 'none' }),
  S({ kind: 'typing', group: 'structural', label: 'Defined by', color: 'c3', sourceMarker: 'none', targetMarker: 'triangleHollowDot' }),
  // interconnection
  S({ kind: 'flow', group: 'interconnection', label: 'Flow', color: 'c1', sourceMarker: 'none', targetMarker: 'arrowFilled' }),
  S({ kind: 'successionFlow', group: 'interconnection', label: 'Succession flow', color: 'c1', dash: '7 4', sourceMarker: 'none', targetMarker: 'arrowFilled' }),
  S({ kind: 'connection', group: 'interconnection', label: 'Connection', color: 'c2', sourceMarker: 'none', targetMarker: 'none' }),
  S({ kind: 'interface', group: 'interconnection', label: 'Interface', color: 'c2', width: 2.75, sourceMarker: 'none', targetMarker: 'none' }),
  S({ kind: 'binding', group: 'interconnection', label: 'Binding', color: 'c3', dash: '2 3', sourceMarker: 'none', targetMarker: 'none' }),
  // traceability
  S({ kind: 'satisfy', group: 'traceability', label: 'Satisfy', color: 'neutral', dash: '5 4', sourceMarker: 'none', targetMarker: 'arrowOpen', keyword: 'satisfy', upward: true }),
  S({ kind: 'verify', group: 'traceability', label: 'Verify', color: 'neutral', dash: '5 4', sourceMarker: 'none', targetMarker: 'arrowOpen', keyword: 'verify', upward: true }),
  S({ kind: 'derive', group: 'traceability', label: 'Derive', color: 'neutral', dash: '5 4', sourceMarker: 'none', targetMarker: 'arrowOpen', keyword: 'derive', upward: true }),
  S({ kind: 'refine', group: 'traceability', label: 'Refine', color: 'neutral', dash: '5 4', sourceMarker: 'none', targetMarker: 'arrowOpen', keyword: 'refine', upward: true }),
  S({ kind: 'allocate', group: 'traceability', label: 'Allocate', color: 'neutral', dash: '5 4', sourceMarker: 'none', targetMarker: 'arrowOpen', keyword: 'allocate' }),
  S({ kind: 'dependency', group: 'traceability', label: 'Dependency', color: 'neutral', dash: '5 4', sourceMarker: 'none', targetMarker: 'arrowOpen' }),
  // behavioral
  // control flow (succession, transition) shares one hue; flows in the same diagram use c1
  S({ kind: 'succession', group: 'behavioral', label: 'Succession', color: 'c2', sourceMarker: 'none', targetMarker: 'arrowOpen' }),
  S({ kind: 'transition', group: 'behavioral', label: 'Transition', color: 'c2', sourceMarker: 'none', targetMarker: 'arrowOpen' }),
  S({ kind: 'message', group: 'behavioral', label: 'Message', color: 'c3', sourceMarker: 'none', targetMarker: 'arrowFilled' }),
  S({ kind: 'derivedMessage', group: 'behavioral', label: 'Message (derived)', color: 'c3', dash: '6 3', sourceMarker: 'none', targetMarker: 'arrowFilled' }),
  S({ kind: 'perform', group: 'behavioral', label: 'Perform', color: 'neutral', dash: '5 4', sourceMarker: 'none', targetMarker: 'arrowOpen', keyword: 'perform' }),
  S({ kind: 'include', group: 'behavioral', label: 'Include', color: 'neutral', dash: '5 4', sourceMarker: 'none', targetMarker: 'arrowOpen', keyword: 'include' }),
  // cases
  S({ kind: 'association', group: 'case', label: 'Actor association', color: 'c1', sourceMarker: 'none', targetMarker: 'none' }),
  // drawing aids
  S({ kind: 'lifeline', group: 'behavioral', label: 'Lifeline', color: 'neutral', dash: '6 4', width: 1.2, sourceMarker: 'none', targetMarker: 'none', hidden: true }),
];

export const EDGE_GROUPS: { group: EdgeGroup; label: string }[] = [
  { group: 'structural', label: 'Structural' },
  { group: 'interconnection', label: 'Interconnection' },
  { group: 'traceability', label: 'Traceability' },
  { group: 'behavioral', label: 'Behavioral' },
  { group: 'case', label: 'Cases' },
];

const BY_KIND = new Map(EDGE_STYLES.map((s) => [s.kind, s]));

export function edgeStyle(kind: string): EdgeStyle {
  return (
    BY_KIND.get(kind) ?? {
      kind,
      group: 'traceability',
      label: kind,
      color: 'neutral',
      dash: '5 4',
      sourceMarker: 'none',
      targetMarker: 'arrowOpen',
    }
  );
}

export const NODE_KINDS: { kind: string; label: string }[] = [
  { kind: 'package', label: 'Packages' },
  { kind: 'part', label: 'Parts' },
  { kind: 'port', label: 'Ports' },
  { kind: 'item', label: 'Items' },
  { kind: 'attribute', label: 'Attributes' },
  { kind: 'interface', label: 'Interfaces' },
  { kind: 'connection', label: 'Connections' },
  { kind: 'action', label: 'Actions' },
  { kind: 'state', label: 'States' },
  { kind: 'region', label: 'Regions' },
  { kind: 'requirement', label: 'Requirements' },
  { kind: 'constraint', label: 'Constraints' },
  { kind: 'control', label: 'Control nodes' },
  { kind: 'usecase', label: 'Use cases' },
  { kind: 'case', label: 'Analysis / verification cases' },
  { kind: 'subject', label: 'Subjects' },
  { kind: 'actor', label: 'Actors' },
  { kind: 'lifeline', label: 'Lifelines' },
  { kind: 'activation', label: 'Activations' },
  { kind: 'allocation', label: 'Allocations' },
  { kind: 'occurrence', label: 'Occurrences' },
  { kind: 'view', label: 'Views' },
  { kind: 'metadata', label: 'Metadata' },
  { kind: 'other', label: 'Other' },
];

// ---------------------------------------------------------------- themes

export interface Theme {
  name: 'light' | 'dark';
  surface: string;
  plane: string;
  ink: string;
  ink2: string;
  border: string;
  containerFill: string;
  packageFill: string;
  labelBg: string;
  highlight: string;
  slots: Record<ColorSlot, string>;
}

// Hues from the validated reference palette (blue, orange, aqua; first three slots pass
// the all-pairs CVD and normal-vision checks in both modes). Neutral = secondary ink.
export const LIGHT: Theme = {
  name: 'light',
  surface: '#ffffff',
  plane: '#f9f9f9',
  ink: '#191919',
  ink2: '#666666',
  border: '#3a3a3a',
  containerFill: '#fbfbfb',
  packageFill: '#f4f4f4',
  labelBg: 'rgba(255,255,255,0.88)',
  highlight: '#f2a600',
  slots: { c1: '#257de0', c2: '#f47230', c3: '#00b894', neutral: '#666666' },
};

export const DARK: Theme = {
  name: 'dark',
  surface: '#191919',
  plane: '#0b0b0b',
  ink: '#efefef',
  ink2: '#9c9c9c',
  border: '#bdbdbd',
  containerFill: '#1f1f1f',
  packageFill: '#242424',
  labelBg: 'rgba(25,25,25,0.88)',
  highlight: '#d28e05',
  slots: { c1: '#338ced', c2: '#e76624', c3: '#00a888', neutral: '#9c9c9c' },
};

/** Resolved stroke color for an edge kind, honoring per-project overrides. */
export function edgeColor(kind: string, theme: Theme, overrides?: Record<string, string>): string {
  return overrides?.[kind] ?? theme.slots[edgeStyle(kind).color];
}
