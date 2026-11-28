// The companion's voice: ElevenLabs audio through POST /api/elevenlabs/tts
// when the server has a key, the presenter's built-in voice otherwise.

import { presentAndWaitForStart } from "./presenter.js";

/** @typedef {"elevenlabs" | "perxona" | "unavailable"} VoiceSource */

const cache = new Map();
let enabled = false;
let decodeCtx = null;

/** Turns ElevenLabs on or off; follows GET /api/config → elevenlabs. */
export function setElevenLabsEnabled(on) {
  enabled = Boolean(on);
}

export const elevenLabsEnabled = () => enabled;

/**
 * @param {string} text
 * @param {AbortSignal} signal
 * @returns {Promise<void>}
 */
export function speakDemoUserLine(text, signal) {
  if (signal.aborted) return Promise.resolve();

  return new Promise((resolve) => {
    const synthesis = window.speechSynthesis;
    const utterance = synthesis && typeof SpeechSynthesisUtterance === "function"
      ? new SpeechSynthesisUtterance(text)
      : null;
    let timer = setTimeout(finish, 2500);

    function finish() {
      clearTimeout(timer);
      signal.removeEventListener("abort", stop);
      if (utterance) utterance.onend = utterance.onerror = null;
      resolve();
    }

    function stop() {
      finish();
      if (utterance) synthesis.cancel();
    }

    function showCaption() {
      clearTimeout(timer);
      timer = setTimeout(finish, 2500);
    }

    signal.addEventListener("abort", stop, { once: true });
    if (!utterance) return;
    clearTimeout(timer);
    timer = setTimeout(stop, 15_000);
    utterance.lang = "en-US";
    utterance.onend = finish;
    utterance.onerror = showCaption;
    try {
      synthesis.speak(utterance);
    } catch {
      showCaption();
    }
  });
}

/**
 * Decodes `audio` to measure its spoken duration in milliseconds (for word-by-word
 * subtitle pacing). Returns null if decoding is unavailable or fails.
 * @param {ArrayBuffer | null} audio
 * @returns {Promise<number | null>}
 */
async function measureAudioDurationMs(audio) {
  if (!audio) return null;
  try {
    if (!decodeCtx) {
      const AudioCtx =
        window.AudioContext || /** @type {any} */ (window).webkitAudioContext;
      if (!AudioCtx) return null;
      decodeCtx = new AudioCtx();
    }
    const decoded = await decodeCtx.decodeAudioData(audio.slice(0));
    return decoded?.duration ? Math.round(decoded.duration * 1000) : null;
  } catch {
    return null;
  }
}

/**
 * mp3 bytes for `text`, or null when ElevenLabs is off or fails. With
 * `cache`, the same line is fetched only once per page load.
 * @param {string} text
 * @param {string} voiceId
 * @param {{ cache?: boolean, modelId?: string, signal?: AbortSignal }} [options]
 * @returns {Promise<ArrayBuffer | null>}
 */
async function fetchAudio(text, voiceId, { cache: useCache = false, modelId, signal } = {}) {
  if (!enabled) return null;
  const key = `${voiceId}::${modelId || "default"}::${text}`;
  if (useCache && cache.has(key)) return cache.get(key).slice(0);
  try {
    const res = await fetch("/api/elevenlabs/tts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text, voiceId, ...(modelId ? { modelId } : {}) }),
      signal,
    });
    if (!res.ok) {
      console.warn(`ElevenLabs TTS returned HTTP ${res.status}. Trying Perxona voice.`);
      return null;
    }
    const buf = await res.arrayBuffer();
    if (!buf.byteLength) return null;
    if (useCache) cache.set(key, buf.slice(0));
    return buf;
  } catch (err) {
    if (!signal?.aborted) {
      console.warn("ElevenLabs TTS failed, using Perxona voice fallback:", err);
    }
    return null;
  }
}

/**
 * Fetches `texts` into the cache one at a time (the ElevenLabs free tier
 * limits concurrency), after a pause that lets the greeting go first.
 * @param {() => boolean} shouldStop checked before each line
 */
export async function preload(voiceId, texts, shouldStop) {
  if (!enabled) return;
  await new Promise((r) => setTimeout(r, 1500));
  for (const text of texts) {
    if (shouldStop()) return;
    await fetchAudio(text, voiceId, { cache: true });
  }
}

/**
 * Says `text` in `voiceId` and resolves once it starts playing; `onVoiceStart`
 * reports `{ durationMs, started }`. Returns the ElevenLabs audio if
 * that is what played.
 * @param {string} text
 * @param {string} voiceId
 * @param {{
 *   emotion?: import('@perxona/presenter-types').PresentationEmotion,
 *   intensity?: import('@perxona/presenter-types').PresentationIntensity,
 *   cache?: boolean,
 *   modelId?: string,
 *   signal?: AbortSignal,
 *   onVoiceStart?: (info: { durationMs: number | null, started: boolean }) => void,
 *   onVoiceSource?: (source: VoiceSource) => void,
 * }} [options]
 * @returns {Promise<ArrayBuffer | null>}
 */
export async function speak(
  text,
  voiceId,
  {
    emotion = "caring",
    intensity = "neutral",
    cache = false,
    modelId,
    signal,
    onVoiceStart,
    onVoiceSource,
  } = {},
) {
  const audio = await fetchAudio(text, voiceId, { cache, modelId, signal });
  if (signal?.aborted) return null;
  const durationMs = await measureAudioDurationMs(audio);
  const { ok, withAudio } = await presentAndWaitForStart(
    text,
    { emotion, intensity },
    audio,
    onVoiceStart ? (started) => onVoiceStart({ durationMs, started }) : undefined,
    signal,
  );
  if (!signal?.aborted) {
    onVoiceSource?.(ok ? (withAudio ? "elevenlabs" : "perxona") : "unavailable");
  }
  return withAudio ? audio : null;
}

/**
 * Sends recorded audio (e.g. 16kHz WAV from vad.js) to POST /api/elevenlabs/stt
 * and returns the recognized text, or "" if STT is unavailable or fails.
 * @param {Blob} audioBlob
 * @param {AbortSignal} [signal]
 * @returns {Promise<string>}
 */
export async function transcribeAudio(audioBlob, signal) {
  if (!enabled || !audioBlob || !audioBlob.size) return "";
  try {
    const res = await fetch("/api/elevenlabs/stt", {
      method: "POST",
      headers: { "Content-Type": audioBlob.type || "audio/wav" },
      body: audioBlob,
      signal,
    });
    if (!res.ok) return "";
    const data = await res.json().catch(() => ({}));
    return typeof data?.text === "string" ? data.text.trim() : "";
  } catch (err) {
    if (!signal?.aborted) console.warn("ElevenLabs STT failed:", err);
    return "";
  }
}
