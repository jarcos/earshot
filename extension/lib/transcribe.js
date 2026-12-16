// Speech-to-text engines. Both report text through the same callbacks:
//   onInterim(text, speaker)  provisional text ('' clears it)
//   onFinal(text, speaker)    a finished line for the transcript
//   onWarn(message)           something went wrong but the engine keeps going
//   onFatal(message)          the engine stopped and cannot continue
import { rms } from './audio.js';

const noop = () => {};

// ---------------------------------------------------------------------------
// Chrome's Web Speech API fed with the tab's audio track (start(track)).
// Free and fast; Chrome sends the audio to Google's speech service.
// ---------------------------------------------------------------------------
export class WebSpeechEngine {
  constructor({ track, lang, speaker, onInterim = noop, onFinal = noop, onWarn = noop, onFatal = noop }) {
    Object.assign(this, { track, lang, speaker, onInterim, onFinal, onWarn, onFatal });
    this.running = false;
    this.failures = 0;
    this.rec = null;
    this.timer = null;
  }

  start() {
    const SR = self.SpeechRecognition || self.webkitSpeechRecognition;
    if (!SR) {
      this.onFatal('This browser has no speech recognition (Web Speech). Switch the engine to Whisper in Settings.');
      return;
    }
    this.SR = SR;
    this.running = true;
    this._spawn();
  }

  _spawn() {
    if (!this.running || this.track.readyState === 'ended') return;
    const rec = new this.SR();
    rec.lang = this.lang;
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;

    rec.onresult = (e) => {
      this.failures = 0;
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const result = e.results[i];
        const text = result[0]?.transcript || '';
        if (result.isFinal) {
          const t = text.trim();
          if (t) this.onFinal(t, this.speaker);
        } else {
          interim += text;
        }
      }
      this.onInterim(interim.trim(), this.speaker);
    };

    rec.onerror = (e) => {
      switch (e.error) {
        case 'no-speech':
        case 'aborted':
          return;
        case 'not-allowed':
        case 'service-not-allowed':
        case 'audio-capture':
          this.running = false;
          this.onFatal(
            `Chrome won't run speech recognition on the tab's audio (${e.error}). ` +
              'Update Chrome or switch the transcription engine to Whisper in Settings.'
          );
          return;
        case 'language-not-supported':
          this.running = false;
          this.onFatal(
            `Chrome's speech recognition doesn't support "${this.lang}". Pick another language in Settings.`
          );
          return;
        case 'network':
          this.onWarn("Can't reach Chrome's speech service; retrying…");
          this.failures++;
          return;
        default:
          this.failures++;
          if (this.failures >= 3) this.onWarn(`Speech recognition: ${e.error}`);
      }
    };

    // Chrome ends continuous sessions every so often: start a new one.
    rec.onend = () => {
      this.onInterim('', this.speaker);
      if (!this.running) return;
      const delay = Math.min(200 * 2 ** this.failures, 8000);
      this.timer = setTimeout(() => this._spawn(), delay);
    };

    try {
      rec.start(this.track);
    } catch (err) {
      this.running = false;
      this.onFatal(`Couldn't start speech recognition: ${err.message}`);
      return;
    }
    this.rec = rec;
  }

  // Switch language on the fly: end the current session; onend starts a new one.
  setLang(lang) {
    if (lang === this.lang) return;
    this.lang = lang;
    this.failures = 0;
    this.onInterim('', this.speaker);
    try {
      this.rec?.abort();
    } catch {
      /* already ended */
    }
  }

  stop() {
    this.running = false;
    clearTimeout(this.timer);
    try {
      this.rec?.stop();
    } catch {
      /* already stopped */
    }
  }
}

// ---------------------------------------------------------------------------
// Any OpenAI-compatible /audio/transcriptions endpoint (OpenAI, Groq…).
// Records the stream in pieces cut at natural pauses and sends each piece.
// ---------------------------------------------------------------------------
const SPEECH_RMS = 0.012; // above this a 100 ms frame counts as voice
const MIN_PIECE_MS = 3500; // shortest piece cut at a pause
const MAX_PIECE_MS = 15000; // longest piece
const PAUSE_MS = 700; // silence that closes a piece
const IDLE_RESET_MS = 12000; // restart silent recordings so they stay small
const REQUEST_TIMEOUT_MS = 30000;

// Phrases Whisper tends to invent on silence or noise, in several languages.
const HALLUCINATIONS = [
  /amara\.org/i,
  /subt[ií]tulos (realizados|por|creados)/i,
  /gracias por ver el v[ií]deo/i,
  /^¡?gracias\.?!?$/i,
  /thanks? (you )?for watching/i,
  /^(\.|…|-)+$/,
];

