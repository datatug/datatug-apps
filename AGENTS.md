<!-- nx configuration start-->
<!-- Leave the start & end comments to automatically receive updates. -->

# General Guidelines for working with Nx

- About to batch DataTug UI behavior changes or run full E2E: follow the repository testing procedure in `docs/testing-workflow.md`.

- For navigating/exploring the workspace, invoke the `nx-workspace` skill first - it has patterns for querying projects, targets, and dependencies
- When running tasks (for example build, lint, test, e2e, etc.), always prefer running the task through `nx` (i.e. `nx run`, `nx run-many`, `nx affected`) instead of using the underlying tooling directly
- Prefix nx commands with the workspace's package manager (e.g., `pnpm nx build`, `npm exec nx test`) - avoids using globally installed CLI
- You have access to the Nx MCP server and its tools, use them to help the user
- For Nx plugin best practices, check `node_modules/@nx/<plugin>/PLUGIN.md`. Not all plugins have this file - proceed without it if unavailable.
- NEVER guess CLI flags - always check nx_docs or `--help` first when unsure

## Scaffolding & Generators

- For scaffolding tasks (creating apps, libs, project structure, setup), ALWAYS invoke the `nx-generate` skill FIRST before exploring or calling MCP tools

## When to use nx_docs

- USE for: advanced config options, unfamiliar flags, migration guides, plugin configuration, edge cases
- DON'T USE for: basic generator syntax (`nx g @nx/react:app`), standard commands, things you already know
- The `nx-generate` skill handles generator discovery internally - don't call nx_docs just to look up generator syntax

<!-- nx configuration end-->

# Change detection & state (zoneless)

