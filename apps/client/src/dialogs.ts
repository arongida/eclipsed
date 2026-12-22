import {
  PARTS,
  SHIP_CLASSES,
  SHIP_TYPES,
  SPECIES,
  SPECIES_IDS,
  STRUCTURES,
  TECHS,
  TECH_CATEGORIES,
  TECH_DISCOUNT,
  TECH_TRACK_VP,
  activationsFor,
  DEFAULT_ORDERS,
  ancientPartsProblem,
  ordersOf,
  type CombatOrders,
  blueprintProblem,
  blueprintStats,
  techCost,
  type Blueprints,
  type Move,
  type Player,
  type PlayerView,
  type ShipPart,
  type ShipType,
  type SpeciesId,
  type TechCategory,
} from '@eclipsed/rules';

const $ = <T extends HTMLElement>(sel: string, root: ParentNode = document) => root.querySelector(sel) as T;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, children: (Node | string)[] = []): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  Object.assign(e, props);
  for (const c of children) e.append(c);
  return e;
}

/** Each tech branch has its own colour and mark, used everywhere techs show up. */
export const CATEGORY_STYLE: Record<TechCategory, { color: string; mark: string; label: string }> = {
  military: { color: '#e5605a', mark: '✦', label: 'Military' },
  grid: { color: '#5fc46a', mark: '⬢', label: 'Grid' },
  nano: { color: '#5aa8e8', mark: '◈', label: 'Nano' },
  rare: { color: '#e8c547', mark: '★', label: 'Rare' },
};

/** How a tech is put to use, so nobody goes looking for a slot that doesn't exist. */
export function techUse(id: string): string {
  if (PARTS[id]) return 'Fit it on your ships with Upgrade.';
  if (Object.values(STRUCTURES).some((s) => s.tech === id)) return 'Use it with the Build action.';
  if (id === 'quantum-grid') return 'The discs go straight to your influence track.';
  if (id === 'xeno-archive') return 'The tile appears in your panel.';
  return 'Always on: nothing to fit or switch on.';
}

/** What a part does, as a short role (for colour) and a few badges. */
export function partRole(p: ShipPart): { role: string; badges: string[] } {
  const badges: string[] = [];
  if (p.cannon) badges.push(`${p.cannon} dmg`);
  if (p.computer) badges.push(`+${p.computer} hit`);
  if (p.shield) badges.push(`−${p.shield} shield`);
  if (p.hull) badges.push(`+${p.hull} hull`);
  if (p.move) badges.push(`move ${p.move}`);
  if (p.initiative) badges.push(`+${p.initiative} init`);
  if (p.energy > 0) badges.push(`+${p.energy} ⚡`);
  else if (p.energy < 0) badges.push(`${p.energy} ⚡`);
  const role = p.cannon ? 'weapon' : p.computer ? 'computer' : p.shield ? 'shield' : p.hull ? 'hull' : p.move ? 'drive' : 'power';
  return { role, badges };
}

/** Plain HTML dialogs over the canvas, for screens full of choices. */
abstract class Dialog {
  protected root: HTMLElement;
  constructor(id: string) {
    this.root = document.getElementById(id)!;
    $('.close', this.root).addEventListener('click', () => this.close());
    this.root.addEventListener('click', (e) => {
      if (e.target === this.root) this.close();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') this.close();
    });
  }
  protected show() {
    $('.status', this.root).textContent = '';
    this.root.classList.add('show');
  }
  close() {
    this.root.classList.remove('show');
  }
  get isOpen() {
    return this.root.classList.contains('show');
  }
  protected status(text: string) {
    $('.status', this.root).textContent = text;
  }
}

/** The tech market, one colour-coded column per branch, with your track and your price for each tech. */
export class ResearchDialog extends Dialog {
  private state: { v: PlayerView; me: Player; canResearch: boolean } | null = null;
  /** Techs picked so far, for species that research two at once. */
  private picked: string[] = [];

  constructor(private send: (m: Move) => void) {
    super('research-dialog');
  }

  open(v: PlayerView, me: Player, canResearch: boolean) {
    this.state = { v, me, canResearch };
    this.picked = [];
    this.render();
    this.show();
  }

