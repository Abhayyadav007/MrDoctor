# Clinic landing page — QA report

Date: 2026-12-01 · Method: headless Chrome (system Chrome via Playwright, WebGL through SwiftShader) against the real Django page (`runserver 127.0.0.1:8766`, `.venv`) after `npm run build`. Screenshots: `.playwright-mcp/qa-*.png`. Note: particle-fix was editing `PageScene.ts` concurrently; scene observations reflect whatever was on disk at build time.

## Summary

| # | Check | Result |
|---|-------|--------|
| 1 | Mobile 390×844 | **PASS** (minor scene notes) |
| 2 | prefers-reduced-motion | **PASS** |
| 3 | Console / hydration / assets | **PASS** |
| 4 | Desktop 1440×900 | **PASS** (1 bug fixed) |
| 5 | `tsc --noEmit` / Django tests | **PASS** (after fixing 1 stale test; was 1 failure) |

## Details

### 1. Mobile 390×844 — PASS
- No horizontal overflow: `scrollWidth == clientWidth == 390`, and no element extends past the viewport.
- Hero: patient-on-table figure renders crisply. Scrolling morphs it into the doctor, and the copy swaps to "Let's get you better." (`qa-mobile-hero.png`, `-hero-mid.png`, `-hero-doctor.png`).
- Text stays readable over particles in every section. Cards are opaque enough that the scene objects behind them don't hurt contrast.
- The figure takes up the top ~75% of the hero, so the "Book an appointment" CTA sits just above the fold (y≈800/844). It works, but there is no margin to spare.

### 2. prefers-reduced-motion — PASS
- All content is visible immediately (no hidden reveal states). 0 running CSS/WAAPI animations. Hero screenshots taken 1.5s apart are byte-identical, so nothing idles.
- The hero still shows the patient figure. Scroll-scrubbed morphing to the doctor still happens (user-driven, so acceptable). `html { scroll-behavior: auto }` is applied.
- Screenshots: `qa-reduced-*.png`.

### 3. Console errors & hydration — PASS
- Loaded `/` from Django on desktop, mobile and reduced-motion. Zero console errors, zero `pageerror`s, no React #418/#423/#425 or hydration warnings.
- Every `/static/clinic/` request returned 200: `clinic.css`, `clinic.js`, chunks (`PageScene`, `loadFigure`, `placeholder`, `placeholderShapes`, `types`) and `figures/{patient,doctor,heart,calendar,chat}.pcld`. No responses ≥400.
- The only console output is Chrome's `GL Driver Message … GPU stall due to ReadPixels` warnings. Nothing in `frontend/src` reads pixels back, so these come from Playwright's screenshot capture under SwiftShader, not from the app.

### 4. Desktop 1440×900 — PASS
- Header, hero (patient → doctor), What we treat (3D heart), How a visit works (3D calendar), Questions, contact (3D chat bubble), and footer all read as coherent and layered. Depth comes from the outlined index numerals behind headings, the tilt cards, and scene objects in the left column (`qa-desktop-*.png`, `qa-desktop-full.png`).
- **Fixed:** nav anchor jumps (`#care`, `#how`, `#faq`) put the section top under the 60px fixed header, which clipped the decorative "01/02/03" numerals (top = −13px). Added `scroll-padding-top: 64px` on `html` in `frontend/src/styles.css`. After the fix the numeral sits at top = 51px (`qa-desktop-navclick.png`).

### 5. Typecheck & tests — PASS
- `npx tsc --noEmit`: clean (exit 0), both before and after changes.
- `python manage.py test`: initially **1 failure out of 34**. `AllauthTests.test_public_homepage_shows_clinic_website_and_animated_intro` asserted `images/hero/patient.webp` / `doctor.webp`, which came from the earlier photo-morph hero. The current hero is a WebGL particle morph (`figures/*.pcld`) whose SSR markup only includes a labelled `<figure class="portrait">` and the `images/doctor-poster.svg` fallback. **Fixed** by replacing those two assertions with checks for the portrait figure, its aria-label and the poster fallback (`accounts/tests.py`). Now: **34/34 OK**.

## Changes made (uncommitted)
- `frontend/src/styles.css` — `scroll-padding-top: 64px` on `html`.
- `accounts/tests.py` — stale `.webp` hero assertions replaced with assertions on the current hero markup.
- Rebuilt `static/clinic/` + `templates/clinic_markup.html` via `npm run build`.

## Open issues for the scene (PageScene.ts — not touched)
1. **Mobile: section objects cut off at the right edge.** On 390px the heart, calendar and chat bubble sit about 50% behind the cards and run to/past the viewport's right edge, where the canvas clips them (`qa-mobile-care.png`, `qa-mobile-how.png`, `qa-mobile-footer.png`). Consider centring or shrinking them on narrow viewports, or fading them further.
2. **Mobile: chat bubble overlaps the "hello@clinic.example" button** in the contact section (left edge of the bubble crosses the button's right edge, `qa-mobile-footer.png`). It's purely visual, since the canvas is `aria-hidden` and doesn't take pointer input, but it looks crowded.
3. **Mobile: calendar particles look noisy/speckled** next to the desktop render, with scattered grey dust around its silhouette (`qa-mobile-how.png`).
4. **Mid-morph shape (both viewports):** while scrolling, the table collapses into a funnel/cone of grey particles under the patient before the doctor forms (`qa-mobile-hero-mid.png`). Probably intended, but it reads a little muddy. Worth a look if particle-fix is tuning the transition.
5. **Desktop: the Questions section has no scene object** in its left column, unlike Care (heart), How (calendar) and Contact (chat), so it feels emptier. Possibly intentional.
6. Build warning: the `PageScene` chunk is 502 kB minified (128 kB gzip), just over Vite's 500 kB warning limit. Not a bug.

Django server on :8766 stopped. Nothing committed.
