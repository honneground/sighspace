import assert from "node:assert/strict";
import { test } from "node:test";
import { createVadRecorder } from "../public/sighspace/vad.js";

test("resumes Web Audio before permission resolves and releases a canceled capture", async (t) => {
  let grantPermission;
  const capture = new Promise((resolve) => { grantPermission = resolve; });
  const events = [];
  class AudioContext {
    state = "suspended";

    async resume() {
      events.push("resume");
    }

    async close() {
      events.push("close");
    }
  }
  Object.defineProperty(globalThis, "window", { value: { AudioContext }, configurable: true });
  t.after(() => Reflect.deleteProperty(globalThis, "window"));
  t.mock.getter(globalThis, "navigator", () => ({
    mediaDevices: {
      getUserMedia() {
        events.push("request permission");
        return capture;
      },
    },
  }));

  const recorder = createVadRecorder();
  const starting = recorder.start();
  await Promise.resolve();
  assert.deepEqual(events, ["resume", "request permission"]);

  recorder.stop();
  grantPermission({ getTracks: () => [{ stop: () => events.push("stop track") }] });
  await starting;
  assert.deepEqual(events, ["resume", "request permission", "close", "stop track"]);
  assert.equal(recorder.isRunning(), false);
});

test("falls back to adaptive VAD on the already open microphone if Silero is unavailable", async (t) => {
  const capture = { getTracks: () => [{ stop: t.mock.fn() }] };
  const audioNode = () => ({ connect() {}, disconnect() {} });
  const processor = audioNode();
  const createProcessor = t.mock.fn(() => processor);
  const addModule = t.mock.fn(async () => { throw new Error("Worklet not found"); });
  class AudioContext {
    state = "running";
    sampleRate = 48000;
    audioWorklet = { addModule };
    createMediaStreamSource = t.mock.fn((stream) => {
      assert.equal(stream, capture);
      return audioNode();
    });
    createAnalyser = () => ({ ...audioNode(), frequencyBinCount: 512 });
    createScriptProcessor = createProcessor;
    createGain = () => ({ ...audioNode(), gain: { value: 1 } });
    async close() {}
  }
  Object.defineProperties(globalThis, {
    window: { value: { AudioContext }, configurable: true },
    AudioWorkletNode: { value: function AudioWorkletNode() {}, configurable: true },
  });
  t.after(() => {
    Reflect.deleteProperty(globalThis, "window");
    Reflect.deleteProperty(globalThis, "AudioWorkletNode");
  });
  const getUserMedia = t.mock.fn(async () => capture);
  t.mock.getter(globalThis, "navigator", () => ({ mediaDevices: { getUserMedia } }));
  const warning = t.mock.method(console, "warn", () => {});

  const recorder = createVadRecorder({ useSilero: true });
  await recorder.start();
  assert.equal(recorder.isRunning(), true);
  assert.equal(addModule.mock.callCount(), 1);
  assert.equal(createProcessor.mock.callCount(), 1);
  assert.equal(getUserMedia.mock.callCount(), 1);
  assert.equal(warning.mock.callCount(), 1);

  recorder.stop();
  assert.equal(recorder.isRunning(), false);
  assert.equal(processor.onaudioprocess, null);
});

test("stopping during Silero startup releases capture and skips loading the model", async (t) => {
  const stopTrack = t.mock.fn();
  const closeContext = t.mock.fn(async () => {});
  let workletStarted;
  let resolveWorklet;
  const loading = new Promise((resolve) => { resolveWorklet = resolve; });
  const started = new Promise((resolve) => { workletStarted = resolve; });
  class AudioContext {
    state = "running";
    close = closeContext;
    audioWorklet = {
      addModule() {
        workletStarted();
        return loading;
      },
    };
  }
  Object.defineProperties(globalThis, {
    window: { value: { AudioContext }, configurable: true },
    AudioWorkletNode: { value: function AudioWorkletNode() {}, configurable: true },
  });
  t.after(() => {
    Reflect.deleteProperty(globalThis, "window");
    Reflect.deleteProperty(globalThis, "AudioWorkletNode");
  });
  t.mock.getter(globalThis, "navigator", () => ({
    mediaDevices: {
      getUserMedia: async () => ({ getTracks: () => [{ stop: stopTrack }] }),
    },
  }));
  const fetchModel = t.mock.method(globalThis, "fetch", async () => {
    throw new Error("Canceled startup must not fetch a model");
  });

  const recorder = createVadRecorder({ useSilero: true });
  const starting = recorder.start();
  await started;
  recorder.stop();
  assert.equal(stopTrack.mock.callCount(), 1);
  assert.equal(closeContext.mock.callCount(), 1);

  resolveWorklet();
  await starting;
  assert.equal(recorder.isRunning(), false);
  assert.equal(fetchModel.mock.callCount(), 0);
});
