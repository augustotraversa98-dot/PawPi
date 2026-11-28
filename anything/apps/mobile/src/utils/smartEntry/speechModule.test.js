// The speech module lookup: installed builds do not contain it, and no way of it being absent may throw.

const load = (expoFactory) => {
  let loadSpeechModule;
  jest.isolateModules(() => {
    if (expoFactory) jest.doMock("expo", expoFactory);
    ({ loadSpeechModule } = require("./speechModule"));
  });
  return () => {
    let result;
    jest.isolateModules(() => {
      if (expoFactory) jest.doMock("expo", expoFactory);
      result = require("./speechModule").loadSpeechModule();
    });
    return result;
  };
};
const native = (module) => () => ({ requireOptionalNativeModule: (name) => (name === "ExpoSpeechRecognition" ? module : null) });
const speech = (over = {}) => ({ start: jest.fn(), isRecognitionAvailable: () => true, ...over });

afterEach(() => jest.dontMock("expo"));

it("answers null in a build without the module (the real lookup)", () => {
  jest.isolateModules(() => {
    expect(require("./speechModule").loadSpeechModule()).toBeNull();
  });
});

it.each([
  ["the module is absent", native(null)],
  ["the lookup throws", () => ({ requireOptionalNativeModule: () => { throw new Error("no native module"); } })],
  ["there is no lookup at all", () => ({})],
  ["the object cannot record", native({})],
  ["the recognizer says it is unavailable", native(speech({ isRecognitionAvailable: () => false }))],
  ["asking availability throws", native(speech({ isRecognitionAvailable: () => { throw new Error("x"); } }))],
])("null when %s", (_label, factory) => {
  expect(load(factory)()).toBeNull();
});

it("returns the module when it can record", () => {
  const module = speech();
  expect(load(native(module))()).toBe(module);
});
