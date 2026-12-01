// Rubik's Cube solver — Kociemba-style two-phase search, written from scratch.
// Pure JavaScript, Node 22, no dependencies, no network, no clock, no randomness.
// Deterministic: every search is bounded by a *node count*, never by wall time,
// so two executions on the same set produce byte-identical output.
//
// Usage (as the grader runs it):  node /bot/main.ts
//   reads  /input/<id>/cube.txt   (or $MAKEFUN_INPUT_DIR)
//   writes /output/<id>/solution.txt (or $MAKEFUN_OUTPUT_DIR)
//
// Method
// ------
// 1. Cube model: cubies (cp/co, ep/eo) derived from a 3D geometric facelet
//    model. The six face turns are *derived* at startup by rotating the
//    solved facelet net and reading the cubie state back — no move tables
//    are copied from anywhere.
// 2. Phase 1 reaches the subgroup H (corners/edges oriented, UD-slice
//    edges in the slice) using coordinates twist (2187), flip (2048) and
//    slice (495), with admissible pruning tables Slice_Twist and
//    Slice_Flip built by breadth-first search at startup.
// 3. Phase 2 finishes inside H with the 10 moves U/D quarter+half and
//    R/L/F/B half turns, using corner permutation (40320), UD-edge
//    permutation (40320) and slice permutation (24), with pruning tables
//    Slice_URFtoDLF and Slice_URtoDF, also BFS-built at startup.
// 4. Per cube: first find any solution of length <= 22 (fast, always
//    succeeds in practice), then spend a fixed node budget trying
//    strictly shorter total lengths, keeping the best. Every solution is
//    verified by replaying it on the cubie cube before it is written;
//    on any failure the cube falls back to a longer search, and finally
//    to an empty (valid-format, 0-point) answer rather than crashing.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------------------
// 0. Small utilities
// ---------------------------------------------------------------------------
const FACES = 'URFDLB';
const FACE_IDX = { U: 0, R: 1, F: 2, D: 3, L: 4, B: 5 };
const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
function binom(n, k) {
  if (k < 0 || k > n) return 0;
  if (k > n - k) k = n - k;
  let r = 1;
  for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1);
  return r;
}
// factorial number system: permutation (array of 0..n-1) -> index
function permIndex(p, n) {
  let idx = 0;
  for (let i = 0; i < n; i++) {
    let c = 0;
    for (let j = i + 1; j < n; j++) if (p[j] < p[i]) c++;
    idx = idx * (n - i) + c;
  }
  return idx;
}
function permFromIndex(idx, n) {
  const avail = [];
  for (let i = 0; i < n; i++) avail.push(i);
  const p = new Array(n);
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const q = (idx / f) | 0;
    idx -= q * f;
    p[i] = avail.splice(q, 1)[0];
  }
  return p;
}

// ---------------------------------------------------------------------------
// 1. Geometry: facelets as 3D (position, normal) pairs.
//    Facelet index = face*9 + row*3 + col, Kociemba order, faces U,R,F,D,L,B,
//    row-major as seen from outside with U up (F at the bottom of U's
//    picture, F at the top of D's).
// ---------------------------------------------------------------------------
// Corner positions: URF UFL ULB UBR DFR DLF DBL DRB; triples list the faces
// of the position in order, U/D face first.
const CORNER_POS = [
  [1, 1, 1], [-1, 1, 1], [-1, 1, -1], [1, 1, -1],
  [1, -1, 1], [-1, -1, 1], [-1, -1, -1], [1, -1, -1],
];
const CORNER_FACE = [
  ['U', 'R', 'F'], ['U', 'F', 'L'], ['U', 'L', 'B'], ['U', 'B', 'R'],
  ['D', 'F', 'R'], ['D', 'L', 'F'], ['D', 'B', 'L'], ['D', 'R', 'B'],
];
// Edge positions: UR UF UL UB DR DF DL DB FR FL BL BR; pairs list faces.
const EDGE_POS = [
  [1, 1, 0], [0, 1, 1], [-1, 1, 0], [0, 1, -1],
  [1, -1, 0], [0, -1, 1], [-1, -1, 0], [0, -1, -1],
  [1, 0, 1], [-1, 0, 1], [-1, 0, -1], [1, 0, -1],
];
const EDGE_FACE = [
  ['U', 'R'], ['U', 'F'], ['U', 'L'], ['U', 'B'],
  ['D', 'R'], ['D', 'F'], ['D', 'L'], ['D', 'B'],
  ['F', 'R'], ['F', 'L'], ['B', 'L'], ['B', 'R'],
];
const CORNER_COLOR = CORNER_FACE.map((t) => t.join('')); // home cubie colours
const EDGE_COLOR = EDGE_FACE.map((t) => t.join(''));

