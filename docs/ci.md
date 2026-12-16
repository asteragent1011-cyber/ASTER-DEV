# CI job selection

`ci.yml` runs on every PR, main push and merge-queue entry. It uses Linux
runners only and builds no installers, because Actions minutes on the source
repository (ASTER-DEV) are billed and macOS and Windows runners cost a multiple
of Linux ones.

- **typecheck + lint**: locale validation, typecheck, lint, Electron checks, the
  UI build, the CI contract tests and the verification-documentation checks.
- **vitest**: the suite in four Linux shards, plus the broker and Electron unit
  tests. PRs that only touch root Markdown, Markdown under `docs/` or
  `.github/FUNDING.yml` skip it. An empty or unreadable PR diff runs it.
- **CI**: the single required check. It accepts a skipped suite only when the
  static job passed and selected the docs-only path; failures, cancellations
  and unexpected skips fail it.

PR selection (`scripts/ci-scope.mjs`) uses a local merge-base diff with rename
detection disabled, so moving a source file into documentation still counts as
a source change.

## Checks started by hand

| Workflow | What it covers |
|---|---|
| **Full checks** (`ci-full.yml`) | Vitest on macOS and Windows, behavior evals, packaged-server and Electron smokes, Windows computer use, renderer smoke, the Linux package, iOS and Android |
| **Package Windows** (`package-win.yml`) | The Windows installer, as a workflow artifact |
| **Deploy composio broker** | The broker Worker, from main only |

A push no longer proves macOS or Windows. Run **Full checks** on the commit you
are about to release.

## Main and releases

Every main commit gets its own CI run and the next merge never cancels it, so
each commit has a verdict. Publishing is local: see [releasing](releasing.md).

## Required check

The `main-ci-gate` ruleset requires the single `CI` check. Renaming the `gate`
job needs the ruleset updated first, or every PR waits forever.
