import { LEVELS } from '../ai/search';
import { Sound } from '../audio';
import { Game, parseGame } from '../controller';
import { DEFAULT_RULES } from '../engine/board';
import { DRAW } from '../engine/game';
import { Axis, Renderer } from '../render/renderer';
import { activePreset, defaultPlayers, FIELDS, Key, lineUp, loadSettings, PRESET_KEYS, PRESETS, saveSettings, Settings, toRules } from '../settings';
import { h, icon, segmented, sync } from './dom';
import { LayerMap, layerName } from './layerMap';
import { settingsPanel } from './settingsPanel';

const SPEEDS = [0.1, 0.25, 0.5, 1, 2, 4, 8];
const newSeed = () => Math.floor(Math.random() * 2 ** 31);

export class App {
  s: Settings = loadSettings();
  sound = new Sound();
  r: Renderer;
  game: Game;
  private screen: 'menu' | 'game' = 'menu';
  private map: LayerMap;
  private veil: HTMLElement | null = null;
  private result: HTMLElement | null = null;
  private viewOpen = false;
  private toastTimer = 0;
  private mutedFrom = 0.5;
  private demoTimer = 0;

  private menuEl = h('nav.menu', { 'aria-label': 'Start menu' });
  private cornerEl = h('div.corner');
  private scoresEl = h('div.scores');
  private barEl = h('div.bar');
  private viewEl = h('aside.view', { 'aria-label': '3D view' });
  private toastEl = h('div.toast', { hidden: true, role: 'status' });

  constructor(private canvas: HTMLCanvasElement, private ui: HTMLElement) {
    this.r = new Renderer(canvas);
    this.game = new Game(this.r, this.sound, () => this.s);
    this.map = new LayerMap(this.game, this.r);
    this.sound.volume = this.s.volume;
    this.game.onChange = () => this.draw();
    this.game.onOver = () => this.over();
    this.game.onNotice = (t) => this.toast(t);
    ui.append(this.menuEl, this.scoresEl, this.viewEl, this.barEl, this.cornerEl, this.toastEl);
    this.bindPointer();
    window.addEventListener('keydown', (e) => this.key(e));
    // A finger touching down does not count as permission for audio, lifting it does.
    for (const type of ['pointerdown', 'pointerup', 'touchend', 'click']) {
      window.addEventListener(type, () => this.sound.unlock(), { capture: true, passive: true });
    }
    window.addEventListener('resize', () => this.layout());
    const loop = () => {
      requestAnimationFrame(loop);
      if (this.screen === 'game') this.map.draw(...this.r.shown());
    };
    loop();
    this.showMenu();
  }

  // ------------------------------------------------------------- screens

  showMenu(): void {
    this.screen = 'menu';
    this.closeDialog();
    this.clearResult();
    this.drawMenu();
    this.demo();
    this.layout();
  }

  /** AIs play behind the menu, on whichever board type is selected. */
  private demo(): void {
    clearTimeout(this.demoTimer);
    const is3 = this.s.dim === '3d';
    const n = is3 ? 3 : 6;
    const roster = defaultPlayers().slice(0, 2).map((p, i) => ({ ...p, color: this.s.players[i].color, kind: 'ai' as const, level: 2 }));
    this.game.start({ ...DEFAULT_RULES, width: n, height: n, depth: is3 ? n : 1, seed: newSeed() }, roster, 1, 'demo');
  }

  newGame(): void {
    clearTimeout(this.demoTimer);
    const roster = lineUp(this.s, LEVELS.map((l) => l.name));
    const n = roster.length;
    const first = this.s.first === 'random' ? 1 + Math.floor(Math.random() * n) : this.s.first === 'last' ? n : 1;
    this.enter(() => this.game.start(toRules(this.s, newSeed(), n), roster, first));
  }

  private enter(begin: () => void): void {
    this.screen = 'game';
    this.closeDialog();
    this.clearResult();
    this.viewOpen = false;
    begin();
    this.draw();
    this.layout();
    this.r.resetView(true);
    this.canvas.focus();
  }

