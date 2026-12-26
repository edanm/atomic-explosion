type Child = Node | string | false | null | undefined;
type Props = Record<string, unknown>;

/** Tiny element builder: h('button.primary', { onclick }, 'Play'). */
export function h<K extends keyof HTMLElementTagNameMap>(spec: K | `${K}.${string}`, props: Props = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const [tag, ...classes] = spec.split('.');
  const el = document.createElement(tag) as HTMLElementTagNameMap[K];
  if (classes.length) el.className = classes.join(' ');
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'style') el.setAttribute('style', String(v));
    else if (k in el && !k.startsWith('aria')) (el as unknown as Props)[k] = v;
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  el.append(...children.filter((c): c is Node | string => c !== false && c !== null && c !== undefined));
  return el;
}

const PATHS: Record<string, string> = {
  menu: 'M4 7h16M4 12h16M4 17h16',
  gear: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 4.8v4.4M9 14.8v4.4',
  sound: 'M4 10v4h3l5 4V6L7 10zM15.5 9.5a4 4 0 010 5M18 7a7.5 7.5 0 010 10',
  mute: 'M4 10v4h3l5 4V6L7 10zM16 10l5 5M21 10l-5 5',
  undo: 'M8 5L4 9l4 4M4 9h10a5.5 5.5 0 010 11h-4',
  redo: 'M16 5l4 4-4 4M20 9H10a5.5 5.5 0 000 11h4',
  hint: 'M9 18h6M10 21h4M12 3a6 6 0 00-3.6 10.8c.7.6 1.1 1.3 1.1 2.2h5c0-.9.4-1.6 1.1-2.2A6 6 0 0012 3z',
  film: 'M4 5h16v14H4zM8 5v14M16 5v14M4 9.7h4M4 14.3h4M16 9.7h4M16 14.3h4',
  restart: 'M20 12a8 8 0 11-2.3-5.7L20 8.5M20 4v4.5h-4.5',
  play: 'M7 5l12 7-12 7z', pause: 'M8 5v14M16 5v14',
  start: 'M6 5v14M19 5l-10 7 10 7z', end: 'M18 5v14M5 5l10 7-10 7z',
  back: 'M15 5l-7 7 7 7', fwd: 'M9 5l7 7-7 7', close: 'M6 6l12 12M18 6L6 18',
  save: 'M12 4v11M7.5 10.5L12 15l4.5-4.5M5 20h14',
};

export function icon(name: string): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  p.setAttribute('d', PATHS[name]);
  svg.append(p);
  return svg;
}

/** A row of mutually exclusive buttons. */
export function segmented(options: [string, string][], value: string, pick: (v: string) => void, label: string): HTMLElement {
  return h('div.seg', { role: 'group', 'aria-label': label }, ...options.map(([v, text]) =>
    h('button', { type: 'button', 'aria-pressed': String(v === value), onclick: () => pick(v) }, text)));
}

/**
 * Replaces children, but keeps any whose markup is unchanged. Redraws happen
 * while people are clicking, and a button swapped out mid-click never fires.
 */
export function sync(parent: Element, children: (HTMLElement | null)[]): void {
  const next = children.filter((c): c is HTMLElement => c !== null);
  next.forEach((n, i) => {
    const old = parent.children[i];
    if (!old) parent.append(n);
    else if (old !== n && old.outerHTML !== n.outerHTML) old.replaceWith(n);
  });
  while (parent.children.length > next.length) parent.lastElementChild!.remove();
}
