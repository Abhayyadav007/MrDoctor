import type { FigureCloud } from "./types";

const HEADER_BYTES = 36;
const POINT_BYTES = 14;

/** Decode a .pcld buffer (layout documented in ./types.ts). */
export function decodeFigure(buffer: ArrayBuffer): FigureCloud {
  const dv = new DataView(buffer);
  const magic = String.fromCharCode(dv.getUint8(0), dv.getUint8(1), dv.getUint8(2), dv.getUint8(3));
  if (magic !== "PCLD") throw new Error(`loadFigure: bad magic "${magic}"`);
  const version = dv.getUint32(4, true);
  if (version !== 1) throw new Error(`loadFigure: unsupported version ${version}`);
  const count = dv.getUint32(8, true);
  if (buffer.byteLength < HEADER_BYTES + count * POINT_BYTES) {
    throw new Error("loadFigure: truncated file");
  }
  const min = [dv.getFloat32(12, true), dv.getFloat32(16, true), dv.getFloat32(20, true)];
  const max = [dv.getFloat32(24, true), dv.getFloat32(28, true), dv.getFloat32(32, true)];
  const half = [0, 1, 2].map((a) => (max[a] - min[a]) / 2);
  const mid = [0, 1, 2].map((a) => (max[a] + min[a]) / 2);

  const positions = new Float32Array(count * 3);
  const normals = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const emphasis = new Float32Array(count);
  const order = new Float32Array(count);
  const bytes = new Uint8Array(buffer);

  let o = HEADER_BYTES;
  for (let i = 0; i < count; i++) {
    const i3 = i * 3;
    for (let a = 0; a < 3; a++) {
      positions[i3 + a] = mid[a] + (dv.getInt16(o, true) / 32767) * half[a];
      o += 2;
    }
    const nx = dv.getInt8(o), ny = dv.getInt8(o + 1), nz = dv.getInt8(o + 2);
    o += 3;
    const l = Math.hypot(nx, ny, nz) || 1;
    normals[i3] = nx / l;
    normals[i3 + 1] = ny / l;
    normals[i3 + 2] = nz / l;
    colors[i3] = bytes[o] / 255;
    colors[i3 + 1] = bytes[o + 1] / 255;
    colors[i3 + 2] = bytes[o + 2] / 255;
    emphasis[i] = bytes[o + 3] / 255;
    order[i] = bytes[o + 4] / 255;
    o += 5;
  }
  return { count, positions, normals, colors, emphasis, order };
}

/** Fetch and decode a figure point cloud (see FIGURE_URLS). */
export async function loadFigure(url: string): Promise<FigureCloud> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`loadFigure: ${res.status} ${res.statusText} for ${url}`);
  return decodeFigure(await res.arrayBuffer());
}
