#!/usr/bin/env node
// Offline generator for the hero particle figures.
//
// Builds a PATIENT (curled on an exam bed, clutching their stomach) and a
// DOCTOR (white coat, stethoscope, clipboard) as signed distance fields made
// of smooth-min blended anatomical primitives, samples 65,536 points
// area-uniformly on each zero level set, and writes the binary .pcld files
// described in src/hero/figures/types.ts.
//
//   node scripts/generate-figure-clouds.mjs            # both figures
//   node scripts/generate-figure-clouds.mjs doctor     # one figure
//   (figures: patient doctor heart calendar chat — section shapes added in round 2)

import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUT_DIR = resolve(ROOT, "public/figures");
const N = 65536;
const TARGET_EXTENT = 2.4;

// ---------------------------------------------------------------- utilities
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
let rnd = mulberry32(7);

const DEG = Math.PI / 180;
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scl = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a) => Math.sqrt(dot(a, a));
const norm = (a) => scl(a, 1 / (len(a) || 1));
const lerp3 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const madd = (...terms) => terms.reduce((acc, [v, s]) => add(acc, scl(v, s)), [0, 0, 0]);
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const smoothstep = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
const orth = (v, axis) => norm(sub(v, scl(axis, dot(v, axis))));

// mat3, row-major
const I3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const mv = (m, a) => [
  m[0] * a[0] + m[1] * a[1] + m[2] * a[2],
  m[3] * a[0] + m[4] * a[1] + m[5] * a[2],
  m[6] * a[0] + m[7] * a[1] + m[8] * a[2],
];
function mm(a, b) {
  const r = new Array(9);
  for (let i = 0; i < 3; i++)
    for (let j = 0; j < 3; j++) r[i * 3 + j] = a[i * 3] * b[j] + a[i * 3 + 1] * b[3 + j] + a[i * 3 + 2] * b[6 + j];
  return r;
}
const mT = (m) => [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]];
const rx = (t) => { const c = Math.cos(t), s = Math.sin(t); return [1, 0, 0, 0, c, -s, 0, s, c]; };
const ry = (t) => { const c = Math.cos(t), s = Math.sin(t); return [c, 0, s, 0, 1, 0, -s, 0, c]; };
const rz = (t) => { const c = Math.cos(t), s = Math.sin(t); return [c, -s, 0, s, c, 0, 0, 0, 1]; };
/** degrees; applied as Y * X * Z (yaw, pitch(+ = flex forward), roll) */
const euler = (xd, yd, zd) => mm(ry(yd * DEG), mm(rx(xd * DEG), rz(zd * DEG)));
const basis = (ex, ey, ez) => [ex[0], ey[0], ez[0], ex[1], ey[1], ez[1], ex[2], ey[2], ez[2]];
const col = (m, i) => [m[i], m[3 + i], m[6 + i]];

// frames: world = o + R * local
const Fr = (o, R = I3) => ({ o, R });
const child = (f, off, R = I3) => ({ o: add(f.o, mv(f.R, off)), R: mm(f.R, R) });
const at = (f, q) => add(f.o, mv(f.R, q));
const dirOf = (f, d) => mv(f.R, d);
function frameYZ(o, yAxis, zHint) {
  const ey = norm(yAxis);
  let ez = sub(zHint, scl(ey, dot(zHint, ey)));
  if (len(ez) < 1e-6) ez = Math.abs(ey[2]) < 0.9 ? orth([0, 0, 1], ey) : orth([1, 0, 0], ey);
  ez = norm(ez);
  return { o, R: basis(cross(ey, ez), ey, ez) };
}

function smin(a, b, k) {
  const h = k - Math.abs(a - b);
  if (h <= 0) return a < b ? a : b;
  const t = h / k;
  return (a < b ? a : b) - t * t * k * 0.25;
}
const smax = (a, b, k) => -smin(-a, -b, k);

// value noise
function hash3(i, j, k) {
  let h = Math.imul(i, 374761393) ^ Math.imul(j, 668265263) ^ Math.imul(k, 1440662683);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967295;
}
function vnoise(x, y, z) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const xf = x - xi, yf = y - yi, zf = z - zi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf), w = zf * zf * (3 - 2 * zf);
  const l = (a, b, t) => a + (b - a) * t;
  const c000 = hash3(xi, yi, zi), c100 = hash3(xi + 1, yi, zi);
  const c010 = hash3(xi, yi + 1, zi), c110 = hash3(xi + 1, yi + 1, zi);
  const c001 = hash3(xi, yi, zi + 1), c101 = hash3(xi + 1, yi, zi + 1);
  const c011 = hash3(xi, yi + 1, zi + 1), c111 = hash3(xi + 1, yi + 1, zi + 1);
  return l(l(l(c000, c100, u), l(c010, c110, u), v), l(l(c001, c101, u), l(c011, c111, u), v), w) * 2 - 1;
}
const fbm = (x, y, z) => vnoise(x, y, z) * 0.65 + vnoise(x * 2.1 + 7.3, y * 2.1, z * 2.1 - 3.1) * 0.35;

// ---------------------------------------------------------------- primitives
function Sphere(c, r) {
  const [cx, cy, cz] = c;
  return { d(x, y, z) { const dx = x - cx, dy = y - cy, dz = z - cz; return Math.sqrt(dx * dx + dy * dy + dz * dz) - r; } };
}
function Ellipsoid(c, rad, M = I3) {
  const [cx, cy, cz] = c;
  const [a, b, cc] = rad;
  const [m0, m1, m2, m3, m4, m5, m6, m7, m8] = M;
  const ia2 = 1 / (a * a), ib2 = 1 / (b * b), ic2 = 1 / (cc * cc);
  const ia4 = ia2 * ia2, ib4 = ib2 * ib2, ic4 = ic2 * ic2;
  const rmin = Math.min(a, b, cc);
  return {
    d(x, y, z) {
      const dx = x - cx, dy = y - cy, dz = z - cz;
      const qx = m0 * dx + m1 * dy + m2 * dz, qy = m3 * dx + m4 * dy + m5 * dz, qz = m6 * dx + m7 * dy + m8 * dz;
      const xx = qx * qx, yy = qy * qy, zz = qz * qz;
      const k0 = Math.sqrt(xx * ia2 + yy * ib2 + zz * ic2);
      const k1 = Math.sqrt(xx * ia4 + yy * ib4 + zz * ic4);
      if (k1 < 1e-9) return -rmin;
      return (k0 * (k0 - 1)) / k1;
    },
  };
}
const EF = (f, lc, rad, Rl = I3) => Ellipsoid(at(f, lc), rad, mT(mm(f.R, Rl)));
function Capsule(a, b, r) {
  const [ax, ay, az] = a;
  const bx = b[0] - ax, by = b[1] - ay, bz = b[2] - az;
  const bb = bx * bx + by * by + bz * bz || 1e-12;
  return {
    d(x, y, z) {
      const px = x - ax, py = y - ay, pz = z - az;
      let h = (px * bx + py * by + pz * bz) / bb;
      h = h < 0 ? 0 : h > 1 ? 1 : h;
      const dx = px - bx * h, dy = py - by * h, dz = pz - bz * h;
      return Math.sqrt(dx * dx + dy * dy + dz * dz) - r;
    },
  };
}
// iq's exact round cone between two points
function RoundCone(a, b, r1, r2) {
  const [ax, ay, az] = a;
  const bax = b[0] - ax, bay = b[1] - ay, baz = b[2] - az;
  const l2 = bax * bax + bay * bay + baz * baz;
  const rr = r1 - r2;
  const a2 = l2 - rr * rr;
  const il2 = 1 / l2;
  return {
    d(x, y, z) {
      const pax = x - ax, pay = y - ay, paz = z - az;
      const yv = pax * bax + pay * bay + paz * baz;
      const zv = yv - l2;
      const xx = pax * l2 - bax * yv, xy = pay * l2 - bay * yv, xz = paz * l2 - baz * yv;
      const x2 = xx * xx + xy * xy + xz * xz;
      const y2 = yv * yv * l2;
      const z2 = zv * zv * l2;
      const k = Math.sign(rr) * rr * rr * x2;
      if (Math.sign(zv) * a2 * z2 > k) return Math.sqrt(x2 + z2) * il2 - r2;
      if (Math.sign(yv) * a2 * y2 < k) return Math.sqrt(x2 + y2) * il2 - r1;
      return (Math.sqrt(x2 * a2 * il2) + yv * rr) * il2 - r1;
    },
  };
}
function RoundBox(c, h, M, r) {
  const [cx, cy, cz] = c;
  const [m0, m1, m2, m3, m4, m5, m6, m7, m8] = M;
  const hx = h[0] - r, hy = h[1] - r, hz = h[2] - r;
  return {
    d(x, y, z) {
      const dx = x - cx, dy = y - cy, dz = z - cz;
      const qx = Math.abs(m0 * dx + m1 * dy + m2 * dz) - hx;
      const qy = Math.abs(m3 * dx + m4 * dy + m5 * dz) - hy;
      const qz = Math.abs(m6 * dx + m7 * dy + m8 * dz) - hz;
      const ox = qx > 0 ? qx : 0, oy = qy > 0 ? qy : 0, oz = qz > 0 ? qz : 0;
      return Math.sqrt(ox * ox + oy * oy + oz * oz) + Math.min(Math.max(qx, qy, qz), 0) - r;
    },
  };
}
const BF = (f, lc, h, r, Rl = I3) => RoundBox(at(f, lc), h, mT(mm(f.R, Rl)), r);
// capped cylinder (rounded) along axis n through c
function Disc(c, n, r, hh, round) {
  const [cx, cy, cz] = c;
  const [nx, ny, nz] = norm(n);
  return {
    d(x, y, z) {
      const dx = x - cx, dy = y - cy, dz = z - cz;
      const a = dx * nx + dy * ny + dz * nz;
      const rx_ = dx - a * nx, ry_ = dy - a * ny, rz_ = dz - a * nz;
      const qx = Math.sqrt(rx_ * rx_ + ry_ * ry_ + rz_ * rz_) - (r - round);
      const qy = Math.abs(a) - (hh - round);
      const ox = qx > 0 ? qx : 0, oy = qy > 0 ? qy : 0;
      return Math.min(Math.max(qx, qy), 0) + Math.sqrt(ox * ox + oy * oy) - round;
    },
  };
}
function U(list, k) {
  const n = list.length;
  return {
    d(x, y, z) {
      let r = list[0].d(x, y, z);
      for (let i = 1; i < n; i++) r = smin(r, list[i].d(x, y, z), k);
      return r;
    },
  };
}
function Min(list) {
  const n = list.length;
  return {
    d(x, y, z) {
      let r = list[0].d(x, y, z);
      for (let i = 1; i < n; i++) { const v = list[i].d(x, y, z); if (v < r) r = v; }
      return r;
    },
  };
}
// cheap early-out: if the point is well outside a bounding sphere, return the
// (lower-bound) distance to that sphere instead of evaluating the children.
function Bounded(prim, c, R, margin = 0.08) {
  const [cx, cy, cz] = c;
  return {
    d(x, y, z) {
      const dx = x - cx, dy = y - cy, dz = z - cz;
      const dd = Math.sqrt(dx * dx + dy * dy + dz * dz) - R;
      return dd > margin ? dd : prim.d(x, y, z);
    },
  };
}
// chain of round cones through a polyline
function Tube(points, r, k = 0) {
  const segs = [];
  for (let i = 0; i < points.length - 1; i++) {
    const r1 = typeof r === "function" ? r(i / (points.length - 1)) : r;
    const r2 = typeof r === "function" ? r((i + 1) / (points.length - 1)) : r;
    segs.push(RoundCone(points[i], points[i + 1], r1, r2));
  }
  let lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const p of points) for (let a = 0; a < 3; a++) { lo[a] = Math.min(lo[a], p[a]); hi[a] = Math.max(hi[a], p[a]); }
  const c = scl(add(lo, hi), 0.5);
  const R = len(sub(hi, lo)) / 2 + 0.03;
  return Bounded(k > 0 ? U(segs, k) : Min(segs), c, R);
}
function catmull(points, perSeg) {
  const out = [];
  const P = [points[0], ...points, points[points.length - 1]];
  for (let i = 1; i < P.length - 2; i++) {
    const [p0, p1, p2, p3] = [P[i - 1], P[i], P[i + 1], P[i + 2]];
    for (let s = 0; s < perSeg; s++) {
      const t = s / perSeg, t2 = t * t, t3 = t2 * t;
      out.push([0, 1, 2].map((a) => 0.5 * (2 * p1[a] + (-p0[a] + p2[a]) * t + (2 * p0[a] - 5 * p1[a] + 4 * p2[a] - p3[a]) * t2 + (-p0[a] + 3 * p1[a] - 3 * p2[a] + p3[a]) * t3)));
    }
  }
  out.push(points[points.length - 1]);
  return out;
}

