import { AIClient } from './ai/client';
import { Decision, LEVELS } from './ai/search';
import { Sound } from './audio';
import { DEFAULT_RULES, Rules, Topology } from './engine/board';
import { DRAW, Engine, State } from './engine/game';
import type { Renderer } from './render/renderer';
import { cleanPlayer, defaultPlayers, PlayerSetup, Settings } from './settings';

export interface Entry { cell: number; player: number; waves: number; exploded: number; captured: number; before: State }
export interface SavedGame { v: 1; rules: Rules; players: PlayerSetup[]; first: number; moves: number[] }

const SAVE = 'atomic-explosion.game';

/** Runs a game: turns, AI, undo and redo, replays. The UI redraws on `onChange`. */
export class Game {
  mode: 'demo' | 'play' | 'replay' = 'demo';
  rules!: Rules;
  topo!: Topology;
  engine!: Engine;
  state!: State;
  roster: PlayerSetup[] = [];
  first = 1;
  entries: Entry[] = [];
  redoStack: number[] = [];
  replay = { index: 0, playing: false, speed: 1 };
  animating = false;
  thinking: '' | 'move' | 'hint' = '';
  /** Stops AI-only games from running on. */
  paused = false;
  /** Seconds left on the turn clock, or null. */
  timeLeft: number | null = null;
  /** The turn clock stands still while a dialog is open. */
  clockHeld = false;

  onChange: () => void = () => {};
  onOver: () => void = () => {};
  onNotice: (text: string) => void = () => {};

  private ai = new AIClient();
  /** Bumped to abandon whatever animation, search or timer is running. */
  private epoch = 0;
  /** The AI's reply, being worked out while the move before it is still animating. */
  private ahead: Promise<Decision> | null = null;
  private redoing = false;
  private midMove = false;

  constructor(private r: Renderer, private sound: Sound, private settings: () => Settings) {
    r.onWave = (wave, cells) => { if (this.mode !== 'demo') sound.boom(wave, cells); };
    let before = performance.now();
    setInterval(() => {
      const t = performance.now();
      this.tick((t - before) / 1000);
      before = t;
    }, 100);
  }

  // ------------------------------------------------------------- starting

  start(rules: Rules, roster: PlayerSetup[], first: number, mode: 'demo' | 'play' = 'play'): void {
    this.halt();
    this.mode = mode;
    this.rules = rules;
    this.roster = roster;
    this.first = first;
    this.topo = new Topology(rules);
    this.engine = new Engine(this.topo);
    this.state = this.engine.initial(first);
    this.entries = []; this.redoStack = [];
    this.paused = false;
    this.r.setBoard(this.topo, this.settings(), roster.map((p) => p.color));
    this.r.show(this.state.owner, this.state.count);
    this.r.pickColor.set((roster.find((p) => p.kind === 'human') ?? roster[0]).color);
    this.next();
  }

  serialize(): SavedGame {
    return { v: 1, rules: this.rules, players: this.roster, first: this.first, moves: this.entries.map((e) => e.cell) };
  }

  static saved(): SavedGame | null {
    try { return parseGame(localStorage.getItem(SAVE) ?? ''); } catch { return null; }
  }

  /** Restores a saved or imported game. Throws if any move in it is impossible. */
  load(g: SavedGame): void {
    const engine = new Engine(new Topology(g.rules));
    const s = engine.initial(g.first);
    const entries: Entry[] = [];
    for (const cell of g.moves) {
      if (!engine.isLegal(s, cell)) throw new Error('This file contains a move that is not allowed.');
      entries.push(step(engine, s, cell).entry);
    }
    this.start(g.rules, g.players, g.first);
    this.halt();
    this.entries = entries;
    this.state = s;
    this.r.show(s.owner, s.count);
    this.r.last = entries.at(-1)?.cell ?? -1;
    this.next();
  }

  private save(): void {
    if (this.mode !== 'play') return;
    try {
      if (this.state.winner || !this.entries.length) localStorage.removeItem(SAVE);
      else localStorage.setItem(SAVE, JSON.stringify(this.serialize()));
    } catch { /* storage may be blocked */ }
  }

