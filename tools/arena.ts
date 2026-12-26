/**
 * AI tournament, one process per pairing, spread over the CPU cores.
 *   npm run arena                       neighbouring levels on the main boards
 *   npm run arena -- '<json job>' ...   custom jobs, see Job
 */
import { spawn } from 'node:child_process';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import { DEFAULT_RULES, Rules, Topology } from '../src/engine/board';
import { Engine } from '../src/engine/game';
import { Level, LEVELS, Search, Weights, WEIGHTS } from '../src/ai/search';

interface Side { level: number; over?: Partial<Level>; w?: Partial<Weights> }
interface Job { name: string; a: Side; b: Side; rules?: Partial<Rules>; games?: number; time?: number; /** Start no new game after this many seconds. */ budget?: number }

function run(job: Job): string {
  const rules = { ...DEFAULT_RULES, ...job.rules };
  const engine = new Engine(new Topology(rules));
  const side = (s: Side) => ({
    search: new Search(engine, { ...WEIGHTS, ...s.w }), level: { ...LEVELS[s.level], ...s.over }, depth: 0, n: 0,
  });
  const A = side(job.a), B = side(job.b);
  const t0 = performance.now(), budget = (job.budget ?? 45) * 1000;
  let wins = 0, plies = 0, games = 0;
  // Always whole pairs, so both sides move first equally often.
  for (let g = 0; g < (job.games ?? 10) && (g % 2 === 1 || performance.now() - t0 < budget); g++) {
    games++;
    const s = engine.initial();
    const first = g % 2 === 0 ? A : B, second = first === A ? B : A;
    let m = 0;
    while (!s.winner && m < 1500) {
      const who = s.toMove === 1 ? first : second;
      let move: number;
      if (m < 4) { const l = engine.legalMoves(s); move = l[Math.floor(Math.random() * l.length)]; } // varied openings
      else {
        const d = who.search.choose(s, who.level, job.time ?? 0.1);
        move = d.move; who.depth += d.depth; who.n++;
      }
      engine.apply(s, move); m++;
    }
    plies += m;
    if (s.winner === (first === A ? 1 : 2)) wins++; else if (s.winner !== 1 && s.winner !== 2) wins += 0.5;
  }
  return `${job.name.padEnd(34)} A ${wins}/${games}  depth ${(A.depth / A.n).toFixed(1)} vs ${(B.depth / B.n).toFixed(1)}  ${(plies / games).toFixed(0)} plies`;
}

const args = process.argv.slice(2);
if (args[0] === '--job') console.log(run(JSON.parse(args[1])));
else {
  const boards: [string, Partial<Rules>][] = [['8x8', {}], ['4x4x4', { width: 4, height: 4, depth: 4 }]];
  const jobs: string[] = args.length ? args : boards.flatMap(([bn, rules]) => [1, 2, 3, 4, 5].map((l) => JSON.stringify({
    name: `${LEVELS[l].name} v ${LEVELS[l - 1].name} ${bn}`, a: { level: l }, b: { level: l - 1 }, rules,
  })));
  const next = async () => {
    for (let j = jobs.shift(); j; j = jobs.shift()) await new Promise((done) => {
      spawn(process.execPath, ['--import', 'tsx', fileURLToPath(import.meta.url), '--job', j!], { stdio: 'inherit' }).on('exit', done);
    });
  };
  // Leave cores free: a starved search is a weaker search, which skews results.
  await Promise.all(Array.from({ length: Math.max(1, Math.floor(availableParallelism() / 2)) }, next));
}
