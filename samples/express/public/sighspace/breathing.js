// The 4-4-6 cooldown: a ring that grows, holds and shrinks in step with a
// spoken cue, counting each phase down a second at a time.

import { BREATH_CYCLES } from "./config.js";

// A cue that has not started playing by then no longer holds up the ring.
const CUE_WAIT_MS = 1800;

const waitMs = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Runs every cycle in BREATH_CYCLES, or stops early once `isAborted()`.
 * @param {object} options
 * @param {{ ring: HTMLElement, phase: HTMLElement, timer: HTMLElement, cycle: HTMLElement }} options.ui
 * @param {(text: string, emotion: string, onStart: () => void) => Promise<unknown>} options.speakCue
 * @param {(from: number, to: number) => void} options.dissolve
 * @param {() => boolean} options.isAborted
 */
export async function runBreathing({ ui, speakCue, dissolve, isAborted }) {
  const total = BREATH_CYCLES.length;
  for (const [index, steps] of BREATH_CYCLES.entries()) {
    ui.cycle.textContent = `Cycle ${index + 1} of ${total} · 4-4-6 Cooldown`;
    for (const step of steps) {
      if (isAborted()) return;
      if (step.dissolve) dissolve(step.dissolve[0], step.dissolve[1]);
      await runPhase(step, ui, speakCue, isAborted);
    }
  }
}

async function runPhase({ phase, seconds, cue }, ui, speakCue, isAborted) {
  if (cue) {
    // Start the ring when the voice starts, so the two stay in step.
    await new Promise((resolve) => {
      const emotion = phase === "Exhale" ? "gratitude" : "caring";
      speakCue(cue, emotion, resolve).catch((err) => {
        console.warn("Breath cue failed:", err);
        resolve();
      });
      setTimeout(resolve, CUE_WAIT_MS);
    });
  }
  if (isAborted()) return;

  ui.ring.classList.remove("is-inhale", "is-hold", "is-exhale");
  void ui.ring.offsetWidth; // restart the CSS animation
  ui.ring.classList.add(`is-${phase.toLowerCase()}`);
  ui.phase.textContent = phase;

  for (let s = seconds; s >= 1; s--) {
    if (isAborted()) return;
    ui.timer.textContent = String(s);
    await waitMs(1000);
  }
}
