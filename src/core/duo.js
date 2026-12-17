// Hand tracking for one or two hands at the cost of one. A landmarker that looks for two hands runs its palm
// search on every frame in which it holds only one (more than twice the work); one that looks for a single hand
// skips it while it tracks that hand. So the single-hand landmarker does the frames, and every 10th frame the
// two-hand one looks for a second hand; once it sees two, it takes over until one of them has been gone for 10 frames.
export class Duo {
  constructor(one) {
    this.one = one;
    this.two = null;
    this.n = 0;
    this.both = false;
    this.miss = 0;
  }

  detectForVideo(frame, t) {
    if (!this.two || !(this.both || ++this.n % 10 === 0)) return this.one.detectForVideo(frame, t);
    const r = this.two.detectForVideo(frame, t);
    if ((r?.landmarks?.length || 0) >= 2) {
      this.both = true;
      this.miss = 0;
    } else if (this.both && ++this.miss >= 10) this.both = false;
    return r;
  }

  close() {
    this.closed = true;
    this.one.close?.();
    this.two?.close?.();
  }
}

/** create(delegate, numHands) → landmarker. The two-hand one loads after the first is ready, so the start is not slower. */
export async function duo(create, delegate) {
  const d = new Duo(await create(delegate, 1));
  create(delegate, 2).then(
    (l) => (d.closed ? l.close?.() : (d.two = l)),
    (e) => console.warn('[hands] zweite Hand nicht verfügbar', e),
  );
  return d;
}
