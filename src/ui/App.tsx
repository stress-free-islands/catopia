import { useEffect, useState } from 'react';
import { audio } from '../audio/engine';
import { PRESETS, type PresetId } from '../sim/presets';
import { randomFounders } from '../sim/world';
import { viewOverride } from '../render/CameraRig';
import { Scene } from '../render/Scene';
import { atmo } from '../render/atmosphere';
import { U } from '../render/shared';
import { debug } from '../state/debug';
import { live, setWeather } from '../state/live';
import { createWorld, goHome, selectCat, setCamera, setPaused, setSpeed, showPreview } from '../state/session';
import { getState, setState, useStore, type CameraMode } from '../state/store';
import { Create } from './Create';
import { Home } from './Home';
import { Hud } from './Hud';

/**
 * Development conveniences, driven by the URL:
 *   ?preview=sakura&seed=abc&hour=6.5&cats=6      look at an island without starting a world
 *   ?play=tropical&seed=abc&speed=60&cam=cinematic  create a throwaway world and jump straight in
 * Optional: weather=rain|cloudy|clear|aurora|rainbow, yaw, pitch, dist, tx, tz, ui=0.
 */
function devStart(): boolean {
  const q = new URLSearchParams(location.search);
  const num = (k: string) => (q.has(k) ? Number(q.get(k)) : undefined);
  viewOverride.yaw = num('yaw'); viewOverride.pitch = num('pitch'); viewOverride.dist = num('dist');
  viewOverride.tx = num('tx'); viewOverride.tz = num('tz');
  if (debug) Object.assign(debug, { live, getState, setState, atmo, U, audio, selectCat, setCamera, setSpeed, setPaused, goHome });
  const preset = (q.get('preview') ?? q.get('play')) as PresetId | null;
  if (!preset || !PRESETS[preset]) return false;
  const seed = q.get('seed') ?? 'catopia';
  const cats = num('cats') ?? 6;
  if (q.has('preview')) {
    showPreview(preset, seed, cats > 0 ? randomFounders(cats, seed) : [], num('hour') ?? 17.35);
    // anim=3,4,7 poses the preview cats (ANIM ids, cycled) for checking the animation set.
    const anims = (q.get('anim') ?? '').split(',').filter(Boolean).map(Number);
    if (anims.length) { let i = 0; for (const c of live.cats.values()) c.anim = anims[i++ % anims.length]; }
    const w = q.get('weather');
    if (w === 'rain') setWeather([0.95, 0.8, 0.6, 0.6, 0, 0]);
    else if (w === 'cloudy') setWeather([0.7, 0, 0.4, 0.6, 0, 0]);
    else if (w === 'clear') setWeather([0.05, 0, 0.2, 0.6, 0, 0]);
    else if (w === 'aurora') setWeather([0.05, 0, 0.2, 0.6, 0, 1]);
    else if (w === 'rainbow') setWeather([0.45, 0, 0.3, 0.6, 1, 0]);
    setState({ screen: 'create', focusCats: q.get('focus') === '1', selected: num('select') ?? null });
  } else {
    createWorld({ id: `quick-${preset}-${seed}`, name: `${PRESETS[preset].name} (quick start)`, presetId: preset, seed, capacity: 24, createdAt: Date.now() }, randomFounders(cats, seed));
    const speed = num('speed'), cam = q.get('cam') as CameraMode | null;
    setTimeout(() => { if (speed) setSpeed(speed); if (cam) setCamera(cam); }, 1500);
  }
  return true;
}

export function App() {
  const screen = useStore((s) => s.screen);
  const error = useStore((s) => s.error);
  const volume = useStore((s) => s.volume);
  const muted = useStore((s) => s.muted);
  const [idle, setIdle] = useState(false);
  const bare = new URLSearchParams(location.search).get('ui') === '0';

  useEffect(() => {
    if (!devStart()) void goHome();
  }, []);

  useEffect(() => { audio.setVolume(volume, muted); }, [volume, muted]);

  // Controls fade away when the pointer rests, leaving the island full-screen.
  useEffect(() => {
    let timer = 0;
    const wake = () => {
      setIdle(false);
      clearTimeout(timer);
      timer = window.setTimeout(() => setIdle(true), 3800);
    };
    wake();
    window.addEventListener('pointermove', wake);
    window.addEventListener('pointerdown', wake);
    window.addEventListener('keydown', wake);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('pointermove', wake);
      window.removeEventListener('pointerdown', wake);
      window.removeEventListener('keydown', wake);
    };
  }, []);

  return (
    <div className={`app${idle && screen === 'world' ? ' idle' : ''}`}>
      <div className="stage"><Scene /></div>
      <div id="fade" className="fade" />
      <div id="cat-label" className="cat-label" />
      {!bare && screen === 'home' && <Home />}
      {!bare && screen === 'create' && <Create />}
      {!bare && screen === 'loading' && <div className="loading"><span>Waking the island…</span></div>}
      {screen === 'world' && <Hud />}
      {error && (
        <div className="error" role="alert">
          <span>{error}</span>
          <button onClick={() => setState({ error: null })}>Dismiss</button>
        </div>
      )}
    </div>
  );
}
