import { Rules, Topology } from '../engine/board';
import { Engine, State } from '../engine/game';
import { Level, Search } from './search';

export interface Request { rules: Rules; state: State; level: Level; timeScale: number }

let key = '';
let search: Search;

self.onmessage = (e: MessageEvent<Request>) => {
  const { rules, state, level, timeScale } = e.data;
  const k = JSON.stringify(rules);
  if (k !== key) { search = new Search(new Engine(new Topology(rules))); key = k; }
  // Structured clone drops the prototype, so rebuild the State.
  const s = new State(state.owner.length, rules.players).copyFrom(state);
  self.postMessage(search.choose(s, level, timeScale));
};
