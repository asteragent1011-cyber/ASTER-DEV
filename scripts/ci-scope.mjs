import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** Whether a change needs the test suite. Anything unreadable does. */
export function needsRuntimeChecks(files) {
  if (!Array.isArray(files) || files.length === 0) return true;
  return files.some((file) =>
    typeof file !== "string"
    || file.split("/").some((part) => !part || part === "." || part === "..")
    || !/^(?:[^/]+\.md|docs\/.+\.md|\.github\/FUNDING\.yml)$/.test(file));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let runtime = true;
  if (process.env.GITHUB_EVENT_NAME === "pull_request") {
    try {
      const { pull_request: pr } = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, "utf8"));
      const base = pr?.base?.sha;
      const head = pr?.head?.sha;
      if (![base, head].every((sha) => typeof sha === "string" && /^[a-f\d]{40}(?:[a-f\d]{24})?$/i.test(sha))) {
        throw new Error("Missing or invalid pull request commit SHAs");
      }
      // Disabling rename detection retains both old and new paths, including deletions.
      const diff = execFileSync("git", ["diff", "--name-only", "--no-renames", "-z", `${base}...${head}`, "--"], {
        encoding: "utf8",
        timeout: 30_000,
        stdio: ["ignore", "pipe", "pipe"],
      });
      if (!diff || !diff.endsWith("\0")) throw new Error("Empty or invalid changed-path output");
      runtime = needsRuntimeChecks(diff.slice(0, -1).split("\0"));
    } catch (error) {
      console.warn(`CI scope: using all checks because the pull request diff is unavailable: ${error.message}`);
    }
  }
  appendFileSync(process.env.GITHUB_OUTPUT, `runtime=${runtime}\n`);
}