  private render() {
    const { v, me, canResearch } = this.state!;
    const limit = activationsFor(me, 'research');
    // Prices count the techs already picked in this action.
    const owned = [...me.techs, ...this.picked];
    const spent = this.picked.reduce((sum, id, i) => sum + techCost(id, [...me.techs, ...this.picked.slice(0, i)]), 0);
    const cols = $('#research-cols', this.root);
    cols.replaceChildren();
    const counts = new Map<string, number>();
    for (const id of v.techMarket) counts.set(id, (counts.get(id) ?? 0) + 1);
    for (const cat of [...TECH_CATEGORIES, 'rare'] as const) {
      const style = CATEGORY_STYLE[cat];
      const owned = me.techs.filter((id) => TECHS[id]?.category === cat);
      const col = el('div', { className: 'tech-col' });
      col.style.setProperty('--cat', style.color);
      col.append(el('h3', {}, [el('span', { className: 'mark' }, [style.mark]), style.label]));

      // Your track in this branch: filled slots are techs you own; empty slots show the
      // discount the next tech gets, and the VP a long track is worth at the end.
      // Rare techs have no track: one of each, at a fixed price.
      const track = el('div', { className: cat === 'rare' ? 'track rare' : 'track' });
      if (cat === 'rare') track.append(el('div', { className: 'note' }, ['One of each · fixed price · no track']));
      for (let i = 0; i < (cat === 'rare' ? 0 : TECH_TRACK_VP.length - 1); i++) {
        const filled = i < owned.length;
        const slot = el('div', { className: `slot${filled ? ' filled' : ''}${i === owned.length ? ' next' : ''}`, title: filled ? TECHS[owned[i]!]!.name : `Next tech here costs ${TECH_DISCOUNT[Math.min(i, TECH_DISCOUNT.length - 1)]} less` });
        const off = TECH_DISCOUNT[Math.min(i, TECH_DISCOUNT.length - 1)] ?? 0;
        slot.append(filled ? style.mark : off ? `−${off}` : '·');
        const vp = TECH_TRACK_VP[i + 1] ?? 0;
        if (vp > 0) slot.append(el('span', { className: 'vp' }, [`${vp}VP`]));
        track.append(slot);
      }
      col.append(track);

      const ids = [...new Set([...v.techMarket, ...me.techs])].filter((id) => TECHS[id]?.category === cat);
      ids.sort((a, b) => Number(me.techs.includes(a)) - Number(me.techs.includes(b)) || techCost(a, me.techs) - techCost(b, me.techs));
      for (const id of ids) {
        const t = TECHS[id]!;
        const mine = me.techs.includes(id);
        const picked = this.picked.includes(id);
        const cost = techCost(id, picked ? [...me.techs, ...this.picked.slice(0, this.picked.indexOf(id))] : owned);
        const left = counts.get(id) ?? 0;
        const affordable = picked || me.storage.science - spent >= cost;
        const price = el('div', { className: 'price' }, mine ? ['✓'] : [`${cost}`]);
        if (!mine && cost < t.cost) price.append(el('s', {}, [`${t.cost}`]));
        const pips = el('div', { className: 'pips', title: `${left} left in the market` });
        for (let i = 0; i < left; i++) pips.append(el('i'));
        const card = el('div', { className: `tech${mine ? ' owned' : ''}${picked ? ' picked' : ''}${!mine && affordable && canResearch ? ' can' : ''}` }, [
          el('div', { className: 'head' }, [el('b', {}, [t.name]), price]),
          el('div', { className: 'text' }, [t.text]),
          el('div', { className: 'use' }, [techUse(id)]),
          pips,
        ]);
        if (!mine && left > 0) {
          const full = !picked && this.picked.length >= limit;
          const label = picked ? 'Unpick' : !affordable ? `Need ${cost} science` : limit > 1 ? 'Pick' : 'Research';
          const b = el('button', { type: 'button', textContent: label, disabled: !canResearch || !affordable || full });
          b.addEventListener('click', () => {
            if (limit === 1) {
              this.send({ type: 'research', tech: id });
              this.close();
              return;
            }
            this.picked = picked ? this.picked.filter((x) => x !== id) : [...this.picked, id];
            this.render();
          });
          card.append(b);
        }
        col.append(card);
      }
      if (ids.length === 0) col.append(el('div', { className: 'empty' }, ['Nothing on the market.']));
      cols.append(col);
    }
    $('#research-intro', this.root).textContent = canResearch
      ? `You have ${me.storage.science} science. Pick ${limit > 1 ? `up to ${limit} techs` : 'one tech'}: every tech in a branch makes the next one there cheaper, and 4+ in one branch scores VP.`
      : 'The tech market. You can research on your turn.';
    const footer = $('#research-footer', this.root);
    footer.replaceChildren();
    if (limit > 1 && canResearch) {
      const go = el('button', { type: 'button', textContent: this.picked.length ? `Research ${this.picked.length} for ${spent} science` : 'Pick up to 2 techs', disabled: this.picked.length === 0 });
      go.addEventListener('click', () => {
        const [tech, also] = this.picked;
        this.send(also ? { type: 'research', tech: tech!, also } : { type: 'research', tech: tech! });
        this.close();
      });
      footer.append(go);
    }
  }
}

