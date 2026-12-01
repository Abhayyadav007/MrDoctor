import { useEffect, useRef } from "react";
import { content } from "../config/content.config";

const clamp = (value: number, min = 0, max = 1) => Math.min(max, Math.max(min, value));
const smooth = (t: number) => t * t * (3 - 2 * t);
const easeInOut = (t: number) => (t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

interface HeroMorphProps {
  loginUrl: string;
}

export function HeroMorph({ loginUrl }: HeroMorphProps) {
  const trackRef = useRef<HTMLElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const track = trackRef.current;
    const stage = stageRef.current;
    if (!track || !stage) return;

    let frame = 0;
    let current = -1;
    let target = 0;

    const measure = () => {
      const rect = track.getBoundingClientRect();
      const distance = Math.max(1, rect.height - window.innerHeight);
      target = clamp(-rect.top / distance);
    };

    const paint = (p: number) => {
      // Copy + rail follow the same window as the particle morph (src/scene).
      const t = easeInOut(clamp((p - .12) / .66));

      const s = stage.style;
      s.setProperty("--p", p.toFixed(4));
      s.setProperty("--t", t.toFixed(4));
      s.setProperty("--copy-a", smooth(clamp((.58 - t) / .38)).toFixed(3));
      s.setProperty("--copy-b", smooth(clamp((t - .42) / .38)).toFixed(3));
      s.setProperty("--intro", smooth(clamp(1 - p * 8)).toFixed(3));
      stage.dataset.state = t > .5 ? "doctor" : "patient";
    };

    const tick = () => {
      frame = 0;
      // Light inertia so wheel steps glide instead of snapping.
      const next = current < 0 ? target : current + (target - current) * .18;
      if (Math.abs(next - current) > .0004) {
        current = Math.abs(next - target) < .0005 ? target : next;
        paint(current);
      }
      if (current !== target) frame = requestAnimationFrame(tick);
    };

    const onScroll = () => {
      measure();
      if (!frame) frame = requestAnimationFrame(tick);
    };

    measure();
    paint(target);
    current = target;
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      if (frame) cancelAnimationFrame(frame);
    };
  }, []);

  const { patient, doctor } = content.hero;

  return (
    <section className="hero-track" id="top" ref={trackRef} aria-label="Introduction">
      <div className="hero-stage" ref={stageRef} data-state="patient">
        <div className="hero-copy" data-depth="8">
          <h1 className="hero-title">
            <span className="hero-line hero-line-a">{patient.headline}</span>
            <span className="hero-line hero-line-b" aria-hidden="true">{doctor.headline}</span>
          </h1>
          <div className="hero-sub">
            <p className="hero-sub-a">{patient.body}</p>
            <p className="hero-sub-b">{doctor.body}</p>
          </div>
          <div className="hero-actions">
            <a className="btn btn-solid" href={`${loginUrl}?next=%2Fappointments%2F`}>Book an appointment</a>
            <a className="btn btn-quiet" href={loginUrl}>Log in</a>
          </div>
        </div>

        <figure className="portrait" role="img" aria-label="A patient doubled over with a stomach ache dissolves into particles that reform as a doctor">
          {/* The particle figure is drawn here by the fixed page scene. */}
          <div className="portrait-frame">
            <div className="portrait-fallback" aria-hidden="true">
              <img src="/static/clinic/images/doctor-poster.svg" alt="" width={360} height={460} loading="lazy" decoding="async" />
            </div>
          </div>
          <figcaption className="rail" aria-hidden="true">
            <span className="rail-label rail-label-a">Patient</span>
            <span className="rail-bar"><i /></span>
            <span className="rail-label rail-label-b">Doctor</span>
          </figcaption>
        </figure>

        <p className="hero-hint" aria-hidden="true">Scroll</p>
      </div>
    </section>
  );
}
