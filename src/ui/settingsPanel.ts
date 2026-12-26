import { LEVELS } from '../ai/search';
import { defaults, Field, FIELDS, GAME_KEYS, Key, PALETTES, Settings, TABS } from '../settings';
import { h, icon, segmented } from './dom';

export interface PanelHooks {
  /** Called after each change with the setting's name ('players' for the line-up). */
  changed: (key: Key | 'players') => void;
  reset: () => void;
  newGame: () => void;
  close: () => void;
  inGame: boolean;
}

export function settingControl(s: Settings, key: Key, onChange: () => void): HTMLElement | null {
  const f = FIELDS[key] as Field;
  if (f.when && (s as unknown as Record<string, unknown>)[f.when[0]] !== f.when[1]) return null;
  const store = s as unknown as Record<string, unknown>;
  const id = `set-${key}`;
  const help = f.help ? h('p.help', { id: `${id}-help` }, f.help) : null;
  const describe = f.help ? { 'aria-describedby': `${id}-help` } : {};

  if (f.type === 'toggle') {
    const box = h('input', { type: 'checkbox', id, checked: store[key] as boolean, ...describe,
      onchange: () => { store[key] = box.checked; onChange(); } });
    return h('div.field', {}, h('label.row', { htmlFor: id }, h('span', {}, f.label), box, h('i.switch')), help);
  }
  if (f.type === 'select') {
    return h('div.field', {}, h('div.row', {}, h('span', {}, f.label),
      segmented(f.options, String(store[key]), (v) => { store[key] = v; onChange(); }, f.label)), help);
  }
  const text = (v: number) => (v === 0 && f.zero ? f.zero : `${+v.toFixed(2)}${f.unit ?? ''}`);
  const out = h('output', { htmlFor: id }, text(store[key] as number));
  const input = h('input', { type: 'range', id, min: String(f.min), max: String(f.max), step: String(f.step), ...describe });
  input.value = String(store[key]);
  const paint = () => input.style.setProperty('--fill', `${((+input.value - f.min) / (f.max - f.min)) * 100}%`);
  input.oninput = () => { store[key] = +input.value; out.textContent = text(+input.value); paint(); onChange(); };
  paint();
  return h('div.field', {}, h('div.row', {}, h('label', { htmlFor: id }, f.label), input, out), help);
}

let tab = 0;

export function settingsPanel(s: Settings, hooks: PanelHooks): HTMLElement {
  const root = h('section.dialog.settings', { role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Settings' });
  let pending = false;

  const draw = () => {
    const scroll = root.querySelector('.scroll')?.scrollTop ?? 0;
    const active = document.activeElement?.id;
    const change = (key: Key | 'players', redraw: boolean) => () => {
      if (key === 'playerCount') s.opponent = 'custom';
      hooks.changed(key);
      const wasPending = pending;
      if (GAME_KEYS.has(key)) pending = true;
      if (redraw || pending !== wasPending) draw();
    };
    const body = h('div.scroll', {}, ...TABS[tab].groups.map((g) => h('fieldset', {},
      h('legend', {}, g.title),
      g.note ? h('p.help', {}, g.note) : null,
      ...g.keys.map((k) => settingControl(s, k, change(k, (FIELDS[k] as Field).type === 'select' || k === 'playerCount'))),
      ...(g.title === 'Line-up' ? [lineUpEditor(s, () => { s.opponent = 'custom'; hooks.changed('players'); pending = true; draw(); }, () => hooks.changed('players'), draw)] : []),
    )));
    root.replaceChildren(
      h('header', {}, h('h2', {}, 'Settings'), h('button.icon', { onclick: hooks.close, 'aria-label': 'Close settings' }, icon('close'))),
      h('div.tabs', { role: 'tablist' }, ...TABS.map((t, i) => h('button', { role: 'tab', 'aria-selected': String(i === tab), onclick: () => { tab = i; draw(); } }, t.name))),
      body,
      h('footer', {},
        h('button', { onclick: () => { const { players: _p, ...rest } = defaults(); Object.assign(s, rest); s.players = defaults().players; hooks.reset(); pending = true; draw(); } }, 'Restore defaults'),
        hooks.inGame && pending ? h('button.primary', { onclick: hooks.newGame }, 'New game with these') : h('button.primary', { onclick: hooks.close }, 'Done')),
    );
    body.scrollTop = scroll;
    if (active) document.getElementById(active)?.focus();
  };
  draw();
  return root;
}

function lineUpEditor(s: Settings, structural: () => void, cosmetic: () => void, draw: () => void): HTMLElement {
  const rows = s.players.slice(0, s.playerCount).map((p, i) => h('div.player-row', {},
    h('input', { type: 'color', id: `p-color-${i}`, value: p.color, 'aria-label': `Player ${i + 1} colour`, oninput: (e: Event) => { p.color = (e.target as HTMLInputElement).value; cosmetic(); } }),
    h('input', { type: 'text', id: `p-name-${i}`, value: p.name, maxLength: 16, 'aria-label': `Player ${i + 1} name`, oninput: (e: Event) => { p.name = (e.target as HTMLInputElement).value; cosmetic(); } }),
    (() => {
      const sel = h('select', { id: `p-kind-${i}`, 'aria-label': `Player ${i + 1} is played by`, onchange: () => {
        const v = +sel.value;
        p.kind = v < 0 ? 'human' : 'ai';
        if (v >= 0) p.level = v;
        structural();
      } }, h('option', { value: '-1' }, 'Human'), ...LEVELS.map((l, k) => h('option', { value: String(k) }, `AI: ${l.name}`)));
      sel.value = p.kind === 'human' ? '-1' : String(p.level);
      return sel;
    })()));
  return h('div', {}, ...rows,
    h('div.row.palettes', {}, h('span', {}, 'Colours'), ...Object.entries(PALETTES).map(([name, colors]) =>
      h('button.palette', { title: name, 'aria-label': `${name} colours`, onclick: () => { s.players.forEach((p, i) => { p.color = colors[i]; }); cosmetic(); draw(); } },
        ...colors.slice(0, 5).map((c) => h('i', { style: `background:${c}` }))))),
  );
}
