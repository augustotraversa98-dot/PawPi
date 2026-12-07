// QA night 2026-12-05 (Android, app in Spanish) N-46: the pee and poo forms's volume/colour chips and the vomit form's
// appearance / relation to food / appetite / energy chips printed their stored English values
// ("small", "red/pink", "refused food", "very low"). They now show words in the app's language; the stored
// values (used by the warning rules and saved logs) are unchanged.
jest.mock("react-i18next", () => require("@/i18n/testMock").makeReactI18nextMock("es"));
jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock("expo-image-picker", () => ({}));
jest.mock("@/hooks/usePetProfile", () => ({ useCurrentPet: () => ({ data: { id: 1, name: "Mango" } }) }));
jest.mock("@tanstack/react-query", () => ({ useQueryClient: () => ({ invalidateQueries: jest.fn() }) }));
jest.mock("@/hooks/useHealthReinforcement", () => ({ invalidateHealthGraph: jest.fn() }));
jest.mock("@/utils/useUpload", () => {
  const hook = () => [jest.fn(), { loading: false }];
  return { __esModule: true, default: hook, useUpload: hook };
});
jest.mock("@/hooks/useHealthTracking", () => ({ useLogPoo: () => ({ mutate: jest.fn(), mutateAsync: jest.fn(), isPending: false }) }));
jest.mock("@/components/ui/PrivateImage", () => () => null);

import React from "react";
import { render, fireEvent } from "@testing-library/react-native";
import PeeTrackerModal from "./Pee/PeeTrackerModal";
import VomitTrackerModal from "./Vomit/VomitTrackerModal";
import PooTrackerModal from "./Poo/PooTrackerModal";
import { trackerOptionKey, trackerOptionLabel } from "@/utils/trackerOptionLabel";

const { useTranslation } = require("react-i18next");

const expectAbsent = (screen, raws) => {
  for (const raw of raws) expect(screen.queryByText(raw)).toBeNull();
};

test("pee details: volume and colour chips are Spanish", () => {
  const screen = render(<PeeTrackerModal visible onClose={jest.fn()} />);
  fireEvent.press(screen.getByText("Algo cambió"));
  for (const label of ["Poco", "Mucho", "Claro", "Amarillo", "Oscuro", "Rojo / rosado", "Otro"]) {
    expect(screen.getByText(label)).toBeTruthy();
  }
  expectAbsent(screen, ["small", "large", "pale", "yellow", "dark", "red/pink", "other"]);
});

test("vomit details: appearance, relation to food, appetite and energy chips are Spanish", () => {
  const screen = render(<VomitTrackerModal visible onClose={jest.fn()} />);
  fireEvent.press(screen.getByText("Algo cambió / agregar detalles"));
  for (const label of [
    "Comida", "Espuma", "Bilis / amarillo", "Líquido transparente", "Sangre",
    "Antes de comer", "Después de comer", "No sé",
    "Comió menos", "No quiso comer",
    "Baja", "Muy baja",
  ]) {
    expect(screen.getByText(label)).toBeTruthy();
  }
  expectAbsent(screen, ["food", "foam", "bile/yellow", "clear liquid", "blood", "before meal", "after meal", "unknown", "reduced", "refused food", "low", "very low"]);
});

test("helper: stored value → key, unknown values fall back to themselves", () => {
  const { t } = useTranslation();
  expect(trackerOptionKey("red/pink")).toBe("redPink");
  expect(trackerOptionKey("refused food")).toBe("refusedFood");
  expect(trackerOptionKey("very low")).toBe("veryLow");
  expect(trackerOptionLabel(t, "pee.colorOptions", "red/pink")).toBe("Rojo / rosado");
  expect(trackerOptionLabel(t, "pee.colorOptions", "purple")).toBe("purple");
  expect(trackerOptionLabel(t, "pee.colorOptions", null)).toBe("");
});

// N-47: "Registrar vómito / evento digestivo" ran under the close button on a 360dp phone.
test("vomit header: the long title can shrink and wrap so the close button stays on screen", () => {
  const screen = render(<VomitTrackerModal visible onClose={jest.fn()} />);
  const title = screen.getByTestId("vomit-title");
  const style = Object.assign({}, ...[title.props.style].flat());
  expect(style.flexShrink).toBe(1);
  expect(title.props.numberOfLines).toBe(2);
  expect(screen.getByLabelText("Cerrar")).toBeTruthy();
});

test("poo details: consistency, colour and effort chips are Spanish", () => {
  const screen = render(<PooTrackerModal visible onClose={jest.fn()} />);
  fireEvent.press(screen.getByText("Algo cambió"));
  for (const label of ["Dura", "Blanda", "Líquida", "Marrón", "Amarilla", "Verde", "Negra", "Roja", "Ninguno", "Leve"]) {
    expect(screen.getByText(label)).toBeTruthy();
  }
  expectAbsent(screen, ["hard", "soft", "liquid", "brown", "yellow", "green", "black", "red", "none", "mild", "strong"]);
});

// N-51 (font scale 1.3): a relation/appetite chip label that wraps ("No quiso comer") stays centred.
test("vomit details: wrapped chip labels are centred", () => {
  const screen = render(<VomitTrackerModal visible onClose={jest.fn()} />);
  fireEvent.press(screen.getByText("Algo cambió / agregar detalles"));
  for (const label of ["Antes de comer", "Después de comer", "Comió menos", "No quiso comer"]) {
    const style = Object.assign({}, ...[screen.getByText(label).props.style].flat());
    expect(style.textAlign).toBe("center");
  }
});
