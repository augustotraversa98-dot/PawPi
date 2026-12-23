// Business storefront stat row (ticket 2.93): Posts · Paws · Barks · Followers, with real
// counts from the profile payload's `stats` (Paws stays 0 until the 2.94 table exists).
// "Following" is deliberately absent for a business. (AUDIT_2026-12 A-41) Followers now comes
// from `stats.followersCount` (same payload) instead of its own follow-query round trip.
import React from "react";
import { render } from "@testing-library/react-native";

jest.mock("react-i18next", () =>
  require("@/i18n/testMock").makeReactI18nextMock(),
);

import BusinessStatRow from "./BusinessStatRow";

test("shows Posts/Paws/Barks/Followers with real counts and no Following", () => {
  const { getByText, queryByText } = render(
    <BusinessStatRow
      stats={{ postsCount: 4, pawsCount: 0, barksCount: 7, followersCount: 12 }}
    />,
  );
  // Labels (translated via the i18n test mock → English strings).
  expect(getByText("Posts")).toBeTruthy();
  expect(getByText("Paws")).toBeTruthy();
  expect(getByText("Barks")).toBeTruthy();
  expect(getByText("Followers")).toBeTruthy();
  // A business doesn't follow — no Following stat.
  expect(queryByText("Following")).toBeNull();

  // Real counts. Paws is 0 pre-2.94 (degrades, never crashes).
  expect(getByText("4")).toBeTruthy(); // posts
  expect(getByText("0")).toBeTruthy(); // paws
  expect(getByText("7")).toBeTruthy(); // barks
  expect(getByText("12")).toBeTruthy(); // followers (from stats)
});

test("degrades to zeros when stats are missing (never crashes)", () => {
  const { getAllByText } = render(<BusinessStatRow stats={undefined} />);
  // All four render 0.
  expect(getAllByText("0").length).toBe(4);
});
