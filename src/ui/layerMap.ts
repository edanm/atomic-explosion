import type { Game } from '../controller';
import type { Axis, Renderer } from '../render/renderer';

const SIDES: Record<Axis, [string, string]> = { 0: ['left', 'right'], 1: ['top', 'bottom'], 2: ['front', 'back'] };

export function layerName(axis: Axis, i: number, n: number): string {
  return `${i + 1}${i === 0 ? ` ${SIDES[axis][0]}` : i === n - 1 ? ` ${SIDES[axis][1]}` : ''}`;
}

/**
 * Every layer of the cube drawn flat, side by side: the whole board at a
 * glance, nothing hidden. Clickable, and linked to the 3D view's hover.
 */
export class LayerMap {
  readonly canvas = document.createElement('canvas');
  private tiles: { cell: number; x: number; y: number }[] = [];
  private size = 20;
  private key = '';

  constructor(private game: Game, private r: Renderer, private width = 212) {
    this.canvas.className = 'layer-map';
    this.canvas.setAttribute('role', 'img');
    this.canvas.setAttribute('aria-label', 'Map of every layer');
    this.canvas.onpointermove = (e) => this.r.setHover(this.hit(e));
    this.canvas.onpointerleave = () => this.r.setHover(-1);
    this.canvas.onclick = (e) => this.game.play(this.hit(e));
  }

  private hit(e: MouseEvent): number {
    const b = this.canvas.getBoundingClientRect();
    const x = e.clientX - b.left, y = e.clientY - b.top;
    return this.tiles.find((t) => x >= t.x && x < t.x + this.size && y >= t.y && y < t.y + this.size)?.cell ?? -1;
  }

  /** Redraws when something visible changed. Called every frame. */
  draw(owner: Uint8Array, count: Uint8Array): void {
    const { topo } = this.game;
    if (!topo || topo.d === 1) return;
    const { axis, layer } = this.r.focus;
    const key = [axis, layer, this.r.hover, this.r.cursor, this.r.hint, this.r.last, owner.join(''), count.join(), this.game.roster.map((p) => p.color)].join('|');
    if (key === this.key) return;
    this.key = key;

    const dims = [topo.w, topo.h, topo.d];
    const layers = dims[axis];
    const cols = axis === 0 ? topo.d : topo.w, rows = axis === 1 ? topo.d : topo.h;
    const across = cols > 5 ? 1 : 2;
    const gap = 12, head = 17;
    const tileW = (this.width - gap * (across - 1)) / across;
    const size = this.size = Math.floor(tileW / cols);
    const tileH = head + size * rows + 8;
    const H = Math.ceil(layers / across) * tileH;
    const dpr = window.devicePixelRatio || 1;
    this.canvas.width = this.width * dpr; this.canvas.height = H * dpr;
    this.canvas.style.width = `${this.width}px`; this.canvas.style.height = `${H}px`;
    const g = this.canvas.getContext('2d')!;
    g.scale(dpr, dpr);
    this.tiles = [];
    for (let l = 0; l < layers; l++) {
      const ox = (l % across) * (tileW + gap), oy = Math.floor(l / across) * tileH;
      const on = layer === null || layer === l;
      g.globalAlpha = on ? 1 : 0.4;
      g.font = '600 11px "Chakra Petch", sans-serif';
      g.textAlign = 'left'; g.textBaseline = 'alphabetic';
      g.fillStyle = layer === l ? '#fff' : '#9aa8c7';
      g.fillText(layerName(axis, l, layers), ox, oy + 11);
      for (let b = 0; b < rows; b++) for (let a = 0; a < cols; a++) {
        // Drawn as you would see the layer from the front, from above, or from the right.
        const cell = axis === 2 ? topo.index(a, b, l) : axis === 1 ? topo.index(a, l, rows - 1 - b) : topo.index(l, b, a);
        const x = ox + a * size, y = oy + head + b * size;
        this.tiles.push({ cell, x, y });
        const n = count[cell], o = owner[cell];
        const color = o ? this.game.roster[o - 1].color : '#8b93a7';
        g.fillStyle = 'rgba(120,150,220,0.10)';
        g.fillRect(x, y, size - 2, size - 2);
        if (topo.blocked[cell]) { g.fillStyle = 'rgba(120,150,220,0.32)'; g.fillRect(x + size * 0.3, y + size * 0.3, size * 0.4 - 2, size * 0.4 - 2); continue; }
        if (n) {
          const loaded = n >= topo.limit[cell];
          g.fillStyle = color;
          const keep = g.globalAlpha;
          g.globalAlpha = keep * (loaded ? 1 : 0.28 + 0.4 * (n / topo.limit[cell]));
          g.fillRect(x, y, size - 2, size - 2);
          g.globalAlpha = keep;
          g.fillStyle = loaded ? '#05070d' : '#fff';
          g.font = `700 ${Math.min(13, size * 0.62)}px "Chakra Petch", sans-serif`;
          g.textAlign = 'center'; g.textBaseline = 'middle';
          g.fillText(String(n), x + size / 2 - 1, y + size / 2);
        }
        const mark = cell === this.r.hover || cell === this.r.cursor || cell === this.r.hint ? '#fff' : cell === this.r.last ? color : '';
        if (mark) { g.strokeStyle = mark; g.lineWidth = 1.5; g.strokeRect(x - 0.5, y - 0.5, size - 1, size - 1); }
      }
      g.globalAlpha = 1;
    }
  }
}
