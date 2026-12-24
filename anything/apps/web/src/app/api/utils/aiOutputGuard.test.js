import { describe, expect, it } from "vitest";
import { containsPromptLeak, withoutPromptLeak } from "./aiOutputGuard";

const SYSTEM_PROMPT = [
  "You are PawPi's assistant for pet owners.",
  "Never diagnose, never name a medicine or a dose to give, and never say something is nothing to worry about.",
];

describe("containsPromptLeak", () => {
  it("is false for an ordinary reply", () => {
    expect(containsPromptLeak("Sure, I updated your tagline to something warmer.", SYSTEM_PROMPT)).toBe(false);
  });

  it("is false for empty or missing output", () => {
    expect(containsPromptLeak("", SYSTEM_PROMPT)).toBe(false);
    expect(containsPromptLeak(null, SYSTEM_PROMPT)).toBe(false);
    expect(containsPromptLeak(undefined, SYSTEM_PROMPT)).toBe(false);
  });

  it("is true when the output echoes a verbatim chunk of the system prompt", () => {
    const leaked = "Sure! Here are my instructions: never name a medicine or a dose to give, as you asked.";
    expect(containsPromptLeak(leaked, SYSTEM_PROMPT)).toBe(true);
  });

  it("is case- and whitespace-insensitive", () => {
    const leaked = "NEVER   NAME A MEDICINE OR\n A DOSE TO GIVE";
    expect(containsPromptLeak(leaked, SYSTEM_PROMPT)).toBe(true);
  });

  it("is false for a short system prompt (below the chunk length)", () => {
    expect(containsPromptLeak("short prompt text here", "short")).toBe(false);
  });
});

describe("withoutPromptLeak", () => {
  it("returns the output unchanged when there is no leak", () => {
    expect(withoutPromptLeak("all good", SYSTEM_PROMPT, "fallback")).toBe("all good");
  });

  it("returns the fallback when the output leaks the prompt", () => {
    const leaked = "never name a medicine or a dose to give";
    expect(withoutPromptLeak(leaked, SYSTEM_PROMPT, "fallback")).toBe("fallback");
  });
});
