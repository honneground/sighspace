# Product Requirements Document (PRD) — SighSpace (Final Scope)

## 1. Overview & Problem Statement
- **Product Name**: **SighSpace**
- **One-Liner**: A judgment-free, anti-toxic-positivity 3D AI companion for late-night venting, emotional mirroring, voice-synced breathing cooldown, and a calming "Tomorrow Voice Capsule."
- **Problem**: Late at night, stressed or burned-out users do not want cold text forms or unsolicited "toxic positivity" lectures. They want an attentive presence that validates their frustration and helps them physically decompress.
- **Why an Avatar + Voice (Not a Text Box)**: An expressive 3D companion that visibly listens, mirrors emotion, speaks with a warm ElevenLabs voice, and paces a real-time breathing ritual over soft ambient rain creates psychological safety and co-regulation that plain text cannot match.

## 2. Target Users & Language
- **Primary Users**: Overworked builders, professionals, and students needing a private late-night outlet.
- **Language**: English-only experience (`en-US` voice input and English UI/responses) for zero-friction onboarding and crisp 3-minute live demos.

## 3. Curated Companion Personas (2 Choices at Entry)
All render on Perxona's transparent stage (`01M1JHG7TXY8E6AHH12VQYDQB8`) over SighSpace's late-night glowing canvas.

| Persona | Vibe | Perxona Avatar ID | ElevenLabs Voice | Perxona Fallback Voice |
| --- | --- | --- | --- | --- |
| **Aya** | Warm, gentle listener | `01K9E0T4F65SFPGZ0BERP917JJ` (`cc049_female_aya`) | **Sarah** (`EXAVITQu4vr4xnSDxMaL`) | `0000000000QKV4DGV4Z155GNVZ` |
| **Ren** | Steady, grounded counselor | `01KERKPT7E91F0QECNZRVW8V7R` (`cc026_male_virtual`) | **George** (`JBFqnCBsd6RMkjVDRZzb`) | `0000000000B22N2X7KNEX7FNJ9` |

## 4. Core User Journey (3-Stage Loop)

### Stage 1 — Step Inside (5 seconds)
- Pick **Companion Persona** (**Aya / Ren**) and **Mode** (**Just Vent** = pure empathy, zero advice; **Gentle Unpack** = empathy + one soft question).
- Optional **Night Rain** ambient toggle right on the setup card (and synced in the top bar), synthesized in-browser via Web Audio API. Rain volume ducks automatically while the microphone is active or while the companion is speaking.
- Click **"Step Inside"** → calls `presenter.resumeAudioPlayback()`, preloads the 5 breathing cue audio clips sequentially in the background, and speaks a short greeting synced with `PERFORMANCE_START`.

### Stage 2 — Vent & Emotional Mirroring
- **Voice or Text Input**: Click mic (Web Speech API `en-US`, triggers `presenter.setListening(true)`) or type freely.
- **App-Managed Perxona Chatbot** (`[app] SighSpace Companion JSON`):
  - Returns compact JSON: `{ reply, emotion, intensity, burden_tag }`.
  - `reply`: Concise spoken English (20–38 words; up to 50 words for the closing capsule) with zero lecturing and banned positivity clichés.
- **Voice-Synced Reveal & Lip-Sync**:
  - Typing bubble `"…"` appears while waiting; reply text reveals at `PERFORMANCE_START` together with ElevenLabs speech (`presentWithAudio()`), with automatic fallback to `presenter.present()` if ElevenLabs is unavailable.
  - Fixed-position `⏹` pause button (`disabled` when idle) prevents toolbar layout shifts.
- **Live Visuals**: A positive **Weight Unloaded** progress meter (starts empty at `Ready`, grows each turn) and floating **Burden Chips** (`burden_tag`).

### Stage 3 — "Let It Go" Breathing Dissolve & Tomorrow Capsule
- User clicks **"Let It Go"** at any time (subtle initially, highlighted once the user starts venting).
- **Focused Cooldown**: Chat clutter collapses into a calm single-line prompt (*"Follow the ring. Nothing to do right now."*) while the central luminous ring paces 2 cycles of **4s Inhale → 4s Hold → 6s Exhale**, starting each phase when preloaded audio triggers `PERFORMANCE_START`. Captured **Burden Chips** dissolve on exhale.
- **Tomorrow Voice Capsule**: Companion delivers a personalized 2-sentence closing encouragement voiced by ElevenLabs (`eleven_multilingual_v2`), displayed on a **"Tonight You Set Down"** card with **Replay** and **Download `.mp3`** buttons.

## 5. Technical Architecture & Resilience
- **Frontend**: Vanilla ESM under `samples/express/public/sighspace/` (zero build step, one ES module per concern), mounted by `public/index.html` on `GET /`.
- **Backend (`samples/express/server.mjs`)**: Adds `POST /api/elevenlabs/tts` (server-side `ELEVENLABS_API_KEY`, max 1000 chars per request, allowlisted voices/models, returns `audio/mpeg` or `501` when unconfigured).
- **Accessibility & Mobile**: `aria-live="polite"` on chat log, `@media (prefers-reduced-motion: reduce)` support, and compact stage height below `900px`.
- **Privacy**: Zero server-side storage; all session state clears on refresh.

## 6. Explicitly Cut (Non-Goals)
- No language switcher UI (English-only experience).
- No 3rd persona (Aya & Ren only) or 3rd entry mode.
- No manual VRM blendshape/bone overrides (`presentWithAudio` handles expressions/motions natively).
- No accounts, database, VRM upload UI, or voice cloning.

## 7. Acceptance Criteria
1. `https://perxona-connect-kit-neon.vercel.app/` opens SighSpace publicly in Incognito with no login wall.
2. Complete loop works for both **Aya** and **Ren**: Persona/Mode + Rain toggle → Voice/Text vent → Voice-synced ElevenLabs TTS + Perxona lip-sync & emotion → 4-4-6 Breathing dissolve → Replayable & `.mp3` downloadable Tomorrow Capsule.
3. Fallback to `presenter.present()` works cleanly if ElevenLabs returns an error.
4. `npm test` passes (existing 78 tests + ElevenLabs TTS tests).
