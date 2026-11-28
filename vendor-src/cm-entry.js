// VeloFTP editör paketi: CodeMirror 6 + koyu tema + dil desteği.
// Derleme: npx esbuild cm-entry.js --bundle --format=iife --outfile=../renderer/vendor/cm.js
import { EditorState } from '@codemirror/state';
import { EditorView, keymap } from '@codemirror/view';
import { indentWithTab } from '@codemirror/commands';
import { openSearchPanel } from '@codemirror/search';
import { basicSetup } from 'codemirror';
import { syntaxHighlighting, HighlightStyle, indentUnit } from '@codemirror/language';
import { tags as t } from '@lezer/highlight';
import { javascript } from '@codemirror/lang-javascript';
import { json } from '@codemirror/lang-json';
import { html } from '@codemirror/lang-html';
import { css } from '@codemirror/lang-css';
import { markdown } from '@codemirror/lang-markdown';
import { python } from '@codemirror/lang-python';
import { linter, lintGutter } from '@codemirror/lint';

// JSON dosyalarında söz dizimi hatalarını işaretle
const jsonLint = linter((view) => {
  const text = view.state.doc.toString();
  if (!text.trim()) return [];
  try { JSON.parse(text); return []; } catch (e) {
    const m = /position (\d+)/.exec(e.message);
    const pos = m ? Math.min(Number(m[1]), text.length) : 0;
    return [{ from: pos, to: Math.min(pos + 1, text.length), severity: 'error', message: e.message }];
  }
});

const theme = EditorView.theme({
  '&': { color: '#e6e8ee', backgroundColor: '#14151a', height: '100%', fontSize: '13px' },
  '.cm-scroller': { fontFamily: 'Consolas, Menlo, monospace', lineHeight: '1.5' },
  '.cm-content': { caretColor: '#6d7cff' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: '#6d7cff' },
  '&.cm-focused .cm-selectionBackground, .cm-selectionBackground': { backgroundColor: '#2f3a5c' },
  '.cm-gutters': { backgroundColor: '#1c1e25', color: '#5d6370', border: 'none' },
  '.cm-activeLine': { backgroundColor: '#1d2029' },
  '.cm-activeLineGutter': { backgroundColor: '#232630', color: '#8b91a1' },
  '.cm-matchingBracket': { backgroundColor: '#2f3a5c', color: '#fff !important' },
  '.cm-searchMatch': { backgroundColor: 'rgba(255,184,107,0.25)', outline: '1px solid #ffb86b' },
  '.cm-searchMatch-selected': { backgroundColor: 'rgba(109,124,255,0.45)' },
  '.cm-panels': { backgroundColor: '#1c1e25', color: '#e6e8ee', borderColor: '#2f3340' },
  '.cm-panels.cm-panels-top': { borderBottom: '1px solid #2f3340' },
  '.cm-panel input, .cm-panel button': { font: 'inherit', color: '#e6e8ee', background: '#2b2f3a', border: '1px solid #2f3340', borderRadius: '5px', padding: '3px 7px' },
  '.cm-panel button': { cursor: 'pointer' },
  '.cm-panel label': { color: '#8b91a1' },
  '.cm-tooltip': { backgroundColor: '#232630', border: '1px solid #2f3340', color: '#e6e8ee' },
}, { dark: true });

const highlight = HighlightStyle.define([
  { tag: t.keyword, color: '#c792ea' },
  { tag: [t.string, t.special(t.string)], color: '#c3e88d' },
  { tag: [t.comment, t.lineComment, t.blockComment], color: '#6b7280', fontStyle: 'italic' },
  { tag: [t.number, t.bool, t.null], color: '#f78c6c' },
  { tag: [t.function(t.variableName), t.function(t.propertyName)], color: '#82aaff' },
  { tag: [t.typeName, t.className], color: '#ffcb6b' },
  { tag: [t.propertyName, t.attributeName], color: '#89ddff' },
  { tag: [t.tagName], color: '#f07178' },
  { tag: [t.operator, t.punctuation], color: '#89ddff' },
  { tag: [t.heading], color: '#82aaff', fontWeight: 'bold' },
  { tag: [t.link, t.url], color: '#6d7cff', textDecoration: 'underline' },
]);

const LANGS = {
  js: () => javascript(), mjs: () => javascript(), cjs: () => javascript(),
  jsx: () => javascript({ jsx: true }),
  ts: () => javascript({ typescript: true }),
  tsx: () => javascript({ typescript: true, jsx: true }),
  json: () => json(),
  html: () => html(), htm: () => html(),
  css: () => css(),
  md: () => markdown(), markdown: () => markdown(),
  py: () => python(),
};

function langFor(name) {
  const ext = (name.split('.').pop() || '').toLowerCase();
  const f = LANGS[ext];
  return { label: ext || 'düz metin', extension: f ? f() : [] };
}

/* hooks: { onChange, onCursor(state), onSave, onClose, onNext } */
function createState(doc, filename, hooks) {
  const lang = langFor(filename);
  const isJson = (filename.split('.').pop() || '').toLowerCase() === 'json';
  return EditorState.create({
    doc,
    extensions: [
      basicSetup,
      theme,
      syntaxHighlighting(highlight),
      indentUnit.of('  '),
      lang.extension,
      ...(isJson ? [jsonLint, lintGutter()] : []),
      keymap.of([
        indentWithTab,
        { key: 'Mod-s', run: () => { hooks.onSave(); return true; } },
        { key: 'Mod-w', run: () => { hooks.onClose(); return true; } },
        { key: 'Mod-Tab', run: () => { hooks.onNext(); return true; } },
        { key: 'Mod-h', run: openSearchPanel },
      ]),
      EditorView.updateListener.of((u) => {
        if (u.docChanged) hooks.onChange();
        if (u.docChanged || u.selectionSet) hooks.onCursor(u.state);
      }),
    ],
  });
}

window.CM = {
  EditorView,
  createState,
  langLabel: (name) => langFor(name).label,
};
