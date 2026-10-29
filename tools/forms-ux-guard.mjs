/**
 * forms-ux-guard.mjs — shared engine for the forms-UX template guards
 * (tools/check-submit-in-toolbar-needs-solid-fill.mjs,
 * tools/check-no-submit-in-page-footer.mjs,
 * tools/check-submit-colour-semantics.mjs, tools/check-nested-card.mjs).
 *
 * Rules come from the Sneat web UI bible (sneat-co/sneat-specs
 * standards/frontend-ux: forms.md § Submit, buttons.md § Fill and § Colour,
 * modals.md, README.md hard rule 1). Founder, 2026-10-29: the "Create
 * project" submit sat in the page footer and was missed.
 *
 * Like tools/check-card-headers.mjs it parses every `*.html` under libs/ and
 * apps/, plus the inline `template:` literals of non-spec `*.ts` files, with
 * Angular's own template parser, so control-flow blocks and ng-template are
 * real nodes. Each rule is a visitor over elements with their ancestor chain.
 *
 * Allowlist (one per rule, `tools/<rule>-allowlist.txt`): lines
 * `<repo-relative path>: <N> # <reason>`. N is the number of violations in
 * that file and the reason is required. The list may only shrink: more
 * violations than listed fails (NEW), fewer fails too (STALE: lower or delete
 * the entry), and `--base-allowlist <file>` fails when the list grew against
 * the base branch's copy (CI passes it on pull_request and merge_group).
 * A malformed base entry is an error, not an unlimited allowance.
 * `--print-allowlist` prints the current counts with a placeholder reason
 * (PLACEHOLDER_REASON) that fails the check until a human writes the reason.
 * `tools/check-forms-ux.mjs` runs every rule on one parse of the templates.
 */
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseTemplate } from '@angular/compiler';
import { inlineTemplates } from './check-card-headers.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
export const repoRoot = join(__dirname, '..');
const SCAN_ROOTS = ['libs', 'apps'];
const SKIP_DIRS = new Set(['node_modules', 'dist', '.angular', '.nx', '.git']);

/** Labels that read as a form's affirmative action. */
export const SUBMIT_LABEL =
  /^(save|create|submit|add|apply|send|run|connect|import|publish|start|update|confirm|continue|open project|copy project|retry same)\b/i;
/** Labels that close or back out; never a submit even inside ion-buttons. */
export const DISMISS_LABEL =
  /^(cancel|close|done|back|dismiss|skip|not now|later|ok)\b/i;
/**
 * Labels whose action really is destructive (colour danger is right): the
 * label STARTS with the destructive verb ("Delete", "Revoking access…"), so
 * "Start release" or "Create and reset" do not pass.
 */
export const DESTRUCTIVE_LABEL =
  /^(?:(?:confirm|yes,?)\s+)?(delet|remov|clear|discard|revo[kc]|reset|abandon|disconnect|archiv|purg|drop|unlink|detach|releas|reject|leav|deactivat|disabl|uninstall|destroy|wipe|eras)/i;

const nodeType = (n) => n?.constructor?.name;

/** Child lists of any node, through control flow, ng-template and @defer. */
export function childLists(n) {
  switch (nodeType(n)) {
    case 'IfBlock':
      return n.branches.map((b) => b.children);
    case 'ForLoopBlock':
      return [n.children, ...(n.empty ? [n.empty.children] : [])];
    case 'SwitchBlock':
      return n.groups.map((g) => g.children);
    case 'DeferredBlock':
      return [
        n.children,
        ...[n.placeholder, n.loading, n.error]
          .filter(Boolean)
          .map((s) => s.children),
      ];
    default:
      return Array.isArray(n.children) ? [n.children] : [];
  }
}

/** Static attribute value, or undefined (bound inputs do not count). */
export function staticAttr(el, name) {
  return el.attributes?.find((a) => a.name === name)?.value;
}

/** Whether the element binds `[name]` (any binding counts as "set"). */
export function hasBinding(el, name) {
  return (el.inputs ?? []).some((i) => i.name === name);
}

/** Static class list of an element. */
export function classes(el) {
  return (staticAttr(el, 'class') ?? '').split(/\s+/).filter(Boolean);
}

/**
 * The visible label of a button: its static text, plus every string literal
 * inside its interpolations. `interpolated` is true when any interpolation
 * contributes text, `literals` lists the quoted strings found in them.
 */
