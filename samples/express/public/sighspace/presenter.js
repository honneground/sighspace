// Dual <sv-presenter> controller: loads the engine, brings the active persona
// on stage, preloads the standby persona in the background, and switches between
// them without cold-start delay (with automatic fallback to a shared stage).

/** @typedef {import('@perxona/presenter-types').IPresentationWidget} PresenterWidget */
/** @typedef {import('@perxona/presenter-types').PresenterStatusEvent} PresenterStatusEvent */

import { SCENE_ID } from "./config.js";

const READY_TIMEOUT_MS = 20_000;
const BG_PRELOAD_TIMEOUT_MS = 12_000;
// How long to wait for a queued line to actually start playing.
const START_TIMEOUT_MS = 3_000;
const BG_PRELOAD_DELAY_MS = 600;

/** @typedef {HTMLElement & PresenterWidget} PresenterElement */
/** @typedef {'idle' | 'loading' | 'ready' | 'failed'} PersonaStageStatus */

const waitMs = (ms) => new Promise((r) => setTimeout(r, ms));

// The engine runs with this page's full rights: Perxona's CDN over https, or
// a build you serve locally. Your own CDN? Add its exact host to this list.
// Going live? Drop ...LOCAL_HOSTS, so the page never runs code from a
// visitor's own machine.
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1"]);
const ALLOWED_PRESENTER_HOSTS = new Set(["cdn.perxona.ai", ...LOCAL_HOSTS]);

/**
 * The presenter URL, resolved; throws unless it may load the engine.
 * @param {string} raw
 * @returns {string}
 */
function requireTrustedPresenterUrl(raw) {
  const url = new URL(raw, document.baseURI);
  const { hostname, protocol } = url;
  const refused = `Refusing the presenter engine from ${protocol}//${hostname}`;
  if (!ALLOWED_PRESENTER_HOSTS.has(hostname))
    throw new Error(`${refused}: add its host to ALLOWED_PRESENTER_HOSTS`);
  const local = LOCAL_HOSTS.has(hostname) && protocol === "http:";
  if (protocol !== "https:" && !local)
    throw new Error(`${refused}: it must load over https`);
  return url.href;
}

/**
 * @type {Map<string, {
 *   el: PresenterElement,
 *   status: PersonaStageStatus,
 *   promise: Promise<void> | null,
 *   dedicatedFailed: boolean,
 *   audioUnlocked: boolean,
 * }>}
 */
const registry = new Map();
let activePersonaId = "aya";
let primaryPersonaId = "aya";

for (const el of /** @type {NodeListOf<PresenterElement>} */ (
  document.querySelectorAll("sv-presenter[data-persona]")
)) {
  const id = el.dataset.persona;
  if (!id) continue;
  registry.set(id, {
    el,
    status: "idle",
    promise: null,
    dedicatedFailed: false,
    audioUnlocked: false,
  });
}

function getEntry(personaId = activePersonaId) {
  return registry.get(personaId);
}

/** @returns {PresenterElement | undefined} */
export function getActivePresenter() {
  return getEntry(activePersonaId)?.el;
}

export function getActivePersonaId() {
  return activePersonaId;
}

/** @returns {PersonaStageStatus} */
export function getPersonaStatus(personaId) {
  return getEntry(personaId)?.status ?? "idle";
}

export function isPersonaReady(personaId) {
  return getPersonaStatus(personaId) === "ready";
}

/** Injects the engine script and waits for <sv-presenter> to register. */
export async function loadPresenterEngine(url) {
  const src = requireTrustedPresenterUrl(url);
  await new Promise((resolve, reject) => {
    const script = Object.assign(document.createElement("script"), {
      type: "module",
      src,
      onload: resolve,
      onerror: () => reject(new Error(`Presenter failed to load: ${url}`)),
    });
    document.head.append(script);
  });
  await Promise.race([
    customElements.whenDefined("sv-presenter"),
    waitMs(READY_TIMEOUT_MS).then(() => {
      throw new Error("sv-presenter element did not register in time");
    }),
  ]);
}

/**
 * Resolves on the next PRESENTER_STATUS Ready on `target`, rejects on Failed or timeout.
 * Subscribe before the call that triggers it, or the event can be missed.
 * @param {PresenterElement} target
 * @param {number} timeoutMs
 */
