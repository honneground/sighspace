// Adaptive Web Audio Voice-Activity Detection (VAD) + pre-roll WAV recorder.
// Uses browser echoCancellation / noiseSuppression, tracks a dynamic voice-band
// (300-3400Hz) ambient noise floor, keeps a 350ms pre-roll ring buffer so
// first syllables aren't clipped, and emits a 16kHz mono PCM WAV Blob once
// speech ends cleanly.

const TARGET_SAMPLE_RATE = 16_000;
const PRE_ROLL_MS = 350;
const CALIBRATION_MS = 350;
const ONSET_HOLD_MS = 140;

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
  silenceEndMs = 1350,
  minSpeechMs = 350,
  maxSpeechMs = 25_000,
} = {}) {
  let running = false;
  let speaking = false;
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
    if (running) return;
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error("Microphone capture is not supported in this browser.");
    }

    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          channelCount: 1,
        },
      });
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      onError?.(error);
      throw error;
    }

    const AudioCtx =
      window.AudioContext || /** @type {any} */ (window).webkitAudioContext;
    ctx = new AudioCtx();
    if (ctx.state === "suspended") {
      await ctx.resume().catch(() => {});
    }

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
    const maxPreRollSamples = Math.floor((ctx.sampleRate * PRE_ROLL_MS) / 1000);

    noiseFloor = 0.035;
    startedAt = performance.now();
    running = true;
    notifyState();

    processor.onaudioprocess = (event) => {
      if (!running || !analyser || !ctx) return;

      const input = event.inputBuffer.getChannelData(0);
      const chunk = new Float32Array(input.length);
      chunk.set(input);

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

      // Update pre-roll ring buffer while idle.
      if (!speaking) {
        preRoll.push(chunk);
        preRollSamples += chunk.length;
        while (preRollSamples > maxPreRollSamples && preRoll.length > 1) {
          const dropped = preRoll.shift();
          preRollSamples -= dropped ? dropped.length : 0;
        }
      }

      const now = performance.now();
      const calibrating = now - startedAt < CALIBRATION_MS;
      const startThreshold = Math.max(0.055, noiseFloor * 2.25 + 0.025);
      const continueThreshold = Math.max(0.038, noiseFloor * 1.65 + 0.015);
      const voiceDominant = voiceEnergy > noiseEnergy * 0.72;

      if (!speaking) {
        // Track ambient noise floor when speech isn't active.
        if (voiceEnergy < startThreshold || calibrating) {
          const alpha = calibrating ? 0.22 : 0.04;
          noiseFloor = Math.max(
            0.015,
            Math.min(0.22, noiseFloor * (1 - alpha) + voiceEnergy * alpha),
          );
        }

        if (calibrating) return;

        if (voiceEnergy > startThreshold && voiceDominant && canStartSpeech()) {
          if (onsetSince === 0) onsetSince = now;
          if (now - onsetSince >= ONSET_HOLD_MS) {
            speaking = true;
            speechStartedAt = onsetSince;
            lastVoiceAt = now;
            utteranceChunks = [...preRoll];
            preRoll = [];
            preRollSamples = 0;
            notifyState();
            onSpeechStart?.();
          }
        } else {
          onsetSince = 0;
        }
        return;
      }

      // Currently recording an utterance.
      utteranceChunks.push(chunk);
      if (voiceEnergy > continueThreshold && voiceDominant) {
        lastVoiceAt = now;
      }

      const silenceElapsed = now - lastVoiceAt;
      const speechElapsed = now - speechStartedAt;
      if (silenceElapsed >= silenceEndMs || speechElapsed >= maxSpeechMs) {
        const activeDuration = lastVoiceAt - speechStartedAt;
        const chunksToEmit = utteranceChunks;
        const sampleRate = ctx.sampleRate;
        resetUtterance();
        notifyState();

        if (activeDuration >= minSpeechMs && chunksToEmit.length > 0) {
          onSpeechEnd?.(encodeWav16k(chunksToEmit, sampleRate));
        }
      }
    };
  }

  function stop() {
    if (!running && !stream && !ctx) return;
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
