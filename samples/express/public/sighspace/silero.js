// The v5 model consumes 32 ms of 16 kHz mono PCM plus 4 ms of prior context.
export const SILERO_FRAME_SAMPLES = 512;
export const SILERO_ASSETS = new URL("./silero-assets/", import.meta.url);
const CONTEXT_SAMPLES = 64;

/** @param {AbortSignal} signal */
export async function loadSilero(signal) {
  const response = await fetch(new URL("silero_vad_v5.onnx", SILERO_ASSETS), { signal });
  if (!response.ok) throw new Error(`Silero model returned HTTP ${response.status}.`);
  const model = await response.arrayBuffer();
  const runtimeUrl = new URL("ort.wasm.min.mjs", SILERO_ASSETS).href;
  const ort = /** @type {typeof import("onnxruntime-web")} */ (await import(runtimeUrl));
  signal.throwIfAborted();
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.wasmPaths = SILERO_ASSETS.href;
  const session = await ort.InferenceSession.create(model, { executionProviders: ["wasm"] });
  const sampleRate = new ort.Tensor("int64", [16000n], [1]);
  const frameWithContext = new Float32Array(CONTEXT_SAMPLES + SILERO_FRAME_SAMPLES);
  const input = new ort.Tensor("float32", frameWithContext, [1, frameWithContext.length]);
  const initialState = new ort.Tensor("float32", new Float32Array(2 * 128), [2, 1, 128]);
  /** @type {import("onnxruntime-web").Tensor} */
  let state = initialState;

  function reset() {
    if (state !== initialState) state.dispose();
    state = initialState;
    frameWithContext.fill(0);
  }

  return {
    reset,
    /** @param {Float32Array} frame */
    async probability(frame) {
      frameWithContext.set(frame, CONTEXT_SAMPLES);
      const { stateN, output } = await session.run({ input, state, sr: sampleRate });
      if (state !== initialState) state.dispose();
      state = stateN;
      frameWithContext.set(frame.subarray(-CONTEXT_SAMPLES));
      try {
        const probability = Number(output.data[0]);
        if (!Number.isFinite(probability)) throw new Error("Silero returned an invalid probability.");
        return probability;
      } finally {
        output.dispose();
      }
    },
    async close() {
      reset();
      initialState.dispose();
      input.dispose();
      sampleRate.dispose();
      await session.release();
    },
  };
}
