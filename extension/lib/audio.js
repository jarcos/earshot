// Tab (and optional microphone) audio capture for the side panel.
//
// chrome.tabCapture gives a stream id for the tab; getUserMedia turns it into
// a MediaStream. Capturing a tab silences it for the user, so the captured
// audio is routed back to the speakers through an AudioContext.

export function getTabStreamId(tabId) {
  return new Promise((resolve, reject) => {
    chrome.tabCapture.getMediaStreamId({ targetTabId: tabId }, (streamId) => {
      const err = chrome.runtime.lastError;
      if (err || !streamId) {
        const raw = err?.message || 'no audio stream';
        const error = new Error(friendlyCaptureError(raw));
        if (/not been invoked|activeTab/i.test(raw)) error.code = 'not-invoked';
        reject(error);
      } else {
        resolve(streamId);
      }
    });
  });
}

export function friendlyCaptureError(message) {
  if (/not been invoked|activeTab/i.test(message)) {
    return (
      'Chrome only lets Earshot listen to a tab after you click its toolbar icon on that tab. ' +
      'Click the Earshot icon (or press Alt+Shift+L) on the tab you want to hear, and it will start on its own.'
    );
  }
  if (/Chrome pages|chrome:\/\/|cannot be captured/i.test(message)) {
    return "Chrome doesn't allow capturing its own pages (chrome://, the Web Store…). Open the meeting or video in a regular tab.";
  }
  if (/active stream/i.test(message)) {
    return 'This tab is already being captured (maybe by another extension or an earlier session). Stop that capture or reload the tab and try again.';
  }
  return `Couldn't capture the tab's audio: ${message}`;
}

export function rms(analyser, buffer) {
  analyser.getFloatTimeDomainData(buffer);
  let sum = 0;
  for (let i = 0; i < buffer.length; i++) sum += buffer[i] * buffer[i];
  return Math.sqrt(sum / buffer.length);
}

export class AudioSession {
  constructor() {
    this.ctx = null;
    this.tabStream = null;
    this.micStream = null;
    this.tabSource = null;
    this.micSource = null;
    this.tabAnalyser = null;
    this.micAnalyser = null;
    this.micError = null;
    this._mixDest = null;
    this._buf = new Float32Array(1024);
    this._endedHandlers = [];
  }

  async start({ tabId, includeMic }) {
    const streamId = await getTabStreamId(tabId);
    try {
      this.tabStream = await navigator.mediaDevices.getUserMedia({
        audio: { mandatory: { chromeMediaSource: 'tab', chromeMediaSourceId: streamId } },
        video: false,
      });
    } catch (err) {
      throw new Error(friendlyCaptureError(err.message || String(err)));
    }

    this.ctx = new AudioContext();
    this.tabSource = this.ctx.createMediaStreamSource(this.tabStream);
    this.tabSource.connect(this.ctx.destination); // keep the tab audible
    this.tabAnalyser = this._analyser(this.tabSource);

    const track = this.tabStream.getAudioTracks()[0];
    track.addEventListener('ended', () => this._endedHandlers.forEach((fn) => fn()));

    if (includeMic) {
      try {
        this.micStream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
          video: false,
        });
        this.micSource = this.ctx.createMediaStreamSource(this.micStream);
        this.micAnalyser = this._analyser(this.micSource); // never sent to the speakers: no echo
      } catch (err) {
        this.micError = err;
        this.micStream = null;
      }
    }

    if (this.ctx.state === 'suspended') {
      try {
        await this.ctx.resume();
      } catch {
        /* the panel shows a button to resume it */
      }
    }
  }

  _analyser(source) {
    const analyser = this.ctx.createAnalyser();
    analyser.fftSize = 1024;
    source.connect(analyser);
    return analyser;
  }

  get suspended() {
    return this.ctx?.state === 'suspended';
  }

  resume() {
    return this.ctx?.resume();
  }

  onEnded(fn) {
    this._endedHandlers.push(fn);
  }

  // One track with the tab and the microphone mixed, for engines that can
  // only take a single input.
  mixedTrack() {
    if (!this._mixDest) {
      this._mixDest = this.ctx.createMediaStreamDestination();
      this.tabSource.connect(this._mixDest);
      this.micSource?.connect(this._mixDest);
    }
    return this._mixDest.stream.getAudioTracks()[0];
  }

  level() {
    if (!this.tabAnalyser) return 0;
    let level = rms(this.tabAnalyser, this._buf);
    if (this.micAnalyser) level = Math.max(level, rms(this.micAnalyser, this._buf));
    return level;
  }

  stop() {
    for (const s of [this.tabStream, this.micStream, this._mixDest?.stream]) {
      s?.getTracks().forEach((t) => t.stop());
    }
    this.ctx?.close().catch(() => {});
    this.ctx = null;
  }
}