// two-bone IK: returns [mid, end]
function ik2(A, T, l1, l2, pole) {
  const AT = sub(T, A);
  let d = len(AT);
  const dir = scl(AT, 1 / d);
  d = clamp(d, Math.abs(l1 - l2) + 1e-4, l1 + l2 - 1e-4);
  const a = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, l1 * l1 - a * a));
  const pd = orth(pole, dir);
  const mid = add(add(A, scl(dir, a)), scl(pd, h));
  return [mid, add(A, scl(dir, d))];
}

function gradient(fn, x, y, z, e = 0.0008) {
  return [
    (fn(x + e, y, z) - fn(x - e, y, z)) / (2 * e),
    (fn(x, y + e, z) - fn(x, y - e, z)) / (2 * e),
    (fn(x, y, z + e) - fn(x, y, z - e)) / (2 * e),
  ];
}
// move p onto the iso-surface fn = target
function drape(fn, p, target, iters = 8) {
  let q = p.slice();
  for (let i = 0; i < iters; i++) {
    const d = fn(q[0], q[1], q[2]) - target;
    const g = gradient(fn, q[0], q[1], q[2]);
    const gl2 = dot(g, g) || 1;
    q = sub(q, scl(g, d / gl2));
  }
  return q;
}
function piecewise(y, pts) {
  if (y <= pts[0][0]) return pts[0][1];
  for (let i = 1; i < pts.length; i++) {
    if (y <= pts[i][0]) {
      const t = (y - pts[i - 1][0]) / (pts[i][0] - pts[i - 1][0]);
      return pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t;
    }
  }
  return pts[pts.length - 1][1];
}

// ---------------------------------------------------------------- materials
const srgb = (r, g, b) => [r, g, b].map((c) => Math.pow(c / 255, 2.2));
const MAT = {};
const MATS = [];
function defMat(name, rgb, weight, extra = {}) {
  MAT[name] = MATS.length;
  MATS.push({ name, color: srgb(...rgb), weight, ...extra });
}
defMat("SKIN", [208, 144, 112], 1.6, { ao: 0.6 });
defMat("HAND", [208, 144, 112], 2.4, { ao: 0.65 });
defMat("LIPS", [150, 78, 72], 1.9);
defMat("BROW", [52, 36, 28], 2.0);
defMat("EYE", [214, 204, 194], 2.0);
defMat("IRIS", [32, 22, 17], 2.2);
defMat("HAIR", [70, 50, 38], 1.4, { ao: 0.55, vary: 0.35 });
defMat("SHIRT", [24, 112, 112], 1.1);
defMat("COAT", [224, 226, 228], 0.9, { ao: 0.8 });
defMat("COAT_IN", [176, 180, 186], 0.1);
defMat("COAT_CAP", [170, 174, 180], 0.12);
defMat("POCKET", [212, 215, 219], 1.0, { ao: 0.8 });
defMat("PEN", [34, 60, 140], 2.0);
defMat("TROUSERS", [44, 50, 64], 0.85);
defMat("SHOES", [34, 26, 24], 1.0);
defMat("TUBE", [96, 64, 44], 3.2, { emphasis: 1 });
defMat("METAL", [206, 156, 80], 3.2, { emphasis: 1 });
defMat("BOARD", [128, 92, 58], 1.1);
defMat("PAPER", [236, 235, 228], 1.0);
defMat("CLIP", [140, 146, 156], 1.8);
defMat("GOWN", [100, 122, 146], 1.0, { ao: 0.75 });
defMat("GOWN_CAP", [70, 86, 104], 0.12);
defMat("SOCK", [176, 182, 190], 1.1);
defMat("MATTRESS", [128, 138, 152], 0.8, { cls: 1 });
defMat("FRAME", [88, 96, 108], 0.45, { cls: 1 });
defMat("PILLOW", [168, 176, 188], 1.0, { cls: 1 });
// section shapes
defMat("VENT", [168, 44, 50], 1.0, { emphasis: 1, ao: 0.7 });
defMat("ATRIUM", [140, 38, 48], 1.0, { ao: 0.7 });
defMat("AORTA", [196, 76, 70], 1.1, { ao: 0.6 });
defMat("VEIN", [72, 86, 152], 1.1, { ao: 0.6 });
defMat("CORONARY", [226, 112, 70], 1.5);
defMat("FAT", [214, 176, 110], 1.0);
defMat("CAL_PAGE", [226, 229, 232], 0.8, { ao: 0.8 });
defMat("CAL_BACK", [150, 160, 172], 0.4);
defMat("CAL_HEAD", [22, 118, 118], 1.1);
defMat("CAL_CELL", [168, 176, 186], 1.4);
defMat("CAL_TODAY", [196, 230, 214], 1.6);
defMat("CAL_RING", [110, 116, 126], 2.2);
defMat("CHECK", [20, 150, 104], 3.0, { emphasis: 1 });
defMat("BUBBLE", [172, 192, 214], 0.9, { ao: 0.8 });
defMat("BUBBLE_RIM", [150, 172, 196], 0.7);
defMat("CROSS", [22, 132, 128], 2.6, { emphasis: 1 });
defMat("DOTS", [90, 110, 132], 2.0);
const NM = MATS.length;

