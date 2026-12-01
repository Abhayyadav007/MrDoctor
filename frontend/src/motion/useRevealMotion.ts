import { useEffect, useLayoutEffect } from "react";
import { gsap } from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { setupDepth } from "./depth";

/*
 * Page-level motion, set up once from App after hydration.
 *
 * Contract with the markup/CSS (see the "Motion" block in styles.css):
 * - `html.js-motion` turns on the pre-reveal (hidden) states. Without JS the
 *   class is never added, so all content stays visible.
 * - `[data-reveal]` elements get `data-revealed` when they enter the viewport;
 *   CSS transitions do the actual animation (children stagger via `--i`).
 * - `[data-magnetic]` elements follow the pointer slightly.
 * - `[data-parallax]` elements drift with scroll (value = travel in px).
 * - FAQ `<details>` open/close is animated in height; native toggle without JS.
 */

const REVEAL_SELECTOR = "[data-reveal]";

export function useRevealMotion() {
  // Layout effect: flip the class before the hydrated commit is painted, so
  // below-the-fold content is already in its pre-reveal state when scrolled to.
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.classList.add("js-motion");
    return () => root.classList.remove("js-motion");
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    const reduceQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
    const reduced = () => reduceQuery.matches;
    const cleanups: Array<() => void> = [];

    // --- Reveals -------------------------------------------------------------
    const targets = Array.from(document.querySelectorAll<HTMLElement>(REVEAL_SELECTOR));
    const reveal = (el: HTMLElement) => { el.dataset.revealed = ""; };

    if (!("IntersectionObserver" in window)) {
      targets.forEach(reveal);
    } else {
      const observer = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            if (!entry.isIntersecting) continue;
            reveal(entry.target as HTMLElement);
            observer.unobserve(entry.target);
          }
        },
        { rootMargin: "0px 0px -12% 0px", threshold: 0.12 },
      );
      // Elements at the very end of the page (footer) may never cross the
      // shrunken root margin, so reveal whatever is left at the bottom.
      const onScrollEnd = () => {
        if (window.innerHeight + window.scrollY < document.documentElement.scrollHeight - 4) return;
        for (const el of targets) if (!("revealed" in el.dataset)) { reveal(el); observer.unobserve(el); }
      };
      window.addEventListener("scroll", onScrollEnd, { passive: true });
      cleanups.push(() => window.removeEventListener("scroll", onScrollEnd));
      for (const el of targets) {
        // Anything already scrolled past (e.g. reload mid-page) shows at once.
        if (el.getBoundingClientRect().bottom < 0) reveal(el);
        else observer.observe(el);
      }
      cleanups.push(() => observer.disconnect());
    }
    root.classList.add("motion-ready");
    cleanups.push(() => root.classList.remove("motion-ready"));

    // --- Magnetic buttons ----------------------------------------------------
    const finePointer = window.matchMedia("(hover: hover) and (pointer: fine)");
    for (const el of document.querySelectorAll<HTMLElement>("[data-magnetic]")) {
      const strength = 0.22;
      const onMove = (event: PointerEvent) => {
        if (reduced() || !finePointer.matches) return;
        const rect = el.getBoundingClientRect();
        const x = (event.clientX - (rect.left + rect.width / 2)) * strength;
        const y = (event.clientY - (rect.top + rect.height / 2)) * strength;
        el.style.setProperty("--mx", `${x.toFixed(2)}px`);
        el.style.setProperty("--my", `${y.toFixed(2)}px`);
      };
      const onLeave = () => {
        el.style.removeProperty("--mx");
        el.style.removeProperty("--my");
      };
      el.addEventListener("pointermove", onMove);
      el.addEventListener("pointerleave", onLeave);
      cleanups.push(() => {
        el.removeEventListener("pointermove", onMove);
        el.removeEventListener("pointerleave", onLeave);
        onLeave();
      });
    }

    // --- FAQ height ----------------------------------------------------------
    const onSummaryClick = (event: MouseEvent) => {
      const summary = (event.target as Element | null)?.closest<HTMLElement>(".faq-item > summary");
      const details = summary?.parentElement as HTMLDetailsElement | undefined;
      const body = details?.querySelector<HTMLElement>(".faq-body");
      if (!summary || !details || !body) return;
      event.preventDefault();

      gsap.killTweensOf(body);
      const duration = reduced() ? 0 : 0.45;
      if (!details.open || details.classList.contains("is-closing")) {
        details.classList.remove("is-closing");
        details.open = true;
        const from = body.getBoundingClientRect().height;
        gsap.fromTo(body,
          { height: details.dataset.animating ? from : 0, opacity: 0 },
          {
            height: "auto", opacity: 1, duration, ease: "power3.out",
            onStart: () => { details.dataset.animating = ""; },
            onComplete: () => { delete details.dataset.animating; gsap.set(body, { clearProps: "height,opacity" }); },
          });
      } else {
        details.classList.add("is-closing");
        gsap.to(body, {
          height: 0, opacity: 0, duration: duration * 0.8, ease: "power2.inOut",
          onStart: () => { details.dataset.animating = ""; },
          onComplete: () => {
            delete details.dataset.animating;
            details.open = false;
            details.classList.remove("is-closing");
            gsap.set(body, { clearProps: "height,opacity" });
          },
        });
      }
    };
    document.addEventListener("click", onSummaryClick);
    cleanups.push(() => document.removeEventListener("click", onSummaryClick));

    // --- Depth: pointer parallax planes, card tilt, ripples -----------------
    cleanups.push(setupDepth());

    // --- Parallax --------------------------------------------------------------
    gsap.registerPlugin(ScrollTrigger);
    const mm = gsap.matchMedia();
    mm.add("(prefers-reduced-motion: no-preference)", () => {
      for (const el of document.querySelectorAll<HTMLElement>("[data-parallax]")) {
        const travel = Number(el.dataset.parallax) || 40;
        gsap.fromTo(el, { y: travel }, {
          y: -travel,
          ease: "none",
          scrollTrigger: { trigger: el, start: "top bottom", end: "bottom top", scrub: 0.6 },
        });
      }
    });
    cleanups.push(() => mm.revert());

    // Fonts change line heights; keep trigger positions accurate.
    document.fonts?.ready.then(() => ScrollTrigger.refresh()).catch(() => undefined);

    return () => cleanups.forEach((fn) => fn());
  }, []);
}
