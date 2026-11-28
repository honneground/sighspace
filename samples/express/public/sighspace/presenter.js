// The <sv-presenter> element: loading its engine, bringing a persona on
// stage, and saying a line with or without pre-rendered audio.

/** @typedef {import('@perxona/presenter-types').PresenterStatusEvent} PresenterStatusEvent */

import { SCENE_ID } from "./config.js";

const READY_TIMEOUT_MS = 15_000;
// How long to wait for a queued line to actually start playing.
const START_TIMEOUT_MS = 3_000;

/** @type {HTMLElement & import('@perxona/presenter-types').IPresentationWidget} */
export const presenter = document.querySelector("sv-presenter");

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
 * Resolves on the next PRESENTER_STATUS Ready, rejects on Failed or timeout.
 * Subscribe before the call that triggers it, or the event can be missed.
 */
function waitForNextReady() {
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
      reject(new Error(`Presenter not ready after ${READY_TIMEOUT_MS}ms`));
    }, READY_TIMEOUT_MS);
    presenter.addEventListener("PRESENTER_STATUS", onStatus);
  });
  function cancel() {
    clearTimeout(timer);
    presenter.removeEventListener("PRESENTER_STATUS", onStatus);
  }
  return { promise, cancel };
}

/** Brings `persona` on stage; resolves once the presenter reports Ready. */
export async function initStage(connectKey, persona) {
  const ready = waitForNextReady();
  try {
    await Promise.all([
      ready.promise,
      presenter.initializeWithConnectKey(connectKey, {
        avatarId: persona.avatarId,
        sceneId: SCENE_ID,
        voiceId: persona.fallbackVoiceId,
      }),
    ]);
  } catch (err) {
    ready.cancel();
    throw err;
  }
  presenter.updateCameraAngle?.(
    /** @type {import('@perxona/presenter-types').CameraAngle} */ ("halfbody"),
  );
}

/** Resolves on the next PERFORMANCE_START, or after `timeoutMs` regardless. */
function nextPerformanceStart(timeoutMs) {
  return new Promise((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      presenter.removeEventListener("PERFORMANCE_START", finish);
      resolve();
    };
    const timer = setTimeout(finish, timeoutMs);
    presenter.addEventListener("PERFORMANCE_START", finish);
  });
}

/**
 * Queues `text` on the presenter: with `audio` (an mp3 ArrayBuffer) through
 * presentWithAudio(), falling back to the presenter's own voice.
 * @returns {Promise<{ ok: boolean, withAudio: boolean }>}
 */
export async function presentLine(text, opts, audio) {
  if (audio) {
    const res = await presenter.presentWithAudio(audio.slice(0), text, opts);
    if (res?.success) return { ok: true, withAudio: true };
    console.warn(`presentWithAudio failed (${res?.code}): ${res?.message ?? ""}`);
  }
  const res = await presenter.present(text, opts);
  if (!res?.success) {
    console.error(`present() failed (${res?.code}): ${res?.message ?? ""}`);
  }
  return { ok: Boolean(res?.success), withAudio: false };
}

/**
 * Like presentLine(), but resolves once the line starts playing, calling
 * `onStart` at that moment (or as soon as it is clear it will not play).
 */
export async function presentAndWaitForStart(text, opts, audio, onStart) {
  // Listen before queuing: the line can start before present() resolves.
  const started = nextPerformanceStart(START_TIMEOUT_MS);
  let fired = false;
  const fire = () => {
    if (fired) return;
    fired = true;
    onStart?.();
  };
  started.then(fire);
  try {
    const result = await presentLine(text, opts, audio);
    if (result.ok) await started;
    return result;
  } finally {
    fire();
  }
}
