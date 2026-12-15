/**
 * Sounds for reading, made on the device: rain, a storm, a fireplace, the sea, a forest, a summer night and a train.
 * No files, no network, nothing to license. What keeps them from sounding like a machine:
 *
 * - Beds: noise that never stops (the hush of rain, wind in leaves, a carriage's rumble), filtered, swelling slowly,
 *   rendered in order and cross-faded end into start.
 * - Events: drops, crackles, chirps, birdsong, waves, wheels. No two alike and nothing on a grid: every chirp has its
 *   own length, pitch and loudness, every drop its own colour. Each is placed on the loop's circle, so one near the
 *   end runs on into the start and the loop has no seam.
 * - Distance: every event comes from somewhere. A near one is mostly direct; a far one is quieter, duller, and heard
 *   mostly through the space around it (a small reverb: open air, a room, a carriage).
 * - A soft top: the mix is rolled off above a few kHz, as a real recording would be, and its peaks are rounded.
 *
 * Rendering runs in a worker (ambient.worker.ts); where workers aren't available it runs on the page in steps with
 * pauses between them, so the screen stays responsive.
 */

export type AmbientId = "rain" | "storm" | "fire" | "sea" | "forest" | "night" | "train";

export const RATE = 24000;
const XFADE = 2;
const TAU = 2 * Math.PI;

export const AMBIENT_SECONDS: Record<AmbientId, number> = { rain: 24, storm: 40, fire: 24, sea: 36, forest: 36, night: 30, train: 24 };

type Rnd = () => number;

