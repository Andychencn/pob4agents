// SPDX-License-Identifier: GPL-3.0-only
/**
 * CraftSolver v2 (`ssp_v2`) two-tier 2D Lagrangian dual optimizer for independent ergonomic
 * constraints (`maxExpectedRestarts`, `maxExpectedClicks`):
 *   Tier 1 (best):      default <=30 restarts, <=150 clicks
 *   Tier 2 (secondary): default <=100 restarts, <=1000 clicks (auto-fallback if Tier 1 infeasible)
 *   Infeasible:         Pareto anti-domination minimum-violation compromise
 * Supports policy warm-starting across dual steps. Pure isomorphic module (0 node:* imports).
 */

import type { EffectivePriceEval, OrderBookPriceModel } from "./orderbook_prices.js";
import { DEFAULT_V2_GATE_CONFIG, type GateTierStatus, type HumanGateConfig } from "./types.js";

export interface PolicyEvalOutput {
  readonly policyIdx: Int32Array;
  /** Unit base cost (Ex) at which `moneyValues` were evaluated (used for accurate stock re-pricing). */
  readonly solvedUnitBaseCostEx: number;
  readonly moneyValues: Float64Array;
  readonly clickValues: Float64Array;
  readonly restartValues: Float64Array;
  readonly converged: boolean;
}

export interface DualSolveResult {
  readonly solution: PolicyEvalOutput;
  readonly achievedTier: GateTierStatus;
}

const DUAL_INF_COST = 1e12;
const MAX_DUAL_LAMBDA = 4096;

interface EvalMetrics {
  readonly sol: PolicyEvalOutput;
  readonly money: number;
  readonly clicks: number;
  readonly restarts: number;
  readonly lr: number;
  readonly lc: number;
}

function measurePolicy(
  sol: PolicyEvalOutput,
  startId: number,
  lr: number,
  lc: number,
): EvalMetrics {
  return {
    sol,
    money: sol.moneyValues[startId] ?? DUAL_INF_COST,
    clicks: sol.clickValues[startId] ?? DUAL_INF_COST,
    restarts: sol.restartValues[startId] ?? DUAL_INF_COST,
    lr,
    lc,
  };
}

function isFeasibleMetrics(m: EvalMetrics, maxR: number, maxC: number): boolean {
  return m.restarts <= maxR + 1e-6 && m.clicks <= maxC + 1e-6;
}

function excessLinf(m: EvalMetrics, maxR: number, maxC: number): number {
  const er = Math.max(0, (m.restarts - maxR) / Math.max(1, maxR));
  const ec = Math.max(0, (m.clicks - maxC) / Math.max(1, maxC));
  return Math.max(er, ec);
}

function isStrictlyDominated(cand: EvalMetrics, other: EvalMetrics): boolean {
  const eps = 1e-6;
  const noWorse =
    other.money <= cand.money + eps &&
    other.clicks <= cand.clicks + eps &&
    other.restarts <= cand.restarts + eps;
  const strictlyBetter =
    other.money < cand.money - eps ||
    other.clicks < cand.clicks - eps ||
    other.restarts < cand.restarts - eps;
  return noWorse && strictlyBetter;
}