export function isHallucination(text) {
  return HALLUCINATIONS.some((re) => re.test(text.trim()));
}

export class WhisperEngine {
  constructor({
    stream,
    analyser,
    speaker,
    baseUrl,
    apiKey,
    model,
    language,
    onInterim = noop,
    onFinal = noop,
    onWarn = noop,
    onFatal = noop,
  }) {
    Object.assign(this, { stream, analyser, speaker, apiKey, model, language, onInterim, onFinal, onWarn, onFatal });
    this.baseUrl = String(baseUrl || 'https://api.openai.com/v1').replace(/\/+$/, '');
    this.running = false;
    this.buf = new Float32Array(analyser.fftSize);
    this.seq = 0;
    this.nextEmit = 0;
    this.results = new Map();
    this.lastText = '';
    this.inFlight = 0;
  }

  start() {
    if (!this.apiKey) {
      this.onFatal('The transcription service needs a key (Settings → Transcription).');
      return;
    }
    this.mime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? 'audio/webm;codecs=opus' : 'audio/webm';
    this.running = true;
    this._record();
    this.meter = setInterval(() => this._tick(), 100);
  }

  _record() {
    if (!this.running || !this.stream.active) return;
    const piece = { chunks: [], startedAt: performance.now(), voicedMs: 0, silentMs: 0 };
    const rec = new MediaRecorder(this.stream, { mimeType: this.mime, audioBitsPerSecond: 32000 });
    rec.ondataavailable = (e) => e.data.size && piece.chunks.push(e.data);
    rec.onstop = () => {
      const blob = new Blob(piece.chunks, { type: this.mime });
      if (piece.voicedMs >= 300 && blob.size > 1500) this._send(blob, this.seq++);
      else if (!this.inFlight) this.onInterim('', this.speaker);
      this._record();
    };
    rec.start();
    this.piece = piece;
    this.rec = rec;
  }

  _tick() {
    const { rec, piece } = this;
    if (!rec || rec.state !== 'recording') return;
    const elapsed = performance.now() - piece.startedAt;
    if (rms(this.analyser, this.buf) > SPEECH_RMS) {
      piece.voicedMs += 100;
      piece.silentMs = 0;
      this.onInterim('…', this.speaker);
    } else {
      piece.silentMs += 100;
    }
    const pauseCut = elapsed >= MIN_PIECE_MS && piece.voicedMs > 0 && piece.silentMs >= PAUSE_MS;
    const maxCut = elapsed >= MAX_PIECE_MS;
    const idleCut = piece.voicedMs === 0 && elapsed >= IDLE_RESET_MS;
    if (pauseCut || maxCut || idleCut) rec.stop();
  }

  async _send(blob, seq) {
    this.inFlight++;
    let text = '';
    try {
      const form = new FormData();
      form.append('file', blob, 'audio.webm');
      form.append('model', this.model);
      if (this.language) form.append('language', this.language);
      if (this.lastText) form.append('prompt', this.lastText.slice(-200));
      form.append('response_format', 'json');
      const res = await fetch(`${this.baseUrl}/audio/transcriptions`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${this.apiKey}` },
        body: form,
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      if (!res.ok) {
        const detail = (await res.text().catch(() => '')).slice(0, 200);
        if (res.status === 401 || res.status === 403) {
          this.stop();
          this.onFatal(`The transcription service rejected the key (HTTP ${res.status}). Check it in Settings.`);
          return;
        }
        throw new Error(`HTTP ${res.status} ${detail}`);
      }
      const data = await res.json();
      text = String(data.text || '').trim();
    } catch (err) {
      this.onWarn(`Transcription: ${err.message}`);
    } finally {
      this.inFlight--;
    }

    // Requests can come back out of order: emit them in recording order.
    this.results.set(seq, text);
    while (this.results.has(this.nextEmit)) {
      const t = this.results.get(this.nextEmit);
      this.results.delete(this.nextEmit);
      this.nextEmit++;
      if (t && !isHallucination(t)) {
        this.lastText = t;
        this.onFinal(t, this.speaker);
      }
    }
    if (!this.inFlight) this.onInterim('', this.speaker);
  }

  // ISO-639-1 code ('es', 'en'), or empty to let the service detect it.
  setLanguage(language) {
    this.language = language || '';
  }

  stop() {
    this.running = false;
    clearInterval(this.meter);
    if (this.rec?.state === 'recording') this.rec.stop(); // sends the last piece
  }
}
