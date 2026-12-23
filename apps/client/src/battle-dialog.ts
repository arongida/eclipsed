import {
  NPC_STATS,
  SHIP_CLASSES,
  combatWaiting,
  dieTargets,
  hitsOn,
  isNpc,
  retreatOptions,
  ringOf,
  roman,
  shipStats,
  suggestTargets,
  type BattleDie,
  type BattleReport,
  type CombatChoice,
  type Fight,
  type Hex,
  type Move,
  type PlayerView,
  type ShipType,
} from '@eclipsed/rules';
import { $, Dialog, el } from './dialogs';
import { sound } from './sound';
import { PLAYER_COLORS, css } from './theme';

const PIPS = ['⚀', '⚁', '⚂', '⚃', '⚄', '⚅'];
/** Die colours by the damage they do. */
const DIE_CLASS: Record<number, string> = { 1: 'd1', 2: 'd2', 3: 'd3', 4: 'd4' };

const same = (a: Hex, b: Hex) => a.q === b.q && a.r === b.r;
const keyOf = (h: Hex) => `${h.q},${h.r}`;
export const kindName = (kind: string): string => (kind in NPC_STATS ? NPC_STATS[kind as 'ancient'].name : (SHIP_CLASSES[kind as ShipType]?.name ?? kind));

interface ShipState {
  damage: number;
  gone: 'destroyed' | 'left' | null;
  leaving: boolean;
}

/** What a report's events have done to each ship so far. */
export function shipStates(report: BattleReport, fight?: Fight): Map<string, ShipState> {
  const out = new Map<string, ShipState>();
  for (const side of report.sides) for (const s of side.ships) out.set(s.id, { damage: s.damage ?? 0, gone: null, leaving: false });
  for (const e of report.events) {
    if (e.kind === 'shot' && e.target) {
      const t = out.get(e.target);
      if (!t) continue;
      t.damage += e.damage;
      if (e.destroyed) t.gone = 'destroyed';
    } else if (e.kind === 'leaving' || e.kind === 'retreat') {
      for (const id of e.ships) {
        const t = out.get(id);
        if (!t) continue;
        t.leaving = e.kind === 'leaving';
        if (e.kind === 'retreat') t.gone = 'left';
      }
    }
  }
  // While it is being fought, the fight itself knows best: repairs aren't events.
  if (fight && report.live) for (const [id, t] of out) if (!t.gone) t.damage = fight.damage[id] ?? 0;
  return out;
}

/**
 * The battle table: both fleets, the dice you rolled, and the decision you have to make.
 * Every battle of the round has a tab; the ones waiting for you are marked.
 */
export class BattleDialog extends Dialog {
  private v: PlayerView | null = null;
  private tab = '';
  /** Where each of my dice goes, and which one a click on a ship aims. */
  private aim: (string | null)[] = [];
  private die = 0;
  private diceKey = '';
  /** Cubes picked to destroy. */
  private cubes: number[] = [];
  /** Events already shown, per battle, so new ones can flash and make a sound. */
  private seen = new Map<string, number>();
  /** A decision is on its way to the server. */
  private sent = false;

  constructor(private send: (m: Move) => void) {
    super('battle-dialog');
  }

  /** Open the battle table, on `at` or on whatever needs you most. */
  open(v: PlayerView, at?: Hex) {
    this.v = v;
    this.tab = at ? keyOf(at) : '';
    // What happened before you opened it isn't news.
    this.seen.clear();
    this.sent = false;
    this.render();
    this.show();
  }

  update(v: PlayerView) {
    this.v = v;
    this.sent = false;
    if (this.isOpen) this.render();
  }

  /** The server refused a decision: let the player try again. */
  refused(message: string) {
    this.sent = false;
    if (!this.isOpen) return;
    this.render();
    this.status(message);
  }

  private act(m: Move) {
    if (this.sent) return;
    this.sent = true;
    sound.play('click');
    this.send(m);
  }

