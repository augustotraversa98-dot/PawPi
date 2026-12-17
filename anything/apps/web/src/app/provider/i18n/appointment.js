// The form that corrects an appointment brought from another system (components/AppointmentDialog).

export default {
  en: {
    title: "Appointment",
    fields: { date: "Date", time: "Time", status: "Status", service: "Service", vet_name: "Vet", notes: "Notes" },
    timeHelp: "Leave the time empty if you don't know it.",
    unknown: "Unknown",
    close: "Close",
    save: "Save",
    saved: "Appointment saved",
    failed: "Couldn't save the appointment.",
    server: {
      dateInvalid: "That date doesn't exist.",
      timeInvalid: "Write the time like 14:30.",
      notFound: "That appointment is gone. Refresh the page.",
    },
  },
  es: {
    title: "Turno",
    fields: { date: "Fecha", time: "Hora", status: "Estado", service: "Servicio", vet_name: "Veterinario", notes: "Notas" },
    timeHelp: "Dejá la hora vacía si no la sabés.",
    unknown: "Desconocido",
    close: "Cerrar",
    save: "Guardar",
    saved: "Turno guardado",
    failed: "No pudimos guardar el turno.",
    server: {
      dateInvalid: "Esa fecha no existe.",
      timeInvalid: "Escribí la hora así: 14:30.",
      notFound: "Ese turno ya no está. Actualizá la página.",
    },
  },
};