/** Seeded random numbers (mulberry32): the same sound every time. */
function random(seed: number): Rnd {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const between = (rnd: Rnd, a: number, b: number) => a + (b - a) * rnd();
const logBetween = (rnd: Rnd, a: number, b: number) => a * (b / a) ** rnd();
const noise = (rnd: Rnd) => rnd() * 2 - 1;

/** An RBJ biquad: low-pass, high-pass or band-pass. */
class Biquad {
  private b0 = 0; private b1 = 0; private b2 = 0; private a1 = 0; private a2 = 0;
  private x1 = 0; private x2 = 0; private y1 = 0; private y2 = 0;
  constructor(kind: "lp" | "hp" | "bp", freq: number, q = 0.707) {
    this.set(kind, freq, q);
  }
  set(kind: "lp" | "hp" | "bp", freq: number, q = 0.707) {
    const w = (TAU * Math.min(freq, RATE * 0.45)) / RATE;
    const cos = Math.cos(w);
    const alpha = Math.sin(w) / (2 * q);
    const a0 = 1 + alpha;
    if (kind === "lp") {
      this.b0 = (1 - cos) / 2 / a0; this.b1 = (1 - cos) / a0; this.b2 = this.b0;
    } else if (kind === "hp") {
      this.b0 = (1 + cos) / 2 / a0; this.b1 = -(1 + cos) / a0; this.b2 = this.b0;
    } else {
      this.b0 = alpha / a0; this.b1 = 0; this.b2 = -alpha / a0;
    }
    this.a1 = (-2 * cos) / a0;
    this.a2 = (1 - alpha) / a0;
  }
  step(x: number): number {
    const y = this.b0 * x + this.b1 * this.x1 + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2;
    this.x2 = this.x1; this.x1 = x; this.y2 = this.y1; this.y1 = y;
    return y;
  }
}

/** A one-pole low-pass whose corner can move every sample. */
class Smooth {
  y = 0;
  step(x: number, a: number): number {
    return (this.y += a * (x - this.y));
  }
}
const coef = (freq: number) => 1 - Math.exp((-TAU * Math.min(freq, RATE * 0.49)) / RATE);

/** Pink noise (Paul Kellet's filter), roughly ±1. */
class Pink {
  private b0 = 0; private b1 = 0; private b2 = 0;
  constructor(private rnd: Rnd) {}
  step(): number {
    const w = this.rnd() * 2 - 1;
    this.b0 = 0.99765 * this.b0 + w * 0.099046;
    this.b1 = 0.963 * this.b1 + w * 0.2965164;
    this.b2 = 0.57 * this.b2 + w * 1.0526913;
    return (this.b0 + this.b1 + this.b2 + w * 0.1848179) * 0.22;
  }
}

/** Brown (red) noise, roughly ±1. */
class Brown {
  private b = 0;
  constructor(private rnd: Rnd) {}
  step(): number {
    this.b = (this.b + 0.02 * (this.rnd() * 2 - 1)) / 1.02;
    return this.b * 3.5;
  }
}

/** A slow random wobble between 0 and 1 (for gusts, flicker, swell). */
class Wobble {
  private s = new Smooth();
  private target = 0.5;
  private left = 0;
  constructor(private rnd: Rnd, private seconds: number) {}
  step(): number {
    if (--this.left <= 0) {
      this.target = this.rnd();
      this.left = Math.round(this.seconds * RATE * (0.5 + this.rnd()));
    }
    return this.s.step(this.target, 1 / (this.seconds * RATE * 0.5));
  }
}

const pan = (p: number): [number, number] => {
  const q = Math.max(-1, Math.min(1, p));
  return [Math.cos(((q + 1) * Math.PI) / 4), Math.sin(((q + 1) * Math.PI) / 4)];
};

/** Raised-cosine edges: 0 → 1 over `a` samples, 1 → 0 over the last `r` of `len`. */
function edges(s: number, len: number, a: number, r: number): number {
  if (s < a) return 0.5 - 0.5 * Math.cos((Math.PI * s) / a);
  if (s > len - r) return 0.5 - 0.5 * Math.cos((Math.PI * Math.max(0, len - s)) / r);
  return 1;
}

/** A bed: fills sample ranges of both channels in order. */
type Bed = (L: Float32Array, R: Float32Array, from: number, to: number) => void;

/** Where events go: direct (L, R) and into the space around them (SL, SR), all as long as the loop. */
interface Out { L: Float32Array; R: Float32Array; SL: Float32Array; SR: Float32Array; n: number }

/** Something heard now and then, written into the loop wherever it falls. */
type Event = (o: Out) => void;

/**
 * Writes one event's samples into the loop, from `at` seconds on, round the end into the start. A source `dist` away
 * (1 = near) comes direct at 1/dist and duller the farther it is, while its echo fades more slowly (1/√dist): far
 * things are heard more and more by what they wake around them.
 */
class Emit {
  private j: number;
  private dl = 0; private dr = 0; private sl = 0; private sr = 0;
  private lp = new Smooth();
  private a: number;
  constructor(private o: Out, at: number, p: number, private dist: number, private send = 0.5) {
    this.j = ((Math.round(at * RATE) % o.n) + o.n) % o.n;
    this.a = coef(13000 / dist);
    this.pan(p);
  }
  pan(p: number) {
    const [l, r] = pan(p);
    this.dl = l / this.dist; this.dr = r / this.dist;
    const s = this.send / Math.sqrt(this.dist);
    this.sl = l * s; this.sr = r * s;
  }
  put(x: number) {
    const y = this.lp.step(x, this.a);
    const { o, j } = this;
    o.L[j] += y * this.dl; o.R[j] += y * this.dr;
    o.SL[j] += y * this.sl; o.SR[j] += y * this.sr;
    if (++this.j >= o.n) this.j = 0;
  }
  /** Silence for k samples (letting what rings ring out). */
  rest(k: number) {
    for (let i = 0; i < k; i++) this.put(0);
  }
}

/**
 * Times for events about `gap` apart, never on a grid, spread round the whole loop: the gaps are scaled to add up to
 * it exactly, so the one across the seam is as natural as the rest.
 */
function spread(rnd: Rnd, seconds: number, gap: number, jitter = 0.35): number[] {
  const gaps: number[] = [];
  let sum = 0;
  while (sum < seconds) {
    const g = gap * (1 + jitter * (rnd() * 2 - 1));
    gaps.push(g);
    sum += g;
  }
  if (gaps.length > 1 && sum - seconds > gaps[gaps.length - 1] / 2) sum -= gaps.pop()!;
  const k = seconds / sum;
  const out: number[] = [];
  let t = rnd() * seconds;
  for (const g of gaps) {
    out.push(t % seconds);
    t += g * k;
  }
  return out;
}

/** A noise bed, different in each ear, with a slow swell. */
function bed(rnd: Rnd, opts: { kind: "pink" | "brown"; lp?: number; hp?: number; gain: number; wobble?: number; depth?: number }): Bed {
  const src = [0, 1].map(() => (opts.kind === "pink" ? new Pink(rnd) : new Brown(rnd)));
  const lp = opts.lp ? [new Biquad("lp", opts.lp), new Biquad("lp", opts.lp)] : null;
  const hp = opts.hp ? [new Biquad("hp", opts.hp), new Biquad("hp", opts.hp)] : null;
  const wob = opts.wobble ? new Wobble(rnd, opts.wobble) : null;
  const depth = opts.depth ?? 0.3;
  return (L, R, from, to) => {
    for (let i = from; i < to; i++) {
      const g = opts.gain * (wob ? 1 - depth + depth * 2 * wob.step() : 1);
      for (let c = 0; c < 2; c++) {
        let x = src[c].step();
        if (hp) x = hp[c].step(x);
        if (lp) x = lp[c].step(x);
        (c ? R : L)[i] += x * g;
      }
    }
  };
}

// ——— Rain and storm ———

/** Drops all around: tiny taps of different colours on leaves, roofs and the ground, now and then one in a puddle. */
function patter(rnd: Rnd, seconds: number, rate: number): Event[] {
  const STEP = 3;
  const parts: Event[] = [];
  for (let from = 0; from < seconds; from += STEP) {
    const span = Math.min(STEP, seconds - from);
    parts.push((o) => {
      const count = Math.round(rate * span);
      for (let k = 0; k < count; k++) {
        const e = new Emit(o, from + rnd() * span, noise(rnd), 1.3 + 4 * rnd() ** 0.8, 0.3);
        const amp = 0.05 + 0.25 * rnd() ** 4;
        if (rnd() < 0.05) {
          // A drop into water: the bubble it traps rings briefly, rising.
          const f0 = logBetween(rnd, 1100, 3000);
          const tau = between(rnd, 0.003, 0.008) * RATE;
          const len = Math.round(tau * 5);
          let ph = 0;
          for (let s = 0; s < len; s++) {
            ph += (TAU * f0 * (1 + (0.3 * s) / len)) / RATE;
            e.put(Math.sin(ph) * Math.exp(-s / tau) * Math.min(1, s / 20) * amp * 1.1);
          }
        } else {
          const tau = between(rnd, 0.00025, 0.0012) * RATE;
          const f = logBetween(rnd, 900, 6500);
          const bp = new Biquad("bp", f, between(rnd, 0.6, 1.3));
          const len = Math.ceil(tau * 6 + (3 * RATE) / f);
          const k = Math.exp(-1 / tau);
          let env = amp * 6;
          for (let s = 0; s < len; s++, env *= k) e.put(bp.step(noise(rnd) * env));
        }
      }
    });
  }
  return parts;
}

/** Bigger drops close by, on the sill: a dull «tup» each, never two alike. */
function sill(rnd: Rnd, seconds: number, rate: number): Event {
  return (o) => {
    const count = Math.round(rate * seconds);
    for (let k = 0; k < count; k++) {
      const e = new Emit(o, rnd() * seconds, between(rnd, -0.5, 0.5), 1, 0.35);
      const tau = between(rnd, 0.0015, 0.004) * RATE;
      const lp = new Biquad("lp", between(rnd, 1600, 3000));
      const body = new Biquad("bp", between(rnd, 550, 1100), between(rnd, 1.5, 3));
      const amp = between(rnd, 0.15, 0.4);
      const len = Math.round(0.03 * RATE);
      for (let s = 0; s < len; s++) {
        const x = noise(rnd) * Math.exp(-s / tau);
        e.put((lp.step(x) * 0.8 + body.step(x) * 1.6) * amp);
      }
    }
  };
}

/** Water dripping from an eave into a puddle, unhurried and uneven. */
function drip(rnd: Rnd, seconds: number, gap: number, p: number): Event {
  const times = spread(rnd, seconds, gap, 0.45);
  const f = between(rnd, 1300, 1700);
  return (o) => {
    for (const t of times) {
      const e = new Emit(o, t, p, 2.2, 0.45);
      const amp = between(rnd, 0.2, 0.32);
      const splash = new Biquad("bp", between(rnd, 2000, 3200), 0.9);
      const f0 = f * between(rnd, 0.92, 1.08);
      const tau = between(rnd, 0.007, 0.012) * RATE;
      const len = Math.round(tau * 5);
      let ph = 0;
      for (let s = 0; s < len; s++) {
        ph += (TAU * f0 * (1 + (0.35 * s) / len)) / RATE;
        const plink = Math.sin(ph) * Math.exp(-s / tau) * Math.min(1, s / 24);
        e.put((plink * 0.6 + splash.step(noise(rnd) * Math.exp(-s / (0.0008 * RATE))) * 1.5) * amp);
      }
    }
  };
}

/** Thunder: for a near strike a crack, then rolls of rumble one after another, fading away. */
function thunder(rnd: Rnd, at: number, near: boolean, p: number): Event {
  const rolls: { at: number; rise: number; fall: number; a: number }[] = [];
  let t = near ? 0.05 : 0.3;
  const count = 4 + Math.floor(rnd() * 4);
  for (let k = 0; k < count; k++) {
    rolls.push({ at: t, rise: between(rnd, near ? 0.12 : 0.35, near ? 0.45 : 0.9), fall: between(rnd, 0.7, 2.1), a: 0.82 ** k * between(rnd, 0.6, 1) });
    t += between(rnd, 0.3, 1.4);
  }
  const amp = near ? 1 : 0.6;
  const seconds = t + 6;
  return (o) => {
    const len = Math.round(seconds * RATE);
    const envs = new Float32Array(len);
    for (const r of rolls) {
      const from = Math.round(r.at * RATE);
      const kr = Math.exp(-1 / (r.rise * RATE));
      const kf = Math.exp(-1 / (r.fall * RATE));
      let rise = 1, fall = r.a;
      for (let s = from; s < len; s++, rise *= kr, fall *= kf) envs[s] += (1 - rise) * fall;
    }
    for (const side of [-1, 1]) {
      const e = new Emit(o, at, p + 0.35 * side, near ? 1.4 : 2.8, 0.7);
      const brown = new Brown(rnd);
      const sub = new Brown(rnd);
      const lp = new Biquad("lp", 300);
      const lpSub = new Biquad("lp", 70);
      const crack = new Biquad("bp", 2200, 0.7);
      for (let s = 0; s < len; s++) {
        const t = s / RATE;
        const env = envs[s];
        if (s % 64 === 0) lp.set("lp", 110 + (near ? 800 : 380) * Math.min(1, env));
        let x = lp.step(brown.step()) * env * 1.7 + lpSub.step(sub.step()) * env * 1.4;
        if (near && t < 0.35) x += crack.step(noise(rnd)) * Math.exp(-t / 0.07) * (0.7 + 0.3 * Math.sin(t * 90)) * 0.8;
        e.put(x * amp);
      }
    }
  };
}

// ——— Fireplace ———

/** Crackles: clusters of sharp little clicks from the wood, busier when the fire flares. */
function crackles(rnd: Rnd, seconds: number, rate: number): Event[] {
  const ph = [rnd() * TAU, rnd() * TAU];
  const flare = (t: number) => 0.55 + 0.3 * Math.sin((TAU * 3 * t) / seconds + ph[0]) + 0.15 * Math.sin((TAU * 7 * t) / seconds + ph[1]);
  const click = (o: Out, t: number, amp: number) => {
    const e = new Emit(o, t, between(rnd, -0.7, 0.7), between(rnd, 1, 1.8), 0.4);
    const tau = between(rnd, 0.00008, 0.0004) * RATE;
    const hp = new Biquad("hp", 1000);
    const lp = new Biquad("lp", logBetween(rnd, 2500, 9000));
    const wood = rnd() < 0.15 ? new Biquad("bp", between(rnd, 1800, 4200), 5) : null;
    const len = Math.ceil(tau * 8 + 0.004 * RATE);
    for (let s = 0; s < len; s++) {
      const x = noise(rnd) * Math.exp(-s / tau);
      e.put((lp.step(hp.step(x)) + (wood ? wood.step(x) * 1.2 : 0)) * amp);
    }
  };
  const parts: Event[] = [];
  const STEP = 4;
  for (let from = 0; from < seconds; from += STEP) {
    const span = Math.min(STEP, seconds - from);
    parts.push((o) => {
      const count = Math.round(rate * span);
      for (let k = 0; k < count; k++) {
        const t = from + rnd() * span;
        if (rnd() > flare(t)) continue;
        const m = 1 + Math.floor(7 * rnd() ** 2);
        let u = t;
        for (let c = 0; c < m; c++) {
          click(o, u, 0.15 + rnd() ** 3);
          u += -Math.log(1 - rnd() * 0.999) * 0.025;
        }
      }
    });
  }
  return parts;
}

/** A knot or a pocket of sap pops: a dull thud with a crack, then a few sparks. */
function pops(rnd: Rnd, seconds: number, rate: number): Event {
  return (o) => {
    const count = Math.max(1, Math.round(rate * seconds));
    for (const t of spread(rnd, seconds, seconds / count, 0.6)) {
      const e = new Emit(o, t, between(rnd, -0.5, 0.5), 1.2, 0.45);
      const f = between(rnd, 160, 360);
      const lp = new Biquad("lp", between(rnd, 1200, 2200));
      const amp = between(rnd, 0.2, 0.38);
      const len = Math.round(0.08 * RATE);
      let ph = 0;
      for (let s = 0; s < len; s++) {
        ph += (TAU * f * (1 - (0.2 * s) / len)) / RATE;
        const body = Math.sin(ph) * Math.exp(-s / (0.012 * RATE)) * Math.min(1, s / 12);
        const snap = lp.step(noise(rnd) * Math.exp(-s / (0.0015 * RATE)));
        e.put((body * 0.6 + snap * 1.4) * amp);
      }
      // Sparks after it.
      const sparks = 2 + Math.floor(rnd() * 4);
      for (let k = 0; k < sparks; k++) {
        const s = new Emit(o, t + between(rnd, 0.02, 0.2), between(rnd, -0.6, 0.6), 1.4, 0.4);
        const hp = new Biquad("hp", 2200);
        const tau = between(rnd, 0.0001, 0.0003) * RATE;
        const a = between(rnd, 0.05, 0.2);
        for (let i = 0; i < 80; i++) s.put(hp.step(noise(rnd) * Math.exp(-i / tau)) * a);
      }
    }
  };
}

/** Sap hissing out of a log for a second or three. */
function hiss(rnd: Rnd, seconds: number, rate: number): Event {
  return (o) => {
    const count = Math.max(1, Math.round(rate * seconds));
    for (const t of spread(rnd, seconds, seconds / count, 0.5)) {
      const e = new Emit(o, t, between(rnd, -0.4, 0.4), 1.3, 0.4);
      const bp = new Biquad("bp", between(rnd, 3200, 5500), 2.5);
      const flutter = new Wobble(rnd, 0.08);
      const len = Math.round(between(rnd, 1.2, 3.2) * RATE);
      const amp = between(rnd, 0.025, 0.045);
      for (let s = 0; s < len; s++) {
        const env = Math.sin((Math.PI * s) / len) ** 2 * (0.4 + 0.6 * flutter.step());
        e.put(bp.step(noise(rnd)) * env * amp * 3);
      }
    }
  };
}

// ——— Sea ———

/** One wave: it swells, breaks (bright), rushes up as foam full of bubbles, and draws back over the sand. */
function wave(rnd: Rnd, at: number, len: number, size: number, p0: number, p1: number, dist: number): Event {
  return (o) => {
    const N = Math.round(len * RATE);
    const B = between(rnd, 0.33, 0.42);
    const sides = [-1, 1].map((side) => ({
      side,
      e: new Emit(o, at, p0 + 0.3 * side, dist, 0.4),
      src: new Pink(rnd),
      lp: new Smooth(),
      hp: new Biquad("hp", 90),
      foam: new Biquad("hp", 1800),
      foamLp: new Biquad("lp", 7000),
      wash: new Biquad("bp", 2600, 0.8),
      bubble: 0,
    }));
    let crest = 0, foam = 0, back = 0, fade = 0, cut = 0;
    for (let s = 0; s < N; s++) {
      if (s % 16 === 0) {
        // These move slowly: worked out every 16 samples.
        const d = s / N;
        if (s % 256 === 0) for (const c of sides) c.e.pan(p0 + (p1 - p0) * d + 0.3 * c.side);
        // The crest: rises with the swell, breaks at B, then dies down.
        crest = d < B ? Math.sin((Math.PI / 2) * (d / B)) ** 2 : Math.exp(-(d - B) * 4.2);
        foam = d < B - 0.03 ? 0 : Math.min(1, (d - B + 0.03) / 0.06) * Math.exp(-(d - B) * 3.4);
        back = d < 0.62 ? 0 : Math.sin((Math.PI * (d - 0.62)) / 0.38) * 0.45;
        fade = Math.min(1, (N - s) / (1.5 * RATE)) ** 2;
        cut = coef(180 + 3400 * crest ** 1.4);
      }
      for (const c of sides) {
        const x = c.src.step();
        let y = c.hp.step(c.lp.step(x, cut)) * crest * 0.95;
        y += c.foamLp.step(c.foam.step(x)) * foam * 0.13;
        y += c.wash.step(x) * back * 0.05;
        // Bubbles bursting in the foam: tiny clicks, thick at first, then sparse.
        if (rnd() < (foam * 1400 + back * 300) / RATE) c.bubble = between(rnd, 0.05, 0.25);
        y += noise(rnd) * c.bubble;
        c.bubble *= 0.55;
        c.e.put(y * size * fade);
      }
    }
  };
}

// ——— Birds ———

interface Note { t: number; dur: number; f: (d: number) => number; amp: number; vib?: [number, number]; h2?: number }

const glide = (a: number, b: number) => (d: number) => a * (b / a) ** d;
const arch = (a: number, top: number, b: number) => (d: number) => (1 - d) * (1 - d) * a + 2 * d * (1 - d) * top + d * d * b;

/** Sings notes into the loop from `at`: whistles with curved pitch, soft edges and a touch of overtone. */
function sing(o: Out, at: number, notes: Note[], p: number, dist: number) {
  for (const n of notes) {
    const e = new Emit(o, at + n.t, p, dist, 0.55);
    const len = Math.round(n.dur * RATE);
    const a = Math.min(0.012, n.dur * 0.25) * RATE;
    const r = Math.min(0.035, n.dur * 0.4) * RATE;
    const h2 = n.h2 ?? 0.1;
    let ph = 0;
    for (let s = 0; s < len; s++) {
      let f = n.f(s / len);
      if (n.vib) f *= 1 + n.vib[1] * Math.sin((TAU * n.vib[0] * s) / RATE);
      ph += (TAU * f) / RATE;
      e.put((Math.sin(ph) + h2 * Math.sin(2 * ph)) * edges(s, len, a, r) * n.amp);
    }
  }
}

type Song = (rnd: Rnd) => Note[];

/** «Ti-cha, ti-cha, ti-cha»: a high note, a lower one, three to six times. */
function tit(rnd: Rnd): Song {
  const hi = between(rnd, 5000, 6000);
  const lo = hi * between(rnd, 0.62, 0.72);
  const beat = between(rnd, 0.26, 0.32);
  return (r) => {
    const notes: Note[] = [];
    const reps = 3 + Math.floor(r() * 4);
    const k = between(r, 0.98, 1.02);
    for (let i = 0; i < reps; i++) {
      const t = i * beat * between(r, 0.97, 1.03);
      const a = 1 - i * 0.06;
      notes.push({ t, dur: 0.07, f: glide(hi * k * 1.03, hi * k * 0.9), amp: a });
      notes.push({ t: t + beat * 0.4, dur: 0.09, f: glide(lo * k, lo * k * 0.97), amp: a * 0.85 });
    }
    return notes;
  };
}

/** A run of quick notes falling and speeding up, ending in a flourish. */
function finch(rnd: Rnd): Song {
  const top = between(rnd, 4800, 5400);
  return (r) => {
    const notes: Note[] = [];
    const m = 7 + Math.floor(r() * 5);
    let t = 0;
    for (let i = 0; i < m; i++) {
      const f = top * (1 - (0.3 * i) / m) * between(r, 0.98, 1.02);
      notes.push({ t, dur: 0.045, f: glide(f * 1.08, f * 0.86), amp: 0.75 + (0.25 * i) / m });
      t += 0.105 - (0.04 * i) / m;
    }
    notes.push({ t: t + 0.03, dur: between(r, 0.24, 0.32), f: arch(3000, 5200, 2700), amp: 1, vib: [32, 0.02] });
    return notes;
  };
}

/** A fluted, unhurried phrase of four to seven notes, then a little twitter. */
function blackbird(rnd: Rnd): Song {
  const base = between(rnd, 1600, 2100);
  return (r) => {
    const notes: Note[] = [];
    const m = 4 + Math.floor(r() * 4);
    let t = 0;
    for (let i = 0; i < m; i++) {
      const dur = between(r, 0.12, 0.3);
      const f = base * between(r, 0.85, 1.35);
      const shape = Math.floor(r() * 4);
      const contour = shape === 0 ? glide(f, f * 1.25) : shape === 1 ? glide(f * 1.25, f) : shape === 2 ? arch(f, f * 1.3, f * 0.95) : glide(f, f * 1.02);
      notes.push({ t, dur, f: contour, amp: between(r, 0.7, 1), vib: shape === 3 ? [between(r, 6, 9), 0.025] : undefined, h2: 0.15 });
      t += dur + between(r, 0.04, 0.1);
    }
    const tw = 2 + Math.floor(r() * 4);
    for (let i = 0; i < tw; i++) {
      const f = between(r, 5000, 7000);
      notes.push({ t: t + i * 0.06, dur: between(r, 0.03, 0.05), f: glide(f, f * 0.8), amp: 0.3 });
    }
    return notes;
  };
}

/** «Ku-ku»: far away, a few times. */
const cuckoo: Song = (r) => {
  const notes: Note[] = [];
  const calls = 4 + Math.floor(r() * 4);
  for (let i = 0; i < calls; i++) {
    const t = i * between(r, 1.05, 1.2);
    notes.push({ t, dur: 0.2, f: glide(712, 690), amp: 1, h2: 0.12 });
    notes.push({ t: t + 0.3, dur: 0.32, f: glide(566, 544), amp: 0.9, h2: 0.12 });
  }
  return notes;
};

/** One bird on its branch: sings its song every `gap` seconds or so, a little differently each time. */
function bird(rnd: Rnd, seconds: number, song: Song, gap: number, p: number, dist: number): Event {
  const times = spread(rnd, seconds, gap, 0.45);
  return (o) => {
    for (const t of times) {
      const notes = song(rnd);
      const level = BIRD * between(rnd, 0.8, 1.1);
      for (const n of notes) n.amp *= level;
      sing(o, t, notes, p + between(rnd, -0.08, 0.08), dist * between(rnd, 0.9, 1.1));
    }
  };
}
const BIRD = 0.16;

// ——— Night ———

/**
 * A field cricket: chirps of three to five pulses, each a pure note that drops a little in pitch, on its own unsteady
 * beat; now and then it falls silent for a few seconds.
 */
function cricket(rnd: Rnd, seconds: number, o: { f: number; dist: number; p: number; period: number; pulses: number; amp: number; rests: number }): Event {
  const chirps = spread(rnd, seconds, o.period, 0.09);
  const rests: [number, number][] = [];
  for (let k = 0; k < o.rests; k++) {
    const a = rnd() * seconds;
    rests.push([a, a + between(rnd, 1.5, 5)]);
  }
  const resting = (t: number) => rests.some(([a, b]) => (t >= a && t < b) || (t + seconds >= a && t + seconds < b));
  const dur = between(rnd, 0.015, 0.021);
  const gap = dur * between(rnd, 1.8, 2.2);
  return (out) => {
    let mood = rnd();
    for (const t of chirps) {
      if (resting(t)) continue;
      mood = Math.max(0, Math.min(1, mood + (rnd() - 0.5) * 0.3));
      const pulses = o.pulses + (rnd() < 0.2 ? (rnd() < 0.5 ? -1 : 1) : 0);
      const level = o.amp * (0.6 + 0.4 * mood) * between(rnd, 0.9, 1.1);
      const e = new Emit(out, t, o.p + between(rnd, -0.04, 0.04), o.dist, 0.3);
      let ph = rnd() * TAU;
      for (let k = 0; k < pulses; k++) {
        const len = Math.round(dur * between(rnd, 0.92, 1.08) * RATE);
        const shape = k === 0 ? 0.6 : k === pulses - 1 ? 0.8 : 1;
        const f = o.f * between(rnd, 0.996, 1.004);
        const a = level * shape;
        for (let s = 0; s < len; s++) {
          ph += (TAU * f * (1.012 - (0.024 * s) / len)) / RATE;
          const env = edges(s, len, 0.0025 * RATE, 0.005 * RATE) * (1 - (0.15 * s) / len);
          e.put((Math.sin(ph) + 0.05 * Math.sin(2 * ph)) * env * a);
        }
        if (k < pulses - 1) e.rest(Math.max(0, Math.round(gap * RATE) - len));
      }
      e.rest(Math.round(0.02 * RATE));
    }
  };
}

/** A tree cricket: a soft, steady «trrrrr» in long phrases, far off. */
function treeCricket(rnd: Rnd, seconds: number, o: { f: number; dist: number; p: number; amp: number }): Event {
  const phrases: [number, number][] = [];
  const start = rnd() * seconds;
  let t = start;
  for (;;) {
    const len = between(rnd, 2, 6);
    if (t + len > start + seconds - 0.6) break;
    phrases.push([t, len]);
    t += len + between(rnd, 0.6, 2.4);
  }
  const rate = between(rnd, 38, 50);
  return (out) => {
    for (const [at, len] of phrases) {
      const e = new Emit(out, at, o.p, o.dist);
      const N = Math.round(len * RATE);
      let ph = rnd() * TAU;
      let pulse = 0;
      for (let s = 0; s < N; s++) {
        ph += (TAU * o.f * (1 + 0.003 * Math.sin((TAU * 0.3 * s) / RATE))) / RATE;
        pulse = (pulse + rate / RATE) % 1;
        const p = pulse < 0.7 ? Math.sin((Math.PI * pulse) / 0.7) ** 2 : 0;
        e.put(Math.sin(ph) * p * edges(s, N, 0.3 * RATE, 0.5 * RATE) * o.amp);
      }
    }
  };
}

// ——— Train ———

/** Wheels over rail joints: «та-так… та-так», never quite the same, with a set of points now and then. */
function rails(rnd: Rnd, seconds: number): Event {
  const joints = Math.max(1, Math.round(seconds / 1.15));
  const slot = seconds / joints;
  const sway = rnd() * TAU;
  const pattern = [[0, 1], [0.115, 0.85], [0.6, 0.5], [0.715, 0.58]] as const;
  const hit = (o: Out, t: number, a: number, metal: number) => {
    const e = new Emit(o, t, between(rnd, -0.15, 0.15), 1.2, 0.4);
    const f = between(rnd, 55, 75);
    const thud = new Biquad("lp", 350);
    const m1 = new Biquad("bp", between(rnd, 700, 1300), 3);
    const m2 = new Biquad("bp", between(rnd, 1800, 3000), 5);
    const mix = between(rnd, 0.3, 0.7);
    const len = Math.round(0.11 * RATE);
    let ph = 0;
    for (let s = 0; s < len; s++) {
      ph += (TAU * f) / RATE;
      const x = noise(rnd);
      const body = Math.sin(ph) * Math.exp(-s / (0.03 * RATE)) * Math.min(1, s / 30) + thud.step(x * Math.exp(-s / (0.012 * RATE))) * 1.4;
      const ring = (m1.step(x) * mix + m2.step(x) * (1 - mix)) * Math.exp(-s / (0.004 * RATE)) * 3 * metal;
      e.put((body + ring) * a);
    }
  };
  return (o) => {
    for (let j = 0; j < joints; j++) {
      const t0 = j * slot + 0.02 * Math.sin((TAU * 2 * j) / joints + sway);
      for (const [dt, a] of pattern) hit(o, t0 + dt * (slot / 1.15) + between(rnd, -0.004, 0.004), 0.6 * a * between(rnd, 0.8, 1.15), between(rnd, 0.7, 1.1));
    }
    // Points: a few quick, uneven, brighter knocks.
    const at = rnd() * seconds;
    let t = at;
    for (let k = 0; k < 5; k++) {
      hit(o, t, between(rnd, 0.3, 0.5), 1.5);
      t += between(rnd, 0.08, 0.2);
    }
  };
}

/** Something loose in the compartment — a spoon in a glass — rattling softly now and then. */
function rattle(rnd: Rnd, seconds: number, rate: number): Event {
  return (o) => {
    const count = Math.max(1, Math.round(rate * seconds));
    for (const t of spread(rnd, seconds, seconds / count, 0.6)) {
      const ticks = 3 + Math.floor(rnd() * 6);
      const f = between(rnd, 2500, 4500);
      let u = t;
      for (let k = 0; k < ticks; k++) {
        const e = new Emit(o, u, 0.35, 1.5, 0.4);
        const bp = new Biquad("bp", f * between(rnd, 0.97, 1.03), 6);
        const a = between(rnd, 0.06, 0.16);
        for (let s = 0; s < 0.012 * RATE; s++) e.put(bp.step(noise(rnd) * Math.exp(-s / (0.0004 * RATE))) * a * 3);
        u += between(rnd, 0.012, 0.03);
      }
    }
  };
}

/** The crickets against the night's air: kept low, a chorus behind the reading rather than in the ear. */
const CRICKETS = 0.55;

// ——— The places ———

interface Place {
  beds: Bed[];
  events: Event[];
  /** The space around: reverb time (s), its size, how fast highs die in it (Hz), how loud it is. */
  space: { rt: number; size: number; damp: number; wet: number };
  /** Where the top rolls off (Hz). */
  soft: number;
  /** Loudness against the others (1 = the common level). */
  loud?: number;
}

function place(id: AmbientId, rnd: Rnd, seconds: number): Place {
  switch (id) {
    case "rain":
    case "storm": {
      const heavy = id === "storm";
      const p: Place = {
        beds: [
          // The hush of rain all around, with body rather than hiss.
          bed(rnd, { kind: "pink", hp: 400, lp: 5500, gain: heavy ? 0.22 : 0.13, wobble: 3.5, depth: 0.15 }),
          bed(rnd, { kind: "brown", lp: 350, gain: heavy ? 0.18 : 0.1, wobble: 6, depth: 0.25 }),
        ],
        events: [...patter(rnd, seconds, heavy ? 650 : 420), sill(rnd, seconds, heavy ? 2.4 : 1.6)],
        space: { rt: heavy ? 1.6 : 0.9, size: 1, damp: 3500, wet: 0.5 },
        soft: 7000,
      };
      if (heavy) {
        p.beds.push(bed(rnd, { kind: "pink", hp: 80, lp: 700, gain: 0.14, wobble: 4, depth: 0.8 }));
        p.events.push(thunder(rnd, 7, false, -0.3), thunder(rnd, 25, true, 0.35));
        p.space.size = 1.5;
      } else {
        p.events.push(drip(rnd, seconds, 2.4, 0.65));
      }
      return p;
    }
    case "fire":
      return {
        beds: [
          bed(rnd, { kind: "brown", lp: 220, gain: 0.15, wobble: 1.2, depth: 0.35 }),
          bed(rnd, { kind: "pink", hp: 150, lp: 900, gain: 0.05, wobble: 0.7, depth: 0.6 }),
          bed(rnd, { kind: "pink", hp: 3000, lp: 8000, gain: 0.01, wobble: 2, depth: 0.6 }),
        ],
        events: [...crackles(rnd, seconds, 6), pops(rnd, seconds, 0.25), hiss(rnd, seconds, 0.06)],
        space: { rt: 0.55, size: 0.6, damp: 3000, wet: 0.45 },
        soft: 8500,
      };
    case "sea": {
      const events: Event[] = [];
      for (const t of spread(rnd, seconds, 7.2, 0.4)) {
        const p0 = between(rnd, -0.6, 0.6);
        events.push(wave(rnd, t, between(rnd, 10, 14), between(rnd, 0.6, 1.1), p0, p0 + between(rnd, -0.5, 0.5), between(rnd, 1.4, 2.4)));
      }
      return {
        beds: [
          // The surf further along the shore never quite stops.
          bed(rnd, { kind: "brown", lp: 260, gain: 0.1, wobble: 6, depth: 0.3 }),
          bed(rnd, { kind: "pink", hp: 120, lp: 700, gain: 0.05, wobble: 5, depth: 0.5 }),
          bed(rnd, { kind: "pink", hp: 900, lp: 5000, gain: 0.025, wobble: 5, depth: 0.5 }),
        ],
        events,
        space: { rt: 1.6, size: 1.4, damp: 4000, wet: 0.45 },
        soft: 7500,
      };
    }
    case "forest":
      return {
        beds: [
          // Wind in the leaves, coming and going, and a low breath of air under it.
          bed(rnd, { kind: "pink", hp: 500, lp: 4000, gain: 0.09, wobble: 7, depth: 0.7 }),
          bed(rnd, { kind: "brown", lp: 180, gain: 0.06, wobble: 9, depth: 0.5 }),
        ],
        events: [
          bird(rnd, seconds, tit(rnd), 8, -0.55, 2.2),
          bird(rnd, seconds, finch(rnd), 11, 0.45, 1.8),
          bird(rnd, seconds, blackbird(rnd), 7, 0.1, 2.8),
          bird(rnd, seconds, tit(rnd), 13, 0.75, 4.5),
          bird(rnd, seconds, cuckoo, seconds, -0.25, 7),
        ],
        space: { rt: 1.1, size: 1.5, damp: 4500, wet: 0.45 },
        soft: 9000,
      };
    case "night": {
      const events: Event[] = [];
      // Two crickets close by, a few nearer the trees, and many far away: together the chorus of a summer night.
      const near = [[4550, 1.3, -0.55, 0.5, 4], [4850, 1.7, 0.5, 0.62, 3]] as const;
      for (const [f, dist, p, period, pulses] of near) events.push(cricket(rnd, seconds, { f, dist, p, period, pulses, amp: 0.06 * CRICKETS, rests: 1 }));
      for (let k = 0; k < 4; k++) {
        events.push(cricket(rnd, seconds, { f: between(rnd, 4300, 5100), dist: between(rnd, 2.2, 3.2), p: between(rnd, -0.9, 0.9), period: between(rnd, 0.4, 0.75), pulses: 3 + Math.floor(rnd() * 3), amp: 0.05 * CRICKETS, rests: 1 + Math.floor(rnd() * 2) }));
      }
      for (let k = 0; k < 6; k++) {
        events.push(cricket(rnd, seconds, { f: between(rnd, 4200, 5200), dist: between(rnd, 4, 6.5), p: between(rnd, -1, 1), period: between(rnd, 0.35, 0.8), pulses: 3 + Math.floor(rnd() * 3), amp: 0.04 * CRICKETS, rests: Math.floor(rnd() * 2) }));
      }
      events.push(treeCricket(rnd, seconds, { f: 2750, dist: 3, p: -0.3, amp: 0.025 * CRICKETS }), treeCricket(rnd, seconds, { f: 2950, dist: 4, p: 0.6, amp: 0.025 * CRICKETS }));
      return {
        beds: [
          // Still night air, and a breeze in the leaves that comes and goes.
          bed(rnd, { kind: "brown", lp: 260, gain: 0.025, wobble: 7, depth: 0.3 }),
          bed(rnd, { kind: "pink", hp: 700, lp: 3000, gain: 0.03, wobble: 6, depth: 0.75 }),
        ],
        events,
        space: { rt: 1.1, size: 1.4, damp: 3500, wet: 0.5 },
        soft: 6000,
        // A night is quiet: a touch below the rest.
        loud: 0.85,
      };
    }
    case "train":
      return {
        beds: [
          bed(rnd, { kind: "brown", lp: 120, gain: 0.45, wobble: 2.5, depth: 0.15 }),
          bed(rnd, { kind: "pink", hp: 180, lp: 700, gain: 0.08, wobble: 3, depth: 0.35 }),
          bed(rnd, { kind: "pink", hp: 1500, lp: 4000, gain: 0.012, wobble: 5, depth: 0.4 }),
        ],
        events: [rails(rnd, seconds), rattle(rnd, seconds, 0.3)],
        space: { rt: 0.45, size: 0.5, damp: 2500, wet: 0.4 },
        soft: 4500,
      };
  }
}

// ——— The space around ———

/** A Schroeder all-pass: smears a sound in time without colouring it. */
class Allpass {
  private buf: Float32Array;
  private i = 0;
  constructor(len: number, private g: number) {
    this.buf = new Float32Array(len);
  }
  step(x: number): number {
    const d = this.buf[this.i];
    const w = x + this.g * d;
    this.buf[this.i] = w;
    if (++this.i >= this.buf.length) this.i = 0;
    return d - this.g * w;
  }
}

/** A small reverb: eight delay lines feeding each other (a feedback delay network), highs dying faster than lows. */
class Space {
  private lines: Float32Array[];
  private at = new Int32Array(8);
  private g: Float64Array;
  private lp = new Float64Array(8);
  private x = new Float64Array(8);
  private a: number;
  private ap = [new Allpass(142, 0.6), new Allpass(379, 0.55), new Allpass(167, 0.6), new Allpass(401, 0.55)];
  wl = 0;
  wr = 0;
  constructor(rt: number, size: number, damp: number) {
    const base = [601, 691, 773, 859, 947, 1031, 1123, 1217];
    this.lines = base.map((b) => new Float32Array(Math.round(b * size)));
    this.g = Float64Array.from(this.lines, (l) => 10 ** ((-3 * l.length) / (rt * RATE)));
    this.a = coef(damp);
  }
  step(inL: number, inR: number) {
    const l = this.ap[1].step(this.ap[0].step(inL));
    const r = this.ap[3].step(this.ap[2].step(inR));
    const { x, lp, lines, at } = this;
    let sum = 0;
    for (let k = 0; k < 8; k++) {
      const v = lines[k][at[k]];
      lp[k] += this.a * (v - lp[k]);
      x[k] = lp[k] * this.g[k];
      sum += x[k];
    }
    sum *= 0.25;
    this.wl = x[0] - x[2] + x[4] - x[6];
    this.wr = x[1] - x[3] + x[5] - x[7];
    for (let k = 0; k < 8; k++) {
      const line = lines[k];
      line[at[k]] = x[k] - sum + (k & 1 ? r : l);
      if (++at[k] >= line.length) at[k] = 0;
    }
  }
}

/** Render a sound's loop: stereo samples at RATE, levelled to a common loudness. */
export async function renderAmbient(id: AmbientId, { pause = true }: { pause?: boolean } = {}): Promise<[Float32Array, Float32Array]> {
  const seconds = AMBIENT_SECONDS[id];
  const n = seconds * RATE;
  const x = XFADE * RATE;
  // On the page's own thread, let the screen breathe between steps (a worker needn't).
  const breathe = async () => {
    if (pause) await new Promise((r) => setTimeout(r, 0));
  };
  const rnd = random(id.length * 7919 + id.charCodeAt(0));
  const p = place(id, rnd, seconds);

  // Beds, in order; then the tail fades into the head, so the loop's end runs on into its start.
  const L = new Float32Array(n + x);
  const R = new Float32Array(n + x);
  const SLICE = RATE / 2;
  for (let from = 0; from < n + x; from += SLICE) {
    const to = Math.min(n + x, from + SLICE);
    for (const b of p.beds) b(L, R, from, to);
    await breathe();
  }
  for (let i = 0; i < x; i++) {
    const a = Math.sin((i / x) * (Math.PI / 2));
    const b = Math.cos((i / x) * (Math.PI / 2));
    L[i] = L[i] * a + L[n + i] * b;
    R[i] = R[i] * a + R[n + i] * b;
  }

  // Events, each where it falls on the loop.
  const o: Out = { L: L.subarray(0, n), R: R.subarray(0, n), SL: new Float32Array(n), SR: new Float32Array(n), n };
  for (const e of p.events) {
    e(o);
    await breathe();
  }

  // The space around them. It goes round the loop once quietly first, so its start already holds the echoes of
  // the loop's end.
  const space = new Space(p.space.rt, p.space.size, p.space.damp);
  const warm = Math.min(n, Math.ceil(p.space.rt * 1.6 * RATE));
  for (let i = n - warm; i < n; i++) space.step(o.SL[i], o.SR[i]);
  const wet = p.space.wet;
  for (let from = 0; from < n; from += SLICE) {
    const to = Math.min(n, from + SLICE);
    for (let i = from; i < to; i++) {
      space.step(o.SL[i], o.SR[i]);
      o.L[i] += space.wl * wet;
      o.R[i] += space.wr * wet;
    }
    await breathe();
  }

  // A soft top and no rumble below hearing, also round the loop.
  for (const ch of [o.L, o.R]) {
    const lp = new Biquad("lp", p.soft, 0.6);
    const hp = new Biquad("hp", 35);
    const w = Math.round(0.25 * RATE);
    for (let i = n - w; i < n; i++) lp.step(hp.step(ch[i]));
    for (let i = 0; i < n; i++) ch[i] = lp.step(hp.step(ch[i]));
  }

  // The same loudness for every sound; the few peaks above it are rounded off rather than clipped.
  let sum = 0, peak = 0;
  for (let i = 0; i < n; i++) {
    sum += o.L[i] * o.L[i] + o.R[i] * o.R[i];
    peak = Math.max(peak, Math.abs(o.L[i]), Math.abs(o.R[i]));
  }
  const rms = Math.sqrt(sum / (2 * n)) || 1;
  const gain = Math.min((0.14 * (p.loud ?? 1)) / rms, 2.4 / (peak || 1));
  const KNEE = 0.5;
  for (const ch of [o.L, o.R]) {
    for (let i = 0; i < n; i++) {
      const v = ch[i] * gain;
      const m = Math.abs(v);
      ch[i] = m <= KNEE ? v : Math.sign(v) * (KNEE + (1 - KNEE) * Math.tanh((m - KNEE) / (1 - KNEE)));
    }
  }
  return [o.L.slice(), o.R.slice()];
}
