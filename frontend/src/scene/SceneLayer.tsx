import { useEffect, useRef } from "react";
import type { FigureCloud } from "../hero/figures/types";
import type { ShapeKey } from "./PageScene";
import "./scene.css";

// The sculptor's loader: a glob resolves to {} instead of failing the build if
// the file is ever missing.
const loaderModules = import.meta.glob<{ loadFigure: (url: string) => Promise<FigureCloud> }>("../hero/figures/loadFigure.ts");

function hasWebGL2() {
  try {
    return !!document.createElement("canvas").getContext("webgl2");
  } catch {
    return false;
  }
}

async function tryLoad(url: string): Promise<FigureCloud | null> {
  const load = loaderModules["../hero/figures/loadFigure.ts"];
  if (!load) return null;
  try {
    const { loadFigure } = await load();
    const cloud = await loadFigure(url);
    return cloud.count > 0 ? cloud : null;
  } catch (error) {
    console.warn(`[scene] ${url} unavailable, using placeholder`, error);
    return null;
  }
}

/**
 * Fixed, full-viewport particle layer behind the whole page. The markup is a
 * static empty div (identical on server and client); WebGL boots in an effect.
 */
export function SceneLayer() {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const root = document.documentElement;
    if (!hasWebGL2()) {
      root.dataset.scene = "fallback";
      return;
    }

    let cancelled = false;
    let scene: import("./PageScene").PageScene | null = null;
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const mobile = window.matchMedia("(max-width: 760px)").matches;
    const lowPower = (navigator.hardwareConcurrency || 8) <= 4;
    const count = mobile || lowPower ? 24576 : 65536;

    (async () => {
      try {
        const [{ PageScene }, { FIGURE_URLS, SECTION_SHAPE_URLS }, placeholders] = await Promise.all([
          import("./PageScene"),
          import("../hero/figures/types"),
          import("../hero/figures/placeholder"),
        ]);
        const [patient, doctor] = await Promise.all([tryLoad(FIGURE_URLS.patient), tryLoad(FIGURE_URLS.doctor)]);
        if (cancelled) return;
        const shapesMod = await import("./placeholderShapes");
        if (cancelled) return;
        scene = new PageScene({
          container: el,
          count,
          reducedMotion,
          mobile,
          clouds: {
            patient: patient ?? placeholders.placeholderPatient(count),
            doctor: doctor ?? placeholders.placeholderDoctor(count),
            heart: shapesMod.placeholderHeart(count),
            calendar: shapesMod.placeholderCalendar(count),
            chat: shapesMod.placeholderChat(count),
          },
        });
        root.dataset.scene = reducedMotion ? "reduced" : "live";
        el.dataset.source = patient && doctor ? "pcld" : "placeholder";
        if (import.meta.env.DEV) (window as unknown as { __scene?: unknown }).__scene = scene;

        // Section shapes: swap the placeholders for the sculpted clouds when they arrive.
        for (const key of Object.keys(SECTION_SHAPE_URLS) as (keyof typeof SECTION_SHAPE_URLS)[]) {
          tryLoad(SECTION_SHAPE_URLS[key]).then((cloud) => {
            if (cloud && scene && !cancelled) {
              scene.setShape(key as ShapeKey, cloud);
              el.dataset[key] = "pcld";
            }
          });
        }
      } catch (error) {
        console.warn("[scene] particle scene failed, showing fallback", error);
        if (!cancelled) root.dataset.scene = "fallback";
      }
    })();

    return () => {
      cancelled = true;
      scene?.dispose();
      scene = null;
      delete root.dataset.scene;
    };
  }, []);

  return <div className="scene-layer" ref={ref} aria-hidden="true" />;
}