// ---------------------------------------------------------------- the human
// Local frame: Y up, character faces +Z, character's left is +X, floor y=0.
// Height ~1.76 m, head ~0.232 m (7.6 heads).
function buildPerson(cfg) {
  const P = Fr(cfg.pelvisPos, cfg.pelvisRot || I3);
  const C = child(P, [0, 0.15, -0.005], cfg.spineRot || I3);
  const H = child(C, [0, 0.49, 0.008], cfg.headRot || I3);

  // ---- torso
  const pelvis = U([
    EF(P, [0, 0.035, -0.008], [0.158, 0.11, 0.11]),
    EF(P, [0.066, -0.035, -0.052], [0.08, 0.095, 0.078]),
    EF(P, [-0.066, -0.035, -0.052], [0.08, 0.095, 0.078]),
    EF(P, [0, 0.11, 0.016], [0.128, 0.095, 0.094]),
    EF(P, [0.118, 0.05, 0.0], [0.055, 0.075, 0.075]),
    EF(P, [-0.118, 0.05, 0.0], [0.055, 0.075, 0.075]),
  ], 0.04);
  const shOff = cfg.shoulderOffset || [0, 0, 0];
  const SL = at(C, add([0.183, 0.318, -0.012], [0, shOff[1], shOff[2]]));
  const SR = at(C, add([-0.183, 0.318, -0.012], [0, shOff[1], shOff[2]]));
  const chest = U([
    EF(C, [0, 0.01, 0.004], [0.127, 0.1, 0.09]),
    EF(C, [0, 0.185, -0.006], [0.14, 0.165, 0.104]),
    EF(C, [0.058, 0.232, 0.05], [0.07, 0.055, 0.045]),
    EF(C, [-0.058, 0.232, 0.05], [0.07, 0.055, 0.045]),
    EF(C, [0, 0.232, -0.036], [0.163, 0.12, 0.084]),
    RoundCone(at(C, [0.035, 0.385, -0.035]), add(SL, dirOf(C, [-0.02, 0.025, -0.012])), 0.044, 0.036),
    RoundCone(at(C, [-0.035, 0.385, -0.035]), add(SR, dirOf(C, [0.02, 0.025, -0.012])), 0.044, 0.036),
    // deltoids
    Ellipsoid(add(SL, dirOf(C, [0.014, -0.025, 0.004])), [0.046, 0.07, 0.054], mT(C.R)),
    Ellipsoid(add(SR, dirOf(C, [-0.014, -0.025, 0.004])), [0.046, 0.07, 0.054], mT(C.R)),
  ], 0.045);
  const torsoD = (x, y, z) => smin(pelvis.d(x, y, z), chest.d(x, y, z), 0.05);

  // ---- head
  const skull = U([
    EF(H, [0, 0.068, -0.01], [0.077, 0.097, 0.098]),
    EF(H, [0, -0.002, 0.03], [0.056, 0.058, 0.064]),
    EF(H, [0.04, -0.024, -0.004], [0.017, 0.026, 0.028]),
    EF(H, [-0.04, -0.024, -0.004], [0.017, 0.026, 0.028]),
    Sphere(at(H, [0, -0.046, 0.068]), 0.018),
  ], 0.025);
  const face = U([
    EF(H, [0.047, 0.006, 0.058], [0.022, 0.014, 0.018]),
    EF(H, [-0.047, 0.006, 0.058], [0.022, 0.014, 0.018]),
    Capsule(at(H, [-0.034, 0.045, 0.084]), at(H, [0.034, 0.045, 0.084]), 0.0105),
    RoundCone(at(H, [0, 0.034, 0.094]), at(H, [0, -0.002, 0.112]), 0.0068, 0.0112),
    Sphere(at(H, [0.0115, -0.006, 0.101]), 0.0085),
    Sphere(at(H, [-0.0115, -0.006, 0.101]), 0.0085),
    EF(H, [0, -0.027, 0.09], [0.019, 0.0058, 0.008]),
    EF(H, [0, -0.035, 0.087], [0.015, 0.0055, 0.0075]),
  ], 0.008);
  const sockL = Sphere(at(H, [0.032, 0.021, 0.094]), 0.0165);
  const sockR = Sphere(at(H, [-0.032, 0.021, 0.094]), 0.0165);
  const eyeCL = at(H, [0.032, 0.021, 0.0745]), eyeCR = at(H, [-0.032, 0.021, 0.0745]);
  const eyes = Min([Sphere(eyeCL, 0.0118), Sphere(eyeCR, 0.0118)]);
  const ears = Min([
    EF(H, [0.077, 0.022, -0.008], [0.011, 0.029, 0.019], rz(-8 * DEG)),
    EF(H, [-0.077, 0.022, -0.008], [0.011, 0.029, 0.019], rz(8 * DEG)),
  ]);
  const headC = at(H, [0, 0.04, 0.0]);
  const headSkin = Bounded({
    d(x, y, z) {
      let d = skull.d(x, y, z);
      d = smin(d, face.d(x, y, z), 0.01);
      d = smax(d, -sockL.d(x, y, z), 0.008);
      d = smax(d, -sockR.d(x, y, z), 0.008);
      d = smin(d, ears.d(x, y, z), 0.006);
      return d;
    },
  }, headC, 0.17);
  const eyesB = Bounded(eyes, headC, 0.17);
  const neck = RoundCone(at(C, [0, 0.345, -0.02]), at(H, [0, -0.01, -0.022]), 0.052, 0.046);

  // ---- hair
  const hairStyle = cfg.hair || "short";
  const hx = col(H.R, 0), hy = col(H.R, 1), hz = col(H.R, 2), ho = H.o;
  const hairBase = hairStyle === "short"
    ? U([EF(H, [0, 0.077, -0.013], [0.085, 0.1, 0.106]), EF(H, [0, 0.135, 0.035], [0.06, 0.04, 0.062])], 0.03)
    : U([EF(H, [0, 0.073, -0.018], [0.09, 0.108, 0.112]), EF(H, [0.0, 0.13, 0.03], [0.07, 0.05, 0.07]), EF(H, [0, 0.02, -0.06], [0.08, 0.09, 0.07])], 0.035);
  const hairD = Bounded({
    d(x, y, z) {
      const dx = x - ho[0], dy = y - ho[1], dz = z - ho[2];
      const qx = dx * hx[0] + dy * hx[1] + dz * hx[2];
      const qy = dx * hy[0] + dy * hy[1] + dz * hy[2];
      const qz = dx * hz[0] + dy * hz[1] + dz * hz[2];
      let d = hairBase.d(x, y, z);
      if (hairStyle === "short") {
        d += 0.0016 * Math.sin(qz * 260 + qx * 90) + 0.002 * vnoise(qx * 70, qy * 70, qz * 70);
      } else {
        d += 0.004 * fbm(qx * 45, qy * 45, qz * 45) + 0.0018 * Math.sin(qz * 180 + qy * 120);
      }
      // allowed region: top, back-above-ears, nape
      const hl = hairStyle === "short" ? 0.098 : 0.09;
      const A = hl - qy - 0.25 * Math.max(0, Math.abs(qx) - 0.03);
      const B = Math.max(qz - 0.025, 0.052 - qy);
      const Cn = Math.max(qz + 0.035, (hairStyle === "short" ? -0.02 : -0.045) - qy);
      const mask = Math.min(A, B, Cn);
      return smax(d, mask, 0.012);
    },
  }, headC, 0.2);

  // ---- arms
  const surfHelpers = {
    // sphere-trace from `from` along `dir` onto the torso
    hitTorso(from, dir) {
      let p = from.slice();
      const dn = norm(dir);
      for (let i = 0; i < 200; i++) {
        const d = torsoD(p[0], p[1], p[2]);
        if (d < 1e-4) break;
        p = add(p, scl(dn, d * 0.9));
      }
      return { p, n: norm(gradient(torsoD, p[0], p[1], p[2])) };
    },
  };
  const armSpec = cfg.arms({ P, C, H, SL, SR, ...surfHelpers });
  const arms = {};
  for (const side of ["L", "R"]) {
    const S = side === "L" ? SL : SR;
    const sp = armSpec[side];
    const [E, W] = ik2(S, sp.wrist, 0.292, 0.255, sp.pole);
    const up = norm(sub(E, S));
    const fo = norm(sub(W, E));
    let front = sub(fo, scl(up, dot(fo, up)));
    front = len(front) > 0.05 ? norm(front) : orth(dirOf(C, [0, 0, 1]), up);
    const UF = frameYZ(S, up, front);
    const upper = U([
      RoundCone(S, E, 0.049, 0.039),
      EF(UF, [0, 0.15, 0.013], [0.036, 0.085, 0.035]),
      EF(UF, [0, 0.12, -0.015], [0.039, 0.1, 0.036]),
      Sphere(sub(E, scl(front, 0.006)), 0.036),
    ], 0.025);
    const palmN = norm(sp.palmN);
    const FF = frameYZ(E, fo, palmN);
    const fore = U([
      RoundCone(E, W, 0.038, 0.025),
      EF(FF, [0, 0.075, 0], [0.041, 0.075, 0.034]),
      Ellipsoid(W, [0.028, 0.02, 0.017], mT(frameYZ(W, fo, palmN).R)),
    ], 0.025);
    const hand = buildHand(W, sp.fingerDir || fo, palmN, side, sp.curl || [15, 20, 12], sp.spread ?? 0.06, sp.thumb || {});
    arms[side] = { S, E, W, upper, fore, hand: hand.prim, handFrame: hand.frame, fo, up };
  }

  // ---- legs
  const legSpec = cfg.legs({ P, C });
  const legs = {};
  for (const side of ["L", "R"]) {
    const sgn = side === "L" ? 1 : -1;
    const Hj = at(P, [sgn * 0.087, -0.005, 0.0]);
    const sp = legSpec[side];
    const [K, A] = ik2(Hj, sp.ankle, 0.435, 0.425, sp.pole);
    const kf = orth(sp.pole, norm(sub(A, Hj)));
    const out = orth(dirOf(P, [sgn, 0, 0]), norm(sub(K, Hj)));
    const TF = frameYZ(Hj, sub(K, Hj), kf);
    const tl = len(sub(K, Hj));
    const along = (a, b, t) => lerp3(a, b, t);
    const thigh = U([
      RoundCone(Hj, K, 0.08, 0.05),
      EF(TF, [0, 0.22, 0.02], [0.058, 0.17, 0.052]),
      Ellipsoid(add(along(Hj, K, 0.35), scl(out, 0.022)), [0.05, 0.15, 0.055], mT(TF.R)),
      Ellipsoid(add(along(Hj, K, 0.3), scl(out, -0.03)), [0.05, 0.13, 0.05], mT(TF.R)),
      Sphere(add(K, scl(kf, 0.002)), 0.043),
      Sphere(add(K, scl(kf, 0.026)), 0.021),
    ], 0.03);
    void tl;
    const SF = frameYZ(K, sub(A, K), kf);
    const shin = U([
      RoundCone(K, A, 0.046, 0.029),
      EF(SF, [0, 0.125, -0.022], [0.047, 0.105, 0.042]),
      Sphere(A, 0.03),
    ], 0.03);
    const fwd = norm(sp.footFwd);
    const upv = orth(sp.footUp || [0, 1, 0], fwd);
    const FtF = frameYZ(A, upv, fwd);
    const foot = U([
      Sphere(madd([A, 1], [upv, -0.043], [fwd, -0.028]), 0.032),
      BF(FtF, [0, -0.046, 0.062], [0.036, 0.022, 0.075], 0.018),
      EF(FtF, [0, -0.055, 0.135], [0.043, 0.02, 0.036]),
      EF(FtF, [0, -0.06, 0.175], [0.037, 0.015, 0.03]),
      EF(FtF, [0, -0.018, 0.035], [0.032, 0.033, 0.06]),
    ], 0.025);
    legs[side] = { Hj, K, A, thigh, shin, foot, kf, fwd, upv };
  }

  const groups = (x, y, z, g) => {
    g.pelvis = pelvis.d(x, y, z);
    g.chest = chest.d(x, y, z);
    g.torso = smin(g.pelvis, g.chest, 0.05);
    g.neck = neck.d(x, y, z);
    g.head = headSkin.d(x, y, z);
    g.eyes = eyesB.d(x, y, z);
    g.hair = hairD.d(x, y, z);
    for (const s of ["L", "R"]) {
      const a = arms[s];
      g["up" + s] = a.upper.d(x, y, z);
      g["fo" + s] = a.fore.d(x, y, z);
      g["ha" + s] = a.hand.d(x, y, z);
      const l = legs[s];
      g["th" + s] = l.thigh.d(x, y, z);
      g["sh" + s] = l.shin.d(x, y, z);
      g["ft" + s] = l.foot.d(x, y, z);
    }
    g.armL = smin(g.upL, g.foL, 0.03);
    g.armR = smin(g.upR, g.foR, 0.03);
    g.legL = smin(smin(g.thL, g.shL, 0.02), g.ftL, 0.02);
    g.legR = smin(smin(g.thR, g.shR, 0.02), g.ftR, 0.02);
    let b = smin(g.torso, g.neck, 0.04);
    b = smin(b, g.head, 0.03);
    b = smin(b, g.armL, 0.035);
    b = smin(b, g.armR, 0.035);
    b = smin(b, g.haL, 0.012);
    b = smin(b, g.haR, 0.012);
    b = smin(b, g.legL, 0.05);
    b = smin(b, g.legR, 0.05);
    g.body = b;
  };

  // face sub-materials, from head-local coords
  const faceMat = (x, y, z) => {
    const dx = x - ho[0], dy = y - ho[1], dz = z - ho[2];
    const qx = dx * hx[0] + dy * hx[1] + dz * hx[2];
    const qy = dx * hy[0] + dy * hy[1] + dz * hy[2];
    const qz = dx * hz[0] + dy * hz[1] + dz * hz[2];
    if (qz > 0.083 && qy > -0.042 && qy < -0.019 && Math.abs(qx) < 0.024 - Math.max(0, -0.03 - qy) * 0.6) return MAT.LIPS;
    if (qz > 0.068 && qy > 0.041 && qy < 0.054 + 0.004 * (1 - Math.abs(Math.abs(qx) - 0.03) / 0.02) && Math.abs(qx) > 0.011 && Math.abs(qx) < 0.053) return MAT.BROW;
    return MAT.SKIN;
  };
  const eyeMat = (x, y, z) => {
    for (const c of [eyeCL, eyeCR]) {
      const v = sub([x, y, z], c);
      if (len(v) < 0.016) return dot(norm(v), hz) > 0.88 ? MAT.IRIS : MAT.EYE;
    }
    return MAT.EYE;
  };

  return { P, C, H, arms, legs, groups, torsoD, faceMat, eyeMat, headC };
}

