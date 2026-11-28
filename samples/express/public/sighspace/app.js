/**
 * SighSpace — Late-Night Vent Booth & Breathing Companion
 *
 * Plain ESM, no build step. This file holds the page's state, its DOM and the
 * event wiring; the pieces it drives live next to it:
 *   config.js    personas, prompts, breathing pacing
 *   api.js       server requests and the companion chatbot
 *   presenter.js <sv-presenter> engine loading and line playback
 *   voice.js     ElevenLabs TTS with fallback to the presenter's voice
 *   rain.js      Web Audio ambient rain
 *   breathing.js the 4-4-6 ritual
 */

import {
  BREATH_CUES,
  CAPSULE_FALLBACK,
  CAPSULE_FILENAME,
  CAPSULE_HISTORY_WINDOW,
  CAPSULE_MODEL,
  EMPTY_BURDENS_TEXT,
  HISTORY_WINDOW,
  MAX_BURDENS,
  MODE_LABELS,
  PERSONAS,
  RELEASED_BURDENS_TEXT,
} from "./config.js";
import {
  askCompanion,
  ensureChatbot,
  failMessage,
  parseCompanionReply,
  request,
} from "./api.js";
import {
  initStage,
  loadPresenterEngine,
  presentLine,
  presenter,
} from "./presenter.js";
import {
  elevenLabsEnabled,
  preload,
  setElevenLabsEnabled,
  speak,
} from "./voice.js";
import { createRain } from "./rain.js";
import { runBreathing } from "./breathing.js";

const $ = (s) => document.querySelector(s);

const el = {
  stageLoading: $("#stage-loading"),
  stageFailure: $("#stage-failure"),
  stageErrorText: $("#stage-error-text"),
  stageAura: $("#stage-aura"),
  voiceBadge: $("#voice-badge"),
  rainButtons: [$("#rain-toggle"), $("#setup-rain-toggle")].filter(Boolean),

  setupCard: $("#setup-card"),
  ventCard: $("#vent-card"),
  capsuleCard: $("#capsule-card"),
  setupError: $("#setup-error"),
  enterBtn: $("#enter-btn"),
  personaGrid: $("#persona-grid"),
  modeGrid: $("#mode-grid"),

  activePersonaLabel: $("#active-persona-label"),
  activeModeLabel: $("#active-mode-label"),
  reliefLabel: $("#relief-label"),
  reliefFill: $("#relief-fill"),
  breathingPanelNote: $("#breathing-panel-note"),
  chatLog: $("#chat-log"),
  ventForm: $("#vent-form"),
  ventInput: $("#vent-input"),
  micBtn: $("#mic-btn"),
  interruptBtn: $("#interrupt-btn"),
  cooldownBtn: $("#cooldown-btn"),
  sendBtn: $("#send-btn"),

  burdenCount: $("#burden-count"),
  burdenChips: $("#burden-chips"),

  breathingOverlay: $("#breathing-overlay"),
  breathRing: $("#breath-ring"),
  breathPhase: $("#breath-phase"),
  breathTimer: $("#breath-timer"),
  breathCycleLabel: $("#breath-cycle-label"),
  skipBreathBtn: $("#skip-breath-btn"),

  capsuleBurdens: $("#capsule-burdens"),
  capsuleQuote: $("#capsule-quote"),
  replayCapsuleBtn: $("#replay-capsule-btn"),
  downloadCapsuleBtn: $("#download-capsule-btn"),
  resetSessionBtn: $("#reset-session-btn"),
};

const state = {
  personaId: "aya",
  mode: "vent",
  turn: 0,
  burdens: [],
  history: [],
  chatbotId: null,
  audioUnlocked: false,
  stageReady: false,
  initSeq: 0,
  // Bumped by "Start Fresh", so work still running for the old session
  // (a capsule being generated) does not write into the new one.
  session: 0,
  busy: false,
  breathingActive: false,
  breathingAborted: false,
  micActive: false,
  avatarTalking: false,
  capsule: null,
  capsuleObjectUrl: null,
};

