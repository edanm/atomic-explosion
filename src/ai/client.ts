import type { Rules } from '../engine/board';
import type { State } from '../engine/game';
import type { Decision, Level } from './search';
import AIWorker from './worker?worker&inline';

/** Runs searches off the main thread. Only one at a time; cancel() drops it. */
export class AIClient {
  private worker: Worker | null = null;
  private busy = false;

  think(rules: Rules, state: State, level: Level, timeScale: number): Promise<Decision> {
    this.cancel();
    const w = (this.worker ??= new AIWorker());
    this.busy = true;
    return new Promise((resolve, reject) => {
      w.onmessage = (e: MessageEvent<Decision>) => { this.busy = false; resolve(e.data); };
      w.onerror = (e) => { this.busy = false; this.worker = null; reject(new Error(e.message)); };
      w.postMessage({ rules, state, level, timeScale });
    });
  }

  cancel(): void {
    if (!this.busy) return;
    this.worker?.terminate();
    this.worker = null;
    this.busy = false;
  }
}
