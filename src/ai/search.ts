import { Engine, State } from '../engine/game';

export interface Weights {
  atom: number;
  /** A cell holding its maximum: one atom away from blowing. */
  critical: number;
  /** Own cell next to an enemy critical cell. */
  threat: number;
  /** Same, when the enemy is the one to move. */
  threatNow: number;
  /** Bonus per missing neighbour (corners and edges are harder to hit). */
  border: number;
  /** Own critical cells touching each other, per link. */
  link: number;
}

export const WEIGHTS: Weights = { atom: 1, critical: 1.5, threat: 2.5, threatNow: 2, border: 0.6, link: 0.6 };

export interface Level {
  name: string;
  blurb: string;
  /** Search depth ceiling. */
  depth: number;
  ms: number;
  /** Evaluation noise. */
  noise: number;
  /** Chance of playing a completely random move. */
  blunder: number;
  /** Moves considered at each node below the root. */
  beam: number;
  /** Moves kept at the root from depth 3 on (default: all). */
  rootBeam?: number;
}

export const LEVELS: Level[] = [
  { name: 'Spark', blurb: 'Mostly guesses. Good for learning the rules.', depth: 1, ms: 50, noise: 14, blunder: 0.35, beam: 99 },
  { name: 'Ember', blurb: 'Grabs what it sees, misses a lot.', depth: 1, ms: 50, noise: 5, blunder: 0.08, beam: 99 },
  { name: 'Fission', blurb: 'Solid play, but only looks one reply ahead.', depth: 2, ms: 300, noise: 1.5, blunder: 0, beam: 24 },
  { name: 'Fusion', blurb: 'Plans several moves ahead and punishes mistakes.', depth: 4, ms: 500, noise: 0, blunder: 0, beam: 16 },
  { name: 'Supernova', blurb: 'Searches deep. Expect to lose.', depth: 30, ms: 1200, noise: 0, blunder: 0, beam: 14 },
  { name: 'Singularity', blurb: 'Thinks as long as it needs. Good luck.', depth: 40, ms: 3500, noise: 0, blunder: 0, beam: 14 },
];

const WIN = 1e6;
const MAX_PLY = 48;
const TT_BITS = 17;
const EXACT = 1, LOWER = 2, UPPER = 3;

class Timeout extends Error {}

export interface Decision { move: number; score: number; depth: number; nodes: number }

/**
 * Iterative-deepening alpha-beta. With three or more players it is "paranoid":
 * everyone else is assumed to be playing against the searcher.
 */
export class Search {
  private pool: State[];
  private moves: Int32Array[];
  private scores: Float64Array[];
  private zobrist: Int32Array;
  private ttKey = new Int32Array(1 << TT_BITS);
  private ttInfo = new Int32Array(1 << TT_BITS);
  private ttScore = new Float64Array(1 << TT_BITS);
  private me = 1;
  private deadline = 0;
  private nodes = 0;
  private beam = 99;

  constructor(private engine: Engine, private w: Weights = WEIGHTS) {
    const { n, topo } = engine;
    const make = () => new State(n, topo.rules.players);
    this.pool = Array.from({ length: MAX_PLY + 2 }, make);
    this.moves = Array.from({ length: MAX_PLY + 2 }, () => new Int32Array(n));
    this.scores = Array.from({ length: MAX_PLY + 2 }, () => new Float64Array(n));
    this.zobrist = new Int32Array(n * 1024);
    for (let i = 0; i < this.zobrist.length; i++) this.zobrist[i] = (Math.random() * 4294967296) | 0;
  }

