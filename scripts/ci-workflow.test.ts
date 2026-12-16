import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

const readWorkflow = (name: string) => parse(readFileSync(new URL(`../.github/workflows/${name}`, import.meta.url), "utf8"));
const workflow = readWorkflow("ci.yml");
const full = readWorkflow("ci-full.yml");
const requiredRuntimeJobs = ["vitest"];
type Job = { "runs-on": string; needs?: unknown; if?: string; strategy?: { matrix?: { os?: string[] } }; steps: { run?: string; uses?: string }[] };

function runGate(needs: Record<string, unknown>) {
  // Execute the actual gate, not a duplicate of its success/failure logic.
  const command = workflow.jobs.gate.steps[0].run as string;
  const script = command.match(/node --input-type=module -e '([\s\S]+)'/);
  expect(script).not.toBeNull();
  const check = spawnSync(process.execPath, ["--input-type=module", "-e", script![1]], {
    env: { ...process.env, NEEDS: JSON.stringify(needs) },
    encoding: "utf8",
    timeout: 5_000,
  });
  expect(check.error).toBeUndefined();
  return check;
}

function gateNeeds(runtime: string) {
  return {
    static: { result: "success", outputs: { runtime } },
    ...Object.fromEntries(requiredRuntimeJobs.map((job) => [job, { result: runtime === "true" ? "success" : "skipped" }])),
  };
}

