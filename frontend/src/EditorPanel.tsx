import { useEffect, useRef, useState } from 'react';
import type { Diagnostic, ModelInfo } from '@sysmlviz/render';
import { api, HttpError, textHash } from './api.ts';
import { monaco, registerSysml } from './sysmlLanguage.ts';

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
  theme: 'light' | 'dark';
  reveal: RevealRequest | null;
  onSaved: (mi: ModelInfo) => void;
  onCursor: (file: string, offset: number) => void;
  onError: (msg: string) => void;
}

const SAVE_DELAY = 600;

export function EditorPanel({ project, files, readOnly, linkedTo, externalSeq, diagnostics, theme, reveal, onSaved, onCursor, onError }: Props) {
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
      if (m && f && e.reason !== monaco.editor.CursorChangeReason.ContentFlush) cb.current.onCursor(f, m.getOffsetAt(e.position));
    });
    return () => {
      ed.dispose();
      models.current.forEach((m) => m.dispose());
      models.current.clear();
    };
  }, []);

  useEffect(() => monaco.editor.setTheme(theme === 'dark' ? 'vs-dark' : 'vs'), [theme]);
  useEffect(() => editor.current?.updateOptions({ readOnly, readOnlyMessage: { value: 'Linked folder: edit this file in your IDE; the app updates when you save.' } }), [readOnly]);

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
    if (fileRef.current && !files.includes(fileRef.current)) setFile(files[0] ?? null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [externalSeq]);

  // project switch: drop models
  useEffect(() => {
    models.current.forEach((m) => m.dispose());
    models.current.clear();
    base.current.clear();
    setFile(null);
  }, [project]);

  useEffect(() => {
    if (!file && files.length) setFile(files[0]);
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

  const getModel = async (f: string) => {
    let m = models.current.get(f);
    if (m) return m;
    const text = await api.readFile(project, f);
    base.current.set(f, textHash(text));
    m = monaco.editor.createModel(text, 'sysml', monaco.Uri.parse(`inmemory://${encodeURIComponent(project)}/${f}`));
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
    return m;
  };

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

  // diagnostics → markers
  useEffect(() => {
    for (const [f, m] of models.current) {
      const markers = diagnostics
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
    }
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
        <span className="save-state" title={linkedTo}>
          {readOnly ? 'Read-only · linked folder' : linkedTo && saving === 'idle' ? 'Saved to linked folder' : saving === 'saving' ? 'Saving…' : saving === 'pending' ? 'Editing…' : 'Saved'}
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
