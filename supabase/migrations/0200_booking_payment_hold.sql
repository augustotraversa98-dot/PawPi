-- 0200_booking_payment_hold.sql
-- An unpaid booking holds its slot for 30 minutes, not forever. Replaces ONE function (same signature, same columns,
-- same grants): app_providers_busy_windows (0183). NO table, NO policy change.
--
-- WHY: a paid service is booked as booking (requested) + order (pending) → MercadoPago checkout → webhook flips the
-- order to 'paid'. If the owner abandons the payment, the booking stayed 'requested' and kept the slot busy forever,
-- and the vet cannot accept it either (confirm is gated on a paid order). Now a 'requested' booking that carries an
-- order only counts as busy while that order is paid, or still pending AND younger than the hold
-- (BOOKING_PAYMENT_HOLD_MINUTES = 30 in utils/payments/bookingPayment.js; keep the two in sync). A failed/refunded
-- order frees the slot at once. The MercadoPago preference for a booking expires at the same moment, so a late
-- payment for a released slot is refused by MercadoPago and nothing is charged.
--
-- ALSO (same release, Tats 2026-12-12 "avoid double bookings or double payments … businesses should really track this"):
--   2. app_release_unpaid_booking_holds(provider|null): once the hold is over, the unpaid booking is CANCELLED (once,
--      row-guarded), so the 0030 no-double-book unique index frees the slot too, and the vet's inbox stops showing a
--      ghost request. Returns the released rows so the app can tell the owner (bell + push + email).
--   3. payments gets rail_payment_id / paid_at / payment_method: the MercadoPago operation number, when it was paid
--      and with what, recorded by the webhook through app_record_rail_payment, so a business can trace every sale.
--   4. notification type 'booking_payment_expired'.
--
-- Unchanged: free / pay-in-person / walk-credit bookings (no order_id) and every 'confirmed' booking always block.
-- The function still exposes ONLY time ranges (no client, pet, owner, service or order columns).
--
-- ROLLBACK: re-run the create-or-replace from 0183_provider_open_slot_search.sql.
-- RUN AS postgres.

create or replace function app_providers_busy_windows(
  p_provider_ids integer[],
  p_from timestamptz,
  p_to timestamptz
)
returns table (provider_id integer, starts_at timestamptz, ends_at timestamptz, staff_user_id integer, source text)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  with ids as (
    select p.id
    from providers p
    where p.id = any (p_provider_ids[1:200])
      and p.status = 'published'
  )
  select b.provider_id, b.starts_at, b.ends_at, null::integer, 'calendar'::text
  from provider_calendar_busy b
  join provider_calendar_feeds f on f.id = b.feed_id
  where b.provider_id in (select id from ids)
    and f.active = true and f.deleted_at is null
    and b.ends_at > p_from
    and b.starts_at < p_to
  union all
  select e.provider_id, e.starts_at, e.ends_at, null::integer, 'calendar'::text
  from provider_calendar_entries e
  where e.provider_id in (select id from ids)
    and e.deleted_at is null
    and e.ends_at > p_from
    and e.starts_at < p_to
  union all
  select a.provider_id, a.start_at, coalesce(a.end_at, a.start_at + interval '1 minute'), a.staff_user_id, 'booking'::text
  from vet_appointments a
  where a.provider_id in (select id from ids)
    and a.deleted_at is null
    and a.booking_status = any (array['requested', 'confirmed'])
    and a.start_at is not null
    and coalesce(a.end_at, a.start_at + interval '1 minute') > p_from
    and a.start_at < p_to
    -- payment hold (0200): an unpaid requested booking only blocks while its 30-minute hold runs
    and (
      a.order_id is null
      or a.booking_status <> 'requested'
      or exists (
        select 1 from orders o
        where o.id = a.order_id
          and (
            o.status = 'paid'
            or (o.status = 'pending' and a.created_at > now() - interval '30 minutes')
          )
      )
    )
$$;

