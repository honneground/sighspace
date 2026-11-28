# Product Requirements Document (PRD) — SighSpace (Final Scope)

## 1. Overview & Problem Statement
- **Product Name**: **SighSpace**
- **One-Liner**: A late-night 3D voice companion for unhurried conversation, grounded perspective, and persistent multi-thread chat history.
- **Problem**: Late at night, stressed or discouraged users do not want sterile text forms or scripted customer-support empathy. They want a calm, steady companion who listens, asks natural questions about what actually happened, and helps put overwhelming setbacks into realistic perspective.
- **Why an Avatar + Voice (Not a Text Box)**: An expressive 3D companion with eye contact, word-synced ElevenLabs voice, hands-free mic standby, and procedural late-night soundscapes feels present in the room with you rather than like a utility form.

## 2. Target Users & Language
- **Primary Users**: Builders, students, and professionals unwinding late at night who want someone grounded to talk things through with.
- **Language**: English-only experience (`en-US` voice input and English UI/responses).

## 3. Curated Companion Personas (2 Choices in Space Settings)
Both render on Perxona's transparent stage (`01M1JHG7TXY8E6AHH12VQYDQB8`) with dual preloaded switching.

| Persona | Vibe | Perxona Avatar ID | ElevenLabs Voice | Perxona Fallback Voice |
| --- | --- | --- | --- | --- |
| **Aya** | Warm, gentle close friend | `01K9E0T4F65SFPGZ0BERP917JJ` (`cc049_female_aya`) | **Sarah** (`EXAVITQu4vr4xnSDxMaL`) | `0000000000QKV4DGV4Z155GNVZ` |
| **Ren** | Steady, pragmatic counselor | `01KERKPT7E91F0QECNZRVW8V7R` (`cc026_male_virtual`) | **Liam** (`TX3LPaxmHKxFdv7VOQHJ`) | `0000000000B22N2X7KNEX7FNJ9` |

## 4. Core User Journey

### Stage 1 — Immediate Booth Entry
- Full-viewport 3D stage opens directly on `GET /` with a random spoken opener armed on first gesture, procedural ambient soundscapes (5 presets + volume + headphones mode), and Space Settings in the slide-over Menu drawer.
- Users can pick **Aya / Ren** and **Just Vent** (*Stay in my corner and listen*) or **Gentle Unpack** (*Help me talk it through and put it in perspective*).

### Stage 2 — Natural Conversation & Multi-Thread History
- **Hands-Free Voice or Text**: Tap mic once for always-standby `en-US` speech recognition (with barge-in) or toggle typing.
- **App-Managed Perxona Chatbot** (`[app] SighSpace Companion JSON`):
  - Returns compact JSON: `{ reply, emotion, intensity, burden_tag }`.
  - `reply`: Unhurried spoken English (2–4 sentences, 45–80 words; 15–30 words for simple greetings/mic checks). Comforts genuinely without inventing unstated facts, asks natural context questions, and gently unpacks why real-world consequences are manageable.
- **ChatGPT-Style Left Sidebar & `+ New Chat`**:
  - Conversation threads (messages, burdens, companion, and mode) persist locally in browser `localStorage` (`sighspace_threads_v1`) across refreshes.
  - Users can start a fresh thread via **+ New Chat** without losing prior chats, and open **Chats** (top-left) to switch back to or delete any saved thread.

## 5. Technical Architecture & Resilience
- **Frontend**: Vanilla ESM under `samples/express/public/sighspace/` (zero build step), mounted by `public/index.html` on `GET /`.
- **Backend (`samples/express/server.mjs`)**: Adds `POST /api/elevenlabs/tts` (server-side `ELEVENLABS_API_KEY`, max 1000 chars per request, allowlisted voices/models, returns `audio/mpeg` or `501` when unconfigured).
- **Fallback**: Seamless fallback to Perxona's built-in `present()` if ElevenLabs is unconfigured or unavailable.

## 6. Explicitly Cut (Non-Goals)
- No breathing timer/cooldown ritual (`breathing.js` removed) and no forced Wrap-up / Tomorrow Capsule ending modal.
- No language switcher UI (English-only experience).
- No server-side database, user accounts, VRM upload UI, or voice cloning.

## 7. Acceptance Criteria
1. `https://perxona-connect-kit-neon.vercel.app/` opens SighSpace publicly in Incognito with no login wall.
2. Refreshing the page restores the active conversation and thread list; **+ New Chat** starts a new thread while keeping older chats switchable in the left **Chats** drawer.
3. Both **Aya** and **Ren** respond naturally (45–80 words, no invented facts, no clichés) across multi-turn conversations.
4. `npm test` and CI checks pass.
