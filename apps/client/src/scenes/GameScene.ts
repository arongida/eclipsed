import Phaser from 'phaser';
import {
  HEX_DIRECTIONS,
  MAP_RADIUS,
  RESOURCES,
  ROUNDS,
  TRADE_RATE,
  canAct,
  explorableZones,
  hexCorners,
  hexToPixel,
  incomePreview,
  influenceTargets,
  production,
  ringOf,
  roman,
  rotatedWormholes,
  scores,
  tile,
  upkeep,
  upkeepBalance,
  type Hex,
  type InfluenceStep,
  type Planet,
  type Player,
  type PlayerView,
  type Sector,
} from '@eclipsed/rules';
import type { GameConnection } from '../net';
import { ACCENT, CENTER_FILL, DANGER, EDGE, FONT, INK, MUTED, PLAYER_COLORS, RESOURCE_COLORS, RESOURCE_CSS, SECTOR_FILL, WORMHOLE } from '../theme';

const PANEL_WIDTH = 340;

type Mode = { kind: 'idle' } | { kind: 'explore' } | { kind: 'influence'; steps: InfluenceStep[] } | { kind: 'trade' };
type ButtonKind = 'primary' | 'secondary' | 'disabled';
type ButtonSpec = { label: string; onClick: () => void; kind?: ButtonKind };

const sameHex = (a: Hex, b: Hex) => a.q === b.q && a.r === b.r;

/**
 * The game screen: the galaxy on the left, your player board and actions on the right.
 * It only draws the latest view from the server and sends moves back; all rules live in @eclipsed/rules.
 */
export class GameScene extends Phaser.Scene {
  private view: PlayerView | null = null;
  private mode: Mode = { kind: 'idle' };
  private rotationIndex = 0;
  private stars!: Phaser.GameObjects.Graphics;
  private board!: Phaser.GameObjects.Container;
  private panel!: Phaser.GameObjects.Container;
  private popup!: Phaser.GameObjects.Container;
  private toast!: Phaser.GameObjects.Text;
  private size = 48;
  private origin = { x: 0, y: 0 };

  constructor(
    private connection: GameConnection,
    private openNotifications: (view: PlayerView) => void,
  ) {
    super('game');
  }

  create() {
    this.stars = this.add.graphics();
    this.board = this.add.container(0, 0);
    this.panel = this.add.container(0, 0);
    this.popup = this.add.container(0, 0).setDepth(5);
    this.toast = this.add
      .text(0, 0, '', { fontFamily: FONT, fontSize: '15px', color: '#05070d', backgroundColor: DANGER, padding: { x: 12, y: 8 } })
      .setDepth(10)
      .setVisible(false);

    this.connection.onView((v) => {
      if (v.pending?.tileId !== this.view?.pending?.tileId) this.rotationIndex = 0;
      this.view = v;
      // Leave a mode once it no longer applies (e.g. the turn moved on).
      const me = this.me();
      if (this.mode.kind !== 'trade' && (!me || !canAct(v, me.id))) this.mode = { kind: 'idle' };
      this.redraw();
    });
    this.connection.onError((message) => this.showToast(message));
    this.scale.on('resize', () => this.redraw());
    this.input.keyboard?.on('keydown-ESC', () => this.setMode({ kind: 'idle' }));
    this.redraw();
  }

  private me(): Player | undefined {
    return this.view?.players.find((p) => p.id === this.view?.you);
  }

  private setMode(mode: Mode) {
    this.mode = mode;
    this.redraw();
  }

  private send(move: Parameters<GameConnection['send']>[0]) {
    this.connection.send(move);
  }

  // ---- Drawing --------------------------------------------------------------------

  private redraw() {
    const { width, height } = this.scale;
    this.drawStars(width, height);
    this.board.removeAll(true);
    this.panel.removeAll(true);
    this.popup.removeAll(true);
    if (!this.view) return;
    const boardWidth = Math.max(240, width - PANEL_WIDTH);
    this.drawBoard(this.view, boardWidth, height);
    this.drawPanel(this.view, boardWidth, height);
  }

