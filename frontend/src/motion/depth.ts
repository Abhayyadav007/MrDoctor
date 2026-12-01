/*
 * DOM depth effects: pointer parallax planes, 3D card tilt with specular
 * highlight + dynamic shadow, and material-style click ripples.
 *
 * Contract with markup/CSS (Motion block in styles.css):
 * - `[data-depth="N"]`  moves up to N px with the cursor via the `translate`
 *   property (composes with any `transform` set by GSAP or animations).
 * - `[data-tilt]`       card; JS writes `--tx/--ty` (-1..1) and `--gx/--gy`
 *   (glare position). CSS turns them into rotateX/rotateY, glare and shadow.
 *   `.is-tilting` is set while the pointer is over the card.
 * - `.fx`               clipping host inside a card for glare + ripples
 *   (the card itself must not clip, so its 3D children keep their depth).
 * - Ripples spawn on `.btn`, `[data-ripple]` and `[data-tilt]`.
 *
 * Everything runs after hydration and only touches inline styles/classes that
 * React does not manage, so SSR markup stays deterministic.
 */

type Cleanup = () => void;

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

export function setupDepth(): Cleanup {
  const cleanups: Cleanup[] = [];
  const reduceQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
  const fineQuery = window.matchMedia("(hover: hover) and (pointer: fine)");
  const reduced = () => reduceQuery.matches;
  const fine = () => fineQuery.matches;

  // --- Pointer parallax planes ---------------------------------------------
  const planes = Array.from(document.querySelectorAll<HTMLElement>("[data-depth]"))
    .map((el) => ({ el, depth: Number(el.dataset.depth) || 0 }));
  let targetX = 0, targetY = 0, curX = 0, curY = 0, parallaxFrame = 0;

  const paintPlanes = () => {
    curX = lerp(curX, targetX, 0.08);
    curY = lerp(curY, targetY, 0.08);
    for (const { el, depth } of planes) {
      el.style.translate = `${(-curX * depth).toFixed(2)}px ${(-curY * depth).toFixed(2)}px`;
    }
    const settled = Math.abs(curX - targetX) < 0.001 && Math.abs(curY - targetY) < 0.001;
    parallaxFrame = settled ? 0 : requestAnimationFrame(paintPlanes);
  };
  const onPointerMove = (event: PointerEvent) => {
    if (event.pointerType !== "mouse" || reduced() || !fine()) return;
    targetX = (event.clientX / window.innerWidth) * 2 - 1;
    targetY = (event.clientY / window.innerHeight) * 2 - 1;
    if (!parallaxFrame) parallaxFrame = requestAnimationFrame(paintPlanes);
  };
  if (planes.length) {
    window.addEventListener("pointermove", onPointerMove, { passive: true });
    cleanups.push(() => {
      window.removeEventListener("pointermove", onPointerMove);
      cancelAnimationFrame(parallaxFrame);
      for (const { el } of planes) el.style.removeProperty("translate");
    });
  }

  // --- Card tilt ---------------------------------------------------------------
  const cards = Array.from(document.querySelectorAll<HTMLElement>("[data-tilt]"));
  const setTilt = (el: HTMLElement, tx: number, ty: number, gx = 50, gy = 50) => {
    el.style.setProperty("--tx", tx.toFixed(3));
    el.style.setProperty("--ty", ty.toFixed(3));
    el.style.setProperty("--gx", `${gx.toFixed(1)}%`);
    el.style.setProperty("--gy", `${gy.toFixed(1)}%`);
  };
  const clearTilt = (el: HTMLElement) => {
    el.classList.remove("is-tilting");
    for (const prop of ["--tx", "--ty", "--gx", "--gy"]) el.style.removeProperty(prop);
  };

  for (const card of cards) {
    const onMove = (event: PointerEvent) => {
      if (event.pointerType !== "mouse" || reduced() || !fine()) return;
      const rect = card.getBoundingClientRect();
      const px = (event.clientX - rect.left) / rect.width;
      const py = (event.clientY - rect.top) / rect.height;
      card.classList.add("is-tilting");
      setTilt(card, px * 2 - 1, py * 2 - 1, px * 100, py * 100);
    };
    const onLeave = () => clearTilt(card);
    card.addEventListener("pointermove", onMove);
    card.addEventListener("pointerleave", onLeave);
    cleanups.push(() => {
      card.removeEventListener("pointermove", onMove);
      card.removeEventListener("pointerleave", onLeave);
      clearTilt(card);
    });
  }

  // Touch / coarse pointers: no hover tilt. Cards lean gently with their
  // position in the viewport as you scroll (gyro-free depth cue).
  let scrollFrame = 0;
  const paintScrollTilt = () => {
    scrollFrame = 0;
    if (fine() || reduced()) return;
    const vh = window.innerHeight;
    for (const card of cards) {
      const rect = card.getBoundingClientRect();
      if (rect.bottom < 0 || rect.top > vh) continue;
      const center = (rect.top + rect.height / 2) / vh; // 0 top .. 1 bottom
      card.style.setProperty("--tx", "0");
      card.style.setProperty("--ty", Math.max(-1, Math.min(1, (center - 0.5) * 1.6)).toFixed(3));
    }
  };
  const onScroll = () => { if (!scrollFrame) scrollFrame = requestAnimationFrame(paintScrollTilt); };
  window.addEventListener("scroll", onScroll, { passive: true });
  paintScrollTilt();
  cleanups.push(() => {
    window.removeEventListener("scroll", onScroll);
    cancelAnimationFrame(scrollFrame);
  });

  // --- Ripples -------------------------------------------------------------------
  const spawnRipple = (el: HTMLElement, clientX?: number, clientY?: number) => {
    const host = el.matches("[data-tilt]") ? el.querySelector<HTMLElement>(".fx") : el;
    if (!host) return;
    const rect = host.getBoundingClientRect();
    const x = clientX === undefined ? rect.width / 2 : clientX - rect.left;
    const y = clientY === undefined ? rect.height / 2 : clientY - rect.top;
    // Radius reaching the farthest corner from the press point.
    const radius = Math.hypot(Math.max(x, rect.width - x), Math.max(y, rect.height - y));
    const ripple = document.createElement("span");
    ripple.className = "ripple";
    ripple.setAttribute("aria-hidden", "true");
    ripple.style.width = ripple.style.height = `${radius * 2}px`;
    ripple.style.left = `${x - radius}px`;
    ripple.style.top = `${y - radius}px`;
    host.appendChild(ripple);
    const remove = () => ripple.remove();
    ripple.addEventListener("animationend", remove, { once: true });
    window.setTimeout(remove, 1200); // safety if animations are disabled
  };
  const rippleTarget = (target: EventTarget | null) =>
    (target as Element | null)?.closest<HTMLElement>(".btn, [data-ripple], [data-tilt]") ?? null;

  const onPointerDown = (event: PointerEvent) => {
    if (event.button !== 0) return;
    const el = rippleTarget(event.target);
    if (!el) return;
    // FAQ cards ripple only from their summary row, not the open answer.
    if (el instanceof HTMLDetailsElement && !(event.target as Element).closest("summary")) return;
    spawnRipple(el, event.clientX, event.clientY);
  };
  // Keyboard activation (Enter/Space) produces a click with detail 0.
  const onClick = (event: MouseEvent) => {
    if (event.detail !== 0) return;
    const el = rippleTarget(event.target);
    if (el) spawnRipple(el);
  };
  document.addEventListener("pointerdown", onPointerDown, { passive: true });
  document.addEventListener("click", onClick);
  cleanups.push(() => {
    document.removeEventListener("pointerdown", onPointerDown);
    document.removeEventListener("click", onClick);
  });

  return () => cleanups.forEach((fn) => fn());
}
