# Particle hero: finishing pass

Files changed: `frontend/src/scene/PageScene.ts`, `frontend/src/scene/scene.css` (nothing else).
`npx tsc --noEmit` passes. No build, no commit.

## Changes

1. **Back-facing specks**: replaced the hard `step(dot(n, viewDir), -0.08)` cull with a smooth ramp
   `backKeep = smoothstep(-0.16, 0.06, dot(n, viewDir))`. It shrinks point size and fades strength (to 55%),
   and points under 0.6 px are dropped. A silhouette point (dot ≈ 0) keeps ~70% of its size, so edges keep their particles.
   The ramp applies only once a shape is formed (not during intro or travel) and covers all shape kinds.
   Face-on points grow slightly (×1.18, plus ×1.1 while culling) to close the gaps the culled points leave.
2. **Mid-scroll blob (hero only)**: in flight, only ~24% of particles (`aRand.z < 0.24`) stay visible, at
   0.72× size. The rest shrink to nothing mid-trip and reappear as they land on the doctor. In-flight points also get an extra
   curl-noise and outward scatter, scaled by their per-particle travel (`bump`). So at p≈0.45 the band
   between patient and doctor is loose dust. The patient's upper body and the doctor's legs/shoes stay readable.
3. **Chat cross**:
   - It was a pale mint because `.closing-head::before`, a full-width radial paper scrim
     (80–93% paper) from `styles.css`, covered the bubble. That faded the bubble and cross to ~30%.
     `scene.css` now limits that scrim to the text column on screens ≥960px
     (`.closing .closing-head::before { right:auto; width:min(100%+128px, 900px) }`). FYI, qa: this is the one
     rule in my files that touches page chrome.
   - The accent depth offset now moves points along the view ray instead of view z. This removed a white sliver beside
     the cross, where it had slid off the hole it covers in the bubble surface.
   - Result: crisp deep-teal raised cross, shaded like the calendar's check mark.
4. **Drag-to-rotate**: no code change needed; verified (see below).
5. **Particle look**: kept. Silhouettes and shadow sides still show individual particles, and face-on surfaces are dense.

## Verification (headless Chrome via Playwright, 1440×900)
Screenshots are in `.playwright-mcp/`: `fix-before-*` (baseline), `fix-v1-*`, `fix-v2-*` (final).
- `fix-v2-p0/p0.3/p0.45/p0.7/p1.png`: no frame is a solid blob. p0.45 shows patient head/shoulders and the doctor's legs, with sparse dust between.
- `fix-v2-doczoom.png` vs `fix-before-doczoom.png`: fewer dark specks through the coat; trouser gaps slightly reduced.
  Grey dots between the legs are the coat's inner back panel (real front-facing geometry), not back faces.
- `fix-v2-contact.png`, `fix-v2-chatzoom.png`: teal cross, no sliver. `fix-v2-care.png` and `fix-v2-how.png` show no regression.
- Drag (mouse, inside the portrait frame): yaw reached 1.68 rad while held (`fix-v2-drag-held.png`). It returned to 0.007 rad
  1.8 s after release (`fix-v2-drag-released.png`); page scroll did not change. Dragging outside the frame does not start a drag.
- Touch (`hasTouch` context, CDP touch scroll gesture starting inside the frame): the page scrolled 0 → 401 px.
  No drag state was left behind (`dragging=false`, `data-scene-dragging` absent).

## Known leftovers
- Small paper-coloured gaps remain on large flat dark/grey surfaces (doctor's trousers, chat bubble, heart).
  These are sampling gaps between points, part of the particle look. Larger points would close them but start to look like clay.

## Mobile follow-up (390×844; desktop unchanged)

Files: `frontend/src/scene/PageScene.ts` only. `npx tsc --noEmit` passes. No build, no commit.

### Changes (all only when `vw < 960`)
1. **Clipped section shapes**
   - **Heart and calendar:** they now sit in the empty band above each section heading, right of the outlined "01"/"02"
     index (`sideAnchor`, narrow branch). They're fully inside the viewport, clear of all text, and at full strength.
     - I tried centring them behind the cards first. The gaps between the translucent cards striped them, so I dropped that.
     - If that band is under 84px tall, they fall back to a faded watermark right of the heading block, then a centred faded shape.
       Both fallbacks stay inside the viewport; the old fallback sat at `vw - width*0.92` and ran off the right edge.
   - **Chat bubble:** see 2.
2. **Bubble vs. "hello@clinic.example"**: on narrow screens the bubble is anchored in the free space right of the
   `.closing-actions` buttons (left = rightmost button + 18px, up to the viewport margin). It's full strength and no longer
   overlaps the buttons. If that space is under 120px wide, it falls back to the space below the buttons, above `.contact-list`.
3. **Calendar noise**: a new `uCalm` uniform (1 when `vw < 960`, 0 on desktop) applies to section shapes (kind ≥ 3) and to faded shapes:
   - grazing-angle shrink reduced by 60%, so there are fewer isolated dots on the back stand;
   - the back-face cull ramp moved forward to `smoothstep(0.05, 0.3)`, so the far side no longer shows through as grey dust;
   - section-shape dots are 22% larger, to make up for the mobile particle count (24,576).
4. **Hero mid-morph at 390px**: the earlier in-flight thinning already covers it. At p≈0.3 the table falls away as sparse dust.
   At p≈0.45 the patient's upper body and the doctor's legs are clear, with loose dust between. No grey funnel.

### Verification
Screenshots are in `.playwright-mcp/`: `fix-m-before-*` (baseline), `fix-m-final-*` (final), `fix-m-calendar-zoom.png` (3× crop).
- `fix-m-final-care-top.png` and `fix-m-final-how-top.png`: heart and calendar fully on screen, clear of text.
  As you scroll on, they move off the top together with their heading, like any other page content.
- `fix-m-final-contact.png`: bubble at x≈250–350 CSS px. The buttons end at x=213, so there's no overlap.
- `fix-m-final-p0.3.png` and `fix-m-final-p0.45.png`: no funnel or blob.
- Desktop regression (`fix-v3-*`, 1440×900): matches `fix-v2-*` (`uCalm` = 0, and desktop shapes are not faded).

### Leftover
- The bottom edge of the mobile calendar still shows light texture. That's where the heading's paper scrim
  (`.block-head::before`, `styles.css`) fades its pale page. It's minor; changing it would mean editing the scrim.
