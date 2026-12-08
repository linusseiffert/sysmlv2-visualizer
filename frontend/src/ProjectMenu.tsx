import { useEffect, useRef, useState } from 'react';

interface Props {
  project: string | undefined;
  /** The current project is a linked folder (can be removed without touching the files). */
  linked: boolean;
  /** Linked project in read-only mode. */
  readOnly: boolean;
  hidden: string[];
  onHide: (project: string) => void;
  onShow: (project: string) => void;
  /** Delete the project (linked: only the link). */
  onRemove: (project: string) => void;
  onWritable: (project: string, writable: boolean) => void;
}

/** Project options: hide the current project from the list, show hidden ones again. */
export function ProjectMenu({ project, linked, readOnly, hidden, onHide, onShow, onRemove, onWritable }: Props) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !ref.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener('mousedown', close);
    window.addEventListener('keydown', close);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('keydown', close);
    };
  }, [open]);

  return (
    <div className="menu" ref={ref}>
      <button className="icon-btn" onClick={() => setOpen((o) => !o)} title="Project options" aria-label="Project options" aria-expanded={open}>
        <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
          <circle cx="2" cy="6" r="1.2" fill="currentColor" />
          <circle cx="6" cy="6" r="1.2" fill="currentColor" />
          <circle cx="10" cy="6" r="1.2" fill="currentColor" />
        </svg>
      </button>
      {open && (
        <div className="menu-pop" role="menu">
          <button
            role="menuitem"
            disabled={!project}
            onClick={() => {
              setOpen(false);
              if (project) onHide(project);
            }}
          >
            Hide project “{project ?? '—'}”
          </button>
          {linked && project && (
            <button
              role="menuitemcheckbox"
              aria-checked={!readOnly}
              onClick={() => {
                setOpen(false);
                onWritable(project, readOnly);
              }}
              title={readOnly ? 'Let the app save into the linked files' : 'Show the linked files read-only again'}
            >
              {readOnly ? '☐' : '☑'} Allow editing in the app (read-write)
            </button>
          )}
          {project && (
            <button
              role="menuitem"
              className="danger"
              onClick={() => {
                setOpen(false);
                onRemove(project);
              }}
              title={linked ? 'Removes the link only; the folder and its files are not touched' : 'Deletes the project and all its files'}
            >
              {linked ? `Remove linked project “${project}”…` : `Delete project “${project}”…`}
            </button>
          )}
          <div className="menu-head">Hidden projects</div>
          {hidden.length === 0 && <div className="menu-note">None</div>}
          {hidden.map((h) => (
            <button
              key={h}
              role="menuitem"
              onClick={() => {
                setOpen(false);
                onShow(h);
              }}
              title={`Show ${h} in the project list again`}
            >
              Show “{h}”
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
