// Linux behaviour of the desktop shell. Same shape as mac.mjs and win.mjs
// (platform.test.mjs); index.mjs picks one at startup.
//
// `system` carries every call that touches the machine, so this file runs and
// is tested on any OS. index.mjs passes the real ones.
export function createLinuxPlatform(system = {}) {
  void system;
  return {
    id: "linux",
    name: "Linux",
  };
}
