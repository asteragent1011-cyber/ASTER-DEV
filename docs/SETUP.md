# Setting up ASTER on macOS and Windows

This guide takes you from a fresh machine to a running ASTER, two ways:

- **Development mode** runs ASTER from source: three processes you start yourself, with the UI
  reloading as you edit. Use it to work on ASTER.
- **A packaged app** is the installable `ASTER.app` (macOS) or `ASTER-Setup-<version>.exe`
  (Windows). It carries its own server and needs nothing else running. Use it to *use* ASTER.

> **What was tested.** Every macOS command below was run on macOS (Apple Silicon) while writing this
> guide. The Windows commands follow the repository's scripts and CI configuration but were **not**
> run on a Windows machine; they are marked *Not yet verified on Windows*.

---

## Just want to use ASTER?

You need none of the developer steps below. Download the app from the
**[latest release](https://github.com/asteragent1011-cyber/ASTER-Main/releases/latest)**, under
**Assets**. The apps are not signed with a paid developer certificate yet, so your system asks you to
confirm the first time. Only download them from that page.

**Mac with Apple silicon (M1 or newer)**

1. Open `ASTER-<version>-arm64.dmg` and drag ASTER to Applications.
2. Open ASTER. If macOS says it could not verify the app, click **Done**, not Move to Trash.
3. Go to **System Settings → Privacy & Security**, scroll down, click **Open Anyway** next to ASTER
   and confirm.

There is no download for Intel Macs yet; [build it yourself](#5-build-the-packaged-app) instead.

**Windows 10 or 11, 64-bit**

1. Run `ASTER-Setup-<version>.exe`. If it is not under Assets, the Windows build is not out yet.
2. If SmartScreen appears, click **More info → Run anyway**.
3. Open ASTER from the Start menu.

**Then, on either one:** sign in to at least one agent. ASTER's first screen helps you install Claude
Code (needs a paid Claude plan) or Codex (needs a ChatGPT account). [Ollama](https://ollama.com) runs
free local models without an account. ASTER tells you when a new version is ready.

---

## How ASTER is put together

Knowing the three pieces makes every step below make sense:

| Piece | What it is | Runs as |
|---|---|---|
| **Server** (`server/`) | Owns your bots, conversations and settings, and starts the agent CLIs (Claude Code, Codex, …). Serves the API on `http://127.0.0.1:8799`. | `pnpm dev:server` in development; built into the packaged app |
| **Web UI** (`src/`) | The interface, a React app. | `pnpm dev` serves it on `http://127.0.0.1:5199` and forwards `/api` to the server |
| **Desktop shell** (`electron/`) | The app window, Dock/taskbar icon, tray, menus, permissions. | `pnpm dev:desktop` in development; it is the packaged app |

In development the desktop shell does **not** start the server for you: start the server and the web
UI first. The packaged app starts its own server.

Your data (bots, transcripts, settings) lives in `~/.aster` on macOS and
`%USERPROFILE%\.aster` on Windows. An older `~/.openmausbot` folder is moved there on first launch and
left behind as a link, so paths saved in old chats keep working. Development and the packaged app use the same folder unless you point one elsewhere (see
[Environment variables](#environment-variables)).

---

## What you need

| | macOS | Windows |
|---|---|---|
| OS | macOS 12 Monterey or newer | Windows 10 or 11, 64-bit (x64) |
| Hardware | Apple Silicon (arm64) or Intel (x64) | x64. There is no Windows-on-ARM package. |
| Node.js | **24 or newer** (`package.json` → `engines`) | **24 or newer** |
| pnpm | **10.33.0**, pinned in `package.json` | same |
| Git | any recent version | Git for Windows |
| GitHub access | `ASTER-DEV` is private: ask its owner to add your account | same |
| An agent CLI | at least one, installed and signed in: [Claude Code](https://claude.com/claude-code) (`claude`) or [Codex](https://github.com/openai/codex) (`codex`) | same |
| To package the app | Xcode Command Line Tools (for the Swift speech helper) | nothing extra (see below) |

**No C/C++ toolchain is needed.** ASTER compiles no native Node modules: the only install-time
builds are `electron` and `esbuild` (listed under `onlyBuiltDependencies` in `pnpm-workspace.yaml`),
and both download prebuilt binaries. You do **not** need Visual Studio Build Tools or the Windows SDK.

Packaging downloads a few pinned, checksum-verified tools (Cloudflare Tunnel, a browser engine,
Android platform tools and the computer-use driver), so it needs an internet connection.

---

## macOS

### 1. Install the tools

Install [Node.js 24 or newer](https://nodejs.org) (the installer or `brew install node`), then:

```sh
# The pnpm version ASTER pins. Put sudo in front if it reports EACCES.
npm install -g pnpm@10.33.0

# Check the versions
node -v      # v24.x or newer
pnpm -v      # 10.33.0
git --version
```

To build the packaged app you also need Apple's command-line tools, which provide Swift:

```sh
xcode-select --install   # skip if `xcode-select -p` already prints a path
swift --version          # confirms Swift is available
```

### 2. Get the code

```sh
git clone https://github.com/asteragent1011-cyber/ASTER-DEV.git
cd ASTER-DEV
```

### 3. Install dependencies

```sh
pnpm install --frozen-lockfile
```

`--frozen-lockfile` installs exactly the versions in `pnpm-lock.yaml`, so your setup matches CI. The
install also sets up the repository's git hooks.

### 4. Run in development mode

Open **three terminal windows** in the `ASTER-DEV` folder and run one command in each:

```sh
# Terminal 1: the server, on http://127.0.0.1:8799
pnpm dev:server
```

```sh
# Terminal 2: the web UI, on http://127.0.0.1:5199
pnpm dev
```

```sh
# Terminal 3: the desktop window (optional; you can also use the web UI in a browser)
pnpm dev:desktop
```

- You can use ASTER in a browser at **http://127.0.0.1:5199** with only terminals 1 and 2.
- `pnpm dev:desktop` first stages Cloudflare Tunnel for your Mac (`prepare-cloudflared.mjs --current`),
  then opens an Electron window that loads `http://127.0.0.1:5199`.
- **Quit the packaged ASTER first.** Only one ASTER desktop app can run at a time; if the packaged app
  is open, `pnpm dev:desktop` prints `ASTER is already running — focusing that window` and exits.
- Stop any of them with `Ctrl+C`.

### 5. Build the packaged app

A build from this repository is always **[ASTER Dev](#aster-dev-a-second-app-for-testing)**: it
installs beside the ASTER you download from the
[releases page](https://github.com/asteragent1011-cyber/ASTER-Main/releases) and never replaces it.
Only the release itself builds ASTER ([releasing.md](releasing.md)).

For the Mac you are on, which is what you usually want:

```sh
pnpm package:dmg
```

It writes `release-dev/ASTER-Dev-<version>-<arch>.dmg` and checks that nothing personal, such as keys
or your bots, is inside.

To make a `.dmg` and a `.zip` for **both** Apple Silicon and Intel:

```sh
pnpm package:mac
```

That runs, in order:

1. `pnpm package:prepare`: typechecks and builds the UI (`dist/`), bundles the server
   (`dist-server/`), and stages the companion, updater, Android tools, Cloudflare Tunnel and browser engine.
2. `pnpm build:speech`: compiles the native speech-recognition helper (`ASTER Speech.app`) with Swift
   as a universal (arm64 + x86_64) binary.
3. `pnpm build:cua`: stages the computer-use driver. It uses `/Applications/CuaDriver.app` if that
   exact version is installed, otherwise it downloads the checksummed release.
4. `electron-builder --mac`: writes the app, `.dmg` and `.zip` to `release-dev/`.

### 6. Launch the packaged app

```sh
open release-dev/ASTER-Dev-*.dmg
```

Drag ASTER Dev to Applications and open it.

Local builds are **not signed** with an Apple Developer ID. An app you built yourself opens normally.
macOS blocks a build downloaded from someone else the first time: allow it under
**System Settings → Privacy & Security → Open Anyway**.

### 7. Permissions

macOS asks the first time a feature needs them. If you said no, turn them on in
**System Settings → Privacy & Security**:

| Permission | Shown for | Needed by |
|---|---|---|
| **Microphone** | ASTER / ASTER Speech | Dictation and voice calls |
| **Speech Recognition** | ASTER Speech | Turning your voice into text, on this Mac |
| **Accessibility** and **Screen Recording** | CuaDriver | Letting a bot use this Mac ("This computer") |

Dictation runs through a small helper app inside ASTER, `ASTER Speech.app`; that is the name you see
in the Speech Recognition list. Because local builds are not signed with a stable Developer ID,
**macOS may ask again after you rebuild the app**: that is macOS treating the new build as a new
program, and you simply allow it again.

To reset the Speech Recognition answer and be asked again:

```sh
tccutil reset SpeechRecognition com.aster.app.speech-helper
```

### macOS troubleshooting

| What you see | Why | Fix |
|---|---|---|
| `error: link command failed` … `swiftc -O -target x86_64-apple-macos12` during `pnpm package:mac` | The Intel slice of the speech helper does not link on this Apple Silicon Mac's toolchain | Build for your own Mac only: `pnpm package:dmg` |
| `ASTER is already running — focusing that window` and `pnpm dev:desktop` exits | The packaged app is open, and only one ASTER desktop can run | Quit the packaged ASTER (⌘Q), then run `pnpm dev:desktop` |
| `pnpm dev:server` stops with `Error: listen EADDRINUSE: address already in use 127.0.0.1:8799` | The packaged app's server already uses port 8799 | Quit the packaged app, or run the dev server on another port: `ASTER_PORT=8899 pnpm dev:server` **and** `ASTER_PORT=8899 pnpm dev` |
| The web UI shows **Connecting to the bot server…** | The server is not running, or the UI is forwarding to the wrong port | Start `pnpm dev:server`; give both commands the same `ASTER_PORT` |
| `Error: ENOTEMPTY: directory not empty, rmdir '…/node_modules/.vite/deps'` from `pnpm dev` | Vite's dependency cache was left half-cleared | `rm -rf node_modules/.vite` and run `pnpm dev` again; it rebuilds the cache |
| `pnpm` says the Node version is unsupported | Node is older than 24 | Install Node 24+ |
| `ERR_PNPM_OUTDATED_LOCKFILE` | `package.json` and `pnpm-lock.yaml` disagree | Pull the latest code; do not drop `--frozen-lockfile` to get past it |
| The model picker is empty | No agent CLI is installed or signed in | Install and sign in to `claude` or `codex`, then reopen the picker |

---

## Windows

> *Not yet verified on Windows.* These steps follow `package.json`, `electron-builder.yml` and the
> Windows CI jobs, but were written on macOS. Please report anything that differs.

### 1. Install the tools

Install [Node.js 24 or newer](https://nodejs.org) (the Windows x64 installer) and
[Git for Windows](https://git-scm.com/download/win). Then, in **PowerShell**:

```powershell
# The pnpm version ASTER pins
npm install -g pnpm@10.33.0

node -v      # v24.x or newer
pnpm -v      # 10.33.0
git --version
```

You do **not** need Visual Studio Build Tools or the Windows SDK (see [What you need](#what-you-need)).

### 2. Get the code

```powershell
git clone https://github.com/asteragent1011-cyber/ASTER-DEV.git
cd ASTER-DEV
```

### 3. Install dependencies

```powershell
pnpm install --frozen-lockfile
```

### 4. Run in development mode

Open **three PowerShell windows** in the `ASTER-DEV` folder:

```powershell
# Window 1: the server, on http://127.0.0.1:8799
pnpm dev:server
```

```powershell
# Window 2: the web UI, on http://127.0.0.1:5199
pnpm dev
```

```powershell
# Window 3: the desktop window (optional)
pnpm dev:desktop
```

As on macOS, quit the installed ASTER first: only one ASTER desktop app can run at a time. On Windows,
closing the ASTER window hides it to the system tray; choose **Quit ASTER** from the tray icon's menu to
exit completely.

### 5. Build the packaged app

Windows packages must be built **on Windows x64**: the computer-use step (`pnpm build:cua:win`) refuses
to run anywhere else (`prepare-cua-win requires Windows x64`).

```powershell
pnpm package:win
```

That runs `pnpm package:prepare`, then `pnpm build:cua:win`, then `electron-builder --win`, and writes
**ASTER Dev** to `release-dev\`:

- `ASTER-Dev-Setup-<version>.exe`: the installer
- a `.zip` of the same app, for a portable copy

You can also build it without a Windows PC: the repository's `package-win.yml` GitHub Actions workflow
runs the same build on GitHub's Windows machines.

### 6. Launch the packaged app

Double-click `release-dev\ASTER-Dev-Setup-<version>.exe`. It installs for your user only (no
administrator prompt), beside any ASTER you installed from the releases page, and creates an
**ASTER Dev** shortcut in the Start menu.

The installer is **not code-signed yet**, so Windows SmartScreen may say "Windows protected your PC"
or "Unknown publisher". Make sure the file came from your own build or the official
[ASTER releases page](https://github.com/asteragent1011-cyber/ASTER-Main/releases), then choose
**More info → Run anyway**. Microsoft Defender may also scan the new app the first time it starts,
which can make that first launch slow.

### 7. Permissions and Windows settings

| Setting | Where | Needed by |
|---|---|---|
| **Microphone** | Settings → Privacy & security → Microphone → turn on **Let desktop apps access your microphone** | Voice features |
| **Notifications** | Settings → System → Notifications → ASTER | Message and approval notifications |
| **Firewall** | Windows may ask whether ASTER can use the network | ASTER only listens on `127.0.0.1` (this PC) by default. Allow private networks only if you pair a phone over Wi-Fi. |

**Known limitation:** on-device dictation uses Apple's speech engine and is available on macOS only.
The Windows app reports dictation as unsupported, so voice input (dictation and voice calls) does not
yet work on Windows.

### Windows troubleshooting

| What you see | Why | Fix |
|---|---|---|
| `prepare-cua-win requires Windows x64` | `pnpm package:win` was run on macOS, Linux or Windows on ARM | Build on a Windows x64 PC, or use the `package-win.yml` workflow |
| `pnpm : … running scripts is disabled on this system` | PowerShell's execution policy blocks the `pnpm` shim | Run `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`, or run `pnpm.cmd …` instead |
| ASTER keeps running after you close its window | Closing hides it to the tray | Right-click the tray icon → **Quit ASTER** |
| Port 8799 already in use | The installed ASTER is running, or an earlier dev server | Quit ASTER from the tray, or use another port: `$env:ASTER_PORT = "8899"` in both windows before `pnpm dev:server` and `pnpm dev` |

---

## Updating your copy

`main` on `ASTER-DEV` is the base for all work. Bring your clone up to date before you start, on macOS
or Windows:

```sh
git status --short        # commit or stash anything it lists first
git switch main
git pull --ff-only
pnpm install --frozen-lockfile
git switch -c my-change   # do new work on a branch
```

To bring a branch you already have up to date, run `git switch my-branch`, then `git merge main`.

- **Your clone still points at the old `ASTER` repository:**
  `git remote set-url origin https://github.com/asteragent1011-cyber/ASTER-DEV.git`
- **`git pull` says `Not possible to fast-forward`:** the clone has its own commits on `main`, or is
  from before 26 November 2026, when the history was rewritten. Clone again into a new folder and copy
  your changes over. Do not merge or push the old history.

This updates the code only. The installed app updates from its own update message.

---

## Environment variables

**You can skip this section:** local chat needs no configuration, and keys for integrations
(Composio, voices, the decision model) are best entered in **App Settings** inside ASTER. They are
stored on your machine and never shown again.

Environment variables are for overrides. The server **does not read a `.env` file**: set variables in
the terminal you start it from. Every `ASTER_*` name also accepts its older `ASTER_*` form.

| Variable | Purpose | Default |
|---|---|---|
| `ASTER_PORT` | Server port. Give `pnpm dev` the same value so the UI forwards to it. | `8799` |
| `ASTER_UI_PORT` | Port of the development web UI (`pnpm dev`) | `5199` |
| `ASTER_DATA_DIR` | Where bots, transcripts and settings are kept | `~/.aster` |
| `DECIDER_PROVIDER` | Decision engine for Auto rooms: `jev`, `clef-flash` or `off` | `jev` |

macOS / Linux, for one command:

```sh
ASTER_PORT=8899 ASTER_DATA_DIR="$HOME/aster-test-data" pnpm dev:server
```

Windows PowerShell, for the current window:

```powershell
$env:ASTER_PORT = "8899"
$env:ASTER_DATA_DIR = "$env:USERPROFILE\aster-test-data"
pnpm dev:server
```

A separate `ASTER_DATA_DIR` gives you a throwaway setup that cannot touch your real bots: useful for
trying things out.

**About `.env.example`.** It documents the variables for the **Docker Compose deployment**
(`docker compose`), plus optional decision-engine and ElevenLabs keys. If you use Compose, copy it to
`.env` and fill in what you need:

```sh
cp .env.example .env          # macOS / Linux
```

```powershell
Copy-Item .env.example .env   # Windows
```

`.env` is git-ignored so your keys are never committed. Never put real keys in `.env.example`, in
documentation, or in an issue or chat.

---

## Development vs. production at a glance

| You want to… | Do this |
|---|---|
| Work on ASTER's code | Development mode: `pnpm dev:server` + `pnpm dev` (+ `pnpm dev:desktop`) |
| Check that the code builds | `pnpm typecheck`, `pnpm lint`, `pnpm build` (writes the production UI to `dist/`) |
| Make an installable app | `pnpm package:dmg` on a Mac or `pnpm package:win` on Windows x64; both build ASTER Dev into `release-dev/` |
| Use ASTER day to day | Install and open the packaged app; it runs its own server on port 8799 |
| Point the development UI at a server that is already running | Start `pnpm dev` with that server's port, e.g. `ASTER_PORT=8799 pnpm dev` to use the packaged app's server and data in your browser at http://127.0.0.1:5199 |
| Run the server without the app (a home server or another machine) | `pnpm aster setup`, then `pnpm aster serve`; `pnpm pair` mints a code to pair another device. Self-hosting and Docker: [`docs/self-hosting.md`](self-hosting.md) |

The development UI only forwards to a server on **this** machine (`127.0.0.1`).

---

## Checking your setup

```sh
pnpm typecheck        # TypeScript, app and server
pnpm lint             # code style; warnings fail
pnpm build            # production UI build
pnpm exec vitest run <files>   # run specific tests
```

---

## How this guide was verified

| Step | macOS (Apple Silicon, macOS 27, Node 26, pnpm 10.33.0) | Windows |
|---|---|---|
| `pnpm install --frozen-lockfile` | ✓ ran | not run |
| `pnpm dev:server` (on a separate port and data folder) | ✓ `/api/health` answered 200; the port-in-use error above was reproduced | not run |
| `pnpm dev` and its `/api` forwarding | ✓ UI and forwarded `/api/health` answered 200 | not run |
| `pnpm dev:desktop` | ✓ window opened; also confirmed it exits while the packaged app is running | not run |
| Packaged build (single-architecture steps) and `ASTER.app` | ✓ built and launched repeatedly | not run |
| `pnpm package:mac` (both architectures) | ✗ the Intel speech helper failed to link on this Mac (documented above) | n/a |
| `pnpm package:win` | n/a: requires Windows x64 | not run |
| `pnpm typecheck`, `pnpm lint`, `pnpm build` | ✓ | not run |

## ASTER Dev: a second app for testing

Every build from this repository (`pnpm package:dmg`, `package:dev`, `package:mac`,
`package:win`) is **ASTER Dev**, which installs beside ASTER and can be
open at the same time. Linux packages are still built as ASTER. It has an orange icon and its own bots, settings, logs
and ports, and it starts with nothing in it, as it does for a new user.

1. Build it. The `.dmg` lands in `release-dev/`.
2. To see what someone who downloads ASTER sees, mark it as downloaded first:

   ```sh
   xattr -w com.apple.quarantine "0083;$(printf %x $(date +%s));Safari;" release-dev/ASTER-Dev-*.dmg
   open release-dev/ASTER-Dev-*.dmg
   ```

3. Drag it to Applications and open it.

To go through the first launch again, quit ASTER Dev and move `~/.aster-dev` and
`~/Library/Application Support/aster-dev` to the Trash.

Both apps use the same Claude, Codex and Kiro sign-ins from your Mac. ASTER Dev never
updates itself; build it again. Install links always open ASTER.
