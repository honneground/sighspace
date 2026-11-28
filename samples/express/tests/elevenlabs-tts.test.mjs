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
        body: JSON.stringify({ text: "Take a slow breath." }),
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
          received.push({
            url: req.url,
            key: req.headers["xi-api-key"],
            body: JSON.parse(Buffer.concat(chunks).toString("utf8")),
          });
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

    it("rejects overly long text (>1000 chars) with 400", async () => {
      const res = await fetch(`${server.url}/api/elevenlabs/tts`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: "a".repeat(1001) }),
      });
      assert.equal(res.status, 400);
    });

    it("rejects unsupported voiceId with 400", async () => {
      const res = await fetch(`${server.url}/api/elevenlabs/tts`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: "Hello", voiceId: "invalid-voice" }),
      });
      assert.equal(res.status, 400);
    });

    it("rejects unsupported modelId with 400", async () => {
      const res = await fetch(`${server.url}/api/elevenlabs/tts`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: "Hello", modelId: "unknown-model" }),
      });
      assert.equal(res.status, 400);
    });

    it("forwards valid TTS requests and returns audio/mpeg", async () => {
      const res = await fetch(`${server.url}/api/elevenlabs/tts`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text: "I hear you. Let it out.",
          voiceId: "JBFqnCBsd6RMkjVDRZzb",
        }),
      });
      assert.equal(res.status, 200);
      assert.equal(res.headers.get("content-type"), "audio/mpeg");
      const bytes = Buffer.from(await res.arrayBuffer()).toString("utf8");
      assert.equal(bytes, "FAKE_MP3_BYTES");
      assert.equal(received.length, 1);
      assert.equal(received[0].key, "test-el-key");
      assert.match(received[0].url, /JBFqnCBsd6RMkjVDRZzb/);
    });
  });
});
