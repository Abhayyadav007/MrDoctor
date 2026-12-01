(() => {
  const config = window.LANDING_BUILD;
  const gsap = window.gsap;
  const MotionPathPlugin = window.MotionPathPlugin;
  const preloader = document.querySelector("[data-preloader]");
  const cursorOverlay = document.querySelector("[data-cursor-overlay]");
  const themeToggle = document.querySelector("[data-theme-toggle]");
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const isMobile = window.matchMedia("(max-width: 600px)").matches;
  const introAlreadySeen = document.documentElement.classList.contains("intro-seen");
  let preloaderTimeline;
  let finished = false;

  const syncThemeToggle = () => {
    if (!themeToggle) return;
    const isLight = document.documentElement.dataset.theme === "light";
    themeToggle.setAttribute("aria-pressed", String(isLight));
    themeToggle.setAttribute("aria-label", `Switch to ${isLight ? "dark" : "light"} mode`);
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", isLight ? "#f5f7fb" : "#0a0a0c");
  };
  syncThemeToggle();
  themeToggle?.addEventListener("click", () => {
    const nextTheme = document.documentElement.dataset.theme === "light" ? "dark" : "light";
    document.documentElement.dataset.theme = nextTheme;
    try {
      localStorage.setItem("caretrack-theme", nextTheme);
    } catch {
      // The toggle still works for this page when browser storage is unavailable.
    }
    syncThemeToggle();
  });

  const markIntroSeen = () => {
    document.documentElement.classList.add("intro-seen");
    try {
      localStorage.setItem("caretrack-landing-intro", "done");
    } catch {
      // The intro remains complete for this page when browser storage is unavailable.
    }
  };

  const showFinalPage = ({ useReducedMotion = false } = {}) => {
    if (gsap) {
      gsap.set(document.querySelectorAll("[data-build]"), {
        autoAlpha: 1,
        clearProps: "transform",
      });
      gsap.set(document.querySelectorAll(".type-char, .copy-line, .tag-chip, .live-status"), {
        autoAlpha: 1,
        clearProps: "transform,clipPath,textShadow",
      });
      gsap.set(document.querySelectorAll(".card-topline"), { scaleX: 1 });
      gsap.set(document.querySelectorAll("[data-scanline]"), { autoAlpha: 0 });
      gsap.set(document.querySelectorAll(".hero-canvas"), { autoAlpha: 1 });
    }
    if (preloader) preloader.hidden = true;
    if (cursorOverlay) {
      cursorOverlay.replaceChildren();
      cursorOverlay.hidden = true;
    }
    document.documentElement.classList.add("intro-complete");
    markIntroSeen();
    window.dispatchEvent(new CustomEvent("landing:hero-visible", {
      detail: { reducedMotion: useReducedMotion },
    }));
    finished = true;
  };

  if (!config || !gsap || !cursorOverlay) {
    window.setTimeout(() => showFinalPage(), 850);
    return;
  }

  if (introAlreadySeen) {
    showFinalPage({ useReducedMotion: reducedMotion });
    return;
  }

  if (reducedMotion) {
    window.setTimeout(() => showFinalPage({ useReducedMotion: true }), 500);
    return;
  }

  if (MotionPathPlugin) gsap.registerPlugin(MotionPathPlugin);
  const seededRandom = (seed) => {
    let value = seed >>> 0;
    return () => {
      value = (value * 1664525 + 1013904223) >>> 0;
      return value / 4294967296;
    };
  };
  const random = seededRandom(config.seed);
  const between = (min, max) => min + random() * (max - min);
  const cursorNodes = new Map();
  const activeCursorConfigs = config.cursors.slice(
    0,
    isMobile ? config.reducedCursorCount : config.cursors.length,
  );

  const pointerSvg = (fill = "#fff") => `
    <svg viewBox="0 0 24 30" aria-hidden="true">
      <path d="M2 1.5v21l5.8-5.3 4.1 9.1 4-1.8-4.1-9 8 .1L2 1.5Z"
        fill="${fill}" stroke="#111115" stroke-width="1.5" stroke-linejoin="round"/>
    </svg>`;

  // Cursor is a plain-JS component: configuration owns identity; this factory owns markup.
  const Cursor = ({ id, name, color, waypoints }) => {
    const element = document.createElement("div");
    element.className = "build-cursor";
    element.dataset.cursor = id;
    element.style.setProperty("--cursor-color", color);
    element.innerHTML = pointerSvg(color);
    cursorOverlay.appendChild(element);
    const selection = document.createElement("div");
    selection.className = "selection-box";
    selection.innerHTML = `<i class="handle handle-tl"></i><i class="handle handle-tr"></i>
      <i class="handle handle-bl"></i><i class="handle handle-br"></i><span>— × —</span>`;
    const guideX = document.createElement("i");
    guideX.className = "snap-guide snap-guide-x";
    const guideY = document.createElement("i");
    guideY.className = "snap-guide snap-guide-y";
    const ripple = document.createElement("div");
    ripple.className = "cursor-ripple";
    cursorOverlay.append(selection, guideX, guideY, ripple);
    const point = waypoints[0];
    gsap.set(element, {
      x: (point.x / 100) * window.innerWidth,
      y: (point.y / 100) * window.innerHeight,
      autoAlpha: 0,
    });
    return { element, id, name, color, waypoints, selection, guideX, guideY, ripple };
  };

  const createCursorPool = (prefix) => {
    const pool = new Map();
    activeCursorConfigs.forEach((cursorConfig) => {
      const instance = Cursor({ ...cursorConfig, id: `${prefix}-${cursorConfig.id}` });
      pool.set(cursorConfig.id, instance);
    });
    return pool;
  };
  const heroCursors = createCursorPool("hero");
  heroCursors.forEach((cursor, id) => cursorNodes.set(id, cursor));

  const particles = Array.from({ length: isMobile ? 5 : 10 }, (_, index) => {
    const particle = document.createElement("span");
    particle.className = "crosshair-particle";
    particle.setAttribute("aria-hidden", "true");
    particle.textContent = "+";
    particle.style.setProperty("--particle-color", Object.values(config.palette)[index % Object.keys(config.palette).length]);
    cursorOverlay.appendChild(particle);
    gsap.set(particle, { left: `${between(8, 92)}%`, top: `${between(15, 85)}%`, autoAlpha: 0 });
    return particle;
  });
  const targetFor = (key, scope = document) => {
    const selector = `[data-build="${key}"]`;
    return scope.nodeType === Node.ELEMENT_NODE && scope.matches(selector)
      ? scope
      : scope.querySelector(selector);
  };
  const centerOf = (element) => {
    const rect = element.getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  };

  const createSwarm = () => {
    const layer = document.querySelector("[data-swarm-layer]");
    if (!layer) return [];
    const count = isMobile ? 8 : config.preloaderCount;
    return Array.from({ length: count }, () => {
      const arrow = document.createElement("span");
      arrow.className = "swarm-arrow";
      arrow.innerHTML = pointerSvg();
      layer.appendChild(arrow);
      return {
        element: arrow,
        start: {
          x: between(20, window.innerWidth - 20),
          y: between(25, window.innerHeight - 25),
        },
        bend: { x: between(-100, 100), y: between(-80, 80) },
      };
    });
  };

  const runPreloader = () => {
    if (!preloader) {
      startIntro();
      return;
    }
    const swarm = createSwarm();
    const center = { x: window.innerWidth / 2, y: window.innerHeight / 2 };
    const progress = { value: 0 };
    const loadingPercent = document.querySelector("[data-loading-percent]");
    const loadingLabel = document.querySelector("[data-loading-label]");
    const loadingBar = document.querySelector("[data-loading-progress]");
    preloaderTimeline = gsap.timeline({
      onComplete: () => {
        preloader.hidden = true;
        startIntro();
      },
    });
    preloaderTimeline.to(progress, {
      value: 100,
      duration: 2.85,
      ease: "power1.inOut",
      onUpdate: () => {
        const value = Math.round(progress.value);
        if (loadingPercent) loadingPercent.textContent = `${String(value).padStart(2, "0")}%`;
        if (loadingLabel) {
          loadingLabel.textContent = value < 35
            ? "Preparing CareTrack"
            : value < 78
              ? "Aligning the moving parts"
              : "Almost ready";
        }
      },
    }, 0);
    if (loadingBar) {
      preloaderTimeline.to(loadingBar, {
        scaleX: 1,
        duration: 2.85,
        ease: "power1.inOut",
      }, 0);
    }
    swarm.forEach(({ element, start, bend }, index) => {
      gsap.set(element, { x: start.x, y: start.y, autoAlpha: 0.15 + random() * 0.65 });
      gsap.to(element, {
        x: `+=${between(-3, 3)}`,
        y: `+=${between(-3, 3)}`,
        duration: between(0.13, 0.25),
        repeat: -1,
        yoyo: true,
        ease: "sine.inOut",
      });
      const firstPath = MotionPathPlugin ? {
        motionPath: {
          path: [
            { x: start.x, y: start.y },
            { x: center.x + bend.x, y: center.y + bend.y },
            { x: center.x + between(-14, 14), y: center.y + between(-14, 14) },
          ],
          curviness: 1.45,
        },
      } : { x: center.x, y: center.y };
      preloaderTimeline.to(element, {
        ...firstPath,
        autoAlpha: 1,
        duration: 0.78 + (index % 4) * 0.045,
        ease: "power2.inOut",
        onStart: () => gsap.killTweensOf(element),
      }, 0.25 + (index % 6) * 0.025);

      const outbound = MotionPathPlugin ? {
        motionPath: {
          path: [
            { x: center.x, y: center.y },
            { x: center.x - bend.x * 0.35, y: center.y - bend.y * 0.35 },
            start,
          ],
          curviness: 1.35,
        },
      } : { x: start.x, y: start.y };
      preloaderTimeline.to(element, {
        ...outbound,
        autoAlpha: 0,
        duration: 0.66,
        ease: "power2.in",
      }, 1.68 + (index % 5) * 0.025);
    });
    preloaderTimeline.to(preloader, { autoAlpha: 0, duration: 0.45, ease: "power1.out" }, 2.75);
    preloaderTimeline.set(preloader, { display: "none" });
  };

  const splitTypeLines = (target) => {
    const lines = target.matches(".type-line")
      ? [target]
      : Array.from(target.querySelectorAll(".type-line"));
    lines.forEach((line) => {
      if (line.dataset.split === "true") return;
      const originalText = line.textContent;
      if (!line.hasAttribute("aria-label")) line.setAttribute("aria-label", originalText);
      const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
      const textNodes = [];
      while (walker.nextNode()) textNodes.push(walker.currentNode);
      textNodes.forEach((node) => {
        const fragment = document.createDocumentFragment();
        Array.from(node.textContent).forEach((character) => {
          const span = document.createElement("span");
          span.className = "type-char";
          span.setAttribute("aria-hidden", "true");
          span.textContent = character === " " ? "\u00a0" : character;
          fragment.appendChild(span);
        });
        node.replaceWith(fragment);
      });
      line.dataset.split = "true";
    });
    return lines.flatMap((line) => Array.from(line.querySelectorAll(".type-char")));
  };

  const reveal = (timeline, target, at, duration = 0.3) => {
    timeline.to(target, {
      autoAlpha: 1,
      y: 0,
      scale: 1,
      duration,
      ease: "back.out(1.25)",
    }, at);
  };

  const addCursorMove = (timeline, cursor, target, at, duration) => {
    if (!cursor || !target) return;
    const drift = { x: between(-26, 26), y: between(-22, 22) };
    const progress = { value: 0 };
    let start;
    timeline.to(progress, {
      value: 1,
      duration,
      ease: "sine.inOut",
      onStart: () => {
        start = {
          x: Number(gsap.getProperty(cursor.element, "x")) || cursor.waypoints[0].x * window.innerWidth / 100,
          y: Number(gsap.getProperty(cursor.element, "y")) || cursor.waypoints[0].y * window.innerHeight / 100,
        };
        gsap.set(cursor.element, { autoAlpha: 1 });
      },
      onUpdate: () => {
        if (!start) return;
        const end = centerOf(target);
        const p = progress.value;
        const control = {
          x: (start.x + end.x) / 2 + drift.x,
          y: (start.y + end.y) / 2 + drift.y,
        };
        const inverse = 1 - p;
        gsap.set(cursor.element, {
          x: inverse * inverse * start.x + 2 * inverse * p * control.x + p * p * end.x,
          y: inverse * inverse * start.y + 2 * inverse * p * control.y + p * p * end.y,
        });
      },
    }, at);
  };

  const addSelection = (timeline, target, cursor, at, duration = 0.38) => {
    if (!target || !cursor) return;
    const { selection, guideX, guideY, ripple } = cursor;
    const size = selection.querySelector("span");
    timeline.set(selection, { autoAlpha: 0 }, at);
    timeline.to(selection, {
      x: () => target.getBoundingClientRect().left,
      y: () => target.getBoundingClientRect().top,
      width: () => Math.max(12, target.getBoundingClientRect().width),
      height: () => Math.max(12, target.getBoundingClientRect().height),
      autoAlpha: 1,
      duration,
      ease: "power1.out",
      onStart: () => {
        const rect = target.getBoundingClientRect();
        if (size) size.textContent = `${Math.round(rect.width)} × ${Math.round(rect.height)}`;
      },
    }, at);
    timeline.set(guideX, {
      x: () => target.getBoundingClientRect().left + target.getBoundingClientRect().width / 2,
    }, at + duration * 0.55);
    timeline.set(guideY, {
      y: () => target.getBoundingClientRect().top + target.getBoundingClientRect().height / 2,
    }, at + duration * 0.55);
    [guideX, guideY].forEach((guide) => {
      timeline.fromTo(guide, { autoAlpha: 0 }, {
        autoAlpha: isMobile ? 0.45 : 0.85,
        duration: 0.08,
        repeat: 1,
        yoyo: true,
      }, at + duration * 0.55);
    });
    timeline.to(ripple, {
      x: () => centerOf(target).x - 12,
      y: () => centerOf(target).y - 12,
      autoAlpha: 0.75,
      scale: 0.55,
      duration: 0.08,
    }, at + duration);
    timeline.to(ripple, {
      autoAlpha: 0,
      scale: 1.8,
      duration: 0.3,
      ease: "power1.out",
    }, at + duration + 0.04);
    timeline.to(selection, { autoAlpha: 0, duration: 0.17 }, at + duration + 0.28);
  };

  const typeText = (timeline, target, at) => {
    if (!target.hasAttribute("aria-label")) target.setAttribute("aria-label", target.textContent.trim());
    const chars = splitTypeLines(target);
    const lines = target.matches(".type-line")
      ? [target]
      : Array.from(target.querySelectorAll(".type-line"));
    let cursor = at;
    lines.forEach((line) => {
      const lineChars = Array.from(line.querySelectorAll(".type-char"));
      if (!lineChars.length) return;
      timeline.to(lineChars, {
        autoAlpha: 1,
        duration: 0.015,
        stagger: { each: isMobile ? 0.018 : 0.027 },
        ease: "none",
      }, cursor);
      cursor += lineChars.length * (isMobile ? 0.018 : 0.027) + 0.1;
    });
    return Math.max(0.2, chars.length * (isMobile ? 0.018 : 0.027));
  };

  const glitchReveal = (timeline, target, at) => {
    const lines = target.querySelectorAll(".copy-line");
    const revealTargets = lines.length ? Array.from(lines) : [target];
    revealTargets.forEach((line, index) => {
      timeline.fromTo(line, {
        autoAlpha: 0,
        x: -7,
        clipPath: "inset(0 100% 0 0)",
      }, {
        autoAlpha: 1,
        x: 0,
        clipPath: "inset(0 0% 0 0)",
        duration: 0.24,
        ease: "power1.out",
      }, at + index * 0.11);
      timeline.fromTo(line, {
        textShadow: "-2px 0 #ff4255, 2px 0 #59ddff",
      }, {
        textShadow: "0 0 transparent",
        duration: 0.2,
      }, at + index * 0.11);
    });
    return revealTargets.length * 0.11 + 0.25;
  };

  const addAction = (timeline, item, scope, cursorPool = cursorNodes) => {
    const target = targetFor(item.target, scope);
    const cursor = cursorPool.get(item.cursor);
    if (!target || !cursor) return;

    addCursorMove(timeline, cursor, target, item.at, 0.42);
    addSelection(timeline, target, cursor, item.at + 0.36, 0.34);
    reveal(timeline, target, item.at + 0.67, 0.28);

    if (item.action === "type") {
      typeText(timeline, target, item.at + 0.76);
    } else if (item.action === "glitch") {
      glitchReveal(timeline, target, item.at + 0.78);
    } else if (item.action === "card") {
      const topLine = target.querySelector(".card-topline");
      const title = target.querySelector("h3");
      const chip = target.querySelector(".tag-chip");
      const status = target.querySelector(".live-status");
      const description = target.querySelector("p");
      if (topLine) timeline.to(topLine, { scaleX: 1, duration: 0.3, ease: "power2.out" }, item.at + 0.75);
      if (title) typeText(timeline, title, item.at + 0.82);
      if (description) glitchReveal(timeline, description, item.at + 1.35);
      if (chip) timeline.fromTo(chip, { autoAlpha: 0, y: -7, scale: 0.9 }, { autoAlpha: 1, y: 0, scale: 1, duration: 0.24 }, item.at + 1.65);
      if (status) timeline.fromTo(status, { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.2 }, item.at + 1.78);
    }
    if (item.target === "hero-object") {
      timeline.call(() => {
        window.dispatchEvent(new CustomEvent("landing:hero-visible"));
      }, [], item.at + 1.05);
    }
  };

  const initializeBuildStates = () => {
    gsap.set(document.querySelectorAll(".hero [data-build]"), {
      autoAlpha: 0,
      y: 18,
      scale: 0.985,
      transformOrigin: "50% 50%",
    });
    document.querySelectorAll(".hero .copy-line").forEach((line) => gsap.set(line, { autoAlpha: 0 }));
    cursorNodes.forEach(({ selection, guideX, guideY, ripple }) => {
      gsap.set([selection, guideX, guideY, ripple], { autoAlpha: 0 });
    });
    document.querySelectorAll(".hero-spark").forEach((spark) => gsap.set(spark, { autoAlpha: 0, scale: 0.5 }));
  };

  const buildHeroTimeline = () => {
    const hero = document.querySelector('[data-build-section="hero"]');
    if (!hero) {
      showFinalPage();
      return;
    }
    const timeline = gsap.timeline({ onComplete: () => showFinalPage() });
    config.heroOrder.forEach((item) => addAction(timeline, item, hero));
    timeline.to(".hero-spark", {
      autoAlpha: 0.85,
      scale: 1,
      duration: 0.3,
      stagger: 0.18,
      yoyo: true,
      repeat: 1,
    }, 3.1);
    timeline.to(".hero-spark", { autoAlpha: 0, duration: 0.2 }, 6.9);
    particles.forEach((particle, index) => {
      timeline.fromTo(particle, {
        autoAlpha: 0,
        y: 8,
        scale: 0.6,
      }, {
        autoAlpha: 0.78,
        y: -7,
        scale: 1,
        duration: 0.4,
        yoyo: true,
        repeat: 1,
        ease: "sine.inOut",
      }, 2.8 + (index % 5) * 0.32);
    });
    timeline.to(".page-ruler", { scaleX: 1, duration: 0.16, ease: "power1.inOut" }, 7.35);
    timeline.to(".page-ruler", { scaleX: 0, transformOrigin: "right center", duration: 0.16 }, 7.52);
    timeline.to(Array.from(cursorNodes.values(), (cursor) => cursor.element), {
      autoAlpha: 0,
      duration: 0.25,
    }, 8.05);
  };

  const startIntro = () => {
    if (finished) return;
    initializeBuildStates();
    buildHeroTimeline();
  };

  runPreloader();
})();
