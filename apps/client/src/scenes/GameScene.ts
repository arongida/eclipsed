import Phaser from 'phaser';
import {
  explorableSectors,
  hexCorners,
  hexKey,
  hexToPixel,
  scores,
  type PlayerColor,
  type PlayerView,
  type Sector,
} from '@eclipsed/rules';
import type { GameConnection } from '../net';

const COLORS: Record<PlayerColor, number> = {
  red: 0xe0524f,
  blue: 0x4f8fe0,
  green: 0x5fc46a,
  yellow: 0xe8c547,
};
const INK = '#d8deea';
const MUTED = '#8b97b0';
const PANEL_WIDTH = 320;

/**
 * The whole game screen for now: the hex galaxy on the left, the game panel on the right.
 * It only draws the latest view from the server and sends moves back; all rules live in @eclipsed/rules.
 */
export class GameScene extends Phaser.Scene {
  private view: PlayerView | null = null;
  private stars!: Phaser.GameObjects.Graphics;
  private board!: Phaser.GameObjects.Container;
  private panel!: Phaser.GameObjects.Container;
  private toast!: Phaser.GameObjects.Text;
  private hexSize = 48;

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
    this.toast = this.add
      .text(0, 0, '', { fontFamily: 'system-ui', fontSize: '15px', color: '#05070d', backgroundColor: '#ff8a80', padding: { x: 12, y: 8 } })
      .setDepth(10)
      .setVisible(false);

