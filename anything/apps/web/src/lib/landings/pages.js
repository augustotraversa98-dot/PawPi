// Use-case landing pages, both languages: the ONE source for what each page says. The page template
// (components/landing/LandingPage.jsx), the server-rendered <head> (lib/landings/meta.js), the site menu,
// the footer, public/sitemap.xml and public/llms.txt all read this list, and tests keep them in step.
// Leaf module: no React, no router.
//
// Every claim describes something that exists in the app or the business panel today (mobile i18n,
// apps/web/src/app/provider, docs/emergency-finder.md, docs/business-provider.md). No ratings, counts,
// testimonials or invented businesses. Spanish is es-AR (voseo), like the homepage.
//
// Screenshots are real screens from the app and the business panel (./shots.js, in both languages) or
// the homepage store screenshots (HOME_IMAGES). A page with no matching real screen has image: null.
//
// Benefits and step-by-step guides live in ./extras.js and are merged in below. Relative imports only:
// scripts/generate-public-seo.mjs loads this file with plain Node.
import { LANDING_EXTRAS } from "./extras.js";

// Shown on every page and sent as dateModified: bump it when the content changes.
export const LANDING_UPDATED = "2026-12-13";

export const LANDING_GROUPS = {
  about: { es: "PawPi", en: "PawPi" },
  owners: { es: "Para dueños de mascotas", en: "For pet owners" },
  business: { es: "Para negocios", en: "For businesses" },
};

// Calls to action. "app" is the App Store; "signup"/"signin" are the business account pages.
export const CTA = {
  app: "app",
  signup: "signup",
  signin: "signin",
};

const HEALTH_NOTE = {
  es: "PawPi te ayuda a registrar cambios y a prepararte para mejores conversaciones con tu veterinario. No diagnostica ni reemplaza la atención veterinaria profesional.",
  en: "PawPi helps you track changes and prepare for better conversations with your vet. It does not diagnose or replace professional veterinary care.",
};

