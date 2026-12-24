// Guards the brand rule: a followed pet's milestone card with no photo must show PawMark, never the
// raw 🐾 emoji as a logo/avatar stand-in (CLAUDE.md / pawpi-brand-kit/BRAND-GUIDELINES.md, rule 1).
import React from "react";
import { render } from "@testing-library/react-native";

jest.mock("expo-router", () => ({ useRouter: () => ({ push: jest.fn() }) }));
jest.mock("@/hooks/useGuardedRouter", () => ({ useGuardedRouter: () => ({ push: jest.fn() }) }));
jest.mock("@/hooks/useFeedPosts", () => ({ useTogglePaw: () => ({ mutate: jest.fn() }) }));
jest.mock("react-i18next", () => require("@/i18n/testMock").makeReactI18nextMock("en"));
jest.mock("@/components/ui", () => {
  const React = require("react");
  const { Text } = require("react-native");
  return { PawMark: ({ size, color }) => <Text testID="paw-mark">{`PawMark:${size}:${color}`}</Text> };
});

let mockMilestones = [];
jest.mock("@/hooks/useFollowedMilestones", () => ({
  useFollowedMilestones: () => ({ data: { milestones: mockMilestones } }),
}));

import { FollowedMilestones } from "./MilestoneEventCard";

describe("MilestoneEventCard fallback avatar", () => {
  beforeEach(() => {
    mockMilestones = [
      {
        pet_id: 1,
        pet_name: "Bella",
        pet_handle: "bella",
        pet_avatar: null,
        type: "gotcha",
        years: 2,
        today_post_id: null,
      },
    ];
  });

  it("renders the PawMark brand component, never the 🐾 emoji, when the pet has no avatar", () => {
    const { getByTestId, queryByText } = render(<FollowedMilestones viewerPetId={1} />);
    expect(getByTestId("paw-mark")).toBeTruthy();
    expect(queryByText("🐾")).toBeNull();
  });
});
