// QA night 2026-12-05 (Android): a conversation from 22/8 showed only "13:51" above its messages, as if it were today.
jest.mock("react-i18next", () => ({ getI18n: () => ({ language: "es" }) }));
const { formatChatStamp } = require("./chatStamp");

const now = new Date(2026, 11, 5, 2, 0); // 5 Dec 2026, 02:00 local

describe("formatChatStamp", () => {
  it("shows only the time for a message sent today", () => {
    expect(formatChatStamp(new Date(2026, 11, 5, 1, 30), now)).toBe("01:30");
  });

  it("adds the day for an older message this year, without the year", () => {
    const out = formatChatStamp(new Date(2026, 7, 22, 13, 51), now);
    expect(out).toContain("22");
    expect(out).toContain("13:51");
    expect(out).not.toContain("2026");
    expect(out).not.toBe("13:51");
  });

  it("adds the year for a message from another year", () => {
    const out = formatChatStamp(new Date(2025, 11, 31, 23, 5), now);
    expect(out).toContain("2025");
    expect(out).toContain("23:05");
  });

  it("treats yesterday late at night as another day", () => {
    expect(formatChatStamp(new Date(2026, 11, 4, 23, 59), now)).not.toBe("23:59");
  });

  it("returns an empty string for a missing or unreadable value", () => {
    expect(formatChatStamp(null, now)).toBe("");
    expect(formatChatStamp("nope", now)).toBe("");
  });
});
