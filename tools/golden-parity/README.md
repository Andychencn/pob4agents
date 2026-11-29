# `@pob4agents/golden-parity`

Golden contract & parity harness comparing the **Python Oracle (`python/pob2_cli`)** against the **TypeScript CLI (`apps/pob2-cli`)**.

## Contents

- `CONTRACT.md`: Normative CLI flags, JSON envelope, error codes, Gate 1 daemon, Gate 2 tablet, and Gate 3 regex contracts.
- `WORKLOAD_SPEC.md`: Deterministic S1 Craft MDP, S2 Sekhema Relic 2D Exact-Cover, S3B Heavy Daemon, and S4 Chaos/Drift validation specifications.
- `fixtures/builds/`: Risky build summary & 3-realm Waystone brick mod pool.
- `fixtures/tablets/`: EN/TW/CN Ctrl+C tablet fixtures and `manifest.json` expected assertions.
- `fixtures/workloads/`: `craft_cases.json`, `relic_pool_45.json`, and 20-case `chaos_payloads.json`.
- `src/oracle.ts`: Python Oracle (`python/pob2_cli`) and TypeScript CLI (`apps/pob2-cli`) discovery, isolated `POB2_*` env builder, and process runner.
- `src/comparator.ts`: Structural JSON diff comparator with numeric tolerance support plus contract assertions (`validateGteRegex`, `validateTabletInspectCase`, `validateWaystoneRegex`).
- `src/run_parity.ts`: CLI parity runner (`--suite fixtures|smoke|all`).

## Usage

```bash
# Offline fixture integrity verification
node tools/golden-parity/dist/src/run_parity.js --suite fixtures

# Smoke parity between Python Oracle and TypeScript CLI
node tools/golden-parity/dist/src/run_parity.js --suite smoke
```
