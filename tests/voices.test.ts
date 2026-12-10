import { describe, expect, it } from 'vitest';
import { CALLS, loadCalls, pickCall, transcript, voiceFor } from '../src/audio/cat';

describe('cat voices', () => {
  it('loads a well-formed transcript for every call in the repertoire', async () => {
    await loadCalls();
    for (const name of [...CALLS.adult, ...CALLS.kitten]) {
      const T = transcript(name);
      expect(T, name).toBeDefined();
      if (!T) continue;
      expect(T.dt).toBeCloseTo(0.01);
      expect(T.h.length).toBe(T.f0.length);
      expect(T.n.length).toBe(T.f0.length);
      const len = T.f0.length * T.dt;
      expect(len).toBeGreaterThan(0.5);
      expect(len).toBeLessThan(1.2);
      for (const h of T.h) { expect(h.length).toBe(12); for (const v of h) { expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThanOrEqual(1); } }
      // A cat's call: every confident frame between about 350 and 1300 Hz.
      for (let i = 0; i < T.f0.length; i++) if (T.h[i].reduce((a, b) => a + b, 0) > 0.08) { expect(T.f0[i]).toBeGreaterThan(350); expect(T.f0[i]).toBeLessThan(1300); }
    }
  });

  it('gives each cat a stable voice and a repertoire of its own', () => {
    expect(voiceFor(7, false)).toEqual(voiceFor(7, false));
    const seen = new Set<string>();
    let purrers = 0;
    for (let id = 1; id <= 200; id++) {
      const v = voiceFor(id, false);
      expect(v.pitch).toBeGreaterThan(0.85); expect(v.pitch).toBeLessThan(1.17);
      expect(v.favourite).toBeLessThan(CALLS.adult.length);
      if (v.purrs) purrers++;
      let s = 0; const rnd = () => (s = (s * 9301 + 49297) % 233280) / 233280;
      for (let i = 0; i < 20; i++) seen.add(pickCall(v, false, rnd));
      expect(CALLS.kitten).toContain(pickCall(voiceFor(id, true), true));
    }
    expect(purrers).toBeGreaterThan(90); expect(purrers).toBeLessThan(150);
    expect(seen.size).toBe(CALLS.adult.length);
  });
});