  choose(root: State, level: Level, timeScale = 1): Decision {
    const { engine } = this;
    const legal = engine.legalMoves(root);
    this.me = root.toMove;
    this.nodes = 0;
    this.beam = level.beam;
    if (legal.length === 1) return { move: legal[0], score: 0, depth: 0, nodes: 0 };
    if (Math.random() < level.blunder) {
      return { move: legal[Math.floor(Math.random() * legal.length)], score: 0, depth: 0, nodes: 0 };
    }
    this.ttKey.fill(0); this.ttInfo.fill(0);
    const start = now();
    this.deadline = Infinity;

    // Depth 1 always completes. The tiny random term varies openings.
    const s = this.pool[0];
    let list = legal.map((move) => {
      engine.apply(s.copyFrom(root), move);
      return { move, score: this.evaluate(s) + Math.random() * 0.01 + (Math.random() - 0.5) * 2 * level.noise };
    }).sort((a, b) => b.score - a.score);
    let depth = 1;

    this.deadline = start + level.ms * timeScale;
    try {
      while (depth < level.depth && depth < MAX_PLY && Math.abs(list[0].score) < WIN / 2) {
        const d = depth + 1;
        let alpha = -Infinity;
        const next: { move: number; score: number }[] = [];
        if (d >= 3 && level.rootBeam) list = list.slice(0, level.rootBeam);
        try {
          for (const { move } of list) {
            engine.apply(s.copyFrom(root), move);
            // Noise needs exact scores, so noisy levels search with an open window.
            const jitter = level.noise ? (Math.random() - 0.5) * 2 * level.noise : 0;
            const score = this.search(s, d - 1, level.noise ? -Infinity : alpha, Infinity, 1) + jitter;
            next.push({ move, score });
            if (score > alpha) alpha = score;
          }
        } catch (e) {
          if (!(e instanceof Timeout)) throw e;
          // A partial pass began with the previous best, so a better move found in it counts.
          if (next.length > 1) list = [next.reduce((a, b) => (b.score > a.score ? b : a))];
          throw e;
        }
        // Stable sort keeps the earlier (properly scored) move first among cut-off ties.
        list = next.sort((a, b) => b.score - a.score);
        depth = d;
        if (now() - start > level.ms * timeScale * 0.55) break;
      }
    } catch (e) {
      if (!(e instanceof Timeout)) throw e;
    }
    return { move: list[0].move, score: list[0].score, depth, nodes: this.nodes };
  }

  private search(s: State, depth: number, alpha: number, beta: number, ply: number): number {
    if (s.winner) return s.winner === this.me ? WIN - ply : s.winner === 255 ? 0 : -WIN + ply;
    if (!s.alive[this.me]) return -WIN + ply;
    if (depth === 0) return this.evaluate(s);
    if ((++this.nodes & 63) === 0 && now() > this.deadline) throw new Timeout();

    const { engine } = this;
    const maxing = s.toMove === this.me;
    const key = this.hash(s);
    const slot = key & ((1 << TT_BITS) - 1);
    let ttMove = -1;
    if (this.ttKey[slot] === key && this.ttInfo[slot]) {
      const info = this.ttInfo[slot];
      ttMove = info >>> 10;
      if (((info >>> 2) & 255) === depth) {
        const v = this.ttScore[slot], flag = info & 3;
        if (flag === EXACT) return v;
        if (flag === LOWER && v >= beta) return v;
        if (flag === UPPER && v <= alpha) return v;
      }
    }

    const child = this.pool[ply];
    const moves = this.moves[ply], scores = this.scores[ply];
    if (depth === 1) {
      // Last ply: stop at the first refutation. Loaded cells go first, being the likeliest.
      const { limit } = engine.topo;
      let best = maxing ? -Infinity : Infinity;
      for (let pass = 0; pass < 2; pass++) for (let c = 0; c < engine.n; c++) {
        if ((s.count[c] >= limit[c]) !== (pass === 0) || !engine.isLegal(s, c)) continue;
        engine.apply(child.copyFrom(s), c);
        const v = this.search(child, 0, 0, 0, ply + 1);
        if (maxing) { if (v > best) best = v; if (v >= beta) return v; }
        else { if (v < best) best = v; if (v <= alpha) return v; }
      }
      return best;
    }
    let count = 0;
    for (let c = 0; c < engine.n; c++) {
      if (!engine.isLegal(s, c)) continue;
      engine.apply(child.copyFrom(s), c);
      const v = this.search(child, 0, 0, 0, ply + 1);
      if (v >= WIN / 2 && maxing) return v;
      if (v <= -WIN / 2 && !maxing) return v;
      moves[count] = c;
      scores[count++] = (maxing ? v : -v) + (c === ttMove ? WIN * 2 : 0);
    }
    const a0 = alpha, b0 = beta;
    let best = maxing ? -Infinity : Infinity, bestMove = -1;
    const limit = Math.min(count, this.beam);
    for (let i = 0; i < limit; i++) {
      let top = i;
      for (let j = i + 1; j < count; j++) if (scores[j] > scores[top]) top = j;
      const m = moves[top], sc = scores[top];
      moves[top] = moves[i]; scores[top] = scores[i]; moves[i] = m; scores[i] = sc;
      engine.apply(child.copyFrom(s), m);
      const v = this.search(child, depth - 1, alpha, beta, ply + 1);
      if (maxing) {
        if (v > best) { best = v; bestMove = m; }
        if (v > alpha) alpha = v;
      } else {
        if (v < best) { best = v; bestMove = m; }
        if (v < beta) beta = v;
      }
      if (alpha >= beta) break;
    }
    this.ttKey[slot] = key;
    this.ttScore[slot] = best;
    this.ttInfo[slot] = (bestMove << 10) | (depth << 2) | (best <= a0 ? UPPER : best >= b0 ? LOWER : EXACT);
    return best;
  }

