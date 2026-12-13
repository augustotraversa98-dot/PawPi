import sql from "@/app/api/utils/sql";
import { sendEmail, redactEmail } from "@/app/api/utils/email";
import { clientEmail, wallClockIn } from "@/app/api/utils/calendarEntries";
import { withSavepoint } from "@/app/api/utils/requestContext";
import { safeNotifyIsolated, bookingNotifyBody } from "@/app/api/utils/notify";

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
    const { subject, text, html } = clientEmail({
      event,
      providerName: provider.name ?? null,
      clientName: entry.client_name ?? null,
      petName: entry.pet_name ?? null,
      serviceName: serviceName ?? null,
      startsAt: entry.starts_at,
      endsAt: entry.ends_at,
      timeZone: provider.time_zone ?? null,
      // The client is almost always in Argentina: Spanish unless the business works in English.
      lang: lang === "en" ? "en" : "es",
    });
    return await sendEmail({ to: entry.client_email, subject, text, html });
  } catch (error) {
    console.error(
      "[calendar entries] client email failed (non-fatal):",
      redactEmail(entry?.client_email),
      error?.message,
    );
    return { sent: false, reason: "send_failed" };
  }
}

// app_provider_book_for_client is missing until 0175 is applied by hand.
function isMissingBookForClient(e) {
  return e?.code === "42883" || /app_provider_book_for_client.*does not exist/i.test(e?.message ?? "");
}

/**
 * The client of a hand-added appointment is on PawPi (migration 0175): book it onto their pet
 * as a confirmed PawPi booking so it shows in their app, and notify them. The pet is matched
 * inside the DB (email + typed pet name, or their only pet); the business never sees the
 * owner's pets. Returns the booking row (with names) or null when there is no single match,
 * in which case the caller keeps the plain calendar entry. Never throws on a missing 0175.
 */
export async function bookForPawpiClient({ providerId, userId, entry, serviceName }) {
  if (entry?.kind !== "appointment" || !entry.client_email) return null;
  const tzRows = await sql`
    SELECT name, time_zone FROM providers WHERE id = ${providerId} LIMIT 1
  `;
  const provider = tzRows[0] ?? {};
  const wall = wallClockIn(new Date(entry.starts_at), provider.time_zone);
  const title = serviceName || entry.title || null;

  let bookingId = null;
  try {
    const rows = await withSavepoint(
      () => sql`
        SELECT app_provider_book_for_client(
          ${providerId}::int, ${entry.client_email}::text, ${entry.pet_name ?? null}::text,
          ${entry.service_id ?? null}::int, ${entry.starts_at}::timestamptz, ${entry.ends_at}::timestamptz,
          ${wall.date}::date, ${wall.time}::time, ${title}::text, ${entry.notes ?? null}::text
        ) AS id
      `,
    );
    bookingId = rows[0]?.id ?? null;
  } catch (e) {
    if (isMissingBookForClient(e)) return null;
    throw e;
  }
  if (bookingId == null) return null;

  const rows = await sql`
    SELECT va.*, p.name AS pet_name, s.name AS service_name
    FROM vet_appointments va
    LEFT JOIN pets p ON p.id = va.pet_id
    LEFT JOIN provider_services s ON s.id = va.service_id
    WHERE va.id = ${bookingId} AND va.provider_id = ${providerId}
    LIMIT 1
  `;
  const booking = rows[0] ?? { id: bookingId };

  await safeNotifyIsolated({
    recipient: booking.owner_user_id ?? null,
    actor: userId,
    type: "booking_confirmed",
    subjectRef: String(bookingId),
    body: bookingNotifyBody({
      service: serviceName ?? booking.service_name ?? null,
      provider: provider.name ?? null,
      date: wall.date,
      time: wall.time,
    }),
  });
  return booking;
}
