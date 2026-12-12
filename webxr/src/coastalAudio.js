/**
 * Procedural Web Audio coastal surf & paddle splash synthesizer (zero audio file downloads).
 * Unlocks cleanly on first user interaction (Enter VR / Play Desktop click).
 */
export class CoastalAudio {
  constructor() {
    this._ctx = null;
    this._surfGain = null;
    this._surfFilter = null;
    this._splashGain = null;
    this._started = false;
    this._phase = 0.0;
  }

  start() {
    if (this._started) {
      if (this._ctx && this._ctx.state === 'suspended') this._ctx.resume();
      return;
    }
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;

    this._ctx = new AudioCtx();
    const sr = this._ctx.sampleRate;
    const len = sr * 3;
    const buf = this._ctx.createBuffer(1, len, sr);
    const data = buf.getChannelData(0);

    // Pink-ish noise buffer for warm ocean surf
    let b0 = 0, b1 = 0, b2 = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.997 * b0 + white * 0.029;
      b1 = 0.985 * b1 + white * 0.032;
      b2 = 0.950 * b2 + white * 0.048;
      data[i] = Math.max(-1, Math.min(1, (b0 + b1 + b2 + white * 0.12) * 0.65));
    }

    const surfSrc = this._ctx.createBufferSource();
    surfSrc.buffer = buf;
    surfSrc.loop = true;

    this._surfFilter = this._ctx.createBiquadFilter();
    this._surfFilter.type = 'lowpass';
    this._surfFilter.frequency.value = 380;

    this._surfGain = this._ctx.createGain();
    this._surfGain.gain.value = 0.12;

    surfSrc.connect(this._surfFilter);
    this._surfFilter.connect(this._surfGain);
    this._surfGain.connect(this._ctx.destination);
    surfSrc.start();

    // Separate band-pass splash channel
    const splashSrc = this._ctx.createBufferSource();
    splashSrc.buffer = buf;
    splashSrc.loop = true;
    const splashFilter = this._ctx.createBiquadFilter();
    splashFilter.type = 'bandpass';
    splashFilter.frequency.value = 1100;
    this._splashGain = this._ctx.createGain();
    this._splashGain.gain.value = 0.0;

    splashSrc.connect(splashFilter);
    splashFilter.connect(this._splashGain);
    this._splashGain.connect(this._ctx.destination);
    splashSrc.start();

    this._started = true;
  }

  triggerSplash(intensity = 0.5) {
    if (!this._ctx || !this._splashGain) return;
    const now = this._ctx.currentTime;
    this._splashGain.gain.cancelScheduledValues(now);
    this._splashGain.gain.setValueAtTime(Math.min(0.26, intensity * 0.24), now);
    this._splashGain.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
  }

  update(delta, speedMps, isRiding) {
    if (!this._ctx || !this._surfGain || !this._surfFilter) return;
    this._phase += delta * 0.45;
    const surfAmp = 0.11 + 0.03 * Math.sin(this._phase) + Math.min(speedMps / 12.0, 1.0) * 0.16 + (isRiding ? 0.09 : 0.0);
    const freq = 320 + speedMps * 75 + (isRiding ? 220 : 0);
    this._surfGain.gain.setTargetAtTime(surfAmp, this._ctx.currentTime, 0.08);
    this._surfFilter.frequency.setTargetAtTime(freq, this._ctx.currentTime, 0.08);
  }
}
