/** In-world controls. Everything here is on-demand and fades away when the pointer rests. */
import { useEffect, useState } from 'react';
import { live, simNow } from '../state/live';
import { birthSubject, followCat, goHome, selectCat, setCamera, setPaused, setSpeed, nameOf } from '../state/session';
import { dismissToast, getState, setState, setStyle, useStore, type CameraMode } from '../state/store';
import { SPEEDS } from '../worker/protocol';
import { phenotype } from '../sim/genetics';
import { Profile } from './Profile';
import { COARSE, TouchPad } from './Touch';
import { STAGE_LABEL, ageText, dateText, eventText, hex, spanText, timeText } from './text';

const CAMERAS: { id: CameraMode; label: string; hint: string }[] = [
  { id: 'orbit', label: 'Overview', hint: COARSE ? 'Drag to orbit · pinch to zoom · two fingers to pan' : 'Drag to orbit · scroll to zoom · right-drag to pan' },
  { id: 'free', label: 'Explore', hint: COARSE ? 'Stick to move · drag to look · ▲ ▼ up / down' : 'W A S D to move · drag to look · Q / E down / up · Shift to hurry' },
  { id: 'follow', label: 'Follow', hint: COARSE ? 'Drag to look around · pinch to zoom' : 'Drag to look around · scroll to zoom' },
  { id: 'eye', label: 'Cat-eye', hint: 'Seeing the island as this cat does' },
  { id: 'cinematic', label: 'Cinematic', hint: '' },
];
const SPEED_LABEL: Record<number, string> = { 1: '1×', 6: '6×', 60: '60×', 360: '360×' };
const SPEED_TITLE: Record<number, string> = {
  1: 'One island day per hour', 6: 'One island day every 10 minutes', 60: 'One island day per minute', 360: 'One island day every 10 seconds',
};

function weatherWord(): string {
  const w = live.weather;
  if (w.rain > 0.5) return 'Rain';
  if (w.rain > 0.12) return 'Showers';
  if (w.rainbow > 0.5) return 'Rainbow';
  if (w.cloud > 0.65) return 'Overcast';
  if (w.cloud > 0.3) return 'Fair';
  return 'Clear';
}

function Clock() {
  const [, tick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => tick((n) => n + 1), 500);
    return () => clearInterval(id);
  }, []);
  const t = simNow();
  return (
    <span className="clock">
      <b>{timeText(t)}</b> · {dateText(t)} · {weatherWord()}
    </span>
  );
}

function Roster() {
  const roster = useStore((s) => s.roster);
  const selected = useStore((s) => s.selected);
  const now = simNow();
  const alive = roster.filter((r) => r.alive).sort((a, b) => a.birth - b.birth);
  const gone = roster.filter((r) => !r.alive).sort((a, b) => b.death - a.death);
  return (
    <aside className="panel drawer left">
      <header><h2>Cats <span className="muted">{alive.length}</span></h2><button className="ghost" aria-label="Close" onClick={() => setState({ rosterOpen: false })}>×</button></header>
      <div className="scroll">
        {alive.map((r) => (
          <button key={r.id} className={`cat-row${r.id === selected ? ' on' : ''}`} onClick={() => selectCat(r.id)}>
            <i className="chip" style={{ background: hex(phenotype(r.genome, r.sex).swatch) }} />
            <span className="cat-row-main"><b>{r.name}</b> <span className="muted">{r.sex === 'F' ? '♀' : '♂'} · {STAGE_LABEL[r.stage]} · {ageText(now - r.birth)}</span></span>
            <span className="cat-row-sub">{r.activity}</span>
          </button>
        ))}
        {gone.length > 0 && <h3>Remembered</h3>}
        {gone.map((r) => (
          <button key={r.id} className={`cat-row gone${r.id === selected ? ' on' : ''}`} onClick={() => selectCat(r.id)}>
            <i className="chip" style={{ background: hex(phenotype(r.genome, r.sex).swatch) }} />
            <span className="cat-row-main"><b>{r.name}</b> <span className="muted">lived {ageText(r.death - r.birth)}</span></span>
          </button>
        ))}
      </div>
    </aside>
  );
}