function buildHand(W, fdir, pn, side, curl, spread, thumb) {
  const ey = norm(fdir);
  const ez = orth(pn, ey);
  const ex = cross(ey, ez);
  const ts = side === "R" ? 1 : -1;
  const HF = { o: W, R: basis(ex, ey, ez) };
  const palm = U([
    BF(HF, [ts * 0.002, 0.05, -0.004], [0.039, 0.046, 0.0115], 0.0095),
    EF(HF, [ts * 0.022, 0.032, 0.005], [0.02, 0.03, 0.014]),
    EF(HF, [-ts * 0.025, 0.036, 0.003], [0.014, 0.035, 0.012]),
  ], 0.012);
  const fingerDefs = [
    [0.028, 0.074, 1.0, 0.0],
    [0.0095, 0.081, 1.0, 0.004],
    [-0.0095, 0.077, 0.96, 0.0],
    [-0.027, 0.061, 0.86, -0.008],
  ];
  const fingers = [];
  fingerDefs.forEach(([off, L, rs, dy], i) => {
    let p = at(HF, [ts * off, 0.09 + dy, -0.004]);
    let d = norm(add(ey, scl(ex, ts * (1.5 - i) * spread)));
    let n = ez;
    const segL = [0.45, 0.3, 0.25].map((f) => f * L);
    const rads = [0.0095, 0.0086, 0.0077, 0.0068].map((r) => r * rs);
    const segs = [];
    for (let j = 0; j < 3; j++) {
      const th = (curl[j] ?? curl[curl.length - 1]) * DEG;
      const d2 = add(scl(d, Math.cos(th)), scl(n, Math.sin(th)));
      n = sub(scl(n, Math.cos(th)), scl(d, Math.sin(th)));
      d = d2;
      const p2 = add(p, scl(d, segL[j]));
      segs.push(RoundCone(p, p2, rads[j], rads[j + 1]));
      p = p2;
    }
    fingers.push(U(segs, 0.003));
  });
  // thumb
  const tAbd = thumb.abd ?? 0.65;
  const tCurl = thumb.curl ?? 18;
  let tp = at(HF, [ts * 0.028, 0.018, 0.008]);
  let td = thumb.target ? norm(sub(thumb.target, tp)) : norm(madd([ex, ts * tAbd], [ey, 0.75], [ez, 0.4]));
  let tn = orth(add(scl(ex, -ts), scl(ez, 0.6)), td);
  const tsegs = [];
  const tL = thumb.target ? (() => { const L = len(sub(thumb.target, tp)); return [L * 0.42, L * 0.32, L * 0.26]; })() : [0.042, 0.032, 0.027], tR = [0.0145, 0.0112, 0.0098, 0.0082];
  for (let j = 0; j < 3; j++) {
    const th = (j === 0 || thumb.target ? 0 : tCurl) * DEG;
    const d2 = add(scl(td, Math.cos(th)), scl(tn, Math.sin(th)));
    tn = sub(scl(tn, Math.cos(th)), scl(td, Math.sin(th)));
    td = d2;
    const p2 = add(tp, scl(td, tL[j]));
    tsegs.push(RoundCone(tp, p2, tR[j], tR[j + 1]));
    tp = p2;
  }
  const thumbU = U(tsegs, 0.004);
  const fingersMin = Min(fingers);
  const prim = Bounded({
    d(x, y, z) {
      let d = smin(palm.d(x, y, z), fingersMin.d(x, y, z), 0.009);
      return smin(d, thumbU.d(x, y, z), 0.012);
    },
  }, at(HF, [0, 0.08, 0]), 0.15);
  return { prim, frame: HF };
}

// ---------------------------------------------------------------- scenes
// Each scene provides: d(x,y,z), mat(x,y,z) -> material id, bbox, quotas.
function makeScene(evalMats, extra) {
  const dist = new Float64Array(NM);
  const K = 0.003;
  const d = (x, y, z) => {
    evalMats(x, y, z, dist);
    let r = Infinity;
    for (let i = 0; i < NM; i++) { const v = dist[i]; if (v < 1e3) r = r === Infinity ? v : smin(r, v, K); }
    return r;
  };
  const mat = (x, y, z) => {
    evalMats(x, y, z, dist);
    let best = 0, bv = Infinity;
    for (let i = 0; i < NM; i++) if (dist[i] < bv) { bv = dist[i]; best = i; }
    return best;
  };
  return { d, mat, dist, ...extra };
}

