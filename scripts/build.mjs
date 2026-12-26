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
const SKIP_SUFFIXES = [".local.js", ".map", ".bak", "~"];

if (typeof PKG.version !== "string" || !/^\d+\.\d+\.\d+(?:[-+][A-Za-z0-9.-]+)?$/.test(PKG.version)) {
  throw new Error(`[build] Invalid package.json version: ${PKG.version}`);
}

function copyRecursive(srcDir, destDir) {
  fs.mkdirSync(destDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    if (entry.name.startsWith(".") || SKIP_SUFFIXES.some((s) => entry.name.endsWith(s))) continue;
    const from = path.join(srcDir, entry.name);
    const to = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      copyRecursive(from, to);
    } else {
      fs.copyFileSync(from, to);
    }
  }
}

function collectManifestAssetPaths(manifest) {
  const paths = [];
  if (manifest.background?.service_worker) paths.push(manifest.background.service_worker);
  if (Array.isArray(manifest.background?.scripts)) paths.push(...manifest.background.scripts);
  if (manifest.options_ui?.page) paths.push(manifest.options_ui.page);
  if (manifest.action?.default_popup) paths.push(manifest.action.default_popup);
  if (manifest.action?.default_icon && typeof manifest.action.default_icon === "object") {
    paths.push(...Object.values(manifest.action.default_icon));
  }
  if (manifest.icons && typeof manifest.icons === "object") {
    paths.push(...Object.values(manifest.icons));
  }
  for (const cs of manifest.content_scripts || []) {
    if (Array.isArray(cs.js)) paths.push(...cs.js);
    if (Array.isArray(cs.css)) paths.push(...cs.css);
  }
  return Array.from(new Set(paths));
}

function verifyManifestAssets(outDir, manifest, target) {
  const resolvedOut = path.resolve(outDir);
  for (const relPath of collectManifestAssetPaths(manifest)) {
    const absPath = path.resolve(resolvedOut, relPath);
    if (!absPath.startsWith(resolvedOut + path.sep) || !fs.existsSync(absPath)) {
      throw new Error(`[build] Missing manifest asset for ${target}: ${relPath}`);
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
  verifyManifestAssets(outDir, manifest, target);

  console.log(`[build] built dist/${target} (v${manifest.version})`);

  if (shouldZip) {
    const zipName = `x-post-stamper-v${PKG.version}-${target}.zip`;
    const zipPath = path.join(DIST, zipName);
    fs.rmSync(zipPath, { force: true });
    execFileSync("zip", ["-rqX", zipPath, "."], { cwd: outDir });
    console.log(`[build] packaged dist/${zipName}`);
  }
}
