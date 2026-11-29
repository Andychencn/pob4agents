# `@pob4agents/data-pipeline`

Offline Trade2 metadata snapshot pipeline, structural fingerprinter, and schema-drift detector for PoE2 (`intl`, `tw`, `cn`).

## Contents

- `fixtures/trade2_meta/`: Trimmed public snapshots of `/api/trade2/data/{leagues,items,stats}` across `intl`, `tw`, and `cn`, plus `drifted_1_0/` simulated `1.0` schema-drift fixtures (18 JSON files total).
- `src/snapshot.ts` & `src/fetch_trade2_snapshot.ts`: Zero-cookie public Trade2 metadata fetcher and deterministic trimmer.
- `src/fingerprint.ts` & `src/check_drift.ts`: Offline SHA-256 structural fingerprinter and baseline-vs-candidate schema-drift detector verifying tablet bases, `stat_id` sets, and normative semantic intent resolution.

## Usage

```bash
# Inspect baseline snapshot fingerprint & verify zero broken semantic intents
node tools/data-pipeline/dist/src/check_drift.js

# Verify deterministic drift detection against drifted_1_0 fixtures
node tools/data-pipeline/dist/src/check_drift.js \
  --baseline tools/data-pipeline/fixtures/trade2_meta \
  --candidate tools/data-pipeline/fixtures/trade2_meta/drifted_1_0 \
  --expect-drift
```