  private who(owner: string): string {
    if (isNpc(owner)) return `${NPC_STATS[owner].name}s`;
    return owner === this.v!.you ? 'You' : (this.v!.players.find((p) => p.id === owner)?.name ?? 'Someone');
  }
  private whose(owner: string): string {
    if (isNpc(owner)) return 'the';
    return owner === this.v!.you ? 'your' : `${this.who(owner)}'s`;
  }
  private color(owner: string): string {
    const p = this.v!.players.find((x) => x.id === owner);
    return p ? css(PLAYER_COLORS[p.color]) : '#9aa3b5';
  }
  private place(h: Hex): string {
    const sec = this.v!.sectors.find((x) => same(x, h));
    if (!sec) return 'a sector';
    if (sec.kind === 'center') return 'the Galactic Center';
    if (sec.kind === 'home') return `${sec.owner ? this.whose(sec.owner) : 'a'} home sector`;
    return `a ring ${roman(ringOf(sec))} sector (${sec.vp} VP)`;
  }

  private needsMe(key: string): boolean {
    const v = this.v!;
    return (
      !!v.combat?.fights.some((f) => keyOf(f) === key && f.waiting?.playerId === v.you) ||
      !!v.combat?.choices.some((c) => keyOf(c) === key && c.playerId === v.you)
    );
  }

  private render() {
    const v = this.v!;
    // Every place with a battle or a decision this round; mine first.
    const places = new Map<string, Hex>();
    for (const x of [...v.battles, ...(v.combat?.choices ?? [])]) places.set(keyOf(x), { q: x.q, r: x.r });
    const mine = (k: string) => v.battles.some((b) => keyOf(b) === k && b.sides.some((s) => s.owner === v.you)) || !!v.combat?.choices.some((c) => keyOf(c) === k && c.playerId === v.you);
    const keys = [...places.keys()].sort((a, b) => Number(this.needsMe(b)) - Number(this.needsMe(a)) || Number(mine(b)) - Number(mine(a)));
    if (keys.length === 0) {
      this.close();
      return;
    }
    const fight = () => v.combat?.fights.find((f) => keyOf(f) === this.tab && !f.done);
    // Move on once this one is over and another needs me.
    if (!places.has(this.tab) || (!this.needsMe(this.tab) && !fight() && this.needsMe(keys[0]!))) this.tab = keys[0]!;
    const at = places.get(this.tab)!;
    const f = fight();
    const report = f ? v.battles[f.report] : v.battles.filter((b) => same(b, at)).at(-1);
    const choice = v.combat?.choices.find((c) => same(c, at));

    $('#battle-title', this.root).textContent = `Battle for ${this.place(at)}`;
    const tabs = $('#battle-tabs', this.root);
    tabs.replaceChildren(
      ...(keys.length > 1
        ? keys.map((k, i) => {
            const b = el('button', { type: 'button', className: `${k === this.tab ? 'on' : ''}${this.needsMe(k) ? ' needs' : ''}` }, [`${i + 1}. ${this.needsMe(k) ? 'Your move' : v.combat?.fights.some((x) => keyOf(x) === k && !x.done) ? 'Fighting' : 'Over'}`]);
            b.addEventListener('click', () => {
              this.tab = k;
              this.render();
            });
            return b;
          })
        : []),
    );

    const w = f?.waiting;
    const aiming = w?.step === 'assign' && w.playerId === v.you ? w : null;
    const diceKey = aiming ? `${this.tab}|${f!.report}|${f!.round}|${f!.at}` : '';
    if (diceKey !== this.diceKey) {
      this.diceKey = diceKey;
      this.aim = aiming ? suggestTargets(v, f!) : [];
      this.die = Math.max(0, this.aim.findIndex((t) => t !== null));
    }

    const hurt = this.playNew(report);
    const sides = $('#battle-sides', this.root);
    sides.replaceChildren(...(report ? this.drawSides(report, f, aiming ? aiming.dice : null, hurt) : []));
    const box = $('#battle-decision', this.root);
    box.replaceChildren(...(choice ? this.drawChoice(choice) : f ? this.drawFight(f, aiming?.dice ?? null) : report ? this.drawOutcome(report) : []));
    box.classList.toggle('mine', this.needsMe(this.tab));
    this.drawLog(report);
    this.status('');
  }

  /** Sounds for what's new in this battle, and the ships that were just hit. */
  private playNew(report?: BattleReport): Set<string> {
    const hurt = new Set<string>();
    if (!report) return hurt;
    const key = String(this.v!.battles.indexOf(report));
    const from = this.seen.get(key) ?? (report.live && this.seen.size ? 0 : report.events.length);
    this.seen.set(key, report.events.length);
    let n = 0;
    for (const e of report.events.slice(from)) {
      if (e.kind !== 'shot') continue;
      if (e.target) hurt.add(e.target);
      if (n < 6) {
        sound.play('laser', n * 0.16);
        sound.play(e.hit ? (e.destroyed ? 'explode' : 'hit') : 'miss', n * 0.16 + 0.12);
      }
      n++;
    }
    return hurt;
  }