  private drawStars(width: number, height: number) {
    const g = this.stars.clear();
    const rnd = new Phaser.Math.RandomDataGenerator(['eclipsed']);
    for (let i = 0; i < (width * height) / 2500; i++) {
      g.fillStyle(0xffffff, rnd.realInRange(0.15, 0.7));
      g.fillCircle(rnd.between(0, width), rnd.between(0, height), rnd.realInRange(0.4, 1.4));
    }
  }

  private toScreen(h: Hex) {
    const p = hexToPixel(h, this.size);
    return { x: this.origin.x + p.x, y: this.origin.y + p.y };
  }

  private hexPolygon(size: number) {
    return hexCorners(0, 0, size).map((p) => new Phaser.Math.Vector2(p.x, p.y));
  }

  private drawBoard(v: PlayerView, width: number, height: number) {
    if (v.status === 'lobby') {
      this.board.add(
        this.add.text(width / 2, height / 2, 'Waiting for the host to start the game…', { fontFamily: FONT, fontSize: '20px', color: MUTED }).setOrigin(0.5),
      );
      return;
    }
    const span = MAP_RADIUS * 2 + 1;
    this.size = Math.min(width / (span * Math.sqrt(3) + 0.5), height / (span * 1.5 + 0.6), 70);
    this.origin = { x: width / 2, y: height / 2 };

    const me = this.me();
    const acting = !!me && canAct(v, me.id);

    if (acting && this.mode.kind === 'explore') {
      for (const z of explorableZones(v, me!.id)) this.drawZone(z, () => this.send({ type: 'explore', q: z.q, r: z.r }));
    }

    const resolvingUpkeep = !!me && v.phase === 'upkeep' && v.upkeepPending.includes(me.id);
    const influencing = acting && this.mode.kind === 'influence';
    const steps = this.mode.kind === 'influence' ? this.mode.steps : [];
    const targets = influencing ? influenceTargets(v, me!.id) : [];
    for (const sector of v.sectors) {
      const marked = steps.some((st) => (st.to !== 'track' && sameHex(st.to, sector)) || (st.from !== 'track' && sameHex(st.from, sector)));
      const isTarget = !marked && targets.some((t) => sameHex(t, sector));
      const isWithdraw = influencing && !marked && sector.owner === me!.id;
      if (resolvingUpkeep && sector.owner === me!.id) {
        this.drawSector(v, sector, { highlight: 'target', onClick: () => this.confirmGiveUp(me!, sector) });
        continue;
      }
      const onClick = influencing && steps.length < 2 && (isTarget || isWithdraw)
        ? () => {
            const at = { q: sector.q, r: sector.r };
            const step: InfluenceStep = isTarget ? { from: 'track', to: at } : { from: at, to: 'track' };
            this.setMode({ kind: 'influence', steps: [...steps, step] });
          }
        : undefined;
      this.drawSector(v, sector, { highlight: isTarget ? 'target' : marked ? 'chosen' : null, onClick });
    }

    // A freshly explored tile waiting to be placed.
    if (v.pending) {
      const rotations = v.pending.rotations;
      const rotation = rotations[this.rotationIndex % rotations.length] ?? 0;
      const t = tile(v.pending.tileId);
      this.drawSector(
        v,
        {
          q: v.pending.q,
          r: v.pending.r,
          kind: 'sector',
          tileId: t.id,
          rotation,
          vp: t.vp,
          wormholes: rotatedWormholes(t.id, rotation),
          planets: t.planets.map((p) => ({ ...p, cube: null })),
          owner: null,
          guarded: false,
        },
        { highlight: 'preview' },
      );
    }
  }

