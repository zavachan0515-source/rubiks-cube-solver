// Test harness for the Rubik's Cube solver (development only; not run by the grader).
//   node test.mjs <kitDir> [seed] [count]
// Generates `count` random scramble sets (10 cubes each, same format as the
// kit generator: 16-18 moves, no cancelling neighbours), runs main.ts on
// each set twice (the two runs must be byte-identical), verifies every
// solution with the kit's own checker, and prints lengths, times and the
// kit scorer's score. Exits non-zero if any cube is unsolved or the two
// runs differ.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const kitDir = process.argv[2];
const seedBase = Number(process.argv[3] ?? 12345);
const sets = Number(process.argv[4] ?? 3);
if (!kitDir || !existsSync(join(kitDir, 'program/scorer/score.ts'))) {
  console.error('usage: node test.mjs <kitDir> [seedBase] [sets]');
  process.exit(2);
}
const { generate } = await import(join(kitDir, 'program/generator/subject/generate.mjs'));
const { points } = await import(join(kitDir, 'program/scorer/checker/check.mjs'));

// Deterministic RNG with the kit's int(lo, hi) contract (both inclusive).
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const sha256 = (b) => createHash('sha256').update(b).digest('hex');

function runMain(inputDir, outDir) {
  const t0 = Date.now();
  const r = spawnSync(process.execPath, ['main.ts'], {
    cwd: fileURLToPath(new URL('.', import.meta.url)),
    env: { ...process.env, MAKEFUN_INPUT_DIR: inputDir, MAKEFUN_OUTPUT_DIR: outDir },
    encoding: 'utf8',
  });
  const ms = Date.now() - t0;
  if (r.status !== 0) throw new Error('main.ts failed: ' + r.stderr);
  return { ms, stderr: r.stderr };
}

let allOk = true;
for (let s = 0; s < sets; s++) {
  const seed = seedBase + s;
  const rnd = mulberry32(seed);
  const rng = { int: (lo, hi) => lo + Math.floor(rnd() * (hi - lo + 1)) };
  const root = `/tmp/randtest-${seed}`;
  rmSync(root, { recursive: true, force: true });
  const inputDir = join(root, 'input');
  const refDir = join(root, 'reference');
  const instances = [];
  for (let k = 0; k < 10; k++) {
    const id = 'i' + String(k + 1).padStart(3, '0');
    const { files, key } = generate(rng);
    mkdirSync(join(inputDir, id), { recursive: true });
    mkdirSync(join(refDir, id), { recursive: true });
    writeFileSync(join(inputDir, id, 'cube.txt'), files['cube.txt']);
    writeFileSync(join(refDir, id, 'cube.txt'), files['cube.txt']);
    instances.push({ id, files: [{ name: 'cube.txt', kind: 'text', sha256: sha256(files['cube.txt']) }], key });
  }
  writeFileSync(join(refDir, 'manifest.json'), JSON.stringify({ format: 'makefun/solver-home/manifest/v1', instances }) + '\n');

  const out1 = join(root, 'out1'), out2 = join(root, 'out2');
  const r1 = runMain(inputDir, out1);
  const r2 = runMain(inputDir, out2);
  // Determinism: byte-identical outputs across runs.
  let deterministic = true;
  for (const inst of instances) {
    const a = readFileSync(join(out1, inst.id, 'solution.txt'));
    const b = readFileSync(join(out2, inst.id, 'solution.txt'));
    if (!a.equals(b)) { deterministic = false; console.error(`NON-DETERMINISTIC: set ${seed} ${inst.id}`); }
  }
  // Score with the kit's own checker (independent verification).
  let total = 0;
  const lens = [];
  for (const inst of instances) {
    const files = { 'cube.txt': readFileSync(join(refDir, inst.id, 'cube.txt'), 'utf8') };
    const outputs = { 'solution.txt': readFileSync(join(out1, inst.id, 'solution.txt'), 'utf8') };
    const res = points(files, inst.key, outputs);
    total += res.points;
    const n = outputs['solution.txt'].trim().split(/\s+/).filter(Boolean).length;
    lens.push(n);
    if (res.points < 200 || !res.valid) { allOk = false; console.error(`UNSOLVED: set ${seed} ${inst.id}: ${res.detail}`); }
  }
  const score = Math.floor((total * 1000) / 10 + 0.5);
  const sorted = [...lens].sort((a, b) => a - b);
  const mean = (lens.reduce((a, b) => a + b, 0) / lens.length).toFixed(1);
  console.log(`set seed=${seed}: score=${score} lengths=[${lens.join(',')}] mean=${mean} median=${sorted[5]} max=${sorted[9]} ` +
    `time1=${(r1.ms / 1000).toFixed(1)}s time2=${(r2.ms / 1000).toFixed(1)}s deterministic=${deterministic}`);
  if (!deterministic) allOk = false;
}
console.log(allOk ? 'ALL OK' : 'FAILURES PRESENT');
process.exit(allOk ? 0 : 1);