  /** Position value for the searching player. */
  evaluate(s: State): number {
    const { me, w } = this;
    if (s.winner) return s.winner === me ? WIN : s.winner === 255 ? 0 : -WIN;
    if (!s.alive[me]) return -WIN;
    const { nbr, off, limit } = this.engine.topo;
    const { owner, count } = s;
    let mine = 0, theirs = 0;
    for (let c = 0; c < owner.length; c++) {
      const o = owner[c];
      if (!o) continue;
      const critical = count[c] >= limit[c];
      let v = w.atom * count[c];
      let threats = 0, now = 0, links = 0;
      for (let k = off[c], e = off[c + 1]; k < e; k++) {
        const t = nbr[k], q = owner[t];
        if (!q || count[t] < limit[t]) continue;
        if (q === o) links++;
        else { threats++; if (q === s.toMove) now = 1; }
      }
      if (critical) v += w.critical + w.link * links;
      if (threats) {
        // If it is our own turn, a critical cell can strike first.
        if (!(critical && s.toMove === o)) v -= w.threat + w.threatNow * now + 0.5 * count[c];
      } else v += w.border * Math.max(0, this.maxDegree - (off[c + 1] - off[c]));
      if (o === me) mine += v; else theirs += v;
    }
    return mine - theirs;
  }

  private _deg = 0;
  private get maxDegree(): number {
    if (!this._deg) {
      const { off } = this.engine.topo;
      for (let c = 0; c < this.engine.n; c++) this._deg = Math.max(this._deg, off[c + 1] - off[c]);
    }
    return this._deg;
  }

  private hash(s: State): number {
    let h = Math.imul(s.toMove * 31 + s.left, 0x9e3779b1) ^ Math.imul(s.round, this.engine.topo.rules.roundLimit ? 0x85ebca6b : 0);
    for (let c = 0; c < s.owner.length; c++) {
      if (s.count[c]) h ^= this.zobrist[c * 1024 + ((s.owner[c] * 100 + s.count[c]) & 1023)];
    }
    for (let p = 1; p <= s.players; p++) if (!s.moved[p]) h ^= Math.imul(p, 0x27d4eb2f);
    return h | 0;
  }
}

const now = () => performance.now();
