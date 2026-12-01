import { mkdir, writeFile } from "node:fs/promises";
import { deflateSync } from "node:zlib";
import { fileURLToPath } from "node:url";
import * as THREE from "three";

// Generates fictional, detailed characters without external likenesses or assets.
// Run `npm run generate:models` to recreate the GLBs; normal builds preserve replacements.
const outputDirectory = fileURLToPath(new URL("../public/models/", import.meta.url));
const skin = "#b77e66";
const hair = "#342c29";
const materials = [
  { name: "warm skin", color: skin, roughness: 0.62 },
  { name: "dark hair", color: hair, roughness: 0.82 },
  { name: "eye white", color: "#f4f0e9", roughness: 0.28 },
  { name: "hazel iris", color: "#70513b", roughness: 0.34 },
  { name: "pupil", color: "#171615", roughness: 0.2 },
  { name: "eye glint", color: "#ffffff", roughness: 0.12 },
  { name: "eyebrow", color: "#45352d", roughness: 0.88 },
  { name: "soft lip", color: "#925b50", roughness: 0.72 },
  { name: "patient knit", color: "#89999b", roughness: 0.94 },
  { name: "patient trim", color: "#647679", roughness: 0.84 },
  { name: "trouser cloth", color: "#53636c", roughness: 0.92 },
  { name: "shoe leather", color: "#34383a", roughness: 0.78 },
  { name: "coat fabric", color: "#f4f5f0", roughness: 0.9 },
  { name: "coat seam", color: "#d8dfda", roughness: 0.88 },
  { name: "shirt", color: "#dbe9e5", roughness: 0.78 },
  { name: "medical teal", color: "#5b918c", roughness: 0.55 },
  { name: "stethoscope metal", color: "#bd9e72", roughness: 0.34, metalness: 0.45 },
];

const mat = Object.fromEntries(materials.map((material, index) => [material.name, index]));

function node(name, parent, translation = [0, 0, 0]) {
  const child = { name, translation, children: [] };
  parent.children.push(child);
  return child;
}

function transform(position, rotation = new THREE.Quaternion(), scale = [1, 1, 1]) {
  return new THREE.Matrix4().compose(
    new THREE.Vector3(...position),
    rotation,
    new THREE.Vector3(...scale),
  );
}

function addGeometry(parent, name, geometry, material, matrix = new THREE.Matrix4()) {
  geometry.applyMatrix4(matrix);
  geometry.computeVertexNormals();
  const positions = geometry.getAttribute("position").array;
  const normals = geometry.getAttribute("normal").array;
  const indices = geometry.index?.array;
  const uvs = geometry.getAttribute("uv")?.array;
  parent.children.push({
    name,
    translation: [0, 0, 0],
    children: [],
    meshData: { name, material, positions, normals, indices, uvs },
  });
}

function ellipsoid(parent, name, material, position, scale, geometry = new THREE.SphereGeometry(1, 32, 24)) {
  addGeometry(parent, name, geometry, mat[material], transform(position, new THREE.Quaternion(), scale));
}

function capsuleBetween(parent, name, material, start, end, radius, radialSegments = 20) {
  const from = new THREE.Vector3(...start);
  const to = new THREE.Vector3(...end);
  const direction = to.clone().sub(from);
  const length = direction.length();
  const geometry = new THREE.CapsuleGeometry(radius, Math.max(0.001, length - radius * 2), 8, radialSegments);
  const rotation = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.normalize());
  addGeometry(parent, name, geometry, mat[material], transform(from.add(to).multiplyScalar(0.5).toArray(), rotation));
}

function cylinderBetween(parent, name, material, start, end, startRadius, endRadius, radialSegments = 24) {
  const from = new THREE.Vector3(...start);
  const to = new THREE.Vector3(...end);
  const direction = to.clone().sub(from);
  const geometry = new THREE.CylinderGeometry(endRadius, startRadius, direction.length(), radialSegments, 1, false);
  const rotation = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.normalize());
  addGeometry(parent, name, geometry, mat[material], transform(from.add(to).multiplyScalar(0.5).toArray(), rotation));
}

function tube(parent, name, material, points, radius, segments = 48, radialSegments = 10) {
  const curve = new THREE.CatmullRomCurve3(points.map((point) => new THREE.Vector3(...point)));
  addGeometry(parent, name, new THREE.TubeGeometry(curve, segments, radius, radialSegments, false), mat[material]);
}

