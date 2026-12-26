/** All sounds are synthesised, no audio files. */
export class Sound {
  volume = 0.5;
  private ctx: AudioContext | null = null;
  private out!: GainNode;
  private noise!: AudioBuffer;
  private lastBoom = 0;

  /**
   * Browsers only allow audio from inside a click, key press or lifted finger.
   * Safe to call often: phones also stop audio after calls and app switches.
   */
  unlock(): void {
    if (this.volume <= 0) return;
    // iPhones otherwise silence web audio whenever the ring switch is off.
    const session = (navigator as Navigator & { audioSession?: { type: string } }).audioSession;
    if (session && session.type !== 'playback') session.type = 'playback';
    if (this.ctx) {
      if (this.ctx.state !== 'running') this.ctx.resume().catch(() => { /* not allowed yet: the next tap retries */ });
      return;
    }
    this.ctx = new AudioContext();
    void this.ctx.resume().catch(() => {});
    const comp = this.ctx.createDynamicsCompressor();
    this.out = this.ctx.createGain();
    this.out.connect(comp).connect(this.ctx.destination);
    this.noise = this.ctx.createBuffer(1, this.ctx.sampleRate * 0.5, this.ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }

  private ready(): AudioContext | null {
    if (!this.ctx || this.volume <= 0 || this.ctx.state !== 'running') return null;
    // Phone speakers are small; the compressor after this catches the peaks.
    this.out.gain.value = this.volume * 2.2;
    return this.ctx;
  }

  private tone(freq: number, to: number, dur: number, gain: number, type: OscillatorType = 'sine', delay = 0): void {
    const c = this.ready();
    if (!c) return;
    const t = c.currentTime + delay;
    const o = c.createOscillator(), g = c.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    o.frequency.exponentialRampToValueAtTime(to, t + dur);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.out);
    o.start(t); o.stop(t + dur + 0.02);
  }

  place(player: number, fill: number): void {
    const f = 300 * 2 ** ((player * 3) / 12) * (1 + fill * 0.5);
    this.tone(f, f * 1.5, 0.12, 0.22, 'triangle');
    this.tone(f * 3, f * 2, 0.06, 0.06);
  }

  /** Climbs a pentatonic scale as the chain grows. */
  boom(wave: number, cells: number): void {
    const c = this.ready();
    if (!c || c.currentTime - this.lastBoom < 0.03) return;
    this.lastBoom = c.currentTime;
    const size = Math.min(1, 0.45 + cells * 0.08);
    this.tone(130, 38, 0.3, 0.5 * size);
    this.tone(420, 110, 0.16, 0.16 * size, 'triangle'); // the part a phone can play
    const step = Math.min(wave, 24);
    const f = 196 * 2 ** (([0, 3, 5, 7, 10][step % 5] + 12 * Math.floor(step / 5)) / 12);
    this.tone(f, f, 0.22, 0.12, 'triangle');
    const src = c.createBufferSource(), filt = c.createBiquadFilter(), g = c.createGain();
    src.buffer = this.noise;
    filt.type = 'lowpass';
    filt.frequency.setValueAtTime(2600, c.currentTime);
    filt.frequency.exponentialRampToValueAtTime(180, c.currentTime + 0.25);
    g.gain.setValueAtTime(0.3 * size, c.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0001, c.currentTime + 0.28);
    src.connect(filt).connect(g).connect(this.out);
    src.start(); src.stop(c.currentTime + 0.3);
  }

  win(): void { [0, 4, 7, 12, 16, 19].forEach((n, i) => this.tone(262 * 2 ** (n / 12), 262 * 2 ** (n / 12), 0.5, 0.16, 'triangle', i * 0.09)); }
  lose(): void { [7, 3, 0, -5].forEach((n, i) => this.tone(262 * 2 ** (n / 12), 250 * 2 ** (n / 12), 0.5, 0.16, 'triangle', i * 0.16)); }
  deny(): void { this.tone(140, 110, 0.12, 0.15, 'square'); }
  tick(): void { this.tone(900, 900, 0.04, 0.08, 'square'); }
}
