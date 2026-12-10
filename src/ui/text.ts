/** Turns structured events and memories into gentle, human sentences. */
import { DAY, YEAR, calendar } from '../sim/clock';
import type { Traits } from '../sim/genetics';
import type { Memory, Stage, WorldEvent } from '../sim/types';

export type NameOf = (id: number) => string;

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const list = (names: string[]) =>
  names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;

export function ageText(seconds: number): string {
  const days = Math.max(0, Math.floor(seconds / DAY));
  if (days < 14) return plural(days, 'day');
  if (days < 60) return plural(Math.floor(days / 7), 'week');
  const years = Math.floor(seconds / YEAR);
  const months = Math.floor((days % 360) / 30);
  if (years === 0) return plural(months, 'month');
  return months ? `${plural(years, 'year')}, ${plural(months, 'month')}` : plural(years, 'year');
}

export function dateText(t: number): string {
  const c = calendar(t);
  return `Year ${c.year} · ${c.season}, day ${((c.day - 1) % 90) + 1}`;
}

export function timeText(t: number): string {
  const c = calendar(t);
  return `${String(c.hour).padStart(2, '0')}:${String(c.minute).padStart(2, '0')}`;
}

export function spanText(simSeconds: number): string {
  const days = simSeconds / DAY;
  if (days < 1) return `${Math.max(1, Math.round(simSeconds / 3600))} island hours`;
  if (days < 60) return plural(Math.round(days), 'island day');
  if (days < 360) return `${plural(Math.round(days / 30), 'island month')}`;
  return `${(days / 360).toFixed(1)} island years`;
}

export const STAGE_LABEL: Record<Stage, string> = { kitten: 'Kitten', juvenile: 'Young cat', adult: 'Adult', elder: 'Elder' };

export function traitWords(t: Traits): string[] {
  const out: string[] = [];
  const add = (v: number, hi: string, lo: string) => { if (v > 0.64) out.push(hi); else if (v < 0.36) out.push(lo); };
  add(t.curious, 'curious', 'home-loving');
  add(t.social, 'affectionate', 'independent');
  add(t.playful, 'playful', 'dignified');
  add(t.calm, 'easygoing', 'restless');
  add(t.bold, 'bold', 'shy');
  return out.length ? out : ['even-tempered'];
}

export function eventText(e: WorldEvent, name: NameOf): string {
  const [a, b] = e.cats;
  switch (e.k) {
    case 'founded': return `${plural(e.cats.length, 'cat')} made the island their home.`;
    case 'birth': {
      const kittens = e.cats.slice(2).map(name);
      return `${name(a)} had ${plural(e.n ?? kittens.length, 'kitten')} — ${list(kittens)} — at ${e.p}.`;
    }
    case 'death': return `${name(a)} passed away peacefully at ${plural(e.n ?? 0, 'year')} old, at ${e.p}.`;
    case 'friends': return `${name(a)} and ${name(b)} became close friends.`;
    case 'mates': return `${name(a)} and ${name(b)} became a pair.`;
    case 'grewUp': return `${name(a)} is all grown up.`;
    case 'elder': return `${name(a)} became an elder of the island.`;
    case 'arrival': return `A wandering cat, ${name(a)}, found the island.`;
    case 'rainbow': return 'A rainbow appeared after the rain.';
    case 'aurora': return 'The northern lights are out tonight.';
    case 'firstCatch': return `${name(a)} made a first catch.`;
    case 'favorite': return `${name(a)} has a favourite spot at ${e.p}.`;
  }
}

export function memoryText(m: Memory, name: NameOf): string {
  const o = m.o ? name(m.o) : '';
  switch (m.k) {
    case 'founder': return `Arrived with the founders at ${m.p}.`;
    case 'born': return o ? `Born at ${m.p}, to ${o}.` : `Born at ${m.p}.`;
    case 'arrived': return `Wandered ashore at ${m.p}.`;
    case 'grewUp': return 'Grew into an adult.';
    case 'elder': return 'Became an elder of the island.';
    case 'firstCatch': return `Made a first catch at ${m.p}.`;
    case 'friend': return `Became close friends with ${o}.`;
    case 'mate': return `Bonded with ${o}.`;
    case 'kittens': return o ? `Welcomed ${plural(m.n ?? 1, 'kitten')} with ${o}.` : `Welcomed ${plural(m.n ?? 1, 'kitten')}.`;
    case 'sibling': return `Gained ${plural(m.n ?? 1, 'younger sibling')}.`;
    case 'loss': return `Said goodbye to ${o}.`;
    case 'favorite': return m.n === 1 ? `Loves the view from ${m.p}.` : m.n === 2 ? `Loves playing at ${m.p}.` : `Loves napping at ${m.p}.`;
    case 'rainbow': return `Watched a rainbow from ${m.p}.`;
    case 'aurora': return `Watched the northern lights from ${m.p}.`;
  }
}

export const hex = (n: number) => `#${n.toString(16).padStart(6, '0')}`;
