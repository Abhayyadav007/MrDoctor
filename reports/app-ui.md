# App UI refresh: log-in pages and dashboards

Date: 2026-12-01 · Goal: make the Django app pages look like the same product as the landing page (`frontend/src/styles.css`, served at `/`).
Status: **done**. `python manage.py test`: **34/34 OK**. Nothing committed. No changes to `frontend/`, views, URLs, forms or auth behaviour.

## How it was checked
- Throwaway SQLite DB in the session scratchpad (`DATABASE_ENGINE=…sqlite3` set as an env override), then `migrate` + `seed_demo`. Added a superuser `qa-super` and an empty patient `qa-empty` for empty states. Postgres and `.env` were not touched.
- Logged-in pages were loaded with session cookies made by `Client.force_login`. Logged-out pages were loaded directly. The login error state was triggered by submitting wrong credentials.
- Headless Chrome at **1440×900** and **390×844**, full-page screenshots: `.playwright-mcp/ui-before-*.png` and `ui-after-*.png` (`-d` = desktop, `-m` = mobile, `-navopen-m` = mobile menu open).
- Automated checks on every page and viewport: horizontal overflow, visible all-caps text, console errors and HTTP ≥400. **After: zero findings on all 26 page/viewport combinations.**

Pages: login, login with error, signup, verification sent, allauth password reset, Django password reset, patient dashboard (with data and empty), profile, password change, doctor dashboard, admin dashboard, superuser dashboard.

## What changed

### Shared design (static/css/app.css, rewritten)
- **Tokens copied from the landing:** paper `#f2f3f0`, ink `#17201c`, one green `#2f6b5e`, 1px `#dadddb` lines, Bricolage Grotesque light for headings, Geist for body text. `--stone` (secondary text) is slightly darker than the landing's (`#5f6661`, 5.6:1 on paper) because the app uses more small grey text.
- **Bootstrap is restyled, not removed:** `--bs-*` variables, `.btn-primary/-success` look like the landing's `.btn-solid` (ink pill, green on hover), and `.btn-outline-*/.btn-light/.btn-secondary` look like `.btn-quiet` (1px line pill). `.btn-solid`/`.btn-quiet` also exist as classes. Navbar collapse, dropdowns and dismissible alerts still use Bootstrap's JS.
- **Removed:** gradients, background blobs and orbits, floating heart art, card shadows, hover lifts, the pulsing notification dot, tracked all-caps labels.
- **Out-of-scope templates** (cases, chat, payroll, workplace, appointments) keep their markup. Every class they use was restyled to the new tokens (chat bubbles, video call, pagination, tables, badges, cards, visit cards). Their eyebrow/kicker labels are still written in capitals in the HTML; CSS (`lowercase` + `::first-letter`) displays them in sentence case.

### Header and footer (templates/base.html)
- Removed the extra announcement bar above the header.
- The header now matches the landing: a ✚ CareTrack wordmark, plain text nav links with the hairline underline (the current page stays underlined), translucent paper with a 1px bottom line.
- Nav icons removed and "Team management" shortened to "Team". The superuser's 8 links now fit on one line at 1440px. **Before, the admin nav wrapped onto two lines.**
- The nav collapses below 1200px (`navbar-expand-xl`) instead of 992px. The open mobile menu is a list separated by 1px lines, with the current page marked by a green dot. Below it sit the bell, the avatar with name, and a "Log out" pill on one row. **Before, these were three tall boxes stacked on top of each other.**
- Logged-out header: "Log in" link + "Create account" solid pill. The brand links to `/` (the landing page for visitors, the dashboard when logged in).
- The footer matches the landing (© year CareTrack · emergency 911 line · privacy note).
- Added a skip link, `aria-label`s, `aria-current` on the active link, a labelled toggler and bell button, and a blank favicon. The favicon fixes the 404 that appeared on every page before.
- Header, main content and footer share one 1480px frame, so their left and right edges line up at every width.