function solveForBox(
  solveAndRecord: (lr: number, lc: number) => EvalMetrics,
  candidates: readonly EvalMetrics[],
  m0: EvalMetrics,
  maxR: number,
  maxC: number,
  maxAscentIters: number,
): EvalMetrics | null {
  let bestFeas: EvalMetrics | null = null;
  for (const c of candidates) {
    if (isFeasibleMetrics(c, maxR, maxC) && (bestFeas === null || c.money < bestFeas.money)) {
      bestFeas = c;
    }
  }

  const denomR = Math.max(1, maxR);
  const denomC = Math.max(1, maxC);
  const restartRatio = Math.max(1, denomC / denomR);
  const baseStep = Math.max(1.0, Math.min(200, m0.money / Math.max(10, m0.clicks)));
  let lr = 0;
  let lc = 0;
  let cur = m0;

  if (bestFeas === null) {
    for (let iter = 0; iter < maxAscentIters; iter += 1) {
      const er = (cur.restarts - maxR) / denomR;
      const ec = (cur.clicks - maxC) / denomC;
      if (er > 0) {
        lr =
          lr <= 1e-9
            ? baseStep * restartRatio
            : Math.min(MAX_DUAL_LAMBDA, lr * (1.5 + Math.min(2.5, er)));
      } else if (er < -0.25 && lr > 0) {
        lr *= 0.45;
      }

      if (ec > 0) {
        lc = lc <= 1e-9 ? baseStep : Math.min(MAX_DUAL_LAMBDA, lc * (1.5 + Math.min(2.5, ec)));
      } else if (ec < -0.25 && lc > 0) {
        lc *= 0.45;
      }

      cur = solveAndRecord(lr, lc);
      if (isFeasibleMetrics(cur, maxR, maxC) && (bestFeas === null || cur.money < bestFeas.money)) {
        bestFeas = cur;
      }
      if (bestFeas !== null && iter >= 3) {
        break;
      }
    }
  }

  if (bestFeas === null) {
    for (const [pr, pc] of [
      [0, 512],
      [2048, 0],
    ] as const) {
      const m = solveAndRecord(pr, pc);
      if (isFeasibleMetrics(m, maxR, maxC) && (bestFeas === null || m.money < bestFeas.money)) {
        bestFeas = m;
      }
    }
  }

  if (bestFeas === null) {
    return null;
  }

  // Test zeroing strictly slack multipliers before ray tightening
  if (bestFeas.restarts < 0.85 * maxR && bestFeas.lr > 0) {
    const m = solveAndRecord(0, bestFeas.lc);
    if (isFeasibleMetrics(m, maxR, maxC) && m.money < bestFeas.money) {
      bestFeas = m;
    }
  }
  if (bestFeas.clicks < 0.85 * maxC && bestFeas.lc > 0) {
    const m = solveAndRecord(bestFeas.lr, 0);
    if (isFeasibleMetrics(m, maxR, maxC) && m.money < bestFeas.money) {
      bestFeas = m;
    }
  }

  // 5-step ray binary search pulling (lr, lc) toward (0, 0) to hug the minimum-cost frontier
  let alphaLow = 0;
  let alphaHigh = 1.0;
  const refLr = bestFeas.lr;
  const refLc = bestFeas.lc;
  if (refLr > 0 || refLc > 0) {
    for (let step = 0; step < 5; step += 1) {
      const alphaMid = (alphaLow + alphaHigh) * 0.5;
      const m = solveAndRecord(refLr * alphaMid, refLc * alphaMid);
      if (isFeasibleMetrics(m, maxR, maxC)) {
        if (m.money < bestFeas.money) {
          bestFeas = m;
        }
        alphaHigh = alphaMid;
      } else {
        alphaLow = alphaMid;
      }
    }
  }
  return bestFeas;
}

export function resolveSecondaryGateLimits(gate: HumanGateConfig): {
  readonly secMaxR: number;
  readonly secMaxC: number;
} {
  const defR = DEFAULT_V2_GATE_CONFIG.secondaryMaxExpectedRestarts ?? 100;
  const defC = DEFAULT_V2_GATE_CONFIG.secondaryMaxExpectedClicks ?? 1000;
  return {
    secMaxR: Math.max(gate.maxExpectedRestarts, gate.secondaryMaxExpectedRestarts ?? defR),
    secMaxC: Math.max(gate.maxExpectedClicks, gate.secondaryMaxExpectedClicks ?? defC),
  };
}

