import { createCipheriv } from "node:crypto";
import { describe, expect, it } from "vitest";
import { decryptV10, legacyKey, readKeychainPassword } from "./legacy-safe-storage.mjs";

const encryptV10 = (plaintext, password) => {
  const cipher = createCipheriv("aes-128-cbc", legacyKey(password), Buffer.alloc(16, 0x20));
  return Buffer.concat([Buffer.from("v10"), cipher.update(plaintext, "utf8"), cipher.final()]);
};

describe("legacy safeStorage", () => {
  it("reads a v10 blob with the old Keychain password", () => {
    expect(decryptV10(encryptV10('{"openaiApiKey":"sk-test"}', "pw"), legacyKey("pw"))).toBe('{"openaiApiKey":"sk-test"}');
  });

  it("refuses a blob that is not v10 or was sealed with another key", () => {
    expect(() => decryptV10(Buffer.from("v11abc"), legacyKey("pw"))).toThrow("not a v10");
    expect(() => decryptV10(encryptV10("{}", "pw"), legacyKey("other"))).toThrow();
  });

  it("asks the Keychain for the old app's item and account", async () => {
    const calls = [];
    const run = (file, args, _options, done) => { calls.push([file, args]); done(null, "secret\n"); };
    await expect(readKeychainPassword("openmausbot", run)).resolves.toBe("secret");
    expect(calls).toEqual([["/usr/bin/security", ["find-generic-password", "-w", "-s", "openmausbot Safe Storage", "-a", "openmausbot Key"]]]);
  });

  it("gives null when the item is missing or access is refused", async () => {
    await expect(readKeychainPassword("openmausbot", (_f, _a, _o, done) => done(new Error("denied"), ""))).resolves.toBeNull();
    await expect(readKeychainPassword("openmausbot", (_f, _a, _o, done) => done(null, ""))).resolves.toBeNull();
  });
});