// facelet index of the sticker on `face` at 3D coords (x,y,z)
function faceletIndex(face, x, y, z) {
  let row, col;
  if (face === 'U') { row = z + 1; col = x + 1; }
  else if (face === 'D') { row = 1 - z; col = x + 1; }
  else if (face === 'F') { row = 1 - y; col = x + 1; }
  else if (face === 'B') { row = 1 - y; col = 1 - x; }
  else if (face === 'R') { row = 1 - y; col = 1 - z; }
  else { row = 1 - y; col = z + 1; } // L
  return FACE_IDX[face] * 9 + row * 3 + col;
}
// All 54 facelets: [position, normal] as flat triples.
const FACELET_POS = []; // [x,y,z] per facelet index
const FACELET_NOR = []; // [x,y,z] normal per facelet index
for (let f = 0; f < 6; f++) {
  const face = FACES[f];
  const n = { U: [0, 1, 0], D: [0, -1, 0], F: [0, 0, 1], B: [0, 0, -1], R: [1, 0, 0], L: [-1, 0, 0] }[face];
  for (let row = 0; row < 3; row++) for (let col = 0; col < 3; col++) {
    // invert the row/col mapping to recover (x,y,z) of this sticker
    let x, y, z;
    if (face === 'U') { x = col - 1; y = 1; z = row - 1; }
    else if (face === 'D') { x = col - 1; y = -1; z = 1 - row; }
    else if (face === 'F') { x = col - 1; y = 1 - row; z = 1; }
    else if (face === 'B') { x = 1 - col; y = 1 - row; z = -1; }
    else if (face === 'R') { x = 1; y = 1 - row; z = 1 - col; }
    else { x = -1; y = 1 - row; z = col - 1; }
    FACELET_POS.push([x, y, z]);
    FACELET_NOR.push(n);
  }
}
// Quarter-turn rotations, clockwise as seen looking at the face from
// outside: (x,y,z) -> rotated triple. Right-hand rule about the outward axis.
const ROT = {
  U: (x, y, z) => [-z, y, x],
  D: (x, y, z) => [z, y, -x],
  R: (x, y, z) => [x, z, -y],
  L: (x, y, z) => [x, -z, y],
  F: (x, y, z) => [y, -x, z],
  B: (x, y, z) => [-y, x, z],
};
// perm54[face] = src[]: newFacelets[i] = oldFacelets[src[i]] for a quarter turn.
const PERM54 = [];
for (let f = 0; f < 6; f++) {
  const face = FACES[f];
  const rot = ROT[face];
  // Only facelets whose position lies on this face move; the rest stay.
  const axis = face === 'U' || face === 'D' ? 1 : face === 'R' || face === 'L' ? 0 : 2;
  const sign = face === 'U' || face === 'R' || face === 'F' ? 1 : -1;
  const src = new Array(54);
  for (let j = 0; j < 54; j++) {
    const [x, y, z] = FACELET_POS[j];
    const p = [x, y, z];
    if (p[axis] !== sign) { src[j] = j; continue; }
    const [nx, ny, nz] = FACELET_NOR[j];
    const [px, py, pz] = rot(x, y, z);
    const [qx, qy, qz] = rot(nx, ny, nz);
    // which face does the rotated normal point to?
    const qface = qx === 1 ? 'R' : qx === -1 ? 'L' : qy === 1 ? 'U' : qy === -1 ? 'D' : qz === 1 ? 'F' : 'B';
    src[faceletIndex(qface, px, py, pz)] = j;
  }
  PERM54.push(src);
}
function permuteFacelets(s, faceIdx) {
  const src = PERM54[faceIdx];
  const out = new Array(54);
  for (let i = 0; i < 54; i++) out[i] = s[src[i]];
  return out.join('');
}