  private drawZone(z: Hex, onClick: () => void) {
    const { x, y } = this.toScreen(z);
    const size = this.size - 3;
    const g = this.add.graphics({ x, y });
    g.fillStyle(0xffffff, 0.05).fillPoints(this.hexPolygon(size), true);
    g.lineStyle(2, 0xffffff, 0.8).strokePoints(this.hexPolygon(size), true, true);
    const label = this.add
      .text(x, y, `Explore\n${roman(ringOf(z))}`, { fontFamily: FONT, fontSize: `${Math.max(9, Math.round(this.size * 0.22))}px`, color: INK, align: 'center', fontStyle: 'bold' })
      .setOrigin(0.5);
    this.board.add([g, label]);
    this.hexButton(x, y, size, onClick, g);
    this.tweens.add({ targets: g, alpha: { from: 1, to: 0.55 }, duration: 700, yoyo: true, repeat: -1 });
  }

  private hexButton(x: number, y: number, size: number, onClick: () => void, hover?: Phaser.GameObjects.Graphics) {
    const hit = this.add.zone(x, y, size * 2, size * 2);
    hit.setInteractive(new Phaser.Geom.Polygon(hexCorners(size, size, size)), Phaser.Geom.Polygon.Contains);
    hit.input!.cursor = 'pointer';
    hit.on('pointerdown', onClick);
    if (hover) {
      hit.on('pointerover', () => hover.setScale(1.04));
      hit.on('pointerout', () => hover.setScale(1));
    }
    this.board.add(hit);
  }

  private drawSector(v: PlayerView, s: Sector, opts: { highlight: 'target' | 'chosen' | 'preview' | null; onClick?: () => void }) {
    const { x, y } = this.toScreen(s);
    const size = this.size - 2;
    const owner = v.players.find((p) => p.id === s.owner);
    const g = this.add.graphics({ x, y });

    g.fillStyle(s.kind === 'center' ? CENTER_FILL : SECTOR_FILL, 0.95).fillPoints(this.hexPolygon(size), true);
    if (owner) g.fillStyle(PLAYER_COLORS[owner.color], 0.16).fillPoints(this.hexPolygon(size), true);

    // Wormholes: a half-disc on each edge that has one.
    const wr = Math.max(4, size * 0.13);
    s.wormholes.forEach((has, d) => {
      if (!has) return;
      const mid = hexToPixel(HEX_DIRECTIONS[d] as Hex, size);
      const mx = mid.x / 2;
      const my = mid.y / 2;
      const angle = Math.atan2(my, mx);
      g.fillStyle(WORMHOLE, 0.85);
      g.slice(mx, my, wr, angle + Math.PI / 2, angle - Math.PI / 2, false);
      g.fillPath();
    });

    const stroke =
      opts.highlight === 'target' ? { w: 3, c: 0xffffff, a: 0.95 }
      : opts.highlight === 'chosen' || opts.highlight === 'preview' ? { w: 4, c: 0xe8c547, a: 1 }
      : owner ? { w: 2.5, c: PLAYER_COLORS[owner.color], a: 0.9 }
      : { w: 1.5, c: EDGE, a: 1 };
    g.lineStyle(stroke.w, stroke.c, stroke.a).strokePoints(this.hexPolygon(size), true, true);
    this.board.add(g);

    if (owner) {
      const disc = this.add.graphics({ x, y: y - size * 0.55 });
      disc.fillStyle(PLAYER_COLORS[owner.color], 1).fillCircle(0, 0, size * 0.13);
      disc.lineStyle(1.5, 0x05070d, 0.8).strokeCircle(0, 0, size * 0.13);
      this.board.add(disc);
    }

    const fontSize = Math.max(9, Math.round(size * 0.2));
    if (s.kind === 'center') {
      this.board.add(this.add.text(x, y - size * 0.1, 'Galactic\nCenter', { fontFamily: FONT, fontSize: `${fontSize}px`, color: INK, align: 'center' }).setOrigin(0.5));
      this.board.add(this.add.text(x, y + size * 0.36, 'guarded', { fontFamily: FONT, fontSize: `${fontSize - 1}px`, color: MUTED }).setOrigin(0.5));
    }
    this.board.add(this.add.text(x + size * 0.45, y + size * 0.5, `${s.vp}`, { fontFamily: FONT, fontSize: `${fontSize}px`, color: ACCENT, fontStyle: 'bold' }).setOrigin(0.5));

    this.drawPlanets(v, s, x, y, size, owner);

    if (opts.onClick) this.hexButton(x, y, size, opts.onClick, g);
    if (opts.highlight === 'target' || opts.highlight === 'preview') {
      this.tweens.add({ targets: g, alpha: { from: 1, to: 0.65 }, duration: 700, yoyo: true, repeat: -1 });
    }
  }

