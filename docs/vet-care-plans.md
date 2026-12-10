# Treatment reminders a vet sends (migration 0177)

A vet writes on a prescription "Amoxicillin, every 12 hours, 7 days". In PawPi the vet sends that schedule from the pet's
clinical record, the owner reviews it in the app, and once they accept it the reminders ring on their phone. Approved by
Tats (spec: "Vet-prescribed reminders: spec for review").

## Rules (Tats's decisions)

1. **Nothing reminds until the owner (or an active family member) accepts.** No one can fill a phone with reminders.
2. **Who may send:** active staff of a business with the vet capability that has ACTIVE access to the pet's record right
   now (`app_care_plan_can_send`). Revoked or expired access: no new plans, and waiting ones are withdrawn
   (trigger `care_access_grants_end_care_plans`).
3. **An accepted plan stays** after access ends: it is an ordinary medication routine the owner can pause, edit or delete.
   It ends on its own at the course's last day (`medication_details.endDate`).
4. **Vets do not see whether doses were given** (not now). They see what they sent and whether it was accepted or declined
   (with a reason: already giving it / another pet / other).
5. **Phone notifications at Accept:** the app checks the permission; off → the pop-up to turn them on; still off → it is
   accepted anyway and a warning card stays on Health > Today with "Turn on" while the treatment runs.

## Data

`vet_care_plans` (RLS forced; owner, family and the sending business's staff read; `pawpi_app` cannot write). Every change
goes through DEFINER functions: `app_provider_send_care_plan`, `app_provider_withdraw_care_plan`, `app_respond_care_plan`,
`app_care_plan_recipients`. A waiting plan expires after 7 days. At most 20 waiting per pet per business.

## Routes

| Who | Route | What |
| --- | --- | --- |
| Business | `GET/POST /api/providers/:id/pets/:petId/care-plans` | list sent plans + `canSend`; send one (`everyHours` + `firstTime`, `durationDays`, …) |
| Business | `PATCH /api/providers/:id/care-plans/:planId` `{action:"withdraw"}` | take back a waiting plan |
| Owner/family | `GET /api/care-plans[?petId=]` | waiting plans and accepted ones still running |
| Owner/family | `POST /api/care-plans/:planId` `{action:"accept", firstTime?, today?}` / `{action:"decline", reason?}` | accept creates the routine in the same transaction |

Notifications: `care_plan_sent` (owner + family; push category `owner_sharing`, opens Health > Today) and
`care_plan_answered` (the business's staff; push category `biz_booking_change`).

## Screens

- Web panel, pet's clinical record: "Treatment reminders" card (`provider/components/CarePlansCard.jsx`).
- App, Health > Today: `components/Health/CarePlans/CarePlansSection.jsx`.

## Verify

Apply 0177, then run `supabase/verify_0177.sql`: 7 rows, all PASS.

## Changing a sent treatment (0188)

Owners never edit what a vet prescribed (the routine is locked for them). The vet changes it instead, and every change
is kept with its old and new values in `vet_care_plan_changes` (`{ field: { old, new } }`).

- **Still waiting** for the owner: the change goes straight into the plan (`status = 'applied'`). The owner still accepts
  or declines the whole treatment, and the card shows what the vet changed.
- **Already accepted**: nothing changes until the owner or family answers (`status = 'waiting'`). Health > Today shows a
  "Change from your vet" card, each field old (struck through) against new, with **Accept change** and **Decline** only.
  Accepting writes the new values into the plan and its routine in one request (times the vet did not change stay as the
  owner set them; a new length counts from the routine's start day). Declining keeps everything as it was and the vet
  sees it. A newer change replaces the waiting one (`superseded`); access ending withdraws it (`withdrawn`).
- The kind never changes; the start date only while waiting. Declined, withdrawn and expired treatments, and accepted
  ones whose routine was deleted, cannot be changed.

| Who | Route | What |
| --- | --- | --- |
| Business | `PATCH /api/providers/:id/care-plans/:planId` `{action:"update", title, dose?, everyHours + firstTime, durationDays?, startDate?, instructions?}` | answers `status`: `updated` / `proposed` / `unchanged` |
| Owner/family | `POST /api/care-plans/:planId` `{action:"accept_change" \| "decline_change", changeId}` | accepting also updates the routine |

Every plan in the lists carries `changes` (newest first, without superseded ones) and `pendingChange`. Notifications
reuse `care_plan_sent` (owner + family: "… changed Rex's treatment") and `care_plan_answered` (the business's staff).
Apply 0188 after 0177, then run `supabase/verify_0188.sql`: 7 rows, all PASS.