// ---------------------------------------------------------------------------
// 2. Cubie model and facelet <-> cubie conversion.
//    co[i]: index (in the position's face triple) of the U/D-coloured sticker.
//    eo[i]: 0 when the sticker on the position's first-listed face has the
//    home edge's first colour, else 1.
// ---------------------------------------------------------------------------
const SOLVED_FACELETS = 'U'.repeat(9) + 'R'.repeat(9) + 'F'.repeat(9) + 'D'.repeat(9) + 'L'.repeat(9) + 'B'.repeat(9);
const cornerByColors = new Map();
CORNER_COLOR.forEach((c, j) => cornerByColors.set([...c].sort().join(''), j));
const edgeByColors = new Map();
EDGE_COLOR.forEach((c, j) => { edgeByColors.set(c, j); edgeByColors.set(c[1] + c[0], j); });

function cubeFromFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let i = 0; i < 8; i++) {
    const t = CORNER_FACE[i];
    const c0 = s[faceletIndex(t[0], ...CORNER_POS[i])];
    const c1 = s[faceletIndex(t[1], ...CORNER_POS[i])];
    const c2 = s[faceletIndex(t[2], ...CORNER_POS[i])];
    const j = cornerByColors.get([c0, c1, c2].sort().join(''));
    if (j === undefined) return null;
    // the observed colours must be a rotation of the home cubie's colours
    const h = CORNER_COLOR[j];
    let ok = false;
    for (let r = 0; r < 3; r++) {
      if (h[(0 + r) % 3] === c0 && h[(1 + r) % 3] === c1 && h[(2 + r) % 3] === c2) { ok = true; break; }
    }
    if (!ok) return null;
    cp[i] = j;
    co[i] = c0 === 'U' || c0 === 'D' ? 0 : c1 === 'U' || c1 === 'D' ? 1 : 2;
  }
  for (let i = 0; i < 12; i++) {
    const t = EDGE_FACE[i];
    const a = s[faceletIndex(t[0], ...EDGE_POS[i])];
    const b = s[faceletIndex(t[1], ...EDGE_POS[i])];
    const j = edgeByColors.get(a + b);
    if (j === undefined) return null;
    const h = EDGE_COLOR[j];
    ep[i] = j;
    eo[i] = a === h[0] && b === h[1] ? 0 : 1;
  }
  const c = { cp, co, ep, eo };
  if (cubeToFacelets(c) !== s) return null; // parity / duplicate check
  return c;
}
function cubeToFacelets(c) {
  const out = new Array(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) {
    const h = CORNER_COLOR[c.cp[i]];
    for (let n = 0; n < 3; n++) out[faceletIndex(CORNER_FACE[i][(n + c.co[i]) % 3], ...CORNER_POS[i])] = h[n];
  }
  for (let i = 0; i < 12; i++) {
    const h = EDGE_COLOR[c.ep[i]];
    for (let n = 0; n < 2; n++) out[faceletIndex(EDGE_FACE[i][(n + c.eo[i]) % 2], ...EDGE_POS[i])] = h[n];
  }
  return out.join('');
}
function isSolvedCube(c) {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}

