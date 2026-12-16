// main.mjs only runs inside Electron, so its profile wiring is checked two
// ways: the real preload bridge is loaded against a fake electron module, and
// the main-process contracts that keep profiles apart are asserted on source.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const main = readFileSync(new URL("./main.mjs", import.meta.url), "utf8");

function loadPreload({ localOrigin, pageOrigin, args = [] }) {
  const invoked = [];
  const exposed = {};
  const electronEntry = require.resolve("electron");
  require.cache[electronEntry] = {
    id: electronEntry, filename: electronEntry, loaded: true,
    exports: {
      ipcRenderer: {
        on() {}, removeListener() {}, send() {},
        invoke: async (channel, ...args) => { invoked.push([channel, ...args]); },
      },
      contextBridge: { exposeInMainWorld: (name, api) => { exposed[name] = api; } },
      webUtils: { getPathForFile: () => "" },
    },
  };
  const argv = process.argv;
  const hadLocation = "location" in globalThis;
  const previousLocation = globalThis.location;
  process.argv = localOrigin ? [...argv, `--omb-local-origin=${localOrigin}`, ...args] : argv;
  globalThis.location = { origin: pageOrigin };
  delete require.cache[require.resolve("./preload.cjs")];
  try {
    require("./preload.cjs");
  } finally {
    process.argv = argv;
    if (hadLocation) globalThis.location = previousLocation;
    else delete globalThis.location;
  }
  return { api: exposed.ogb, invoked };
}

test("the local page's bridge exposes profiles on the exact main-process channels", async () => {
  const { api, invoked } = loadPreload({ localOrigin: "http://127.0.0.1:8799", pageOrigin: "http://127.0.0.1:8799" });
  assert.deepEqual(Object.keys(api.profiles).sort(), [
    "accountCancel", "accountSignOut", "accountStart", "accountWait",
    "create", "delete", "emailStart", "findOrCreateByEmail", "linkEmail", "list",
    "setPinAfterEmail", "setSharedClaudeToken", "switch", "unlock", "update",
  ]);
  await api.profiles.list();
  await api.profiles.create({ name: "Sam", passcode: "1234" });
  await api.profiles.switch("p-1", "1234");
  await api.profiles.unlock("p-1", "1234");
  await api.profiles.update("p-1", { name: "Kai" });
  await api.profiles.delete("p-1", "1234");
  await api.profiles.setSharedClaudeToken("tok");
  await api.profiles.emailStart("sam@gmail.com");
  await api.profiles.findOrCreateByEmail("sam@gmail.com", "24681357");
  await api.profiles.linkEmail("sam@gmail.com", "24681357");
  await api.profiles.setPinAfterEmail("p-1", "1234");
  assert.deepEqual(invoked, [
    ["profiles:list"],
    ["profiles:create", { name: "Sam", passcode: "1234" }],
    ["profiles:switch", "p-1", "1234"],
    ["profiles:unlock", "p-1", "1234"],
    ["profiles:update", "p-1", { name: "Kai" }],
    ["profiles:delete", "p-1", "1234"],
    ["profiles:set-shared-claude-token", "tok"],
    ["profiles:email-start", "sam@gmail.com"],
    ["profiles:findOrCreateByEmail", "sam@gmail.com", "24681357"],
    ["profiles:linkEmail", "sam@gmail.com", "24681357"],
    ["profiles:set-pin-after-email", "p-1", "1234"],
  ]);
});

test("a remote server's page never gets the profiles bridge", () => {
  const { api } = loadPreload({ localOrigin: "http://127.0.0.1:8799", pageOrigin: "https://someone-else.example" });
  assert.equal(api.profiles, undefined);
  assert.equal(typeof api.platform, "string");
});

