/**
 * SighSpace — Late-Night Companion
 *
 * Plain ESM, no build step. Avatar-first full-bleed stage with dual-presenter
 * preloading (started after foreground boot & first greeting), always-standby
 * voice ASR with barge-in interruption, single-bubble foreground with manual
 * expand, word-by-word voice-synced reveal, multi-thread localStorage history,
 * and multi-preset ambient audio.
 */

import {
  EMPTY_BURDENS_TEXT,
  HISTORY_WINDOW,
  LEGACY_SESSION_KEY,
  MAX_BURDENS,
  MAX_THREADS,
  MODE_LABELS,
  PERSONAS,
  THREADS_STORAGE_KEY,
  pickRandomOpening,
} from "./config.js";
import {
  askCompanion,
  ensureChatbot,
  failMessage,
  parseCompanionReply,
  request,
} from "./api.js";
import {
  getPersonaStatus,
  initPersona,
  interruptActive,
  isPersonaReady,
  loadPresenterEngine,
  onPerformanceChange,
  preloadBackgroundPersonas,
  setActiveListening,
  setActivePersona,
  setActiveThinking,
  unlockAudio,
  unlockPersonaAudio,
} from "./presenter.js";
import {
  elevenLabsEnabled,
  setElevenLabsEnabled,
  speak,
} from "./voice.js";
import { createAmbient } from "./rain.js";

const $ = (s) => document.querySelector(s);

const el = {
  stageLoading: $("#stage-loading"),
  stageLoadingText: $("#stage-loading-text"),
  stageFailure: $("#stage-failure"),
  stageErrorText: $("#stage-error-text"),

  historyBtn: $("#history-btn"),
  historyBackdrop: $("#history-backdrop"),
  historyDrawer: $("#history-drawer"),
  historyCloseBtn: $("#history-close-btn"),
  sidebarNewChatBtn: $("#sidebar-new-chat-btn"),
  threadList: $("#thread-list"),

  activePersonaLabel: $("#active-persona-label"),
  activeModeLabel: $("#active-mode-label"),
  rainButtons: [$("#rain-toggle"), $("#menu-rain-toggle")].filter(Boolean),
  soundPresetGrid: $("#sound-preset-grid"),
  rainVolume: /** @type {HTMLInputElement | null} */ ($("#rain-volume")),
  headphonesToggle: /** @type {HTMLButtonElement | null} */ (
    $("#headphones-toggle")
  ),
  newChatBtn: /** @type {HTMLButtonElement | null} */ ($("#new-chat-btn")),
  menuBtn: $("#menu-btn"),
  menuBurdenBadge: $("#menu-burden-badge"),

  chatDock: $("#chat-dock"),
  expandHistoryBtn: /** @type {HTMLButtonElement | null} */ (
    $("#expand-history-btn")
  ),
  chatLog: $("#chat-log"),
  singleBubbleWrap: $("#single-bubble-wrap"),
  latestWelcome: $("#latest-welcome"),
  welcomeText: $("#welcome-text"),
  latestBubble: $("#latest-bubble"),
  chatStatus: $("#chat-status"),

  micBtn: /** @type {HTMLButtonElement | null} */ ($("#mic-btn")),
  micLabel: $("#mic-label"),
  asrInterim: $("#asr-interim"),
  interruptBtn: /** @type {HTMLButtonElement | null} */ ($("#interrupt-btn")),
  typeToggleBtn: /** @type {HTMLButtonElement | null} */ (
    $("#type-toggle-btn")
  ),
  ventForm: $("#vent-form"),
  ventInput: /** @type {HTMLTextAreaElement | null} */ ($("#vent-input")),
  sendBtn: /** @type {HTMLButtonElement | null} */ ($("#send-btn")),

  menuBackdrop: $("#menu-backdrop"),
  menuDrawer: $("#menu-drawer"),
  menuCloseBtn: $("#menu-close-btn"),
  menuResetBtn: $("#menu-reset-btn"),
  personaGrid: $("#persona-grid"),
  modeGrid: $("#mode-grid"),
  voiceBadge: $("#voice-badge"),
  burdenCount: $("#burden-count"),
  burdenChips: $("#burden-chips"),
};

/**
 * @typedef {{
 *   id: string,
 *   title: string,
 *   createdAt?: number,
 *   updatedAt: number,
 *   personaId: string,
 *   mode: string,
 *   turn: number,
 *   burdens: string[],
 *   history: Array<{ role: 'user' | 'assistant', text: string }>,
 *   messages: Array<{ role: 'user' | 'assistant' | 'system', text: string }>,
 * }} ThreadRecord
 */

const state = {
  personaId: "aya",
  mode: "vent",
  turn: 0,
  burdens: /** @type {string[]} */ ([]),
  history: /** @type {Array<{ role: 'user' | 'assistant', text: string }>} */ (
    []
  ),
  messages:
    /** @type {Array<{ role: 'user' | 'assistant' | 'system', text: string }>} */ (
      []
    ),
  /** @type {ThreadRecord[]} */
  threads: [],
  activeThreadId: "",
  activeThreadCreatedAt: Date.now(),
  historyExpanded: false,
  typingOpen: false,
  handsFree: false,
  chatbotId: null,
  stageReady: false,
  session: 0,
  busy: false,
  micActive: false,
  avatarTalking: false,
};

let config = null;
let chatbotPromise = null;
let bgPreloadStarted = false;
/** @type {{ finish: () => void, cancel: () => void } | null} */
let activeReveal = null;
let standbyTimer = null;

