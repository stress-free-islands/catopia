/** Island creation: pick a preset, a seed, the founding population and each founder's appearance. */
import { useEffect, useMemo, useRef, useState } from 'react';
import { COATS, genomeFromLook, lookOf, phenotype, randomGenome, randomTraits, type Look, type PatternChoice, type Sex } from '../sim/genetics';
import { pickName } from '../sim/names';
import { PRESETS, PRESET_ORDER, type PresetId } from '../sim/presets';
import { Rng } from '../sim/rng';
import type { FounderSpec } from '../sim/types';
import { randomFounders } from '../sim/world';
import { createWorld, goHome, showPreview } from '../state/session';
import { setState, useStore } from '../state/store';
import { hex, traitWords } from './text';

const ISLAND_NAMES: Record<PresetId, string[]> = {
  tropical: ['Coral Cove', 'Palm Haven', 'Lagoon Rest', 'Sunset Key', 'Hibiscus Cay'],
  wildflower: ['Poppy Head', 'Meadow Point', 'Larkspur Isle', 'Gorse Rock', 'Clover Ness'],
  sakura: ['Hanami Isle', 'Petal Rest', 'Mirror Pond', 'Blossom Key', 'Misty Grove'],
  northern: ['Fjord Rest', 'Pine Haven', 'Aurora Skerry', 'Moss Holm', 'Blue Hour Bay'],
};
const SEED_WORDS = ['tide', 'moss', 'dawn', 'petal', 'ember', 'drift', 'whisker', 'pebble', 'gull', 'fern', 'cove', 'lark'];
const uiRng = new Rng((Date.now() ^ (Math.random() * 0xffffffff)) >>> 0);

/** A fresh island id. `crypto.randomUUID` exists only on secure pages (https or localhost), so a
 *  phone on the LAN over plain http needs the fallback or Begin would throw and do nothing. */
function newId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const b = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) crypto.getRandomValues(b);
  else for (let i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256);
  b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
const randomSeed = () => `${uiRng.pick(SEED_WORDS)}-${uiRng.int(100, 9999)}`;
const PATTERNS: { id: PatternChoice; label: string }[] = [
  { id: 'solid', label: 'Solid' }, { id: 'tabby', label: 'Striped' }, { id: 'spotted', label: 'Spotted' }, { id: 'point', label: 'Colourpoint' },
];

function newFounder(sex: Sex, used: Set<string>): FounderSpec {
  return { name: pickName(uiRng, used), sex, genome: randomGenome(uiRng, sex), traits: randomTraits(uiRng), ageYears: uiRng.range(1.4, 4.4) };
}