test("every profile IPC handler is gated to the local page", () => {
  for (const channel of ["list", "create", "switch", "unlock", "update", "delete", "set-shared-claude-token", "email-start", "findOrCreateByEmail", "linkEmail", "set-pin-after-email", "account-start", "account-wait", "account-cancel", "account-signout"]) {
    const name = `profiles:${channel}`;
    assert.match(main, new RegExp(`ipcMain\\.handle\\("${name}", localOnly\\("${name}"`), name);
  }
  // the launch picker answers only its own window
  assert.match(main, /ipcMain\.handle\("profile-picker:choose", async \(event, id, passcode\) => \{\s*if \(!fromPicker\(event\)\) throw/);
});

test("each profile's server gets its own folder, profile id and lease", () => {
  assert.match(main, /ASTER_DATA_DIR: desktopDataDir\(\),\s*OMB_DATA_DIR: desktopDataDir\(\),/);
  assert.match(main, /if \(activeProfileId\) childEnv\.ASTER_PROFILE_ID = activeProfileId;\s*else delete childEnv\.ASTER_PROFILE_ID;/);
  assert.match(main, /return explicitDesktopDataDir\(\) \|\| \(activeProfileId \? profileDir\(profilesRoot\(\), activeProfileId\) : profilesRoot\(\)\);/);
  assert.match(main, /acquireLease: \(id\) => \{\s*desktopDataDirLease = acquireDataDirLease\(profileDir\(profilesRoot\(\), id\), \{\}\);/);
  // the switch stops the child deliberately, never through crash recovery
  assert.match(main, /stopServer: \(\) => serverSupervisor\.stopCurrent\(\),/);
});

test("a switch rotates the desktop capability and opens the profile's own session", () => {
  assert.match(main, /let desktopMutationToken = randomBytes\(32\)/);
  assert.match(main, /async prepareProfile\(\) \{\s*desktopMutationToken = randomBytes\(32\)\.toString\("base64url"\);\s*configureAppSession\(appSession\(\)\);/);
  assert.match(main, /webPreferences: \{\s*contextIsolation: true,\s*\/\/[^\n]*\n\s*session: appSession\(\),/);
  assert.match(main, /return id && id !== DEFAULT_PROFILE_ID \? `persist:aster-profile-\$\{id\}` : null;/);
  // the capability header is installed on every app session, reads included
  assert.match(main, /if \(app\.isPackaged\) installDesktopMutationHeader\(ses\);/);
  assert.match(main, /function installDesktopMutationHeader\(ses = session\.defaultSession\) \{\s*ses\.webRequest\.onBeforeSendHeaders/);
  // main-process reads carry it too (the boot health probe identifies our child by pid)
  assert.match(main, /headers: desktopReadHeaders\(\),\s*\}\);/);
  // nothing outside appSession() addresses the default session's storage
  assert.doesNotMatch(main, /session\.defaultSession\.(fetch|clearStorageData|clearCache|setPermission|setDisplayMedia|on\()/);
});

test("a new window is held behind the profile picker until it is unlocked", () => {
  const create = main.slice(main.indexOf("function createWindow("), main.indexOf("function loadMainWindowURL("));
  // gated: hidden, no startup reveal, no navigation before unlock
  assert.match(create, /const gated = !unlocked && !consumeLaunchUnlock\(\) && windowNeedsUnlock\(\);/);
  // the launch picker's unlock covers only the first window of the launch
  assert.match(main, /function consumeLaunchUnlock\(\) \{\s*const unlocked = launchUnlocked;\s*launchUnlocked = false;/);
  assert.match(create, /show: !gated && /);
  assert.match(create, /if \(gated\) \{\s*void unlockGatedWindow\(win, \{ deferNavigation \}\);\s*return win;\s*\}/);
  assert.ok(create.indexOf("if (gated)") < create.indexOf("loadMainWindowURL(win)"), "unlock comes before any load");
  // the rule is the launch rule: several profiles, or a PIN on the open one
  assert.match(main, /function windowNeedsUnlock\(\) \{[\s\S]*?return needsLaunchPicker\(readRegistry\(profilesRoot\(\)\)\);\s*\} catch \{\s*return true;/);
  // unlocked only by the PIN-checked picker; another choice switches profiles
  assert.match(main, /await verifyProfilePasscode\(id, passcode\);[\s\S]*?finish\(\{ id, passcode/);
  assert.match(main, /if \(choice\.id === activeProfileId\) return \{ switched: false \};\s*await profileSwitcher\.switchTo\(choice\.id, \{ passcode: choice\.passcode \}\);/);
  assert.match(main, /if \(!result \|\| result\.switched\) \{\s*win\.destroy\(\);/);
  // only the launch picker and a completed switch skip the gate
  assert.equal((main.match(/createWindow\(\{ unlocked: true \}\)/g) ?? []).length, 2);
  assert.equal((main.match(/createWindow\(\{ \.\.\.options, unlocked: true \}\)/g) ?? []).length, 2);
  // actions that navigate the window themselves unlock first
  assert.doesNotMatch(main, /mainWindow && !mainWindow\.isDestroyed\(\) \? mainWindow : createWindow\(/);
  assert.equal((main.match(/await openMainWindow\(/g) ?? []).length, 3);
  // one picker at a time
  assert.match(main, /if \(openProfilePicker\) \{\s*openProfilePicker\.window\?\.focus\(\);\s*return openProfilePicker\.promise;/);
});

test("Gmail sign-in only picks the profile folder and never weakens the PIN", () => {
  // off unless an ASTER-owned account service is named; never upstream's default
  assert.match(main, /createProfileEmailSignIn\(\{\s*root: profilesRoot\(\),[\s\S]*?baseURL: profileSignInURL\(\) \|\| undefined,\s*\}\)/);
  // a proven email replaces the PIN once, and only when no PIN was typed
  assert.match(main, /if \(\(typeof passcode !== "string" \|\| !passcode\) && profileEmailSignIn\(\)\.consumeGrant\(profile\.id\)\)/);
  // a PIN is set from the picker or renderer only right after the email was proven
  assert.match(main, /ipcMain\.handle\("profile-picker:set-pin"[\s\S]*?if \(typeof id !== "string" \|\| !profileEmailSignIn\(\)\.hasGrant\(id\)\) throw/);
  assert.match(main, /ipcMain\.handle\("profiles:set-pin-after-email"[\s\S]*?!profileEmailSignIn\(\)\.hasGrant\(id\)\) throw/);
  // linking binds the open profile only
  assert.match(main, /await profileEmailSignIn\(\)\.link\(activeProfileId, email, code\);/);
  // the address never reaches the profile's server or its engines
  const childEnv = main.slice(main.indexOf("  const childEnv = managedComposioChildEnvironment("), main.indexOf("  delete childEnv.OMB_BROWSER_CONNECTION;"));
  assert.doesNotMatch(childEnv, /email|profileEmailSignIn|ASTER_ACCOUNTS_URL/i);
  const picker = readFileSync(new URL("./profile-picker-preload.cjs", import.meta.url), "utf8");
  assert.match(picker, /emailVerify: \(email, code\) => ipcRenderer\.invoke\("profile-picker:email-verify", email, code\)/);
});

test("the Supabase session stays encrypted in main and reaches only the profile's server port", () => {
  // stored per profile in the OS-encrypted credential document
  assert.match(main, /credentials\.supabaseSessions = sessions;/);
  // sent over the private utility-process port on spawn, never in the child's env
  assert.match(main, /proc\.postMessage\(\{\s*type: "aster:supabase-session",/);
  // the child's environment is built only from these lines
  const childEnv = main.slice(main.indexOf("  const childEnv = managedComposioChildEnvironment("), main.indexOf("  delete childEnv.OMB_BROWSER_CONNECTION;"));
  assert.ok(childEnv.length > 200);
  assert.doesNotMatch(childEnv, /supabase|accessToken|refreshToken/i);
  // the page never receives a token: the session is cut from what IPC returns
  assert.match(main, /const \{ session: _session, \.\.\.visible \} = result;/);
  // the Supabase anon key comes from env only through supabaseConfig, which refuses secret keys
  assert.match(main, /supabase: appSupabaseConfig\(\) \?\? undefined,/);
  // Finder launches read ~/.aster/supabase.json when the environment has nothing
  assert.match(main, /return desktopSupabaseConfig\(path\.join\(profilesRoot\(\), SUPABASE_FILE_NAME\)\);/);
});

test("the account bridge exists only when an account service is configured", () => {
  const origin = { localOrigin: "http://127.0.0.1:8799", pageOrigin: "http://127.0.0.1:8799" };
  assert.equal(loadPreload(origin).api.companionAccount, undefined);
  assert.equal(typeof loadPreload({ ...origin, args: ["--aster-account-service=1"] }).api.companionAccount.requestCode, "function");
  assert.match(main, /desktopRemoteAccess \|\| !accountServiceConfigured\(\) \? null : ensureCompanionAccountService\(\)/);
  assert.match(main, /if \(!accountServiceConfigured\(\)\) return publicManagedCompanionState\(\);/);
});
