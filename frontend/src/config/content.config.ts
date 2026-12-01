export const content = {
  clinicName: "CareTrack",
  tagline: "Care that meets you where you are.",
  hero: {
    patient: {
      headline: "Feeling unwell?",
      body: "Tell us what’s going on. We’ll match you with the right doctor, often the same day.",
    },
    doctor: {
      headline: "Let’s get you better.",
      body: "Experienced clinicians, with your visits, reports and follow-ups kept in one calm place.",
    },
  },
  contact: {
    email: "hello@clinic.example",
    phone: "+91 81058 09699",
    emergency: "911",
    address: "Lovely Professional University, Jalandhar–Delhi G.T. Road, Phagwara, Punjab 144411",
    hours: "Mon–Sat, 8:00 AM–6:00 PM",
  },
  audience: {
    patient: {
      eyebrow: "CARE THAT FITS REAL LIFE",
      headline: ["Care that", "comes to you."],
      description: "Find the right specialist, keep your care organized, and connect with your team from wherever you are.",
      primaryCta: "Book appointment",
      secondaryCta: "Explore specialties",
      searchLabel: "Find care that feels right",
      searchPlaceholder: "Search a specialty or concern",
      searchButton: "Find care",
      benefits: ["Appointments", "Reports & prescriptions", "Video consultations"],
    },
    doctor: {
      eyebrow: "A BETTER WAY TO CARE FORWARD",
      headline: ["Care teams", "in sync."],
      description: "Spend less time coordinating and more time with patients. One calm workspace for your appointments, records, and availability.",
      primaryCta: "Join as a doctor",
      secondaryCta: "See the workspace",
      searchLabel: "A clearer day starts here",
      searchPlaceholder: "Explore appointments, records, availability",
      searchButton: "Explore tools",
      benefits: ["Manage appointments", "Patient records", "Availability calendar"],
    },
  },
  specialties: [
    { id: "cardiology", title: "Cardiology", description: "Heart health, prevention, and thoughtful follow-up.", icon: "♡", tag: "HEART HEALTH" },
    { id: "family", title: "Family medicine", description: "Everyday care for every chapter of your life.", icon: "✳", tag: "PRIMARY CARE" },
    { id: "dermatology", title: "Dermatology", description: "Expert support for skin, hair, and nail health.", icon: "◌", tag: "SKIN HEALTH" },
    { id: "pediatrics", title: "Pediatrics", description: "A reassuring partner through every growing year.", icon: "⌂", tag: "CHILD HEALTH" },
  ],
  doctors: [
    { id: "doctor-one", name: "Dr. [Name]", specialty: "Cardiology", experience: "12 years experience", rating: "4.9", initials: "D" },
    { id: "doctor-two", name: "Dr. [Name]", specialty: "Family medicine", experience: "9 years experience", rating: "4.8", initials: "D" },
    { id: "doctor-three", name: "Dr. [Name]", specialty: "Dermatology", experience: "8 years experience", rating: "4.9", initials: "D" },
  ],
  steps: [
    { id: "step-one", number: "01", title: "Find your fit", description: "Search by specialty, concern, or a doctor you already know." },
    { id: "step-two", number: "02", title: "Choose a time", description: "See availability and request a visit that works for you." },
    { id: "step-three", number: "03", title: "Meet your care team", description: "Connect in person or by video, with your details close at hand." },
    { id: "step-four", number: "04", title: "Keep it together", description: "Revisit notes, reports, prescriptions, and next steps in one place." },
  ],
  testimonials: [
    { id: "quote-one", quote: "“It feels easier to know what happens next and who to contact.”", attribution: "Patient experience placeholder" },
    { id: "quote-two", quote: "“The day feels more manageable when the details are in one place.”", attribution: "Care team feedback placeholder" },
    { id: "quote-three", quote: "“A calmer way to stay connected between visits.”", attribution: "Patient experience placeholder" },
  ],
  faqs: [
    { id: "faq-one", question: "Can I book an appointment online?", answer: "Yes. Use the appointment search to explore a specialty and request a time. Booking is a UI preview until a clinic backend is connected." },
    { id: "faq-two", question: "Can I speak with a doctor by video?", answer: "Video consultations can be offered by participating clinicians. Availability depends on your clinic and care needs." },
    { id: "faq-three", question: "Where do I find reports and prescriptions?", answer: "The patient portal preview shows where reports, prescriptions, and visit details can live after secure account integration." },
    { id: "faq-four", question: "Is this page collecting health information?", answer: "No. This demo stores no patient information and its forms are presentation-only." },
  ],
  disclaimer: "Not a substitute for emergency care.",
} as const;

export type Audience = keyof typeof content.audience;
