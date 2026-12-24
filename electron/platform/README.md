# electron/platform

Everything the desktop shell does differently on macOS, Windows and Linux
lives here. Shared files (`main.mjs`, `updater.mjs`, …) call `platform.x()` and
never read `process.platform` themselves.

| File | Holds |
|---|---|
| `mac.mjs` | `createMacPlatform(system)` |
| `win.mjs` | `createWindowsPlatform(system)` |
| `linux.mjs` | `createLinuxPlatform(system)` |
| `posix.mjs` | what macOS and Linux share: POSIX file modes, `O_NOFOLLOW`, login shells, process groups |
| `index.mjs` | picks one by `process.platform` at startup and exports it, frozen, as `platform`; `SYSTEM` holds the real system calls |
| `platform.test.mjs` | the contract: all three modules have the same members, of the same kinds |
| `guard.test.mjs` | fails when a platform check appears outside this folder, apart from its allow-list |
| `<concern>.test.mjs` | each concern on every platform, with fake system calls |

## The concerns

| Member | Holds |
|---|---|
| `id`, `name`, `companionPlatform` | `darwin`/`win32`/`linux`, the name people read, the companion account's name for it |
| `updater` | in-place updates (the Mac Developer ID check), staging, install mode (Linux packages hand off), dmg fallback |
| `paths` | install folders added to `PATH`, macOS home aliases, the old app's logs folder |
| `files` | `O_NOFOLLOW`, owner-only modes and uids, private-file writes, tree copies (APFS clones on a Mac) |
| `credentials` | the old Mac app's Keychain-sealed credentials |
| `window` | `BrowserWindow` chrome, pre-ready setup, skin-sync wait, tray, unread badge, Dock icon, app menu, quit on last window |
| `speech` | native recognition and Parakeet support |
| `computerUse` | the driver runtime, file names and install locations, embedding, daemon adoption, macOS permissions and relaunch |
| `screen` | `getDisplayMedia` handling, capture host, X11 primary display, main-process frames |
| `terminal` | default and piped shells, node-pty's spawn helper, a blank terminal, process-tree kill, a lent computer's shell |

Electron ships for these three only; any other Unix gets the Linux module.

## The contract

- The three modules export the same members, grouped by concern
  (`platform.updater.*`, `platform.window.*`, …). The contract test fails if
  one has a member the others lack, or of another kind.
- A feature a platform does not have is still a member there: a no-op, `false`,
  or `{ supported: false, reason }`. Never leave it out.
- Anything that touches the machine (running a program, reading a file, the
  registry, `codesign`, `dpkg`) comes in through the `system` argument, so every
  module is unit tested on any OS. `index.mjs` passes the real calls.
- `platform.id` (`darwin`, `win32`, `linux`) is for code that already takes a
  platform id as a parameter. Prefer a named member over comparing ids.

## Adding something that differs by platform

1. Add the member to all three modules, under its concern. The platforms that
   lack it get the explicit no-op or unsupported result.
2. If it needs the machine, add the call to `system` and pass the real one in
   `index.mjs`.
3. Test each module with fake `system` calls in `<concern>.test.mjs`.
4. Call `platform.<concern>.<member>` from the shared file and delete its
   `process.platform` branch. `guard.test.mjs` fails until it is gone.

A member whose value has a different shape on each platform (an options
object, a string on one and `null` on another) is a function returning it, so
the contract test can compare the modules.