// Derive the six basic face turns by rotating the solved net once each.
// BASIC[f] = { cp, co, ep, eo } in the "multiply" convention:
//   newCp[to] = oldCp[BASIC.cp[to]], newCo[to] = (oldCo[BASIC.cp[to]] + BASIC.co[to]) % 3
const BASIC = [];
for (let f = 0; f < 6; f++) {
  const moved = cubeFromFacelets(permuteFacelets(SOLVED_FACELETS, f));
  if (moved === null) throw new Error('internal: could not derive move ' + FACES[f]);
  BASIC.push(moved);
}
// The 18 moves (face*3 + power, power 0 = 90 deg, 1 = 180, 2 = 270) as
// composed cubie transforms, so one multiply applies any move.
function multiplyCube(a, b) { // returns a*b (apply b, then a) in multiply convention
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let i = 0; i < 8; i++) { cp[i] = a.cp[b.cp[i]]; co[i] = (a.co[b.cp[i]] + b.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { ep[i] = a.ep[b.ep[i]]; eo[i] = (a.eo[b.ep[i]] + b.eo[i]) % 2; }
  return { cp, co, ep, eo };
}
const MOVE18 = [];
for (let f = 0; f < 6; f++) {
  let acc = BASIC[f];
  MOVE18.push(acc);
  acc = multiplyCube(BASIC[f], acc); MOVE18.push(acc); // 180 deg
  acc = multiplyCube(BASIC[f], acc); MOVE18.push(acc); // 270 deg
}
// Apply move m (0..17) to cubie cube c in place (via scratch arrays).
const _scp = new Array(8), _sco = new Array(8), _sep = new Array(12), _seo = new Array(12);
function applyMoveInPlace(c, m) {
  const mv = MOVE18[m];
  for (let i = 0; i < 8; i++) { _scp[i] = c.cp[mv.cp[i]]; _sco[i] = (c.co[mv.cp[i]] + mv.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { _sep[i] = c.ep[mv.ep[i]]; _seo[i] = (c.eo[mv.ep[i]] + mv.eo[i]) % 2; }
  for (let i = 0; i < 8; i++) { c.cp[i] = _scp[i]; c.co[i] = _sco[i]; }
  for (let i = 0; i < 12; i++) { c.ep[i] = _sep[i]; c.eo[i] = _seo[i]; }
  return c;
}
function cloneCube(c) { return { cp: c.cp.slice(), co: c.co.slice(), ep: c.ep.slice(), eo: c.eo.slice() }; }

// ---------------------------------------------------------------------------
// 3. Coordinates
// ---------------------------------------------------------------------------
function twistOf(co) { let t = 0; for (let i = 0; i < 7; i++) t = t * 3 + co[i]; return t; }
function coFromTwist(t) {
  const co = new Array(8).fill(0);
  let s = 0;
  for (let i = 6; i >= 0; i--) { co[i] = t % 3; s += co[i]; t = (t / 3) | 0; }
  co[7] = (3 - (s % 3)) % 3;
  return co;
}
function flipOf(eo) { let f = 0; for (let i = 0; i < 11; i++) f = f * 2 + eo[i]; return f; }
function eoFromFlip(f) {
  const eo = new Array(12).fill(0);
  let s = 0;
  for (let i = 10; i >= 0; i--) { eo[i] = f % 2; s += eo[i]; f = (f / 2) | 0; }
  eo[11] = s % 2;
  return eo;
}
// Slice coordinate: rank of the 4 positions holding slice edges (pieces 8..11).
function sliceOf(ep) {
  const pos = [];
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) pos.push(i);
  return binom(pos[3], 4) + binom(pos[2], 3) + binom(pos[1], 2) + binom(pos[0], 1);
}
const SOLVED_SLICE = 494; // sliceOf of the solved cube
function epFromSlice(s) {
  let rem = s;
  const pos = [0, 0, 0, 0];
  for (let k = 4; k >= 1; k--) {
    let n = k - 1;
    while (binom(n + 1, k) <= rem) n++;
    pos[k - 1] = n;
    rem -= binom(n, k);
  }
  const ep = new Array(12);
  const inSlice = new Set(pos);
  let u = 0, v = 8;
  for (let i = 0; i < 12; i++) ep[i] = inSlice.has(i) ? v++ : u++;
  return ep;
}
const ID_CP = [0, 1, 2, 3, 4, 5, 6, 7];
const ID_EP = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const ZERO_CO = [0, 0, 0, 0, 0, 0, 0, 0];
const ZERO_EO = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];

// ---------------------------------------------------------------------------
// 4. Move tables (built once, deterministically, at startup)
// ---------------------------------------------------------------------------
let twistMove, flipMove, sliceMove;       // [coord * 18 + move]
let cpMove2, epMove2, slicePermMove2;     // phase-2 only, [coord * 10 + pi]
const P2_MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16]; // U U2 U' D D2 D' R2 L2 F2 B2

