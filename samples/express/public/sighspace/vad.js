// Voice activity detection with browser echo cancellation, pre-roll, and WAV capture.
// The default detector tracks a dynamic voice-band noise floor. The Silero
// pilot supplies speech probabilities to the same utterance recorder.

import { loadSilero, SILERO_ASSETS, SILERO_FRAME_SAMPLES } from "./silero.js";

const TARGET_SAMPLE_RATE = 16_000;
const PRE_ROLL_MS = 350;
const CALIBRATION_MS = 350;
const ONSET_HOLD_MS = 140;
const MAX_PENDING_SILERO_FRAMES = 8;

/**
 * Downsamples mono Float32 PCM from `sourceRate` to `TARGET_SAMPLE_RATE` and
 * encodes it as a 16-bit PCM RIFF/WAVE Blob.
 * @param {Float32Array[]} chunks
 * @param {number} sourceRate
 * @returns {Blob}
 */
function encodeWav16k(chunks, sourceRate) {
  let totalLength = 0;
  for (const c of chunks) totalLength += c.length;
  const merged = new Float32Array(totalLength);
  let offset = 0;
  for (const c of chunks) {
    merged.set(c, offset);
    offset += c.length;
  }

  const ratio = sourceRate / TARGET_SAMPLE_RATE;
  const outLength = Math.max(1, Math.floor(merged.length / ratio));
  const buffer = new ArrayBuffer(44 + outLength * 2);
  const view = new DataView(buffer);

  const writeAscii = (pos, str) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(pos + i, str.charCodeAt(i));
    }
  };

  writeAscii(0, "RIFF");
  view.setUint32(4, 36 + outLength * 2, true);
  writeAscii(8, "WAVE");
  writeAscii(12, "fmt ");
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, TARGET_SAMPLE_RATE, true);
  view.setUint32(28, TARGET_SAMPLE_RATE * 2, true);
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  writeAscii(36, "data");
  view.setUint32(40, outLength * 2, true);

  let writePos = 44;
  for (let i = 0; i < outLength; i++) {
    const srcIdx = i * ratio;
    const i0 = Math.floor(srcIdx);
    const i1 = Math.min(merged.length - 1, i0 + 1);
    const frac = srcIdx - i0;
    const sample = merged[i0] * (1 - frac) + merged[i1] * frac;
    const clamped = Math.max(-1, Math.min(1, sample));
    view.setInt16(
      writePos,
      clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff,
      true,
    );
    writePos += 2;
  }

  return new Blob([buffer], { type: "audio/wav" });
}

/**
 * @param {{
 *   onSpeechStart?: () => void,
 *   onSpeechEnd?: (wavBlob: Blob) => void,
 *   onStateChange?: (state: { running: boolean, speaking: boolean }) => void,
 *   onError?: (err: Error) => void,
 *   canStartSpeech?: () => boolean,
 *   useSilero?: boolean,
 *   silenceEndMs?: number,
 *   minSpeechMs?: number,
 *   maxSpeechMs?: number,
 * }} options
 */
