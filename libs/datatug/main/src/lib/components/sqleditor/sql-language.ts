import {
  HighlightStyle,
  LanguageDescription,
  LanguageSupport,
  syntaxHighlighting,
} from '@codemirror/language';
import { SQLDialect, StandardSQL } from '@codemirror/lang-sql';
import { EditorState, Prec, type Extension } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { tags } from '@lezer/highlight';

/** A neutral SQL grammar is used directly, without enabling SQL completions. */
export const SQL_LANGUAGE_DESCRIPTIONS = [
  LanguageDescription.of({
    name: 'SQL',
    alias: ['sql'],
    support: new LanguageSupport(StandardSQL.language),
  }),
];

/**
 * The same grammar, plus `#` line comments, for saved TugQL sources whose body
 * is YAML (`# note`). Comments keep the standard SQL comment tag, so they get
 * the same `sql-token-comment` colour as `-- note` in both themes.
 */
export const SQL_HASH_COMMENT_LANGUAGE_DESCRIPTIONS = [
  LanguageDescription.of({
    name: 'SQL',
    alias: ['sql'],
    support: new LanguageSupport(
      SQLDialect.define({ ...StandardSQL.spec, hashComments: true }).language,
    ),
  }),
];

const sqlHighlightStyle = HighlightStyle.define([
  { tag: tags.keyword, class: 'sql-token-keyword' },
  { tag: tags.string, class: 'sql-token-string' },
  { tag: tags.number, class: 'sql-token-number' },
  { tag: tags.comment, class: 'sql-token-comment' },
  { tag: tags.name, class: 'sql-token-identifier' },
  { tag: tags.operator, class: 'sql-token-operator' },
  { tag: tags.punctuation, class: 'sql-token-punctuation' },
]);

const sqlEditorTheme = EditorView.theme({
  '&': {
    minHeight: '8rem',
    color: 'var(--sql-foreground, #1f2937)',
    backgroundColor: 'var(--sql-surface, #ffffff)',
    fontSize: '0.92rem',
    lineHeight: '1.55',
  },
  '.cm-scroller': {
    minHeight: 'inherit',
    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
  },
  // Horizontal padding lives on each line so the active-line highlight spans
  // the editor from border to border.
  '.cm-content': {
    minHeight: 'inherit',
    padding: '0.75rem 0',
    caretColor: 'var(--ion-color-primary, #1d4ed8)',
  },
  '.cm-line': { padding: '0 0.75rem' },
  '.cm-gutters': {
    color: 'var(--sql-gutter-foreground, #374151)',
    backgroundColor: 'var(--sql-gutter-surface, #f3f4f6)',
    borderRight: '1px solid currentColor',
  },
  // The current line is marked only while the editor has focus.
  '.cm-activeLine, .cm-activeLineGutter': {
    backgroundColor: 'transparent',
  },
  '&.cm-focused .cm-activeLine, &.cm-focused .cm-activeLineGutter': {
    backgroundColor: 'var(--sql-active-line, #f5f7fb)',
  },
  '.cm-selectionBackground': {
    backgroundColor: 'var(--sql-selection, #dbeafe)',
  },
  // iOS retains its native main selection and handles; desktop drawn selections
  // override the background transparently through CodeMirror's higher precedence.
  '.cm-content[data-sql-native-selection="true"] ::selection, .cm-content[data-sql-native-selection="true"]::selection':
    {
      backgroundColor:
        'var(--sql-native-selection, var(--sql-selection, #dbeafe))',
      color:
        'var(--sql-native-selection-foreground, var(--sql-foreground, #1f2937))',
    },
  '.sql-token-keyword': {
    color: 'var(--sql-keyword, #174f91)',
    fontWeight: '700',
  },
  '.sql-token-string': { color: 'var(--sql-string, #17623a)' },
  '.sql-token-number': { color: 'var(--sql-number, #854d0e)' },
  '.sql-token-comment': {
    color: 'var(--sql-comment, #57534e)',
    fontStyle: 'italic',
  },
  '.sql-token-identifier': { color: 'var(--sql-foreground, #1f2937)' },
  '.sql-token-operator, .sql-token-punctuation': {
    color: 'var(--sql-foreground, #1f2937)',
  },
  '&.cm-focused': {
    outline: '2px solid var(--ion-color-primary, #1d4ed8)',
    outlineOffset: '-2px',
  },
  '@media (forced-colors: active)': {
    '&': { color: 'CanvasText', backgroundColor: 'Canvas' },
    '.cm-scroller, .cm-content': {
      color: 'CanvasText',
      backgroundColor: 'Canvas',
      caretColor: 'CanvasText',
    },
    '.cm-gutters, .cm-gutterElement, .cm-activeLine, .cm-activeLineGutter': {
      color: 'CanvasText',
      backgroundColor: 'Canvas',
    },
    '.cm-gutters': { borderRightColor: 'CanvasText' },
    '.sql-token-keyword': {
      color: 'CanvasText',
      textDecoration: 'underline',
    },
    '.sql-token-string': {
      color: 'CanvasText',
      textDecoration: 'underline dotted',
    },
    '.sql-token-number': { color: 'CanvasText', fontWeight: '700' },
    '.sql-token-comment': { color: 'CanvasText', fontStyle: 'italic' },
    '.sql-token-identifier, .sql-token-operator, .sql-token-punctuation': {
      color: 'CanvasText',
    },
    '&.cm-focused': { outlineColor: 'Highlight' },
  },
});

const sqlSelectionTheme = EditorView.baseTheme({
  '.sql-editor-view &light .cm-selectionBackground': {
    backgroundColor: 'var(--sql-selection, #dbeafe)',
    outline: 'var(--sql-selection-outline, none)',
    outlineOffset: '-2px',
  },
  '.sql-editor-view &dark .cm-selectionBackground': {
    backgroundColor: 'var(--sql-selection, #dbeafe)',
    outline: 'var(--sql-selection-outline, none)',
    outlineOffset: '-2px',
  },
  '.sql-editor-view &light.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground':
    {
      backgroundColor: 'var(--sql-selection, #dbeafe)',
      outline: 'var(--sql-selection-outline, none)',
      outlineOffset: '-2px',
    },
  '.sql-editor-view &dark.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground':
    {
      backgroundColor: 'var(--sql-selection, #dbeafe)',
      outline: 'var(--sql-selection-outline, none)',
      outlineOffset: '-2px',
    },
});

export const createSqlEditorExtensions = (
  label: string,
  autoCloseBrackets = true,
): Extension[] => [
  Prec.highest(
    EditorState.languageData.of(() => [
      {
        closeBrackets: {
          brackets: autoCloseBrackets ? ['(', '[', '{', "'", '"'] : [],
        },
      },
    ]),
  ),
  syntaxHighlighting(sqlHighlightStyle),
  EditorView.contentAttributes.of((view) => {
    const browser = view.dom.ownerDocument.defaultView?.navigator;
    // Match the pinned CodeMirror iOS native-main-selection boundary. Desktop
    // and Android keep their drawn layer and its existing contrast treatment.
    const nativeSelection =
      !!browser &&
      /Apple Computer/.test(browser.vendor) &&
      (/Mobile\/\w+/.test(browser.userAgent) || browser.maxTouchPoints > 2);
    return {
      'aria-label': label,
      'aria-multiline': 'true',
      'data-sql-native-selection': nativeSelection ? 'true' : 'false',
    };
  }),
  sqlEditorTheme,
  sqlSelectionTheme,
];
