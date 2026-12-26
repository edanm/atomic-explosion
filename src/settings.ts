import type { Rules } from './engine/board';

export interface PlayerSetup { name: string; color: string; kind: 'human' | 'ai'; level: number }

const C = (label: string, max: number) => ({ type: 'range' as const, label, min: 0, max, step: 1, def: 0, zero: 'Auto' });

export type Field =
  | { type: 'range'; label: string; min: number; max: number; step: number; def: number; zero?: string; unit?: string; help?: string; when?: [string, string] }
  | { type: 'toggle'; label: string; def: boolean; help?: string; when?: [string, string] }
  | { type: 'select'; label: string; def: string; options: [string, string][]; help?: string; when?: [string, string] };

// `when` hides a field unless another setting has the given value.
const flat: [string, string] = ['dim', '2d'];
const cube: [string, string] = ['dim', '3d'];

/** Every setting, its default and how the settings panel shows it. */
export const FIELDS = {
  dim: { type: 'select', label: 'Dimensions', def: '2d', options: [['2d', '2D board'], ['3d', '3D cube']] },
  w2: { type: 'range', label: 'Width', min: 2, max: 20, step: 1, def: 8, when: flat },
  h2: { type: 'range', label: 'Height', min: 2, max: 20, step: 1, def: 8, when: flat },
  w3: { type: 'range', label: 'Width', min: 2, max: 8, step: 1, def: 4, when: cube },
  h3: { type: 'range', label: 'Height', min: 2, max: 8, step: 1, def: 4, when: cube },
  d3: { type: 'range', label: 'Depth', min: 2, max: 8, step: 1, def: 4, when: cube },
  holesPct: { type: 'range', label: 'Walls', min: 0, max: 40, step: 5, def: 0, unit: '%', help: 'Random blocked cells. They never cut the board in two.' },
  neutralPct: { type: 'range', label: 'Neutral atoms', min: 0, max: 80, step: 5, def: 0, unit: '%', help: 'Cells that start with an unowned atom anyone can claim.' },

  corner2: { ...C('Corner', 12), when: flat }, edge2: { ...C('Edge', 12), when: flat }, core2: { ...C('Inside', 12), when: flat },
  corner3: { ...C('Corner', 12), when: cube }, edge3: { ...C('Edge', 12), when: cube },
  face3: { ...C('Face', 12), when: cube }, core3: { ...C('Inside', 12), when: cube },

  diagonal: { type: 'toggle', label: 'Diagonal explosions', def: false, help: 'Atoms also fly to diagonal cells. Auto limits rise to match.' },
  wrap: { type: 'toggle', label: 'Wrap-around edges', def: false, help: 'Atoms leaving one side arrive on the opposite one, so no cell is a corner or an edge.' },
  overflow: { type: 'select', label: 'Extra atoms', def: 'carry', options: [['carry', 'Stay in the cell'], ['reset', 'Vanish']], help: 'What happens to atoms beyond the one that sets a cell off, when several land at once.' },
  placement: { type: 'select', label: 'You may play on', def: 'own', options: [['own', 'Empty or own cells'], ['any', 'Any cell']], help: "Any cell lets you add to an opponent's cell and take it over." },
  atomsPerTurn: { type: 'range', label: 'Atoms per turn', min: 1, max: 5, step: 1, def: 1 },
  maxWaves: { type: 'range', label: 'Longest reaction', min: 5, max: 500, step: 5, def: 300, unit: ' waves', help: 'A reaction that reaches this length fizzles out.' },

  win: { type: 'select', label: 'Victory', def: 'elimination', options: [['elimination', 'Last one standing'], ['domination', 'Control the board']] },
  dominationPct: { type: 'range', label: 'Control needed', min: 30, max: 100, step: 5, def: 75, unit: '%', when: ['win', 'domination'] },
  roundLimit: { type: 'range', label: 'Round limit', min: 0, max: 200, step: 5, def: 0, zero: 'None', help: 'When it runs out, most cells wins.' },
  turnSeconds: { type: 'range', label: 'Turn timer', min: 0, max: 60, step: 5, def: 0, zero: 'Off', unit: ' s', help: 'A random move is played for you at zero.' },
  first: { type: 'select', label: 'Who starts', def: 'p1', options: [['p1', 'Player 1'], ['random', 'Random'], ['last', 'Last player']] },

  playerCount: { type: 'range', label: 'Players', min: 2, max: 8, step: 1, def: 2 },
  aiTime: { type: 'range', label: 'AI thinking time', min: 0.25, max: 5, step: 0.25, def: 1, unit: '×', help: 'More time makes the top AIs stronger.' },
  aiDelay: { type: 'range', label: 'Pause before AI moves', min: 0, max: 2, step: 0.1, def: 0.4, unit: ' s' },

  speed: { type: 'range', label: 'Reaction speed', min: 0.25, max: 4, step: 0.25, def: 1, unit: '×' },
  accelerate: { type: 'toggle', label: 'Speed up long reactions', def: true },
  atomSize: { type: 'range', label: 'Atom size', min: 0.6, max: 1.5, step: 0.05, def: 1, unit: '×' },
  spin: { type: 'range', label: 'Atom spin', min: 0, max: 3, step: 0.1, def: 1, unit: '×' },
  glow: { type: 'range', label: 'Glow', min: 0, max: 2, step: 0.1, def: 1, unit: '×' },
  particles: { type: 'range', label: 'Sparks', min: 0, max: 2, step: 0.25, def: 1, unit: '×' },
  shake: { type: 'range', label: 'Screen shake', min: 0, max: 2, step: 0.25, def: 1, unit: '×' },
  numbers: { type: 'select', label: 'Charge numbers', def: 'off', options: [['off', 'Off'], ['count', 'Atoms'], ['left', 'Atoms until it explodes']] },
  warn: { type: 'toggle', label: 'Highlight loaded cells', def: true, help: 'Cells one atom away from exploding glow and tremble.' },
  lastMove: { type: 'toggle', label: 'Mark the last move', def: true },
  backdrop: { type: 'select', label: 'Backdrop', def: 'nebula', options: [['nebula', 'Nebula'], ['void', 'Deep space'], ['plain', 'Plain dark']] },
  detail: { type: 'select', label: 'Sharpness', def: 'auto', options: [['auto', 'Auto'], ['high', 'High'], ['low', 'Low']], help: 'Auto lowers the resolution if the game cannot keep up.' },

  ghost: { type: 'range', label: 'Unfocused layers', min: 0, max: 0.6, step: 0.05, def: 0.2, zero: 'Hidden', help: 'How visible the other layers stay when you focus on one.' },
  spread: { type: 'range', label: 'Layer spread', min: 0, max: 3, step: 0.1, def: 0, help: 'Pulls the layers apart.' },
  autoRotate: { type: 'toggle', label: 'Slow auto-rotate', def: false },
  layerMap: { type: 'toggle', label: 'Show the layer map', def: true },

  // Chosen on the start menu.
  opponent: { type: 'select', label: 'Opponent', def: 'ai', options: [['ai', 'AI'], ['friends', 'Friends'], ['custom', 'Custom']] },
  aiLevel: { type: 'range', label: 'AI level', min: 0, max: 5, step: 1, def: 2 },
  friends: { type: 'range', label: 'Players', min: 2, max: 8, step: 1, def: 2 },

  volume: { type: 'range', label: 'Volume', min: 0, max: 1, step: 0.05, def: 0.5 },
} satisfies Record<string, Field>;

