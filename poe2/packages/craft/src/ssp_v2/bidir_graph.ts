// SPDX-License-Identifier: GPL-3.0-only
/**
 * Bidirectional reachability intersection (`Forward ∩ Backward`) & optimistic LAO* heuristic
 * lower bound for CraftSolver v2 (`ssp_v2`). Pure isomorphic module (0 node:* imports).
 */

import type { PriceBook } from "../price_book.js";
import type { BaseItemEntry } from "../types.js";
import {
  type HyperedgeAction,
  synthesizeHyperedgeActions,
  type V2PoolCache,
} from "./hypergraph_actions.js";
import {
  collectExtremeLowWeightWarnings,
  encodeV2State,
  isGoalSatisfiedV2,
} from "./state_codec.js";
import type { HumanGateConfig, ResolvedGoalSet, SspV2GraphStats, SspV2State } from "./types.js";

const FORWARD_STATE_CAP = 5000;

export interface PrunedHypergraph {
  readonly states: readonly SspV2State[];
  readonly stateKeys: readonly number[];
  readonly stateIndexByCode: ReadonlyMap<number, number>;
  readonly freshId: number;
  readonly startId: number;
  readonly goalIds: ReadonlySet<number>;
  readonly actionsBySid: ReadonlyArray<readonly HyperedgeAction[]>;
  readonly optimisticLowerBound: Float64Array;
  readonly stats: SspV2GraphStats;
}

/**
 * Compute an admissible (optimistic) lower bound `h(s)` on remaining Ex cost to satisfy
 * `goalSet` from state `s`: for each missing required target, estimate the cheapest single-step
 * expected cost across deterministic essences or optimistic normal-pool exalt/transmute.
 */
function computeOptimisticTargetMinCosts(cache: V2PoolCache): readonly number[] {
  const minCosts: number[] = [];
  const exaltLv = cache.resolveLeverSafe("Exalted Orb");
  const exaltCost =
    exaltLv !== null ? (cache.priceModel.effectiveActionCost(exaltLv, [], 1)?.unitCostEx ?? 1) : 1;
  const probs = cache.normalAddProbs(true, true, 1, 0, false);

  for (let i = 0; i < cache.goalSet.allTargets.length; i += 1) {
    let best = Infinity;
    const pNorm = probs.hitProbs.get(i) ?? 0;
    if (pNorm > 1e-6) {
      best = Math.min(best, exaltCost / pNorm);
    }
    for (const ess of cache.matchingEssences.get(i) ?? []) {
      const c = cache.priceModel.effectiveActionCost(ess, [], 1)?.unitCostEx;
      if (c !== undefined && c < best) best = c;
    }
    for (const pEss of cache.matchingPerfEssences.get(i) ?? []) {
      const c = cache.priceModel.effectiveActionCost(pEss, [], 1)?.unitCostEx;
      if (c !== undefined && c < best) best = c;
    }
    minCosts.push(Number.isFinite(best) ? best * 0.5 : 0);
  }
  return minCosts;
}

function estimateStateLowerBound(
  st: SspV2State,
  cache: V2PoolCache,
  perTargetMin: readonly number[],
): number {
  if (isGoalSatisfiedV2(st.hitMask, cache.goalSet)) return 0;
  let lb = 0;
  for (let i = 0; i < cache.goalSet.allTargets.length; i += 1) {
    if ((cache.goalSet.mustHaveMask & (1 << i)) !== 0 && (st.hitMask & (1 << i)) === 0) {
      lb += perTargetMin[i] ?? 0;
    }
  }
  for (const grp of cache.goalSet.flexibleGroups) {
    let hit = 0;
    const missingCosts: number[] = [];
    for (const idx of grp.candidateIndices) {
      if ((st.hitMask & (1 << idx)) !== 0) {
        hit += 1;
      } else {
        missingCosts.push(perTargetMin[idx] ?? 0);
      }
    }
    const need = grp.minCount - hit;
    if (need > 0) {
      missingCosts.sort((a, b) => a - b);
      for (let k = 0; k < Math.min(need, missingCosts.length); k += 1) {
        lb += missingCosts[k] ?? 0;
      }
    }
  }
  return lb;
}

/**
 * Build the bidirectional pruned hypergraph:
 * 1. Forward pass from both `startState` and `freshState` (so restart transitions stay closed),
 *    recording reverse parent edges and tracking adaptive gate metrics.
 * 2. Backward pass from every goal state satisfying `GoalSetSpec` along reverse edges to identify
 *    all states that can still legally reach the goal set.
 * 3. Intersect `Forward ∩ Backward` to strip dead-end states before Bellman/SSP solving.
 */
