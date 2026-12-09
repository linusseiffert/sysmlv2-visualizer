import * as monaco from './monaco.ts';
import editorWorker from 'monaco-editor/esm/vs/editor/editor.worker.js?worker';

(self as any).MonacoEnvironment = { getWorker: () => new editorWorker() };

const KEYWORDS = [
  'about', 'abstract', 'accept', 'action', 'actor', 'after', 'alias', 'all', 'allocate', 'allocation', 'analysis', 'and',
  'as', 'assert', 'assign', 'assume', 'at', 'attribute', 'bind', 'binding', 'by', 'calc', 'case', 'comment', 'concern',
  'connect', 'connection', 'constant', 'constraint', 'crosses', 'decide', 'def', 'default', 'defined', 'dependency',
  'derived', 'do', 'doc', 'else', 'end', 'entry', 'enum', 'event', 'exhibit', 'exit', 'expose', 'false', 'filter',
  'first', 'flow', 'for', 'fork', 'frame', 'from', 'hastype', 'if', 'implies', 'import', 'in', 'include', 'individual',
  'inout', 'interface', 'istype', 'item', 'join', 'language', 'library', 'locale', 'loop', 'merge', 'message', 'meta',
  'metadata', 'nonunique', 'not', 'null', 'objective', 'occurrence', 'of', 'or', 'ordered', 'out', 'package', 'parallel',
  'part', 'perform', 'port', 'private', 'protected', 'public', 'redefines', 'ref', 'references', 'render', 'rendering',
  'rep', 'require', 'requirement', 'return', 'satisfy', 'send', 'snapshot', 'specializes', 'stakeholder', 'standard',
  'state', 'subject', 'subsets', 'succession', 'terminate', 'then', 'timeslice', 'to', 'transition', 'true', 'until',
  'use', 'variant', 'variation', 'verification', 'verify', 'via', 'view', 'viewpoint', 'when', 'while', 'xor',
];

let registered = false;

export function registerSysml(): void {
  if (registered) return;
  registered = true;
  monaco.languages.register({ id: 'sysml', extensions: ['.sysml', '.kerml'] });
  monaco.languages.setLanguageConfiguration('sysml', {
    comments: { lineComment: '//', blockComment: ['/*', '*/'] },
    brackets: [['{', '}'], ['[', ']'], ['(', ')']],
    autoClosingPairs: [
      { open: '{', close: '}' }, { open: '[', close: ']' }, { open: '(', close: ')' },
      { open: "'", close: "'", notIn: ['string', 'comment'] }, { open: '"', close: '"', notIn: ['string'] },
      { open: '/*', close: ' */', notIn: ['string'] },
    ],
    surroundingPairs: [{ open: '{', close: '}' }, { open: '[', close: ']' }, { open: '(', close: ')' }],
    indentationRules: { increaseIndentPattern: /\{[^}]*$/, decreaseIndentPattern: /^\s*\}/ },
  });
  monaco.languages.setMonarchTokensProvider('sysml', {
    keywords: KEYWORDS,
    tokenizer: {
      root: [
        [/\/\*/, 'comment', '@comment'],
        [/\/\/.*$/, 'comment'],
        [/#[A-Za-z_]\w*/, 'annotation'],
        [/'([^'\\]|\\.)*'/, 'identifier.quoted'],
        [/"([^"\\]|\\.)*"/, 'string'],
        [/[A-Za-z_]\w*/, { cases: { '@keywords': 'keyword', '[A-Z]\\w*': 'type.identifier', '@default': 'identifier' } }],
        [/\d+(\.\d+)?([eE][-+]?\d+)?/, 'number'],
        [/:>>|:>|::>|::|~|\*\*|=>|->|\.\.|[:;,.=<>]/, 'delimiter'],
        [/[{}()[\]]/, '@brackets'],
      ],
      comment: [
        [/[^*/]+/, 'comment'],
        [/\*\//, 'comment', '@pop'],
        [/[*/]/, 'comment'],
      ],
    },
  } as monaco.languages.IMonarchLanguage);
  monaco.languages.registerCompletionItemProvider('sysml', {
    triggerCharacters: [':'],
    provideCompletionItems(model, position) {
      const word = model.getWordUntilPosition(position);
      const range = new monaco.Range(position.lineNumber, word.startColumn, position.lineNumber, word.endColumn);
      const before = model.getLineContent(position.lineNumber).slice(0, word.startColumn - 1);
      // after "A::B::" only members of A::B
      const q = /((?:(?:[A-Za-z_]\w*|'[^']*')::)+)$/.exec(before);
      const all = [...names.project, ...names.library];
      if (q) {
        const qual = q[1].slice(0, -2).replace(/'/g, '');
        const members = all.filter((n) => n.parent && (n.parent === qual || n.parent.endsWith('::' + qual)));
        return { suggestions: dedupe(members).map((n) => item(n, range)) };
      }
      if (before.endsWith(':') && !before.endsWith('::')) return { suggestions: [] };
      return {
        suggestions: [
          ...KEYWORDS.map((k) => ({ label: k, kind: monaco.languages.CompletionItemKind.Keyword, insertText: k, range, sortText: '2' + k })),
          ...dedupe(names.project).map((n) => item(n, range, '0')),
          ...dedupe(names.library).map((n) => item(n, range, '1')),
        ],
      };
    },
  });
}

// ------------------------------------------------------------------ names for autocomplete

export interface CompletionName {
  name: string;
  parent?: string;
  keyword: string;
  kind: string;
}

const names: { project: CompletionName[]; library: CompletionName[] } = { project: [], library: [] };

/** Names offered by autocomplete: the project's (refreshed after each parse) and the library's (once). */
export function setCompletionNames(project: CompletionName[] | null, library: CompletionName[] | null): void {
  if (project) names.project = project;
  if (library) names.library = library;
}

const dedupe = (list: CompletionName[]) => {
  const seen = new Set<string>();
  return list.filter((n) => {
    const k = `${n.name}|${n.parent ?? ''}`;
    return !seen.has(k) && !!seen.add(k);
  });
};

function item(n: CompletionName, range: monaco.IRange, sort = '0'): monaco.languages.CompletionItem {
  const K = monaco.languages.CompletionItemKind;
  const kind = n.keyword.endsWith(' def') || n.keyword === 'data type' ? K.Class
    : n.kind === 'package' ? K.Module
    : n.kind === 'port' ? K.Interface
    : n.kind === 'action' || n.kind === 'state' ? K.Function
    : n.kind === 'attribute' ? K.Field
    : K.Variable;
  // names that are not plain identifiers must be quoted
  const insertText = /^[A-Za-z_]\w*$/.test(n.name) ? n.name : `'${n.name}'`;
  return { label: { label: n.name, description: n.parent ? `${n.keyword} · ${n.parent}` : n.keyword }, kind, insertText, range, sortText: sort + n.name };
}

export { monaco };