let config = null;

const persona = () => PERSONAS[state.personaId];
const sayAs = (text, options) => speak(text, persona().elevenVoiceId, options);
const tagged = (text, turn = state.turn) =>
  `[persona=${persona().name} mode=${state.mode} turn=${turn}] ${text}`;

const rain = createRain({
  buttons: el.rainButtons,
  isDucked: () => state.micActive || state.avatarTalking,
});

// ── Stage ──────────────────────────────────────────────────────────────────
function showStageFailure(reason) {
  console.error(`SighSpace: ${reason}`);
  el.stageLoading.hidden = true;
  el.stageFailure.hidden = false;
  el.stageErrorText.textContent =
    "The booth isn't available right now. Please refresh to try again.";
  setEnterButton(false, "Unavailable");
}

function setEnterButton(enabled, label) {
  el.enterBtn.disabled = !enabled;
  el.enterBtn.textContent = label;
}

const enterLabel = () => `Step Inside with ${persona().name}`;

function updateVoiceBadge() {
  el.voiceBadge.className = "pill pill-subtle";
  el.voiceBadge.textContent = elevenLabsEnabled()
    ? `ElevenLabs · ${persona().elevenVoiceLabel}`
    : "Perxona Voice";
}

async function initPersonaStage() {
  const seq = ++state.initSeq;
  state.stageReady = false;
  setEnterButton(false, `Inviting ${persona().name}…`);
  el.stageFailure.hidden = true;
  el.stageLoading.hidden = false;
  updateVoiceBadge();

  try {
    await initStage(config.connectKey, persona());
    if (seq !== state.initSeq) return;
    el.stageLoading.hidden = true;
    state.stageReady = true;
    setEnterButton(true, enterLabel());
  } catch (err) {
    if (seq !== state.initSeq) return;
    showStageFailure(err.message);
  }
}

// ── Chat log, burdens, relief meter ────────────────────────────────────────
function scrollChat() {
  el.chatLog.scrollTop = el.chatLog.scrollHeight;
}

function appendMessage(role, text, extraClass = "") {
  const li = document.createElement("li");
  li.className = `msg msg--${role}${extraClass ? ` ${extraClass}` : ""}`;
  li.textContent = text;
  el.chatLog.append(li);
  scrollChat();
  return li;
}

/** A "…" bubble that becomes `text` once the voice starts. */
function pendingReply() {
  const li = appendMessage("assistant", "…", "msg--typing");
  return {
    li,
    reveal(text) {
      li.classList.remove("msg--typing");
      li.textContent = text;
      scrollChat();
    },
  };
}

function setBurdenPlaceholder(text) {
  const span = document.createElement("span");
  span.className = "burden-empty";
  span.textContent = text;
  el.burdenChips.replaceChildren(span);
}

function addBurdenChip(tag) {
  const normalized = tag?.trim();
  if (!normalized || state.burdens.length >= MAX_BURDENS) return;
  const lower = normalized.toLowerCase();
  if (state.burdens.some((b) => b.toLowerCase() === lower)) return;

  if (state.burdens.length === 0) el.burdenChips.replaceChildren();
  state.burdens.push(normalized);
  const span = document.createElement("span");
  span.className = "burden-chip";
  span.textContent = normalized;
  el.burdenChips.append(span);
  const n = state.burdens.length;
  el.burdenCount.textContent = `${n} item${n === 1 ? "" : "s"}`;
}

function dissolveChips(fromRatio, toRatio) {
  const chips = [...el.burdenChips.querySelectorAll(".burden-chip")];
  const start = Math.floor(chips.length * fromRatio);
  const end = Math.ceil(chips.length * toRatio);
  for (const chip of chips.slice(start, end)) chip.classList.add("is-dissolving");
}