  private over(): void {
    if (this.game.mode === 'demo') {
      this.demoTimer = window.setTimeout(() => { if (this.screen === 'menu') this.demo(); }, 2500);
      return;
    }
    const g = this.game, w = g.state.winner;
    const best = Math.max(...g.entries.map((e) => e.exploded));
    const top = g.entries.findIndex((e) => e.exploded === best);
    const p = g.roster[w - 1];
    const title = w === DRAW ? 'Draw' : p.name === 'You' ? 'You win' : `${p.name} wins`;
    this.result = h('div.result', { role: 'status' },
      h('h2', {}, title),
      h('p', {}, `${g.entries.length} moves. Biggest reaction: ${best} explosion${best === 1 ? '' : 's'}.`),
      h('div.row', {},
        h('button.primary', { onclick: () => this.rematch() }, 'Play again'),
        h('button', { onclick: () => { this.clearResult(); g.openReplay(0, true); } }, 'Watch replay'),
        best > 1 ? h('button', { onclick: () => { this.clearResult(); g.openReplay(top, false); g.replayStep(1); } }, 'Biggest reaction') : null,
        h('button', { onclick: () => this.showMenu() }, 'Menu')));
    this.ui.append(this.result);
    this.layout();
  }

  private rematch(): void {
    const g = this.game;
    this.enter(() => g.start({ ...g.rules, seed: newSeed() }, g.roster, g.first));
  }

  private clearResult(): void { this.result?.remove(); this.result = null; this.layout(); }

  /** Tells the renderer which part of the window the panels leave free. */
  private layout(): void {
    const wide = window.innerWidth > 860, is3 = this.game.topo?.d > 1;
    if (this.screen === 'menu') this.r.setInsets({ top: 30, bottom: 30, right: 30, left: wide ? 460 : 30 });
    else this.r.setInsets({
      top: Math.max(wide ? 104 : 140, this.scoresEl.offsetTop + this.scoresEl.offsetHeight + 12), bottom: 28 + this.barEl.offsetHeight + (this.result ? this.result.offsetHeight + 10 : 0),
      left: is3 ? 0 : 14, right: is3 && wide && !this.viewEl.hidden ? 258 : is3 ? 0 : 14,
    });
  }

  // ------------------------------------------------------------- drawing

  private changed(key?: Key | 'players'): void {
    saveSettings(this.s);
    this.sound.volume = this.s.volume;
    this.r.applySettings(this.s);
    if (key === 'players' && this.game.mode !== 'demo') {
      // Names and colours apply to the game in progress.
      this.game.roster.forEach((p, i) => {
        p.color = this.s.players[i].color;
        if (this.s.opponent === 'custom') p.name = this.s.players[i].name;
      });
      this.r.setColors(this.game.roster.map((p) => p.color));
    }
    if (this.game.mode === 'play' && !this.game.animating) this.r.speed = this.s.speed;
    this.layout();
    this.draw();
  }

  private draw(): void {
    const inGame = this.screen === 'game';
    this.menuEl.hidden = inGame;
    for (const e of [this.cornerEl, this.scoresEl, this.barEl]) e.hidden = !inGame;
    this.viewEl.hidden = !inGame || this.game.topo.d === 1;
    if (!this.game.state) return;
    const accent = this.r.turnColor.getStyle();
    document.documentElement.style.setProperty('--accent', accent);
    this.ui.classList.toggle('replaying', this.game.mode === 'replay');
    if (!inGame) return; // the menu redraws itself; demo moves behind it must not disturb it
    this.drawCorner();
    this.drawScores();
    if (this.game.mode === 'replay') this.drawReplay(); else this.drawBar();
    this.drawView();
    this.layout();
  }