// ------------------------------------------------ doctor
function buildDoctor() {
  const person = buildPerson({
    pelvisPos: [-0.018, 0.958, 0],
    pelvisRot: euler(0, 4, -3.5),
    spineRot: euler(-2, -3, 5),
    headRot: euler(-3, 6, -3),
    hair: "short",
    shoulderOffset: [0, 0, 0],
    arms: ({ SL, SR }) => {
      // clipboard held at the waist on the doctor's left
      const board = clipboardFrame();
      const outer = board.w; // +x-ish edge
      const edge = add(board.c, scl(outer, 0.115));
      const wrist = madd([edge, 1], [outer, 0.03], [board.n, -0.017], [board.u, -0.02]);
      void SL; void SR;
      return {
        L: {
          wrist,
          pole: [0.35, -0.6, -1],
          fingerDir: madd([outer, -1]),
          palmN: board.n,
          curl: [3, 4, 4],
          spread: 0.03,
          thumb: { target: madd([edge, 1], [outer, -0.035], [board.n, 0.014], [board.u, -0.01]) },
        },
        R: {
          wrist: [-0.255, 0.885, 0.035],
          pole: [-0.25, 0, -1],
          fingerDir: [0.05, -1, 0.18],
          palmN: [1, 0, 0.12],
          curl: [22, 28, 18],
          spread: 0.05,
          thumb: { abd: 0.4, curl: 20 },
        },
      };
    },
    legs: () => ({
      R: { ankle: [-0.085, 0.087, -0.01], pole: [0, 0, 1], footFwd: [-0.17, 0, 1] },
      L: { ankle: [0.135, 0.092, 0.065], pole: [0.25, 0, 1], footFwd: [0.32, 0, 1] },
    }),
  });
  const { P, C, arms, legs } = person;
  const g = {};
  const pO = P.o, pY = col(P.R, 1), pX = col(P.R, 0), pZ = col(P.R, 2);
  const cO = C.o, cX = col(C.R, 0), cY = col(C.R, 1), cZ = col(C.R, 2);

  // coat collar: band behind the neck
  const collarPts = [];
  for (let i = 0; i <= 16; i++) {
    const a = (-0.62 + (1.24 * i) / 16) * Math.PI;
    collarPts.push(at(C, [0.074 * Math.sin(a), 0.372 + 0.02 * Math.cos(a) * 0.5 + 0.012, -0.022 - 0.07 * Math.cos(a)]));
  }
  const collar = Tube(collarPts, (t) => 0.013 + 0.004 * Math.sin(t * Math.PI), 0.01);

  // trouser legs
  const tube = (s) => {
    const l = legs[s];
    return U([RoundCone(l.Hj, l.K, 0.092, 0.064), RoundCone(l.K, add(l.A, [0, 0.0, 0]), 0.064, 0.058)], 0.03);
  };
  const tubeL = tube("L"), tubeR = tube("R");
  const pen = Capsule(at(C, [0.085, 0.24, 0.135]), at(C, [0.087, 0.30, 0.13]), 0.0055);
  const cutWrist = (s, x, y, z, back) => {
    const a = arms[s];
    const q = sub([x, y, z], sub(a.W, scl(a.fo, back)));
    return dot(q, a.fo);
  };

  function base(x, y, z, out) {
    person.groups(x, y, z, g);
    out.fill(1e9);
    const ly = (x - pO[0]) * pY[0] + (y - pO[1]) * pY[1] + (z - pO[2]) * pY[2];
    const lx = (x - pO[0]) * pX[0] + (y - pO[1]) * pX[1] + (z - pO[2]) * pX[2];
    const lz = (x - pO[0]) * pZ[0] + (y - pO[1]) * pZ[1] + (z - pO[2]) * pZ[2];
    const cy = (x - cO[0]) * cY[0] + (y - cO[1]) * cY[1] + (z - cO[2]) * cY[2];
    const cx = (x - cO[0]) * cX[0] + (y - cO[1]) * cX[1] + (z - cO[2]) * cX[2];
    const cz = (x - cO[0]) * cZ[0] + (y - cO[1]) * cZ[1] + (z - cO[2]) * cZ[2];
    const n1 = vnoise(x * 34, y * 34, z * 34);

    // skin: exposed head, neck, hands (rest is covered)
    let skin = smin(g.head, g.neck, 0.03);
    skin = smin(skin, smin(g.torso, g.neck, 0.04), 0.0);
    skin = smin(skin, smin(g.foL, g.haL, 0.012), 0.012);
    skin = smin(skin, smin(g.foR, g.haR, 0.012), 0.012);
    out[MAT.SKIN] = skin;
    out[MAT.HAND] = Math.min(g.haL, g.haR) - 0.0004;
    out[MAT.EYE] = g.eyes;
    out[MAT.HAIR] = g.hair;

    // shirt (scrubs top) with V-neck
    let shirt = g.torso - 0.008 + 0.0018 * n1;
    shirt = smin(shirt, smin(g.upL, g.upR, 0) - 0.01, 0.02);
    const vneck = Math.max(Math.abs(cx) - (cy - 0.255) * 0.62, -cz);
    shirt = smax(shirt, -vneck, 0.006);
    shirt = Math.max(shirt, 0.06 - ly);
    out[MAT.SHIRT] = shirt;

    // trousers
    let tr = smin(smin(g.pelvis - 0.013, tubeL.d(x, y, z), 0.04), tubeR.d(x, y, z), 0.04);
    tr += 0.003 * fbm(x * 22, y * 9, z * 22);
    tr = Math.max(tr, ly - 0.1);
    tr = Math.max(tr, Math.min(legs.L.A[1], legs.R.A[1]) - 0.012 - y);
    out[MAT.TROUSERS] = tr;

    // shoes
    let shoe = Math.min(g.ftL, g.ftR) - 0.012;
    shoe = Math.max(shoe, -y);
    out[MAT.SHOES] = shoe;

    // ---- lab coat
    let coatT = g.torso - 0.026 + 0.0025 * n1;
    // sleeves
    const slLu = g.armL - 0.021 + 0.004 * vnoise(x * 28, y * 28, z * 28), slLc = cutWrist("L", x, y, z, 0.03);
    const slRu = g.armR - 0.021 + 0.004 * vnoise(x * 28 + 5, y * 28, z * 28), slRc = cutWrist("R", x, y, z, 0.03);
    const slL = Math.max(slLu, slLc), slR = Math.max(slRu, slRc);
    const cuffCap = (slLc > slLu && slL < slR) || (slRc > slRu && slR <= slL);
    // skirt: elliptical flared tube in pelvis space
    const t = clamp((0.06 - ly) / 0.53, 0, 1);
    const ang = Math.atan2(lz, lx);
    const a = 0.176 + 0.07 * t, b = 0.142 + 0.04 * t;
    const zc = -0.012;
    const ex_ = lx / a, ez_ = (lz - zc) / b;
    const k0 = Math.sqrt(ex_ * ex_ + ez_ * ez_);
    const k1 = Math.sqrt((lx / (a * a)) ** 2 + ((lz - zc) / (b * b)) ** 2) || 1;
    let skirtSolid = (k0 * (k0 - 1)) / k1;
    skirtSolid += t * t * 0.007 * Math.sin(ang * 9 + 1.3 + 2 * vnoise(lx * 6, ly * 3, lz * 6));
    let skirt = Math.abs(skirtSolid + 0.006) - 0.006;
    skirt = Math.max(skirt, -(ly + 0.47));
    skirt = Math.max(skirt, ly - 0.12);
    let coat = smin(coatT, skirt, 0.03);
    // front opening (cut through the torso coat and the skirt)
    const w = piecewise(y, [[0.4, 0.13], [0.95, 0.088], [1.17, 0.062], [1.32, 0.068], [1.45, 0.075]]);
    const gx = Math.abs(x - pO[0] * 0.6) - w;
    const gap = Math.max(gx, -z + 0.0);
    coat = smax(coat, -gap, 0.004);
    // lapels: raised band along the opening on the chest
    const lap = smoothstep(1.16, 1.22, y) * (1 - smoothstep(1.43, 1.47, y));
    const edgeDist = Math.abs(x) - w;
    if (lap > 0 && z > 0 && edgeDist > -0.01 && edgeDist < 0.07) {
      const lw = 0.025 + 0.025 * smoothstep(1.2, 1.42, y);
      coat -= 0.006 * lap * (1 - smoothstep(lw - 0.004, lw + 0.004, edgeDist));
    }
    // hip pockets + chest pocket (slightly raised patches)
    const pk = (cx0, cy0, hw, hh) => {
      const ddx = Math.abs(x - cx0) - hw, ddy = Math.abs(y - cy0) - hh;
      return Math.max(ddx, ddy);
    };
    let pocket = 1e9;
    if (z > 0.04) {
      const pL = pk(0.15, 0.78, 0.06, 0.07), pR = pk(-0.15, 0.78, 0.06, 0.07), pC = pk(0.085, 1.24, 0.045, 0.05);
      const pm = Math.min(pL, pR, pC);
      if (pm < 0) pocket = coat - 0.004 * smoothstep(0, 0.004, -pm);
    }
    coat = Math.min(coat, smin(slL, slR, 0));
    coat = smin(coat, collar.d(x, y, z), 0.008);
    const inner = skirt < coatT && skirtSolid < -0.006;
    const onCuff = cuffCap && Math.abs(Math.min(slL, slR) - coat) < 0.004;
    out[inner ? MAT.COAT_IN : onCuff ? MAT.COAT_CAP : MAT.COAT] = coat;
    if (pocket < 1e8) out[MAT.POCKET] = pocket - 0.0005;
    out[MAT.PEN] = pen.d(x, y, z);
  }

  // clipboard
  const bf = clipboardFrame();
  const BRot = basis(bf.w, bf.u, bf.n);
  const boardBox = RoundBox(bf.c, [0.115, 0.16, 0.006], mT(BRot), 0.004);
  const clipBox = RoundBox(add(bf.c, madd([bf.u, 0.145], [bf.n, 0.008])), [0.04, 0.018, 0.007], mT(BRot), 0.004);

  function withProps(x, y, z, out) {
    base(x, y, z, out);
    const bd = boardBox.d(x, y, z);
    // paper sheet on the front face
    const q = sub([x, y, z], bf.c);
    const qw = dot(q, bf.w), qu = dot(q, bf.u), qn = dot(q, bf.n);
    const onPaper = qn > 0.003 && Math.abs(qw) < 0.103 && qu < 0.13 && qu > -0.15;
    out[onPaper ? MAT.PAPER : MAT.BOARD] = bd;
    out[MAT.CLIP] = clipBox.d(x, y, z);
  }

  // stethoscope, draped on the coat
  const scene0 = makeScene(withProps);
  const tubeRad = 0.0068;
  const ctrlNeck = [];
  for (let i = 0; i <= 10; i++) {
    const a = (-0.58 + (1.16 * i) / 10) * Math.PI;
    ctrlNeck.push(at(C, [0.09 * Math.sin(a), 0.395, -0.02 - 0.085 * Math.cos(a)]));
  }
  const legLpts = [at(C, [0.1, 0.36, 0.06]), at(C, [0.108, 0.3, 0.11]), at(C, [0.1, 0.24, 0.13]), at(C, [0.088, 0.19, 0.14])];
  const legRpts = [at(C, [-0.1, 0.36, 0.06]), at(C, [-0.108, 0.3, 0.11]), at(C, [-0.1, 0.22, 0.13]), at(C, [-0.094, 0.15, 0.14]), at(C, [-0.09, 0.08, 0.14]), at(C, [-0.086, 0.03, 0.14])];
  const ctrl = [...legLpts.slice().reverse(), ...ctrlNeck.slice().reverse(), ...legRpts];
  let path = catmull(ctrl, 6).map((p) => drape(scene0.d, p, tubeRad + 0.0015));
  // light smoothing after draping, then re-drape
  for (let it = 0; it < 3; it++) {
    path = path.map((p, i) => (i === 0 || i === path.length - 1 ? p : lerp3(p, scl(add(path[i - 1], path[i + 1]), 0.5), 0.5)));
    path = path.map((p) => drape(scene0.d, p, tubeRad + 0.0015, 4));
  }
  const tubing = Tube(path, tubeRad);
  const endR = path[path.length - 1];
  const nR = norm(gradient(scene0.d, ...endR));
  const chestPiece = Min([
    Disc(add(endR, scl(nR, 0.004)), nR, 0.021, 0.0065, 0.003),
    Disc(add(endR, scl(nR, 0.013)), nR, 0.013, 0.004, 0.002),
  ]);
  const endL = path[0];
  const nL = norm(gradient(scene0.d, ...endL));
  const downL = orth([0, -1, 0], nL);
  const sideL = cross(nL, downL);
  const binL = [];
  const binR = [];
  for (let i = 0; i <= 6; i++) {
    const t = i / 6;
    const spreadW = 0.03 * Math.sin(t * Math.PI * 0.8);
    binL.push(drape(scene0.d, madd([endL, 1], [downL, 0.11 * t], [sideL, spreadW]), 0.0045));
    binR.push(drape(scene0.d, madd([endL, 1], [downL, 0.11 * t], [sideL, -spreadW]), 0.0045));
  }
  const metal = Min([
    chestPiece,
    Tube(binL, 0.0032),
    Tube(binR, 0.0032),
    Sphere(add(binL[6], scl(nL, 0.004)), 0.0075),
    Sphere(add(binR[6], scl(nL, 0.004)), 0.0075),
    Sphere(endL, 0.009),
  ]);

  const scene = makeScene((x, y, z, out) => {
    withProps(x, y, z, out);
    out[MAT.TUBE] = tubing.d(x, y, z);
    out[MAT.METAL] = metal.d(x, y, z);
  });
  const matFix = (m, x, y, z) => (m === MAT.SKIN ? person.faceMat(x, y, z) : m === MAT.EYE ? person.eyeMat(x, y, z) : m);
  return {
    name: "doctor",
    scene,
    matFix,
    box: { min: [-0.55, -0.02, -0.4], max: [0.55, 1.86, 0.45] },
    quotas: [N],
    emphasis: (p, m) => (MATS[m].emphasis ? 1 : 0),
    order: (p, stats) => clamp((p[1] - stats.min[1]) / (stats.max[1] - stats.min[1]), 0, 1),
  };
}

function clipboardFrame() {
  const c = [0.105, 1.0, 0.19];
  const n = norm([0.42, 0.32, 0.85]);
  const u = orth([-0.1, 1, -0.1], n);
  const w = cross(u, n); // points toward +x (doctor's left / outer side)
  return { c, n, u, w: w[0] > 0 ? w : scl(w, -1) };
}

