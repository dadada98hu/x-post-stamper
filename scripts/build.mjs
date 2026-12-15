#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const ROOT = path.resolve(import.meta.dirname, "..");
const SRC = path.join(ROOT, "src");
const DIST = path.join(ROOT, "dist");
const PKG = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
const TARGETS = ["chrome", "firefox", "safari"];
const COPY_DIRS = ["shared", "background", "content", "popup", "options", "icons"];
const shouldZip = process.argv.includes("--zip");

function copyRecursive(srcDir, destDir) {
  fs.mkdirSync(destDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    if (entry.name.startsWith(".") || entry.name.endsWith(".local.js")) continue;
    const from = path.join(srcDir, entry.name);
    const to = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      copyRecursive(from, to);
    } else {
      fs.copyFileSync(from, to);
    }
  }
}

fs.rmSync(DIST, { recursive: true, force: true });
fs.mkdirSync(DIST, { recursive: true });

for (const target of TARGETS) {
  const outDir = path.join(DIST, target);
  fs.mkdirSync(outDir, { recursive: true });

  for (const sub of COPY_DIRS) {
    copyRecursive(path.join(SRC, sub), path.join(outDir, sub));
  }

  const manifestPath = path.join(SRC, "manifests", `${target}.json`);
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  manifest.version = PKG.version;
  fs.writeFileSync(path.join(outDir, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");

  console.log(`[build] built dist/${target} (v${manifest.version})`);

  if (shouldZip) {
    const zipName = `x-post-stamper-v${PKG.version}-${target}.zip`;
    const zipPath = path.join(DIST, zipName);
    execFileSync("zip", ["-rq", zipPath, "."], { cwd: outDir });
    console.log(`[build] packaged dist/${zipName}`);
  }
}
