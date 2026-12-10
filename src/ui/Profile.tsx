/** A cat's profile: personality, age, relationships, favourite places, memories and family tree. */
import { calendar } from '../sim/clock';
import { phenotype } from '../sim/genetics';
import type { RosterEntry } from '../sim/types';
import { simNow } from '../state/live';
import { nameOf, selectCat, setCamera } from '../state/session';
import { setState, useStore } from '../state/store';
import { STAGE_LABEL, ageText, hex, memoryText, traitWords } from './text';

function Chip({ r, role }: { r: RosterEntry | undefined; role?: string }) {
  if (!r) return <span className="kin unknown"><span>Unknown</span>{role && <em>{role}</em>}</span>;
  return (
    <button className={`kin${r.alive ? '' : ' gone'}`} onClick={() => selectCat(r.id)} title={r.alive ? r.name : `${r.name} (remembered)`}>
      <i className="chip small" style={{ background: hex(phenotype(r.genome, r.sex).swatch) }} />
      <span>{r.name}</span>
      {role && <em>{role}</em>}
    </button>
  );
}

function Bar({ label, v }: { label: string; v: number }) {
  return (
    <div className="need">
      <span>{label}</span>
      <div className="track"><i style={{ width: `${Math.round(v * 100)}%` }} /></div>
    </div>
  );
}

export function Profile() {
  const p = useStore((s) => s.profile);
  const roster = useStore((s) => s.roster);
  const camera = useStore((s) => s.camera);
  if (!p) return null;
  const by = new Map(roster.map((r) => [r.id, r]));
  const ph = phenotype(p.genome, p.sex);
  const now = simNow();
  const age = (p.alive ? now : p.death) - p.birth;
  const mother = by.get(p.mother), father = by.get(p.father);
  const grand = [mother?.mother, mother?.father, father?.mother, father?.father].filter((id): id is number => !!id);
  const siblings = roster.filter((r) => r.id !== p.id && ((p.mother && r.mother === p.mother) || (p.father && r.father === p.father)));
  const grandkids = roster.filter((r) => p.children.includes(r.mother) || p.children.includes(r.father));
  const relLabel = (r: { kin: string; mate: boolean; friend: boolean }) =>
    r.mate ? 'mate' : r.kin ? r.kin : r.friend ? 'close friend' : 'acquaintance';
  const year = (t: number) => `Y${calendar(t).year}`;

  return (
    <aside className="panel drawer right profile">
      <header>
        <div className="who">
          <i className="chip big" style={{ background: hex(ph.swatch) }} />
          <div>
            <h2>{p.name} <span className="muted">{p.sex === 'F' ? '♀' : '♂'}</span></h2>
            <p className="muted">{ph.label}</p>
          </div>
        </div>
        <button className="ghost" aria-label="Close" onClick={() => setState({ profileOpen: false })}>×</button>
      </header>
      <div className="scroll">
        {p.alive ? (
          <>
            <p className="line">{STAGE_LABEL[p.lifespanStage]} · {ageText(age)} old · generation {p.gen}{p.pregnant ? ' · expecting kittens' : ''}</p>
            <p className="line"><b>Now</b> {p.activity}, at {p.place}.</p>
            <p className="line"><b>Nature</b> {traitWords(p.traits).join(', ')}.</p>
            <div className="actions">
              <button className={camera === 'follow' ? 'on' : ''} onClick={() => setCamera('follow')}>Follow</button>
              <button className={camera === 'eye' ? 'on' : ''} onClick={() => setCamera('eye')}>Cat-eye view</button>
            </div>
            {p.needs && (
              <div className="needs">
                <Bar label="Fed" v={p.needs.hunger} />
                <Bar label="Watered" v={p.needs.thirst} />
                <Bar label="Rested" v={p.needs.energy} />
                <Bar label="Comfort" v={p.needs.comfort} />
                <Bar label="Company" v={p.needs.social} />
              </div>
            )}
          </>
        ) : (
          <>
            <p className="line">Lived {ageText(age)} ({year(p.birth)}–{year(p.death)}) · generation {p.gen}</p>
            <p className="line">Passed away peacefully at {p.place}. Remembered by the island.</p>
            <p className="line"><b>Nature</b> {traitWords(p.traits).join(', ')}.</p>
          </>
        )}

        <h3>Family</h3>
        <div className="tree">
          {grand.length > 0 && <div className="tree-row">{grand.map((id) => <Chip key={id} r={by.get(id)} />)}</div>}
          <div className="tree-row">
            <Chip r={mother} role="mother" />
            <Chip r={father} role="father" />
          </div>
          <div className="tree-row self">
            <span className="kin me"><i className="chip small" style={{ background: hex(ph.swatch) }} /><span>{p.name}</span></span>
            {p.mates.map((id) => <Chip key={id} r={by.get(id)} role="mate" />)}
          </div>
          {siblings.length > 0 && <div className="tree-row"><span className="tree-label">Siblings</span>{siblings.map((r) => <Chip key={r.id} r={r} />)}</div>}
          {p.children.length > 0 && <div className="tree-row"><span className="tree-label">Kittens</span>{p.children.map((id) => <Chip key={id} r={by.get(id)} />)}</div>}
          {grandkids.length > 0 && <div className="tree-row"><span className="tree-label">Grandkittens</span>{grandkids.map((r) => <Chip key={r.id} r={r} />)}</div>}
          {!p.mother && !p.father && <p className="muted small">{p.name} came to the island from elsewhere.</p>}
        </div>

        {p.relations.length > 0 && (
          <>
            <h3>Relationships</h3>
            <div className="rels">
              {p.relations.slice(0, 8).map((r) => (
                <button key={r.id} className="rel" onClick={() => selectCat(r.id)}>
                  <span>{nameOf(r.id)}</span>
                  <em>{relLabel(r)}</em>
                  <div className="track"><i style={{ width: `${Math.round(r.aff * 100)}%` }} /></div>
                </button>
              ))}
            </div>
          </>
        )}

        {p.spots.length > 0 && (
          <>
            <h3>Favourite places</h3>
            <ul className="plain">
              {p.spots.map((s, i) => <li key={i}>{s.kind === 'rest' ? 'Naps at' : s.kind === 'vista' ? 'Watches from' : 'Plays at'} {s.label}</li>)}
            </ul>
          </>
        )}

        <h3>Memories</h3>
        <ul className="memories">
          {[...p.memories].reverse().map((m, i) => (
            <li key={i}><span className="when">{year(m.t)} · day {calendar(m.t).day}</span>{memoryText(m, nameOf)}</li>
          ))}
        </ul>
      </div>
    </aside>
  );
}