// ------------------------------------------------ patient
function buildPatient() {
  const person = buildPerson({
    pelvisPos: [0, 0.95, 0],
    pelvisRot: euler(0, 0, 0),
    spineRot: euler(24, 0, 0),
    headRot: euler(14, 0, -6),
    hair: "messy",
    shoulderOffset: [0, -0.008, 0.035],
    arms: ({ P, hitTorso }) => {
      const mk = (side) => {
        const sgn = side === "L" ? 1 : -1;
        // palm centre on the belly
        const aim = side === "L" ? at(P, [0.035, 0.165, 0.3]) : at(P, [-0.035, 0.085, 0.3]);
        const hit = hitTorso(aim, dirOf(P, [0, 0, -1]));
        const n = hit.n;
        const fingerDir = orth(dirOf(P, [-sgn, side === "L" ? -0.35 : 0.1, 0]), n);
        const palmN = scl(n, -1);
        const palmC = add(hit.p, scl(n, 0.012 + 0.016));
        const wrist = sub(palmC, scl(fingerDir, 0.05));
        return {
          wrist,
          pole: dirOf(P, [sgn * -0.25, -0.8, 0.5]),
          fingerDir,
          palmN,
          curl: [8, 10, 6],
          spread: 0.13,
          thumb: { abd: 0.75, curl: 8 },
        };
      };
      return { L: mk("L"), R: mk("R") };
    },
    legs: ({ P }) => {
      const leg = (hipFlex, kneeFlex, xKnee, xAnkle) => {
        const hip = at(P, [0, -0.005, 0]);
        const tdir = [0, -Math.cos(hipFlex * DEG), Math.sin(hipFlex * DEG)];
        const knee = add(add(hip, scl(tdir, 0.435)), [xKnee, 0, 0]);
        const sa = (hipFlex - kneeFlex) * DEG;
        const ankle = add(add(knee, scl([0, -Math.cos(sa), Math.sin(sa)], 0.425)), [xAnkle - xKnee, 0, 0]);
        const fp = (kneeFlex - hipFlex + 25) * DEG;
        return {
          ankle,
          pole: [0, Math.sin(hipFlex * DEG) * 0.2, 1],
          footFwd: mv(rx(fp), [0, 0, 1]),
          footUp: mv(rx(fp), [0, 1, 0]),
        };
      };
      return { L: leg(86, 118, 0.035, 0.025), R: leg(74, 108, -0.085, -0.09) };
    },
  });
  const { P, C, arms, legs } = person;
  const g = {};
  const pO = P.o, pY = col(P.R, 1);

  // global placement: lying on the right side, head toward -X, facing +Z
  const rootR = basis([0, 1, 0], [-1, 0, 0], [0, 0, 1]);
  const roll = rx(-8 * DEG); // tip the front slightly up toward a camera above
  const RW = mm(roll, rootR);
  const RWt = mT(RW);
  const T = [1.0, 0, 0];
  const toLocal = (x, y, z) => mv(RWt, [x - T[0], y - T[1], z - T[2]]);
  const toWorld = (p) => add(mv(RW, p), T);

  const cutPlane = (x, y, z, o, n) => (x - o[0]) * n[0] + (y - o[1]) * n[1] + (z - o[2]) * n[2];
  const sleeveCut = {
    L: { o: lerp3(arms.L.S, arms.L.E, 0.55), n: arms.L.up },
    R: { o: lerp3(arms.R.S, arms.R.E, 0.55), n: arms.R.up },
  };
  const thighCut = {};
  const sockCut = {};
  for (const s of ["L", "R"]) {
    const l = legs[s];
    const dir = norm(sub(l.K, l.Hj));
    thighCut[s] = { o: lerp3(l.Hj, l.K, 0.9), n: dir };
    const sd = norm(sub(l.A, l.K));
    sockCut[s] = { o: sub(l.A, scl(sd, 0.07)), n: scl(sd, -1) };
  }

  function personLocal(x, y, z, out) {
    out.fill(1e9);
    person.groups(x, y, z, g);
    const n1 = fbm(x * 18, y * 18, z * 18);
    let skin = smin(g.head, g.neck, 0.03);
    skin = smin(skin, smin(g.torso, g.neck, 0.04), 0);
    skin = smin(skin, g.armL, 0);
    skin = smin(skin, g.armR, 0);
    skin = smin(skin, g.haL, 0.012);
    skin = smin(skin, g.haR, 0.012);
    skin = Math.min(skin, smin(g.foL, g.haL, 0.012), smin(g.foR, g.haR, 0.012));
    skin = Math.min(skin, g.legL, g.legR);
    out[MAT.SKIN] = skin;
    out[MAT.HAND] = Math.min(g.haL, g.haR) - 0.0004;
    out[MAT.EYE] = g.eyes;
    out[MAT.HAIR] = g.hair;

    // hospital gown
    let gown = g.torso - 0.017 + 0.006 * n1 + 0.0025 * Math.sin((x * 3 + z) * 60 + n1 * 4);
    const caps = [];
    const cut = (u, c) => { const v = Math.max(u, c); if (c > u) caps.push(v); return v; };
    const sl = (s) => cut(g["up" + s] - 0.022 + 0.004 * n1, cutPlane(x, y, z, sleeveCut[s].o, sleeveCut[s].n));
    gown = smin(gown, sl("L"), 0.03);
    gown = smin(gown, sl("R"), 0.03);
    const th = (s) => cut(g["th" + s] - 0.022 + 0.005 * n1, cutPlane(x, y, z, thighCut[s].o, thighCut[s].n));
    let lower = smin(g.pelvis - 0.02 + 0.005 * n1, th("L"), 0.07);
    lower = smin(lower, th("R"), 0.07);
    gown = smin(gown, lower, 0.05);
    const onCap = caps.some((v) => Math.abs(v - gown) < 0.004);
    // neckline
    const ly = (x - pO[0]) * pY[0] + (y - pO[1]) * pY[1] + (z - pO[2]) * pY[2];
    void ly;
    out[onCap ? MAT.GOWN_CAP : MAT.GOWN] = gown;

    // socks
    const sk = (s) => Math.max(smin(g["ft" + s], g["sh" + s], 0.02) - 0.004, cutPlane(x, y, z, sockCut[s].o, sockCut[s].n));
    out[MAT.SOCK] = Math.min(sk("L"), sk("R"));
  }

  // find person extents in world to fit the bed and pillow
  const tmp = new Float64Array(NM);
  const personD = (x, y, z) => {
    const q = toLocal(x, y, z);
    personLocal(q[0], q[1], q[2], tmp);
    let r = 1e9;
    for (let i = 0; i < NM; i++) r = Math.min(r, tmp[i]);
    return r;
  };
  const ext = { min: [1e9, 1e9, 1e9], max: [-1e9, -1e9, -1e9] };
  const hh = 0.02;
  for (let x = -1.2; x <= 1.2; x += hh)
    for (let y = -0.6; y <= 0.6; y += hh)
      for (let z = -0.6; z <= 0.8; z += hh) {
        if (personD(x, y, z) < 0) {
          ext.min = [Math.min(ext.min[0], x), Math.min(ext.min[1], y), Math.min(ext.min[2], z)];
          ext.max = [Math.max(ext.max[0], x), Math.max(ext.max[1], y), Math.max(ext.max[2], z)];
        }
      }
  console.log("  patient extents", ext.min.map((v) => v.toFixed(2)), ext.max.map((v) => v.toFixed(2)));

  const headW = toWorld(person.headC);
  // lowest body point that is not the head (shoulder / hip) sets the mattress top
  let lowBody = 1e9;
  for (let x = ext.min[0]; x <= ext.max[0]; x += 0.01) {
    if (Math.abs(x - headW[0]) < 0.16) continue;
    for (let z = ext.min[2]; z <= ext.max[2]; z += 0.01) {
      for (let y = ext.min[1] - 0.02; y < ext.min[1] + 0.25; y += 0.004) {
        if (personD(x, y, z) < 0) { lowBody = Math.min(lowBody, y); break; }
      }
    }
  }
  const mTop = lowBody + 0.022; // body sinks ~2 cm into the padding
  const bedLen = 2.0, bedW = 0.74, mThick = 0.13;
  const bedCx = (ext.min[0] + ext.max[0]) / 2 + 0.03;
  const bedCz = ext.min[2] - 0.1 + bedW / 2;
  const mattress = RoundBox([bedCx, mTop - mThick / 2, bedCz], [bedLen / 2, mThick / 2, bedW / 2], I3, 0.045);
  const baseY = mTop - mThick - 0.03;
  const frameTop = RoundBox([bedCx, baseY, bedCz], [bedLen / 2 - 0.03, 0.03, bedW / 2 - 0.03], I3, 0.012);
  const legH = 0.6;
  const floorY = baseY - 0.03 - legH;
  const legPts = [];
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) legPts.push([bedCx + sx * (bedLen / 2 - 0.1), bedCz + sz * (bedW / 2 - 0.08)]);
  const bedLegs = Min([
    ...legPts.map(([lx, lz]) => Capsule([lx, baseY, lz], [lx, floorY + 0.05, lz], 0.022)),
    ...legPts.map(([lx, lz]) => Sphere([lx, floorY + 0.03, lz], 0.03)),
    ...[-1, 1].map((sz) => Capsule([bedCx - (bedLen / 2 - 0.1), floorY + 0.16, bedCz + sz * (bedW / 2 - 0.08)], [bedCx + (bedLen / 2 - 0.1), floorY + 0.16, bedCz + sz * (bedW / 2 - 0.08)], 0.016)),
    ...[-1, 1].map((sx) => Capsule([bedCx + sx * (bedLen / 2 - 0.1), floorY + 0.16, bedCz - (bedW / 2 - 0.08)], [bedCx + sx * (bedLen / 2 - 0.1), floorY + 0.16, bedCz + (bedW / 2 - 0.08)], 0.016)),
  ]);
  // pillow under the head
  let headLow = 1e9;
  for (let x = headW[0] - 0.12; x <= headW[0] + 0.12; x += 0.008)
    for (let z = headW[2] - 0.14; z <= headW[2] + 0.14; z += 0.008)
      for (let y = headW[1] - 0.2; y < headW[1]; y += 0.003)
        if (personD(x, y, z) < 0) { headLow = Math.min(headLow, y); break; }
  const pillowTop = headLow + 0.018;
  const pH = (pillowTop - mTop) + 0.02;
  const pillowC = [Math.min(headW[0] + 0.02, bedCx - bedLen / 2 + 0.26), mTop + pH / 2 - 0.02, headW[2] - 0.02];
  const pillowBox = RoundBox(pillowC, [0.22, pH / 2, 0.32], I3, Math.min(0.06, pH / 2 - 0.002));
  const pillow = {
    d(x, y, z) {
      const dz = (z - pillowC[2]) / 0.32, dx = (x - pillowC[0]) / 0.22;
      const bulge = 0.022 * Math.max(0, 1 - dx * dx) * Math.max(0, 1 - dz * dz);
      return pillowBox.d(x, y, z) - bulge + 0.002 * vnoise(x * 30, y * 30, z * 30);
    },
  };
  console.log(`  mattress top ${mTop.toFixed(3)}, pillow top ${pillowTop.toFixed(3)}, floor ${floorY.toFixed(3)}`);

  const bellyLocal = add(arms.R.handFrame.o, scl(col(arms.R.handFrame.R, 1), 0.06));
  const bellyL2 = add(arms.L.handFrame.o, scl(col(arms.L.handFrame.R, 1), 0.06));
  const hot = toWorld(lerp3(bellyLocal, bellyL2, 0.5));
  // push the hotspot onto the abdomen surface under the hands
  const hotLocal = lerp3(bellyLocal, bellyL2, 0.5);
  const hp = person.torsoD(...hotLocal) > 0 ? toWorld(drape(person.torsoD, hotLocal, 0.0)) : hot;

  const scene = makeScene((x, y, z, out) => {
    const q = toLocal(x, y, z);
    personLocal(q[0], q[1], q[2], out);
    out[MAT.MATTRESS] = mattress.d(x, y, z) + 0.0015 * vnoise(x * 25, y * 25, z * 25);
    out[MAT.FRAME] = Math.min(frameTop.d(x, y, z), bedLegs.d(x, y, z));
    out[MAT.PILLOW] = pillow.d(x, y, z);
  });
  const matFix = (m, x, y, z) => {
    const q = toLocal(x, y, z);
    return m === MAT.SKIN ? person.faceMat(...q) : m === MAT.EYE ? person.eyeMat(...q) : m;
  };
  const personTop = ext.max[1];
  return {
    name: "patient",
    scene,
    matFix,
    box: {
      min: [bedCx - bedLen / 2 - 0.05, floorY - 0.02, bedCz - bedW / 2 - 0.05],
      max: [bedCx + bedLen / 2 + 0.05, ext.max[1] + 0.05, Math.max(ext.max[2], bedCz + bedW / 2) + 0.05],
    },
    quotas: [N - Math.round(N * 0.22), Math.round(N * 0.22)],
    emphasis: (p) => 1 - smoothstep(0.03, 0.12, len(sub(p, hp))),
    order: (p) => clamp((p[1] - floorY) / (personTop - floorY), 0, 1),
  };
}

// ------------------------------------------------ section shapes (units: ~2 tall, then normalised)
const simpleFig = (name, scene, box, extra = {}) => ({
  name,
  scene,
  matFix: (m) => m,
  box,
  quotas: [N],
  emphasis: (p, m) => (MATS[m].emphasis ? 1 : 0),
  order: (p, stats) => clamp((p[1] - stats.min[1]) / (stats.max[1] - stats.min[1]), 0, 1),
  ...extra,
});