  private drawSides(report: BattleReport, f: Fight | undefined, dice: BattleDie[] | null, hurt: Set<string>): HTMLElement[] {
    const v = this.v!;
    const states = shipStates(report, f);
    const aimed = new Map<string, number>();
    dice?.forEach((d, i) => {
      const t = this.aim[i];
      if (t) aimed.set(t, (aimed.get(t) ?? 0) + d.damage);
    });
    const legal = dice?.[this.die] ? dieTargets(v, f!, dice[this.die]!, v.you!) : [];
    const acting = f?.waiting ? { owner: f.waiting.playerId, kind: f.waiting.kind } : null;
    // The computer bonus my dice are using, so enemies can show what hits them.
    const shooter = v.ships.find((x) => x.owner === v.you && f?.waiting?.playerId === v.you && same(x, f) && (x.type ?? x.owner) === f.waiting!.kind);
    const computer = shooter ? shipStats(v, shooter).computer : null;
    // My fleet on the left when I'm in it.
    const sides = [...report.sides].sort((a, b) => Number(b.owner === v.you) - Number(a.owner === v.you));
    return sides.map((side) => {
      const def = report.sides[0] === side;
      const cards = side.ships.map((s) => {
        const st = states.get(s.id)!;
        const live = v.ships.find((x) => x.id === s.id);
        const stats = live && f ? shipStats(v, live) : null;
        const total = s.hull + 1;
        const hits = aimed.get(s.id) ?? 0;
        const doomed = !st.gone && hits > 0 && st.damage + hits >= total;
        const pips = Array.from({ length: total }, (_, i) => el('i', { className: i < st.damage || st.gone === 'destroyed' ? 'lost' : i < st.damage + hits ? 'aimed' : '' }));
        const facts: string[] = [];
        if (stats && !st.gone) {
          facts.push(`init ${stats.initiative}`);
          if (side.owner !== v.you && computer !== null) facts.push(`hit on ${hitsOn(computer, stats.shield)}${hitsOn(computer, stats.shield) < 6 ? '+' : ''}`);
          else if (stats.shield) facts.push(`shield −${stats.shield}`);
        }
        const tag = st.gone === 'destroyed' ? 'Destroyed' : st.gone === 'left' ? 'Got away' : doomed ? 'Will be destroyed' : st.leaving ? 'Retreating' : '';
        const can = legal.includes(s.id);
        const img = el('span', { className: 'ship-img' });
        img.style.setProperty('--img', `url(/art/ship-${s.kind}.png)`);
        const card = el(
          'button',
          {
            type: 'button',
            disabled: !can,
            className: `bship${st.gone ? ' gone' : ''}${can ? ' can' : ''}${this.aim[this.die] === s.id && dice ? ' picked' : ''}${acting && acting.owner === side.owner && acting.kind === s.kind && !st.gone ? ' acting' : ''}${hurt.has(s.id) ? ' hurt' : ''}`,
          },
          [img, el('span', { className: 'what' }, [el('b', {}, [kindName(s.kind)]), el('span', { className: 'pips', title: `${Math.max(0, total - st.damage)} of ${total} hits left` }, pips), el('small', {}, [tag || facts.join(' · ')])])],
        );
        if (tag) card.classList.add(st.gone === 'destroyed' || doomed ? 'bad' : 'away');
        if (can) {
          card.addEventListener('click', () => {
            this.aim[this.die] = s.id;
            sound.play('click');
            // On to the next die that has a choice.
            const n = this.aim.length;
            for (let k = 1; k <= n; k++) {
              const j = (this.die + k) % n;
              if (this.aim[j] !== null) {
                this.die = j;
                break;
              }
            }
            this.render();
          });
        }
        return card;
      });
      const head = el('h3', {}, [this.who(side.owner), el('small', {}, [def ? ' defending' : ' attacking'])]);
      const col = el('div', { className: 'bside' }, [head, el('div', { className: 'bships' }, cards)]);
      col.style.setProperty('--own', this.color(side.owner));
      return col;
    });
  }

