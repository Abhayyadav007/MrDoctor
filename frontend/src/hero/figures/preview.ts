// Dev-only preview of the figure point clouds (preview-figures.html).
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { loadFigure } from "./loadFigure";
import { FIGURE_URLS, SECTION_SHAPE_URLS, type FigureCloud } from "./types";

const URLS: Record<string, string> = { ...FIGURE_URLS, ...SECTION_SHAPE_URLS };
const GROUPS: Record<string, string[]> = { both: ["patient", "doctor"], shapes: ["heart", "calendar", "chat"] };

const params = new URLSearchParams(location.search);
const which = params.get("fig") ?? "both";
// light = dark points on the page colour (#f2f3f0), normal blending + depth test
const modes = ["lit", "glow", "emphasis", "order", "light"];
const mode = Math.max(0, modes.indexOf(params.get("mode") ?? "lit"));
const az = Number(params.get("az") ?? 0) * (Math.PI / 180);
const el = Number(params.get("el") ?? 8) * (Math.PI / 180);
const zoom = Number(params.get("zoom") ?? 1);
const size = Number(params.get("size") ?? 1.5);

const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(mode === 4 ? "#f2f3f0" : "#0b0f14");
document.body.style.background = mode === 4 ? "#f2f3f0" : "#0b0f14";
const camera = new THREE.PerspectiveCamera(30, innerWidth / innerHeight, 0.05, 50);
const controls = new OrbitControls(camera, renderer.domElement);

const material = new THREE.ShaderMaterial({
  uniforms: {
    uSize: { value: 0.011 * size },
    uScale: { value: innerHeight * renderer.getPixelRatio() },
    uMode: { value: mode },
  },
  transparent: mode === 1,
  depthWrite: mode !== 1,
  blending: mode === 1 ? THREE.AdditiveBlending : THREE.NormalBlending,
  vertexShader: /* glsl */ `
    attribute vec3 color;
    attribute float emphasis;
    attribute float order;
    uniform float uSize;
    uniform float uScale;
    varying vec3 vColor;
    varying vec3 vNormalV;
    varying float vEmph;
    varying float vOrder;
    void main() {
      vColor = color;
      vEmph = emphasis;
      vOrder = order;
      vNormalV = normalize(normalMatrix * normal);
      vec4 mv = modelViewMatrix * vec4(position, 1.0);
      gl_Position = projectionMatrix * mv;
      gl_PointSize = uSize * uScale / -mv.z;
    }
  `,
  fragmentShader: /* glsl */ `
    uniform int uMode;
    varying vec3 vColor;
    varying vec3 vNormalV;
    varying float vEmph;
    varying float vOrder;
    void main() {
      vec2 c = gl_PointCoord - 0.5;
      float r2 = dot(c, c);
      if (r2 > 0.25) discard;
      vec3 n = normalize(vNormalV);
      vec3 key = normalize(vec3(-0.45, 0.65, 0.62));
      vec3 fill = normalize(vec3(0.7, 0.1, 0.4));
      float diff = max(dot(n, key), 0.0);
      float fl = max(dot(n, fill), 0.0);
      float rim = pow(1.0 - max(n.z, 0.0), 2.5);
      vec3 lit = vColor * (0.28 + 0.95 * diff + 0.3 * fl) + rim * 0.12;
      vec3 outc = lit;
      float a = 1.0;
      if (uMode == 1) { outc = lit * 0.55 + vEmph * vec3(0.4, 0.25, 0.1); a = 0.55 * (1.0 - r2 * 3.0); }
      if (uMode == 2) outc = mix(lit * 0.35, vec3(1.0, 0.35, 0.2), vEmph);
      if (uMode == 3) outc = mix(vec3(0.1, 0.2, 0.9), vec3(1.0, 0.8, 0.1), vOrder) * (0.4 + 0.6 * diff);
      gl_FragColor = vec4(pow(outc, vec3(1.0 / 2.2)), a);
    }
  `,
});

function toPoints(fig: FigureCloud): THREE.Points {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(fig.positions, 3));
  geo.setAttribute("normal", new THREE.BufferAttribute(fig.normals, 3));
  geo.setAttribute("color", new THREE.BufferAttribute(fig.colors, 3));
  geo.setAttribute("emphasis", new THREE.BufferAttribute(fig.emphasis, 1));
  geo.setAttribute("order", new THREE.BufferAttribute(fig.order, 1));
  return new THREE.Points(geo, material);
}

async function main() {
  const names = GROUPS[which] ?? [which];
  const figs = await Promise.all(names.map((n) => loadFigure(URLS[n])));
  figs.forEach((f, i) => {
    const pts = toPoints(f);
    if (names.length > 1) pts.position.x = (i - (names.length - 1) / 2) * 2.7;
    scene.add(pts);
  });
  const dist = (names.length > 2 ? 10.5 : names.length > 1 ? 7.6 : 5.2) / zoom;
  const tx = Number(params.get("tx") ?? 0), ty = Number(params.get("ty") ?? 0);
  controls.target.set(tx, ty, 0);
  camera.position.set(tx + dist * Math.sin(az) * Math.cos(el), ty + dist * Math.sin(el), dist * Math.cos(az) * Math.cos(el));
  controls.update();
  (window as unknown as { __ready: boolean }).__ready = true;
}

addEventListener("resize", () => {
  renderer.setSize(innerWidth, innerHeight);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  material.uniforms.uScale.value = innerHeight * renderer.getPixelRatio();
});

renderer.setAnimationLoop(() => {
  controls.update();
  renderer.render(scene, camera);
});

main().catch((e) => {
  document.getElementById("hud")!.textContent = String(e);
  console.error(e);
});
