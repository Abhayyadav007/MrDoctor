import { content } from "../config/content.config";
import { SplitWords, stagger } from "../motion/SplitWords";

/** Clipping layer inside a tilt card for the specular glare and ripples. */
function CardFx() {
  return <span className="fx" aria-hidden="true"><span className="glare" /></span>;
}

function BlockHead({ id, index, title, lede }: { id: string; index: string; title: string; lede: string }) {
  return (
    <div className="block-head" data-reveal="head">
      <span className="block-index" aria-hidden="true" data-depth="-16">{index}</span>
      <div className="block-head-copy" data-depth="9">
        <h2 id={id}><SplitWords text={title} /></h2>
        <p className="reveal-fade" style={stagger(title.split(" ").length)}>{lede}</p>
      </div>
    </div>
  );
}

export function SpecialtiesSection() {
  return (
    <section className="block" id="care" aria-labelledby="care-title">
      <BlockHead id="care-title" index="01" title="What we treat" lede="Start with what’s bothering you. We’ll take it from there." />
      <ul className="rows" data-reveal="list">
        {content.specialties.map((item, index) => (
          <li className="row" key={item.id} style={stagger(index)} data-tilt="">
            <CardFx />
            <h3 className="layer layer-front">{item.title}</h3>
            <p className="layer layer-back">{item.description}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function HowItWorksSection() {
  return (
    <section className="block" id="how" aria-labelledby="how-title">
      <BlockHead id="how-title" index="02" title="How a visit works" lede="Four steps from the first question to feeling like yourself again." />
      <ol className="steps" data-reveal="list">
        {content.steps.map((step, index) => (
          <li className="step" key={step.id} style={stagger(index)} data-tilt="">
            <CardFx />
            <span className="step-n layer layer-top">
              <svg className="step-ring" viewBox="0 0 36 36" aria-hidden="true" focusable="false">
                <circle cx="18" cy="18" r="17.5" pathLength={1} />
              </svg>
              <span className="step-n-i">{index + 1}</span>
            </span>
            <h3 className="layer layer-front">{step.title}</h3>
            <p className="layer layer-back">{step.description}</p>
          </li>
        ))}
      </ol>
    </section>
  );
}

export function FaqSection() {
  return (
    <section className="block" id="faq" aria-labelledby="faq-title">
      <BlockHead id="faq-title" index="03" title="Questions" lede="Can’t find your answer? Write to us and a person will reply." />
      <div className="faq" data-reveal="list">
        {content.faqs.map((faq, index) => (
          <details className="faq-item" key={faq.id} style={stagger(index)} data-tilt="">
            <summary><CardFx /><span className="faq-q">{faq.question}</span><span className="faq-icon" aria-hidden="true" /></summary>
            <div className="faq-body"><p>{faq.answer}</p></div>
          </details>
        ))}
      </div>
    </section>
  );
}

export function ContactSection({ loginUrl }: { loginUrl: string }) {
  return (
    <section className="closing" id="contact" aria-labelledby="contact-title">
      <div className="closing-head" data-depth="14">
        <h2 id="contact-title" data-reveal="head" data-parallax="28"><SplitWords text="Ready when you are." /></h2>
      </div>
      <div className="closing-actions" data-reveal="list">
        <a className="btn btn-solid" data-magnetic="" style={stagger(0)} href={`${loginUrl}?next=%2Fappointments%2F`}><span className="btn-label">Book an appointment</span></a>
        <a className="btn btn-quiet" style={stagger(1)} href={`mailto:${content.contact.email}`}><span className="btn-label">{content.contact.email}</span></a>
      </div>
      <dl className="contact-list" data-reveal="list" data-depth="4">
        <div style={stagger(0)}><dt>Phone</dt><dd><a className="link" href={`tel:${content.contact.phone.replaceAll(/[^\d+]/g, "")}`}>{content.contact.phone}</a></dd></div>
        <div style={stagger(1)}><dt>Hours</dt><dd>{content.contact.hours}</dd></div>
        <div style={stagger(2)}><dt>Address</dt><dd>{content.contact.address}</dd></div>
      </dl>
    </section>
  );
}

export function SiteFooter({ loginUrl }: { loginUrl: string }) {
  return (
    <footer className="footer" data-reveal="list">
      {/* The year is computed at render time; the pre-rendered markup may come
          from an older build, so let React accept a differing year on hydrate. */}
      <span style={stagger(0)}>© <span suppressHydrationWarning>{new Date().getFullYear()}</span> {content.clinicName}</span>
      <span style={stagger(1)}>In an emergency, call <a className="link" href={`tel:${content.contact.emergency}`}>{content.contact.emergency}</a>. This site is not for urgent care.</span>
      <a className="link" style={stagger(2)} href={loginUrl}>Log in</a>
    </footer>
  );
}