function updateReliefMeter() {
  const count = state.burdens.length;
  el.reliefFill.style.width = `${Math.min(90, count * 28)}%`;
  el.reliefLabel.textContent = count > 0 ? `${count} set down` : "Ready";

  const ready = count > 0;
  el.cooldownBtn.classList.toggle("btn-ghost", !ready);
  el.cooldownBtn.classList.toggle("btn-cooldown-ready", ready);
  el.cooldownBtn.textContent =
    count >= 2 ? "☾ Ready? Let It Go" : "☾ Let It Go";
}

function setControlsBusy(busy) {
  state.busy = busy;
  for (const control of [el.ventInput, el.sendBtn, el.micBtn, el.cooldownBtn]) {
    control.disabled = busy;
  }
}

// ── Stage 1: setup ─────────────────────────────────────────────────────────
function selectIn(grid, selected) {
  for (const btn of grid.querySelectorAll("button")) {
    btn.classList.toggle("is-selected", btn === selected);
  }
}

el.personaGrid.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-persona]");
  const id = btn?.dataset.persona;
  if (!PERSONAS[id] || id === state.personaId) return;
  state.personaId = id;
  selectIn(el.personaGrid, btn);
  initPersonaStage();
});

el.modeGrid.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-mode]");
  if (!MODE_LABELS[btn?.dataset.mode]) return;
  state.mode = btn.dataset.mode;
  selectIn(el.modeGrid, btn);
});

el.enterBtn.addEventListener("click", async () => {
  if (!state.stageReady) return;
  el.setupError.hidden = true;
  setEnterButton(false, "Opening booth…");

  try {
    // Must run inside this click: browsers only unlock audio on a gesture.
    if (!state.audioUnlocked) {
      await presenter.resumeAudioPlayback?.();
      state.audioUnlocked = true;
    }
    state.chatbotId ??= await ensureChatbot(config.appManagedChatbotPrefix);
  } catch (err) {
    el.setupError.textContent = failMessage(err, config?.subscriptionUrl);
    el.setupError.hidden = false;
    setEnterButton(true, enterLabel());
    return;
  }

  const { name, elevenVoiceId, greeting } = persona();
  preload(elevenVoiceId, BREATH_CUES, () => state.breathingActive);

  el.activePersonaLabel.textContent = name;
  el.activeModeLabel.textContent = MODE_LABELS[state.mode];
  el.setupCard.hidden = true;
  el.ventCard.hidden = false;
  updateReliefMeter();

  const bubble = pendingReply();
  el.ventInput.focus();
  await sayAs(greeting, {
    cache: true,
    onVoiceStart: () => bubble.reveal(greeting),
  }).catch((err) => console.error("Greeting failed:", err));
});

// ── Stage 2: venting ───────────────────────────────────────────────────────
async function submitVent(rawText) {
  const text = rawText.trim();
  if (!text || state.busy || state.breathingActive) return;

  el.ventInput.value = "";
  appendMessage("user", text);
  const bubble = pendingReply();
  state.turn += 1;
  setControlsBusy(true);
  presenter.setThinking?.(true);
  state.history.push({ role: "user", text: tagged(text) });

  try {
    const raw = await askCompanion(
      state.chatbotId,
      state.history.slice(-HISTORY_WINDOW),
    );
    state.history.push({ role: "assistant", text: raw });
    const parsed = parseCompanionReply(raw);
    presenter.setThinking?.(false);

    await sayAs(parsed.reply, {
      emotion: parsed.emotion,
      intensity: parsed.intensity,
      onVoiceStart: () => {
        bubble.reveal(parsed.reply);
        addBurdenChip(parsed.burdenTag);
        updateReliefMeter();
      },
    });
  } catch (err) {
    presenter.setThinking?.(false);
    bubble.li.remove();
    appendMessage("system", failMessage(err, config?.subscriptionUrl));
  } finally {
    setControlsBusy(false);
    el.ventInput.focus();
  }
}

el.ventForm.addEventListener("submit", (e) => {
  e.preventDefault();
  submitVent(el.ventInput.value);
});

el.ventInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    submitVent(el.ventInput.value);
  }
});

