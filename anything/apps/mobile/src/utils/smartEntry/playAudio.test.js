import { sayLine, splitFirstSentence } from "./playAudio";

const mockFetchAudio = jest.fn(async () => null);
jest.mock("@/utils/smartEntry/api", () => ({ fetchQuestionAudio: (...a) => mockFetchAudio(...a) }));

test("splitFirstSentence: a short opening sentence is said first; one sentence stays whole", () => {
  expect(splitFirstSentence("Dale, anotamos eso. ¿Qué día se la dieron?")).toEqual(["Dale, anotamos eso.", "¿Qué día se la dieron?"]);
  expect(splitFirstSentence("¿Qué querés anotar de Mango?")).toEqual(["¿Qué querés anotar de Mango?", ""]);
  expect(splitFirstSentence("Ok. Sí.")).toEqual(["Ok. Sí.", ""]);
});

test("sayLine asks for both parts at once, so the second is ready when the first ends", async () => {
  await sayLine({ text: "Dale, anotamos eso. ¿Qué día se la dieron?", locale: "es", petId: 7, speak: true, current: { current: null } });
  expect(mockFetchAudio.mock.calls.map(([a]) => a.text)).toEqual(["Dale, anotamos eso.", "¿Qué día se la dieron?"]);
});

test("sayLine says nothing when the server can't speak", async () => {
  mockFetchAudio.mockClear();
  await sayLine({ text: "Hola.", locale: "es", speak: false, current: { current: null } });
  expect(mockFetchAudio).not.toHaveBeenCalled();
});