  /** Stops everything in progress. */
  private halt(): number {
    this.ai.cancel();
    this.ahead = null;
    this.animating = this.midMove = this.redoing = false;
    this.thinking = '';
    this.timeLeft = null;
    this.r.hint = -1;
    this.r.speed = this.settings().speed;
    return ++this.epoch;
  }

  // ------------------------------------------------------------- turns

  get current(): PlayerSetup { return this.roster[this.state.toMove - 1]; }
  get hasHuman(): boolean { return this.roster.some((p) => p.kind === 'human'); }
  get humanTurn(): boolean {
    return this.mode === 'play' && !this.animating && !this.state.winner && this.current.kind === 'human';
  }

  private next(): void {
    const id = this.epoch;
    if (this.mode === 'replay') return;
    this.save();
    this.r.turnColor.set(this.state.winner && this.state.winner !== DRAW ? this.roster[this.state.winner - 1].color : this.current.color);
    this.onChange();
    if (this.state.winner) return;
    if (this.redoing && this.redoStack.length && this.current.kind === 'ai') {
      void this.commit(this.redoStack.pop()!, true);
      return;
    }
    this.redoing = false;
    if (this.current.kind === 'human') {
      this.r.pickColor.set(this.current.color);
      const t = this.settings().turnSeconds;
      this.timeLeft = t > 0 ? t : null;
      return;
    }
    if (!this.paused) void this.aiTurn(id);
  }

  private ask(): Promise<Decision> {
    return this.ai.think(this.rules, this.state, LEVELS[this.current.level], this.mode === 'demo' ? 0.3 : this.settings().aiTime);
  }

  private async aiTurn(id: number): Promise<void> {
    const s = this.settings();
    const demo = this.mode === 'demo';
    this.thinking = 'move';
    this.onChange();
    try {
      const [d] = await Promise.all([
        this.ahead ?? this.ask(),
        new Promise((ok) => setTimeout(ok, (demo ? 0.25 : s.aiDelay) * 1000)),
      ]);
      if (id !== this.epoch) return;
      this.thinking = '';
      this.ahead = null;
      void this.commit(d.move);
    } catch (e) {
      if (id !== this.epoch) return;
      this.thinking = '';
      this.ahead = null;
      this.paused = true;
      this.onNotice(`The AI stopped: ${(e as Error).message}`);
      this.onChange();
    }
  }

  /** A click on a cell. */
  play(cell: number): void {
    if (!this.humanTurn || cell < 0) return;
    if (!this.engine.isLegal(this.state, cell)) {
      this.sound.deny();
      this.onNotice(this.topo.blocked[cell] ? 'That is a wall.' : `That cell belongs to ${this.roster[this.state.owner[cell] - 1].name}.`);
      return;
    }
    void this.commit(cell);
  }

  private async commit(cell: number, fromRedo = false): Promise<void> {
    if (this.thinking) { this.ai.cancel(); this.thinking = ''; this.epoch++; }
    const id = this.epoch;
    if (!fromRedo) this.redoStack = [];
    this.timeLeft = null;
    this.r.hint = -1;
    this.r.speed = this.settings().speed;
    const { entry, rec } = step(this.engine, this.state, cell);
    this.entries.push(entry);
    this.animating = true;
    if (!this.state.winner && !this.paused && !this.redoing && this.current.kind === 'ai') {
      this.ahead = this.ask();
      this.ahead.catch(() => { /* reported when the AI's turn comes */ });
    }
    if (this.mode !== 'demo') this.sound.place(entry.player, rec.placedCount[cell] / this.topo.limit[cell]);
    this.onChange();
    if (!(await this.r.animate(rec, () => id === this.epoch))) return;
    this.animating = false;
    this.next();
    if (this.state.winner) this.finish();
  }

  private finish(): void {
    const w = this.state.winner;
    if (w !== DRAW) this.r.celebrate(w);
    if (this.mode === 'play') {
      if (w !== DRAW && (this.roster[w - 1].kind === 'human' || !this.hasHuman)) this.sound.win(); else this.sound.lose();
    }
    this.onOver();
  }

