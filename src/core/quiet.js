// Moments in which a sound the microphone hears is certainly not a clap: while INFINITI itself makes
// sound (laptop speakers sit next to the mic), and while the user types, clicks or speaks.
// The clap detector pauses during these moments.
let until = 0;
const holds = new Set();

export const quiet = {
  /** Something audible happens now and lasts about ms. */
  mark(ms = 350) {
    until = Math.max(until, performance.now() + ms);
  },
  /** A longer sound (a running beat, the theremin) starts (on = true) or stops. */
  hold(key, on) {
    if (on) holds.add(key);
    else holds.delete(key);
  },
  get active() {
    return holds.size > 0 || performance.now() < until;
  },
};
