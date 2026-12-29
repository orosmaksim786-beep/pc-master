/**
 * Procedural Web Audio API sound engine for PC Master Lab 3D.
 * Zero external files — synthesizes screwdrivers, latches, thermal paste squish,
 * compressed air, fan acoustics (RPM/temp reactive), BIOS speaker beeps, sparks, and PSU explosion.
 */
export class LabSoundEngine {
  private ctx: AudioContext | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private fanGain: GainNode | null = null;
  private fanFilter: BiquadFilterNode | null = null;
  private fanHumOsc: OscillatorNode | null = null;
  private fanHumGain: GainNode | null = null;
  private muted = false;
  private unlocked = false;

  public setMuted(muted: boolean) {
    this.muted = muted;
    if (this.fanGain && this.ctx) {
      this.fanGain.gain.setTargetAtTime(muted ? 0 : 0.0, this.ctx.currentTime, 0.08);
    }
    if (this.fanHumGain && this.ctx) {
      this.fanHumGain.gain.setTargetAtTime(muted ? 0 : 0.0, this.ctx.currentTime, 0.08);
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public unlock() {
    if (this.unlocked && this.ctx) {
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      return;
    }
    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx();
      this.noiseBuffer = this.createNoiseBuffer(this.ctx, 2.0);
      this.setupFanLoop(this.ctx);
      this.unlocked = true;
    } catch {
      // Web Audio unavailable
    }
  }

  private createNoiseBuffer(ctx: AudioContext, seconds: number): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * seconds);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  private setupFanLoop(ctx: AudioContext) {
    if (!this.noiseBuffer) return;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 280;
    filter.Q.value = 0.85;

    const gain = ctx.createGain();
    gain.gain.value = 0;

    src.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    src.start();

    // Subtle brushless motor whine
    const hum = ctx.createOscillator();
    hum.type = 'triangle';
    hum.frequency.value = 95;
    const humGain = ctx.createGain();
    humGain.gain.value = 0;
    hum.connect(humGain);
    humGain.connect(ctx.destination);
    hum.start();

    this.fanFilter = filter;
    this.fanGain = gain;
    this.fanHumOsc = hum;
    this.fanHumGain = humGain;
  }

  public updateFan(rpm: number, active: boolean, cpuTemp: number) {
    if (!this.ctx || !this.fanGain || !this.fanFilter || !this.fanHumOsc || !this.fanHumGain) return;
    const now = this.ctx.currentTime;
    if (this.muted || !active || rpm <= 10) {
      this.fanGain.gain.setTargetAtTime(0, now, 0.25);
      this.fanHumGain.gain.setTargetAtTime(0, now, 0.25);
      return;
    }
    const norm = Math.min(1, Math.max(0, rpm / 3000));
    const hotBoost = cpuTemp > 80 ? Math.min(0.035, ((cpuTemp - 80) / 25) * 0.035) : 0;
    this.fanFilter.frequency.setTargetAtTime(220 + norm * 1200, now, 0.18);
    this.fanGain.gain.setTargetAtTime(0.012 + norm * 0.055 + hotBoost, now, 0.18);
    this.fanHumOsc.frequency.setTargetAtTime(80 + norm * 210, now, 0.2);
    this.fanHumGain.gain.setTargetAtTime(0.002 + norm * 0.008, now, 0.2);
  }

  private ensureReady(): AudioContext | null {
    if (this.muted) return null;
    if (!this.unlocked) this.unlock();
    if (!this.ctx) return null;
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  public playScrewdriver() {
    const ctx = this.ensureReady();
    if (!ctx || !this.noiseBuffer) return;
    const now = ctx.currentTime;

    // Electric torque motor whir
    const osc = ctx.createOscillator();
    const oscGain = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(140, now);
    osc.frequency.exponentialRampToValueAtTime(340, now + 0.16);
    osc.frequency.exponentialRampToValueAtTime(110, now + 0.3);

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(950, now);

    oscGain.gain.setValueAtTime(0.001, now);
    oscGain.gain.linearRampToValueAtTime(0.09, now + 0.04);
    oscGain.gain.exponentialRampToValueAtTime(0.001, now + 0.32);

    osc.connect(lp);
    lp.connect(oscGain);
    oscGain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.34);

    // Metallic ratchet click at the end
    const click = ctx.createOscillator();
    const clickGain = ctx.createGain();
    click.type = 'square';
    click.frequency.setValueAtTime(1450, now + 0.26);
    click.frequency.exponentialRampToValueAtTime(420, now + 0.3);
    clickGain.gain.setValueAtTime(0.07, now + 0.26);
    clickGain.gain.exponentialRampToValueAtTime(0.001, now + 0.31);
    click.connect(clickGain);
    clickGain.connect(ctx.destination);
    click.start(now + 0.26);
    click.stop(now + 0.32);
  }

  public playLatchClick() {
    const ctx = this.ensureReady();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(980, now);
    osc.frequency.exponentialRampToValueAtTime(240, now + 0.055);
    gain.gain.setValueAtTime(0.14, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.065);
  }