  private drawPlanets(v: PlayerView, s: Sector, x: number, y: number, size: number, owner: Player | undefined) {
    const n = s.planets.length;
    if (n === 0) return;
    const me = this.me();
    const radius = size * 0.15;
    const spread = n === 1 ? 0 : size * 0.34;
    s.planets.forEach((planet, i) => {
      const a = -Math.PI / 2 + Math.PI / n + (i * 2 * Math.PI) / n;
      const px = x + spread * Math.cos(a);
      const py = y + 0.08 * size + spread * Math.sin(a) * 0.85;
      const g = this.add.graphics({ x: px, y: py });
      g.fillStyle(RESOURCE_COLORS[planet.type], 0.95).fillCircle(0, 0, radius);
      if (planet.advanced) g.lineStyle(2.5, 0x05070d, 1).strokeCircle(0, 0, radius * 0.55);
      if (planet.cube && owner) {
        const c = radius * 0.95;
        g.fillStyle(PLAYER_COLORS[owner.color], 1).fillRect(-c / 2, -c / 2, c, c);
        g.lineStyle(1, 0x05070d, 0.9).strokeRect(-c / 2, -c / 2, c, c);
      }
      this.board.add(g);

      const canSettle =
        !!me && v.status === 'playing' && s.owner === me.id && !me.passed && me.colonyShips > 0 && !planet.cube && !planet.advanced && this.mode.kind !== 'influence';
      if (canSettle) {
        g.lineStyle(2, 0xffffff, 1).strokeCircle(0, 0, radius + 3);
        const hit = this.add.zone(px, py, radius * 2.8, radius * 2.8).setInteractive({ useHandCursor: true });
        hit.on('pointerdown', () => this.settle(s, i, planet, px, py));
        this.board.add(hit);
      }
    });
  }

  private settle(s: Sector, index: number, planet: Planet, px: number, py: number) {
    if (planet.type !== 'wild') {
      this.send({ type: 'colonize', q: s.q, r: s.r, planet: index, cube: planet.type });
      return;
    }
    // A wild planet takes any cube: ask which.
    this.popup.removeAll(true);
    const bg = this.add.graphics();
    bg.fillStyle(0x0b1120, 0.97).fillRoundedRect(px - 90, py + 14, 180, 96, 8);
    bg.lineStyle(1, EDGE).strokeRoundedRect(px - 90, py + 14, 180, 96, 8);
    this.popup.add(bg);
    RESOURCES.forEach((r, i) => {
      const b = this.add.text(px - 78, py + 22 + i * 28, `Settle with ${r}`, { fontFamily: FONT, fontSize: '14px', color: RESOURCE_CSS[r] }).setInteractive({ useHandCursor: true });
      b.on('pointerdown', () => {
        this.popup.removeAll(true);
        this.send({ type: 'colonize', q: s.q, r: s.r, planet: index, cube: r });
      });
      this.popup.add(b);
    });
  }

