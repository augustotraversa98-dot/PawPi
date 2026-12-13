// The PawPi business help center (/negocios/ayuda): guides for businesses and vets, both languages, the ONE
// source for what each guide says. The index and guide pages (components/help/), their server-rendered <head>
// (lib/help/meta.js), the Markdown for agents (lib/agent/markdown.js), public/sitemap.xml and public/llms.txt
// all read this list.
//
// Every step describes a screen that exists in the business panel today (apps/web/src/app/provider, its i18n
// dictionaries). Written in PawPi's own words: no copied text, no invented numbers, businesses or reviews.
// Spanish is es-AR (voseo), like the rest of the public site. Each guide names the panel screen it is about
// (`panel`), so the page can link straight to it.
//
// Leaf module: no React, no router, relative imports only (scripts/generate-public-seo.mjs loads it with Node).

// Shown on every guide and sent as dateModified: bump it when the content changes.
export const HELP_UPDATED = "2026-12-13";

export const HELP_PATH = "/negocios/ayuda";

export const HELP_INDEX = {
  es: {
    menu: "Ayuda para negocios",
    title: "Ayuda para negocios y veterinarias | PawPi",
    description:
      "Guías paso a paso del panel de PawPi para negocios de mascotas: primeros pasos, Mi tienda, tu sitio web, calendario y reservas, Mercado Pago, donaciones, historia clínica y cómo aparecer en Google y en las respuestas de IA.",
    eyebrow: "PawPi Negocios · Ayuda",
    h1: "Ayuda para tu negocio en PawPi",
    intro:
      "Guías cortas, paso a paso, para cada parte del panel. Empezá por los primeros pasos y después andá directo a lo que necesites.",
    start: "¿Es tu primera vez?",
    startBody: "Dejá tu negocio listo para recibir reservas en unos minutos.",
    startCta: "Empezá acá",
    contactTitle: "¿No encontrás lo que buscás?",
    contactBody: "Escribinos y te respondemos nosotros, no un bot.",
  },
  en: {
    menu: "Help for businesses",
    title: "Help for pet businesses and vets | PawPi",
    description:
      "Step-by-step guides to the PawPi business panel: getting started, My store, your website, calendar and bookings, Mercado Pago, donations, medical records and how to show up on Google and in AI answers.",
    eyebrow: "PawPi for business · Help",
    h1: "Help for your business on PawPi",
    intro:
      "Short, step-by-step guides for every part of the panel. Start with getting started, then go straight to what you need.",
    start: "New here?",
    startBody: "Get your business ready to take bookings in a few minutes.",
    startCta: "Start here",
    contactTitle: "Can't find what you need?",
    contactBody: "Write to us and a person answers, not a bot.",
  },
};

export const HELP_CATEGORIES = [
  { key: "start", es: "Primeros pasos", en: "Getting started" },
  { key: "store", es: "Tu tienda y tu sitio web", en: "Your store and website" },
  { key: "schedule", es: "Horarios, calendario y reservas", en: "Hours, calendar and bookings" },
  { key: "money", es: "Cobros y donaciones", en: "Payments and donations" },
  { key: "vets", es: "Veterinarias", en: "Vets" },
  { key: "reach", es: "Que te encuentren", en: "Getting found" },
];

