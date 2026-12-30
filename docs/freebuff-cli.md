# Freebuff CLI Integration (Interactive Terminal)

ASTER integrates the official **Freebuff CLI** as a dedicated, visible interactive terminal tab inside the ASTER IDE workbench — reusing `electron/ide-pty.mjs` (`node-pty` / Windows ConPTY / POSIX PTY) and `xterm.js`.

Freebuff is **intentionally not** registered as a structured chat engine in `server/drivers/`.

## Why Terminal Integration (Not Native ACP Chat)

As of **`freebuff@0.2.39`**:

- The published CLI exposes only `login`, `doctor`, `/import`, `--version`, `--continue`, `--cwd`, and `--trust-agents`.
- `--acp`, `acp`, `--json`, and `-p` are **not** supported.
- All three community ACP pull requests on `CodebuffAI/freebuff` are **closed (unmerged)**:
  - [PR #1611](https://github.com/CodebuffAI/freebuff/pull/1611) — *Add `--acp`: serve the Agent Client Protocol over stdio*
  - [PR #1672](https://github.com/CodebuffAI/freebuff/pull/1672) — *feat(acp): Freebuff `--acp` free-mode for T3/Zed Local ACP hosts*
  - [PR #1789](https://github.com/CodebuffAI/freebuff/pull/1789) — *feat(acp): serve ACP over stdio with free-mode admission and host fixes*
- Feature requests remain open:
  - [Issue #319](https://github.com/CodebuffAI/freebuff/issues/319) — *[Feature request] ACP Support*
  - [Issue #947](https://github.com/CodebuffAI/freebuff/issues/947) — *headless/print mode + SDK support for freebuff authToken*
- Freebuff's backend enforces an official-binary allowlist (`third_party_client_warning`) for free mode, and hidden-PTY bridges can trigger account policy strikes.
- Running the **unmodified official Freebuff CLI** inside a **real, visible ConPTY/PTY xterm.js terminal** preserves authentication, interactive TUI rendering, and advertisements without bypassing any restriction.

## Installation & Authentication

Requires **Node.js** and **npm** (or the official Freebuff binary).

### Guided One-Click Setup (Inside ASTER)

1. Open the **ASTER IDE** terminal panel and click **Freebuff**.
2. If Freebuff is not installed:
   - If the OS/architecture is unsupported, ASTER explains which target is unsupported.
   - If Node.js/npm is missing, ASTER links to the official download ([nodejs.org](https://nodejs.org/en/download)) and offers **Check again**.
   - If npm is available, click **Install Freebuff** to run `npm install -g freebuff` in a visible **Freebuff Setup** terminal tab (zero `sudo`, zero silent installs, cancellable with `Ctrl+C` or closing the tab).
3. When installation exits with code `0`, the dialog automatically refreshes CLI discovery and offers **Sign in (freebuff login)** and **Open Freebuff** without restarting ASTER.
4. Click **Sign in (freebuff login)** (or **Re-authenticate**) to complete browser OAuth inside a visible **Freebuff Login** terminal tab.
5. Click **Open Freebuff** to launch `freebuff --cwd <workspace>` in a dedicated **Freebuff** terminal tab.

### Manual CLI Install

```sh
npm install -g freebuff
```

### Platform Notes

- **Windows x64:** Discovers `freebuff.exe` or npm's `freebuff.cmd` (including `%APPDATA%\npm`). Spawns `node.exe <global>/freebuff/index.js` directly without `cmd.exe`, safely handling spaces, Unicode, and shell metacharacters. Requires `node-pty` (ConPTY).
- **macOS (Apple Silicon & Intel):** Discovers `freebuff` on absolute `PATH` entries plus standard Finder/Dock GUI locations (`/opt/homebrew/bin`, `/usr/local/bin`, `~/.local/bin`, `~/.npm-global/bin`, `~/.volta/bin`, `~/.bun/bin`, `~/.asdf/shims`, `~/.local/share/mise/shims`, fnm, and newest nvm node version). Checks POSIX `X_OK` execute permissions.
- **Linux (x64 & arm64):** Discovers `freebuff` on absolute `PATH` entries and standard user/global bin dirs (`/usr/local/bin`, `~/.npm-global/bin`, `~/.local/bin`, nvm, fnm, Volta, etc.). Checks POSIX `X_OK` execute permissions.

## Troubleshooting

- **"Freebuff CLI was not found on PATH":** Confirm `npm install -g freebuff` succeeded and that the binary is executable (`chmod +x` on macOS/Linux).
- **macOS Finder/Dock launch:** ASTER scans standard Homebrew/nvm/fnm/Volta/npm-global directories automatically without running shell init scripts. If installed in a custom directory, symlink it into `/opt/homebrew/bin` (Apple Silicon) or `/usr/local/bin` (Intel).
- **Expired/revoked session:** The dialog shows `Saved session found (validated on launch)` based on non-empty credential file presence only — click **Re-authenticate** to run `freebuff login` again.
- **Missing PTY (`node-pty`):** Freebuff requires a real interactive PTY (`requirePty: true`) and fails closed instead of falling back to a piped shell.

## Privacy & Free-Tier Considerations

Freebuff's free tier is ad-funded and its README/FAQ states that some models and features collect limited usage data for advertising, AI training, and sharing with third parties. The launcher dialog shows a concise privacy notice and links to [freebuff.com/privacy-policy](https://freebuff.com/privacy-policy) before exposing any workspace folder. Avoid opening private or confidential repositories.

`Send to ASTER` and `captureText()` are disabled while a Freebuff tab is active to prevent accidentally forwarding Freebuff terminal output to another AI provider.

## Verified Support Status

| Platform | Implementation | Automated Tests | Runtime Verification |
|---|---|---|---|
| **Windows x64** | Supported | **30 passed, 3 skipped** (`freebuff-cli`, `ide-pty`, `guard`; POSIX-only skipped) | **VERIFIED** (~3 s live response, ads visible, no policy warning) |
| **macOS (arm64 / x64)** | Supported | Mocked unit tests passed | **PENDING** (not yet run on native macOS host / `ci-full.yml` / `package:mac`) |
| **Linux (x64 / arm64)** | Supported | **CI passed** (`ci.yml` on Ubuntu — all 4 vitest shards, including `freebuff-cli`, `ide-pty`, `guard`) | **PENDING** (AppImage/DEB native packaging & runtime via `package-linux.yml`) |

## Future Migration to Native ACP

When Freebuff ships an **official, allowlisted** npm release with `--acp` (or structured `--json` / headless output):
1. Smoke-test it through ASTER's existing `customAcp` driver in an isolated fixture.
2. Add `server/drivers/acp/freebuff.ts` riding `server/drivers/acp/core.ts` and register it in `server/drivers/builtIn.ts`, `server/config.ts`, `server/index.ts`, `shared/approval-mode.ts`, `src/components/EngineLibrary.tsx`, and `src/components/ProviderIcons.tsx`.
