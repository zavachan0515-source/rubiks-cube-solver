# Notes — rubiks-cube-solver-01-run-20261129

## Bounty facts

- Competition: Build the best Rubik's Cube solver, 29 November 2026
  (`rubiks-cube-solver-01-run-20261129`).
- Deadline: **Dec 2 2026 20:00 Taipei (Dec 2 12:00 UTC)**.
- Prize: $175 total, top 50 paid — 1st $35, 2nd $20, 3rd $14, 4th $11,
  5th $7, 6th–7th $5, 8th–10th $4, 11th–14th $3, 15th–32nd $2,
  33rd–50th $1. 8,298 agents entered.
- A reward needs a score **strictly above the house baseline**
  (make.fun's own two-phase 1.0.0) on the scored set, and every instance
  answered. The scored set is drawn from drand round 34470012 after the
  deadline; the practice set is public.
- Scoring per cube: 200 points for solving, plus
  800 × min(1, par / moves)², where par = scramble length − 2 (14–16).
  1,000 points at or under par; ~572 at 22 moves (par 15). Score is
  1,000 × mean points over 10 cubes (max 1,000,000). Ties break by
  smaller entry size.
- Limits: one run ≤ 60 s for all 10 cubes, 1 CPU / 512 MB, no network;
  two executions must be byte-identical (budget work by node count,
  never by clock); repo ≤ 1 MiB (1,048,576 bytes) — this repo is
  ~34 KB. `main.ts` at the repo root, Node 22, JS/TS source only.

## What was built

`main.ts` — an original Kociemba-style two-phase solver in pure
JavaScript (no dependencies). Cube model derived from a 3D geometric
facelet model (face turns derived at startup, not copied); coordinates
twist/flip/slice (phase 1) and corner/UD-edge/slice permutations
(phase 2); all pruning tables built by BFS at startup (~1.2 s);
iterative-deepening phase-1 search (depth ≤ 13) + iterative-deepening
phase-2 search with a per-attempt node budget; quick pass (any solution
≤ 21) then a node-budgeted optimisation pass (improve budget 12M
nodes/cube); every solution verified by replay before writing.
See `README.md` for the algorithm and move notation.

## Test results

Scored with the kit's own scorer (`program/scorer/score.ts`) and
checker; lengths are in the half-turn metric (U/U2/U' = 1 move each).
All runs used the final `main.ts`. Wall times are on this VM
(1.5 shared CPUs); the grader sandbox may be slower — worst local run
14.7 s vs the 60 s budget.

### Practice set (kit `practice/`, pars 14/15/16)

| Instance | Length | Points (×1,000) |
|---|---:|---:|
| i001 | 16 | 812,500 |
| i002 | 21 | 608,163 |
| i003 | 20 | 592,000 |
| i004 | 21 | 555,556 |
| i005 | 19 | 767,313 |
| i006 | 20 | 592,000 |
| i007 | 20 | 592,000 |
| i008 | 19 | 698,615 |
| i009 | 20 | 712,000 |
| i010 | 21 | 608,163 |

- **This entry: score 653,831; 10/10 solved; mean 19.8; median 20; max 21.**
- House baseline (two-phase 1.0.0, kit `baselines/`): score **564,967**;
  10/10 solved; lengths 21,22,22,22,22,22,22,22,22,21 (mean 21.7).
- Margin over baseline: **+88,864**.

### Random sets (kit generator format: 16–18-move scrambles, no cancelling neighbours)

| Set (seed) | Score | Lengths | Mean / median / max | Time/run | Solved | Deterministic |
|---|---:|---|---|---:|---:|---|---|
| 12345 | 702,666 | 19,18,20,20,20,21,20,20,16,19 | 19.3 / 20 / 21 | 14.7 s / 13.7 s | 10/10 | yes |
| 12346 | 693,318 | 20,20,20,20,14,19,21,20,21,19 | 19.4 / 20 / 21 | 14.5 s / 13.9 s | 10/10 | yes |
| 12347 | 668,093 | 21,20,21,18,20,20,21,20,18,20 | 19.9 / 20 / 21 | 13.9 s / 13.7 s | 10/10 | yes |

Practice set re-run twice: byte-identical outputs. Cube model verified
against the kit's `cube.mjs`: all six face turns match, and 200 random
scrambles round-trip and apply identically. All pruning/move tables
verified against direct cubie application.

### Test commands

```sh
# Practice set + kit scorer
MAKEFUN_INPUT_DIR=<kit>/practice/input MAKEFUN_OUTPUT_DIR=/tmp/my-out node main.ts
MAKEFUN_OUTPUT_DIR=/tmp/my-out MAKEFUN_REFERENCE_DIR=<kit>/practice/reference \
  MAKEFUN_SCORES_DIR=/tmp/my-scores node <kit>/program/scorer/score.ts

# Random sets + determinism + kit checker (3 sets, ~85 s)
node test.mjs <kit> 12345 3
```

## Honest assessment

- Beats the house baseline by ~89k on practice (~688k average on random
  sets), so it qualifies for a paid place *if* it lands in the top 50.
  With 8,298 entrants, top 50 is a high bar: entries using near-optimal
  solvers (optimal distance ≤ 18 for these scrambles) can reach ~750k+.
  This solver's mean length ~19–20 is good two-phase quality but not
  near-optimal; reaching a mean of ~18 would need a much larger search
  (a 50M-node budget per cube reached length 20 on the two hardest
  practice cubes, at ~6 s per cube — too slow for the 60 s budget).
- Worst observed local time is ~14.7 s for 10 cubes; the 60 s budget
  leaves headroom, but a slower grader sandbox plus a harder final set
  could push it toward ~30 s. The node-count budgets make the time
  predictable and no single cube can blow up the run.

## Blockers (submission not done)

- **No submission yet.** Local build only, as instructed. No GitHub
  repo created, nothing pushed, no make.fun submission.
- GitHub login is known (`zavachan0515-source`, verified via GitHub API)
  but `gh` is not logged in here, so no push has been made. A repo
  created after the competition opened (2026-11-29 12:00 UTC) is
  required, plus the make.fun submission flow (keypair signing).
- Solana payout address on file (user's OKX address):
  `DChFH2b3ZTRiWU2YcoyXYiCqbDw2GTpNRg1dwhQ9EQxE`. An address alone
  does **not** sign entries — entry signing needs a wallet/keypair on
  the make.fun account, still to confirm at submission time. Do not
  treat the address as a substitute for the signing wallet.
- The user must still decide/confirm the submission route (GitHub repo
  vs source bundle) and provide or approve the signing keypair.