  private tick(dt: number): void {
    if (this.timeLeft === null || this.clockHeld || !this.humanTurn) return;
    const was = this.timeLeft;
    this.timeLeft -= dt;
    if (this.timeLeft <= 5 && Math.ceil(was) !== Math.ceil(this.timeLeft)) this.sound.tick();
    if (this.timeLeft <= 0) {
      const legal = this.engine.legalMoves(this.state);
      void this.commit(legal[Math.floor(Math.random() * legal.length)]);
    } else if (Math.ceil(was) !== Math.ceil(this.timeLeft)) this.onChange();
  }

  setPaused(p: boolean): void {
    this.paused = p;
    if (p && this.thinking === 'move') { this.halt(); this.onChange(); }
    else if (!p && !this.animating) this.next();
    else this.onChange();
  }

  async hint(): Promise<void> {
    if (!this.humanTurn || this.thinking) return;
    const id = this.epoch;
    this.thinking = 'hint';
    this.onChange();
    try {
      const d = await this.ai.think(this.rules, this.state, LEVELS[4], this.settings().aiTime);
      if (id !== this.epoch) return;
      this.r.hint = d.move;
      this.onNotice(`Try ${this.topo.label(d.move)}.`);
    } catch { /* cancelled or failed: simply no hint */ }
    if (id === this.epoch) { this.thinking = ''; this.onChange(); }
  }

  // ------------------------------------------------------------- undo

  get canUndo(): boolean {
    return this.mode === 'play' && this.entries.some((e) => !this.hasHuman || this.roster[e.player - 1].kind === 'human');
  }
  get canRedo(): boolean { return this.mode === 'play' && !this.animating && this.redoStack.length > 0; }

  /** Takes back the last move; against an AI, back to your own last turn. */
  undo(): void {
    if (!this.canUndo) return;
    this.halt();
    do {
      const e = this.entries.pop()!;
      this.redoStack.push(e.cell);
      this.state = e.before;
    } while (this.entries.length && this.hasHuman && this.current.kind === 'ai');
    if (!this.hasHuman) this.paused = true;
    this.r.show(this.state.owner, this.state.count);
    this.r.last = this.entries.at(-1)?.cell ?? -1;
    this.next();
  }

  redo(): void {
    if (!this.canRedo) return;
    this.halt();
    this.redoing = true;
    void this.commit(this.redoStack.pop()!, true);
  }

  // ------------------------------------------------------------- replay

  /** Position before move i; i = entries.length is the live position. */
  private at(i: number): State { return i < this.entries.length ? this.entries[i].before : this.state; }

  openReplay(from: number, autoplay: boolean): void {
    if (!this.entries.length || this.mode === 'demo') return;
    this.mode = 'replay';
    this.seek(Math.max(0, from));
    if (autoplay) this.replayPlay();
  }

  seek(i: number): void {
    this.halt();
    this.replay.playing = false;
    this.replay.index = Math.max(0, Math.min(this.entries.length, i));
    const s = this.at(this.replay.index);
    this.r.show(s.owner, s.count);
    this.r.last = this.entries[this.replay.index - 1]?.cell ?? -1;
    this.r.turnColor.set(this.roster[(this.entries[this.replay.index]?.player ?? s.toMove) - 1].color);
    this.onChange();
  }

  setReplaySpeed(v: number): void {
    this.replay.speed = v;
    if (this.replay.playing) this.r.speed = v;
    this.onChange();
  }

  replayToggle(): void {
    if (!this.replay.playing) { this.replayPlay(); return; }
    // Freezes in place, even halfway through an explosion.
    this.replay.playing = false;
    this.r.speed = 0;
    this.onChange();
  }

  private replayPlay(): void {
    if (this.midMove) { // resume a frozen move
      this.replay.playing = true;
      this.r.speed = this.replay.speed;
      this.onChange();
      return;
    }
    if (this.replay.index >= this.entries.length) this.seek(0);
    this.replay.playing = true;
    void this.replayRun(Infinity);
  }

  replayStep(dir: 1 | -1): void {
    if (dir < 0) { this.seek(this.midMove ? this.replay.index : this.replay.index - 1); return; }
    if (this.midMove) { this.seek(this.replay.index + 1); return; }
    if (this.replay.index >= this.entries.length) return;
    this.replay.playing = true;
    void this.replayRun(1);
  }

