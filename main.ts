// Deterministic nonogram solver for make.fun nonogram-solver-01-run-20261202.
// Reads /input/i001..i010/puzzle.txt, writes /output/<id>/solution.txt.
// Method: exact line solving by forward/backward dynamic programming, repeated
// to a fixed point, then single-cell probing (try a value, propagate, keep the
// forced opposite on contradiction), then depth-first search with propagation
// at every node. All search is budgeted by a deterministic work counter
// (dynamic-programming cells evaluated), never by the wall clock, so two runs
// of the program on the same input produce byte-identical output.
// Only Node built-ins are used; no network, no clock, no randomness.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const INPUT = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// Work budget, counted in dynamic-programming cells evaluated by line solves.
// Shared across the whole set; each puzzle gets an equal share of what is
// left when its turn comes, so one hard puzzle cannot starve the rest.
const TOTAL_WORK = 240000000;
let work = 0;
let workLimit = TOTAL_WORK;

const UNKNOWN = -1;
const EMPTY = 0;
const FILLED = 1;

// ---------------------------------------------------------------------------
// Line solver
// ---------------------------------------------------------------------------
// For one line of length n with block clues `clue` (length k) and known cells
// x (UNKNOWN/EMPTY/FILLED), decide for every cell whether it can be filled
// and whether it can be empty in some placement consistent with the clues
// and the known cells. Returns 0 ok, 1 contradiction, 2 work budget hit.
//
// P[i][j]: blocks 0..j-1 fit in the first i cells.
// E[i][j]: blocks 0..j-1 fit in the first i cells and cell i-1 is empty.
// S[i][j]: blocks j..k-1 fit in cells i..n-1.
// F[i][j]: blocks j..k-1 fit in cells i..n-1 and cell i is empty.
function solveLine(x, n, clue, canFill, canEmpty) {
  const k = clue.length;
  const W = k + 1;
  work += (n + 1) * W * 4;
  if (work > workLimit) return 2;
  const P = new Uint8Array((n + 1) * W);
  const E = new Uint8Array((n + 1) * W);
  const S = new Uint8Array((n + 1) * W);
  const F = new Uint8Array((n + 1) * W);
  const emptyPref = new Int32Array(n + 1);
  for (let i = 0; i < n; i++) emptyPref[i + 1] = emptyPref[i] + (x[i] === EMPTY ? 1 : 0);
  const blockOk = (s, len) => emptyPref[s + len] - emptyPref[s] === 0;

  P[0] = 1;
  E[0] = 1;
  for (let i = 1; i <= n; i++) {
    const cellFree = x[i - 1] !== FILLED;
    const iW = i * W;
    const imW = (i - 1) * W;
    for (let j = 0; j <= k; j++) E[iW + j] = cellFree && P[imW + j] ? 1 : 0;
    P[iW] = cellFree && P[imW] ? 1 : 0;
    for (let j = 1; j <= k; j++) {
      let v = cellFree && P[imW + j] ? 1 : 0;
      const L = clue[j - 1];
      if (L <= i && blockOk(i - L, L) && E[(i - L) * W + (j - 1)]) v = 1;
      P[iW + j] = v;
    }
  }
  if (!P[n * W + k]) return 1;

  S[n * W + k] = 1;
  F[n * W + k] = 1;
  for (let i = n - 1; i >= 0; i--) {
    const cellFree = x[i] !== FILLED;
    const iW = i * W;
    const ipW = (i + 1) * W;
    for (let j = 0; j <= k; j++) F[iW + j] = cellFree && S[ipW + j] ? 1 : 0;
    S[iW + k] = cellFree && S[ipW + k] ? 1 : 0;
    for (let j = k - 1; j >= 0; j--) {
      let v = cellFree && S[ipW + j] ? 1 : 0;
      const L = clue[j];
      if (L <= n - i && blockOk(i, L) && (i + L === n ? j + 1 === k : F[(i + L) * W + (j + 1)])) v = 1;
      S[iW + j] = v;
    }
  }

  // A cell can be filled iff some block has a valid start covering it.
  const diff = new Int32Array(n + 1);
  for (let j = 0; j < k; j++) {
    const L = clue[j];
    for (let s = 0; s <= n - L; s++) {
      if ((s === 0 ? j === 0 : E[s * W + j]) && blockOk(s, L) &&
          (s + L === n ? j + 1 === k : F[(s + L) * W + (j + 1)])) {
        diff[s]++;
        diff[s + L]--;
      }
    }
  }
  let cover = 0;
  for (let c = 0; c < n; c++) {
    cover += diff[c];
    canFill[c] = cover > 0 ? 1 : 0;
  }
  // A cell can be empty iff some split of the blocks fits around it: blocks
  // before it in the cells above it, blocks after it in the cells below it.
  // (The cell itself is the separator, so no neighbour need be empty.)
  for (let c = 0; c < n; c++) {
    let ok = 0;
    for (let j = 0; j <= k; j++) {
      if (P[c * W + j] && S[(c + 1) * W + j]) { ok = 1; break; }
    }
    canEmpty[c] = ok;
  }
  for (let c = 0; c < n; c++) {
    if (!canFill[c] && !canEmpty[c]) return 1;
  }
  return 0;
}

