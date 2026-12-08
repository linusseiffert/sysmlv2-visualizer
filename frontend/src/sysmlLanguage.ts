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
    provideCompletionItems(model, position) {
      const word = model.getWordUntilPosition(position);
      const range = new monaco.Range(position.lineNumber, word.startColumn, position.lineNumber, word.endColumn);
      return {
        suggestions: KEYWORDS.map((k) => ({ label: k, kind: monaco.languages.CompletionItemKind.Keyword, insertText: k, range })),
      };
    },
  });
}

export { monaco };
