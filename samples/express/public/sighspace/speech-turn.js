const PAUSE_BEFORE_SUBMIT_MS = 2500;

/** @param {{ onPreview: (text: string) => void, onSubmit: (text: string) => void }} callbacks */
export function createSpeechTurn({ onPreview, onSubmit }) {
  let previousFinal = "";
  let currentFinal = "";
  let interim = "";
  /** @type {number | null} */
  let pauseTimer = null;

  function cancelPause() {
    if (pauseTimer !== null) clearTimeout(pauseTimer);
    pauseTimer = null;
  }

  function reset() {
    cancelPause();
    previousFinal = "";
    currentFinal = "";
    interim = "";
  }

  function finalText() {
    return [previousFinal, currentFinal].filter(Boolean).join(" ");
  }

  function showPreview() {
    onPreview([finalText(), interim].filter(Boolean).join(" "));
  }

  function queueSubmission() {
    cancelPause();
    if (interim || !finalText()) return;
    pauseTimer = window.setTimeout(() => {
      const text = finalText();
      reset();
      onSubmit(text);
    }, PAUSE_BEFORE_SUBMIT_MS);
  }

  return {
    reset,
    cancelPause,
    queueSubmission,
    /** @param {ArrayLike<{ isFinal: boolean, 0: { transcript: string } }>} results */
    update(results) {
      const finalized = [];
      const pending = [];
      for (let i = 0; i < results.length; i++) {
        const result = results[i];
        const text = result[0].transcript.trim();
        if (text) (result.isFinal ? finalized : pending).push(text);
      }
      currentFinal = finalized.join(" ");
      interim = pending.join(" ");
      showPreview();
      queueSubmission();
    },
    endRecognition() {
      previousFinal = finalText();
      currentFinal = "";
      interim = "";
      showPreview();
      if (pauseTimer === null) queueSubmission();
    },
  };
}
