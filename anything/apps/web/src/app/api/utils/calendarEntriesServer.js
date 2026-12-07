import sql from "@/app/api/utils/sql";
import { sendEmail, redactEmail } from "@/app/api/utils/email";
import { clientEmail } from "@/app/api/utils/calendarEntries";

// Server-side pieces shared by the business calendar-entry routes (migration 0174).

// provider_calendar_entries is missing until 0174 is applied by hand.
export function isMissingEntriesTable(e) {
  return e?.code === "42P01" || /provider_calendar_entries.*does not exist/i.test(e?.message ?? "");
}

export function unavailableResponse() {
  return Response.json(
    {
      error: "Adding to the calendar isn't switched on yet.",
      code: "calendar_entries_unavailable",
    },
    { status: 503 },
  );
}

/**
 * Email the client of a hand-added appointment (created / moved). Never throws; returns
 * { sent, reason } like sendEmail. Without EMAIL_API_KEY nothing goes out (sendEmail logs instead).
 */
export async function emailClientAboutEntry({ providerId, entry, serviceName, event, lang }) {
  try {
    if (!entry?.client_email) return { sent: false, reason: "no_email" };
    const rows = await sql`
      SELECT name, time_zone FROM providers WHERE id = ${providerId} LIMIT 1
    `;
    const provider = rows[0] ?? {};
    const { subject, text } = clientEmail({
      event,
      providerName: provider.name ?? null,
      clientName: entry.client_name ?? null,
      petName: entry.pet_name ?? null,
      serviceName: serviceName ?? null,
      startsAt: entry.starts_at,
      endsAt: entry.ends_at,
      timeZone: provider.time_zone ?? null,
      lang: lang === "es" ? "es" : "en",
    });
    return await sendEmail({ to: entry.client_email, subject, text });
  } catch (error) {
    console.error(
      "[calendar entries] client email failed (non-fatal):",
      redactEmail(entry?.client_email),
      error?.message,
    );
    return { sent: false, reason: "send_failed" };
  }
}
