import Phaser from 'phaser';
import {
  ADVANCED_PLANET_TECH,
  DISCOVERIES,
  DISCOVERY_VP,
  STRUCTURES,
  HEX_DIRECTIONS,
  MAP_RADIUS,
  NPC_STATS,
  RELIC_REWARD,
  SHIP_TECH,
  canExploreMore,
  economyOf,
  exploreTargets,
  friendly,
  influenceSpaces,
  npcStats,
  structureCost,
  techDef,
  PARTS,
  RESOURCES,
  ROUNDS,
  SPECIES,
  activationsFor,
  diplomacyProblem,
  inRelations,
  totalDiscs,
  uncoveredSpaces,
  speciesOf,
  tradeRate,
  SHIP_CLASSES,
  SHIP_TYPES,
  blueprintStats,
  buildCost,
  canAct,
  canReact,
  combatWaiting,
  findPath,
  hexCorners,
  hexToPixel,
  pixelToHex,
  incomePreview,
  influenceTargets,
  isNpc,
  production,
  reachableSectors,
  ringOf,
  roman,
  rotatedWormholes,
  scoreBreakdown,
  scores,
  shipsAt,
  techVp,
  tile,
  unpinnedCount,
  upkeep,
  upkeepBalance,
  type ActionKind,
  type BattleReport,
  type Hex,
  type InfluenceStep,
  type Planet,
  type Player,
  type PlayerView,
  type Resource,
  type Sector,
  type Ship,
  type ShipType,
  type StructureKind,
} from '@eclipsed/rules';
import { sound, type Sfx } from '../sound';
import { music } from '../music';
import { Starfield } from '../Starfield';
import { OrdersDialog, ResearchDialog, SpeciesDialog, UpgradeDialog, gunSummary, speciesStyle, techUse } from '../dialogs';
import { BattleDialog, kindName } from '../battle-dialog';
import type { GameConnection } from '../net';
import { ACCENT, CENTER_FILL, DANGER, EDGE, FONT, INK, MUTED, PLAYER_COLORS, RESOURCE_COLORS, RESOURCE_CSS, SECTOR_FILL, WORMHOLE } from '../theme';

/** The action spaces, in the order of the player board. */
const ACTIONS: { kind: ActionKind; name: string }[] = [
  { kind: 'explore', name: 'Explore' },
  { kind: 'influence', name: 'Influence' },
  { kind: 'research', name: 'Research' },
  { kind: 'upgrade', name: 'Upgrade' },
  { kind: 'build', name: 'Build' },
  { kind: 'move', name: 'Move' },
];

const PANEL_WIDTH = 340;
/** Below this width the panel and the map take turns on screen. */
const NARROW = 720;
const NPC_COLOR = 0x9aa3b5;

