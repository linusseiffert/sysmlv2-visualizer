// Monaco's ESM deep imports ship without per-file typings: the API module re-exports the
// public monaco types, the contribution modules are side-effect only.
declare module 'monaco-editor/esm/vs/editor/editor.api.js' {
  export * from 'monaco-editor';
}
declare module 'monaco-editor/esm/vs/editor/editor.worker.js?worker' {
  const WorkerCtor: { new (): Worker };
  export default WorkerCtor;
}
declare module 'monaco-editor/esm/vs/*';
declare module 'elkjs/lib/elk-worker.min.js?url' {
  const url: string;
  export default url;
}
