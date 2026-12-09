import { useEffect, useRef, useState } from 'react';
import type { Diagnostic, ModelInfo } from '@sysmlviz/render';
import { api, HttpError, textHash } from './api.ts';
import { monaco, registerSysml, setCompletionNames } from './sysmlLanguage.ts';

export interface RevealRequest {
  file: string;
  offset: number;
  length: number;
  seq: number;
}

interface Props {
  project: string;
  files: string[];
  /** Linked folder: the editor only shows the files. */
  readOnly: boolean;
  linkedTo?: string;
  /** Increments when files were changed outside the app: open files are re-read. */
  externalSeq: number;
  diagnostics: Diagnostic[];
  /** Model version: autocomplete names are refreshed when it changes. */
  modelVersion: number;
  theme: 'light' | 'dark';
  reveal: RevealRequest | null;
  onSaved: (mi: ModelInfo) => void;
  onCursor: (file: string, offset: number) => void;
  onError: (msg: string) => void;
}

const SAVE_DELAY = 600;

/** Tab key of a read-only standard library file. */
const LIB = 'lib:';
const libUri = (path: string) => monaco.Uri.from({ scheme: 'sysmllib', path: '/' + path });

export function EditorPanel({ project, files, readOnly, linkedTo, externalSeq, diagnostics, modelVersion, theme, reveal, onSaved, onCursor, onError }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const editor = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  const models = useRef(new Map<string, monaco.editor.ITextModel>());
  const [file, setFile] = useState<string | null>(null);
  const [saving, setSaving] = useState<'idle' | 'pending' | 'saving'>('idle');
  const timer = useRef<number | undefined>(undefined);
  const suppress = useRef(false);
  const cb = useRef({ onSaved, onCursor, onError });
  cb.current = { onSaved, onCursor, onError };
  /** Per file: hash of the text on disk that the editor content is based on. */
  const base = useRef(new Map<string, string>());
  const fileRef = useRef<string | null>(null);
  fileRef.current = file;
  const projectRef = useRef(project);
  projectRef.current = project;
  /** Standard library files opened by "go to definition" (read-only tabs). */
  const [libFiles, setLibFiles] = useState<string[]>([]);
  const libLoaded = useRef(false);

  useEffect(() => {
    registerSysml();
    const ed = monaco.editor.create(host.current!, {
      language: 'sysml',
      automaticLayout: true,
      minimap: { enabled: false },
      fontSize: 13,
      tabSize: 4,
      insertSpaces: true,
      scrollBeyondLastLine: false,
      renderWhitespace: 'none',
      wordBasedSuggestions: 'currentDocument',
      fixedOverflowWidgets: true,
    });
    editor.current = ed;
    ed.onDidChangeCursorPosition((e) => {
      const m = ed.getModel();
      const f = fileRef.current;
      if (m && f && !f.startsWith(LIB) && e.reason !== monaco.editor.CursorChangeReason.ContentFlush) cb.current.onCursor(f, m.getOffsetAt(e.position));
    });

    // go to definition (Ctrl+click, F12) and hover info, resolved by the server on the saved model
    const projectFileOf = (m: monaco.editor.ITextModel) => {
      for (const [k, v] of models.current) if (v === m && !k.startsWith(LIB)) return k;
      return null;
    };
    const lookup = async (m: monaco.editor.ITextModel, pos: monaco.Position) => {
      const f = projectFileOf(m);
      const w = m.getWordAtPosition(pos);
      if (!f || !w) return null;
      return api.definition(projectRef.current, f, m.getOffsetAt(pos)).catch(() => null);
    };
    const defs = monaco.languages.registerDefinitionProvider('sysml', {
      async provideDefinition(m, pos) {
        const t = await lookup(m, pos);
        if (!t?.where || !t.file || t.offset === undefined) return null;
        // through the ref: the providers are registered once, the functions change with the project
        const target = await getModelRef.current(t.where === 'library' ? LIB + t.file : t.file);
        const s = target.getPositionAt(t.offset), e = target.getPositionAt(t.offset + (t.length ?? 0));
        return { uri: target.uri, range: new monaco.Range(s.lineNumber, s.column, e.lineNumber, e.column) };
      },
    });
    const hovers = monaco.languages.registerHoverProvider('sysml', {
      async provideHover(m, pos) {
        const t = await lookup(m, pos);
        if (!t?.qualifiedName) return null;
        const head = `*${t.keyword ?? ''}* **${t.qualifiedName}**${t.type ? ` : ${t.type}` : ''}`;
        const where = t.where === 'library' ? `\n\n_Standard library: ${t.file}_` : '';
        return { contents: [{ value: head }, ...(t.doc ? [{ value: t.doc }] : []), ...(where ? [{ value: where.trim() }] : [])] };
      },
    });
    // a definition in another file: switch to its tab
    const opener = monaco.editor.registerEditorOpener({
      openCodeEditor(_source, resource, selection) {
        let key: string | null = null;
        for (const [k, v] of models.current) if (v.uri.toString() === resource.toString()) key = k;
        if (!key) return false;
        const m = models.current.get(key)!;
        if (key.startsWith(LIB)) setLibFiles((l) => (l.includes(key!.slice(LIB.length)) ? l : [...l, key!.slice(LIB.length)]));
        setFile(key);
        ed.setModel(m);
        if (selection && 'startLineNumber' in selection) {
          ed.setSelection(selection);
          ed.revealRangeInCenter(selection);
        } else if (selection) {
          ed.setPosition(selection);
          ed.revealPositionInCenter(selection);
        }
        ed.focus();
        return true;
      },
    });
    return () => {
      defs.dispose();
      hovers.dispose();
      opener.dispose();
      ed.dispose();
      models.current.forEach((m) => m.dispose());
      models.current.clear();
    };
  }, []);

  useEffect(() => monaco.editor.setTheme(theme === 'dark' ? 'vs-dark' : 'vs'), [theme]);
  const libOpen = !!file?.startsWith(LIB);
  useEffect(
    () =>
      editor.current?.updateOptions({
        readOnly: readOnly || libOpen,
        readOnlyMessage: { value: libOpen ? 'Standard library: read-only.' : 'Linked folder: edit this file in your IDE; the app updates when you save.' },
      }),
    [readOnly, libOpen],
  );

  // autocomplete names: the project's after every parse, the library's once
  useEffect(() => {
    let cancelled = false;
    api.names(project, !libLoaded.current).then((n) => {
      if (cancelled) return;
      setCompletionNames(n.project, n.library.length ? n.library : null);
      if (n.library.length) libLoaded.current = true;
    }).catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [project, modelVersion]);

  // files changed outside the app: re-read the open ones (unless they have unsaved edits here),
  // drop deleted ones
  useEffect(() => {
    if (!externalSeq) return;
    const ed = editor.current;
    for (const [f, m] of [...models.current]) {
      if (!files.includes(f)) {
        if (ed?.getModel() === m) ed.setModel(null);
        m.dispose();
        models.current.delete(f);
        continue;
      }
      // pending local edits are saved next and then meet the conflict check
      if (timer.current && fileRef.current === f) continue;
      reload(f, m).catch(() => {});
    }
    if (fileRef.current && !fileRef.current.startsWith(LIB) && !files.includes(fileRef.current)) setFile(files[0] ?? null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [externalSeq]);

  // project switch: drop models
  useEffect(() => {
    models.current.forEach((m) => m.dispose());
    models.current.clear();
    base.current.clear();
    loading.current.clear();
    setLibFiles([]);
    setFile(null);
  }, [project]);

  // no file open, or one of the previous project (its file list arrives after the switch)
  useEffect(() => {
    if (files.length && (!file || (!file.startsWith(LIB) && !files.includes(file)))) setFile(files[0]);
  }, [files, file]);

  /** Replaces a model's text with the file on disk, keeping the view if it is open. */
  const reload = async (f: string, m: monaco.editor.ITextModel) => {
    const text = await api.readFile(project, f);
    base.current.set(f, textHash(text));
    if (m.isDisposed() || m.getValue() === text) return;
    const ed = editor.current;
    const view = ed?.getModel() === m ? ed.saveViewState() : null;
    suppress.current = true;
    m.setValue(text);
    suppress.current = false;
    if (view) ed!.restoreViewState(view);
  };

  const save = async (f: string, m: monaco.editor.ITextModel) => {
    setSaving('saving');
    const text = m.getValue();
    try {
      const mi = await api.writeFile(project, f, text, base.current.get(f));
      base.current.set(f, textHash(text));
      cb.current.onSaved(mi);
    } catch (e) {
      if (e instanceof HttpError && e.status === 409) {
        // changed on disk meanwhile (IDE): the disk version wins, the last edit here is dropped
        window.clearTimeout(timer.current);
        timer.current = undefined;
        await reload(f, m).catch(() => {});
        cb.current.onError(`${f} was changed outside the app at the same time; your last edit here was not saved and the file was reloaded.`);
      } else cb.current.onError(`Save failed: ${(e as Error).message}`);
    } finally {
      setSaving(timer.current ? 'pending' : 'idle');
    }
  };

  /** A standard library file as read-only model (opened by go to definition). */
  const getLibModel = async (path: string) => {
    const key = LIB + path;
    let m = models.current.get(key);
    if (m) return m;
    const text = await api.libraryFile(path);
    m = models.current.get(key) ?? monaco.editor.createModel(text, 'sysml', libUri(path));
    models.current.set(key, m);
    return m;
  };

  /** Loads in progress: parallel requests for one file (tab switch + reveal) share one load. */
  const loading = useRef(new Map<string, Promise<monaco.editor.ITextModel>>());

  const getModel = (f: string): Promise<monaco.editor.ITextModel> => {
    if (f.startsWith(LIB)) return getLibModel(f.slice(LIB.length));
    const m = models.current.get(f);
    if (m) return Promise.resolve(m);
    let p = loading.current.get(f);
    if (!p) {
      p = loadModel(f).finally(() => loading.current.delete(f));
      loading.current.set(f, p);
    }
    return p;
  };

  const loadModel = async (f: string) => {
    const text = await api.readFile(project, f);
    const existing = models.current.get(f);
    if (existing) return existing;
    base.current.set(f, textHash(text));
    const m = monaco.editor.createModel(text, 'sysml', monaco.Uri.parse(`inmemory://${encodeURIComponent(project)}/${f}`));
    m.onDidChangeContent(() => {
      if (suppress.current) return;
      setSaving('pending');
      window.clearTimeout(timer.current);
      const mm = m!;
      timer.current = window.setTimeout(() => {
        timer.current = undefined;
        save(f, mm);
      }, SAVE_DELAY);
    });
    models.current.set(f, m);
    applyMarkers(f, m);
    return m;
  };

  const getModelRef = useRef(getModel);
  getModelRef.current = getModel;

  // open selected file
  useEffect(() => {
    if (!file || !editor.current) return;
    let cancelled = false;
    getModel(file)
      .then((m) => {
        if (!cancelled && editor.current!.getModel() !== m) editor.current!.setModel(m);
      })
      .catch((e) => cb.current.onError((e as Error).message));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file, project]);

  // diagnostics → markers (also for files loaded later: the effect may run before they exist)
  const diagRef = useRef(diagnostics);
  diagRef.current = diagnostics;
  const applyMarkers = (f: string, m: monaco.editor.ITextModel) => {
      const markers = diagRef.current
        .filter((d) => d.file === f)
        .map((d) => {
          const s = m.getPositionAt(d.offset);
          const e = m.getPositionAt(d.offset + Math.max(1, d.length));
          return {
            severity: d.severity === 'error' ? monaco.MarkerSeverity.Error : d.severity === 'warning' ? monaco.MarkerSeverity.Warning : monaco.MarkerSeverity.Info,
            message: d.message,
            startLineNumber: s.lineNumber,
            startColumn: s.column,
            endLineNumber: e.lineNumber,
            endColumn: e.column,
          };
        });
      monaco.editor.setModelMarkers(m, 'sysml', markers);
  };
  useEffect(() => {
    for (const [f, m] of models.current) if (!f.startsWith(LIB)) applyMarkers(f, m);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [diagnostics, file]);

  // diagram → text
  useEffect(() => {
    if (!reveal) return;
    setFile(reveal.file);
    getModel(reveal.file).then((m) => {
      const ed = editor.current!;
      if (ed.getModel() !== m) ed.setModel(m);
      const s = m.getPositionAt(reveal.offset);
      const e = m.getPositionAt(reveal.offset + reveal.length);
      suppress.current = true;
      ed.setSelection(new monaco.Selection(s.lineNumber, s.column, e.lineNumber, e.column));
      ed.revealRangeInCenterIfOutsideViewport(new monaco.Range(s.lineNumber, s.column, e.lineNumber, e.column));
      suppress.current = false;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reveal?.seq]);

  const newFile = async () => {
    const name = window.prompt('New file name (e.g. Subsystem.sysml):');
    if (!name) return;
    const f = name.endsWith('.sysml') || name.endsWith('.kerml') ? name : `${name}.sysml`;
    try {
      const mi = await api.writeFile(project, f, `package ${f.replace(/\.(sysml|kerml)$/, '').replace(/[^A-Za-z0-9_]/g, '_')} {\n}\n`);
      onSaved(mi);
      setFile(f);
    } catch (e) {
      onError((e as Error).message);
    }
  };

  const fileDiags = (f: string) => diagnostics.filter((d) => d.file === f);
  const counts = (f: string) => {
    const d = fileDiags(f);
    const err = d.filter((x) => x.severity === 'error').length;
    const warn = d.filter((x) => x.severity === 'warning').length;
    return err ? <span className="badge err">{err}</span> : warn ? <span className="badge warn">{warn}</span> : null;
  };

  return (
    <div className="editor-panel">
      <div className="tabs">
        {files.map((f) => (
          <button key={f} className={`tab${f === file ? ' active' : ''}`} onClick={() => setFile(f)} title={f}>
            {f}
            {counts(f)}
          </button>
        ))}
        {!readOnly && <button className="tab add" onClick={newFile} title="New file">+</button>}
        {libFiles.map((l) => (
          <span key={l} className={`tab lib${file === LIB + l ? ' active' : ''}`} title={`Standard library (read-only): ${l}`}>
            <button className="lib-name" onClick={() => setFile(LIB + l)}>{l.split('/').pop()}</button>
            <button
              className="close"
              aria-label={`Close ${l}`}
              onClick={() => {
                setLibFiles((x) => x.filter((y) => y !== l));
                models.current.get(LIB + l)?.dispose();
                models.current.delete(LIB + l);
                if (file === LIB + l) setFile(files[0] ?? null);
              }}
            >
              ×
            </button>
          </span>
        ))}
        <span className="save-state" title={linkedTo}>
          {libOpen ? 'Read-only · standard library' : readOnly ? 'Read-only · linked folder' : linkedTo && saving === 'idle' ? 'Saved to linked folder' : saving === 'saving' ? 'Saving…' : saving === 'pending' ? 'Editing…' : 'Saved'}
        </span>
      </div>
      <div className="editor-host" ref={host} />
      {diagnostics.length > 0 && (
        <div className="problems">
          {diagnostics.slice(0, 200).map((d, i) => (
            <div
              key={i}
              className={`problem ${d.severity}`}
              onClick={() => {
                setFile(d.file);
                getModel(d.file).then((m) => {
                  const ed = editor.current!;
                  if (ed.getModel() !== m) ed.setModel(m);
                  const p = m.getPositionAt(d.offset);
                  ed.setPosition(p);
                  ed.revealPositionInCenter(p);
                  ed.focus();
                });
              }}
            >
              <span className="sev">{d.severity === 'error' ? '●' : '▲'}</span>
              <span className="loc">{d.file}:{d.line}</span>
              {d.message}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
