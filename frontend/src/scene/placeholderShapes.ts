// Procedural stand-ins for the section shapes (heart / calendar / chat) used
// until the sculptor's .pcld files exist, or if fetching them fails.
import { box, build, limb, type Part, type Vec3 } from "../hero/figures/placeholder";
import type { FigureCloud } from "../hero/figures/types";

/**
 * "Inflated" 2D region: f(x, y) > 0 inside (≈1 at the core). The surface is
 * z = ±depth·sqrt(f), so the silhouette is the region and the body is rounded.
 */
function inflate(
  f: (x: number, y: number) => number,
  bounds: [number, number, number, number],
  depth: number,
  color: (x: number, y: number, front: boolean) => Vec3,
  emphasis: (x: number, y: number, front: boolean) => number,
  relief: (x: number, y: number) => number = () => 0,
): Part {
  const [x0, x1, y0, y1] = bounds;
  const h = (x: number, y: number) => depth * Math.sqrt(Math.min(1, Math.max(0, f(x, y)))) + relief(x, y);
  const e = 1e-3;
  let currentColor: Vec3 = [1, 1, 1];
  const part: Part = {
    area: (x1 - x0) * (y1 - y0) * 1.6,
    color: [1, 1, 1],
    sample(rng, out) {
      let x = 0, y = 0;
      for (let tries = 0; tries < 64; tries++) {
        x = x0 + rng() * (x1 - x0);
        y = y0 + rng() * (y1 - y0);
        if (f(x, y) > 0) break;
      }
      const front = rng() < .62; // the camera mostly sees the front
      const z = h(x, y);
      const hx = (h(x + e, y) - h(x - e, y)) / (2 * e);
      const hy = (h(x, y + e) - h(x, y - e)) / (2 * e);
      const n: Vec3 = front ? [-hx, -hy, 1] : [-hx, -hy, -1];
      const l = Math.hypot(n[0], n[1], n[2]) || 1;
      out.p = [x, y, front ? z : -z];
      out.n = [n[0] / l, n[1] / l, n[2] / l];
      currentColor = color(x, y, front);
      part.color = currentColor;
      lastEmphasis = emphasis(x, y, front);
    },
    emphasis: () => lastEmphasis,
  };
  let lastEmphasis = 0;
  return part;
}

const byHeight = (p: Vec3, b: { min: Vec3; max: Vec3 }) => (p[1] - b.min[1]) / (b.max[1] - b.min[1]);

export function placeholderHeart(count = 65536): FigureCloud {
  const red: Vec3 = [.72, .2, .22];
  const dark: Vec3 = [.52, .12, .15];
  const vessel: Vec3 = [.78, .3, .3];
  const one = () => 1;
  const heart = inflate(
    (x, y) => { const yy = y * 1.1 + .15; const g = (x * x + yy * yy - 1) ** 3 - x * x * yy ** 3; return -g * 1.4; },
    [-1.3, 1.3, -1.25, 1.15],
    .62,
    (x, y) => (Math.sin(x * 9 + y * 4) > .82 ? dark : red),
    () => 0,
  );
  const parts: Part[] = [
    heart,
    // aorta arch + vessels on top
    limb([-.18, .72, -.05], [-.22, 1.25, -.05], .15, .13, vessel, 1.2, one),
    limb([-.22, 1.25, -.05], [.25, 1.38, -.08], .12, .11, vessel, 1.2, one),
    limb([.25, 1.38, -.08], [.55, 1.05, -.1], .11, .1, vessel, 1.2, one),
    limb([.32, .74, .05], [.42, 1.1, .12], .1, .09, vessel, 1.2, one),
    limb([-.02, 1.33, -.06], [-.05, 1.62, -.06], .05, .045, vessel, 1.4, one),
    limb([.14, 1.37, -.07], [.18, 1.64, -.07], .05, .045, vessel, 1.4, one),
  ];
  return build(parts, count, 21, byHeight);
}

export function placeholderCalendar(count = 65536): FigureCloud {
  const paper: Vec3 = [.95, .95, .93];
  const band: Vec3 = [.18, .42, .37];
  const ink: Vec3 = [.36, .4, .38];
  const ring: Vec3 = [.5, .55, .56];
  const accent: Vec3 = [.18, .55, .44];
  const W = 1.0, H = .9;
  // Card face with a header band, a grid of date cells and a raised check mark.
  const check = (x: number, y: number) => {
    const d1 = segDist(x, y, -.32, -.12, -.08, -.38);
    const d2 = segDist(x, y, -.08, -.38, .42, .2);
    return Math.min(d1, d2);
  };
  const face = inflate(
    (x, y) => 1 - Math.max(Math.abs(x / W) ** 8, Math.abs(y / H) ** 8),
    [-W, W, -H, H],
    .12,
    (x, y, front) => {
      if (!front) return paper;
      if (y > .5) return band;
      if (check(x, y) < .07) return accent;
      const gx = (x + W) / (2 * W) * 7, gy = (H * .5 - y) / (H * 1.5) * 5;
      return Math.abs(gx - Math.round(gx)) < .05 || Math.abs(gy - Math.round(gy)) < .05 ? ink : paper;
    },
    (x, y, front) => (front && check(x, y) < .07 ? 1 : 0),
    (x, y) => (check(x, y) < .07 ? .07 * (1 - check(x, y) / .07) : 0),
  );
  const parts: Part[] = [
    face,
    box([-W * .95, -H - .08, -.5], [W * .95, -H + .02, .1], [.82, .84, .82], .5),
    ...[-.6, -.2, .2, .6].map((x) => limb([x, H - .05, .1], [x, H + .18, .02], .035, .035, ring, 3)),
  ];
  return build(parts, count, 31, byHeight);
}

export function placeholderChat(count = 65536): FigureCloud {
  const bubble: Vec3 = [.9, .94, .92];
  const accent: Vec3 = [.18, .5, .42];
  const A = 1.1, B = .78;
  const cross = (x: number, y: number) => (Math.abs(x) < .12 && Math.abs(y - .05) < .42) || (Math.abs(y - .05) < .12 && Math.abs(x) < .42);
  const inBubble = (x: number, y: number) => 1 - (Math.abs(x / A) ** 4 + Math.abs((y - .05) / B) ** 4);
  const tail = (x: number, y: number) => {
    // triangle below the bubble, bottom-left
    if (y > -.55 || y < -1.15) return -1;
    const t = (y + 1.15) / .6; // 0 at tip, 1 at base
    const left = -.7 + (1 - t) * -.05, right = -.7 + t * .55;
    return x > left && x < right ? .35 * t : -1;
  };
  const chat = inflate(
    (x, y) => Math.max(inBubble(x, y), tail(x, y)),
    [-A, A, -1.15, .05 + B],
    .34,
    (x, y, front) => (front && cross(x, y) ? accent : bubble),
    (x, y, front) => (front && cross(x, y) ? 1 : 0),
    (x, y) => (cross(x, y) ? .06 : 0),
  );
  return build([chat], count, 41, byHeight);
}

function segDist(px: number, py: number, ax: number, ay: number, bx: number, by: number) {
  const vx = bx - ax, vy = by - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * vx + (py - ay) * vy) / (vx * vx + vy * vy)));
  return Math.hypot(px - ax - vx * t, py - ay - vy * t);
}