function waitForNextReady(target, timeoutMs) {
  let timer;
  let onStatus;
  const promise = new Promise((resolve, reject) => {
    onStatus = (/** @type {CustomEvent<PresenterStatusEvent>} */ e) => {
      const status = e.detail?.status;
      if (status !== "Ready" && status !== "Failed") return;
      cancel();
      if (status === "Ready") resolve();
      else reject(new Error(e.detail?.message || "Presenter stage failed"));
    };
    timer = setTimeout(() => {
      cancel();
      reject(new Error(`Presenter not ready after ${timeoutMs}ms`));
    }, timeoutMs);
    target.addEventListener("PRESENTER_STATUS", onStatus);
  });
  function cancel() {
    clearTimeout(timer);
    target.removeEventListener("PRESENTER_STATUS", onStatus);
  }
  return { promise, cancel };
}

/**
 * @param {PresenterElement} target
 * @param {string} connectKey
 * @param {{ id: string, avatarId: string, fallbackVoiceId: string }} persona
 * @param {number} timeoutMs
 */
async function initStageOnElement(
  target,
  connectKey,
  persona,
  timeoutMs = READY_TIMEOUT_MS,
) {
  const ready = waitForNextReady(target, timeoutMs);
  try {
    await Promise.all([
      ready.promise,
      target.initializeWithConnectKey(connectKey, {
        avatarId: persona.avatarId,
        sceneId: SCENE_ID,
        voiceId: persona.fallbackVoiceId,
      }),
    ]);
  } catch (err) {
    ready.cancel();
    throw err;
  }
  target.updateCameraAngle?.(
    /** @type {import('@perxona/presenter-types').CameraAngle} */ ("halfbody"),
  );
}

/**
 * Finds an existing working <sv-presenter> element to share when a secondary
 * element cannot allocate its own WebGL stage.
 * @param {string} excludeId
 */
function findWorkingFallbackElement(excludeId) {
  const primary = getEntry(primaryPersonaId);
  if (primary && primaryPersonaId !== excludeId && primary.status === "ready") {
    return primary.el;
  }
  for (const [id, other] of registry.entries()) {
    if (id !== excludeId && other.status === "ready") return other.el;
  }
  return null;
}

/**
 * Reassigns `personaId` onto `sharedEl` and marks any previous owner idle so
 * only one persona claims that DOM element as ready at a time.
 * @param {string} personaId
 * @param {PresenterElement} sharedEl
 */
function assignSharedElement(personaId, sharedEl) {
  for (const [otherId, other] of registry.entries()) {
    if (otherId !== personaId && other.el === sharedEl) {
      other.status = "idle";
      other.promise = null;
    }
  }
  const entry = getEntry(personaId);
  if (entry) entry.el = sharedEl;
}

/**
 * Idempotently brings `persona` on its dedicated <sv-presenter> stage.
 * Falls back immediately to a working stage element if the secondary element
 * failed earlier or fails while initializing.
 * @param {string} connectKey
 * @param {{ id: string, avatarId: string, fallbackVoiceId: string }} persona
 * @param {{ allowFallback?: boolean, timeoutMs?: number }} [options]
 */
export async function initPersona(
  connectKey,
  persona,
  { allowFallback = true, timeoutMs = READY_TIMEOUT_MS } = {},
) {
  const entry = getEntry(persona.id);
  if (!entry) throw new Error(`Missing <sv-presenter> for ${persona.id}`);
  if (entry.status === "ready") return;

  if (entry.status === "loading" && entry.promise) {
    try {
      await entry.promise;
      return;
    } catch (err) {
      if (!allowFallback) throw err;
      // In-flight background preload failed: fall through immediately to fallback.
    }
  }

  const sharedFallback = allowFallback
    ? findWorkingFallbackElement(persona.id)
    : null;

  // If the dedicated element already failed once, skip straight to the working
  // shared stage instead of waiting for another timeout.
  if (entry.dedicatedFailed && sharedFallback) {
    entry.status = "loading";
    const task = (async () => {
      assignSharedElement(persona.id, sharedFallback);
      await initStageOnElement(sharedFallback, connectKey, persona, timeoutMs);
      entry.status = "ready";
    })();
    entry.promise = task.finally(() => {
      entry.promise = null;
    });
    return entry.promise;
  }

  entry.status = "loading";
  const task = (async () => {
    try {
      await initStageOnElement(entry.el, connectKey, persona, timeoutMs);
      entry.status = "ready";
    } catch (err) {
      const fallbackEl = allowFallback
        ? findWorkingFallbackElement(persona.id)
        : null;
      if (!fallbackEl) {
        entry.dedicatedFailed = true;
        entry.status = "failed";
        throw err;
      }
      console.warn(
        `Dedicated stage for ${persona.id} failed; reusing primary stage:`,
        err,
      );
      entry.dedicatedFailed = true;
      assignSharedElement(persona.id, fallbackEl);
      await initStageOnElement(fallbackEl, connectKey, persona, timeoutMs);
      entry.status = "ready";
    } finally {
      entry.promise = null;
    }
  })();

  entry.promise = task;
  return task;
}

