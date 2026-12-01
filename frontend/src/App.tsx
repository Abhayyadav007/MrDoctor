import { ContactSection, FaqSection, HowItWorksSection, SiteFooter, SpecialtiesSection } from "./components/ClinicSections";
import { HeroMorph } from "./components/HeroMorph";
import { SiteHeader } from "./components/SiteHeader";
import { useRevealMotion } from "./motion/useRevealMotion";
import { SceneLayer } from "./scene/SceneLayer";

export interface AppProps {
  loginUrl?: string;
  signupUrl?: string;
}

export default function App({ loginUrl = "/accounts/login/" }: AppProps) {
  useRevealMotion();

  return (
    <div className="site">
      <SceneLayer />
      <a className="skip-link" href="#main-content">Skip to content</a>
      <SiteHeader loginUrl={loginUrl} />
      <main id="main-content">
        <HeroMorph loginUrl={loginUrl} />
        <SpecialtiesSection />
        <HowItWorksSection />
        <FaqSection />
        <ContactSection loginUrl={loginUrl} />
      </main>
      <SiteFooter loginUrl={loginUrl} />
    </div>
  );
}
