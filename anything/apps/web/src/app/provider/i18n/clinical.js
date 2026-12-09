// The Clinical screen's list of pets (components/ProviderClinical). One row per pet, whether the business sees it
// through a booking, because the family shared the record, or both.

export default {
  en: {
    title: "Clinical",
    intro: "Open a pet's record to view it — access is owner-granted and every view is logged.",
    loading: "Loading pets…",
    loadErrorTitle: "Couldn't load pets",
    tryAgain: "Please try again.",
    emptyTitle: "No pets yet",
    emptyBody: "When pets book with you, open a booking to view that pet's record.",
    openRecord: "Open record",
    openRecordHint:
      "Opens this pet's clinical record: the parts the family shares with you (vaccine card, history, treatments, notes). Every view is logged.",
    unnamedPet: "Pet #{id}",
    listLabel: "Pets",
    searchLabel: "Search pets",
    searchPlaceholder: "Search by pet or family",
    filterLabel: "Show",
    filters: { all: "All", shared: "Shared with us", booked: "With bookings" },
    sortLabel: "Sort by",
    sorts: { name: "Name (A–Z)", recent: "Most recent booking" },
    count: { one: "{count} pet", other: "{count} pets" },
    noMatchTitle: "No pets match",
    noMatchBody: "Try another name or show all pets.",
    clearFilters: "Clear search and filters",
    family: "Family: {owner}",
    lastBooking: "Last booking: {date}",
    bookings: { one: "{count} booking", other: "{count} bookings" },
    badges: {
      shared: "Shared by the family",
      sharedHint:
        "The family gave your business access to this pet's record. They choose which parts you see and can end it at any time.",
      sharedUntil: "Access until {date}.",
      sharedOpen: "No end date.",
      booked: "Booked with you",
      bookedHint:
        "This pet has bookings with your business. From the record you can ask the family for access if they haven't shared it yet.",
    },
  },
  es: {
    title: "Historias clínicas",
    intro: "Abrí la historia clínica de una mascota para verla: el acceso lo da su familia y cada consulta queda registrada.",
    loading: "Cargando las mascotas…",
    loadErrorTitle: "No se pudieron cargar las mascotas",
    tryAgain: "Probá de nuevo.",
    emptyTitle: "Todavía no hay mascotas",
    emptyBody: "Cuando una mascota reserve con vos, abrí la reserva para ver su historia clínica.",
    openRecord: "Abrir historia",
    openRecordHint:
      "Abre la historia clínica de la mascota: lo que su familia comparte con vos (cartilla de vacunas, historia, tratamientos, notas). Cada consulta queda registrada.",
    unnamedPet: "Mascota n.º {id}",
    listLabel: "Mascotas",
    searchLabel: "Buscar mascotas",
    searchPlaceholder: "Buscá por mascota o familia",
    filterLabel: "Mostrar",
    filters: { all: "Todas", shared: "Compartidas con nosotros", booked: "Con turnos" },
    sortLabel: "Ordenar por",
    sorts: { name: "Nombre (A–Z)", recent: "Turno más reciente" },
    count: { one: "{count} mascota", other: "{count} mascotas" },
    noMatchTitle: "Ninguna mascota coincide",
    noMatchBody: "Probá con otro nombre o mostrá todas las mascotas.",
    clearFilters: "Borrar búsqueda y filtros",
    family: "Familia: {owner}",
    lastBooking: "Último turno: {date}",
    bookings: { one: "{count} turno", other: "{count} turnos" },
    badges: {
      shared: "Compartida por la familia",
      sharedHint:
        "La familia le dio acceso a tu veterinaria a la historia clínica de esta mascota. Elige qué partes ves y puede quitarlo cuando quiera.",
      sharedUntil: "Acceso hasta el {date}.",
      sharedOpen: "Sin fecha de fin.",
      booked: "Con turnos con vos",
      bookedHint:
        "Esta mascota tiene turnos con tu negocio. Desde la historia podés pedirle acceso a la familia si todavía no la compartió.",
    },
  },
};