For shared Ionic UI patterns and per-component rules, follow the
[web UI bible for the Sneat platform](https://github.com/sneat-co/sneat-specs/blob/main/standards/frontend-ux/README.md)
and its
[component reference](https://github.com/sneat-co/sneat-specs/tree/main/standards/frontend-ux/components).

The app **is zoneless**: `apps/datatug-app/src/main.ts` calls `provideZonelessChangeDetection()`, and `apps/datatug-app/project.json`'s `polyfills` is `[]` — there is no Zone.js in this app (it is not even a direct dependency; it only appears in `pnpm-lock.yaml` as a peer-dep range some Angular packages declare but never actually need here).

**All new code and changes must follow the zoneless approach:**

- Expose component state to templates via **signals** (`signal()`, `computed()`, `linkedSignal()`), not plain mutable fields. Read them in templates with `()` (e.g. `@if (!isLoginPage())`).
- Never rely on Zone.js to notice async state changes — signal writes notify change detection directly, so components stay correct.
- Prefer `OnPush` and signal-based patterns for all components.

## The bug this causes, and the fix recipe

Assigning a plain class field (`this.foo = value;`) from inside an RxJS `.subscribe()` callback, a promise `.then()`/`.catch()`/`.finally()` callback, or a `setTimeout()`/`setInterval()` callback never schedules a repaint by itself — nothing tells Angular's zoneless scheduler that component state changed. The template then shows stale content (often a literal "Loading..." placeholder) until some *unrelated* event happens to trigger a global change-detection pass (e.g. the user clicks something else). This is exactly the bug the founder hit 2026-09-10 on the store/project page ("it does not show data until I click dropdown").

The fix, worked out in `libs/datatug/main/src/lib/pages/signed-in/project/project-page.component.ts` (PR #95) and applied fleet-wide since:

1. Change the field from a plain property to `readonly foo = signal<T>(initialValue);`.
2. Change every write from `this.foo = value;` to `this.foo.set(value);` (or `.update(fn)` for a derived write) — including a write reached via array/object destructuring assignment (`[this.a, this.b] = x.split(...)`) and a write made by a private method that is itself *called from* an async callback, not just a literal write inside the callback body.
3. Change every template read from `foo`/`foo?.bar` to `foo()`/`foo()?.bar`.
4. For a value written from a template event only (e.g. `[(ngModel)]` driven purely by user input, with no async writer) — that's already zoneless-safe as-is; no signal needed.
5. Add a unit test in the same shape as the fix commit's spec: use a `Subject` (not `of(value)`, which resolves synchronously before the first `detectChanges()` and would mask the bug) that emits strictly *after* the component has already rendered once, then assert the DOM updated via `fixture.whenStable()` with **no** subsequent manual `detectChanges()` call.

## `check:zoneless` — the durable control for this rule

`tools/check-zoneless-fields.mjs` (run via `pnpm run check:zoneless`, wired into CI's `build` job) statically scans every `*.component.ts` under `libs/**` and `apps/**` for exactly the bug shape above (a `this.<field>` write inside a tracked async callback, where `<field>` isn't declared as a signal) and fails the build if it finds one outside `tools/zoneless-allowlist.txt`. See that script's own file header for the detection rule, and its known limitations (it does not trace writes made by a method called from a callback, nor in-place mutation of a Record/array reachable from `this`).

`tools/zoneless-allowlist.txt` is a temporary carve-out for components not yet converted — it must only ever shrink. Converting a file removes it from the list; a newly authored file must never be added to it.

# Card headers

Every `<ion-card>` starts with exactly one header row: `<ion-item-divider color="light">`, the title in an `ion-label`, any actions in `slot="end"`. Never a bare `ion-card-header` (with or without `ion-card-title`), and never a header-less card. This is the single pattern; do not pick another from the UI bible. (Founder 2026-10-23: sneat-specs `standards/frontend-ux/cards.md` is being updated to make this divider header the single required pattern, so this rule and the UI bible will match; it is not a local narrowing.)

```html
<ion-card>
  <ion-item-divider color="light">
    <ion-label>Title</ion-label>
    <ion-button slot="end" fill="clear" size="small">Action</ion-button>
  </ion-item-divider>
  <ion-card-content>...</ion-card-content>
</ion-card>
```

The divider colour is `light` by default. Status, warning and error cards use `color="warning"` or `color="danger"` on the divider (e.g. a "GitHub access expired" card: `<ion-item-divider color="warning">`; founder 2026-10-23). Any other colour, or a bound `[color]`, fails the check.

`tools/check-card-headers.mjs` (`pnpm run check:card-headers`, wired into CI's `build` job next to `check:zoneless`) parses every `*.html` under `libs/` and `apps/`, plus inline `template:` literals in non-spec `.ts` files, and fails when a card's first child is not that divider (it understands `@if`/`@for`/`@switch`; a block with a missing `@else`/`@default`/`@empty` counts as no header, `ng-container` is looked through, `ng-template` never passes). `tools/card-header-allowlist.txt` lists the cards that still violate, as `path: count`. It may only shrink: a new violation fails, and so does a stale entry (convert the card, then lower or delete the line). Never add to it: CI also compares the list with the base branch's copy on pull requests and merge groups and fails if a count rose or a file was added. Briefs for any lane that touches a template with a card must cite this section.

# Forms UX guards

A page form's submit is a solid `expand="block"` button right under its last field, never in a page `ion-footer` or toolbar; a modal's submit is `color="primary" fill="solid"` in its `ion-footer`; any submit inside `ion-buttons` sets `fill="solid"`; `danger` is only for destructive actions; never a card in a card (UI bible `forms.md`, `buttons.md`, `modals.md`, README hard rule 1; founder 2026-10-29). `pnpm run check:forms-ux` (`tools/check-forms-ux.mjs`, one parse for all four; wired into CI's `build` job after `check:card-headers`) runs the template scans that enforce this: `tools/check-submit-in-toolbar-needs-solid-fill.mjs`, `tools/check-no-submit-in-page-footer.mjs` (page footers and page header toolbars; exempt per element inside an `ion-modal` or `ng-template`, in a component opened through ModalController or hosted in an inline `ion-modal`, and in a footer with the `composer-footer` class), `tools/check-submit-colour-semantics.mjs` and `tools/check-nested-card.mjs`, on the shared engine `tools/forms-ux-guard.mjs`. Each has `tools/<rule>-allowlist.txt` with `path: N # reason` lines (a reason is required; the placeholder `--print-allowlist` writes fails until edited); like the card-header list it may only shrink, and CI compares it with the base branch's copy.

Optional form sections ("More options", "Advanced settings") use `formDisclosure()` (`libs/datatug/main/src/lib/core/disclosure.ts`): open when the section holds a non-default value or one of its fields has an error, the user's toggle writes it, and an error never closes it.

# Product architecture

- Before adding or changing a DataTug screen, component or demo workflow, read [rule:datatug-ui-is-domain-neutral](https://github.com/datatug/backstage/blob/main/spec/rules/README.md).

# Batch releases — no per-change PRs to main

datatug-apps is an end-user app: every merge to main runs the full gating CI and a production deploy, so changes ship in batches ([rule:batch-changes-per-repo](https://github.com/sneat-co/backstage/blob/main/spec/rules/batch-changes-per-repo/README.md); founder 2026-11-05).

- Base every change on `batch/next-release` (the accumulation branch; no ruleset), in a wb worktree: `wb worktree create <task> datatug/datatug-apps --base batch/next-release ...`.
- Never open a PR to main for a single change. Push your branch and hand it to the release owner (named in the open batch PR, or ask the founder), with its head SHA and the checks you ran.
- The release owner gets each lane head an independent review, merges it locally into `batch/next-release` with a merge commit, runs lint, typecheck, unit tests and a production build, and pushes.
- The release owner opens the single `batch/next-release` → main PR when the batch is worth a full CI run and deploy, lands it with `wb pr land` after a fresh review of its exact head and the founder's deploy go-ahead, then recreates `batch/next-release` from the new main.
- Exceptions (hotfix for broken production, security fix, a forced deploy order, a founder "ship now") are the rule's own list; say which one applies in the PR.