function torsoGeometry(profiles, segments = 64) {
  const positions = [];
  const indices = [];
  const stepsPerProfile = 8;
  const samples = [];
  const interpolate = (p0, p1, p2, p3, t) => 0.5 * (
    2 * p1 + (-p0 + p2) * t
    + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t
    + (-p0 + 3 * p1 - 3 * p2 + p3) * t * t * t
  );

  for (let section = 0; section < profiles.length - 1; section += 1) {
    const p0 = profiles[Math.max(0, section - 1)];
    const p1 = profiles[section];
    const p2 = profiles[section + 1];
    const p3 = profiles[Math.min(profiles.length - 1, section + 2)];
    for (let step = 0; step < stepsPerProfile; step += 1) {
      const t = step / stepsPerProfile;
      samples.push({
        y: interpolate(p0.y, p1.y, p2.y, p3.y, t),
        rx: Math.max(0.001, interpolate(p0.rx, p1.rx, p2.rx, p3.rx, t)),
        rz: Math.max(0.001, interpolate(p0.rz, p1.rz, p2.rz, p3.rz, t)),
      });
    }
  }
  samples.push(profiles.at(-1));

  samples.forEach(({ y, rx, rz }) => {
    for (let segment = 0; segment < segments; segment += 1) {
      const angle = (segment / segments) * Math.PI * 2;
      positions.push(Math.cos(angle) * rx, y, Math.sin(angle) * rz);
    }
  });
  for (let ring = 0; ring < samples.length - 1; ring += 1) {
    for (let segment = 0; segment < segments; segment += 1) {
      const next = (segment + 1) % segments;
      const a = ring * segments + segment;
      const b = ring * segments + next;
      const c = (ring + 1) * segments + segment;
      const d = (ring + 1) * segments + next;
      indices.push(a, c, b, b, c, d);
    }
  }

  const bottomCenter = positions.length / 3;
  positions.push(0, samples[0].y, 0);
  const topCenter = positions.length / 3;
  positions.push(0, samples.at(-1).y, 0);
  const lastRing = (samples.length - 1) * segments;
  for (let segment = 0; segment < segments; segment += 1) {
    const next = (segment + 1) % segments;
    indices.push(bottomCenter, next, segment);
    indices.push(topCenter, lastRing + segment, lastRing + next);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  return geometry;
}

function polygon(parent, name, material, points) {
  const geometry = new THREE.BufferGeometry();
  const positions = points.flat();
  const indices = [];
  for (let index = 1; index < points.length - 1; index += 1) {
    indices.push(0, index, index + 1);
  }
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  addGeometry(parent, name, geometry, mat[material]);
}

function addFace(root) {
  const headNode = node("Head", root, [0, 1.59, 0]);
  ellipsoid(headNode, "Face", "warm skin", [0, 0, 0], [0.115, 0.15, 0.105]);
  ellipsoid(headNode, "Hair cap", "dark hair", [0, 0.075, -0.008], [0.12, 0.087, 0.112],
    new THREE.SphereGeometry(1, 40, 24, 0, Math.PI * 2, 0, Math.PI * 0.58));
  ellipsoid(headNode, "Hair back", "dark hair", [0, 0.005, -0.061], [0.112, 0.13, 0.063]);
  ellipsoid(headNode, "Left side hair", "dark hair", [-0.103, 0.028, -0.025], [0.032, 0.092, 0.068]);
  ellipsoid(headNode, "Right side hair", "dark hair", [0.103, 0.028, -0.025], [0.032, 0.092, 0.068]);

  for (const side of [-1, 1]) {
    ellipsoid(headNode, `Ear ${side}`, "warm skin", [side * 0.113, -0.01, 0], [0.025, 0.038, 0.025]);
  }

  const eyes = node("Eyes", headNode, [0, 0.024, 0.091]);
  for (const side of [-1, 1]) {
    const x = side * 0.045;
    ellipsoid(eyes, `Sclera ${side}`, "eye white", [x, 0, 0], [0.022, 0.013, 0.009]);
    ellipsoid(eyes, `Iris ${side}`, "hazel iris", [x, -0.001, 0.008], [0.009, 0.009, 0.004]);
    ellipsoid(eyes, `Pupil ${side}`, "pupil", [x, -0.001, 0.011], [0.0048, 0.0058, 0.0025]);
    ellipsoid(eyes, `Eye highlight ${side}`, "eye glint", [x - 0.002, 0.0025, 0.013], [0.002, 0.002, 0.001]);
    tube(headNode, `Brow ${side}`, "eyebrow", [
      [x - 0.023, 0.043, 0.087],
      [x, 0.05, 0.099],
      [x + 0.023, 0.043, 0.087],
    ], 0.0045, 10, 6);
  }

  capsuleBetween(headNode, "Nose bridge", "warm skin", [0, 0.027, 0.09], [0, -0.025, 0.126], 0.011, 14);
  ellipsoid(headNode, "Nose tip", "warm skin", [0, -0.029, 0.13], [0.019, 0.014, 0.015]);
  ellipsoid(headNode, "Nostril left", "eyebrow", [-0.009, -0.039, 0.137], [0.004, 0.0025, 0.0025]);
  ellipsoid(headNode, "Nostril right", "eyebrow", [0.009, -0.039, 0.137], [0.004, 0.0025, 0.0025]);
  tube(headNode, "Upper lip", "soft lip", [
    [-0.028, -0.069, 0.099],
    [-0.012, -0.065, 0.11],
    [0, -0.069, 0.112],
    [0.012, -0.065, 0.11],
    [0.028, -0.069, 0.099],
  ], 0.004, 18, 6);
  tube(headNode, "Lower lip", "soft lip", [
    [-0.023, -0.073, 0.102],
    [0, -0.083, 0.109],
    [0.023, -0.073, 0.102],
  ], 0.0035, 14, 6);
}

function addLegs(root) {
  for (const side of [-1, 1]) {
    const x = side * 0.092;
    cylinderBetween(root, `Upper leg ${side}`, "trouser cloth", [x, 0.13, 0], [x, 0.81, 0], 0.067, 0.09);
    ellipsoid(root, `Knee ${side}`, "trouser cloth", [x, 0.49, 0], [0.073, 0.088, 0.087]);
    cylinderBetween(root, `Lower leg ${side}`, "trouser cloth", [x, 0.16, 0.005], [x, 0.49, 0], 0.062, 0.073);
    ellipsoid(root, `Shoe ${side}`, "shoe leather", [x, 0.075, 0.055], [0.076, 0.055, 0.14]);
    ellipsoid(root, `Shoe sole ${side}`, "coat seam", [x, 0.036, 0.06], [0.078, 0.016, 0.145]);
  }
}

function addArms(root, { doctor, rightWave }) {
  const sleeveMaterial = doctor ? "coat fabric" : "patient knit";
  for (const side of [-1, 1]) {
    const isWaveArm = doctor && rightWave && side === 1;
    const arm = isWaveArm ? node("WaveArm", root, [side * 0.2, 1.31, 0]) : root;
    const point = (x, y, z = 0) => isWaveArm
      ? [side * x, y - 1.31, z]
      : [side * x, y, z];
    const shoulder = point(isWaveArm ? 0 : 0.19, 1.31);
    const elbow = point(0.27, 1.06, 0.005);
    const wrist = point(0.30, 0.86, 0.025);
    cylinderBetween(arm, `Upper sleeve ${side}`, sleeveMaterial, shoulder, elbow, 0.085, 0.068);
    ellipsoid(arm, `Elbow ${side}`, sleeveMaterial, elbow, [0.07, 0.075, 0.07]);
    cylinderBetween(arm, `Lower sleeve ${side}`, sleeveMaterial, elbow, wrist, 0.067, 0.05);
    ellipsoid(arm, `Cuff ${side}`, doctor ? "coat seam" : "patient trim", wrist, [0.053, 0.035, 0.054]);
    const palm = point(0.305, 0.80, 0.028);
    ellipsoid(arm, `Hand ${side}`, "warm skin", palm, [0.047, 0.072, 0.028]);
    for (let finger = 0; finger < 4; finger += 1) {
      const offset = (finger - 1.5) * 0.019;
      capsuleBetween(
        arm,
        `Finger ${side}-${finger}`,
        "warm skin",
        point(0.305 + offset, 0.765, 0.03),
        point(0.305 + offset * 1.1, 0.735 - Math.abs(offset) * 0.16, 0.032),
        0.009,
        10,
      );
    }
    capsuleBetween(arm, `Thumb ${side}`, "warm skin", point(0.27, 0.8, 0.035), point(0.25, 0.77, 0.04), 0.012, 10);
  }
}

function addPatientClothes(root) {
  const torso = node("Torso", root);
  addGeometry(torso, "Soft knit top", torsoGeometry([
    { y: 0.79, rx: 0.145, rz: 0.085 },
    { y: 0.87, rx: 0.17, rz: 0.105 },
    { y: 1.03, rx: 0.16, rz: 0.1 },
    { y: 1.18, rx: 0.18, rz: 0.105 },
    { y: 1.34, rx: 0.21, rz: 0.105 },
    { y: 1.41, rx: 0.17, rz: 0.09 },
  ]), mat["patient knit"]);
  ellipsoid(root, "Hood", "patient trim", [0, 1.31, -0.11], [0.17, 0.15, 0.06]);
  tube(root, "Hood seam", "coat seam", [
    [-0.115, 1.39, -0.058],
    [0, 1.43, -0.067],
    [0.115, 1.39, -0.058],
  ], 0.004, 18, 6);
  tube(root, "Left drawstring", "coat seam", [
    [-0.027, 1.38, 0.096],
    [-0.029, 1.27, 0.108],
    [-0.027, 1.19, 0.105],
  ], 0.003, 18, 6);
  tube(root, "Right drawstring", "coat seam", [
    [0.027, 1.38, 0.096],
    [0.029, 1.27, 0.108],
    [0.027, 1.19, 0.105],
  ], 0.003, 18, 6);
}

function addDoctorClothes(root) {
  const torso = node("Torso", root);
  addGeometry(torso, "Shirt", torsoGeometry([
    { y: 0.79, rx: 0.145, rz: 0.085 },
    { y: 0.88, rx: 0.17, rz: 0.105 },
    { y: 1.05, rx: 0.165, rz: 0.1 },
    { y: 1.2, rx: 0.18, rz: 0.105 },
    { y: 1.34, rx: 0.21, rz: 0.105 },
    { y: 1.41, rx: 0.17, rz: 0.09 },
  ]), mat.shirt);
  addGeometry(torso, "White coat", torsoGeometry([
    { y: 0.78, rx: 0.19, rz: 0.115 },
    { y: 0.88, rx: 0.205, rz: 0.12 },
    { y: 1.04, rx: 0.19, rz: 0.115 },
    { y: 1.2, rx: 0.215, rz: 0.12 },
    { y: 1.34, rx: 0.24, rz: 0.12 },
    { y: 1.42, rx: 0.195, rz: 0.1 },
  ]), mat["coat fabric"]);

  polygon(root, "Left coat opening", "shirt", [
    [-0.045, 1.39, 0.106], [-0.018, 1.39, 0.118], [-0.02, 0.86, 0.118], [-0.105, 0.84, 0.101],
  ]);
  polygon(root, "Right coat opening", "shirt", [
    [0.045, 1.39, 0.106], [0.018, 1.39, 0.118], [0.02, 0.86, 0.118], [0.105, 0.84, 0.101],
  ]);
  polygon(root, "Left lapel", "coat seam", [
    [-0.105, 1.4, 0.106], [-0.018, 1.39, 0.123], [-0.065, 1.25, 0.132], [-0.125, 1.32, 0.118],
  ]);
  polygon(root, "Right lapel", "coat fabric", [
    [0.105, 1.4, 0.106], [0.018, 1.39, 0.123], [0.065, 1.25, 0.132], [0.125, 1.32, 0.118],
  ]);
  polygon(root, "Tie", "medical teal", [
    [-0.022, 1.365, 0.127], [0.022, 1.365, 0.127], [0.013, 1.2, 0.14], [0, 1.16, 0.143], [-0.013, 1.2, 0.14],
  ]);
  ellipsoid(root, "Tie knot", "medical teal", [0, 1.355, 0.13], [0.022, 0.024, 0.013]);
  polygon(root, "Pocket", "coat seam", [
    [-0.185, 1.08, 0.105], [-0.10, 1.08, 0.118], [-0.102, 0.99, 0.12], [-0.182, 0.99, 0.11],
  ]);
  for (const y of [0.91, 1.0, 1.09, 1.18]) {
    ellipsoid(root, `Button ${y}`, "stethoscope metal", [0.025, y, 0.13], [0.008, 0.008, 0.004]);
  }
  tube(root, "Stethoscope tube", "medical teal", [
    [-0.125, 1.4, 0.1],
    [-0.145, 1.31, 0.13],
    [-0.13, 1.18, 0.15],
    [-0.07, 1.13, 0.16],
    [0.02, 1.15, 0.16],
    [0.08, 1.24, 0.15],
  ], 0.009, 36, 8);
  tube(root, "Stethoscope earpiece left", "stethoscope metal", [
    [-0.095, 1.41, 0.1], [-0.09, 1.45, 0.11], [-0.065, 1.46, 0.11],
  ], 0.006, 12, 6);
  ellipsoid(root, "Stethoscope chest piece", "stethoscope metal", [-0.07, 1.14, 0.165], [0.027, 0.027, 0.012]);
}

function createCharacter(doctor) {
  const root = { name: doctor ? "DoctorFigure" : "PatientFigure", translation: [0, 0, 0], children: [] };
  addLegs(root);
  capsuleBetween(root, "Neck", "warm skin", [0, 1.36, 0], [0, 1.5, 0], 0.052);
  if (doctor) addDoctorClothes(root);
  else addPatientClothes(root);
  addArms(root, { doctor, rightWave: doctor });
  addFace(root);

  const meshes = [];
  const flatten = (current) => {
    if (current.meshData) meshes.push({ node: current, ...current.meshData });
    current.children.forEach(flatten);
  };
  flatten(root);
  return { root, meshes };
}

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const name = Buffer.from(type, "ascii");
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE(crc32(Buffer.concat([name, data])));
  return Buffer.concat([length, name, data, checksum]);
}

