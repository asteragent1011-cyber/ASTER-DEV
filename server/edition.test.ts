import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, onTestFinished } from "vitest";

import { describeEdition, editionForMembers, editionStatus, hostedWorkspaceConfiguration, hostedWorkspaceConfigured } from "./edition.ts";
import { SessionRegistry } from "./sessions.ts";

describe("the edition", () => {
  it("is the open-source edition with nothing switched on, and says a licence key is ignored", () => {
    expect(editionStatus({})).toEqual({ edition: "oss", features: [] });
    expect(describeEdition(editionStatus({}))).toBe("openmausbot open-source edition");
    const keyed = editionStatus({ ASTER_LICENSE_KEY: "omb1.not.real" });
    expect(keyed).toEqual({ edition: "oss", features: [], notice: expect.stringContaining("no enterprise layer exists") });
    expect(describeEdition(keyed)).toContain("the key is ignored");
    expect(editionForMembers(keyed)).toEqual({ edition: "oss", features: [] });
  });

  it("has no enterprise folder in the repository", () => {
    expect(existsSync(new URL("../enterprise", import.meta.url))).toBe(false);
  });

  it("lets the fixture switch on core features, never hosted access", () => {
    expect(editionStatus({ ASTER_TEST_FEATURES: "budgets,billing,admin,unknown" }).features).toEqual(["billing", "budgets"]);
  });

  it("marks partial hosted configuration as hosted", () => {
    expect(hostedWorkspaceConfigured({})).toBe(false);
    expect(hostedWorkspaceConfigured({ ASTER_PUBLIC_URL: "https://legacy.example.test" })).toBe(false);
    expect(hostedWorkspaceConfigured({ ASTER_ADMIN_URL: "" })).toBe(true);
    expect(hostedWorkspaceConfigured({ ASTER_ADMIN_WORKSPACE: "acme" })).toBe(true);
    expect(hostedWorkspaceConfigured({ ASTER_ADMIN_MEMBERSHIP: "portal" })).toBe(true);
  });

  it("requires complete valid hosted configuration before opting into portal membership", () => {
    const env = { ASTER_ADMIN_URL: "https://admin.example.test", ASTER_ADMIN_WORKSPACE: "acme", ASTER_PUBLIC_URL: "https://acme.example.test" };
    expect(hostedWorkspaceConfiguration(env)?.portalMembership).toBe(false);
    expect(hostedWorkspaceConfiguration({ ...env, ASTER_ADMIN_MEMBERSHIP: "portal" })?.portalMembership).toBe(true);
    expect(hostedWorkspaceConfiguration({ ...env, ASTER_ADMIN_MEMBERSHIP: "local" })?.portalMembership).toBe(false);
    for (const patch of [{ ASTER_ADMIN_URL: "" }, { ASTER_PUBLIC_URL: "http://acme.example.test" }, { ASTER_ADMIN_WORKSPACE: "" }, { ASTER_ADMIN_MEMBERSHIP: "PORTAL" }]) {
      expect(hostedWorkspaceConfiguration({ ...env, ASTER_ADMIN_MEMBERSHIP: "portal", ...patch })).toBeNull();
    }
    const dir = mkdtempSync(join(tmpdir(), "omb-edition-"));
    onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
    const invalid = { ASTER_ADMIN_MEMBERSHIP: "portal" };
    const sessions = new SessionRegistry({ file: join(dir, "sessions.json"), portalMembership: hostedWorkspaceConfiguration(invalid)?.portalMembership === true });
    const issued = sessions.issuePortal({ email: "member@example.test", grant: "g".repeat(43), scopes: ["client"] });
    expect(sessions.authenticate(issued.token)).toBeNull();
  });
});
