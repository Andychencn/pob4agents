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
const SEA_DIST = path.join(APP_ROOT, "dist", "sea");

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

  const koffiAddonSrc = resolveKoffiAddonPath();
  if (!koffiAddonSrc || !fs.existsSync(koffiAddonSrc)) {
    throw new Error(
      `Native koffi addon not found for ${process.platform}-${process.arch}. Run 'pnpm install' first.`,
    );
  }
  const koffiDistPath = path.join(SEA_DIST, "koffi.node");
  fs.copyFileSync(koffiAddonSrc, koffiDistPath);

  const seaBlobPath = path.join(SEA_DIST, "sea-prep.blob");
  const seaConfigPath = path.join(SEA_DIST, "sea-config.json");
  const seaConfig = {
    main: bundlePath,
    output: seaBlobPath,
    disableExperimentalSEAWarning: true,
    useSnapshot: false,
    useCodeCache: true,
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

  process.stdout.write(`${JSON.stringify({ ok: true, sea: true, probe, files }, null, 2)}\n`);
}

main().catch((err) => {
  process.stderr.write(
    `SEA build failed: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}\n`,
  );
  process.exit(1);
});