function setAvatarTalking(talking) {
  state.avatarTalking = talking;
  el.interruptBtn.disabled = !talking;
  rain.syncGain();
}

el.interruptBtn.addEventListener("click", () => {
  presenter.interruptPresentation?.();
  setAvatarTalking(false);
});
presenter.addEventListener("PERFORMANCE_START", () => setAvatarTalking(true));
presenter.addEventListener("ALL_PERFORMANCE_FINISHED", () =>
  setAvatarTalking(false),
);

// Voice input (Web Speech API); the button hides where it is unsupported.
const SpeechRecognition =
  /** @type {any} */ (window).SpeechRecognition ||
  /** @type {any} */ (window).webkitSpeechRecognition;
let activeRecognition = null;

function setListening(listening) {
  state.micActive = listening;
  el.micBtn.classList.toggle("btn-listening", listening);
  el.micBtn.textContent = listening ? "Listening…" : "🎙 Speak";
  presenter.setListening?.(listening);
  rain.syncGain();
}

if (!SpeechRecognition) {
  el.micBtn.hidden = true;
} else {
  el.micBtn.addEventListener("click", () => {
    if (activeRecognition) {
      activeRecognition.stop();
      return;
    }
    presenter.interruptPresentation?.();
    const rec = new SpeechRecognition();
    rec.lang = "en-US";
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    activeRecognition = rec;
    let finalTranscript = "";
    setListening(true);

    rec.onresult = (event) => {
      let interim = "";
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const t = event.results[i][0].transcript;
        if (event.results[i].isFinal) finalTranscript += `${t} `;
        else interim += t;
      }
      el.ventInput.value = `${finalTranscript}${interim}`.trim();
    };
    rec.onerror = () => {}; // cleaned up in onend
    rec.onend = () => {
      activeRecognition = null;
      setListening(false);
      if (finalTranscript.trim()) submitVent(finalTranscript);
    };
    rec.start();
  });
}

// ── Stage 3: breathing ritual & Tomorrow Capsule ───────────────────────────
function setBreathingLayout(on) {
  el.ventCard.classList.toggle("is-breathing", on);
  el.breathingPanelNote.hidden = !on;
  el.breathingOverlay.hidden = !on;
  el.stageAura.style.transform = `translate(-50%, -50%) scale(${on ? 1.22 : 1})`;
}

async function startBreathingRitual() {
  if (state.breathingActive) return;
  state.breathingActive = true;
  state.breathingAborted = false;
  presenter.interruptPresentation?.();
  setControlsBusy(true);
  setBreathingLayout(true);

  await runBreathing({
    ui: {
      ring: el.breathRing,
      phase: el.breathPhase,
      timer: el.breathTimer,
      cycle: el.breathCycleLabel,
    },
    speakCue: (text, emotion, onStart) =>
      sayAs(text, { emotion, intensity: "low", cache: true, onVoiceStart: onStart }),
    dissolve: dissolveChips,
    isAborted: () => state.breathingAborted,
  });

  dissolveChips(0, 1);
  if (state.burdens.length) {
    el.burdenCount.textContent = "All released ✓";
    setTimeout(() => {
      if (!el.capsuleCard.hidden) setBurdenPlaceholder(RELEASED_BURDENS_TEXT);
    }, 1800);
  }
  el.reliefFill.style.width = "100%";
  el.reliefLabel.textContent = "All released";
  setBreathingLayout(false);
  state.breathingActive = false;

  await finishWithTomorrowCapsule();
}

function clearCapsule() {
  if (state.capsuleObjectUrl) URL.revokeObjectURL(state.capsuleObjectUrl);
  state.capsuleObjectUrl = null;
  state.capsule = null;
}