export function createVadRecorder({
  onSpeechStart,
  onSpeechEnd,
  onStateChange,
  onError,
  canStartSpeech = () => true,
  useSilero = false,
  silenceEndMs = 1350,
  minSpeechMs = 350,
  maxSpeechMs = 25_000,
} = {}) {
  let running = false;
  let speaking = false;
  /** @type {AbortController | null} */
  let pendingStart = null;
  /** @type {MediaStream | null} */
  let stream = null;
  /** @type {AudioContext | null} */
  let ctx = null;
  /** @type {MediaStreamAudioSourceNode | null} */
  let source = null;
  /** @type {AnalyserNode | null} */
  let analyser = null;
  /** @type {ScriptProcessorNode | null} */
  let processor = null;
  /** @type {GainNode | null} */
  let silentSink = null;
  /** @type {(() => void) | null} */
  let disposeSilero = null;

  let noiseFloor = 0.035;
  let startedAt = 0;
  let onsetSince = 0;
  let speechStartedAt = 0;
  let lastVoiceAt = 0;
  /** @type {Float32Array[]} */
  let preRoll = [];
  let preRollSamples = 0;
  /** @type {Float32Array[]} */
  let utteranceChunks = [];

  function notifyState() {
    onStateChange?.({ running, speaking });
  }

  function resetUtterance() {
    speaking = false;
    onsetSince = 0;
    speechStartedAt = 0;
    lastVoiceAt = 0;
    utteranceChunks = [];
  }

  function cleanupAudio() {
    disposeSilero?.();
    disposeSilero = null;
    if (processor) {
      processor.onaudioprocess = null;
      try {
        processor.disconnect();
      } catch {
        /* ignore */
      }
      processor = null;
    }
    try {
      analyser?.disconnect();
    } catch {
      /* ignore */
    }
    analyser = null;
    try {
      source?.disconnect();
    } catch {
      /* ignore */
    }
    source = null;
    try {
      silentSink?.disconnect();
    } catch {
      /* ignore */
    }
    silentSink = null;

    if (stream) {
      for (const track of stream.getTracks()) track.stop();
      stream = null;
    }
    if (ctx) {
      ctx.close().catch(() => {});
      ctx = null;
    }
    preRoll = [];
    preRollSamples = 0;
    resetUtterance();
  }

  async function start() {
    if (running || pendingStart) return;
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error("Microphone capture is not supported in this browser.");
    }

    const opening = new AbortController();
    pendingStart = opening;
    try {
      await openMicrophone(opening.signal);
      if (opening.signal.aborted) return;
      if (useSilero) {
        try {
          await connectSilero(ctx, stream, opening.signal);
          return;
        } catch (err) {
          if (opening.signal.aborted) return;
          console.warn("Silero VAD could not start. Using adaptive VAD.", err);
        }
      }
      connectAdaptiveDetector();
    } catch (err) {
      if (opening.signal.aborted) return;
      opening.abort();
      running = false;
      cleanupAudio();
      const error = err instanceof Error ? err : new Error(String(err));
      onError?.(error);
      throw error;
    } finally {
      if (pendingStart === opening) pendingStart = null;
    }
  }

  async function openMicrophone(signal) {
    const AudioCtx =
      window.AudioContext || /** @type {any} */ (window).webkitAudioContext;
    ctx = new AudioCtx();
    // Start resuming Web Audio while the mic click still grants activation.
    const audioReady = ctx.state === "suspended" ? ctx.resume() : Promise.resolve();
    const streamReady = Promise.resolve().then(async () => {
      if (signal.aborted) return;
      const capture = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          channelCount: 1,
        },
      });
      if (signal.aborted) {
        for (const track of capture.getTracks()) track.stop();
      } else {
        stream = capture;
      }
    });
    await Promise.all([audioReady, streamReady]);
  }

  function acceptAudio(allowedAtCapture = true) {
    if (!running) return false;
    if (allowedAtCapture && canStartSpeech()) return true;
    preRoll.length = 0;
    preRollSamples = 0;
    onsetSince = 0;
    if (speaking) {
      resetUtterance();
      notifyState();
    }
    return false;
  }

  /**
   * @param {Float32Array} chunk
   * @param {number} sampleRate
   * @param {number} now
   * @param {boolean} voiceOnset
   * @param {boolean} voiceContinues
   */
  function processChunk(chunk, sampleRate, now, voiceOnset, voiceContinues) {
    if (!speaking) {
      preRoll.push(chunk);
      preRollSamples += chunk.length;
      const maxPreRollSamples = Math.floor(sampleRate * PRE_ROLL_MS / 1000);
      while (preRollSamples > maxPreRollSamples && preRoll.length > 1) {
        preRollSamples -= preRoll.shift().length;
      }

      if (!voiceOnset) {
        onsetSince = 0;
        return;
      }
      if (onsetSince === 0) onsetSince = now;
      if (now - onsetSince >= ONSET_HOLD_MS) {
        speaking = true;
        speechStartedAt = onsetSince;
        lastVoiceAt = now;
        utteranceChunks = preRoll;
        preRoll = [];
        preRollSamples = 0;
        notifyState();
        onSpeechStart?.();
      }
      return;
    }

    utteranceChunks.push(chunk);
    if (voiceContinues) lastVoiceAt = now;
    if (now - lastVoiceAt >= silenceEndMs || now - speechStartedAt >= maxSpeechMs) {
      const activeDuration = lastVoiceAt - speechStartedAt;
      const chunksToEmit = utteranceChunks;
      resetUtterance();
      notifyState();
      if (activeDuration >= minSpeechMs) {
        onSpeechEnd?.(encodeWav16k(chunksToEmit, sampleRate));
      }
    }
  }

  /**
   * @param {AudioContext} audioContext
   * @param {MediaStream} microphone
   * @param {AbortSignal} signal
   */
  async function connectSilero(audioContext, microphone, signal) {
    if (!audioContext.audioWorklet || typeof AudioWorkletNode !== "function") {
      throw new Error("AudioWorklet is unavailable.");
    }
    await audioContext.audioWorklet.addModule(new URL("vad.worklet.bundle.min.js", SILERO_ASSETS).href);
    signal.throwIfAborted();
    const model = await loadSilero(signal);
    let node;
    let input;
    try {
      signal.throwIfAborted();
      node = new AudioWorkletNode(audioContext, "vad-helper-worklet", {
        numberOfOutputs: 0,
        channelCount: 1,
        channelCountMode: "explicit",
        processorOptions: { frameSamples: SILERO_FRAME_SAMPLES },
      });
      input = audioContext.createMediaStreamSource(microphone);
      input.connect(node);
    } catch (err) {
      node?.port.close();
      await model.close();
      throw err;
    }

    let stopped = false;
    let queuedFrames = 0;
    let queue = Promise.resolve();
    disposeSilero = () => {
      stopped = true;
      input.disconnect();
      node.port.postMessage("SPEECH_STOP");
      node.port.close();
      void queue.then(() => model.close()).catch((err) => {
        console.warn("Could not release Silero VAD.", err);
      });
    };

    /** @param {unknown} error */
    function fallback(error) {
      if (stopped) return;
      console.warn("Silero VAD stopped. Using adaptive VAD.", error);
      disposeSilero?.();
      disposeSilero = null;
      preRoll = [];
      preRollSamples = 0;
      resetUtterance();
      try {
        connectAdaptiveDetector();
      } catch (err) {
        stop();
        onError?.(err instanceof Error ? err : new Error(String(err)));
      }
    }

    node.onprocessorerror = fallback;
    node.port.onmessage = ({ data }) => {
      if (stopped || data.message !== "AUDIO_FRAME") return;
      if (queuedFrames >= MAX_PENDING_SILERO_FRAMES) {
        fallback(new Error("Silero inference is falling behind live audio."));
        return;
      }
      const allowedAtCapture = canStartSpeech();
      const now = performance.now();
      // Recurrent state must be read and updated in capture order.
      queuedFrames += 1;
      queue = queue.then(async () => {
        if (stopped) return;
        if (!acceptAudio(allowedAtCapture)) {
          model.reset();
          return;
        }
        const frame = new Float32Array(data.data);
        const probability = await model.probability(frame);
        if (stopped) return;
        if (!acceptAudio()) {
          model.reset();
          return;
        }
        processChunk(frame, TARGET_SAMPLE_RATE, now, probability >= 0.5, probability >= 0.35);
      }).catch(fallback).finally(() => {
        queuedFrames -= 1;
      });
    };
    running = true;
    notifyState();
  }

  function connectAdaptiveDetector() {
    source = ctx.createMediaStreamSource(stream);
    analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    analyser.smoothingTimeConstant = 0.35;

    processor = ctx.createScriptProcessor(2048, 1, 1);
    silentSink = ctx.createGain();
    silentSink.gain.value = 0;

    source.connect(analyser);
    analyser.connect(processor);
    processor.connect(silentSink);
    silentSink.connect(ctx.destination);

    const freqBins = new Uint8Array(analyser.frequencyBinCount);
    const binHz = ctx.sampleRate / analyser.fftSize;
    const voiceStartBin = Math.max(1, Math.floor(300 / binHz));
    const voiceEndBin = Math.min(
      freqBins.length - 1,
      Math.ceil(3400 / binHz),
    );
    const highNoiseStartBin = Math.min(
      freqBins.length - 1,
      Math.ceil(4000 / binHz),
    );
    noiseFloor = 0.035;
    startedAt = performance.now();
    running = true;
    notifyState();

    processor.onaudioprocess = (event) => {
      if (!analyser || !ctx || !acceptAudio()) return;
      const chunk = new Float32Array(event.inputBuffer.getChannelData(0));

      analyser.getByteFrequencyData(freqBins);

      let voiceSum = 0;
      let voiceCount = 0;
      let noiseSum = 0;
      let noiseCount = 0;
      for (let i = 1; i < freqBins.length; i++) {
        const val = freqBins[i] / 255;
        if (i >= voiceStartBin && i <= voiceEndBin) {
          voiceSum += val;
          voiceCount += 1;
        } else if (i < voiceStartBin || i >= highNoiseStartBin) {
          noiseSum += val;
          noiseCount += 1;
        }
      }

      const voiceEnergy = voiceCount > 0 ? voiceSum / voiceCount : 0;
      const noiseEnergy = noiseCount > 0 ? noiseSum / noiseCount : 0;

      const now = performance.now();
      const calibrating = now - startedAt < CALIBRATION_MS;
      const startThreshold = Math.max(0.055, noiseFloor * 2.25 + 0.025);
      const continueThreshold = Math.max(0.038, noiseFloor * 1.65 + 0.015);
      const voiceDominant = voiceEnergy > noiseEnergy * 0.72;

      if (!speaking && (voiceEnergy < startThreshold || calibrating)) {
        const alpha = calibrating ? 0.22 : 0.04;
        noiseFloor = Math.max(
          0.015,
          Math.min(0.22, noiseFloor * (1 - alpha) + voiceEnergy * alpha),
        );
      }
      processChunk(
        chunk,
        ctx.sampleRate,
        now,
        !calibrating && voiceDominant && voiceEnergy > startThreshold,
        voiceDominant && voiceEnergy > continueThreshold,
      );
    };
  }

  function stop() {
    if (!running && !pendingStart) return;
    pendingStart?.abort();
    pendingStart = null;
    running = false;
    cleanupAudio();
    notifyState();
  }

  return {
    start,
    stop,
    isRunning: () => running,
    isSpeaking: () => speaking,
  };
}
