import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import type { Topology } from '../engine/board';
import type { MoveRecord } from '../engine/game';
import type { Settings } from '../settings';
import * as sh from './shaders';

export type Axis = 0 | 1 | 2;
export interface Focus { axis: Axis; layer: number | null }
export interface Insets { top: number; right: number; bottom: number; left: number }
/** Checked on every step of an animation; return false to abandon it. */
export type Alive = () => boolean;

interface Flight { from: number; to: number; start: number; dur: number; player: number; seed: number }
interface Ring { pos: THREE.Vector3; start: number; dur: number; size: number; color: THREE.Color; kind: number; gain: number }
interface Waiter { at: number; alive: Alive; done: (ok: boolean) => void }

const NEUTRAL = new THREE.Color('#8b93a7');
const EMPTY = new THREE.Color('#5d78b8');
const MAX_SPRITES = 9000;
const MAX_SPARKS = 3000;
const FOV = 36;
const STEPS = [1, 0.8, 0.65, 0.5];

/** Even spread of n points on a unit sphere; small counts are hand-placed. */
function cluster(n: number): THREE.Vector3[] {
  const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z).normalize();
  if (n <= 1) return [new THREE.Vector3()];
  if (n === 2) return [v(1, 0, 0), v(-1, 0, 0)];
  if (n === 3) return [0, 1, 2].map((i) => v(Math.cos((i * 2 * Math.PI) / 3), Math.sin((i * 2 * Math.PI) / 3), 0));
  if (n === 4) return [v(1, 1, 1), v(-1, -1, 1), v(-1, 1, -1), v(1, -1, -1)];
  return Array.from({ length: n }, (_, i) => {
    const y = 1 - (2 * (i + 0.5)) / n, r = Math.sqrt(1 - y * y), a = i * 2.399963;
    return new THREE.Vector3(Math.cos(a) * r, y, Math.sin(a) * r);
  });
}