  /** Ask before giving up a sector, and show what it would change. */
  private confirmGiveUp(me: Player, sector: Sector) {
    const after = structuredClone(me);
    for (const planet of sector.planets) if (planet.cube) after.populationOnTrack[planet.cube] += 1;
    after.discsOnTrack += 1;
    const lost = sector.planets.filter((p) => p.cube).length;
    const { x, y } = this.toScreen(sector);
    const w = 250;
    const h = 128;
    const left = Math.min(Math.max(8, x - w / 2), this.scale.width - PANEL_WIDTH - w - 8);
    const top = Math.min(y + this.size * 0.6, this.scale.height - h - 8);
    this.popup.removeAll(true);
    const bg = this.add.graphics();
    bg.fillStyle(0x0b1120, 0.97).fillRoundedRect(left, top, w, h, 8);
    bg.lineStyle(1, EDGE).strokeRoundedRect(left, top, w, h, 8);
    this.popup.add(bg);
    const balance = upkeepBalance(after);
    const lines = [
      `Give up this ${sector.vp} VP sector?`,
      `Its disc returns${lost ? ` and ${lost} cube${lost === 1 ? '' : 's'} go back to your tracks` : ''}.`,
      balance >= 0 ? `Upkeep would then be covered (${balance} money left).` : `You would still be ${-balance} money short.`,
    ];
    this.popup.add(this.add.text(left + 12, top + 10, lines.join('\n'), { fontFamily: FONT, fontSize: '13px', color: INK, wordWrap: { width: w - 24 }, lineSpacing: 4 }));
    const yes = this.add
      .text(left + 12, top + h - 40, 'Give it up', { fontFamily: FONT, fontSize: '14px', fontStyle: 'bold', color: '#05070d', backgroundColor: DANGER, padding: { x: 10, y: 6 } })
      .setInteractive({ useHandCursor: true });
    yes.on('pointerdown', () => {
      this.popup.removeAll(true);
      this.send({ type: 'abandonSector', q: sector.q, r: sector.r });
    });
    const no = this.add
      .text(left + 120, top + h - 40, 'Keep it', { fontFamily: FONT, fontSize: '14px', fontStyle: 'bold', color: INK, backgroundColor: '#1a2338', padding: { x: 10, y: 6 } })
      .setInteractive({ useHandCursor: true });
    no.on('pointerdown', () => this.popup.removeAll(true));
    this.popup.add([yes, no]);
  }

  // ---- Panel ------------------------------------------------------------------------