function buildHeart() {
  // ventricles are modelled in a frame tilted so the apex points to the
  // patient's left (+X) and slightly forward
  const Hf = Fr([0, 0, 0], mm(rz(28 * DEG), rx(-8 * DEG)));
  const vent = U([
    RoundCone(at(Hf, [0.08, 0.15, -0.06]), at(Hf, [0.1, -0.82, 0.02]), 0.55, 0.09),
    EF(Hf, [0.13, -0.12, -0.05], [0.5, 0.6, 0.48]),
    EF(Hf, [-0.2, -0.12, 0.2], [0.42, 0.56, 0.32]),
    EF(Hf, [0, 0.27, 0], [0.56, 0.24, 0.46]),
  ], 0.16);
  const atria = U([
    EF(Hf, [-0.56, 0.42, 0.02], [0.3, 0.32, 0.3]),
    EF(Hf, [0.18, 0.5, -0.32], [0.36, 0.24, 0.27]),
    EF(Hf, [-0.33, 0.62, 0.3], [0.19, 0.1, 0.13], rz(-20 * DEG)),
    EF(Hf, [0.5, 0.5, 0.18], [0.17, 0.075, 0.12], rz(25 * DEG)),
  ], 0.1);
  const path = (pts, n = 6) => catmull(pts, n);
  const aortaPts = path([at(Hf, [0.0, 0.3, 0.05]), [-0.12, 0.85, 0.06], [-0.04, 1.13, -0.01], [0.18, 1.22, -0.12], [0.4, 1.1, -0.26], [0.47, 0.78, -0.36], [0.44, 0.15, -0.44]]);
  const aorta = Tube(aortaPts, (t) => 0.155 - 0.03 * t, 0.02);
  const branches = Min([
    RoundCone([-0.06, 1.18, 0.0], [-0.14, 1.66, 0.03], 0.075, 0.058),
    RoundCone([0.16, 1.26, -0.1], [0.15, 1.68, -0.1], 0.058, 0.046),
    RoundCone([0.36, 1.18, -0.22], [0.47, 1.62, -0.26], 0.062, 0.05),
  ]);
  const pulmVeins = Min([
    RoundCone([0.08, 0.56, -0.42], [0.48, 0.62, -0.5], 0.07, 0.055),
    RoundCone([0.08, 0.44, -0.42], [0.46, 0.38, -0.5], 0.07, 0.055),
    RoundCone([-0.18, 0.56, -0.42], [-0.5, 0.64, -0.5], 0.07, 0.055),
    RoundCone([-0.18, 0.44, -0.42], [-0.5, 0.4, -0.5], 0.07, 0.055),
  ]);
  const ptPts = path([at(Hf, [-0.1, 0.33, 0.3]), [-0.14, 0.62, 0.33], [0.02, 0.84, 0.24], [0.14, 0.9, 0.12]]);
  const pulmTrunk = Tube(ptPts, 0.13, 0.02);
  const lpa = Tube(path([[0.12, 0.9, 0.12], [0.34, 0.93, 0.02], [0.6, 0.88, -0.1]]), 0.09);
  const rpa = Tube(path([[0.05, 0.86, 0.1], [-0.05, 0.86, -0.18], [-0.25, 0.86, -0.26], [-0.5, 0.88, -0.24]]), 0.085);
  const svc = RoundCone(at(Hf, [-0.62, 0.55, -0.02]), [-0.62, 1.38, -0.05], 0.12, 0.11);
  const ivc = RoundCone(at(Hf, [-0.6, 0.15, -0.12]), [-0.62, -0.5, -0.2], 0.12, 0.11);

  // coronary grooves + arteries draped on the muscle
  const bodyD = (x, y, z) => smin(vent.d(x, y, z), atria.d(x, y, z), 0.06);
  const lad = path([[0.06, 0.32, 0.52], [0.12, 0.02, 0.5], [0.15, -0.3, 0.44], [0.14, -0.6, 0.26], [0.1, -0.84, 0.06]].map((q) => at(Hf, q)), 6);
  const diag = path([[0.12, 0.02, 0.5], [0.36, -0.12, 0.42], [0.52, -0.34, 0.28]].map((q) => at(Hf, q)), 6);
  const rca = path([[-0.16, 0.36, 0.44], [-0.44, 0.24, 0.32], [-0.62, 0.02, 0.1], [-0.6, -0.2, -0.15]].map((q) => at(Hf, q)), 6);
  const cx_ = path([[0.3, 0.36, 0.35], [0.56, 0.24, 0.1], [0.6, 0.12, -0.2]].map((q) => at(Hf, q)), 6);
  const grooveLad = Tube(lad.map((p) => drape(bodyD, p, 0)), 0.045);
  const grooveRca = Tube(rca.map((p) => drape(bodyD, p, 0)), 0.04);
  const muscleD = (x, y, z) => {
    let d = bodyD(x, y, z);
    d = smax(d, -grooveLad.d(x, y, z), 0.05);
    d = smax(d, -grooveRca.d(x, y, z), 0.05);
    return d + 0.006 * fbm(x * 6, y * 6, z * 6);
  };
  const cor = Min([lad, diag, rca, cx_].map((pts) => Tube(pts.map((p) => drape(muscleD, p, 0.018)), (t) => 0.026 - 0.01 * t)));

  const scene = makeScene((x, y, z, out) => {
    out.fill(1e9);
    const m = muscleD(x, y, z);
    const v = vent.d(x, y, z), a = atria.d(x, y, z);
    out[v < a ? MAT.VENT : MAT.ATRIUM] = m;
    out[MAT.AORTA] = Math.min(smin(aorta.d(x, y, z), branches.d(x, y, z), 0.04), pulmVeins.d(x, y, z));
    out[MAT.VEIN] = Math.min(smin(pulmTrunk.d(x, y, z), Math.min(lpa.d(x, y, z), rpa.d(x, y, z)), 0.04), svc.d(x, y, z), ivc.d(x, y, z));
    out[MAT.CORONARY] = cor.d(x, y, z);
  });
  return simpleFig("heart", scene, { min: [-1.1, -1.0, -0.9], max: [1.1, 1.85, 0.9] }, { backWeight: 0.6 });
}

function buildCalendar() {
  const hinge = [0, 0.95, -0.05];
  const fDir = norm([0, -0.97, 0.25]), bDir = norm([0, -0.94, -0.34]);
  const H2 = 0.86;
  const Ff = frameYZ(add(hinge, scl(fDir, H2 + 0.02)), scl(fDir, -1), [0, 0, 1]);
  const Fb = frameYZ(add(hinge, scl(bDir, H2)), scl(bDir, -1), [0, 0, -1]);
  const front = BF(Ff, [0, 0, 0], [0.97, H2, 0.03], 0.025);
  const back = BF(Fb, [0, 0, 0], [0.93, H2 - 0.02, 0.025], 0.02);
  const pages = BF(Ff, [0, -0.06, 0.05], [0.9, 0.76, 0.022], 0.012);
  const pageFrontZ = 0.072;
  const header = BF(Ff, [0, 0.52, pageFrontZ], [0.9, 0.18, 0.016], 0.012);
  const cells = [];
  let today = null;
  for (let j = 0; j < 4; j++)
    for (let i = 0; i < 7; i++) {
      const c = [-0.735 + i * 0.245, 0.2 - j * 0.205, pageFrontZ + 0.004];
      if (i === 4 && j === 2) { today = c; continue; }
      cells.push(BF(Ff, c, [0.092, 0.075, 0.014], 0.01));
    }
  const cellsU = Bounded(Min(cells), Ff.o, 1.3);
  const todayBox = BF(Ff, [today[0], today[1], pageFrontZ + 0.008], [0.11, 0.092, 0.02], 0.016);
  const ck = [[-0.16, 0.02], [-0.05, -0.1], [0.06, 0.03], [0.2, 0.2]].map(([u, v]) => at(Ff, [today[0] + u, today[1] + v, pageFrontZ + 0.07]));
  const check = Tube(catmull(ck, 5).map((p, i, arr) => p), 0.042, 0.03);
  const rings = [];
  for (let r = 0; r < 9; r++) {
    const x = -0.72 + r * 0.18;
    const pts = [];
    for (let k = 0; k <= 14; k++) {
      const a = (-0.85 + (1.7 * k) / 14) * Math.PI;
      pts.push([x, hinge[1] + 0.02 + 0.075 * Math.cos(a), hinge[2] + 0.075 * Math.sin(a)]);
    }
    rings.push(Tube(pts, 0.014));
  }
  const ringsU = Min(rings);
  const scene = makeScene((x, y, z, out) => {
    out.fill(1e9);
    out[MAT.CAL_BACK] = Math.min(front.d(x, y, z), back.d(x, y, z));
    out[MAT.CAL_PAGE] = pages.d(x, y, z);
    out[MAT.CAL_HEAD] = header.d(x, y, z);
    out[MAT.CAL_CELL] = cellsU.d(x, y, z);
    out[MAT.CAL_TODAY] = todayBox.d(x, y, z);
    out[MAT.CHECK] = check.d(x, y, z);
    out[MAT.CAL_RING] = ringsU.d(x, y, z);
  });
  return simpleFig("calendar", scene, { min: [-1.1, -0.85, -0.75], max: [1.1, 1.1, 0.75] }, { backWeight: 0.3 });
}

function buildChat() {
  const slab = RoundBox([0, 0.12, 0], [0.98, 0.64, 0.17], I3, 0.16);
  const puff = Ellipsoid([0, 0.12, 0], [0.92, 0.6, 0.26]);
  const tail = RoundCone([-0.42, -0.3, 0], [-0.8, -0.86, -0.02], 0.2, 0.045);
  const bubble = { d: (x, y, z) => smin(smin(slab.d(x, y, z), puff.d(x, y, z), 0.28), tail.d(x, y, z), 0.2) };
  // place the cross on the front surface
  let zf = 0.6;
  for (let i = 0; i < 100; i++) { const d = bubble.d(0, 0.12, zf); if (d < 1e-4) break; zf -= d; }
  const cz = zf + 0.03;
  const cross = U([
    RoundBox([0, 0.12, cz], [0.36, 0.115, 0.07], I3, 0.045),
    RoundBox([0, 0.12, cz], [0.115, 0.36, 0.07], I3, 0.045),
  ], 0.03);
  const scene = makeScene((x, y, z, out) => {
    out.fill(1e9);
    const b = bubble.d(x, y, z) + 0.002 * vnoise(x * 20, y * 20, z * 20);
    out[z < -0.06 ? MAT.BUBBLE_RIM : MAT.BUBBLE] = b;
    out[MAT.CROSS] = cross.d(x, y, z);
  });
  return simpleFig("chat", scene, { min: [-1.2, -1.0, -0.5], max: [1.2, 0.9, 0.6] }, { backWeight: 0.35 });
}