export function Create() {
  const selected = useStore((s) => s.selected);
  const [tab, setTab] = useState<'island' | 'cats'>('island');
  const [presetId, setPresetId] = useState<PresetId>('tropical');
  const [seed, setSeed] = useState(randomSeed);
  const [name, setName] = useState(() => uiRng.pick(ISLAND_NAMES.tropical));
  const [nameEdited, setNameEdited] = useState(false);
  const [capacity, setCapacity] = useState(24);
  const [founders, setFounders] = useState<FounderSpec[]>(() => randomFounders(6, randomSeed()));
  const debounce = useRef(0);

  // The island behind the panel is the real thing: same generator, same seed.
  useEffect(() => {
    clearTimeout(debounce.current);
    debounce.current = window.setTimeout(() => showPreview(presetId, seed.trim() || 'catopia', founders), 160);
    return () => clearTimeout(debounce.current);
  }, [presetId, seed, founders]);

  useEffect(() => { setState({ focusCats: tab === 'cats' }); }, [tab]);
  useEffect(() => { if (selected !== null && selected <= founders.length) setTab('cats'); }, [selected, founders.length]);

  const index = selected !== null && selected >= 1 && selected <= founders.length ? selected - 1 : -1;
  const current = index >= 0 ? founders[index] : null;
  const look = useMemo(() => (current ? lookOf(current.genome, current.sex) : null), [current]);

  const patch = (i: number, f: Partial<FounderSpec>) => setFounders((list) => list.map((x, k) => (k === i ? { ...x, ...f } : x)));
  const setLook = (l: Partial<Look>, sex?: Sex) => {
    if (!current || !look) return;
    const s = sex ?? current.sex;
    const next = { ...look, ...l };
    if (s === 'M' && next.coat === 'tortie') next.coat = 'black';
    patch(index, { sex: s, genome: genomeFromLook(next, s, uiRng) });
  };
  const setCount = (n: number) => setFounders((list) => {
    if (n <= list.length) return list.slice(0, n);
    const used = new Set(list.map((f) => f.name));
    const out = [...list];
    while (out.length < n) {
      const females = out.filter((f) => f.sex === 'F').length;
      out.push(newFounder(females <= out.length - females ? 'F' : 'M', used));
    }
    return out;
  });
  const choosePreset = (id: PresetId) => {
    setPresetId(id);
    if (!nameEdited) setName(uiRng.pick(ISLAND_NAMES[id]));
  };

  const females = founders.filter((f) => f.sex === 'F').length;
  const mixed = females > 0 && females < founders.length;

  const begin = () => {
    const cfgSeed = seed.trim() || 'catopia';
    createWorld(
      { id: newId(), name: name.trim() || PRESETS[presetId].name, presetId, seed: cfgSeed, capacity, createdAt: Date.now() },
      founders.map((f) => ({ ...f, name: f.name.trim() || 'Cat' })),
    );
  };

  return (
    <div className="panel create">
      <header className="create-head">
        <button className="ghost" onClick={() => void goHome()}>← Islands</button>
        <div className="tabs" role="tablist">
          <button role="tab" aria-selected={tab === 'island'} className={tab === 'island' ? 'on' : ''} onClick={() => { setTab('island'); setState({ selected: null }); }}>Island</button>
          <button role="tab" aria-selected={tab === 'cats'} className={tab === 'cats' ? 'on' : ''} onClick={() => setTab('cats')}>Cats</button>
        </div>
      </header>

      {tab === 'island' ? (
        <div className="create-body">
          <div className="presets">
            {PRESET_ORDER.map((id) => {
              const p = PRESETS[id];
              return (
                <button key={id} className={`preset${id === presetId ? ' on' : ''}`} onClick={() => choosePreset(id)}>
                  <span className="preset-art" style={{ background: `url(${import.meta.env.BASE_URL}img/presets/${id}.jpg) center / cover, linear-gradient(160deg, ${hex(p.atmo.dayZenith)} 0%, ${hex(p.atmo.duskHorizon)} 52%, ${hex(p.palette.shallow)} 53%, ${hex(p.palette.grassA)} 100%)` }} />
                  <span className="preset-name">{p.name}</span>
                  <span className="preset-tag">{p.tagline}</span>
                </button>
              );
            })}
          </div>
          <p className="desc">{PRESETS[presetId].description}</p>

          <label className="field">
            <span>Island name</span>
            <input value={name} maxLength={40} onChange={(e) => { setName(e.target.value); setNameEdited(true); }} />
          </label>
          <label className="field">
            <span>Seed <em>— the same seed always grows the same island</em></span>
            <span className="row">
              <input value={seed} maxLength={32} spellCheck={false} onChange={(e) => setSeed(e.target.value)} />
              <button className="ghost" onClick={() => setSeed(randomSeed())} title="Try another island">Shuffle</button>
            </span>
          </label>
          <label className="field">
            <span>Founding cats <b>{founders.length}</b></span>
            <input type="range" min={2} max={10} value={founders.length} onChange={(e) => setCount(Number(e.target.value))} />
          </label>
          <label className="field">
            <span>Island capacity <b>{capacity}</b> <em>— births slow and stop as the population nears this</em></span>
            <input type="range" min={12} max={50} value={capacity} onChange={(e) => setCapacity(Number(e.target.value))} />
          </label>
        </div>
      ) : (
        <div className="create-body">
          <div className="founders">
            {founders.map((f, i) => {
              const p = phenotype(f.genome, f.sex);
              return (
                <button key={i} className={`founder${i === index ? ' on' : ''}`} onClick={() => setState({ selected: i + 1 })}>
                  <i className="chip" style={{ background: hex(p.swatch) }} />
                  <span className="founder-name">{f.name}</span>
                  <span className="muted">{f.sex === 'F' ? '♀' : '♂'} {p.label}</span>
                </button>
              );
            })}
          </div>
          {current && look ? (
            <div className="editor">
              <label className="field">
                <span>Name</span>
                <span className="row">
                  <input value={current.name} maxLength={18} onChange={(e) => patch(index, { name: e.target.value })} />
                  <span className="seg">
                    <button className={current.sex === 'F' ? 'on' : ''} onClick={() => setLook({}, 'F')}>♀</button>
                    <button className={current.sex === 'M' ? 'on' : ''} onClick={() => setLook({}, 'M')}>♂</button>
                  </span>
                </span>
              </label>
              <div className="field">
                <span>Coat</span>
                <div className="coats">
                  {COATS.filter((c) => c.id !== 'tortie' || current.sex === 'F').map((c) => (
                    <button key={c.id} title={c.label} aria-label={c.label} className={`coat${look.coat === c.id ? ' on' : ''}`} style={{ background: c.id === 'tortie' ? `linear-gradient(135deg, #2b2a2f 50%, #e3974b 50%)` : hex(c.swatch) }} onClick={() => setLook({ coat: c.id })} />
                  ))}
                </div>
              </div>
              <div className="field">
                <span>Pattern</span>
                <span className="seg wide">
                  {PATTERNS.map((p) => <button key={p.id} className={look.pattern === p.id ? 'on' : ''} onClick={() => setLook({ pattern: p.id })}>{p.label}</button>)}
                </span>
              </div>
              <div className="field two">
                <div>
                  <span>White markings</span>
                  <span className="seg wide">
                    {['None', 'Some', 'Lots'].map((l, k) => <button key={l} className={look.white === k ? 'on' : ''} onClick={() => setLook({ white: k as 0 | 1 | 2 })}>{l}</button>)}
                  </span>
                </div>
                <div>
                  <span>Fur</span>
                  <span className="seg wide">
                    <button className={!look.long ? 'on' : ''} onClick={() => setLook({ long: false })}>Short</button>
                    <button className={look.long ? 'on' : ''} onClick={() => setLook({ long: true })}>Long</button>
                  </span>
                </div>
              </div>
              <label className="field">
                <span>Eyes <i className="chip small" style={{ background: hex(phenotype(current.genome, current.sex).eye) }} /></span>
                <input type="range" min={0} max={1} step={0.02} value={look.eye} onChange={(e) => setLook({ eye: Number(e.target.value) })} />
              </label>
              <label className="field">
                <span>Age <b>{current.ageYears.toFixed(1)} years</b></span>
                <input type="range" min={1.2} max={7} step={0.1} value={current.ageYears} onChange={(e) => patch(index, { ageYears: Number(e.target.value) })} />
              </label>
              <p className="muted small">Temperament: {traitWords(current.traits).join(', ')}.</p>
              <button className="ghost" onClick={() => patch(index, { genome: randomGenome(uiRng, current.sex), traits: randomTraits(uiRng) })}>Surprise me</button>
            </div>
          ) : (
            <p className="desc">Choose a founder to change how they look — or click a cat on the island.</p>
          )}
        </div>
      )}

      <footer className="create-foot">
        {!mixed && <p className="warn">With founders of one sex there will be no kittens until a wandering cat arrives.</p>}
        {tab === 'island'
          ? <button className="primary" onClick={() => setTab('cats')}>Next: meet the cats</button>
          : <button className="primary" onClick={begin}>Begin</button>}
      </footer>
    </div>
  );
}
