// SPDX-License-Identifier: GPL-3.0-only
/**
 * Exact iterative Tarjan SCC + partial-pivoting Gaussian elimination affine metric evaluator
 * for CraftSolver v2 (`ssp_v2`). Pure isomorphic module (0 node:* imports).
 */

import type { HyperedgeAction } from "./hypergraph_actions.js";

export interface CompiledHyperAction {
  readonly actionIdx: number;
  readonly raw: HyperedgeAction;
  readonly optCost: number;
  readonly moneyCost: number;
  readonly clickCost: number;
  readonly transitions: ReadonlyArray<readonly [number, number]>;
}

export const AFFINE_INF_COST = 1e12;
const DIRECT_SCC_MAX_SIZE = 256;

/**
 * Solve `(I - P_S) [a_S | b_S] = [rhs_a | rhs_b]` exactly via partial-pivoting Gaussian
 * elimination. Singular blocks (`|pivot| < 1e-14`) are provably improper SSP cycles -> INF.
 */
function solveSccLinearSystem(
  comp: readonly number[],
  freshId: number,
  chosen: readonly (CompiledHyperAction | undefined)[],
  costGetter: (a: CompiledHyperAction) => number,
  isRestartMetric: boolean,
  aArr: Float64Array,
  bArr: Float64Array,
  localIdxBuf: Int32Array,
): void {
  const k = comp.length;
  if (k === 1) {
    const sid = comp[0];
    if (sid === undefined) return;
    const act = chosen[sid];
    if (act === undefined) {
      aArr[sid] = AFFINE_INF_COST;
      bArr[sid] = 0;
      return;
    }
    let na = isRestartMetric ? act.raw.replacementReturnProb : costGetter(act);
    let nb = 0;
    let pSelf = 0;
    for (const [ni, p] of act.transitions) {
      if (ni === sid) pSelf += p;
      else if (ni === freshId) nb += p;
      else {
        na += p * (aArr[ni] ?? AFFINE_INF_COST);
        nb += p * (bArr[ni] ?? 0);
      }
    }
    if (pSelf < 1 - 1e-12) {
      const inv = 1 / (1 - pSelf);
      aArr[sid] = Math.min(AFFINE_INF_COST, na * inv);
      bArr[sid] = Math.min(1, Math.max(0, nb * inv));
    } else {
      aArr[sid] = AFFINE_INF_COST;
      bArr[sid] = 0;
    }
    return;
  }

  for (let i = 0; i < k; i += 1) {
    const sid = comp[i];
    if (sid !== undefined) localIdxBuf[sid] = i;
  }

  const stride = k + 2;
  const mat = new Float64Array(k * stride);
  for (let i = 0; i < k; i += 1) {
    const sid = comp[i];
    if (sid === undefined) continue;
    const act = chosen[sid];
    if (act === undefined) continue;
    const rowOff = i * stride;
    mat[rowOff + i] = 1.0;
    let rhsA = isRestartMetric ? act.raw.replacementReturnProb : costGetter(act);
    let rhsB = 0;
    for (const [ni, p] of act.transitions) {
      if (ni === freshId) {
        rhsB += p;
      } else {
        const j = localIdxBuf[ni] ?? -1;
        if (j >= 0) {
          mat[rowOff + j] = (mat[rowOff + j] ?? 0) - p;
        } else {
          rhsA += p * (aArr[ni] ?? AFFINE_INF_COST);
          rhsB += p * (bArr[ni] ?? 0);
        }
      }
    }
    mat[rowOff + k] = Math.min(AFFINE_INF_COST, rhsA);
    mat[rowOff + k + 1] = rhsB;
  }

  let singular = false;
  for (let col = 0; col < k; col += 1) {
    let pivRow = col;
    let pivAbs = Math.abs(mat[col * stride + col] ?? 0);
    for (let r = col + 1; r < k; r += 1) {
      const v = Math.abs(mat[r * stride + col] ?? 0);
      if (v > pivAbs) {
        pivAbs = v;
        pivRow = r;
      }
    }
    if (pivAbs < 1e-14) {
      singular = true;
      break;
    }
    if (pivRow !== col) {
      const cOff = col * stride;
      const pOff = pivRow * stride;
      for (let c = col; c < stride; c += 1) {
        const tmp = mat[cOff + c] ?? 0;
        mat[cOff + c] = mat[pOff + c] ?? 0;
        mat[pOff + c] = tmp;
      }
    }
    const cOff = col * stride;
    const diag = mat[cOff + col] ?? 1;
    for (let r = col + 1; r < k; r += 1) {
      const rOff = r * stride;
      const factor = (mat[rOff + col] ?? 0) / diag;
      if (factor === 0) continue;
      for (let c = col + 1; c < stride; c += 1) {
        mat[rOff + c] = (mat[rOff + c] ?? 0) - factor * (mat[cOff + c] ?? 0);
      }
    }
  }

  if (singular) {
    for (const sid of comp) {
      aArr[sid] = AFFINE_INF_COST;
      bArr[sid] = 0;
      localIdxBuf[sid] = -1;
    }
    return;
  }

  const solA = new Float64Array(k);
  const solB = new Float64Array(k);
  for (let i = k - 1; i >= 0; i -= 1) {
    const rOff = i * stride;
    let sumA = mat[rOff + k] ?? 0;
    let sumB = mat[rOff + k + 1] ?? 0;
    for (let j = i + 1; j < k; j += 1) {
      const coeff = mat[rOff + j] ?? 0;
      sumA -= coeff * (solA[j] ?? 0);
      sumB -= coeff * (solB[j] ?? 0);
    }
    const diag = mat[rOff + i] ?? 1;
    solA[i] = Math.min(AFFINE_INF_COST, Math.max(0, sumA / diag));
    solB[i] = Math.min(1, Math.max(0, sumB / diag));
  }

  for (let i = 0; i < k; i += 1) {
    const sid = comp[i];
    if (sid !== undefined) {
      aArr[sid] = solA[i] ?? AFFINE_INF_COST;
      bArr[sid] = solB[i] ?? 0;
      localIdxBuf[sid] = -1;
    }
  }
}

