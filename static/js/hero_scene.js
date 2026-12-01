const hero = document.querySelector("[data-hero-scene]");
const canvas = document.querySelector("[data-hero-canvas]");
let sceneStarted = false;

const startHeroScene = async (event) => {
  if (sceneStarted || !hero || !canvas) return;
  sceneStarted = true;
  const reducedMotion = event?.detail?.reducedMotion
    || window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  try {
    const THREE = await import("https://cdn.jsdelivr.net/npm/three@0.165.0/build/three.module.js");
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(36, 1, 0.1, 40);
    camera.position.set(0, 0, 6);

    const renderer = new THREE.WebGLRenderer({
      canvas,
      alpha: true,
      antialias: !window.matchMedia("(max-width: 600px)").matches,
      powerPreference: "low-power",
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;

    scene.add(new THREE.AmbientLight(0x9ab8ff, 1.8));
    const keyLight = new THREE.PointLight(0x7ca3ff, 45, 15);
    keyLight.position.set(-2.2, 2.4, 3.2);
    scene.add(keyLight);
    const rimLight = new THREE.PointLight(0xff9f1c, 28, 12);
    rimLight.position.set(2.5, -1.5, 1.2);
    scene.add(rimLight);

    const object = new THREE.Group();
    scene.add(object);
    const segments = window.matchMedia("(max-width: 600px)").matches ? 84 : 144;
    const geometry = new THREE.TorusKnotGeometry(1.15, 0.31, segments, 12, 2, 3);
    const solidMaterial = new THREE.MeshPhysicalMaterial({
      color: 0x2f6bff,
      metalness: 0.75,
      roughness: 0.19,
      clearcoat: 1,
      clearcoatRoughness: 0.12,
      emissive: 0x07194c,
      emissiveIntensity: 0.8,
      transparent: true,
      opacity: reducedMotion ? 1 : 0,
    });
    const solidKnot = new THREE.Mesh(geometry, solidMaterial);
    object.add(solidKnot);

    const wireMaterial = new THREE.MeshBasicMaterial({
      color: 0x8db0ff,
      wireframe: true,
      transparent: true,
      opacity: reducedMotion ? 0 : 0.9,
    });
    const wireKnot = new THREE.Mesh(geometry, wireMaterial);
    wireKnot.scale.setScalar(1.004);
    object.add(wireKnot);

    const position = geometry.getAttribute("position");
    [0.08, 0.39, 0.72].forEach((ratio) => {
      const index = Math.floor(position.count * ratio);
      const nodeGeometry = new THREE.SphereGeometry(0.073, 14, 14);
      const nodeMaterial = new THREE.MeshStandardMaterial({
        color: 0xffad38,
        emissive: 0xff761c,
        emissiveIntensity: 2.4,
        metalness: 0.35,
        roughness: 0.22,
      });
      const node = new THREE.Mesh(nodeGeometry, nodeMaterial);
      node.position.fromBufferAttribute(position, index);
      object.add(node);
      const glow = new THREE.PointLight(0xff8126, 2.2, 1.2);
      glow.position.copy(node.position);
      object.add(glow);
    });

    const resize = () => {
      const bounds = hero.getBoundingClientRect();
      const width = Math.max(1, bounds.width);
      const height = Math.max(1, bounds.height);
      renderer.setSize(width, height, false);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
    };
    const resizeObserver = new ResizeObserver(resize);
    resizeObserver.observe(hero);
    resize();

    const pointer = { x: 0, y: 0 };
    const targetPointer = { x: 0, y: 0 };
    let isInView = true;
    let frame = 0;
    hero.addEventListener("pointermove", (moveEvent) => {
      const bounds = hero.getBoundingClientRect();
      targetPointer.x = ((moveEvent.clientX - bounds.left) / bounds.width - 0.5) * 0.8;
      targetPointer.y = ((moveEvent.clientY - bounds.top) / bounds.height - 0.5) * 0.65;
    }, { passive: true });
    hero.addEventListener("pointerleave", () => {
      targetPointer.x = 0;
      targetPointer.y = 0;
    }, { passive: true });

    const fallback = hero.querySelector(".hero-object-fallback");
    canvas.style.opacity = "1";
    fallback?.classList.add("materialized");
    const startTime = performance.now();
    const renderFrame = (now) => {
      const elapsed = (now - startTime) / 1000;
      const materialProgress = reducedMotion ? 1 : Math.min(1, elapsed / 1.15);
      solidMaterial.opacity = materialProgress;
      wireMaterial.opacity = 0.9 * (1 - materialProgress);
      pointer.x += (targetPointer.x - pointer.x) * 0.035;
      pointer.y += (targetPointer.y - pointer.y) * 0.035;
      object.rotation.y = (reducedMotion ? 0.2 : now * 0.00012) + pointer.x;
      object.rotation.x = (reducedMotion ? -0.1 : Math.sin(now * 0.00016) * 0.12) - pointer.y;
      object.rotation.z = Math.sin(now * 0.0001) * 0.08;
      renderer.render(scene, camera);
      if (!reducedMotion && isInView && !document.hidden) frame = requestAnimationFrame(renderFrame);
    };
    frame = requestAnimationFrame(renderFrame);
    const visibilityObserver = new IntersectionObserver(([entry]) => {
      isInView = entry.isIntersecting;
      if (isInView && !document.hidden && !reducedMotion && !frame) frame = requestAnimationFrame(renderFrame);
      if (!isInView && frame) {
        cancelAnimationFrame(frame);
        frame = 0;
      }
    }, { threshold: 0.02 });
    visibilityObserver.observe(hero);
    document.addEventListener("visibilitychange", () => {
      if (document.hidden && frame) {
        cancelAnimationFrame(frame);
        frame = 0;
      } else if (!document.hidden && isInView && !reducedMotion && !frame) {
        frame = requestAnimationFrame(renderFrame);
      }
    });
  } catch (error) {
    console.warn("The 3D hero could not load; using its CSS illustration instead.", error);
    hero.classList.add("scene-failed");
  }
};

window.addEventListener("landing:hero-visible", startHeroScene, { once: true });
if (document.documentElement.classList.contains("intro-complete")) {
  startHeroScene({ detail: { reducedMotion: true } });
}
