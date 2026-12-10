import { describe, it, expect, vi, beforeEach } from 'vitest';

// PUT /api/routines contract (reminders reliability, Dec 2026):
//  - a text field the app SENDS empty is cleared (notes / description), one it does not send is kept;
//  - an edit of a routine deleted meanwhile answers 404, never 200 with no routine (the app crashed on it),
//    and the UPDATE is guarded by deleted_at IS NULL so an edit cannot touch a deleted routine.
// Session + DB are mocked at the module boundary, like route.delete.test.js.

import { PUT } from './route';
import { auth } from '@/auth';
import sql from '@/app/api/utils/sql';

vi.mock('@/auth', () => ({ auth: vi.fn() }));
vi.mock('@/app/api/utils/sql', () => ({ default: vi.fn() }));

const SESSION = { user: { id: 42, email: 'owner@example.com' }, expires: '9999999999' };
const PROFILE_ROW = { id: 7 };
const OWNED = { id: 55, owner_user_id: 7 };
const PET = { id: 3 };

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  auth.mockResolvedValue(SESSION);
});

const put = (body) =>
  new Request('http://localhost/api/routines', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

// The UPDATE is the 4th query: profile, ownership, target pet, update.
const updateCall = () => sql.mock.calls[3];
const paramAfter = (call, fragment) => {
  const strings = call[0];
  const at = strings.findIndex((s) => s.includes(fragment));
  return call[at + 1];
};

describe('PUT /api/routines', () => {
  it('clears notes and description the app sent empty', async () => {
    sql
      .mockResolvedValueOnce([PROFILE_ROW])
      .mockResolvedValueOnce([OWNED])
      .mockResolvedValueOnce([PET])
      .mockResolvedValueOnce([{ id: 55, notes: null }]);

    const res = await PUT(put({ id: 55, petId: 3, notes: '', description: '' }));

    expect(res.status).toBe(200);
    const call = updateCall();
    const text = call[0].join('?');
    expect(text).toMatch(/notes = CASE WHEN \? THEN \? ELSE notes END/);
    expect(text).toMatch(/description = CASE WHEN \? THEN \? ELSE description END/);
    // notes: "sent" flag true, value null (cleared)
    expect(paramAfter(call, 'notes = CASE WHEN')).toBe(true);
    expect(paramAfter(call, 'description = CASE WHEN')).toBe(true);
  });

  it('keeps notes and description the app did not send', async () => {
    sql
      .mockResolvedValueOnce([PROFILE_ROW])
      .mockResolvedValueOnce([OWNED])
      .mockResolvedValueOnce([PET])
      .mockResolvedValueOnce([{ id: 55 }]);

    await PUT(put({ id: 55, petId: 3, isActive: false }));

    const call = updateCall();
    expect(paramAfter(call, 'notes = CASE WHEN')).toBe(false);
    expect(paramAfter(call, 'description = CASE WHEN')).toBe(false);
  });

  it('only updates a routine that is not deleted', async () => {
    sql
      .mockResolvedValueOnce([PROFILE_ROW])
      .mockResolvedValueOnce([OWNED])
      .mockResolvedValueOnce([PET])
      .mockResolvedValueOnce([{ id: 55 }]);

    await PUT(put({ id: 55, petId: 3, notes: 'x' }));

    expect(updateCall()[0].join(' ')).toMatch(/deleted_at IS NULL/);
  });

  it('answers 404 when the routine was deleted meanwhile (never 200 without a routine)', async () => {
    sql
      .mockResolvedValueOnce([PROFILE_ROW])
      .mockResolvedValueOnce([OWNED])
      .mockResolvedValueOnce([PET])
      .mockResolvedValueOnce([]);

    const res = await PUT(put({ id: 55, petId: 3, notes: 'x' }));

    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: 'Routine not found' });
  });

  // Tats, Dec 2026: the owner accepts or declines a vet's treatment, never edits it. Pausing and alerts stay theirs.
  it("keeps everything a vet sent: medicine, dose, schedule, notes", async () => {
    const vetDetails = { medicationName: "Amoxicilina", dose: "250 mg", instructions: "Con comida", prescribedBy: "Vet K", carePlanId: 4 };
    sql.json = (value) => ({ __jsonb: value });
    sql
      .mockResolvedValueOnce([PROFILE_ROW])
      .mockResolvedValueOnce([
        { ...OWNED, medication_details: vetDetails, title: "Amoxicilina", description: "250 mg", times: ["08:00", "20:00"], frequency: "twice_daily", notes: "Con comida" },
      ])
      .mockResolvedValueOnce([PET])
      .mockResolvedValueOnce([{ id: 55 }]);
    const res = await PUT(
      put({
        id: 55,
        petId: 3,
        isActive: false,
        title: "Other",
        description: "1 comp",
        times: ["09:00"],
        frequency: "daily",
        notes: "",
        notificationEnabled: false,
        medicationDetails: { medicationName: "Other", dose: "1 comp", instructions: "" },
      }),
    );
    expect(res.status).toBe(200);
    const call = updateCall();
    expect(paramAfter(call, "medication_details = COALESCE(")).toEqual({ __jsonb: vetDetails });
    const values = call.slice(1);
    expect(values).not.toContain("Other");
    expect(paramAfter(call, "times = COALESCE(")).toEqual(["08:00", "20:00"]);
    expect(paramAfter(call, "frequency = COALESCE(")).toBe("twice_daily");
    expect(paramAfter(call, "notes = CASE WHEN ")).toBe(false);
    expect(paramAfter(call, "description = CASE WHEN ")).toBe(false);
    // Pausing and the phone's alerts still change.
    expect(paramAfter(call, "is_active = COALESCE(")).toBe(false);
    expect(paramAfter(call, "notification_enabled = COALESCE(")).toBe(false);
  });
});

