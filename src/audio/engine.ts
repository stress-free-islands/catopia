/**
 * Procedural spatial audio — waves, wind, rain, birds, night insects, the waterfall and cats —
 * synthesised with the Web Audio API so the app ships no audio files. Starts on the first user
 * gesture (browser policy) and does nothing while muted or hidden. The cat voices themselves
 * (transcribed meows, the purr) live in cat.ts.
 */
import { ANIM } from '../sim/types';
import { vidx, type Island } from '../sim/terrain';
import { loadCalls, pickCall, purr, sample, transcript, voiceFor, type Purr } from './cat';

export interface AudioFrame {
  island: Island;
  cam: { x: number; y: number; z: number; fx: number; fy: number; fz: number };
  wind: number; rain: number; day: number; night: number; hour: number;
  cats: { id: number; x: number; y: number; z: number; anim: number; scale: number }[];
  inWorld: boolean;
}

class AudioEngine {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private noise!: AudioBuffer;
  private waves!: GainNode;
  private wavesFilter!: BiquadFilterNode;
  private wind!: GainNode;
  private windFilter!: BiquadFilterNode;
  private rain!: GainNode;
  private crickets!: GainNode;
  private fall!: GainNode;
  private fallPan!: PannerNode;
  /** Purring cats within earshot, each with its own purr placed where the cat lies. */
  private purrs = new Map<number, { purr: Purr; pan: PannerNode; off: number }>();
  private volume = 0.6;
  private muted = false;
  private nextBird = 0;
  private nextMeow = 0;
  private time = 0;

  get running() { return !!this.ctx && this.ctx.state === 'running'; }

  /** Must be called from a user gesture. Safe to call repeatedly. */
  start() {
    if (this.ctx) { if (this.ctx.state === 'suspended') void this.ctx.resume(); return; }
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    const ctx = (this.ctx = new Ctor());
    void loadCalls();
    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : this.volume;
    this.master.connect(ctx.destination);

    // A few seconds of pink-ish noise, looped, is the raw material for water, wind and rain.
    const len = ctx.sampleRate * 4;
    this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      b0 = 0.99765 * b0 + w * 0.099046;
      b1 = 0.963 * b1 + w * 0.2965164;
      b2 = 0.57 * b2 + w * 1.0526913;
      d[i] = (b0 + b1 + b2 + w * 0.1848) * 0.16;
    }
    const source = (offset: number) => {
      const s = ctx.createBufferSource();
      s.buffer = this.noise;
      s.loop = true;
      s.start(0, offset);
      return s;
    };
    const lfo = (freq: number, depth: number, target: AudioParam) => {
      const o = ctx.createOscillator();
      o.frequency.value = freq;
      const g = ctx.createGain();
      g.gain.value = depth;
      o.connect(g).connect(target);
      o.start();
    };

    // Waves: low-passed noise that swells and recedes.
    this.wavesFilter = ctx.createBiquadFilter();
    this.wavesFilter.type = 'lowpass';
    this.wavesFilter.frequency.value = 700;
    const swell = ctx.createGain();
    swell.gain.value = 0.55;
    lfo(0.085, 0.3, swell.gain);
    lfo(0.137, 0.16, swell.gain);
    lfo(0.085, 260, this.wavesFilter.frequency);
    this.waves = ctx.createGain();
    this.waves.gain.value = 0;
    source(0).connect(this.wavesFilter).connect(swell).connect(this.waves).connect(this.master);

    // Wind: band-passed noise whose pitch wanders.
    this.windFilter = ctx.createBiquadFilter();
    this.windFilter.type = 'bandpass';
    this.windFilter.frequency.value = 420;
    this.windFilter.Q.value = 0.7;
    lfo(0.06, 160, this.windFilter.frequency);
    lfo(0.19, 70, this.windFilter.frequency);
    this.wind = ctx.createGain();
    this.wind.gain.value = 0;
    source(1.3).connect(this.windFilter).connect(this.wind).connect(this.master);

    // Rain: bright hiss.
    const rainHp = ctx.createBiquadFilter();
    rainHp.type = 'highpass';
    rainHp.frequency.value = 1800;
    this.rain = ctx.createGain();
    this.rain.gain.value = 0;
    source(2.1).connect(rainHp).connect(this.rain).connect(this.master);

    // Night insects: a soft pulsing trill.
    const cricket = ctx.createOscillator();
    cricket.frequency.value = 4350;
    const pulse = ctx.createGain();
    pulse.gain.value = 0.5;
    lfo(21, 0.5, pulse.gain);
    const phrase = ctx.createGain();
    phrase.gain.value = 0.5;
    lfo(0.8, 0.5, phrase.gain);
    this.crickets = ctx.createGain();
    this.crickets.gain.value = 0;
    cricket.connect(pulse).connect(phrase).connect(this.crickets).connect(this.master);
    cricket.start();

