import { playQuestion, sayLine, splitForSpeech } from "./playAudio";

const mockFetchAudio = jest.fn(async () => null);
jest.mock("@/utils/smartEntry/api", () => ({ fetchQuestionAudio: (...a) => mockFetchAudio(...a) }));
const mockSetAudioMode = jest.fn(async () => {});
jest.mock("expo-av", () => ({
  Audio: {
    setAudioModeAsync: (...a) => mockSetAudioMode(...a),
    Sound: {
      createAsync: async () => ({
        sound: {
          setOnPlaybackStatusUpdate: (cb) => cb({ didJustFinish: true }),
          stopAsync: async () => {},
          unloadAsync: async () => {},
        },
      }),
    },
  },
}));
jest.mock("expo-file-system", () => ({
  Paths: { cache: "/cache" },
  File: class {
    constructor() {
      this.uri = "file:///cache/q.mp3";
    }
    write() {}
    delete() {}
  },
}));

test("splitForSpeech: a short opening sentence is said first; one sentence stays whole", () => {
  expect(splitForSpeech("Dale, anotamos eso. ¿Qué día se la dieron?")).toEqual(["Dale, anotamos eso.", "¿Qué día se la dieron?"]);
  expect(splitForSpeech("¿Qué querés anotar de Mango?")).toEqual(["¿Qué querés anotar de Mango?"]);
  expect(splitForSpeech("")).toEqual([]);
});

test("splitForSpeech: a long opening goes in pieces, each within one speak request", () => {
  const opening =
    "Hola Pedro, soy el agente de voz de PawPi y estoy acá para ayudar a Mango. " +
    "Veo que todavía no hay nada cargado en la aplicación. " +
    "Te recomiendo empezar por las vacunas que ya le dieron, y si querés después te armo un recordatorio. " +
    "¿Me contás cuáles se dio?";
  const pieces = splitForSpeech(opening);
  expect(pieces.length).toBeGreaterThan(1);
  for (const piece of pieces) expect(piece.length).toBeLessThanOrEqual(240);
  // Nothing is dropped and the order is kept.
  expect(pieces.join(" ").replace(/\s+/g, " ")).toBe(opening.replace(/\s+/g, " ").trim());
  // The greeting is said on its own, so the sound starts early.
  expect(pieces[0]).toBe("Hola Pedro, soy el agente de voz de PawPi y estoy acá para ayudar a Mango.");
});

test("splitForSpeech: one sentence longer than a request is cut to fit", () => {
  const pieces = splitForSpeech(`${"a".repeat(500)}.`);
  expect(pieces.length).toBe(3);
  for (const piece of pieces) expect(piece.length).toBeLessThanOrEqual(240);
});

test("sayLine asks for every piece at once, so the next is ready when the one before ends", async () => {
  await sayLine({ text: "Dale, anotamos eso. ¿Qué día se la dieron?", locale: "es", petId: 7, speak: true, current: { current: null } });
  expect(mockFetchAudio.mock.calls.map(([a]) => a.text)).toEqual(["Dale, anotamos eso.", "¿Qué día se la dieron?"]);
});

test("sayLine says nothing when the server can't speak", async () => {
  mockFetchAudio.mockClear();
  await sayLine({ text: "Hola.", locale: "es", speak: false, current: { current: null } });
  expect(mockFetchAudio).not.toHaveBeenCalled();
});

// Build 50: in a live conversation PawPi's voice must not switch the iOS session to Playback (the next answer went unheard).
test("playQuestion keeps the session able to record only when asked (keepMic)", async () => {
  await playQuestion(new Uint8Array([1]), { current: null });
  expect(mockSetAudioMode).toHaveBeenLastCalledWith({ allowsRecordingIOS: false, playsInSilentModeIOS: true });
  await playQuestion(new Uint8Array([1]), { current: null }, { keepMic: true });
  expect(mockSetAudioMode).toHaveBeenLastCalledWith({ allowsRecordingIOS: true, playsInSilentModeIOS: true });
});
