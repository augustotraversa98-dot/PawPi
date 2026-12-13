import { playQuestion, sayLine, splitFirstSentence } from "./playAudio";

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

// Build 50: in a live conversation PawPi's voice must not switch the iOS session to Playback (the next answer went unheard).
test("playQuestion keeps the session able to record only when asked (keepMic)", async () => {
  await playQuestion(new Uint8Array([1]), { current: null });
  expect(mockSetAudioMode).toHaveBeenLastCalledWith({ allowsRecordingIOS: false, playsInSilentModeIOS: true });
  await playQuestion(new Uint8Array([1]), { current: null }, { keepMic: true });
  expect(mockSetAudioMode).toHaveBeenLastCalledWith({ allowsRecordingIOS: true, playsInSilentModeIOS: true });
});
