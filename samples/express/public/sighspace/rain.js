// Ambient rain synthesised with Web Audio: filtered brown-ish noise, ducked
// while the visitor or the avatar is speaking.

const NORMAL_GAIN = 0.085;
const DUCKED_GAIN = 0.02;

/**
 * @param {{ buttons: HTMLElement[], isDucked: () => boolean }} options
 * @returns {{ syncGain: () => void }}
 */
export function createRain({ buttons, isDucked }) {
  let ctx = null;
  let gainNode = null;
  let active = false;

  function initAudio() {
    if (ctx) return;
    const AudioCtx =
      window.AudioContext || /** @type {any} */ (window).webkitAudioContext;
    if (!AudioCtx) return;
    ctx = new AudioCtx();

    const length = ctx.sampleRate * 4;
    const buffer = ctx.createBuffer(2, length, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      let lastOut = 0;
      for (let i = 0; i < length; i++) {
        const white = Math.random() * 2 - 1;
        lastOut = (lastOut + 0.035 * white) / 1.035;
        data[i] = lastOut * 2.8 + white * 0.08;
      }
    }

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = true;

    const hp = ctx.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.value = 180;

    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 980;

    gainNode = ctx.createGain();
    gainNode.gain.value = 0;

    source.connect(hp).connect(lp).connect(gainNode).connect(ctx.destination);
    source.start();
  }

  function syncGain() {
    if (!ctx || !gainNode) return;
    const target = active ? (isDucked() ? DUCKED_GAIN : NORMAL_GAIN) : 0;
    gainNode.gain.setTargetAtTime(target, ctx.currentTime, 0.25);
  }

  function syncButtons() {
    for (const btn of buttons) {
      btn.setAttribute("aria-pressed", String(active));
      btn.textContent = active ? "🌧 Rain: On" : "🌧 Rain: Off";
    }
  }

  async function toggle() {
    initAudio();
    if (!ctx || !gainNode) return;
    if (ctx.state === "suspended") await ctx.resume();
    active = !active;
    syncGain();
    syncButtons();
  }

  for (const btn of buttons) {
    btn.addEventListener("click", () => {
      toggle().catch((err) => console.error("Rain audio error:", err));
    });
  }

  return { syncGain };
}
