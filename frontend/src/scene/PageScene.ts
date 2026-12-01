// Full-page particle scene. A single fixed, transparent WebGL layer sits behind
// the whole site. One particle system morphs through a chain of "stations"
// anchored to DOM boxes (hero patient -> doctor -> heart -> calendar -> ambient
// -> chat) driven by scroll; a second, sparse system is an ambient depth field
// with scroll parallax. All particle motion happens in the vertex shader; JS
// only computes the station transforms from getBoundingClientRect and feeds
// uniforms.
import * as THREE from "three";
import type { FigureCloud } from "../hero/figures/types";
import { createShapeTextures, disposeShape, TEX_WIDTH, updateShapeTextures, type ShapeTextures } from "./shapes";

export type ShapeKey = "patient" | "doctor" | "heart" | "calendar" | "chat";

/* ---------------------------------------------------------------- tuning -- */
export const TUNING = {
  introSeconds: 2.4,
  /** hero: scroll progress (0..1 of .hero-track) where the patient starts to go / the doctor is complete */
  heroHoldPatient: .12,
  heroHoldDoctor: .8,
  /** within a transition (0..1): the "from" shape dissolves over [0, dissolveEnd], the "to" shape assembles over [assembleStart, 1] */
  dissolveEnd: .6,
  assembleStart: .4,
  heroDissolveEnd: .62, // hero overlaps more: doctor rises while the patient is half there
  heroAssembleStart: .32,
  waveSpread: 1.4, // stagger of the order-wave (0 = all at once)
  heroWaveSpread: 4.5, // hero: a narrow band of particles travels at a time, the rest stays a figure
  patientTilt: .42, // rad: raise the view onto the curled patient (~24deg)
  pointWorld: .019, // particle diameter (world units at shape scale 1, 65k points)
  ambientCount: { desktop: 1700, mobile: 650 },
  pointerRadius: .45,
  parallax: { x: .45, y: .28 },
  rippleSpeed: 1.25, // ndc units / s
  scrollParallax: .32,
  /** section shapes on narrow screens sit behind text, so they are faded to this strength */
  mobileShapeStrength: .3,
};
const FOV = 30;
const CAM_Z = 10;
const TRAIL = 6;
const RIPPLES = 4;
const TEXT_RECTS = 12;
/** Text blocks the scene recedes behind (fade + shrink). */
const TEXT_SELECTOR = ".hero-title, .hero-sub, .hero-actions, .block-head-copy, .rows, .steps, .faq, .closing-head h2, .closing-actions, .contact-list, .footer";

// Raw sRGB triplets: the ShaderMaterial writes colours straight to the canvas,
// so these must NOT go through THREE.Color (which converts hex to linear).
const srgb = (hex: string) => new THREE.Vector3(parseInt(hex.slice(1, 3), 16) / 255, parseInt(hex.slice(3, 5), 16) / 255, parseInt(hex.slice(5, 7), 16) / 255);
const PAPER = srgb("#f2f3f0");
const INK = srgb("#17201c");
const GREEN = srgb("#2f6b5e");
const TEAL = srgb("#1f9d8b");

