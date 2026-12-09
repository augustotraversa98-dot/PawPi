// Words of a business website (PawPi Sites). Spanish (es-AR, voseo) is the default; English with ?lang=en.
// Leaf module: no imports, so the renderer and its tests load it with plain Node.

export const SITE_LANGS = ["es", "en"];

export const SITE_COPY = {
  es: {
    htmlLang: "es-AR",
    types: {
      vet: "Veterinaria",
      walker: "Paseador de perros",
      daycare: "Guardería canina",
      shop: "Pet shop",
      groomer: "Peluquería canina",
      shelter: "Refugio",
      other: "Servicios para mascotas",
    },
    book: "Reservá turno en PawPi",
    whatsapp: "Escribinos por WhatsApp",
    call: "Llamar",
    services: "Servicios",
    products: "Productos",
    reviews: "Reseñas",
    hours: "Horarios y ubicación",
    about: "Sobre nosotros",
    noReviews: "Todavía no hay reseñas. Si ya nos visitaste, dejanos la tuya en la app PawPi.",
    reviewer: "Cliente de PawPi",
    ratingSummary: "{rating} de 5 · {count} reseñas",
    ratingSummaryOne: "{rating} de 5 · 1 reseña",
    minutes: "{n} min",
    priceFrom: "Consultar precio",
    inStock: "En stock",
    closed: "Cerrado",
    allDay: "Abierto 24 h",
    map: "Ver en el mapa",
    phone: "Teléfono",
    madeWith: "Sitio hecho con PawPi",
    language: "English",
    previewBanner: "Vista previa: así se va a ver tu sitio. Todavía no es público.",
    days: { mon: "Lunes", tue: "Martes", wed: "Miércoles", thu: "Jueves", fri: "Viernes", sat: "Sábado", sun: "Domingo" },
    descriptionFallback: "{type} en PawPi: servicios, precios, horarios y reseñas.",
  },
  en: {
    htmlLang: "en",
    types: {
      vet: "Veterinary clinic",
      walker: "Dog walker",
      daycare: "Dog daycare",
      shop: "Pet shop",
      groomer: "Dog groomer",
      shelter: "Animal shelter",
      other: "Pet services",
    },
    book: "Book in the PawPi app",
    whatsapp: "Message us on WhatsApp",
    call: "Call",
    services: "Services",
    products: "Products",
    reviews: "Reviews",
    hours: "Hours and location",
    about: "About us",
    noReviews: "No reviews yet. If you have visited us, leave yours in the PawPi app.",
    reviewer: "PawPi customer",
    ratingSummary: "{rating} out of 5 · {count} reviews",
    ratingSummaryOne: "{rating} out of 5 · 1 review",
    minutes: "{n} min",
    priceFrom: "Ask for price",
    inStock: "In stock",
    closed: "Closed",
    allDay: "Open 24 hours",
    map: "View on map",
    phone: "Phone",
    madeWith: "Site made with PawPi",
    language: "Español",
    previewBanner: "Preview: this is how your site will look. It is not public yet.",
    days: { mon: "Monday", tue: "Tuesday", wed: "Wednesday", thu: "Thursday", fri: "Friday", sat: "Saturday", sun: "Sunday" },
    descriptionFallback: "{type} on PawPi: services, prices, hours and reviews.",
  },
};

export function fillCopy(template, values) {
  return String(template).replace(/\{(\w+)\}/g, (_, key) => (values[key] ?? `{${key}}`));
}

export function siteLang(value) {
  return value === "en" ? "en" : "es";
}