type Defs = typeof FIELDS;
export type Key = keyof Defs;
type Value<F> = F extends { type: 'range' } ? number : F extends { type: 'toggle' } ? boolean : string;
export type Settings = { [K in Key]: Value<Defs[K]> } & { players: PlayerSetup[] };

export const TABS: { name: string; groups: { title: string; note?: string; keys: Key[] }[] }[] = [
  { name: 'Board', groups: [
    { title: 'Size', keys: ['dim', 'w2', 'h2', 'w3', 'h3', 'd3'] },
    { title: 'Atoms a cell can hold', note: 'One more makes it explode. Auto is one less than its number of neighbours. Lower means wilder reactions. Higher destroys atoms, so games can run long: consider a round limit.',
      keys: ['corner2', 'edge2', 'core2', 'corner3', 'edge3', 'face3', 'core3'] },
    { title: 'Terrain', keys: ['holesPct', 'neutralPct'] },
  ] },
  { name: 'Rules', groups: [
    { title: 'Reactions', keys: ['diagonal', 'wrap', 'overflow', 'maxWaves'] },
    { title: 'Turns', keys: ['placement', 'atomsPerTurn', 'first', 'turnSeconds'] },
    { title: 'Winning', keys: ['win', 'dominationPct', 'roundLimit'] },
  ] },
  { name: 'Players', groups: [{ title: 'Line-up', keys: ['playerCount'] }, { title: 'AI', keys: ['aiTime', 'aiDelay'] }] },
  { name: 'Look', groups: [
    { title: 'Motion', keys: ['speed', 'accelerate', 'spin', 'shake'] },
    { title: 'Atoms and light', keys: ['atomSize', 'glow', 'particles', 'backdrop', 'detail'] },
    { title: 'Information', keys: ['numbers', 'warn', 'lastMove'] },
    { title: '3D view', keys: ['spread', 'ghost', 'autoRotate', 'layerMap'] },
  ] },
  { name: 'Sound', groups: [{ title: 'Sound', keys: ['volume'] }] },
];

