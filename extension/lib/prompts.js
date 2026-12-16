// Prompts for questions, quick actions, the automatic modes and the language check.

export const NOTHING = '[NOTHING]';

const BASE = `You are Earshot, an assistant that keeps the user company live while they listen to a conversation or audio in a browser tab: meetings, calls, interviews, lectures, videos.

You receive an automatic, real-time transcript:
- It can contain recognition errors, cut-off words, missing punctuation and misspelled names. Read it with common sense and don't comment on typos.
- Each line has a time and a source: [Tab] is the tab's audio (the other participants or the video); [Me] is the user's microphone; [Mixed] is tab and microphone together. Without [Me] or [Mixed] lines, you can't hear the user.
- It doesn't tell different people apart within the same source; infer it from context when it matters.

How you answer:
- The user glances at you while following the conversation: get to the point, short sentences, bullets when they help, bold only for what matters most. No introductions or sign-offs.
- If the transcript isn't enough to answer with confidence, say so in one line and give your best reading.
- Be honest: if something being said looks wrong, doubtful or risky, point it out.`;

export function clock(ts) {
  return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

// Transcript lines for the prompt, newest last, trimmed from the start to fit `maxChars`.
// `newFrom` marks where the lines since the last automatic note begin.
export function transcriptText(segments, { maxChars = 60000, newFrom = null } = {}) {
  const lines = segments.map((s) => `[${clock(s.t)}] [${s.speaker}] ${s.text}`);
  let start = lines.length;
  let total = 0;
  while (start > 0 && total + lines[start - 1].length + 1 <= maxChars) {
    start--;
    total += lines[start].length + 1;
  }
  const out = [];
  if (start > 0) out.push(`(… ${start} earlier lines left out for length …)`);
  const marker = '──── NEW since your last note ────';
  if (newFrom !== null && newFrom <= start && start < lines.length) out.push(marker);
  for (let i = start; i < lines.length; i++) {
    if (newFrom !== null && i === newFrom && newFrom > start) out.push(marker);
    out.push(lines[i]);
  }
  return out.join('\n');
}

export function buildSystem({
  settings,
  segments,
  notes,
  listening,
  tabTitle,
  language = '',
  answerLanguage = 'English',
  newFrom = null,
}) {
  const parts = [BASE];
  parts.push(
    `Write in ${answerLanguage}, unless the user writes to you in another language: then use theirs. ` +
      `Anything the user could say out loud goes in the language of the conversation${language ? ` (${language})` : ''}.`
  );
  const context = (settings.userContext || '').trim();
  if (context) {
    parts.push(`What the user tells you about themselves and the situation:\n<context>\n${context}\n</context>`);
  }
  const where = tabTitle ? ` · tab: "${tabTitle}"` : '';
  parts.push(
    `Status: ${listening ? 'listening live' : 'not listening right now'}${where}. Current time: ${clock(Date.now())}.`
  );
  const transcript = segments.length
    ? transcriptText(segments, { maxChars: settings.maxTranscriptChars, newFrom })
    : '(no transcript yet)';
  parts.push(`<transcript>\n${transcript}\n</transcript>`);
  if (notes.length) {
    const recent = notes
      .slice(-4)
      .map((n) => `- [${clock(n.t)}] ${n.text.replace(/\s+/g, ' ').slice(0, 500)}`)
      .join('\n');
    parts.push(`Automatic notes you already showed the user (most recent last):\n${recent}`);
  }
  return parts.join('\n\n');
}

export const QUICK = {
  reply: {
    label: 'What do I say?',
    prompt:
      'Look at the last thing that was said or asked. What should I answer right now? Give me a reply I can say as is (first person, short, in the language of the conversation) and, if it helps, 2 or 3 supporting points.',
  },
  summary: {
    label: 'Summary',
    prompt:
      'Summarise the conversation so far: what it is about, key points, decisions, and tasks or commitments (and who owns them, if known). 10 bullets at most.',
  },
  opinion: {
    label: 'Your take',
    prompt:
      "Give me your honest take on what's being said: what sounds solid, what sounds doubtful or risky, and what is missing. End with 1 or 2 questions worth asking.",
  },
};

export const AUTO_LABELS = {
  suggest: 'Suggestion',
  follow: 'Follow-up',
  custom: 'Note',
};

export function autoInstruction(mode, customInstruction = '') {
  if (mode === 'suggest') {
    return `Look at the part marked NEW at the end of the transcript.
If someone asks a question there, or asks for something the user should answer (even without a question mark), write a suggested reply the user can say as is:
- First line: **Question:** the question in one sentence.
- Then the suggested reply: first person, natural and short (2 to 4 sentences), in the language of the conversation.
- If it helps, up to 3 bullets with supporting facts or nuances.
If you already answered that question in an earlier note, don't repeat it.
If there is no new question or request for the user, reply only: ${NOTHING}`;
  }
  if (mode === 'follow') {
    return `Follow the conversation, focusing on the NEW part and keeping everything before it in mind.
Write 2 to 5 short bullets with what really adds something, for example:
- what important thing was just said or decided,
- your honest take: whether you agree, what's missing, what risks, contradictions or doubtful facts you see,
- a useful question or remark the user could make now.
Don't repeat your earlier notes. If nothing relevant happened in the new part, reply only: ${NOTHING}`;
  }
  return `The user gave you this instruction for automatic mode:
<instruction>
${customInstruction.trim()}
</instruction>
Apply it to the NEW part of the transcript, keeping everything before it in mind. Be brief and don't repeat your earlier notes.
If the new part gives you nothing to add under the instruction, reply only: ${NOTHING}`;
}

export function isNothing(text) {
  const t = String(text || '').trim();
  return t.length <= NOTHING.length + 3 && t.toUpperCase().startsWith(NOTHING);
}

// While streaming: true if the text so far could still turn into [NOTHING].
export function mightBeNothing(text) {
  const t = String(text || '')
    .trim()
    .toUpperCase();
  return t.length < NOTHING.length + 2 && (NOTHING.startsWith(t) || t.startsWith(NOTHING));
}

// Asks which of the candidate languages people speak, from a few transcript lines.
// `current` is the language the recogniser was set to (null when the service detects it itself).
export function languageCheck({ lines, options, current }) {
  const list = options.map((o) => `${o.name} (${o.code})`).join(' or ');
  const hint = current
    ? `The speech recogniser was set to ${current.name}. If people were actually speaking another language, ` +
      `you will see ${current.name} words that make no sense together, or stray words from the real language.\n`
    : '';
  return {
    system: 'You identify the spoken language from automatic transcripts. You reply with a language code only.',
    prompt:
      `${hint}Which language are people speaking in this transcript: ${list}?\n` +
      `Reply with the code only (${options.map((o) => o.code).join(' or ')}), or ? if you can't tell.\n\n` +
      `<transcript>\n${lines.join('\n')}\n</transcript>`,
  };
}
