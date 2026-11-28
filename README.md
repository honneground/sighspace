# ☾ SighSpace

**A late-night vent booth and breathing companion.** Put the day down before you sleep: talk to a 3D companion that
listens without lecturing, says your stressors back to you as "burdens", walks you through a 4-4-6 breathing cooldown
while those burdens dissolve, and leaves you a short spoken *Tomorrow Voice Capsule*.

Built at *Build Your Own AI Companion* (AI Tinkerers Tokyo × Perxona × +81 Builders, 28 Nov 2026) on the
[Perxona Connect Kit](https://github.com/XRSPACE-Inc/perxona-connect-kit).

## What it does

- **Two companions.** Aya (warm, gentle) and Ren (steady, grounded), each a Perxona 3D avatar with lip-sync and emotion.
- **Two modes.** *Just Vent* only validates and gives zero advice; *Gentle Unpack* validates, then asks one soft question.
  No toxic positivity: the prompt bans the usual clichés.
- **Speak or type.** Voice input uses the browser's Web Speech API (`en-US`); the avatar answers aloud.
- **Burden chips and a relief meter.** The companion tags each thing you vent about ("Broken deploy", "Endless
  meetings") and the meter fills as you set them down.
- **Let It Go.** Two voice-guided 4-4-6 breathing cycles; the chips dissolve on each exhale.
- **Tomorrow Voice Capsule.** A two-sentence message for tomorrow, spoken, replayable and downloadable as an mp3.
- **Night rain.** Ambient rain synthesised in Web Audio, ducked while either of you is speaking.
- **Nothing is stored.** Refreshing the page erases the session.

Voices come from **ElevenLabs** when `ELEVENLABS_API_KEY` is set (Sarah for Aya, George for Ren) and fall back to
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
| `ELEVENLABS_API_KEY` | Optional. Without it SighSpace uses Perxona's voice. |

Create both Perxona keys at <https://console.perxona.ai>: avatar menu (top right) → **Management → Integration → Connect
API keys**. SighSpace creates its own Connect chatbot (`[app] SighSpace Companion JSON`) on the first **Step Inside**.

If `ADMIN_TOKEN` is set (and always on Vercel), creating that chatbot needs the admin cookie: open
[Studio](http://localhost:8083/demos/studio/) once, enter the token, then come back.

## Layout

```text
samples/express/
├── server.mjs                 Express server: key serving, Connect proxy, /api/elevenlabs/tts
├── public/
│   ├── index.html             SighSpace page, served on /
│   ├── sighspace/             SighSpace front end (plain ES modules, no build step)
│   │   ├── app.js             state, DOM and event wiring
│   │   ├── config.js          personas, prompt, breathing pacing
│   │   ├── api.js             server requests and the companion chatbot
│   │   ├── presenter.js       <sv-presenter> engine loading and playback
│   │   ├── voice.js           ElevenLabs TTS with fallback
│   │   ├── rain.js            Web Audio rain
│   │   ├── breathing.js       the 4-4-6 ritual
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
