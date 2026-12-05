// QA night 2026-12-05 (Android, app in Spanish) N-49: the manual walk log's pace and energy chips printed the
// stored English values ("Relaxed / Normal / Active", "Low / Normal / High"). They now use the existing
// walkFeedback labels; the stored values are unchanged.
import React from "react";
import { render, fireEvent } from "@testing-library/react-native";

jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));
jest.mock("react-i18next", () => require("@/i18n/testMock").makeReactI18nextMock("es"));
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock("@/components/KeyboardAwareScrollView", () => {
  const { View } = require("react-native");
  return { __esModule: true, default: ({ children }) => <View>{children}</View> };
});
jest.mock("@/hooks/useHealthTracking", () => ({ useLogWalk: () => ({ mutateAsync: jest.fn(), isPending: false }) }));
jest.mock("@/hooks/usePetProfile", () => ({ useCurrentPet: () => ({ data: { id: 7, name: "Mango" } }) }));
jest.mock("./WalkTrackingSettings", () => () => null);
jest.mock("./StartWalkModal", () => () => null);
jest.mock("./PostWalkFeedbackModal", () => () => null);

import WalkActivityModal from "./WalkActivityModal";

const es = require("@/i18n/locales/es.json");

test("manual walk log: pace and energy chips are Spanish, never the stored English value", () => {
  const screen = render(<WalkActivityModal visible onClose={jest.fn()} />);
  fireEvent.press(screen.getByText(es.trackers.walk.logManually));
  for (const label of ["Relajado", "Activo", "Baja", "Alta"]) expect(screen.getByText(label)).toBeTruthy();
  for (const raw of ["relaxed", "active", "low", "high"]) expect(screen.queryByText(raw)).toBeNull();
});
