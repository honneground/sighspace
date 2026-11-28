import assert from "node:assert/strict";
import http from "node:http";
import { after, before, describe, it } from "node:test";
import { localEnv, startServer } from "./helpers/start-server.mjs";
import { startStubUpstream } from "./helpers/stub-upstream.mjs";

describe("POST /api/elevenlabs/tts", () => {
  describe("when ELEVENLABS_API_KEY is unset", () => {
    let upstream;
    let server;

    before(async () => {
      upstream = await startStubUpstream();
      server = await startServer(localEnv(upstream.url));
    });

    after(async () => {
      server?.stop();
      await upstream?.close();
    });

    it("reports elevenlabs: false on GET /api/config", async () => {
      const res = await fetch(`${server.url}/api/config`);
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.elevenlabs, false);
    });

    it("returns 501 on POST /api/elevenlabs/tts", async () => {
      const res = await fetch(`${server.url}/api/elevenlabs/tts`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: "Good evening, how was your day?" }),
      });
      assert.equal(res.status, 501);
    });

    it("returns 501 on POST /api/elevenlabs/stt", async () => {
      const res = await fetch(`${server.url}/api/elevenlabs/stt`, {
        method: "POST",
        headers: { "Content-Type": "audio/wav" },
        body: Buffer.from("RIFF"),
      });
      assert.equal(res.status, 501);
    });
  });

  describe("when ELEVENLABS_API_KEY is configured", () => {
    let upstream;
    let elServer;
    let server;
    const received = [];

    before(async () => {
      upstream = await startStubUpstream();
      elServer = http.createServer((req, res) => {
        const chunks = [];
        req.on("data", (c) => chunks.push(c));
        req.on("end", () => {
          const buf = Buffer.concat(chunks);
          const isStt = req.url?.startsWith("/v1/speech-to-text");
          received.push({
            url: req.url,
            key: req.headers["xi-api-key"],
            body: isStt ? buf.toString("latin1") : JSON.parse(buf.toString("utf8")),
          });
          if (isStt) {
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(
              JSON.stringify({
                text: "I failed my exam today.",
                language_code: "eng",
              }),
            );
            return;
          }
          res.writeHead(200, { "Content-Type": "audio/mpeg" });
          res.end(Buffer.from("FAKE_MP3_BYTES"));
        });
      });
      await new Promise((r) => elServer.listen(0, "127.0.0.1", r));
      const elUrl = `http://127.0.0.1:${elServer.address().port}`;
      server = await startServer({
        ...localEnv(upstream.url),
        ELEVENLABS_API_KEY: "test-el-key",
        ELEVENLABS_API_BASE_URL: elUrl,
      });
    });

    after(async () => {
      server?.stop();
      await new Promise((r) => elServer?.close(r));
      await upstream?.close();
    });

    it("reports elevenlabs: true on GET /api/config", async () => {
      const res = await fetch(`${server.url}/api/config`);
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.elevenlabs, true);
    });

    it("rejects empty text with 400", async () => {
      const res = await fetch(`${server.url}/api/elevenlabs/tts`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: "   " }),
      });
      assert.equal(res.status, 400);
    });

    it("forwards valid TTS requests and returns audio/mpeg", async () => {
      const res = await fetch(`${server.url}/api/elevenlabs/tts`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text: "Good evening, how was your day?",
          voiceId: "TX3LPaxmHKxFdv7VOQHJ",
        }),
      });
      assert.equal(res.status, 200);
      assert.equal(res.headers.get("content-type"), "audio/mpeg");
      const bytes = Buffer.from(await res.arrayBuffer()).toString("utf8");
      assert.equal(bytes, "FAKE_MP3_BYTES");
      assert.equal(received.length, 1);
      assert.equal(received[0].key, "test-el-key");
      assert.match(received[0].url, /TX3LPaxmHKxFdv7VOQHJ/);
    });

    it("rejects empty audio on POST /api/elevenlabs/stt with 400", async () => {
      const res = await fetch(`${server.url}/api/elevenlabs/stt`, {
        method: "POST",
        headers: { "Content-Type": "audio/wav" },
        body: Buffer.alloc(0),
      });
      assert.equal(res.status, 400);
    });

    it("forwards valid WAV audio to ElevenLabs STT and returns transcribed text", async () => {
      const res = await fetch(`${server.url}/api/elevenlabs/stt`, {
        method: "POST",
        headers: { "Content-Type": "audio/wav" },
        body: Buffer.from("RIFF_FAKE_WAV"),
      });
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.text, "I failed my exam today.");
      assert.equal(body.language_code, "eng");
      const last = received[received.length - 1];
      assert.equal(last.url, "/v1/speech-to-text");
      assert.equal(last.key, "test-el-key");
      assert.match(last.body, /RIFF_FAKE_WAV/);
    });
  });
});
