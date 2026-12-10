/**
 * Cat voices, played with plain Web Audio nodes so the same code runs live in the engine and
 * renders offline for review (.verify/audio). A meow is a *transcript* of a real cat's call
 * (pitch, harmonic levels and breath noise every 10 ms, in voices/*.json), resynthesised as a bank
 * of sine partials plus noise, so each cat can play it in its own pitch and tempo. A purr is a slow
 * breathing cycle of soft pulses at about 25 a second through two low resonances, with a gated
 * whisper of noise for texture.
 */

/** The calls a cat may use: transcribed one by one from recordings of real cats (see docs/TECHNICAL_REPORT.md). */
export const CALLS = {
  adult: ['cute1', 'cute3', 'cute5', 'effect2'],
  kitten: ['kitten1', 'kitten2', 'kitten4'],
} as const;
export type CallName = (typeof CALLS)[keyof typeof CALLS][number];

/**
 * A cat's own voice: pitch and tempo relative to the recording, which call it favours, and whether
 * it purrs. Adults range about two and a half semitones either way; the kitten recordings are already
 * kittens, so kittens vary less.
 */
export interface Voice { pitch: number; tempo: number; favourite: number; purrs: boolean }

/** A stable voice for a cat id: hashed, so a cat always sounds like itself. */
export function voiceFor(id: number, kitten: boolean): Voice {
  let h = (id * 2654435761) >>> 0;
  const next = () => { h ^= h << 13; h >>>= 0; h ^= h >>> 17; h ^= h << 5; h >>>= 0; return h / 4294967296; };
  const a = next(), b = next(), c = next(), d = next();
  return {
    pitch: kitten ? 0.95 + b * 0.1 : 0.86 + a * 0.3,
    tempo: 0.94 + c * 0.12,
    favourite: Math.floor(d * (kitten ? CALLS.kitten : CALLS.adult).length),
    purrs: a < 0.6,
  };
}

/**
 * Which call a cat makes now: its favourite most of the time, otherwise another from its repertoire.
 * `rnd` supplies the choice (pass a seeded function for repeatable renders).
 */
export function pickCall(voice: Voice, kitten: boolean, rnd: () => number = Math.random): CallName {
  const list = kitten ? CALLS.kitten : CALLS.adult;
  if (rnd() < 0.5) return list[voice.favourite];
  return list[Math.floor(rnd() * list.length)];
}

const files = import.meta.glob<{ default: Transcript }>('./voices/*.json');
const loaded = new Map<string, Transcript>();
let loading: Promise<void> | null = null;
/** Fetch the transcripts (about 56 KB of JSON) once; `transcript()` answers from memory after that. */
export function loadCalls(): Promise<void> {
  loading ??= Promise.all(Object.entries(files).map(async ([path, load]) => {
    const name = path.slice(path.lastIndexOf('/') + 1, -'.json'.length);
    loaded.set(name, (await load()).default);
  })).then(() => undefined);
  return loading;
}
/** A loaded transcript by name, or undefined until `loadCalls()` has finished. */
export const transcript = (name: CallName): Transcript | undefined => loaded.get(name);

const noiseFor = new WeakMap<BaseAudioContext, AudioBuffer>();
function noise(ctx: BaseAudioContext): AudioBuffer {
  let b = noiseFor.get(ctx);
  if (!b) {
    b = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = b.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    noiseFor.set(ctx, b);
  }
  return b;
}

/**
 * A call transcribed from a recording: every 10 ms, the pitch, the level of each of the first 12
 * harmonics (relative to the loudest, 0..1) and the noise level between them. Resynthesised
 * additively below, so the timbre is the recording's own; pitch and tempo can still be changed.
 */
export interface Transcript { dt: number; f0: number[]; h: number[][]; n: number[] }

/**
 * Play a transcribed call into `dest` at `when`: a bank of sine partials following the measured
 * pitch and harmonic levels, plus noise at the measured level between them. `pitch` scales the
 * pitch, `speed` the tempo, `rough` adds cycle-to-cycle jitter on top of what the transcript has.
 * Returns the length in seconds.
 */