async function writeCapsuleText(items) {
  try {
    const prompt = tagged(`CAPSULE_REQUEST burdens=${items.join("; ")}`, state.turn + 1);
    const raw = await askCompanion(state.chatbotId, [
      ...state.history.slice(-CAPSULE_HISTORY_WINDOW),
      { role: "user", text: prompt },
    ]);
    return parseCompanionReply(raw).reply;
  } catch (err) {
    console.warn("Capsule generation fallback:", err);
    return CAPSULE_FALLBACK;
  }
}

async function finishWithTomorrowCapsule() {
  const session = state.session;
  el.ventCard.hidden = true;
  el.capsuleCard.hidden = false;
  el.replayCapsuleBtn.disabled = true;
  el.downloadCapsuleBtn.hidden = true;

  const items = state.burdens.length ? state.burdens : ["A heavy day"];
  el.capsuleBurdens.replaceChildren(
    ...items.map((b) => {
      const span = document.createElement("span");
      span.className = "capsule-chip";
      span.textContent = `✓ Set down: ${b}`;
      return span;
    }),
  );
  el.capsuleQuote.textContent = "“Recording your Tomorrow Voice Capsule…”";

  presenter.setThinking?.(true);
  const text = await writeCapsuleText(items);
  presenter.setThinking?.(false);
  if (session !== state.session) return;

  const audio = await sayAs(text, {
    emotion: "joy",
    intensity: "low",
    modelId: CAPSULE_MODEL,
    onVoiceStart: () => {
      if (session === state.session) el.capsuleQuote.textContent = `“${text}”`;
    },
  });
  if (session !== state.session) return;

  clearCapsule();
  state.capsule = { text, audio };
  el.replayCapsuleBtn.disabled = false;
  if (audio) {
    state.capsuleObjectUrl = URL.createObjectURL(
      new Blob([audio], { type: "audio/mpeg" }),
    );
    el.downloadCapsuleBtn.hidden = false;
  }
}

el.cooldownBtn.addEventListener("click", () => startBreathingRitual());

el.skipBreathBtn.addEventListener("click", () => {
  state.breathingAborted = true;
  presenter.interruptPresentation?.();
});

el.replayCapsuleBtn.addEventListener("click", async () => {
  if (!state.capsule) return;
  el.replayCapsuleBtn.disabled = true;
  try {
    await presentLine(
      state.capsule.text,
      { emotion: "joy", intensity: "low" },
      state.capsule.audio,
    );
  } finally {
    el.replayCapsuleBtn.disabled = false;
  }
});

el.downloadCapsuleBtn.addEventListener("click", () => {
  if (!state.capsuleObjectUrl) return;
  const a = Object.assign(document.createElement("a"), {
    href: state.capsuleObjectUrl,
    download: CAPSULE_FILENAME,
  });
  document.body.append(a);
  a.click();
  a.remove();
});

el.resetSessionBtn.addEventListener("click", () => {
  presenter.interruptPresentation?.();
  presenter.setThinking?.(false);
  state.session += 1;
  clearCapsule();
  state.turn = 0;
  state.burdens = [];
  state.history = [];
  el.chatLog.replaceChildren();
  setBurdenPlaceholder(EMPTY_BURDENS_TEXT);
  el.burdenCount.textContent = "Nothing yet";
  el.capsuleCard.hidden = true;
  el.ventCard.hidden = true;
  el.ventCard.classList.remove("is-breathing");
  el.breathingPanelNote.hidden = true;
  el.setupCard.hidden = false;
  setControlsBusy(false);
  updateReliefMeter();
  setEnterButton(state.stageReady, enterLabel());
});

// ── Boot ───────────────────────────────────────────────────────────────────
(async function boot() {
  try {
    const [cfg, { connect_key }] = await Promise.all([
      request("/api/config"),
      request("/api/connect-key"),
    ]);
    config = { ...cfg, connectKey: connect_key };
    setElevenLabsEnabled(config.elevenlabs);
    if (config.mock) {
      showStageFailure("Mock mode cannot run the 3D presenter.");
      return;
    }
    await loadPresenterEngine(config.presenterUrl);
    await initPersonaStage();
  } catch (err) {
    showStageFailure(err.message);
  }
})();