function solveLargeSccIterative(
  comp: readonly number[],
  freshId: number,
  chosen: readonly (CompiledHyperAction | undefined)[],
  costGetter: (a: CompiledHyperAction) => number,
  isRestartMetric: boolean,
  aArr: Float64Array,
  bArr: Float64Array,
): boolean {
  const compSet = new Set<number>(comp);
  let hasExit = false;
  for (const sid of comp) {
    const act = chosen[sid];
    if (act === undefined) continue;
    for (const [ni, p] of act.transitions) {
      if (p <= 0) continue;
      if (ni === freshId || !compSet.has(ni)) {
        hasExit = true;
        break;
      }
    }
    if (hasExit) break;
  }
  if (!hasExit) {
    for (const sid of comp) {
      aArr[sid] = AFFINE_INF_COST;
      bArr[sid] = 0;
    }
    return true;
  }

  let sccConverged = false;
  let prevMaxD = Infinity;
  for (let sweep = 0; sweep < 4000; sweep += 1) {
    let maxD = 0;
    for (const sid of comp) {
      const act = chosen[sid];
      if (act === undefined) continue;
      let na = isRestartMetric ? act.raw.replacementReturnProb : costGetter(act);
      let nb = 0;
      let pSelf = 0;
      for (const [ni, p] of act.transitions) {
        if (ni === sid) pSelf += p;
        else if (ni === freshId) nb += p;
        else {
          na += p * (aArr[ni] ?? AFFINE_INF_COST);
          nb += p * (bArr[ni] ?? 0);
        }
      }
      const inv = pSelf < 1 - 1e-12 ? 1 / (1 - pSelf) : 0;
      na = inv > 0 ? Math.min(AFFINE_INF_COST, na * inv) : AFFINE_INF_COST;
      nb = inv > 0 ? Math.min(1, nb * inv) : 0;
      const dA = Math.abs(na - (aArr[sid] ?? 0));
      const dB = Math.abs(nb - (bArr[sid] ?? 0));
      if (dA > maxD) maxD = dA;
      if (dB > maxD) maxD = dB;
      aArr[sid] = na;
      bArr[sid] = nb;
    }
    // Bound geometric tail error via contraction ratio `r = maxD / prevMaxD`:
    // tail <= maxD / (1 - r). Never stop early on ultra-slow drift (`r >= 0.9999`).
    const ratio = prevMaxD > 0 ? Math.min(0.99999, maxD / prevMaxD) : 0.99999;
    const tailErr = ratio < 0.9999 ? maxD / (1 - ratio) : Infinity;
    if (sweep >= 4 && (maxD < 1e-11 || (maxD < 1e-7 && tailErr < 1e-4))) {
      sccConverged = true;
      break;
    }
    prevMaxD = maxD;
  }
  return sccConverged;
}