function buildMoveTables() {
  twistMove = new Uint16Array(2187 * 18);
  for (let t = 0; t < 2187; t++) {
    const base = { cp: ID_CP.slice(), co: coFromTwist(t), ep: ID_EP.slice(), eo: ZERO_EO.slice() };
    for (let m = 0; m < 18; m++) {
      const c = cloneCube(base);
      applyMoveInPlace(c, m);
      twistMove[t * 18 + m] = twistOf(c.co);
    }
  }
  flipMove = new Uint16Array(2048 * 18);
  for (let f = 0; f < 2048; f++) {
    const base = { cp: ID_CP.slice(), co: ZERO_CO.slice(), ep: ID_EP.slice(), eo: eoFromFlip(f) };
    for (let m = 0; m < 18; m++) {
      const c = cloneCube(base);
      applyMoveInPlace(c, m);
      flipMove[f * 18 + m] = flipOf(c.eo);
    }
  }
  sliceMove = new Uint16Array(495 * 18);
  for (let s = 0; s < 495; s++) {
    const base = { cp: ID_CP.slice(), co: ZERO_CO.slice(), ep: epFromSlice(s), eo: ZERO_EO.slice() };
    for (let m = 0; m < 18; m++) {
      const c = cloneCube(base);
      applyMoveInPlace(c, m);
      sliceMove[s * 18 + m] = sliceOf(c.ep);
    }
  }
  // Phase-2 move tables. Valid only for the 10 phase-2 moves, where UD
  // edges stay in UD positions and slice edges stay in the slice.
  cpMove2 = new Uint16Array(40320 * 10);
  for (let p = 0; p < 40320; p++) {
    const base = { cp: permFromIndex(p, 8), co: ZERO_CO.slice(), ep: ID_EP.slice(), eo: ZERO_EO.slice() };
    for (let pi = 0; pi < 10; pi++) {
      const c = cloneCube(base);
      applyMoveInPlace(c, P2_MOVES[pi]);
      cpMove2[p * 10 + pi] = permIndex(c.cp, 8);
    }
  }
  epMove2 = new Uint16Array(40320 * 10);
  for (let p = 0; p < 40320; p++) {
    const perm8 = permFromIndex(p, 8);
    const ep = ID_EP.slice();
    for (let i = 0; i < 8; i++) ep[i] = perm8[i];
    const base = { cp: ID_CP.slice(), co: ZERO_CO.slice(), ep, eo: ZERO_EO.slice() };
    for (let pi = 0; pi < 10; pi++) {
      const c = cloneCube(base);
      applyMoveInPlace(c, P2_MOVES[pi]);
      epMove2[p * 10 + pi] = permIndex(c.ep.slice(0, 8), 8);
    }
  }
  slicePermMove2 = new Uint16Array(24 * 10);
  for (let p = 0; p < 24; p++) {
    const perm4 = permFromIndex(p, 4);
    const ep = ID_EP.slice();
    for (let i = 0; i < 4; i++) ep[8 + i] = 8 + perm4[i];
    const base = { cp: ID_CP.slice(), co: ZERO_CO.slice(), ep, eo: ZERO_EO.slice() };
    for (let pi = 0; pi < 10; pi++) {
      const c = cloneCube(base);
      applyMoveInPlace(c, P2_MOVES[pi]);
      slicePermMove2[p * 10 + pi] = permIndex(c.ep.slice(8, 12).map((v) => v - 8), 4);
    }
  }
}

// ---------------------------------------------------------------------------
// 5. Pruning tables (BFS, deterministic). dist 255 = unvisited.
//    twSlice / flSlice : phase 1, index twist*495+slice / flip*495+slice.
//    cpSlice / epSlice : phase 2, index perm*24+slicePerm.
// ---------------------------------------------------------------------------
function bfsPrune(size, start, nextFn) {
  const dist = new Uint8Array(size).fill(255);
  const queue = new Int32Array(size);
  let head = 0, tail = 0;
  dist[start] = 0;
  queue[tail++] = start;
  while (head < tail) {
    const s = queue[head++];
    const d = dist[s] + 1;
    nextFn(s, d, (ns) => {
      if (dist[ns] === 255) { dist[ns] = d; queue[tail++] = ns; }
    });
  }
  return dist;
}
let twSlicePrun, flSlicePrun, cpSlicePrun, epSlicePrun;
function buildPruningTables() {
  twSlicePrun = bfsPrune(2187 * 495, 0 * 495 + SOLVED_SLICE, (s, d, visit) => {
    const tw = (s / 495) | 0, sl = s % 495;
    for (let m = 0; m < 18; m++) visit(twistMove[tw * 18 + m] * 495 + sliceMove[sl * 18 + m]);
  });
  flSlicePrun = bfsPrune(2048 * 495, 0 * 495 + SOLVED_SLICE, (s, d, visit) => {
    const fl = (s / 495) | 0, sl = s % 495;
    for (let m = 0; m < 18; m++) visit(flipMove[fl * 18 + m] * 495 + sliceMove[sl * 18 + m]);
  });
  cpSlicePrun = bfsPrune(40320 * 24, 0, (s, d, visit) => {
    const cp = (s / 24) | 0, sp = s % 24;
    for (let pi = 0; pi < 10; pi++) visit(cpMove2[cp * 10 + pi] * 24 + slicePermMove2[sp * 10 + pi]);
  });
  epSlicePrun = bfsPrune(40320 * 24, 0, (s, d, visit) => {
    const ep = (s / 24) | 0, sp = s % 24;
    for (let pi = 0; pi < 10; pi++) visit(epMove2[ep * 10 + pi] * 24 + slicePermMove2[sp * 10 + pi]);
  });
}