/**
 * The shipyard: all three designs side by side. Click a slot, then a part from the tray;
 * sends one Upgrade action.
 */
export class UpgradeDialog extends Dialog {
  private draft: Blueprints | null = null;
  private original: Blueprints | null = null;
  private me: Player | null = null;
  private selected: { ship: ShipType; slot: number } | null = null;

  constructor(private send: (m: Move) => void) {
    super('upgrade-dialog');
    $('#upgrade-confirm', this.root).addEventListener('click', () => this.confirm());
    $('#upgrade-reset', this.root).addEventListener('click', () => {
      this.draft = structuredClone(this.original);
      this.render();
    });
  }

  open(me: Player) {
    this.me = me;
    this.original = structuredClone(me.blueprints);
    this.draft = structuredClone(me.blueprints);
    this.selected = { ship: 'interceptor', slot: me.blueprints.interceptor.findIndex((p) => p === null) };
    if (this.selected.slot < 0) this.selected.slot = 0;
    this.render();
    this.show();
  }

  private changes() {
    const out: { ship: ShipType; slot: number; part: string | null }[] = [];
    for (const t of SHIP_TYPES) {
      this.draft![t].forEach((part, slot) => {
        if (part !== this.original![t][slot]) out.push({ ship: t, slot, part });
      });
    }
    return out;
  }

  private chip(p: ShipPart, extra = ''): HTMLElement {
    const { role, badges } = partRole(p);
    return el('div', { className: `part ${role}${extra}`, title: p.name }, [
      el('b', {}, [p.name]),
      el('div', { className: 'badges' }, badges.map((b) => el('span', {}, [b]))),
    ]);
  }

