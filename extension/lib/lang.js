// Languages the transcription can use, and per-meeting memory of the language.

export const LANGS = {
  'en-US': { short: 'EN', name: 'English', label: 'English (US)' },
  'en-GB': { short: 'EN', name: 'English', label: 'English (UK)' },
  'es-ES': { short: 'ES', name: 'Spanish', label: 'Spanish (Spain)' },
  'es-MX': { short: 'ES', name: 'Spanish', label: 'Spanish (Mexico)' },
  'es-US': { short: 'ES', name: 'Spanish', label: 'Spanish (US)' },
  'ca-ES': { short: 'CA', name: 'Catalan', label: 'Catalan' },
  'pt-PT': { short: 'PT', name: 'Portuguese', label: 'Portuguese (Portugal)' },
  'pt-BR': { short: 'PT', name: 'Portuguese', label: 'Portuguese (Brazil)' },
  'fr-FR': { short: 'FR', name: 'French', label: 'French' },
  'it-IT': { short: 'IT', name: 'Italian', label: 'Italian' },
  'de-DE': { short: 'DE', name: 'German', label: 'German' },
  'nl-NL': { short: 'NL', name: 'Dutch', label: 'Dutch' },
};

export const langBase = (code) =>
  String(code || '')
    .split('-')[0]
    .toLowerCase();
export const langShort = (code) => LANGS[code]?.short || langBase(code).toUpperCase();
export const langName = (code) => LANGS[code]?.name || String(code || '');

// The languages auto mode chooses between: two with different base languages, or just one.
export function candidates(settings) {
  const first = settings.autoLang1 || 'en-US';
  const second = settings.autoLang2 || 'es-ES';
  return langBase(first) === langBase(second) ? [first] : [first, second];
}

// Remembers the language of each meeting by its tab title, so recurring meetings start right.
const MEMORY_KEY = 'langByTitle';
const MAX_REMEMBERED = 300;
const titleKey = (title) =>
  String(title || '')
    .trim()
    .toLowerCase();

export async function rememberedLang(title) {
  if (!titleKey(title)) return null;
  const { [MEMORY_KEY]: memory = {} } = await chrome.storage.local.get(MEMORY_KEY);
  return memory[titleKey(title)]?.lang || null;
}

export async function rememberLang(title, lang) {
  if (!titleKey(title) || !lang) return;
  const { [MEMORY_KEY]: memory = {} } = await chrome.storage.local.get(MEMORY_KEY);
  memory[titleKey(title)] = { lang, at: Date.now() };
  const recent = Object.entries(memory)
    .sort((a, b) => b[1].at - a[1].at)
    .slice(0, MAX_REMEMBERED);
  await chrome.storage.local.set({ [MEMORY_KEY]: Object.fromEntries(recent) }).catch(() => {});
}

// Language Claude writes in when the user hasn't typed anything (quick actions, automatic notes).
export const ANSWER_LANGS = [
  ['auto', 'Same as my browser'],
  ['en', 'English'],
  ['es', 'Spanish'],
  ['ca', 'Catalan'],
  ['pt', 'Portuguese'],
  ['fr', 'French'],
  ['it', 'Italian'],
  ['de', 'German'],
  ['nl', 'Dutch'],
];

export function answerLanguageName(setting) {
  const code = setting && setting !== 'auto' ? setting : langBase(globalThis.navigator?.language || 'en');
  try {
    return new Intl.DisplayNames(['en'], { type: 'language' }).of(code) || 'English';
  } catch {
    return 'English';
  }
}
