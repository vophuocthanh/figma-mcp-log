#!/usr/bin/env node
// Run the Go binary from the platform package npm installed next to this one
// (figma-mcp-log-<os>-<cpu>, an optionalDependency) — NO network/GitHub download.
// stdout is the MCP transport → all wrapper logs go to stderr.
"use strict";
const { spawnSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

const plat = process.platform; // darwin | linux | win32
const arch = process.arch; // x64 | arm64
function fail(m) {
  process.stderr.write(`figma-mcp-log: ${m}\n`);
  process.exit(1);
}
if (!["x64", "arm64"].includes(arch) || !["darwin", "linux", "win32"].includes(plat))
  fail(`unsupported platform: ${plat}/${arch}`);

// Subcommand: install-plugin — extract the plugin into a VISIBLE folder (no leading dot)
// and open that folder so the user sees manifest.json right away.
if (process.argv[2] === "install-plugin") {
  const srcDir = path.join(__dirname, "plugin");
  const destDir = path.join(os.homedir(), "figma-mcp-log-plugin");
  fs.mkdirSync(destDir, { recursive: true });
  for (const f of ["code.js", "ui.html", "manifest.json"])
    fs.copyFileSync(path.join(srcDir, f), path.join(destDir, f));

  process.stdout.write(
    "\n✅ Figma plugin ready.\n\n" +
      "In Figma Desktop → Plugins → Development → Import plugin from manifest…\n" +
      "and select this file:\n\n" +
      "   " +
      path.join(destDir, "manifest.json") +
      "\n\n",
  );

  // Open the folder in the file manager (best-effort; ignore errors).
  const opener =
    plat === "darwin" ? "open" : plat === "windows" ? "explorer" : "xdg-open";
  try {
    spawnSync(opener, [destDir], { stdio: "ignore", detached: true });
  } catch (_) {}
  process.exit(0);
}

const platPkg = `figma-mcp-log-${plat}-${arch}`;
let binPath;
try {
  binPath = path.join(
    path.dirname(require.resolve(`${platPkg}/package.json`)),
    plat === "win32" ? "figma-mcp.exe" : "figma-mcp",
  );
} catch (_) {
  fail(
    `${platPkg} is not installed. npm may have skipped optional dependencies: ` +
      "reinstall without --no-optional / --omit=optional, or clear the npx cache (rm -rf ~/.npm/_npx).",
  );
}
try {
  fs.chmodSync(binPath, 0o755);
} catch (_) {}
const r = spawnSync(binPath, process.argv.slice(2), { stdio: "inherit" });
if (r.error) fail(`failed to start server: ${r.error.message}`);
process.exit(r.status === null ? 1 : r.status);
