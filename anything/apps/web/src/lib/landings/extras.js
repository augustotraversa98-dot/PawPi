// Benefits and step-by-step guides for each landing page, both languages. Merged into LANDING_PAGES by
// lib/landings/pages.js. Kept apart only so the per-page story (pages.js) stays readable.
//
// Guide steps name the app's own screens and buttons exactly as the app shows them (mobile i18n:
// ownerMenu.*, health.vetRecord.*, vetShare.*, recordLink.*, emergencyCard.*, petSharing.*; the web
// panel: app/provider/i18n/*). If a label changes in the app, change it here too. Leaf module.

export const LANDING_EXTRAS = {
  salud: {
    es: {
      benefits: [
        { title: "Nada se te pasa", body: "Cada comida, paseo o medicación programada te llega como recordatorio." },
        { title: "Todos al tanto", body: "Tu familia y cuidadores ven la misma lista y lo que ya se hizo." },
        { title: "Mejor llegada al veterinario", body: "Los registros y controles quedan guardados para la consulta." },
      ],
      guides: [
        {
          title: "Cómo armar la rutina de tu mascota",
          steps: [
            "Abrí PawPi y tocá Menú → Recordatorios y rutinas.",
            "Elegí qué querés programar: comida, paseo, medicación o un cuidado.",
            "Poné los días y horarios. Cada horario se vuelve un recordatorio.",
            "Entrá a Salud → Hoy para ver lo que falta y marcar lo que hiciste.",
          ],
        },
      ],
    },
    en: {
      benefits: [
        { title: "Nothing slips", body: "Every scheduled meal, walk or medication arrives as a reminder." },
        { title: "Everyone in the loop", body: "Family and caregivers see the same list and what's been done." },
        { title: "Better vet visits", body: "Logs and check-ups are saved for the appointment." },
      ],
      guides: [
        {
          title: "How to set up your pet's routine",
          steps: [
            "Open PawPi and tap Menu → Reminders & Routines.",
            "Choose what to schedule: a meal, a walk, medication or a care task.",
            "Set the days and times. Each time becomes a reminder.",
            "Go to Health → Today to see what's left and tick off what you did.",
          ],
        },
      ],
    },
  },
  "historia-clinica": {
    es: {
      benefits: [
        { title: "Todo en un lugar", body: "Vacunas, estudios y documentos, sin papeles perdidos." },
        { title: "Vos decidís qué se comparte", body: "Elegís qué partes ve tu veterinaria y por cuánto tiempo." },
        { title: "Listo para una urgencia", body: "La tarjeta de emergencia reúne lo importante en una sola página." },
      ],
      guides: [
        {
          title: "Cómo compartir la historia clínica con tu veterinaria (si usa PawPi)",
          steps: [
            "En Salud, abrí la Historia clínica de tu mascota y tocá Compartir con tu veterinaria.",
            "Elegí tu veterinaria. Revisá que el nombre sea el correcto.",
            "En Qué compartir, marcá las partes: perfil médico, vacunas, notas del veterinario, documentos, estudios, fotos o seguro. No viene nada marcado.",
            "En Por cuánto tiempo, elegí 7 días, 30 días, 1 año o hasta que lo revoques.",
            "Tocá Revisar, mirá exactamente qué va a ver y tocá Dar acceso.",
            "Podés cambiar o quitar el acceso cuando quieras desde la misma pantalla.",
          ],
        },
        {
          title: "Cómo compartirla con una veterinaria que no usa PawPi",
          steps: [
            "En Compartir con tu veterinaria, tocá O compartí con un enlace.",
            "Tocá Crear un enlace y elegí qué partes muestra.",
            "Revisá el resumen y tocá Crear enlace y compartir. Mandalo solo a alguien de confianza.",
            "La veterinaria lo abre en el navegador, sin cuenta. Podés quitar el enlace cuando quieras.",
          ],
        },
      ],
    },
    en: {
      benefits: [
        { title: "All in one place", body: "Vaccines, results and documents, with no lost paperwork." },
        { title: "You decide what's shared", body: "Choose which parts your vet sees and for how long." },
        { title: "Ready for an emergency", body: "The emergency card puts what matters on one page." },
      ],
      guides: [
        {
          title: "How to share the vet record with your vet (if they use PawPi)",
          steps: [
            "In Health, open your pet's Vet Record and tap Share with your vet.",
            "Choose your vet. Check that the name is the right one.",
            "Under What to share, tick the parts: medical profile, vaccinations, vet notes, documents, lab results, photo checks or insurance. Nothing is ticked for you.",
            "Under For how long, pick 7 days, 30 days, 1 year or until you revoke it.",
            "Tap Review, see exactly what they will see, and tap Give access.",
            "You can change or remove access at any time from the same screen.",
          ],
        },
        {
          title: "How to share it with a vet who doesn't use PawPi",
          steps: [
            "In Share with your vet, tap Or share by link instead.",
            "Tap Create a link and choose which parts it shows.",
            "Check the summary and tap Create link and share. Send it only to someone you trust.",
            "The vet opens it in a browser, with no account. You can remove the link whenever you like.",
          ],
        },
      ],
    },
  },
  "chapita-qr": {
    es: {
      benefits: [
        { title: "Lo encuentran más rápido", body: "Cualquier celular lo escanea, sin descargar nada." },
        { title: "Tus datos protegidos", body: "Con el mensaje privado no mostrás tu teléfono ni tu email." },
        { title: "Avisa a todos", body: "Te llega a vos y a la familia y cuidadores de tu mascota." },
      ],
      guides: [
        {
          title: "Cómo poner el QR en la chapita de tu mascota",
          steps: [
            "En Salud, abrí la Historia clínica de tu mascota y tocá Tarjeta de emergencia.",
            "Elegí cómo te pueden contactar: teléfono, email o mensaje privado.",
            "Bajá hasta QR imprimible para la chapa y tocá Compartir QR (o mantenelo apretado).",
            "Mandalo a imprimir o grabar en la chapita.",
            "Escanealo vos con la cámara para ver lo mismo que verá quien lo encuentre.",
          ],
        },
      ],
    },
    en: {
      benefits: [
        { title: "Found faster", body: "Any phone can scan it, with nothing to download." },
        { title: "Your details protected", body: "With the private message, your phone and email stay hidden." },
        { title: "Alerts everyone", body: "It reaches you and your pet's family and caregivers." },
      ],
      guides: [
        {
          title: "How to put the QR on your pet's tag",
          steps: [
            "In Health, open your pet's Vet Record and tap Emergency Card.",
            "Choose how people can contact you: phone, email or a private message.",
            "Scroll to Printable tag QR and tap Share QR (or press and hold it).",
            "Send it to be printed or engraved on the tag.",
            "Scan it yourself with your camera to see what a finder will see.",
          ],
        },
      ],
    },
  },
  "familia-y-cuidadores": {
    es: {
      benefits: [
        { title: "Menos mensajes de “¿le diste de comer?”", body: "Todos ven lo que ya se hizo." },
        { title: "El acceso justo", body: "La familia co-administra; un cuidador tiene una vista acotada." },
        { title: "Control total", body: "Quitás el acceso en un toque cuando ya no hace falta." },
      ],
      guides: [
        {
          title: "Cómo sumar a alguien al cuidado de tu mascota",
          steps: [
            "Tocá Menú → Familia y cuidadores.",
            "Buscá a la persona por nombre o @usuario.",
            "Elegí el rol: Familia (co-administra) o Cuidador (vista acotada).",
            "Tocá Invitar. Cuando acepta, aparece en Quiénes tienen acceso.",
            "Para quitar el acceso, tocá a la persona y elegí Quitar.",
          ],
        },
      ],
    },
    en: {
      benefits: [
        { title: "Fewer “did you feed him?” texts", body: "Everyone sees what's been done." },
        { title: "Just the right access", body: "Family co-manage; a caregiver gets a scoped view." },
        { title: "Full control", body: "Remove access in one tap when it's no longer needed." },
      ],
      guides: [
        {
          title: "How to add someone to your pet's care",
          steps: [
            "Tap Menu → Family & Caregivers.",
            "Search for the person by name or @handle.",
            "Pick the role: Family (co-manage) or Caregiver (scoped view).",
            "Tap Invite. Once they accept, they appear under Who has access.",
            "To remove access, tap the person and choose Remove.",
          ],
        },
      ],
    },
  },
  servicios: {
    es: {
      benefits: [
        { title: "Todo cerca tuyo", body: "Servicios y lugares en lista o en mapa, los más cercanos primero." },
        { title: "Sabés qué ofrecen", body: "Cada ficha muestra servicios, precios y ubicación." },
        { title: "Sin llamar", body: "Pedí turno y escribí desde la app a los negocios que usan PawPi." },
      ],
      guides: [
        {
          title: "Cómo encontrar y reservar un paseador o una veterinaria",
          steps: [
            "Abrí Cuidado para paseadores, guarderías, cuidadores y adiestradores, o Tiendas y Veterinarias para el resto.",
            "Filtrá por tipo de servicio y mirá los resultados en lista o en mapa.",
            "Abrí la ficha del negocio para ver servicios, precios y ubicación.",
            "Si el negocio usa PawPi, pedí el turno o escribile desde la ficha.",
          ],
        },
      ],
    },
    en: {
      benefits: [
        { title: "Everything near you", body: "Services and places on a list or a map, nearest first." },
        { title: "Know what they offer", body: "Each profile shows services, prices and location." },
        { title: "No phone calls", body: "Book and message businesses on PawPi from the app." },
      ],
      guides: [
        {
          title: "How to find and book a walker or a vet",
          steps: [
            "Open Care for walkers, daycare, sitters and trainers, or Stores & Vets for the rest.",
            "Filter by type of service and view the results on a list or a map.",
            "Open a business profile to see its services, prices and location.",
            "If the business uses PawPi, request a booking or message them from the profile.",
          ],
        },
      ],
    },
  },
  comunidad: {
    es: {
      benefits: [
        { title: "Respuestas de gente con mascotas", body: "Preguntá en el foro por tema." },
        { title: "Planes con tu mascota", body: "Eventos, encuentros y paseos cerca tuyo." },
        { title: "Una red de búsqueda", body: "Alertas de mascotas perdidas y encontradas." },
      ],
      guides: [
        {
          title: "Cómo avisar que perdiste o encontraste una mascota",
          steps: [
            "Tocá Menú → Perdidos y encontrados.",
            "Publicá la alerta con foto, zona y cómo contactarte.",
            "Si encontraste una mascota con chapita QR de PawPi, escaneala: el aviso le llega directo al dueño.",
          ],
        },
      ],
    },
    en: {
      benefits: [
        { title: "Answers from pet people", body: "Ask in the forum, by topic." },
        { title: "Plans with your pet", body: "Events, meet-ups and walks near you." },
        { title: "A network for lost pets", body: "Lost and found pet alerts." },
      ],
      guides: [
        {
          title: "How to report a lost or found pet",
          steps: [
            "Tap Menu → Lost & Found.",
            "Post the alert with a photo, the area and how to reach you.",
            "If you found a pet with a PawPi QR tag, scan it: the alert goes straight to the owner.",
          ],
        },
      ],
    },
  },
  adopcion: {
    es: {
      benefits: [
        { title: "Mascotas cerca tuyo", body: "Las más cercanas primero, con filtros." },
        { title: "Una postulación clara", body: "Respondés las preguntas de cada refugio desde la app." },
        { title: "Sabés en qué está", body: "Seguís el estado de tu solicitud." },
      ],
      guides: [
        {
          title: "Cómo postularte para adoptar o ser tránsito",
          steps: [
            "Abrí Adopción y mirá las mascotas disponibles cerca tuyo.",
            "Guardá tus favoritos y filtrá por lo que buscás.",
            "Abrí la mascota y tocá Postularte para adoptar o Postularte para acoger.",
            "Respondé las preguntas del refugio y enviá la solicitud.",
            "Seguí el estado: El centro está revisando tu solicitud, aprobada o rechazada.",
          ],
        },
      ],
    },
    en: {
      benefits: [
        { title: "Pets near you", body: "Nearest first, with filters." },
        { title: "A clear application", body: "Answer each shelter's questions in the app." },
        { title: "Know where it stands", body: "Follow your application's status." },
      ],
      guides: [
        {
          title: "How to apply to adopt or foster",
          steps: [
            "Open Adoption and browse the pets available near you.",
            "Save favourites and filter by what you're looking for.",
            "Open a pet and tap Apply to adopt or Apply to foster.",
            "Answer the shelter's questions and send the application.",
            "Follow its status: under review, approved or declined.",
          ],
        },
      ],
    },
  },
  negocios: {
    es: {
      benefits: [
        { title: "Clientes que ya cuidan a su mascota", body: "Tu ficha aparece en la app que usan para su día a día." },
        { title: "Menos WhatsApp, más orden", body: "Reservas, calendario y mensajes en un solo panel." },
        { title: "Empezás rápido", body: "Importá tu lista de precios y tu calendario actual." },
      ],
      guides: [
        {
          title: "Cómo sumar tu negocio a PawPi",
          steps: [
            "Entrá a www.pawpi.info y tocá Creá tu cuenta de negocio (o Ingreso negocios si ya tenés cuenta).",
            "En Creá tu negocio, poné el nombre, el tipo de negocio y qué ofrece.",
            "Completá tu ficha: servicios y precios, horarios, ubicaciones y la vidriera.",
            "Publicá tu negocio cuando esté listo. Podés editar todo más adelante.",
            "Invitá a tu equipo desde Equipo: cada persona entra con su propia cuenta.",
          ],
        },
      ],
    },
    en: {
      benefits: [
        { title: "Clients who already care for their pet", body: "Your profile shows up in the app they use every day." },
        { title: "Less WhatsApp, more order", body: "Bookings, calendar and messages in one panel." },
        { title: "Quick to start", body: "Import your price list and your current calendar." },
      ],
      guides: [
        {
          title: "How to add your business to PawPi",
          steps: [
            "Go to www.pawpi.info and tap Create a business account (or Business login if you have one).",
            "In Create your provider, enter the name, the type of business and what it offers.",
            "Fill in your profile: services and prices, hours, locations and storefront.",
            "Publish your business when it's ready. You can edit everything later.",
            "Invite your team from Staff: each person signs in with their own account.",
          ],
        },
      ],
    },
  },
  "negocios/veterinarias": {
    es: {
      benefits: [
        { title: "Pacientes con historia", body: "Con permiso de la familia, ves vacunas, notas y estudios antes de la consulta." },
        { title: "Acceso con registro", body: "Cada vez que abrís una historia queda registrado." },
        { title: "Turnos sin llamadas", body: "Los pedidos llegan a Reservas y a tu calendario." },
      ],
      guides: [
        {
          title: "Cómo ver la historia clínica de un paciente",
          steps: [
            "La familia te comparte la historia desde la app, o vos se la pedís y la familia la aprueba.",
            "En el panel web, entrá a Historias clínicas.",
            "Abrí la historia del paciente: ves solo las partes que la familia eligió, y hasta la fecha que eligió.",
            "Cada consulta queda registrada, y la familia puede quitar el acceso cuando quiera.",
          ],
        },
      ],
    },
    en: {
      benefits: [
        { title: "Patients with a history", body: "With the family's permission, see vaccines, notes and results before the visit." },
        { title: "Logged access", body: "Every time you open a record, it's logged." },
        { title: "Bookings without calls", body: "Requests arrive in Bookings and on your calendar." },
      ],
      guides: [
        {
          title: "How to see a patient's vet record",
          steps: [
            "The family shares the record from the app, or you request it and the family approves.",
            "In the web panel, open Clinical.",
            "Open the patient's record: you see only the parts the family chose, until the date they chose.",
            "Every view is logged, and the family can remove access at any time.",
          ],
        },
      ],
    },
  },
  "negocios/paseadores-y-cuidadores": {
    es: {
      benefits: [
        { title: "Cobrás por adelantado", body: "Paquetes prepagos de paseos con el descuento incluido." },
        { title: "Retiros seguros", body: "Escaneás el QR del dueño al retirar a la mascota." },
        { title: "Dueños tranquilos", body: "Reportes diarios y control de vacunas en la guardería." },
      ],
      guides: [
        {
          title: "Cómo retirar a una mascota con el QR del dueño",
          steps: [
            "El dueño abre su reserva en la app y toca Mostrar QR.",
            "Desde el modo negocio de la app, escaneás el código.",
            "PawPi confirma que el código es de una reserva de tu negocio y registra el retiro.",
          ],
        },
      ],
    },
    en: {
      benefits: [
        { title: "Get paid up front", body: "Prepaid walk packages with the discount built in." },
        { title: "Safe pickups", body: "Scan the owner's QR when you collect the pet." },
        { title: "Relaxed owners", body: "Daily report cards and vaccine checks at daycare." },
      ],
      guides: [
        {
          title: "How to pick up a pet with the owner's QR",
          steps: [
            "The owner opens their booking in the app and taps Show QR.",
            "In the app's business mode, you scan the code.",
            "PawPi checks that the code belongs to a booking with your business and records the pickup.",
          ],
        },
      ],
    },
  },
  "negocios/peluquerias-y-adiestradores": {
    es: {
      benefits: [
        { title: "Agenda sin superposiciones", body: "Importá tu calendario actual y PawPi bloquea esos horarios." },
        { title: "Clases ordenadas", body: "Sesiones, clases grupales y programas en un lugar." },
        { title: "Avance a la vista", body: "Registrás el progreso de cada mascota." },
      ],
      guides: [
        {
          title: "Cómo conectar tu calendario actual",
          steps: [
            "En el panel web, entrá a Importar calendario.",
            "Pegá el enlace de tu calendario (por ejemplo, el de Google Calendar o iCloud).",
            "PawPi bloquea esos horarios en tu disponibilidad, así nadie reserva cuando estás ocupado.",
          ],
        },
      ],
    },
    en: {
      benefits: [
        { title: "No double-booking", body: "Import your current calendar and PawPi blocks those times." },
        { title: "Organised classes", body: "Sessions, group classes and programs in one place." },
        { title: "Progress in view", body: "Record each pet's progress." },
      ],
      guides: [
        {
          title: "How to connect your current calendar",
          steps: [
            "In the web panel, open Calendar import.",
            "Paste your calendar's link (for example from Google Calendar or iCloud).",
            "PawPi blocks those times in your availability, so nobody books you when you're busy.",
          ],
        },
      ],
    },
  },
  "negocios/refugios": {
    es: {
      benefits: [
        { title: "Más ojos en cada mascota", body: "Aparecen a quienes buscan adoptar o ser tránsito cerca." },
        { title: "Postulaciones a tu medida", body: "Vos elegís las preguntas." },
        { title: "Todo en un lugar", body: "Las solicitudes, junto a cada mascota publicada." },
      ],
      guides: [
        {
          title: "Cómo publicar una mascota en adopción",
          steps: [
            "En el panel web, entrá a Adopción.",
            "Armá tus Preguntas de la solicitud.",
            "Publicá la mascota con fotos, datos y si busca adopción o tránsito.",
            "Revisá las solicitudes que llegan y aprobalas o rechazalas.",
          ],
        },
      ],
    },
    en: {
      benefits: [
        { title: "More eyes on every pet", body: "Shown to people near you who want to adopt or foster." },
        { title: "Applications your way", body: "You choose the questions." },
        { title: "All in one place", body: "Applications next to each listed pet." },
      ],
      guides: [
        {
          title: "How to list a pet for adoption",
          steps: [
            "In the web panel, open Adoption.",
            "Set up your Application questions.",
            "List the pet with photos, details and whether they need adoption or fostering.",
            "Review the applications that arrive and approve or decline them.",
          ],
        },
      ],
    },
  },
  "negocios/pet-shops": {
    es: {
      benefits: [
        { title: "Catálogo en minutos", body: "Subí tu lista de precios y revisá lo que PawPi propone." },
        { title: "Stock al día", body: "Pedidos y stock en el mismo panel." },
        { title: "Vidriera propia", body: "Portada y publicaciones para mostrar novedades." },
      ],
      guides: [
        {
          title: "Cómo cargar tu catálogo desde una lista de precios",
          steps: [
            "En el panel web, entrá a Productos.",
            "Elegí Importar desde una lista de precios o un menú.",
            "Subí tu PDF, Excel o CSV.",
            "Revisá el catálogo que te propone PawPi, corregí lo que haga falta y guardalo.",
          ],
        },
      ],
    },
    en: {
      benefits: [
        { title: "A catalogue in minutes", body: "Upload your price list and review what PawPi proposes." },
        { title: "Stock up to date", body: "Orders and stock in the same panel." },
        { title: "Your own storefront", body: "A cover and posts to show what's new." },
      ],
      guides: [
        {
          title: "How to load your catalogue from a price list",
          steps: [
            "In the web panel, open Products.",
            "Choose Import from a price list or menu.",
            "Upload your PDF, Excel or CSV.",
            "Review the catalogue PawPi proposes, fix anything needed and save it.",
          ],
        },
      ],
    },
  },
};
