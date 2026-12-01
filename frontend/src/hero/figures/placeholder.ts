// Throwaway procedural point clouds used while the real sculpted clouds
// (public/figures/*.pcld via loadFigure.ts) are unavailable. Built from
// area-weighted primitives so the engine can be developed and still has a
// believable fallback if the binary fetch fails at runtime.
import type { FigureCloud } from "./types";

export type Vec3 = [number, number, number];
export type Rng = () => number;

export interface Part {
  area: number;
  /** relative point density multiplier (faces/hands read better denser) */
  density?: number;
  color: Vec3;
  emphasis?: (p: Vec3) => number;
  sample: (rng: Rng, out: { p: Vec3; n: Vec3 }) => void;
}

export function mulberry32(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const len = (a: Vec3) => Math.hypot(a[0], a[1], a[2]);
const norm = (a: Vec3): Vec3 => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dist = (a: Vec3, b: Vec3) => len(sub(a, b));

export function ellipsoid(c: Vec3, r: Vec3, color: Vec3, density = 1, emphasis?: Part["emphasis"]): Part {
  // Knud Thomsen approximation of the surface area.
  const p = 1.6075;
  const ab = (r[0] * r[1]) ** p, ac = (r[0] * r[2]) ** p, bc = (r[1] * r[2]) ** p;
  const area = 4 * Math.PI * ((ab + ac + bc) / 3) ** (1 / p);
  return {
    area, density, color, emphasis,
    sample(rng, out) {
      const z = rng() * 2 - 1, t = rng() * Math.PI * 2, s = Math.sqrt(1 - z * z);
      const u: Vec3 = [s * Math.cos(t), s * Math.sin(t), z];
      out.p = [c[0] + u[0] * r[0], c[1] + u[1] * r[1], c[2] + u[2] * r[2]];
      out.n = norm([u[0] / r[0], u[1] / r[1], u[2] / r[2]]);
    },
  };
}

/** Tapered capsule between a (radius ra) and b (radius rb). */
export function limb(a: Vec3, b: Vec3, ra: number, rb: number, color: Vec3, density = 1, emphasis?: Part["emphasis"]): Part {
  const axis = sub(b, a);
  const L = len(axis);
  const w = norm(axis);
  const helper: Vec3 = Math.abs(w[1]) < .9 ? [0, 1, 0] : [1, 0, 0];
  const u = norm(cross(w, helper));
  const v = cross(w, u);
  const side = Math.PI * (ra + rb) * L;
  const caps = 2 * Math.PI * (ra * ra + rb * rb);
  return {
    area: side + caps, density, color, emphasis,
    sample(rng, out) {
      const pick = rng() * (side + caps);
      if (pick < side) {
        const t = rng(), ang = rng() * Math.PI * 2;
        const r = ra + (rb - ra) * t;
        const cs = Math.cos(ang), sn = Math.sin(ang);
        const n: Vec3 = [u[0] * cs + v[0] * sn, u[1] * cs + v[1] * sn, u[2] * cs + v[2] * sn];
        out.p = [a[0] + axis[0] * t + n[0] * r, a[1] + axis[1] * t + n[1] * r, a[2] + axis[2] * t + n[2] * r];
        out.n = n;
      } else {
        const atA = rng() * (ra * ra + rb * rb) < ra * ra;
        const c = atA ? a : b, r = atA ? ra : rb;
        const z = rng() * 2 - 1, t = rng() * Math.PI * 2, s = Math.sqrt(1 - z * z);
        const n: Vec3 = [s * Math.cos(t), s * Math.sin(t), z];
        out.p = [c[0] + n[0] * r, c[1] + n[1] * r, c[2] + n[2] * r];
        out.n = n;
      }
    },
  };
}

export function box(min: Vec3, max: Vec3, color: Vec3, density = 1): Part {
  const d = sub(max, min);
  const faces = [d[1] * d[2], d[1] * d[2], d[0] * d[2], d[0] * d[2], d[0] * d[1], d[0] * d[1]];
  const area = faces.reduce((s, f) => s + f, 0);
  return {
    area, density, color,
    sample(rng, out) {
      let pick = rng() * area, f = 0;
      while (f < 5 && pick > faces[f]) pick -= faces[f++];
      const axis = f >> 1, sign = f & 1 ? 1 : -1;
      const p: Vec3 = [min[0] + rng() * d[0], min[1] + rng() * d[1], min[2] + rng() * d[2]];
      p[axis] = sign > 0 ? max[axis] : min[axis];
      const n: Vec3 = [0, 0, 0];
      n[axis] = sign;
      out.p = p;
      out.n = n;
    },
  };
}

export function build(parts: Part[], count: number, seed: number, orderOf: (p: Vec3, bounds: { min: Vec3; max: Vec3 }) => number): FigureCloud {
  const rng = mulberry32(seed);
  const weights = parts.map((p) => p.area * (p.density ?? 1));
  const total = weights.reduce((s, w) => s + w, 0);
  const cumulative: number[] = [];
  weights.reduce((s, w) => { cumulative.push(s + w); return s + w; }, 0);

  const positions = new Float32Array(count * 3);
  const normals = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const emphasis = new Float32Array(count);
  const order = new Float32Array(count);
  const out = { p: [0, 0, 0] as Vec3, n: [0, 1, 0] as Vec3 };

  for (let i = 0; i < count; i++) {
    const r = rng() * total;
    let k = 0;
    while (k < parts.length - 1 && cumulative[k] < r) k++;
    const part = parts[k];
    part.sample(rng, out);
    positions.set(out.p, i * 3);
    normals.set(out.n, i * 3);
    const tone = .92 + rng() * .16;
    colors[i * 3] = Math.min(1, part.color[0] * tone);
    colors[i * 3 + 1] = Math.min(1, part.color[1] * tone);
    colors[i * 3 + 2] = Math.min(1, part.color[2] * tone);
    emphasis[i] = part.emphasis ? part.emphasis(out.p) : 0;
  }

  // Normalise: centre the bbox on the origin, largest extent -> 2.4.
  const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < count; i++) for (let a = 0; a < 3; a++) {
    const v = positions[i * 3 + a];
    if (v < min[a]) min[a] = v;
    if (v > max[a]) max[a] = v;
  }
  const centre: Vec3 = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2];
  const scale = 2.4 / Math.max(max[0] - min[0], max[1] - min[1], max[2] - min[2]);
  for (let i = 0; i < count; i++) for (let a = 0; a < 3; a++) {
    positions[i * 3 + a] = (positions[i * 3 + a] - centre[a]) * scale;
  }
  const nMin: Vec3 = [(min[0] - centre[0]) * scale, (min[1] - centre[1]) * scale, (min[2] - centre[2]) * scale];
  const nMax: Vec3 = [(max[0] - centre[0]) * scale, (max[1] - centre[1]) * scale, (max[2] - centre[2]) * scale];
  for (let i = 0; i < count; i++) {
    order[i] = Math.min(1, Math.max(0, orderOf([positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]], { min: nMin, max: nMax })));
  }
  return { count, positions, normals, colors, emphasis, order };
}