  public playPartSnap() {
    const ctx = this.ensureReady();
    if (!ctx) return;
    const now = ctx.currentTime;

    // Low solid seating thud
    const thud = ctx.createOscillator();
    const thudGain = ctx.createGain();
    thud.type = 'sine';
    thud.frequency.setValueAtTime(185, now);
    thud.frequency.exponentialRampToValueAtTime(62, now + 0.11);
    thudGain.gain.setValueAtTime(0.18, now);
    thudGain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
    thud.connect(thudGain);
    thudGain.connect(ctx.destination);
    thud.start(now);
    thud.stop(now + 0.13);

    // Crisp lock click slightly after
    const snap = ctx.createOscillator();
    const snapGain = ctx.createGain();
    snap.type = 'square';
    snap.frequency.setValueAtTime(1600, now + 0.035);
    snap.frequency.exponentialRampToValueAtTime(600, now + 0.075);
    snapGain.gain.setValueAtTime(0.06, now + 0.035);
    snapGain.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
    snap.connect(snapGain);
    snapGain.connect(ctx.destination);
    snap.start(now + 0.035);
    snap.stop(now + 0.085);
  }

  public playCablePlug() {
    const ctx = this.ensureReady();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(640, now);
    osc.frequency.exponentialRampToValueAtTime(220, now + 0.045);
    gain.gain.setValueAtTime(0.08, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.05);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.055);
  }

  public playPasteSquish() {
    const ctx = this.ensureReady();
    if (!ctx || !this.noiseBuffer) return;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(420, now);
    filter.frequency.exponentialRampToValueAtTime(980, now + 0.09);
    filter.Q.value = 3.2;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.085, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.11);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    src.start(now);
    src.stop(now + 0.12);
  }

  public playAirDust() {
    const ctx = this.ensureReady();
    if (!ctx || !this.noiseBuffer) return;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.setValueAtTime(2200, now);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.11, now + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.24);

    src.connect(hp);
    hp.connect(gain);
    gain.connect(ctx.destination);
    src.start(now);
    src.stop(now + 0.25);
  }

  public playDropError() {
    const ctx = this.ensureReady();
    if (!ctx) return;
    const now = ctx.currentTime;
    [420, 290, 195].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(freq, now + i * 0.075);
      gain.gain.setValueAtTime(0.11, now + i * 0.075);
      gain.gain.exponentialRampToValueAtTime(0.001, now + i * 0.075 + 0.12);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + i * 0.075);
      osc.stop(now + i * 0.075 + 0.13);
    });
  }

  public playBeep(pattern: 'ok' | 'ram' | 'pins') {
    const ctx = this.ensureReady();
    if (!ctx) return;
    const now = ctx.currentTime;
    const schedule: Array<[number, number, number]> =
      pattern === 'ok'
        ? [[0, 0.09, 980]]
        : pattern === 'ram'
          ? [
              [0, 0.36, 780],
              [0.46, 0.12, 780],
              [0.64, 0.12, 780],
            ]
          : [
              [0, 0.32, 620],
              [0.42, 0.32, 620],
              [0.84, 0.32, 620],
            ];

    for (const [offset, dur, freq] of schedule) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'square';
      osc.frequency.setValueAtTime(freq, now + offset);
      gain.gain.setValueAtTime(0.08, now + offset);
      gain.gain.setValueAtTime(0.08, now + offset + dur - 0.01);
      gain.gain.exponentialRampToValueAtTime(0.001, now + offset + dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + offset);
      osc.stop(now + offset + dur + 0.01);
    }
  }

  public playPowerUp() {
    const ctx = this.ensureReady();
    if (!ctx) return;
    const now = ctx.currentTime;
    // Relay click
    this.playLatchClick();
    // Rising soft synth chime
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(220, now + 0.08);
    osc.frequency.exponentialRampToValueAtTime(660, now + 0.55);
    gain.gain.setValueAtTime(0.001, now + 0.08);
    gain.gain.linearRampToValueAtTime(0.07, now + 0.16);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.6);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now + 0.08);
    osc.stop(now + 0.62);
  }

  public playSpark() {
    const ctx = this.ensureReady();
    if (!ctx || !this.noiseBuffer) return;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(3400 + Math.random() * 2000, now);
    bp.Q.value = 1.6;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.22, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);

    src.connect(bp);
    bp.connect(gain);
    gain.connect(ctx.destination);
    src.start(now);
    src.stop(now + 0.1);
  }

  public playExplosion() {
    const ctx = this.ensureReady();
    if (!ctx || !this.noiseBuffer) return;
    const now = ctx.currentTime;

    // Deep capacitor boom
    const boom = ctx.createOscillator();
    const boomGain = ctx.createGain();
    boom.type = 'sine';
    boom.frequency.setValueAtTime(140, now);
    boom.frequency.exponentialRampToValueAtTime(26, now + 0.55);
    boomGain.gain.setValueAtTime(0.42, now);
    boomGain.gain.exponentialRampToValueAtTime(0.001, now + 0.65);
    boom.connect(boomGain);
    boomGain.connect(ctx.destination);
    boom.start(now);
    boom.stop(now + 0.68);

    // Filtered crack & sizzle blast
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(4200, now);
    lp.frequency.exponentialRampToValueAtTime(320, now + 0.9);
    const nGain = ctx.createGain();
    nGain.gain.setValueAtTime(0.32, now);
    nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.95);
    src.connect(lp);
    lp.connect(nGain);
    nGain.connect(ctx.destination);
    src.start(now);
    src.stop(now + 1.0);
  }

  public playBuy() {
    const ctx = this.ensureReady();
    if (!ctx) return;
    const now = ctx.currentTime;
    [523.25, 659.25, 783.99].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now + i * 0.06);
      gain.gain.setValueAtTime(0.09, now + i * 0.06);
      gain.gain.exponentialRampToValueAtTime(0.001, now + i * 0.06 + 0.16);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + i * 0.06);
      osc.stop(now + i * 0.06 + 0.18);
    });
  }

  public dispose() {
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
  }
}

export const soundEngine = new LabSoundEngine();
