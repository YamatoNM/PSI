// Runs on `npm install` (via the "prepare" script). Points git at the
// versioned hooks in .githooks/. Works on Windows, macOS and Linux.
// Skipped silently when the folder is not a git checkout (e.g. a zip download).
import { execSync } from "node:child_process";

try {
  execSync("git rev-parse --git-dir", { stdio: "ignore" });
  execSync("git config core.hooksPath .githooks", { stdio: "ignore" });
  console.log("git hooks enabled (.githooks)");
} catch {
  console.log("not a git checkout, skipping git hook setup");
}
