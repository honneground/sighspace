// Procedural Web Audio ambient soundscapes (zero external copyrighted audio):
// Night Rain, Fireplace, Ocean Waves, Velvet Lounge (late-night chords), and
// Deep Sleep Pad — default-on with gesture unlock & headphone-aware ducking.

const MAX_NORMAL_GAIN = 0.24;
const MAX_DUCKED_GAIN = 0.055;
const DEFAULT_VOLUME = 0.7;
const LOOP_SECONDS = 6;
const CROSSFADE_SECONDS = 0.25;
const AMBIENT_STORAGE_KEY = "sighspace_ambient_v1";

const HEADPHONE_LABEL_RE =
  /headphone|headset|airpods|earbuds|earphone|buds|bluetooth|wh-|wf-|bose|beats|jabra|sennheiser/i;

export const AMBIENT_PRESETS = [
  { id: "rain", icon: "🌧", label: "Night Rain", hint: "Soft window rain" },
  { id: "fireplace", icon: "🔥", label: "Fireplace", hint: "Warm hearth & crackle" },
  { id: "ocean", icon: "🌊", label: "Ocean Waves", hint: "Slow midnight tide" },
  { id: "velvet", icon: "🎷", label: "Velvet Lounge", hint: "Intimate late-night chords" },
  { id: "lullaby", icon: "🌙", label: "Sleep Pad", hint: "Deep warm drift" },
];

/**
 * Generates a seamless, click-free stereo pink+brown noise buffer.
 * @param {AudioContext} ctx
 * @param {{ pinkMix?: number, brownMix?: number, crackles?: boolean }} [opts]
 */
function createNoiseLoopBuffer(
  ctx,
  { pinkMix = 0.72, brownMix = 1.45, crackles = false } = {},
) {
  const sampleRate = ctx.sampleRate;
  const loopSamples = sampleRate * LOOP_SECONDS;
  const fadeSamples = Math.floor(sampleRate * CROSSFADE_SECONDS);
  const totalSamples = loopSamples + fadeSamples;
  const buffer = ctx.createBuffer(2, loopSamples, sampleRate);

  for (let ch = 0; ch < 2; ch++) {
    const raw = new Float32Array(totalSamples);
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    let b3 = 0;
    let b4 = 0;
    let b5 = 0;
    let b6 = 0;
    let brown = 0;
    let crackleEnv = 0;

    for (let i = 0; i < totalSamples; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + white * 0.0555179;
      b1 = 0.99332 * b1 + white * 0.0750759;
      b2 = 0.969 * b2 + white * 0.153852;
      b3 = 0.8665 * b3 + white * 0.3104856;
      b4 = 0.55 * b4 + white * 0.5329522;
      b5 = -0.7616 * b5 - white * 0.016898;
      const pink = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.08;
      b6 = white * 0.115926;

      brown = (brown + 0.03 * white) / 1.03;
      let sample = pink * pinkMix + brown * brownMix;

      if (crackles) {
        if (Math.random() < 0.00035) crackleEnv = 0.45 + Math.random() * 0.55;
        sample += white * crackleEnv * 0.48;
        crackleEnv *= 0.992;
      }

      raw[i] = sample;
    }

    const out = buffer.getChannelData(ch);
    for (let i = 0; i < loopSamples; i++) {
      if (i < fadeSamples) {
        const t = i / fadeSamples;
        const fadeIn = Math.sin(t * Math.PI * 0.5);
        const fadeOut = Math.cos(t * Math.PI * 0.5);
        out[i] = raw[i] * fadeIn + raw[loopSamples + i] * fadeOut;
      } else {
        out[i] = raw[i];
      }
    }
  }

  return buffer;
}

/**
 * Builds the audio graph for `presetId` connected into `masterGain`.
 * Returns a cleanup callback that stops oscillators/timers cleanly.
 * @param {AudioContext} ctx
 * @param {GainNode} masterGain
 * @param {string} presetId
 */