export function classifyRouteGateTier(
  expRestarts: number,
  expClicks: number,
  gate: HumanGateConfig,
  useLagrangianGate: boolean,
): { readonly gateTier: GateTierStatus; readonly gateNotes: readonly string[] } {
  const { secMaxR, secMaxC } = resolveSecondaryGateLimits(gate);
  const gateTier: GateTierStatus =
    expRestarts <= gate.maxExpectedRestarts + 1e-6 && expClicks <= gate.maxExpectedClicks + 1e-6
      ? "best"
      : expRestarts <= secMaxR + 1e-6 && expClicks <= secMaxC + 1e-6
        ? "secondary"
        : "infeasible";

  const gateNotes: string[] = [];
  if (useLagrangianGate && gateTier === "secondary") {
    gateNotes.push(
      `最佳体感门控 (<=${gate.maxExpectedRestarts}重开/<=${gate.maxExpectedClicks}点击) 搜索未找到可行方案，已自动切换次佳门控 (<=${secMaxR}重开/<=${secMaxC}点击) 寻得门控内最优方案`,
    );
  } else if (useLagrangianGate && gateTier === "infeasible") {
    gateNotes.push(
      `最佳与次佳体感门控 (<=${secMaxR}重开/<=${secMaxC}点击) 搜索均未找到可行方案，已返回最接近上限的帕累托折中方案`,
    );
  }
  if (gateTier === "infeasible") {
    if (expRestarts > secMaxR) {
      gateNotes.push(`预计重开 ${expRestarts.toFixed(1)} 次，超过次佳门控上限 (${secMaxR} 次)`);
    }
    if (expClicks > secMaxC) {
      gateNotes.push(`预计总点击 ${expClicks.toFixed(1)} 次，超过次佳门控上限 (${secMaxC} 次)`);
    }
  } else if (gateTier === "secondary" && !useLagrangianGate) {
    if (expRestarts > gate.maxExpectedRestarts) {
      gateNotes.push(
        `预计重开 ${expRestarts.toFixed(1)} 次（超过最佳上限 ${gate.maxExpectedRestarts}，处于次佳上限 <=${secMaxR} 内）`,
      );
    }
    if (expClicks > gate.maxExpectedClicks) {
      gateNotes.push(
        `预计总点击 ${expClicks.toFixed(1)} 次（超过最佳上限 ${gate.maxExpectedClicks}，处于次佳上限 <=${secMaxC} 内）`,
      );
    }
  }
  return { gateTier, gateNotes };
}

