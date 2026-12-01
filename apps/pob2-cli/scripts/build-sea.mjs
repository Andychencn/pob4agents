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
const SEA_MANIFEST_PATH = path.join(APP_ROOT, "sea-assets.json");

function loadDeclaredSkillRelPaths() {
  const raw = JSON.parse(fs.readFileSync(SEA_MANIFEST_PATH, "utf8"));
  if (!raw || typeof raw !== "object" || !Array.isArray(raw.skills)) {
    throw new Error(`Invalid sea-assets.json manifest at ${SEA_MANIFEST_PATH}`);
  }
  return raw.skills.filter((item) => typeof item === "string" && item.length > 0);
}

function stageSeaAssets() {
  fs.rmSync(SEA_ASSETS_DIST, { recursive: true, force: true });
  fs.mkdirSync(SEA_ASSETS_DIST, { recursive: true });

  const seaAssetsMap = {};
  const bundledFiles = [];

  // Stage and register repo-root skills/pob2/** SSOT (without copying into tracked folders)
  const skillRelPaths = loadDeclaredSkillRelPaths();
  for (const relPosix of skillRelPaths) {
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

  // Stage and register SSOT CHANGELOG.md if present
  const changelogSrc = path.join(
    REPO_ROOT,
    "python",
    "pob2_cli",
    "src",
    "pob2_cli",
    "data",
    "CHANGELOG.md",
  );
  if (fs.existsSync(changelogSrc)) {
    const stagedChangelog = path.join(SEA_ASSETS_DIST, "CHANGELOG.md");
    fs.copyFileSync(changelogSrc, stagedChangelog);
    seaAssetsMap["CHANGELOG.md"] = stagedChangelog;
    bundledFiles.push("CHANGELOG.md");
  }

  return { seaAssetsMap, bundledFiles };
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
    target: "node22",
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
    target: "node22",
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

  const { seaAssetsMap, bundledFiles } = stageSeaAssets();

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

  const blobData = fs.readFileSync(seaBlobPath);
  await inject(exePath, "NODE_SEA_BLOB", blobData, {
    sentinelFuse: "NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2",
    overwrite: true,
  });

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
    `${JSON.stringify({ ok: true, sea: true, probe, bundledAssets: bundledFiles, files }, null, 2)}\n`,
  );
}

main().catch((err) => {
  process.stderr.write(
    `SEA build failed: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}\n`,
  );
  process.exit(1);
});
