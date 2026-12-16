import {
  PARTS,
  SHIP_CLASSES,
  SHIP_TYPES,
  TECHS,
  TECH_CATEGORIES,
  blueprintProblem,
  blueprintStats,
  techCost,
  type Blueprints,
  type Move,
  type Player,
  type PlayerView,
  type ShipType,
} from '@eclipsed/rules';

const $ = <T extends HTMLElement>(sel: string, root: ParentNode = document) => root.querySelector(sel) as T;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, children: (Node | string)[] = []): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  Object.assign(e, props);
  for (const c of children) e.append(c);
  return e;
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

/** The tech market, with your price for each tech. */
export class ResearchDialog extends Dialog {
  constructor(private send: (m: Move) => void) {
    super('research-dialog');
  }

  open(v: PlayerView, me: Player, canResearch: boolean) {
    const cols = $('#research-cols', this.root);
    cols.replaceChildren();
    const counts = new Map<string, number>();
    for (const id of v.techMarket) counts.set(id, (counts.get(id) ?? 0) + 1);
    for (const cat of TECH_CATEGORIES) {
      const owned = me.techs.filter((id) => TECHS[id]?.category === cat).length;
      const col = el('div', { className: 'tech-col' }, [el('h3', {}, [`${cat} (you have ${owned})`])]);
      const ids = [...new Set([...v.techMarket, ...me.techs])].filter((id) => TECHS[id]?.category === cat).sort();
      for (const id of ids) {
        const t = TECHS[id]!;
        const mine = me.techs.includes(id);
        const cost = techCost(id, me.techs);
        const affordable = me.storage.science >= cost;
        const card = el('div', { className: `tech${mine ? ' owned' : ''}` }, [
          el('b', {}, [t.name]),
          el('div', { className: 'meta' }, [mine ? 'Researched' : `${cost} science${cost < t.cost ? ` (was ${t.cost})` : ''} · ${counts.get(id) ?? 0} left`]),
          el('div', {}, [t.text]),
        ]);
        if (!mine && counts.get(id)) {
          const b = el('button', { type: 'button', textContent: 'Research', disabled: !canResearch || !affordable });
          b.style.marginTop = '6px';
          b.addEventListener('click', () => {
            this.send({ type: 'research', tech: id });
            this.close();
          });
          card.append(b);
        }
        col.append(card);
      }
      cols.append(col);
    }
    $('#research-intro', this.root).textContent = canResearch
      ? `You have ${me.storage.science} science. Pick one tech: each one you own in a category makes the next there cheaper, and 4+ in one category scores VP.`
      : 'The tech market. You can research on your turn.';
    this.show();
  }
}

/** Edit all three blueprints; sends one Upgrade action. */
export class UpgradeDialog extends Dialog {
  private draft: Blueprints | null = null;
  private original: Blueprints | null = null;
  private me: Player | null = null;

  constructor(private send: (m: Move) => void) {
    super('upgrade-dialog');
    $('#upgrade-confirm', this.root).addEventListener('click', () => this.confirm());
  }

  open(me: Player) {
    this.me = me;
    this.original = structuredClone(me.blueprints);
    this.draft = structuredClone(me.blueprints);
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

  private render() {
    const me = this.me!;
    const box = $('#upgrade-blueprints', this.root);
    box.replaceChildren();
    const available = Object.values(PARTS).filter((p) => !p.tech || me.techs.includes(p.tech));
    for (const t of SHIP_TYPES) {
      const bp = this.draft![t];
      const st = blueprintStats(t, bp);
      const problem = blueprintProblem(t, bp, me.techs);
      const summary = `init ${st.initiative} · move ${st.move} · hull ${st.hull} · computer +${st.computer} · shield −${st.shield} · cannons ${st.cannons.length ? st.cannons.join('+') : 'none'} · energy ${st.energy >= 0 ? '+' : ''}${st.energy}`;
      const slots = el('div', { className: 'slots' });
      bp.forEach((part, slot) => {
        const sel = el('select', { className: part !== this.original![t][slot] ? 'changed' : '' });
        sel.append(el('option', { value: '', textContent: '— empty —' }));
        for (const p of available) {
          const energy = p.energy > 0 ? `+${p.energy}⚡` : p.energy < 0 ? `${p.energy}⚡` : '';
          sel.append(el('option', { value: p.id, textContent: `${p.name} ${energy}`.trim(), selected: p.id === part }));
        }
        sel.addEventListener('change', () => {
          this.draft![t][slot] = sel.value || null;
          this.render();
        });
        slots.append(sel);
      });
      box.append(
        el('div', { className: 'bp' }, [
          el('h3', {}, [SHIP_CLASSES[t].name, el('span', {}, [summary])]),
          slots,
          ...(problem ? [el('div', { className: 'problem' }, [problem])] : []),
        ]),
      );
    }
    const placed = this.changes().filter((c) => c.part !== null).length;
    const limit = me.passed ? 1 : 2;
    $('#upgrade-count', this.root).textContent = `${placed}/${limit} new part${limit === 1 ? '' : 's'} placed${me.passed ? ' (reaction)' : ''}`;
    const valid = SHIP_TYPES.every((t) => !blueprintProblem(t, this.draft![t], me.techs));
    ($('#upgrade-confirm', this.root) as HTMLButtonElement).disabled = placed > limit || !valid || this.changes().length === 0;
  }

  private confirm() {
    const changes = this.changes();
    if (changes.length === 0) return;
    this.send({ type: 'upgrade', changes });
    this.close();
  }
}