  private drawMenu(): void {
    const s = this.s;
    const scroll = this.menuEl.scrollTop;
    const set = (patch: Partial<Settings>, demo = false) => () => { Object.assign(s, patch); saveSettings(s); if (demo) this.demo(); this.drawMenu(); };
    const slider = (key: 'w2' | 'h2' | 'w3' | 'h3' | 'd3' | 'friends') => {
      const f = FIELDS[key];
      const out = h('output', {}, String(s[key]));
      const input = h('input', { type: 'range', min: String(f.min), max: String(f.max), 'aria-label': f.label });
      input.value = String(s[key]);
      const paint = () => input.style.setProperty('--fill', `${((s[key] - f.min) / (f.max - f.min)) * 100}%`);
      paint();
      input.oninput = () => { s[key] = +input.value; out.textContent = input.value; paint(); saveSettings(s); };
      return h('div.field', {}, h('div.row', {}, h('span', {}, f.label), input, out));
    };
    const preset = activePreset(s);
    const saved = Game.saved();
    const level = LEVELS[s.aiLevel];
    const customCount = s.players.slice(0, s.playerCount).filter((p) => p.kind === 'ai').length;

    this.menuEl.replaceChildren(
      h('h1', {}, h('span', {}, 'Atomic'), h('span', {}, 'Explosion')),
      h('div.block', {}, h('h2', {}, 'Board'),
        segmented(FIELDS.dim.options as [string, string][], s.dim, (v) => set({ dim: v }, true)(), 'Board type'),
        h('div', {}, ...(s.dim === '2d' ? (['w2', 'h2'] as const) : (['w3', 'h3', 'd3'] as const)).map(slider))),
      h('div.block', {}, h('h2', {}, 'Opponent'),
        segmented([['ai', 'AI'], ['friends', 'Friends, same screen'], ['custom', 'Custom']], s.opponent, (v) => set({ opponent: v })(), 'Opponent'),
        s.opponent === 'ai' ? h('div.levels', { role: 'group', 'aria-label': 'AI level' }, ...LEVELS.map((l, i) =>
          h('button', { 'aria-pressed': String(i === s.aiLevel), onclick: set({ aiLevel: i }) }, l.name,
            h('div.pips', {}, ...LEVELS.map((_, k) => h(k <= i ? 'i.on' : 'i')))))) : null,
        s.opponent === 'friends' ? slider('friends') : null,
        h('p.note', {}, s.opponent === 'ai' ? level.blurb : s.opponent === 'friends' ? 'Take turns on this device.'
          : `${s.playerCount} players, ${customCount} of them AI. Edit the line-up in Settings, under Players.`)),
      h('div.block', {}, h('h2', {}, 'Rules'),
        h('div.presets', {}, ...PRESETS.map((p) => h('button', { 'aria-pressed': String(p === preset), onclick: () => {
          for (const k of PRESET_KEYS) (s as unknown as Record<string, unknown>)[k] = (p.set as Settings)[k] ?? FIELDS[k].def;
          saveSettings(s); this.drawMenu();
        } }, p.name))),
        h('p.note', {}, preset?.blurb ?? 'Your own rules, from Settings.')),
      h('div.actions', {},
        h('button.primary', { onclick: () => this.newGame() }, 'Play'),
        saved?.moves.length ? h('button', { onclick: () => this.enter(() => this.game.load(saved)) }, `Continue last game (${saved.moves.length} moves)`) : null,
        h('div.row', {},
          h('button', { onclick: () => this.openSettings() }, 'Settings'),
          h('button', { onclick: () => this.howTo() }, 'How to play'),
          h('button', { onclick: () => this.importFile() }, 'Open replay'))),
    );
    this.menuEl.scrollTop = scroll;
  }

  private drawCorner(): void {
    const muted = this.s.volume === 0;
    sync(this.cornerEl, [
      h('button.icon', { title: 'Menu', 'aria-label': 'Menu', onclick: () => this.showMenu() }, icon('menu')),
      h('button.icon', { title: 'Settings', 'aria-label': 'Settings', onclick: () => this.openSettings() }, icon('gear')),
      h('button.icon', { title: muted ? 'Unmute (M)' : 'Mute (M)', 'aria-label': muted ? 'Unmute' : 'Mute', onclick: () => this.mute() }, icon(muted ? 'mute' : 'sound')),
      this.game.topo.d > 1 ? h('button.view-toggle', { onclick: () => { this.viewOpen = !this.viewOpen; this.draw(); } }, 'Layers') : null,
    ]);
  }

  private mute(): void {
    if (this.s.volume > 0) { this.mutedFrom = this.s.volume; this.s.volume = 0; } else this.s.volume = this.mutedFrom;
    this.changed();
    this.sound.unlock();
  }