    // Waterfall: positioned in the world.
    const fallBp = ctx.createBiquadFilter();
    fallBp.type = 'bandpass';
    fallBp.frequency.value = 1100;
    fallBp.Q.value = 0.4;
    this.fallPan = this.panner(12, 1.2);
    this.fall = ctx.createGain();
    this.fall.gain.value = 0;
    source(0.7).connect(fallBp).connect(this.fall).connect(this.fallPan).connect(this.master);

  }

  private panner(ref: number, rolloff: number): PannerNode {
    const p = this.ctx!.createPanner();
    p.panningModel = 'equalpower';
    p.distanceModel = 'inverse';
    p.refDistance = ref;
    p.rolloffFactor = rolloff;
    return p;
  }

  setVolume(volume: number, muted: boolean) {
    this.volume = volume;
    this.muted = muted;
    if (this.ctx) this.master.gain.setTargetAtTime(muted ? 0 : volume, this.ctx.currentTime, 0.08);
  }

  suspend(hidden: boolean) {
    if (!this.ctx) return;
    if (hidden) void this.ctx.suspend();
    else void this.ctx.resume();
  }

  private place(node: PannerNode, x: number, y: number, z: number) {
    if (node.positionX) {
      const t = this.ctx!.currentTime;
      node.positionX.setTargetAtTime(x, t, 0.1);
      node.positionY.setTargetAtTime(y, t, 0.1);
      node.positionZ.setTargetAtTime(z, t, 0.1);
    } else node.setPosition(x, y, z);
  }

  private chirp(x: number, y: number, z: number, hour: number) {
    const ctx = this.ctx!;
    const pan = this.panner(14, 1);
    this.place(pan, x, y, z);
    const gain = ctx.createGain();
    gain.gain.value = 0;
    gain.connect(pan).connect(this.master);
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.connect(gain);
    const t0 = ctx.currentTime + 0.02;
    const notes = 2 + Math.floor(Math.random() * 4);
    const base = 2400 + Math.random() * 2200;
    const dawn = hour > 5 && hour < 8 ? 1.3 : 1;
    let t = t0;
    for (let n = 0; n < notes; n++) {
      const f = base * (0.85 + Math.random() * 0.4);
      const len = 0.05 + Math.random() * 0.09;
      osc.frequency.setValueAtTime(f, t);
      osc.frequency.exponentialRampToValueAtTime(f * (Math.random() < 0.5 ? 1.35 : 0.75), t + len);
      gain.gain.setValueAtTime(0, t);
      gain.gain.linearRampToValueAtTime(0.11 * dawn, t + 0.012);
      gain.gain.linearRampToValueAtTime(0, t + len);
      t += len + 0.03 + Math.random() * 0.09;
    }
    osc.start(t0);
    osc.stop(t + 0.05);
    osc.onended = () => { gain.disconnect(); pan.disconnect(); };
  }

  /**
   * One call from cat `c`, placed where it stands: one of its repertoire, in its own pitch and tempo,
   * with a little more variation each time so repeats never sound identical. `soft` calls (a stretch,
   * a cuddle) are quieter and a touch slower. Does nothing until the transcripts have loaded.
   */
  private meow(c: AudioFrame['cats'][number], soft = false) {
    const ctx = this.ctx!, kitten = c.scale < 0.75, voice = voiceFor(c.id, kitten);
    const T = transcript(pickCall(voice, kitten));
    if (!T) return 0;
    const pan = this.panner(5, 1.3);
    this.place(pan, c.x, c.y + 0.3, c.z);
    const level = ctx.createGain();
    level.gain.value = soft ? 0.5 : 0.8;
    level.connect(pan).connect(this.master);
    const len = sample(ctx, level, T, ctx.currentTime + 0.02, {
      pitch: voice.pitch * (0.97 + Math.random() * 0.06),
      speed: voice.tempo * (0.95 + Math.random() * 0.1) * (soft ? 0.92 : 1),
      rough: 0.004,
    });
    window.setTimeout(() => { level.disconnect(); pan.disconnect(); }, (len + 0.5) * 1000);
    return len;
  }

  /** Call a few times per second with the current scene state. */
  update(dt: number, f: AudioFrame) {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running' || this.muted) return;
    this.time += dt;
    const now = ctx.currentTime;
    const L = ctx.listener;
    const { cam, island } = f;
    if (L.positionX) {
      L.positionX.setTargetAtTime(cam.x, now, 0.08); L.positionY.setTargetAtTime(cam.y, now, 0.08); L.positionZ.setTargetAtTime(cam.z, now, 0.08);
      L.forwardX.setTargetAtTime(cam.fx, now, 0.08); L.forwardY.setTargetAtTime(cam.fy, now, 0.08); L.forwardZ.setTargetAtTime(cam.fz, now, 0.08);
    } else {
      L.setPosition(cam.x, cam.y, cam.z);
      L.setOrientation(cam.fx, cam.fy, cam.fz, 0, 1, 0);
    }

    // Surf is loudest near the shoreline and fades with height and distance inland.
    const m = Math.abs(cam.x) < 104 && Math.abs(cam.z) < 104 ? island.inland[vidx(cam.x, cam.z)] : -40;
    const shore = Math.exp(-Math.abs(m) / 42) * Math.exp(-cam.y / 110);
    this.waves.gain.setTargetAtTime(0.1 + 0.6 * shore * (0.75 + f.wind * 0.5), now, 0.4);
    this.wind.gain.setTargetAtTime(0.02 + f.wind * f.wind * 0.3 + Math.min(0.12, cam.y / 900), now, 0.6);
    this.rain.gain.setTargetAtTime(f.rain * 0.4, now, 0.5);
    this.crickets.gain.setTargetAtTime(f.night * (1 - f.rain) * 0.035 * Math.exp(-cam.y / 60), now, 1.2);

    const wf = island.waterfall;
    if (wf) {
      this.place(this.fallPan, wf.x, (wf.top + wf.bottom) / 2, wf.z);
      this.fall.gain.setTargetAtTime(0.5, now, 0.5);
    } else this.fall.gain.setTargetAtTime(0, now, 0.3);

    // Birdsong by day, from the trees around the listener.
    if (this.time >= this.nextBird) {
      const lively = f.day * (1 - Math.min(1, f.rain * 2));
      this.nextBird = this.time + (lively > 0.1 ? 1.2 + Math.random() * (f.hour > 5 && f.hour < 8.5 ? 3 : 7) : 4);
      if (lively > 0.1 && island.flora.length) {
        for (let k = 0; k < 12; k++) {
          const t = island.flora[Math.floor(Math.random() * island.flora.length)];
          if (t.kind !== 'palm' && t.kind !== 'broadleaf' && t.kind !== 'sakura' && t.kind !== 'pine') continue;
          if (Math.hypot(t.x - cam.x, t.z - cam.z) > 90) continue;
          this.chirp(t.x, t.y + 5, t.z, f.hour);
          break;
        }
      }
    }

    // Cats: an occasional call from a cat nearby (softer when it is stretching or cuddling), and purrs
    // from the purring cats (about six in ten) that sleep or cuddle within a few metres of the listener.
    const wanted = new Map<number, { c: AudioFrame['cats'][number]; d: number }>();
    if (f.inWorld) {
      if (this.time >= this.nextMeow) {
        this.nextMeow = this.time + 5 + Math.random() * 12;
        const vocal = f.cats.filter((c) => (c.anim === ANIM.nuzzle || c.anim === ANIM.pounce || c.anim === ANIM.idle || c.anim === ANIM.stretch) && Math.hypot(c.x - cam.x, c.z - cam.z) < 40);
        if (vocal.length) {
          const c = vocal[Math.floor(Math.random() * vocal.length)];
          this.meow(c, c.anim === ANIM.stretch || c.anim === ANIM.nuzzle);
        }
      }
      for (const c of f.cats) {
        if (c.anim !== ANIM.sleep && c.anim !== ANIM.nuzzle) continue;
        const d = Math.hypot(c.x - cam.x, c.y - cam.y, c.z - cam.z);
        if (d < 6 && voiceFor(c.id, c.scale < 0.75).purrs) wanted.set(c.id, { c, d });
      }
    }
    // The three nearest purr; the rest fade out and are released once silent.
    const keep = [...wanted.values()].sort((a, b) => a.d - b.d).slice(0, 3);
    for (const { c, d } of keep) {
      let p = this.purrs.get(c.id);
      if (!p) {
        const pan = this.panner(1.5, 1.5);
        pan.connect(this.master);
        p = { purr: purr(ctx, pan), pan, off: 0 };
        this.purrs.set(c.id, p);
      }
      p.off = 0;
      this.place(p.pan, c.x, c.y + 0.15, c.z);
      p.purr.gain.gain.setTargetAtTime(0.55 * (1 - d / 6), now, 0.6);
    }
    for (const [id, p] of this.purrs) {
      if (keep.some((k) => k.c.id === id)) continue;
      if (!p.off) { p.off = this.time; p.purr.gain.gain.setTargetAtTime(0, now, 0.5); }
      else if (this.time - p.off > 2.5) { p.purr.stop(); window.setTimeout(() => p.pan.disconnect(), 400); this.purrs.delete(id); }
    }
  }
}

export const audio = new AudioEngine();

if (typeof window !== 'undefined') {
  const kick = () => audio.start();
  window.addEventListener('pointerdown', kick);
  window.addEventListener('keydown', kick);
  document.addEventListener('visibilitychange', () => audio.suspend(document.hidden));
}
