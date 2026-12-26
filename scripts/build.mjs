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

function stripQueryAndHash(relPath) {
  return String(relPath || "").split(/[?#]/, 1)[0];
}

function collectManifestAssetPaths(manifest) {
  const paths = [];
  if (manifest.background?.service_worker) paths.push(manifest.background.service_worker);
  if (Array.isArray(manifest.background?.scripts)) paths.push(...manifest.background.scripts);
  if (manifest.options_ui?.page) paths.push(manifest.options_ui.page);
  if (manifest.action?.default_popup) paths.push(manifest.action.default_popup);
  if (typeof manifest.action?.default_icon === "string") {
    paths.push(manifest.action.default_icon);
  } else if (manifest.action?.default_icon && typeof manifest.action.default_icon === "object") {
    paths.push(...Object.values(manifest.action.default_icon));
  }
  if (manifest.icons && typeof manifest.icons === "object") {
    paths.push(...Object.values(manifest.icons));
  }
  for (const cs of manifest.content_scripts || []) {
    if (Array.isArray(cs.js)) paths.push(...cs.js);
    if (Array.isArray(cs.css)) paths.push(...cs.css);
  }
  return Array.from(new Set(paths.map(stripQueryAndHash).filter(Boolean)));
}

function assertExistingFile(resolvedOut, baseDir, relPath, target, sourceLabel) {
  const cleanRel = stripQueryAndHash(relPath).trim();
  if (!cleanRel || /^(?:https?:|data:|mailto:|#|chrome:|moz-extension:)/i.test(cleanRel)) return null;
  const absPath = path.resolve(baseDir, cleanRel);
  if (!absPath.startsWith(resolvedOut + path.sep) || !fs.existsSync(absPath) || !fs.statSync(absPath).isFile()) {
    throw new Error(`[build] Missing ${sourceLabel} asset for ${target}: ${relPath}`);
  }
  return absPath;
}

function verifySecondaryReferences(resolvedOut, absPath, target) {
  const ext = path.extname(absPath).toLowerCase();
  const baseDir = path.dirname(absPath);
  if (ext === ".html") {
    const html = fs.readFileSync(absPath, "utf8");
    for (const m of html.matchAll(/<(?:script[^>]+src|link[^>]+href)="([^"]+)"/gi)) {
      assertExistingFile(resolvedOut, baseDir, m[1], target, path.relative(resolvedOut, absPath));
    }
  } else if (ext === ".js") {
    const js = fs.readFileSync(absPath, "utf8");
    for (const call of js.matchAll(/\bimportScripts\s*\(([\s\S]*?)\)/g)) {
      for (const arg of call[1].matchAll(/["']([^"']+)["']/g)) {
        assertExistingFile(resolvedOut, baseDir, arg[1], target, path.relative(resolvedOut, absPath));
      }
    }
  }
}

function verifyManifestAssets(outDir, manifest, target) {
  const resolvedOut = path.resolve(outDir);
  for (const relPath of collectManifestAssetPaths(manifest)) {
    const absPath = assertExistingFile(resolvedOut, resolvedOut, relPath, target, "manifest");
    if (absPath) verifySecondaryReferences(resolvedOut, absPath, target);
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