revoke execute on function app_providers_busy_windows(integer[], timestamptz, timestamptz) from public;
do $$
declare r text;
begin
  foreach r in array array['anon', 'authenticated'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke execute on function app_providers_busy_windows(integer[], timestamptz, timestamptz) from %I', r);
    end if;
  end loop;
end
$$;
grant execute on function app_providers_busy_windows(integer[], timestamptz, timestamptz) to pawpi_app;

-- ── 2. release expired unpaid holds ───────────────────────────────────────────────────────────────────────────────
-- DEFINER: the caller (an owner booking, a vet opening the inbox, the cron) cannot see other owners' rows under RLS.
-- Only a 'requested' booking whose order is still unpaid 30 minutes after it was made (or whose payment failed) is
-- touched, and the UPDATE's own WHERE makes each release happen exactly once (a concurrent caller gets no row).
create or replace function app_release_unpaid_booking_holds(p_provider_id integer default null)
returns table (
  appointment_id integer,
  owner_user_id integer,
  owner_email text,
  provider_name text,
  service_name text,
  appointment_date date,
  appointment_time text,
  start_at timestamptz
)
language sql
volatile
security definer
set search_path = public, pg_temp
as $$
  with released as (
    update vet_appointments a
    set booking_status = 'cancelled', status = 'cancelled', reminder_enabled = false, updated_at = now()
    where a.booking_status = 'requested'
      and a.deleted_at is null
      and a.order_id is not null
      and (p_provider_id is null or a.provider_id = p_provider_id)
      and exists (
        select 1 from orders o
        where o.id = a.order_id
          and (o.status = 'failed' or (o.status = 'pending' and a.created_at <= now() - interval '30 minutes'))
      )
    returning a.id, a.owner_user_id, a.provider_id, a.service_id, a.appointment_date, a.appointment_time, a.start_at
  )
  select r.id, r.owner_user_id, au.email::text, p.name::text, ps.name::text, r.appointment_date,
         r.appointment_time::text, r.start_at
  from released r
  left join providers p on p.id = r.provider_id
  left join provider_services ps on ps.id = r.service_id
  left join user_profiles up on up.id = r.owner_user_id
  left join auth_users au on au.id = up.auth_user_id
$$;

-- ── 3. trace every payment ────────────────────────────────────────────────────────────────────────────────────────
alter table payments add column if not exists rail_payment_id text;
alter table payments add column if not exists paid_at timestamptz;
alter table payments add column if not exists payment_method text;

-- Called by the MercadoPago webhook AFTER app_apply_payment_status, with what MercadoPago itself reported for the
-- payment (never values from the unauthenticated notification). paid_at is set once and never moved.
create or replace function app_record_rail_payment(
  p_payment_id integer,
  p_rail_payment_id text,
  p_paid_at timestamptz,
  p_payment_method text
)
returns void
language sql
volatile
security definer
set search_path = public, pg_temp
as $$
  update payments
  set rail_payment_id = coalesce(nullif(p_rail_payment_id, ''), rail_payment_id),
      paid_at = coalesce(paid_at, case when status = 'approved' then coalesce(p_paid_at, now()) end),
      payment_method = coalesce(nullif(p_payment_method, ''), payment_method),
      updated_at = now()
  where id = p_payment_id
$$;

-- ── 4. notification type ──────────────────────────────────────────────────────────────────────────────────────────
alter table notifications drop constraint if exists notifications_type_check;
alter table notifications add constraint notifications_type_check
  check (type = any (array[
    -- existing (through 0192)
    'paw','bark','follow','lost_alert','emergency_contact','food_recall','report_received',
    'booking_requested','booking_confirmed','booking_declined','booking_cancelled',
    'adoption_under_review','adoption_approved','adoption_declined',
    'walk_request_targeted','walk_request_broadcast','walk_request_accepted','walk_request_taken',
    'welcome','pack_invite','pack_accepted','boop','weekly_digest','winback',
    'biz_booking','biz_booking_change','biz_order','biz_message','biz_adoption_application',
    'biz_review','biz_payout','biz_post_engagement','biz_follow',
    'pet_share_invite','pet_share_accepted','pet_share_declined','pet_share_revoked','pet_share_left','pet_share_owner_deleted',
    'care_access_granted','care_access_revoked',
    'care_access_requested',
    'care_share_offered','care_share_accepted','care_share_declined',
    'booking_rescheduled',
    'care_plan_sent','care_plan_answered',
    'follow_request','follow_accepted',
    -- an unpaid booking's 30-minute hold ran out and the slot was released (this migration)
    'booking_payment_expired'
  ]::text[]));

-- ── 5. EXECUTE: pawpi_app only ────────────────────────────────────────────────────────────────────────────────────
revoke execute on function app_release_unpaid_booking_holds(integer) from public;
revoke execute on function app_record_rail_payment(integer, text, timestamptz, text) from public;
do $$
declare r text;
begin
  foreach r in array array['anon', 'authenticated'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke execute on function app_release_unpaid_booking_holds(integer) from %I', r);
      execute format('revoke execute on function app_record_rail_payment(integer, text, timestamptz, text) from %I', r);
    end if;
  end loop;
end
$$;
grant execute on function app_release_unpaid_booking_holds(integer) to pawpi_app;
grant execute on function app_record_rail_payment(integer, text, timestamptz, text) to pawpi_app;