const clamp = (v: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));
const easeInOut = (t: number) => (t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

export interface PageSceneOptions {
  container: HTMLElement;
  clouds: Partial<Record<ShapeKey, FigureCloud>> & { patient: FigureCloud; doctor: FigureCloud };
  count: number;
  reducedMotion?: boolean;
  mobile?: boolean;
}

interface Rect { left: number; top: number; width: number; height: number }
interface Station {
  key: ShapeKey | null;
  start: number; // absolute scroll px where the shape is complete
  end: number; // absolute scroll px where it starts to leave
  anchor: Rect | null;
  strength: number;
}
interface Slot { matrix: THREE.Matrix4; scale: number; strength: number; kind: number; on: number; tex: ShapeTextures | null }

/* ----------------------------------------------------------------- shaders -- */
const COMMON = /* glsl */ `
#define TRAIL ${TRAIL}
#define RIPPLES ${RIPPLES}
#define TEXT_RECTS ${TEXT_RECTS}
uniform float uTime;
uniform float uReduced;
uniform float uCamZ;
uniform vec2 uTan;            // tan(fov/2) * aspect, tan(fov/2)
uniform float uScrollPx;
uniform float uViewH;
uniform float uScrollParallax;
uniform float uSizeScale;     // device px per world unit at distance 1
uniform vec3 uCamPos;
uniform vec3 uTrail[TRAIL];
uniform float uTrailW[TRAIL];
uniform float uHover;
uniform float uPointerR;
uniform vec4 uRipple[RIPPLES]; // ndc.xy, start time, strength
uniform float uRippleSpeed;
uniform float uAspect;
uniform vec3 uPointerNdc;     // xy, on
uniform vec3 uPaper;
uniform vec3 uInk;
uniform vec3 uGreen;
uniform vec3 uTeal;
uniform vec4 uText[TEXT_RECTS]; // ndc xmin, ymin, xmax, ymax of text blocks on screen
uniform int uTextCount;
attribute vec4 aRand;
varying vec3 vColor;
varying float vShade;
varying float vAlpha;

// 1 behind a text block (with a soft margin), 0 in clear space.
float textMask(vec2 ndc) {
  float m = 0.0;
  for (int i = 0; i < TEXT_RECTS; i++) {
    if (i >= uTextCount) break;
    vec4 r = uText[i];
    float dx = max(max(r.x - ndc.x, ndc.x - r.z), 0.0) * uAspect;
    float dy = max(max(r.y - ndc.y, ndc.y - r.w), 0.0);
    m = max(m, 1.0 - smoothstep(0.0, 0.14, length(vec2(dx, dy))));
  }
  return m;
}

vec3 curl(vec3 p, float t) {
  const float k1 = 1.7;
  const float k2 = 2.3;
  float dzdy = -k2 * sin(k1 * p.x + t * 1.1) * sin(k2 * p.y);
  float dydz =  k1 * cos(k1 * p.z + t * 0.8) * cos(k2 * p.x);
  float dxdz = -k2 * sin(k1 * p.y + t) * sin(k2 * p.z);
  float dzdx =  k1 * cos(k1 * p.x + t * 1.1) * cos(k2 * p.y);
  float dydx = -k2 * sin(k1 * p.z + t * 0.8) * sin(k2 * p.x);
  float dxdy =  k1 * cos(k1 * p.y + t) * cos(k2 * p.z);
  return vec3(dzdy - dydz, dxdz - dzdx, dydx - dxdy);
}
vec3 flow(vec3 p, float t) { return curl(p, t) * 0.6 + curl(p * 2.1 + 3.7, t * 1.3) * 0.25; }
float ease(float t) { return t * t * (3.0 - 2.0 * t); }

// Ambient depth field: fills the view frustum, drifts on curl noise and
// scrolls with depth-dependent parallax (near moves faster than far).
vec3 ambientPos(vec4 r, float t) {
  float z = mix(-7.0, 1.2, pow(r.z, 0.85));
  float dist = uCamZ - z;
  float rate = uScrollParallax * uCamZ / dist;
  float ny = mod(r.y * 2.4 + (uScrollPx / uViewH) * 2.0 * rate * (1.0 - uReduced), 2.4) - 1.2;
  float nx = r.x * 2.4 - 1.2;
  vec3 p = vec3(nx * uTan.x * dist, ny * uTan.y * dist, z);
  p += flow(p * 0.35 + r.w * 4.0, t * 0.12) * 0.12 * (dist / uCamZ) * (1.0 - uReduced);
  return p;
}

vec3 pointerPush(vec3 w, out float stir) {
  stir = 0.0;
  if (uHover < 0.001) return w;
  vec3 disp = vec3(0.0);
  for (int i = 0; i < TRAIL; i++) {
    vec3 rd = uTrail[i];
    vec3 v = w - uCamPos;
    vec3 d = v - rd * dot(v, rd);
    float dist = length(d) + 1e-4;
    float f = 1.0 - smoothstep(0.0, uPointerR, dist);
    f *= f * uTrailW[i];
    vec3 nd = d / dist;
    disp += (nd * 0.8 + cross(rd, nd) * 0.6) * f;
    stir += f;
  }
  stir = clamp(stir * uHover, 0.0, 1.0);
  return w + disp * uPointerR * uHover * (0.85 + 0.3 * sin(uTime * 6.0 + aRand.w * 20.0));
}

// Screen-space shockwave rings from clicks: displace in view space, return lift.
float ripple(inout vec4 mv) {
  vec4 clip = projectionMatrix * mv;
  vec2 ndc = clip.xy / clip.w;
  float lift = 0.0;
  for (int i = 0; i < RIPPLES; i++) {
    vec4 r = uRipple[i];
    float age = uTime - r.z;
    if (r.w <= 0.0 || age < 0.0 || age > 3.5) continue;
    vec2 dv = (ndc - r.xy) * vec2(uAspect, 1.0);
    float d = length(dv) + 1e-4;
    float radius = age * uRippleSpeed;
    float x = (d - radius) / 0.11;
    float ring = exp(-x * x) * exp(-age * 1.15) * r.w;
    // a softer trailing wave behind the front
    float x2 = (d - radius * 0.62) / 0.16;
    ring += 0.35 * exp(-x2 * x2) * exp(-age * 1.6) * r.w;
    float depth = -mv.z;
    mv.xy += (dv / d) * vec2(1.0, 1.0) * ring * 0.055 * depth * (1.0 - uReduced);
    mv.z += ring * 0.35 * (1.0 - uReduced);
    lift += ring;
  }
  return clamp(lift, 0.0, 1.5);
}
`;

const SHAPE_VERTEX = /* glsl */ `
${COMMON}
uniform sampler2D uFromPos;
uniform sampler2D uFromNrm;
uniform sampler2D uFromCol;
uniform sampler2D uToPos;
uniform sampler2D uToNrm;
uniform sampler2D uToCol;
uniform mat4 uFromM;
uniform mat4 uToM;
uniform vec4 uFromInfo;   // scale, strength, kind, on
uniform vec4 uToInfo;
uniform float uDissolve;
uniform float uAssemble;
uniform float uIntro;
uniform float uLocalMix;
uniform float uLink;       // hero: one linked wave per particle, patient -> doctor
uniform vec2 uTravel;      // in-flight strength, in-flight tint amount
uniform vec4 uLocal;      // world centre xyz, scale
uniform float uSpread;
uniform float uPointWorld;
uniform float uCalm;       // narrow screens: section shapes drop the grazing-angle stipple

float wave(float g, float key, float jitter) {
  return clamp(g * (1.0 + uSpread + jitter) - key * uSpread - aRand.w * jitter, 0.0, 1.0);
}

void main() {
  int id = gl_VertexID;
  ivec2 uv = ivec2(id % ${TEX_WIDTH}, id / ${TEX_WIDTH});
  vec4 fp = texelFetch(uFromPos, uv, 0);
  vec4 fn = texelFetch(uFromNrm, uv, 0);
  vec3 fc = texelFetch(uFromCol, uv, 0).rgb;
  vec4 tp = texelFetch(uToPos, uv, 0);
  vec4 tn = texelFetch(uToNrm, uv, 0);
  vec3 tc = texelFetch(uToCol, uv, 0).rgb;
  vec3 nF = normalize(fn.xyz * 2.0 - 1.0);
  vec3 nT = normalize(tn.xyz * 2.0 - 1.0);
  float t = uTime;
  vec3 seed = aRand.xyz * 6.2831;

  // Idle life in local space: patient breathes + shivers, others breathe gently.
  float breath = sin(t * 1.55);
  float torso = smoothstep(0.25, 0.55, fp.w) * (1.0 - smoothstep(0.75, 0.95, fp.w));
  float shiver = pow(max(0.0, sin(t * 0.7)), 10.0) * torso * step(0.5, uFromInfo.z) * step(uFromInfo.z, 1.5);
  vec3 lF = fp.xyz + nF * (0.008 * breath * torso + 0.006 * fn.w * sin(t * 2.4)) * (1.0 - uReduced);
  lF.xy += vec2(sin(t * 37.0 + seed.x * 9.0), sin(t * 41.0 + seed.y * 9.0)) * 0.003 * shiver * (1.0 - uReduced);
  vec3 lT = tp.xyz + nT * 0.004 * sin(t * 1.2 + 0.6) * (1.0 - uReduced);

  vec3 wF = (uFromM * vec4(lF, 1.0)).xyz;
  vec3 wT = (uToM * vec4(lT, 1.0)).xyz;
  vec3 nwF = normalize(mat3(uFromM) * nF);
  vec3 nwT = normalize(mat3(uToM) * nT);

  vec3 amb = ambientPos(aRand, t);

  // Intro: ambient dust streams into the first shape, bottom first.
  float iL = ease(wave(uIntro, fp.w, 0.35));
  wF = mix(amb, wF, iL) + flow(wF * 0.6 + seed * 0.05, t * 0.4) * 0.25 * sin(3.14159 * iL) * (1.0 - uReduced);

  float dL = uFromInfo.w > 0.5 ? wave(uDissolve, fp.w, 0.25) : 1.0;
  float aL = uToInfo.w > 0.5 ? wave(uAssemble, tp.w, 0.2) : 0.0;
  float s = dL + aL * smoothstep(0.6, 1.0, dL);
  // Hero: each particle makes one trip patient -> doctor in a narrow band of the
  // scroll, so at any moment most particles are either still patient (head
  // side) or already doctor (feet up) — never one shapeless cloud.
  if (uLink > 0.5) s = 2.0 * wave(uDissolve, 0.5 * (fp.w + tp.w), 0.25);
  float bump = sin(1.5708 * clamp(s, 0.0, 2.0));
  bump *= bump;

  // Mid state: hero uses a local vortex that keeps a silhouette; between
  // sections particles join the ambient field.
  vec3 c = uLocal.xyz;
  // Swirl the particle's current figure (not a half-way mush) so a silhouette stays readable.
  vec3 lp = mix(wF, wT, smoothstep(0.7, 1.3, s)) - c;
  // Peel off: drift a little outward + up and orbit a short way around the
  // figure's axis, so the swirl hugs the silhouette instead of becoming a blob.
  float ang = (0.5 + 0.7 * aRand.x) * (s < 1.0 ? 1.0 : -1.0) + t * 0.25;
  float ca = cos(ang), sa = sin(ang);
  vec3 orbit = vec3(lp.x * ca - lp.z * sa, lp.y, lp.x * sa + lp.z * ca);
  vec3 vort = c + mix(lp, orbit, 0.55) * 1.12 + vec3(0.0, 0.18 * uLocal.w * aRand.y, 0.0);
  vort += flow(lp * 1.2 / max(uLocal.w, 0.01) + seed * 0.1, t * 0.5) * 0.05 * uLocal.w;
  vec3 mid = mix(amb, vort, uLocalMix);

  vec3 P = s < 1.0 ? mix(wF, mid, ease(s)) : mix(mid, wT, ease(s - 1.0));
  if (uLink > 0.5) {
    // Direct arc from the patient point to the doctor point, swinging out and
    // around the figure axis on the way.
    float h = ease(clamp(s * 0.5, 0.0, 1.0));
    vec3 straight = mix(wF, wT, h);
    vec3 rel = straight - c;
    float arc = sin(3.14159 * h);
    float a2 = arc * (0.5 + aRand.x * 0.8);
    vec3 swung = c + vec3(rel.x * cos(a2) - rel.z * sin(a2), rel.y, rel.x * sin(a2) + rel.z * cos(a2));
    vec3 outward = normalize(vec3(rel.x, 0.0, rel.z) + 1e-4);
    P = swung + (outward * (0.1 + 0.16 * aRand.y) + vec3(0.0, 0.1 * aRand.z, 0.0)) * arc * uLocal.w;
  }
  P += flow(P * 0.7 + seed * 0.08, t * 0.35) * 0.16 * bump * mix(1.0, uLocal.w, uLocalMix) * (1.0 - uReduced);
  // Hero: only a sparse subset stays visible in flight (the rest shrinks away
  // mid-trip and reappears on arrival). The visible ones scatter outward on
  // curl noise so the band between patient and doctor reads as loose dust,
  // never a dense patch.
  float flyKeep = step(aRand.z, 0.24);
  float flight = uLink * smoothstep(0.04, 0.5, bump);
  if (uLink > 0.5) {
    vec3 off = P - c;
    vec3 outv = normalize(vec3(off.x, 0.0, off.z) + 1e-4);
    P += (flow(P * 1.6 + seed * 0.2, t * 0.6) * 0.22 + outv * (0.06 + 0.18 * aRand.x)) * bump * uLocal.w * (1.0 - uReduced);
  }

  bool toSide = s >= 1.0;
  vec4 info = toSide ? uToInfo : uFromInfo;
  float vis = info.y;
  float travel = max(bump, 1.0 - iL);
  if (uReduced > 0.5) {
    // Reduced motion: no travel, a dithered cross-fade between the poses.
    P = toSide ? wT : wF;
    vis *= step(aRand.w, abs(1.0 - s));
    travel = 0.0;
  }

  float stir;
  vec3 world = pointerPush(P, stir);
  vec4 mv = viewMatrix * vec4(world, 1.0);
  float lift = ripple(mv);
  // Accent parts (calendar check, chat cross) sit a hair in front of the
  // surface they're printed on, so they're never interleaved with it.
  float kindNow = toSide ? uToInfo.z : uFromInfo.z;
  float accentPart = (toSide ? tn.w : fn.w) * step(2.5, kindNow) * step(kindNow, 3.5) * (1.0 - travel);
  // Pushed along the view ray (not view z) so the accent keeps its own screen
  // footprint instead of sliding off the hole it covers in the base surface.
  mv.xyz *= 1.0 - accentPart * 0.3 * (toSide ? uToInfo.x : uFromInfo.x) / max(length(mv.xyz), 1e-3);
  gl_Position = projectionMatrix * mv;

  // ---- light-background shading ------------------------------------------
  vec3 n = toSide ? nwT : nwF;
  // Clouds store linear albedo (see generate-figure-clouds.mjs); the page is sRGB.
  vec3 albedo = pow(toSide ? tc : fc, vec3(1.0 / 2.2));
  float emph = toSide ? tn.w : fn.w;
  float kind = info.z;
  vec3 viewDir = normalize(uCamPos - world);
  // Points whose surface faces away sit on the far side (or inside, e.g. the
  // body under the coat) and would show through gaps as dark specks. Once the
  // shape is formed they shrink/fade on a smooth ramp around dot = 0, so
  // silhouette particles (dot ~ 0) keep most of their size and the edge stays.
  float rawFacing = dot(n, viewDir);
  float cullAmt = (1.0 - clamp(bump * 4.0, 0.0, 1.0)) * smoothstep(0.98, 1.0, iL) * step(0.5, info.z);
  // Faded shapes (narrow screens, strength < 1) are a quiet backdrop: cull the
  // far side harder so it doesn't show through as grey dust.
  float faded = max(1.0 - smoothstep(0.4, 0.9, info.y), uCalm * step(2.5, info.z));
  float backKeep = mix(1.0, smoothstep(mix(-0.16, 0.05, faded), mix(0.06, 0.3, faded), rawFacing), cullAmt);
  if (rawFacing < 0.0) n = -n;
  vec3 keyDir = normalize(vec3(-0.5, 0.8, 0.55));
  float key = max(dot(n, keyDir), 0.0);
  float fill = max(dot(n, normalize(vec3(0.7, -0.2, 0.6))), 0.0);
  float facing = dot(n, viewDir);

  // Keep near-white albedo (coat, sheets) off the paper colour.
  vec3 base = mix(albedo, albedo * vec3(0.8, 0.85, 0.85), smoothstep(0.72, 0.98, dot(albedo, vec3(0.333))));
  vec3 lit = base * (0.62 + 0.5 * key + 0.1 * fill);
  lit *= 0.94 + 0.12 * aRand.y;                                         // subtle per-particle grain
  lit = mix(lit, uInk * 0.6 + base * 0.4, (1.0 - key) * 0.16);        // gentle shadow side
  float contour = pow(1.0 - clamp(abs(facing), 0.0, 1.0), 3.0);
  lit = mix(lit, uInk * 0.5 + base * 0.5, contour * 0.3);              // soft silhouette edge

  float pulse = 0.45 + 0.55 * pow(0.5 + 0.5 * sin(t * 2.4), 2.0);
  float pain = emph * pulse * step(0.5, kind) * step(kind, 1.5) * (1.0 - clamp(s, 0.0, 1.0)) * iL;
  lit = mix(lit, vec3(0.84, 0.2, 0.14), pain * 0.85);
  // kind 2: doctor (moving glint), 3: solid accent (calendar check, chat cross), 4: heart (beat)
  float formed = toSide ? clamp(s - 1.0, 0.0, 1.0) : 1.0 - clamp(s, 0.0, 1.0);
  float glintWave = pow(0.5 + 0.5 * sin(t * 1.6 - (toSide ? tp.y : fp.y) * 6.0), 3.0);
  float glint = emph * step(1.5, kind) * step(kind, 2.5) * (0.55 + 0.45 * glintWave) * formed;
  lit = mix(lit, uTeal, glint * 0.7);
  float accent = emph * step(2.5, kind) * step(kind, 3.5) * formed;
  lit = mix(lit, uTeal * (0.62 + 0.28 * key) + vec3(0.05) * glintWave, accent);
  float beat = emph * step(3.5, kind) * pow(max(0.0, sin(t * 2.6)), 10.0) * formed;
  lit = mix(lit, vec3(0.86, 0.28, 0.26), beat * 0.35);

  vec3 dust = mix(uGreen, uInk, 0.1 + 0.3 * aRand.y);
  lit = mix(lit, dust, clamp(travel * 1.2, 0.0, 1.0) * uTravel.y);
  lit = mix(lit, uGreen * 1.35, clamp(lift * 0.6 + stir * 0.35, 0.0, 0.8));

  // Opaque points; fading is done by blending toward the paper colour.
  float depthFade = clamp(1.0 - (-mv.z - uCamZ) * 0.06, 0.4, 1.0);
  // Recede behind text: formed shapes soften, in-flight dust nearly vanishes.
  float behindText = textMask(gl_Position.xy / gl_Position.w);
  // Shapeless stretches (e.g. FAQ): only a sparse sample stays visible.
  float keep = uTravel.x < 0.15 ? step(aRand.z, 0.3 + 0.7 * (1.0 - travel)) : 1.0;
  float strength = vis * keep * mix(1.0, uTravel.x, travel) * depthFade * (1.0 - behindText * mix(0.5, 0.92, travel)) * mix(0.55, 1.0, backKeep);
  vColor = mix(uPaper, lit, strength);
  vShade = 0.18 * (1.0 - travel);
  vAlpha = 1.0;

  float scale = toSide ? uToInfo.x : uFromInfo.x;
  if (s > 0.02 && s < 1.98) scale = mix(uFromInfo.x, uToInfo.x, clamp(s * 0.5, 0.0, 1.0));
  float size = uPointWorld * scale * (0.9 + 0.2 * aRand.w) * (1.0 + pain * 0.35 + glint * 0.3 + lift * 0.6) * mix(1.0, 0.45 + uTravel.x, travel)
    // Particle look: dense and solid face-on, smaller with visible gaps at grazing
    // angles and in shadow, so individual particles read along silhouettes.
    * mix(1.0, mix(0.5, 1.18, smoothstep(0.1, 0.85, facing)) * mix(0.82, 1.0, key), (1.0 - travel) * (1.0 - 0.6 * faded))
    * (1.0 - 0.3 * behindText)
    // back-face ramp (front-facing points grow a touch to close the gaps the culled ones leave)
    * backKeep * mix(1.0, 1.1, cullAmt * smoothstep(0.3, 0.9, facing))
    // narrow screens: slightly fuller dots on section shapes (fewer particles there)
    * (1.0 + 0.22 * uCalm * step(2.5, info.z) * (1.0 - travel))
    // hero in-flight thinning: kept dust stays smallish, the rest shrinks to nothing
    * mix(1.0, flyKeep * 0.72, flight);
  float px = size * uSizeScale / -mv.z;
  gl_PointSize = (strength < 0.03 || px < 0.6) ? 0.0 : max(1.0, px);
}
`;

const AMBIENT_VERTEX = /* glsl */ `
${COMMON}
uniform float uAmbientSize;
void main() {
  float t = uTime;
  vec3 P = ambientPos(aRand, t);
  float stir;
  vec3 world = pointerPush(P, stir);
  vec4 mv = viewMatrix * vec4(world, 1.0);
  // continuous soft ripple around the cursor
  vec4 clip0 = projectionMatrix * mv;
  vec2 ndc0 = clip0.xy / clip0.w;
  float dc = length((ndc0 - uPointerNdc.xy) * vec2(uAspect, 1.0));
  mv.z += sin(dc * 26.0 - t * 4.2) * 0.12 * exp(-dc * 3.5) * uPointerNdc.z * (1.0 - uReduced);
  float lift = ripple(mv);
  gl_Position = projectionMatrix * mv;
  float near = clamp((P.z + 7.0) / 8.2, 0.0, 1.0);
  vec3 tint = mix(uGreen, uInk, aRand.y * 0.6);
  float behindText = textMask(gl_Position.xy / gl_Position.w);
  float strength = (0.08 + 0.22 * near) * (0.7 + 0.3 * aRand.w) + lift * 0.4 + stir * 0.25 + exp(-dc * 5.0) * 0.12 * uPointerNdc.z;
  vColor = mix(tint, uGreen * 1.3, clamp(lift, 0.0, 1.0));
  vAlpha = clamp(strength, 0.0, 0.6) * (1.0 - 0.95 * behindText);
  vShade = 0.0;
  gl_PointSize = vAlpha < 0.01 ? 0.0 : max(1.0, uAmbientSize * (0.6 + 0.7 * aRand.x) * (1.0 + lift * 0.8) * uSizeScale / -mv.z);
}
`;

// Ambient dots: soft-edged and truly translucent (no depth writes).
const AMBIENT_FRAGMENT = /* glsl */ `
varying vec3 vColor;
varying float vAlpha;
void main() {
  vec2 c = gl_PointCoord - 0.5;
  float d = dot(c, c) * 4.0;
  float a = (1.0 - smoothstep(0.15, 1.0, d)) * vAlpha;
  if (a < 0.004) discard;
  gl_FragColor = vec4(vColor, a);
}
`;

const FRAGMENT = /* glsl */ `
varying vec3 vColor;
varying float vShade;
void main() {
  vec2 c = gl_PointCoord - 0.5;
  float d = dot(c, c);
  if (d > 0.25) discard;
  // a touch of spherical shading inside each dot
  gl_FragColor = vec4(vColor * (1.0 - vShade * d * 3.0), 1.0);
}
`;

/* ------------------------------------------------------------------ engine -- */
export class PageScene {
  private readonly container: HTMLElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(FOV, 1, .1, 60);
  private readonly shapes = new Map<ShapeKey, ShapeTextures>();
  private readonly shapeMat: THREE.ShaderMaterial;
  private readonly ambientMat: THREE.ShaderMaterial;
  private readonly shared: Record<string, THREE.IUniform>;
  private readonly points: THREE.Points;
  private readonly ambient: THREE.Points;
  private readonly count: number;
  private readonly reduced: boolean;
  private readonly mobile: boolean;
  private readonly from: Slot;
  private readonly to: Slot;

  private frame = 0;
  private running = false;
  private disposed = false;
  private lastTime = 0;
  private elapsed = 0;
  private introStart = -1;
  private scroll = -1;
  private vw = 1;
  private vh = 1;
  private needsRender = true;

  private readonly trail = Array.from({ length: TRAIL }, () => new THREE.Vector3(0, 0, -1));
  private readonly pointerDir = new THREE.Vector3(0, 0, -1);
  private readonly pointerNdc = new THREE.Vector2();
  private readonly parallax = new THREE.Vector2();
  private hoverTarget = 0;
  private dragging = false;
  private dragId = -1;
  private dragX = 0;
  private dragY = 0;
  private dragYaw = 0;
  private dragYawVel = 0;
  private dragPitch = 0;
  private dragPitchVel = 0;
  private hover = 0;
  private hasPointer = false;
  private ripples: THREE.Vector4[] = Array.from({ length: RIPPLES }, () => new THREE.Vector4(0, 0, -10, 0));
  private rippleNext = 0;

  private readonly tmpV = new THREE.Vector3();
  private readonly tmpQ = new THREE.Quaternion();
  private readonly tmpE = new THREE.Euler();
  private readonly tmpS = new THREE.Vector3();

  constructor(options: PageSceneOptions) {
    this.container = options.container;
    this.reduced = !!options.reducedMotion;
    this.mobile = !!options.mobile;
    this.count = options.count;

    this.renderer = new THREE.WebGLRenderer({ antialias: false, alpha: true, premultipliedAlpha: true, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setClearColor(0x000000, 0);
    const canvas = this.renderer.domElement;
    canvas.className = "scene-canvas";
    canvas.setAttribute("aria-hidden", "true");
    this.container.appendChild(canvas);

    for (const [key, cloud] of Object.entries(options.clouds) as [ShapeKey, FigureCloud][]) {
      this.shapes.set(key, createShapeTextures(cloud, this.count, hashKey(key)));
    }

    this.shared = {
      uTime: { value: 0 },
      uReduced: { value: this.reduced ? 1 : 0 },
      uCamZ: { value: CAM_Z },
      uTan: { value: new THREE.Vector2(1, 1) },
      uScrollPx: { value: 0 },
      uViewH: { value: 1 },
      uScrollParallax: { value: TUNING.scrollParallax },
      uSizeScale: { value: 1 },
      uCamPos: { value: new THREE.Vector3(0, 0, CAM_Z) },
      uTrail: { value: this.trail },
      uTrailW: { value: Array.from({ length: TRAIL }, (_, i) => 1 - i / (TRAIL + 1)) },
      uHover: { value: 0 },
      uPointerR: { value: TUNING.pointerRadius },
      uRipple: { value: this.ripples },
      uRippleSpeed: { value: TUNING.rippleSpeed },
      uAspect: { value: 1 },
      uPointerNdc: { value: new THREE.Vector3(0, 0, 0) },
      uPaper: { value: PAPER },
      uInk: { value: INK },
      uGreen: { value: GREEN },
      uTeal: { value: TEAL },
      uText: { value: Array.from({ length: TEXT_RECTS }, () => new THREE.Vector4()) },
      uTextCount: { value: 0 },
    };

    const patient = this.shapes.get("patient")!;
    this.from = { matrix: new THREE.Matrix4(), scale: 1, strength: 1, kind: 1, on: 1, tex: patient };
    this.to = { matrix: new THREE.Matrix4(), scale: 1, strength: 1, kind: 2, on: 1, tex: this.shapes.get("doctor")! };

    this.shapeMat = new THREE.ShaderMaterial({
      vertexShader: SHAPE_VERTEX,
      fragmentShader: FRAGMENT,
      uniforms: {
        ...this.shared,
        uFromPos: { value: patient.pos }, uFromNrm: { value: patient.nrm }, uFromCol: { value: patient.col },
        uToPos: { value: patient.pos }, uToNrm: { value: patient.nrm }, uToCol: { value: patient.col },
        uFromM: { value: this.from.matrix },
        uToM: { value: this.to.matrix },
        uFromInfo: { value: new THREE.Vector4(1, 1, 1, 1) },
        uToInfo: { value: new THREE.Vector4(1, 1, 2, 1) },
        uDissolve: { value: 0 },
        uAssemble: { value: 0 },
        uIntro: { value: this.reduced ? 1 : 0 },
        uLocalMix: { value: 1 },
        uLink: { value: 0 },
        uTravel: { value: new THREE.Vector2(.55, .55) },
        uLocal: { value: new THREE.Vector4(0, 0, 0, 1) },
        uSpread: { value: TUNING.waveSpread },
        uCalm: { value: 0 },
        uPointWorld: { value: TUNING.pointWorld * Math.pow(65536 / this.count, .5) },
      },
      depthTest: true,
      depthWrite: true,
    });
    this.ambientMat = new THREE.ShaderMaterial({
      vertexShader: AMBIENT_VERTEX,
      fragmentShader: AMBIENT_FRAGMENT,
      uniforms: { ...this.shared, uAmbientSize: { value: this.mobile ? .012 : .011 } },
      transparent: true,
      depthTest: true,
      depthWrite: false,
    });

    this.points = new THREE.Points(randomGeometry(this.count, 0x2545f491), this.shapeMat);
    this.points.frustumCulled = false;
    const ambientCount = this.mobile ? TUNING.ambientCount.mobile : TUNING.ambientCount.desktop;
    this.ambient = new THREE.Points(randomGeometry(ambientCount, 0x9e3779b9), this.ambientMat);
    this.ambient.frustumCulled = false;
    this.ambient.renderOrder = 1;
    this.scene.add(this.points, this.ambient);

    window.addEventListener("resize", this.onResize);
    window.addEventListener("scroll", this.onScroll, { passive: true });
    document.addEventListener("visibilitychange", this.updateRunning);
    if (!this.reduced) {
      window.addEventListener("pointermove", this.onPointerMove, { passive: true });
      window.addEventListener("pointerdown", this.onPointerDown, { passive: true });
      window.addEventListener("pointerup", this.onPointerUp, { passive: true });
      window.addEventListener("pointercancel", this.onPointerUp, { passive: true });
      document.documentElement.addEventListener("pointerleave", this.onPointerLeave);
      window.addEventListener("blur", this.onPointerLeave);
    }

    this.resize();
    this.step(0);
    this.renderer.render(this.scene, this.camera);
    this.updateRunning();
  }

  /** Replace a shape (e.g. a placeholder with the real cloud once fetched). */
  setShape(key: ShapeKey, cloud: FigureCloud) {
    if (this.disposed) return;
    const existing = this.shapes.get(key);
    if (existing) updateShapeTextures(existing, cloud, this.count, hashKey(key));
    else this.shapes.set(key, createShapeTextures(cloud, this.count, hashKey(key)));
    this.needsRender = true;
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    cancelAnimationFrame(this.frame);
    window.removeEventListener("resize", this.onResize);
    window.removeEventListener("scroll", this.onScroll);
    document.removeEventListener("visibilitychange", this.updateRunning);
    window.removeEventListener("pointermove", this.onPointerMove);
    window.removeEventListener("pointerdown", this.onPointerDown);
    window.removeEventListener("pointerup", this.onPointerUp);
    window.removeEventListener("pointercancel", this.onPointerUp);
    document.documentElement.removeEventListener("pointerleave", this.onPointerLeave);
    window.removeEventListener("blur", this.onPointerLeave);
    for (const s of this.shapes.values()) disposeShape(s);
    this.points.geometry.dispose();
    this.ambient.geometry.dispose();
    this.shapeMat.dispose();
    this.ambientMat.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }

  /* ------------------------------------------------------------ lifecycle -- */
  private updateRunning = () => {
    const should = !this.disposed && document.visibilityState !== "hidden";
    if (should === this.running) return;
    this.running = should;
    if (should) {
      this.lastTime = performance.now();
      this.frame = requestAnimationFrame(this.loop);
    } else cancelAnimationFrame(this.frame);
  };

  private loop = (now: number) => {
    if (!this.running) return;
    const dt = Math.min(.05, Math.max(0, (now - this.lastTime) / 1000));
    this.lastTime = now;
    // Reduced motion: render only when something changed.
    if (!this.reduced || this.needsRender) {
      this.needsRender = false;
      this.step(this.reduced ? 0 : dt);
      this.renderer.render(this.scene, this.camera);
    }
    this.frame = requestAnimationFrame(this.loop);
  };

  private onResize = () => { this.resize(); this.textQueryAge = Infinity; this.needsRender = true; };
  private onScroll = () => { this.needsRender = true; };

  private resize() {
    this.vw = Math.max(1, window.innerWidth);
    this.vh = Math.max(1, window.innerHeight);
    this.renderer.setSize(this.vw, this.vh, false);
    this.camera.aspect = this.vw / this.vh;
    this.camera.updateProjectionMatrix();
    const tanY = Math.tan(THREE.MathUtils.degToRad(FOV / 2));
    this.shared.uTan.value.set(tanY * this.camera.aspect, tanY);
    this.shared.uAspect.value = this.camera.aspect;
    this.shared.uViewH.value = this.vh;
    this.shared.uSizeScale.value = (this.vh * this.renderer.getPixelRatio()) / (2 * tanY);
  }

  /* ----------------------------------------------------------- choreography -- */
  private step(dt: number) {
    this.elapsed += dt;
    const t = this.elapsed;
    const u = this.shapeMat.uniforms;
    this.shared.uTime.value = t;

    if (!this.reduced) {
      if (this.introStart < 0 && dt > 0) this.introStart = t;
      u.uIntro.value = this.introStart < 0 ? 0 : clamp((t - this.introStart) / TUNING.introSeconds);
    }

    // Light inertia on scroll so wheel steps glide.
    const sy = window.scrollY;
    this.scroll = this.scroll < 0 || this.reduced || dt === 0 ? sy : this.scroll + (sy - this.scroll) * (1 - Math.exp(-dt * 12));
    this.shared.uScrollPx.value = this.scroll;

    this.updateDrag(dt);
    const stations = this.measureStations(sy);
    // Active segment: last station whose start has been reached.
    let i = 0;
    while (i < stations.length - 1 && this.scroll >= stations[i + 1].start) i++;
    const A = stations[i];
    const B = stations[i + 1] ?? null;
    const span = B ? Math.max(1, B.start - A.end) : 1;
    const seg = B ? clamp((this.scroll - A.end) / span) : 0;
    const isHero = A.key === "patient" && B?.key === "doctor";

    const dEnd = isHero ? TUNING.heroDissolveEnd : TUNING.dissolveEnd;
    const aStart = isHero ? TUNING.heroAssembleStart : TUNING.assembleStart;
    u.uSpread.value = isHero ? TUNING.heroWaveSpread : TUNING.waveSpread;
    u.uCalm.value = this.vw < 960 ? 1 : 0;
    u.uLink.value = isHero && !this.reduced ? 1 : 0;
    u.uDissolve.value = isHero && !this.reduced ? seg : clamp(seg / dEnd);
    u.uAssemble.value = B ? clamp((seg - aStart) / (1 - aStart)) : 0;

    // Hero: the whole stage turns 180deg while patient becomes doctor.
    const heroT = A.key === "patient" ? (B?.key === "doctor" ? seg : 0) : 1;
    const theta = this.reduced ? Math.PI * (heroT > .5 ? 1 : 0) : Math.PI * easeInOut(clamp(heroT / .95));

    this.fillSlot(this.from, A, t, theta, heroT);
    if (B) this.fillSlot(this.to, B, t, theta, heroT);
    else { this.to.on = 0; this.to.tex = this.from.tex; this.to.matrix.copy(this.from.matrix); }

    const fromTex = this.from.tex ?? this.shapes.get("patient")!;
    const toTex = this.to.tex ?? fromTex;
    u.uFromPos.value = fromTex.pos; u.uFromNrm.value = fromTex.nrm; u.uFromCol.value = fromTex.col;
    u.uToPos.value = toTex.pos; u.uToNrm.value = toTex.nrm; u.uToCol.value = toTex.col;
    u.uFromInfo.value.set(this.from.scale, this.from.strength, this.from.kind, this.from.on);
    u.uToInfo.value.set(this.to.scale, this.to.strength, this.to.kind, this.to.on);

    // Local vortex centre for the hero morph.
    // Hero: tight vortex, figure colours kept. Sections: a loose stream between
    // the two shapes (not a viewport-wide fog behind body text), fainter.
    const bothShapes = this.from.on && this.to.on;
    u.uLocalMix.value = isHero ? 1 : bothShapes ? .62 : 0;
    u.uTravel.value.set(isHero ? .5 : bothShapes ? .26 : .1, isHero ? .3 : 1);
    if (isHero || bothShapes) {
      this.tmpV.setFromMatrixPosition(this.from.matrix);
      const c2 = new THREE.Vector3().setFromMatrixPosition(this.to.matrix);
      this.tmpV.lerp(c2, .5);
      u.uLocal.value.set(this.tmpV.x, this.tmpV.y, this.tmpV.z, (this.from.scale + this.to.scale) / 2);
    }

    this.updateCamera(dt);
    this.updatePointer(dt);
    this.updateTextMask();
  }

  /** Station list with absolute scroll ranges and live anchor rects. */
  private measureStations(sy: number): Station[] {
    const vh = this.vh, vw = this.vw;
    const narrow = vw < 960;
    const list: Station[] = [];
    const abs = (r: DOMRect) => r.top + sy;
    const maxScroll = Math.max(0, document.documentElement.scrollHeight - vh);

    const track = document.querySelector<HTMLElement>(".hero-track");
    const frame = document.querySelector<HTMLElement>(".hero-stage .portrait-frame");
    if (track) {
      const tr = track.getBoundingClientRect();
      const dist = Math.max(1, tr.height - vh);
      const top = abs(tr);
      const anchor = frame ? toRect(frame.getBoundingClientRect()) : { left: vw * .55, top: vh * .15, width: vw * .4, height: vh * .7 };
      list.push({ key: "patient", start: -Infinity, end: top + TUNING.heroHoldPatient * dist, anchor, strength: 1 });
      list.push({ key: "doctor", start: top + TUNING.heroHoldDoctor * dist, end: top + dist + vh * .08, anchor, strength: 1 });
    }

    const sectionStation = (sel: string, key: ShapeKey | null) => {
      const el = document.querySelector<HTMLElement>(sel);
      if (!el) return;
      const r = el.getBoundingClientRect();
      let start = abs(r) - vh * .35, end = abs(r) + r.height - vh * .65;
      if (end < start) start = end = (start + end) / 2;
      let anchor: Rect | null = null;
      let strength = 1;
      if (key) {
        const side = this.sideAnchor(el, r, narrow);
        anchor = side.rect;
        strength = side.faded ? TUNING.mobileShapeStrength : 1;
      }
      list.push({ key, start, end, anchor, strength });
    };
    sectionStation("#care", "heart");
    sectionStation("#how", "calendar");
    sectionStation("#faq", null);
    const contact = document.querySelector<HTMLElement>("#contact");
    if (contact) {
      const r = contact.getBoundingClientRect();
      const side = this.sideAnchor(contact, r, narrow);
      const start = Math.min(abs(r) - vh * .45, maxScroll - 24);
      list.push({ key: "chat", start, end: Infinity, anchor: side.rect, strength: side.faded ? TUNING.mobileShapeStrength : 1 });
    }

    // Keep ranges ordered even if sections are short.
    for (let k = 1; k < list.length; k++) {
      const prev = list[k - 1];
      if (list[k].start < prev.end + 1) list[k].start = prev.end + 1;
      if (list[k].end < list[k].start) list[k].end = list[k].start;
    }
    return list;
  }

  /** Where a section's shape goes: the empty side opposite its text. */
  private sideAnchor(el: HTMLElement, r: DOMRect, narrow: boolean): { rect: Rect; faded: boolean } {
    const vw = this.vw, vh = this.vh;
    const visTop = Math.max(r.top, 0), visBottom = Math.min(r.bottom, vh);
    if (!narrow) {
      const head = el.querySelector<HTMLElement>(".block-head");
      if (head) {
        // Left column, below the (sticky) heading.
        const h = head.getBoundingClientRect();
        const top = Math.max(h.bottom + 28, r.top + 40);
        const bottom = Math.max(top + 220, Math.min(r.bottom, vh) - 36);
        return { rect: { left: h.left, top, width: h.width, height: bottom - top }, faded: false };
      }
      const title = el.querySelector<HTMLElement>("h2");
      const actionsEl = el.querySelector<HTMLElement>(".closing-actions");
      if (title && actionsEl) {
        // Right of the big closing headline. The h2 has scroll/pointer parallax,
        // so position from the steady .closing-actions row + the text's width.
        const a = actionsEl.getBoundingClientRect();
        const left = a.left + measureTextWidth(title) + 48;
        const right = vw - Math.max(24, vw * .05);
        if (right - left > 240) {
          const top = a.top - title.offsetHeight - 70;
          const bottom = Math.max(a.bottom + 20, top + 260);
          return { rect: { left, top, width: right - left, height: bottom - top }, faded: false };
        }
      }
    }
    // Narrow screens.
    const margin = Math.max(16, vw * .05);
    const actionsEl = el.querySelector<HTMLElement>(".closing-actions");
    if (narrow && actionsEl) {
      // Contact: use the free space beside / below the buttons so the bubble
      // never sits on them.
      let right = -Infinity, bottom = -Infinity;
      for (const c of Array.from(actionsEl.children)) {
        const cr = c.getBoundingClientRect();
        right = Math.max(right, cr.right);
        bottom = Math.max(bottom, cr.bottom);
      }
      const a = actionsEl.getBoundingClientRect();
      const left = right + 18, width = vw - margin - left;
      if (width >= 120) {
        return { rect: { left, top: a.top - 8, width, height: a.height + 16 }, faded: false };
      }
      const list = el.querySelector<HTMLElement>(".contact-list")?.getBoundingClientRect();
      const top = bottom + 16, h = Math.min(220, (list ? list.top : top + 200) - 16 - top);
      if (h >= 90) {
        const w = Math.min(vw - 2 * margin, h * 1.3);
        return { rect: { left: (vw - w) / 2, top, width: w, height: h }, faded: false };
      }
    }
    const headEl = narrow ? el.querySelector<HTMLElement>(".block-head") : null;
    if (headEl) {
      // Sections: a faded watermark on the right of the heading block, fully
      // inside the viewport (behind the cards, the gaps between the
      // translucent cards would stripe it).
      // Prefer the empty band above the heading, right of the outlined index
      // number: fully visible, clear of all text.
      const title = headEl.querySelector<HTMLElement>("h2")?.getBoundingClientRect();
      if (title) {
        const top = r.top + 8, bottom = title.top + 4;
        if (bottom - top >= 84) {
          const left = Math.max(vw * .44, vw - margin - (bottom - top) * 1.5);
          return { rect: { left, top, width: vw - margin - left, height: bottom - top }, faded: false };
        }
      }
      const h = headEl.getBoundingClientRect();
      const height = clamp(h.height, 150, vh * .3);
      const width = Math.min(vw * .55, height * 1.15);
      return { rect: { left: vw - margin - width, top: h.top + (h.height - height) / 2, width, height }, faded: true };
    }
    // No free column: centred in the viewport (fully on screen), faded behind text.
    const height = Math.min(vh * .36, Math.max(160, visBottom - visTop) * .7);
    const width = Math.min(vw - 2 * margin, height * 1.1);
    const cy = (visTop + visBottom) / 2;
    return { rect: { left: (vw - width) / 2, top: cy - height / 2, width, height }, faded: true };
  }

  private fillSlot(slot: Slot, st: Station, t: number, theta: number, heroT: number) {
    slot.on = st.key ? 1 : 0;
    slot.strength = st.strength;
    if (!st.key || !st.anchor) {
      slot.tex = null;
      slot.kind = 0;
      slot.scale = 1.2;
      return;
    }
    const tex = this.shapes.get(st.key) ?? null;
    slot.tex = tex;
    slot.kind = { patient: 1, doctor: 2, calendar: 3, chat: 3, heart: 4 }[st.key];
    const a = st.anchor;
    const tanY = Math.tan(THREE.MathUtils.degToRad(FOV / 2));
    const pxPerUnit = this.vh / (2 * CAM_Z * tanY);
    const ext = tex?.extent ?? new THREE.Vector3(2.4, 2.4, 2.4);
    const fill = st.key === "patient" || st.key === "doctor" ? .94 : .82;
    let scale = Math.min(a.width / Math.max(ext.x, .3), a.height / Math.max(ext.y, .3)) * fill / pxPerUnit;
    const cx = ((a.left + a.width / 2) / this.vw) * 2 - 1;
    const cy = -(((a.top + a.height / 2) / this.vh) * 2 - 1);
    const pos = this.tmpV.set(cx * tanY * this.camera.aspect * CAM_Z, cy * tanY * CAM_Z, 0);
    const still = this.reduced ? 0 : 1;

    let rx = 0, ry = 0, rz = 0;
    switch (st.key) {
      case "patient":
        rx = TUNING.patientTilt * (1 - easeInOut(clamp(heroT))) + this.dragPitch;
        ry = theta + Math.sin(t * .3) * .03 * still + this.dragYaw;
        break;
      case "doctor":
        rx = .04 + this.dragPitch;
        ry = theta - Math.PI + Math.sin(t * .45) * .07 * still + this.dragYaw;
        pos.y += Math.sin(t * .8) * .012 * scale * still;
        break;
      case "heart": {
        rx = .12;
        ry = Math.sin(t * .35) * .45 * still - .15;
        const beat = Math.pow(Math.max(0, Math.sin(t * 2.6)), 10);
        scale *= 1 + .035 * beat * still;
        break;
      }
      case "calendar":
        rx = -.12;
        ry = -.5 + Math.sin(t * .3) * .18 * still;
        rz = .03;
        break;
      case "chat":
        rx = .08;
        ry = .42 + Math.sin(t * .32) * .2 * still;
        rz = -.04;
        pos.y += Math.sin(t * .9) * .02 * scale * still;
        break;
    }
    this.tmpE.set(rx, ry, rz, "YXZ");
    this.tmpQ.setFromEuler(this.tmpE);
    slot.matrix.compose(pos, this.tmpQ, this.tmpS.setScalar(scale));
    slot.scale = scale;
  }

  private updateCamera(dt: number) {
    const k = dt > 0 ? 1 - Math.exp(-dt * 3) : 1;
    const target = this.reduced ? new THREE.Vector2() : this.pointerNdc;
    this.parallax.x += (target.x * (this.hasPointer ? 1 : 0) - this.parallax.x) * k;
    this.parallax.y += (target.y * (this.hasPointer ? 1 : 0) - this.parallax.y) * k;
    this.camera.position.set(this.parallax.x * TUNING.parallax.x, this.parallax.y * TUNING.parallax.y, CAM_Z);
    this.camera.lookAt(0, 0, 0);
    this.camera.updateMatrixWorld();
    this.shared.uCamPos.value.copy(this.camera.position);
  }

  private updatePointer(dt: number) {
    if (dt > 0) {
      const up = this.hoverTarget > this.hover ? 5 : 2.2;
      this.hover += (this.hoverTarget - this.hover) * (1 - Math.exp(-dt * up));
      const kHead = 1 - Math.exp(-dt * 20);
      const kTail = 1 - Math.exp(-dt * 9);
      this.trail[0].lerp(this.pointerDir, kHead).normalize();
      for (let i = 1; i < TRAIL; i++) this.trail[i].lerp(this.trail[i - 1], kTail).normalize();
    }
    this.shared.uHover.value = this.hover;
    this.shared.uPointerNdc.value.set(this.pointerNdc.x, this.pointerNdc.y, this.hover);
  }

  private readonly range = document.createRange();
  private textEls: HTMLElement[] = [];
  private textQueryAge = Infinity;

  /** Screen rects of visible text blocks, in NDC, for the shader's text mask. */
  private updateTextMask() {
    if (this.textQueryAge++ > 90) {
      this.textEls = Array.from(document.querySelectorAll<HTMLElement>(TEXT_SELECTOR));
      this.textQueryAge = 0;
    }
    const rects = this.shared.uText.value as THREE.Vector4[];
    let n = 0;
    for (const el of this.textEls) {
      if (n >= TEXT_RECTS) break;
      // Tight box around the actual text (block elements are often much wider).
      this.range.selectNodeContents(el);
      const r = this.range.getBoundingClientRect();
      if (r.bottom < 0 || r.top > this.vh || r.width === 0) continue;
      rects[n++].set((r.left / this.vw) * 2 - 1, 1 - (r.bottom / this.vh) * 2, (r.right / this.vw) * 2 - 1, 1 - (r.top / this.vh) * 2);
    }
    this.shared.uTextCount.value = n;
  }

  /* --------------------------------------------------------------- pointer -- */
  private toNdc(e: PointerEvent) {
    return new THREE.Vector2((e.clientX / this.vw) * 2 - 1, -(e.clientY / this.vh) * 2 + 1);
  }

  private onPointerMove = (e: PointerEvent) => {
    this.onDragMove(e);
    if (e.pointerType === "touch") return;
    const ndc = this.toNdc(e);
    this.pointerNdc.copy(ndc);
    this.pointerDir.set(ndc.x, ndc.y, .5).unproject(this.camera).sub(this.camera.position).normalize();
    if (!this.hasPointer) {
      for (const s of this.trail) s.copy(this.pointerDir);
      this.hasPointer = true;
    }
    this.hoverTarget = 1;
  };

  private onPointerLeave = () => {
    this.hoverTarget = 0;
    this.hasPointer = false;
  };

  private onPointerDown = (e: PointerEvent) => {
    if (e.button > 0) return;
    const ndc = this.toNdc(e);
    this.ripples[this.rippleNext].set(ndc.x, ndc.y, this.elapsed, 1);
    this.rippleNext = (this.rippleNext + 1) % RIPPLES;
    // Drag-to-rotate, hero figure only (inside the portrait box).
    const frame = document.querySelector<HTMLElement>(".hero-stage .portrait-frame");
    if (!frame || !e.clientX) return;
    const r = frame.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) return;
    this.dragging = true;
    this.dragId = e.pointerId;
    this.dragX = e.clientX;
    this.dragY = e.clientY;
    this.dragYawVel = this.dragPitchVel = 0;
    document.documentElement.dataset.sceneDragging = "true";
  };

  private onPointerUp = (e: PointerEvent) => {
    if (!this.dragging || e.pointerId !== this.dragId) return;
    this.dragging = false;
    this.dragYawVel = clamp(this.dragYawVel, -6, 6);
    delete document.documentElement.dataset.sceneDragging;
  };

  private onDragMove(e: PointerEvent) {
    if (!this.dragging || e.pointerId !== this.dragId) return;
    const dx = e.clientX - this.dragX, dy = e.clientY - this.dragY;
    this.dragX = e.clientX;
    this.dragY = e.clientY;
    const w = Math.max(320, this.vw * .35);
    this.dragYaw = clamp(this.dragYaw + (dx / w) * 3.2, -2.4, 2.4);
    this.dragPitch = clamp(this.dragPitch + (dy / w) * 1.4, -.45, .45);
    this.dragYawVel = (dx / w) * 3.2 * 60;
  }

  /** Damped spring back to the choreographed pose. */
  private updateDrag(dt: number) {
    if (this.dragging || dt <= 0) return;
    const K = 26, C = 2 * Math.sqrt(K) * .62;
    this.dragYawVel += (-K * this.dragYaw - C * this.dragYawVel) * dt;
    this.dragYaw += this.dragYawVel * dt;
    this.dragPitchVel += (-K * this.dragPitch - C * this.dragPitchVel) * dt;
    this.dragPitch += this.dragPitchVel * dt;
  }

  /** Test hook: fire a ripple at client coordinates. */
  rippleAt(clientX: number, clientY: number) {
    this.onPointerDown({ button: 0, clientX, clientY } as PointerEvent);
  }
}

/* ----------------------------------------------------------------- helpers -- */
function randomGeometry(count: number, seed: number) {
  let s = seed >>> 0;
  const rand = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
  const rnd = new Float32Array(count * 4);
  for (let i = 0; i < rnd.length; i++) rnd[i] = rand();
  const g = new THREE.BufferGeometry();
  // `position` only sets the draw count; the shader positions everything.
  g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(count * 3), 3));
  g.setAttribute("aRand", new THREE.BufferAttribute(rnd, 4));
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 100);
  return g;
}

function hashKey(key: string) {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619);
  return h >>> 0;
}

function toRect(r: DOMRect): Rect {
  return { left: r.left, top: r.top, width: r.width, height: r.height };
}

/** Width of an element's actual text (block elements are often wider). */
function measureTextWidth(el: HTMLElement) {
  const range = document.createRange();
  range.selectNodeContents(el);
  let l = Infinity, r = -Infinity;
  for (const rect of range.getClientRects()) { l = Math.min(l, rect.left); r = Math.max(r, rect.right); }
  return r > l ? r - l : el.getBoundingClientRect().width;
}