function buildPresetGraph(ctx, masterGain, presetId) {
  /** @type {Array<{ stop?: () => void, disconnect: () => void }>} */
  const nodes = [];
  /** @type {number | null} */
  let intervalId = null;

  const track = (node) => {
    nodes.push(node);
    return node;
  };

  if (presetId === "fireplace") {
    const source = track(ctx.createBufferSource());
    source.buffer = createNoiseLoopBuffer(ctx, {
      pinkMix: 0.3,
      brownMix: 2.1,
      crackles: true,
    });
    source.loop = true;

    const lp = track(ctx.createBiquadFilter());
    lp.type = "lowpass";
    lp.frequency.value = 1400;
    lp.Q.value = 0.5;

    const body = track(ctx.createBiquadFilter());
    body.type = "lowshelf";
    body.frequency.value = 260;
    body.gain.value = 5;

    source.connect(lp).connect(body).connect(masterGain);
    source.start();
  } else if (presetId === "ocean") {
    const source = track(ctx.createBufferSource());
    source.buffer = createNoiseLoopBuffer(ctx, {
      pinkMix: 0.85,
      brownMix: 1.5,
    });
    source.loop = true;

    const lp = track(ctx.createBiquadFilter());
    lp.type = "lowpass";
    lp.frequency.value = 720;
    lp.Q.value = 0.7;

    const swellGain = track(ctx.createGain());
    swellGain.gain.value = 0.65;

    const lfo = track(ctx.createOscillator());
    lfo.type = "sine";
    lfo.frequency.value = 0.11; // ~9s wave cycle

    const lfoAmp = track(ctx.createGain());
    lfoAmp.gain.value = 0.35;

    const lfoCutoff = track(ctx.createGain());
    lfoCutoff.gain.value = 460;

    lfo.connect(lfoAmp).connect(swellGain.gain);
    lfo.connect(lfoCutoff).connect(lp.frequency);

    source.connect(lp).connect(swellGain).connect(masterGain);
    source.start();
    lfo.start();
  } else if (presetId === "velvet") {
    // Warm late-night Rhodes/pad progression: Dm9 -> Bbmaj7 -> Gm9 -> A7sus4
    const chords = [
      [146.83, 220.0, 261.63, 329.63], // Dm9
      [116.54, 174.61, 220.0, 293.66], // Bbmaj7
      [98.0, 174.61, 220.0, 293.66], // Gm9
      [110.0, 164.81, 196.0, 293.66], // A7sus4
    ];

    const warmth = track(ctx.createBiquadFilter());
    warmth.type = "lowpass";
    warmth.frequency.value = 980;
    warmth.Q.value = 0.5;

    const padOut = track(ctx.createGain());
    padOut.gain.value = 0.34;
    warmth.connect(padOut).connect(masterGain);

    // Subtle vinyl/room air underneath
    const air = track(ctx.createBufferSource());
    air.buffer = createNoiseLoopBuffer(ctx, { pinkMix: 0.25, brownMix: 0.4 });
    air.loop = true;
    const airGain = track(ctx.createGain());
    airGain.gain.value = 0.18;
    air.connect(airGain).connect(warmth);
    air.start();

    let chordIndex = 0;
    const stepSeconds = 5.6;

    const playChord = () => {
      const notes = chords[chordIndex % chords.length];
      chordIndex += 1;
      const now = ctx.currentTime;

      for (const [idx, freq] of notes.entries()) {
        const oscA = ctx.createOscillator();
        const oscB = ctx.createOscillator();
        oscA.type = idx === 0 ? "sine" : "triangle";
        oscB.type = "sine";
        oscA.frequency.value = freq;
        oscB.frequency.value = freq * 1.0035; // gentle chorus detune

        const noteGain = ctx.createGain();
        const peak = idx === 0 ? 0.16 : 0.085;
        noteGain.gain.setValueAtTime(0.0001, now);
        noteGain.gain.linearRampToValueAtTime(peak, now + 1.4);
        noteGain.gain.setValueAtTime(peak * 0.85, now + stepSeconds - 1.5);
        noteGain.gain.exponentialRampToValueAtTime(0.0001, now + stepSeconds + 0.4);

        oscA.connect(noteGain);
        oscB.connect(noteGain);
        noteGain.connect(warmth);

        oscA.start(now);
        oscB.start(now);
        oscA.stop(now + stepSeconds + 0.5);
        oscB.stop(now + stepSeconds + 0.5);
      }
    };

    playChord();
    intervalId = window.setInterval(playChord, stepSeconds * 1000);
  } else if (presetId === "lullaby") {
    // Deep breathing harmonic pad (C2 + G2 + D3 + E3)
    const freqs = [65.41, 98.0, 146.83, 164.81];
    const lp = track(ctx.createBiquadFilter());
    lp.type = "lowpass";
    lp.frequency.value = 460;
    lp.Q.value = 0.6;

    const padGain = track(ctx.createGain());
    padGain.gain.value = 0.24;
    lp.connect(padGain).connect(masterGain);

    const lfo = track(ctx.createOscillator());
    lfo.type = "sine";
    lfo.frequency.value = 0.08;
    const lfoDepth = track(ctx.createGain());
    lfoDepth.gain.value = 180;
    lfo.connect(lfoDepth).connect(lp.frequency);
    lfo.start();

    for (const [idx, freq] of freqs.entries()) {
      const osc = track(ctx.createOscillator());
      osc.type = "sine";
      osc.frequency.value = freq * (idx % 2 === 0 ? 1 : 1.002);
      const voiceGain = track(ctx.createGain());
      voiceGain.gain.value = idx === 0 ? 0.4 : 0.2;
      osc.connect(voiceGain).connect(lp);
      osc.start();
    }
  } else {
    // Default: Night Rain
    const source = track(ctx.createBufferSource());
    source.buffer = createNoiseLoopBuffer(ctx, { pinkMix: 0.72, brownMix: 1.45 });
    source.loop = true;

    const hp = track(ctx.createBiquadFilter());
    hp.type = "highpass";
    hp.frequency.value = 140;

    const lp = track(ctx.createBiquadFilter());
    lp.type = "lowpass";
    lp.frequency.value = 2200;
    lp.Q.value = 0.6;

    source.connect(hp).connect(lp).connect(masterGain);
    source.start();
  }

  return () => {
    if (intervalId !== null) clearInterval(intervalId);
    for (const node of nodes) {
      try {
        node.stop?.();
      } catch {
        /* already stopped */
      }
      try {
        node.disconnect();
      } catch {
        /* already disconnected */
      }
    }
  };
}

