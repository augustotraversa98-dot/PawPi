import { defineQuickAddOtherTests } from "./reminderGenerator.quickAddOther.shared";

describe('Quick add "Other" reminders (America/Argentina/Buenos_Aires)', () => {
  it("runs in a timezone west of UTC", () => {
    expect(new Date(2026, 10, 28).getTimezoneOffset()).toBe(180);
  });

  defineQuickAddOtherTests();
});