  private drawPanel(v: PlayerView, left: number, height: number) {
    const x = left + 18;
    const w = PANEL_WIDTH - 36;
    let y = 18;
    const bg = this.add.graphics();
    bg.fillStyle(0x0b1120, 0.94).fillRect(left, 0, PANEL_WIDTH, height);
    bg.lineStyle(1, EDGE).lineBetween(left, 0, left, height);
    this.panel.add(bg);

    const text = (t: string, size = 14, color = INK, bold = false) => {
      const obj = this.add.text(x, y, t, { fontFamily: FONT, fontSize: `${size}px`, color, fontStyle: bold ? 'bold' : 'normal', wordWrap: { width: w } });
      this.panel.add(obj);
      y += obj.height + 6;
      return obj;
    };
    const buttonRow = (buttons: ButtonSpec[]) => {
      let bx = x;
      let rowHeight = 0;
      for (const b of buttons) {
        const obj = this.button(bx, y, b.label, b.onClick, b.kind ?? 'primary');
        if (bx + obj.width > x + w && bx > x) {
          bx = x;
          y += rowHeight + 8;
          obj.setPosition(bx, y);
        }
        bx += obj.width + 8;
        rowHeight = Math.max(rowHeight, obj.height);
      }
      y += rowHeight + 10;
    };

    text('ECLIPSED', 20, INK, true);
    text(
      v.status === 'lobby' ? 'Lobby'
      : v.status === 'finished' ? 'Game over'
      : `Round ${v.round} of ${ROUNDS}${v.phase === 'upkeep' ? ' · upkeep' : ''} · sectors left: I ${v.stackCounts[1]}, II ${v.stackCounts[2]}, III ${v.stackCounts[3]}`,
      12,
      MUTED,
    );

    const sc = scores(v);
    for (const p of v.players) {
      const active = v.status === 'playing' && v.phase === 'actions' && p.seat === v.activeSeat;
      this.panel.add(this.add.graphics().fillStyle(PLAYER_COLORS[p.color], 1).fillCircle(x + 6, y + 9, 6));
      const status =
        v.status === 'lobby' ? (p.id === v.hostId ? 'host' : '')
        : v.phase === 'upkeep' ? (v.upkeepPending.includes(p.id) ? 'short on upkeep' : 'ready')
        : p.passed ? 'passed' : active ? 'playing' : '';
      this.panel.add(this.add.text(x + 18, y, `${p.name}${p.id === v.you ? ' (you)' : ''}`, { fontFamily: FONT, fontSize: '14px', color: INK, fontStyle: active ? 'bold' : 'normal' }));
      this.panel.add(
        this.add.text(x + w, y, [v.status === 'lobby' ? '' : `${sc[p.id] ?? 0} VP`, status].filter(Boolean).join(' · '), { fontFamily: FONT, fontSize: '13px', color: active ? ACCENT : MUTED }).setOrigin(1, 0),
      );
      y += 22;
    }
    y += 6;

    const me = this.me();
    if (v.status === 'lobby') {
      text('Send this link to your friends:', 13, MUTED);
      buttonRow([
        {
          label: 'Copy invite link',
          onClick: () => {
            void navigator.clipboard?.writeText(`${location.origin}${location.pathname}?game=${v.id}`);
            this.showToast('Link copied.', '#5fc46a');
          },
        },
      ]);
      if (me && me.id === v.hostId) {
        const enough = v.players.length >= 2;
        buttonRow([{ label: enough ? 'Start game' : 'Need 2+ players', onClick: () => this.send({ type: 'start' }), kind: enough ? 'primary' : 'disabled' }]);
      }
      if (!me) text('The lobby is full or closed; you are watching.', 13, MUTED);
    }

    if (me && v.status !== 'lobby') y = this.drawPlayerBoard(me, x, y, w);

    if (v.status === 'playing' && me && v.phase === 'upkeep') {
      if (v.upkeepPending.includes(me.id)) {
        const short = -upkeepBalance(me);
        text(
          `Upkeep: you are ${short} money short. Trade resources into money, or click one of your sectors on the map to give it up. The next round starts when everyone can pay.`,
          13,
          DANGER,
        );
        buttonRow(
          (['science', 'materials'] as const).map((from) => ({
            label: `${TRADE_RATE} ${from} → 1 money`,
            onClick: () => this.send({ type: 'trade', from, to: 'money', amount: 1 }),
            kind: me.storage[from] >= TRADE_RATE ? ('primary' as const) : ('disabled' as const),
          })),
        );
      } else {
        const waiting = v.players.filter((p) => v.upkeepPending.includes(p.id)).map((p) => p.name);
        text(`Upkeep: you can pay. Waiting for ${waiting.join(' and ')} to trade or give up sectors.`, 13, MUTED);
      }
      buttonRow([{ label: 'Notifications', onClick: () => this.openNotifications(v), kind: 'secondary' }]);
    } else if (v.status === 'playing' && me) {
      if (v.pending && v.pending.playerId === me.id) {
        const n = v.pending.rotations.length;
        text(`Place your ring ${roman(v.pending.ring)} sector. It must connect a wormhole to one of yours.`, 13, ACCENT);
        buttonRow([
          ...(n > 1 ? [{ label: `Rotate (${(this.rotationIndex % n) + 1}/${n})`, onClick: () => { this.rotationIndex++; this.redraw(); }, kind: 'secondary' as const }] : []),
          { label: 'Place + take control', onClick: () => this.place(true), kind: me.discsOnTrack > 0 ? 'primary' : 'disabled' },
          { label: 'Place only', onClick: () => this.place(false), kind: 'secondary' },
          { label: 'Discard', onClick: () => this.send({ type: 'discardSector' }), kind: 'secondary' },
        ]);
      } else if (v.pending) {
        text(`${v.players.find((p) => p.id === v.pending!.playerId)?.name ?? 'Someone'} is placing a sector.`, 13, MUTED);
      } else if (canAct(v, me.id)) {
        this.drawActions(v, me, text, buttonRow);
      } else {
        const active = v.players.find((p) => p.seat === v.activeSeat);
        text(me.passed ? 'You have passed this round.' : `Waiting for ${active?.name ?? 'the next player'}.`, 13, MUTED);
      }
      buttonRow([
        { label: this.mode.kind === 'trade' ? 'Close trade' : `Trade ${TRADE_RATE}:1`, onClick: () => this.setMode(this.mode.kind === 'trade' ? { kind: 'idle' } : { kind: 'trade' }), kind: 'secondary' },
        { label: 'Notifications', onClick: () => this.openNotifications(v), kind: 'secondary' },
      ]);
      if (this.mode.kind === 'trade') {
        for (const to of RESOURCES) {
          buttonRow(
            RESOURCES.filter((f) => f !== to).map((from) => ({
              label: `${TRADE_RATE} ${from} → 1 ${to}`,
              onClick: () => this.send({ type: 'trade', from, to, amount: 1 }),
              kind: me.storage[from] >= TRADE_RATE ? ('secondary' as const) : ('disabled' as const),
            })),
          );
        }
      }
    } else if (v.status === 'finished') {
      const names = v.players.filter((p) => v.winnerIds.includes(p.id)).map((p) => p.name);
      text(`Winner: ${names.join(' and ')}`, 17, ACCENT, true);
    }
    if (me && v.status !== 'playing') buttonRow([{ label: 'Notifications', onClick: () => this.openNotifications(v), kind: 'secondary' }]);

    text('Log', 12, MUTED, true);
    for (const entry of v.log.slice(-14).reverse()) {
      if (y > height - 30) break;
      text(entry.text, 12, MUTED);
    }
  }