const BASE_PAGES = [
  // ───────────────────────────── About ─────────────────────────────
  // The plain definition of PawPi: one page an agent or a person can quote. Facts only (docs/legal for the
  // company and privacy lines; tokens.js for the App Store listing).
  {
    slug: "que-es-pawpi",
    path: "/que-es-pawpi",
    group: "about",
    image: "profile",
    related: ["salud", "historia-clinica", "servicios", "negocios"],
    es: {
      menu: "Qué es PawPi",
      title: "Qué es PawPi: la app para cuidar a tu mascota, toda su vida en un solo lugar",
      description:
        "PawPi es una app para iPhone, en español y en inglés, que reúne la salud, la historia clínica, la comunidad, la adopción y los servicios para tu mascota, con un panel web para negocios de mascotas.",
      eyebrow: "Sobre PawPi",
      h1: "PawPi es la app para la vida de tu mascota, en un solo lugar",
      intro:
        "Salud y recordatorios, historia clínica, chapita QR, familia y cuidadores, comunidad, adopción y servicios: todo lo de tu mascota en una sola app para iPhone. Y un panel web para los negocios que la cuidan.",
      what: "PawPi es una aplicación para iPhone pensada para personas con mascotas. Organiza las rutinas y los recordatorios de salud, guarda la historia clínica y la comparte con la veterinaria con permiso, imprime un QR para la chapita, suma a la familia y a los cuidadores, y conecta con la comunidad, la adopción y los servicios cercanos. Los negocios de mascotas (veterinarias, paseadores, guarderías, peluquerías, adiestradores, refugios y tiendas) usan el panel web de PawPi para recibir reservas y mensajes. Está en español (Argentina) y en inglés.",
      steps: [
        { title: "Bajá la app", body: "PawPi está en el App Store para iPhone." },
        { title: "Creá el perfil de tu mascota", body: "Nombre, foto, raza y lo básico de su salud." },
        { title: "Armá sus rutinas", body: "Comidas, paseos y medicación, con recordatorios." },
        { title: "Sumá a quien lo cuida", body: "Familia, cuidadores y tu veterinaria, con el acceso que elijas." },
      ],
      bullets: [
        "Salud y rutinas: comidas, paseos, medicación, controles y turnos, con recordatorios.",
        "Historia clínica: vacunas, visitas, estudios y documentos, para compartir con tu veterinaria.",
        "Chapita QR: si tu mascota se pierde, quien la encuentra te avisa sin descargar nada.",
        "Familia y cuidadores: el cuidado compartido, con el acceso que elijas.",
        "Feed y comunidad: momentos diarios, foro, eventos, paseos y mascotas perdidas y encontradas.",
        "Adopción: mascotas en adopción o tránsito publicadas por refugios.",
        "Servicios: veterinarias, paseadores, peluquerías, guarderías, adiestradores, tiendas y lugares pet friendly.",
        "Para negocios: un panel web con ficha, reservas, calendario, mensajes, catálogo y equipo.",
      ],
      faq: [
        {
          q: "¿Qué es PawPi?",
          a: "PawPi es una app para iPhone que reúne todo lo de tu mascota: salud y recordatorios, historia clínica, chapita QR, familia y cuidadores, comunidad, adopción y servicios cercanos.",
        },
        {
          q: "¿PawPi es gratis?",
          a: "Sí. PawPi es gratis para descargar y usar, para todos. Más adelante va a sumar algunas funciones pagas, pero la app sigue siendo gratis.",
        },
        {
          q: "¿En qué teléfonos funciona PawPi?",
          a: "PawPi está en el App Store para iPhone. Quien escanea la chapita QR o abre un enlace de historia clínica no necesita la app: se abre en cualquier navegador.",
        },
        {
          q: "¿En qué idiomas está PawPi?",
          a: "En español (Argentina) y en inglés.",
        },
        {
          q: "¿PawPi vende mis datos?",
          a: "No. PawPi no vende tu información personal ni te rastrea en otras apps o sitios para publicidad. Los detalles están en la Política de Privacidad.",
        },
        {
          q: "¿Quién hace PawPi?",
          a: "PawPi es un servicio de Tanquetats 2022. Podés escribir a support@pawpi.info.",
        },
        {
          q: "¿PawPi reemplaza al veterinario?",
          a: "No. PawPi te ayuda a organizar el cuidado y a compartir la información con tu veterinaria, pero no diagnostica ni reemplaza la atención veterinaria.",
        },
      ],
    },
    en: {
      menu: "What is PawPi",
      title: "What is PawPi: the app for your pet's whole life, in one place",
      description:
        "PawPi is an iPhone app, in Spanish and English, that brings together your pet's health, vet record, community, adoption and services, with a web panel for pet businesses.",
      eyebrow: "About PawPi",
      h1: "PawPi is the app for your pet's whole life, in one place",
      intro:
        "Health and reminders, vet records, a QR tag, family and caregivers, community, adoption and services: everything about your pet in one iPhone app. And a web panel for the businesses that care for them.",
      what: "PawPi is an iPhone app for people with pets. It organises health routines and reminders, keeps the vet record and shares it with your vet with your permission, prints a QR code for the tag, brings in family and caregivers, and connects you with the community, adoption and services nearby. Pet businesses (vets, walkers, daycare, groomers, trainers, shelters and shops) use PawPi's web panel to receive bookings and messages. It is available in Spanish (Argentina) and English.",
      steps: [
        { title: "Get the app", body: "PawPi is on the App Store for iPhone." },
        { title: "Create your pet's profile", body: "Name, photo, breed and the health basics." },
        { title: "Set up routines", body: "Meals, walks and medication, with reminders." },
        { title: "Bring in their people", body: "Family, caregivers and your vet, with the access you choose." },
      ],
      bullets: [
        "Health & routines: meals, walks, medication, check-ups and appointments, with reminders.",
        "Vet record: vaccines, visits, results and documents, to share with your vet.",
        "QR tag: if your pet gets lost, whoever finds them can reach you without downloading anything.",
        "Family & caregivers: shared care, with the access you choose.",
        "Feed & community: daily moments, forum, events, walks, and lost and found pets.",
        "Adoption: pets for adoption or fostering, listed by shelters.",
        "Services: vets, walkers, groomers, daycare, trainers, shops and pet-friendly places.",
        "For businesses: a web panel with profile, bookings, calendar, messages, catalogue and staff.",
      ],
      faq: [
        {
          q: "What is PawPi?",
          a: "PawPi is an iPhone app that brings together everything about your pet: health and reminders, vet records, a QR tag, family and caregivers, community, adoption and nearby services.",
        },
        {
          q: "Is PawPi free?",
          a: "Yes. PawPi is free to download and use, for everyone. Some paid features will be added later, but the app stays free.",
        },
        {
          q: "Which phones does PawPi work on?",
          a: "PawPi is on the App Store for iPhone. Someone who scans the QR tag or opens a vet record link doesn't need the app: it opens in any browser.",
        },
        {
          q: "Which languages is PawPi in?",
          a: "Spanish (Argentina) and English.",
        },
        {
          q: "Does PawPi sell my data?",
          a: "No. PawPi does not sell your personal information or track you across other apps or websites for advertising. The details are in the Privacy Policy.",
        },
        {
          q: "Who makes PawPi?",
          a: "PawPi is a service of Tanquetats 2022. You can write to support@pawpi.info.",
        },
        {
          q: "Does PawPi replace my vet?",
          a: "No. PawPi helps you organise care and share information with your vet, but it does not diagnose or replace veterinary care.",
        },
      ],
    },
  },

  // ───────────────────────────── For pet owners ─────────────────────────────
  {
    slug: "salud",
    path: "/salud",
    group: "owners",
    image: "health",
    related: ["historia-clinica", "familia-y-cuidadores", "chapita-qr"],
    es: {
      menu: "Salud y recordatorios",
      title: "Recordatorios de salud para tu mascota: comida, paseos y medicación | PawPi",
      description:
        "Rutinas y recordatorios de comida, paseos, medicación, controles y turnos veterinarios para tu mascota, con una vista de Hoy. App para iPhone.",
      eyebrow: "Salud y rutinas",
      h1: "Comida, paseos y medicación de tu mascota, sin olvidos",
      intro:
        "PawPi arma las rutinas de cuidado de tu mascota y te avisa cuando toca cada cosa: comidas, paseos, medicación, controles con foto y turnos con el veterinario.",
      what: "La sección Salud de PawPi reúne todo lo que tu mascota necesita cada día. Cargás sus rutinas una vez, cada ítem programado se convierte en su propio recordatorio en el iPhone, y la vista de Hoy te muestra qué falta hacer. Si compartís a tu mascota con tu familia o un cuidador, todos ven la misma lista.",
      steps: [
        { title: "Creá sus rutinas", body: "Elegí comidas, paseos, medicación o cuidados y a qué hora van." },
        { title: "Recibí los avisos", body: "Cada ítem programado te llega como recordatorio en el iPhone." },
        { title: "Marcá lo que hiciste", body: "La vista de Hoy muestra qué toca y qué ya está hecho." },
        { title: "Sostené la racha", body: "El anillo del día junta paseo, momento y cuidado, con una racha por mascota." },
      ],
      bullets: [
        "Rutinas de comida, paseos, cuidados médicos, controles con foto, chequeos y turnos veterinarios.",
        "Cada ítem programado es su propio recordatorio.",
        "Vista de Hoy con lo pendiente y lo hecho, para cada mascota.",
        "Los recordatorios respetan el modo No molestar del iPhone.",
      ],
      note: HEALTH_NOTE.es,
      faq: [
        {
          q: "¿PawPi me avisa cuándo darle la medicación a mi mascota?",
          a: "Sí. Cargás la medicación con sus horarios y cada toma programada se vuelve un recordatorio en tu iPhone. La vista de Hoy te muestra cuáles faltan.",
        },
        {
          q: "¿Puedo tener rutinas distintas para cada mascota?",
          a: "Sí. Cada mascota tiene sus propias rutinas, su vista de Hoy y su propia racha.",
        },
        {
          q: "¿PawPi reemplaza al veterinario?",
          a: "No. PawPi te ayuda a organizar el cuidado y a llegar mejor preparado a la consulta, pero no diagnostica ni reemplaza la atención veterinaria.",
        },
      ],
    },
    en: {
      menu: "Health & reminders",
      title: "Pet health reminders: meals, walks and medication | PawPi",
      description:
        "Routines and reminders for your pet's meals, walks, medication, check-ups and vet appointments, with a Today view. An iPhone app.",
      eyebrow: "Health & routines",
      h1: "Your pet's meals, walks and meds, never forgotten",
      intro:
        "PawPi sets up your pet's care routines and tells you when each thing is due: meals, walks, medication, photo check-ups and vet appointments.",
      what: "PawPi's Health section brings together everything your pet needs each day. You add the routines once, every scheduled item becomes its own reminder on your iPhone, and the Today view shows what is still to do. If you share your pet with family or a caregiver, everyone sees the same list.",
      steps: [
        { title: "Set up routines", body: "Pick meals, walks, medication or care tasks and when they happen." },
        { title: "Get reminded", body: "Every scheduled item arrives as a reminder on your iPhone." },
        { title: "Tick it off", body: "The Today view shows what is due and what is done." },
        { title: "Keep the streak", body: "The daily ring combines walk, moment and care, with a streak for each pet." },
      ],
      bullets: [
        "Routines for meals, walks, medical care, photo check-ups, health checks and vet appointments.",
        "Every scheduled item is its own reminder.",
        "A Today view of what is due and done, for each pet.",
        "Reminders respect your iPhone's Do Not Disturb.",
      ],
      note: HEALTH_NOTE.en,
      faq: [
        {
          q: "Can PawPi remind me to give my pet their medication?",
          a: "Yes. Add the medication with its times and each scheduled dose becomes a reminder on your iPhone. The Today view shows which ones are left.",
        },
        {
          q: "Can each pet have different routines?",
          a: "Yes. Every pet has its own routines, its own Today view and its own streak.",
        },
        {
          q: "Does PawPi replace my vet?",
          a: "No. PawPi helps you organise care and arrive better prepared for the visit, but it does not diagnose or replace veterinary care.",
        },
      ],
    },
  },
  {
    slug: "historia-clinica",
    path: "/historia-clinica",
    group: "owners",
    image: "vet",
    related: ["salud", "chapita-qr", "negocios/veterinarias"],
    es: {
      menu: "Historia clínica y vacunas",
      title: "Historia clínica y carnet de vacunas de tu mascota en el celular | PawPi",
      description:
        "Vacunas, visitas, medicación, alergias, estudios y documentos de tu mascota en un solo lugar, con una tarjeta médica de emergencia para compartir con tu veterinaria.",
      eyebrow: "Historia clínica",
      h1: "Todo el historial veterinario de tu mascota, ordenado",
      intro:
        "Guardá vacunas, visitas, medicación, alergias, condiciones, resultados y documentos en la historia clínica de tu mascota, y compartila con tu veterinaria cuando haga falta.",
      what: "La historia clínica de PawPi es el carnet de tu mascota en el celular. Cada registro muestra quién lo agregó, las vacunas muestran su vencimiento, y podés generar una tarjeta médica de emergencia imprimible con un enlace para compartir. Tu veterinaria solo ve la historia si vos le das acceso, y cada consulta queda registrada.",
      steps: [
        { title: "Cargá lo que ya tenés", body: "Vacunas, visitas, medicación, estudios y documentos." },
        { title: "Seguí los vencimientos", body: "Cada vacuna muestra su fecha y cuándo vence." },
        { title: "Compartí con quien elijas", body: "Un enlace o una tarjeta para tu veterinaria, con el acceso que decidas." },
      ],
      bullets: [
        "Vacunas, visitas y procedimientos, medicación, alergias, condiciones, resultados y documentos.",
        "Cada registro muestra quién lo agregó.",
        "Tarjeta médica de emergencia imprimible, con un enlace para compartir.",
        "Las veterinarias en PawPi solo ven la historia con tu permiso, y cada consulta queda registrada.",
      ],
      note: HEALTH_NOTE.es,
      faq: [
        {
          q: "¿Puedo tener el carnet de vacunas de mi mascota en el celular?",
          a: "Sí. En la historia clínica cargás cada vacuna con su fecha y PawPi te muestra cuándo vence.",
        },
        {
          q: "¿Cómo comparto la historia clínica con mi veterinaria?",
          a: "Con un enlace o con la tarjeta médica de emergencia. Si tu veterinaria usa PawPi, le das acceso desde la app y cada vez que la abre queda registrado.",
        },
        {
          q: "¿Quién puede ver la historia clínica de mi mascota?",
          a: "Vos, y las personas o veterinarias a las que les des acceso. Podés quitar ese acceso cuando quieras.",
        },
      ],
    },
    en: {
      menu: "Vet records & vaccines",
      title: "Your pet's vet records and vaccine card on your phone | PawPi",
      description:
        "Your pet's vaccines, visits, medication, allergies, results and documents in one place, with an emergency medical card to share with your vet.",
      eyebrow: "Vet records",
      h1: "Every vet record, organised",
      intro:
        "Keep vaccines, visits, medication, allergies, conditions, results and documents in your pet's record, and share it with your vet when needed.",
      what: "PawPi's vet record is your pet's health booklet on your phone. Every entry shows who added it, vaccines show when they expire, and you can create a printable emergency medical card with a link to share. Your vet only sees the record if you give them access, and every view is logged.",
      steps: [
        { title: "Add what you have", body: "Vaccines, visits, medication, results and documents." },
        { title: "Track expiry dates", body: "Every vaccine shows its date and when it is due again." },
        { title: "Share with who you choose", body: "A link or a card for your vet, with the access you decide." },
      ],
      bullets: [
        "Vaccines, visits and procedures, medication, allergies, conditions, results and documents.",
        "Every entry shows who added it.",
        "A printable emergency medical card, with a link to share.",
        "Vets on PawPi only see the record with your permission, and every view is logged.",
      ],
      note: HEALTH_NOTE.en,
      faq: [
        {
          q: "Can I keep my pet's vaccine card on my phone?",
          a: "Yes. Add each vaccine with its date in the vet record and PawPi shows when it expires.",
        },
        {
          q: "How do I share the record with my vet?",
          a: "With a link or the emergency medical card. If your vet uses PawPi, you give them access in the app and every time they open it is logged.",
        },
        {
          q: "Who can see my pet's vet record?",
          a: "You, and the people or vets you give access to. You can remove that access whenever you like.",
        },
      ],
    },
  },
  {
    slug: "chapita-qr",
    path: "/chapita-qr",
    group: "owners",
    image: "emergency",
    related: ["historia-clinica", "comunidad", "familia-y-cuidadores"],
    es: {
      menu: "Chapita QR y mascotas perdidas",
      title: "Chapita con QR para tu mascota: si se pierde, te avisan al instante | PawPi",
      description:
        "Imprimí el QR de PawPi en la chapita de tu mascota. Quien la encuentra escanea el QR sin descargar nada y te avisa a vos y a tu familia, con los datos que elijas mostrar.",
      eyebrow: "Chapita QR",
      h1: "Si tu mascota se pierde, quien la encuentra te avisa al instante",
      intro:
        "PawPi te da un QR imprimible para la chapita de tu mascota. Quien la encuentra lo escanea con la cámara del celular, sin descargar ninguna app, y te manda un mensaje.",
      what: "La chapita QR de PawPi abre una página pública con el perfil de tu mascota. Vos decidís qué se muestra: tu teléfono, tu email, un formulario de mensaje privado sin mostrar tus datos, o nada. Cuando alguien escribe, te llega una notificación a vos y a la familia y cuidadores de esa mascota. Los datos médicos y el contacto de emergencia están ocultos salvo que los actives.",
      steps: [
        { title: "Imprimí el QR", body: "Desde la tarjeta de emergencia de tu mascota en la app." },
        { title: "Elegí qué se muestra", body: "Teléfono, email, mensaje privado o nada." },
        { title: "Alguien lo escanea", body: "Ve la página de tu mascota en el navegador, sin instalar nada." },
        { title: "Te avisan al instante", body: "Vos y tu familia reciben la notificación con el mensaje." },
      ],
      bullets: [
        "Funciona con la cámara de cualquier celular: quien lo encuentra no necesita PawPi.",
        "Mensaje privado para no mostrar tu teléfono ni tu email.",
        "Avisa al dueño y a la familia y cuidadores con acceso a esa mascota.",
        "Datos médicos y contacto de emergencia apagados por defecto.",
        "Alertas de mascotas perdidas y encontradas en la Comunidad.",
      ],
      faq: [
        {
          q: "¿Quien encuentra a mi mascota necesita tener PawPi?",
          a: "No. Escanea el QR con la cámara del celular y se abre una página web con el perfil de tu mascota y la forma de contactarte que elegiste.",
        },
        {
          q: "¿Se ve mi número de teléfono?",
          a: "Solo si lo activás. Podés usar el mensaje privado: quien encuentra a tu mascota te escribe y tu teléfono y email no se muestran.",
        },
        {
          q: "¿A quién le llega el aviso?",
          a: "A vos y a las personas de tu familia o cuidadores que tengan acceso a esa mascota.",
        },
      ],
    },
    en: {
      menu: "QR tag & lost pets",
      title: "A QR tag for your pet: if they get lost, you hear right away | PawPi",
      description:
        "Print PawPi's QR on your pet's tag. Whoever finds them scans it without downloading anything and alerts you and your family, with only the details you choose to show.",
      eyebrow: "QR tag",
      h1: "If your pet gets lost, whoever finds them can reach you right away",
      intro:
        "PawPi gives you a printable QR code for your pet's tag. Whoever finds your pet scans it with their phone camera, with no app to download, and sends you a message.",
      what: "PawPi's QR tag opens a public page with your pet's profile. You decide what it shows: your phone, your email, a private message form that hides your details, or nothing. When someone writes, you and your pet's family and caregivers get a notification. Medical details and the emergency contact stay hidden unless you turn them on.",
      steps: [
        { title: "Print the QR", body: "From your pet's emergency card in the app." },
        { title: "Choose what shows", body: "Phone, email, a private message, or nothing." },
        { title: "Someone scans it", body: "They see your pet's page in their browser, with nothing to install." },
        { title: "You hear right away", body: "You and your family get the notification with their message." },
      ],
      bullets: [
        "Works with any phone camera: the finder doesn't need PawPi.",
        "A private message option, so your phone and email stay hidden.",
        "Alerts the owner and the family and caregivers who have access to that pet.",
        "Medical details and emergency contact are off by default.",
        "Lost and found pet alerts in the Community.",
      ],
      faq: [
        {
          q: "Does the person who finds my pet need PawPi?",
          a: "No. They scan the QR with their phone camera and a web page opens with your pet's profile and the way to contact you that you chose.",
        },
        {
          q: "Is my phone number shown?",
          a: "Only if you turn it on. With the private message option the finder writes to you and your phone and email stay hidden.",
        },
        {
          q: "Who gets the alert?",
          a: "You, and the family members or caregivers who have access to that pet.",
        },
      ],
    },
  },
  {
    slug: "familia-y-cuidadores",
    path: "/familia-y-cuidadores",
    group: "owners",
    image: "family",
    related: ["salud", "chapita-qr", "servicios"],
    es: {
      menu: "Familia y cuidadores",
      title: "Compartí el cuidado de tu mascota con tu familia y cuidadores | PawPi",
      description:
        "Invitá a tu familia, a un paseador o a un cuidador a ver y cuidar a tu mascota en PawPi, con el nivel de acceso que elijas, y quitalo cuando quieras.",
      eyebrow: "Familia y cuidadores",
      h1: "Todos los que cuidan a tu mascota, en la misma página",
      intro:
        "Invitá a tu pareja, a tus hijos, a un paseador o a quien lo cuide cuando viajás. Cada uno tiene el acceso que vos elegís, y lo podés quitar en cualquier momento.",
      what: "En PawPi una mascota puede tener varias personas a cargo. Buscás a alguien por nombre o @usuario, elegís cuánto puede ver y hacer, y desde ese momento comparten las rutinas, los recordatorios y la historia clínica. Si la mascota se pierde y alguien escanea su chapita, el aviso les llega a todos.",
      steps: [
        { title: "Invitá a alguien", body: "Desde Menú → Familia y cuidadores, por nombre o @usuario." },
        { title: "Elegí el acceso", body: "Familia o cuidador, con lo que cada uno puede ver y hacer." },
        { title: "Cuiden en equipo", body: "Todos ven la misma vista de Hoy y marcan lo que hicieron." },
        { title: "Quitá el acceso", body: "Cuando un cuidador termina, lo revocás en un toque." },
      ],
      bullets: [
        "Familia y cuidadores con distintos niveles de acceso.",
        "Rutinas, recordatorios e historia clínica compartidos.",
        "Cada registro muestra quién lo agregó.",
        "Acceso revocable en cualquier momento.",
      ],
      faq: [
        {
          q: "¿Puedo compartir a mi mascota con otra persona en PawPi?",
          a: "Sí. En Menú → Familia y cuidadores buscás a la persona por nombre o @usuario, elegís si es Familia o Cuidador y tocás Invitar.",
        },
        {
          q: "¿Puedo darle acceso temporal a un cuidador?",
          a: "Sí. Lo invitás como cuidador y le quitás el acceso cuando termina.",
        },
        {
          q: "¿Los demás ven los recordatorios?",
          a: "Sí. Las personas con acceso ven las mismas rutinas y la misma vista de Hoy, y saben qué ya se hizo.",
        },
      ],
    },
    en: {
      menu: "Family & caregivers",
      title: "Share your pet's care with family and caregivers | PawPi",
      description:
        "Invite family, a walker or a sitter to see and care for your pet in PawPi, with the access level you choose, and remove it whenever you like.",
      eyebrow: "Family & caregivers",
      h1: "Everyone who cares for your pet, on the same page",
      intro:
        "Invite your partner, your kids, a walker or whoever looks after your pet when you travel. Each person gets the access you choose, and you can remove it at any time.",
      what: "In PawPi a pet can have several people looking after them. You find someone by name or @handle, choose how much they can see and do, and from then on you share routines, reminders and the vet record. If the pet gets lost and someone scans their tag, everyone is alerted.",
      steps: [
        { title: "Invite someone", body: "From Menu → Family & Caregivers, by name or @handle." },
        { title: "Choose the access", body: "Family or caregiver, with what each can see and do." },
        { title: "Care as a team", body: "Everyone sees the same Today view and ticks off what they did." },
        { title: "Remove access", body: "When a sitter is done, revoke it in one tap." },
      ],
      bullets: [
        "Family and caregivers with different access levels.",
        "Shared routines, reminders and vet record.",
        "Every entry shows who added it.",
        "Access can be revoked at any time.",
      ],
      faq: [
        {
          q: "Can I share my pet with someone else in PawPi?",
          a: "Yes. In Menu → Family & Caregivers, search for the person by name or @handle, choose Family or Caregiver and tap Invite.",
        },
        {
          q: "Can I give a sitter temporary access?",
          a: "Yes. Invite them as a caregiver and remove their access when they are done.",
        },
        {
          q: "Do the others see the reminders?",
          a: "Yes. People with access see the same routines and the same Today view, and know what has been done.",
        },
      ],
    },
  },
  {
    slug: "servicios",
    path: "/servicios",
    group: "owners",
    image: "services",
    related: ["negocios", "comunidad", "historia-clinica"],
    es: {
      menu: "Veterinarias, paseadores y servicios",
      title: "Veterinarias, paseadores, peluquerías y lugares pet friendly cerca tuyo | PawPi",
      description:
        "Encontrá veterinarias, telemedicina, peluquerías, tiendas, transporte, paseadores, guarderías, cuidadores y adiestradores cerca tuyo, en lista o en mapa, y pedí turno desde PawPi.",
      eyebrow: "Servicios",
      h1: "Veterinarias, paseadores y todo lo que tu mascota necesita, cerca tuyo",
      intro:
        "Buscá servicios y lugares para tu mascota en lista o en mapa, mirá qué ofrece cada uno, pedí turno y chateá con los negocios que usan PawPi.",
      what: "La sección de servicios de PawPi reúne veterinarias, telemedicina, peluquerías, tiendas, transporte y lugares pet friendly, y en Cuidado encontrás paseadores, guarderías, cuidadores y adiestradores. Cada negocio tiene su ficha con servicios y precios, y los que usan PawPi reciben tus pedidos de turno y mensajes directamente en la app.",
      steps: [
        { title: "Buscá", body: "Por tipo de servicio, en lista o en mapa, con filtros." },
        { title: "Conocé el negocio", body: "Mirá su ficha, sus servicios y dónde está." },
        { title: "Pedí turno o escribí", body: "Reservá y chateá con los negocios que usan PawPi." },
      ],
      bullets: [
        "Veterinarias, telemedicina, peluquerías, tiendas, transporte y lugares pet friendly.",
        "Paseadores, guarderías, cuidadores y adiestradores en la sección Cuidado.",
        "Búsqueda en lista o en mapa, con resultados cercanos.",
        "Pedidos de turno y chat con los negocios que usan PawPi.",
      ],
      faq: [
        {
          q: "¿Cómo encuentro un paseador de perros cerca mío?",
          a: "En PawPi entrás a Cuidado, elegís paseadores y ves los que hay cerca, en lista o en mapa. Si el paseador usa PawPi, le pedís el servicio y le escribís desde la app.",
        },
        {
          q: "¿Puedo pedir turno en la veterinaria desde PawPi?",
          a: "Sí, con las veterinarias que usan PawPi. El pedido le llega al negocio y lo seguís desde la app.",
        },
        {
          q: "Tengo un negocio para mascotas, ¿cómo aparezco?",
          a: "Creá tu cuenta de negocio o reclamá tu ficha desde la app. Más información en la página Para negocios.",
        },
      ],
    },
    en: {
      menu: "Vets, walkers & services",
      title: "Vets, dog walkers, groomers and pet-friendly places near you | PawPi",
      description:
        "Find vets, telehealth, groomers, shops, transport, dog walkers, daycare, sitters and trainers near you, on a list or a map, and book from PawPi.",
      eyebrow: "Services",
      h1: "Vets, walkers and everything your pet needs, near you",
      intro:
        "Search services and places for your pet on a list or a map, see what each one offers, request a booking and chat with the businesses that use PawPi.",
      what: "PawPi's services section brings together vets, telehealth, groomers, shops, transport and pet-friendly places, and the Care section lists dog walkers, daycare, sitters and trainers. Each business has a profile with its services and prices, and the ones on PawPi receive your booking requests and messages right in the app.",
      steps: [
        { title: "Search", body: "By type of service, on a list or a map, with filters." },
        { title: "Get to know them", body: "See their profile, services and location." },
        { title: "Book or message", body: "Book and chat with the businesses that use PawPi." },
      ],
      bullets: [
        "Vets, telehealth, groomers, shops, transport and pet-friendly places.",
        "Dog walkers, daycare, sitters and trainers in the Care section.",
        "List or map search, with nearby results.",
        "Booking requests and chat with businesses on PawPi.",
      ],
      faq: [
        {
          q: "How do I find a dog walker near me?",
          a: "In PawPi, open Care, choose dog walkers and see the ones nearby on a list or a map. If the walker uses PawPi, you can request a walk and message them in the app.",
        },
        {
          q: "Can I book a vet appointment in PawPi?",
          a: "Yes, with vets that use PawPi. The request goes to the business and you follow it in the app.",
        },
        {
          q: "I run a pet business. How do I get listed?",
          a: "Create a business account or claim your listing from the app. More on the For businesses page.",
        },
      ],
    },
  },
  {
    slug: "comunidad",
    path: "/comunidad",
    group: "owners",
    image: "lost-found",
    related: ["chapita-qr", "adopcion", "servicios"],
    es: {
      menu: "Comunidad y perdidos",
      title: "Comunidad de mascotas: foro, eventos, paseos y mascotas perdidas | PawPi",
      description:
        "Un foro por temas, eventos y paseos con otras mascotas cerca tuyo, y alertas de mascotas perdidas y encontradas. Además, un feed con los momentos diarios de tu mascota.",
      eyebrow: "Comunidad",
      h1: "Tu comunidad canina, cerca tuyo",
      intro:
        "Preguntá en el foro, sumate a eventos y paseos con otras mascotas, y enterate de las mascotas perdidas y encontradas en tu zona.",
      what: "La Comunidad de PawPi es el lugar para la gente con mascotas de tu zona: un foro por temas como salud, comida y entrenamiento, eventos y encuentros, paseos con otros y alertas de mascotas perdidas y encontradas. En el feed compartís los momentos diarios de tu mascota, recibís patitas y ladridos, y celebrás su cumpleaños.",
      steps: [
        { title: "Preguntá y respondé", body: "En el foro, por temas." },
        { title: "Salí a pasear con otros", body: "Eventos, encuentros y paseos cerca tuyo." },
        { title: "Ayudá a encontrar mascotas", body: "Alertas de mascotas perdidas y encontradas." },
      ],
      bullets: [
        "Foro por temas: salud, comida, entrenamiento y más.",
        "Eventos, encuentros y paseos con otros cerca tuyo.",
        "Alertas de mascotas perdidas y encontradas.",
        "Feed con momentos diarios, patitas, ladridos, rachas y cumpleaños.",
      ],
      faq: [
        {
          q: "¿Qué puedo hacer en la comunidad de PawPi?",
          a: "Preguntar y responder en el foro, sumarte a eventos y paseos con otras mascotas, y ver alertas de mascotas perdidas y encontradas.",
        },
        {
          q: "¿Cómo aviso que encontré o perdí una mascota?",
          a: "Publicás una alerta en la Comunidad. Si la mascota tiene la chapita QR de PawPi, escaneala y le avisás al dueño directamente.",
        },
      ],
    },
    en: {
      menu: "Community & lost pets",
      title: "Pet community: forum, events, walks and lost pets | PawPi",
      description:
        "A forum by topic, events and walks with other pets near you, and lost and found pet alerts. Plus a feed of your pet's daily moments.",
      eyebrow: "Community",
      h1: "Your local pet community",
      intro:
        "Ask in the forum, join events and walks with other pets, and hear about lost and found pets in your area.",
      what: "PawPi's Community is the place for pet people near you: a forum by topic such as health, food and training, events and meet-ups, walks with others, and lost and found pet alerts. In the feed you share your pet's daily moments, get paws and barks, and celebrate their birthday.",
      steps: [
        { title: "Ask and answer", body: "In the forum, by topic." },
        { title: "Walk with others", body: "Events, meet-ups and walks near you." },
        { title: "Help find pets", body: "Lost and found pet alerts." },
      ],
      bullets: [
        "A forum by topic: health, food, training and more.",
        "Events, meet-ups and walks with others near you.",
        "Lost and found pet alerts.",
        "A feed of daily moments, paws, barks, streaks and birthdays.",
      ],
      faq: [
        {
          q: "What can I do in the PawPi community?",
          a: "Ask and answer in the forum, join events and walks with other pets, and see lost and found pet alerts.",
        },
        {
          q: "How do I report a lost or found pet?",
          a: "Post an alert in the Community. If the pet has a PawPi QR tag, scan it to reach the owner directly.",
        },
      ],
    },
  },
  {
    slug: "adopcion",
    path: "/adopcion",
    group: "owners",
    image: "adoption",
    related: ["negocios/refugios", "comunidad", "salud"],
    es: {
      menu: "Adopción",
      title: "Adoptá una mascota cerca tuyo: mascotas en adopción y tránsito | PawPi",
      description:
        "Mascotas para adoptar o dar en tránsito cerca tuyo, publicadas por refugios y rescatistas. Guardá favoritos, filtrá y postulate desde la app.",
      eyebrow: "Adopción",
      h1: "Encontrá un nuevo mejor amigo",
      intro:
        "Mirá mascotas para adoptar o dar en tránsito cerca tuyo, guardá tus favoritos y postulate desde la app.",
      what: "En Adopción de PawPi, los refugios y rescatistas publican mascotas que buscan familia o tránsito. Las ves ordenadas por cercanía, las filtrás, guardás favoritos y mandás tu postulación respondiendo las preguntas del refugio. Después seguís el estado de tu postulación desde la app.",
      steps: [
        { title: "Explorá", body: "Mascotas en adopción o tránsito, las más cercanas primero." },
        { title: "Guardá favoritos", body: "Y filtrá por lo que buscás." },
        { title: "Postulate", body: "Respondé las preguntas del refugio desde la app." },
        { title: "Seguí tu postulación", body: "Vas a ver cuándo el refugio la revisa." },
      ],
      bullets: [
        "Mascotas para adoptar o dar en tránsito, cerca tuyo.",
        "Favoritos y filtros.",
        "Postulación desde la app, con las preguntas de cada refugio.",
        "Seguimiento del estado de tu postulación.",
      ],
      faq: [
        {
          q: "¿Cómo adopto una mascota con PawPi?",
          a: "Entrás a Adopción, elegís una mascota y mandás tu postulación desde la app. El refugio la revisa y vos seguís el estado.",
        },
        {
          q: "¿Puedo ofrecerme como tránsito?",
          a: "Sí. Algunas mascotas se publican para tránsito y te postulás igual que para adoptar.",
        },
        {
          q: "Tengo un refugio, ¿cómo publico mascotas?",
          a: "Creá una cuenta de negocio de refugio. Más información en la página para refugios.",
        },
      ],
    },
    en: {
      menu: "Adoption",
      title: "Adopt a pet near you: pets for adoption and fostering | PawPi",
      description:
        "Pets to adopt or foster near you, listed by shelters and rescuers. Save favourites, filter and apply in the app.",
      eyebrow: "Adoption",
      h1: "Find a new best friend",
      intro: "Browse pets to adopt or foster near you, save your favourites and apply in the app.",
      what: "In PawPi's Adoption section, shelters and rescuers list pets looking for a home or a foster. You see them nearest first, filter them, save favourites and apply by answering the shelter's questions. Then you follow your application's status in the app.",
      steps: [
        { title: "Browse", body: "Pets to adopt or foster, nearest first." },
        { title: "Save favourites", body: "And filter by what you're looking for." },
        { title: "Apply", body: "Answer the shelter's questions in the app." },
        { title: "Follow your application", body: "See when the shelter reviews it." },
      ],
      bullets: [
        "Pets to adopt or foster, near you.",
        "Favourites and filters.",
        "Apply in the app, with each shelter's own questions.",
        "Follow your application's status.",
      ],
      faq: [
        {
          q: "How do I adopt a pet with PawPi?",
          a: "Open Adoption, pick a pet and send your application in the app. The shelter reviews it and you follow its status.",
        },
        {
          q: "Can I offer to foster?",
          a: "Yes. Some pets are listed for fostering and you apply the same way as for adoption.",
        },
        {
          q: "I run a shelter. How do I list pets?",
          a: "Create a shelter business account. More on the page for shelters.",
        },
      ],
    },
  },

  // ───────────────────────────── For businesses ─────────────────────────────
  {
    slug: "negocios",
    path: "/negocios",
    group: "business",
    image: "biz-dashboard",
    hub: true,
    related: [
      "negocios/veterinarias",
      "negocios/paseadores-y-cuidadores",
      "negocios/peluquerias-y-adiestradores",
      "negocios/refugios",
      "negocios/pet-shops",
    ],
    es: {
      menu: "PawPi para negocios",
      title: "PawPi para negocios de mascotas: reservas, clientes y ventas | PawPi",
      description:
        "Publicá tu veterinaria, paseos, peluquería, guardería, adiestramiento, refugio o pet shop en PawPi y gestioná reservas, mensajes, clientes y ventas desde un panel web.",
      eyebrow: "Para negocios",
      h1: "Llegá a los dueños que ya cuidan a su mascota con PawPi",
      intro:
        "PawPi es la app donde los dueños organizan la vida de su mascota. Sumá tu negocio para que te encuentren, te pidan turno y te escriban, y gestionalo todo desde el panel web.",
      what: "Los negocios en PawPi tienen una ficha que los dueños ven en la app, y un panel web en www.pawpi.info para gestionarla. Según lo que ofrecés, el panel suma reservas y calendario, catálogo de productos, guardería, entrenamiento, adopción o historias clínicas. Tu equipo puede entrar con su propia cuenta.",
      steps: [
        { title: "Creá tu cuenta", body: "O reclamá la ficha de tu negocio desde la app." },
        { title: "Armá tu ficha", body: "Servicios, precios, horarios, ubicación y vidriera." },
        { title: "Recibí pedidos", body: "Reservas y mensajes de dueños, en el panel y en el celular." },
        { title: "Gestioná en equipo", body: "Invitá a tu equipo y seguí tus ventas." },
      ],
      bullets: [
        "Ficha del negocio con vidriera, servicios, precios y ubicaciones.",
        "Reservas, calendario y disponibilidad, con importación de tu calendario actual.",
        "Mensajes de los dueños de mascotas.",
        "Catálogo importable desde un PDF, Excel o CSV de precios.",
        "Equipo con su propio acceso, y un resumen de ventas.",
      ],
      faq: [
        {
          q: "¿Cómo sumo mi negocio a PawPi?",
          a: "Creá una cuenta de negocio en www.pawpi.info o reclamá tu ficha desde la app, y completá tus servicios, horarios y ubicación.",
        },
        {
          q: "¿Dónde gestiono las reservas?",
          a: "En el panel web de negocios, en www.pawpi.info. También podés ver el día y las reservas en el modo negocio de la app.",
        },
        {
          q: "¿Mi equipo puede usar la misma cuenta?",
          a: "Cada persona entra con su propia cuenta. Las invitás desde la sección Equipo del panel.",
        },
        {
          q: "¿Cuánto cuesta sumar mi negocio?",
          a: "Hoy no tiene costo: crear la cuenta, publicar tu ficha y usar el panel web son gratis.",
        },
        {
          q: "¿PawPi se queda con una comisión de mis cobros?",
          a: "Hoy no. Mercado Pago cobra su propia tarifa de procesamiento, y en Ventas ves lo bruto, lo neto y los reembolsos de cada transacción.",
        },
        {
          q: "¿Mi negocio puede tener su propio sitio web?",
          a: "Sí: desde el panel publicás un sitio en www.pawpi.info/sitio/tu-negocio con tus servicios, productos, horarios y reseñas.",
        },
      ],
    },
    en: {
      menu: "PawPi for business",
      title: "PawPi for pet businesses: bookings, clients and sales | PawPi",
      description:
        "List your vet clinic, dog walking, grooming, daycare, training, shelter or pet shop on PawPi and manage bookings, messages, clients and sales from a web panel.",
      eyebrow: "For businesses",
      h1: "Reach pet owners who already care for their pet with PawPi",
      intro:
        "PawPi is the app where owners organise their pet's life. Add your business so they can find you, book you and message you, and run it all from the web panel.",
      what: "Businesses on PawPi have a profile that owners see in the app, and a web panel at www.pawpi.info to manage it. Depending on what you offer, the panel adds bookings and calendar, a product catalogue, daycare, training, adoption or vet records. Your team can sign in with their own accounts.",
      steps: [
        { title: "Create your account", body: "Or claim your business listing from the app." },
        { title: "Build your profile", body: "Services, prices, hours, location and storefront." },
        { title: "Get requests", body: "Bookings and messages from owners, on the panel and your phone." },
        { title: "Run it as a team", body: "Invite your staff and follow your sales." },
      ],
      bullets: [
        "A business profile with storefront, services, prices and locations.",
        "Bookings, calendar and availability, with import from the calendar you already use.",
        "Messages from pet owners.",
        "A catalogue you can import from a PDF, Excel or CSV price list.",
        "Staff with their own access, and a sales overview.",
      ],
      faq: [
        {
          q: "How do I add my business to PawPi?",
          a: "Create a business account at www.pawpi.info or claim your listing from the app, then fill in your services, hours and location.",
        },
        {
          q: "Where do I manage bookings?",
          a: "In the business web panel at www.pawpi.info. You can also see your day and bookings in the app's business mode.",
        },
        {
          q: "Can my team use the same account?",
          a: "Each person signs in with their own account. Invite them from the panel's Staff section.",
        },
        {
          q: "What does it cost to add my business?",
          a: "Nothing today: creating the account, listing your business and using the web panel are free.",
        },
        {
          q: "Does PawPi take a commission on what I charge?",
          a: "Not today. Mercado Pago charges its own processing fee, and Sales shows the gross, the net and the refunds of every transaction.",
        },
        {
          q: "Can my business have its own website?",
          a: "Yes: from the panel you publish a site at www.pawpi.info/sitio/your-business with your services, products, hours and reviews.",
        },
      ],
    },
  },
  {
    slug: "negocios/veterinarias",
    path: "/negocios/veterinarias",
    group: "business",
    image: "biz-patients",
    related: ["negocios", "historia-clinica", "negocios/receta-veterinaria-senasa"],
    es: {
      menu: "Veterinarias",
      title: "Software para veterinarias: turnos, historia clínica compartida y clientes | PawPi",
      description:
        "Publicá tu veterinaria en PawPi: recibí pedidos de turno, chateá con los dueños y abrí la historia clínica de cada paciente con el permiso de su familia.",
      eyebrow: "Para veterinarias",
      h1: "Tu veterinaria, donde los dueños ya llevan la salud de su mascota",
      intro:
        "Los dueños usan PawPi para las vacunas, la medicación y los recordatorios de su mascota. Sumá tu veterinaria para que te pidan turno y para ver la historia clínica de tus pacientes cuando la familia te da acceso.",
      what: "Con PawPi tu veterinaria tiene una ficha con servicios, precios, horarios y ubicaciones, recibe pedidos de turno y mensajes, y desde el panel web abre la historia clínica de una mascota cuando su familia lo autoriza. Cada consulta a la historia queda registrada. También podés invitar a un dueño a compartirte la ficha de su mascota.",
      steps: [
        { title: "Creá la cuenta de tu veterinaria", body: "Y elegí lo que ofrecés: consultas, vacunas, telemedicina y más." },
        { title: "Recibí turnos", body: "Los pedidos llegan a Reservas y a tu calendario." },
        { title: "Abrí la historia clínica", body: "Con el permiso de la familia, y con cada consulta registrada." },
      ],
      bullets: [
        "Ficha con servicios, precios, horarios y ubicaciones.",
        "Pedidos de turno, calendario y disponibilidad.",
        "Historias clínicas compartidas por los dueños, con registro de cada acceso.",
        "Invitaciones a dueños para que te compartan la ficha de su mascota.",
        "Mensajes, equipo y resumen de ventas.",
      ],
      faq: [
        {
          q: "¿Puedo ver la historia clínica que el dueño tiene en PawPi?",
          a: "Sí, cuando la familia de la mascota te da acceso. Abrís la historia desde el panel y cada consulta queda registrada.",
        },
        {
          q: "¿Los clientes pueden pedir turno desde la app?",
          a: "Sí. Los pedidos llegan a la sección Reservas de tu panel y los confirmás desde ahí.",
        },
        {
          q: "¿Cuánto le cuesta a una veterinaria?",
          a: "Hoy nada: la ficha y el panel son gratis, y PawPi no cobra comisión sobre tus turnos. Si cobrás por Mercado Pago, Mercado Pago cobra su propia tarifa.",
        },
        {
          q: "¿Puedo emitir recetas con los datos que pide SENASA?",
          a: "Sí. Desde la historia clínica emitís la receta con los datos de la receta electrónica de SENASA y el dueño la ve en su app. PawPi no reemplaza a SIGTRAZAVET.",
        },
        {
          q: "¿Qué cargo en una historia clínica compartida?",
          a: "Notas de consulta, vacunas con fecha, vencimiento y lote, estudios de laboratorio con sus resultados, y documentos en PDF o foto de hasta 10 MB. En una historia compartida no se borra nada.",
        },
        {
          q: "¿Y si la familia revoca el acceso?",
          a: "Dejás de ver la historia en ese momento. Lo que cargaste sigue en la historia de la mascota, con tu nombre, y podés volver a pedir acceso.",
        },
        {
          q: "¿Y los clientes que no usan la app?",
          a: "Cargás el turno a mano en el calendario del panel y le avisás por mail. No necesita tener PawPi para que lo atiendas.",
        },
      ],
    },
    en: {
      menu: "Vet clinics",
      title: "Software for vet clinics: bookings, shared records and clients | PawPi",
      description:
        "List your vet clinic on PawPi: receive booking requests, chat with owners and open each patient's record with their family's permission.",
      eyebrow: "For vet clinics",
      h1: "Your clinic, where owners already keep their pet's health",
      intro:
        "Owners use PawPi for their pet's vaccines, medication and reminders. Add your clinic so they can book you, and see your patients' records when the family gives you access.",
      what: "With PawPi your clinic has a profile with services, prices, hours and locations, receives booking requests and messages, and from the web panel opens a pet's record when the family allows it. Every view of the record is logged. You can also invite an owner to share their pet's record with you.",
      steps: [
        { title: "Create your clinic's account", body: "And choose what you offer: consults, vaccines, telehealth and more." },
        { title: "Receive bookings", body: "Requests arrive in Bookings and on your calendar." },
        { title: "Open the record", body: "With the family's permission, and every view logged." },
      ],
      bullets: [
        "A profile with services, prices, hours and locations.",
        "Booking requests, calendar and availability.",
        "Records shared by owners, with every access logged.",
        "Invitations for owners to share their pet's record with you.",
        "Messages, staff and a sales overview.",
      ],
      faq: [
        {
          q: "Can I see the record the owner keeps in PawPi?",
          a: "Yes, when the pet's family gives you access. You open it from the panel and every view is logged.",
        },
        {
          q: "Can clients book from the app?",
          a: "Yes. Requests arrive in your panel's Bookings section and you confirm them there.",
        },
        {
          q: "What does it cost a vet clinic?",
          a: "Nothing today: the listing and the panel are free, and PawPi takes no commission on your appointments. If you charge through Mercado Pago, Mercado Pago charges its own fee.",
        },
        {
          q: "Can I issue prescriptions with the fields SENASA requires?",
          a: "Yes. From the medical record you issue the prescription with the fields of SENASA's electronic prescription and the owner sees it in their app. PawPi does not replace SIGTRAZAVET.",
        },
        {
          q: "What can I add to a shared medical record?",
          a: "Visit notes, vaccines with date, due date and batch, lab results, and documents as PDF or a photo up to 10 MB. Nothing is ever deleted from a shared record.",
        },
        {
          q: "What if the family revokes access?",
          a: "You stop seeing the record at that moment. What you added stays in the pet's record under your name, and you can request access again.",
        },
        {
          q: "What about clients who don't use the app?",
          a: "You add the appointment by hand in the panel's calendar and email them. They don't need PawPi for you to see them.",
        },
      ],
    },
  },
  {
    // SENASA's electronic veterinary prescription (Res. SENASA 654/2026, B.O. 21-07-2026). Facts about the rule cite
    // the resolution; claims about PawPi describe the clinical record's Prescriptions card (provider/i18n/prescriptions.js)
    // and the owner's Vet Record. Sending to SIGTRAZAVET from PawPi is NOT live (docs/sigtrazavet-readiness.md): the
    // copy says so plainly.
    slug: "negocios/receta-veterinaria-senasa",
    path: "/negocios/receta-veterinaria-senasa",
    group: "business",
    image: null,
    related: ["negocios/veterinarias", "historia-clinica", "negocios"],
    es: {
      menu: "Receta veterinaria electrónica (SENASA)",
      title: "Receta veterinaria electrónica SENASA (SIGTRAZAVET): qué cambia y cómo prepararte | PawPi",
      description:
        "Qué es la receta veterinaria electrónica de SENASA, el código CUVE y SIGTRAZAVET, qué datos lleva y cómo PawPi te deja las recetas listas para enviarlas.",
      eyebrow: "Para veterinarias",
      h1: "La receta veterinaria pasa a ser electrónica. Tus recetas, listas en PawPi",
      intro:
        "Con la Resolución SENASA 654/2026, las recetas de medicamentos veterinarios se emiten de forma electrónica en SIGTRAZAVET y reemplazan de a poco al recetario de papel. En PawPi emitís la receta desde la historia clínica con todos los datos que pide SENASA, y el dueño la ve en su app.",
      what: "SIGTRAZAVET es el sistema de SENASA para seguir los productos veterinarios desde que se importan o fabrican hasta que se venden y se aplican. La receta veterinaria electrónica (RVE) la emite solo un veterinario, ingresando con su CUIT y Clave Fiscal de ARCA, y cada receta recibe un Código Único de Verificación Electrónica (CUVE). Para perros y gatos la receta dura 30 días y lleva los datos del tutor (nombre y DNI, CUIT o pasaporte), la especie, la raza, la edad y el nombre del animal, y los productos con dosis, frecuencia, duración y vía. En PawPi la receta guarda esos datos, tu matrícula y tu CUIT, y además el registro SENASA, el código de barras y el lote del producto. Cuando SENASA abra SIGTRAZAVET a otros sistemas, la enviás desde PawPi con un toque y el código CUVE aparece en la receta. Hasta entonces, la emitís también en SIGTRAZAVET.",
      steps: [
        { title: "Abrí la historia clínica", body: "Del paciente que la familia te compartió, en el panel web." },
        { title: "Emití la receta", body: "Medicamento, presentación, dosis y frecuencia, más el documento del tutor y tu matrícula." },
        { title: "El dueño la ve en su app", body: "Con la vigencia y, cuando SENASA la reciba, el código CUVE." },
      ],
      bullets: [
        "Los cuatro tipos de receta de la resolución: mascota, adquisición, tratamiento y adquisición con tratamiento.",
        "Vigencia calculada sola: 30 días para mascotas, 45 para adquisición.",
        "Tu matrícula y tu CUIT se completan solos desde tu última receta.",
        "Código de barras (GTIN) y CUIT revisados antes de guardar.",
        "Las recetas no se editan: una receta equivocada se anula y se emite de nuevo.",
      ],
      note: "La información sobre SENASA resume la Resolución 654/2026 publicada en el Boletín Oficial el 21 de julio de 2026. SENASA define el cronograma por etapas: revisá siempre la fuente oficial. No es asesoramiento legal.",
      faq: [
        {
          q: "¿Qué es el CUVE?",
          a: "Es el Código Único de Verificación Electrónica que SIGTRAZAVET le asigna a cada receta para comprobar que es auténtica y que está vigente.",
        },
        {
          q: "¿PawPi reemplaza a SIGTRAZAVET?",
          a: "No. La receta oficial se emite en SIGTRAZAVET. PawPi guarda la receta con todos sus datos para que el envío sea inmediato apenas SENASA habilite la conexión con otros sistemas.",
        },
        {
          q: "¿Desde cuándo es obligatoria?",
          a: "La resolución está vigente desde el 21 de julio de 2026 y SENASA la aplica por etapas. Mientras SIGTRAZAVET no emita recetas, se emiten por SIGTrámites.",
        },
        {
          q: "¿Necesito receta si uso mi botiquín?",
          a: "Para perros y gatos atendidos con productos de tu botiquín, la resolución no pide receta: registrás la consulta en la historia clínica y la salida del producto en SIGTRAZAVET.",
        },
      ],
    },
    en: {
      menu: "Electronic vet prescriptions (SENASA)",
      title: "SENASA electronic vet prescriptions (SIGTRAZAVET): what changes and how to get ready | PawPi",
      description:
        "What SENASA's electronic vet prescription, the CUVE code and SIGTRAZAVET are, what a prescription must carry, and how PawPi keeps yours ready to send.",
      eyebrow: "For vet clinics",
      h1: "Vet prescriptions are going electronic. Yours are ready in PawPi",
      intro:
        "Under SENASA Resolution 654/2026, prescriptions for veterinary medicines are issued electronically in SIGTRAZAVET, gradually replacing the paper pad. In PawPi you issue the prescription from the clinical record with every detail SENASA asks for, and the owner sees it in their app.",
      what: "SIGTRAZAVET is SENASA's system for tracking veterinary products from import or manufacture to sale and use. The electronic veterinary prescription (RVE) can only be issued by a vet, signing in with their ARCA CUIT and Clave Fiscal, and each prescription gets a unique electronic verification code (CUVE). For dogs and cats it is valid for 30 days and carries the owner's name and ID (DNI, CUIT or passport), the animal's species, breed, age and name, and each product with dose, frequency, duration and route. In PawPi the prescription stores those details, your licence number and CUIT, plus the product's SENASA registration, barcode and lot. When SENASA opens SIGTRAZAVET to other systems, you send it from PawPi in one tap and the CUVE code appears on the prescription. Until then, also issue it in SIGTRAZAVET.",
      steps: [
        { title: "Open the clinical record", body: "Of a patient whose family shared it with you, in the web panel." },
        { title: "Issue the prescription", body: "Medicine, presentation, dose and frequency, plus the owner's ID and your licence." },
        { title: "The owner sees it in their app", body: "With its validity and, once SENASA has it, the CUVE code." },
      ],
      bullets: [
        "The resolution's four prescription types: pet, purchase, treatment, and purchase with treatment.",
        "Validity worked out for you: 30 days for pets, 45 for purchases.",
        "Your licence number and CUIT fill in from your last prescription.",
        "Barcode (GTIN) and CUIT checked before saving.",
        "Prescriptions aren't edited: a wrong one is cancelled and issued again.",
      ],
      note: "The SENASA information summarises Resolution 654/2026, published in the Boletín Oficial on 21 July 2026. SENASA sets the rollout in stages: always check the official source. This is not legal advice.",
      faq: [
        {
          q: "What is the CUVE?",
          a: "It's the unique electronic verification code SIGTRAZAVET gives each prescription, so anyone can check it's genuine and still valid.",
        },
        {
          q: "Does PawPi replace SIGTRAZAVET?",
          a: "No. The official prescription is issued in SIGTRAZAVET. PawPi keeps the prescription with all its details so it can be sent the moment SENASA allows other systems to connect.",
        },
        {
          q: "When is it mandatory?",
          a: "The resolution has applied since 21 July 2026 and SENASA rolls it out in stages. Until SIGTRAZAVET issues prescriptions, they are issued through SIGTrámites.",
        },
        {
          q: "Do I need a prescription when I use my own kit?",
          a: "For dogs and cats treated with products from your own kit, the resolution doesn't require one: you record the visit in the clinical record and the product's use in SIGTRAZAVET.",
        },
      ],
    },
  },
  {
    slug: "negocios/paseadores-y-cuidadores",
    path: "/negocios/paseadores-y-cuidadores",
    group: "business",
    image: "biz-calendar",
    related: ["negocios", "servicios", "familia-y-cuidadores"],
    es: {
      menu: "Paseadores, guarderías y cuidadores",
      title: "App para paseadores de perros, guarderías y cuidadores | PawPi",
      description:
        "Publicá tus paseos, tu guardería o tu servicio de cuidado en PawPi: paquetes de paseos, reservas, retiro con QR, control de vacunas y reportes diarios.",
      eyebrow: "Para paseadores y guarderías",
      h1: "Tus paseos y tu guardería, en la app que los dueños ya usan",
      intro:
        "Los dueños buscan paseadores, guarderías y cuidadores en la sección Cuidado de PawPi. Sumá tu servicio, vendé paquetes de paseos y organizá a las mascotas que cuidás.",
      what: "Paseadores, guarderías y cuidadores tienen en PawPi una ficha en la sección Cuidado y un panel para gestionar reservas y disponibilidad. Los paseadores pueden vender paquetes prepagos de paseos y retirar a la mascota escaneando el QR del dueño. Las guarderías controlan la ocupación, los ingresos y salidas, las vacunas requeridas y mandan reportes diarios.",
      steps: [
        { title: "Creá tu cuenta", body: "Elegí paseos, guardería, hospedaje o cuidado." },
        { title: "Publicá tus servicios", body: "Precios, zonas, horarios y paquetes de paseos." },
        { title: "Recibí reservas", body: "Y retirá a la mascota escaneando el QR del dueño." },
        { title: "Contale al dueño cómo le fue", body: "Con reportes diarios en la guardería." },
      ],
      bullets: [
        "Ficha en la sección Cuidado de la app.",
        "Paquetes prepagos de paseos, con el descuento incluido en cada precio.",
        "Retiro de la mascota escaneando el QR del dueño.",
        "Guardería y hospedaje: ocupación, ingresos y salidas, vacunas requeridas y reportes diarios.",
        "Reservas, disponibilidad y calendario, con importación de tu calendario actual.",
      ],
      faq: [
        {
          q: "¿Puedo vender paquetes de paseos en PawPi?",
          a: "Sí. Armás paquetes prepagos con el descuento incluido en cada precio y los dueños los compran desde la app.",
        },
        {
          q: "¿Cómo controlo las vacunas de las mascotas en mi guardería?",
          a: "Definís las vacunas requeridas y el panel te muestra si cada mascota las tiene al día.",
        },
      ],
    },
    en: {
      menu: "Walkers, daycare & sitters",
      title: "An app for dog walkers, daycare and sitters | PawPi",
      description:
        "List your dog walking, daycare or sitting service on PawPi: walk packages, bookings, QR pickup, vaccine checks and daily report cards.",
      eyebrow: "For walkers & daycare",
      h1: "Your walks and daycare, in the app owners already use",
      intro:
        "Owners look for walkers, daycare and sitters in PawPi's Care section. Add your service, sell walk packages and organise the pets you look after.",
      what: "Walkers, daycare and sitters on PawPi have a profile in the Care section and a panel to manage bookings and availability. Walkers can sell prepaid walk packages and pick up a pet by scanning the owner's QR code. Daycare tracks occupancy, check-in and check-out, required vaccines, and sends daily report cards.",
      steps: [
        { title: "Create your account", body: "Choose walks, daycare, boarding or sitting." },
        { title: "Publish your services", body: "Prices, areas, hours and walk packages." },
        { title: "Get bookings", body: "And pick up the pet by scanning the owner's QR." },
        { title: "Tell the owner how it went", body: "With daily report cards at daycare." },
      ],
      bullets: [
        "A profile in the app's Care section.",
        "Prepaid walk packages, with the discount built into each price.",
        "Pet pickup by scanning the owner's QR.",
        "Daycare and boarding: occupancy, check-in and out, required vaccines and report cards.",
        "Bookings, availability and calendar, with import from the calendar you already use.",
      ],
      faq: [
        {
          q: "Can I sell walk packages on PawPi?",
          a: "Yes. Build prepaid packages with the discount built into each price and owners buy them in the app.",
        },
        {
          q: "How do I check vaccines at my daycare?",
          a: "Set the required vaccines and the panel shows whether each pet is up to date.",
        },
      ],
    },
  },
  {
    slug: "negocios/peluquerias-y-adiestradores",
    path: "/negocios/peluquerias-y-adiestradores",
    group: "business",
    image: "biz-services",
    related: ["negocios", "servicios", "negocios/paseadores-y-cuidadores"],
    es: {
      menu: "Peluquerías y adiestradores",
      title: "App para peluquerías caninas y adiestradores de mascotas | PawPi",
      description:
        "Publicá tu peluquería canina o tu servicio de adiestramiento en PawPi: turnos, calendario, clases grupales, programas y el avance de cada mascota.",
      eyebrow: "Para peluquerías y adiestradores",
      h1: "Turnos de peluquería y clases de adiestramiento, sin planillas",
      intro:
        "Los dueños buscan peluquerías y adiestradores en PawPi. Publicá tus servicios con precios y horarios, recibí turnos y, si entrenás mascotas, seguí el avance de cada una.",
      what: "Peluquerías y adiestradores tienen en PawPi una ficha con servicios, precios, horarios y ubicaciones, y un panel con reservas y calendario. Para entrenamiento, el panel suma sesiones individuales, clases grupales, programas y el avance de cada mascota.",
      steps: [
        { title: "Creá tu cuenta", body: "Elegí peluquería, adiestramiento o ambos." },
        { title: "Publicá tus servicios", body: "Con precios, duración y horarios." },
        { title: "Recibí turnos", body: "En Reservas y en tu calendario, sin superposiciones." },
      ],
      bullets: [
        "Ficha con servicios, precios, horarios y ubicaciones.",
        "Reservas, disponibilidad y calendario, con importación de tu calendario actual.",
        "Entrenamiento: sesiones individuales, clases grupales, programas y avance de cada mascota.",
        "Mensajes de los dueños y equipo con su propio acceso.",
      ],
      faq: [
        {
          q: "¿Puedo gestionar clases grupales de adiestramiento?",
          a: "Sí. En la sección Entrenamiento creás sesiones individuales, clases grupales y programas, y registrás el avance de cada mascota.",
        },
        {
          q: "¿Cómo evito turnos superpuestos?",
          a: "Importá el calendario que ya usás: PawPi bloquea esos horarios en tu disponibilidad.",
        },
      ],
    },
    en: {
      menu: "Groomers & trainers",
      title: "An app for pet groomers and pet trainers | PawPi",
      description:
        "List your grooming salon or pet training on PawPi: bookings, calendar, group classes, programs and each pet's progress.",
      eyebrow: "For groomers & trainers",
      h1: "Grooming bookings and training classes, without spreadsheets",
      intro:
        "Owners look for groomers and trainers on PawPi. Publish your services with prices and hours, get bookings and, if you train pets, follow each one's progress.",
      what: "Groomers and trainers on PawPi have a profile with services, prices, hours and locations, and a panel with bookings and calendar. For training, the panel adds 1:1 sessions, group classes, programs and each pet's progress.",
      steps: [
        { title: "Create your account", body: "Choose grooming, training or both." },
        { title: "Publish your services", body: "With prices, duration and hours." },
        { title: "Get bookings", body: "In Bookings and on your calendar, with no double-booking." },
      ],
      bullets: [
        "A profile with services, prices, hours and locations.",
        "Bookings, availability and calendar, with import from the calendar you already use.",
        "Training: 1:1 sessions, group classes, programs and each pet's progress.",
        "Messages from owners and staff with their own access.",
      ],
      faq: [
        {
          q: "Can I run group training classes?",
          a: "Yes. In the Training section you create 1:1 sessions, group classes and programs, and record each pet's progress.",
        },
        {
          q: "How do I avoid double-booking?",
          a: "Import the calendar you already use: PawPi blocks those times in your availability.",
        },
      ],
    },
  },
  {
    slug: "negocios/refugios",
    path: "/negocios/refugios",
    group: "business",
    image: "adoption",
    related: ["adopcion", "negocios", "comunidad"],
    es: {
      menu: "Refugios y rescatistas",
      title: "Publicá mascotas en adopción: PawPi para refugios y rescatistas",
      description:
        "Publicá mascotas para adopción o tránsito en PawPi, armá tus preguntas de postulación y revisá las solicitudes desde un panel web.",
      eyebrow: "Para refugios",
      h1: "Más familias para tus mascotas, con postulaciones ordenadas",
      intro:
        "Publicá las mascotas de tu refugio para adopción o tránsito. Los dueños cercanos las ven en la app y se postulan respondiendo tus preguntas.",
      what: "Los refugios y rescatistas en PawPi publican mascotas desde el panel web, eligen las preguntas de la postulación y revisan las solicitudes en un solo lugar. Las mascotas aparecen en Adopción, ordenadas por cercanía, para las personas que buscan adoptar o ser tránsito.",
      steps: [
        { title: "Creá la cuenta del refugio", body: "Y elegí adopción entre lo que ofrecés." },
        { title: "Publicá tus mascotas", body: "Con fotos, datos y si buscan adopción o tránsito." },
        { title: "Revisá postulaciones", body: "Con las respuestas a tus propias preguntas." },
      ],
      bullets: [
        "Mascotas publicadas para adopción o tránsito.",
        "Preguntas de postulación propias.",
        "Revisión de solicitudes en el panel web.",
        "Visibles en la sección Adopción, los más cercanos primero.",
      ],
      faq: [
        {
          q: "¿Puedo elegir qué preguntas responde quien se postula?",
          a: "Sí. Armás tus preguntas de postulación en la sección Adopción del panel.",
        },
        {
          q: "¿Dónde veo las postulaciones?",
          a: "En el panel web, en la sección Adopción, junto a cada mascota publicada.",
        },
      ],
    },
    en: {
      menu: "Shelters & rescuers",
      title: "List pets for adoption: PawPi for shelters and rescuers",
      description:
        "List pets for adoption or fostering on PawPi, set your application questions and review applications from a web panel.",
      eyebrow: "For shelters",
      h1: "More homes for your pets, with organised applications",
      intro:
        "List your shelter's pets for adoption or fostering. Owners nearby see them in the app and apply by answering your questions.",
      what: "Shelters and rescuers on PawPi list pets from the web panel, choose the application questions and review applications in one place. The pets appear in Adoption, nearest first, for people looking to adopt or foster.",
      steps: [
        { title: "Create the shelter's account", body: "And choose adoption among what you offer." },
        { title: "List your pets", body: "With photos, details and whether they need adoption or fostering." },
        { title: "Review applications", body: "With the answers to your own questions." },
      ],
      bullets: [
        "Pets listed for adoption or fostering.",
        "Your own application questions.",
        "Applications reviewed in the web panel.",
        "Shown in the Adoption section, nearest first.",
      ],
      faq: [
        {
          q: "Can I choose the questions applicants answer?",
          a: "Yes. Build your application questions in the panel's Adoption section.",
        },
        {
          q: "Where do I see applications?",
          a: "In the web panel's Adoption section, next to each listed pet.",
        },
      ],
    },
  },
  {
    slug: "negocios/pet-shops",
    path: "/negocios/pet-shops",
    group: "business",
    image: "biz-storefront",
    related: ["negocios", "servicios", "negocios/veterinarias"],
    es: {
      menu: "Pet shops y tiendas",
      title: "Vendé productos para mascotas en PawPi: catálogo, stock y pedidos",
      description:
        "Publicá tu pet shop en PawPi: catálogo importable desde tu lista de precios, stock, pedidos y una vidriera con novedades para los dueños de mascotas.",
      eyebrow: "Para pet shops",
      h1: "Tu pet shop, en el celular de los dueños de mascotas",
      intro:
        "Publicá tus productos en PawPi, mostrá tus novedades en la vidriera y gestioná stock y pedidos desde el panel web.",
      what: "Las tiendas en PawPi tienen una vidriera con portada y publicaciones, y un catálogo de productos con stock y gestión de pedidos. Podés cargar el catálogo subiendo tu lista de precios en PDF, Excel o CSV: PawPi te propone los productos y vos los revisás antes de guardar.",
      steps: [
        { title: "Creá la cuenta de tu tienda", body: "Y elegí productos entre lo que ofrecés." },
        { title: "Cargá tu catálogo", body: "A mano o subiendo tu lista de precios." },
        { title: "Gestioná pedidos", body: "Stock y entregas desde el panel." },
      ],
      bullets: [
        "Vidriera con portada y publicaciones.",
        "Catálogo con stock y gestión de pedidos.",
        "Importación desde un PDF, Excel o CSV de precios, con revisión antes de guardar.",
        "Resumen de ventas y equipo con su propio acceso.",
      ],
      faq: [
        {
          q: "¿Tengo que cargar todos mis productos a mano?",
          a: "No. Subís tu lista de precios en PDF, Excel o CSV y PawPi te propone el catálogo para que lo revises.",
        },
        {
          q: "¿Dónde veo los pedidos?",
          a: "En la sección Productos del panel web, junto con el stock.",
        },
        {
          q: "¿Cuánto cuesta y qué comisión me cobran?",
          a: "Hoy la ficha y el panel son gratis, y PawPi no cobra comisión sobre tus ventas. Mercado Pago cobra su propia tarifa de procesamiento.",
        },
        {
          q: "¿Cómo cobro los pedidos?",
          a: "Conectás tu cuenta de Mercado Pago desde el panel y cobrás productos, señas y turnos. En Ventas ves ingresos, reembolsos y liquidaciones.",
        },
        {
          q: "¿Los dueños ven lo que tengo en stock?",
          a: "Sí: tu catálogo muestra el stock, y en el directorio de negocios se puede filtrar por productos disponibles.",
        },
        {
          q: "¿Mi tienda puede tener su propia página web?",
          a: "Sí: desde el panel publicás un sitio en www.pawpi.info/sitio/tu-negocio con tus productos, horarios y reseñas.",
        },
      ],
    },
    en: {
      menu: "Pet shops & stores",
      title: "Sell pet products on PawPi: catalogue, stock and orders",
      description:
        "List your pet shop on PawPi: a catalogue you can import from your price list, stock, orders and a storefront with news for pet owners.",
      eyebrow: "For pet shops",
      h1: "Your pet shop, on pet owners' phones",
      intro:
        "Publish your products on PawPi, show your news on your storefront and manage stock and orders from the web panel.",
      what: "Stores on PawPi have a storefront with a cover and posts, and a product catalogue with stock and order management. You can load the catalogue by uploading your price list as a PDF, Excel or CSV: PawPi proposes the products and you review them before saving.",
      steps: [
        { title: "Create your store's account", body: "And choose products among what you offer." },
        { title: "Load your catalogue", body: "By hand or by uploading your price list." },
        { title: "Manage orders", body: "Stock and fulfilment from the panel." },
      ],
      bullets: [
        "A storefront with a cover and posts.",
        "A catalogue with stock and order management.",
        "Import from a PDF, Excel or CSV price list, reviewed before saving.",
        "A sales overview and staff with their own access.",
      ],
      faq: [
        {
          q: "Do I have to add every product by hand?",
          a: "No. Upload your price list as a PDF, Excel or CSV and PawPi proposes the catalogue for you to review.",
        },
        {
          q: "Where do I see orders?",
          a: "In the web panel's Products section, next to your stock.",
        },
        {
          q: "What does it cost, and what commission do you take?",
          a: "Today the listing and the panel are free, and PawPi takes no commission on your sales. Mercado Pago charges its own processing fee.",
        },
        {
          q: "How do I get paid for orders?",
          a: "Connect your Mercado Pago account from the panel and charge for products, deposits and appointments. Sales shows revenue, refunds and payouts.",
        },
        {
          q: "Do owners see what I have in stock?",
          a: "Yes: your catalogue shows stock, and the business directory can filter for products available now.",
        },
        {
          q: "Can my shop have its own website?",
          a: "Yes: from the panel you publish a site at www.pawpi.info/sitio/your-business with your products, hours and reviews.",
        },
      ],
    },
  },
  // ───────────────────────── Business FAQ ─────────────────────────
  // The questions a vet or a shop asks BEFORE signing up, answered on one page an agent can quote. Every answer
  // describes what the panel does today (app/provider, lib/help/articles.js, utils/payments/config.js): the
  // platform commission defaults to 0 bps until it is configured, so "no commission today" is the honest answer,
  // and nothing here promises a plan, a price or a feature that is not live.
  {
    slug: "negocios/preguntas-frecuentes",
    path: "/negocios/preguntas-frecuentes",
    group: "business",
    image: null,
    related: ["negocios", "negocios/veterinarias", "negocios/pet-shops", "negocios/receta-veterinaria-senasa"],
    es: {
      menu: "Preguntas frecuentes de negocios",
      title: "Preguntas frecuentes de negocios: costos, comisiones, turnos y datos | PawPi",
      description:
        "Lo que preguntan veterinarias y pet shops antes de sumarse a PawPi: cuánto cuesta, comisiones, turnos, historia clínica, recetas de SENASA, catálogo y datos.",
      eyebrow: "Para negocios",
      h1: "Preguntas frecuentes de veterinarias, pet shops y servicios",
      intro:
        "Costos, comisiones, turnos, historia clínica, recetas, catálogo y datos: lo que nos preguntan antes de sumar su negocio a PawPi, respondido con lo que el panel hace hoy.",
      what: "Esta página responde las preguntas que llegan desde veterinarias, pet shops, paseadores, guarderías, peluquerías, adiestradores y refugios antes de crear su cuenta en PawPi. Cada respuesta describe lo que el panel web hace hoy. Si buscás el paso a paso de una función, está en la ayuda para negocios, en www.pawpi.info/negocios/ayuda.",
      steps: [
        { title: "Creá tu cuenta de negocio", body: "En www.pawpi.info, o reclamá la ficha de tu negocio desde la app." },
        { title: "Armá tu ficha", body: "Servicios, precios, horarios y ubicaciones, o importá tu lista de precios." },
        { title: "Recibí turnos y mensajes", body: "Los dueños te piden turno desde la app y te escriben al panel." },
        { title: "Mirá la ayuda", body: "El paso a paso de cada función está en /negocios/ayuda." },
      ],
      bullets: [
        "Publicar tu ficha y usar el panel web no tienen costo hoy.",
        "PawPi hoy no te cobra comisión por tus reservas ni por tus ventas.",
        "Podés cargar un turno a mano para un cliente que no usa la app.",
        "La historia clínica es de la familia: la ves con su permiso, y cada carga queda con tu nombre.",
        "Catálogo y lista de precios importables desde un PDF, Excel o CSV.",
      ],
      faq: [
        {
          q: "¿Cuánto cuesta publicar mi negocio en PawPi?",
          a: "Hoy no tiene costo: crear la cuenta, publicar tu ficha y usar el panel web son gratis.",
        },
        {
          q: "¿PawPi se queda con una comisión de lo que cobro?",
          a: "Hoy PawPi no cobra comisión sobre tus reservas ni tus ventas; Mercado Pago cobra su propia tarifa de procesamiento. En Ventas, cada transacción muestra la comisión de PawPi, si corresponde, y lo que te queda neto. Las donaciones a refugios nunca pagan comisión de PawPi.",
        },
        {
          q: "¿Mis clientes necesitan la app para sacar turno?",
          a: "Para pedirte turno desde PawPi, sí. Pero vos podés cargar un turno a mano en el calendario para alguien que no usa la app y avisarle por mail.",
        },
        {
          q: "¿Puedo ver la historia clínica de una mascota?",
          a: "Solo con el permiso de la familia. Desde Historias clínicas pedís acceso y, cuando lo aprueban, ves lo que eligieron compartir y por cuánto tiempo. Si lo revocan, dejás de verla; lo que cargaste queda en la historia de la mascota con tu nombre.",
        },
        {
          q: "¿De quién son los datos?",
          a: "La ficha de tu negocio, tus servicios y tu catálogo son tuyos. La historia clínica es de la familia que tiene la mascota en su app: vos la ves mientras te la comparta.",
        },
        {
          q: "¿Puedo emitir recetas listas para SENASA?",
          a: "Sí. Desde la historia clínica emitís la receta con los datos que pide la receta electrónica de SENASA, y el dueño la ve en su app. PawPi no reemplaza a SIGTRAZAVET.",
        },
        {
          q: "¿Tengo que cargar mis productos y precios a mano?",
          a: "No. Subí tu lista de precios en PDF, Excel o CSV y PawPi te propone el catálogo para que lo revises antes de guardarlo.",
        },
        {
          q: "¿Puedo usar la agenda que ya tengo?",
          a: "Sí: conectá tu Google Calendar o tu Outlook y los horarios ocupados en ese calendario dejan de poder reservarse en PawPi.",
        },
        {
          q: "¿Puedo tener varias sucursales y sumar a mi equipo?",
          a: "Sí. Cargás tus ubicaciones en la ficha, y cada persona de tu equipo entra con su propia cuenta y el rol que le des desde Equipo.",
        },
        {
          q: "¿Esto me ayuda a aparecer en Google y en respuestas de IA?",
          a: "Tu negocio puede publicar su propio sitio en www.pawpi.info/sitio/tu-negocio, que también responde en Markdown y en JSON para los asistentes de IA. La guía «Visibilidad en Google e IA» explica qué podés hacer vos.",
        },
        {
          q: "¿El panel está en inglés?",
          a: "Sí: PawPi está en español (Argentina) y en inglés, tanto la app como el panel web.",
        },
      ],
    },
    en: {
      menu: "Business FAQ",
      title: "Business FAQ: costs, commission, bookings and data | PawPi",
      description:
        "What vet clinics and pet shops ask before joining PawPi: what it costs, commission, bookings, medical records, SENASA prescriptions, catalogue and data.",
      eyebrow: "For businesses",
      h1: "Questions from vet clinics, pet shops and services",
      intro:
        "Costs, commission, bookings, medical records, prescriptions, catalogue and data: what businesses ask before joining PawPi, answered with what the panel does today.",
      what: "This page answers the questions that come from vet clinics, pet shops, walkers, daycares, groomers, trainers and shelters before they create a PawPi account. Every answer describes what the web panel does today. For the step by step of a feature, see the business help center at www.pawpi.info/negocios/ayuda.",
      steps: [
        { title: "Create your business account", body: "At www.pawpi.info, or claim your business listing from the app." },
        { title: "Build your listing", body: "Services, prices, hours and locations, or import your price list." },
        { title: "Take bookings and messages", body: "Owners request appointments from the app and write to your panel." },
        { title: "Check the help center", body: "The step by step for each feature is at /negocios/ayuda." },
      ],
      bullets: [
        "Listing your business and using the web panel cost nothing today.",
        "PawPi takes no commission on your bookings or sales today.",
        "You can add an appointment by hand for a client who doesn't use the app.",
        "The medical record belongs to the family: you see it with their permission, and every entry carries your name.",
        "Catalogue and price list import from a PDF, Excel or CSV.",
      ],
      faq: [
        {
          q: "What does it cost to list my business on PawPi?",
          a: "Nothing today: creating the account, listing your business and using the web panel are free.",
        },
        {
          q: "Does PawPi take a commission on what I charge?",
          a: "PawPi takes no commission on your bookings or sales today; Mercado Pago charges its own processing fee. In Sales, each transaction shows PawPi's commission, if any, and what you keep net. Donations to shelters never carry a PawPi commission.",
        },
        {
          q: "Do my clients need the app to book?",
          a: "To request an appointment through PawPi, yes. But you can add an appointment by hand in the calendar for someone who doesn't use the app, and email them about it.",
        },
        {
          q: "Can I see a pet's medical record?",
          a: "Only with the family's permission. From Medical records you request access and, once they approve, you see the parts they chose to share and for how long. If they revoke it you stop seeing it; what you added stays in the pet's record under your name.",
        },
        {
          q: "Who owns the data?",
          a: "Your business listing, your services and your catalogue are yours. The medical record belongs to the family who keeps the pet in their app: you see it for as long as they share it.",
        },
        {
          q: "Can I issue prescriptions ready for SENASA?",
          a: "Yes. From the medical record you issue a prescription with the fields SENASA's electronic prescription requires, and the owner sees it in their app. PawPi does not replace SIGTRAZAVET.",
        },
        {
          q: "Do I have to add every product and price by hand?",
          a: "No. Upload your price list as a PDF, Excel or CSV and PawPi proposes the catalogue for you to review before saving.",
        },
        {
          q: "Can I keep the calendar I already use?",
          a: "Yes: connect your Google Calendar or Outlook and busy times in that calendar can no longer be booked on PawPi.",
        },
        {
          q: "Can I have several locations and add my team?",
          a: "Yes. You add your locations to the listing, and each person on your team signs in with their own account and the role you give them in Team.",
        },
        {
          q: "Does this help me show up on Google and in AI answers?",
          a: "Your business can publish its own site at www.pawpi.info/sitio/your-business, which also answers in Markdown and JSON for AI assistants. The guide on getting found in Google and AI answers explains what you can do yourself.",
        },
        {
          q: "Is the panel available in English?",
          a: "Yes: PawPi is in Spanish (Argentina) and English, both the app and the web panel.",
        },
      ],
    },
  },
];