export function buttonLabel(el) {
  let text = '';
  let interpolated = false;
  const literals = [];
  (function visit(nodes) {
    for (const n of nodes) {
      const t = nodeType(n);
      if (t === 'Element' && n.name === 'ion-icon') continue;
      if (t === 'Text') text += n.value;
      else if (t === 'BoundText') {
        interpolated = true;
        const src = n.value?.source ?? '';
        for (const m of src.matchAll(/'([^']*)'|"([^"]*)"/g))
          literals.push((m[1] ?? m[2]).trim());
      }
      for (const kids of childLists(n)) visit(kids);
    }
  })(el.children ?? []);
  return { text: text.replace(/\s+/g, ' ').trim(), interpolated, literals };
}

/** Does the label read as a submit? Literals of an interpolation count. */
export function looksLikeSubmit(el, pattern = SUBMIT_LABEL) {
  if (staticAttr(el, 'type') === 'submit') return true;
  const { text, literals } = buttonLabel(el);
  if (text && pattern.test(text)) return true;
  return literals.some((l) => pattern.test(l));
}

/** A short label for messages: the static text, else the first submit-like literal. */
export function labelFor(el, pattern = SUBMIT_LABEL) {
  const { text, literals } = buttonLabel(el);
  return (
    text ||
    literals.find((l) => pattern.test(l)) ||
    literals[0] ||
    (staticAttr(el, 'type') === 'submit' ? 'type=submit' : '{{…}}')
  );
}

/** Does the label read as a dismiss (Cancel/Close/Done...)? */
export function looksLikeDismiss(el) {
  const { text, literals, interpolated } = buttonLabel(el);
  if (text) return DISMISS_LABEL.test(text);
  return interpolated && literals.length > 0
    ? literals.every((l) => DISMISS_LABEL.test(l))
    : false;
}

/**
 * Walks a template; calls `visit(el, ancestors)` for every element, where
 * ancestors is the outer-to-inner chain of enclosing elements and explicit
 * `<ng-template>`s (as `{ name: 'ng-template' }`).
 */
export function walkElements(nodes, visit, ancestors = []) {
  for (const n of nodes) {
    const t = nodeType(n);
    const isEl = t === 'Element';
    if (isEl) visit(n, ancestors);
    const next = isEl
      ? [...ancestors, n]
      : t === 'Template' && n.tagName === 'ng-template'
        ? [...ancestors, { name: 'ng-template', attributes: [], inputs: [] }]
        : ancestors;
    for (const kids of childLists(n)) walkElements(kids, visit, next);
  }
}

/** The source of the element's (click) handler, or ''. */
export function clickHandler(el) {
  const out = (el.outputs ?? []).find((o) => o.name === 'click');
  return (out?.handlerSpan?.toString() ?? out?.handler?.source ?? '').replace(
    /^\(click\)="|"$/g,
    '',
  );
}

/** Whether an element navigates (routerLink or href) instead of submitting. */
export function navigates(el) {
  return (
    hasBinding(el, 'routerLink') ||
    hasBinding(el, 'href') ||
    staticAttr(el, 'routerLink') !== undefined ||
    staticAttr(el, 'href') !== undefined
  );
}

/** Class names declared in a TypeScript source. */
export function declaredClasses(ts = '') {
  return [...ts.matchAll(/\bclass\s+([A-Z][A-Za-z0-9_]*)/g)].map((m) => m[1]);
}

/**
 * Component classes the repository opens through ModalController: every
 * `component: Name` inside a `.create({ ... })` call of a file that uses
 * ModalController.
 */
export function modalOpenedComponents(sources) {
  const names = new Set();
  for (const src of sources) {
    if (!/ModalController/.test(src)) continue;
    for (const call of src.matchAll(/\.create\(\s*\{([\s\S]*?)\}\s*\)/g))
      for (const m of call[1].matchAll(/\bcomponent\s*:\s*([A-Z][A-Za-z0-9_]*)/g))
        names.add(m[1]);
  }
  return names;
}

/** Runs a rule over parsed template nodes; returns its violations. */
export function runRuleOnNodes(rule, nodes, lineOffset = 0, file = {}) {
  const violations = [];
  walkElements(nodes, (el, ancestors) => {
    const reason = rule.check(el, ancestors, file);
    if (reason)
      violations.push({
        line: el.sourceSpan.start.line + 1 + lineOffset,
        reason,
      });
  });
  return violations;
}

