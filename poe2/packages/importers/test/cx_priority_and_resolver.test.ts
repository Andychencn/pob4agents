// SPDX-License-Identifier: GPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { computeClosedHourTs, resolveCxPriceBook } from "@pob4agents/importers";
import {
  buildCxPriceBook,
  parsePoe2ScoutPayload,
  parsePoeNinjaExchangePayload,
} from "@pob4agents/importers/pure";

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

async function withLoopbackServer(
  handler: http.RequestListener,
  fn: (baseUrl: string) => Promise<void>,
): Promise<void> {
  const server = http.createServer(handler);
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const addr = server.address();
  assert.ok(addr !== null && typeof addr === "object");
  try {
    await fn(`http://127.0.0.1:${addr.port}`);
  } finally {
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
  }
}

describe("@pob4agents/importers Live CDN CX Priority & resolveCxPriceBook", () => {
  it("enforces strict §1.4 source priority: 1st GGG CDN CX -> 2nd poe.ninja -> 3rd poe2scout -> 4th baseline", () => {
    const gggSnap = {
      markets: [
        {
          league: "Standard",
          market_pair: [
            "Metadata/Items/Currency/CurrencyModValues",
            "Metadata/Items/Currency/CurrencyAddModToRare",
          ],
          volume_traded: {
            "Metadata/Items/Currency/CurrencyModValues": 500,
            "Metadata/Items/Currency/CurrencyAddModToRare": 200000,
          },
        },
        {
          league: "Standard",
          market_pair: [
            "Metadata/Items/Currency/CurrencyCorrupt",
            "Metadata/Items/Currency/CurrencyAddModToRare",
          ],
          volume_traded: {
            "Metadata/Items/Currency/CurrencyCorrupt": 500,
            "Metadata/Items/Currency/CurrencyAddModToRare": 1000,
          },
        },
      ],
    };

    // Both poe.ninja and poe2scout quote Vaal Orb (also in GGG CX) and Annulment Orb (missing in GGG CX).
    // Only poe2scout quotes Fracturing Orb (missing in GGG CX and poe.ninja).
    const ninjaFeed = parsePoeNinjaExchangePayload({
      core: { primary: "divine", rates: { exalted: 400 } },
      items: [
        { id: "vaal", name: "Vaal Orb" },
        { id: "annul", name: "Orb of Annulment" },
      ],
      lines: [
        { id: "vaal", primaryValue: 0.05, volumePrimaryValue: 20 }, // 20 Ex (must lose to GGG CX 2 Ex!)
        { id: "annul", primaryValue: 0.06, volumePrimaryValue: 15 }, // 24 Ex (must beat poe2scout!)
      ],
    });

    const scoutFeed = parsePoe2ScoutPayload(
      {
        items: [
          { text: "Vaal Orb", currentPrice: 99, volume: 100 },
          { text: "Orb of Annulment", currentPrice: 88, volume: 100 },
          { text: "Fracturing Orb", currentPrice: 210, volume: 5 },
        ],
      },
      400,
    );

    // Pass scout BEFORE ninja intentionally: strict priority must still pick ninja over scout!
    const book = buildCxPriceBook([gggSnap], {
      league: "Standard",
      secondaryFeeds: [scoutFeed, ninjaFeed],
    });

    assert.equal(book.quotesByKey.vaal_orb?.source, "ggg_cx_api");
    assert.equal(book.pricesByKey.vaal_orb, 2);

    assert.equal(book.quotesByKey.orb_of_annulment?.source, "poe.ninja");
    assert.equal(book.pricesByKey.orb_of_annulment, 24);

    assert.equal(book.quotesByKey.fracturing_orb?.source, "poe2scout");
    assert.equal(book.pricesByKey.fracturing_orb, 210);

    assert.equal(book.quotesByKey.omen_of_whittling?.source, "baseline");
  });

  it("cascades resolveCxPriceBook: GGG fail -> poe.ninja (2nd) -> poe2scout (3rd) -> offline_baseline (4th)", async () => {
    const tmp = makeTempDir("pob2-cx-cascade-");
    let mode: "ninja_ok" | "scout_only" | "all_fail" = "ninja_ok";
    const nowMs = Date.UTC(2026, 11, 2, 10, 5, 0);
    const closed = computeClosedHourTs(nowMs);

    try {
      await withLoopbackServer(
        (req, res) => {
          const url = req.url ?? "";
          if (url.startsWith("/ggg/")) {
            res.writeHead(503);
            res.end();
            return;
          }
          if (url.startsWith("/ninja")) {
            if (mode === "ninja_ok") {
              res.writeHead(200, { "Content-Type": "application/json" });
              res.end(
                JSON.stringify({
                  core: { primary: "divine", rates: { exalted: 320 } },
                  items: [{ id: "chaos", name: "Chaos Orb" }],
                  lines: [{ id: "chaos", primaryValue: 0.05, volumePrimaryValue: 10 }],
                }),
              );
              return;
            }
            res.writeHead(502);
            res.end();
            return;
          }
          if (url.startsWith("/scout")) {
            if (mode === "scout_only") {
              res.writeHead(200, { "Content-Type": "application/json" });
              res.end(
                JSON.stringify({
                  items: [{ text: "Divine Orb", currentPrice: 360, volume: 10 }],
                }),
              );
              return;
            }
            res.writeHead(502);
            res.end();
            return;
          }
          res.writeHead(404);
          res.end();
        },
        async (baseUrl) => {
          // 1. GGG fails -> 2nd poe.ninja wins
          mode = "ninja_ok";
          const bNinja = await resolveCxPriceBook({
            league: "Standard",
            cacheDir: tmp,
            baseUrl: `${baseUrl}/ggg`,
            poeNinjaUrl: `${baseUrl}/ninja`,
            poe2ScoutUrl: `${baseUrl}/scout`,
            nowMs,
          });
          assert.equal(bNinja.divineRateEx, 320);
          assert.equal(bNinja.chaosRateEx, 16);
          assert.ok(bNinja.sourceSummary.includes("poe.ninja"));

          // 2. GGG + poe.ninja fail -> 3rd poe2scout wins
          mode = "scout_only";
          const bScout = await resolveCxPriceBook({
            league: "Standard",
            cacheDir: tmp,
            baseUrl: `${baseUrl}/ggg`,
            poeNinjaUrl: `${baseUrl}/ninja`,
            poe2ScoutUrl: `${baseUrl}/scout`,
            nowMs,
          });
          assert.equal(bScout.divineRateEx, 360);
          assert.ok(bScout.sourceSummary.includes("poe2scout"));

          // 3. All upstream fail -> 4th offline_baseline without throwing
          mode = "all_fail";
          const bFallback = await resolveCxPriceBook({
            league: "Standard",
            cacheDir: tmp,
            baseUrl: `${baseUrl}/ggg`,
            poeNinjaUrl: `${baseUrl}/ninja`,
            poe2ScoutUrl: `${baseUrl}/scout`,
            nowMs,
          });
          assert.equal(bFallback.sourceSummary, "offline_baseline");
          assert.ok(bFallback.divineRateEx > 0);
        },
      );

      // 4. Honors offline: true, POB2_OFFLINE=1, and never throws even on bad proxy URL
      const bOffline = await resolveCxPriceBook({
        league: "Standard",
        cacheDir: tmp,
        offline: true,
        nowMs,
      });
      assert.equal(bOffline.sourceSummary, "offline_baseline");
      assert.equal(closed % 3600, 0);

      const bEnvOffline = await resolveCxPriceBook({
        league: "Standard",
        cacheDir: tmp,
        env: { POB2_OFFLINE: "1" },
        nowMs,
      });
      assert.equal(bEnvOffline.sourceSummary, "offline_baseline");

      const bBadProxy = await resolveCxPriceBook({
        league: "Standard",
        cacheDir: tmp,
        proxy: "http://alice:secret@proxy:notaport",
        nowMs,
      });
      assert.equal(bBadProxy.sourceSummary, "offline_baseline");
      assert.ok(bBadProxy.warnings.length > 0);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