  private finishButton(at: Hex): HTMLElement {
    const b = el('button', { type: 'button', className: 'quiet', title: 'Your battle orders decide the rest of this battle.' }, ['Finish on my orders']);
    b.addEventListener('click', () => this.act({ type: 'battleAuto', q: at.q, r: at.r }));
    return b;
  }

  private drawFight(f: Fight, dice: BattleDie[] | null): HTMLElement[] {
    const v = this.v!;
    const w = f.waiting;
    const at = { q: f.q, r: f.r };
    if (!w) return [];
    const when = f.round === 0 ? 'Missiles' : `Round ${f.round}`;
    if (w.playerId !== v.you) {
      const inIt = f.attacker === v.you || f.defender === v.you;
      return [
        el('p', {}, [`${when}: waiting for ${this.who(w.playerId)} to ${w.step === 'assign' ? 'aim' : 'decide with'} their ${kindName(w.kind)}${w.step === 'assign' ? ' dice' : 's'}.`]),
        ...(inIt && !f.auto.includes(v.you!) ? [el('div', { className: 'row' }, [this.finishButton(at)])] : []),
      ];
    }
    const mine = v.ships.filter((x) => same(x, f) && x.owner === v.you && x.type === w.kind);
    const name = `${kindName(w.kind)}${mine.length === 1 ? '' : 's'}`;

    if (dice) {
      const tray = el('div', { className: 'bdice' }, dice.map((d, i) => {
        const target = this.aim[i];
        const b = el('button', { type: 'button', disabled: target === null, className: `die ${DIE_CLASS[d.damage] ?? 'd1'}${i === this.die && target !== null ? ' on' : ''}${target === null ? ' miss' : ''}`, title: target === null ? 'Misses' : `${d.damage} damage` }, [el('b', {}, [PIPS[d.roll - 1] ?? String(d.roll)]), el('small', {}, [target === null ? 'miss' : `${d.damage} dmg`])]);
        b.addEventListener('click', () => {
          this.die = i;
          this.render();
        });
        return b;
      }));
      const fire = el('button', { type: 'button' }, ['Confirm targets']);
      fire.addEventListener('click', () => this.act({ type: 'battleAssign', ...at, targets: [...this.aim] }));
      return [
        el('p', {}, [el('b', {}, [`${when}: your ${name} rolled.`]), ' Pick a die, then the ship it should hit. Targets are filled in from your orders to start with.']),
        tray,
        el('div', { className: 'row' }, [fire, this.finishButton(at)]),
      ];
    }

    const stats = mine[0] ? shipStats(v, mine[0]) : null;
    // Ships without guns may still stand their ground.
    const guns = stats?.cannons.length ?? 0;
    const attack = el('button', { type: 'button' }, [guns ? `Attack: roll ${guns * mine.length} ${guns * mine.length === 1 ? 'die' : 'dice'}` : 'Hold position']);
    attack.addEventListener('click', () => this.act({ type: 'battleAttack', ...at }));
    const exits = stats && stats.move > 0 ? retreatOptions(v, f, v.you!) : [];
    const leave = exits.map((x) => {
      const b = el('button', { type: 'button', className: 'quiet' }, [`Retreat to ${this.place(x)}`]);
      b.addEventListener('click', () => this.act({ type: 'battleRetreat', ...at, to: { q: x.q, r: x.r } }));
      return b;
    });
    return [
      el('p', {}, [
        el('b', {}, [`${when}: your ${mine.length > 1 ? `${mine.length} ` : ''}${name} ${mine.length === 1 ? 'acts' : 'act'}.`]),
        exits.length ? ' Ships that retreat leave the next time they act, and can be shot until then.' : stats && stats.move > 0 ? ' There is no safe sector of yours next door to retreat to.' : ' They have no drive, so they stay.',
      ]),
      el('div', { className: 'row' }, [attack, ...leave, this.finishButton(at)]),
    ];
  }