    this.connection.onView((v) => {
      this.view = v;
      this.redraw();
    });
    this.connection.onError((message) => this.showToast(message));
    this.scale.on('resize', () => this.redraw());
    this.redraw();
  }

  private redraw() {
    const { width, height } = this.scale;
    this.drawStars(width, height);
    this.board.removeAll(true);
    this.panel.removeAll(true);
    if (!this.view) return;

    const boardWidth = Math.max(200, width - PANEL_WIDTH);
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

  private drawBoard(v: PlayerView, width: number, height: number) {
    if (v.status === 'lobby') {
      this.board.add(
        this.add
          .text(width / 2, height / 2, 'Waiting for the host to start the game…', { fontFamily: 'system-ui', fontSize: '20px', color: MUTED })
          .setOrigin(0.5),
      );
      return;
    }

    // Fit a radius-3 map: 7 hexes across, 5.5 hex-heights tall.
    this.hexSize = Math.min(width / (7 * Math.sqrt(3) + 1), height / 11.5, 64);
    const cx = width / 2;
    const cy = height / 2;
    const me = v.players.find((p) => p.id === v.you);
    const myTurn = v.status === 'playing' && !!me && me.seat === v.activeSeat && !me.passed && me.actionsLeft > 0;
    const targets = new Set(myTurn && me ? explorableSectors(v, me.id).map(hexKey) : []);

    for (const sector of v.sectors) {
      const { x, y } = hexToPixel(sector, this.hexSize);
      this.drawSector(v, sector, cx + x, cy + y, targets.has(hexKey(sector)));
    }
  }

  private drawSector(v: PlayerView, s: Sector, x: number, y: number, isTarget: boolean) {
    const size = this.hexSize - 2;
    const points = hexCorners(0, 0, size).map((p) => new Phaser.Math.Vector2(p.x, p.y));
    const owner = v.players.find((p) => p.id === s.owner);
    const color = owner ? COLORS[owner.color] : 0x1a2338;

    const g = this.add.graphics({ x, y });
    if (s.kind === 'unexplored') {
      g.fillStyle(0x0b1120, 0.85);
    } else if (s.kind === 'center') {
      g.fillStyle(0x3a3f55, 0.95);
    } else {
      g.fillStyle(color, s.kind === 'home' ? 0.75 : 0.45);
    }
    g.fillPoints(points, true);
    g.lineStyle(isTarget ? 3 : 1.5, isTarget ? 0xffffff : 0x2a3550, isTarget ? 0.95 : 1);
    g.strokePoints(points, true, true);
    this.board.add(g);

    const label =
      s.kind === 'center' ? 'Galactic\nCenter' : s.kind === 'unexplored' ? (isTarget ? 'Explore' : '?') : `${s.value} VP`;
    this.board.add(
      this.add
        .text(x, y, label, {
          fontFamily: 'system-ui',
          fontSize: `${Math.round(this.hexSize * 0.26)}px`,
          color: s.kind === 'unexplored' && !isTarget ? '#3a4766' : INK,
          align: 'center',
          fontStyle: isTarget ? 'bold' : 'normal',
        })
        .setOrigin(0.5),
    );

    if (isTarget) {
      const hit = this.add.zone(x, y, size * 2, size * 2);
      hit.setInteractive(new Phaser.Geom.Polygon(hexCorners(size, size, size)), Phaser.Geom.Polygon.Contains);
      hit.input!.cursor = 'pointer';
      hit.on('pointerdown', () => this.connection.send({ type: 'explore', q: s.q, r: s.r }));
      hit.on('pointerover', () => g.setAlpha(0.8));
      hit.on('pointerout', () => g.setAlpha(1));
      this.board.add(hit);
      this.tweens.add({ targets: g, alpha: { from: 1, to: 0.7 }, duration: 700, yoyo: true, repeat: -1 });
    }
  }

  private drawPanel(v: PlayerView, left: number, height: number) {
    const x = left + 20;
    let y = 24;
    const bg = this.add.graphics();
    bg.fillStyle(0x0b1120, 0.92).fillRect(left, 0, PANEL_WIDTH, height);
    bg.lineStyle(1, 0x2a3550).lineBetween(left, 0, left, height);
    this.panel.add(bg);

    const text = (t: string, size = 15, color = INK, bold = false) => {
      const obj = this.add.text(x, y, t, {
        fontFamily: 'system-ui',
        fontSize: `${size}px`,
        color,
        fontStyle: bold ? 'bold' : 'normal',
        wordWrap: { width: PANEL_WIDTH - 40 },
      });
      this.panel.add(obj);
      y += obj.height + 8;
      return obj;
    };

    text('ECLIPSED', 22, INK, true);
    const status =
      v.status === 'lobby' ? 'Lobby' : v.status === 'finished' ? 'Game over' : `Round ${v.round} of 8`;
    text(status, 15, MUTED);
    y += 6;

    const me = v.players.find((p) => p.id === v.you);
    const sc = scores(v);
    for (const p of v.players) {
      const active = v.status === 'playing' && p.seat === v.activeSeat;
      const dot = this.add.graphics().fillStyle(COLORS[p.color], 1).fillCircle(x + 7, y + 10, 7);
      this.panel.add(dot);
      const detail =
        v.status === 'lobby'
          ? p.id === v.hostId ? 'host' : ''
          : `${sc[p.id] ?? 0} VP · ${p.passed ? "passed" : `${p.actionsLeft} action${p.actionsLeft === 1 ? "" : "s"}`}`;
      const line = this.add.text(x + 22, y, `${p.name}${p.id === v.you ? ' (you)' : ''}`, {
        fontFamily: 'system-ui',
        fontSize: '15px',
        color: INK,
        fontStyle: active ? 'bold' : 'normal',
      });
      const sub = this.add.text(x + 22, y + 19, `${active ? '▶ playing · ' : ''}${detail}`, {
        fontFamily: 'system-ui',
        fontSize: '13px',
        color: active ? '#e8c547' : MUTED,
      });
      this.panel.add([line, sub]);
      y += 46;
    }
    y += 4;

    if (v.status === 'lobby') {
      text('Send this link to your friends:', 13, MUTED);
      const shareUrl = `${location.origin}${location.pathname}?game=${v.id}`;
      this.button(x, y, 'Copy invite link', () => {
        void navigator.clipboard?.writeText(shareUrl);
        this.showToast('Link copied.', '#5fc46a');
      });
      y += 52;
      if (me && me.id === v.hostId) {
        const enough = v.players.length >= 2;
        this.button(x, y, enough ? 'Start game' : 'Need 2+ players', () => this.connection.send({ type: 'start' }), enough);
        y += 52;
      }
      if (!me) text('The lobby is full or closed; you are watching.', 13, MUTED);
    } else if (v.status === 'playing' && me) {
      const myTurn = me.seat === v.activeSeat && !me.passed;
      if (myTurn) {
        text(`Your turn. Click a glowing sector to explore it (${me.actionsLeft} left), or pass.`, 14, '#e8c547');
        this.button(x, y, 'Pass', () => this.connection.send({ type: 'pass' }));
        y += 52;
      } else {
        const active = v.players.find((p) => p.seat === v.activeSeat);
        text(me.passed ? 'You have passed this round.' : `Waiting for ${active?.name ?? 'the next player'}.`, 14, MUTED);
      }
    } else if (v.status === 'finished') {
      const names = v.players.filter((p) => v.winnerIds.includes(p.id)).map((p) => p.name);
      text(`Winner: ${names.join(' and ')}`, 17, '#e8c547', true);
    }

    if (me) {
      this.button(x, y, 'Notifications', () => this.openNotifications(v), true, true);
      y += 52;
    }

    y += 8;
    text('Log', 13, MUTED, true);
    for (const entry of v.log.slice(-10).reverse()) {
      if (y > height - 30) break;
      text(entry.text, 13, MUTED);
    }
  }

  private button(x: number, y: number, label: string, onClick: () => void, enabled = true, secondary = false) {
    const b = this.add
      .text(x, y, label, {
        fontFamily: 'system-ui',
        fontSize: '16px',
        fontStyle: 'bold',
        color: secondary ? INK : '#05070d',
        backgroundColor: !enabled ? '#5b5f6b' : secondary ? '#1a2338' : '#e8c547',
        padding: { x: 16, y: 10 },
      });
    if (enabled) {
      b.setInteractive({ useHandCursor: true });
      b.on('pointerdown', onClick);
    }
    this.panel.add(b);
    return b;
  }

  private showToast(message: string, color = '#ff8a80') {
    this.toast.setText(message).setBackgroundColor(color).setVisible(true);
    this.toast.setPosition(16, this.scale.height - this.toast.height - 16);
    this.time.delayedCall(3000, () => this.toast.setVisible(false));
  }
}