function Summary() {
  const summary = useStore((s) => s.summary);
  if (!summary) return null;
  // Lead with what matters most (births, farewells, newcomers), then tell it in order.
  const shown = [...summary.events].sort((a, b) => b.w - a.w || b.t - a.t).slice(0, 6).sort((a, b) => a.t - b.t);
  const more = summary.events.length - shown.length;
  return (
    <div className="panel summary" role="status">
      <header>
        <h2>While you were away</h2>
        <button className="ghost" aria-label="Dismiss" onClick={() => setState({ summary: null })}>×</button>
      </header>
      <p className="muted">{spanText(summary.simSeconds)} passed. {summary.population} {summary.population === 1 ? 'cat lives' : 'cats live'} here now.</p>
      {shown.length === 0 ? <p>Life went on quietly.</p> : (
        <ul>
          {shown.map((e, i) => {
            // A birth can be visited: follow the mother, or one of the litter if she has since died.
            const who = e.k === 'birth' ? birthSubject(e) : undefined;
            return (
              <li key={i}>
                {who === undefined ? eventText(e, nameOf) : (
                  <button className="link" title={`Follow ${nameOf(who)}`} onClick={() => { followCat(who); setState({ summary: null }); }}>{eventText(e, nameOf)}</button>
                )}
              </li>
            );
          })}
          {more > 0 && <li className="muted">…and {more} quieter {more === 1 ? 'moment' : 'moments'}.</li>}
        </ul>
      )}
    </div>
  );
}

/** Fill the screen with the island, hiding the browser's own bars; a second call (or Esc) returns. */
function toggleFullscreen() {
  if (document.fullscreenElement) void document.exitFullscreen();
  else void document.documentElement.requestFullscreen?.();
}

