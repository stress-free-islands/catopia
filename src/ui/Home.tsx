import { useState } from 'react';
import { calendar } from '../sim/clock';
import { PRESETS } from '../sim/presets';
import type { WorldMeta } from '../sim/types';
import { openWorld, removeWorld } from '../state/session';
import { setState, useStore } from '../state/store';
import { hex } from './text';

function ago(ms: number): string {
  const s = Math.max(0, (Date.now() - ms) / 1000);
  if (s < 90) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
}

function WorldCard({ w }: { w: WorldMeta }) {
  const [confirm, setConfirm] = useState(false);
  const preset = PRESETS[w.presetId];
  return (
    <div className="world-card">
      <button className="world-open" onClick={() => openWorld(w)}>
        <span className="world-name">{w.name}</span>
        <span className="world-sub">
          {preset.name} · {w.population} {w.population === 1 ? 'cat' : 'cats'} · Year {calendar(w.t).year}
        </span>
        <span className="world-foot">
          <span className="swatches">
            {w.swatches.slice(0, 10).map((c, i) => <i key={i} style={{ background: hex(c) }} />)}
          </span>
          <span className="muted">visited {ago(w.lastSaved)}</span>
        </span>
      </button>
      {confirm ? (
        <span className="world-confirm">
          <button className="ghost danger" onClick={() => void removeWorld(w.id)}>Delete</button>
          <button className="ghost" onClick={() => setConfirm(false)}>Keep</button>
        </span>
      ) : (
        <button className="ghost world-del" aria-label={`Delete ${w.name}`} title="Delete this island" onClick={() => setConfirm(true)}>×</button>
      )}
    </div>
  );
}

export function Home() {
  const worlds = useStore((s) => s.worlds);
  return (
    <div className="panel home">
      <h1>Catopia</h1>
      <p className="tagline">A living island paradise</p>
      <p className="lede">
        Found a small island, then simply watch. Its cats hunt, nap, make friends and raise kittens on their own —
        whether you are here or not.
      </p>
      {worlds.length > 0 && (
        <div className="world-list">
          <h2>Your islands</h2>
          {worlds.map((w) => <WorldCard key={w.id} w={w} />)}
        </div>
      )}
      <button className="primary" onClick={() => setState({ screen: 'create', selected: null })}>
        {worlds.length ? 'Create another island' : 'Create an island'}
      </button>
      <p className="fine">Islands are saved in this browser only. Clearing site data removes them.</p>
    </div>
  );
}