// ---------------------------------------------------------------------------
// Propagation
// ---------------------------------------------------------------------------
// Solve every dirty row/column exactly, apply forced cells, repeat until no
// line changes anything. Returns 0 ok, 1 contradiction, 2 work budget hit.
function propagate(g, w, h, rows, cols) {
  const line = new Int8Array(Math.max(w, h));
  const canFill = new Uint8Array(Math.max(w, h));
  const canEmpty = new Uint8Array(Math.max(w, h));
  const rDirty = new Uint8Array(h).fill(1);
  const cDirty = new Uint8Array(w).fill(1);
  const rQ = [];
  const cQ = [];
  for (let r = 0; r < h; r++) rQ.push(r);
  for (let c = 0; c < w; c++) cQ.push(c);
  let rHead = 0;
  let cHead = 0;
  while (rHead < rQ.length || cHead < cQ.length) {
    while (rHead < rQ.length) {
      const r = rQ[rHead++];
      if (!rDirty[r]) continue;
      rDirty[r] = 0;
      for (let c = 0; c < w; c++) line[c] = g[r * w + c];
      const st = solveLine(line, w, rows[r], canFill, canEmpty);
      if (st !== 0) return st;
      for (let c = 0; c < w; c++) {
        const idx = r * w + c;
        if (g[idx] !== UNKNOWN) continue;
        if (canFill[c] && !canEmpty[c]) {
          g[idx] = FILLED;
          if (!cDirty[c]) { cDirty[c] = 1; cQ.push(c); }
        } else if (!canFill[c] && canEmpty[c]) {
          g[idx] = EMPTY;
          if (!cDirty[c]) { cDirty[c] = 1; cQ.push(c); }
        }
      }
    }
    while (cHead < cQ.length) {
      const c = cQ[cHead++];
      if (!cDirty[c]) continue;
      cDirty[c] = 0;
      for (let r = 0; r < h; r++) line[r] = g[r * w + c];
      const st = solveLine(line, h, cols[c], canFill, canEmpty);
      if (st !== 0) return st;
      for (let r = 0; r < h; r++) {
        const idx = r * w + c;
        if (g[idx] !== UNKNOWN) continue;
        if (canFill[r] && !canEmpty[r]) {
          g[idx] = FILLED;
          if (!rDirty[r]) { rDirty[r] = 1; rQ.push(r); }
        } else if (!canFill[r] && canEmpty[r]) {
          g[idx] = EMPTY;
          if (!rDirty[r]) { rDirty[r] = 1; rQ.push(r); }
        }
      }
    }
  }
  return 0;
}

function countUnknown(g) {
  let n = 0;
  for (let i = 0; i < g.length; i++) if (g[i] === UNKNOWN) n++;
  return n;
}

// ---------------------------------------------------------------------------
// Probing
// ---------------------------------------------------------------------------
// For each unknown cell (row-major), try FILLED on a copy and propagate: a
// contradiction forces EMPTY in the real grid (and vice versa). A probe that
// finishes a grid yields the solution. Restarts the scan after every forced
// cell. Returns 0 ok, 1 contradiction, 2 work budget hit, 3 solved.
function probePass(g, w, h, rows, cols) {
  for (;;) {
    let forced = false;
    for (let idx = 0; idx < g.length; idx++) {
      if (g[idx] !== UNKNOWN) continue;
      const copy = g.slice();
      copy[idx] = FILLED;
      let st = propagate(copy, w, h, rows, cols);
      if (st === 1) {
        g[idx] = EMPTY;
        st = propagate(g, w, h, rows, cols);
        if (st !== 0) return st;
        forced = true;
        break;
      }
      if (st === 2) return 2;
      if (countUnknown(copy) === 0) { g.set(copy); return 3; }
      const copy2 = g.slice();
      copy2[idx] = EMPTY;
      st = propagate(copy2, w, h, rows, cols);
      if (st === 1) {
        g[idx] = FILLED;
        st = propagate(g, w, h, rows, cols);
        if (st !== 0) return st;
        forced = true;
        break;
      }
      if (st === 2) return 2;
      if (countUnknown(copy2) === 0) { g.set(copy2); return 3; }
    }
    if (!forced) return 0;
  }
}