  private drawChoice(c: CombatChoice): HTMLElement[] {
    const v = this.v!;
    const at = { q: c.q, r: c.r };
    if (c.playerId !== v.you) return [el('p', {}, [`${this.who(c.playerId)} won and is deciding ${c.kind === 'claim' ? 'whether to take the sector' : 'which population to destroy'}.`])];
    const sec = v.sectors.find((x) => same(x, c))!;
    if (c.kind === 'claim') {
      const me = v.players.find((p) => p.id === v.you)!;
      const take = el('button', { type: 'button', disabled: me.discsOnTrack <= 0 }, ['Take the sector (1 disc)']);
      take.addEventListener('click', () => this.act({ type: 'claimSector', ...at, take: true }));
      const skip = el('button', { type: 'button', className: 'quiet' }, ['Leave it']);
      skip.addEventListener('click', () => this.act({ type: 'claimSector', ...at, take: false }));
      return [el('p', {}, [el('b', {}, ['The sector is yours for the taking.']), ` It is worth ${sec.vp} VP. The disc raises your upkeep.`]), el('div', { className: 'row' }, [take, skip])];
    }
    const cubes = sec.planets.flatMap((p, i) => (p.cube ? [{ i, cube: p.cube }] : []));
    this.cubes = this.cubes.filter((i) => cubes.some((x) => x.i === i)).slice(0, c.hits);
    const picks = cubes.map(({ i, cube }) => {
      const b = el('button', { type: 'button', className: `cube ${cube}${this.cubes.includes(i) ? ' on' : ''}` }, [cube]);
      b.addEventListener('click', () => {
        this.cubes = this.cubes.includes(i) ? this.cubes.filter((x) => x !== i) : [...this.cubes, i].slice(-c.hits);
        this.render();
      });
      return b;
    });
    const go = el('button', { type: 'button', disabled: this.cubes.length !== c.hits }, ['Destroy']);
    go.addEventListener('click', () => {
      const planets = [...this.cubes];
      this.cubes = [];
      this.act({ type: 'bombard', ...at, planets });
    });
    return [el('p', {}, [el('b', {}, [`Your ships hit ${this.whose(sec.owner!)} population ${c.hits === 1 ? 'once' : `${c.hits} times`}.`]), ` Pick ${c.hits} cube${c.hits === 1 ? '' : 's'} to destroy.`]), el('div', { className: 'row' }, picks), el('div', { className: 'row' }, [go])];
  }

  private drawOutcome(b: BattleReport): HTMLElement[] {
    const v = this.v!;
    const won = b.winner === null ? 'Nobody was left standing.' : b.winner === v.you ? 'You won the battle.' : `${this.who(b.winner)} won the battle.`;
    const draws = Object.entries(b.reputationDraws).filter(([, n]) => n > 0).map(([id, n]) => `${this.who(id)} ${v.combat ? 'will draw' : 'drew'} ${n} reputation tile${n === 1 ? '' : 's'}.`);
    const others = combatWaiting(v).filter((id) => id !== v.you).map((id) => this.who(id));
    const done = el('button', { type: 'button' }, ['Close']);
    done.addEventListener('click', () => this.close());
    return [el('p', {}, [el('b', {}, [won]), ` ${draws.join(' ')}${others.length ? ` The round goes on once ${others.join(' and ')} ${others.length === 1 ? 'has' : 'have'} decided.` : ''}`]), el('div', { className: 'row' }, [done])];
  }

  /** What happened so far, newest first. */
  private drawLog(report?: BattleReport) {
    const box = $('#battle-log', this.root);
    if (!report) {
      box.replaceChildren();
      return;
    }
    const find = (id: string) => {
      for (const s of report.sides) for (const x of s.ships) if (x.id === id) return `${this.whose(s.owner)} ${kindName(x.kind)}`;
      return 'a ship';
    };
    const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
    const lines = report.events.map((e) => {
      switch (e.kind) {
        case 'missiles':
          return el('li', { className: 'mark' }, ['Missiles']);
        case 'round':
          return el('li', { className: 'mark' }, [`Round ${e.n}`]);
        case 'leaving':
          return el('li', {}, [`${this.who(e.owner)} turned ${e.ships.length === 1 ? 'a ship' : `${e.ships.length} ships`} around to retreat.`]);
        case 'retreat':
          return el('li', {}, [`${e.ships.length === 1 ? 'A ship' : `${e.ships.length} ships`} of ${this.whose(e.owner).replace(/^your$/, 'yours').replace(/^the$/, 'theirs')} got away.`]);
        case 'shot':
          return el('li', { className: e.destroyed ? 'kill' : e.hit ? 'hit' : '' }, [`${PIPS[e.roll - 1] ?? e.roll} ${cap(find(e.shooter))} ${e.hit && e.target ? `hits ${find(e.target)} for ${e.damage}${e.destroyed ? ' and destroys it' : ''}` : 'misses'}.`]);
      }
    });
    box.replaceChildren(...lines.reverse());
  }
}