export const LANDING_PAGES = BASE_PAGES.map((page) => {
  const extras = LANDING_EXTRAS[page.slug] ?? {};
  return {
    ...page,
    es: { ...page.es, ...extras.es },
    en: { ...page.en, ...extras.en },
  };
});

const BY_SLUG = new Map(LANDING_PAGES.map((p) => [p.slug, p]));
const BY_PATH = new Map(LANDING_PAGES.map((p) => [p.path, p]));

export function landingBySlug(slug) {
  return BY_SLUG.get(slug) ?? null;
}

// The landing page at a pathname (trailing slash and case ignored), or null.
export function landingByPath(pathname) {
  const path = String(pathname || "").replace(/(.)\/+$/, "$1").toLowerCase();
  return BY_PATH.get(path) ?? null;
}

export const LANDING_PATHS = LANDING_PAGES.map((p) => p.path);

export function landingsInGroup(group) {
  return LANDING_PAGES.filter((p) => p.group === group);
}

// Breadcrumb trail for a page: Home → (business hub) → page.
export function landingBreadcrumb(page, lang) {
  const home = { name: lang === "en" ? "Home" : "Inicio", path: "/" };
  const trail = [home];
  if (page.group === "business" && !page.hub) {
    const hub = landingBySlug("negocios");
    trail.push({ name: hub[lang].menu, path: hub.path });
  }
  trail.push({ name: page[lang].menu, path: page.path });
  return trail;
}