export function buildBidirectionalHypergraph(
  startState: SspV2State,
  freshState: SspV2State,
  cache: V2PoolCache,
  baseCostEx: number,
  gate: HumanGateConfig,
): PrunedHypergraph {
  const startCode = encodeV2State(startState);
  const freshCode = encodeV2State(freshState);

  const forwardVisited = new Map<number, SspV2State>();
  const rawActionsByCode = new Map<number, HyperedgeAction[]>();
  const reverseParents = new Map<number, Set<number>>();
  const queue: SspV2State[] = [];

  const enqueue = (st: SspV2State): void => {
    const code = encodeV2State(st);
    if (!forwardVisited.has(code)) {
      forwardVisited.set(code, st);
      queue.push(st);
    }
  };

  enqueue(freshState);
  enqueue(startState);

  let qHead = 0;
  let gatedOutActions = 0;
  let fallbackExemptStates = 0;
  let truncated = false;

  while (qHead < queue.length) {
    const cur = queue[qHead];
    qHead += 1;
    if (cur === undefined) continue;
    const curCode = encodeV2State(cur);
    if (isGoalSatisfiedV2(cur.hitMask, cache.goalSet)) {
      rawActionsByCode.set(curCode, []);
      continue;
    }

    const synth = synthesizeHyperedgeActions(cur, freshState, cache, baseCostEx, gate);
    gatedOutActions += synth.gatedOutCount;
    if (synth.usedFallbackExemption) fallbackExemptStates += 1;
    rawActionsByCode.set(curCode, synth.actions);

    for (const act of synth.actions) {
      for (const [nxt] of act.transitions) {
        const nxtCode = encodeV2State(nxt);
        let parents = reverseParents.get(nxtCode);
        if (parents === undefined) {
          parents = new Set<number>();
          reverseParents.set(nxtCode, parents);
        }
        parents.add(curCode);
        if (!forwardVisited.has(nxtCode)) {
          if (isGoalSatisfiedV2(nxt.hitMask, cache.goalSet)) {
            // Goal states are terminal and never expand further; always admit them even at cap
            // so feasible routes reaching a goal right at the boundary are never falsely dropped.
            forwardVisited.set(nxtCode, nxt);
            rawActionsByCode.set(nxtCode, []);
          } else if (forwardVisited.size < FORWARD_STATE_CAP) {
            forwardVisited.set(nxtCode, nxt);
            queue.push(nxt);
          } else {
            truncated = true;
          }
        }
      }
    }
  }

  // Backward reachability pass from all states inside the Goal Set
  const backwardViable = new Set<number>();
  const bwdQueue: number[] = [];
  for (const [code, st] of forwardVisited.entries()) {
    if (isGoalSatisfiedV2(st.hitMask, cache.goalSet)) {
      backwardViable.add(code);
      bwdQueue.push(code);
    }
  }

  let bHead = 0;
  while (bHead < bwdQueue.length) {
    const curCode = bwdQueue[bHead];
    bHead += 1;
    if (curCode === undefined) continue;
    const parents = reverseParents.get(curCode);
    if (parents === undefined) continue;
    for (const pCode of parents) {
      if (!backwardViable.has(pCode)) {
        backwardViable.add(pCode);
        bwdQueue.push(pCode);
      }
    }
  }

  // Always retain start & fresh states so solver can report unreachability cleanly if disconnected
  backwardViable.add(freshCode);
  backwardViable.add(startCode);

  // Intersect Forward ∩ Backward and compact indices
  const states: SspV2State[] = [];
  const stateKeys: number[] = [];
  const stateIndexByCode = new Map<number, number>();
  const goalIds = new Set<number>();

  for (const [code, st] of forwardVisited.entries()) {
    if (!backwardViable.has(code)) continue;
    const sid = states.length;
    stateIndexByCode.set(code, sid);
    states.push(st);
    stateKeys.push(code);
    if (isGoalSatisfiedV2(st.hitMask, cache.goalSet)) {
      goalIds.add(sid);
    }
  }

  const actionsBySid: HyperedgeAction[][] = Array.from({ length: states.length }, () => []);
  for (let sid = 0; sid < states.length; sid += 1) {
    const code = stateKeys[sid];
    if (code === undefined) continue;
    const acts = rawActionsByCode.get(code) ?? [];
    // Keep only actions that have at least one transition inside the viable intersection
    actionsBySid[sid] = acts.filter((a) =>
      a.transitions.some(([ns]) => stateIndexByCode.has(encodeV2State(ns))),
    );
  }

  const perTargetMin = computeOptimisticTargetMinCosts(cache);
  const optimisticLowerBound = new Float64Array(states.length);
  for (let sid = 0; sid < states.length; sid += 1) {
    const st = states[sid];
    if (st !== undefined) {
      optimisticLowerBound[sid] = estimateStateLowerBound(st, cache, perTargetMin);
    }
  }

  const forwardReachableCount = forwardVisited.size;
  const intersectionStateCount = states.length;

  return {
    states,
    stateKeys,
    stateIndexByCode,
    freshId: stateIndexByCode.get(freshCode) ?? 0,
    startId: stateIndexByCode.get(startCode) ?? 0,
    goalIds,
    actionsBySid,
    optimisticLowerBound,
    stats: {
      forwardReachableCount,
      backwardViableCount: backwardViable.size,
      intersectionStateCount,
      prunedDeadEnds: Math.max(0, forwardReachableCount - intersectionStateCount),
      gatedOutActions,
      fallbackExemptStates,
      jackpotBranchesActive: cache.jackpot.activeEntryCount,
      truncated,
    },
  };
}

export function collectInitialWarnings(
  pb: PriceBook,
  bEntry: BaseItemEntry,
  graph: PrunedHypergraph,
  goalSet: ResolvedGoalSet,
  cache: V2PoolCache,
  normalPool: readonly {
    readonly modId: string;
    readonly requiredLevel: number;
    readonly weight: number;
  }[],
  ilvl: number,
): string[] {
  const warnings: string[] = [...pb.warnings];
  if (!bEntry.hasMeasuredWeights) {
    warnings.push(`底材 \`${bEntry.poe2dbSlug}\` 常规权重未实测（confidence=unmeasured）。`);
  }
  if (graph.stats.truncated) {
    warnings.push(
      "[GRAPH_TRUNCATED] 前向探索达到 5000 状态上限，当前结果为截断子图近似解（可减少追踪词缀数或收窄目标）。",
    );
  }
  collectExtremeLowWeightWarnings(
    goalSet,
    cache.matchingEssences,
    cache.matchingPerfEssences,
    normalPool,
    bEntry.poe2dbSlug,
    ilvl,
    warnings,
  );
  return warnings;
}
