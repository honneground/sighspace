# ☾ SighSpace

**A late-night 3D voice companion.** Talk through whatever is weighing on you with a 3D companion that listens
naturally, asks thoughtful follow-ups, helps put setbacks into calm perspective, and keeps multi-thread conversation
history in a left ChatGPT-style sidebar across page refreshes.

Built at *Build Your Own AI Companion* (AI Tinkerers Tokyo × Perxona × +81 Builders, 28 Nov 2026) on the
[Perxona Connect Kit](https://github.com/XRSPACE-Inc/perxona-connect-kit).

## What it does

- **Two companions.** Aya (warm, gentle) and Ren (steady, grounded), each a preloaded Perxona 3D avatar with lip-sync and emotion.
- **Two modes.** *Just Vent* stays in your corner and listens; *Gentle Unpack* helps you talk it through and put things in perspective.
- **Speak or type.** Where supported, the browser's Web Speech API shows recognized words as you speak. The avatar answers aloud with word-synced reveal.
- **Burden tags.** Quietly captures what you've talked through in the conversation inside Space Settings.
- **Demo Mode.** Open Space Settings and choose **Demo Mode** to play a six-turn conversation with a student who failed a server maintenance test. The browser reads the student's lines, and the active companion replies.
- **Left Conversations Sidebar & `+ New Chat`.** Open **Chats** on the top-left to switch between past threads, delete individual chats, or start a **+ New Chat** without losing prior conversations.
- **Procedural soundscapes.** Night Rain, Fireplace, Ocean Waves, Velvet Lounge, and Sleep Pad synthesized in Web Audio with voice-aware ducking.
- **Browser persistence.** All saved conversation threads (`sighspace_threads_v1`), burdens, companion, and mode survive page refreshes via `localStorage`.

Voices come from **ElevenLabs** when `ELEVENLABS_API_KEY` is set (Sarah for Aya, Liam for Ren) and fall back to
Perxona's built-in voice otherwise.

## Run it

Requires Node 22+.

```powershell
cd samples/express
cp .env.example .env
npm install
npm run dev
```

Then open <http://localhost:8083>.

In `.env`, fill in:

| Variable | What it is |
| --- | --- |
| `PERXONA_API_BASE_URL` | Your region, e.g. `https://console.perxona.ai/asia` |
| `PERXONA_CONNECT_SECRET_KEY` | Secret Connect API key, server only. Leave its domain list empty. |
| `PERXONA_CONNECT_PUBLISHABLE_KEY` | Publishable key, handed to the browser |
| `ELEVENLABS_API_KEY` | Optional. Enables ElevenLabs voices and the Silero speech-input pilot. |

Create both Perxona keys at <https://console.perxona.ai>: avatar menu (top right) → **Management → Integration → Connect
API keys**. When the companions are ready, click or tap anywhere to start audio. SighSpace creates its Connect chatbot
(`[app] SighSpace Companion JSON`) when you send your first message.

If `ADMIN_TOKEN` is set (and always on Vercel), creating that chatbot needs the admin cookie: open
[Studio](http://localhost:8083/demos/studio/) once, enter the token, then come back.

### Silero VAD pilot

With ElevenLabs configured, open [SighSpace with Silero](http://localhost:8083/?vad=silero) and turn on the mic
to try the pilot's recorded-audio transcription. The plain URL uses the browser's Web Speech API and shows live text.

`npm install` copies the pinned model and runtime into the app's static directory. If install scripts were skipped,
run `npm run postinstall` to copy them. The browser loads these same-origin assets when you first enable the mic
on the pilot URL and falls back to adaptive detection if Silero is unavailable.

## Layout

```text
samples/express/
├── server.mjs                 Express server: key serving, Connect proxy, /api/elevenlabs/tts & stt
├── public/
│   ├── index.html             SighSpace page, served on /
│   ├── sighspace/             SighSpace front end (plain ES modules, no build step)
│   │   ├── app.js             state, DOM and event wiring
│   │   ├── config.js          personas, prompt, copy
│   │   ├── api.js             server requests and the companion chatbot
│   │   ├── presenter.js       <sv-presenter> engine loading and playback
│   │   ├── voice.js           ElevenLabs TTS & STT with fallback
│   │   ├── vad.js             adaptive and pilot voice detection, plus WAV capture
│   │   ├── silero.js          on-device Silero model inference
│   │   ├── rain.js            Web Audio soundscapes
│   │   ├── style.css
│   │   └── PRD.md             product brief
│   └── demos/studio/          upstream Studio: catalog, chatbot admin, debugging
└── tests/                     node:test suites, run against a stub upstream
```

## Checks

```powershell
cd samples/express
npm test
```

CI (`.github/workflows/ci.yml`) also runs a secrets guard, syntax checks, ESLint, a type check against
`@perxona/presenter-types` and the presenter host-guard test. None of it needs a key.

## Credits and license

Built on the Perxona Connect Kit by XRSPACE, licensed under Apache 2.0; see [`LICENSE`](LICENSE). Voices by ElevenLabs.