export function Hud() {
  const cfg = useStore((s) => s.cfg);
  const paused = useStore((s) => s.paused);
  const speed = useStore((s) => s.speed);
  const camera = useStore((s) => s.camera);
  const rosterOpen = useStore((s) => s.rosterOpen);
  const profileOpen = useStore((s) => s.profileOpen);
  const population = useStore((s) => s.roster.reduce((n, r) => n + (r.alive ? 1 : 0), 0));
  const toasts = useStore((s) => s.toasts);
  const volume = useStore((s) => s.volume);
  const muted = useStore((s) => s.muted);
  const fps60 = useStore((s) => s.fps60);
  const style = useStore((s) => s.style);
  const shot = useStore((s) => s.shot);
  const selected = useStore((s) => s.selected);
  const [fullscreen, setFullscreen] = useState(() => !!document.fullscreenElement);

  useEffect(() => {
    const change = () => setFullscreen(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', change);
    return () => document.removeEventListener('fullscreenchange', change);
  }, []);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return;
      const s = getState();
      if (e.code === 'Space') { e.preventDefault(); setPaused(!s.paused); }
      else if (e.code === 'KeyF' && !e.metaKey && !e.ctrlKey) toggleFullscreen();
      else if (e.code === 'Escape') {
        if (document.fullscreenElement) return;   // the browser is leaving fullscreen; that is enough for one press
        if (s.profileOpen) setState({ profileOpen: false });
        else if (s.rosterOpen) setState({ rosterOpen: false });
        else if (s.camera !== 'orbit') setCamera('orbit');
        else selectCat(null);
      }
      else if (e.code === 'KeyC') setState({ rosterOpen: !s.rosterOpen });
      else if (e.code === 'KeyM') setState({ muted: !s.muted });
      else if (/^Digit[1-5]$/.test(e.code) && !e.metaKey && !e.ctrlKey) setCamera(CAMERAS[Number(e.code.slice(5)) - 1].id);
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);

  const hint = CAMERAS.find((c) => c.id === camera)?.hint ?? '';
  const subject = selected !== null ? live.looks.get(selected)?.name : undefined;

  return (
    <>
      <div className="chrome top">
        <span className="island-name">{cfg?.name}</span>
        <Clock />
      </div>

      <Summary />
      <div className="toasts" aria-live="polite">
        {toasts.map((t) => (t.follow === undefined ? <div key={t.id} className="toast">{t.text}</div> : (
          <button key={t.id} className="toast link" title={`Follow ${nameOf(t.follow)}`} onClick={() => { followCat(t.follow!); dismissToast(t.id); }}>
            {t.text} <span className="go">Watch</span>
          </button>
        )))}
      </div>

      {camera === 'cinematic' && shot && <div className="caption">{shot}</div>}
      {camera !== 'cinematic' && hint && (
        <div className="chrome hint">{(camera === 'follow' || camera === 'eye') && subject ? `${subject} · ` : ''}{hint}</div>
      )}

      {camera === 'free' && COARSE && <TouchPad />}
      {rosterOpen && <Roster />}
      {profileOpen && <Profile />}

      <nav className="chrome bar" aria-label="Controls">
        <button className="ghost" onClick={() => void goHome()} title="Save and return to your islands">Islands</button>
        <span className="sep" />
        <button className={`ghost icon${paused ? ' on' : ''}`} onClick={() => setPaused(!paused)} title={paused ? 'Resume (Space)' : 'Pause (Space)'} aria-label={paused ? 'Resume' : 'Pause'}>
          {paused ? '▶' : '❙❙'}
        </button>
        <span className="seg">
          {SPEEDS.map((sp) => (
            <button key={sp} className={!paused && speed === sp ? 'on' : ''} title={SPEED_TITLE[sp]} onClick={() => setSpeed(sp)}>{SPEED_LABEL[sp]}</button>
          ))}
        </span>
        <span className="sep" />
        <span className="seg">
          {CAMERAS.map((c, i) => (
            <button key={c.id} className={camera === c.id ? 'on' : ''} title={`${c.label} (${i + 1})`} onClick={() => setCamera(c.id)}>{c.label}</button>
          ))}
        </span>
        <span className="sep" />
        <button className={`ghost${rosterOpen ? ' on' : ''}`} onClick={() => setState({ rosterOpen: !rosterOpen })} title="Who lives here (C)">Cats · {population}</button>
        <span className="sep" />
        <button className="ghost icon" onClick={() => setState({ muted: !muted })} title={muted ? 'Unmute (M)' : 'Mute (M)'} aria-label={muted ? 'Unmute' : 'Mute'}>
          {muted ? '🔇' : '🔊'}
        </button>
        <input className="volume" type="range" min={0} max={1} step={0.02} value={muted ? 0 : volume} aria-label="Volume"
          onChange={(e) => setState({ volume: Number(e.target.value), muted: false })} />
        <button className={`ghost small${fps60 ? ' on' : ''}`} onClick={() => setState({ fps60: !fps60 })} title="Frame rate: 30 FPS saves energy; 60 FPS is smoother">
          {fps60 ? '60' : '30'} fps
        </button>
        <button className={`ghost look${style === 'soft' ? ' on' : ''}`} onClick={() => setStyle(style === 'soft' ? 'lowpoly' : 'soft')} title="Look: low-poly facets, or soft rounded surfaces">
          {style === 'soft' ? 'Soft' : 'Poly'}
        </button>
        <button className={`ghost icon${fullscreen ? ' on' : ''}`} onClick={toggleFullscreen} title={fullscreen ? 'Exit fullscreen (F)' : 'Fullscreen (F)'} aria-label={fullscreen ? 'Exit fullscreen' : 'Fullscreen'}>
          {fullscreen ? '⤡' : '⤢'}
        </button>
      </nav>
    </>
  );
}
