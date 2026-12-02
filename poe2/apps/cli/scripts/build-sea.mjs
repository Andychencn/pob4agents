// SPDX-License-Identifier: GPL-3.0-only
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { resolveKoffiAddonPath } from "@pob4agents/lua-bridge";
import { build } from "esbuild";
import { inject } from "postject";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const APP_ROOT = path.resolve(__dirname, "..");
const REPO_ROOT = path.resolve(APP_ROOT, "..", "..");
const SEA_DIST = path.join(APP_ROOT, "dist", "sea");
const SEA_ASSETS_DIST = path.join(SEA_DIST, "assets");
const SEA_SSOT_DIST = path.join(SEA_ASSETS_DIST, "ssot");
const SEA_MANIFEST_PATH = path.join(APP_ROOT, "sea-assets.json");

function loadSeaManifest() {
  const raw = JSON.parse(fs.readFileSync(SEA_MANIFEST_PATH, "utf8"));
  if (!raw || typeof raw !== "object" || !Array.isArray(raw.skills)) {
    throw new Error(`Invalid sea-assets.json manifest at ${SEA_MANIFEST_PATH}`);
  }
  const skills = raw.skills.filter((item) => typeof item === "string" && item.length > 0);
  const ssot = raw.ssot && typeof raw.ssot === "object" ? raw.ssot : {};
  return { skills, ssot };
}

function copyFilteredDir(srcDir, destDir, predicate, recursive = false) {
  if (!fs.existsSync(srcDir) || !fs.statSync(srcDir).isDirectory()) {
    throw new Error(`Missing required SSOT source directory: ${srcDir}`);
  }
  fs.mkdirSync(destDir, { recursive: true });
  const copied = [];
  const entries = fs.readdirSync(srcDir, { withFileTypes: true });
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    const srcAbs = path.join(srcDir, entry.name);
    const destAbs = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      if (recursive) {
        copied.push(...copyFilteredDir(srcAbs, destAbs, predicate, true));
      }
      continue;
    }
    if (entry.isFile() && predicate(entry.name)) {
      fs.copyFileSync(srcAbs, destAbs);
      copied.push(path.relative(SEA_SSOT_DIST, destAbs).replace(/\\/g, "/"));
    }
  }
  return copied;
}

function stageSsotRuntimeAssets(ssotCfg) {
  fs.mkdirSync(SEA_SSOT_DIST, { recursive: true });

  // 1. Lua scripts: oracle/src/pob2_cli/lua/*.lua -> dist/sea/assets/ssot/lua/
  const luaRel = typeof ssotCfg.lua === "string" ? ssotCfg.lua : "oracle/src/pob2_cli/lua";
  const luaSrc = path.join(REPO_ROOT, ...luaRel.split("/"));
  const luaDest = path.join(SEA_SSOT_DIST, "lua");
  const luaFiles = copyFilteredDir(luaSrc, luaDest, (name) => name.toLowerCase().endsWith(".lua"));

  // 2. Data files: oracle/src/pob2_cli/data/*.{json,json.gz} + CHANGELOG.md -> dist/sea/assets/ssot/data/
  const dataRel = typeof ssotCfg.data === "string" ? ssotCfg.data : "oracle/src/pob2_cli/data";
  const dataSrc = path.join(REPO_ROOT, ...dataRel.split("/"));
  const dataDest = path.join(SEA_SSOT_DIST, "data");
  const dataFiles = copyFilteredDir(dataSrc, dataDest, (name) => {
    const low = name.toLowerCase();
    return low.endsWith(".json") || low.endsWith(".json.gz") || name === "CHANGELOG.md";
  });

  // 3. Trade2 metadata fixtures (including drifted_1_0/ subdir) -> dist/sea/assets/ssot/trade2_meta/
  const metaRel =
    typeof ssotCfg.trade2_meta === "string"
      ? ssotCfg.trade2_meta
      : "tools/data-pipeline/fixtures/trade2_meta";
  const metaSrc = path.join(REPO_ROOT, ...metaRel.split("/"));
  const metaDest = path.join(SEA_SSOT_DIST, "trade2_meta");
  const metaFiles = copyFilteredDir(
    metaSrc,
    metaDest,
    (name) => name.toLowerCase().endsWith(".json"),
    true,
  );

  // 4. Workloads (relic_pool_45.json) & Builds (waystone_bricks.json) -> dist/sea/assets/ssot/{workloads,builds}/
  const singleFileSpecs = Array.isArray(ssotCfg.files)
    ? ssotCfg.files
    : [
        {
          src: "tools/golden-parity/fixtures/workloads/relic_pool_45.json",
          dest: "workloads/relic_pool_45.json",
        },
        {
          src: "tools/golden-parity/fixtures/builds/waystone_bricks.json",
          dest: "builds/waystone_bricks.json",
        },
      ];
  const workloadAndBuildFiles = [];
  for (const spec of singleFileSpecs) {
    if (!spec || typeof spec.src !== "string" || typeof spec.dest !== "string") {
      continue;
    }
    const srcAbs = path.join(REPO_ROOT, ...spec.src.split("/"));
    if (!fs.existsSync(srcAbs) || !fs.statSync(srcAbs).isFile()) {
      throw new Error(`Missing required SSOT fixture file: ${spec.src}`);
    }
    const destAbs = path.join(SEA_SSOT_DIST, ...spec.dest.split("/"));
    fs.mkdirSync(path.dirname(destAbs), { recursive: true });
    fs.copyFileSync(srcAbs, destAbs);
    workloadAndBuildFiles.push(spec.dest);
  }

  // Mandatory post-staging completeness check across ALL 4 SSOT asset groups
  const requiredStaged = [
    "lua/headless_runner.lua",
    "data/mechanics_facts.json",
    "data/modsview_weights.json.gz",
    "data/rune_instill_catalog.json.gz",
    "data/poe2_en_bases.json.gz",
    "data/poe2_craft_l10n.json.gz",
    "data/CHANGELOG.md",
    "trade2_meta/intl_leagues.json",
    "trade2_meta/intl_items.json",
    "trade2_meta/intl_stats.json",
    "trade2_meta/tw_leagues.json",
    "trade2_meta/tw_items.json",
    "trade2_meta/tw_stats.json",
    "trade2_meta/cn_leagues.json",
    "trade2_meta/cn_items.json",
    "trade2_meta/cn_stats.json",
    "trade2_meta/drifted_1_0/intl_stats.json",
    "workloads/relic_pool_45.json",
    "builds/waystone_bricks.json",
  ];
  const missingStaged = requiredStaged.filter(
    (rel) => !fs.existsSync(path.join(SEA_SSOT_DIST, ...rel.split("/"))),
  );
  if (
    missingStaged.length > 0 ||
    luaFiles.length === 0 ||
    dataFiles.length === 0 ||
    metaFiles.length === 0 ||
    workloadAndBuildFiles.length < 2
  ) {
    throw new Error(
      `Incomplete SEA SSOT asset staging under ${SEA_SSOT_DIST}; missing: ${missingStaged.join(", ") || "empty asset group"}`,
    );
  }

  return {
    lua: luaFiles.length,
    data: dataFiles.length,
    trade2Meta: metaFiles.length,
    workloadsAndBuilds: workloadAndBuildFiles.length,
    totalFiles:
      luaFiles.length + dataFiles.length + metaFiles.length + workloadAndBuildFiles.length,
  };
}

