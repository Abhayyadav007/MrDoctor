// Packs point clouds into GPU data textures. Every shape is subsampled to the
// same particle count and sorted along its assembly axis (order, then x), so
// particle i in any shape pairs with particle i in any other: morphs flow
// bottom-to-top instead of criss-crossing.
import * as THREE from "three";
import type { FigureCloud } from "../hero/figures/types";

export const TEX_WIDTH = 256;

export interface ShapeTextures {
  pos: THREE.DataTexture; // xyz, order
  nrm: THREE.DataTexture; // normal * .5 + .5, emphasis
  col: THREE.DataTexture; // rgb albedo
  /** bbox size of the (normalised) cloud */
  extent: THREE.Vector3;
}

export function texHeight(count: number) {
  return Math.ceil(count / TEX_WIDTH);
}

function makeTex(data: Float32Array | Uint8Array, h: number, type: THREE.TextureDataType) {
  const tex = new THREE.DataTexture(data, TEX_WIDTH, h, THREE.RGBAFormat, type);
  tex.minFilter = tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

/** Deterministic subset of `n` indices of `cloud`, sorted by (order, x). */
function selectSorted(cloud: FigureCloud, n: number, seed: number) {
  const total = cloud.count;
  const idx = new Uint32Array(total);
  for (let i = 0; i < total; i++) idx[i] = i;
  let s = seed >>> 0;
  const rand = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
  const take = Math.min(n, total);
  for (let i = 0; i < take; i++) {
    const j = i + Math.floor(rand() * (total - i));
    const t = idx[i]; idx[i] = idx[j]; idx[j] = t;
  }
  let minX = Infinity, maxX = -Infinity;
  for (let i = 0; i < total; i++) {
    const x = cloud.positions[i * 3];
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
  }
  const spanX = maxX - minX || 1;
  // Pack (order bucket, x) and the index into one float64 key; a typed sort is
  // far faster than a comparator sort on 65k items.
  const keys = new Float64Array(take);
  for (let k = 0; k < take; k++) {
    const i = idx[k];
    const bucket = Math.round(cloud.order[i] * 160);
    const xq = Math.round(((cloud.positions[i * 3] - minX) / spanX) * 4095);
    keys[k] = (bucket * 4096 + xq) * 131072 + i;
  }
  keys.sort();
  const out = new Uint32Array(n);
  for (let k = 0; k < n; k++) out[k] = keys[k % take] % 131072; // repeat if the cloud is smaller
  return out;
}

export function buildShapeData(cloud: FigureCloud, n: number, seed: number) {
  const h = texHeight(n);
  const pos = new Float32Array(TEX_WIDTH * h * 4);
  const nrm = new Uint8Array(TEX_WIDTH * h * 4);
  const col = new Uint8Array(TEX_WIDTH * h * 4);
  const sel = selectSorted(cloud, n, seed);
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let k = 0; k < n; k++) {
    const i = sel[k];
    for (let a = 0; a < 3; a++) {
      const v = cloud.positions[i * 3 + a];
      pos[k * 4 + a] = v;
      if (v < min[a]) min[a] = v;
      if (v > max[a]) max[a] = v;
      nrm[k * 4 + a] = Math.round((cloud.normals[i * 3 + a] * .5 + .5) * 255);
      col[k * 4 + a] = Math.round(Math.min(1, Math.max(0, cloud.colors[i * 3 + a])) * 255);
    }
    pos[k * 4 + 3] = cloud.order[i];
    nrm[k * 4 + 3] = Math.round(cloud.emphasis[i] * 255);
    col[k * 4 + 3] = 255;
  }
  const extent = new THREE.Vector3(max[0] - min[0], max[1] - min[1], max[2] - min[2]);
  return { pos, nrm, col, h, extent };
}

export function createShapeTextures(cloud: FigureCloud, n: number, seed: number): ShapeTextures {
  const d = buildShapeData(cloud, n, seed);
  return {
    pos: makeTex(d.pos, d.h, THREE.FloatType),
    nrm: makeTex(d.nrm, d.h, THREE.UnsignedByteType),
    col: makeTex(d.col, d.h, THREE.UnsignedByteType),
    extent: d.extent,
  };
}

/** Swap a shape's data in place (e.g. placeholder -> real cloud once loaded). */
export function updateShapeTextures(target: ShapeTextures, cloud: FigureCloud, n: number, seed: number) {
  const d = buildShapeData(cloud, n, seed);
  (target.pos.image.data as Float32Array).set(d.pos);
  (target.nrm.image.data as Uint8Array).set(d.nrm);
  (target.col.image.data as Uint8Array).set(d.col);
  target.pos.needsUpdate = target.nrm.needsUpdate = target.col.needsUpdate = true;
  target.extent.copy(d.extent);
}

export function disposeShape(s: ShapeTextures) {
  s.pos.dispose();
  s.nrm.dispose();
  s.col.dispose();
}