const ARTICLES = [
  // ───────────────────────────── Getting started ─────────────────────────────
  {
    slug: "primeros-pasos",
    category: "start",
    panel: "/provider",
    related: ["mi-tienda", "horarios-y-calendario", "mercado-pago"],
    es: {
      title: "Primeros pasos: tu negocio listo para recibir reservas",
      description:
        "Creá tu cuenta de negocio en PawPi, dejá que armemos tu perfil desde tu web o contándonos, y publicalo para que las familias te encuentren.",
      intro:
        "En PawPi tu negocio tiene un panel web en www.pawpi.info/provider. Desde ahí cargás lo que ofrecés, tus horarios y tus datos, y las familias te encuentran y reservan desde la app. Estos son los pasos para arrancar.",
      steps: [
        {
          title: "Creá tu cuenta de negocio",
          body: "Entrá a www.pawpi.info/account/signup, registrate y elegí el tipo de negocio: veterinaria, peluquería, paseos, guardería, adiestramiento, tienda o refugio. Podés ofrecer más de una cosa a la vez.",
        },
        {
          title: "Dejá que armemos tu perfil",
          body: "En «Armamos tu negocio por vos» pegá la dirección de tu sitio web, o contanos de tu negocio escribiendo o con tu voz. Leemos solo páginas públicas y te proponemos descripción, dirección, teléfono, redes, horarios, servicios y productos. Nada se guarda hasta que aceptes cada parte.",
        },
        {
          title: "Completá la lista de «Primeros pasos»",
          body: "El Panel te muestra qué falta: logo y descripción, al menos un servicio o producto, tus horarios, una ubicación en el mapa y tu primera publicación.",
        },
        {
          title: "Publicá tu negocio",
          body: "En Perfil tocá «Publicar». Desde ese momento las familias te encuentran en la búsqueda de la app PawPi. Podés dejar de publicarlo cuando quieras.",
        },
        {
          title: "Sumá a tu equipo",
          body: "En Equipo invitá a otras personas por su nombre de usuario de PawPi y elegí su rol. Mirá la guía de equipo y roles.",
        },
      ],
      tips: [
        "El panel está en español y en inglés: cambiá el idioma desde el selector del panel.",
        "Abajo a la derecha tenés «Hacelo por voz» para cargar horarios, turnos, servicios o productos hablando.",
      ],
      faq: [
        {
          q: "¿Cuánto cuesta usar PawPi con mi negocio?",
          a: "Crear la cuenta, publicar tu negocio y recibir reservas no tiene costo. Tu sitio web es gratis durante la beta. Si cobrás online con Mercado Pago, cada cobro muestra en Ventas lo que corresponde a PawPi y lo que te llega a vos.",
        },
        {
          q: "¿Mis clientes necesitan la app?",
          a: "Para reservar y pagar desde el teléfono, sí. Igual podés anotar en tu calendario turnos de clientes que no usan PawPi y mandarles los datos por email.",
        },
        {
          q: "Mi negocio ya aparece en PawPi, ¿qué hago?",
          a: "Podés reclamar la ficha desde la app PawPi, en la página de tu negocio. Una vez aprobada, la manejás desde este panel.",
        },
      ],
    },
    en: {
      title: "Getting started: your business ready to take bookings",
      description:
        "Create your PawPi business account, let us build your profile from your website or a quick description, and publish it so families can find you.",
      intro:
        "On PawPi your business gets a web panel at www.pawpi.info/provider. There you add what you offer, your hours and your details, and families find and book you from the app. These are the steps to get going.",
      steps: [
        {
          title: "Create your business account",
          body: "Go to www.pawpi.info/account/signup, sign up and choose your kind of business: vet, groomer, walks, daycare, training, shop or shelter. You can offer more than one thing.",
        },
        {
          title: "Let us build your profile",
          body: "In \"We set up your business for you\", paste your website address, or tell us about your business by typing or by voice. We only read public pages and propose a description, address, phone, social links, hours, services and products. Nothing is saved until you accept each part.",
        },
        {
          title: "Finish the \"Getting started\" list",
          body: "The Dashboard shows what is missing: logo and description, at least one service or product, your hours, a location on the map and your first post.",
        },
        {
          title: "Publish your business",
          body: "In Profile, tap \"Publish\". From then on families find you in the PawPi app search. You can unpublish at any time.",
        },
        {
          title: "Bring in your team",
          body: "In Staff, invite people by their PawPi username and choose their role. See the team and roles guide.",
        },
      ],
      tips: [
        "The panel is in Spanish and English: switch language from the panel's selector.",
        "Bottom right you have \"Do it by voice\" to add hours, appointments, services or products by talking.",
      ],
      faq: [
        {
          q: "How much does PawPi cost for my business?",
          a: "Creating the account, publishing your business and taking bookings are free. Your website is free during the beta. If you take online payments with Mercado Pago, each charge in Sales shows PawPi's part and what reaches you.",
        },
        {
          q: "Do my clients need the app?",
          a: "To book and pay from their phone, yes. You can still add appointments for clients who don't use PawPi to your calendar and email them the details.",
        },
        {
          q: "My business is already listed on PawPi. What do I do?",
          a: "Claim the listing from the PawPi app, on your business page. Once approved, you manage it from this panel.",
        },
      ],
    },
  },
  {
    slug: "equipo-y-roles",
    category: "start",
    panel: "/provider/staff",
    related: ["primeros-pasos", "reservas"],
    es: {
      title: "Equipo y roles: quién puede hacer qué en tu panel",
      description:
        "Invitá a tu equipo al panel de PawPi por nombre de usuario, elegí su rol y asignales reservas.",
      intro:
        "Cada persona entra con su propia cuenta de PawPi, así sabés quién hizo cada cosa. El titular del negocio no se puede quitar ni cambiar.",
      steps: [
        {
          title: "Invitá a alguien",
          body: "En Equipo escribí su nombre de usuario de PawPi, elegí un rol y tocá «Invitar». Le llega la invitación y la acepta desde su cuenta.",
        },
        {
          title: "Elegí el rol justo",
          body: "Administración puede cambiar el negocio, el sitio y los precios. Equipo gestiona el día a día de las reservas. Profesional veterinario además trabaja en las historias clínicas que las familias comparten.",
        },
        {
          title: "Asigná reservas",
          body: "En Reservas o en el Calendario abrí un turno y elegí «Asignar a» para que quede a cargo de una persona del equipo.",
        },
        {
          title: "Quitá a alguien cuando se va",
          body: "En Equipo tocá «Quitar». Pierde el acceso enseguida, y si vuelve podés invitarlo de nuevo.",
        },
      ],
      tips: ["Lo que alguien del equipo escribe en una historia clínica queda con su nombre, incluso si después deja el negocio."],
      faq: [
        {
          q: "¿Cuántas personas puedo sumar?",
          a: "Las que necesites. Cada una entra con su propia cuenta.",
        },
      ],
    },
    en: {
      title: "Team and roles: who can do what in your panel",
      description:
        "Invite your team to the PawPi panel by username, choose their role and assign them bookings.",
      intro:
        "Everyone signs in with their own PawPi account, so you know who did what. The business owner can't be removed or changed.",
      steps: [
        {
          title: "Invite someone",
          body: "In Staff, type their PawPi username, choose a role and tap \"Invite\". They get the invitation and accept it from their account.",
        },
        {
          title: "Pick the right role",
          body: "Admin can change the business, the website and prices. Staff handles day-to-day bookings. Veterinary professional also works in the medical records families share.",
        },
        {
          title: "Assign bookings",
          body: "In Bookings or the Calendar, open an appointment and choose \"Assign to\" to put a team member in charge.",
        },
        {
          title: "Remove someone who leaves",
          body: "In Staff, tap \"Remove\". They lose access right away, and you can invite them again later.",
        },
      ],
      tips: ["What a team member writes in a medical record keeps their name, even after they leave the business."],
      faq: [
        {
          q: "How many people can I add?",
          a: "As many as you need. Each one signs in with their own account.",
        },
      ],
    },
  },

  // ───────────────────────────── Store and website ─────────────────────────────
  {
    slug: "mi-tienda",
    category: "store",
    panel: "/provider/storefront",
    related: ["servicios-y-productos", "mi-sitio-web"],
    es: {
      title: "Mi tienda: lo que ven tus clientes en la app",
      description:
        "Armá tu página en la app PawPi: portada, publicaciones, servicios, productos, ubicaciones, reseñas, y el orden y lo destacado.",
      intro:
        "Mi tienda reúne todo lo que ven las familias cuando abren tu negocio en PawPi. Cada parte se abre y se completa ahí mismo, y con «Ver como cliente» ves el resultado.",
      steps: [
        {
          title: "Subí una foto de portada",
          body: "Es lo primero que se ve. Elegí una foto horizontal de tu local, tu equipo o tus mascotas atendidas.",
        },
        {
          title: "Publicá novedades",
          body: "Escribí un anuncio y sumá fotos o un video. Las publicaciones aparecen en tu tienda y las podés editar o borrar después.",
        },
        {
          title: "Cargá servicios, productos y ubicaciones",
          body: "Desde Mi tienda entrás a Servicios, Productos y Ubicaciones. Mirá la guía de servicios y productos.",
        },
        {
          title: "Ordená y destacá",
          body: "En «Ordenar y destacar» arrastrá las secciones y los elementos al orden que quieras, destacá un servicio o producto, y poné un precio anterior para mostrar una rebaja.",
        },
        {
          title: "Mirala como cliente",
          body: "«Ver como cliente» te muestra tu tienda tal como la ve una familia, incluso antes de publicarla.",
        },
      ],
      tips: [
        "Las reseñas las dejan las familias después de un turno que marcaste como completado. No se pueden cargar a mano.",
      ],
      faq: [
        {
          q: "¿Mi tienda y mi sitio web son lo mismo?",
          a: "No. Mi tienda es tu página dentro de la app PawPi. Tu sitio web es una página propia en internet, armada con los mismos datos. Los dos se actualizan cuando cambiás algo en el panel.",
        },
      ],
    },
    en: {
      title: "My store: what your clients see in the app",
      description:
        "Build your page in the PawPi app: cover, posts, services, products, locations, reviews, plus ordering and highlights.",
      intro:
        "My store gathers everything families see when they open your business in PawPi. You open and fill in each part right there, and \"View as client\" shows you the result.",
      steps: [
        {
          title: "Upload a cover photo",
          body: "It is the first thing people see. Choose a landscape photo of your place, your team or the pets you care for.",
        },
        {
          title: "Post updates",
          body: "Write an announcement and add photos or a video. Posts appear in your store and you can edit or delete them later.",
        },
        {
          title: "Add services, products and locations",
          body: "From My store you reach Services, Products and Locations. See the services and products guide.",
        },
        {
          title: "Order and highlight",
          body: "In \"Order and highlight\", drag sections and items into the order you want, highlight a service or product, and set a previous price to show a discount.",
        },
        {
          title: "See it as a client",
          body: "\"View as client\" shows your store exactly as a family sees it, even before you publish.",
        },
      ],
      tips: [
        "Families leave reviews after an appointment you marked as completed. Reviews can't be added by hand.",
      ],
      faq: [
        {
          q: "Are My store and My website the same thing?",
          a: "No. My store is your page inside the PawPi app. Your website is a page of your own on the internet, built from the same data. Both update when you change something in the panel.",
        },
      ],
    },
  },
  {
    slug: "servicios-y-productos",
    category: "store",
    panel: "/provider/services",
    related: ["mi-tienda", "mercado-pago", "reservas"],
    es: {
      title: "Servicios y productos: precios, duración, seña y stock",
      description:
        "Cargá tus servicios con precio, duración y pago al reservar, tus productos con stock, o importalos desde una lista de precios en PDF o Excel.",
      intro:
        "Los servicios son lo que las familias reservan con turno. Los productos son lo que venden en tu tienda. Podés cargarlos de a uno o subir tu lista de precios entera.",
      steps: [
        {
          title: "Agregá un servicio",
          body: "En Servicios tocá «Agregar servicio» y completá nombre, duración en minutos, precio y una descripción opcional.",
        },
        {
          title: "Elegí cómo se paga al reservar",
          body: "Sin pago online (se paga en el lugar), una seña por adelantado, o el precio completo por adelantado. Los pagos online necesitan Mercado Pago conectado.",
        },
        {
          title: "Decidí qué puede cambiar el cliente",
          body: "Activá si el cliente puede cancelar o reprogramar solo. Si reprograma, el horario anterior se libera automáticamente.",
        },
        {
          title: "Cargá productos con stock",
          body: "En Productos sumá nombre, precio, fotos y cantidad en stock. Marcá «Requiere receta» en los que solo se venden a clientes de una veterinaria.",
        },
        {
          title: "O importá tu lista de precios",
          body: "En «Importar desde una lista de precios o un menú» subí un PDF o un Excel/CSV. Te proponemos cada fila como servicio o producto; la editás y la aplicás u omitís.",
        },
      ],
      tips: [
        "Desactivá un servicio en lugar de borrarlo: deja de poder reservarse y lo reactivás cuando quieras.",
      ],
      faq: [
        {
          q: "¿Puedo importar mis clientes y mascotas?",
          a: "Todavía no. Hoy la importación lee servicios y productos. Las mascotas llegan con su historia cuando la familia reserva o la comparte con vos.",
        },
      ],
    },
    en: {
      title: "Services and products: prices, duration, deposits and stock",
      description:
        "Add services with price, duration and payment at booking, products with stock, or import them from a PDF or Excel price list.",
      intro:
        "Services are what families book an appointment for. Products are what you sell in your store. Add them one by one or upload your whole price list.",
      steps: [
        {
          title: "Add a service",
          body: "In Services, tap \"Add service\" and fill in the name, duration in minutes, price and an optional description.",
        },
        {
          title: "Choose how booking is paid",
          body: "No online payment (pay in person), a deposit up front, or the full price up front. Online payments need Mercado Pago connected.",
        },
        {
          title: "Decide what the client can change",
          body: "Turn on whether the client can cancel or reschedule on their own. When they reschedule, the old slot is freed automatically.",
        },
        {
          title: "Add products with stock",
          body: "In Products, add the name, price, photos and quantity in stock. Mark \"Requires prescription\" on items sold only to a vet's clients.",
        },
        {
          title: "Or import your price list",
          body: "In \"Import from a price list or menu\", upload a PDF or an Excel/CSV file. We propose each row as a service or product; you edit it and apply or skip it.",
        },
      ],
      tips: [
        "Deactivate a service instead of deleting it: it can't be booked any more and you can reactivate it any time.",
      ],
      faq: [
        {
          q: "Can I import my clients and pets?",
          a: "Not yet. Today the import reads services and products. Pets arrive with their record when the family books or shares it with you.",
        },
      ],
    },
  },
  {
    slug: "mi-sitio-web",
    category: "store",
    panel: "/provider/site",
    related: ["visibilidad-en-google-e-ia", "mi-tienda"],
    es: {
      title: "Mi sitio web: tu propia página, armada con tus datos de PawPi",
      description:
        "Publicá un sitio web para tu negocio en pawpi.info con tus servicios, productos, horarios y reseñas, elegí estilo, color y tipografías, y editalo hablando.",
      intro:
        "Tu sitio web se arma solo con lo que ya cargaste en el panel y se actualiza cada vez que cambiás algo. Vive en www.pawpi.info/sitio/ más el nombre de tu negocio, y es gratis durante la beta.",
      steps: [
        {
          title: "Publicá primero tu perfil",
          body: "El sitio se puede publicar cuando tu negocio ya está publicado en PawPi.",
        },
        {
          title: "Completá lo que muestra",
          body: "«Qué muestra tu sitio» te dice qué falta: servicios, dirección y horarios, logo, foto de portada y descripción.",
        },
        {
          title: "Elegí el estilo",
          body: "Hay tres estilos (Moderno, Editorial y Tienda), el color de tu marca, un segundo color sugerido y pares de tipografías. La vista previa cambia al instante, en computadora y en celular, en español y en inglés.",
        },
        {
          title: "Escribí tus textos",
          body: "Una frase principal, «Sobre nosotros» y tu número de WhatsApp, que suma un botón para que te escriban.",
        },
        {
          title: "O editalo hablando",
          body: "En «Editá hablando» contá con tus palabras qué querés cambiar, por ejemplo «hacé más profesional la descripción y subí 10% el baño». Ves cada cambio antes y después, y solo se guarda lo que aceptás.",
        },
        {
          title: "Publicalo y compartilo",
          body: "Tocá «Publicar mi sitio», copiá el enlace y sumalo a tu Instagram, Google y WhatsApp. Podés despublicarlo cuando quieras.",
        },
      ],
      tips: [
        "Solo el titular o alguien con rol de Administración puede cambiar el sitio.",
      ],
      faq: [
        {
          q: "¿Puedo usar mi propio dominio?",
          a: "Todavía no. Por ahora el sitio vive en pawpi.info. Los dominios propios están planeados.",
        },
        {
          q: "¿Tengo que actualizar el sitio cuando cambio un precio?",
          a: "No. El sitio lee tus datos del panel, así que un precio, un horario o un producto nuevo aparecen solos.",
        },
      ],
    },
    en: {
      title: "My website: your own site, built from your PawPi data",
      description:
        "Publish a website for your business on pawpi.info with your services, products, hours and reviews, choose style, colour and fonts, and edit it by talking.",
      intro:
        "Your website builds itself from what you already added in the panel and updates whenever you change something. It lives at www.pawpi.info/sitio/ plus your business name, and it is free during the beta.",
      steps: [
        {
          title: "Publish your profile first",
          body: "The website can be published once your business is published on PawPi.",
        },
        {
          title: "Fill in what it shows",
          body: "\"What your site shows\" tells you what's missing: services, address and hours, logo, cover photo and description.",
        },
        {
          title: "Choose the look",
          body: "There are three styles (Modern, Editorial and Shop), your brand colour, a suggested second colour and font pairs. The preview updates instantly, on desktop and phone, in Spanish and English.",
        },
        {
          title: "Write your texts",
          body: "A headline, \"About us\" and your WhatsApp number, which adds a button for people to message you.",
        },
        {
          title: "Or edit it by talking",
          body: "In \"Edit by talking\", say in your own words what to change, for example \"make the description more professional and raise the bath price by 10%\". You see each change before and after, and only what you accept is saved.",
        },
        {
          title: "Publish and share it",
          body: "Tap \"Publish my site\", copy the link and add it to your Instagram, Google profile and WhatsApp. You can unpublish any time.",
        },
      ],
      tips: ["Only the owner or someone with the Admin role can change the website."],
      faq: [
        {
          q: "Can I use my own domain?",
          a: "Not yet. For now the site lives on pawpi.info. Own domains are planned.",
        },
        {
          q: "Do I need to update the site when I change a price?",
          a: "No. The site reads your panel data, so a new price, hour or product shows up on its own.",
        },
      ],
    },
  },

  // ───────────────────────────── Schedule ─────────────────────────────
  {
    slug: "horarios-y-calendario",
    category: "schedule",
    panel: "/provider/calendar",
    related: ["reservas", "conectar-un-calendario"],
    es: {
      title: "Horarios y calendario: turnos, bloqueos y clientes sin la app",
      description:
        "Cargá tus horarios de atención, agregá turnos y bloqueos en el calendario, movelos arrastrando y avisale al cliente por email.",
      intro:
        "Tus horarios de atención son lo que ven las familias al reservar. El calendario junta esas reservas con los turnos que agregás vos, incluso de clientes que no usan PawPi.",
      steps: [
        {
          title: "Cargá tus horarios de atención",
          body: "En Horario de atención agregá cada día con su hora de inicio y fin. «Copiar a martes–viernes» repite el lunes en los días hábiles. Un horario inactivo no se puede reservar.",
        },
        {
          title: "Agregá un turno",
          body: "En Calendario hacé clic o tocá un horario libre, elegí «Turno» y completá cliente, mascota y servicio. Si el cliente ya usa PawPi, lo ve en su app y le llega un aviso; si no, podés mandarle los datos por email.",
        },
        {
          title: "Bloqueá tiempo",
          body: "Elegí «Bloquear horario» para un almuerzo, una cirugía o un día libre. Nadie puede reservar en ese rato.",
        },
        {
          title: "Mové o alargá un turno",
          body: "Arrastralo a otro horario, o arrastrá su borde de abajo para cambiar la duración. Antes de mover te pedimos confirmación y el cliente recibe el nuevo horario.",
        },
        {
          title: "Cambiá entre semana y día",
          body: "Usá «Semana» o «Día», y «Ver lista» para pasar a Reservas.",
        },
      ],
      tips: [
        "Si guardás un turno fuera de tu horario de atención, te avisamos pero te dejamos hacerlo.",
      ],
      faq: [
        {
          q: "¿Puedo tener horarios distintos por persona o por sucursal?",
          a: "Cada ubicación tiene sus horarios. Los horarios por integrante o por servicio todavía no se editan desde esta pantalla.",
        },
      ],
    },
    en: {
      title: "Hours and calendar: appointments, blocks and clients without the app",
      description:
        "Set your opening hours, add appointments and blocks in the calendar, drag to move them and email the client.",
      intro:
        "Your opening hours are what families see when booking. The calendar brings those bookings together with appointments you add yourself, even for clients who don't use PawPi.",
      steps: [
        {
          title: "Set your opening hours",
          body: "In Opening hours, add each day with its start and end time. \"Copy to Tuesday–Friday\" repeats Monday on weekdays. An inactive slot can't be booked.",
        },
        {
          title: "Add an appointment",
          body: "In Calendar, click or tap a free slot, choose \"Appointment\" and fill in client, pet and service. If the client uses PawPi they see it in their app and get a notice; if not, you can email them the details.",
        },
        {
          title: "Block time",
          body: "Choose \"Block time\" for lunch, a surgery or a day off. Nobody can book during it.",
        },
        {
          title: "Move or lengthen an appointment",
          body: "Drag it to another slot, or drag its bottom edge to change the duration. We ask you to confirm before moving and the client gets the new time.",
        },
        {
          title: "Switch between week and day",
          body: "Use \"Week\" or \"Day\", and \"List view\" to go to Bookings.",
        },
      ],
      tips: ["If you save an appointment outside your opening hours, we warn you but let you do it."],
      faq: [
        {
          q: "Can I have different hours per person or location?",
          a: "Each location has its own hours. Hours per team member or per service can't be edited on this screen yet.",
        },
      ],
    },
  },
  {
    slug: "reservas",
    category: "schedule",
    panel: "/provider/bookings",
    related: ["horarios-y-calendario", "mercado-pago", "equipo-y-roles"],
    es: {
      title: "Reservas: confirmar, rechazar, completar y reembolsar",
      description:
        "Gestioná las reservas que piden las familias: estados, pagos online, asignación al equipo, reembolsos y reseñas.",
      intro:
        "Reservas es la lista de turnos que piden las familias desde la app. Podés buscar por mascota, dueño, servicio o número, y ordenar por fecha del turno o de creación.",
      steps: [
        {
          title: "Confirmá o rechazá",
          body: "Una reserva nueva llega como «Solicitada». Confirmala para que la familia la vea confirmada, o rechazala si no podés atender.",
        },
        {
          title: "Mirá el estado del pago",
          body: "Si el servicio pide pago online, la reserva muestra «Esperando pago» y el turno queda guardado 30 minutos. Si no se paga a tiempo, el turno se libera solo.",
        },
        {
          title: "Asignala",
          body: "Elegí quién del equipo queda a cargo con «Asignar».",
        },
        {
          title: "Marcala como completada",
          body: "Después del turno, «Marcar como completada». Ahí la familia puede dejarte una reseña.",
        },
        {
          title: "Reembolsá si cancelás",
          body: "En una reserva cancelada que se pagó online, «Reembolsar» le devuelve el pago completo al cliente desde tu cuenta de Mercado Pago.",
        },
      ],
      tips: [
        "En una veterinaria, desde la reserva podés abrir la historia clínica de la mascota si la familia te la comparte.",
      ],
      faq: [
        {
          q: "¿Me avisan cuando llega una reserva?",
          a: "Sí, en la campana del panel y de la app en modo negocio. Revisá tus preferencias de avisos en Configuración.",
        },
      ],
    },
    en: {
      title: "Bookings: confirm, decline, complete and refund",
      description:
        "Manage the bookings families request: statuses, online payments, team assignment, refunds and reviews.",
      intro:
        "Bookings lists the appointments families request from the app. Search by pet, owner, service or number, and sort by appointment date or creation date.",
      steps: [
        {
          title: "Confirm or decline",
          body: "A new booking arrives as \"Requested\". Confirm it so the family sees it confirmed, or decline it if you can't take it.",
        },
        {
          title: "Check the payment status",
          body: "If the service asks for online payment, the booking shows \"Awaiting payment\" and the slot is held for 30 minutes. If it isn't paid in time, the slot is freed automatically.",
        },
        {
          title: "Assign it",
          body: "Choose who on your team is in charge with \"Assign\".",
        },
        {
          title: "Mark it as completed",
          body: "After the appointment, \"Mark as completed\". The family can then leave you a review.",
        },
        {
          title: "Refund if you cancel",
          body: "On a cancelled booking paid online, \"Refund\" returns the full payment to the client from your Mercado Pago account.",
        },
      ],
      tips: ["At a vet, you can open the pet's medical record from the booking when the family shares it with you."],
      faq: [
        {
          q: "Am I notified when a booking arrives?",
          a: "Yes, in the bell of the panel and of the app in business mode. Check your notification preferences in Settings.",
        },
      ],
    },
  },
  {
    slug: "conectar-un-calendario",
    category: "schedule",
    panel: "/provider/calendar-import",
    related: ["horarios-y-calendario"],
    es: {
      title: "Conectar Google Calendar u Outlook para no tener turnos superpuestos",
      description:
        "Conectá tu Google Calendar u Outlook a PawPi: los horarios ocupados de ese calendario dejan de poder reservarse.",
      intro:
        "Si ya anotás turnos en otro calendario, conectalo. Solo leemos cuándo estás ocupado, no los detalles de cada evento. Es opcional.",
      steps: [
        {
          title: "Copiá el enlace privado de tu calendario",
          body: "En Google Calendar: Configuración, tu calendario, «Dirección secreta en formato iCal». En Outlook: Configuración, Calendario, Calendarios compartidos, Publicar.",
        },
        {
          title: "Pegalo en PawPi",
          body: "En «Conectar un calendario» pegá el enlace completo (empieza con https://) y tocá «Conectar».",
        },
        {
          title: "Revisá la sincronización",
          body: "Te mostramos cuántos horarios ocupados importamos y cuándo fue la última vez. Con «Actualizar ahora» lo forzás.",
        },
        {
          title: "Quitalo cuando quieras",
          body: "Si lo quitás, borramos los horarios ocupados importados y vuelven a estar disponibles.",
        },
      ],
      tips: ["El enlace es privado: no lo compartas fuera del panel."],
      faq: [
        {
          q: "¿Las reservas de PawPi aparecen en mi Google Calendar?",
          a: "Esta conexión lee tu calendario hacia PawPi. Para ver todo junto, usá el Calendario del panel.",
        },
      ],
    },
    en: {
      title: "Connect Google Calendar or Outlook to avoid double bookings",
      description:
        "Connect your Google Calendar or Outlook to PawPi: busy times in that calendar can no longer be booked.",
      intro:
        "If you already note appointments in another calendar, connect it. We only read when you are busy, not the details of each event. It's optional.",
      steps: [
        {
          title: "Copy your calendar's private link",
          body: "In Google Calendar: Settings, your calendar, \"Secret address in iCal format\". In Outlook: Settings, Calendar, Shared calendars, Publish.",
        },
        {
          title: "Paste it in PawPi",
          body: "In \"Connect a calendar\", paste the full link (it starts with https://) and tap \"Connect\".",
        },
        {
          title: "Check the sync",
          body: "We show how many busy times we imported and when we last synced. \"Refresh now\" forces it.",
        },
        {
          title: "Remove it any time",
          body: "If you remove it, we delete the imported busy times and those slots become bookable again.",
        },
      ],
      tips: ["The link is private: don't share it outside the panel."],
      faq: [
        {
          q: "Do PawPi bookings show up in my Google Calendar?",
          a: "This connection reads your calendar into PawPi. To see everything together, use the panel's Calendar.",
        },
      ],
    },
  },

  // ───────────────────────────── Money ─────────────────────────────
  {
    slug: "mercado-pago",
    category: "money",
    panel: "/provider/sales",
    related: ["servicios-y-productos", "reservas", "donaciones"],
    es: {
      title: "Cobrar con Mercado Pago y entender tus ventas",
      description:
        "Conectá tu cuenta de Mercado Pago para cobrar señas, turnos y productos en PawPi, y mirá ingresos, comisiones, reembolsos y liquidaciones en Ventas.",
      intro:
        "Los cobros online de PawPi van a tu propia cuenta de Mercado Pago. En Ventas ves lo que cobraste, lo que ya te llegó y cada transacción.",
      steps: [
        {
          title: "Conectá Mercado Pago",
          body: "En Ventas tocá «Conectar con Mercado Pago», iniciá sesión en Mercado Pago y aceptá. Volvés al panel con la cuenta conectada.",
        },
        {
          title: "Pedí pago al reservar",
          body: "En cada servicio elegí seña o precio completo por adelantado. Los productos de tu tienda se pagan al comprarlos.",
        },
        {
          title: "Leé tus números",
          body: "Ventas muestra ingresos netos, bruto, la comisión de PawPi, los reembolsos y un gráfico por mes. Mercado Pago cobra aparte su propia tarifa.",
        },
        {
          title: "Conciliá",
          body: "«Conciliación» compara lo que ganaste con lo que ya te liquidaron, y la lista de transacciones trae el número de operación de Mercado Pago para buscarla allá.",
        },
        {
          title: "Si algo falla, reconectá",
          body: "Si los pagos no se procesan, desconectá Mercado Pago y volvé a conectarlo para renovar el vínculo.",
        },
      ],
      tips: [
        "Si desconectás Mercado Pago, los pagos online de tus servicios y productos se frenan hasta que lo vuelvas a conectar.",
      ],
      faq: [
        {
          q: "¿Puedo emitir factura de ARCA desde PawPi?",
          a: "Todavía no. Por ahora facturá desde tu sistema habitual; cada transacción en Ventas trae fecha, cliente e importes para hacerlo.",
        },
        {
          q: "¿Cuánto cobra PawPi?",
          a: "Cada transacción muestra la comisión de PawPi, si corresponde, y lo que te queda neto. Las donaciones no pagan comisión de PawPi.",
        },
      ],
    },
    en: {
      title: "Take payments with Mercado Pago and understand your sales",
      description:
        "Connect your Mercado Pago account to charge deposits, appointments and products on PawPi, and see revenue, commissions, refunds and payouts in Sales.",
      intro:
        "PawPi's online payments go to your own Mercado Pago account. In Sales you see what you charged, what has already reached you and every transaction.",
      steps: [
        {
          title: "Connect Mercado Pago",
          body: "In Sales, tap \"Connect with Mercado Pago\", sign in to Mercado Pago and accept. You come back to the panel with the account connected.",
        },
        {
          title: "Ask for payment at booking",
          body: "On each service, choose a deposit or the full price up front. Products in your store are paid when bought.",
        },
        {
          title: "Read your numbers",
          body: "Sales shows net revenue, gross, PawPi's commission, refunds and a monthly chart. Mercado Pago charges its own fee separately.",
        },
        {
          title: "Reconcile",
          body: "\"Reconciliation\" compares what you earned with what has been paid out, and the transaction list carries the Mercado Pago operation number so you can find it there.",
        },
        {
          title: "If something fails, reconnect",
          body: "If payments aren't going through, disconnect Mercado Pago and connect it again to renew the link.",
        },
      ],
      tips: [
        "If you disconnect Mercado Pago, online payments for your services and products stop until you connect it again.",
      ],
      faq: [
        {
          q: "Can I issue ARCA invoices from PawPi?",
          a: "Not yet. For now, invoice from your usual system; each transaction in Sales has the date, client and amounts you need.",
        },
        {
          q: "How much does PawPi charge?",
          a: "Each transaction shows PawPi's commission, if any, and what you keep net. Donations carry no PawPi commission.",
        },
      ],
    },
  },
  {
    slug: "donaciones",
    category: "money",
    panel: "/provider/adoption",
    related: ["mercado-pago"],
    es: {
      title: "Donaciones para refugios: Mercado Pago y transferencia",
      description:
        "Recibí donaciones para tu refugio desde la página de tus mascotas en adopción, con Mercado Pago y sin comisión de PawPi, o por transferencia.",
      intro:
        "Si tenés un refugio, las personas pueden donar desde la página de cualquiera de tus mascotas en adopción con el botón «Donar a este lugar». El botón aparece cuando configurás al menos una forma de donar.",
      steps: [
        {
          title: "Publicá tus perros en adopción",
          body: "En Adopción cargá cada perro con fotos y datos, y revisá ahí las solicitudes que llegan.",
        },
        {
          title: "Conectá Mercado Pago",
          body: "Desde Ventas. Quien dona elige el monto y paga con Mercado Pago. PawPi no cobra comisión sobre las donaciones; Mercado Pago cobra la suya.",
        },
        {
          title: "Sumá tus datos de transferencia",
          body: "En Donaciones escribí tu alias, CBU o CVU y el nombre del titular. Lo ven con un botón para copiarlo.",
        },
        {
          title: "Seguí lo que llega",
          body: "Las donaciones por Mercado Pago aparecen en Ventas como «Donación». Las transferencias las ves en tu banco.",
        },
      ],
      tips: ["Borrá los datos de transferencia cuando ya no quieras recibirlas por esa vía."],
      faq: [
        {
          q: "¿Puedo cobrar un cargo de adopción?",
          a: "Sí. Al publicar un perro podés poner un costo de adopción (vacío es gratis). Lo cobrado por PawPi aparece en Ventas como «Cargo de adopción».",
        },
      ],
    },
    en: {
      title: "Donations for shelters: Mercado Pago and bank transfer",
      description:
        "Receive donations for your shelter from your adoption pets' pages, with Mercado Pago and no PawPi commission, or by bank transfer.",
      intro:
        "If you run a shelter, people can donate from any of your adoption pets' pages with the \"Donate to this place\" button. The button appears once you set up at least one way to donate.",
      steps: [
        {
          title: "List your dogs for adoption",
          body: "In Adoption, add each dog with photos and details, and review incoming applications there.",
        },
        {
          title: "Connect Mercado Pago",
          body: "From Sales. Donors choose the amount and pay with Mercado Pago. PawPi charges no commission on donations; Mercado Pago charges its own.",
        },
        {
          title: "Add your transfer details",
          body: "In Donations, write your alias, CBU or CVU and the account holder's name. Donors see it with a copy button.",
        },
        {
          title: "Track what comes in",
          body: "Mercado Pago donations appear in Sales as \"Donation\". Transfers show up in your bank.",
        },
      ],
      tips: ["Clear the transfer details when you no longer want donations that way."],
      faq: [
        {
          q: "Can I charge an adoption fee?",
          a: "Yes. When you list a dog you can set an adoption fee (blank means free). What is charged through PawPi appears in Sales as \"Adoption fee\".",
        },
      ],
    },
  },

  // ───────────────────────────── Vets ─────────────────────────────
  {
    slug: "historia-clinica",
    category: "vets",
    panel: "/provider/clinical",
    related: ["recetas", "recordatorios-de-tratamiento", "reservas"],
    es: {
      title: "Historia clínica: ver y cargar con permiso de la familia",
      description:
        "Cómo una veterinaria accede a la historia clínica de una mascota en PawPi, pide acceso, y agrega notas, vacunas, estudios y documentos.",
      intro:
        "En PawPi la historia clínica es de la familia: ella decide con qué veterinaria la comparte, qué partes y por cuánto tiempo. Cada consulta y cada carga queda registrada.",
      steps: [
        {
          title: "Encontrá a la mascota",
          body: "En Historias clínicas buscá por nombre. Las mascotas se agrupan en «Con acceso», «Con turno próximo, sin acceso» y «Acceso terminado».",
        },
        {
          title: "Pedí acceso si no lo tenés",
          body: "Tocá «Pedir acceso». A la familia le llega la solicitud en la app y, cuando la aprueba, el acceso es inmediato.",
        },
        {
          title: "O aceptá una invitación",
          body: "Una familia también puede invitarte a ver la ficha. Ves qué partes comparte, si podés agregar y por cuánto tiempo (7 días, 30 días, 1 año o hasta que la termine), y aceptás o rechazás.",
        },
        {
          title: "Cargá lo de la consulta",
          body: "Según lo que te compartan, agregá notas, vacunas con fecha, vencimiento y lote, estudios de laboratorio con resultados, y documentos en PDF o foto de hasta 25 MB.",
        },
        {
          title: "Corregí una nota",
          body: "Podés editar tus notas: queda la marca de cuándo se editó.",
        },
      ],
      tips: [
        "Lo que cargás lo ve la familia en su app. Con un acceso de solo lectura no podés agregar nada, y en una historia compartida no se borra nada.",
      ],
      faq: [
        {
          q: "¿Puedo hacer recetas desde PawPi?",
          a: "Sí. Desde la ficha clínica emitís la receta con todos los datos que pide la receta electrónica de SENASA. Mirá la guía de recetas.",
        },
        {
          q: "¿Qué pasa si la familia revoca el acceso?",
          a: "Dejás de ver la historia en ese momento. Lo que cargaste sigue en la historia de la mascota, con tu nombre, y podés volver a pedir acceso.",
        },
      ],
    },
    en: {
      title: "Medical records: view and add with the family's permission",
      description:
        "How a vet accesses a pet's medical record on PawPi, requests access, and adds notes, vaccines, lab results and documents.",
      intro:
        "On PawPi the medical record belongs to the family: they decide which vet to share it with, which parts and for how long. Every view and every entry is logged.",
      steps: [
        {
          title: "Find the pet",
          body: "In Medical records, search by name. Pets are grouped into \"With access\", \"Upcoming appointment, no access\" and \"Access ended\".",
        },
        {
          title: "Request access if you don't have it",
          body: "Tap \"Request access\". The family gets the request in the app and, once they approve it, access is immediate.",
        },
        {
          title: "Or accept an invitation",
          body: "A family can also invite you to see the record. You see which parts they share, whether you can add, and for how long (7 days, 30 days, 1 year or until they end it), and you accept or decline.",
        },
        {
          title: "Add the visit details",
          body: "Depending on what they share, add notes, vaccines with date, expiry and lot, lab results, and documents as a PDF or photo up to 25 MB.",
        },
        {
          title: "Correct a note",
          body: "You can edit your notes: the record shows when it was edited.",
        },
      ],
      tips: [
        "The family sees what you add in their app. With read-only access you can't add anything, and nothing is deleted from a shared record.",
      ],
      faq: [
        {
          q: "Can I write prescriptions in PawPi?",
          a: "Yes. From the clinical record you issue a prescription with every field SENASA's electronic prescription requires. See the prescriptions guide.",
        },
        {
          q: "What happens if the family revokes access?",
          a: "You stop seeing the record at that moment. What you added stays in the pet's record, with your name, and you can request access again.",
        },
      ],
    },
  },
  {
    slug: "recordatorios-de-tratamiento",
    category: "vets",
    panel: "/provider/clinical",
    related: ["historia-clinica", "recetas"],
    es: {
      title: "Recordatorios de tratamiento: el esquema llega al teléfono de la familia",
      description:
        "Mandale a la familia un esquema de medicación o de cuidados desde la historia clínica, y los recordatorios arrancan en su app cuando lo acepta.",
      intro:
        "Como una receta, pero con recordatorios: vos armás el esquema, la familia lo revisa en PawPi y los avisos empiezan en su teléfono cuando lo acepta.",
      steps: [
        {
          title: "Abrí la historia de la mascota",
          body: "Necesitás que la familia te esté compartiendo la historia clínica.",
        },
        {
          title: "Armá el esquema",
          body: "En Recordatorios de tratamiento elegí medicamento o cuidado, dosis, cada cuántas horas o una vez al día, la primera toma, cuántos días o sin fecha de fin, inicio e indicaciones.",
        },
        {
          title: "Mandalo a la familia",
          body: "Queda «Esperando a la familia». Si no lo responden en 7 días, vence.",
        },
        {
          title: "Mirá la respuesta",
          body: "Lo ves «Aceptado» o «Rechazado», con el motivo (por ejemplo, que ya se lo dan o que es para otra mascota).",
        },
        {
          title: "Cambialo o retiralo",
          body: "Si todavía no respondieron, el cambio se aplica enseguida. Si ya lo aceptaron, la familia ve el valor anterior y el nuevo y decide; hasta entonces sus recordatorios siguen igual.",
        },
      ],
      tips: ["La familia puede mover los horarios al aceptarlo, para que encajen con su día."],
      faq: [
        {
          q: "¿Esto reemplaza la receta?",
          a: "No. Es un recordatorio para la familia. La receta sigue siendo la que emitís como profesional.",
        },
      ],
    },
    en: {
      title: "Treatment reminders: the plan lands on the family's phone",
      description:
        "Send the family a medication or care plan from the medical record, and reminders start in their app once they accept it.",
      intro:
        "Like a prescription, but with reminders: you set up the plan, the family reviews it in PawPi and the reminders start on their phone when they accept it.",
      steps: [
        {
          title: "Open the pet's record",
          body: "The family needs to be sharing the medical record with you.",
        },
        {
          title: "Set up the plan",
          body: "In Treatment reminders, choose medication or care, dose, every how many hours or once a day, the first dose time, how many days or no end date, start date and instructions.",
        },
        {
          title: "Send it to the family",
          body: "It shows \"Waiting for the family\". If they don't answer within 7 days, it expires.",
        },
        {
          title: "See their answer",
          body: "It shows \"Accepted\" or \"Declined\", with the reason (for example, they already give it, or it's for another pet).",
        },
        {
          title: "Change or withdraw it",
          body: "If they haven't answered yet, the change applies right away. If they already accepted, the family sees the old and new values and decides; until then their reminders stay the same.",
        },
      ],
      tips: ["The family can move the times when accepting, to fit their day."],
      faq: [
        {
          q: "Does this replace the prescription?",
          a: "No. It's a reminder for the family. The prescription is still the one you issue as a professional.",
        },
      ],
    },
  },

  {
    slug: "recetas",
    category: "vets",
    panel: "/provider/clinical",
    landing: { path: "/negocios/receta-veterinaria-senasa", es: "Receta electrónica de SENASA", en: "SENASA electronic prescriptions" },
    related: ["historia-clinica", "recordatorios-de-tratamiento"],
    es: {
      title: "Recetas: emitirlas desde la historia clínica y prepararlas para SENASA",
      description:
        "Emití recetas veterinarias desde la historia clínica de PawPi con los datos que pide la receta electrónica de SENASA, y el dueño las ve en su app.",
      intro:
        "Desde la ficha clínica de una mascota podés emitir una receta con el medicamento, la posología y los datos del tutor y del profesional. El dueño la ve en su app, y la receta queda lista para enviarse a SENASA cuando su sistema se abra a otras aplicaciones.",
      steps: [
        {
          title: "Abrí la ficha de la mascota",
          body: "Necesitás que la familia comparta la historia clínica con tu negocio y que puedas escribir en ella.",
        },
        {
          title: "Cargá el medicamento",
          body: "Nombre, principio activo, presentación y concentración. Si los tenés, sumá el número de registro de SENASA, el código de barras (GTIN) y el lote.",
        },
        {
          title: "Escribí la posología",
          body: "Cantidad, dosis, frecuencia, duración y vía. Sumá el diagnóstico y las indicaciones para el tutor.",
        },
        {
          title: "Completá tutor y profesional",
          body: "Documento del tutor (DNI, CUIT o pasaporte), y tu matrícula con su provincia y tu CUIT. Para animales de producción y equinos se agregan RENSPA, animales tratados y tiempo de retiro.",
        },
        {
          title: "Emitila",
          body: "Al guardarla, el dueño la ve en PawPi. La receta muestra hasta cuándo es válida y podés anularla si hace falta.",
        },
        {
          title: "Enviala a SENASA cuando se pueda",
          body: "«Enviar a SENASA» queda listo para el día en que SENASA abra SIGTRAZAVET a otros sistemas. Si falta algún dato obligatorio, la receta te dice cuál. Mientras tanto, emitila también en SIGTRAZAVET.",
        },
      ],
      tips: [
        "Cargá una vez tu matrícula y tu CUIT: son los datos que SENASA pide en cada receta.",
        "Un producto marcado «Requiere receta» en tu tienda solo se vende a clientes que se atienden con una veterinaria.",
      ],
      faq: [
        {
          q: "¿Ya puedo mandar recetas a SENASA desde PawPi?",
          a: "Todavía no. SENASA aún no abrió SIGTRAZAVET a otros sistemas. PawPi ya guarda todos los datos que exige, así que el día que se abra solo tenés que tocar «Enviar a SENASA».",
        },
        {
          q: "¿La receta reemplaza al recordatorio de tratamiento?",
          a: "No. La receta es el documento profesional. El recordatorio de tratamiento es el esquema que le llega al teléfono de la familia; podés usar los dos.",
        },
      ],
    },
    en: {
      title: "Prescriptions: issue them from the medical record, ready for SENASA",
      description:
        "Issue veterinary prescriptions from a PawPi medical record with the fields SENASA's electronic prescription requires, and the owner sees them in their app.",
      intro:
        "From a pet's clinical record you can issue a prescription with the medicine, the dosage and the owner's and vet's details. The owner sees it in their app, and the prescription is ready to be sent to SENASA once their system opens to other applications.",
      steps: [
        {
          title: "Open the pet's record",
          body: "The family needs to share the medical record with your business and let you write in it.",
        },
        {
          title: "Add the medicine",
          body: "Name, active ingredient, presentation and strength. If you have them, add the SENASA registration number, the barcode (GTIN) and the lot.",
        },
        {
          title: "Write the dosage",
          body: "Quantity, dose, frequency, duration and route. Add the diagnosis and the instructions for the owner.",
        },
        {
          title: "Fill in owner and vet",
          body: "The owner's ID (DNI, CUIT or passport), and your licence with its province and your CUIT. For livestock and horses you also add RENSPA, animals treated and withdrawal period.",
        },
        {
          title: "Issue it",
          body: "Once saved, the owner sees it in PawPi. The prescription shows how long it is valid and you can cancel it if needed.",
        },
        {
          title: "Send it to SENASA when that opens",
          body: "\"Send to SENASA\" is ready for the day SENASA opens SIGTRAZAVET to other systems. If a required field is missing, the prescription tells you which. Until then, also issue it in SIGTRAZAVET.",
        },
      ],
      tips: [
        "Add your licence and CUIT once: they are the details SENASA asks for on every prescription.",
        "A product marked \"Requires prescription\" in your store is only sold to clients of a vet.",
      ],
      faq: [
        {
          q: "Can I already send prescriptions to SENASA from PawPi?",
          a: "Not yet. SENASA hasn't opened SIGTRAZAVET to other systems. PawPi already stores every field they require, so the day it opens you just tap \"Send to SENASA\".",
        },
        {
          q: "Does the prescription replace the treatment reminder?",
          a: "No. The prescription is the professional document. The treatment reminder is the schedule that reaches the family's phone; you can use both.",
        },
      ],
    },
  },

  // ───────────────────────────── Getting found ─────────────────────────────
  {
    slug: "visibilidad-en-google-e-ia",
    category: "reach",
    panel: "/provider/site",
    related: ["mi-sitio-web", "mi-tienda"],
    es: {
      title: "Que te encuentren en Google y en las respuestas de IA",
      description:
        "Cómo PawPi prepara tu negocio para buscadores y asistentes de IA como ChatGPT, y qué podés hacer vos para aparecer mejor.",
      intro:
        "Cada vez más personas le preguntan a un asistente de IA «¿qué veterinaria atiende hoy cerca?». PawPi publica los datos de tu negocio en formatos que los buscadores y esos asistentes leen sin esfuerzo, para que puedan nombrarte.",
      steps: [
        {
          title: "Publicá tu sitio web",
          body: "Tu sitio en pawpi.info sale con datos estructurados (schema.org) de tu negocio, una versión en texto simple para agentes de IA y un archivo llms.txt propio.",
        },
        {
          title: "Aparecé en el directorio",
          body: "Los negocios con sitio publicado entran en el directorio de PawPi por tipo y zona, que los asistentes pueden consultar: quién tiene stock de un producto, turnos libres un día o mascotas en adopción.",
        },
        {
          title: "Cargá precios y horarios reales",
          body: "Un asistente puede recomendarte mejor si sabe qué ofrecés, cuánto sale y cuándo atendés. Servicios con precio y duración, y horarios al día, pesan más que una descripción larga.",
        },
        {
          title: "Mantené el stock y los turnos al día",
          body: "Las preguntas más comunes son «¿quién tiene esto ahora?» y «¿quién atiende hoy?». El directorio responde con tus datos en vivo.",
        },
        {
          title: "Sumá fotos y reseñas",
          body: "Logo, portada y fotos de servicios y productos. Pedile a tus clientes que te dejen una reseña después de cada turno completado.",
        },
      ],
      tips: [
        "Usá el mismo nombre, dirección y teléfono en PawPi, Google e Instagram: los buscadores confían más cuando los datos coinciden.",
      ],
      faq: [
        {
          q: "¿PawPi me garantiza aparecer en ChatGPT o en Google?",
          a: "No. Nadie puede garantizarlo. Lo que hace PawPi es publicar tus datos completos, ordenados y actualizados, que es lo que esos sistemas necesitan para poder nombrarte.",
        },
        {
          q: "¿Qué datos míos quedan públicos?",
          a: "Solo los de tu negocio que ya muestra tu sitio: servicios, precios, productos, horarios, ubicación y reseñas. Nada de tus clientes ni de sus mascotas.",
        },
      ],
    },
    en: {
      title: "Get found on Google and in AI answers",
      description:
        "How PawPi prepares your business for search engines and AI assistants like ChatGPT, and what you can do to show up better.",
      intro:
        "More and more people ask an AI assistant \"which vet near me is open today?\". PawPi publishes your business data in formats search engines and those assistants read easily, so they can name you.",
      steps: [
        {
          title: "Publish your website",
          body: "Your site on pawpi.info ships with structured data (schema.org) about your business, a plain-text version for AI agents and its own llms.txt file.",
        },
        {
          title: "Show up in the directory",
          body: "Businesses with a published site join PawPi's directory by kind and area, which assistants can query: who has a product in stock, free appointments on a day, or pets for adoption.",
        },
        {
          title: "Add real prices and hours",
          body: "An assistant can recommend you better when it knows what you offer, what it costs and when you're open. Services with price and duration, and current hours, matter more than a long description.",
        },
        {
          title: "Keep stock and appointments current",
          body: "The most common questions are \"who has this now?\" and \"who is open today?\". The directory answers with your live data.",
        },
        {
          title: "Add photos and reviews",
          body: "Logo, cover and photos of services and products. Ask clients to leave a review after each completed appointment.",
        },
      ],
      tips: [
        "Use the same name, address and phone on PawPi, Google and Instagram: search engines trust you more when the details match.",
      ],
      faq: [
        {
          q: "Does PawPi guarantee I'll show up in ChatGPT or on Google?",
          a: "No. Nobody can guarantee that. What PawPi does is publish your data complete, organised and current, which is what those systems need to be able to name you.",
        },
        {
          q: "What data of mine becomes public?",
          a: "Only your business details your site already shows: services, prices, products, hours, location and reviews. Nothing about your clients or their pets.",
        },
      ],
    },
  },
  {
    slug: "hacelo-por-voz",
    category: "reach",
    panel: "/provider",
    related: ["primeros-pasos", "horarios-y-calendario"],
    es: {
      title: "Hacelo por voz: cargá horarios, turnos y productos hablando",
      description:
        "Usá «Hacelo por voz» en el panel de PawPi para abrir horarios, dar o mover turnos, sumar servicios o productos y anotar en la historia de una mascota.",
      intro:
        "En cada pantalla del panel tenés el botón «Hacelo por voz». Decís lo que necesitás, te mostramos lo que entendimos y nada cambia hasta que lo aceptes.",
      steps: [
        {
          title: "Tocá «Hacelo por voz» y hablá",
          body: "Por ejemplo: «abrí los sábados de 10 a 14», «dale un turno a Lola el jueves a las 11 para baño» o «sumá collar antipulgas a 8.000». También podés escribirlo.",
        },
        {
          title: "Revisá la propuesta",
          body: "Cada acción aparece como una tarjeta que podés editar: horario semanal, bloqueo, turno nuevo, turno movido, servicio, producto o nota para una mascota.",
        },
        {
          title: "Aceptá u omití",
          body: "Aceptá las que estén bien. Si movés un turno, le avisamos al cliente el nuevo horario.",
        },
      ],
      tips: [
        "Para una nota en la historia de una mascota, la familia tiene que estar compartiéndola con tu negocio.",
        "Tu navegador te va a pedir permiso para usar el micrófono la primera vez.",
      ],
      faq: [
        {
          q: "¿Y si no quiero usar el micrófono?",
          a: "Escribilo en la misma caja. Funciona igual: te mostramos la propuesta y vos aceptás.",
        },
      ],
    },
    en: {
      title: "Do it by voice: add hours, appointments and products by talking",
      description:
        "Use \"Do it by voice\" in the PawPi panel to open hours, book or move appointments, add services or products and note something in a pet's record.",
      intro:
        "Every panel screen has the \"Do it by voice\" button. Say what you need, we show what we understood, and nothing changes until you accept it.",
      steps: [
        {
          title: "Tap \"Do it by voice\" and talk",
          body: "For example: \"open Saturdays 10 to 2\", \"book Lola on Thursday at 11 for a bath\" or \"add a flea collar at 8,000\". You can also type it.",
        },
        {
          title: "Review the proposal",
          body: "Each action shows as a card you can edit: weekly hours, a block, a new appointment, a moved appointment, a service, a product or a note for a pet.",
        },
        {
          title: "Accept or skip",
          body: "Accept the ones that are right. If you move an appointment, we tell the client the new time.",
        },
      ],
      tips: [
        "To add a note to a pet's record, the family must be sharing it with your business.",
        "Your browser asks for microphone permission the first time.",
      ],
      faq: [
        {
          q: "What if I don't want to use the microphone?",
          a: "Type it in the same box. It works the same way: we show the proposal and you accept it.",
        },
      ],
    },
  },
];

