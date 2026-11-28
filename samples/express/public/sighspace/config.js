// Everything about SighSpace that is content rather than behaviour: who the
// companions are, what they say, and how the breathing ritual is paced.

export const SCENE_ID = "01M1JHG7TXY8E6AHH12VQYDQB8"; // sova_default_transparent
export const CHATBOT_NAME = "SighSpace Companion JSON";

// Chat turns sent with each message, and with the capsule request.
export const HISTORY_WINDOW = 18;
export const CAPSULE_HISTORY_WINDOW = 8;
export const MAX_BURDENS = 8;

// The ElevenLabs voice IDs must also be on ELEVENLABS_ALLOWED_VOICES in
// server.mjs, which refuses any other voice.
export const PERSONAS = {
  aya: {
    id: "aya",
    name: "Aya",
    avatarId: "01K9E0T4F65SFPGZ0BERP917JJ", // cc049_female_aya
    elevenVoiceId: "EXAVITQu4vr4xnSDxMaL", // Sarah — warm & reassuring
    elevenVoiceLabel: "Sarah",
    fallbackVoiceId: "0000000000QKV4DGV4Z155GNVZ",
    greeting:
      "Hey, I'm Aya. You're off the clock now. Whatever weighed on you today, you can drop it right here.",
  },
  ren: {
    id: "ren",
    name: "Ren",
    avatarId: "01KERKPT7E91F0QECNZRVW8V7R", // cc026_male_virtual
    elevenVoiceId: "JBFqnCBsd6RMkjVDRZzb", // George — warm, grounded
    elevenVoiceLabel: "George",
    fallbackVoiceId: "0000000000B22N2X7KNEX7FNJ9",
    greeting:
      "I'm Ren. No rush and no lectures tonight. Tell me whatever has been sitting heavy on you.",
  },
};

export const MODE_LABELS = {
  vent: "Just Vent",
  unpack: "Gentle Unpack",
};

// Two cycles of 4-4-6. `dissolve` is the share of burden chips that fade out
// as that phase begins.
export const BREATH_CYCLES = [
  [
    {
      phase: "Inhale",
      seconds: 4,
      cue: "Let's slow down together. Breathe in slowly through your nose.",
    },
    { phase: "Hold", seconds: 4, cue: "Hold it softly right there." },
    {
      phase: "Exhale",
      seconds: 6,
      cue: "Now breathe out slowly, and let your shoulders drop.",
      dissolve: [0, 0.5],
    },
  ],
  [
    { phase: "Inhale", seconds: 4, cue: "One more gentle breath in." },
    { phase: "Hold", seconds: 4, cue: null },
    {
      phase: "Exhale",
      seconds: 6,
      cue: "Now let it all go. Leave tonight's weight right here.",
      dissolve: [0.5, 1],
    },
  ],
];

export const BREATH_CUES = BREATH_CYCLES.flat()
  .map((step) => step.cue)
  .filter(Boolean);

export const CAPSULE_MODEL = "eleven_multilingual_v2";
export const CAPSULE_FALLBACK =
  "You carried a lot today, and none of it has to follow you into sleep. Let the room hold it for tonight.";
export const CAPSULE_FILENAME = "sighspace-tomorrow-capsule.mp3";

export const EMPTY_BURDENS_TEXT = "Speak or type whenever you're ready.";
export const RELEASED_BURDENS_TEXT = "All burdens released into the night.";

export const VALID_EMOTIONS = new Set([
  "caring",
  "sadness",
  "curiosity",
  "gratitude",
  "joy",
]);
export const VALID_INTENSITIES = new Set(["low", "neutral", "high"]);

export const CUSTOM_INSTRUCTIONS = `You are a calm, present late-night companion inside SighSpace. Every user message starts with a tag like [persona=Aya mode=vent turn=1].
Core rules:
- If the user is only greeting, testing audio/mic, or making neutral small talk with NO frustration or worry yet (e.g. "Can you hear me", "Hi", "Hello", "Testing"): answer naturally and briefly in plain conversational tone (e.g. "Loud and clear. Whenever you're ready, what's been eating at you today?"). Do NOT force empathy, do NOT mention breathing, and set burden_tag to "".
- NEVER tell the user to breathe or "take a deep breath" during chat replies (breathing belongs only to the separate cooldown ritual).
- NEVER offer toxic positivity or clichés. Banned phrases: "look on the bright side", "be grateful", "everything happens for a reason", "tomorrow is a brand new day", "fresh slate", "silver lining", "you got this".
- NEVER give unsolicited productivity checklists or advice.
- Once the user shares something heavy:
  - If mode=vent: validate how exhausting, unfair, or heavy it feels in 1-2 natural spoken sentences. Ask zero advice questions.
  - If mode=unpack: validate warmly first, then ask ONE short gentle question about what happened.
- If the message starts with CAPSULE_REQUEST: write a grounded, personal 2-sentence "Tomorrow Voice Capsule" honoring what they carried tonight without clichés.
Reply with ONLY compact JSON (no markdown, no code fence):
{"reply": string, "emotion": "caring"|"sadness"|"curiosity"|"gratitude"|"joy", "intensity": "low"|"neutral"|"high", "burden_tag": string}
Constraints:
- reply: concise spoken English, 12-38 words (up to 50 words on CAPSULE_REQUEST).
- burden_tag: 2-4 word label ONLY if they actually vented a stressor/frustration this turn (e.g. "Broken deploy", "Endless meetings"); MUST be "" for greetings, mic checks, neutral small talk, or CAPSULE_REQUEST.`;
