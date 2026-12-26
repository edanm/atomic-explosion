import { describe, expect, it } from 'vitest';
import { DEFAULT_RULES, rng, Rules, Topology } from '../src/engine/board';
import { Engine, State } from '../src/engine/game';

/** Returns a description of the first bookkeeping error, or ''. */
function audit(s: State, atoms: number | null): string {
  const held = new Int32Array(s.players + 1);
  let sum = 0;
  for (let c = 0; c < s.count.length; c++) {
    sum += s.count[c];
    if (s.owner[c]) { held[s.owner[c]]++; if (!s.count[c]) return `cell ${c} owned but empty`; }
  }
  for (let p = 1; p <= s.players; p++) if (held[p] !== s.cells[p]) return `player ${p} holds ${held[p]}, book says ${s.cells[p]}`;
  return atoms !== null && sum !== atoms ? `${sum} atoms, expected ${atoms}` : '';
}

// `finishes: false`: limits above the neighbour count destroy atoms in every
// explosion, so aimless play may never end.
const variants: Record<string, { rules: Partial<Rules>; conserves?: boolean; finishes?: boolean }> = {
  classic: { rules: {} },
  cube: { rules: { width: 4, height: 4, depth: 4 } },
  four: { rules: { players: 4 } },
  wrap: { rules: { wrap: true, width: 5, height: 5 } },
  diagonal: { rules: { diagonal: true, width: 5, height: 5 } },
  unstable: { rules: { limits: { corner: 1, edge: 1, face: 1, core: 1 } }, conserves: false },
  heavy: { rules: { limits: { corner: 4, edge: 5, face: 6, core: 7 }, width: 5, height: 5 }, conserves: false, finishes: false },
  // Dead ends between walls have a minimum limit of 1, which does lose an atom.
  walls: { rules: { holesPct: 25, neutralPct: 20, players: 3 }, conserves: false },
  reset: { rules: { overflow: 'reset' }, conserves: false },
  any: { rules: { placement: 'any' } },
  tiny: { rules: { width: 2, height: 2, players: 8 } },
  domination: { rules: { win: 'domination', dominationPct: 60 } },
};

describe('random playouts keep consistent books', () => {
  for (const [name, v] of Object.entries(variants)) it(name, () => {
    for (let seed = 1; seed <= 15; seed++) {
      const engine = new Engine(new Topology({ ...DEFAULT_RULES, ...v.rules, seed }));
      const s = engine.initial();
      const rand = rng(seed);
      let atoms = s.count.reduce((a, b) => a + b, 0);
      for (let m = 0; m < 3000 && !s.winner; m++) {
        const legal = engine.legalMoves(s);
        if (!legal.length) throw new Error('no legal move');
        engine.apply(s, legal[Math.floor(rand() * legal.length)]);
        const err = audit(s, v.conserves === false ? null : ++atoms);
        if (err) throw new Error(`seed ${seed} move ${m}: ${err}`);
      }
      if (v.finishes !== false) expect(s.winner).toBeGreaterThan(0);
    }
  });
});