  private drawScores(): void {
    const g = this.game;
    const i = g.replay.index;
    const st = g.mode === 'replay' && i < g.entries.length ? g.entries[i].before : g.state;
    const turn = st.winner ? 0 : st.toMove;
    let line: string;
    if (g.mode === 'replay') line = 'Replay';
    else if (st.winner) line = 'Game over';
    else if (g.animating) line = `Round ${st.round}`;
    else {
      const p = g.current;
      line = p.kind === 'ai' ? (g.paused ? 'Paused' : `${p.name} is thinking`) : p.name === 'You' ? 'Your turn' : `${p.name}'s turn`;
      if (st.left > 1 || g.rules.atomsPerTurn > 1) line += `, ${st.left} to place`;
      if (g.timeLeft !== null) line += `, ${Math.ceil(g.timeLeft)} s`;
      if (g.rules.roundLimit) line += `, round ${st.round} of ${g.rules.roundLimit}`;
    }
    this.scoresEl.replaceChildren(
      h('div.chips', {}, ...g.roster.map((p, k) => h('div.chip', {
        style: `--c:${p.color}`, title: `${p.name}: ${st.cells[k + 1]} cells`,
        className: `chip${turn === k + 1 ? ' on' : ''}${st.alive[k + 1] ? '' : ' out'}${g.thinking === 'move' && turn === k + 1 ? ' busy' : ''}`,
      }, h('i.dot'), h('b', {}, p.name), h('span.n', {}, String(st.cells[k + 1]))))),
      h('div.territory', {}, ...g.roster.map((p, k) => h('i', { style: `background:${p.color};width:${(100 * st.cells[k + 1]) / g.topo.playable}%` }))),
      h('div.status', {}, line));
  }

  private button(name: string, label: string, title: string, enabled: boolean, onclick: () => void): HTMLElement {
    return h('button.with-icon', { title, 'aria-label': label, disabled: !enabled, onclick }, icon(name), h('span.label', {}, label));
  }

  private drawBar(): void {
    const g = this.game;
    const any = g.entries.length > 0;
    if (this.barEl.className !== 'bar') { this.barEl.className = 'bar'; this.barEl.replaceChildren(); }
    sync(this.barEl, [
      this.button('undo', 'Undo', 'Undo (U)', g.canUndo, () => this.undo()),
      this.button('redo', 'Redo', 'Redo (R)', g.canRedo, () => g.redo()),
      g.hasHuman ? this.button('hint', g.thinking === 'hint' ? 'Thinking' : 'Hint', 'Suggest a move (H)', g.humanTurn && !g.thinking, () => void g.hint())
        : this.button(g.paused ? 'play' : 'pause', g.paused ? 'Resume' : 'Pause', 'Pause the AIs', !g.state.winner, () => g.setPaused(!g.paused)),
      this.button('film', 'Replay', 'Replay the last move (P)', any && !g.animating, () => this.replayLast()),
      this.button('restart', 'Restart', 'Start over', any, () => this.rematch()),
    ]);
  }

  private undo(): void { this.clearResult(); this.game.undo(); }

  /** Opens the replay at your own last move, so the answer to it plays too. */
  private replayLast(): void {
    const g = this.game;
    if (!g.entries.length || g.animating) return;
    this.clearResult();
    let i = g.entries.length - 1;
    if (g.hasHuman) while (i > 0 && g.roster[g.entries[i].player - 1].kind === 'ai') i--;
    g.openReplay(i, true);
  }

  private replayAll(): void {
    if (!this.game.entries.length || this.game.animating) return;
    this.clearResult();
    this.game.openReplay(0, true);
  }

  private closeReplay(): void { this.game.closeReplay(); }