/** Settings that only take effect in a new game. */
export const GAME_KEYS = new Set<string>(TABS.slice(0, 2).flatMap((t) => t.groups.flatMap((g) => g.keys as string[]))
  .filter((k) => k !== 'turnSeconds').concat('playerCount'));

export const PALETTES: Record<string, string[]> = {
  Reactor: ['#ff5630', '#28c8ff', '#a4ec34', '#a86bff', '#ffcf33', '#ff5fb0', '#1fe3a2', '#e6edf7'],
  'Colour-blind safe': ['#e69f00', '#56b4e9', '#009e73', '#f0e442', '#3f7fff', '#d55e00', '#cc79a7', '#f2f2f2'],
  Candy: ['#ff6b9d', '#6be5ff', '#ffe066', '#b58cff', '#7dffb2', '#ff9f6b', '#8ca8ff', '#ffffff'],
};

export const PRESETS: { name: string; blurb: string; set: Partial<Settings> }[] = [
  { name: 'Classic', blurb: 'The original rules.', set: {} },
  { name: 'Skirmish', blurb: 'A small board, over in minutes.', set: { w2: 5, h2: 5, w3: 3, h3: 3, d3: 3 } },
  { name: 'Doughnut', blurb: 'Edges wrap, nowhere is safe.', set: { wrap: true, w2: 7, h2: 7 } },
  { name: 'Starburst', blurb: 'Explosions hit diagonals too.', set: { diagonal: true, w2: 7, h2: 7 } },
  { name: 'Meltdown', blurb: 'Every cell holds one atom. Chaos.', set: { corner2: 1, edge2: 1, core2: 1, corner3: 1, edge3: 1, face3: 1, core3: 1, maxWaves: 40 } },
  { name: 'Ruins', blurb: 'Walls, and neutral atoms to claim.', set: { holesPct: 20, neutralPct: 25, w2: 9, h2: 9, w3: 5, h3: 5, d3: 5 } },
  { name: 'Land rush', blurb: 'First to hold 60% of the board.', set: { win: 'domination', dominationPct: 60 } },
];

export const PRESET_KEYS = TABS.slice(0, 2).flatMap((t) => t.groups.flatMap((g) => g.keys)).filter((k) => !['dim', 'first', 'turnSeconds'].includes(k));