  private render() {
    const me = this.me!;
    const box = $('#upgrade-blueprints', this.root);
    box.replaceChildren();
    for (const t of SHIP_TYPES) {
      const bp = this.draft![t];
      const st = blueprintStats(t, bp);
      const problem = blueprintProblem(t, bp, me.techs, me.ancientParts);
      const supply = bp.reduce((a, id) => a + Math.max(0, PARTS[id ?? '']?.energy ?? 0), SHIP_CLASSES[t].baseEnergy);
      const use = supply - st.energy;
      const meter = el('div', { className: `energy${st.energy < 0 ? ' over' : ''}`, title: `${use} of ${supply} energy used` }, [
        el('div', { className: 'fill' }),
        el('span', {}, [`⚡ ${use}/${supply}`]),
      ]);
      ($('.fill', meter) as HTMLElement).style.width = `${supply > 0 ? Math.min(100, (use / supply) * 100) : use > 0 ? 100 : 0}%`;
      const stats = el('div', { className: 'stats' }, [
        stat('Init', st.initiative),
        stat('Move', st.move),
        stat('Hull', st.hull),
        stat('Hit', `+${st.computer}`),
        stat('Shield', `−${st.shield}`),
        stat('Guns', st.cannons.length ? gunSummary(st.cannons) : '—'),
      ]);
      const slots = el('div', { className: `slots n${bp.length}` });
      bp.forEach((part, slot) => {
        const changed = part !== this.original![t][slot];
        const sel = this.selected?.ship === t && this.selected.slot === slot;
        const p = part ? PARTS[part] : undefined;
        const cell = p ? this.chip(p, `${changed ? ' changed' : ''}${sel ? ' selected' : ''}`) : el('div', { className: `part empty${changed ? ' changed' : ''}${sel ? ' selected' : ''}` }, ['empty']);
        cell.addEventListener('click', () => {
          this.selected = { ship: t, slot };
          this.render();
        });
        slots.append(cell);
      });
      box.append(
        el('div', { className: `bp${this.selected?.ship === t ? ' active' : ''}` }, [
          el('div', { className: 'bp-head' }, [
            el('img', { src: `/art/ship-${t}.png`, alt: '' }),
            el('h3', {}, [SHIP_CLASSES[t].name]),
            meter,
          ]),
          stats,
          slots,
          el('div', { className: 'problem' }, [problem ?? '']),
        ]),
      );
    }

    // The parts tray: everything you can fit, by role.
    const tray = $('#upgrade-tray', this.root);
    tray.replaceChildren();
    const sel = this.selected;
    tray.append(el('div', { className: 'tray-title' }, [sel ? `Fit into ${SHIP_CLASSES[sel.ship].name} slot ${sel.slot + 1}:` : 'Pick a slot above.']));
    const available = Object.values(PARTS).filter((p) => (p.ancient ? me.ancientParts.includes(p.id) : !p.tech || me.techs.includes(p.tech)));
    const parts = el('div', { className: 'tray' });
    const clear = el('div', { className: 'part empty clear' }, ['Remove part']);
    clear.addEventListener('click', () => this.fit(null));
    parts.append(clear);
    for (const p of available) {
      const c = this.chip(p, p.ancient ? ' ancient' : '');
      c.addEventListener('click', () => this.fit(p.id));
      parts.append(c);
    }
    tray.append(parts);

    const placed = this.changes().filter((c) => c.part !== null).length;
    const limit = activationsFor(me, 'upgrade');
    const ancient = ancientPartsProblem(this.draft!, me.ancientParts);
    const valid = SHIP_TYPES.every((t) => !blueprintProblem(t, this.draft![t], me.techs, me.ancientParts)) && !ancient;
    $('#upgrade-count', this.root).textContent = `${placed}/${limit} new part${limit === 1 ? '' : 's'}${me.passed ? ' (reaction)' : ''}`;
    $('#upgrade-count', this.root).classList.toggle('over', placed > limit);
    this.status(ancient ?? (placed > limit ? `Only ${limit} new part${limit === 1 ? '' : 's'} per ${me.passed ? 'reaction' : 'Upgrade'}.` : ''));
    ($('#upgrade-confirm', this.root) as HTMLButtonElement).disabled = placed > limit || !valid || this.changes().length === 0;
  }

  private fit(part: string | null) {
    if (!this.selected) return;
    const { ship, slot } = this.selected;
    this.draft![ship][slot] = part;
    // Move on to the next empty slot in the same design, for quick fitting.
    const next = this.draft![ship].findIndex((p, i) => i > slot && p === null);
    if (part && next >= 0) this.selected = { ship, slot: next };
    this.render();
  }

  private confirm() {
    const changes = this.changes();
    if (changes.length === 0) return;
    this.send({ type: 'upgrade', changes });
    this.close();
  }
}

function stat(label: string, value: string | number): HTMLElement {
  return el('div', { className: 'stat' }, [el('small', {}, [label]), el('b', {}, [String(value)])]);
}

/** Cannons as dice: "2×1" for two 1-damage cannons, "1+2" when they differ. */
function gunSummary(cannons: number[]): string {
  const counts = new Map<number, number>();
  for (const d of cannons) counts.set(d, (counts.get(d) ?? 0) + 1);
  return [...counts].map(([d, n]) => (n > 1 ? `${n}×${d}` : `${d}`)).join('+');
}