// ---------------------------------------------------------------------------
// Depth-first search
// ---------------------------------------------------------------------------
// Branch on an unknown cell of the row with the fewest unknown cells (ties:
// first such row, first unknown cell in it), FILLED first. Propagation runs
// at every node. Returns 0 solved (g holds it), 1 dead end, 2 budget hit.
function dfs(g, w, h, rows, cols) {
  // Pick the branching cell.
  let bestRow = -1;
  let bestCount = Infinity;
  let bestIdx = -1;
  for (let r = 0; r < h; r++) {
    let cnt = 0;
    let first = -1;
    for (let c = 0; c < w; c++) {
      if (g[r * w + c] === UNKNOWN) { cnt++; if (first < 0) first = r * w + c; }
    }
    if (cnt > 0 && cnt < bestCount) { bestCount = cnt; bestRow = r; bestIdx = first; }
  }
  if (bestRow < 0) return 0; // no unknown cells: solved
  for (let v = FILLED; v >= EMPTY; v--) {
    const copy = g.slice();
    copy[bestIdx] = v;
    const st = propagate(copy, w, h, rows, cols);
    if (st === 1) continue;
    if (st === 2) return 2;
    if (countUnknown(copy) === 0) { g.set(copy); return 0; }
    const r = dfs(copy, w, h, rows, cols);
    if (r === 0) { g.set(copy); return 0; }
    if (r === 2) return 2;
  }
  return 1;
}

// ---------------------------------------------------------------------------
// One puzzle
// ---------------------------------------------------------------------------
function solvePuzzle(puzzle) {
  const { width: w, height: h, rows, cols } = puzzle;
  const g = new Int8Array(w * h).fill(UNKNOWN);
  let st = propagate(g, w, h, rows, cols);
  if (st === 0 && countUnknown(g) > 0) st = probePass(g, w, h, rows, cols);
  if (st === 0 && countUnknown(g) > 0) {
    const r = dfs(g, w, h, rows, cols);
    if (r === 0) st = 3;
    else if (r === 2) st = 2;
  }
  // Whatever the outcome, emit a grid in the stated format: unknown cells
  // fall back to empty so the instance stays answered.
  const out = [];
  for (let r = 0; r < h; r++) {
    let line = '';
    for (let c = 0; c < w; c++) line += g[r * w + c] === FILLED ? '#' : '.';
    out.push(line);
  }
  return out.join('\n') + '\n';
}

// ---------------------------------------------------------------------------
// Parsing and driver
// ---------------------------------------------------------------------------
function parsePuzzle(text) {
  const lines = text.split('\n');
  const [width, height] = lines[0].trim().split(/\s+/).map(Number);
  const clue = (s) => {
    const t = s.trim();
    if (t === '0' || t === '') return [];
    return t.split(/\s+/).map(Number);
  };
  const rows = [];
  const cols = [];
  for (let r = 0; r < height; r++) rows.push(clue(lines[1 + r] ?? '0'));
  for (let c = 0; c < width; c++) cols.push(clue(lines[1 + height + c] ?? '0'));
  return { width, height, rows, cols };
}

const ids = readdirSync(INPUT).sort();
for (let i = 0; i < ids.length; i++) {
  const id = ids[i];
  const puzzle = parsePuzzle(readFileSync(join(INPUT, id, 'puzzle.txt'), 'utf8'));
  // This puzzle's share of the work left, so later puzzles keep a fair share.
  const remaining = ids.length - i;
  workLimit = work + Math.floor((TOTAL_WORK - work) / remaining);
  const solution = solvePuzzle(puzzle);
  mkdirSync(join(OUTPUT, id), { recursive: true });
  writeFileSync(join(OUTPUT, id, 'solution.txt'), solution);
}