  private drawReplay(): void {
    const g = this.game, { index, playing, speed } = g.replay;
    const n = g.entries.length;
    const e = g.entries[index];
    // Keep the same scrubber element while it is being dragged.
    if (!this.barEl.classList.contains('replay') || this.barEl.dataset.n !== String(n)) {
      this.barEl.className = 'bar replay';
      this.barEl.dataset.n = String(n);
      const scrub = h('input', { type: 'range', min: '0', max: String(n), 'aria-label': 'Position in the game', oninput: () => g.seek(+scrub.value) });
      this.barEl.replaceChildren(
        h('div.track', {}, h('div.bars', {}, ...g.entries.map((x) => h('i', {
          style: `height:${Math.min(100, 12 + 20 * Math.log2(1 + x.exploded))}%;background:${g.roster[x.player - 1].color}`,
        }))), h('div.head'), scrub),
        h('div.row'));
    }
    this.barEl.querySelectorAll('.bars i').forEach((b, i) => b.classList.toggle('past', i < index));
    this.barEl.querySelector<HTMLElement>('.head')!.style.left = `${(100 * index) / n}%`;
    this.barEl.querySelector<HTMLInputElement>('.track input')!.value = String(index);
    const ic = (name: string, label: string, on: boolean, fn: () => void) => h('button.icon', { title: label, 'aria-label': label, disabled: !on, onclick: fn }, icon(name));
    sync(this.barEl.querySelector('.row')!, [
      ic('start', 'To the start', index > 0, () => g.seek(0)),
      ic('back', 'Previous move (←)', index > 0 || playing, () => g.replayStep(-1)),
      ic(playing ? 'pause' : 'play', playing ? 'Pause (Space)' : 'Play (Space)', true, () => g.replayToggle()),
      ic('fwd', 'Next move (→)', index < n, () => g.replayStep(1)),
      ic('end', 'To the end', index < n, () => g.seek(n)),
      segmented(SPEEDS.map((v) => [String(v), `${v}×`]), String(speed), (v) => g.setReplaySpeed(+v), 'Replay speed'),
      h('span.where', {}, e ? `Move ${index + 1} of ${n}: ${g.roster[e.player - 1].name}, ${g.topo.label(e.cell)}` : `After move ${n}`),
      h('span.grow'),
      h('button.icon', { title: 'Save this game as a replay file', 'aria-label': 'Save replay file', onclick: () => this.exportFile() }, icon('save')),
      index < n ? h('button', { title: 'Drop the later moves and continue from this position', onclick: () => g.branch() }, 'Play from here') : null,
      h('button.primary', { onclick: () => this.closeReplay() }, 'Back to game')]);
  }

  private drawView(): void {
    const g = this.game, { focus } = this.r;
    if (g.topo.d === 1) return;
    this.viewEl.classList.toggle('open', this.viewOpen);
    const n = [g.topo.w, g.topo.h, g.topo.d][focus.axis];
    const spread = h('input', { type: 'range', id: 'spread', min: '0', max: '3', step: '0.1' });
    spread.value = String(this.s.spread);
    const paint = () => spread.style.setProperty('--fill', `${(this.s.spread / 3) * 100}%`);
    paint();
    spread.oninput = () => { this.s.spread = +spread.value; paint(); this.r.applySettings(this.s); saveSettings(this.s); };
    sync(this.viewEl, [
      h('div.cap', {}, 'Slice', segmented([['2', 'Front'], ['1', 'Top'], ['0', 'Side']], String(focus.axis), (v) => this.setAxis(+v as Axis), 'Slice direction')),
      h('div.cap', {}, focus.layer === null ? 'Layer: all' : `Layer: ${layerName(focus.axis, focus.layer, n)}`,
        segmented([['all', 'All'], ...Array.from({ length: n }, (_, i): [string, string] => [String(i), String(i + 1)])],
          focus.layer === null ? 'all' : String(focus.layer), (v) => this.setLayer(v === 'all' ? null : +v), 'Layer')),
      h('label', { htmlFor: 'spread' }, 'Spread layers', spread),
      h('div.pair', {},
        h('button', { title: 'Turn the cube so these layers face you (F)', onclick: () => this.r.faceLayer() }, 'Face layers'),
        h('button', { title: 'Reset the camera (V)', onclick: () => this.r.resetView() }, 'Reset view')),
      this.s.layerMap ? this.map.canvas : null]);
  }

  private setAxis(a: Axis): void { this.r.focus = { axis: a, layer: null }; this.draw(); }

  private setLayer(l: number | null): void { this.r.focus = { ...this.r.focus, layer: l }; this.draw(); }

  private shiftLayer(by: number): void {
    const { axis, layer } = this.r.focus;
    const n = [this.game.topo.w, this.game.topo.h, this.game.topo.d][axis];
    this.setLayer(layer === null ? (by > 0 ? 0 : n - 1) : layer + by < 0 || layer + by >= n ? null : layer + by);
  }

