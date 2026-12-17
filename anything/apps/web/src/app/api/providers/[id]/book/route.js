import sql from "@/app/api/utils/sql";
import { recordBehaviour } from "@/app/api/utils/behaviour";
import { auth } from "@/auth";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { loadProviderBusy } from "@/app/api/utils/providerBusy";
import { releaseExpiredBookingHolds } from "@/app/api/utils/payments/bookingHolds";
import { withRequestContext, withSavepoint } from "@/app/api/utils/requestContext";
import { withRateLimit } from "@/app/api/utils/rateLimit";
import { safeNotify, bookingNotifyBody, bizNotifyBody } from "@/app/api/utils/notify";
import { notifyProviderTeam } from "@/app/api/utils/providerNotify";
import { ALLOWED_CAPABILITIES } from "@/app/api/utils/providerAuth";
import { getCalendarSync } from "@/app/api/utils/calendarSync";
import {
  generateSlotsForDate,
  isSlotBookable,
  composeIso,
  timeToMinutes,
  DEFAULT_TIME_ZONE,
} from "@/app/api/utils/availability";
import { recordBusinessEvent } from "@/lib/telemetry/business";
import { bookingOrigin } from "@/app/api/utils/bookingOrigin";
import { isUnclaimedProvider, unclaimedProviderResponse } from "@/app/api/utils/providerClaim";

