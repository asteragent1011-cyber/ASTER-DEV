import assert from "node:assert/strict";
import test from "node:test";

import { withPosixDirs } from "./host-path.mjs";

test("missing folders go first; nothing is duplicated and the order is kept", () => {
  assert.equal(withPosixDirs("/usr/bin:/bin", ["/a/bin", "/usr/local/bin"]), "/a/bin:/usr/local/bin:/usr/bin:/bin");
  assert.equal(withPosixDirs("/opt/homebrew/bin:/usr/bin", ["/a/bin", "/opt/homebrew/bin"]), "/a/bin:/opt/homebrew/bin:/usr/bin");
  assert.equal(withPosixDirs(undefined, ["/a/bin"]), "/a/bin");
});