function stageSeaAssets() {
  fs.rmSync(SEA_ASSETS_DIST, { recursive: true, force: true });
  fs.mkdirSync(SEA_ASSETS_DIST, { recursive: true });

  const seaAssetsMap = {};
  const bundledFiles = [];

  // Stage and register workspace-root skill/** SSOT (without copying into tracked folders)
  const manifest = loadSeaManifest();
  for (const relPosix of manifest.skills) {
    const srcAbs = path.join(REPO_ROOT, ...relPosix.split("/"));
    if (!fs.existsSync(srcAbs)) {
      throw new Error(`Missing repo-root SSOT skill asset: ${relPosix}`);
    }
    const stagedAbs = path.join(SEA_ASSETS_DIST, ...relPosix.split("/"));
    fs.mkdirSync(path.dirname(stagedAbs), { recursive: true });
    fs.copyFileSync(srcAbs, stagedAbs);
    seaAssetsMap[relPosix] = stagedAbs;
    bundledFiles.push(relPosix);
  }

  // The GPL text and attribution ship next to the binary, outside the blob, so they stay readable.
  for (const [src, name] of [
    [path.join(REPO_ROOT, "LICENSE"), "LICENSE"],
    [path.join(REPO_ROOT, "oracle", "ATTRIBUTION.md"), "ATTRIBUTION.md"],
  ]) {
    if (!fs.existsSync(src)) {
      throw new Error(`build-sea: missing ${src}`);
    }
    fs.mkdirSync(SEA_DIST, { recursive: true });
    fs.copyFileSync(src, path.join(SEA_DIST, name));
  }

  // Stage and register SSOT CHANGELOG.md if present
  const changelogSrc = path.join(REPO_ROOT, "oracle", "src", "pob2_cli", "data", "CHANGELOG.md");
  if (fs.existsSync(changelogSrc)) {
    const stagedChangelog = path.join(SEA_ASSETS_DIST, "CHANGELOG.md");
    fs.copyFileSync(changelogSrc, stagedChangelog);
    seaAssetsMap["CHANGELOG.md"] = stagedChangelog;
    bundledFiles.push("CHANGELOG.md");
  }

  // Stage ALL 4 runtime SSOT asset groups into dist/sea/assets/ssot/
  const ssotSummary = stageSsotRuntimeAssets(manifest.ssot);

  return { seaAssetsMap, bundledFiles, ssotSummary };
}

