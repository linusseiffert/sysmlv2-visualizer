import { useEffect, useState } from 'react';
import { api } from './api.ts';

interface Props {
  onCreate: (name: string, link?: string, writable?: boolean) => Promise<void>;
  onClose: () => void;
}

const NAME = /^[A-Za-z0-9][A-Za-z0-9 _.-]{0,63}$/;
const suggest = (folder: string) => (folder.split('/').pop() ?? '').replace(/[^A-Za-z0-9 _.-]/g, '_').replace(/^[^A-Za-z0-9]+/, '').slice(0, 64);

/** New project: empty (stored by the app) or a linked folder read in place. */
export function NewProjectDialog({ onCreate, onClose }: Props) {
  const [mode, setMode] = useState<'empty' | 'link'>('empty');
  const [name, setName] = useState('');
  const [named, setNamed] = useState(false);
  const [link, setLink] = useState<{ enabled: boolean; root: string } | null>(null);
  const [dir, setDir] = useState<{ path: string; dirs: string[]; files: string[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [writable, setWritable] = useState(false);

  useEffect(() => {
    api.linkInfo().then(setLink).catch(() => setLink({ enabled: false, root: '' }));
  }, []);

  const open = (path: string) =>
    api.browse(path)
      .then((d) => {
        setDir(d);
        setError(null);
        if (!named) setName(suggest(d.path));
      })
      .catch((e) => setError((e as Error).message));

  useEffect(() => {
    if (mode === 'link' && link?.enabled && !dir) open('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, link]);

  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [onClose]);

  const crumbs = dir?.path ? dir.path.split('/') : [];
  const canCreate = NAME.test(name) && (mode === 'empty' || (!!dir && dir.path !== ''));

  const submit = async () => {
    if (!canCreate) return;
    setBusy(true);
    try {
      await onCreate(name, mode === 'link' ? dir!.path : undefined, mode === 'link' && writable);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="np-title">
        <h2 id="np-title">New project</h2>
        <div className="seg" role="radiogroup">
          <button role="radio" aria-checked={mode === 'empty'} className={mode === 'empty' ? 'active' : ''} onClick={() => setMode('empty')}>
            Empty project
          </button>
          <button role="radio" aria-checked={mode === 'link'} className={mode === 'link' ? 'active' : ''} onClick={() => setMode('link')}>
            Link a folder
          </button>
        </div>

        {mode === 'empty' && <p className="muted">The files are stored by the app and edited in its editor.</p>}

        {mode === 'link' && link && !link.enabled && (
          <p className="muted">
            Linking is not enabled on this server. Set <code>SYSML_LINK_ROOT</code> to a folder on your machine (for example in a <code>.env</code> file next to
            <code> docker-compose.yml</code>) and restart the container; see the README.
          </p>
        )}

        {mode === 'link' && link?.enabled && (
          <>
            <p className="muted">
              The files are read in place; when you save them in your IDE the diagrams update. Folders below <code>{link.root}</code>:
            </p>
            <div className="crumbs">
              <button onClick={() => open('')}>{link.root || 'root'}</button>
              {crumbs.map((c, i) => (
                <span key={i}>
                  {' / '}
                  <button onClick={() => open(crumbs.slice(0, i + 1).join('/'))}>{c}</button>
                </span>
              ))}
            </div>
            <div className="browser">
              {dir && crumbs.length > 0 && (
                <button className="dir" onClick={() => open(crumbs.slice(0, -1).join('/'))}>
                  ..
                </button>
              )}
              {dir?.dirs.map((d) => (
                <button key={d} className="dir" onClick={() => open(dir.path ? `${dir.path}/${d}` : d)}>
                  📁 {d}
                </button>
              ))}
              {dir?.files.map((f) => (
                <div key={f} className="file">
                  {f}
                </div>
              ))}
              {dir && !dir.dirs.length && !dir.files.length && <div className="muted">Empty folder</div>}
            </div>
            <label className="check-row" title="Can be changed later in the … menu">
              <input type="checkbox" checked={writable} onChange={(e) => setWritable(e.target.checked)} />
              Allow editing in the app (read-write): saves go directly into these files
            </label>
            <p className="muted small">
              {dir?.path ? `${dir.files.length} SysML file${dir.files.length === 1 ? '' : 's'} here; files in sub-folders are included too.` : 'Open the folder you want to link.'}
            </p>
          </>
        )}

        <label className="field">
          Name
          <input
            autoFocus
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              setNamed(true);
            }}
            onKeyDown={(e) => e.key === 'Enter' && submit()}
            placeholder="Project name"
          />
        </label>
        {name && !NAME.test(name) && <p className="err small">Letters, digits, space, _ . - (up to 64, starting with a letter or digit)</p>}
        {error && <p className="err small">{error}</p>}
        <div className="actions">
          <button onClick={onClose}>Cancel</button>
          <button className="primary" disabled={!canCreate || busy} onClick={submit}>
            {mode === 'link' ? 'Link folder' : 'Create'}
          </button>
        </div>
      </div>
    </div>
  );
}
