import { describe, expect, it } from 'vitest';
import { DEFAULT_RULES, Rules, Topology } from '../src/engine/board';
import { DRAW, Engine } from '../src/engine/game';

const make = (r: Partial<Rules> = {}) => {
  const topo = new Topology({ ...DEFAULT_RULES, ...r });
  const engine = new Engine(topo);
  return { topo, engine, s: engine.initial() };
};

describe('topology', () => {
  it('uses 1/2/3 limits on a flat board', () => {
    const { topo } = make();
    expect(topo.limit[topo.index(0, 0)]).toBe(1);
    expect(topo.limit[topo.index(3, 0)]).toBe(2);
    expect(topo.limit[topo.index(3, 3)]).toBe(3);
  });
  it('uses 2/3/4/5 limits in a cube', () => {
    const { topo } = make({ width: 4, height: 4, depth: 4 });
    expect([[0, 0, 0], [1, 0, 0], [1, 1, 0], [1, 1, 1]].map(([x, y, z]) => topo.limit[topo.index(x, y, z)]))
      .toEqual([2, 3, 4, 5]);
  });
  it('wraps, connects diagonals and takes custom limits', () => {
    expect(make({ wrap: true }).topo.neighbours(0)).toHaveLength(4);
    expect(make({ diagonal: true }).topo.neighbours(9)).toHaveLength(8);
    expect(make({ width: 3, height: 3, depth: 3, diagonal: true }).topo.neighbours(13)).toHaveLength(26);
    expect(make({ limits: { corner: 5, edge: 0, face: 0, core: 0 } }).topo.limit[0]).toBe(5);
  });
  it('round-trips coordinates', () => {
    const { topo } = make({ width: 3, height: 4, depth: 5 });
    for (let c = 0; c < topo.n; c++) expect(topo.index(...topo.coords(c))).toBe(c);
  });
  it('keeps the board connected around walls', () => {
    for (let seed = 1; seed < 30; seed++) {
      const { topo } = make({ holesPct: 40, seed });
      const start = topo.blocked.indexOf(0);
      const seen = new Set([start]);
      const stack = [start];
      while (stack.length) for (const x of topo.neighbours(stack.pop()!)) if (!seen.has(x)) { seen.add(x); stack.push(x); }
      expect(seen.size).toBe(topo.playable);
      expect(topo.playable).toBeLessThan(64);
    }
  });
});

describe('moves', () => {
  it('explodes only when the limit is exceeded, emptying the cell and capturing neighbours', () => {
    const { engine, topo, s } = make({ width: 5, height: 5 });
    engine.apply(s, 0);
    engine.apply(s, 1); // rival next to the corner
    engine.apply(s, 24);
    engine.apply(s, 14);
    s.toMove = 1;
    const rec = engine.record(s, 0); // corner had 1 (its limit), so this one blows
    expect(rec.waves).toHaveLength(1);
    expect(s.count[0]).toBe(0);
    expect(s.owner[0]).toBe(0);
    expect([s.owner[1], s.count[1]]).toEqual([1, 2]);
    expect([s.owner[topo.index(0, 1)], s.count[topo.index(0, 1)]]).toEqual([1, 1]);
  });
  it('chains', () => {
    const { engine, s } = make({ width: 5, height: 5 });
    s.moved.fill(1);
    const set = (c: number, o: number, n: number) => { s.owner[c] = o; s.count[c] = n; s.cells[o]++; };
    set(0, 1, 1); set(1, 2, 2); set(2, 2, 2); set(24, 2, 1);
    const rec = engine.record(s, 0);
    expect(rec.waves.map((w) => w.exploded)).toEqual([[0], [1], [2]]);
    expect(s.cells[2]).toBe(1);
  });
  it("rejects opponents' cells unless allowed", () => {
    const a = make(); a.engine.apply(a.s, 10);
    expect(a.engine.isLegal(a.s, 10)).toBe(false);
    const b = make({ placement: 'any' }); b.engine.apply(b.s, 10);
    expect(b.engine.isLegal(b.s, 10)).toBe(true);
  });
  it('does not eliminate anyone before their first turn', () => {
    const { engine, s } = make({ players: 3 });
    engine.apply(s, 0);
    expect(s.winner).toBe(0);
    expect([...s.alive]).toEqual([0, 1, 1, 1]);
  });
  it('gives several atoms per turn', () => {
    const { engine, s } = make({ atomsPerTurn: 2 });
    engine.apply(s, 5); expect(s.toMove).toBe(1);
    engine.apply(s, 6); expect(s.toMove).toBe(2);
  });
  it('ends on the round limit', () => {
    const { engine, s } = make({ roundLimit: 1 });
    engine.apply(s, 10); engine.apply(s, 30);
    expect(s.winner).toBe(DRAW);
  });
});