// ---------------------------------------------------------------------------
// 6. Search. Node-count budgets only (deterministic).
//
// Two modes, one DFS:
//  - stopAtFirst: find any solution with total length <= totalCap; return
//    it, or null if exhaustively none.
//  - improve: start from initialBest and keep the shortest solution found
//    while exploring; at every subgroup node, phase 2 is only allowed to
//    *beat* the current best, so the bound tightens as better solutions
//    appear. Returns the best found (at least initialBest), even on
//    budget abort.
//
// The phase-1 search is iterative deepening on the phase-1 depth d1
// (from the root heuristic up to ~13): the DFS at a given d1 is pruned
// by depth + h1 > d1, which bites hard near the leaves. Capping the DFS
// at the *total* length instead does not prune at all (h1 <= 9 always,
// so depth + h1 <= totalCap is vacuous until depth ~12) and the tree
// explodes before ever reaching the subgroup.
// ---------------------------------------------------------------------------
const ABORT = Symbol('abort');
const P2_ABORT = Symbol('p2abort'); // one phase-2 attempt exceeded its own budget: skip the node, keep searching
const oppFace = (a, b) => ((a + 3) % 6) === b; // U<->D, R<->L, F<->B

// Solve one cube. Tables must be built first.
function solveCube(startCube) {
  if (isSolvedCube(startCube)) return [];
  const startTw = twistOf(startCube.co);
  const startFl = flipOf(startCube.eo);
  const startSl = sliceOf(startCube.ep);
  const startH1 = Math.max(twSlicePrun[startTw * 495 + startSl], flSlicePrun[startFl * 495 + startSl]);

  const MAXD = 16;
  const path1 = new Array(MAXD);          // phase-1 moves by depth
  const path2 = new Array(MAXD + 1);      // phase-2 moves by depth
  const twSt = new Int32Array(MAXD + 1);  // twist by phase-1 depth
  const flSt = new Int32Array(MAXD + 1);
  const slSt = new Int32Array(MAXD + 1);
  const cpSt = new Int32Array((MAXD + 1) * 8); // corner perm by depth
  const epSt = new Int32Array((MAXD + 1) * 12); // edge perm by depth
  // Candidate-move scratch for phase 2, indexed by depth (recursion-safe).
  const c2Pi = new Int32Array(26 * 10);
  const c2Cp = new Int32Array(26 * 10);
  const c2Ep = new Int32Array(26 * 10);
  const c2Sp = new Int32Array(26 * 10);
  const c2H = new Int32Array(26 * 10);

  // Per-run state.
  let nodeCount = 0;
  let nodeLimit = 0;
  let p2Start = 0;        // nodeCount at the start of the current phase-2 attempt
  let best = null;        // best solution array (improve mode)
  let totalCap = 21;      // stopAtFirst mode: total length cap
  let stopAtFirst = true;
  // Nodes one phase-2 attempt may spend: proving "no solution <= cap" at
  // a single subgroup node can otherwise eat the whole budget, while
  // other subgroup nodes would have yielded a short solution.
  const P2_LIMIT = 30000;

  // Phase-2 DFS from a subgroup state, with a hard depth limit. Returns
  // length found (>=0), -1 if exhaustively none within `limit`, or ABORT.
  // Call only with a *tight* limit (iterative deepening below): a loose
  // limit makes the tree explode, since the heuristic only bites near it.
  function dfs2(cp, ep, sp, depth, limit, prevFace) {
    if (++nodeCount > nodeLimit) return ABORT;
    if (nodeCount - p2Start > P2_LIMIT) return P2_ABORT;
    if (cp === 0 && ep === 0 && sp === 0) return depth;
    const h = Math.max(cpSlicePrun[cp * 24 + sp], epSlicePrun[ep * 24 + sp]);
    if (depth + h > limit) return -1;
    if (depth === limit) return -1;
    // Try the moves that most reduce the phase-2 heuristic first (stable
    // order on ties, so the search stays deterministic).
    let nc = 0;
    const base2 = depth * 10;
    for (let pi = 0; pi < 10; pi++) {
      const m = P2_MOVES[pi];
      const face = (m / 3) | 0;
      if (face === prevFace) continue;
      if (prevFace >= 0 && oppFace(face, prevFace) && face < prevFace) continue;
      const ncp = cpMove2[cp * 10 + pi], nep = epMove2[ep * 10 + pi], nsp = slicePermMove2[sp * 10 + pi];
      c2Pi[base2 + nc] = pi; c2Cp[base2 + nc] = ncp; c2Ep[base2 + nc] = nep; c2Sp[base2 + nc] = nsp;
      c2H[base2 + nc] = Math.max(cpSlicePrun[ncp * 24 + nsp], epSlicePrun[nep * 24 + nsp]);
      nc++;
    }
    for (let i = 1; i < nc; i++) {
      const h = c2H[base2 + i], pi = c2Pi[base2 + i], a = c2Cp[base2 + i], b = c2Ep[base2 + i], c = c2Sp[base2 + i];
      let j = i - 1;
      while (j >= 0 && c2H[base2 + j] > h) {
        c2H[base2 + j + 1] = c2H[base2 + j]; c2Pi[base2 + j + 1] = c2Pi[base2 + j];
        c2Cp[base2 + j + 1] = c2Cp[base2 + j]; c2Ep[base2 + j + 1] = c2Ep[base2 + j]; c2Sp[base2 + j + 1] = c2Sp[base2 + j];
        j--;
      }
      c2H[base2 + j + 1] = h; c2Pi[base2 + j + 1] = pi; c2Cp[base2 + j + 1] = a; c2Ep[base2 + j + 1] = b; c2Sp[base2 + j + 1] = c;
    }
    for (let ci = 0; ci < nc; ci++) {
      path2[depth] = P2_MOVES[c2Pi[base2 + ci]];
      const r = dfs2(c2Cp[base2 + ci], c2Ep[base2 + ci], c2Sp[base2 + ci], depth + 1, limit, (P2_MOVES[c2Pi[base2 + ci]] / 3) | 0);
      if (r !== -1) return r;
    }
    return -1;
  }

  // Phase-1 DFS with depth limit d1. stopAtFirst mode: returns a solution
  // array, null, or ABORT. Improve mode: returns ABORT, or null when the
  // tree at this d1 is done (best holds the result either way).
  function dfs1(depth, prevFace, d1) {
    if (++nodeCount > nodeLimit) return ABORT;
    const tw = twSt[depth], fl = flSt[depth], sl = slSt[depth];
    const h1 = Math.max(twSlicePrun[tw * 495 + sl], flSlicePrun[fl * 495 + sl]);
    if (depth + h1 > d1) return null;
    if (!stopAtFirst && depth + h1 >= best.length) return null;
    if (h1 === 0) {
      // In the subgroup: corner/edge perms are readable from the stacks.
      const cp = permIndex(Array.from(cpSt.subarray(depth * 8, depth * 8 + 8)), 8);
      const ep = permIndex(Array.from(epSt.subarray(depth * 12, depth * 12 + 8)), 8);
      const sp = permIndex(Array.from(epSt.subarray(depth * 12 + 8, depth * 12 + 12), (v) => v - 8), 4);
      const h2 = Math.max(cpSlicePrun[cp * 24 + sp], epSlicePrun[ep * 24 + sp]);
      const cap2 = stopAtFirst ? totalCap - depth : best.length - 1 - depth;
      if (cap2 >= h2) {
        // Iterative deepening on the phase-2 length: shortest first, so
        // each attempt is a tight, cheap search. One node budget covers
        // all lengths tried at this subgroup node.
        p2Start = nodeCount;
        for (let l2 = h2; l2 <= cap2; l2++) {
          const r2 = dfs2(cp, ep, sp, 0, l2, -1);
          if (r2 === ABORT) return ABORT;
          if (r2 === P2_ABORT) break; // inconclusive here; move on
          if (r2 >= 0) {
            const sol = path1.slice(0, depth).concat(path2.slice(0, r2));
            if (stopAtFirst) return sol;
            if (sol.length < best.length) best = sol;
            break; // shortest phase-2 for this node; longer cannot help
          }
        }
      }
    }
    if (depth >= d1) return null;
    // Fixed move order (measured faster overall than per-node heuristic
    // ordering: the ordering cost more nodes/sec than it saved).
    for (let m = 0; m < 18; m++) {
      const face = (m / 3) | 0;
      if (face === prevFace) continue;
      if (prevFace >= 0 && oppFace(face, prevFace) && face < prevFace) continue;
      twSt[depth + 1] = twistMove[tw * 18 + m];
      flSt[depth + 1] = flipMove[fl * 18 + m];
      slSt[depth + 1] = sliceMove[sl * 18 + m];
      const mv = MOVE18[m];
      for (let i = 0; i < 8; i++) cpSt[(depth + 1) * 8 + i] = cpSt[depth * 8 + mv.cp[i]];
      for (let i = 0; i < 12; i++) epSt[(depth + 1) * 12 + i] = epSt[depth * 12 + mv.ep[i]];
      path1[depth] = m;
      const r = dfs1(depth + 1, face, d1);
      if (r !== null) return r;
    }
    return null;
  }

  function initStacks() {
    twSt[0] = startTw; flSt[0] = startFl; slSt[0] = startSl;
    for (let i = 0; i < 8; i++) cpSt[i] = startCube.cp[i];
    for (let i = 0; i < 12; i++) epSt[i] = startCube.ep[i];
  }

  // Quick pass: any solution <= 21. One always exists: the scramble
  // itself is 16-18 moves, so the cube's optimal distance is <= 18.
  // Phase-1 depth is deepened from the root heuristic upward.
  stopAtFirst = true;
  totalCap = 21;
  nodeCount = 0; nodeLimit = 1500000;
  initStacks();
  for (let d1 = startH1; d1 <= 12; d1++) {
    best = dfs1(0, -1, d1);
    if (best !== null) break;
  }
  if (best === ABORT || best === null) {
    totalCap = 22;
    nodeCount = 0; nodeLimit = 3000000;
    initStacks();
    for (let d1 = startH1; d1 <= 13; d1++) {
      best = dfs1(0, -1, d1);
      if (best !== null) break;
    }
  }
  if (best === ABORT || best === null) {
    totalCap = 24;
    nodeCount = 0; nodeLimit = 5000000;
    initStacks();
    for (let d1 = startH1; d1 <= 14; d1++) {
      best = dfs1(0, -1, d1);
      if (best !== null) break;
    }
  }
  if (best === ABORT || best === null) return null; // caller falls back

  // Optimisation pass: deepen phase 1 once more, keep beating the best.
  // (best is a valid solution already, so this can only improve it.)
  stopAtFirst = false;
  nodeCount = 0; nodeLimit = 12000000;
  initStacks();
  for (let d1 = startH1; d1 <= 13; d1++) {
    if (dfs1(0, -1, d1) === ABORT) break;
  }
  return best;
}