const persona = () => PERSONAS[state.personaId];
const sayAs = (text, options) => speak(text, persona().elevenVoiceId, options);
const tagged = (text, turn = state.turn) =>
  `[persona=${persona().name} mode=${state.mode} turn=${turn}] ${text}`;

const ambient = createAmbient({
  buttons: el.rainButtons,
  presetGrid: el.soundPresetGrid,
  slider: el.rainVolume,
  headphonesToggle: el.headphonesToggle,
  isUserSpeaking: () => state.micActive,
  isAvatarTalking: () => state.avatarTalking,
});

// ── Multi-Thread Local Storage Persistence ─────────────────────────────────
const PREFS_STORAGE_KEY = "sighspace_prefs_v1";

function savePrefs() {
  try {
    localStorage.setItem(
      PREFS_STORAGE_KEY,
      JSON.stringify({ personaId: state.personaId, mode: state.mode }),
    );
  } catch {
    /* ignore storage errors */
  }
}

function loadPrefs() {
  try {
    const raw = localStorage.getItem(PREFS_STORAGE_KEY);
    if (!raw) return;
    const saved = JSON.parse(raw);
    if (saved && typeof saved === "object") {
      if (PERSONAS[saved.personaId]) state.personaId = saved.personaId;
      if (MODE_LABELS[saved.mode]) state.mode = saved.mode;
    }
  } catch {
    /* ignore malformed prefs */
  }
}

