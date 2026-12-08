import type { Diagram, ModelInfo } from '@sysmlviz/render';

async function req<T>(method: string, url: string, body?: string, type = 'application/json'): Promise<T> {
  const res = await fetch(url, { method, body, headers: body !== undefined ? { 'Content-Type': type } : undefined });
  const text = await res.text();
  if (!res.ok) {
    let msg = text;
    try {
      msg = JSON.parse(text).error ?? text;
    } catch {
      /* plain text */
    }
    throw new Error(msg || `${res.status} ${res.statusText}`);
  }
  return (res.headers.get('Content-Type') ?? '').includes('json') ? (JSON.parse(text) as T) : (text as unknown as T);
}

const p = (project: string) => `/api/projects/${encodeURIComponent(project)}`;
const f = (file: string) => file.split('/').map(encodeURIComponent).join('/');

export interface ProjectSettings {
  edgeColors?: Record<string, string>;
}

export const api = {
  projects: () => req<string[]>('GET', '/api/projects'),
  hiddenProjects: () => req<string[]>('GET', '/api/hidden-projects'),
  setHidden: (project: string, hidden: boolean) =>
    req<{ projects: string[]; hidden: string[] }>('PUT', `${p(project)}/hidden`, JSON.stringify({ hidden })),
  createProject: (name: string, link?: string) => req<{ name: string }>('POST', '/api/projects', JSON.stringify({ name, link })),
  removeProject: (project: string) => req<{ projects: string[]; hidden: string[] }>('DELETE', p(project)),
  version: (project: string) => req<{ version: number }>('GET', `${p(project)}/version`),
  linkInfo: () => req<{ enabled: boolean; root: string }>('GET', '/api/link'),
  browse: (path: string) => req<{ path: string; dirs: string[]; files: string[] }>('GET', `/api/link/browse?path=${encodeURIComponent(path)}`),
  model: (project: string) => req<ModelInfo>('GET', `${p(project)}/model`),
  diagram: (project: string, view: string, element: string) =>
    req<Diagram>('GET', `${p(project)}/diagram?view=${encodeURIComponent(view)}&element=${encodeURIComponent(element)}`),
  readFile: (project: string, file: string) => req<string>('GET', `${p(project)}/files/${f(file)}`),
  writeFile: (project: string, file: string, content: string) =>
    req<ModelInfo>('PUT', `${p(project)}/files/${f(file)}`, content, 'text/plain; charset=utf-8'),
  deleteFile: (project: string, file: string) => req<ModelInfo>('DELETE', `${p(project)}/files/${f(file)}`),
  settings: (project: string) => req<ProjectSettings>('GET', `${p(project)}/settings`),
  saveSettings: (project: string, s: ProjectSettings) => req<unknown>('PUT', `${p(project)}/settings`, JSON.stringify(s, null, 2)),
};
