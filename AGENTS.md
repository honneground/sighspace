# Notes for coding agents

This repository is **SighSpace**, a product built on a fork of the Perxona Connect Kit. Read
[`README.md`](README.md) for what it does, then [`samples/express/AGENTS.md`](samples/express/AGENTS.md) for the
architecture and conventions.

- The app lives in [`samples/express/`](samples/express/): `server.mjs` plus the front end in
  `public/index.html` and `public/sighspace/`.
- `public/demos/studio/` is the upstream Studio, kept as an admin and debugging tool. Do not build features into it.
- Perxona API reference, if it is present locally (it is not versioned, see `.gitignore`): `llms.txt`,
  `llms-full.txt`, `docs/en/` and `samples/express/docs/openapi.yaml`. Otherwise see <https://connect.perxona.ai/>.

Keys:

- `PERXONA_CONNECT_SECRET_KEY` and `ELEVENLABS_API_KEY` are server-only. Never put them in browser code.
- `PERXONA_CONNECT_PUBLISHABLE_KEY` is the one the browser gets.
- Never commit a `.env`.

Rules:

- The front end is vanilla ES modules with no build step. Do not add a bundler or a framework.
- CI runs without credentials. Do not add a check that needs a key.
- When you change a fact (a voice ID, a route, an env var), open every file that states it. A search is not enough.
