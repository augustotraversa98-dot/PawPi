// R4-1-03: a family member who deleted their account keeps their moments on the shared dog under an anonymous
// profile whose name the server stamps in ENGLISH ("Former member", migration 0142). The feed card and the day card
// printed it raw, so a Spanish reader saw "de Former member" / "Publicado por Former member". Rendered against the
// real Spanish catalog: the name must read "Ex integrante", and a blank name must not leave an empty "de " line.
import React from "react";
import { render } from "@testing-library/react-native";

jest.mock("react-i18next", () => require("@/i18n/testMock").makeReactI18nextMock("es"));
jest.mock("expo-image", () => ({ Image: () => null }));
jest.mock("@/hooks/useFeedPosts", () => ({
  useTogglePaw: () => ({ mutateAsync: jest.fn(() => Promise.resolve()), isPending: false }),
}));
jest.mock("@/hooks/useAccessibilityPrefs", () => ({
  useReduceTransparency: () => false,
  useReducedMotion: () => true,
}));
jest.mock("expo-av", () => {
  const { View } = require("react-native");
  return { __esModule: true, ResizeMode: { COVER: "cover", CONTAIN: "contain" }, Video: (p) => <View testID={p.testID} /> };
});

import { PostCard } from "./PostCard";
import { DayCard } from "./DayCard";

const post = { id: 1, pet_name: "Luna", pet_handle: "luna", caption: "hola", paw_count: 0, bark_count: 0 };

describe("PostCard owner line (Spanish)", () => {
  it("shows the server's 'Former member' in Spanish", () => {
    const { getByText, queryByText } = render(<PostCard post={{ ...post, username: "Former member" }} liked={false} />);
    expect(getByText("de Ex integrante")).toBeTruthy();
    expect(queryByText(/Former member/)).toBeNull();
  });

  it("a blank name shows no owner line, never a dangling 'de '", () => {
    const { queryByText } = render(<PostCard post={{ ...post, username: "   " }} liked={false} />);
    expect(queryByText(/^de\s*$/)).toBeNull();
    expect(queryByText(/^de /)).toBeNull();
  });

  it("a real name is shown as is", () => {
    const { getByText } = render(<PostCard post={{ ...post, username: "Agos" }} liked={false} />);
    expect(getByText("de Agos")).toBeTruthy();
  });
});

describe("DayCard author (Spanish)", () => {
  const card = (username) => ({
    pet: { id: 1, name: "Luna", avatar_url: null },
    author_count: 1,
    paw_count: 0,
    bark_count: 0,
    latest_contribution_at: "2026-08-13T18:00:00Z",
    slides: [
      {
        post_id: 10,
        image_url: "a.png",
        caption: "paseo",
        created_at: "2026-08-13T09:00:00Z",
        author: { id: 1, username },
        _post: { id: 10, pet_handle: "luna", paw_count: 0, bark_count: 0, created_at: "2026-08-13T09:00:00Z" },
      },
    ],
  });

  it("'Former member' reads in Spanish", () => {
    const { getByTestId } = render(<DayCard dayCard={card("Former member")} />);
    expect(getByTestId("day-card-author")).toHaveTextContent("Publicado por Ex integrante");
  });

  it("a missing or blank name falls back to the neutral word", () => {
    const { getByTestId, rerender } = render(<DayCard dayCard={card(null)} />);
    const someone = getByTestId("day-card-author").props.children;
    rerender(<DayCard dayCard={card("  ")} />);
    expect(getByTestId("day-card-author").props.children).toBe(someone);
  });
});
