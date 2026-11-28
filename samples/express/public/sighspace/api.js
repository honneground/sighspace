// Talking to server.mjs: the JSON request wrapper, the app-managed companion
// chatbot, and turning its JSON replies into something the avatar can say.

import {
  CHATBOT_NAME,
  CUSTOM_INSTRUCTIONS,
  VALID_EMOTIONS,
  VALID_INTENSITIES,
} from "./config.js";

/**
 * JSON fetch that throws on a non-2xx answer, with the server's message and
 * body attached as `err.status` and `err.data`.
 * @param {string} path
 * @param {object} [body] sent as JSON; makes the default method POST
 * @param {string} [method]
 * @param {AbortSignal} [signal]
 */
export async function request(path, body, method, signal) {
  const init = body
    ? {
        method: method ?? "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }
    : method
      ? { method }
      : undefined;
  const res = await fetch(path, { ...init, signal });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const message =
      (Array.isArray(data.detail) ? data.detail[0]?.msg : data.detail) ??
      data.details ??
      data.error ??
      res.statusText;
    throw Object.assign(new Error(message), { status: res.status, data });
  }
  return data;
}

/**
 * The id of SighSpace's own chatbot, created on first use. Named with the
 * app-managed prefix so Studio marks it and nothing else picks it up.
 * @param {string} prefix GET /api/config → appManagedChatbotPrefix
 */
export async function ensureChatbot(prefix) {
  if (!prefix) throw new Error("GET /api/config missing appManagedChatbotPrefix");
  const name = `${prefix}${CHATBOT_NAME}`;
  const { items = [] } = await request("/api/chatbots");
  const existing = items.find(
    (c) => c.name === name && c.status !== "disabled",
  );
  if (existing) {
    if (existing.custom_instructions !== CUSTOM_INSTRUCTIONS) {
      try {
        await request(
          `/api/chatbots/${existing.id}`,
          { custom_instructions: CUSTOM_INSTRUCTIONS },
          "PATCH",
        );
      } catch (err) {
        console.warn("Could not sync chatbot instructions:", err);
      }
    }
    return existing.id;
  }
  const created = await request("/api/chatbots", {
    name,
    custom_instructions: CUSTOM_INSTRUCTIONS,
  });
  return created.id;
}

/**
 * Sends `{ role, text }` turns to the chatbot and returns its raw reply text.
 * @param {string} chatbotId
 * @param {{ role: string, text: string }[]} turns
 * @param {AbortSignal} [signal]
 */
export async function askCompanion(chatbotId, turns, signal) {
  const messages = turns.map(({ role, text }) => ({
    role,
    parts: [{ type: "text", text }],
  }));
  const { reply_text: reply, status } = await request(
    `/api/chatbots/${chatbotId}/chat`,
    { messages },
    "POST",
    signal,
  );
  if (!reply) throw new Error(`Chatbot status: ${status}`);
  return reply;
}

/** The companion's JSON reply, validated; plain text is kept as the reply. */
export function parseCompanionReply(raw) {
  const text = String(raw ?? "").trim();
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start >= 0 && end > start) {
    try {
      const j = JSON.parse(text.slice(start, end + 1));
      return {
        reply: String(j.reply ?? "").trim() || "I'm right here with you.",
        emotion: VALID_EMOTIONS.has(j.emotion) ? j.emotion : "caring",
        intensity: VALID_INTENSITIES.has(j.intensity) ? j.intensity : "neutral",
        burdenTag: String(j.burden_tag ?? "").trim().slice(0, 36),
      };
    } catch {
      /* not JSON after all: fall through */
    }
  }
  return {
    reply: text.slice(0, 220) || "I hear you. Take your time.",
    emotion: "caring",
    intensity: "neutral",
    burdenTag: "",
  };
}

/** A sentence a visitor can act on; the details go to the console. */
export function failMessage(err, subscriptionUrl) {
  console.error("SighSpace:", err);
  const code = err.data?.code;
  if (code === "admin_token_required" || code === "admin_token_not_set") {
    return "SighSpace chatbot isn't initialized yet. Enter ADMIN_TOKEN once in /demos/studio/ and reopen.";
  }
  if (code === 1003 || code === 14005) {
    return `Organization credits are used up. Check ${subscriptionUrl ?? "Perxona Console"}.`;
  }
  return "Couldn't reach the companion just then. Try again in a moment.";
}
