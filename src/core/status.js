// Live system status shared between modules (listening, hand tracking, Claude connection ...).
import { Emitter } from './util.js';

class Status extends Emitter {
  constructor() {
    super();
    this.s = {
      listen: 'off', // off | on | paused | blocked | gesture | unsupported
      clap: 'off', // off | on | blocked
      hand: 'off', // off | loading | ready | visible | nocam | error
      handProgress: 0,
      camera: 'off', // off | on | blocked | denied | error
      claude: 'none', // none | claude | api | checking
      assistant: 'closed', // closed | listening | thinking | speaking | idle
    };
  }
  get(k) {
    return this.s[k];
  }
  set(k, v) {
    if (this.s[k] === v) return;
    this.s[k] = v;
    this.emit('change', k, v);
    this.emit('change:' + k, v);
  }
}

export const status = new Status();