/**
 * Preloads every standby persona in the background so switching avatars is
 * instant. Never throws if a background preload fails.
 * @param {string} connectKey
 * @param {Record<string, { id: string, avatarId: string, fallbackVoiceId: string }>} personas
 * @param {string} currentId
 * @param {(personaId: string, status: PersonaStageStatus) => void} [onStatusChange]
 */
export async function preloadBackgroundPersonas(
  connectKey,
  personas,
  currentId,
  onStatusChange,
) {
  primaryPersonaId = currentId;
  await waitMs(BG_PRELOAD_DELAY_MS);
  for (const persona of Object.values(personas)) {
    if (persona.id === currentId) continue;
    const entry = getEntry(persona.id);
    if (!entry || entry.status === "ready" || entry.status === "loading") continue;
    onStatusChange?.(persona.id, "loading");
    try {
      await initPersona(connectKey, persona, {
        allowFallback: false,
        timeoutMs: BG_PRELOAD_TIMEOUT_MS,
      });
      onStatusChange?.(persona.id, "ready");
    } catch (err) {
      console.warn(`Background preload for ${persona.id} skipped:`, err);
      onStatusChange?.(persona.id, "failed");
    }
  }
}

/**
 * Switches the visible stage element to `personaId` and forces a camera +
 * resize refresh so the newly shown canvas renders cleanly.
 * @param {string} personaId
 */
export function setActivePersona(personaId) {
  const next = getEntry(personaId);
  if (!next) return;
  const prev = getEntry(activePersonaId);
  if (prev && prev.el !== next.el) {
    prev.el.interruptPresentation?.();
    prev.el.setListening?.(false);
    prev.el.setThinking?.(false);
  }
  activePersonaId = personaId;
  for (const entry of registry.values()) {
    entry.el.classList.toggle("is-active", entry.el === next.el);
  }
  next.el.updateCameraAngle?.(
    /** @type {import('@perxona/presenter-types').CameraAngle} */ ("halfbody"),
  );
  requestAnimationFrame(() => {
    window.dispatchEvent(new Event("resize"));
  });
}

/**
 * Unlocks AudioContext on a single persona's presenter inside a user gesture.
 * @param {string} personaId
 */
export async function unlockPersonaAudio(personaId) {
  const entry = getEntry(personaId);
  if (!entry || entry.status === "failed") return;
  try {
    await entry.el.resumeAudioPlayback?.();
    entry.audioUnlocked = true;
  } catch (err) {
    console.warn(`Audio unlock skipped for ${personaId}:`, err);
  }
}

/** Unlocks AudioContext on all mounted presenters inside a user gesture. */
export async function unlockAudio() {
  const unique = new Set(
    [...registry.values()]
      .filter((entry) => entry.status !== "failed")
      .map((entry) => entry.el),
  );
  await Promise.all(
    [...unique].map(async (el) => {
      try {
        await el.resumeAudioPlayback?.();
      } catch (err) {
        console.warn("Audio unlock skipped:", err);
      }
    }),
  );
}

export function interruptActive() {
  getActivePresenter()?.interruptPresentation?.();
}

/** @param {boolean} on */
export function setActiveThinking(on) {
  getActivePresenter()?.setThinking?.(on);
}

/** @param {boolean} on */
export function setActiveListening(on) {
  getActivePresenter()?.setListening?.(on);
}

