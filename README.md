# Rubik's Cube Solver — make.fun bounty entry

A pure-JavaScript two-phase (Kociemba-style) solver for the 3×3×3 cube,
written from scratch for the make.fun bounty
`rubiks-cube-solver-01-run-20261129` ("Build the best Rubik's Cube solver,
29 November 2026").

## Result (practice set, kit scorer)

| | Score / 1,000,000 | Mean length | Solved |
|---|---|---|---|
| This entry | **653,831** | 19.8 moves | 10/10 |
| House baseline (two-phase 1.0.0) | 564,967 | 21.7 moves | 10/10 |

Three further random 10-cube sets (same generator format): scores
702,666 / 693,318 / 668,093, all 10/10 solved, mean lengths 19.3–19.9.
Full tables in `NOTES.md`.

## Algorithm

1. **Cube model.** Cubies (`cp/co`, `ep/eo`) derived from a 3D geometric
   facelet model. The six face turns are *derived* at startup by rotating
   the solved facelet net and reading the cubie state back — no move
   tables are copied from anywhere.
2. **Phase 1** reaches the subgroup H (corners and edges oriented,
   UD-slice edges in the slice) with coordinates twist (2,187), flip
   (2,048) and slice (495), pruned by BFS-built tables
   Slice_Twist and Slice_Flip. The phase-1 search is iterative deepening
   on the phase-1 depth (from the root heuristic up to 13).
3. **Phase 2** finishes inside H with the 10 moves U/D quarter+half and
   R/L/F/B half turns, using corner permutation (40,320), UD-edge
   permutation (40,320) and slice permutation (24), pruned by BFS-built
   tables Slice_URFtoDLF and Slice_URtoDF. Phase 2 uses iterative
   deepening from its heuristic lower bound, and each phase-2 attempt
   has its own node budget so one hard subgroup node cannot eat the
   whole search.
4. **Per cube:** a quick pass finds any solution ≤ 21 moves, then an
   optimisation pass keeps beating the best solution found while
   exploring the phase-1 tree (phase 2 may only *improve* the current
   best). Every solution is verified by replaying it on the cubie cube
   before it is written.

**Determinism (required by the rules):** every search is bounded by a
*node count*, never by wall-clock time; there is no randomness, no clock
reads and no environment-dependent branching, so two executions on the
same set produce byte-identical output (verified).

## Move notation

Half-turn metric, as the checker reads it: moves separated by white
space, each a face letter `U R F D L B`, alone for a clockwise quarter
turn, with `2` for a half turn or `'` for a counter-clockwise quarter
turn. `U`, `U2` and `U'` each count as one move. Example:
`R U R' U'`.

## How to run

```sh
node main.ts            # reads /input/<id>/cube.txt, writes /output/<id>/solution.txt
```

With custom directories (as the kit's local grading does):

```sh
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

Node 22+ (the file is plain JavaScript, no dependencies, no install
step). One run over a 10-cube set takes ~14 s locally; the grader's
wall budget is 60 s for the whole set.

## Testing

```sh
node test.mjs <path-to-kit> [seedBase] [sets]
# e.g. node test.mjs /tmp/kit-.../rubiks-cube-solver-01-run-20261129-kit 12345 3
```

Generates random 10-cube sets in the kit generator's format, runs
`main.ts` twice per set (outputs must be byte-identical), verifies every
solution with the kit's own checker, and prints lengths, times and the
kit scorer's score.

## File layout

| File | What it is |
|---|---|
| `main.ts` | The entry: solver + I/O. The only file the grader runs. |
| `test.mjs` | Development test harness (random sets, determinism, kit scoring). |
| `README.md` | This file. |
| `NOTES.md` | Bounty facts, test results, blockers. |
| `LICENSE` | MIT. |

## Licence

MIT — see `LICENSE`. Copyright (c) 2026 Zhang Jie.
