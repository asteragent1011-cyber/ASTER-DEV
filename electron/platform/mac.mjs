// macOS behaviour of the desktop shell. win.mjs and linux.mjs export the same
// shape (platform.test.mjs holds them to it); index.mjs picks one at startup.
//
// `system` carries every call that touches the machine, so this file runs and
// is tested on any OS. index.mjs passes the real ones.
export function createMacPlatform(system = {}) {
  void system;
  return {
    id: "darwin",
    name: "macOS",
  };
}
