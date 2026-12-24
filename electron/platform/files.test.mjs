import { createCipheriv } from "node:crypto";
import { lstatSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { legacyKey } from "../legacy-safe-storage.mjs";
import { createLinuxPlatform } from "./linux.mjs";
import { createMacPlatform } from "./mac.mjs";
import { createWindowsPlatform } from "./win.mjs";

const dirs = [];
const scratch = () => {
  const dir = mkdtempSync(join(tmpdir(), "aster-platform-files-"));
  dirs.push(dir);
  return dir;
};
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe.runIf(process.platform !== "win32")("platform.files on macOS and Linux", () => {
  for (const [name, module] of [["macOS", createMacPlatform()], ["Linux", createLinuxPlatform()]]) {
    it(`${name}: writes a private file only its owner can read`, () => {
      const file = join(scratch(), "diagnostics.txt");
      writeFileSync(file, "old", { mode: 0o644 });
      module.files.writePrivateFile(file, "report");
      expect(readFileSync(file, "utf8")).toBe("report");
      expect(statSync(file).mode & 0o777).toBe(0o600);
    });

    it(`${name}: never writes through a planted symlink`, () => {
      const dir = scratch();
      writeFileSync(join(dir, "target"), "keep");
      symlinkSync(join(dir, "target"), join(dir, "diagnostics.txt"));
      expect(() => module.files.writePrivateFile(join(dir, "diagnostics.txt"), "report")).toThrow();
      expect(readFileSync(join(dir, "target"), "utf8")).toBe("keep");
      expect(lstatSync(join(dir, "diagnostics.txt")).isSymbolicLink()).toBe(true);
    });

    it(`${name}: opens without following links and restricts modes`, () => {
      expect(module.files.noFollowFlag).toBeGreaterThan(0);
      const fs = { constants: { O_NOFOLLOW: 1 }, fchmodSync: vi.fn() };
      const files = (name === "macOS" ? createMacPlatform({ fs }) : createLinuxPlatform({ fs })).files;
      files.restrictToOwner(7);
      expect(fs.fchmodSync).toHaveBeenCalledWith(7, 0o600);
    });
  }
});

describe("platform.files on Windows", () => {
  it("has no O_NOFOLLOW or POSIX modes, and writes with mode 0600", () => {
    const fs = { writeFileSync: vi.fn() };
    const { files } = createWindowsPlatform({ fs });
    expect(files.noFollowFlag).toBe(0);
    expect(files.restrictToOwner(7)).toBeUndefined();
    files.writePrivateFile("C:\\x\\diagnostics.txt", "report");
    expect(fs.writeFileSync).toHaveBeenCalledWith("C:\\x\\diagnostics.txt", "report", { mode: 0o600 });
  });
});

describe("platform.credentials.legacyDecrypt", () => {
  const seal = (plaintext, password) => {
    const cipher = createCipheriv("aes-128-cbc", legacyKey(password), Buffer.alloc(16, 0x20));
    return Buffer.concat([Buffer.from("v10"), cipher.update(plaintext, "utf8"), cipher.final()]);
  };

  it("opens the old Mac blobs with the old app's Keychain password", async () => {
    const execFile = vi.fn((_file, _args, _options, done) => done(null, "pw\n"));
    const decrypt = createMacPlatform({ execFile }).credentials.legacyDecrypt("openmausbot");
    await expect(decrypt(seal('{"k":"v"}', "pw"))).resolves.toBe('{"k":"v"}');
    expect(execFile.mock.calls[0][1]).toContain("openmausbot Safe Storage");
  });

  it("gives null on a Mac when the Keychain refuses", async () => {
    const execFile = (_file, _args, _options, done) => done(new Error("denied"), "");
    await expect(createMacPlatform({ execFile }).credentials.legacyDecrypt("openmausbot")(seal("{}", "pw"))).resolves.toBeNull();
  });

  it("has nothing to decrypt on Windows or Linux", () => {
    expect(createWindowsPlatform().credentials.legacyDecrypt("openmausbot")).toBeNull();
    expect(createLinuxPlatform().credentials.legacyDecrypt("openmausbot")).toBeNull();
  });
});

describe("platform.files ownership", () => {
  it.runIf(process.platform !== "win32")("compares POSIX uids and modes on macOS and Linux", () => {
    for (const module of [createMacPlatform(), createLinuxPlatform()]) {
      expect(module.files.hasPosixModes).toBe(true);
      expect(module.files.ownerUid()).toBe(process.getuid());
    }
  });

  it("skips Node's synthetic Windows uids and modes", () => {
    const { files } = createWindowsPlatform();
    expect(files.hasPosixModes).toBe(false);
    expect(files.ownerUid()).toBeUndefined();
  });
});