function makeSkinTexture() {
  const width = 512;
  const height = 512;
  const pixels = Buffer.alloc(height * (width * 4 + 1));
  let seed = 93751;
  const random = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let y = 0; y < height; y += 1) {
    const row = y * (width * 4 + 1);
    pixels[row] = 0;
    for (let x = 0; x < width; x += 1) {
      const offset = row + 1 + x * 4;
      const broadWarmth = Math.sin((x / width) * Math.PI * 2) * 2.5;
      const grain = (random() - 0.5) * 7;
      const freckle = random() > 0.9994 ? -15 : 0;
      pixels[offset] = Math.max(0, Math.min(255, 190 + broadWarmth + grain + freckle));
      pixels[offset + 1] = Math.max(0, Math.min(255, 132 + broadWarmth * 0.7 + grain + freckle));
      pixels[offset + 2] = Math.max(0, Math.min(255, 108 + broadWarmth * 0.4 + grain + freckle));
      pixels[offset + 3] = 255;
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 6;
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    signature,
    pngChunk("IHDR", header),
    pngChunk("IDAT", deflateSync(pixels, { level: 8 })),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

function packGlb(character, destination) {
  const binaryParts = [];
  const bufferViews = [];
  const accessors = [];
  const gltfMeshes = [];
  let byteLength = 0;

  const append = (typedArray, target) => {
    while (byteLength % 4 !== 0) {
      binaryParts.push(Buffer.from([0]));
      byteLength += 1;
    }
    const bytes = Buffer.from(typedArray.buffer, typedArray.byteOffset, typedArray.byteLength);
    const view = bufferViews.length;
    bufferViews.push({
      buffer: 0,
      byteOffset: byteLength,
      byteLength: bytes.byteLength,
      ...(target ? { target } : {}),
    });
    binaryParts.push(bytes);
    byteLength += bytes.byteLength;
    return view;
  };

  const accessor = (view, componentType, count, type, min, max) => {
    const result = { bufferView: view, componentType, count, type };
    if (min) result.min = min;
    if (max) result.max = max;
    accessors.push(result);
    return accessors.length - 1;
  };

  character.meshes.forEach((mesh, meshIndex) => {
    const positions = new Float32Array(mesh.positions);
    const normals = new Float32Array(mesh.normals);
    const uvs = mesh.uvs ? new Float32Array(mesh.uvs) : null;
    const indices = new Uint16Array(mesh.indices ?? Array.from({ length: positions.length / 3 }, (_, index) => index));
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    for (let index = 0; index < positions.length; index += 3) {
      for (let axis = 0; axis < 3; axis += 1) {
        min[axis] = Math.min(min[axis], positions[index + axis]);
        max[axis] = Math.max(max[axis], positions[index + axis]);
      }
    }
    const positionAccessor = accessor(append(positions, 34962), 5126, positions.length / 3, "VEC3", min, max);
    const normalAccessor = accessor(append(normals, 34962), 5126, normals.length / 3, "VEC3");
    const indexAccessor = accessor(append(indices, 34963), 5123, indices.length, "SCALAR");
    const uvAccessor = uvs ? accessor(append(uvs, 34962), 5126, uvs.length / 2, "VEC2") : null;
    gltfMeshes.push({
      name: mesh.name,
      primitives: [{
        attributes: {
          POSITION: positionAccessor,
          NORMAL: normalAccessor,
          ...(uvAccessor !== null ? { TEXCOORD_0: uvAccessor } : {}),
        },
        indices: indexAccessor,
        material: mesh.material,
        mode: 4,
      }],
    });
    mesh.node.gltfMesh = meshIndex;
  });

  const flattenedNodes = [];
  const flattenNodes = (current) => {
    const result = {
      name: current.name,
      ...(current.translation.some((value) => value !== 0) ? { translation: current.translation } : {}),
      ...(current.gltfMesh !== undefined ? { mesh: current.gltfMesh } : {}),
      ...(current.children.length ? { children: current.children.map((child) => flattenNodes(child)) } : {}),
    };
    const index = flattenedNodes.push(result) - 1;
    return index;
  };
  const rootIndex = flattenNodes(character.root);

  const skinImage = makeSkinTexture();
  const skinImageView = append(skinImage, undefined);
  const binary = Buffer.concat(binaryParts);
  const gltf = {
    asset: { version: "2.0", generator: "Patient Case Tracker procedural character builder" },
    scene: 0,
    scenes: [{ nodes: [rootIndex] }],
    nodes: flattenedNodes,
    meshes: gltfMeshes,
    materials: materials.map((material) => ({
      name: material.name,
      pbrMetallicRoughness: {
        baseColorFactor: material.name === "warm skin"
          ? [1, 1, 1, 1]
          : [...new THREE.Color(material.color).toArray(), 1],
        metallicFactor: material.metalness ?? 0,
        roughnessFactor: material.roughness,
        ...(material.name === "warm skin" ? { baseColorTexture: { index: 0 } } : {}),
      },
      doubleSided: true,
    })),
    textures: [{ sampler: 0, source: 0 }],
    samplers: [{ magFilter: 9729, minFilter: 9987, wrapS: 10497, wrapT: 10497 }],
    images: [{ bufferView: skinImageView, mimeType: "image/png", name: "procedural warm skin" }],
    buffers: [{ byteLength: binary.byteLength }],
    bufferViews,
    accessors,
  };
  const jsonChunk = Buffer.from(JSON.stringify(gltf));
  const jsonPadding = (4 - (jsonChunk.length % 4)) % 4;
  const paddedJson = Buffer.concat([jsonChunk, Buffer.alloc(jsonPadding, 0x20)]);
  const binaryPadding = (4 - (binary.length % 4)) % 4;
  const paddedBinary = Buffer.concat([binary, Buffer.alloc(binaryPadding)]);
  const totalLength = 12 + 8 + paddedJson.length + 8 + paddedBinary.length;
  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(totalLength, 8);
  const jsonHeader = Buffer.alloc(8);
  jsonHeader.writeUInt32LE(paddedJson.length, 0);
  jsonHeader.writeUInt32LE(0x4e4f534a, 4);
  const binaryHeader = Buffer.alloc(8);
  binaryHeader.writeUInt32LE(paddedBinary.length, 0);
  binaryHeader.writeUInt32LE(0x004e4942, 4);
  return writeFile(destination, Buffer.concat([header, jsonHeader, paddedJson, binaryHeader, paddedBinary]));
}

await mkdir(outputDirectory, { recursive: true });
for (const [filename, doctor] of [["patient.glb", false], ["doctor.glb", true]]) {
  const character = createCharacter(doctor);
  const destination = new URL(filename, `file://${outputDirectory}`);
  await packGlb(character, fileURLToPath(destination));
  console.info(`Generated ${filename} with ${character.meshes.length} detailed meshes.`);
}