/** Colour and mark for each species, used in the lobby and next to player names. */
export const SPECIES_STYLE: Record<SpeciesId, { color: string; mark: string }> = {
  terran: { color: '#8fb3ff', mark: '◎' },
  vael: { color: '#e8c547', mark: '◆' },
  hydrel: { color: '#5aa8e8', mark: '❖' },
  sylvan: { color: '#5fc46a', mark: '✿' },
  draco: { color: '#b48cff', mark: '☾' },
  mechanon: { color: '#b7c0d2', mark: '⚙' },
  kharr: { color: '#e5605a', mark: '⚔' },
};

/** Pick a species in the lobby. */
export class SpeciesDialog extends Dialog {
  constructor(private send: (m: Move) => void) {
    super('species-dialog');
  }

  open(v: PlayerView) {
    const grid = $('#species-grid', this.root);
    grid.replaceChildren();
    const me = v.players.find((p) => p.id === v.you);
    for (const id of SPECIES_IDS) {
      const sp = SPECIES[id];
      const style = SPECIES_STYLE[id];
      const takenBy = id === 'terran' ? undefined : v.players.find((p) => p.species === id && p.id !== v.you);
      const mine = me?.species === id;
      const card = el('div', { className: `species${mine ? ' mine' : ''}${takenBy ? ' taken' : ''}` }, [
        el('div', { className: 'emblem' }, [style.mark]),
        el('b', {}, [sp.name]),
        el('div', { className: 'tagline' }, [sp.tagline]),
        el('ul', {}, sp.traits.map((t) => el('li', {}, [t]))),
      ]);
      card.style.setProperty('--sp', style.color);
      if (takenBy) card.append(el('div', { className: 'who' }, [`Taken by ${takenBy.name}`]));
      else if (mine) card.append(el('div', { className: 'who' }, ['Your species']));
      else {
        card.addEventListener('click', () => {
          this.send({ type: 'chooseSpecies', species: id });
          this.close();
        });
      }
      grid.append(card);
    }
    this.show();
  }
}

/** Standing battle orders: battles run on their own at the end of the round. */
export class OrdersDialog extends Dialog {
  private orders: CombatOrders = { ...DEFAULT_ORDERS };

  constructor(private send: (m: Move) => void) {
    super('orders-dialog');
    $('#orders-save', this.root).addEventListener('click', () => {
      this.send({ type: 'setOrders', orders: this.orders });
      this.close();
    });
  }

  open(me: Player) {
    this.orders = ordersOf(me);
    this.render();
    this.show();
  }

  private render() {
    const groups: { key: keyof CombatOrders; title: string; options: [CombatOrders[keyof CombatOrders], string, string][] }[] = [
      {
        key: 'target',
        title: 'Who your ships shoot',
        options: [
          ['smart', 'Smart', 'Finish off any ship a hit can destroy, otherwise the most valuable one.'],
          ['weakest', 'Weakest first', 'The most damaged ship: thin out their numbers fast.'],
          ['biggest', 'Biggest first', 'Always the most valuable ship, to break their main punch.'],
        ],
      },
      {
        key: 'retreat',
        title: 'When to retreat',
        options: [
          ['never', 'Never', 'Fight to the last ship.'],
          ['outgunned', 'When outgunned', 'Pull out after a round if the enemy is clearly stronger.'],
          ['firstLoss', 'After the first loss', 'Pull out once you lose a ship.'],
        ],
      },
      {
        key: 'claim',
        title: 'After the fighting',
        options: [
          [true, 'Take empty sectors', 'Ships alone in an empty sector take control of it (uses a disc).'],
          [false, 'Leave them', 'Keep your discs; take sectors with Influence instead.'],
        ],
      },
    ];
    const box = $('#orders-groups', this.root);
    box.replaceChildren();
    for (const g of groups) {
      const row = el('div', { className: 'seg' });
      for (const [value, label, help] of g.options) {
        const on = this.orders[g.key] === value;
        const b = el('button', { type: 'button', className: on ? 'on' : '', title: help }, [el('b', {}, [label]), el('small', {}, [help])]);
        b.addEventListener('click', () => {
          (this.orders as unknown as Record<string, unknown>)[g.key] = value;
          this.render();
        });
        row.append(b);
      }
      box.append(el('h3', {}, [g.title]), row);
    }
  }
}