/** Parses a template and runs a rule; returns violations and parse errors. */
export function runRule(rule, html, fileName = 'x.component.html', lineOffset = 0, file = {}) {
  const { nodes, errors } = parseTemplate(html, fileName, {
    preserveWhitespaces: true,
  });
  return {
    violations: runRuleOnNodes(rule, nodes, lineOffset, file),
    parseErrors: (errors ?? []).map((e) => e.msg),
  };
}

/** Element names rendered inside an inline `<ion-modal>` in these templates. */
export function modalHostedTags(templateNodes) {
  const tags = new Set();
  for (const nodes of templateNodes)
    walkElements(nodes, (el, ancestors) => {
      if (el.name.includes('-') && ancestors.some((a) => a.name === 'ion-modal'))
        tags.add(el.name);
    });
  return tags;
}

/** `selector: 'x'` values declared in a TypeScript source. */
export function declaredSelectors(ts = '') {
  return [...ts.matchAll(/\bselector\s*:\s*['"`]([^'"`]+)['"`]/g)].map((m) => m[1]);
}

/** The reason `--print-allowlist` emits; it fails the check until edited. */
export const PLACEHOLDER_REASON = 'TODO: write why this cannot be fixed now';

/**
 * Parses allowlist text into Map<path, {count, reason}>. A malformed line
 * (no positive integer count, no `# reason`, or the unedited placeholder
 * reason) keeps count NaN.
 */
export function parseAllowlist(text) {
  const map = new Map();
  for (const raw of text.split('\n')) {
    const l = raw.trim();
    if (!l || l.startsWith('#')) continue;
    const hash = l.indexOf(' #');
    const reason = hash >= 0 ? l.slice(hash + 2).trim() : '';
    const entry = hash >= 0 ? l.slice(0, hash).trim() : l;
    const i = entry.lastIndexOf(':');
    const path = i < 0 ? entry : entry.slice(0, i).trim();
    const num = i < 0 ? '' : entry.slice(i + 1).trim();
    map.set(path, {
      count:
        /^[1-9][0-9]*$/.test(num) && reason && !/^(TODO\b|<reason>)/i.test(reason)
          ? Number(num)
          : NaN,
      reason,
    });
  }
  return map;
}

/** Compares per-file counts with the allowlist. Returns failure messages. */
export function compare(counts, allow, listName) {
  const problems = [];
  for (const [file, { count }] of allow)
    if (!Number.isInteger(count))
      problems.push(
        `MALFORMED allowlist entry in ${listName}: "${file}" needs \`path: N # reason\` (a positive count and a reason)`,
      );
  for (const [file, n] of counts) {
    const allowed = allow.get(file)?.count;
    const ok = Number.isInteger(allowed) ? allowed : 0;
    if (n > ok)
      problems.push(
        `NEW violation: ${file} has ${n} (allowlisted: ${ok})`,
      );
  }
  for (const [file, { count }] of allow) {
    if (!Number.isInteger(count)) continue;
    const n = counts.get(file) ?? 0;
    if (n < count)
      problems.push(
        `STALE allowlist entry: ${file} lists ${count} but has ${n}; lower or delete it in ${listName}`,
      );
  }
  return problems;
}

/** Shrink-only: no file added to, and no count raised in, the list vs its base. */
export function compareToBase(allow, base) {
  const problems = [];
  for (const [file, { count }] of base)
    if (!Number.isInteger(count))
      problems.push(
        `MALFORMED base allowlist entry: "${file}" has no valid count and reason, so it allows nothing`,
      );
  for (const [file, { count }] of allow) {
    const was = base.get(file)?.count;
    if (was !== undefined && !Number.isInteger(was))
      problems.push(`ALLOWLIST GREW: ${file} has no valid base count to grow from`);
    else if (was === undefined)
      problems.push(
        `ALLOWLIST GREW: ${file} was added (${count}); the list may only shrink`,
      );
    else if (count > was)
      problems.push(`ALLOWLIST GREW: ${file} rose from ${was} to ${count}`);
  }
  return problems;
}

function walkFiles(dir, out) {
  if (!existsSync(dir)) return;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(e.name)) continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) walkFiles(p, out);
    else if (
      e.name.endsWith('.html') ||
      (e.name.endsWith('.ts') &&
        !e.name.endsWith('.d.ts') &&
        !/\.(spec|test)\.ts$/.test(e.name))
    )
      out.push(p);
  }
}

/**
 * Context about the file a template came from: its .ts source and whether
 * its component is opened through ModalController (`modalOpened`).
 */
