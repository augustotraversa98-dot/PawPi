import { parseReward, rewardLine } from "./rewardText";
import en from "../i18n/locales/en.json";
import es from "../i18n/locales/es.json";

const tFor = (dict) => (key) => key.split(".").reduce((o, k) => (o == null ? o : o[k]), dict) ?? key;

describe("lost-pet reward line", () => {
  it("is empty without a reward", () => {
    expect(parseReward(null)).toBeNull();
    expect(parseReward("   ")).toBeNull();
    expect(rewardLine("", tFor(en))).toBeNull();
  });

  // A lost-pet alert read "Reward: Recompensa".
  it("shows 'Reward offered' when the text only says there is a reward", () => {
    for (const value of ["Recompensa", "recompensa!", "Reward", "Sí", "Hay recompensa", "Recompensa:"]) {
      expect(rewardLine(value, tFor(en))).toBe("Reward offered");
      expect(rewardLine(value, tFor(es))).toBe("Se ofrece recompensa");
    }
  });

  it("drops a typed label so it is not printed twice", () => {
    expect(rewardLine("Recompensa: $100", tFor(en))).toBe("Reward: $100");
    expect(rewardLine("Reward - $50.000", tFor(es))).toBe("Recompensa: $50.000");
    expect(rewardLine("$100", tFor(en), "emergencyCard.reward")).toBe("Reward: $100");
  });

  it("keeps any other text as typed", () => {
    expect(rewardLine("Una cena para dos", tFor(en))).toBe("Reward: Una cena para dos");
    expect(rewardLine("Recompensa grande", tFor(en))).toBe("Reward: Recompensa grande");
  });
});
