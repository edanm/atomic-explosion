import { rng, shuffled, Topology } from './board';

export const DRAW = 255;
const MAX_ATOMS = 99;

/** Full game position. Players are 1..P; owner 0 with atoms means neutral. */
export class State {
  owner: Uint8Array;
  count: Uint8Array;
  /** Cells held, by player. */
  cells: Int32Array;
  moved: Uint8Array;
  alive: Uint8Array;
  toMove = 1;
  /** Atoms the current player still has to place this turn. */
  left = 1;
  round = 1;
  /** 0 = still playing, DRAW = draw, otherwise the winning player. */
  winner = 0;

  constructor(n: number, readonly players: number) {
    this.owner = new Uint8Array(n);
    this.count = new Uint8Array(n);
    this.cells = new Int32Array(players + 1);
    this.moved = new Uint8Array(players + 1);
    this.alive = new Uint8Array(players + 1).fill(1, 1);
  }

  copyFrom(s: State): this {
    this.owner.set(s.owner); this.count.set(s.count); this.cells.set(s.cells);
    this.moved.set(s.moved); this.alive.set(s.alive);
    this.toMove = s.toMove; this.left = s.left; this.round = s.round; this.winner = s.winner;
    return this;
  }
  clone(): State { return new State(this.owner.length, this.players).copyFrom(this); }
}

export interface Wave {
  exploded: number[];
  /** Board right after the cells blew up, while atoms are in flight. */
  midOwner: Uint8Array;
  midCount: Uint8Array;
  /** Board once the atoms have landed. */
  owner: Uint8Array;
  count: Uint8Array;
}

/** Everything needed to animate one move. */
export interface MoveRecord {
  cell: number;
  player: number;
  placedOwner: Uint8Array;
  placedCount: Uint8Array;
  waves: Wave[];
}

export class Engine {
  readonly n: number;
  /** Waves triggered by the last apply(). */
  lastWaves = 0;
  private mark: Int32Array;
  private stamp = 0;
  private queue: Int32Array;
  private next: Int32Array;

  constructor(readonly topo: Topology) {
    this.n = topo.n;
    this.mark = new Int32Array(this.n);
    this.queue = new Int32Array(this.n);
    this.next = new Int32Array(this.n);
  }

  initial(firstPlayer = 1): State {
    const { rules } = this.topo;
    const s = new State(this.n, rules.players);
    s.toMove = firstPlayer;
    s.left = rules.atomsPerTurn;
    let want = Math.floor((this.topo.playable * rules.neutralPct) / 100);
    if (want > 0) for (const c of shuffled(this.n, rng(rules.seed ^ 0x9e3779b9))) {
      if (want === 0) break;
      if (!this.topo.blocked[c]) { s.count[c] = 1; want--; }
    }
    return s;
  }

  isLegal(s: State, c: number): boolean {
    if (s.winner || c < 0 || c >= this.n || this.topo.blocked[c]) return false;
    return this.topo.rules.placement === 'any' || s.owner[c] === 0 || s.owner[c] === s.toMove;
  }

  legalMoves(s: State): number[] {
    const out: number[] = [];
    for (let c = 0; c < this.n; c++) if (this.isLegal(s, c)) out.push(c);
    return out;
  }