export const HELP_ARTICLES = ARTICLES.map((a) => ({ ...a, path: `${HELP_PATH}/${a.slug}` }));

const BY_SLUG = new Map(HELP_ARTICLES.map((a) => [a.slug, a]));

export function helpArticleBySlug(slug) {
  return BY_SLUG.get(String(slug || "").toLowerCase()) ?? null;
}

export function helpArticlesInCategory(key) {
  return HELP_ARTICLES.filter((a) => a.category === key);
}

export function helpCategory(key) {
  return HELP_CATEGORIES.find((c) => c.key === key) ?? null;
}

export const HELP_PATHS = [HELP_PATH, ...HELP_ARTICLES.map((a) => a.path)];

// What lives at a pathname (trailing slash and case ignored): { kind: "index" }, { kind: "article", article },
// or null when it is not a help page.
export function helpByPath(pathname) {
  const path = String(pathname || "").replace(/(.)\/+$/, "$1").toLowerCase();
  if (path === HELP_PATH) return { kind: "index" };
  if (!path.startsWith(`${HELP_PATH}/`)) return null;
  const article = helpArticleBySlug(path.slice(HELP_PATH.length + 1));
  return article ? { kind: "article", article } : null;
}

// Breadcrumb: Home → For businesses (/negocios) → Help → guide.
export function helpBreadcrumb(article, lang) {
  const trail = [
    { name: lang === "en" ? "Home" : "Inicio", path: "/" },
    { name: lang === "en" ? "For businesses" : "Negocios", path: "/negocios" },
    { name: HELP_INDEX[lang].menu, path: HELP_PATH },
  ];
  if (article) trail.push({ name: article[lang].title.split(":")[0], path: article.path });
  return trail;
}
