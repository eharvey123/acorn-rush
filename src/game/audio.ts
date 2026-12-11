/**
 * Pure Web Audio API procedural soundscape for Acorn Rush:
 * gentle autumn breeze, distant backyard songbirds, surface-matched pawsteps,
 * bark claw clicks, crunchy leaf rustles, pentatonic nut chimes, squirrel chatter,
 * and nest stash celebrations — zero external asset files needed.
 */
export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private windGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private muted = false;
  private birdTimer = 2.8;

  unlock() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      return;
    }

    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    this.ctx = new AudioCtx();
    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.value = this.muted ? 0 : 0.48;
    this.masterGain.connect(this.ctx.destination);

    // Pre-bake 2s pink-ish noise buffer for breeze, leaf crunches, and paw steps
    const sampleRate = this.ctx.sampleRate;
    const len = sampleRate * 2;
    this.noiseBuffer = this.ctx.createBuffer(1, len, sampleRate);
    const data = this.noiseBuffer.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.997 * b0 + white * 0.029;
      b1 = 0.985 * b1 + white * 0.032;
      b2 = 0.950 * b2 + white * 0.048;
      data[i] = (b0 + b1 + b2 + white * 0.18) * 0.7;
    }

    // Ambient gentle rural autumn breeze
    const windSrc = this.ctx.createBufferSource();
    windSrc.buffer = this.noiseBuffer;
    windSrc.loop = true;

    const windFilter = this.ctx.createBiquadFilter();
    windFilter.type = 'bandpass';
    windFilter.frequency.value = 340;
    windFilter.Q.value = 1.4;

    this.windGain = this.ctx.createGain();
    this.windGain.gain.value = 0.06;

    windSrc.connect(windFilter);
    windFilter.connect(this.windGain);
    this.windGain.connect(this.masterGain);
    windSrc.start();
  }

  toggleMute(): boolean {
    this.muted = !this.muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : 0.48, this.ctx.currentTime, 0.04);
    }
    return this.muted;
  }

  isMuted(): boolean {
    return this.muted;
  }

  updateAmbience(dt: number, isGliding: boolean) {
    if (!this.ctx || !this.masterGain || this.muted) return;

    // Swell wind gently when gliding through the treetops!
    if (this.windGain) {
      const target = isGliding ? 0.24 : 0.06;
      this.windGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.12);
    }

    // Occasional soft distant backyard songbird trill
    this.birdTimer -= dt;
    if (this.birdTimer <= 0) {
      this.birdTimer = 5.5 + Math.random() * 7.5;
      this.playDistantBird();
    }
  }

  private playDistantBird() {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const base = 2400 + Math.random() * 900;
    const notes = 2 + Math.floor(Math.random() * 2);

    for (let i = 0; i < notes; i++) {
      const t = now + i * 0.13;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(base, t);
      osc.frequency.exponentialRampToValueAtTime(base * (1.2 + Math.random() * 0.15), t + 0.06);
      osc.frequency.exponentialRampToValueAtTime(base * 0.95, t + 0.11);

      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(0.025, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.115);

      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.12);
    }
  }

  playStep(surface: 'grass' | 'leaves' | 'wood' | 'stone' | 'roof' | 'fence' | 'branch' | 'bark') {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;

    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    const g = this.ctx.createGain();

    if (surface === 'leaves') {
      filter.type = 'bandpass';
      filter.frequency.value = 1800 + Math.random() * 900;
      filter.Q.value = 1.2;
      g.gain.setValueAtTime(0.18, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
    } else if (surface === 'bark') {
      // Crisp tiny squirrel claws gripping tree bark
      filter.type = 'highpass';
      filter.frequency.value = 1600 + Math.random() * 600;
      g.gain.setValueAtTime(0.14, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.045);
    } else if (surface === 'wood' || surface === 'fence' || surface === 'branch' || surface === 'roof') {
      filter.type = 'bandpass';
      filter.frequency.value = 460 + Math.random() * 200;
      filter.Q.value = 2.8;
      g.gain.setValueAtTime(0.15, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.055);
    } else {
      // Soft grass / stone pat
      filter.type = 'lowpass';
      filter.frequency.value = surface === 'stone' ? 1200 : 750;
      g.gain.setValueAtTime(0.09, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
    }

    src.connect(filter);
    filter.connect(g);
    g.connect(this.masterGain);
    src.start(now, Math.random() * 1.2, 0.1);
  }

  playLeafRustle() {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(2200, now);
    filter.frequency.exponentialRampToValueAtTime(1100, now + 0.25);
    filter.Q.value = 0.9;

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.28, now + 0.04);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.28);

    src.connect(filter);
    filter.connect(g);
    g.connect(this.masterGain);
    src.start(now, Math.random() * 0.8, 0.3);
  }

  playJump(isTreeLeap = false) {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(isTreeLeap ? 260 : 190, now);
    osc.frequency.exponentialRampToValueAtTime(isTreeLeap ? 540 : 390, now + 0.11);

    g.gain.setValueAtTime(0.11, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.12);

    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.13);
  }

  playNutPickup(cheekCount: number, isGolden = false) {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    // Cheerful ascending pentatonic notes as cheeks fill 1 -> 5
    const scale = [523.25, 587.33, 659.25, 783.99, 880.0];
    const freq = isGolden ? 1046.5 : scale[Math.min(scale.length - 1, Math.max(0, cheekCount - 1))];

    const notes = isGolden ? [freq * 0.75, freq, freq * 1.25, freq * 1.5] : [freq, freq * 1.25];
    notes.forEach((f, idx) => {
      const t = now + idx * 0.055;
      const osc = this.ctx!.createOscillator();
      const g = this.ctx!.createGain();
      osc.type = isGolden ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(f, t);

      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(isGolden ? 0.24 : 0.2, t + 0.012);
      g.gain.exponentialRampToValueAtTime(0.001, t + (isGolden ? 0.26 : 0.16));

      osc.connect(g);
      g.connect(this.masterGain!);
      osc.start(t);
      osc.stop(t + 0.28);
    });
  }

  playStashDeposit(count: number, comboBonus: boolean) {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const chord = [440, 554.37, 659.25, 880, 1108.73, 1318.51];
    const num = Math.min(chord.length, Math.max(2, count + (comboBonus ? 1 : 0)));

    for (let i = 0; i < num; i++) {
      const t = now + i * 0.065;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(chord[i], t);

      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(0.22, t + 0.015);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.3);

      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.32);
    }
  }

  playChatter() {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    // Playful squirrel "chirr-chirr-chirr!" bark
    for (let i = 0; i < 4; i++) {
      const t = now + i * 0.075;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sawtooth';
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = 1750;
      filter.Q.value = 3.5;

      osc.frequency.setValueAtTime(980 + i * 70, t);
      osc.frequency.exponentialRampToValueAtTime(1620, t + 0.032);
      osc.frequency.exponentialRampToValueAtTime(760, t + 0.062);

      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(0.18, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.068);

      osc.connect(filter);
      filter.connect(g);
      g.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.07);
    }
  }

  playGoldenSpawn() {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const notes = [783.99, 987.77, 1174.66, 1567.98];
    notes.forEach((f, idx) => {
      const t = now + idx * 0.08;
      const osc = this.ctx!.createOscillator();
      const g = this.ctx!.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, t);
      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(0.16, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.45);
      osc.connect(g);
      g.connect(this.masterGain!);
      osc.start(t);
      osc.stop(t + 0.48);
    });
  }

  playCountdownTick(final = false) {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(final ? 880 : 620, now);
    g.gain.setValueAtTime(0.16, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + (final ? 0.4 : 0.09));
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + (final ? 0.42 : 0.1));
  }

  playRoundFinish(won: boolean) {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const melody = won
      ? [523.25, 659.25, 783.99, 1046.5, 1318.5]
      : [440, 523.25, 493.88, 392.0];
    melody.forEach((f, idx) => {
      const t = now + idx * 0.12;
      const osc = this.ctx!.createOscillator();
      const g = this.ctx!.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(f, t);
      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(0.22, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.48);
      osc.connect(g);
      g.connect(this.masterGain!);
      osc.start(t);
      osc.stop(t + 0.5);
    });
  }
}