  private toast(text: string): void {
    this.toastEl.textContent = text;
    this.toastEl.hidden = false;
    clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => { this.toastEl.hidden = true; }, 2200);
  }

  // ------------------------------------------------------------- dialogs

  private openDialog(content: HTMLElement, center = false): void {
    this.closeDialog();
    this.game.clockHeld = true;
    this.veil = h(center ? 'div.veil.center' : 'div.veil', { onclick: (e: Event) => { if (e.target === this.veil) this.closeDialog(); } }, content);
    this.ui.append(this.veil);
    content.querySelector<HTMLElement>('button')?.focus();
  }

  private closeDialog(): void {
    if (!this.veil) return;
    this.veil.remove();
    this.veil = null;
    this.game.clockHeld = false;
    if (this.screen === 'menu') this.drawMenu(); else this.canvas.focus();
  }

  private openSettings(): void {
    this.openDialog(settingsPanel(this.s, {
      inGame: this.screen === 'game',
      changed: (k) => this.changed(k),
      reset: () => this.changed('players'),
      newGame: () => this.newGame(),
      close: () => this.closeDialog(),
    }));
  }

  private howTo(): void {
    const k = (t: string) => h('kbd', {}, t);
    this.openDialog(h('section.dialog.howto', { role: 'dialog', 'aria-modal': 'true', 'aria-label': 'How to play' },
      h('header', {}, h('h2', {}, 'How to play'), h('button.icon', { 'aria-label': 'Close', onclick: () => this.closeDialog() }, icon('close'))),
      h('div.scroll', {},
        h('p', {}, 'Take turns adding an atom to an empty cell or one of your own. A cell can hold one atom less than it has neighbours: 1 in a corner, 2 on an edge, 3 inside. One more and it explodes, sending an atom to each neighbour.'),
        h('p', { style: 'margin-top:8px' }, 'Every cell an atom lands on becomes yours, and may explode in turn. Lose all your atoms and you are out.'),
        h('h3', {}, 'The 3D cube'),
        h('p', {}, 'The rules are the same with six directions, so limits are 2, 3, 4 and 5 (corner, edge, face, inside).'),
        h('ul', {},
          h('li', {}, 'Drag to turn the cube, scroll to zoom, right-drag to move it.'),
          h('li', {}, 'Pick a layer to fade out the rest. Clicks then go straight through to it.'),
          h('li', {}, 'The layer map shows every layer flat, and you can play on it directly.'),
          h('li', {}, 'On a touch screen, tap once to aim and again to play.')),
        h('h3', {}, 'Keys'),
        h('p', {}, k('Arrows'), ' move a cursor, ', k('PgUp'), ' ', k('PgDn'), ' change its depth, ', k('Enter'), ' plays. ',
          k('U'), ' undo, ', k('R'), ' redo, ', k('H'), ' hint, ', k('P'), ' replay the last move, ', k('M'), ' mute.'),
        h('p', { style: 'margin-top:6px' }, 'In 3D: ', k('['), ' ', k(']'), ' change layer, ', k('0'), ' all layers, ', k('X'), ' ', k('Y'), ' ', k('Z'), ' slice direction, ', k('F'), ' face the layers, ', k('V'), ' reset the view.'))), true);
  }

  // ------------------------------------------------------------- files

  private exportFile(): void {
    const a = h('a', { href: URL.createObjectURL(new Blob([JSON.stringify(this.game.serialize())], { type: 'application/json' })), download: 'atomic-explosion-replay.json' });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  private importFile(): void {
    const input = h('input', { type: 'file', accept: '.json,application/json', onchange: async () => {
      const file = input.files?.[0];
      if (!file) return;
      try {
        const g = parseGame(await file.text());
        this.enter(() => this.game.load(g));
        this.replayAll();
      } catch (e) {
        this.showMenu();
        this.toast((e as Error).message);
      }
    } });
    input.click();
  }

  // ------------------------------------------------------------- input

  private bindPointer(): void {
    const c = this.canvas;
    c.tabIndex = 0;
    let down: { x: number; y: number; id: number } | null = null;
    let armed = -1; // cell aimed at by a first tap
    c.addEventListener('pointerdown', (e) => {
      if (down) { down = null; return; } // second finger: a pinch, not a tap
      if (e.button === 0) down = { x: e.clientX, y: e.clientY, id: e.pointerId };
    });
    c.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'touch') return;
      this.r.cursor = -1;
      if (e.buttons) { this.point(-1); return; }
      this.point(this.screen === 'game' ? this.r.pick(e.clientX, e.clientY) : -1);
    });
    c.addEventListener('pointerleave', () => this.point(-1));
    c.addEventListener('pointercancel', () => { down = null; });
    window.addEventListener('pointerup', (e) => {
      const d = down;
      if (!d || e.pointerId !== d.id) return;
      down = null;
      if (this.screen !== 'game' || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 6) return;
      const cell = this.r.pick(e.clientX, e.clientY);
      if (e.pointerType === 'touch' && this.game.topo.d > 1 && cell !== armed) {
        armed = cell;
        this.point(cell);
        return;
      }
      armed = -1;
      this.game.play(cell);
      if (e.pointerType === 'touch') this.point(-1);
    });
  }

  private point(cell: number): void {
    this.r.setHover(cell);
    this.canvas.style.cursor = cell >= 0 && this.game.humanTurn ? (this.game.engine.isLegal(this.game.state, cell) ? 'pointer' : 'not-allowed') : '';
  }

  private moveCursor(dx: number, dy: number, dz: number): void {
    const { topo } = this.game;
    let [x, y, z] = this.r.cursor >= 0 ? topo.coords(this.r.cursor) : [Math.floor(topo.w / 2) - dx, Math.floor(topo.h / 2) - dy, (topo.d >> 1) - dz];
    const dims = [topo.w, topo.h, topo.d];
    x = (x + dx + dims[0]) % dims[0]; y = (y + dy + dims[1]) % dims[1]; z = (z + dz + dims[2]) % dims[2];
    this.r.cursor = topo.index(x, y, z);
    this.r.setHover(this.r.cursor);
    if (this.r.focus.layer !== null) this.setLayer([x, y, z][this.r.focus.axis]);
  }

  private key(e: KeyboardEvent): void {
    this.sound.unlock();
    if (e.key === 'Escape' && this.veil) { this.closeDialog(); return; }
    if (this.veil || this.screen !== 'game') return;
    const g = this.game;
    const k = e.key.toLowerCase();
    if ((e.metaKey || e.ctrlKey) && k === 'z') { e.preventDefault(); if (e.shiftKey) g.redo(); else this.undo(); return; }
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const el = document.activeElement;
    const typing = el instanceof HTMLInputElement;
    if ((el instanceof HTMLButtonElement && (k === 'enter' || k === ' ')) || (typing && k.startsWith('arrow'))) return;
    const is3 = g.topo.d > 1, replay = g.mode === 'replay';
    const actions: Record<string, (() => void) | false> = {
      arrowleft: () => (replay ? g.replayStep(-1) : this.moveCursor(-1, 0, 0)),
      arrowright: () => (replay ? g.replayStep(1) : this.moveCursor(1, 0, 0)),
      arrowup: !replay && (() => this.moveCursor(0, -1, 0)),
      arrowdown: !replay && (() => this.moveCursor(0, 1, 0)),
      pageup: is3 && !replay && (() => this.moveCursor(0, 0, 1)),
      pagedown: is3 && !replay && (() => this.moveCursor(0, 0, -1)),
      enter: !replay && (() => g.play(this.r.cursor)),
      ' ': () => (replay ? g.replayToggle() : g.play(this.r.cursor)),
      escape: replay && (() => this.closeReplay()),
      u: !replay && (() => this.undo()),
      r: !replay && (() => g.redo()),
      h: !replay && (() => void g.hint()),
      p: () => this.replayLast(),
      m: () => this.mute(),
      '[': is3 && (() => this.shiftLayer(-1)),
      ']': is3 && (() => this.shiftLayer(1)),
      0: is3 && (() => this.setLayer(null)),
      x: is3 && (() => this.setAxis(0)),
      y: is3 && (() => this.setAxis(1)),
      z: is3 && (() => this.setAxis(2)),
      f: is3 && (() => this.r.faceLayer()),
      v: () => this.r.resetView(),
    };
    const act = actions[k];
    if (act) { e.preventDefault(); act(); }
  }
}