export function sample(ctx: BaseAudioContext, dest: AudioNode, T: Transcript, when: number, opt: { pitch?: number; speed?: number; level?: number; rough?: number } = {}, rnd: () => number = Math.random): number {
  const pitch = opt.pitch ?? 1, speed = opt.speed ?? 1, level = opt.level ?? 0.25, rough = opt.rough ?? 0;
  const n = T.f0.length, len = (n * T.dt) / speed, H = T.h[0].length;
  // Pitch is unreliable where the call is quiet: carry the nearest confident value across.
  const loud = T.h.map((h) => h.reduce((a, b) => a + b, 0) > 0.08);
  const f0 = new Float32Array(n);
  let last = T.f0[loud.findIndex(Boolean)] || T.f0[0];
  for (let i = 0; i < n; i++) { if (loud[i]) last = T.f0[i]; f0[i] = last; }
  for (let i = n - 1, next = f0[n - 1]; i >= 0; i--) { if (loud[i]) next = f0[i]; else f0[i] = next; }
  let jit = 0;
  for (let i = 0; i < n; i++) { jit = jit * 0.6 + (rnd() - 0.5) * rough; f0[i] *= pitch * (1 + jit); }

  const out = ctx.createGain(); out.gain.value = level;
  out.connect(dest);
  const stops: { stop(t: number): void }[] = [];
  for (let k = 1; k <= H; k++) {
    const freq = new Float32Array(n), amp = new Float32Array(n);
    let any = false;
    for (let i = 0; i < n; i++) { freq[i] = Math.min(ctx.sampleRate * 0.45, f0[i] * k); amp[i] = T.h[i][k - 1]; if (amp[i] > 0.002) any = true; }
    if (!any) continue;
    const osc = ctx.createOscillator(); osc.type = 'sine';
    osc.frequency.setValueCurveAtTime(freq, when, len);
    const g = ctx.createGain(); g.gain.setValueCurveAtTime(amp, when, len);
    osc.connect(g).connect(out);
    osc.start(when); osc.stop(when + len + 0.02); stops.push(osc);
  }
  // The breath between the harmonics: noise across 1.5-6 kHz at the measured level.
  const nz = ctx.createBufferSource(); nz.buffer = noise(ctx); nz.loop = true;
  const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 3000; bp.Q.value = 0.5;
  const ng = ctx.createGain();
  const nc = new Float32Array(n);
  for (let i = 0; i < n; i++) nc[i] = T.n[i] * 22;
  ng.gain.setValueCurveAtTime(nc, when, len);
  nz.connect(bp).connect(ng).connect(out);
  nz.start(when); nz.stop(when + len + 0.02);
  (stops[0] as OscillatorNode).onended = () => out.disconnect();
  return len;
}

export interface Purr { gain: GainNode; stop(): void }

/**
 * A continuous purr into `dest`: pulses at ~25 a second, a little faster and brighter on the
 * in-breath, slower and fuller on the out-breath, about one breath every 1.8 s. Set `gain.gain`
 * (0..1) to bring it in and out; `stop()` releases the nodes.
 */
export function purr(ctx: BaseAudioContext, dest: AudioNode, when: number = ctx.currentTime): Purr {
  const gain = ctx.createGain();
  gain.gain.value = 0;
  const tone = ctx.createBiquadFilter();            // the whole purr stays soft and low
  tone.type = 'lowpass'; tone.frequency.value = 500; tone.Q.value = 0.4;
  tone.connect(gain).connect(dest);

  // The breath: a slow sine that speeds the pulses, opens the texture and swells the level.
  const breath = ctx.createOscillator();
  breath.type = 'sine'; breath.frequency.value = 0.55;

  // The pulse train: a 25 Hz ramp shaped into a short decaying thump each cycle.
  const rate = ctx.createOscillator();
  rate.type = 'sawtooth'; rate.frequency.value = 25;
  const rateMod = ctx.createGain(); rateMod.gain.value = 2.2;
  breath.connect(rateMod).connect(rate.frequency);
  const shaper = ctx.createWaveShaper();
  const sh = new Float32Array(1024);
  for (let i = 0; i < sh.length; i++) { const x = i / (sh.length - 1); sh[i] = Math.exp(-x * 9) * 2 - 0.2; }
  shaper.curve = sh;
  rate.connect(shaper);

  // Body: the pulses ringing two low resonances, like a chest.
  for (const [f, q, g] of [[82, 3.5, 1.0], [165, 2.5, 0.45]] as const) {
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass'; bp.frequency.value = f; bp.Q.value = q;
    const bg = ctx.createGain(); bg.gain.value = g;
    shaper.connect(bp).connect(bg).connect(tone);
  }
  // Texture: noise let through only on each pulse, brighter while breathing in.
  const nz = ctx.createBufferSource();
  nz.buffer = noise(ctx); nz.loop = true;
  const nzLp = ctx.createBiquadFilter();
  nzLp.type = 'lowpass'; nzLp.frequency.value = 420; nzLp.Q.value = 0.7;
  const nzMod = ctx.createGain(); nzMod.gain.value = 180;
  breath.connect(nzMod).connect(nzLp.frequency);
  const gate = ctx.createGain(); gate.gain.value = 0;
  const gateDepth = ctx.createGain(); gateDepth.gain.value = 0.5;
  shaper.connect(gateDepth).connect(gate.gain);
  const nzLevel = ctx.createGain(); nzLevel.gain.value = 0.4;
  nz.connect(nzLp).connect(gate).connect(nzLevel).connect(tone);
  // Swell: the level breathes too, dipping at each turn of the breath.
  const swell = ctx.createGain(); swell.gain.value = 0.3;
  breath.connect(swell).connect(tone.gain);
  tone.gain.value = 0.75;

  breath.start(when); rate.start(when); nz.start(when);
  return {
    gain,
    stop() {
      const t = ctx.currentTime + 0.25;
      breath.stop(t); rate.stop(t); nz.stop(t);
      rate.onended = () => { gain.disconnect(); tone.disconnect(); };
    },
  };
}