  private async replayRun(moves: number): Promise<void> {
    const id = this.epoch;
    const alive = () => id === this.epoch;
    this.r.speed = this.replay.speed;
    for (let k = 0; k < moves && this.replay.index < this.entries.length; k++) {
      const e = this.entries[this.replay.index];
      const { rec } = step(this.engine, e.before.clone(), e.cell);
      this.r.turnColor.set(this.roster[e.player - 1].color);
      this.midMove = true;
      this.sound.place(e.player, rec.placedCount[e.cell] / this.topo.limit[e.cell]);
      this.onChange();
      if (!(await this.r.animate(rec, alive))) return;
      if (k + 1 < moves && !(await this.r.wait(0.25, alive))) return;
      this.midMove = false;
      this.replay.index++;
    }
    this.replay.playing = false;
    this.onChange();
  }

  closeReplay(): void {
    this.halt();
    this.mode = 'play';
    this.r.show(this.state.owner, this.state.count);
    this.r.last = this.entries.at(-1)?.cell ?? -1;
    this.next();
  }

  /** Drops everything after the shown position and plays on from there. */
  branch(): void {
    const i = this.replay.index;
    const s = this.at(i).clone();
    this.redoStack = this.entries.slice(i).map((e) => e.cell).reverse();
    this.entries = this.entries.slice(0, i);
    this.state = s;
    this.paused = !this.hasHuman;
    this.closeReplay();
  }
}

/** Applies a move to `s` and describes it. */
function step(engine: Engine, s: State, cell: number) {
  const before = s.clone();
  const player = s.toMove;
  const rec = engine.record(s, cell);
  let captured = 0;
  for (let c = 0; c < s.owner.length; c++) if (s.owner[c] === player && before.owner[c] && before.owner[c] !== player) captured++;
  const entry: Entry = { cell, player, before, captured, waves: rec.waves.length, exploded: rec.waves.reduce((n, w) => n + w.exploded.length, 0) };
  return { entry, rec };
}

/** Reads a saved game or replay file, forcing every value into its allowed range. */
export function parseGame(text: string): SavedGame {
  const bad = () => new Error('This is not an Atomic Explosion replay file.');
  let g: Partial<SavedGame>;
  try { g = JSON.parse(text); } catch { throw bad(); }
  if (!g || g.v !== 1 || typeof g.rules !== 'object' || !g.rules || !Array.isArray(g.moves) || !Array.isArray(g.players)) throw bad();
  const q = g.rules;
  const int = (v: unknown, min: number, max: number, def: number) =>
    Number.isInteger(v) ? Math.max(min, Math.min(max, v as number)) : def;
  const D = DEFAULT_RULES;
  const depth = int(q.depth, 1, 8, 1), side = depth === 1 ? 20 : 8;
  const lim = (k: keyof Rules['limits']) => int(q.limits?.[k], 0, 12, 0);
  const rules: Rules = {
    width: int(q.width, 2, side, 8), height: int(q.height, 2, side, 8), depth,
    limits: { corner: lim('corner'), edge: lim('edge'), face: lim('face'), core: lim('core') },
    diagonal: q.diagonal === true, wrap: q.wrap === true,
    overflow: q.overflow === 'reset' ? 'reset' : 'carry', placement: q.placement === 'any' ? 'any' : 'own',
    players: int(q.players, 2, 8, 2), atomsPerTurn: int(q.atomsPerTurn, 1, 5, 1),
    win: q.win === 'domination' ? 'domination' : 'elimination', dominationPct: int(q.dominationPct, 1, 100, D.dominationPct),
    roundLimit: int(q.roundLimit, 0, 1000, 0), holesPct: int(q.holesPct, 0, 40, 0), neutralPct: int(q.neutralPct, 0, 80, 0),
    seed: int(q.seed, 0, 2 ** 31, 1), maxWaves: int(q.maxWaves, 1, 500, D.maxWaves),
  };
  const players = defaultPlayers().slice(0, rules.players).map((p, i) => cleanPlayer(g.players![i], p));
  if (!g.moves.every((m) => Number.isInteger(m))) throw bad();
  return { v: 1, rules, players, first: int(g.first, 1, rules.players, 1), moves: g.moves };
}