/**
 * @param {{
 *   buttons: HTMLElement[],
 *   presetGrid?: HTMLElement | null,
 *   slider?: HTMLInputElement | null,
 *   headphonesToggle?: HTMLButtonElement | null,
 *   isUserSpeaking: () => boolean,
 *   isAvatarTalking: () => boolean,
 * }} options
 */
export function createAmbient({
  buttons,
  presetGrid = null,
  slider = null,
  headphonesToggle = null,
  isUserSpeaking,
  isAvatarTalking,
}) {
  let ctx = null;
  let gainNode = null;
  let teardownGraph = null;
  let active = true;
  let volume = DEFAULT_VOLUME;
  let presetId = "ocean";
  let headphonesMode = false;
  let userOverrodeHeadphones = false;
  let gestureListenersAttached = false;

  try {
    const raw = localStorage.getItem(AMBIENT_STORAGE_KEY);
    if (raw) {
      const saved = JSON.parse(raw);
      if (saved && typeof saved === "object") {
        if (typeof saved.active === "boolean") active = saved.active;
        if (typeof saved.volume === "number" && Number.isFinite(saved.volume)) {
          volume = Math.max(0, Math.min(1, saved.volume));
        }
        if (AMBIENT_PRESETS.some((p) => p.id === saved.presetId)) {
          presetId = saved.presetId;
        }
        if (typeof saved.headphonesMode === "boolean") {
          headphonesMode = saved.headphonesMode;
        }
        if (typeof saved.userOverrodeHeadphones === "boolean") {
          userOverrodeHeadphones = saved.userOverrodeHeadphones;
        }
      }
    }
  } catch {
    /* ignore storage access or parse errors */
  }

  function saveAmbientPrefs() {
    try {
      localStorage.setItem(
        AMBIENT_STORAGE_KEY,
        JSON.stringify({
          active,
          volume,
          presetId,
          headphonesMode,
          userOverrodeHeadphones,
        }),
      );
    } catch {
      /* ignore storage quota or privacy-mode errors */
    }
  }

  const presetMeta = () =>
    AMBIENT_PRESETS.find((p) => p.id === presetId) ?? AMBIENT_PRESETS[0];

  function initAudio() {
    if (ctx) return true;
    const AudioCtx =
      window.AudioContext || /** @type {any} */ (window).webkitAudioContext;
    if (!AudioCtx) return false;

    ctx = new AudioCtx();
    gainNode = ctx.createGain();
    gainNode.gain.value = 0;
    gainNode.connect(ctx.destination);
    teardownGraph = buildPresetGraph(ctx, gainNode, presetId);

    ctx.addEventListener?.("statechange", () => {
      if (ctx?.state === "running") {
        detachGestureUnlock();
        syncGain();
      }
    });
    return true;
  }

  function syncGain() {
    if (!ctx || !gainNode) return;
    const shouldDuck =
      isAvatarTalking() || (!headphonesMode && isUserSpeaking());
    const base = shouldDuck ? MAX_DUCKED_GAIN : MAX_NORMAL_GAIN;
    const target = active ? base * volume : 0;
    const now = ctx.currentTime;
    gainNode.gain.cancelScheduledValues(now);
    gainNode.gain.setTargetAtTime(target, now, 0.25);
  }

  function syncControls() {
    const meta = presetMeta();
    for (const btn of buttons) {
      btn.setAttribute("aria-pressed", String(active));
      btn.textContent = active
        ? `${meta.icon} ${meta.label}: On`
        : `${meta.icon} Sound: Off`;
    }
    if (presetGrid) {
      for (const btn of presetGrid.querySelectorAll("[data-preset]")) {
        btn.classList.toggle(
          "is-selected",
          btn.getAttribute("data-preset") === presetId,
        );
      }
    }
    if (slider) {
      slider.value = String(Math.round(volume * 100));
    }
    if (headphonesToggle) {
      headphonesToggle.setAttribute("aria-pressed", String(headphonesMode));
      headphonesToggle.textContent = headphonesMode
        ? "🎧 Headphones: On"
        : "🔊 Speakers";
    }
  }

  function onFirstGesture() {
    if (!active) {
      detachGestureUnlock();
      return;
    }
    ensureStarted().catch(() => {});
  }

  function attachGestureUnlock() {
    if (gestureListenersAttached) return;
    gestureListenersAttached = true;
    window.addEventListener("pointerdown", onFirstGesture, { capture: true });
    window.addEventListener("keydown", onFirstGesture, { capture: true });
  }

  function detachGestureUnlock() {
    if (!gestureListenersAttached) return;
    gestureListenersAttached = false;
    window.removeEventListener("pointerdown", onFirstGesture, { capture: true });
    window.removeEventListener("keydown", onFirstGesture, { capture: true });
  }

  async function ensureStarted() {
    if (!active) return;
    if (!initAudio() || !ctx || !gainNode) return;
    if (ctx.state === "suspended") {
      try {
        await ctx.resume();
      } catch {
        // Browsers reject resume() outside a user gesture; wait for gesture.
      }
    }
    if (ctx.state === "running") {
      detachGestureUnlock();
      syncGain();
    } else {
      attachGestureUnlock();
    }
  }

  async function toggle() {
    active = !active;
    if (!active) detachGestureUnlock();
    saveAmbientPrefs();
    syncControls();
    if (active) {
      await ensureStarted();
    } else {
      syncGain();
    }
  }

  function setVolume(next01) {
    volume = Math.max(0, Math.min(1, Number(next01) || 0));
    saveAmbientPrefs();
    syncControls();
    syncGain();
  }

  async function setPreset(nextPresetId) {
    if (!AMBIENT_PRESETS.some((p) => p.id === nextPresetId)) return;
    presetId = nextPresetId;
    if (!active) active = true;
    saveAmbientPrefs();
    syncControls();

    if (ctx && gainNode) {
      const prevTeardown = teardownGraph;
      teardownGraph = buildPresetGraph(ctx, gainNode, presetId);
      prevTeardown?.();
    }
    await ensureStarted();
  }

  function setHeadphonesMode(on, { manual = true } = {}) {
    if (manual) userOverrodeHeadphones = true;
    headphonesMode = Boolean(on);
    if (manual) saveAmbientPrefs();
    syncControls();
    syncGain();
  }

  async function refreshAudioDevices() {
    if (userOverrodeHeadphones || !navigator.mediaDevices?.enumerateDevices) {
      return;
    }
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const detected = devices.some(
        (d) =>
          (d.kind === "audiooutput" || d.kind === "audioinput") &&
          HEADPHONE_LABEL_RE.test(d.label || ""),
      );
      if (detected !== headphonesMode) {
        setHeadphonesMode(detected, { manual: false });
      }
    } catch {
      /* ignore device enumeration failure */
    }
  }

  for (const btn of buttons) {
    btn.addEventListener("click", () => {
      toggle().catch((err) => console.error("Ambient audio error:", err));
    });
  }

  if (presetGrid) {
    presetGrid.addEventListener("click", (e) => {
      const btn =
        e.target instanceof Element ? e.target.closest("[data-preset]") : null;
      const next = btn?.getAttribute("data-preset");
      if (!next) return;
      setPreset(next).catch((err) =>
        console.error("Preset switch error:", err),
      );
    });
  }

  if (slider) {
    slider.addEventListener("input", () => {
      const next = Number(slider.value) / 100;
      if (!active && next > 0) {
        active = true;
        ensureStarted().catch(() => {});
      }
      setVolume(next);
    });
  }

  if (headphonesToggle) {
    headphonesToggle.addEventListener("click", () => {
      setHeadphonesMode(!headphonesMode, { manual: true });
    });
  }

  navigator.mediaDevices?.addEventListener?.("devicechange", () => {
    refreshAudioDevices();
  });

  syncControls();
  refreshAudioDevices();
  ensureStarted().catch(() => {});

  return {
    syncGain,
    ensureStarted,
    setVolume,
    setPreset,
    setHeadphonesMode,
    refreshAudioDevices,
    toggle,
    isEnabled: () => active,
    getPreset: () => presetId,
    isHeadphonesMode: () => headphonesMode,
  };
}