/**
 * Compute exact improper-policy mask over the Markov chain induced by `chosen`:
 * 1. Reverse BFS from `goalIds` (when `goalRestartProb < 1 - 1e-12`) finds all states
 *    that can reach a goal with positive probability (`canReachGoal`).
 * 2. Any state with `canReachGoal[u] === 0` belongs to a closed non-goal class or dead end
 *    -> `improper[u] = 1`.
 * 3. Reverse BFS from all `improper` states across positive-probability edges marks every
 *    predecessor that has >0 chance of entering an improper class -> `AFFINE_INF_COST`.
 */
function computeImproperMask(
  nStates: number,
  freshId: number,
  goalIds: ReadonlySet<number>,
  chosen: readonly (CompiledHyperAction | undefined)[],
  goalRestartProb: number,
): Uint8Array {
  const revAdj: number[][] = Array.from({ length: nStates }, () => []);
  for (let u = 0; u < nStates; u += 1) {
    if (goalIds.has(u)) {
      if (goalRestartProb > 1e-12 && freshId >= 0 && freshId < nStates) {
        revAdj[freshId]?.push(u);
      }
      continue;
    }
    const act = chosen[u];
    if (act === undefined) continue;
    for (const [v, p] of act.transitions) {
      if (p > 1e-12 && v >= 0 && v < nStates) {
        revAdj[v]?.push(u);
      }
    }
  }

  const canReachGoal = new Uint8Array(nStates);
  if (goalRestartProb < 1 - 1e-12) {
    const q: number[] = [];
    for (const gid of goalIds) {
      if (gid >= 0 && gid < nStates) {
        canReachGoal[gid] = 1;
        q.push(gid);
      }
    }
    let head = 0;
    while (head < q.length) {
      const v = q[head];
      head += 1;
      if (v === undefined) continue;
      for (const u of revAdj[v] ?? []) {
        if (canReachGoal[u] === 0) {
          canReachGoal[u] = 1;
          q.push(u);
        }
      }
    }
  }

  const improper = new Uint8Array(nStates);
  const badQ: number[] = [];
  for (let u = 0; u < nStates; u += 1) {
    if (canReachGoal[u] === 0) {
      improper[u] = 1;
      badQ.push(u);
    }
  }
  let head = 0;
  while (head < badQ.length) {
    const v = badQ[head];
    head += 1;
    if (v === undefined) continue;
    for (const u of revAdj[v] ?? []) {
      if (improper[u] === 0) {
        improper[u] = 1;
        badQ.push(u);
      }
    }
  }
  return improper;
}

/**
 * Iterative Tarjan SCC decomposition in reverse topological order (sinks first),
 * followed by exact block linear elimination on every SCC. Any state with >0 probability
 * of entering a closed non-goal class or dead end stays pinned at `AFFINE_INF_COST`.
 */
