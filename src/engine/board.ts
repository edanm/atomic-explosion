/** Board geometry: cells, neighbours and how many atoms each cell can hold. */

export type CellClass = 'corner' | 'edge' | 'face' | 'core';

export interface Rules {
  width: number;
  height: number;
  /** 1 = flat 2D board. */
  depth: number;
  /** Max atoms a cell holds before one more makes it explode. 0 = auto (neighbours - 1). */
  limits: Record<CellClass, number>;
  /** Diagonal cells count as adjacent too. */
  diagonal: boolean;
  /** Opposite sides of the board are connected. */
  wrap: boolean;
  /** Atoms beyond the critical one: stay in the cell, or are lost. */
  overflow: 'carry' | 'reset';
  /** 'own' = only empty or own cells, 'any' = opponents' cells too (captures them). */
  placement: 'own' | 'any';
  players: number;
  atomsPerTurn: number;
  win: 'elimination' | 'domination';
  /** Percent of cells needed for a domination win. */
  dominationPct: number;
  /** 0 = unlimited. Otherwise most cells after this many rounds wins. */
  roundLimit: number;
  /** Percent of cells that are walls. */
  holesPct: number;
  /** Percent of cells that begin with a neutral atom. */
  neutralPct: number;
  seed: number;
  /** Explosion waves allowed in one move before the reaction fizzles out. */
  maxWaves: number;
}

export const DEFAULT_RULES: Rules = {
  width: 8, height: 8, depth: 1,
  limits: { corner: 0, edge: 0, face: 0, core: 0 },
  diagonal: false, wrap: false, overflow: 'carry', placement: 'own',
  players: 2, atomsPerTurn: 1, win: 'elimination', dominationPct: 75,
  roundLimit: 0, holesPct: 0, neutralPct: 0, seed: 1, maxWaves: 300,
};

export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class Topology {
  readonly w: number;
  readonly h: number;
  readonly d: number;
  readonly n: number;
  /** Neighbours of cell c are nbr[off[c]] .. nbr[off[c + 1] - 1]. */
  readonly nbr: Int32Array;
  readonly off: Int32Array;
  readonly limit: Uint8Array;
  readonly blocked: Uint8Array;
  readonly playable: number;

  constructor(readonly rules: Rules) {
    this.w = rules.width; this.h = rules.height; this.d = rules.depth;
    this.n = this.w * this.h * this.d;
    const raw = Array.from({ length: this.n }, (_, c) => this.rawNeighbours(c));
    this.blocked = this.makeHoles(raw);
    this.off = new Int32Array(this.n + 1);
    this.limit = new Uint8Array(this.n);
    const flat: number[] = [];
    let playable = 0;
    for (let c = 0; c < this.n; c++) {
      this.off[c] = flat.length;
      if (this.blocked[c]) continue;
      playable++;
      const open = raw[c].filter((x) => !this.blocked[x]);
      flat.push(...open);
      const custom = rules.limits[this.classOf(c)];
      this.limit[c] = custom > 0 ? custom : Math.max(1, open.length - 1);
    }
    this.off[this.n] = flat.length;
    this.nbr = Int32Array.from(flat);
    this.playable = playable;
  }

  index(x: number, y: number, z = 0): number { return x + this.w * (y + this.h * z); }
  coords(c: number): [number, number, number] {
    const x = c % this.w;
    const r = (c - x) / this.w;
    return [x, r % this.h, Math.floor(r / this.h)];
  }
  neighbours(c: number): number[] {
    return Array.from(this.nbr.subarray(this.off[c], this.off[c + 1]));
  }

  classOf(c: number): CellClass {
    if (this.rules.wrap) return 'core';
    const [x, y, z] = this.coords(c);
    let sides = 0;
    if (x === 0 || x === this.w - 1) sides++;
    if (y === 0 || y === this.h - 1) sides++;
    if (this.d === 1) return sides === 2 ? 'corner' : sides === 1 ? 'edge' : 'core';
    if (z === 0 || z === this.d - 1) sides++;
    return (['core', 'face', 'edge', 'corner'] as const)[sides];
  }

  label(c: number): string {
    const [x, y, z] = this.coords(c);
    return String.fromCharCode(65 + x) + (y + 1) + (this.d > 1 ? `·${z + 1}` : '');
  }

  private rawNeighbours(c: number): number[] {
    const [x, y, z] = this.coords(c);
    const out = new Set<number>();
    for (let dz = -1; dz <= 1; dz++) for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const m = Math.abs(dx) + Math.abs(dy) + Math.abs(dz);
      if (m === 0 || (m > 1 && !this.rules.diagonal)) continue;
      let X = x + dx, Y = y + dy, Z = z + dz;
      if (this.rules.wrap) {
        X = (X + this.w) % this.w; Y = (Y + this.h) % this.h; Z = (Z + this.d) % this.d;
      } else if (X < 0 || Y < 0 || Z < 0 || X >= this.w || Y >= this.h || Z >= this.d) continue;
      const i = this.index(X, Y, Z);
      if (i !== c) out.add(i);
    }
    return [...out];
  }

  /** Random walls, never splitting the board into unreachable parts. */
  private makeHoles(raw: number[][]): Uint8Array {
    const blocked = new Uint8Array(this.n);
    let want = Math.floor((this.n * this.rules.holesPct) / 100);
    if (want <= 0) return blocked;
    const rand = rng(this.rules.seed);
    const order = shuffled(this.n, rand);
    let open = this.n;
    for (const c of order) {
      if (want === 0 || open <= 4) break;
      blocked[c] = 1;
      const start = order.find((x) => !blocked[x])!;
      const seen = new Uint8Array(this.n);
      const stack = [start];
      seen[start] = 1;
      let reached = 1;
      while (stack.length) for (const x of raw[stack.pop()!]) if (!blocked[x] && !seen[x]) {
        seen[x] = 1; reached++; stack.push(x);
      }
      if (reached === open - 1) { open--; want--; } else blocked[c] = 0;
    }
    return blocked;
  }
}

export function shuffled(n: number, rand: () => number): number[] {
  const a = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