describe("CI concurrency", () => {
  it("supersedes old PR checks but lets every main and merge-queue run finish", () => {
    expect(workflow.on.push.branches).toEqual(["main"]);
    expect(workflow.on).toHaveProperty("merge_group");
    expect(workflow.concurrency["cancel-in-progress"]).toBe("${{ github.event_name == 'pull_request' }}");
  });

  it("gives each main commit, PR and merge-queue entry its own group", () => {
    expect(workflow.concurrency.group).toBe(
      "ci-${{ github.event_name == 'merge_group' && github.event.merge_group.head_ref || github.event_name == 'push' && github.sha || github.ref }}",
    );
  });

  it("stops a closed PR's run by joining ci.yml's PR group", () => {
    const stop = readWorkflow("ci-stop-closed.yml");
    expect(stop.on).toEqual({ pull_request: { types: ["closed"] } });
    expect(stop.concurrency).toEqual({ group: "ci-${{ github.ref }}", "cancel-in-progress": true });
    // For pull_request events ci.yml's group expression reduces to github.ref.
    expect(workflow.concurrency.group.endsWith("|| github.ref }}")).toBe(true);
    expect(stop.permissions).toEqual({});
  });

  it("allows cancelled summary jobs to stop without skipping failure reporting", () => {
    expect(workflow.jobs.gate.if).toBe("${{ !cancelled() }}");
    expect(workflow.jobs.gate.needs).toEqual(["static", ...requiredRuntimeJobs]);
  });

  it("schedules one read-only final gate over the test shards", () => {
    expect(workflow.jobs.gate.name).toBe("CI");
    expect(workflow.jobs.gate.strategy).toBeUndefined();
    expect(workflow.permissions).toEqual({ contents: "read" });
    expect(workflow.jobs.vitest.strategy.matrix).toEqual({ shard: [1, 2, 3, 4] });
  });

  it("keeps automatic CI on Linux and free of installer builds", () => {
    expect(Object.keys(workflow.jobs)).toEqual(["static", "vitest", "gate"]);
    for (const job of Object.values(workflow.jobs) as Job[]) {
      expect(job["runs-on"]).toBe("ubuntu-latest");
      for (const step of job.steps) {
        expect(step.run ?? "").not.toMatch(/package:|electron-builder|gradlew|xcodebuild/);
        expect(step.uses ?? "").not.toContain("upload-artifact");
      }
    }
  });

  it("keeps every other platform check runnable by hand", () => {
    expect(full.on).toEqual({ workflow_dispatch: null });
    expect(full.permissions).toEqual({ contents: "read" });
    expect(full.jobs.vitest.strategy.matrix).toEqual({ os: ["macos-latest", "windows-latest"], shard: [1, 2, 3, 4] });
    expect(Object.keys(full.jobs)).toEqual(expect.arrayContaining([
      "behavior-evals", "packaged-server", "windows-cua", "electron-smokes", "package-linux", "ios", "android",
    ]));
    for (const job of Object.values(full.jobs) as Job[]) {
      expect(job.needs).toBeUndefined();
      expect(job.if).toBeUndefined();
    }
  });

  it("never builds installers or deploys on a push", () => {
    for (const name of ["release.yml", "package-win.yml", "package-linux.yml", "deploy-composio-broker.yml"]) {
      expect(Object.keys(readWorkflow(name).on), name).toEqual(["workflow_dispatch"]);
    }
    expect(readWorkflow("deploy-composio-broker.yml").jobs["deploy-composio-broker"].if).toBe("github.ref == 'refs/heads/main'");
  });

  it("makes a release wait for its commit's CI gate before any draft", () => {
    const release = readWorkflow("release.yml");
    expect(release.jobs.assemble.needs).toContain("ci");
    expect(release.jobs.ci.needs).toBe("prepare");
    const wait = release.jobs.ci.steps[0];
    expect(wait.if).toBe("${{ !inputs.ship_without_ci }}");
    expect(wait.run).toContain("actions/workflows/ci.yml/runs?head_sha=$SHA");
    expect(wait.run).toContain(`select(.name == "${workflow.jobs.gate.name}")`);
    expect(wait.run).toContain('[ "$gate" = success ] && exit 0');
  });

  it.each(requiredRuntimeJobs)("fails closed for every required %s outcome", (job) => {
    for (const result of ["success", "failure", "cancelled", "skipped"]) {
      const check = runGate({ ...gateNeeds("true"), [job]: { result } });
      expect(check.status, check.stderr).toBe(result === "success" ? 0 : 1);
    }
  });

  it("accepts only deliberately unselected jobs on docs-only PRs", () => {
    expect(runGate(gateNeeds("false")).status).toBe(0);
    for (const result of ["success", "failure", "cancelled"]) {
      expect(runGate({ ...gateNeeds("false"), vitest: { result } }).status).toBe(1);
    }
  });

  it("rejects failed preflight and missing or malformed selection", () => {
    for (const result of ["failure", "cancelled", "skipped"]) {
      expect(runGate({ ...gateNeeds("false"), static: { result, outputs: { runtime: "false" } } }).status).toBe(1);
    }
    for (const runtime of ["", "yes", "TRUE"]) expect(runGate(gateNeeds(runtime)).status).toBe(1);
    expect(runGate({ ...gateNeeds("false"), static: { result: "success", outputs: {} } }).status).toBe(1);
  });

  it("always starts the workflow and validates selection and docs before fanout", () => {
    expect(workflow.on.pull_request).toBeNull();
    expect(workflow.jobs.static.if).toBeUndefined();
    expect(workflow.jobs.static.steps[0].with["fetch-depth"]).toBe(0);
    expect(workflow.jobs.static.steps.find((step: { id?: string }) => step.id === "scope").run).toBe("node scripts/ci-scope.mjs");
    expect(workflow.jobs.static.outputs).toEqual({ runtime: "${{ steps.scope.outputs.runtime }}" });
    expect(workflow.jobs.static.steps.some((step: { run?: string }) =>
      step.run === "pnpm exec vitest run scripts/ci-scope.test.ts scripts/ci-workflow.test.ts scripts/testing/verification-docs.test.ts",
    )).toBe(true);
    expect(workflow.jobs.vitest.needs).toBe("static");
    expect(workflow.jobs.vitest.if).toBe("needs.static.outputs.runtime == 'true'");
  });

  it("keeps the redundant Windows workflow available only for manual debugging", () => {
    const smoke = readWorkflow("shared-terminal-smoke.yml");
    expect(smoke.on).toEqual({ workflow_dispatch: null });
    const commands = smoke.jobs.windows.steps.map((step: { run?: string }) => step.run);
    expect(commands).toContain("node --test electron/shared-computer-access.node-test.mjs");
    expect(commands).toContain("pnpm exec vitest run server/shared-computers.e2e.test.ts");
  });
});