/** The preset in use. Board size is a separate choice, so it only breaks ties. */
export function activePreset(s: Settings) {
  const matches = (keys: Key[]) => PRESETS.find((p) => keys.every((k) => s[k] === (p.set[k] ?? FIELDS[k].def)));
  return matches(PRESET_KEYS) ?? matches(PRESET_KEYS.filter((k) => !/^[whd][23]$/.test(k)));
}

export function defaultPlayers(): PlayerSetup[] {
  return PALETTES.Reactor.map((color, i) => ({ name: `Player ${i + 1}`, color, kind: 'human', level: 3 }));
}

export function defaults(): Settings {
  const out: Record<string, unknown> = { players: defaultPlayers() };
  for (const [k, f] of Object.entries(FIELDS)) out[k] = f.def;
  return out as Settings;
}

const STORE = 'atomic-explosion.settings';

export function loadSettings(): Settings {
  const s = defaults();
  try {
    const saved = JSON.parse(localStorage.getItem(STORE) ?? '{}');
    for (const [k, f] of Object.entries(FIELDS) as [Key, Field][]) {
      const v = saved[k];
      const ok = f.type === 'range' ? typeof v === 'number' && v >= f.min && v <= f.max
        : f.type === 'toggle' ? typeof v === 'boolean' : f.options.some(([o]) => o === v);
      if (ok) (s as Record<string, unknown>)[k] = v;
    }
    if (Array.isArray(saved.players)) s.players = s.players.map((p, i) => cleanPlayer(saved.players[i], p));
  } catch { /* unreadable settings: keep the defaults */ }
  return s;
}

/** Players can come from an imported file, so nothing is taken on trust. */
export function cleanPlayer(raw: unknown, fallback: PlayerSetup): PlayerSetup {
  const r = (raw ?? {}) as Partial<PlayerSetup>;
  return {
    name: typeof r.name === 'string' ? r.name.slice(0, 16) : fallback.name,
    color: typeof r.color === 'string' && /^#[0-9a-f]{6}$/i.test(r.color) ? r.color : fallback.color,
    kind: r.kind === 'ai' || r.kind === 'human' ? r.kind : fallback.kind,
    level: Number.isInteger(r.level) && r.level! >= 0 && r.level! <= 5 ? r.level! : fallback.level,
  };
}

export function saveSettings(s: Settings): void {
  try { localStorage.setItem(STORE, JSON.stringify(s)); } catch { /* storage may be blocked */ }
}

/** Who plays, given the start-menu choice. */
export function lineUp(s: Settings, levelNames: string[]): PlayerSetup[] {
  if (s.opponent === 'custom') return s.players.slice(0, s.playerCount).map((p) => ({ ...p }));
  if (s.opponent === 'friends') return s.players.slice(0, s.friends).map((p) => ({ ...p, kind: 'human' }));
  return [
    { ...s.players[0], name: 'You', kind: 'human' },
    { ...s.players[1], name: levelNames[s.aiLevel], kind: 'ai', level: s.aiLevel },
  ];
}

export function toRules(s: Settings, seed: number, players: number): Rules {
  const is3 = s.dim === '3d';
  return {
    width: is3 ? s.w3 : s.w2, height: is3 ? s.h3 : s.h2, depth: is3 ? s.d3 : 1,
    limits: is3 ? { corner: s.corner3, edge: s.edge3, face: s.face3, core: s.core3 }
      : { corner: s.corner2, edge: s.edge2, face: 0, core: s.core2 },
    diagonal: s.diagonal, wrap: s.wrap, overflow: s.overflow as Rules['overflow'], placement: s.placement as Rules['placement'],
    players, atomsPerTurn: s.atomsPerTurn, win: s.win as Rules['win'], dominationPct: s.dominationPct,
    roundLimit: s.roundLimit, holesPct: s.holesPct, neutralPct: s.neutralPct, seed, maxWaves: s.maxWaves,
  };
}
