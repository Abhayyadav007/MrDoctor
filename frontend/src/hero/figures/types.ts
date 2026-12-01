// Shared contract between the figure sculptor (point-cloud generation) and the
// particle engine (rendering / choreography). Do not change field meanings
// without updating both sides.
//
// Coordinate system: Y up, +Z faces the camera, units ~ metres.
// Each cloud is centred on the origin (bounding-box centre), and its largest
// extent is normalised to 2.4 units (i.e. fits inside [-1.2, 1.2]).
//
// Patient: lying on an examination bed along the X axis, curled on their side
//          facing the camera, both hands pressed to the abdomen (stomach ache).
//          The bed + pillow are part of the cloud.
// Doctor:  standing, facing +Z, white coat, stethoscope round the neck.

export interface FigureCloud {
  count: number;
  /** xyz per point, length = count * 3 */
  positions: Float32Array;
  /** unit surface normal per point, length = count * 3 (used for lighting) */
  normals: Float32Array;
  /** linear-ish albedo rgb 0..1 per point, length = count * 3 */
  colors: Float32Array;
  /**
   * 0..1 per point, length = count.
   * Patient: 1 at the painful abdomen hotspot, falling to 0 a hand-width away.
   * Doctor:  1 on the stethoscope / chest badge, 0 elsewhere.
   * The engine uses it for a pulsing glow.
   */
  emphasis: Float32Array;
  /**
   * 0..1 per point, length = count. Normalised height along the figure's own
   * "assembly axis": 0 = first to assemble (feet / bed base), 1 = last (head).
   * The engine uses it to stagger dissolve/assemble waves.
   */
  order: Float32Array;
}

/** Binary file layout written by scripts/generate-figure-clouds.mjs:
 *  bytes 0..3   magic "PCLD"
 *  bytes 4..7   uint32 version (1)
 *  bytes 8..11  uint32 count
 *  bytes 12..35 float32 bboxMin xyz, bboxMax xyz (after normalisation)
 *  then, for each point (tightly packed, point-major):
 *    int16 x3   position, quantised over bbox (-32767..32767 -> min..max)
 *    int8  x3   normal * 127
 *    uint8 x3   colour * 255
 *    uint8      emphasis * 255
 *    uint8      order * 255
 *  (14 bytes per point total)
 */
export const FIGURE_URLS = {
  patient: "/static/clinic/figures/patient.pcld",
  doctor: "/static/clinic/figures/doctor.pcld",
} as const;

/** Round 2: the particle field continues down the page and re-forms into one
 *  shape per section. Same .pcld format and normalisation (largest extent 2.4),
 *  same point count as the figures (65,536). `order`: 0 = bottom -> 1 = top.
 *  `emphasis`: 1 on the "accent" part of the shape (see generator), else 0.
 *  - heart:    anatomical-leaning (not emoji) heart with aorta/vessels; section #care
 *  - calendar: a 3D desk calendar / appointment card with a check mark; section #how
 *  - chat:     a speech bubble with a medical cross inside; section #contact
 */
export const SECTION_SHAPE_URLS = {
  heart: "/static/clinic/figures/heart.pcld",
  calendar: "/static/clinic/figures/calendar.pcld",
  chat: "/static/clinic/figures/chat.pcld",
} as const;