  /** Storage, income, discs and colony ships: the digital player board. Returns the new y. */
  private drawPlayerBoard(me: Player, x: number, y: number, w: number): number {
    const box = this.add.graphics();
    this.panel.add(box);
    const top = y;
    y += 10;
    const income = incomePreview(me);
    for (const r of RESOURCES) {
      this.panel.add(this.add.graphics().fillStyle(RESOURCE_COLORS[r], 1).fillRect(x + 10, y + 3, 12, 12));
      this.panel.add(this.add.text(x + 30, y, `${me.storage[r]} ${r}`, { fontFamily: FONT, fontSize: '14px', color: INK }));
      const change = income[r];
      const detail = r === 'money' ? `${change >= 0 ? '+' : ''}${change} next round (${production(me, r)} − ${upkeep(me)} upkeep)` : `+${change} next round`;
      const danger = r === 'money' && me.storage.money + change < 0;
      this.panel.add(this.add.text(x + w - 10, y + 1, detail, { fontFamily: FONT, fontSize: '12px', color: danger ? DANGER : MUTED }).setOrigin(1, 0));
      y += 22;
    }
    this.panel.add(this.add.text(x + 10, y + 2, `Influence discs: ${me.discsOnTrack} left · ${me.discsOnActions} on actions`, { fontFamily: FONT, fontSize: '13px', color: INK }));
    y += 22;
    this.panel.add(this.add.text(x + 10, y, `Colony ships: ${'●'.repeat(me.colonyShips)}${'○'.repeat(Math.max(0, 3 - me.colonyShips))}`, { fontFamily: FONT, fontSize: '13px', color: INK }));
    if (me.colonyShips > 0 && !me.passed) {
      this.panel.add(this.add.text(x + w - 10, y + 1, 'click a ringed planet', { fontFamily: FONT, fontSize: '12px', color: MUTED }).setOrigin(1, 0));
    }
    y += 24;
    if (me.storage.money + income.money < 0) {
      const warn = this.add.text(x + 10, y, 'You can\'t pay upkeep yet: before the next round you\'ll have to trade or give up sectors.', { fontFamily: FONT, fontSize: '12px', color: DANGER, wordWrap: { width: w - 20 } });
      this.panel.add(warn);
      y += warn.height + 6;
    }
    box.fillStyle(0x121b31, 1).fillRoundedRect(x, top, w, y - top, 8);
    return y + 12;
  }