/**
 * Subscribes to performance lifecycle events for whichever presenter is active.
 * @param {{ onStart?: () => void, onFinished?: () => void }} handlers
 */
export function onPerformanceChange({ onStart, onFinished }) {
  const seen = new Set();
  for (const entry of registry.values()) {
    if (seen.has(entry.el)) continue;
    seen.add(entry.el);
    entry.el.addEventListener("PERFORMANCE_START", () => {
      if (entry.el === getActivePresenter()) onStart?.();
    });
    entry.el.addEventListener("ALL_PERFORMANCE_FINISHED", () => {
      if (entry.el === getActivePresenter()) onFinished?.();
    });
  }
}

/** Resolves true on PERFORMANCE_START and false on timeout or cancellation. */
function nextPerformanceStart(target, timeoutMs, signal) {
  return new Promise((resolve) => {
    const finish = (started) => {
      clearTimeout(timer);
      target.removeEventListener("PERFORMANCE_START", onStart);
      signal?.removeEventListener("abort", onCancel);
      resolve(started);
    };
    const onStart = () => finish(true);
    const onCancel = () => finish(false);
    const timer = setTimeout(onCancel, timeoutMs);
    target.addEventListener("PERFORMANCE_START", onStart);
    signal?.addEventListener("abort", onCancel, { once: true });
  });
}

/**
 * Waits for a line already playing on the active presenter.
 * @param {AbortSignal} signal
 * @returns {Promise<void>}
 */
export function waitForActivePerformanceEnd(signal) {
  const target = getActivePresenter();
  if (!target || signal.aborted) return Promise.resolve();

  return new Promise((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      target.removeEventListener("ALL_PERFORMANCE_FINISHED", finish);
      signal.removeEventListener("abort", finish);
      resolve();
    };
    const timer = setTimeout(finish, 30_000);
    target.addEventListener("ALL_PERFORMANCE_FINISHED", finish);
    signal.addEventListener("abort", finish, { once: true });
  });
}

/**
 * Queues `text` on the active presenter: with `audio` (an mp3 ArrayBuffer)
 * through presentWithAudio(), falling back to the presenter's own voice.
 * @param {string} text
 * @param {import('@perxona/presenter-types').PresentOptions} [opts]
 * @param {ArrayBuffer | null} [audio]
 * @param {AbortSignal} [signal]
 * @returns {Promise<{ ok: boolean, withAudio: boolean }>}
 */
export async function presentLine(text, opts, audio, signal) {
  const target = getActivePresenter();
  if (!target || signal?.aborted) return { ok: false, withAudio: false };
  if (audio) {
    const res = await target.presentWithAudio(audio.slice(0), text, opts);
    if (signal?.aborted) return { ok: false, withAudio: false };
    if (res?.success) return { ok: true, withAudio: true };
    console.warn(`presentWithAudio failed (${res?.code}): ${res?.message ?? ""}`);
  }
  const res = await target.present(text, opts);
  if (!res?.success) {
    console.error(`present() failed (${res?.code}): ${res?.message ?? ""}`);
  }
  return { ok: Boolean(res?.success), withAudio: false };
}

/**
 * Like presentLine(), but resolves once the line starts playing, calling
 * `onStart` at that moment (or as soon as it is clear it will not play).
 * @param {string} text
 * @param {import('@perxona/presenter-types').PresentOptions} [opts]
 * @param {ArrayBuffer | null} [audio]
 * @param {(started: boolean) => void} [onStart]
 * @param {AbortSignal} [signal]
 */
export async function presentAndWaitForStart(text, opts, audio, onStart, signal) {
  if (signal?.aborted) return { ok: false, withAudio: false };
  const target = getActivePresenter();
  if (!target) {
    onStart?.(false);
    return { ok: false, withAudio: false };
  }
  // Listen before queuing: the line can start before present() resolves.
  const started = nextPerformanceStart(target, START_TIMEOUT_MS, signal);
  let fired = false;
  const fire = (played) => {
    if (fired || signal?.aborted) return;
    fired = true;
    onStart?.(played);
  };
  started.then(fire);
  try {
    const result = await presentLine(text, opts, audio, signal);
    if (result.ok) await started;
    return result;
  } finally {
    fire(false);
  }
}