### Log-in pages (account/login, signup, verification_sent)
- Two-column layout like the landing: a large light headline on the left ("Welcome back." / "Care that meets you where you are."), with a short intro and a list of points separated by 1px lines. The form sits on the right on a flat card with a 1px line.
- Errors: non-field errors appear in one quiet red box, and invalid fields get a red border and a message underneath. **Before, Django printed a bare `<ul class="errorlist">`.**
- "Remember Me" → "Remember me", "Sign in securely" → "Log in" (the landing's wording). The role switch from `login_role.js` still works, since the `id_role`/`id_login` IDs and labels are unchanged.
- **Google sign-in:** Google sign-in is disabled in this project, and the test suite asserts that "Google" does not appear on login or signup. No Google button is rendered, and `login_role.js` already handles the missing button safely.
- Verification sent: a plain notice page (sentence-case eyebrow, headline, body text, solid button). The text the tests check for is unchanged.

### allauth's own pages (new: templates/allauth/layouts/base.html)
- **Before: "Forgot your password?" opened allauth's default page, unstyled (Times font, a "Menu:" bullet list).** That page, reset-from-key, reset-done, logout confirm and any other allauth page this project doesn't override now extend `base.html` and get the app chrome. A `main_class` hook in `base.html` adds `.auth-simple`, which styles allauth's generic form markup.

### Dashboards (accounts/dashboard_patient, doctor, admin)
- Header: sentence-case eyebrow, large light headline, short sentence and buttons, with a 1px line underneath. The teal banner is gone.
- Stats: three columns, each with an ink top line, a grey label, a large light number and an underlined link. Icon tiles and tiny caps tags removed. On mobile they become compact rows.
- Panels: flat surface, 1px line, Bricolage headings, quiet "View all" link. Status pills are muted (green, amber or grey tint with a dot). Priority pills are outlined.
- Empty states: left-aligned heading, sentence and a quiet button. Icon tiles removed.
- Doctor dashboard: the filter selects get proper labels and wrap neatly. **Before, "All priorities" was cut off on mobile.** Approve/Decline are a solid and a quiet pill.
- Admin/superuser dashboard: Chart.js colours now come from the CSS tokens (ink, green and muted tints), with Geist font, a fixed chart height and no vertical grid lines. **Before, the doughnut was about 500px tall**, and the colours were teal and blue. A "No cases yet" message replaces empty charts. The superuser sees a "Superadmin" eyebrow and an extra "Add an admin" button.
- Patient eyebrow "YOUR HEALTH, IN ONE PLACE" → "Your health, in one place". `accounts/tests.py` was updated to assert the new string; this is the only test change.

### Password and profile pages (accounts/password_*, profile)
- Same flat form card with a light headline. Fields get labels linked to their inputs and red errors underneath. Help text is styled as a small list. Buttons are solid and quiet pills. Selects rendered with `form-control` get a proper chevron, and the file input is styled.
- "My profile" → "Your profile". "Sign in" → "Log in" throughout.

## Before → after
| Area | Before | After |
|---|---|---|
| Fonts | DM Sans / Manrope (allauth reset: Times) | Bricolage Grotesque light + Geist everywhere |
| Colour | Teal gradients, blue/teal charts | Paper/ink, one muted green, no gradients |
| Header | Announcement bar + logo tile + "PATIENT PORTAL" caps + icon nav. Admin nav wrapped at 1440px | ✚ CareTrack, text nav on one line, hairline underline on the current page |
| Mobile nav | Bell, profile and sign-out as stacked tall boxes | Separated list + one row of controls |
| All-caps labels | ~6 per page | 0 (checked automatically) |
| Login | Teal promo panel, card with heavy shadow | Landing-style headline + flat form card |
| Password reset (allauth) | Unstyled HTML | App chrome, styled form |
| Charts | ~500px doughnut, teal/blue | 280px, ink/green, Geist labels |
| Console | favicon 404 on every page | No errors |

## Notes and follow-ups (out of scope, not changed)
- Profile labels like "Dob" come from the model or form field names (forms were out of scope). Consider `verbose_name="Date of birth"`.
- Templates under cases/, chat/, payroll/, workplace/ and appointments/ still have capitalised kicker text and icon-heavy markup. CSS normalises the look, but their HTML is worth a pass of its own.
- The allauth reset page shows allauth's default copy ("Password Reset", "Reset My Password"), which is in title case. Overriding `account/password_reset.html` would bring it in line.
- `frontend/` (the landing page and particle scene) was not touched.

## Files
- Modified: `templates/base.html`, `static/css/app.css`, `templates/account/{login,signup,verification_sent}.html`, `templates/accounts/{dashboard_patient,dashboard_doctor,dashboard_admin,profile,password_change,password_change_done,password_reset,password_reset_done,password_reset_confirm,password_reset_complete}.html`, `accounts/tests.py` (one assertion string).
- Added: `templates/allauth/layouts/base.html`.
- Server on :8767 stopped. The throwaway SQLite DB is in the session scratchpad only.