type Buildable = ShipType | StructureKind;
type BuildOrder = { ship: Buildable; q: number; r: number };
const isStructure = (b: Buildable): b is StructureKind => b === 'orbital' || b === 'monolith';
type MoveOrder = { shipId: string; path: Hex[] };
type Mode =
  | { kind: 'idle' }
  | { kind: 'explore' }
  | { kind: 'influence'; steps: InfluenceStep[] }
  | { kind: 'trade' }
  | { kind: 'build'; ship: Buildable; builds: BuildOrder[] }
  | { kind: 'move'; moves: MoveOrder[]; selected: string | null };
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
  private stars!: Starfield;
  private toastTimer: Phaser.Time.TimerEvent | null = null;
  private board!: Phaser.GameObjects.Container;
  private panel!: Phaser.GameObjects.Container;
  private popup!: Phaser.GameObjects.Container;
  private overlay!: Phaser.GameObjects.Container;
  private toast!: Phaser.GameObjects.Text;
  private size = 48;
  private origin = { x: 0, y: 0 };
  private research!: ResearchDialog;
  private upgradeDialog!: UpgradeDialog;
  private speciesDialog!: SpeciesDialog;
  private ordersDialog!: OrdersDialog;
  private battleDialog!: BattleDialog;
  /** Asked to leave the lobby; go to the start page once the server agrees. */
  private leaving = false;
  private seenBattles = '';
  private summaryShown = false;
  /** Player we're choosing a cube to offer relations to. */
  private offerTo: string | null = null;
  /** Screen positions of things that move, recorded while drawing, so changes can be animated. */
  private anchors: Anchors = emptyAnchors();
  private fx!: Phaser.GameObjects.Container;
  /** What's in the sector under the pointer. */
  private tooltip!: Phaser.GameObjects.Container;
  private panelBg!: Phaser.GameObjects.Graphics;
  private controls!: Phaser.GameObjects.Container;
  /** Map zoom (1 = fit everything) and pan, in pixels. */
  private zoom = 1;
  private pan = { x: 0, y: 0 };
  private base = { size: 40, origin: { x: 0, y: 0 }, center: { x: 0, y: 0 } };
  private panelScroll = 0;
  private panelContent = 0;
  /** On narrow screens the panel and the map take turns. */
  private panelOpen = false;
  /** A drag in progress (map pan or panel scroll), and whether the last press turned into one. */
  private drag: { x: number; y: number; area: 'board' | 'panel'; pinch: number | null } | null = null;
  private dragging = false;
  private dragged = false;
  private replayTimer: Phaser.Time.TimerEvent | null = null;

  constructor(
    private connection: GameConnection,
    private openNotifications: (view: PlayerView) => void,
  ) {
    super('game');
  }

  preload() {
    const art = ['background', 'planet-money', 'planet-science', 'planet-materials', 'planet-wild', 'planet-ring', 'planet-orbital', 'structure-monolith', 'discovery'];
    for (const a of ACTIONS) art.push(`action-${a.kind}`);
    for (const k of ['interceptor', 'cruiser', 'dreadnought', 'starbase', 'ancient', 'guardian', 'gcds']) art.push(`ship-${k}`, `ship-${k}-glow`);
    for (const key of art) this.load.image(key, `/art/${key}.png`);
  }

  create() {
    // Pixel art stays crisp when scaled up; text and shapes keep smooth edges.
    for (const key of this.textures.getTextureKeys()) {
      if (key.startsWith('ship-') || key.startsWith('planet-') || key.startsWith('structure-') || key.startsWith('action-') || key === 'discovery' || key === 'background') this.textures.get(key).setFilter(Phaser.Textures.FilterMode.NEAREST);
    }
    this.stars = new Starfield(this, this.add.image(0, 0, 'background').setOrigin(0.5));
    this.board = this.add.container(0, 0);
    this.panelBg = this.add.graphics();
    this.panel = this.add.container(0, 0);
    this.controls = this.add.container(0, 0).setDepth(6);
    this.popup = this.add.container(0, 0).setDepth(5);
    this.overlay = this.add.container(0, 0).setDepth(8);
    this.fx = this.add.container(0, 0).setDepth(7);
    this.tooltip = this.add.container(0, 0).setDepth(9).setVisible(false);
    this.input.addPointer(1);
    this.input.on('pointermove', (p: Phaser.Input.Pointer) => {
      this.dragMove(p);
      this.hover(p.x, p.y);
    });
    this.input.on('pointerdown', (p: Phaser.Input.Pointer) => this.dragStart(p));
    this.input.on('pointerup', () => this.dragEnd());
    this.input.on('wheel', (p: Phaser.Input.Pointer, _o: unknown, _dx: number, dy: number) => this.wheel(p, dy));
    this.input.on('gameout', () => this.tooltip.setVisible(false));
    this.toast = this.add
      .text(0, 0, '', { fontFamily: FONT, fontSize: '15px', color: '#05070d', backgroundColor: DANGER, padding: { x: 12, y: 8 } })
      .setDepth(10)
      .setVisible(false);
    this.research = new ResearchDialog((m) => this.send(m));
    this.upgradeDialog = new UpgradeDialog((m) => this.send(m));
    this.speciesDialog = new SpeciesDialog((m) => this.send(m));
    this.ordersDialog = new OrdersDialog((m) => this.send(m));
    this.battleDialog = new BattleDialog((m) => this.send(m));

    this.connection.onView((v) => {
      if (this.leaving && !v.you) {
        // Back to the start page.
        const home = new URL(location.href);
        home.searchParams.delete('game');
        location.assign(home);
        return;
      }
      if (!v.you) this.speciesDialog.close();
      if (v.pending?.tileId !== this.view?.pending?.tileId) this.rotationIndex = 0;
      const firstView = !this.view;
      const previous = this.view;
      this.view = v;
      const me = this.me();
      // Leave a mode once it no longer applies (e.g. the turn moved on).
      if (this.mode.kind !== 'trade' && (!me || !(canAct(v, me.id) || canReact(v, me.id)))) this.mode = { kind: 'idle' };
      this.battleDialog.update(v);
      const needed = (x: PlayerView | null) => !!x?.you && combatWaiting(x).includes(x.you);
      if (needed(v) && !needed(previous) && !this.battleDialog.isOpen) {
        this.closeReplay();
        this.battleDialog.open(v);
      }
      // Battles that are over; while some are still being fought there's nothing to announce yet.
      const battleKey = v.combat ? this.seenBattles : JSON.stringify(v.battles.map((b) => [b.round, b.q, b.r, b.events.length]));
      if (battleKey !== this.seenBattles) {
        this.seenBattles = battleKey;
        if (!firstView && v.battles.length > 0 && !this.battleDialog.isOpen) this.showToast(`${v.battles.length} battle${v.battles.length === 1 ? ' was' : 's were'} fought. Watch the replay from the panel.`, '#e8c547');
      }
      this.redraw();
      if (!previous) window.dispatchEvent(new Event('eclipsed:drawn'));
      if (previous) this.animateChanges(previous, v);
      if (v.status === 'finished' && previous?.status !== 'finished' && !this.summaryShown) {
        this.summaryShown = true;
        this.time.delayedCall(previous ? 1500 : 300, () => this.showSummary(v));
      }
    });
    this.connection.onError((message) => {
      this.leaving = false;
      this.battleDialog.refused(message);
      this.showToast(message);
    });
    this.scale.on('resize', () => this.redraw());
    this.input.keyboard?.on('keydown-ESC', () => {
      this.closeReplay();
      this.setMode({ kind: 'idle' });
    });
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
    this.anchors = emptyAnchors();
    const { width, height } = this.scale;
    this.stars.fit(width, height);
    this.board.removeAll(true);
    this.panel.removeAll(true);
    this.popup.removeAll(true);
    if (!this.view) return;
    this.panelBg.clear();
    this.controls.removeAll(true);
    const boardWidth = this.boardWidth();
    const showBoard = !this.isNarrow() || !this.panelOpen;
    if (showBoard) this.drawBoard(this.view, boardWidth, height);
    if (this.panelW() > 0) this.drawPanel(this.view, width - this.panelW(), height);
    this.panel.y = -this.panelScroll;
    // Panel anchors were recorded in the panel's own coordinates: move them to the screen.
    const up = (pt: Point) => ({ x: pt.x, y: pt.y - this.panelScroll });
    for (const r of RESOURCES) {
      this.anchors.track[r] = this.anchors.track[r].map(up);
      const st = this.anchors.storage[r];
      if (st) this.anchors.storage[r] = up(st);
    }
    this.anchors.discs = this.anchors.discs.map(up);
    for (const a of ACTIONS) {
      const pt = this.anchors.actions[a.kind];
      if (pt) this.anchors.actions[a.kind] = up(pt);
    }
    if (this.anchors.discoveryCard) this.anchors.discoveryCard = up(this.anchors.discoveryCard);
    this.drawViewControls(boardWidth, height, showBoard);
  }

  /** Cover the screen with the nebula, scaled by whole pixels so it stays crisp. */
  override update(time: number, delta: number) {
    this.stars.update(time, delta);
  }

  private toScreen(h: Hex) {
    const p = hexToPixel(h, this.size);
    return { x: this.origin.x + p.x, y: this.origin.y + p.y };
  }

  private hexPolygon(size: number) {
    return hexCorners(0, 0, size).map((p) => new Phaser.Math.Vector2(p.x, p.y));
  }

  /** Ships as they'd stand after the moves you've picked but not sent yet. */
  private plannedShips(v: PlayerView): Ship[] {
    const ships = structuredClone(v.ships);
    if (this.mode.kind === 'move') {
      for (const m of this.mode.moves) {
        const s = ships.find((x) => x.id === m.shipId);
        const end = m.path[m.path.length - 1];
        if (s && end) Object.assign(s, { q: end.q, r: end.r });
      }
    }
    if (this.mode.kind === 'build' && v.you) {
      this.mode.builds.forEach((b, i) => {
        if (!isStructure(b.ship)) ships.push({ id: `planned-${i}`, owner: v.you!, type: b.ship, q: b.q, r: b.r });
      });
    }
    return ships;
  }

  private drawBoard(v: PlayerView, width: number, height: number) {
    if (v.status === 'lobby') {
      this.board.add(
        this.add
          .text(width / 2, height / 2, v.removed ? 'The host removed you from this game.' : !v.you ? 'You are not in this game.' : v.you === v.hostId ? 'Pick your species, invite your friends, then start the game.' : 'Pick your species while the host gets everyone in.', { fontFamily: FONT, fontSize: '20px', color: MUTED, align: 'center', wordWrap: { width: width - 60 } })
          .setOrigin(0.5),
      );
      return;
    }
    this.fitMap(v, width, height);

    const me = this.me();
    const acting = !!me && canAct(v, me.id);
    // Build and Move also work as reactions after passing.
    const shipping = !!me && (acting || canReact(v, me.id));
    const ships = this.plannedShips(v);
    const board = { sectors: v.sectors, ships, players: v.players, edition: v.edition };

    // Some species explore again in the same action: the zones light up by themselves.
    if ((acting && this.mode.kind === 'explore') || (me && !me.autopilot && canExploreMore(v, me.id))) {
      for (const z of exploreTargets(v, me!.id)) this.drawZone(z, () => this.send({ type: 'explore', q: z.q, r: z.r }));
    }

    const resolvingUpkeep = !!me && v.phase === 'upkeep' && v.upkeepPending.includes(me.id);
    const influencing = acting && this.mode.kind === 'influence';
    const steps = this.mode.kind === 'influence' ? this.mode.steps : [];
    const targets = influencing ? influenceTargets(v, me!.id) : [];

    // Move mode: where the selected ship can go, and which sectors hold ships that can leave.
    const mode = this.mode;
    const selectedShip = mode.kind === 'move' && mode.selected ? ships.find((x) => x.id === mode.selected) : undefined;
    const drive = selectedShip && me ? blueprintStats(selectedShip.type!, me.blueprints[selectedShip.type!], me) : null;
    const range = drive?.move ?? 0;
    const destinations = selectedShip ? reachableSectors(board, selectedShip, me!.id, range, drive?.jump) : [];

    for (const sector of v.sectors) {
      if (resolvingUpkeep && sector.owner === me!.id) {
        this.drawSector(v, sector, { highlight: 'target', onClick: () => this.confirmGiveUp(me!, sector) });
        continue;
      }
      if (v.combat && (v.combat.fights.some((f) => !f.done && sameHex(f, sector)) || v.combat.choices.some((c) => sameHex(c, sector)))) {
        this.drawSector(v, sector, { highlight: 'target', onClick: () => this.battleDialog.open(v, sector) });
        continue;
      }
      if (shipping && mode.kind === 'build') {
        const structure = isStructure(mode.ship) ? mode.ship : null;
        const ok =
          sector.owner === me!.id &&
          mode.builds.length < activationsFor(me!, 'build') &&
          (!structure || (!sector.structures.includes(structure) && !mode.builds.some((b) => b.ship === structure && sameHex(b, sector))));
        this.drawSector(v, sector, {
          highlight: ok ? 'target' : mode.builds.some((b) => sameHex(b, sector)) ? 'chosen' : null,
          onClick: ok ? () => this.setMode({ ...mode, builds: [...mode.builds, { ship: mode.ship, q: sector.q, r: sector.r }] }) : undefined,
        });
        continue;
      }
      if (shipping && mode.kind === 'move') {
        if (selectedShip) {
          const isDest = destinations.some((d) => sameHex(d, sector));
          this.drawSector(v, sector, {
            highlight: isDest ? 'target' : sameHex(sector, selectedShip) ? 'chosen' : null,
            onClick: isDest
              ? () => {
                  const path = findPath(board, selectedShip, sector, me!.id, range, drive?.jump);
                  if (path) this.setMode({ kind: 'move', moves: [...mode.moves, { shipId: selectedShip.id, path }], selected: null });
                }
              : () => this.setMode({ ...mode, selected: null }),
          });
        } else {
          const movable = mode.moves.length < activationsFor(me!, 'move') && unpinnedCount(board, sector, me!.id) > 0 && shipsAt(board, sector).some((x) => x.owner === me!.id && x.type !== 'starbase');
          this.drawSector(v, sector, { highlight: movable ? 'target' : null, onClick: movable ? () => this.pickShip(v, board, sector) : undefined });
        }
        continue;
      }
      const marked = steps.some((st) => (st.to !== 'track' && sameHex(st.to, sector)) || (st.from !== 'track' && sameHex(st.from, sector)));
      const isTarget = !marked && targets.some((t) => sameHex(t, sector));
      const isWithdraw = influencing && !marked && sector.owner === me!.id;
      const onClick =
        influencing && steps.length < activationsFor(me!, 'influence') && (isTarget || isWithdraw)
          ? () => {
              const at = { q: sector.q, r: sector.r };
              const step: InfluenceStep = isTarget ? { from: 'track', to: at } : { from: at, to: 'track' };
              this.setMode({ kind: 'influence', steps: [...steps, step] });
            }
          : undefined;
      this.drawSector(v, sector, { highlight: isTarget ? 'target' : marked ? 'chosen' : null, onClick });
    }

    // Ships on top of the sectors.
    for (const sector of v.sectors) this.drawShips(v, sector, shipsAt(board, sector));

    // A freshly explored tile waiting to be placed.
    if (v.pending) {
      const rotations = v.pending.rotations;
      const rotation = rotations[this.rotationIndex % rotations.length] ?? 0;
      const t = tile(v.pending.tileId);
      const preview: Sector = {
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
        discovery: t.discovery,
        structures: [],
      };
      this.drawSector(v, preview, { highlight: 'preview' });
      this.drawShips(v, preview, t.guards.map((g, i) => ({ id: `g${i}`, owner: g, type: null, q: preview.q, r: preview.r })));
    }
  }

  /** Several kinds of your ships here: ask which kind to move. */
  private pickShip(v: PlayerView, board: { sectors: Sector[]; ships: Ship[] }, sector: Sector) {
    const me = this.me()!;
    const mode = this.mode;
    if (mode.kind !== 'move') return;
    const mine = shipsAt(board, sector).filter((x) => x.owner === me.id);
    const kinds = SHIP_TYPES.filter((t) => t !== 'starbase' && mine.some((x) => x.type === t));
    const choose = (t: ShipType) => {
      // Prefer a ship that hasn't moved yet this action.
      const moved = new Set(mode.moves.map((m) => m.shipId));
      const ship = mine.find((x) => x.type === t && !moved.has(x.id)) ?? mine.find((x) => x.type === t)!;
      this.setMode({ ...mode, selected: ship.id });
    };
    if (kinds.length === 1) {
      choose(kinds[0]!);
      return;
    }
    const { x, y } = this.toScreen(sector);
    this.popup.removeAll(true);
    const bg = this.add.graphics();
    bg.fillStyle(0x0b1120, 0.97).fillRoundedRect(x - 80, y + 14, 160, 12 + kinds.length * 28, 8);
    bg.lineStyle(1, EDGE).strokeRoundedRect(x - 80, y + 14, 160, 12 + kinds.length * 28, 8);
    this.popup.add(bg);
    kinds.forEach((t, i) => {
      const b = this.add.text(x - 68, y + 22 + i * 28, `Move a ${SHIP_CLASSES[t].name}`, { fontFamily: FONT, fontSize: '14px', color: INK }).setInteractive({ useHandCursor: true });
      b.on('pointerdown', () => choose(t));
      this.popup.add(b);
    });
    void v;
  }

  /**
   * Zoom to what matters: the sectors on the map plus one ring of empty space around
   * them (where exploring happens), so hexes stay big early on and shrink as the galaxy grows.
   */
  private fitMap(v: PlayerView, width: number, height: number) {
    const cells: Hex[] = [];
    for (const s of v.sectors) {
      cells.push(s);
      for (const d of HEX_DIRECTIONS) {
        const n = { q: s.q + d.q, r: s.r + d.r };
        if (Math.max(Math.abs(n.q), Math.abs(n.r), Math.abs(n.q + n.r)) <= MAP_RADIUS) cells.push(n);
      }
    }
    if (cells.length === 0) cells.push({ q: 0, r: 0 });
    const unit = cells.map((c) => hexToPixel(c, 1));
    const minX = Math.min(...unit.map((p) => p.x)) - Math.sqrt(3) / 2;
    const maxX = Math.max(...unit.map((p) => p.x)) + Math.sqrt(3) / 2;
    const minY = Math.min(...unit.map((p) => p.y)) - 1;
    const maxY = Math.max(...unit.map((p) => p.y)) + 1;
    const margin = 24;
    const size = Math.min((width - margin * 2) / (maxX - minX), (height - margin * 2) / (maxY - minY), 92);
    const center = { x: width / 2, y: height / 2 };
    this.base = { size, center, origin: { x: center.x - ((minX + maxX) / 2) * size, y: center.y - ((minY + maxY) / 2) * size } };
    this.applyView();
  }

  /** Size and origin from the fitted view, the zoom and the pan. */
  private applyView() {
    const { size, origin, center } = this.base;
    this.size = size * this.zoom;
    this.origin = { x: center.x + (origin.x - center.x) * this.zoom + this.pan.x, y: center.y + (origin.y - center.y) * this.zoom + this.pan.y };
  }

  // ---- Zoom, pan and scrolling ---------------------------------------------------------

  private isNarrow() {
    return this.scale.width < NARROW;
  }

  /** Width of the side panel on screen (on a narrow screen: all or nothing). */
  private panelW() {
    if (this.isNarrow()) return this.panelOpen ? this.scale.width : 0;
    return PANEL_WIDTH;
  }

  /** Width of the map area. */
  private boardWidth() {
    return this.isNarrow() ? this.scale.width : Math.max(240, this.scale.width - PANEL_WIDTH);
  }

  private overPanel(x: number) {
    return this.panelW() > 0 && x >= this.scale.width - this.panelW();
  }

  /** Zoom the map by `factor`, keeping the point (px, py) where it is. */
  private zoomAt(px: number, py: number, factor: number) {
    const next = Math.min(4, Math.max(1, this.zoom * factor));
    if (next === this.zoom) return;
    const wx = (px - this.origin.x) / this.size;
    const wy = (py - this.origin.y) / this.size;
    this.zoom = next;
    this.pan = { x: 0, y: 0 };
    this.applyView();
    // Shift so the same map point is under the pointer again.
    this.pan = { x: px - (this.origin.x + wx * this.size), y: py - (this.origin.y + wy * this.size) };
    if (this.zoom === 1) this.pan = { x: 0, y: 0 };
    this.redraw();
  }

  private wheel(p: Phaser.Input.Pointer, dy: number) {
    if (this.overlay.length > 0) return;
    if (this.overPanel(p.x)) {
      this.panelScroll = Math.max(0, Math.min(this.panelScroll + dy, this.panelContent - this.scale.height));
      this.panel.y = -this.panelScroll;
      return;
    }
    this.zoomAt(p.x, p.y, dy < 0 ? 1.15 : 1 / 1.15);
  }

  private dragStart(p: Phaser.Input.Pointer) {
    this.dragged = false;
    if (this.overlay.length > 0) return;
    const p1 = this.input.pointer1, p2 = this.input.pointer2;
    const pinch = p1.isDown && p2.isDown ? Phaser.Math.Distance.Between(p1.x, p1.y, p2.x, p2.y) : null;
    this.drag = { x: p.x, y: p.y, area: this.overPanel(p.x) ? 'panel' : 'board', pinch };
  }

  private dragMove(p: Phaser.Input.Pointer) {
    if (!this.drag || !p.isDown) return;
    const p1 = this.input.pointer1, p2 = this.input.pointer2;
    if (this.drag.area === 'board' && p1.isDown && p2.isDown) {
      // Two fingers: pinch to zoom around their midpoint.
      const d = Phaser.Math.Distance.Between(p1.x, p1.y, p2.x, p2.y);
      if (this.drag.pinch) this.zoomAt((p1.x + p2.x) / 2, (p1.y + p2.y) / 2, d / this.drag.pinch);
      this.drag.pinch = d;
      this.dragging = this.dragged = true;
      return;
    }
    const dx = p.x - this.drag.x, dy = p.y - this.drag.y;
    if (!this.dragging && Math.hypot(dx, dy) < 8) return;
    this.dragging = this.dragged = true;
    this.tooltip.setVisible(false);
    if (this.drag.area === 'panel') {
      this.panel.y = -Math.max(0, Math.min(this.panelScroll - dy, this.panelContent - this.scale.height));
    } else if (this.zoom > 1) {
      this.board.setPosition(dx, dy);
    }
  }

  private dragEnd() {
    if (this.drag && this.dragging) {
      if (this.drag.area === 'panel') {
        this.panelScroll = -this.panel.y;
      } else if (this.zoom > 1) {
        this.pan = { x: this.pan.x + this.board.x, y: this.pan.y + this.board.y };
        this.board.setPosition(0, 0);
        this.applyView();
        this.redraw();
      }
    }
    this.drag = null;
    this.dragging = false;
  }

  /** Zoom buttons on the map, and the map/panel switch on narrow screens. */
  private drawViewControls(boardWidth: number, height: number, showBoard: boolean) {
    const btn = (x: number, y: number, label: string, onClick: () => void) => {
      const b = this.add.text(x, y, label, { fontFamily: FONT, fontSize: '15px', fontStyle: 'bold', color: INK, backgroundColor: '#1a2338', padding: { x: 10, y: 6 } }).setInteractive({ useHandCursor: true });
      b.on('pointerup', () => {
        if (this.dragged) return;
        sound.play('click');
        onClick();
      });
      this.controls.add(b);
      return b;
    };
    if (showBoard && this.view?.status !== 'lobby') {
      let x = 12;
      for (const [label, fn] of [
        ['+', () => this.zoomAt(boardWidth / 2, height / 2, 1.3)],
        ['−', () => this.zoomAt(boardWidth / 2, height / 2, 1 / 1.3)],
        ['Fit', () => { this.zoom = 1; this.pan = { x: 0, y: 0 }; this.redraw(); }],
      ] as [string, () => void][]) {
        const b = btn(x, height - 44, label, fn);
        x += b.width + 6;
      }
    }
    if (this.isNarrow()) {
      const b = btn(0, 10, this.panelOpen ? '◀ Map' : 'Panel ▶', () => {
        this.panelOpen = !this.panelOpen;
        this.panelScroll = 0;
        this.redraw();
      });
      b.setX(this.scale.width - b.width - 10);
      if (!this.panelOpen && this.view && (canAct(this.view, this.view.you ?? '') || canExploreMore(this.view, this.view.you ?? '') || canReact(this.view, this.view.you ?? ''))) {
        b.setBackgroundColor(ACCENT).setColor('#05070d').setText('Your turn ▶');
        b.setX(this.scale.width - b.width - 10);
      }
      if (!this.panelOpen && this.view?.you && combatWaiting(this.view).includes(this.view.you)) {
        b.setBackgroundColor(ACCENT).setColor('#05070d').setText('Your battle ▶');
        b.setX(this.scale.width - b.width - 10);
      }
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
    hit.on('pointerup', () => {
      if (!this.dragged) onClick();
    });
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

    g.fillStyle(s.kind === 'center' ? CENTER_FILL : SECTOR_FILL, 0.86).fillPoints(this.hexPolygon(size), true);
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

    this.anchors.sectorDiscs.set(`${s.q},${s.r}`, { x, y: y - size * 0.55 });
    this.anchors.sectors.set(`${s.q},${s.r}`, { x, y });
    if (owner) {
      const disc = this.add.graphics({ x, y: y - size * 0.55 });
      disc.fillStyle(PLAYER_COLORS[owner.color], 1).fillCircle(0, 0, size * 0.13);
      disc.lineStyle(1.5, 0x05070d, 0.8).strokeCircle(0, 0, size * 0.13);
      this.board.add(disc);
    }

    const fontSize = Math.max(9, Math.round(size * 0.2));
    this.board.add(this.add.text(x - size * 0.5, y - size * 0.42, `${s.vp}`, { fontFamily: FONT, fontSize: `${fontSize}px`, color: ACCENT, fontStyle: 'bold' }).setOrigin(0.5));

    this.drawPlanets(v, s, x, y, size, owner);

    // A face-down discovery waits here, top right.
    if (s.discovery) {
      const d = this.add.image(x + size * 0.48, y - size * 0.42, 'discovery');
      d.setScale((size * 0.3) / d.height);
      this.board.add(d);
      this.tweens.add({ targets: d, scale: { from: d.scale, to: d.scale * 1.12 }, duration: 900, yoyo: true, repeat: -1, ease: 'Sine.easeInOut' });
    }
    // A relic, for the Relic Key: a small cut gem beside the VP.
    if (tile(s.tileId).relic) {
      const gem = this.add.graphics({ x: x - size * 0.33, y: y - size * 0.42 });
      const k = Math.max(3, size * 0.075);
      const cut = [new Phaser.Math.Vector2(0, -k * 1.4), new Phaser.Math.Vector2(k, 0), new Phaser.Math.Vector2(0, k * 1.4), new Phaser.Math.Vector2(-k, 0)];
      gem.fillStyle(0xbfe9ff, 1).fillPoints(cut, true);
      gem.lineStyle(1, 0x05070d, 0.8).strokePoints(cut, true, true);
      this.board.add(gem);
    }
    // Monoliths stand on the left edge; Orbitals show up as a planet-like square.
    const monoliths = s.structures.filter((k) => k === 'monolith').length;
    for (let i = 0; i < monoliths; i++) {
      const m = this.add.image(x - size * 0.64 + i * size * 0.14, y + size * 0.12, 'structure-monolith').setOrigin(0.5, 1);
      m.setScale((size * 0.55) / m.height);
      this.board.add(m);
    }

    if (opts.onClick) this.hexButton(x, y, size, opts.onClick, g);
    if (opts.highlight === 'target' || opts.highlight === 'preview') {
      this.tweens.add({ targets: g, alpha: { from: 1, to: 0.65 }, duration: 700, yoyo: true, repeat: -1 });
    }
  }

  /** A pixel-art ship tinted in its owner's colour, with its engine glow on top. Returns its displayed width. */
  private shipSprite(container: Phaser.GameObjects.Container, kind: string, owner: string, x: number, y: number, height: number, alpha = 1): number {
    const key = `ship-${kind}`;
    if (!this.textures.exists(key)) return 0;
    const player = this.view?.players.find((p) => p.id === owner);
    // Canvas drawing can't tint sprites, so there a coloured base shows whose ship it is.
    if (player && this.renderer.type === Phaser.CANVAS) {
      const base = this.add.graphics({ x, y: y + height * 0.42 });
      base.fillStyle(PLAYER_COLORS[player.color], 0.9 * alpha).fillEllipse(0, 0, height * 0.9, height * 0.28);
      container.add(base);
    }
    const body = this.add.image(x, y, key).setAlpha(alpha);
    const scale = height / body.height;
    body.setScale(scale);
    if (player) body.setTint(PLAYER_COLORS[player.color]);
    else if (!isNpc(owner)) body.setTint(NPC_COLOR);
    const glow = this.add.image(x, y, `${key}-glow`).setScale(scale).setAlpha(alpha);
    container.add([body, glow]);
    return body.displayWidth;
  }

  /** Ships along the bottom of the hex: one sprite per owner and type, with a count. */
  private drawShips(v: PlayerView, at: Hex, ships: Ship[]) {
    const planned = ships.some((s) => s.id.startsWith('planned-'));
    if (ships.length === 0) return;
    const { x, y } = this.toScreen(at);
    const size = this.size - 2;
    const groups = new Map<string, { owner: string; kind: string; count: number }>();
    for (const s of ships) {
      const kind = s.type ?? s.owner;
      const key = `${s.owner}|${kind}`;
      const g = groups.get(key) ?? { owner: s.owner, kind, count: 0 };
      g.count++;
      groups.set(key, g);
    }
    const list = [...groups.values()];
    const h = size * 0.42;
    const step = h * 0.95;
    const total = list.length * step;
    list.forEach((grp, i) => {
      const gx = x - total / 2 + step / 2 + i * step;
      const gy = y + size * 0.42;
      this.shipSprite(this.board, grp.kind, grp.owner, gx, gy, grp.kind === 'gcds' ? h * 1.2 : h, planned ? 0.75 : 1);
      if (grp.count > 1) {
        this.board.add(
          this.add
            .text(gx + h * 0.36, gy + h * 0.22, `${grp.count}`, { fontFamily: FONT, fontSize: `${Math.max(10, Math.round(h * 0.4))}px`, color: '#ffffff', fontStyle: 'bold', stroke: '#05070d', strokeThickness: 3 })
            .setOrigin(0.5),
        );
      }
    });
    void v;
  }

  private drawPlanets(v: PlayerView, s: Sector, x: number, y: number, size: number, owner: Player | undefined) {
    const n = s.planets.length;
    if (n === 0) return;
    const me = this.me();
    const radius = size * 0.14;
    const spread = n === 1 ? 0 : size * 0.32;
    s.planets.forEach((planet, i) => {
      const a = -Math.PI / 2 + Math.PI / n + (i * 2 * Math.PI) / n;
      const px = x + spread * Math.cos(a);
      const py = y - 0.05 * size + spread * Math.sin(a) * 0.75;
      this.anchors.planets.set(`${s.q},${s.r},${i}`, { x: px, y: py });
      const sprite = this.add.image(px, py, `planet-${planet.type}`);
      sprite.setScale((radius * 2.3) / sprite.height);
      this.board.add(sprite);
      if (planet.advanced) {
        const ring = this.add.image(px, py, 'planet-ring');
        ring.setScale((radius * 2.9) / ring.width);
        this.board.add(ring);
      }
      const g = this.add.graphics({ x: px, y: py });
      if (planet.cube && owner) {
        const c = radius * 0.95;
        g.fillStyle(PLAYER_COLORS[owner.color], 1).fillRect(-c / 2, -c / 2, c, c);
        g.lineStyle(1, 0x05070d, 0.9).strokeRect(-c / 2, -c / 2, c, c);
      }
      this.board.add(g);

      const techOk = (cube: keyof typeof ADVANCED_PLANET_TECH) => !!me && me.techs.includes(ADVANCED_PLANET_TECH[cube]);
      const advancedOk = !planet.advanced || planet.type === 'orbital' || (!!me && (speciesOf(me).advancedWithoutTech || me.techs.includes('metasynthesis'))) || (planet.type === 'wild' ? RESOURCES.some(techOk) : techOk(planet.type));
      const canSettle =
        !!me && v.status === 'playing' && v.phase === 'actions' && s.owner === me.id && !me.passed && me.colonyShips > 0 && !planet.cube && advancedOk && (this.mode.kind === 'idle' || this.mode.kind === 'trade');
      if (canSettle) {
        g.lineStyle(2, 0xffffff, 1).strokeCircle(0, 0, radius + 3);
        const hit = this.add.zone(px, py, radius * 2.8, radius * 2.8).setInteractive({ useHandCursor: true });
        hit.on('pointerup', () => {
          if (!this.dragged) this.settle(s, i, planet, px, py);
        });
        this.board.add(hit);
      }
    });
  }

  private settle(s: Sector, index: number, planet: Planet, px: number, py: number) {
    if (planet.type !== 'wild' && planet.type !== 'orbital') {
      this.send({ type: 'colonize', q: s.q, r: s.r, planet: index, cube: planet.type });
      return;
    }
    // A wild planet takes any cube, an Orbital money or science: ask which.
    const choices = planet.type === 'orbital' ? (['money', 'science'] as const) : RESOURCES;
    this.popup.removeAll(true);
    const bg = this.add.graphics();
    bg.fillStyle(0x0b1120, 0.97).fillRoundedRect(px - 90, py + 14, 180, 12 + choices.length * 28, 8);
    bg.lineStyle(1, EDGE).strokeRoundedRect(px - 90, py + 14, 180, 12 + choices.length * 28, 8);
    this.popup.add(bg);
    choices.forEach((r, i) => {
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
    const left = Math.min(Math.max(8, x - w / 2), this.boardWidth() - w - 8);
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
    const w = this.panelW() - 36;
    let y = 18 + (this.isNarrow() ? 40 : 0);
    // The background stays put while the panel's contents scroll.
    this.panelBg.clear();
    this.panelBg.fillStyle(0x0b1120, 0.94).fillRect(left, 0, this.panelW(), height);
    this.panelBg.lineStyle(1, EDGE).lineBetween(left, 0, left, height);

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
      : `Round ${v.round} of ${ROUNDS}${v.phase === 'upkeep' ? ' · upkeep' : v.phase === 'combat' ? ' · battles' : ''} · sectors left: I ${v.stackCounts[1]}, II ${v.stackCounts[2]}, III ${v.stackCounts[3]}`,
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
        : v.phase === 'combat' ? (combatWaiting(v).includes(p.id) ? 'in battle' : '')
        : p.eliminated ? 'out of the game' : p.passed ? (active ? 'reacting' : 'passed') : active ? 'playing' : '';
      const hiddenRep = p.id !== v.you && v.status !== 'finished' && p.reputation.length > 0 ? ` +${p.reputation.length}?` : '';
      // Two lines: name and score/status, then species (and autopilot) in small type.
      this.panel.add(this.add.text(x + 18, y, `${p.name}${p.id === v.you ? ' (you)' : ''}`, { fontFamily: FONT, fontSize: '14px', color: INK, fontStyle: active ? 'bold' : 'normal' }));
      this.panel.add(
        this.add
          .text(x + w, y, [v.status === 'lobby' ? '' : `${sc[p.id] ?? 0}${hiddenRep} VP`, status].filter(Boolean).join(' · '), { fontFamily: FONT, fontSize: '13px', color: active ? ACCENT : MUTED })
          .setOrigin(1, 0),
      );
      if (v.status === 'lobby' && v.you === v.hostId && p.id !== v.you) {
        const b = this.button(x, y, 'Remove', () => this.send({ type: 'kick', playerId: p.id }), 'secondary');
        b.setX(x + w - b.width);
      }
      const sp = speciesStyle(p.species ?? 'terran');
      const sub = this.add.text(x + 18, y + 18, `${sp.mark} ${SPECIES[p.species ?? 'terran'].name}`, { fontFamily: FONT, fontSize: '11px', color: sp.color });
      this.panel.add(sub);
      if (p.autopilot) this.panel.add(this.add.text(x + 24 + sub.width, y + 18, '· on autopilot', { fontFamily: FONT, fontSize: '11px', color: ACCENT }));
      y += 36;
    }
    y += 6;

    const me = this.me();
    if (v.status === 'lobby') {
      if (me) {
        buttonRow([{ label: `Species: ${SPECIES[me.species ?? 'terran'].name}`, onClick: () => this.speciesDialog.open(v), kind: 'secondary' }]);
      }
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
      const dipOn = v.players.length >= 3 && (v.diplomacy ?? v.players.length >= 4);
      const dipLabel = v.players.length < 3 ? 'Diplomacy: needs 3+ players' : `Diplomacy: ${dipOn ? 'on' : 'off'}${v.diplomacy === null ? ' (default)' : ''}`;
      if (me && me.id === v.hostId) {
        // Bots fill empty seats, for testing or for a game with fewer friends.
        buttonRow([
          { label: 'Add a bot', onClick: () => this.send({ type: 'addBot' }), kind: v.players.length >= 4 ? 'disabled' : 'secondary' },
        ]);
        // Removed by mistake? Their link works again after this.
        const kicked = v.kicked ?? [];
        if (kicked.length) buttonRow(kicked.map((k) => ({ label: `Let ${k.name} back in`, onClick: () => this.send({ type: 'unkick', playerId: k.id }), kind: 'secondary' as const })));
        buttonRow([{ label: dipLabel, onClick: () => this.send({ type: 'setDiplomacy', on: !dipOn }), kind: v.players.length < 3 ? 'disabled' : 'secondary' }]);
      } else {
        text(dipLabel, 12, MUTED);
      }
      if (me && me.id === v.hostId) {
        const enough = v.players.length >= 2;
        buttonRow([{ label: enough ? 'Start game' : 'Need 2+ players', onClick: () => this.send({ type: 'start' }), kind: enough ? 'primary' : 'disabled' }]);
      }
      if (me && me.id !== v.hostId) {
        const host = v.players.find((p) => p.id === v.hostId);
        // Each browser is its own player, so a second browser on the same computer isn't the host.
        text(`Only the host${host ? `, ${host.name},` : ''} can add bots and start the game.`, 12, MUTED);
      }
      if (me) {
        buttonRow([
          {
            label: 'Leave game',
            onClick: () => {
              this.leaving = true;
              this.send({ type: 'leave' });
            },
            kind: 'secondary',
          },
        ]);
      } else if (v.removed) {
        text('The host removed you from this game.', 13, DANGER);
      } else {
        const full = v.players.length >= 4;
        text(full ? 'The lobby is full; you are watching.' : 'You are watching.', 13, MUTED);
        if (!full) buttonRow([{ label: 'Join this game', onClick: () => this.connection.takeSeat() }]);
      }
    }

    if (me && v.status !== 'lobby') y = this.drawPlayerBoard(me, x, y, w, v.status === 'playing');
    if (me && v.status === 'playing') y = this.drawActionSpaces(v, me, x, y, w);

    // Discoveries waiting for a decision: use the reward, or keep it face down for VP.
    if (me && v.status === 'playing') {
      me.discoveries.forEach((d, index) => {
        if (d.status !== 'new') return;
        const def = DISCOVERIES[d.id];
        if (!def) return;
        const top = y;
        const card = this.add.graphics();
        this.panel.add(card);
        y += 8;
        const icon = this.add.image(x + 22, y + 14, 'discovery').setScale(2);
        this.anchors.discoveryCard ??= { x: x + 22, y: y + 14 };
        this.panel.add(icon);
        this.panel.add(this.add.text(x + 44, y, `Discovery: ${def.name}`, { fontFamily: FONT, fontSize: '14px', color: ACCENT, fontStyle: 'bold' }));
        this.panel.add(this.add.text(x + 44, y + 18, def.text, { fontFamily: FONT, fontSize: '12px', color: INK, wordWrap: { width: w - 54 } }));
        y += 44;
        const row: ButtonSpec[] = [
          { label: 'Use it', onClick: () => this.send({ type: 'resolveDiscovery', index, keep: false }), kind: v.combat ? 'disabled' : 'primary' },
          { label: `Keep for ${DISCOVERY_VP} VP`, onClick: () => this.send({ type: 'resolveDiscovery', index, keep: true }), kind: v.combat ? 'disabled' : 'secondary' },
        ];
        // Buttons are indented inside the card.
        let bx = x + 10;
        let rowH = 0;
        for (const b of row) {
          const obj = this.button(bx, y, b.label, b.onClick, b.kind ?? 'primary');
          bx += obj.width + 8;
          rowH = Math.max(rowH, obj.height);
        }
        y += rowH + 10;
        card.fillStyle(0x2a2410, 0.95).fillRoundedRect(x, top, w, y - top, 8);
        card.lineStyle(1.5, 0xe8c547, 0.9).strokeRoundedRect(x, top, w, y - top, 8);
        this.tweens.add({ targets: icon, angle: { from: -8, to: 8 }, duration: 700, yoyo: true, repeat: -1, ease: 'Sine.easeInOut' });
        y += 10;
      });
    }

    if (me?.relics && v.status === 'playing') {
      text(`${me.relics} relic${me.relics === 1 ? '' : 's'} to open: take ${RELIC_REWARD} of one resource${me.relics === 1 ? '' : ' for each'}.`, 13, ACCENT);
      buttonRow(RESOURCES.map((r) => ({ label: `+${RELIC_REWARD} ${r}`, onClick: () => this.send({ type: 'claimRelic', resource: r }) })));
    }

    if (me && v.status === 'playing' && v.diplomacy) this.drawDiplomacy(v, me, text, buttonRow);

    if (v.status === 'playing' && v.phase === 'combat') {
      const waiting = combatWaiting(v);
      const others = v.players.filter((p) => waiting.includes(p.id) && p.id !== v.you).map((p) => p.name);
      if (me && waiting.includes(me.id)) text('Your battle is waiting for you.', 14, ACCENT, true);
      if (others.length) text(`Waiting for ${others.join(' and ')} in battle. The next round starts when every battle is over.`, 13, MUTED);
      buttonRow([{ label: me && waiting.includes(me.id) ? 'Fight' : 'See the battles', onClick: () => this.battleDialog.open(v), kind: me && waiting.includes(me.id) ? 'primary' : 'secondary' }]);
    } else if (v.status === 'playing' && me && v.phase === 'upkeep') {
      if (v.upkeepPending.includes(me.id)) {
        const short = -upkeepBalance(me);
        text(`Upkeep: you are ${short} money short. Trade resources into money, or click one of your sectors on the map to give it up. The next round starts when everyone can pay.`, 13, DANGER);
        buttonRow(
          (['science', 'materials'] as const).map((from) => ({
            label: `${tradeRate(me)} ${from} → 1 money`,
            onClick: () => this.send({ type: 'trade', from, to: 'money', amount: 1 }),
            kind: me.storage[from] >= tradeRate(me) ? ('primary' as const) : ('disabled' as const),
          })),
        );
      } else {
        const waiting = v.players.filter((p) => v.upkeepPending.includes(p.id)).map((p) => p.name);
        text(`Upkeep: you can pay. Waiting for ${waiting.join(' and ')} to trade or give up sectors.`, 13, MUTED);
      }
    } else if (v.status === 'playing' && me) {
      if (v.pending && v.pending.playerId === me.id) {
        const n = v.pending.rotations.length;
        const guarded = tile(v.pending.tileId).guards.some((g) => !friendly(v, me.id, g));
        text(
          `Place your ring ${roman(v.pending.ring)} sector. It must connect a wormhole to one of yours.${guarded ? ' It is guarded: you can take it only after beating its guards.' : ''}`,
          13,
          ACCENT,
        );
        buttonRow([
          ...(n > 1 ? [{ label: `Rotate (${(this.rotationIndex % n) + 1}/${n})`, onClick: () => { this.rotationIndex++; this.redraw(); }, kind: 'secondary' as const }] : []),
          ...(guarded ? [] : [{ label: 'Place + take control', onClick: () => this.place(true), kind: me.discsOnTrack > 0 ? ('primary' as const) : ('disabled' as const) }]),
          { label: guarded ? 'Place' : 'Place only', onClick: () => this.place(false), kind: guarded ? 'primary' : 'secondary' },
          ...(v.pending.other ? [{ label: 'See the other sector', onClick: () => { this.rotationIndex = 0; this.send({ type: 'swapSector' }); }, kind: 'secondary' as const }] : []),
          { label: v.pending.other ? 'Discard both' : 'Discard', onClick: () => this.send({ type: 'discardSector' }), kind: 'secondary' },
        ]);
      } else if (v.pending) {
        text(`${v.players.find((p) => p.id === v.pending!.playerId)?.name ?? 'Someone'} is placing a sector.`, 13, MUTED);
      } else if (canExploreMore(v, me.id) && !me.autopilot) {
        text('Explore another sector as part of the same action: click a glowing zone, or stop here.', 13, ACCENT);
        buttonRow([{ label: 'Done exploring', onClick: () => this.send({ type: 'endExplore' }), kind: 'secondary' }]);
      } else if (canAct(v, me.id) || canReact(v, me.id)) {
        this.drawActions(v, me, text, buttonRow);
      } else {
        const active = v.players.find((p) => p.seat === v.activeSeat);
        const waiting = `Waiting for ${active?.name ?? 'the next player'}.`;
        text(me.passed ? `You have passed${me.reactions ? '; you get a reaction turn when it comes round' : ' and skip reactions this round'}. ${waiting}` : waiting, 13, MUTED);
      }
      if (this.mode.kind === 'trade') {
        for (const to of RESOURCES) {
          buttonRow(
            RESOURCES.filter((f) => f !== to).map((from) => ({
              label: `${tradeRate(me)} ${from} → 1 ${to}`,
              onClick: () => this.send({ type: 'trade', from, to, amount: 1 }),
              kind: me.storage[from] >= tradeRate(me) ? ('secondary' as const) : ('disabled' as const),
            })),
          );
        }
      }
    } else if (v.status === 'finished') {
      const names = v.players.filter((p) => v.winnerIds.includes(p.id)).map((p) => p.name);
      text(`Winner: ${names.join(' and ')}`, 17, ACCENT, true);
      const breakdown = scoreBreakdown(v);
      const rows = [...v.players].sort((a, b) => (breakdown[b.id]?.total ?? 0) - (breakdown[a.id]?.total ?? 0));
      text(['Final scores (sectors + reputation + techs + discoveries + monoliths + diplomacy + species):', ...rows.map((p) => {
        const b = breakdown[p.id]!;
        return `${p.name}: ${b.total} VP  (${b.sectors} + ${b.reputation} + ${b.techs} + ${b.discoveries} + ${b.monoliths} + ${b.diplomacy} + ${b.species})`;
      })].join('\n'), 13, INK);
      buttonRow([{ label: 'Game summary', onClick: () => this.showSummary(v) }]);
    }

    // Always-available tools.
    const tools: ButtonSpec[] = [];
    if (v.status === 'playing' && me && v.phase === 'actions' && !me.passed) {
      tools.push({ label: this.mode.kind === 'trade' ? 'Close trade' : `Trade ${tradeRate(me)}:1`, onClick: () => this.setMode(this.mode.kind === 'trade' ? { kind: 'idle' } : { kind: 'trade' }), kind: 'secondary' });
    }
    if (v.status !== 'lobby') tools.push({ label: 'Techs', onClick: () => me && this.research.open(v, me, canAct(v, me.id)), kind: me ? 'secondary' : 'disabled' });
    // One still being fought is on the battle table instead.
    const over = v.battles.filter((b) => !b.live);
    if (over.length > 0) tools.push({ label: `Replays (${over.length})`, onClick: () => this.playReplay(over, 0), kind: 'secondary' });
    if (me) tools.push({ label: 'Notifications', onClick: () => this.openNotifications(v), kind: 'secondary' });
    tools.push({
      // Labels say what a click does, so a muted game reads as "turn it on".
      label: sound.muted ? 'Turn effects on' : sound.ready ? 'Mute effects' : 'Sound: tap to start',
      kind: sound.muted ? 'primary' : 'secondary',
      onClick: () => {
        // A tap on "tap to start" wakes the audio (that click is the gesture) and plays a test chime.
        if (!sound.muted && !sound.ready) {
          this.time.delayedCall(150, () => {
            sound.play('turn');
            this.redraw();
          });
          return;
        }
        sound.setMuted(!sound.muted);
        if (!sound.muted) this.time.delayedCall(150, () => sound.play('turn'));
        this.redraw();
      },
    });
    tools.push({
      label: music.on ? 'Mute music' : 'Turn music on',
      kind: music.on ? 'secondary' : 'primary',
      onClick: () => {
        music.setOn(!music.on);
        this.redraw();
      },
    });
    if (me && v.status === 'playing') tools.push({ label: 'Battle orders', onClick: () => this.ordersDialog.open(me, v.edition >= 2), kind: 'secondary' });
    if (me && v.status === 'playing') {
      tools.push({ label: me.autopilot ? 'Autopilot: on' : 'Autopilot', onClick: () => this.send({ type: 'setAutopilot', on: !me.autopilot }), kind: me.autopilot ? 'primary' : 'secondary' });
    }
    if (tools.length) buttonRow(tools);

    text('Log', 12, MUTED, true);
    for (const entry of v.log.slice(-30).reverse()) text(entry.text, 12, MUTED);
    // The panel scrolls (wheel or drag) when it's taller than the screen.
    this.panelContent = y + 12;
    this.panelScroll = Math.max(0, Math.min(this.panelScroll, this.panelContent - height));
  }

  /**
   * Offers to and from you, relations you have, and who you could offer relations to on
   * your turn (offering is free). Draws through the panel's own text and button helpers.
   */
  private drawDiplomacy(v: PlayerView, me: Player, text: (t: string, size?: number, color?: string, bold?: boolean) => Phaser.GameObjects.Text, buttonRow: (b: ButtonSpec[]) => void): void {
    const name = (id: string) => v.players.find((p) => p.id === id)?.name ?? 'Someone';
    const cubeButtons = (label: (r: Resource) => string, act: (r: Resource) => void, kind: ButtonKind = 'secondary'): ButtonSpec[] =>
      RESOURCES.map((r) => ({ label: label(r), onClick: () => act(r), kind: me.populationOnTrack[r] > 0 ? kind : ('disabled' as const) }));
    let wrote = false;
    const heading = () => {
      if (!wrote) text('Diplomacy', 13, '#b48cff', true);
      wrote = true;
    };
    for (const offer of v.proposals.filter((o) => o.to === me.id)) {
      heading();
      text(`${name(offer.from)} offers relations, sending a ${offer.cube} cube. Accept by sending one of yours (+1 VP each, and both of you produce more):`, 12, INK);
      buttonRow([...cubeButtons((r) => `Send ${r}`, (r) => this.send({ type: 'answerDiplomacy', from: offer.from, accept: true, cube: r }), 'primary'), { label: 'Decline', onClick: () => this.send({ type: 'answerDiplomacy', from: offer.from, accept: false }), kind: 'secondary' }]);
    }
    for (const offer of v.proposals.filter((o) => o.from === me.id)) {
      heading();
      text(`Waiting for ${name(offer.to)} to answer your offer.`, 12, MUTED);
    }
    const partners = v.players.filter((p) => p.id !== me.id && inRelations(me, p));
    if (partners.length) {
      heading();
      text(`Ambassadors: ${me.ambassadors.map((a) => `${name(a.from)} (${a.cube})`).join(', ')}. Moving into a partner's space breaks relations.`, 12, MUTED);
    }
    if (v.traitor) {
      heading();
      text(v.traitor === me.id ? 'You hold the Traitor tile (−2 VP, no new relations).' : `${name(v.traitor)} holds the Traitor tile.`, 12, v.traitor === me.id ? DANGER : MUTED);
    }
    if (canAct(v, me.id) && this.mode.kind === 'idle') {
      const options = v.players.filter((p) => p.id !== me.id && !diplomacyProblem(v, me, p) && !v.proposals.some((o) => (o.from === me.id && o.to === p.id) || (o.from === p.id && o.to === me.id)));
      for (const p of options) {
        heading();
        if (this.offerTo === p.id) {
          text(`Offer relations to ${p.name}: which cube do you send?`, 12, ACCENT);
          buttonRow([...cubeButtons((r) => r, (r) => { this.offerTo = null; this.send({ type: 'proposeDiplomacy', to: p.id, cube: r }); }, 'primary'), { label: 'Cancel', onClick: () => { this.offerTo = null; this.redraw(); }, kind: 'secondary' }]);
        } else {
          buttonRow([{ label: `Offer relations to ${p.name}`, onClick: () => { this.offerTo = p.id; this.redraw(); }, kind: 'secondary' }]);
        }
      }
    }
  }

  /**
   * The digital player board, laid out like the physical one so costs are visible:
   * - population tracks: cubes still on the track hide production values; the last uncovered
   *   value is what that resource produces each round;
   * - influence track: discs still on the track hide upkeep coins; the last uncovered coin is
   *   this round's upkeep. Discs on sectors and on actions are shown separately.
   * Returns the new y.
   */
  private drawPlayerBoard(me: Player, x: number, y: number, w: number, forecast: boolean): number {
    const box = this.add.graphics();
    this.panel.add(box);
    const top = y;
    const inner = x + 10;
    const innerW = w - 20;
    y += 10;
    const income = incomePreview(me);
    const small = (tx: number, ty: number, t: string, color = MUTED, size = 10, origin = 0.5) =>
      this.panel.add(this.add.text(tx, ty, t, { fontFamily: FONT, fontSize: `${size}px`, color }).setOrigin(origin, 0));

    // Population tracks.
    const tables = economyOf(me);
    const slots = tables.cubes;
    const slotW = innerW / (slots + 1);
    for (const r of RESOURCES) {
      const placed = slots - me.populationOnTrack[r];
      const change = income[r];
      const label = this.add.text(inner, y, `${me.storage[r]} ${r}`, { fontFamily: FONT, fontSize: '13px', color: RESOURCE_CSS[r], fontStyle: 'bold' });
      this.panel.add(label);
      this.anchors.storage[r] = { x: inner + label.width - 32, y: y + 8 };
      const detail = !forecast ? '' : r === 'money' ? `${change >= 0 ? '+' : ''}${change} next round (${production(me, r)} − ${upkeep(me)} upkeep)` : `+${change} next round`;
      const danger = r === 'money' && me.storage.money + change < 0;
      this.panel.add(this.add.text(inner + innerW, y + 1, detail, { fontFamily: FONT, fontSize: '11px', color: danger ? DANGER : MUTED }).setOrigin(1, 0));
      y += 17;
      const g = this.add.graphics();
      this.panel.add(g);
      // Slot 0 is the base production, always visible; the other slots hold the cubes.
      for (let i = 0; i <= slots; i++) {
        const cx = inner + slotW * (i + 0.5);
        this.anchors.track[r][i] = { x: cx, y: y + 11 };
        const uncovered = i <= placed;
        const current = i === placed;
        g.fillStyle(current ? RESOURCE_COLORS[r] : 0x0b1120, current ? 0.35 : 1).fillRoundedRect(cx - slotW / 2 + 1, y, slotW - 2, 22, 3);
        if (uncovered) {
          small(cx, y + 5, `${tables.production[i] ?? ''}`, current ? INK : MUTED, current ? 11 : 10);
        } else {
          g.fillStyle(RESOURCE_COLORS[r], 1).fillRect(cx - 6, y + 5, 12, 12);
          g.lineStyle(1, 0x05070d, 0.8).strokeRect(cx - 6, y + 5, 12, 12);
        }
      }
      y += 28;
    }

    // Influence track: discs cover upkeep coins, rightmost first.
    const spaces = influenceSpaces(me);
    const discW = innerW / spaces;
    const off = uncoveredSpaces(me);
    // Extra discs that don't fit are stacked on the first space.
    const stacked = Math.max(0, me.discsOnTrack - spaces);
    const player = this.view?.players.find((p) => p.id === me.id);
    const discColor = player ? PLAYER_COLORS[player.color] : 0xffffff;
    this.panel.add(this.add.text(inner, y, `Influence · upkeep ${upkeep(me)}`, { fontFamily: FONT, fontSize: '13px', color: INK, fontStyle: 'bold' }));
    this.panel.add(this.add.text(inner + innerW, y + 1, `${me.discsOnTrack} of ${totalDiscs(me)} discs free`, { fontFamily: FONT, fontSize: '11px', color: MUTED }).setOrigin(1, 0));
    y += 17;
    const tg = this.add.graphics();
    this.panel.add(tg);
    for (let i = 0; i < spaces; i++) {
      const cx = inner + discW * (i + 0.5);
      this.anchors.discs[i] = { x: cx, y: y + 11 };
      // Slot i shows the upkeep you pay once i+1 spaces are uncovered.
      const uncovered = i < off;
      const current = i === off - 1;
      tg.fillStyle(current ? 0xe8c547 : 0x0b1120, current ? 0.3 : 1).fillRoundedRect(cx - discW / 2 + 1, y, discW - 2, 22, 3);
      if (uncovered) {
        small(cx, y + 5, `${tables.upkeep[Math.min(i + 1, tables.upkeep.length - 1)]}`, current ? INK : MUTED, current ? 11 : 10);
      } else {
        tg.fillStyle(discColor, 1).fillCircle(cx, y + 11, Math.min(8, discW / 2 - 2));
        tg.lineStyle(1, 0x05070d, 0.8).strokeCircle(cx, y + 11, Math.min(8, discW / 2 - 2));
        if (i === 0 && stacked > 0) small(cx, y + 5, `+${stacked}`, '#05070d', 10);
      }
    }
    y += 26;
    // Colony ships, techs, reputation.
    const cs = this.add.graphics();
    this.panel.add(cs);
    small(inner, y + 1, 'Colony ships', INK, 12, 0);
    for (let i = 0; i < speciesOf(me).colonyShips; i++) {
      const cx = inner + 88 + i * 18;
      if (i < me.colonyShips) cs.fillStyle(0xd8deea, 1).fillTriangle(cx - 6, y + 13, cx + 6, y + 13, cx, y + 2);
      else cs.lineStyle(1, 0x5b6478, 1).strokeTriangle(cx - 6, y + 13, cx + 6, y + 13, cx, y + 2);
    }
    y += 20;
    const rep = me.reputation.reduce((a, b) => a + b, 0);
    small(inner, y, `Techs ${me.techs.length} (${techVp(me)} VP) · Reputation ${rep} VP${me.reputation.length ? ` (${me.reputation.join(', ')})` : ''}`, MUTED, 11, 0);
    y += 16;
    const kept = me.discoveries.filter((d) => d.status === 'kept').length;
    const used = me.discoveries.filter((d) => d.status === 'used').length;
    if (kept + used > 0 || me.ancientParts.length > 0) {
      const parts = me.ancientParts.length ? ` · Ancient parts: ${me.ancientParts.map((id) => PARTS[id]?.name ?? id).join(', ')}` : '';
      const line = this.add.text(inner, y, `Discoveries: ${kept} kept (${kept * DISCOVERY_VP} VP), ${used} used${parts}`, { fontFamily: FONT, fontSize: '11px', color: MUTED, wordWrap: { width: innerW } });
      this.panel.add(line);
      y += line.height + 4;
    }
    y += 4;

    if (forecast && me.storage.money + income.money < 0) {
      const warn = this.add.text(inner, y, "You can't pay upkeep yet: before the next round you'll have to trade or give up sectors.", { fontFamily: FONT, fontSize: '12px', color: DANGER, wordWrap: { width: innerW } });
      this.panel.add(warn);
      y += warn.height + 6;
    }
    box.fillStyle(0x121b31, 0.96).fillRoundedRect(x, top, w, y - top, 8);
    return y + 10;
  }

  /**
   * The six action spaces of your player board. A disc spent on an action sits on its space
   * until the round ends. On your turn, tapping a space takes that action.
   */
  private drawActionSpaces(v: PlayerView, me: Player, x: number, top: number, w: number): number {
    const color = PLAYER_COLORS[me.color];
    const free = !me.autopilot && !v.pending && !canExploreMore(v, me.id) && me.discsOnTrack > 0;
    const anyShips = v.ships.some((s) => s.owner === me.id && s.type !== 'starbase');
    const acting = free && canAct(v, me.id);
    const reacting = free && canReact(v, me.id);
    const start: Record<ActionKind, () => void> = {
      explore: () => this.setMode({ kind: 'explore' }),
      influence: () => this.setMode({ kind: 'influence', steps: [] }),
      research: () => this.research.open(v, me, true),
      upgrade: () => this.upgradeDialog.open(me),
      build: () => this.setMode({ kind: 'build', ship: 'interceptor', builds: [] }),
      move: () => this.setMode({ kind: 'move', moves: [], selected: null }),
    };
    const gap = 6;
    const tw = (w - gap * 2) / 3;
    const th = 80;
    let y = top;
    ACTIONS.forEach((a, i) => {
      const tx = x + (i % 3) * (tw + gap);
      const ty = y + Math.floor(i / 3) * (th + gap);
      const on =
        (acting && (a.kind !== 'explore' || exploreTargets(v, me.id).length > 0) && (a.kind !== 'move' || anyShips)) ||
        (reacting && (a.kind === 'upgrade' || a.kind === 'build' || (a.kind === 'move' && anyShips)));
      const picked = this.mode.kind === a.kind;
      const g = this.add.graphics();
      this.panel.add(g);
      const paint = (hover: boolean) => {
        g.clear();
        g.fillStyle(picked ? 0x2a2410 : hover ? 0x22304f : on ? 0x18233d : 0x0e1526, 1).fillRoundedRect(tx, ty, tw, th, 8);
        g.lineStyle(picked || hover ? 2 : 1, picked || on ? 0xe8c547 : EDGE, picked || hover ? 1 : on ? 0.6 : 1).strokeRoundedRect(tx, ty, tw, th, 8);
        // The groove the discs lie in.
        g.fillStyle(0x05070d, 0.75).fillRoundedRect(tx + 6, ty + th - 26, tw - 12, 20, 10);
      };
      paint(false);
      const alpha = on || picked ? 1 : 0.5;
      this.panel.add(this.add.image(tx + 24, ty + 26, `action-${a.kind}`).setScale(2).setAlpha(alpha));
      const label = this.add.text(tx + 42, ty + 10, a.name, { fontFamily: FONT, fontSize: '11px', color: INK, fontStyle: 'bold' }).setAlpha(alpha);
      this.panel.add(label);
      if (label.width > tw - 46) label.setScale((tw - 46) / label.width);
      this.panel.add(this.add.text(tx + 42, ty + 26, `×${activationsFor(me, a.kind)}`, { fontFamily: FONT, fontSize: '12px', color: MUTED }).setAlpha(alpha));

      const discs = me.actionDiscs?.[a.kind] ?? 0;
      const r = 7;
      // Discs overlap like a slid stack once they no longer fit side by side.
      const step = discs > 1 ? Math.min(r * 2 + 3, (tw - 16 - r * 2) / (discs - 1)) : 0;
      const dg = this.add.graphics();
      this.panel.add(dg);
      for (let d = 0; d < discs; d++) {
        const cx = tx + 8 + r + d * step, cy = ty + th - 16;
        dg.fillStyle(0x05070d, 0.9).fillCircle(cx, cy + 1.5, r);
        dg.fillStyle(color, 1).fillCircle(cx, cy, r);
        dg.lineStyle(1, 0xffffff, 0.45).strokeCircle(cx, cy, r - 2.5);
        dg.lineStyle(1, 0x05070d, 0.9).strokeCircle(cx, cy, r);
      }
      this.anchors.actions[a.kind] = { x: tx + 8 + r + Math.max(0, discs - 1) * step, y: ty + th - 16 };

      if (on) {
        const hit = this.add.zone(tx, ty, tw, th).setOrigin(0).setInteractive({ useHandCursor: true });
        hit.on('pointerover', () => paint(true));
        hit.on('pointerout', () => paint(false));
        hit.on('pointerup', () => {
          if (this.dragged) return;
          sound.play('click');
          if (picked) this.setMode({ kind: 'idle' });
          else start[a.kind]();
        });
        this.panel.add(hit);
      }
    });
    y += th * 2 + gap + 8;
    // Discs spent before the game kept track of which action they went to.
    const loose = me.discsOnActions - ACTIONS.reduce((n, a) => n + (me.actionDiscs?.[a.kind] ?? 0), 0);
    if (loose > 0) {
      this.panel.add(this.add.text(x, y, `${loose} more disc${loose === 1 ? '' : 's'} spent earlier this round`, { fontFamily: FONT, fontSize: '11px', color: MUTED }));
      y += 18;
    }
    return y + 4;
  }

  private drawActions(v: PlayerView, me: Player, text: (t: string, size?: number, color?: string) => unknown, buttonRow: (b: ButtonSpec[]) => void) {
    if (me.autopilot) {
      text('The autopilot is playing your seat. Turn it off under the tools below to take over.', 13, ACCENT);
      return;
    }
    const hasDisc = me.discsOnTrack > 0;
    const mode = this.mode;
    const reacting = me.passed;
    const buildLimit = activationsFor(me, 'build');
    const moveLimit = activationsFor(me, 'move');
    const cancel: ButtonSpec = { label: 'Cancel', onClick: () => this.setMode({ kind: 'idle' }), kind: 'secondary' };
    if (mode.kind === 'explore') {
      text('Click a glowing zone to explore it.', 13, ACCENT);
      buttonRow([cancel]);
      return;
    }
    if (mode.kind === 'influence') {
      const chosen = mode.steps.map((st) => (st.to === 'track' ? 'take a disc back' : 'take a sector')).join(', ');
      text(`Influence (${mode.steps.length}/${activationsFor(me, 'influence')}): click a glowing sector to take it, or one of yours to take its disc back. Also readies up to 2 colony ships.${chosen ? ` Chosen: ${chosen}.` : ''}`, 13, ACCENT);
      buttonRow([{ label: 'Confirm', onClick: () => { this.send({ type: 'influence', steps: mode.steps }); this.mode = { kind: 'idle' }; } }, cancel]);
      return;
    }
    if (mode.kind === 'build') {
      const costOf = (b: Buildable) => (isStructure(b) ? structureCost(me, b) : buildCost(me, b));
      const cost = mode.builds.reduce((a, b) => a + costOf(b.ship), 0);
      text(`${reacting ? 'Reaction: build' : 'Build'} (${mode.builds.length}/${buildLimit}, ${cost} materials): pick a type, then click a sector you control.`, 13, ACCENT);
      buttonRow(
        SHIP_TYPES.filter((t) => !SHIP_TECH[t] || me.techs.includes(SHIP_TECH[t]!)).map((t) => {
          const have = v.ships.filter((s) => s.owner === me.id && s.type === t).length + mode.builds.filter((b) => b.ship === t).length;
          const label = `${SHIP_CLASSES[t].name} ${buildCost(me, t)}`;
          return { label: mode.ship === t ? `▸ ${label}` : label, onClick: () => this.setMode({ ...mode, ship: t }), kind: have >= SHIP_CLASSES[t].limit ? ('disabled' as const) : mode.ship === t ? ('primary' as const) : ('secondary' as const) };
        }),
      );
      const structures = (Object.keys(STRUCTURES) as StructureKind[]).filter((k) => me.techs.includes(STRUCTURES[k].tech));
      if (structures.length) {
        buttonRow(
          structures.map((k) => {
            const label = `${STRUCTURES[k].name} ${structureCost(me, k)}`;
            return { label: mode.ship === k ? `▸ ${label}` : label, onClick: () => this.setMode({ ...mode, ship: k }), kind: mode.ship === k ? ('primary' as const) : ('secondary' as const) };
          }),
        );
      }
      buttonRow([
        { label: 'Confirm', onClick: () => { this.send({ type: 'build', builds: mode.builds }); this.mode = { kind: 'idle' }; }, kind: mode.builds.length && cost <= me.storage.materials ? 'primary' : 'disabled' },
        cancel,
      ]);
      return;
    }
    if (mode.kind === 'move') {
      text(
        mode.selected
          ? 'Click where the ship should go (glowing sectors are in range). Entering a sector with enemies stops it there.'
          : `${reacting ? 'Reaction: move' : 'Move'} (${mode.moves.length}/${moveLimit}): click a sector with a ship of yours that can leave.`,
        13,
        ACCENT,
      );
      buttonRow([
        { label: 'Confirm', onClick: () => { this.send({ type: 'move', moves: mode.moves }); this.mode = { kind: 'idle' }; }, kind: mode.moves.length ? 'primary' : 'disabled' },
        cancel,
      ]);
      return;
    }
    if (reacting) {
      text('Reaction turn: you have passed, but may Upgrade, Build or Move once above (it takes a disc), or skip.', 13, ACCENT);
      buttonRow([
        { label: 'Skip', onClick: () => this.send({ type: 'skipReaction' }), kind: 'secondary' },
        { label: 'No more reactions', onClick: () => this.send({ type: 'skipReaction', rest: true }), kind: 'secondary' },
      ]);
      return;
    }
    text(hasDisc ? 'Your turn: pick an action above. It takes an influence disc, which raises upkeep.' : 'Your turn. No discs left: you can only pass.', 13, ACCENT);
    buttonRow([
      { label: 'Pass', onClick: () => this.send({ type: 'pass' }), kind: 'secondary' },
      { label: 'Pass, no reactions', onClick: () => this.send({ type: 'pass', reactions: false }), kind: 'secondary' },
    ]);
    const firstToPass = !v.players.some((p) => p.passed);
    if (firstToPass) text('First to pass gets +2 money and starts next round. After passing you may still react (Upgrade, Build or Move once per turn).', 12, MUTED);
  }

  private place(takeControl: boolean) {
    const p = this.view?.pending;
    if (!p) return;
    this.send({ type: 'placeSector', rotation: p.rotations[this.rotationIndex % p.rotations.length] ?? 0, takeControl });
  }

  // ---- Hover info ----------------------------------------------------------------------

  /** Show what's in the sector under the pointer: owner, planets, ships and their stats. */
  private hover(px: number, py: number) {
    const v = this.view;
    const busy = this.overlay.length > 0 || this.popup.length > 0;
    if (!v || v.status === 'lobby' || busy || this.dragging || px > this.boardWidth()) {
      this.tooltip.setVisible(false);
      return;
    }
    const h = pixelToHex(px - this.origin.x, py - this.origin.y, this.size);
    const sector = v.sectors.find((x) => x.q === h.q && x.r === h.r);
    if (!sector) {
      this.tooltip.setVisible(false);
      return;
    }
    const lines = this.describeSector(v, sector);
    this.tooltip.removeAll(true);
    const text = this.add.text(10, 8, lines.join('\n'), { fontFamily: FONT, fontSize: '12px', color: INK, lineSpacing: 3, wordWrap: { width: 280 } });
    const bg = this.add.graphics();
    bg.fillStyle(0x05070d, 0.94).fillRoundedRect(0, 0, text.width + 20, text.height + 16, 8);
    bg.lineStyle(1, EDGE).strokeRoundedRect(0, 0, text.width + 20, text.height + 16, 8);
    this.tooltip.add([bg, text]);
    // Keep it on the board, beside the pointer.
    const w = text.width + 20, hgt = text.height + 16;
    const boardW = this.boardWidth();
    const x = px + 18 + w > boardW ? px - 18 - w : px + 18;
    const y = Math.min(Math.max(8, py - hgt / 2), this.scale.height - hgt - 8);
    this.tooltip.setPosition(x, y).setVisible(true);
  }

  private describeSector(v: PlayerView, s: Sector): string[] {
    const owner = v.players.find((p) => p.id === s.owner);
    const lines: string[] = [];
    const what = s.kind === 'center' ? 'Galactic Center' : s.kind === 'home' ? `${owner?.name ?? 'A'}'s home` : `Ring ${roman(ringOf(s))} sector`;
    lines.push(`${what} · ${s.vp} VP · ${owner ? `held by ${owner.name}` : 'unclaimed'}`);
    if (s.planets.length) {
      lines.push(
        'Planets: ' +
          s.planets
            .map((p) => {
              const kind = p.type === 'orbital' ? 'Orbital (money/science)' : `${p.advanced ? 'advanced ' : ''}${p.type}`;
              const need = p.advanced && p.type !== 'wild' && p.type !== 'orbital' ? ` (needs ${techDef(ADVANCED_PLANET_TECH[p.type])?.name ?? 'a tech'})` : '';
              return `${kind}${need}${p.cube ? ' ■' : ''}`;
            })
            .join(', '),
      );
    }
    for (const k of s.structures) lines.push(k === 'monolith' ? 'Monolith: 3 VP at the end' : 'Orbital: one more population square');
    if (tile(s.tileId).relic) lines.push(`A relic: ${RELIC_REWARD} resources with the Relic Key tech`);
    if (s.discovery) lines.push('A face-down discovery waits here');
    const ships = shipsAt(v, s);
    const groups = new Map<string, Ship[]>();
    for (const x of ships) groups.set(`${x.owner}|${x.type ?? x.owner}`, [...(groups.get(`${x.owner}|${x.type ?? x.owner}`) ?? []), x]);
    for (const list of groups.values()) {
      const x = list[0]!;
      const who = isNpc(x.owner) ? '' : `${this.ownerLabel(x.owner)}: `;
      const player = v.players.find((p) => p.id === x.owner);
      const name = isNpc(x.owner) ? NPC_STATS[x.owner].name : SHIP_CLASSES[x.type!].name;
      const st = isNpc(x.owner) ? npcStats(x.owner, v.edition) : player && x.type ? blueprintStats(x.type, player.blueprints[x.type], player) : null;
      const stats = st
        ? ` (${[`init ${st.initiative}`, `hull ${st.hull}`, st.computer ? `+${st.computer} hit` : '', st.shield ? `−${st.shield} shield` : '', `guns ${gunSummary(st)}`].filter(Boolean).join(', ')})`
        : '';
      lines.push(`${who}${list.length > 1 ? `${list.length} × ` : ''}${name}${stats}`);
    }
    return lines;
  }

  // ---- Animations ------------------------------------------------------------------------

  /**
   * Show what just changed: cubes fly between your tracks and planets, discs between your
   * influence track and sectors, ships glide to where they moved, resources pop up as numbers.
   * Other players' changes appear where they land. Purely visual: the board is already drawn.
   */
  private animateChanges(before: PlayerView, after: PlayerView) {
    if (before.id !== after.id || before.status !== 'playing' && after.status !== 'playing') return;
    const you = after.you;
    const me = after.players.find((p) => p.id === you);
    const prevMe = before.players.find((p) => p.id === you);
    let budget = 16;
    const next = () => budget-- > 0;
    let delay = 0;
    const stagger = () => (delay += 90) - 90;

    // Cubes on planets.
    const cubesPlaced: Record<string, number> = { money: 0, science: 0, materials: 0 };
    const cubesBack: Record<string, number> = { money: 0, science: 0, materials: 0 };
    for (const sec of after.sectors) {
      const old = before.sectors.find((x) => x.q === sec.q && x.r === sec.r);
      sec.planets.forEach((pl, i) => {
        const was = old?.planets[i]?.cube ?? null;
        const at = this.anchors.planets.get(`${sec.q},${sec.r},${i}`);
        if (!at || was === pl.cube || !next()) return;
        if (pl.cube && sec.owner) {
          const color = this.ownerColor(sec.owner);
          if (sec.owner === you && prevMe && me) {
            const slot = economyOf(me).cubes - me.populationOnTrack[pl.cube] - cubesPlaced[pl.cube]!;
            cubesPlaced[pl.cube]!++;
            this.fly(this.cubeToken(color), this.anchors.track[pl.cube][slot] ?? at, at, stagger(), undefined, RESOURCE_COLORS[pl.cube], 'cube');
          } else {
            this.popIn(this.cubeToken(color), at, stagger(), 'cube');
          }
        } else if (was && old?.owner) {
          const color = this.ownerColor(old.owner);
          if (old.owner === you && me) {
            const slot = economyOf(me).cubes - me.populationOnTrack[was] + 1 + cubesBack[was]!;
            cubesBack[was]!++;
            this.fly(this.cubeToken(color), at, this.anchors.track[was][Math.min(slot, economyOf(me).cubes)] ?? at, stagger(), undefined, RESOURCE_COLORS[was]);
          } else {
            this.fadeOut(this.cubeToken(color), at, stagger());
          }
        }
      });
    }

    // Influence discs: onto sectors, back from sectors, onto actions.
    let discsTaken = 0;
    let discsBack = 0;
    for (const sec of after.sectors) {
      const old = before.sectors.find((x) => x.q === sec.q && x.r === sec.r);
      const at = this.anchors.sectorDiscs.get(`${sec.q},${sec.r}`);
      if (!at || old?.owner === sec.owner || !next()) continue;
      if (sec.owner) {
        const from = sec.owner === you && prevMe ? this.anchors.discs[uncoveredSpaces({ ...prevMe, discsOnTrack: prevMe.discsOnTrack - discsTaken++ })] : undefined;
        if (from) this.fly(this.discToken(this.ownerColor(sec.owner)), from, at, stagger(), undefined, undefined, 'disc');
        else this.popIn(this.discToken(this.ownerColor(sec.owner)), at, stagger(), 'disc');
      } else if (old?.owner) {
        const to = old.owner === you && me ? this.anchors.discs[Math.max(0, uncoveredSpaces(me) - 1 - discsBack++)] : undefined;
        if (to) this.fly(this.discToken(this.ownerColor(old.owner)), at, to, stagger());
        else this.fadeOut(this.discToken(this.ownerColor(old.owner)), at, stagger());
      }
    }
    if (me && prevMe && me.discsOnActions > prevMe.discsOnActions) {
      const from = this.anchors.discs[uncoveredSpaces({ ...prevMe, discsOnTrack: prevMe.discsOnTrack - discsTaken })];
      for (const a of ACTIONS) {
        const to = this.anchors.actions[a.kind];
        if (from && to && (me.actionDiscs?.[a.kind] ?? 0) > (prevMe.actionDiscs?.[a.kind] ?? 0)) this.fly(this.discToken(this.ownerColor(me.id), 7), from, to, stagger(), undefined, undefined, 'disc');
      }
    }

    if (me && prevMe) {
      // More discs in all (Quantum Grid, Automation): they cover the track's first open spaces again.
      for (let i = 1; i <= totalDiscs(me) - totalDiscs(prevMe); i++) {
        const at = this.anchors.discs[Math.max(0, uncoveredSpaces(prevMe) - i)];
        if (at) this.popIn(this.discToken(this.ownerColor(me.id)), at, 300 + stagger(), 'disc');
      }
      // Say what a new tech does and how to use it, however it was gained.
      const learned = me.techs.filter((id) => !prevMe.techs.includes(id));
      if (learned.length) this.showToast(learned.map((id) => `${techDef(id, me)?.name}: ${techDef(id, me)?.text} ${techUse(id)}`).join('\n'), ACCENT, 8000);
    }

    // Ships: glide along the move, pop in when built.
    const oldShips = new Map(before.ships.map((x) => [x.id, x]));
    for (const ship of after.ships) {
      if (!next()) break;
      const was = oldShips.get(ship.id);
      const to = this.anchors.sectors.get(`${ship.q},${ship.r}`);
      if (!to) continue;
      const dest = { x: to.x, y: to.y + this.size * 0.4 };
      const kind = ship.type ?? ship.owner;
      if (!was) {
        if (!isNpc(ship.owner)) this.popIn(this.shipToken(kind, ship.owner), dest, stagger(), 'build');
      } else if (was.q !== ship.q || was.r !== ship.r) {
        const from = this.anchors.sectors.get(`${was.q},${was.r}`);
        if (from) this.fly(this.shipToken(kind, ship.owner), { x: from.x, y: from.y + this.size * 0.4 }, dest, stagger(), 900, 0x6ee6ff, 'warp');
      }
    }

    // Discoveries: the tile lifts off the map towards its finder.
    for (const sec of before.sectors) {
      if (!sec.discovery) continue;
      const now = after.sectors.find((x) => x.q === sec.q && x.r === sec.r);
      if (now?.discovery) continue;
      const from = this.anchors.sectors.get(`${sec.q},${sec.r}`);
      if (!from) continue;
      const to = this.anchors.discoveryCard ?? { x: this.scale.width - this.panelW() / 2, y: 40 };
      const token = this.add.image(0, 0, 'discovery').setScale(2.4);
      this.fly(token, from, to, stagger(), 900, 0xe8c547, 'discovery');
    }

    // Your turn (or reaction turn, or upkeep to resolve): a banner slides through.
    if (me && prevMe) {
      const mine = (v: PlayerView) => canAct(v, me.id) || canReact(v, me.id);
      const short = (v: PlayerView) => v.phase === 'upkeep' && v.upkeepPending.includes(me.id);
      const fighting = (v: PlayerView) => combatWaiting(v).includes(me.id);
      if (fighting(after) && !before.combat) {
        this.banner('Battle!', DANGER);
        sound.play('turn');
      } else if (mine(after) && !mine(before)) {
        this.banner(me.passed ? 'Reaction turn' : 'Your turn');
        sound.play('turn');
      } else if (short(after) && !short(before)) {
        this.banner('Upkeep: you are short', DANGER);
        sound.play('error');
      } else if (after.round > before.round) {
        this.banner(`Round ${after.round}`);
        sound.play('round');
      }
    }

    // Resource changes as floating numbers by your storage.
    if (me && prevMe) {
      for (const r of RESOURCES) {
        const d = me.storage[r] - prevMe.storage[r];
        const at = this.anchors.storage[r];
        if (!d || !at) continue;
        const t = this.add.text(at.x + 40, at.y, `${d > 0 ? '+' : ''}${d}`, { fontFamily: FONT, fontSize: '15px', color: d > 0 ? RESOURCE_CSS[r] : DANGER, fontStyle: 'bold', stroke: '#05070d', strokeThickness: 3 }).setOrigin(0, 0.5);
        this.fx.add(t);
        this.tweens.add({ targets: t, y: at.y - 22, alpha: { from: 1, to: 0 }, delay: 150, duration: 1100, ease: 'Cubic.easeOut', onComplete: () => t.destroy() });
      }
    }
  }

  private banner(message: string, color = ACCENT) {
    const boardWidth = this.boardWidth();
    const y = 70;
    const t = this.add.text(0, y, message, { fontFamily: FONT, fontSize: '30px', color, fontStyle: 'bold', stroke: '#05070d', strokeThickness: 6 }).setOrigin(0.5);
    const band = this.add.graphics();
    band.fillStyle(0x05070d, 0.7).fillRect(-boardWidth / 2, y - 28, boardWidth, 56);
    band.setPosition(boardWidth / 2, 0).setAlpha(0);
    this.fx.add([band, t]);
    t.setPosition(-200, y);
    this.tweens.add({ targets: band, alpha: 1, duration: 200 });
    this.tweens.chain({
      targets: t,
      tweens: [
        { x: boardWidth / 2, duration: 380, ease: 'Back.easeOut' },
        { x: boardWidth / 2 + 10, duration: 900 },
        { x: boardWidth + 240, alpha: 0, duration: 320, ease: 'Cubic.easeIn' },
      ],
      onComplete: () => {
        t.destroy();
        this.tweens.add({ targets: band, alpha: 0, duration: 200, onComplete: () => band.destroy() });
      },
    });
  }

  private cubeToken(color: number): Phaser.GameObjects.Graphics {
    const c = Math.max(8, this.size * 0.13);
    const g = this.add.graphics();
    g.fillStyle(color, 1).fillRect(-c / 2, -c / 2, c, c);
    g.lineStyle(1.5, 0x05070d, 0.9).strokeRect(-c / 2, -c / 2, c, c);
    return g;
  }

  private discToken(color: number, radius = Math.max(6, this.size * 0.13)): Phaser.GameObjects.Graphics {
    const g = this.add.graphics();
    g.fillStyle(color, 1).fillCircle(0, 0, radius);
    g.lineStyle(1.5, 0x05070d, 0.9).strokeCircle(0, 0, radius);
    return g;
  }

  private shipToken(kind: string, owner: string): Phaser.GameObjects.Container {
    const c = this.add.container(0, 0);
    this.shipSprite(c, kind, owner, 0, 0, (this.size - 2) * 0.42);
    return c;
  }

  /** Fly a token in an arc from `from` to `to`, with a small landing pulse. */
  private fly(token: Phaser.GameObjects.Graphics | Phaser.GameObjects.Image | Phaser.GameObjects.Container, from: Point, to: Point, delay: number, duration = 760, trailColor = 0xffffff, land?: Sfx) {
    this.fx.add(token);
    token.setPosition(from.x, from.y).setAlpha(0);
    const lift = Math.min(80, Math.hypot(to.x - from.x, to.y - from.y) * 0.25);
    const path = { t: 0 };
    let frame = 0;
    this.tweens.add({
      targets: path,
      t: 1,
      delay,
      duration,
      ease: 'Sine.easeInOut',
      onStart: () => token.setAlpha(1),
      onUpdate: () => {
        const t = path.t;
        token.setPosition(from.x + (to.x - from.x) * t, from.y + (to.y - from.y) * t - Math.sin(Math.PI * t) * lift);
        token.setScale(1 + Math.sin(Math.PI * t) * 0.7);
        // A short fading trail, so the eye can follow it.
        if (frame++ % 2 === 0) {
          const dot = this.add.graphics({ x: token.x, y: token.y });
          dot.fillStyle(trailColor, 0.55).fillCircle(0, 0, 3);
          this.fx.addAt(dot, 0);
          this.tweens.add({ targets: dot, alpha: 0, scale: 0.3, duration: 380, onComplete: () => dot.destroy() });
        }
      },
      onComplete: () => {
        this.pulse(to);
        if (land) sound.play(land);
        this.tweens.add({ targets: token, alpha: 0, duration: 260, onComplete: () => token.destroy() });
      },
    });
  }

  private popIn(token: Phaser.GameObjects.Graphics | Phaser.GameObjects.Container, at: Point, delay: number, land?: Sfx) {
    this.fx.add(token);
    token.setPosition(at.x, at.y).setScale(0).setAlpha(1);
    this.tweens.add({
      targets: token,
      scale: 1.3,
      delay,
      duration: 260,
      ease: 'Back.easeOut',
      onComplete: () => {
        this.pulse(at);
        if (land) sound.play(land);
        this.tweens.add({ targets: token, alpha: 0, duration: 300, onComplete: () => token.destroy() });
      },
    });
  }

  private fadeOut(token: Phaser.GameObjects.Graphics, at: Point, delay: number) {
    this.fx.add(token);
    token.setPosition(at.x, at.y);
    this.tweens.add({ targets: token, alpha: { from: 1, to: 0 }, scale: 1.8, delay, duration: 500, onComplete: () => token.destroy() });
  }

  private pulse(at: Point) {
    const ring = this.add.graphics({ x: at.x, y: at.y });
    ring.lineStyle(2, 0xffffff, 0.9).strokeCircle(0, 0, 8);
    this.fx.add(ring);
    this.tweens.add({ targets: ring, scale: 2.4, alpha: 0, duration: 420, ease: 'Cubic.easeOut', onComplete: () => ring.destroy() });
  }

  // ---- End of game ---------------------------------------------------------------------

  /** Winner, VP round by round as a chart, where each player's points came from, and a few highlights. */
  private showSummary(v: PlayerView) {
    this.closeReplay();
    sound.play('round');
    const boardWidth = this.boardWidth();
    const W = Math.min(720, boardWidth - 24);
    const H = Math.min(560, this.scale.height - 24);
    const left = (boardWidth - W) / 2;
    const top = (this.scale.height - H) / 2;
    const shade = this.add.graphics().fillStyle(0x05070d, 0.75).fillRect(0, 0, this.scale.width, this.scale.height);
    shade.setInteractive(new Phaser.Geom.Rectangle(0, 0, this.scale.width, this.scale.height), Phaser.Geom.Rectangle.Contains);
    const box = this.add.graphics();
    box.fillStyle(0x0b1120, 0.98).fillRoundedRect(left, top, W, H, 12);
    box.lineStyle(2, 0xe8c547, 0.8).strokeRoundedRect(left, top, W, H, 12);
    this.overlay.add([shade, box]);

    const names = v.players.filter((p) => v.winnerIds.includes(p.id)).map((p) => p.name);
    const title = this.add.text(left + W / 2, top + 30, `${names.join(' and ')} win${names.length === 1 ? 's' : ''}!`, { fontFamily: FONT, fontSize: '30px', color: ACCENT, fontStyle: 'bold' }).setOrigin(0.5);
    this.overlay.add(title);
    this.tweens.add({ targets: title, scale: { from: 0.6, to: 1 }, duration: 500, ease: 'Back.easeOut' });

    // VP after each round, one line per player.
    const history = v.scoreHistory ?? [];
    const cx = left + 50, cy = top + 70, cw = W - 80, ch = 190;
    const g = this.add.graphics();
    this.overlay.add(g);
    const max = Math.max(5, ...history.flatMap((h) => Object.values(h)));
    g.lineStyle(1, EDGE, 1).strokeRect(cx, cy, cw, ch);
    for (let vp = 0; vp <= max; vp += Math.max(1, Math.ceil(max / 5))) {
      const y = cy + ch - (vp / max) * ch;
      g.lineStyle(1, 0x1a2338, 1).lineBetween(cx, y, cx + cw, y);
      this.overlay.add(this.add.text(cx - 8, y, `${vp}`, { fontFamily: FONT, fontSize: '11px', color: MUTED }).setOrigin(1, 0.5));
    }
    const n = Math.max(1, history.length);
    for (let i = 0; i < n; i++) {
      this.overlay.add(this.add.text(cx + (cw * (i + 0.5)) / n, cy + ch + 10, `R${i + 1}`, { fontFamily: FONT, fontSize: '11px', color: MUTED }).setOrigin(0.5, 0));
    }
    if (history.length === 0) {
      this.overlay.add(this.add.text(cx + cw / 2, cy + ch / 2, 'No round-by-round scores for this game.', { fontFamily: FONT, fontSize: '13px', color: MUTED }).setOrigin(0.5));
    }
    v.players.forEach((p, pi) => {
      const pts = history.map((h, i) => ({ x: cx + (cw * (i + 0.5)) / n, y: cy + ch - ((h[p.id] ?? 0) / max) * ch }));
      if (pts.length === 0) return;
      const line = this.add.graphics();
      this.overlay.add(line);
      // Draw the line in over a moment, players one after another.
      const prog = { t: 0 };
      this.tweens.add({
        targets: prog,
        t: 1,
        delay: 300 + pi * 250,
        duration: 900,
        onUpdate: () => {
          const upto = prog.t * (pts.length - 1);
          line.clear().lineStyle(3, PLAYER_COLORS[p.color], 1);
          line.beginPath().moveTo(pts[0]!.x, pts[0]!.y);
          for (let i = 1; i <= Math.floor(upto); i++) line.lineTo(pts[i]!.x, pts[i]!.y);
          const k = Math.floor(upto);
          if (k < pts.length - 1) {
            const f = upto - k;
            line.lineTo(pts[k]!.x + (pts[k + 1]!.x - pts[k]!.x) * f, pts[k]!.y + (pts[k + 1]!.y - pts[k]!.y) * f);
          }
          line.strokePath();
          for (let i = 0; i <= Math.floor(upto); i++) line.fillStyle(PLAYER_COLORS[p.color], 1).fillCircle(pts[i]!.x, pts[i]!.y, 3.5);
        },
      });
    });

    // Where the points came from.
    const breakdown = scoreBreakdown(v);
    const rows = [...v.players].sort((a, b) => (breakdown[b.id]?.total ?? 0) - (breakdown[a.id]?.total ?? 0));
    const heads = ['', 'Sectors', 'Rep.', 'Techs', 'Disc.', 'Monol.', 'Dipl.', 'Species', 'Total'];
    const colX = (i: number) => left + 24 + (i === 0 ? 0 : 150 + (i - 1) * ((W - 190) / 8));
    let y = cy + ch + 38;
    heads.forEach((hd, i) => this.overlay.add(this.add.text(colX(i), y, hd, { fontFamily: FONT, fontSize: '12px', color: MUTED })));
    y += 20;
    for (const p of rows) {
      const b = breakdown[p.id]!;
      this.overlay.add(this.add.graphics().fillStyle(PLAYER_COLORS[p.color], 1).fillCircle(colX(0) + 6, y + 8, 6));
      this.overlay.add(this.add.text(colX(0) + 18, y, p.name, { fontFamily: FONT, fontSize: '14px', color: INK, fontStyle: v.winnerIds.includes(p.id) ? 'bold' : 'normal' }));
      [b.sectors, b.reputation, b.techs, b.discoveries, b.monoliths, b.diplomacy, b.species, b.total].forEach((x, i) =>
        this.overlay.add(this.add.text(colX(i + 1), y, `${x}`, { fontFamily: FONT, fontSize: '14px', color: i === 7 ? ACCENT : INK, fontStyle: i === 7 ? 'bold' : 'normal' })),
      );
      y += 22;
    }

    // A few highlights from the log.
    const count = (re: RegExp, who: string) => v.log.filter((l) => re.test(l.text) && l.text.startsWith(who)).length;
    const most = (re: RegExp, label: string) => {
      const ranked = v.players.map((p) => ({ p, n: count(re, p.name) })).sort((a, b) => b.n - a.n);
      return ranked[0] && ranked[0].n > 0 ? `${label}: ${ranked[0].p.name} (${ranked[0].n})` : null;
    };
    const wins = v.players.map((p) => ({ p, n: v.log.filter((l) => l.text.startsWith('Battle:') && l.text.includes(`${p.name} won`)).length })).sort((a, b) => b.n - a.n)[0];
    const highlights = [
      most(/ explored /, 'Most explored'),
      most(/ researched /, 'Most research'),
      wins && wins.n > 0 ? `Most battles won: ${wins.p.name} (${wins.n})` : null,
    ].filter(Boolean);
    if (highlights.length) {
      this.overlay.add(this.add.text(left + 24, y + 8, highlights.join('   ·   '), { fontFamily: FONT, fontSize: '12px', color: MUTED, wordWrap: { width: W - 48 } }));
    }

    const close = this.add.text(left + W - 24, top + H - 20, 'Close', { fontFamily: FONT, fontSize: '14px', fontStyle: 'bold', color: INK, backgroundColor: '#1a2338', padding: { x: 12, y: 7 } }).setOrigin(1, 1).setInteractive({ useHandCursor: true });
    close.on('pointerdown', () => this.closeReplay());
    this.overlay.add(close);
  }

  // ---- Battle replay -------------------------------------------------------------------

  private closeReplay() {
    this.replayTimer?.remove();
    this.replayTimer = null;
    this.overlay.removeAll(true);
  }

  private ownerLabel(owner: string): string {
    if (isNpc(owner)) return `${NPC_STATS[owner].name}s`;
    return this.view?.players.find((p) => p.id === owner)?.name ?? 'Someone';
  }

  private ownerColor(owner: string): number {
    const p = this.view?.players.find((x) => x.id === owner);
    return p ? PLAYER_COLORS[p.color] : NPC_COLOR;
  }

  /** Replays one battle shot by shot: who fires, the die, and the damage it does. */
  private playReplay(battles: BattleReport[], index: number) {
    this.closeReplay();
    const battle = battles[index];
    if (!battle) return;
    const boardWidth = this.boardWidth();
    const W = Math.min(620, boardWidth - 20);
    const H = 400;
    const left = (boardWidth - W) / 2;
    const top = (this.scale.height - H) / 2;
    const shade = this.add.graphics().fillStyle(0x05070d, 0.7).fillRect(0, 0, this.scale.width, this.scale.height);
    shade.setInteractive(new Phaser.Geom.Rectangle(0, 0, this.scale.width, this.scale.height), Phaser.Geom.Rectangle.Contains);
    const box = this.add.graphics();
    box.fillStyle(0x0b1120, 0.98).fillRoundedRect(left, top, W, H, 10);
    box.lineStyle(1, EDGE).strokeRoundedRect(left, top, W, H, 10);
    this.overlay.add([shade, box]);
    const [def, att] = battle.sides;
    this.overlay.add(
      this.add.text(left + 18, top + 14, `Battle ${index + 1} of ${battles.length}: ${this.ownerLabel(att!.owner)} attack ${this.ownerLabel(def!.owner)}`, { fontFamily: FONT, fontSize: '16px', color: INK, fontStyle: 'bold' }),
    );
    const roundText = this.add.text(left + 18, top + 38, 'Get ready…', { fontFamily: FONT, fontSize: '13px', color: MUTED });
    this.overlay.add(roundText);

    // Ship tokens with hit points.
    const tokens = new Map<string, { box: Phaser.GameObjects.Container; bar: Phaser.GameObjects.Graphics; x: number; y: number; hp: number; damage: number; label: Phaser.GameObjects.Text; dead: boolean }>();
    const colW = (W - 60) / 2;
    battle.sides.forEach((side, si) => {
      const cx = left + 20 + si * (colW + 20);
      this.overlay.add(this.add.text(cx, top + 64, si === 0 ? `Defending: ${this.ownerLabel(side.owner)}` : `Attacking: ${this.ownerLabel(side.owner)}`, { fontFamily: FONT, fontSize: '13px', color: css(this.ownerColor(side.owner)) }));
      side.ships.forEach((ship, i) => {
        const tx = cx + (i % 3) * (colW / 3);
        const ty = top + 88 + Math.floor(i / 3) * 62;
        const frame = this.add.graphics();
        frame.fillStyle(0x05070d, 1).fillRoundedRect(tx, ty, colW / 3 - 8, 52, 6);
        frame.lineStyle(2, this.ownerColor(side.owner), 1).strokeRoundedRect(tx, ty, colW / 3 - 8, 52, 6);
        const b = this.add.container(0, 0, [frame]);
        this.shipSprite(b, ship.kind, side.owner, tx + colW / 3 - 30, ty + 18, 26);
        const name = kindName(ship.kind);
        const label = this.add.text(tx + 6, ty + 5, name, { fontFamily: FONT, fontSize: '12px', color: INK });
        const bar = this.add.graphics();
        this.overlay.add([b, label, bar]);
        const t = { box: b, bar, x: tx, y: ty, hp: ship.hull + 1, damage: ship.damage ?? 0, label, dead: false };
        tokens.set(ship.id, t);
        this.drawHp(t, colW / 3 - 20);
      });
    });

    const dice = this.add.text(left + W / 2, top + H - 96, '', { fontFamily: FONT, fontSize: '22px', color: INK, fontStyle: 'bold', align: 'center' }).setOrigin(0.5);
    const detail = this.add.text(left + W / 2, top + H - 66, '', { fontFamily: FONT, fontSize: '13px', color: MUTED, align: 'center' }).setOrigin(0.5);
    this.overlay.add([dice, detail]);

    const winner = battle.winner ? `${this.ownerLabel(battle.winner)} won.` : 'Nobody could finish the fight.';
    const draws = Object.entries(battle.reputationDraws).map(([id, n]) => `${this.ownerLabel(id)} drew ${n} reputation`).join(' · ');
    const finish = () => {
      this.replayTimer?.remove();
      this.replayTimer = null;
      roundText.setText(`${winner}${draws ? ` ${draws}.` : ''}`).setColor(ACCENT);
      dice.setText('');
      detail.setText('');
    };

    const buttons: [string, () => void][] = [
      ['Skip', () => {
        // Apply every remaining shot at once.
        while (i < battle.events.length) step();
        finish();
      }],
      ...(index + 1 < battles.length ? ([['Next battle', () => this.playReplay(battles, index + 1)]] as [string, () => void][]) : []),
      ['Close', () => this.closeReplay()],
    ];
    let bx = left + 18;
    for (const [label, fn] of buttons) {
      const b = this.add.text(bx, top + H - 42, label, { fontFamily: FONT, fontSize: '14px', fontStyle: 'bold', color: label === 'Close' ? INK : '#05070d', backgroundColor: label === 'Close' ? '#1a2338' : ACCENT, padding: { x: 12, y: 7 } }).setInteractive({ useHandCursor: true });
      b.on('pointerdown', fn);
      this.overlay.add(b);
      bx += b.width + 8;
    }

    let i = 0;
    const step = () => {
      const e = battle.events[i++];
      if (!e) return;
      if (e.kind === 'round') {
        roundText.setText(`Engagement round ${e.n}`);
        return;
      }
      if (e.kind === 'missiles') {
        roundText.setText('Missiles away!');
        return;
      }
      if (e.kind === 'leaving') {
        dice.setText('Retreating').setColor(ACCENT);
        detail.setText(`${this.ownerLabel(e.owner)} turns ${e.ships.length === 1 ? 'a ship' : `${e.ships.length} ships`} around; they leave the next time they act`);
        return;
      }
      if (e.kind === 'retreat') {
        dice.setText('Retreat!').setColor(ACCENT);
        detail.setText(`${this.ownerLabel(e.owner)} pulls ${e.ships.length === 1 ? 'its ship' : `${e.ships.length} ships`} back to a sector they hold`);
        for (const id of e.ships) {
          const t = tokens.get(id);
          if (!t || t.dead) continue;
          t.dead = true;
          t.label.setText(`${t.label.text} ↩`).setColor(ACCENT);
          this.tweens.add({ targets: t.box, alpha: 0.3, x: t.box.x + (battle.sides[0]!.owner === e.owner ? -14 : 14), duration: 400 });
        }
        return;
      }
      sound.play('laser');
      sound.play(e.hit ? (e.destroyed ? 'explode' : 'hit') : 'miss', 0.2);
      const shooterName = this.shipName(battle, e.shooter);
      for (const t of tokens.values()) if (!t.dead) t.box.setAlpha(1);
      tokens.get(e.shooter)?.box.setAlpha(0.6);
      dice.setText(`${'⚀⚁⚂⚃⚄⚅'[e.roll - 1] ?? e.roll} ${e.roll}  ${e.hit ? (e.destroyed ? 'destroyed!' : 'hit') : 'miss'}`).setColor(e.hit ? (e.destroyed ? DANGER : ACCENT) : MUTED);
      detail.setText(e.hit && e.target ? `${shooterName} hits ${this.shipName(battle, e.target)} for ${e.damage}` : `${shooterName} misses`);
      // A bolt from the shooter to its target (or off into space on a miss).
      const from = tokens.get(e.shooter);
      const to = e.target ? tokens.get(e.target) : undefined;
      if (from) {
        const fx0 = from.x + colW / 6, fy0 = from.y + 26;
        const tx1 = to ? to.x + colW / 6 : fx0 + (from.x < left + W / 2 ? 120 : -120);
        const ty1 = to ? to.y + 26 : fy0 - 40;
        const bolt = this.add.graphics();
        this.overlay.add(bolt);
        const color = this.ownerColor(battle.sides.find((sd) => sd.ships.some((x) => x.id === e.shooter))?.owner ?? '');
        const p = { t: 0 };
        this.tweens.add({
          targets: p,
          t: 1,
          duration: 220,
          onUpdate: () => {
            const hx = fx0 + (tx1 - fx0) * p.t, hy = fy0 + (ty1 - fy0) * p.t;
            const tx = fx0 + (tx1 - fx0) * Math.max(0, p.t - 0.35), ty = fy0 + (ty1 - fy0) * Math.max(0, p.t - 0.35);
            bolt.clear().lineStyle(3, color, 1).lineBetween(tx, ty, hx, hy).fillStyle(0xffffff, 1).fillCircle(hx, hy, 2.5);
          },
          onComplete: () => {
            bolt.destroy();
            if (!e.hit || !to) return;
            const dmg = this.add.text(tx1, ty1 - 6, `−${e.damage}`, { fontFamily: FONT, fontSize: '18px', fontStyle: 'bold', color: e.destroyed ? DANGER : ACCENT, stroke: '#05070d', strokeThickness: 4 }).setOrigin(0.5);
            this.overlay.add(dmg);
            this.tweens.add({ targets: dmg, y: ty1 - 34, alpha: 0, duration: 700, onComplete: () => dmg.destroy() });
            this.tweens.add({ targets: to.box, x: to.box.x + 4, duration: 50, yoyo: true, repeat: 2 });
          },
        });
      }
      if (e.hit && e.target) {
        const t = tokens.get(e.target);
        if (t) {
          t.damage += e.damage;
          this.drawHp(t, colW / 3 - 20);
          if (e.destroyed) {
            t.dead = true;
            t.box.setAlpha(0.25);
            t.label.setText(`${t.label.text} ✕`).setColor(DANGER);
          }
        }
      }
    };
    this.replayTimer = this.time.addEvent({
      delay: 520,
      loop: true,
      callback: () => {
        if (i >= battle.events.length) finish();
        else step();
      },
    });
  }

  private shipName(battle: BattleReport, id: string): string {
    for (const side of battle.sides) {
      const s = side.ships.find((x) => x.id === id);
      if (s) {
        const kind = kindName(s.kind);
        return `${isNpc(side.owner) ? '' : `${this.ownerLabel(side.owner)}'s `}${kind}`;
      }
    }
    return 'A ship';
  }

  private drawHp(t: { bar: Phaser.GameObjects.Graphics; x: number; y: number; hp: number; damage: number }, width: number) {
    const left = Math.max(0, t.hp - t.damage);
    t.bar.clear();
    t.bar.fillStyle(0x2a3550, 1).fillRect(t.x + 6, t.y + 30, width, 8);
    t.bar.fillStyle(left > 0 ? 0x5fc46a : 0xe0524f, 1).fillRect(t.x + 6, t.y + 30, (width * left) / t.hp, 8);
  }

  // ---- Small UI helpers ---------------------------------------------------------------

  private button(x: number, y: number, label: string, onClick: () => void, kind: ButtonKind = 'primary') {
    const b = this.add.text(x, y, label, {
      fontFamily: FONT,
      fontSize: '14px',
      fontStyle: 'bold',
      color: kind === 'secondary' ? INK : '#05070d',
      backgroundColor: kind === 'disabled' ? '#4b4f5b' : kind === 'secondary' ? '#1a2338' : ACCENT,
      padding: { x: 11, y: 7 },
    });
    if (kind !== 'disabled') {
      b.setInteractive({ useHandCursor: true });
      b.on('pointerup', () => {
        if (this.dragged) return;
        sound.play('click');
        onClick();
      });
    }
    this.panel.add(b);
    return b;
  }

  private showToast(message: string, color = DANGER, ms = 4000) {
    if (color === DANGER) sound.play('error');
    this.toast.setText(message).setBackgroundColor(color).setVisible(true);
    this.toast.setWordWrapWidth(Math.min(560, this.scale.width - 56));
    // Above the zoom buttons.
    this.toast.setPosition(16, this.scale.height - this.toast.height - 60);
    // A newer message must not be hidden by an older one's timer.
    this.toastTimer?.remove();
    this.toastTimer = this.time.delayedCall(ms, () => this.toast.setVisible(false));
  }
}

function css(n: number): string {
  return `#${n.toString(16).padStart(6, '0')}`;
}

type Point = { x: number; y: number };
interface Anchors {
  planets: Map<string, Point>;
  sectors: Map<string, Point>;
  sectorDiscs: Map<string, Point>;
  track: Record<Resource, Point[]>;
  storage: Partial<Record<Resource, Point>>;
  discs: Point[];
  /** Where the newest disc sits on each action space. */
  actions: Partial<Record<ActionKind, Point>>;
  discoveryCard: Point | null;
}

function emptyAnchors(): Anchors {
  return { planets: new Map(), sectors: new Map(), sectorDiscs: new Map(), track: { money: [], science: [], materials: [] }, storage: {}, discs: [], actions: {}, discoveryCard: null };
}
