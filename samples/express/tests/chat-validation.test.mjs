import assert from "node:assert/strict";
import { test } from "node:test";
import { localEnv, startServer } from "./helpers/start-server.mjs";
import { startStubUpstream } from "./helpers/stub-upstream.mjs";

test("both chat routes reject invalid message entries and stay available", async (t) => {
  const upstream = await startStubUpstream();
  t.after(() => upstream.close());
  const server = await startServer(localEnv(upstream.url, { LLM_API_KEY: "test-key" }));
  t.after(() => server.stop());

  const send = (path, messages) => fetch(`${server.url}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ messages }),
  });

  const chatbotPath = "/api/chatbots/bot-first/chat";
  for (const path of ["/api/chat", chatbotPath]) {
    const response = await send(path, [null]);
    assert.equal(response.status, 400);
    assert.match((await response.json()).error, /each entry.*must be an object/i);
  }
  assert.equal(
    upstream.requests.some(({ path }) => path.endsWith("/chat") || path.startsWith("/llm/")),
    false,
  );

  const connectReply = await send(chatbotPath, [
    { role: "user", parts: [{ type: "text", text: "Hello" }] },
  ]);
  assert.equal(connectReply.status, 200);
  await connectReply.json();

  const llmReply = await send("/api/chat", [{ role: "user", content: "Hello" }]);
  assert.equal(llmReply.status, 502); // The stub returns 503 for LLM requests.
  await llmReply.json();
  assert.ok(upstream.requests.some(({ path }) => path === "/llm/chat/completions"));
});
