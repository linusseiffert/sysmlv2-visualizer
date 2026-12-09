import type { Diagram, ModelInfo } from '@sysmlviz/render';

export class HttpError extends Error {
  constructor(message: string, public status: number) {
    super(message);
  }
}

async function req<T>(method: string, url: string, body?: string, type = 'application/json', extra: Record<string, string> = {}): Promise<T> {
  const res = await fetch(url, { method, body, headers: { ...(body !== undefined ? { 'Content-Type': type } : {}), ...extra } });
  const text = await res.text();
  if (!res.ok) {
    let msg = text;
    try {
      msg = JSON.parse(text).error ?? text;
    } catch {
      /* plain text */
    }
    throw new HttpError(msg || `${res.status} ${res.statusText}`, res.status);
  }
  return (res.headers.get('Content-Type') ?? '').includes('json') ? (JSON.parse(text) as T) : (text as unknown as T);
}

/** Same hash as the server (FNV-1a over UTF-16 units + length) to detect concurrent edits. */
export function textHash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return `${(h >>> 0).toString(16)}:${text.length}`;
}

const p = (project: string) => `/api/projects/${encodeURIComponent(project)}`;
const f = (file: string) => file.split('/').map(encodeURIComponent).join('/');

/** A name offered by autocomplete. */
export interface NameEntry {
  name: string;
  /** Qualified name of the namespace it is a member of. */
  parent?: string;
  keyword: string;
  kind: string;
}

/** What a position in a file refers to (go to definition, hover). */
export interface DefinitionTarget {
  keyword?: string;
  qualifiedName?: string;
  type?: string;
  doc?: string;
  where?: 'project' | 'library';
  file?: string;
  offset?: number;
  length?: number;
  reference?: boolean;
}

export interface ProjectSettings {
  edgeColors?: Record<string, string>;
}

export const api = {
  projects: () => req<string[]>('GET', '/api/projects'),
  hiddenProjects: () => req<string[]>('GET', '/api/hidden-projects'),
  setHidden: (project: string, hidden: boolean) =>
    req<{ projects: string[]; hidden: string[] }>('PUT', `${p(project)}/hidden`, JSON.stringify({ hidden })),
  createProject: (name: string, link?: string, writable = false) =>
    req<{ name: string }>('POST', '/api/projects', JSON.stringify({ name, link, writable })),
  setWritable: (project: string, writable: boolean) => req<{ readOnly: boolean }>('PUT', `${p(project)}/link`, JSON.stringify({ writable })),
  removeProject: (project: string) => req<{ projects: string[]; hidden: string[] }>('DELETE', p(project)),
  version: (project: string) => req<{ version: number }>('GET', `${p(project)}/version`),
  linkInfo: () => req<{ enabled: boolean; root: string }>('GET', '/api/link'),
  browse: (path: string) => req<{ path: string; dirs: string[]; files: string[] }>('GET', `/api/link/browse?path=${encodeURIComponent(path)}`),
  model: (project: string) => req<ModelInfo>('GET', `${p(project)}/model`),
  diagram: (project: string, view: string, element: string) =>
    req<Diagram>('GET', `${p(project)}/diagram?view=${encodeURIComponent(view)}&element=${encodeURIComponent(element)}`),
  readFile: (project: string, file: string) => req<string>('GET', `${p(project)}/files/${f(file)}`),
  /** {@code base}: hash of the text the edit started from; the server refuses (409) if the file changed since. */
  writeFile: (project: string, file: string, content: string, base?: string) =>
    req<ModelInfo>('PUT', `${p(project)}/files/${f(file)}`, content, 'text/plain; charset=utf-8', base ? { 'X-Base-Hash': base } : {}),
  deleteFile: (project: string, file: string) => req<ModelInfo>('DELETE', `${p(project)}/files/${f(file)}`),
  settings: (project: string) => req<ProjectSettings>('GET', `${p(project)}/settings`),
  names: (project: string, library: boolean) =>
    req<{ project: NameEntry[]; library: NameEntry[] }>('GET', `${p(project)}/names${library ? '?library=1' : ''}`),
  definition: (project: string, file: string, offset: number) =>
    req<DefinitionTarget>('GET', `${p(project)}/definition?file=${encodeURIComponent(file)}&offset=${offset}`),
  libraryFile: (path: string) => req<string>('GET', `/api/library/file?path=${encodeURIComponent(path)}`),
  saveSettings: (project: string, s: ProjectSettings) => req<unknown>('PUT', `${p(project)}/settings`, JSON.stringify(s, null, 2)),
};
