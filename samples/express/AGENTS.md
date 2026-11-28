# SighSpace: architecture and conventions

A thin Express server plus a vanilla JavaScript front end that drives Perxona's `<sv-presenter>` 3D avatar Web
Component. Setup is in the root [`README.md`](../../README.md). [`README.md`](README.md) in this folder is the upstream
Connect Kit server manual: still accurate for `server.mjs`, but its demo walkthroughs describe demos removed here.

## Front end: `public/index.html` + `public/sighspace/`

Plain ESM, no bundler. `index.html` is the whole SighSpace page and loads `sighspace/app.js` as a module.

| File           | Owns                                                                                  |
| -------------- | ------------------------------------------------------------------------------------- |
| `app.js`       | `state`, `localStorage` persistence, DOM references, UI updates, event wiring, boot   |
| `config.js`    | personas, the chatbot prompt, copy; content only                                      |
| `api.js`       | `request()`, the app-managed chatbot, parsing its JSON replies, user-facing errors    |
| `presenter.js` | engine loading behind the host guard, `initStage()`, `presentLine()`                  |
| `voice.js`     | ElevenLabs TTS via `/api/elevenlabs/tts`, STT via `/api/elevenlabs/stt`, fallback      |
| `vad.js`       | Adaptive Web Audio VAD, optional Silero pilot, 350ms pre-roll and 16kHz WAV capture    |
| `silero.js`    | Loads and runs the pinned Silero model with ONNX Runtime Web over same-origin assets  |
| `rain.js`      | Web Audio procedural soundscapes with ducking                                         |

Flow: boot restores the active thread and thread list from `localStorage` (`sighspace_threads_v1`), reads `GET /api/config` and `GET /api/connect-key`, loads the engine, and brings the selected persona on stage.
Boot attempts to initialize the standby persona before revealing **Tap anywhere to start**. The first click unlocks audio
and plays the greeting or the last assistant line. Each turn goes to `POST /api/chatbots/:id/chat` with
a `[persona= mode= turn=]` tag. The JSON reply gives the line, emotion, intensity and burden tag. Users can start a **+ New Chat** anytime, and open the left **Chats** drawer to switch back to or delete earlier conversations.

Conventions:

- Change what the companion says or how the ritual is paced in `config.js`, not in the logic.
- A persona's `elevenVoiceId` must also be on `ELEVENLABS_ALLOWED_VOICES` in `server.mjs`.
- The chatbot is named with `appManagedChatbotPrefix` from `/api/config` (`"[app] "`), so Studio marks it app-managed.
- `presenter.js` and `demos/studio/app.js` each carry the same presenter host guard, from its
  `// The engine runs with this page's full rights` comment to `return url.href;`. CI checks that the copies are
  identical; change both together.

## Presenter rules that bite

- `presenter.resumeAudioPlayback()` must run inside a user gesture. Until it has, `present()` resolves with
  `AUDIO_CONTEXT_UNAVAILABLE`. SighSpace unlocks in the **Tap anywhere to start** click.
- `present()` and `presentWithAudio()` resolve with `{ success: false, code, message }` rather than rejecting, and they
  resolve when the line is queued, not when it is spoken. `presentAndWaitForStart()` listens for `PERFORMANCE_START`
  *before* queuing, because the line can start before the call resolves.
- `initializeWithConnectKey()` mints and refreshes its own speech token. Subscribe to `PRESENTER_STATUS` before calling
  it, or the `Ready` can be missed.

## Server: `server.mjs`

- Authenticates upstream with `PERXONA_CONNECT_SECRET_KEY`. `GET /api/connect-key` hands the browser the publishable key.
- `GET /api/config` returns `presenterUrl`, `appManagedChatbotPrefix`, `subscriptionUrl`, `mock`, and `elevenlabs`
  (whether `ELEVENLABS_API_KEY` is set).
- `/api/chatbots` CRUD and `/api/chatbots/:id/chat` proxy the Connect API. Wherever `ADMIN_TOKEN` is set, and always on
  Vercel, non-GET chatbot routes other than `/chat` need the admin cookie, which Studio obtains.
- `POST /api/elevenlabs/tts { text, voiceId?, modelId? }` returns `audio/mpeg`. It answers `501` without a key and
  `400` for empty text, text over 1000 characters, or a voice or model off its allowlist. An upstream `429` stays `429`;
  any other upstream failure is a `502`.
- `POST /api/elevenlabs/stt` accepts raw `audio/*` (`<= 5mb`) and forwards to ElevenLabs `/v1/speech-to-text` returning
  `{ text, language_code }`. Answers `501` without a key, `400` for empty body, `429` / `502` on upstream failures.
- **No route has user authentication**, and the chat and TTS routes spend credits. Fine on `localhost`; put
  authorization in front before exposing it.

## Configuration

Required: `PERXONA_API_BASE_URL`, `PERXONA_CONNECT_SECRET_KEY`, `PERXONA_CONNECT_PUBLISHABLE_KEY`. The server refuses to
start without them.

Optional: `ELEVENLABS_API_KEY`, `ELEVENLABS_MODEL`, `ADMIN_TOKEN` (32+ characters), `PORT`, and the upstream `DEMO_FIXED_*`
and `LLM_*` variables, which SighSpace does not use. Update `.env.example` when you add a variable; never commit `.env`.

Billing: when the organization's credits or subscription run out, metered calls fail with `code: 1003` (HTTP 400) or
`14005` (HTTP 403). `failMessage()` in `api.js` turns both into a sentence with the Console link.

## Tests and style

`npm test` runs `tests/**/*.test.mjs` against a stub upstream; no key and no network. Node 22+, ESM, `.editorconfig`
(UTF-8, LF, 2 spaces).