export function evaluateAffineMetric(
  nStates: number,
  freshId: number,
  goalIds: ReadonlySet<number>,
  nonFreshActive: readonly number[],
  chosen: readonly (CompiledHyperAction | undefined)[],
  costGetter: (a: CompiledHyperAction) => number,
  goalBaseCost: number,
  goalRestartProb: number,
  isRestartMetric: boolean,
  outFlags?: { sccUnconverged: boolean },
): Float64Array {
  const improper = computeImproperMask(nStates, freshId, goalIds, chosen, goalRestartProb);
  const aArr = new Float64Array(nStates);
  aArr.fill(AFFINE_INF_COST);
  const bArr = new Float64Array(nStates);
  const vals = new Float64Array(nStates);
  const inActive = new Uint8Array(nStates);

  for (const gid of goalIds) {
    if (improper[gid] === 0) {
      aArr[gid] = goalBaseCost;
      bArr[gid] = goalRestartProb;
    }
  }
  for (const sid of nonFreshActive) {
    if (chosen[sid] !== undefined && improper[sid] === 0) {
      inActive[sid] = 1;
      aArr[sid] = 0;
    } else {
      aArr[sid] = AFFINE_INF_COST;
    }
  }

  const disc = new Int32Array(nStates);
  disc.fill(-1);
  const low = new Int32Array(nStates);
  const onStack = new Uint8Array(nStates);
  const tarjanStack: number[] = [];
  const localIdxBuf = new Int32Array(nStates);
  localIdxBuf.fill(-1);
  let timer = 0;

  const callNode: number[] = [];
  const callEdge: number[] = [];

  const solveComponent = (comp: readonly number[]): void => {
    if (comp.length <= DIRECT_SCC_MAX_SIZE) {
      solveSccLinearSystem(
        comp,
        freshId,
        chosen,
        costGetter,
        isRestartMetric,
        aArr,
        bArr,
        localIdxBuf,
      );
      return;
    }
    const ok = solveLargeSccIterative(
      comp,
      freshId,
      chosen,
      costGetter,
      isRestartMetric,
      aArr,
      bArr,
    );
    if (!ok && outFlags !== undefined) {
      outFlags.sccUnconverged = true;
    }
  };

  for (const startSid of nonFreshActive) {
    if (inActive[startSid] === 0 || (disc[startSid] ?? -1) >= 0) continue;
    disc[startSid] = timer;
    low[startSid] = timer;
    timer += 1;
    tarjanStack.push(startSid);
    onStack[startSid] = 1;
    callNode.push(startSid);
    callEdge.push(0);

    while (callNode.length > 0) {
      const topIdx = callNode.length - 1;
      const u = callNode[topIdx];
      const eIdx = callEdge[topIdx];
      if (u === undefined || eIdx === undefined) break;
      const trans = chosen[u]?.transitions;
      if (trans !== undefined && eIdx < trans.length) {
        callEdge[topIdx] = eIdx + 1;
        const pair = trans[eIdx];
        if (pair === undefined) continue;
        const v = pair[0];
        if (inActive[v] === 0) continue;
        const dv = disc[v] ?? -1;
        if (dv < 0) {
          disc[v] = timer;
          low[v] = timer;
          timer += 1;
          tarjanStack.push(v);
          onStack[v] = 1;
          callNode.push(v);
          callEdge.push(0);
        } else if (onStack[v] === 1 && dv < (low[u] ?? 0)) {
          low[u] = dv;
        }
      } else {
        callNode.pop();
        callEdge.pop();
        const lu = low[u] ?? 0;
        if (callNode.length > 0) {
          const parent = callNode[callNode.length - 1];
          if (parent !== undefined && lu < (low[parent] ?? 0)) {
            low[parent] = lu;
          }
        }
        if (lu === (disc[u] ?? -1)) {
          const comp: number[] = [];
          while (tarjanStack.length > 0) {
            const w = tarjanStack.pop();
            if (w === undefined) break;
            onStack[w] = 0;
            comp.push(w);
            if (w === u) break;
          }
          solveComponent(comp);
        }
      }
    }
  }

  let vFresh = AFFINE_INF_COST;
  if (improper[freshId] === 1) {
    vFresh = AFFINE_INF_COST;
  } else if (goalIds.has(freshId)) {
    vFresh = goalRestartProb < 1 - 1e-12 ? goalBaseCost / (1 - goalRestartProb) : AFFINE_INF_COST;
  } else {
    const fAct = chosen[freshId];
    if (fAct !== undefined) {
      let aF = isRestartMetric ? fAct.raw.replacementReturnProb : costGetter(fAct);
      let bF = 0;
      for (const [ni, p] of fAct.transitions) {
        if (ni === freshId) bF += p;
        else {
          aF += p * (aArr[ni] ?? AFFINE_INF_COST);
          bF += p * (bArr[ni] ?? 0);
        }
      }
      vFresh = bF < 1 - 1e-12 ? Math.min(AFFINE_INF_COST, aF / (1 - bF)) : AFFINE_INF_COST;
    }
  }

  vals[freshId] = vFresh;
  for (let sid = 0; sid < nStates; sid += 1) {
    if (sid !== freshId) {
      vals[sid] =
        improper[sid] === 1
          ? AFFINE_INF_COST
          : Math.min(AFFINE_INF_COST, (aArr[sid] ?? AFFINE_INF_COST) + (bArr[sid] ?? 0) * vFresh);
    }
  }
  return vals;
}
