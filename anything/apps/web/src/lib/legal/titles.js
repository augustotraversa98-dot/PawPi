// Page titles of the legal/support pages, shared by the page components and the markdown rendering
// (lib/agent/markdown.js) so the two never drift. Leaf module.
export const LEGAL_TITLES = {
  privacy: { es: "Política de Privacidad", en: "Privacy Policy" },
  terms: { es: "Términos del Servicio", en: "Terms of Service" },
  eula: { es: "Contrato de Licencia (EULA)", en: "End User License Agreement (EULA)" },
  support: { es: "Soporte de PawPi", en: "PawPi Support" },
  "child-safety": { es: "Estándares de seguridad infantil", en: "Child Safety Standards" },
};

// Meta descriptions of the same pages. Server-rendered in <head> by components/brand/PublicHead.jsx (via
// lib/home/meta.js publicPageHead), so crawlers that never run scripts read them.
export const LEGAL_DESCRIPTIONS = {
  privacy: {
    es: "Cómo PawPi recopila, usa y protege tus datos y los de tu mascota.",
    en: "How PawPi collects, uses, and protects your data and your pet's.",
  },
  terms: {
    es: "Los términos que rigen el uso de la app PawPi y sus servicios.",
    en: "The terms that govern your use of the PawPi app and services.",
  },
  eula: {
    es: "Los términos de licencia para usar la aplicación móvil PawPi.",
    en: "The license terms for using the PawPi mobile app.",
  },
  support: {
    es: "¿Necesitás ayuda con PawPi? Escribinos y mirá las preguntas frecuentes.",
    en: "Need help with PawPi? Contact us and browse the FAQ.",
  },
  "child-safety": {
    es: "Tolerancia cero con el abuso infantil: cómo denunciar y qué hace PawPi.",
    en: "Zero tolerance for child abuse: how to report it and what PawPi does.",
  },
};

// Heading of the "get the app" block on /support.
export const GET_APP_TITLES = { es: "Descargá la app", en: "Get the app" };
