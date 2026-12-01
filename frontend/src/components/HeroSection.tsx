import { useState, type FormEvent } from "react";
import { content, type Audience } from "../config/content.config";
import { TypeLine } from "./TypeLine";

interface HeroSectionProps {
  audience: Audience;
}

export function HeroSection({ audience }: HeroSectionProps) {
  const [formMessage, setFormMessage] = useState("");
  const copy = content.audience[audience];
  const headline = copy.headline;

  const handleSearch = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFormMessage("Search preview only — connect a secure clinic service to enable booking.");
  };

  return (
    <section className="hero-section" id="top" data-choreography-section="hero">
      <div className="hero-grid" aria-hidden="true" />
      <div className="hero-layout">
        <div className="hero-copy">
          <p className="eyebrow" data-build="hero-eyebrow"><i />{copy.eyebrow}</p>
          <h1 className="hero-heading" data-build="hero-headline">
            <span className="hero-heading-copy">
              <TypeLine text={headline[0]} />
              <TypeLine text={headline[1]} muted />
            </span>
          </h1>
          <p className="hero-description" data-build="hero-description">{copy.description}</p>
          <form className="appointment-search" id="appointment-search" onSubmit={handleSearch} data-build="hero-search">
            <label htmlFor="care-search">{copy.searchLabel}</label>
            <div className="search-control">
              <span aria-hidden="true">⌕</span>
              <input id="care-search" name="care-search" type="search" placeholder={copy.searchPlaceholder} />
              <button className="button button-primary ripple-target" type="submit">{copy.searchButton}</button>
            </div>
            <small>Demo only. Do not enter personal or health information.</small>
            <span className="form-message" aria-live="polite">{formMessage}</span>
          </form>
          <div className="hero-actions" data-build="hero-cta">
            <a className="button button-primary button-large ripple-target" href={audience === "patient" ? "#appointment-search" : "#contact"}>
              {copy.primaryCta}<span aria-hidden="true">↗</span>
            </a>
            <a className="text-link" href={audience === "patient" ? "#specialties" : "#contact"}>
              {copy.secondaryCta}<span aria-hidden="true">→</span>
            </a>
          </div>
          <div className="hero-benefits" aria-label="Care tools">
            {copy.benefits.map((benefit) => <span key={benefit}><i />{benefit}</span>)}
          </div>
        </div>
        <div className="hero-art-wrap" data-build="hero-visual">
          <div className="hero-art-frame">
            <div className="hero-scene" role="img" aria-label="Clinic care illustration">
              <div className="hero-poster is-visible" aria-hidden="true">
                <img src="/static/clinic/images/doctor-poster.svg" alt="" />
              </div>
            </div>
            <div className="hero-art-label hero-art-label-top"><i />CLINIC / CARE NETWORK</div>
            <div className="hero-art-label hero-art-label-bottom">MADE FOR PEOPLE, BUILT FOR CARE</div>
            <span className="hero-cross hero-cross-one" aria-hidden="true">+</span>
            <span className="hero-cross hero-cross-two" aria-hidden="true">+</span>
          </div>
          <div className="hero-note">
            <span className="note-icon">✳</span>
            <span><b>One connected care space</b><small>Appointments, people, and next steps.</small></span>
            <span className="note-arrow">↗</span>
          </div>
        </div>
      </div>
      <div className="hero-bottom">
        <span className="mono-label"><i />THOUGHTFUL CARE, MADE SIMPLE</span>
        <a href="#specialties">Scroll to explore <span aria-hidden="true">↓</span></a>
        <span className="mono-label">01 / 09</span>
      </div>
    </section>
  );
}