export class Renderer {
  readonly gl: THREE.WebGLRenderer;
  readonly camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 400);
  readonly controls: OrbitControls;
  hover = -1;
  cursor = -1;
  hint = -1;
  last = -1;
  /** Cells to outline as neighbours of the hovered one. */
  private hoverLinks = new Set<number>();
  /** Animation speed. 0 freezes everything mid-flight. */
  speed = 1;
  focus: Focus = { axis: 2, layer: null };
  onWave: (wave: number, cells: number) => void = () => {};
  /** Whose turn it is, for the backdrop tint. */
  turnColor = new THREE.Color('#28c8ff');
  /** Hover highlight: the person at the mouse, so it holds still through AI turns. */
  pickColor = new THREE.Color('#28c8ff');

  private scene = new THREE.Scene();
  private composer: EffectComposer;
  private bloom: UnrealBloomPass;
  private topo!: Topology;
  private flat = true;
  private s!: Settings;
  private colors: THREE.Color[] = [];
  private owner = new Uint8Array(0);
  private count = new Uint8Array(0);

  private atoms!: THREE.InstancedMesh;
  private atomCap = 0;
  private cells!: THREE.InstancedMesh;
  private links!: THREE.LineSegments;
  private sprites!: THREE.InstancedMesh;
  private sparks!: THREE.Points;
  private back: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private atomMat: THREE.ShaderMaterial;
  private cellMat: THREE.ShaderMaterial;
  private spriteMat: THREE.ShaderMaterial;
  private fade = { value: new THREE.Vector2(1e5, 2e5) };

  private cellColor = new Float32Array(0);
  private vis = new Float32Array(0);
  private pop = new Float32Array(0);
  private angle = new Float32Array(0);
  private tilt: THREE.Quaternion[] = [];
  private flights: Flight[] = [];
  private rings: Ring[] = [];
  private waiters: Waiter[] = [];
  private sparkVel = new Float32Array(MAX_SPARKS * 3);
  private sparkLife = new Float32Array(MAX_SPARKS);
  private sparkBase = new Float32Array(MAX_SPARKS * 3);
  private sparkNext = 0;
  private spreadNow = [0, 0, 0];
  private clock = 0;
  private real = 0;
  private prev = 0;
  private shake = 0;
  private insets: Insets = { top: 0, right: 0, bottom: 0, left: 0 };
  private flyTo: THREE.Vector3 | null = null;
  private clusters: THREE.Vector3[][] = Array.from({ length: 130 }, (_, n) => cluster(n));
  private spriteN = 0;
  private fitted = 1;
  private wasRunning = 0;
  /** Auto sharpness: current resolution step, and recent frame timing. */
  private step = 0;
  private slow = { frames: 0, time: 0 };

  constructor(canvas: HTMLCanvasElement) {
    this.gl = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
    this.gl.setClearColor(0x010205);
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.09;
    this.controls.zoomSpeed = 0.8;
    this.controls.addEventListener('start', () => { this.flyTo = null; });

    const target = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: 0 });
    this.composer = new EffectComposer(this.gl, target);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(4, 4), 0.6, 0.55, 0.32);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());

    this.atomMat = new THREE.ShaderMaterial({ vertexShader: sh.atomVert, fragmentShader: sh.atomFrag, uniforms: { uFade: this.fade } });
    this.cellMat = new THREE.ShaderMaterial({
      vertexShader: sh.cellVert, fragmentShader: sh.cellFrag, transparent: true, depthWrite: false,
      blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      uniforms: { uRadius: { value: 0.09 }, uLine: { value: 0.014 }, uFade: this.fade },
    });
    this.spriteMat = new THREE.ShaderMaterial({
      vertexShader: sh.spriteVert, fragmentShader: sh.spriteFrag, transparent: true, depthWrite: false, depthTest: false,
      blending: THREE.AdditiveBlending, uniforms: { uAtlas: { value: digitAtlas() }, uTime: { value: 0 } },
    });
    this.back = new THREE.Mesh(new THREE.PlaneGeometry(2, 2, 128, 80), new THREE.ShaderMaterial({
      vertexShader: sh.backVert, fragmentShader: sh.backFrag, depthTest: false, depthWrite: false,
      uniforms: { uTint: { value: new THREE.Color() }, uTime: { value: 0 }, uAspect: { value: 1 }, uStyle: { value: 2 }, uView: { value: new THREE.Vector2() } },
    }));
    this.back.frustumCulled = false;
    this.back.renderOrder = -10;
    this.scene.add(this.back);
    this.makeSprites();
    this.makeSparks();
    window.addEventListener('resize', () => this.resize());
    this.gl.setAnimationLoop((t) => this.frame(t));
  }

  // ---------------------------------------------------------------- set-up

  setBoard(topo: Topology, s: Settings, colors: string[]): void {
    this.topo = topo;
    this.flat = topo.d === 1;
    this.colors = [NEUTRAL, ...colors.map((c) => new THREE.Color(c))];
    this.owner = new Uint8Array(topo.n);
    this.count = new Uint8Array(topo.n);
    this.cellColor = new Float32Array(topo.n * 3);
    this.vis = new Float32Array(topo.n).fill(1);
    this.pop = new Float32Array(topo.n);
    this.angle = Float32Array.from({ length: topo.n }, () => Math.random() * 6.28);
    this.tilt = Array.from({ length: topo.n }, () =>
      new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.random() * 1.2 - 0.6, Math.random() * 1.2 - 0.6, 0)));
    this.flights = []; this.rings = [];
    this.hover = this.cursor = this.hint = this.last = -1;
    this.focus = { axis: 2, layer: null };

    if (this.cells) { this.scene.remove(this.cells); this.cells.geometry.dispose(); this.cells.dispose(); }
    const geo = this.flat ? new THREE.PlaneGeometry(0.94, 0.94) : new THREE.BoxGeometry(0.66, 0.66, 0.66);
    geo.setAttribute('aColor', new THREE.InstancedBufferAttribute(new Float32Array(topo.n * 3), 3));
    geo.setAttribute('aFx', new THREE.InstancedBufferAttribute(new Float32Array(topo.n * 4), 4));
    this.cells = new THREE.InstancedMesh(geo, this.cellMat, topo.n);
    this.cells.frustumCulled = false;
    this.cells.renderOrder = 1;
    this.scene.add(this.cells);

    if (this.links) { this.scene.remove(this.links); this.links.geometry.dispose(); (this.links.material as THREE.Material).dispose(); }
    const lg = new THREE.BufferGeometry();
    lg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(topo.nbr.length * 6), 3));
    lg.setAttribute('color', new THREE.BufferAttribute(new Float32Array(topo.nbr.length * 6), 3));
    this.links = new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    this.links.frustumCulled = false;
    this.scene.add(this.links);

    this.applySettings(s);
    this.spreadNow = [0, 0, 0];
    this.controls.enableRotate = !this.flat;
    this.controls.mouseButtons.LEFT = this.flat ? null : THREE.MOUSE.ROTATE;
    this.controls.touches.ONE = this.flat ? null : THREE.TOUCH.ROTATE;
    this.resetView(true);
  }

  applySettings(s: Settings): void {
    this.s = { ...s };
    this.bloom.strength = 0.36 * s.glow;
    this.bloom.enabled = s.glow > 0;
    this.back.material.uniforms.uStyle.value = ['plain', 'void', 'nebula'].indexOf(s.backdrop);
    this.controls.autoRotate = s.autoRotate && !this.flat;
    this.controls.autoRotateSpeed = 0.7;
    this.resize(false);
  }

  setColors(colors: string[]): void { this.colors = [NEUTRAL, ...colors.map((c) => new THREE.Color(c))]; }

  setInsets(i: Insets): void {
    const o = this.insets;
    if (i.top === o.top && i.right === o.right && i.bottom === o.bottom && i.left === o.left) return;
    this.insets = i;
    this.resize();
  }

  resize(refit = true): void {
    const w = window.innerWidth, h = window.innerHeight;
    if (!w || !h || !this.s) return;
    const dpr = this.pixelRatio();
    // Dense screens hide jagged edges by themselves; elsewhere smoothing is cheap.
    const samples = dpr >= 1.75 ? 0 : 4;
    for (const t of [this.composer.renderTarget1, this.composer.renderTarget2]) if (t.samples !== samples) { t.samples = samples; t.dispose(); }
    this.gl.setPixelRatio(dpr);
    this.gl.setSize(w, h, false);
    this.composer.setPixelRatio(dpr);
    this.composer.setSize(w, h);
    // Glow is blurry anyway: a quarter of the pixels looks the same.
    this.bloom.setSize((w * dpr) / 2, (h * dpr) / 2);
    this.camera.aspect = w / h;
    const { top, right, bottom, left } = this.insets;
    this.camera.setViewOffset(w, h, (right - left) / 2, (bottom - top) / 2, w, h);
    this.camera.updateProjectionMatrix();
    this.back.material.uniforms.uAspect.value = w / h;
    if (this.topo && this.flat && refit) this.resetView(true);
  }

  private pixelRatio(): number {
    const top = Math.min(window.devicePixelRatio || 1, 2);
    if (this.s.detail === 'low') return Math.min(top, 1);
    return this.s.detail === 'auto' ? Math.max(Math.min(top, 0.75), top * STEPS[this.step]) : top;
  }

  /** Drops the resolution a notch when a whole second runs below about 50 fps. */
  private adapt(ms: number): void {
    // Long gaps are a hidden tab or a hiccup, not a slow graphics card.
    if (this.s.detail !== 'auto' || ms > 100) { this.slow = { frames: 0, time: 0 }; return; }
    this.slow.frames++;
    this.slow.time += ms;
    if (this.slow.time < 1000) return;
    const fps = (1000 * this.slow.frames) / this.slow.time;
    this.slow = { frames: 0, time: 0 };
    if (fps < 50 && this.step < STEPS.length - 1) { this.step++; this.resize(false); }
  }

  private fitDistance(): number {
    const { top, right, bottom, left } = this.insets;
    const w = window.innerWidth, h = window.innerHeight;
    const freeW = Math.max(120, w - left - right), freeH = Math.max(120, h - top - bottom);
    const t = Math.tan((FOV * Math.PI) / 360);
    if (this.flat) return Math.max(((this.topo.h + 0.3) / 2 / t) * (h / freeH), ((this.topo.w + 0.3) / 2 / t) * (h / freeW));
    const e = this.extent();
    return (Math.hypot(e[0], e[1], e[2]) / 2 / t) * (h / Math.min(freeH, freeW)) * 0.98;
  }

  private extent(): number[] {
    const { w, h, d } = this.topo;
    return [w, h, d].map((n, a) => (n - 1) * (1 + (a === this.focus.axis ? this.s.spread : 0)) + 0.7);
  }

  resetView(instant = false): void {
    const dist = this.fitDistance();
    this.controls.target.set(0, 0, 0);
    this.controls.minDistance = dist * 0.25;
    this.controls.maxDistance = dist * 2.5;
    const pos = this.flat ? new THREE.Vector3(0, 0, dist) : new THREE.Vector3(0.62, 0.5, 1).normalize().multiplyScalar(dist);
    this.fitted = dist;
    if (instant) { this.camera.position.copy(pos); this.camera.lookAt(0, 0, 0); this.flyTo = null; } else this.flyTo = pos;
  }

  /** When the cube grows or the free space shrinks, zooms by the same proportion. */
  private keepFitting(dt: number): void {
    if (this.flat) return;
    const goal = this.fitDistance();
    this.controls.minDistance = goal * 0.2;
    this.controls.maxDistance = goal * 2.5;
    if (this.flyTo) { this.flyTo.setLength(goal); this.fitted = goal; return; }
    if (Math.abs(goal - this.fitted) < 0.001) return;
    const next = this.fitted + (goal - this.fitted) * Math.min(1, dt * 9);
    this.camera.position.sub(this.controls.target).multiplyScalar(next / this.fitted).add(this.controls.target);
    this.fitted = next;
  }

  /** Turns the cube so the current layers face you. */
  faceLayer(): void {
    if (this.flat) return;
    const dist = this.fitDistance();
    // Slightly off-axis: enough perspective to read depth, and no gimbal flip from above.
    const dir = [new THREE.Vector3(1, 0.1, 0.12), new THREE.Vector3(0.001, 1, 0.14), new THREE.Vector3(0.12, 0.1, 1)][this.focus.axis];
    this.flyTo = dir.normalize().multiplyScalar(dist);
  }

  // ---------------------------------------------------------------- display

  show(owner: Uint8Array, count: Uint8Array): void {
    this.owner.set(owner); this.count.set(count);
    this.flights = [];
  }

  /** Owners and counts as currently drawn, mid-animation included. */
  shown(): [Uint8Array, Uint8Array] { return [this.owner, this.count]; }

  setHover(c: number): void {
    if (c === this.hover) return;
    this.hover = c;
    this.hoverLinks = new Set(c >= 0 ? this.topo.neighbours(c) : []);
  }

  /** Waits on the animation clock, so it follows the playback speed. */
  wait(dur: number, alive: Alive): Promise<boolean> {
    return new Promise((done) => this.waiters.push({ at: this.clock + dur, alive, done }));
  }

  /** Plays one move. Resolves false if it was abandoned. */
  async animate(rec: MoveRecord, alive: Alive): Promise<boolean> {
    this.flights = [];
    this.owner.set(rec.placedOwner); this.count.set(rec.placedCount);
    this.last = rec.cell;
    this.pop[rec.cell] = 1;
    this.ring(rec.cell, rec.player, 0.75, 0.35, 0.5);
    if (!(await this.wait(rec.waves.length ? 0.24 : 0.2, alive))) return false;
    for (let i = 0; i < rec.waves.length; i++) {
      const w = rec.waves[i];
      const dur = 0.36 * (this.s.accelerate ? Math.max(0.28, 0.95 ** i) : 1);
      this.owner.set(w.midOwner); this.count.set(w.midCount);
      const dense = Math.min(1, 14 / w.exploded.length);
      for (const c of w.exploded) {
        this.burst(c, rec.player, dense);
        for (const t of this.topo.neighbours(c)) this.flights.push({ from: c, to: t, start: this.clock, dur, player: rec.player, seed: Math.random() });
      }
      this.shake = Math.min(1, this.shake + 0.12 + 0.035 * w.exploded.length);
      this.onWave(i, w.exploded.length);
      if (!(await this.wait(dur, alive))) return false;
      this.flights = [];
      this.owner.set(w.owner); this.count.set(w.count);
      for (const c of w.exploded) for (const t of this.topo.neighbours(c)) this.pop[t] = 0.7;
    }
    return this.wait(rec.waves.length ? 0.12 : 0.02, alive);
  }

  celebrate(player: number): void {
    for (let c = 0; c < this.topo.n; c++) if (this.owner[c] === player && Math.random() < Math.min(1, 40 / this.topo.n)) {
      setTimeout(() => { if (c < this.topo.n) this.burst(c, player, 0.8); }, Math.random() * 900);
    }
  }

  private ring(cell: number, player: number, size: number, dur: number, gain: number): void {
    this.rings.push({ pos: this.position(cell, new THREE.Vector3()), start: this.clock, dur, size, color: this.colors[player], kind: 1, gain });
  }

  private burst(cell: number, player: number, density: number): void {
    const pos = this.position(cell, new THREE.Vector3());
    const color = this.colors[player];
    this.rings.push({ pos, start: this.clock, dur: 0.45, size: this.flat ? 1.7 : 1.3, color, kind: 1, gain: 0.9 });
    this.rings.push({ pos, start: this.clock, dur: 0.28, size: 1.5, color, kind: 0, gain: 1.3 });
    const n = Math.round(22 * this.s.particles * density);
    const p = this.sparks.geometry.attributes.position.array as Float32Array;
    for (let i = 0; i < n; i++) {
      const k = this.sparkNext = (this.sparkNext + 1) % MAX_SPARKS;
      const v = new THREE.Vector3().randomDirection().multiplyScalar(1.2 + Math.random() * 3.2);
      if (this.flat) v.z *= 0.35;
      v.toArray(this.sparkVel, k * 3);
      pos.toArray(p, k * 3);
      this.sparkLife[k] = 0.5 + Math.random() * 0.5;
      const hot = Math.random() * 0.5;
      this.sparkBase[k * 3] = color.r + hot; this.sparkBase[k * 3 + 1] = color.g + hot; this.sparkBase[k * 3 + 2] = color.b + hot;
    }
  }

  // ---------------------------------------------------------------- picking

  layerOf(c: number, axis = this.focus.axis): number { return this.topo.coords(c)[axis]; }

  /** The cell under a screen point. With a layer in focus, other layers are click-through. */
  pick(x: number, y: number): number {
    if (!this.topo) return -1;
    const ndc = new THREE.Vector2((x / window.innerWidth) * 2 - 1, 1 - (y / window.innerHeight) * 2);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, this.camera);
    const half = this.flat ? new THREE.Vector3(0.5, 0.5, 0.01) : new THREE.Vector3(0.36, 0.36, 0.36);
    const box = new THREE.Box3(), pos = new THREE.Vector3(), hit = new THREE.Vector3();
    let best = -1, bestD = Infinity;
    for (let c = 0; c < this.topo.n; c++) {
      if (this.topo.blocked[c]) continue;
      if (!this.flat && this.focus.layer !== null && this.layerOf(c) !== this.focus.layer) continue;
      this.position(c, pos);
      box.min.copy(pos).sub(half); box.max.copy(pos).add(half);
      if (!ray.ray.intersectBox(box, hit)) continue;
      const d = hit.distanceTo(ray.ray.origin);
      if (d < bestD) { bestD = d; best = c; }
    }
    return best;
  }

  private position(c: number, out: THREE.Vector3): THREE.Vector3 {
    const { w, h, d } = this.topo;
    const x = c % w, r = (c - x) / w, y = r % h, z = (r - y) / h;
    return out.set(
      (x - (w - 1) / 2) * (1 + this.spreadNow[0]),
      ((h - 1) / 2 - y) * (1 + this.spreadNow[1]),
      ((d - 1) / 2 - z) * (1 + this.spreadNow[2]));
  }

  // ---------------------------------------------------------------- frame

  private frame(ms: number): void {
    const gap = ms - this.prev || 0;
    const dt = Math.min(0.05, gap / 1000);
    this.prev = ms;
    if (!this.topo) return;
    this.adapt(gap);
    this.real += dt;
    const step = dt * this.speed;
    this.clock += step;
    if (this.waiters.length) {
      const due = this.waiters.filter((w) => !w.alive() || w.at <= this.clock);
      this.waiters = this.waiters.filter((w) => !due.includes(w));
      for (const w of due) w.done(w.alive());
    }

    for (let a = 0; a < 3; a++) {
      const goal = !this.flat && a === this.focus.axis ? this.s.spread : 0;
      this.spreadNow[a] += (goal - this.spreadNow[a]) * Math.min(1, dt * 9);
    }
    if (this.flyTo) {
      const d = this.camera.position.length() + (this.flyTo.length() - this.camera.position.length()) * Math.min(1, dt * 8);
      this.camera.position.lerp(this.flyTo, Math.min(1, dt * 8)).setLength(d);
      if (this.camera.position.distanceTo(this.flyTo) < 0.02) this.flyTo = null;
    }
    this.keepFitting(dt);
    this.controls.update(dt);
    const dist = this.camera.position.distanceTo(this.controls.target);
    if (this.flat) this.fade.value.set(1e5, 2e5);
    else { const r = Math.hypot(...this.extent()) / 2; this.fade.value.set(dist - r * 0.5, dist + r); }

    this.drawCells(dt);
    this.drawLinks();
    this.spriteN = 0;
    this.drawAtoms(dt, step);
    this.drawMarks();
    this.drawSparks(step);
    this.flushSprites();

    const u = this.back.material.uniforms;
    u.uTime.value = this.real;
    this.spriteMat.uniforms.uTime.value = this.real;
    (u.uTint.value as THREE.Color).lerp(this.turnColor, Math.min(1, dt * 3));
    if (!this.flat) (u.uView.value as THREE.Vector2).set(this.controls.getAzimuthalAngle() * 0.4, this.controls.getPolarAngle() * 0.4);

    this.shake *= Math.exp(-dt * 7);
    const amp = this.shake * this.shake * this.s.shake * dist * 0.006;
    const ox = (Math.random() - 0.5) * amp, oy = (Math.random() - 0.5) * amp;
    const moved = new THREE.Vector3(ox, oy, 0).applyQuaternion(this.camera.quaternion);
    this.camera.position.add(moved);
    this.composer.render(dt);
    this.camera.position.sub(moved);
  }

  private drawCells(dt: number): void {
    const { topo, s } = this;
    const m = new THREE.Matrix4(), pos = new THREE.Vector3(), col = new THREE.Color();
    const color = this.cells.geometry.attributes.aColor as THREE.InstancedBufferAttribute;
    const fx = this.cells.geometry.attributes.aFx as THREE.InstancedBufferAttribute;
    const k = Math.min(1, dt * 12);
    for (let c = 0; c < topo.n; c++) {
      const inFocus = this.flat || this.focus.layer === null || this.layerOf(c) === this.focus.layer;
      this.vis[c] += ((inFocus ? 1 : s.ghost) - this.vis[c]) * k;
      const v = this.vis[c];
      const n = this.count[c], o = this.owner[c];
      col.copy(n ? this.colors[o] : EMPTY);
      this.cellColor[c * 3] += (col.r - this.cellColor[c * 3]) * k;
      this.cellColor[c * 3 + 1] += (col.g - this.cellColor[c * 3 + 1]) * k;
      this.cellColor[c * 3 + 2] += (col.b - this.cellColor[c * 3 + 2]) * k;
      let r = this.cellColor[c * 3], g = this.cellColor[c * 3 + 1], b = this.cellColor[c * 3 + 2];
      const charge = n / topo.limit[c];
      const focused = !this.flat && this.focus.layer !== null && inFocus;
      let line = this.flat ? (n ? 0.5 : 0.3) : (n ? 0.3 : 0.13) * (focused ? 2.2 : 1);
      let fill = this.flat ? (n ? 0.05 + 0.1 * Math.min(1, charge) : 0.018) : n ? 0.02 + 0.02 * charge : focused ? 0.012 : 0.003;
      if (topo.blocked[c]) { line = this.flat ? 1 : 0.6; fill = 0; r = EMPTY.r; g = EMPTY.g; b = EMPTY.b; }
      line *= v; fill *= v;
      const active = c === this.hover || c === this.cursor;
      if (active) { line = 1.5; fill = this.flat ? 0.16 : 0.09; if (!n) { r = this.pickColor.r; g = this.pickColor.g; b = this.pickColor.b; } }
      else if (this.hoverLinks.has(c)) { line = Math.max(line, 0.55); fill += 0.02; }
      this.position(c, pos);
      const scale = (active && !this.flat ? 1.08 : 1) * (v < 0.02 ? 0 : 1);
      m.makeScale(scale, scale, scale).setPosition(pos);
      this.cells.setMatrixAt(c, m);
      color.setXYZ(c, r, g, b);
      fx.setXYZW(c, line, fill, topo.blocked[c], charge);
    }
    this.cells.instanceMatrix.needsUpdate = color.needsUpdate = fx.needsUpdate = true;
  }

  /** Lattice struts in 3D; in both modes, bright links from the hovered cell to where it would explode. */
  private drawLinks(): void {
    const { topo } = this;
    const p = this.links.geometry.attributes.position as THREE.BufferAttribute;
    const c = this.links.geometry.attributes.color as THREE.BufferAttribute;
    const a = new THREE.Vector3(), b = new THREE.Vector3();
    let i = 0;
    for (let cell = 0; cell < topo.n; cell++) {
      this.position(cell, a);
      const lit = cell === this.hover;
      if (this.flat && !lit) continue;
      for (let e = topo.off[cell]; e < topo.off[cell + 1]; e++) {
        const t = topo.nbr[e];
        if (!lit && (t < cell || topo.rules.diagonal)) continue;
        this.position(t, b);
        if (a.distanceTo(b) > 2.2 * (1 + Math.max(...this.spreadNow))) continue; // wrap-around pair
        const g = lit ? 0.55 : 0.05 * Math.min(this.vis[cell], this.vis[t]);
        const col = lit ? this.pickColor : EMPTY;
        p.setXYZ(i, a.x, a.y, a.z); p.setXYZ(i + 1, b.x, b.y, b.z);
        c.setXYZ(i, col.r * g, col.g * g, col.b * g);
        c.setXYZ(i + 1, col.r * g * 0.4, col.g * g * 0.4, col.b * g * 0.4);
        i += 2;
      }
    }
    this.links.geometry.setDrawRange(0, i);
    p.needsUpdate = c.needsUpdate = true;
  }

  private drawAtoms(dt: number, step: number): void {
    const { topo, s } = this;
    let need = this.flights.length;
    for (let c = 0; c < topo.n; c++) need += this.count[c];
    if (!this.atoms || need > this.atomCap) this.makeAtoms(Math.ceil(need * 1.5) + 64);
    const color = this.atoms.geometry.attributes.aColor as THREE.InstancedBufferAttribute;
    const fx = this.atoms.geometry.attributes.aFx as THREE.InstancedBufferAttribute;
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), spin = new THREE.Quaternion();
    const pos = new THREE.Vector3(), at = new THREE.Vector3(), scale = new THREE.Vector3();
    const zAxis = new THREE.Vector3(0, 0, 1);
    const base = (this.flat ? 0.19 : 0.155) * s.atomSize;
    let i = 0;
    for (let c = 0; c < topo.n; c++) {
      this.pop[c] = Math.max(0, this.pop[c] - step * 3.4);
      const n = this.count[c];
      if (!n) continue;
      const v = this.vis[c];
      const loaded = n >= topo.limit[c];
      const heat = Math.min(1, n / topo.limit[c]);
      const warn = loaded && s.warn;
      this.angle[c] += dt * s.spin * (loaded ? 3.4 : 0.5 + heat);
      this.position(c, pos);
      if (warn) { const j = 0.022; pos.x += (Math.random() - 0.5) * j; pos.y += (Math.random() - 0.5) * j; pos.z += (Math.random() - 0.5) * j; }
      const shrink = (n > 5 ? Math.cbrt(5 / n) : 1) * (0.55 + 0.45 * v);
      const r = base * shrink * (1 + 0.4 * Math.sin(this.pop[c] * Math.PI));
      const orbit = n === 1 ? 0 : Math.min(0.42 - r * 0.7, r * (n === 2 ? 0.82 : n === 3 ? 0.98 : 1.12) * (n > 5 ? 1.35 : 1));
      q.copy(this.tilt[c]).multiply(spin.setFromAxisAngle(zAxis, this.angle[c]));
      const pulse = warn ? 0.3 + 0.2 * Math.sin(this.real * 9 + c) : 0;
      const col = this.colors[this.owner[c]];
      // Bright hues (cyan, yellow) need less push to look equally hot.
      const even = 0.45 / (0.25 + 0.2126 * col.r + 0.7152 * col.g + 0.0722 * col.b);
      if (v > 0.03) for (const o of this.clusters[Math.min(n, 129)]) {
        at.copy(o).multiplyScalar(orbit).applyQuaternion(q).add(pos);
        m.compose(at, q, scale.setScalar(r));
        this.atoms.setMatrixAt(i, m);
        color.setXYZ(i, col.r, col.g, col.b);
        fx.setXY(i, (0.08 + 0.18 * heat + pulse) * even * Math.min(1, s.glow), v);
        i++;
      }
      if (s.glow > 0 && v > 0.5) this.sprite(pos, 0.95 + 0.2 * heat, col, (0.05 + 0.1 * heat + pulse * 0.25) * even * s.glow, 0);
      if (s.numbers !== 'off' && v > 0.5) {
        const num = s.numbers === 'count' ? n : Math.max(0, topo.limit[c] + 1 - n);
        this.sprite(pos, 0.3, WHITE, 0.95, 3 + Math.min(num, 31), this.flat ? 0.31 : 0.24);
      }
    }
    for (const f of this.flights) {
      const t = Math.min(1, Math.max(0, (this.clock - f.start) / f.dur));
      const e = t * (2 - t) * 0.6 + t * 0.4;
      this.position(f.from, pos); this.position(f.to, at);
      if (topo.rules.wrap && this.isWrapped(f.from, f.to)) {
        // Leave over the edge, come back in from the other side.
        const dir = this.wrapStep(f.from, f.to);
        if (e < 0.5) pos.addScaledVector(dir, e); else pos.copy(at).addScaledVector(dir, e - 1);
      } else pos.lerp(at, e);
      if (this.flat) pos.z += Math.sin(t * Math.PI) * 0.35;
      const col = this.colors[f.player];
      m.compose(pos, q.identity(), scale.setScalar(base * (1 + 0.25 * Math.sin(t * Math.PI))));
      this.atoms.setMatrixAt(i, m);
      color.setXYZ(i, col.r, col.g, col.b);
      fx.setXY(i, 0.9 * Math.min(1, s.glow), 1);
      i++;
      if (s.glow > 0 && this.flights.length < 600) this.sprite(pos, 0.8, col, 0.3 * s.glow, 0);
    }
    this.atoms.count = i;
    this.atoms.instanceMatrix.needsUpdate = color.needsUpdate = fx.needsUpdate = true;
  }

  private isWrapped(a: number, b: number): boolean {
    const p = this.topo.coords(a), q = this.topo.coords(b);
    return p.some((v, i) => Math.abs(v - q[i]) > 1);
  }
  private wrapStep(a: number, b: number): THREE.Vector3 {
    const p = this.topo.coords(a), q = this.topo.coords(b);
    const [x, y, z] = p.map((v, i) => { const d = q[i] - v; return Math.abs(d) > 1 ? -Math.sign(d) : d; });
    return new THREE.Vector3(x, -y, -z);
  }

  private drawMarks(): void {
    this.rings = this.rings.filter((r) => this.clock - r.start < r.dur);
    for (const r of this.rings) {
      const t = (this.clock - r.start) / r.dur;
      const k = r.kind === 1 ? (0.25 + 0.75 * (1 - (1 - t) ** 3)) : 1;
      this.sprite(r.pos, r.size * k, r.color, r.gain * (1 - t) ** 1.5, r.kind);
    }
    const p = new THREE.Vector3();
    if (this.s.lastMove && this.last >= 0 && this.vis[this.last] > 0.5) {
      const o = this.owner[this.last];
      this.sprite(this.position(this.last, p), this.flat ? 0.98 : 0.86, o ? this.colors[o] : WHITE, 0.5, 2);
    }
    if (this.hint >= 0) this.sprite(this.position(this.hint, p), 1.05 + 0.12 * Math.sin(this.real * 6), WHITE, 0.95, 2);
  }

  private drawSparks(step: number): void {
    const pos = this.sparks.geometry.attributes.position as THREE.BufferAttribute;
    const col = this.sparks.geometry.attributes.color as THREE.BufferAttribute;
    const p = pos.array as Float32Array, c = col.array as Float32Array;
    const drag = Math.exp(-step * 3);
    let any = 0;
    for (let k = 0; k < MAX_SPARKS; k++) {
      if (this.sparkLife[k] <= 0) continue;
      any++;
      this.sparkLife[k] -= step * 1.3;
      const l = Math.max(0, this.sparkLife[k]);
      for (let a = 0; a < 3; a++) {
        const i = k * 3 + a;
        this.sparkVel[i] *= drag;
        p[i] += this.sparkVel[i] * step;
        c[i] = this.sparkBase[i] * l * 1.3;
      }
    }
    this.sparks.visible = any > 0;
    if (any || this.wasRunning) pos.needsUpdate = col.needsUpdate = true;
    this.wasRunning = any;
  }

  // ---------------------------------------------------------------- buffers

  private makeAtoms(cap: number): void {
    if (this.atoms) { this.scene.remove(this.atoms); this.atoms.geometry.dispose(); this.atoms.dispose(); }
    const geo = new THREE.SphereGeometry(1, cap > 1500 ? 14 : 28, cap > 1500 ? 10 : 20);
    geo.setAttribute('aColor', new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3));
    geo.setAttribute('aFx', new THREE.InstancedBufferAttribute(new Float32Array(cap * 2), 2));
    this.atoms = new THREE.InstancedMesh(geo, this.atomMat, cap);
    this.atoms.frustumCulled = false;
    this.atomCap = cap;
    this.scene.add(this.atoms);
  }

  private makeSprites(): void {
    const geo = new THREE.PlaneGeometry(1, 1);
    for (const [name, size] of [['aPos', 4], ['aCol', 4], ['aKind', 2]] as const) {
      geo.setAttribute(name, new THREE.InstancedBufferAttribute(new Float32Array(MAX_SPRITES * size), size).setUsage(THREE.DynamicDrawUsage));
    }
    this.sprites = new THREE.InstancedMesh(geo, this.spriteMat, MAX_SPRITES);
    this.sprites.frustumCulled = false;
    this.sprites.renderOrder = 3;
    this.scene.add(this.sprites);
  }

  private sprite(p: THREE.Vector3, size: number, col: THREE.Color, strength: number, kind: number, corner = 0): void {
    if (this.spriteN >= MAX_SPRITES) return;
    const a = this.sprites.geometry.attributes;
    const i = this.spriteN++;
    (a.aPos as THREE.BufferAttribute).setXYZW(i, p.x, p.y, p.z, size);
    (a.aCol as THREE.BufferAttribute).setXYZW(i, col.r, col.g, col.b, strength);
    (a.aKind as THREE.BufferAttribute).setXY(i, kind, corner);
  }

  private flushSprites(): void {
    this.sprites.count = this.spriteN;
    for (const name of ['aPos', 'aCol', 'aKind']) {
      const a = this.sprites.geometry.attributes[name] as THREE.BufferAttribute;
      a.clearUpdateRanges();
      a.addUpdateRange(0, this.spriteN * a.itemSize);
      a.needsUpdate = true;
    }
  }

  private makeSparks(): void {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(MAX_SPARKS * 3), 3));
    geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(MAX_SPARKS * 3), 3));
    this.sparks = new THREE.Points(geo, new THREE.PointsMaterial({
      size: 0.06, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    }));
    this.sparks.frustumCulled = false;
    this.sparks.renderOrder = 4;
    this.scene.add(this.sparks);
  }
}

const WHITE = new THREE.Color('#ffffff');

/** Numbers 0 to 31 on an 8x4 grid. */
function digitAtlas(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 256;
  const g = c.getContext('2d')!;
  g.fillStyle = '#000'; g.fillRect(0, 0, 512, 256);
  g.fillStyle = '#fff'; g.font = '700 46px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  for (let i = 0; i < 32; i++) g.fillText(String(i), (i % 8) * 64 + 32, Math.floor(i / 8) * 64 + 34);
  return new THREE.CanvasTexture(c);
}
