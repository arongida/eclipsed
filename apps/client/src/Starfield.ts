import Phaser from 'phaser';
import { LAYERS, brightness, ease, flareGlow, makeStars, type Star, type StarColor } from './stars';

const COLORS: Record<StarColor, string> = { white: '#ffffff', blue: '#b9ccff', warm: '#ffe2b8' };
/** Extra sky past every edge, so sliding never uncovers a gap. */
const MARGIN = 32;

interface Drawn {
  star: Star;
  dot: Phaser.GameObjects.Image;
  cross: Phaser.GameObjects.Image | null;
}

/**
 * The sky behind the map: a still nebula picture under three layers of glimmering stars.
 * The layers slide by different amounts as the cursor moves, which reads as depth.
 * People who ask their system for less motion get the same sky, standing still.
 */
export class Starfield {
  private layers: { box: Phaser.GameObjects.Container; stars: Drawn[]; shift: number }[] = [];
  private target = { x: 0, y: 0 };
  private at = { x: 0, y: 0 };
  private size = { w: 0, h: 0 };
  private calm = window.matchMedia('(prefers-reduced-motion: reduce)');

  constructor(
    private scene: Phaser.Scene,
    private nebula: Phaser.GameObjects.Image,
  ) {
    for (const [name, color] of Object.entries(COLORS)) {
      this.texture(`star-${name}`, 1, (c) => {
        c.fillStyle = color;
        c.fillRect(0, 0, 1, 1);
      });
      // Four arms around an empty middle, fading outwards.
      this.texture(`star-${name}-cross`, 5, (c) => {
        c.fillStyle = color;
        for (const [d, a] of [[1, 0.8], [2, 0.3]] as const) {
          c.globalAlpha = a;
          for (const [x, y] of [[2 - d, 2], [2 + d, 2], [2, 2 - d], [2, 2 + d]] as const) c.fillRect(x, y, 1, 1);
        }
      });
    }
    this.layers = LAYERS.map((spec) => ({ box: scene.add.container(0, 0), stars: [], shift: spec.shift }));
    scene.input.on('pointermove', (p: Phaser.Input.Pointer) => {
      this.target.x = (p.x / Math.max(1, this.size.w)) * 2 - 1;
      this.target.y = (p.y / Math.max(1, this.size.h)) * 2 - 1;
    });
    scene.input.on('gameout', () => (this.target = { x: 0, y: 0 }));
  }

  private texture(key: string, size: number, draw: (c: CanvasRenderingContext2D) => void) {
    if (this.scene.textures.exists(key)) return;
    const t = this.scene.textures.createCanvas(key, size, size)!;
    draw(t.getContext());
    t.refresh();
    t.setFilter(Phaser.Textures.FilterMode.NEAREST);
  }

  /** Cover the window. Called on every redraw; only does anything when the size changed. */
  fit(w: number, h: number) {
    if (w === this.size.w && h === this.size.h) return;
    this.size = { w, h };
    const pixel = Math.ceil(Math.max((w + MARGIN) / this.nebula.width, (h + MARGIN) / this.nebula.height));
    this.nebula.setScale(pixel);
    const fw = w + MARGIN * 2, fh = h + MARGIN * 2;
    // Stars stay small on big windows: the nebula's pixels may grow, theirs hardly.
    const dotSize = Math.min(3, Math.max(2, pixel - 1));
    this.layers.forEach((layer, i) => {
      layer.box.removeAll(true);
      layer.stars = makeStars(LAYERS[i]!, fw * fh, 11 + i).map((star) => {
        const x = Math.round(star.x * fw - fw / 2), y = Math.round(star.y * fh - fh / 2);
        const cross = star.flare ? this.scene.add.image(x, y, `star-${star.color}-cross`).setScale(dotSize) : null;
        const dot = this.scene.add.image(x, y, `star-${star.color}`).setScale(i === 0 ? 2 : dotSize);
        layer.box.add(cross ? [cross, dot] : dot);
        return { star, dot, cross };
      });
    });
    this.update(0, 0);
  }

  update(timeMs: number, deltaMs: number) {
    const still = this.calm.matches;
    this.at.x = still ? 0 : ease(this.at.x, this.target.x, deltaMs);
    this.at.y = still ? 0 : ease(this.at.y, this.target.y, deltaMs);
    const cx = this.size.w / 2, cy = this.size.h / 2;
    this.nebula.setPosition(cx - this.at.x * 2, cy - this.at.y * 2);
    const t = still ? 0 : timeMs / 1000;
    for (const layer of this.layers) {
      // Against the cursor, like looking out of a window.
      layer.box.setPosition(cx - this.at.x * layer.shift, cy - this.at.y * layer.shift);
      for (const { star, dot, cross } of layer.stars) {
        if (star.swing > 0) dot.setAlpha(brightness(star, t));
        else if (deltaMs === 0) dot.setAlpha(star.base);
        cross?.setAlpha(flareGlow(star, t));
      }
    }
  }
}