function verifySolution(cube, moves) {
  if (moves === null) return false;
  const c = cloneCube(cube);
  for (const m of moves) applyMoveInPlace(c, m);
  return isSolvedCube(c);
}

// ---------------------------------------------------------------------------
// 7. Main: read /input, solve, write /output. Never throws per cube.
// ---------------------------------------------------------------------------
function main() {
  const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  buildMoveTables();
  buildPruningTables();
  const ids = readdirSync(I, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();
  for (const id of ids) {
    let moves = null;
    try {
      const cube = cubeFromFacelets(readFileSync(join(I, id, 'cube.txt'), 'utf8').trim());
      if (cube === null) throw new Error('bad cube.txt');
      moves = solveCube(cube);
      if (!verifySolution(cube, moves)) {
        // Last resort: one more attempt at length 24 with a big budget.
        moves = solveCube(cube);
        if (!verifySolution(cube, moves)) moves = null;
      }
    } catch (e) {
      console.error(id + ': ' + (e && e.message ? e.message : e));
      moves = null;
    }
    mkdirSync(join(O, id), { recursive: true });
    writeFileSync(join(O, id, 'solution.txt'), (moves ?? []).map(moveName).join(' ') + '\n');
    console.error(id + ': ' + (moves === null ? 'FAILED' : moves.length + ' moves'));
  }
}
main();