function locateKoffiNativeAddon() {
  const fromBridge = resolveKoffiAddonPath();
  if (fromBridge && fs.existsSync(fromBridge)) {
    return fromBridge;
  }
  const pkgName = `koffi-${process.platform}-${process.arch}`;
  const triplet = `${process.platform}_${process.arch}`;
  const pnpmDir = path.join(REPO_ROOT, "node_modules", ".pnpm");
  if (fs.existsSync(pnpmDir)) {
    const prefix = `@koromix+${pkgName}@`;
    for (const entry of fs.readdirSync(pnpmDir)) {
      if (!entry.startsWith(prefix)) {
        continue;
      }
      const candidate = path.join(
        pnpmDir,
        entry,
        "node_modules",
        "@koromix",
        pkgName,
        triplet,
        "koffi.node",
      );
      if (fs.existsSync(candidate)) {
        return candidate;
      }
    }
  }
  return undefined;
}

async function main() {
  fs.mkdirSync(SEA_DIST, { recursive: true });

  const bundlePath = path.join(SEA_DIST, "cli.cjs");
  await build({
    entryPoints: [path.join(APP_ROOT, "src", "cli", "index.ts")],
    bundle: true,
    platform: "node",
    target: "node26",
    format: "cjs",
    minify: true,
    external: ["koffi"],
    outfile: bundlePath,
  });

  const workerBundlePath = path.join(SEA_DIST, "cpu_worker.cjs");
  await build({
    entryPoints: [path.join(APP_ROOT, "src", "workers", "cpu_worker.ts")],
    bundle: true,
    platform: "node",
    target: "node26",
    format: "cjs",
    minify: true,
    outfile: workerBundlePath,
  });

  const koffiAddonSrc = locateKoffiNativeAddon();
  if (!koffiAddonSrc || !fs.existsSync(koffiAddonSrc)) {
    throw new Error(
      `Native koffi addon not found for ${process.platform}-${process.arch}. Run 'pnpm install' first.`,
    );
  }
  const koffiDistPath = path.join(SEA_DIST, "koffi.node");
  fs.copyFileSync(koffiAddonSrc, koffiDistPath);

  const { seaAssetsMap, bundledFiles, ssotSummary } = stageSeaAssets();

  const seaBlobPath = path.join(SEA_DIST, "sea-prep.blob");
  const seaConfigPath = path.join(SEA_DIST, "sea-config.json");
  const seaConfig = {
    main: bundlePath,
    output: seaBlobPath,
    disableExperimentalSEAWarning: true,
    useSnapshot: false,
    useCodeCache: true,
    assets: seaAssetsMap,
  };
  fs.writeFileSync(seaConfigPath, `${JSON.stringify(seaConfig, null, 2)}\n`, "utf8");

  execFileSync(process.execPath, ["--experimental-sea-config", seaConfigPath], {
    cwd: APP_ROOT,
    stdio: "inherit",
    windowsHide: true,
  });

  const exeName = process.platform === "win32" ? "pob2.exe" : "pob2";
  const exePath = path.join(SEA_DIST, exeName);
  fs.copyFileSync(process.execPath, exePath);

  // macOS kills a Mach-O whose signature no longer matches its contents, and
  // Node only looks for the blob in the NODE_SEA segment there, so strip the
  // copied node signature, inject into that segment, then ad-hoc re-sign.
  const isMac = process.platform === "darwin";
  if (isMac) {
    execFileSync("codesign", ["--remove-signature", exePath], { stdio: "inherit" });
  }

  const blobData = fs.readFileSync(seaBlobPath);
  await inject(exePath, "NODE_SEA_BLOB", blobData, {
    sentinelFuse: "NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2",
    overwrite: true,
    ...(isMac ? { machoSegmentName: "NODE_SEA" } : {}),
  });

  if (isMac) {
    execFileSync("codesign", ["--sign", "-", exePath], { stdio: "inherit" });
  }

  fs.unlinkSync(seaBlobPath);
  fs.unlinkSync(seaConfigPath);

  const probe = execFileSync(exePath, ["--version", "--json"], {
    encoding: "utf8",
    windowsHide: true,
  }).trim();

  const files = [exeName, "cli.cjs", "cpu_worker.cjs", "koffi.node"].map((name) => {
    const st = fs.statSync(path.join(SEA_DIST, name));
    return { name, bytes: st.size, mb: Number((st.size / (1024 * 1024)).toFixed(2)) };
  });

  process.stdout.write(
    `${JSON.stringify({ ok: true, sea: true, probe, bundledAssets: bundledFiles, ssotAssets: ssotSummary, files }, null, 2)}\n`,
  );
}

main().catch((err) => {
  process.stderr.write(
    `SEA build failed: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}\n`,
  );
  process.exit(1);
});
