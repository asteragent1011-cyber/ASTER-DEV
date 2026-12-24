# electron/platform

Everything the desktop shell does differently on macOS, Windows and Linux
lives here. Shared files (`main.mjs`, `updater.mjs`, …) call `platform.x()` and
never read `process.platform` themselves.

| File | Holds |
|---|---|
| `mac.mjs` | `createMacPlatform(system)` |
| `win.mjs` | `createWindowsPlatform(system)` |
| `linux.mjs` | `createLinuxPlatform(system)` |
| `index.mjs` | picks one by `process.platform` at startup and exports it, frozen, as `platform` |
| `platform.test.mjs` | the contract: all three modules have the same members, of the same kinds |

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
3. Test each module with fake `system` calls, beside the contract test.
4. Call `platform.<concern>.<member>` from the shared file and delete its
   `process.platform` branch.