function fileContext(path, src, modalComponents, modalTags) {
  const tsPath = path.endsWith('.html') ? path.replace(/\.html$/, '.ts') : path;
  const ts =
    tsPath === path ? src : existsSync(tsPath) ? readFileSync(tsPath, 'utf8') : '';
  return {
    path,
    ts,
    modalOpened:
      declaredClasses(ts).some((name) => modalComponents.has(name)) ||
      declaredSelectors(ts).some((selector) => modalTags.has(selector)),
  };
}

/**
 * Parses every template once: [{ rel, ctx, templates: [{ nodes, lineOffset }] }].
 * A component counts as a modal (ctx.modalOpened) when the repository opens
 * it through ModalController or renders its selector inside an inline
 * `<ion-modal>`.
 */
export function loadTemplates() {
  const files = [];
  for (const r of SCAN_ROOTS) walkFiles(join(repoRoot, r), files);
  files.sort();
  const sources = new Map(files.map((f) => [f, readFileSync(f, 'utf8')]));
  const modalComponents = modalOpenedComponents(
    files.filter((f) => f.endsWith('.ts')).map((f) => sources.get(f)),
  );
  const parsed = [];
  const failures = [];
  for (const f of files) {
    const rel = relative(repoRoot, f).split('\\').join('/');
    const src = sources.get(f);
    const texts = f.endsWith('.html')
      ? [{ text: src, lineOffset: 0 }]
      : src.includes('<ion-') || src.includes('<button')
        ? inlineTemplates(src, rel)
        : [];
    const templates = [];
    for (const t of texts) {
      const { nodes, errors } = parseTemplate(t.text, rel, {
        preserveWhitespaces: true,
      });
      if (errors?.length) failures.push(`PARSE error in ${rel}: ${errors[0].msg}`);
      templates.push({ nodes, lineOffset: t.lineOffset });
    }
    parsed.push({ f, rel, src, templates });
  }
  const modalTags = modalHostedTags(
    parsed.flatMap((p) => p.templates.map((t) => t.nodes)),
  );
  return {
    count: files.length,
    failures,
    files: parsed.map(({ f, rel, src, templates }) => {
      const ctx = fileContext(f, src, modalComponents, modalTags);
      ctx.rel = rel;
      return { rel, ctx, templates };
    }),
  };
}

/** Runs one rule over loaded templates and enforces its allowlist; returns the exit code. */
export function checkRule(rule, loaded, argv = process.argv) {
  const counts = new Map();
  const details = new Map();
  for (const { rel, ctx, templates } of loaded.files) {
    const violations = templates.flatMap((t) =>
      runRuleOnNodes(rule, t.nodes, t.lineOffset, ctx),
    );
    if (violations.length) {
      counts.set(rel, violations.length);
      details.set(rel, violations);
    }
  }
  if (argv.includes('--print-allowlist')) {
    for (const [file, n] of counts)
      console.log(`${file}: ${n} # ${PLACEHOLDER_REASON}`);
    return 0;
  }
  const listName = `tools/${rule.name}-allowlist.txt`;
  const listPath = join(repoRoot, listName);
  const allow = existsSync(listPath)
    ? parseAllowlist(readFileSync(listPath, 'utf8'))
    : new Map();
  const problems = [...loaded.failures, ...compare(counts, allow, listName)];
  const baseIdx = argv.indexOf('--base-allowlist');
  if (baseIdx > 0)
    problems.push(
      ...compareToBase(
        allow,
        parseAllowlist(readFileSync(argv[baseIdx + 1], 'utf8')),
      ),
    );
  for (const p of problems) console.error(p);
  for (const [file, vs] of details)
    if ((allow.get(file)?.count ?? 0) < vs.length)
      for (const v of vs) console.error(`  ${file}:${v.line}  ${v.reason}`);
  const total = [...counts.values()].reduce((a, b) => a + b, 0);
  const allowed = [...allow.values()].reduce(
    (a, b) => a + (Number.isInteger(b.count) ? b.count : 0),
    0,
  );
  console.log(
    `check:${rule.name} scanned ${loaded.count} files; ${total} violation(s) in ${counts.size} file(s), ${allowed} allowlisted.`,
  );
  if (problems.length) {
    console.error(rule.doc);
    return 1;
  }
  return 0;
}

/** Runs `rule` over the repository and enforces its allowlist. */
export function main(rule, argv = process.argv) {
  return checkRule(rule, loadTemplates(), argv);
}

/** Runs `main` when the importing script is the entry point. */
export function runIfMain(metaUrl, rule) {
  if (process.argv[1] && fileURLToPath(metaUrl) === process.argv[1])
    process.exitCode = main(rule);
}
