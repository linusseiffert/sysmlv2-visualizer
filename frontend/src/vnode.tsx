import { createElement, type ReactNode } from 'react';
import type { VNode } from '@sysmlviz/render';

const cache = new Map<string, string>();

function propName(k: string): string {
  if (k === 'class') return 'className';
  if (k.startsWith('data-') || k.startsWith('aria-')) return k;
  let v = cache.get(k);
  if (!v) {
    v = k.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
    cache.set(k, v);
  }
  return v;
}

/** Maps the renderer's virtual SVG tree to React elements; data-key keeps identity across layouts. */
export function toReact(v: VNode | string, key?: string | number): ReactNode {
  if (typeof v === 'string') return v;
  const props: Record<string, unknown> = {};
  for (const [k, val] of Object.entries(v.attrs)) {
    if (val === undefined || k === 'xmlns') continue;
    props[propName(k)] = val;
  }
  props.key = (v.attrs['data-key'] as string | undefined) ?? key;
  const children = v.children?.map((c, i) => toReact(c, i));
  return createElement(v.tag, props, ...(children ?? []));
}