function makeThreadId() {
  return `t_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

function formatStartTimeTitle(ts) {
  return new Date(ts).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function saveThreadsToStorage() {
  try {
    localStorage.setItem(
      THREADS_STORAGE_KEY,
      JSON.stringify({
        activeThreadId: state.activeThreadId,
        threads: state.threads.slice(0, MAX_THREADS),
      }),
    );
  } catch {
    /* ignore storage quota or privacy-mode errors */
  }
}

function persistActiveThread() {
  if (!state.activeThreadId) {
    state.activeThreadId = makeThreadId();
    state.activeThreadCreatedAt = Date.now();
  }
  const idx = state.threads.findIndex((t) => t.id === state.activeThreadId);
  const createdAt =
    state.threads[idx]?.createdAt ?? state.activeThreadCreatedAt ?? Date.now();
  state.activeThreadCreatedAt = createdAt;
  const record = {
    id: state.activeThreadId,
    title: formatStartTimeTitle(createdAt),
    createdAt,
    updatedAt: Date.now(),
    personaId: state.personaId,
    mode: state.mode,
    turn: state.turn,
    burdens: [...state.burdens],
    history: state.history.slice(-HISTORY_WINDOW),
    messages: state.messages.slice(-HISTORY_WINDOW * 2),
  };

  if (idx >= 0) {
    state.threads[idx] = record;
  } else if (state.messages.length > 0) {
    state.threads.unshift(record);
  }
  state.threads.sort((a, b) => b.updatedAt - a.updatedAt);
  if (state.threads.length > MAX_THREADS) {
    state.threads.length = MAX_THREADS;
  }
  saveThreadsToStorage();
  renderThreadList();
}

function loadThreadsFromStorage() {
  try {
    const raw = localStorage.getItem(THREADS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.threads)) {
        state.threads = parsed.threads.filter(
          (t) => t && typeof t.id === "string" && Array.isArray(t.messages),
        );
        const active =
          state.threads.find((t) => t.id === parsed.activeThreadId) ??
          state.threads[0];
        if (active) {
          applyThreadRecord(active);
          return;
        }
      }
    }

    // Migrate legacy single-session storage if present.
    const legacyRaw = localStorage.getItem(LEGACY_SESSION_KEY);
    if (legacyRaw) {
      const legacy = JSON.parse(legacyRaw);
      if (legacy && Array.isArray(legacy.messages) && legacy.messages.length) {
        const now = Date.now();
        const migrated = {
          id: makeThreadId(),
          title: formatStartTimeTitle(now),
          createdAt: now,
          updatedAt: now,
          personaId: PERSONAS[legacy.personaId] ? legacy.personaId : "aya",
          mode: MODE_LABELS[legacy.mode] ? legacy.mode : "vent",
          turn: typeof legacy.turn === "number" ? legacy.turn : 0,
          burdens: Array.isArray(legacy.burdens) ? legacy.burdens : [],
          history: Array.isArray(legacy.history) ? legacy.history : [],
          messages: legacy.messages,
        };
        state.threads = [migrated];
        applyThreadRecord(migrated);
        localStorage.removeItem(LEGACY_SESSION_KEY);
        saveThreadsToStorage();
        return;
      }
    }
  } catch {
    /* ignore malformed stored threads */
  }

  state.activeThreadId = makeThreadId();
  state.activeThreadCreatedAt = Date.now();
}

/** @param {ThreadRecord} thread */
function applyThreadRecord(thread) {
  state.activeThreadId = thread.id;
  state.activeThreadCreatedAt =
    typeof thread.createdAt === "number"
      ? thread.createdAt
      : typeof thread.updatedAt === "number"
        ? thread.updatedAt
        : Date.now();
  state.personaId = PERSONAS[thread.personaId] ? thread.personaId : "aya";
  state.mode = MODE_LABELS[thread.mode] ? thread.mode : "vent";
  state.turn = typeof thread.turn === "number" ? thread.turn : 0;
  state.burdens = Array.isArray(thread.burdens)
    ? thread.burdens.slice(0, MAX_BURDENS)
    : [];
  state.history = Array.isArray(thread.history) ? [...thread.history] : [];
  state.messages = Array.isArray(thread.messages) ? [...thread.messages] : [];
  state.historyExpanded = false;
}

function formatThreadTime(ts) {
  const diffMin = Math.max(0, Math.round((Date.now() - ts) / 60000));
  if (diffMin < 1) return "Just now";
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.round(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return new Date(ts).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
}

function renderThreadList() {
  if (!el.threadList) return;
  if (state.threads.length === 0) {
    const li = document.createElement("li");
    li.className = "thread-empty";
    li.textContent = "No saved conversations yet.";
    el.threadList.replaceChildren(li);
    return;
  }

  el.threadList.replaceChildren(
    ...state.threads.map((thread) => {
      const li = document.createElement("li");
      li.className = `thread-item${thread.id === state.activeThreadId ? " is-active" : ""}`;

      const mainBtn = document.createElement("button");
      mainBtn.type = "button";
      mainBtn.className = "thread-main";
      mainBtn.dataset.threadId = thread.id;

      const displayTitle = formatStartTimeTitle(
        thread.createdAt ?? thread.updatedAt ?? Date.now(),
      );
      const title = document.createElement("span");
      title.className = "thread-title";
      title.textContent = displayTitle;

      const meta = document.createElement("span");
      meta.className = "thread-meta";
      const pName = PERSONAS[thread.personaId]?.name ?? "Aya";
      meta.textContent = `${pName} · ${formatThreadTime(thread.updatedAt)}`;

      mainBtn.append(title, meta);

      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "thread-delete";
      delBtn.dataset.deleteThreadId = thread.id;
      delBtn.title = "Delete conversation";
      delBtn.setAttribute("aria-label", `Delete ${displayTitle}`);
      delBtn.textContent = "×";

      li.append(mainBtn, delBtn);
      return li;
    }),
  );
}

// ── Stage & Status Helpers ─────────────────────────────────────────────────
function showStageFailure(reason) {
  console.error(`SighSpace: ${reason}`);
  el.stageLoading.hidden = true;
  el.stageFailure.hidden = false;
  el.stageErrorText.textContent =
    "The booth isn't available right now. Please refresh to try again.";
}

function updateVoiceBadge() {
  el.voiceBadge.className = "pill pill-subtle";
  el.voiceBadge.textContent = elevenLabsEnabled()
    ? `ElevenLabs · ${persona().elevenVoiceLabel}`
    : "Perxona Voice";
}

function updateHeaderLabels() {
  el.activePersonaLabel.textContent = persona().name;
  el.activeModeLabel.textContent = MODE_LABELS[state.mode];
}

function updatePersonaStatusBadge(personaId, status) {
  const badge = document.querySelector(`[data-persona-status="${personaId}"]`);
  if (!badge) return;
  badge.setAttribute("data-status", status);
  if (status === "ready") badge.textContent = "Ready";
  else if (status === "loading") badge.textContent = "Loading…";
  else if (status === "failed") badge.textContent = "On click";
  else badge.textContent = "Standby";
}

function syncAllPersonaBadges() {
  for (const id of Object.keys(PERSONAS)) {
    updatePersonaStatusBadge(id, getPersonaStatus(id));
  }
}

function startBackgroundPreloadOnce() {
  if (bgPreloadStarted || !config) return;
  bgPreloadStarted = true;
  preloadBackgroundPersonas(
    config.connectKey,
    PERSONAS,
    state.personaId,
    updatePersonaStatusBadge,
  );
}

function setChatStatus(message = "") {
  if (!message) {
    el.chatStatus.hidden = true;
    el.chatStatus.textContent = "";
    return;
  }
  el.chatStatus.textContent = message;
  el.chatStatus.hidden = false;
}

/** Synchronously kicks off gesture-gated audio unlocks. */
function kickGestureAudio() {
  unlockAudio();
  ambient.ensureStarted().catch(() => {});
}

function bargeIn() {
  activeReveal?.finish();
  interruptActive();
  setAvatarTalking(false);
}

async function ensureChatbotId() {
  if (state.chatbotId) return state.chatbotId;
  if (!chatbotPromise) {
    chatbotPromise = ensureChatbot(config.appManagedChatbotPrefix)
      .then((id) => {
        state.chatbotId = id;
        return id;
      })
      .finally(() => {
        chatbotPromise = null;
      });
  }
  return chatbotPromise;
}

async function ensureStageAndSession() {
  if (!config) throw new Error("Booth is still connecting.");
  if (!state.stageReady) {
    await initPersona(config.connectKey, persona());
    state.stageReady = true;
    el.stageLoading.hidden = true;
    syncAllPersonaBadges();
  }
  await ensureChatbotId();
}

// ── Single-Bubble Foreground + Expandable History + Word Reveal ────────────
function scrollSingleBubble() {
  if (el.singleBubbleWrap) {
    el.singleBubbleWrap.scrollTop = el.singleBubbleWrap.scrollHeight;
  }
}

function autoResizeInput() {
  if (!el.ventInput) return;
  el.ventInput.style.height = "auto";
  const nextHeight = Math.min(el.ventInput.scrollHeight, 112);
  el.ventInput.style.height = `${nextHeight}px`;
  el.ventInput.style.overflowY =
    el.ventInput.scrollHeight > 112 ? "auto" : "hidden";
}

function renderChatDock({ keepLiveBubble = false } = {}) {
  const total = state.messages.length;
  if (total === 0) {
    el.latestWelcome.hidden = false;
    el.latestBubble.hidden = true;
    el.latestBubble.textContent = "";
    if (el.expandHistoryBtn) el.expandHistoryBtn.hidden = true;
    el.chatLog.hidden = true;
    el.chatLog.replaceChildren();
    return;
  }

  el.latestWelcome.hidden = true;
  if (!keepLiveBubble) {
    const last = state.messages[total - 1];
    el.latestBubble.hidden = false;
    el.latestBubble.className = `latest-bubble is-${last.role}${last.text === "…" ? " is-typing" : ""}`;
    el.latestBubble.textContent = last.text;
    scrollSingleBubble();
  }

  const earlier = state.messages.slice(0, -1);
  if (el.expandHistoryBtn) {
    if (earlier.length === 0) {
      el.expandHistoryBtn.hidden = true;
      state.historyExpanded = false;
    } else {
      el.expandHistoryBtn.hidden = false;
      el.expandHistoryBtn.setAttribute(
        "aria-expanded",
        String(state.historyExpanded),
      );
      el.expandHistoryBtn.textContent = state.historyExpanded
        ? "↓ Collapse earlier"
        : `↑ Earlier (${earlier.length})`;
    }
  }

  if (state.historyExpanded && earlier.length > 0) {
    el.chatLog.replaceChildren(
      ...earlier.map((m) => {
        const li = document.createElement("li");
        li.className = `msg msg--${m.role}`;
        li.textContent = m.text;
        return li;
      }),
    );
    el.chatLog.hidden = false;
    el.chatLog.scrollTop = el.chatLog.scrollHeight;
  } else {
    el.chatLog.hidden = true;
  }
}

/**
 * Reveals `fullText` word-by-word inside `targetEl`, paced to `durationMs`
 * (or ~320ms/word when duration is unknown).
 * @param {HTMLElement} targetEl
 * @param {string} fullText
 * @param {number | null | undefined} durationMs
 * @param {() => void} [onComplete]
 */
function startWordReveal(targetEl, fullText, durationMs, onComplete) {
  activeReveal?.cancel();

  const tokens = fullText.match(/\S+\s*/g) ?? [fullText];
  const weights = tokens.map((tok) => {
    const base = Math.max(1, tok.trim().length);
    if (/[.!?]\s*$/.test(tok)) return base + 7;
    if (/[,;:]\s*$/.test(tok)) return base + 3;
    return base;
  });
  const totalWeight = weights.reduce((a, b) => a + b, 0);
  const totalMs = durationMs
    ? Math.max(550, durationMs * 0.92)
    : Math.max(800, tokens.length * 320);

  targetEl.className = "latest-bubble is-assistant";
  targetEl.hidden = false;
  targetEl.replaceChildren();

  let index = 0;
  let timer = null;
  let done = false;

  const finish = () => {
    if (done) return;
    done = true;
    if (timer !== null) clearTimeout(timer);
    targetEl.textContent = fullText;
    scrollSingleBubble();
    if (activeReveal === handle) activeReveal = null;
    onComplete?.();
  };

  const cancel = () => {
    if (done) return;
    done = true;
    if (timer !== null) clearTimeout(timer);
    if (activeReveal === handle) activeReveal = null;
  };

  const step = () => {
    if (done) return;
    if (index >= tokens.length) {
      finish();
      return;
    }
    const span = document.createElement("span");
    span.className = "word-token";
    span.textContent = tokens[index];
    targetEl.append(span);
    scrollSingleBubble();

    const delay = (weights[index] / totalWeight) * totalMs;
    index += 1;
    timer = window.setTimeout(step, Math.max(45, delay));
  };

  const handle = { finish, cancel };
  activeReveal = handle;
  step();
  return handle;
}

el.expandHistoryBtn?.addEventListener("click", () => {
  state.historyExpanded = !state.historyExpanded;
  renderChatDock({ keepLiveBubble: Boolean(activeReveal) });
});

// ── Immediate Greeting & Restored-Message Replay ───────────────────────────
const afterGreetingReveal = () => {
  if (!state.avatarTalking) startBackgroundPreloadOnce();
};

async function replayLatestAssistantLine(line) {
  if (!state.stageReady) return;
  const session = state.session;
  renderChatDock();
  el.latestBubble.hidden = false;
  el.latestBubble.className = "latest-bubble is-assistant is-typing";
  el.latestBubble.textContent = "…";

  let revealed = false;
  try {
    await sayAs(line, {
      cache: true,
      onVoiceStart: (info) => {
        if (session !== state.session) return;
        revealed = true;
        startWordReveal(
          el.latestBubble,
          line,
          info?.durationMs,
          afterGreetingReveal,
        );
      },
    });
  } catch (err) {
    console.warn("Resume line voice skipped:", err);
  } finally {
    if (session === state.session && !revealed) {
      renderChatDock();
      startBackgroundPreloadOnce();
    }
  }
}

async function speakOpener(opener) {
  if (state.turn > 0 || !state.stageReady) return;
  const session = state.session;
  const openerMsg = { role: /** @type {const} */ ("assistant"), text: "…" };
  state.messages = [openerMsg];
  state.history = [
    {
      role: "assistant",
      text: JSON.stringify({
        reply: opener,
        emotion: "caring",
        intensity: "neutral",
        burden_tag: "",
      }),
    },
  ];
  renderChatDock();

  let revealed = false;
  try {
    await sayAs(opener, {
      cache: true,
      onVoiceStart: (info) => {
        if (session !== state.session || state.turn > 0) return;
        revealed = true;
        openerMsg.text = opener;
        startWordReveal(
          el.latestBubble,
          opener,
          info?.durationMs,
          afterGreetingReveal,
        );
      },
    });
  } catch (err) {
    console.warn("Opener voice skipped:", err);
  } finally {
    if (session === state.session && state.turn === 0) {
      openerMsg.text = opener;
      if (!revealed) {
        renderChatDock();
        startBackgroundPreloadOnce();
      }
      persistActiveThread();
    } else if (!revealed) {
      startBackgroundPreloadOnce();
    }
  }
}

/**
 * Starts the foreground avatar's greeting immediately once it reaches Ready
 * (replaying the latest assistant line on restored chats, or speaking a random
 * opener on new chats). Background preloading of the standby avatar starts
 * only after this greeting completes.
 */
async function startBootGreeting() {
  // Ensure first real interaction unlocks audio if autoplay was restricted.
  const unlockOnGesture = () => {
    window.removeEventListener("pointerdown", unlockOnGesture, { capture: true });
    window.removeEventListener("keydown", unlockOnGesture, { capture: true });
    kickGestureAudio();
  };
  window.addEventListener("pointerdown", unlockOnGesture, { capture: true });
  window.addEventListener("keydown", unlockOnGesture, { capture: true });

  await Promise.race([
    unlockAudio(),
    new Promise((resolve) => setTimeout(resolve, 150)),
  ]);

  const lastAssistant = [...state.messages]
    .reverse()
    .find((m) => m.role === "assistant" && m.text.trim() && m.text !== "…");
  if (lastAssistant) {
    await replayLatestAssistantLine(lastAssistant.text);
  } else {
    await speakOpener(pickRandomOpening(persona()));
  }
}

// ── Burdens ────────────────────────────────────────────────────────────────
function renderBurdens() {
  if (state.burdens.length === 0) {
    const span = document.createElement("span");
    span.className = "burden-empty";
    span.textContent = EMPTY_BURDENS_TEXT;
    el.burdenChips.replaceChildren(span);
    el.burdenCount.textContent = "Nothing yet";
    el.menuBurdenBadge.hidden = true;
    el.menuBurdenBadge.textContent = "0";
  } else {
    el.burdenChips.replaceChildren(
      ...state.burdens.map((b) => {
        const span = document.createElement("span");
        span.className = "burden-chip";
        span.textContent = b;
        return span;
      }),
    );
    const n = state.burdens.length;
    el.burdenCount.textContent = `${n} item${n === 1 ? "" : "s"}`;
    el.menuBurdenBadge.textContent = String(n);
    el.menuBurdenBadge.hidden = false;
  }
}

function addBurdenChip(tag) {
  const normalized = tag?.trim();
  if (!normalized || state.burdens.length >= MAX_BURDENS) return;
  const lower = normalized.toLowerCase();
  if (state.burdens.some((b) => b.toLowerCase() === lower)) return;
  state.burdens.push(normalized);
  renderBurdens();
}

function setControlsBusy(busy) {
  state.busy = busy;
  for (const control of [el.ventInput, el.sendBtn]) {
    if (control) control.disabled = busy;
  }
}

// ── Drawers (History & Space Settings) ─────────────────────────────────────
function openMenu() {
  closeHistoryDrawer();
  el.menuBackdrop.hidden = false;
  el.menuDrawer.hidden = false;
  el.menuBtn.setAttribute("aria-expanded", "true");
  el.menuCloseBtn?.focus();
}

function closeMenu() {
  if (el.menuDrawer.hidden) return;
  el.menuBackdrop.hidden = true;
  el.menuDrawer.hidden = true;
  el.menuBtn.setAttribute("aria-expanded", "false");
  el.menuBtn?.focus();
}

function openHistoryDrawer() {
  closeMenu();
  renderThreadList();
  el.historyBackdrop.hidden = false;
  el.historyDrawer.hidden = false;
  el.historyBtn?.setAttribute("aria-expanded", "true");
  el.historyCloseBtn?.focus();
}

function closeHistoryDrawer() {
  if (!el.historyDrawer || el.historyDrawer.hidden) return;
  el.historyBackdrop.hidden = true;
  el.historyDrawer.hidden = true;
  el.historyBtn?.setAttribute("aria-expanded", "false");
  el.historyBtn?.focus();
}

el.menuBtn.addEventListener("click", () => {
  if (el.menuDrawer.hidden) openMenu();
  else closeMenu();
});
el.menuCloseBtn.addEventListener("click", closeMenu);
el.menuBackdrop.addEventListener("click", closeMenu);

el.historyBtn?.addEventListener("click", () => {
  if (el.historyDrawer?.hidden) openHistoryDrawer();
  else closeHistoryDrawer();
});
el.historyCloseBtn?.addEventListener("click", closeHistoryDrawer);
el.historyBackdrop?.addEventListener("click", closeHistoryDrawer);

window.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    if (!el.menuDrawer.hidden) closeMenu();
    if (el.historyDrawer && !el.historyDrawer.hidden) closeHistoryDrawer();
  }
});

// ── Settings & Thread Switching ────────────────────────────────────────────
function selectIn(grid, selected) {
  for (const btn of grid.querySelectorAll("button")) {
    btn.classList.toggle("is-selected", btn === selected);
  }
}

function syncSettingsSelections() {
  const personaBtn = el.personaGrid?.querySelector(
    `[data-persona="${state.personaId}"]`,
  );
  if (personaBtn) selectIn(el.personaGrid, personaBtn);
  const modeBtn = el.modeGrid?.querySelector(`[data-mode="${state.mode}"]`);
  if (modeBtn) selectIn(el.modeGrid, modeBtn);
}

async function switchToPersona(id, { speakOnEmpty = true } = {}) {
  if (!PERSONAS[id] || !config) return;
  state.personaId = id;
  syncSettingsSelections();
  updateHeaderLabels();
  updateVoiceBadge();

  if (isPersonaReady(id)) {
    setActivePersona(id);
    await unlockPersonaAudio(id);
    state.stageReady = true;
    el.stageLoading.hidden = true;
    syncAllPersonaBadges();
    if (speakOnEmpty && state.turn === 0) {
      await speakOpener(pickRandomOpening(persona()));
    }
    maybeScheduleStandby(300);
    return;
  }

  state.stageReady = false;
  el.stageLoadingText.textContent = `Inviting ${persona().name} into the booth…`;
  el.stageLoading.hidden = false;
  updatePersonaStatusBadge(id, "loading");

  try {
    await initPersona(config.connectKey, persona());
    if (state.personaId !== id) return;
    setActivePersona(id);
    await unlockPersonaAudio(id);
    state.stageReady = true;
    el.stageLoading.hidden = true;
    syncAllPersonaBadges();
    if (speakOnEmpty && state.turn === 0) {
      await speakOpener(pickRandomOpening(persona()));
    }
    maybeScheduleStandby(300);
  } catch (err) {
    if (state.personaId !== id) return;
    syncAllPersonaBadges();
    showStageFailure(err.message);
  }
}

el.personaGrid.addEventListener("click", async (e) => {
  const btn = /** @type {HTMLElement | null} */ (
    e.target instanceof Element ? e.target.closest("[data-persona]") : null
  );
  const id = btn?.dataset.persona;
  if (!PERSONAS[id] || id === state.personaId || !config) return;

  kickGestureAudio();
  closeMenu();
  stopListeningForSwitch();
  bargeIn();

  await switchToPersona(id, { speakOnEmpty: true });
  savePrefs();
  persistActiveThread();
});

el.modeGrid.addEventListener("click", (e) => {
  const btn = /** @type {HTMLElement | null} */ (
    e.target instanceof Element ? e.target.closest("[data-mode]") : null
  );
  if (!MODE_LABELS[btn?.dataset.mode]) return;
  state.mode = btn.dataset.mode;
  selectIn(el.modeGrid, btn);
  updateHeaderLabels();
  savePrefs();
  persistActiveThread();
});

el.threadList?.addEventListener("click", async (e) => {
  const target = e.target instanceof Element ? e.target : null;
  const delId = target?.closest("[data-delete-thread-id]")?.getAttribute(
    "data-delete-thread-id",
  );
  if (delId) {
    state.threads = state.threads.filter((t) => t.id !== delId);
    if (delId === state.activeThreadId) {
      if (state.threads[0]) {
        const next = state.threads[0];
        applyThreadRecord(next);
        saveThreadsToStorage();
        syncSettingsSelections();
        updateHeaderLabels();
        updateVoiceBadge();
        renderBurdens();
        renderChatDock();
        renderThreadList();
        await switchToPersona(state.personaId, { speakOnEmpty: false });
      } else {
        saveThreadsToStorage();
        startNewChat();
      }
    } else {
      saveThreadsToStorage();
      renderThreadList();
    }
    return;
  }

  const threadId = target?.closest("[data-thread-id]")?.getAttribute(
    "data-thread-id",
  );
  if (!threadId || threadId === state.activeThreadId) return;
  const found = state.threads.find((t) => t.id === threadId);
  if (!found) return;

  kickGestureAudio();
  closeHistoryDrawer();
  stopListeningForSwitch();
  bargeIn();

  const prevPersona = state.personaId;
  applyThreadRecord(found);
  syncSettingsSelections();
  updateHeaderLabels();
  updateVoiceBadge();
  renderBurdens();
  renderChatDock();
  renderThreadList();

  if (state.personaId !== prevPersona) {
    await switchToPersona(state.personaId, { speakOnEmpty: false });
  }
});

// ── Venting ────────────────────────────────────────────────────────────────
function beginPendingAssistantTurn(userText) {
  if (userText) state.messages.push({ role: "user", text: userText });
  const assistantMsg = { role: /** @type {const} */ ("assistant"), text: "…" };
  state.messages.push(assistantMsg);
  renderChatDock();

  return {
    reveal(replyText, durationMs) {
      assistantMsg.text = replyText;
      startWordReveal(el.latestBubble, replyText, durationMs);
    },
    discard() {
      activeReveal?.cancel();
      if (state.messages[state.messages.length - 1] === assistantMsg) {
        state.messages.pop();
      }
      renderChatDock();
    },
  };
}

async function submitVent(rawText) {
  const text = rawText.trim();
  if (!text || state.busy) return;

  kickGestureAudio();
  if (state.avatarTalking) bargeIn();
  setChatStatus("");
  if (el.ventInput) {
    el.ventInput.value = "";
    autoResizeInput();
  }

  const bubble = beginPendingAssistantTurn(text);
  state.turn += 1;
  setControlsBusy(true);
  setActiveThinking(true);
  state.history.push({ role: "user", text: tagged(text) });

  try {
    await ensureStageAndSession();
    const raw = await askCompanion(
      state.chatbotId,
      state.history.slice(-HISTORY_WINDOW),
    );
    state.history.push({ role: "assistant", text: raw });
    const parsed = parseCompanionReply(raw);
    setActiveThinking(false);

    let revealed = false;
    await sayAs(parsed.reply, {
      emotion: parsed.emotion,
      intensity: parsed.intensity,
      onVoiceStart: (info) => {
        revealed = true;
        bubble.reveal(parsed.reply, info?.durationMs);
        addBurdenChip(parsed.burdenTag);
        persistActiveThread();
      },
    });
    if (!revealed) {
      bubble.reveal(parsed.reply, null);
      addBurdenChip(parsed.burdenTag);
      persistActiveThread();
    }
  } catch (err) {
    setActiveThinking(false);
    state.history.pop();
    bubble.discard();
    const message = failMessage(err, config?.subscriptionUrl);
    setChatStatus(message);
  } finally {
    setControlsBusy(false);
    startBackgroundPreloadOnce();
    if (state.typingOpen) el.ventInput?.focus();
    else maybeScheduleStandby(350);
  }
}

el.ventForm.addEventListener("submit", (e) => {
  e.preventDefault();
  kickGestureAudio();
  submitVent(el.ventInput?.value ?? "");
});

el.ventInput?.addEventListener("input", autoResizeInput);

el.ventInput?.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    kickGestureAudio();
    submitVent(el.ventInput?.value ?? "");
  }
});

el.typeToggleBtn?.addEventListener("click", () => {
  state.typingOpen = !state.typingOpen;
  el.ventForm.hidden = !state.typingOpen;
  el.typeToggleBtn?.setAttribute("aria-expanded", String(state.typingOpen));
  if (state.typingOpen) {
    clearStandbyTimer();
    if (activeRecognition) activeRecognition.stop();
    autoResizeInput();
    el.ventInput?.focus();
  } else {
    maybeScheduleStandby(250);
  }
});

function setAvatarTalking(talking) {
  state.avatarTalking = talking;
  if (el.interruptBtn) el.interruptBtn.hidden = !talking;
  ambient.syncGain();
  syncMicUI();
}

el.interruptBtn?.addEventListener("click", () => {
  bargeIn();
  maybeScheduleStandby(250);
});

onPerformanceChange({
  onStart: () => {
    setAvatarTalking(true);
    if (state.handsFree && ambient.isHeadphonesMode()) {
      maybeScheduleStandby(150);
    }
  },
  onFinished: () => {
    activeReveal?.finish();
    setAvatarTalking(false);
    startBackgroundPreloadOnce();
    maybeScheduleStandby(350);
  },
});

// Allow instant Spacebar barge-in while the avatar is speaking.
window.addEventListener("keydown", (e) => {
  if (e.code !== "Space" || e.repeat || !state.avatarTalking) return;
  const target = e.target instanceof Element ? e.target : null;
  if (target?.closest("input, textarea, button, select, [contenteditable]")) {
    return;
  }
  e.preventDefault();
  kickGestureAudio();
  bargeIn();
  if (SpeechRecognition) {
    state.handsFree = true;
    startRecognition();
  }
});

// ── Always-Standby ASR Voice Input + Voice Barge-In ────────────────────────
const SpeechRecognition =
  /** @type {any} */ (window).SpeechRecognition ||
  /** @type {any} */ (window).webkitSpeechRecognition;
let activeRecognition = null;

function clearStandbyTimer() {
  if (standbyTimer !== null) {
    clearTimeout(standbyTimer);
    standbyTimer = null;
  }
}

function stopListeningForSwitch() {
  clearStandbyTimer();
  if (activeRecognition) {
    try {
      activeRecognition.abort?.();
    } catch {
      activeRecognition.stop();
    }
    activeRecognition = null;
  }
  setListening(false);
}

function syncMicUI() {
  if (!el.micBtn || !el.micLabel) return;
  el.micBtn.classList.toggle("btn-listening", state.micActive);
  el.micBtn.classList.toggle(
    "btn-standby",
    !state.micActive && state.handsFree,
  );

  if (state.micActive) {
    el.micLabel.textContent = "Listening…";
    el.micBtn.setAttribute("aria-label", "Pause microphone");
    el.micBtn.setAttribute("title", "Listening — tap to pause mic");
  } else if (state.handsFree) {
    el.micLabel.textContent = state.avatarTalking ? "Standby" : "Resuming…";
    el.micBtn.setAttribute("aria-label", "Pause hands-free microphone");
    el.micBtn.setAttribute("title", "Always-standby active — tap to pause");
  } else {
    el.micLabel.textContent = "Tap to speak";
    el.micBtn.setAttribute("aria-label", "Start hands-free speaking");
    el.micBtn.setAttribute("title", "Tap once for always-standby speaking");
  }
}

function setListening(listening) {
  state.micActive = listening;
  setActiveListening(listening);
  ambient.syncGain();
  syncMicUI();
  if (!listening && el.asrInterim) {
    el.asrInterim.hidden = true;
    el.asrInterim.textContent = "";
  }
}

function canListenNow() {
  return (
    Boolean(SpeechRecognition) &&
    state.handsFree &&
    !state.micActive &&
    !activeRecognition &&
    (!state.avatarTalking || ambient.isHeadphonesMode()) &&
    !state.busy &&
    !state.typingOpen
  );
}

function maybeScheduleStandby(delayMs = 300) {
  clearStandbyTimer();
  if (!canListenNow()) {
    syncMicUI();
    return;
  }
  standbyTimer = window.setTimeout(() => {
    standbyTimer = null;
    startRecognition();
  }, delayMs);
}

function startRecognition() {
  if (
    !SpeechRecognition ||
    activeRecognition ||
    (state.avatarTalking && !ambient.isHeadphonesMode()) ||
    state.busy
  ) {
    return;
  }

  const rec = new SpeechRecognition();
  rec.lang = "en-US";
  rec.interimResults = true;
  rec.maxAlternatives = 1;
  activeRecognition = rec;
  let finalTranscript = "";
  let fatalError = false;
  setListening(true);

  rec.onresult = (event) => {
    let interim = "";
    for (let i = event.resultIndex; i < event.results.length; i++) {
      const t = event.results[i][0].transcript;
      if (event.results[i].isFinal) finalTranscript += `${t} `;
      else interim += t;
    }
    const preview = `${finalTranscript}${interim}`.trim();
    if (state.avatarTalking && preview.length >= 2) {
      bargeIn();
    }
    if (el.asrInterim) {
      el.asrInterim.textContent = preview;
      el.asrInterim.hidden = !preview;
    }
  };

  rec.onerror = (event) => {
    if (
      event.error === "not-allowed" ||
      event.error === "service-not-allowed" ||
      event.error === "audio-capture"
    ) {
      fatalError = true;
      state.handsFree = false;
      setChatStatus(
        "Microphone access is blocked. Check browser permissions or tap ⌨ to type.",
      );
    }
  };

  rec.onend = () => {
    activeRecognition = null;
    setListening(false);
    const spoken = finalTranscript.trim();
    if (spoken) {
      submitVent(spoken);
    } else if (!fatalError) {
      maybeScheduleStandby(260);
    }
  };

  try {
    rec.start();
    ambient.refreshAudioDevices();
  } catch {
    activeRecognition = null;
    setListening(false);
  }
}

if (!SpeechRecognition) {
  if (el.micBtn) el.micBtn.hidden = true;
  state.typingOpen = true;
  el.ventForm.hidden = false;
} else {
  el.micBtn?.addEventListener("click", () => {
    kickGestureAudio();
    setChatStatus("");

    if (activeRecognition || state.handsFree) {
      if (state.avatarTalking) {
        bargeIn();
        state.handsFree = true;
        startRecognition();
        return;
      }
      state.handsFree = false;
      clearStandbyTimer();
      activeRecognition?.stop();
      syncMicUI();
      return;
    }

    if (state.typingOpen) {
      state.typingOpen = false;
      el.ventForm.hidden = true;
      el.typeToggleBtn?.setAttribute("aria-expanded", "false");
    }
    state.handsFree = true;
    bargeIn();
    startRecognition();
  });
}

// ── New Chat / Reset ───────────────────────────────────────────────────────
function startNewChat() {
  kickGestureAudio();
  closeMenu();
  closeHistoryDrawer();
  stopListeningForSwitch();
  bargeIn();
  setActiveThinking(false);

  state.session += 1;
  state.activeThreadId = makeThreadId();
  state.activeThreadCreatedAt = Date.now();
  state.turn = 0;
  state.burdens = [];
  state.history = [];
  state.messages = [];
  state.historyExpanded = false;

  setChatStatus("");
  renderBurdens();
  renderThreadList();
  setControlsBusy(false);

  if (state.stageReady) {
    speakOpener(pickRandomOpening(persona()));
  } else {
    renderChatDock();
  }
  maybeScheduleStandby(350);
}

for (const btn of [
  el.newChatBtn,
  el.sidebarNewChatBtn,
  el.menuResetBtn,
]) {
  btn?.addEventListener("click", startNewChat);
}

// ── Boot ───────────────────────────────────────────────────────────────────
(async function boot() {
  loadPrefs();
  loadThreadsFromStorage();
  syncSettingsSelections();
  updateHeaderLabels();
  renderBurdens();
  renderChatDock();
  renderThreadList();
  syncMicUI();

  try {
    const [cfg, { connect_key }] = await Promise.all([
      request("/api/config"),
      request("/api/connect-key"),
    ]);
    config = { ...cfg, connectKey: connect_key };
    setElevenLabsEnabled(config.elevenlabs);
    updateVoiceBadge();

    if (config.mock) {
      showStageFailure("Mock mode cannot run the 3D presenter.");
      return;
    }

    await loadPresenterEngine(config.presenterUrl);

    const activeId = state.personaId;
    el.stageLoadingText.textContent = `Inviting ${persona().name} into the booth…`;
    updatePersonaStatusBadge(activeId, "loading");
    await initPersona(config.connectKey, persona());

    if (state.personaId === activeId) {
      setActivePersona(activeId);
      state.stageReady = true;
      el.stageLoading.hidden = true;
      updatePersonaStatusBadge(activeId, "ready");
      startBootGreeting();
    }
  } catch (err) {
    showStageFailure(err.message);
  }
})();