const SKIN: Vec3 = [.86, .66, .53];
const HAIR: Vec3 = [.22, .18, .16];

export function placeholderPatient(count = 65536): FigureCloud {
  const gown: Vec3 = [.62, .76, .8];
  const sheet: Vec3 = [.88, .9, .9];
  const frame: Vec3 = [.5, .56, .58];
  const belly: Vec3 = [-.08, -.1, .14];
  const pain = (p: Vec3) => Math.max(0, 1 - dist(p, belly) / .2) ** 1.5;

  const parts: Part[] = [
    // bed: mattress, frame and legs
    box([-1.2, -.52, -.42], [1.2, -.34, .42], sheet, .55),
    box([-1.22, -.6, -.44], [1.22, -.52, .44], frame, .4),
    box([-1.18, -1.0, -.4], [-1.1, -.6, -.34], frame, .6),
    box([1.1, -1.0, -.4], [1.18, -.6, -.34], frame, .6),
    box([-1.18, -1.0, .34], [-1.1, -.6, .4], frame, .6),
    box([1.1, -1.0, .34], [1.18, -.6, .4], frame, .6),
    box([-1.24, -.6, -.44], [-1.18, -.02, .44], frame, .45),
    ellipsoid([-.92, -.27, -.02], [.24, .08, .3], [.95, .95, .94], .7),
    // body, lying on the right side, facing +Z, slightly curled
    ellipsoid([-.3, -.12, 0], [.36, .2, .14], gown, 1.1, pain),
    ellipsoid([.1, -.15, -.01], [.2, .17, .14], gown, 1, pain),
    limb([-.64, -.08, .01], [-.72, -.06, .02], .05, .05, SKIN, 1.3),
    ellipsoid([-.84, -.05, .03], [.12, .13, .12], SKIN, 2.2),
    ellipsoid([-.88, -.02, -.03], [.12, .13, .1], HAIR, 1.6),
    // legs drawn up towards the stomach
    limb([.18, -.2, .02], [.42, -.2, .34], .1, .075, gown, 1),
    limb([.42, -.22, .34], [.82, -.25, .16], .07, .05, gown, 1),
    limb([.15, -.12, -.04], [.44, -.08, .28], .1, .075, gown, 1),
    limb([.44, -.1, .28], [.86, -.15, .12], .07, .05, gown, 1),
    ellipsoid([.9, -.22, .14], [.07, .04, .04], SKIN, 1.6),
    ellipsoid([.93, -.13, .1], [.07, .04, .04], SKIN, 1.6),
    // arms wrapped round the abdomen
    limb([-.5, -.02, .08], [-.36, -.05, .3], .055, .045, gown, 1.2),
    limb([-.36, -.05, .3], [-.12, -.08, .2], .045, .038, SKIN, 1.6, pain),
    ellipsoid([-.06, -.08, .19], [.07, .03, .05], SKIN, 2, pain),
    limb([-.52, -.22, .02], [-.4, -.24, .26], .05, .045, gown, 1.2),
    limb([-.4, -.24, .26], [-.14, -.16, .21], .045, .038, SKIN, 1.6, pain),
    ellipsoid([-.08, -.15, .2], [.07, .03, .05], SKIN, 2, pain),
  ];
  // Assembly axis: bed base first, then up through the body, head last.
  return build(parts, count, 7, (p, b) => {
    const y = (p[1] - b.min[1]) / (b.max[1] - b.min[1]);
    const x = (b.max[0] - p[0]) / (b.max[0] - b.min[0]);
    return y * .8 + x * .2;
  });
}

