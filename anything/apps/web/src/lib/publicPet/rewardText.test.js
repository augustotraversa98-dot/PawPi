import { describe, expect, it } from "vitest";
import { PET_PAGE_COPY } from "./copy";
import { rewardLine } from "./rewardText";

describe("public tag page reward line", () => {
  const en = PET_PAGE_COPY.en.tag ?? PET_PAGE_COPY.en;
  const es = PET_PAGE_COPY.es.tag ?? PET_PAGE_COPY.es;

  // The lost banner read "Reward: Recompensa".
  it("says 'Reward offered' when the text is only the word", () => {
    expect(rewardLine("Recompensa", en)).toBe("Reward offered");
    expect(rewardLine("reward!", es)).toBe("Se ofrece recompensa");
  });

  it("keeps an amount, without a doubled label", () => {
    expect(rewardLine("Recompensa: $100", en)).toBe("Reward: $100");
    expect(rewardLine("$& 100", es)).toBe("Recompensa: $& 100");
    expect(rewardLine("", en)).toBeNull();
  });
});