/** Add `n` days to a 'YYYY-MM-DD' string, returning a 'YYYY-MM-DD' string. */
function addDays(dateStr, n) {
  const d = new Date(`${dateStr}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

// POST /api/providers/[id]/book — the pet's OWNER books this provider.
// Ticket 6a (vet) GENERALIZED by ticket 2.4 (docs/phase2-tickets/2.4-generalized-
// booking.md): the same route now books ANY published provider+capability, not just
// vet. The booking is a vet_appointments row (the generalized booking table — see
// 0030's PATH-(a) decision) carrying provider context (provider_id/location/service),
// a capability (default 'vet'), an optional slot (start_at/end_at) + recurrence rule,
// an optional deposit link (order_id from 2.3), source='owner', booking_status=
// 'requested'. An optional meet_and_greet flag (2.9) tags a booking as the lightweight
// pre-engagement INTRO step (owner + sitter align over chat before the real booking);
// it defaults false so every non-sitter booking is unchanged.
//
// This is an OWNER-context route, NOT a provider one: authorization is pet
// ownership (WHERE owner_user_id = me), not provider_staff membership — so it uses
// resolveUserId but NOT requireProviderRole. The created row is a normal
// vet_appointments row with the same reminder fields (reminder_enabled left at the
// table default), so the existing reminder engine keeps working unchanged — a vet
// booking (capability 'vet', no slot) is byte-for-byte the pre-2.4 behaviour.
//
// DOUBLE-BOOK: when a slot (start_at/end_at) + staff are given, the route checks the
// staff member is free before inserting (clean 409); the 0030 partial-unique index is
// the last-line race guard. A calendar-sync hook (stub) is invoked post-insert.
//
// DB is porsager's tagged-template `sql` (SCHEMA_NOTES "neon→porsager"): every
// query is a tagged template; params bind via `${}`.
async function POST(request, { params }) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }

    const providerId = params.id;
    // A non-integer provider id can never reach a real provider — 404 before any SQL.
    if (!/^\d+$/.test(String(providerId))) {
      return Response.json({ error: "Provider not found" }, { status: 404 });
    }
    const userId = await resolveUserId(session.user.id);
    if (userId === null) {
      return Response.json({ error: "User profile not found" }, { status: 404 });
    }

    const body = (await request.json()) ?? {};
    const {
      petId,
      appointment_date,
      appointment_time,
      service_id,
      provider_location_id,
      staff_user_id,
      reason_for_visit,
      notes,
      title,
      capability,
      start_at,
      end_at,
      recurrence_rule,
      order_id,
      meet_and_greet,
      calendar_event_id,
      pay_with_credit,
    } = body;

    // PAY-WITH-CREDIT (ticket B4): the owner schedules a walk against their prepaid balance. A
    // credit walk NEVER links a money order — the credit is spent at PICKUP (B3), not at booking.
    const wantsCredit = pay_with_credit === true;
    const effectiveOrderId = wantsCredit ? null : order_id;

    if (!petId || !appointment_date || !appointment_time) {
      return Response.json(
        {
          error:
            "petId, appointment_date, and appointment_time are required",
        },
        { status: 400 },
      );
    }

    // capability defaults to 'vet' (the pre-2.4 behaviour). When given it must be a
    // known capability AND the provider must actually HOLD it (you can only book a
    // service a provider offers). A bad value is a clean 400, not a 500/constraint error.
    const resolvedCapability = capability ?? "vet";
    if (!ALLOWED_CAPABILITIES.includes(resolvedCapability)) {
      return Response.json(
        { error: "Invalid capability" },
        { status: 400 },
      );
    }

    // I must OWN the pet — cannot book for a pet I don't own.
    const petCheck = await sql`
      SELECT id FROM pets WHERE id = ${petId} AND owner_user_id = ${userId}
    `;
    if (petCheck.length === 0) {
      return Response.json(
        { error: "You do not own this pet" },
        { status: 403 },
      );
    }

    // Provider must exist AND be published — cannot book a draft/unknown provider.
    // time_zone (0076) is read here for the PR-3 slot-enforcement composition below.
    const providerRows = await sql`
      SELECT id, name, status, time_zone, auto_confirm_bookings, claim_status FROM providers WHERE id = ${providerId}
    `;
    if (providerRows.length === 0 || providerRows[0].status !== "published") {
      return Response.json(
        { error: "Provider not found" },
        { status: 404 },
      );
    }
    const provider = providerRows[0];
    if (isUnclaimedProvider(provider)) {
      return unclaimedProviderResponse(request, "booking");
    }

    // CAPABILITY GATE (2.4). The provider must HOLD the requested capability. Only
    // checked for a NON-vet booking: a plain vet booking (the pre-2.4 default) is
    // unchanged — no extra query, no behaviour change for the vet path. From 2.1 on a
    // service module gates on a CAPABILITY, never provider_type.
    if (resolvedCapability !== "vet") {
      const capRows = await sql`
        SELECT 1 FROM provider_capabilities
        WHERE provider_id = ${providerId} AND capability = ${resolvedCapability}
      `;
      if (capRows.length === 0) {
        return Response.json(
          { error: "Provider does not offer this capability" },
          { status: 400 },
        );
      }
    }

    // PAY-WITH-CREDIT BALANCE GATE (ticket B4). A credit walk requires a positive prepaid balance
    // with this provider (sum of remaining walks across the owner's active packs). Zero → 409
    // "no walks left — buy a pack". Degrade clean: if walk_credit_packs is absent (unmigrated) the
    // owner has no credits → 409 (the feature isn't available yet), never a 500.
    if (wantsCredit) {
      let remaining = 0;
      try {
        const balRows = await sql`
          SELECT COALESCE(SUM(walks_total - walks_used), 0)::int AS remaining
          FROM walk_credit_packs
          WHERE owner_user_id = ${userId}
            AND provider_id = ${providerId}
            AND active = true
        `;
        remaining = balRows?.[0]?.remaining ?? 0;
      } catch (e) {
        if (
          e?.code !== "42P01" &&
          e?.code !== "42703" &&
          !/does not exist/i.test(e?.message ?? "")
        ) {
          throw e;
        }
        remaining = 0;
      }
      if (remaining < 1) {
        return Response.json(
          { error: "No walks left — buy a pack", code: "no_credits" },
          { status: 409 },
        );
      }
    }

    // If a service is named it must belong to THIS provider and be active.
    let service = null;
    if (service_id !== undefined && service_id !== null) {
      const serviceRows = await sql`
        SELECT id, name, active, duration_min FROM provider_services
        WHERE id = ${service_id} AND provider_id = ${providerId}
      `;
      if (serviceRows.length === 0 || serviceRows[0].active !== true) {
        return Response.json(
          { error: "Invalid service for this provider" },
          { status: 400 },
        );
      }
      service = serviceRows[0];
    }

    // If a location is named it must belong to THIS provider.
    if (provider_location_id !== undefined && provider_location_id !== null) {
      const locationRows = await sql`
        SELECT id FROM provider_locations
        WHERE id = ${provider_location_id} AND provider_id = ${providerId}
      `;
      if (locationRows.length === 0) {
        return Response.json(
          { error: "Invalid location for this provider" },
          { status: 400 },
        );
      }
    }

    // If an owner pre-selects a staff member (e.g. "book with this walker") it must be
    // ACTIVE staff of THIS provider. Only checked when given — the vet path passes none.
    if (staff_user_id !== undefined && staff_user_id !== null) {
      const staffRows = await sql`
        SELECT id FROM provider_staff
        WHERE provider_id = ${providerId}
          AND user_profile_id = ${staff_user_id}
          AND status = 'active'
      `;
      if (staffRows.length === 0) {
        return Response.json(
          { error: "Selected staff member is not active for this provider" },
          { status: 400 },
        );
      }
    }

    // PAYMENT HOLDS (0200). Unpaid bookings of this provider whose 30-minute hold is over are cancelled first (their
    // owners are told), so their slots are free again for this booking — including for the no-double-book index.
    await releaseExpiredBookingHolds({ providerId: Number(providerId) });

    // SLOT ENFORCEMENT (PR-3 — the 15:03 fix). If the provider has availability windows for
    // the resolved capability, the requested time MUST land on an OPEN generated slot — the
    // SAME slots GET /availability produces (generateSlotsForDate / subtractTaken, via
    // isSlotBookable). Providers/capabilities with NO windows (daycare/sitter/walker, or any
    // unconfigured provider) skip this entirely and behave exactly as before.
    const timeZone = provider.time_zone || DEFAULT_TIME_ZONE;

    // Slot length = the BOOKED SERVICE's own duration (COALESCE(duration_min, 30)), replacing
    // the window's slot_minutes as the granularity. No service chosen ("General") → 30.
    const stepMinutes =
      Number(service?.duration_min) > 0 ? Number(service.duration_min) : 30;

    // The authoritative slot bounds stored on the booking. Default to the client values (the
    // non-slot / free-form path); overridden below to the validated service-duration slot when
    // enforcement runs, so end_at is server-derived (start + service duration), never trusted.
    let resolvedStartAt = start_at ?? null;
    let resolvedEndAt = end_at ?? null;

    // NO PAST BOOKINGS. The requested start (start_at, else appointment_date + appointment_time
    // as wall-clock in the provider's zone) must still be ahead of now — a past day, or a time
    // earlier today, is refused for every capability, slot-based or free-form. Compared as an
    // absolute instant so it holds in any owner/clinic zone. Unparseable input is left to the
    // checks below.
    {
      let requestedInstant = null;
      if (start_at) {
        const d = new Date(start_at);
        if (!Number.isNaN(d.getTime())) requestedInstant = d;
      } else if (
        /^\d{4}-\d{2}-\d{2}$/.test(String(appointment_date)) &&
        /^\d{1,2}:\d{2}/.test(String(appointment_time))
      ) {
        try {
          requestedInstant = new Date(
            composeIso(appointment_date, timeToMinutes(appointment_time), timeZone),
          );
        } catch {
          requestedInstant = null; // e.g. 2026-02-31: not a real date, left to the checks below
        }
      }
      if (requestedInstant && requestedInstant.getTime() <= Date.now()) {
        await recordBehaviour({ surface: "booking", action: "refused", category: resolvedCapability, input: "tap", outcome: "refused" });
        return Response.json({ error: "slot_in_past" }, { status: 422 });
      }
    }

    // Windows for the resolved capability (capability-specific OR provider-wide NULL), and
    // for the named staff member (theirs OR provider-wide NULL) when a staff booking. The
    // two tagged-template variants mirror GET /availability and keep us off the
    // sql(string,array) gotcha.
    const windows =
      staff_user_id !== undefined && staff_user_id !== null
        ? await sql`
            SELECT weekday, start_time, end_time, slot_minutes
            FROM provider_availability
            WHERE provider_id = ${providerId}
              AND active = true
              AND (staff_user_id = ${staff_user_id} OR staff_user_id IS NULL)
              AND (capability = ${resolvedCapability} OR capability IS NULL)
          `
        : await sql`
            SELECT weekday, start_time, end_time, slot_minutes
            FROM provider_availability
            WHERE provider_id = ${providerId}
              AND active = true
              AND (capability = ${resolvedCapability} OR capability IS NULL)
          `;

    if (windows.length > 0) {
      // The requested slot start as an absolute UTC instant: the client's start_at (mobile
      // sends it), else composed from appointment_date + appointment_time in the provider
      // zone — composed IDENTICALLY to the generated slots so an aligned time matches exactly.
      const requestedStart = start_at
        ? new Date(start_at).toISOString()
        : composeIso(
            appointment_date,
            timeToMinutes(appointment_time),
            timeZone,
          );

      // The already-taken set — identical to GET /availability: ALL owners' live bookings (time only,
      // via utils/providerBusy; a staff booking only conflicts with that staff member's bookings), the
      // business's hand-added entries and imported calendar blocks.
      const taken = (
        await loadProviderBusy(
          [providerId],
          addDays(appointment_date, -1),
          addDays(appointment_date, 2),
          { staffUserId: staff_user_id ?? null },
        )
      ).map(({ start, end }) => ({ start, end }));

      // Alignment is EXACT slot-start (not isSlotBookable's containment, which would admit a
      // sub-slot time like 15:03 — the very bug this fixes). Slots are generated at the SERVICE's
      // duration (stepMinutes). If the requested instant is not a generated slot start → 422
      // (misaligned / outside working hours). If it aligns but that exact slot is taken
      // (isSlotBookable subtracts the taken set) → 409.
      const slot = generateSlotsForDate(appointment_date, windows, timeZone, {
        stepMinutes,
      }).find((o) => o.start === requestedStart);
      if (!slot) {
        await recordBehaviour({ surface: "booking", action: "refused", category: resolvedCapability, input: "tap", outcome: "refused" });
        return Response.json(
          { error: "selected_slot_unavailable" },
          { status: 422 },
        );
      }
      if (!isSlotBookable(slot, windows, taken, timeZone, { stepMinutes })) {
        await recordBehaviour({ surface: "booking", action: "refused", category: resolvedCapability, input: "tap", outcome: "refused" });
        return Response.json(
          { error: "selected_slot_unavailable" },
          { status: 409 },
        );
      }
      // The generated slot's bounds are authoritative: start = the aligned slot start, end =
      // start + service duration. The client's end_at is ignored for what we store.
      resolvedStartAt = slot.start;
      resolvedEndAt = slot.end;
    }

    // DOUBLE-BOOK PREVENTION (2.4). When a concrete slot (start_at/end_at) is given for
    // a specific staff member, reject if that staff member already has a live
    // (requested|confirmed) booking overlapping the slot — a clean 409 instead of the
    // raw 0030 partial-unique constraint error. Only runs when BOTH a slot and a staff
    // member are supplied (the general walk/daycare/grooming path); the vet path, which
    // sends neither, is untouched.
    if (
      start_at !== undefined && start_at !== null &&
      end_at !== undefined && end_at !== null &&
      staff_user_id !== undefined && staff_user_id !== null
    ) {
      if (!(start_at < end_at)) {
        return Response.json(
          { error: "end_at must be after start_at" },
          { status: 400 },
        );
      }
      // Every owner's bookings for this staff member, as time only (another owner's booking is invisible
      // to this caller under RLS, which is why this goes through utils/providerBusy).
      const clash = (
      await loadProviderBusy([providerId], start_at, end_at, {
        staffUserId: staff_user_id,
        bookingsOnly: true,
      })
      );
      if (clash.length > 0) {
        return Response.json(
          { error: "That time slot is no longer available" },
          { status: 409 },
        );
      }
    }

    // IMPORTED CALENDAR busy (ticket 2.84). When a concrete slot is given, reject if it overlaps a
    // block synced from the provider's external calendar (Google/Outlook/Apple). Provider-wide
    // (no staff filter) — the busy rows are owner/staff RLS-scoped, so the booking owner reads them
    // via the DEFINER app_provider_busy_windows. Runs whenever start_at/end_at are supplied.
    if (
      start_at !== undefined && start_at !== null &&
      end_at !== undefined && end_at !== null &&
      start_at < end_at
    ) {
      const busy = await sql`
        SELECT 1 FROM app_provider_busy_windows(${providerId}, ${start_at}, ${end_at}) LIMIT 1
      `;
      if (busy.length > 0) {
        return Response.json(
          { error: "That time is blocked on the provider's calendar" },
          { status: 409 },
        );
      }
    }

    // If a deposit order is linked it must be the owner's OWN order for THIS provider
    // (a booking deposit from 2.3). Only checked when given. A pay-with-credit booking forces
    // effectiveOrderId to null (no money order), so this is skipped for credit walks.
    if (effectiveOrderId !== undefined && effectiveOrderId !== null) {
      const orderRows = await sql`
        SELECT id FROM orders
        WHERE id = ${effectiveOrderId}
          AND owner_user_id = ${userId}
          AND provider_id = ${providerId}
      `;
      if (orderRows.length === 0) {
        return Response.json(
          { error: "Invalid deposit order for this booking" },
          { status: 400 },
        );
      }
    }

    // title is NOT NULL — derive it: explicit title, else the service name, else a
    // generic label naming the provider. Never leave it null.
    const resolvedTitle =
      title || service?.name || `Appointment with ${provider.name}`;

    // AUTO-CONFIRM (0079). When the provider opted in, a new booking is created already
    // 'confirmed' — no manual accept step. EXCEPT a booking that carries an order_id (a
    // deposit/full pre-payment, 0070): it stays 'requested' until payment clears, preserving
    // the pay-before-accept gate the provider confirm route enforces. Provider not opted in
    // (the default), or any paid booking → 'requested', exactly as before.
    const resolvedBookingStatus =
      provider.auto_confirm_bookings && !effectiveOrderId ? "confirmed" : "requested";

    // Insert the booking. reminder_enabled is intentionally omitted so it keeps the
    // table default (do NOT change reminder behavior). booking_status=resolvedBookingStatus
    // (usually 'requested'; 'confirmed' only when auto-confirm is on and unpaid — see above),
    // source='owner', status='scheduled' (the existing lifecycle column). The 2.4
    // generalized columns (capability/slot/recurrence/order) are bound here; a vet
    // booking sends capability 'vet' + nulls for the rest, reproducing the pre-2.4 row.
    const created = await sql`
      INSERT INTO vet_appointments (
        pet_id,
        owner_user_id,
        title,
        appointment_date,
        appointment_time,
        reason_for_visit,
        notes,
        provider_id,
        provider_location_id,
        service_id,
        staff_user_id,
        capability,
        start_at,
        end_at,
        recurrence_rule,
        order_id,
        meet_and_greet,
        calendar_event_id,
        source,
        origin,
        booking_status,
        status
      ) VALUES (
        ${petId},
        ${userId},
        ${resolvedTitle},
        ${appointment_date},
        ${appointment_time},
        ${reason_for_visit ?? null},
        ${notes ?? null},
        ${providerId},
        ${provider_location_id ?? null},
        ${service_id ?? null},
        ${staff_user_id ?? null},
        ${resolvedCapability},
        ${resolvedStartAt},
        ${resolvedEndAt},
        ${recurrence_rule ?? null},
        ${effectiveOrderId ?? null},
        ${meet_and_greet === true},
        ${calendar_event_id ?? null},
        ${"owner"},
        ${bookingOrigin(request)},
        ${resolvedBookingStatus},
        ${"scheduled"}
      )
      RETURNING *, (SELECT species FROM pets WHERE pets.id = pet_id) AS pet_species,
        (SELECT name FROM pets WHERE pets.id = pet_id) AS pet_name
    `;


    // PAY-WITH-CREDIT FLAG (ticket B4). Stamp the additive marker via a SAVEPOINT'd UPDATE so an
    // unmigrated prod (no pay_with_credit column → 42703) rolls back ONLY the savepoint and leaves
    // a NORMAL booking, never failing the request. The credit is consumed at PICKUP (B3), not here.
    if (wantsCredit) {
      try {
        await withSavepoint(async () => {
          await sql`
            UPDATE vet_appointments SET pay_with_credit = true WHERE id = ${created[0].id}
          `;
        });
        created[0].pay_with_credit = true;
      } catch (flagErr) {
        console.error(
          "[POST /api/providers/[id]/book] pay_with_credit flag (non-fatal):",
          flagErr.message,
        );
      }
    }

    // Calendar-sync hook (stub behind an interface — 2.4). A real Google/Apple adapter
    // would mirror the new booking onto the provider's external calendar; the no-op
    // adapter records intent and never fails, so it is safe to await inline. Failure to
    // sync must NOT fail the booking, so it is best-effort.
    try {
      await getCalendarSync().pushBooking(created[0]);
    } catch (syncErr) {
      console.error(
        "[POST /api/providers/[id]/book] calendar sync (non-fatal):",
        syncErr.message,
      );
    }

    // TELEHEALTH SESSION AT BOOKING (0040/0078/0081). For a telehealth booking, pre-create the
    // video-consult session (0040) linked to this booking so the owner's consult is immediately
    // VISIBLE (time-gated until the appointment window; the Daily room is still created lazily on
    // first in-window join). Three cases, by eligible (owner|vet) active staff count:
    //   • EXACTLY ONE (solo)  → session ASSIGNED to that lone vet (app_provider_solo_telehealth_
    //                           staff, 0078, returns their id). Unchanged Phase-1 behaviour.
    //   • TWO OR MORE (multi) → session UNASSIGNED (staff_user_id NULL); whichever eligible vet
    //                           opens it CLAIMS it (app_claim_telehealth_session, 0081). The solo
    //                           resolver returns NULL for zero OR multiple, so the boolean
    //                           app_provider_has_telehealth_staff disambiguates: >=1 here means
    //                           >=2 (not exactly one).
    //   • ZERO                → create nothing (unchanged).
    // The insert is owner-context — RLS telehealth_sessions_owner_all's WITH CHECK only constrains
    // owner_user_id, so setting staff_user_id to the vet (solo) OR leaving it NULL (multi) is both
    // allowed. Wrapped in a SAVEPOINT + try/catch so a session-insert failure rolls back ONLY the
    // savepoint and NEVER fails the booking (an un-savepointed failure would abort the whole
    // request transaction and 500 it — see withSavepoint in utils/requestContext).
    if (resolvedCapability === "telehealth") {
      try {
        await withSavepoint(async () => {
          const soloRows = await sql`
            SELECT app_provider_solo_telehealth_staff(${providerId}) AS staff_user_id
          `;
          const soloStaffUserId = soloRows[0]?.staff_user_id ?? null;
          if (soloStaffUserId != null) {
            await sql`
              INSERT INTO telehealth_sessions (
                booking_id, pet_id, owner_user_id, provider_id, staff_user_id, status
              ) VALUES (
                ${created[0].id}, ${petId}, ${userId}, ${providerId}, ${soloStaffUserId}, 'scheduled'
              )
            `;
          } else {
            // MULTI-VET: unassigned session when >=1 eligible staffer exists (>=2 here, since
            // exactly-one was handled above). Zero eligible → the boolean is false → no insert.
            const hasStaffRows = await sql`
              SELECT app_provider_has_telehealth_staff(${providerId}) AS has_staff
            `;
            if (hasStaffRows[0]?.has_staff === true) {
              await sql`
                INSERT INTO telehealth_sessions (
                  booking_id, pet_id, owner_user_id, provider_id, staff_user_id, status
                ) VALUES (
                  ${created[0].id}, ${petId}, ${userId}, ${providerId}, ${null}, 'scheduled'
                )
              `;
            }
          }
        });
      } catch (sessErr) {
        console.error(
          "[POST /api/providers/[id]/book] telehealth session (non-fatal):",
          sessErr.message,
        );
      }
    }

    // OWNER NOTIFICATION (booking created). Surface the new booking in the owner's
    // Feed → Notifications, deep-linking to /service/booking-summary?id=<appointment id>.
    // actor = null: this is a SYSTEM notification the owner triggers on THEMSELVES, so a
    // real actor would hit the recipient === actor self-notify no-op. Fire-and-never-throw.
    //   • confirmed (auto-confirm, unpaid) → 'booking_confirmed'
    //   • otherwise                         → 'booking_requested'
    // SKIP a paid booking that stays 'requested' pending payment: the owner instead gets
    // the provider-confirm notification once the payment clears (avoids a premature ping).
    const isPaidPending =
      effectiveOrderId != null && resolvedBookingStatus !== "confirmed";
    if (!isPaidPending) {
      await safeNotify({
        recipient: userId,
        actor: null,
        type:
          resolvedBookingStatus === "confirmed"
            ? "booking_confirmed"
            : "booking_requested",
        subjectRef: String(created[0].id),
        body: bookingNotifyBody({
          service: service?.name ?? null,
          provider: provider.name,
          date: appointment_date,
          time: appointment_time,
          // The bell offers (never does) sharing this pet's record with the provider.
          pet: created[0].pet_name ?? null,
        }),
      });
    }

    // PROVIDER NOTIFICATION (BN2 biz_booking). The owner+active staff learn a new booking
    // landed. actor = the booking client (userId) so the acting owner never self-notifies.
    // Best-effort; never blocks the booking.
    await notifyProviderTeam({
      providerId,
      actor: userId,
      type: "biz_booking",
      subjectRef: created[0].id,
      body: bizNotifyBody({
        kind: "booking",
        service: service?.name ?? null,
        date: appointment_date,
        time: appointment_time,
      }),
    });

    recordBusinessEvent("booking_created", "ok", "none", created[0]?.pet_species);
    // Behaviour patterns (0194): one anonymous "booked" count per service kind (no id, no business, no pet); the database
    // skips an owner who turned anonymous insights off. A slot that was gone is counted as "refused" above.
    await recordBehaviour({ surface: "booking", action: "booked", category: resolvedCapability, input: "tap" });
    return Response.json({ appointment: created[0] }, { status: 201 });
  } catch (error) {
    console.error("[POST /api/providers/[id]/book] Error:", error.message);
    return Response.json(
      { error: "Failed to create booking" },
      { status: 500 },
    );
  }
}

// RLS R1-rollout: identity-scoped wrappers (docs/rls-hardening.md). Handler
// bodies are unchanged — only their DB connection is now request-scoped.
// PP3: the WRITE handlers are additionally wrapped with withRateLimit (utils/rateLimit)
// — a shared, DB-backed fixed-window counter. Reads are never limited.
const wrappedPOST = withRequestContext(withRateLimit("booking_create", POST));
export { wrappedPOST as POST };