  private drawActions(v: PlayerView, me: Player, text: (t: string, size?: number, color?: string) => unknown, buttonRow: (b: ButtonSpec[]) => void) {
    const hasDisc = me.discsOnTrack > 0;
    if (this.mode.kind === 'explore') {
      text('Click a glowing zone to explore it.', 13, ACCENT);
      buttonRow([{ label: 'Cancel', onClick: () => this.setMode({ kind: 'idle' }), kind: 'secondary' }]);
      return;
    }
    if (this.mode.kind === 'influence') {
      const steps = this.mode.steps;
      const chosen = steps.map((st) => (st.to === 'track' ? 'take a disc back' : 'take a sector')).join(', ');
      text(
        `Influence (${steps.length}/2): click a glowing sector to take it, or one of yours to take its disc back. Also readies up to 2 colony ships.${chosen ? ` Chosen: ${chosen}.` : ''}`,
        13,
        ACCENT,
      );
      buttonRow([
        { label: 'Confirm', onClick: () => { this.send({ type: 'influence', steps }); this.mode = { kind: 'idle' }; } },
        { label: 'Cancel', onClick: () => this.setMode({ kind: 'idle' }), kind: 'secondary' },
      ]);
      return;
    }
    text(hasDisc ? 'Your turn. Each action uses an influence disc, which raises upkeep.' : 'Your turn. No discs left: you can only pass.', 13, ACCENT);
    buttonRow([
      { label: 'Explore', onClick: () => this.setMode({ kind: 'explore' }), kind: hasDisc && explorableZones(v, me.id).length > 0 ? 'primary' : 'disabled' },
      { label: 'Influence', onClick: () => this.setMode({ kind: 'influence', steps: [] }), kind: hasDisc ? 'primary' : 'disabled' },
      { label: 'Pass', onClick: () => this.send({ type: 'pass' }), kind: 'secondary' },
    ]);
  }

  private place(takeControl: boolean) {
    const p = this.view?.pending;
    if (!p) return;
    this.send({ type: 'placeSector', rotation: p.rotations[this.rotationIndex % p.rotations.length] ?? 0, takeControl });
  }

  private button(x: number, y: number, label: string, onClick: () => void, kind: ButtonKind = 'primary') {
    const b = this.add.text(x, y, label, {
      fontFamily: FONT,
      fontSize: '14px',
      fontStyle: 'bold',
      color: kind === 'secondary' ? INK : '#05070d',
      backgroundColor: kind === 'disabled' ? '#4b4f5b' : kind === 'secondary' ? '#1a2338' : ACCENT,
      padding: { x: 12, y: 8 },
    });
    if (kind !== 'disabled') {
      b.setInteractive({ useHandCursor: true });
      b.on('pointerdown', onClick);
    }
    this.panel.add(b);
    return b;
  }

  private showToast(message: string, color = DANGER) {
    this.toast.setText(message).setBackgroundColor(color).setVisible(true);
    this.toast.setPosition(16, this.scale.height - this.toast.height - 16);
    this.time.delayedCall(3500, () => this.toast.setVisible(false));
  }
}
