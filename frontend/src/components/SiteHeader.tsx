import { useEffect, useState } from "react";
import { content } from "../config/content.config";

export function SiteHeader({ loginUrl }: { loginUrl: string }) {
  // Starts false on both server and client (no hydration mismatch); the
  // condensed state is applied after mount once the page is scrolled.
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    let frame = 0;
    const update = () => {
      frame = 0;
      setScrolled(window.scrollY > 12);
    };
    const onScroll = () => { if (!frame) frame = requestAnimationFrame(update); };
    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      if (frame) cancelAnimationFrame(frame);
    };
  }, []);

  return (
    <header className="header" data-scrolled={scrolled ? "true" : "false"}>
      <a className="brand" href="#top" aria-label={`${content.clinicName} home`}>
        <span className="brand-mark" aria-hidden="true" />
        {content.clinicName}
      </a>
      <nav className="nav" aria-label="Main">
        <a className="nav-link" href="#care">Care</a>
        <a className="nav-link" href="#how">How it works</a>
        <a className="nav-link" href="#faq">Questions</a>
      </nav>
      <div className="header-end">
        <a className="nav-login nav-link" href={loginUrl}>Log in</a>
        <a className="btn btn-solid btn-sm" data-magnetic="" href={`${loginUrl}?next=%2Fappointments%2F`}><span className="btn-label">Book</span></a>
      </div>
    </header>
  );
}
