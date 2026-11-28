// The companion's voice: ElevenLabs audio through POST /api/elevenlabs/tts
// when the server has a key, the presenter's built-in voice otherwise.

import { presentAndWaitForStart } from "./presenter.js";

const cache = new Map();
let enabled = false;

/** Turns ElevenLabs on or off; follows GET /api/config → elevenlabs. */
export function setElevenLabsEnabled(on) {
  enabled = Boolean(on);
}

export const elevenLabsEnabled = () => enabled;

/**
 * mp3 bytes for `text`, or null when ElevenLabs is off or fails. With
 * `cache`, the same line is fetched only once per page load.
 * @param {string} text
 * @param {string} voiceId
 * @param {{ cache?: boolean, modelId?: string }} [options]
 * @returns {Promise<ArrayBuffer | null>}
 */
async function fetchAudio(text, voiceId, { cache: useCache = false, modelId } = {}) {
  if (!enabled) return null;
  const key = `${voiceId}::${modelId || "default"}::${text}`;
  if (useCache && cache.has(key)) return cache.get(key).slice(0);
  try {
    const res = await fetch("/api/elevenlabs/tts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text, voiceId, ...(modelId ? { modelId } : {}) }),
    });
    if (!res.ok) return null;
    const buf = await res.arrayBuffer();
    if (!buf.byteLength) return null;
    if (useCache) cache.set(key, buf.slice(0));
    return buf;
  } catch (err) {
    console.warn("ElevenLabs TTS failed, using Perxona voice fallback:", err);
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
 * fires at that moment. Returns the ElevenLabs audio if that is what played.
 * @param {string} text
 * @param {string} voiceId
 * @param {{ emotion?: string, intensity?: string, cache?: boolean, modelId?: string, onVoiceStart?: () => void }} [options]
 * @returns {Promise<ArrayBuffer | null>}
 */
export async function speak(
  text,
  voiceId,
  { emotion = "caring", intensity = "neutral", cache = false, modelId, onVoiceStart } = {},
) {
  const audio = await fetchAudio(text, voiceId, { cache, modelId });
  const { withAudio } = await presentAndWaitForStart(
    text,
    { emotion, intensity },
    audio,
    onVoiceStart,
  );
  return withAudio ? audio : null;
}
