// ELK runs in a Web Worker so layout never blocks the UI thread.
import ELK from 'elkjs/lib/elk-api.js';
import workerUrl from 'elkjs/lib/elk-worker.min.js?url';
import type { ElkLike } from '@sysmlviz/render';

let instance: ElkLike | undefined;

export function elk(): ElkLike {
  if (!instance) instance = new ELK({ workerFactory: () => new Worker(workerUrl) }) as unknown as ElkLike;
  return instance;
}