  /** Plays a legal move in place. Pass `rec` to capture every wave for animation. */
  apply(s: State, cell: number, rec?: MoveRecord): void {
    const { nbr, off, limit, rules } = this.topo;
    const { owner, count, cells } = s;
    const p = s.toMove;
    const carry = rules.overflow === 'carry';

    s.moved[p] = 1;
    if (owner[cell] !== p) {
      if (owner[cell]) cells[owner[cell]]--;
      owner[cell] = p;
      cells[p]++;
    }
    if (count[cell] < MAX_ATOMS) count[cell]++;
    if (rec) {
      rec.cell = cell; rec.player = p;
      rec.placedOwner = owner.slice(); rec.placedCount = count.slice(); rec.waves = [];
    }

    let queue = this.queue, next = this.next;
    let len = 0, waves = 0;
    if (count[cell] > limit[cell]) queue[len++] = cell;
    while (len > 0 && waves < rules.maxWaves) {
      waves++;
      const stamp = ++this.stamp;
      let nlen = 0;
      // Every unstable cell blows at the same instant...
      for (let i = 0; i < len; i++) {
        const c = queue[i];
        count[c] = carry ? count[c] - limit[c] - 1 : 0;
        if (count[c] === 0) { owner[c] = 0; cells[p]--; }
        else if (count[c] > limit[c]) { this.mark[c] = stamp; next[nlen++] = c; }
      }
      const wave: Wave | null = rec ? {
        exploded: Array.from(queue.subarray(0, len)),
        midOwner: owner.slice(), midCount: count.slice(), owner, count,
      } : null;
      // ...then all their atoms land together.
      for (let i = 0; i < len; i++) {
        const c = queue[i];
        for (let k = off[c], e = off[c + 1]; k < e; k++) {
          const t = nbr[k];
          const o = owner[t];
          if (o !== p) { if (o) cells[o]--; cells[p]++; owner[t] = p; }
          if (count[t] < MAX_ATOMS) count[t]++;
          if (count[t] > limit[t] && this.mark[t] !== stamp) { this.mark[t] = stamp; next[nlen++] = t; }
        }
      }
      if (rec && wave) {
        wave.owner = owner.slice(); wave.count = count.slice();
        rec.waves.push(wave);
      }
      const swap = queue; queue = next; next = swap;
      len = nlen;
      // Rivals are gone: the game is decided, however long the reaction would run on.
      if (len > 0 && this.rivalsGone(s, p)) break;
    }
    this.lastWaves = waves;
    this.endMove(s, p);
  }

  record(s: State, cell: number): MoveRecord {
    const rec = {} as MoveRecord;
    this.apply(s, cell, rec);
    return rec;
  }

  private rivalsGone(s: State, p: number): boolean {
    for (let q = 1; q <= s.players; q++) {
      if (q !== p && s.alive[q] && (!s.moved[q] || s.cells[q] > 0)) return false;
    }
    return true;
  }

  private endMove(s: State, p: number): void {
    const { rules } = this.topo;
    let living = 0, allMoved = true;
    for (let q = 1; q <= s.players; q++) {
      if (!s.alive[q]) continue;
      if (s.moved[q] && s.cells[q] === 0) { s.alive[q] = 0; continue; }
      living++;
      if (!s.moved[q]) allMoved = false;
    }
    if (living <= 1) { s.winner = p; return; }
    if (rules.win === 'domination' && allMoved
      && s.cells[p] * 100 >= rules.dominationPct * this.topo.playable) { s.winner = p; return; }

    if (--s.left > 0) return;
    s.left = rules.atomsPerTurn;
    for (let guard = 0; guard <= s.players; guard++) {
      if (++s.toMove > s.players) {
        s.toMove = 1;
        s.round++;
        if (rules.roundLimit > 0 && s.round > rules.roundLimit) { s.winner = this.leader(s); return; }
      }
      if (!s.alive[s.toMove]) continue;
      if (s.cells[s.toMove] > 0 || this.hasMove(s)) return;
      // Never got onto the board and there is no room left.
      s.alive[s.toMove] = 0;
      if (--living === 1) { s.winner = s.alive.indexOf(1); return; }
    }
  }

  private hasMove(s: State): boolean {
    for (let c = 0; c < this.n; c++) if (this.isLegal(s, c)) return true;
    return false;
  }

  /** Most cells, then most atoms, else a draw. */
  private leader(s: State): number {
    const atoms = atomTotals(s);
    let best = 0, tie = false;
    for (let q = 1; q <= s.players; q++) {
      if (!s.alive[q]) continue;
      if (!best) { best = q; continue; }
      const diff = s.cells[q] - s.cells[best] || atoms[q] - atoms[best];
      if (diff > 0) { best = q; tie = false; } else if (diff === 0) tie = true;
    }
    return tie ? DRAW : best;
  }
}

export function atomTotals(s: State): number[] {
  const t = new Array<number>(s.players + 1).fill(0);
  for (let c = 0; c < s.count.length; c++) t[s.owner[c]] += s.count[c];
  return t;
}