export function solveWith2dLagrangianGate(
  solveForDual: (
    lambdaRestart: number,
    lambdaClick: number,
    warmStartPolicy?: Int32Array,
  ) => PolicyEvalOutput,
  startId: number,
  gate: HumanGateConfig,
  minClicksAnchor?: PolicyEvalOutput,
  probeUnitBaseCostEx?: number,
  repricePolicyMoney?: (policyIdx: Int32Array, unitBaseCostEx: number) => Float64Array,
): DualSolveResult {
  const maxR = Math.max(0, gate.maxExpectedRestarts);
  const maxC = Math.max(0, gate.maxExpectedClicks);
  const { secMaxR, secMaxC } = resolveSecondaryGateLimits(gate);

  let lastPolicy: Int32Array | undefined;
  const candidates: EvalMetrics[] = [];
  const solveAndRecord = (lr: number, lc: number): EvalMetrics => {
    const sol = solveForDual(lr, lc, lastPolicy);
    lastPolicy = sol.policyIdx;
    const m = measurePolicy(sol, startId, lr, lc);
    candidates.push(m);
    return m;
  };

  const m0 = solveAndRecord(0, 0);
  if (isFeasibleMetrics(m0, maxR, maxC)) {
    return { solution: m0.sol, achievedTier: "best" };
  }
  let minClicksMetrics: EvalMetrics | null = null;
  if (minClicksAnchor !== undefined) {
    const targetUnit = probeUnitBaseCostEx ?? m0.sol.solvedUnitBaseCostEx;
    const anchorSol =
      repricePolicyMoney !== undefined &&
      Math.abs(targetUnit - minClicksAnchor.solvedUnitBaseCostEx) > 1e-9
        ? {
            ...minClicksAnchor,
            solvedUnitBaseCostEx: targetUnit,
            moneyValues: repricePolicyMoney(minClicksAnchor.policyIdx, targetUnit),
          }
        : minClicksAnchor;
    minClicksMetrics = measurePolicy(anchorSol, startId, 0, MAX_DUAL_LAMBDA);
  }

  // Stage 1: Primary (Best) Ergonomic Gate (default <=30 restarts, <=150 clicks)
  // Do NOT pre-seed artificial lc=4096 anchor before dual ascent so tight small-multiplier
  // optima are always discovered; check minClicksMetrics as a fallback/improvement only.
  const bestTierSol = solveForBox(solveAndRecord, candidates, m0, maxR, maxC, 10);
  if (bestTierSol !== null) {
    if (
      minClicksMetrics !== null &&
      isFeasibleMetrics(minClicksMetrics, maxR, maxC) &&
      minClicksMetrics.money < bestTierSol.money
    ) {
      return { solution: minClicksMetrics.sol, achievedTier: "best" };
    }
    return { solution: bestTierSol.sol, achievedTier: "best" };
  }
  if (minClicksMetrics !== null && isFeasibleMetrics(minClicksMetrics, maxR, maxC)) {
    return { solution: minClicksMetrics.sol, achievedTier: "best" };
  }

  // Stage 2: Secondary Ergonomic Gate fallback (default <=100 restarts, <=1000 clicks)
  if (secMaxR > maxR || secMaxC > maxC) {
    const secTierSol = solveForBox(solveAndRecord, candidates, m0, secMaxR, secMaxC, 8);
    if (secTierSol !== null) {
      const winner =
        minClicksMetrics !== null &&
        isFeasibleMetrics(minClicksMetrics, secMaxR, secMaxC) &&
        minClicksMetrics.money < secTierSol.money
          ? minClicksMetrics
          : secTierSol;
      const tier: GateTierStatus = isFeasibleMetrics(winner, maxR, maxC) ? "best" : "secondary";
      return { solution: winner.sol, achievedTier: tier };
    }
    if (minClicksMetrics !== null && isFeasibleMetrics(minClicksMetrics, secMaxR, secMaxC)) {
      const tier: GateTierStatus = isFeasibleMetrics(minClicksMetrics, maxR, maxC)
        ? "best"
        : "secondary";
      return { solution: minClicksMetrics.sol, achievedTier: tier };
    }
  }

  if (minClicksMetrics !== null) {
    candidates.push(minClicksMetrics);
  }

  // Stage 3: Both tiers infeasible -> filter strictly dominated policies & pick lowest-cost
  // Pareto compromise within 15% of the minimum achievable violation against secondary limits.
  const pareto: EvalMetrics[] = [];
  for (let i = 0; i < candidates.length; i += 1) {
    const c = candidates[i];
    if (c === undefined) continue;
    let dominated = false;
    for (let j = 0; j < candidates.length; j += 1) {
      if (i === j) continue;
      const other = candidates[j];
      if (other !== undefined && isStrictlyDominated(c, other)) {
        dominated = true;
        break;
      }
    }
    if (!dominated) pareto.push(c);
  }

  let minViol = Number.POSITIVE_INFINITY;
  for (const p of pareto) {
    const v = excessLinf(p, secMaxR, secMaxC);
    if (v < minViol) minViol = v;
  }
  const violCeiling = minViol * 1.15 + 0.05;
  let chosen = pareto[0] ?? m0;
  let chosenCost = DUAL_INF_COST * 10;
  for (const p of pareto) {
    if (excessLinf(p, secMaxR, secMaxC) <= violCeiling && p.money < chosenCost) {
      chosen = p;
      chosenCost = p.money;
    }
  }
  return { solution: chosen.sol, achievedTier: "infeasible" };
}