// ---------------------------------------------------------------- sampling
// Camera directions the hero may plausibly view a shape from: the whole sphere
// except views from below (pitch < -10 deg).
const VIEW_DIRS = (() => {
  const out = [];
  const n = 140;
  for (let i = 0; i < n; i++) {
    const y = 1 - (2 * (i + 0.5)) / n;
    const r = Math.sqrt(1 - y * y);
    const a = i * Math.PI * (3 - Math.sqrt(5));
    if (y >= -0.17) out.push([r * Math.cos(a), y, r * Math.sin(a)]);
  }
  return out;
})();
/** true if a ray from the surface point escapes the scene along some view direction */
function isVisible(scene, box, p, n) {
  const lo = box.min.map((v) => v - 0.02), hi = box.max.map((v) => v + 0.02);
  const dirs = VIEW_DIRS.map((d) => [dot(d, n), d]).filter(([c]) => c > 0.08).sort((a, b) => b[0] - a[0]);
  for (const [, d] of dirs) {
    let t = 0.005, hit = false;
    for (let k = 0; k < 160; k++) {
      const x = p[0] + d[0] * t, y = p[1] + d[1] * t, z = p[2] + d[2] * t;
      if (x < lo[0] || y < lo[1] || z < lo[2] || x > hi[0] || y > hi[1] || z > hi[2]) break;
      const dist = scene.d(x, y, z);
      if (dist < 0.0006) { hit = true; break; }
      t += Math.max(dist * 0.9, 0.0015);
    }
    if (!hit) return true;
  }
  return false;
}

function sampleFigure(fig) {
  const { scene, box, quotas } = fig;
  const t0 = Date.now();
  const h = 0.012;
  const nx = Math.ceil((box.max[0] - box.min[0]) / h);
  const ny = Math.ceil((box.max[1] - box.min[1]) / h);
  const nz = Math.ceil((box.max[2] - box.min[2]) / h);
  const cells = [];
  const thr = 1.4 * h;
  for (let i = 0; i < nx; i++)
    for (let j = 0; j < ny; j++)
      for (let k = 0; k < nz; k++) {
        const d = scene.d(box.min[0] + (i + 0.5) * h, box.min[1] + (j + 0.5) * h, box.min[2] + (k + 0.5) * h);
        if (Math.abs(d) < thr) cells.push(i, j, k);
      }
  const ncell = cells.length / 3;
  console.log(`  ${fig.name}: grid ${nx}x${ny}x${nz}, ${ncell} surface cells (${((Date.now() - t0) / 1000).toFixed(1)}s)`);

  const pos = new Float32Array(N * 3), nrm = new Float32Array(N * 3), mats = new Uint8Array(N);
  const counts = quotas.map(() => 0);
  let total = 0, tries = 0, hidden = 0;
  const eps = 0.0022;
  const wmax = Math.max(...MATS.map((m) => m.weight));
  while (total < N) {
    tries++;
    const ci = Math.floor(rnd() * ncell) * 3;
    let x = box.min[0] + (cells[ci] + rnd()) * h;
    let y = box.min[1] + (cells[ci + 1] + rnd()) * h;
    let z = box.min[2] + (cells[ci + 2] + rnd()) * h;
    let d = scene.d(x, y, z);
    if (Math.abs(d) > eps) continue;
    let gr = gradient(scene.d, x, y, z);
    const gl = len(gr);
    if (gl < 0.2 || rnd() * 1.3 > gl) continue;
    for (let it = 0; it < 2; it++) {
      const s = d / (dot(gr, gr) || 1);
      x -= gr[0] * s; y -= gr[1] * s; z -= gr[2] * s;
      d = scene.d(x, y, z);
      if (it === 0) gr = gradient(scene.d, x, y, z);
    }
    if (Math.abs(d) > 0.0015) continue;
    let m = scene.mat(x, y, z);
    if (rnd() * wmax > MATS[m].weight) continue;
    const cls = MATS[m].cls || 0;
    if (counts[cls] >= quotas[cls]) continue;
    const nn = norm(gradient(scene.d, x, y, z, 0.0006));
    // front-facing section shapes: fewer points on surfaces facing away from the camera
    if (fig.backWeight && nn[2] < -0.25 && rnd() > fig.backWeight) continue;
    // feature lines: curvature (SDF laplacian) + material boundaries get more points
    const fe = 0.004 * (fig.featureScale || 1);
    const lap = (scene.d(x + fe, y, z) + scene.d(x - fe, y, z) + scene.d(x, y + fe, z) + scene.d(x, y - fe, z) + scene.d(x, y, z + fe) + scene.d(x, y, z - fe) - 6 * d) / (fe * fe);
    let feat = clamp(Math.abs(lap) * 0.011 / (fig.featureScale || 1), 0, 1);
    if (feat < 1) {
      const t1 = orth(Math.abs(nn[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0], nn), t2 = cross(nn, t1);
      const r = 0.006 * (fig.featureScale || 1);
      for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const q = madd([[x, y, z], 1], [t1, a * r], [t2, b * r]);
        if (scene.mat(q[0], q[1], q[2]) !== m) { feat = 1; break; }
      }
    }
    if (rnd() > 0.32 + 0.68 * feat) continue;
    // drop anything a camera can't see (lining, trousers deep inside the coat,
    // undersides of the bed frame, crevices) so depth-tested rendering stays clean
    if (!isVisible(scene, box, [x, y, z], nn)) { hidden++; continue; }
    m = fig.matFix(m, x, y, z);
    pos.set([x, y, z], total * 3);
    nrm.set(nn, total * 3);
    mats[total] = m;
    counts[cls]++;
    total++;
    if (total % 16384 === 0) console.log(`    ${total}/${N} (${tries} tries, ${hidden} hidden rejected, ${((Date.now() - t0) / 1000).toFixed(1)}s)`);
  }
  return { pos, nrm, mats };
}

function finishFigure(fig, { pos, nrm, mats }) {
  const col_ = new Float32Array(N * 3), emph = new Float32Array(N), order = new Float32Array(N);
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < N; i++) for (let a = 0; a < 3; a++) { const v = pos[i * 3 + a]; if (v < min[a]) min[a] = v; if (v > max[a]) max[a] = v; }
  const stats = { min, max };
  for (let i = 0; i < N; i++) {
    const p = [pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]];
    const n = [nrm[i * 3], nrm[i * 3 + 1], nrm[i * 3 + 2]];
    // ambient occlusion from the SDF
    let occ = 0, wsum = 1;
    for (let k = 1; k <= 5; k++) {
      const dd = 0.012 * k * k * 0.6 + 0.004;
      const s = fig.scene.d(p[0] + n[0] * dd, p[1] + n[1] * dd, p[2] + n[2] * dd);
      occ += (dd - Math.max(0, s)) * wsum / dd;
      wsum *= 0.7;
    }
    const ao = clamp(1 - occ * 0.6, 0, 1);
    const m = MATS[mats[i]];
    // per-material texture variation (hair gets strand-like streaks so it isn't a flat dark blob)
    const nv = 1 + (m.vary ?? 0.05) * (m.vary ? 0.6 * vnoise(p[0] * 160, p[1] * 160, p[2] * 160) + 0.4 * (rnd() * 2 - 1) : vnoise(p[0] * 40, p[1] * 40, p[2] * 40));
    const shade = (1 - (m.ao ?? 0.55) * (1 - ao)) * nv;
    for (let a = 0; a < 3; a++) col_[i * 3 + a] = clamp(m.color[a] * shade, 0, 1);
    emph[i] = fig.emphasis(p, mats[i]);
    order[i] = fig.order(p, stats);
  }
  // normalise: centre bbox on origin, largest extent -> 2.4
  const c = [0, 1, 2].map((a) => (min[a] + max[a]) / 2);
  const ext = Math.max(...[0, 1, 2].map((a) => max[a] - min[a]));
  const s = TARGET_EXTENT / ext;
  for (let i = 0; i < N; i++) for (let a = 0; a < 3; a++) pos[i * 3 + a] = (pos[i * 3 + a] - c[a]) * s;
  // shuffle point order (engines may take prefixes for LOD)
  const idx = new Uint32Array(N).map((_, i) => i);
  for (let i = N - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); const t = idx[i]; idx[i] = idx[j]; idx[j] = t; }
  return { pos, nrm, col: col_, emph, order, idx, mats };
}

function writePcld(file, f) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < N; i++) for (let a = 0; a < 3; a++) { const v = f.pos[i * 3 + a]; if (v < min[a]) min[a] = v; if (v > max[a]) max[a] = v; }
  const buf = new ArrayBuffer(36 + N * 14);
  const dv = new DataView(buf);
  [0x50, 0x43, 0x4c, 0x44].forEach((b, i) => dv.setUint8(i, b));
  dv.setUint32(4, 1, true);
  dv.setUint32(8, N, true);
  for (let a = 0; a < 3; a++) { dv.setFloat32(12 + a * 4, min[a], true); dv.setFloat32(24 + a * 4, max[a], true); }
  let o = 36;
  for (let n = 0; n < N; n++) {
    const i = f.idx[n];
    for (let a = 0; a < 3; a++) {
      const span = max[a] - min[a] || 1;
      const q = Math.round(((f.pos[i * 3 + a] - min[a]) / span) * 2 * 32767 - 32767);
      dv.setInt16(o, clamp(q, -32767, 32767), true); o += 2;
    }
    for (let a = 0; a < 3; a++) { dv.setInt8(o, clamp(Math.round(f.nrm[i * 3 + a] * 127), -127, 127)); o++; }
    for (let a = 0; a < 3; a++) { dv.setUint8(o, clamp(Math.round(f.col[i * 3 + a] * 255), 0, 255)); o++; }
    dv.setUint8(o++, clamp(Math.round(f.emph[i] * 255), 0, 255));
    dv.setUint8(o++, clamp(Math.round(f.order[i] * 255), 0, 255));
  }
  // write atomically: other tools may be reading the file while it regenerates
  writeFileSync(file + ".tmp", Buffer.from(buf));
  renameSync(file + ".tmp", file);
  return { bytes: buf.byteLength, min, max };
}

// ---------------------------------------------------------------- main
const BUILDERS = { patient: buildPatient, doctor: buildDoctor, heart: buildHeart, calendar: buildCalendar, chat: buildChat };
const SEEDS = { patient: 23, doctor: 11, heart: 31, calendar: 37, chat: 41 };
const wanted = process.argv.slice(2);
for (const w of wanted) if (!BUILDERS[w]) throw new Error(`unknown figure "${w}" (expected: ${Object.keys(BUILDERS).join(", ")})`);
mkdirSync(OUT_DIR, { recursive: true });
for (const [name, build] of Object.entries(BUILDERS)) {
  if (wanted.length && !wanted.includes(name)) continue;
  rnd = mulberry32(SEEDS[name]);
  console.log(`building ${name}...`);
  const fig = build();
  const sampled = sampleFigure(fig);
  const fin = finishFigure(fig, sampled);
  const hist = {};
  for (let i = 0; i < N; i++) hist[MATS[fin.mats[i]].name] = (hist[MATS[fin.mats[i]].name] || 0) + 1;
  const file = resolve(OUT_DIR, `${name}.pcld`);
  const info = writePcld(file, fin);
  console.log(`  wrote ${file} (${info.bytes} bytes) bbox`, info.min.map((v) => v.toFixed(3)), info.max.map((v) => v.toFixed(3)));
  console.log("  materials", Object.entries(hist).map(([k, v]) => `${k}:${v}`).join(" "));
}