export function placeholderDoctor(count = 65536): FigureCloud {
  const coat: Vec3 = [.93, .95, .95];
  const scrubs: Vec3 = [.26, .55, .52];
  const trousers: Vec3 = [.17, .22, .3];
  const shoe: Vec3 = [.12, .12, .13];
  const steel: Vec3 = [.55, .62, .66];
  const one = () => 1;

  const tube = (pts: Vec3[]): Part[] => pts.slice(1).map((p, i) => limb(pts[i], p, .012, .012, steel, 3, one));

  const parts: Part[] = [
    // head + neck
    ellipsoid([0, 1.05, .01], [.115, .14, .125], SKIN, 2.2),
    ellipsoid([0, 1.1, -.02], [.12, .11, .12], HAIR, 1.6),
    limb([0, .84, 0], [0, .94, .0], .055, .05, SKIN, 1.6),
    // torso: scrubs V under the open coat
    ellipsoid([0, .62, .06], [.12, .16, .08], scrubs, 1.3),
    ellipsoid([0, .58, 0], [.25, .26, .14], coat, 1),
    limb([0, .38, 0], [0, -.05, 0], .22, .25, coat, .9),
    limb([0, -.05, 0], [0, -.32, 0], .25, .27, coat, .8),
    // legs + shoes
    limb([-.1, -.25, 0], [-.11, -1.08, .0], .085, .06, trousers, .9),
    limb([.1, -.25, 0], [.11, -1.08, .0], .085, .06, trousers, .9),
    ellipsoid([-.11, -1.13, .05], [.06, .04, .11], shoe, 1.3),
    ellipsoid([.11, -1.13, .05], [.06, .04, .11], shoe, 1.3),
    // arms in coat sleeves, hands relaxed
    limb([-.26, .76, 0], [-.32, .38, .02], .07, .06, coat, 1),
    limb([-.32, .38, .02], [-.3, .04, .08], .06, .05, coat, 1),
    ellipsoid([-.3, -.04, .09], [.045, .07, .04], SKIN, 2),
    limb([.26, .76, 0], [.32, .38, .02], .07, .06, coat, 1),
    limb([.32, .38, .02], [.3, .04, .08], .06, .05, coat, 1),
    ellipsoid([.3, -.04, .09], [.045, .07, .04], SKIN, 2),
    // stethoscope round the neck, chest-piece on the left lapel
    ...tube([[-.07, .86, -.05], [-.1, .82, .07], [-.11, .7, .13], [-.09, .56, .15]]),
    ...tube([[.07, .86, -.05], [.1, .82, .07], [.11, .7, .13], [.09, .58, .15]]),
    ellipsoid([-.09, .53, .155], [.035, .035, .015], steel, 4, one),
    // chest badge
    box([.12, .66, .135], [.2, .7, .145], [.85, .88, .9], 2),
  ];
  return build(parts, count, 11, (p, b) => (p[1] - b.min[1]) / (b.max[1] - b.min[1]));
}