export interface StockEquilibriumResult {
  readonly solved: DualSolveResult;
  readonly finalBaseEval: EffectivePriceEval;
  readonly startMoney: number;
  readonly freshMoney: number;
  readonly effectiveGate: HumanGateConfig;
}

/**
 * Solve base-stock slippage equilibrium via damped fixed-point iteration so scarce bases
 * never overshoot (`min_cost > safe_steady`) and `safe_steady` respects finite trade stock.
 */
export function solveWithStockEquilibrium(
  solveAtBaseCost: (unitBaseCostEx: number, effGate: HumanGateConfig) => DualSolveResult,
  startId: number,
  freshId: number,
  baseCostEx: number,
  startIsNormal: boolean,
  gate: HumanGateConfig,
  useLagrangianGate: boolean,
  priceModel: OrderBookPriceModel,
  repricePolicyMoney?: (policyIdx: Int32Array, unitBaseCostEx: number) => Float64Array,
): StockEquilibriumResult {
  const stockCount = priceModel.baseStockCount;
  // Reserve 1 base for the initial purchase ONLY when starting from a freshly bought normal base;
  // owned items keep full stockCount for replacements (and stockCount === 1 on fresh start -> cap 0).
  const replCap =
    stockCount !== null && stockCount >= 0
      ? startIsNormal
        ? Math.max(0, stockCount - 1)
        : stockCount
      : null;
  const effGate: HumanGateConfig =
    useLagrangianGate && replCap !== null
      ? {
          ...gate,
          maxExpectedRestarts: Math.min(gate.maxExpectedRestarts, replCap),
          secondaryMaxExpectedRestarts: Math.min(
            gate.secondaryMaxExpectedRestarts ??
              DEFAULT_V2_GATE_CONFIG.secondaryMaxExpectedRestarts ??
              100,
            replCap,
          ),
        }
      : gate;

  const evalEquilibrium = (
    res: DualSolveResult,
  ): {
    readonly eqStart: number;
    readonly eqFresh: number;
    readonly rStart: number;
    readonly rFresh: number;
    readonly baseEval: EffectivePriceEval;
    readonly freshBaseEval: EffectivePriceEval;
    readonly feasibleRank: number;
  } => {
    const rStart = res.solution.restartValues[startId] ?? 0;
    const rFresh = res.solution.restartValues[freshId] ?? 0;
    const startDemand = rStart + (startIsNormal ? 1 : 0);
    const freshDemand = rFresh + 1;
    const baseEval = priceModel.effectiveBaseCost(baseCostEx, startDemand);
    const freshBaseEval =
      Math.abs(freshDemand - startDemand) < 1e-9
        ? baseEval
        : priceModel.effectiveBaseCost(baseCostEx, freshDemand);
    const solvedUnit = res.solution.solvedUnitBaseCostEx;
    const deltaStart = baseEval.unitCostEx - solvedUnit;
    const deltaFresh = freshBaseEval.unitCostEx - solvedUnit;
    const startMoneyVec =
      repricePolicyMoney !== undefined && Math.abs(deltaStart) > 1e-9
        ? repricePolicyMoney(res.solution.policyIdx, baseEval.unitCostEx)
        : null;
    const freshMoneyVec =
      repricePolicyMoney !== undefined && Math.abs(deltaFresh) > 1e-9
        ? Math.abs(freshBaseEval.unitCostEx - baseEval.unitCostEx) <= 1e-9 && startMoneyVec !== null
          ? startMoneyVec
          : repricePolicyMoney(res.solution.policyIdx, freshBaseEval.unitCostEx)
        : null;
    const eqStart =
      (startMoneyVec !== null
        ? (startMoneyVec[startId] ?? DUAL_INF_COST)
        : (res.solution.moneyValues[startId] ?? DUAL_INF_COST) + deltaStart * rStart) +
      (startIsNormal ? baseEval.unitCostEx : 0);
    const eqFresh =
      (freshMoneyVec !== null
        ? (freshMoneyVec[freshId] ?? DUAL_INF_COST)
        : (res.solution.moneyValues[freshId] ?? DUAL_INF_COST) + deltaFresh * rFresh) +
      freshBaseEval.unitCostEx;
    const feasibleRank = res.achievedTier === "best" ? 0 : res.achievedTier === "secondary" ? 1 : 2;
    return { eqStart, eqFresh, rStart, rFresh, baseEval, freshBaseEval, feasibleRank };
  };

  const curUnit = baseCostEx;
  let bestRes = solveAtBaseCost(curUnit, effGate);
  let bestEq = evalEquilibrium(bestRes);
  let bestFreshMoney = bestEq.eqFresh;

  const isUnitSettled = (
    targetUnit: number,
    refUnit: number,
    restarts: number,
    refCost: number,
  ): boolean => {
    const unitDiff = Math.abs(targetUnit - refUnit);
    const totalImpact = unitDiff * Math.max(1, restarts);
    return (
      unitDiff <= Math.max(0.25, refUnit * 0.03) && totalImpact <= Math.max(0.25, refCost * 0.005)
    );
  };

  if (stockCount !== null) {
    let probeUnit = baseCostEx;
    for (let iter = 0; iter < 4; iter += 1) {
      const targetUnit = bestEq.baseEval.unitCostEx;
      if (isUnitSettled(targetUnit, probeUnit, bestEq.rStart, bestEq.eqStart)) {
        break;
      }
      probeUnit = iter === 0 ? targetUnit : 0.5 * probeUnit + 0.5 * targetUnit;
      const candRes = solveAtBaseCost(probeUnit, effGate);
      const candEq = evalEquilibrium(candRes);
      if (candEq.eqFresh < bestFreshMoney) {
        bestFreshMoney = candEq.eqFresh;
      }
      const betterTier = useLagrangianGate && candEq.feasibleRank < bestEq.feasibleRank;
      const sameTierCheaper =
        (!useLagrangianGate || candEq.feasibleRank === bestEq.feasibleRank) &&
        candEq.eqStart < bestEq.eqStart - 1e-6;
      if (betterTier || sameTierCheaper) {
        bestRes = candRes;
        bestEq = candEq;
      }
      if (isUnitSettled(candEq.baseEval.unitCostEx, probeUnit, candEq.rStart, candEq.eqStart)) {
        break;
      }
    }
    // CR #10: For owned starts with distinct fresh demand, also probe fresh-route policy at its own stock price
    if (
      !startIsNormal &&
      !isUnitSettled(
        bestEq.freshBaseEval.unitCostEx,
        bestEq.baseEval.unitCostEx,
        bestEq.rFresh,
        bestFreshMoney,
      )
    ) {
      let freshProbe = bestEq.freshBaseEval.unitCostEx;
      for (let iter = 0; iter < 3; iter += 1) {
        const freshCand = solveAtBaseCost(freshProbe, effGate);
        const freshEq = evalEquilibrium(freshCand);
        if (freshEq.eqFresh < bestFreshMoney) {
          bestFreshMoney = freshEq.eqFresh;
        }
        const nextTarget = freshEq.freshBaseEval.unitCostEx;
        if (isUnitSettled(nextTarget, freshProbe, freshEq.rFresh, bestFreshMoney)) break;
        freshProbe = 0.5 * freshProbe + 0.5 * nextTarget;
      }
    }
  }

  return {
    solved: bestRes,
    finalBaseEval: bestEq.baseEval,
    startMoney: bestEq.eqStart,
    freshMoney: bestFreshMoney,
    effectiveGate: effGate,
  };
}
