import type { WeaponId } from '../shared/types';

export class TacticalAudio {
  private ctx: AudioContext | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  public muted = false;

  private ensureContext(): AudioContext | null {
    if (this.muted) return null;
    if (!this.ctx && typeof window !== 'undefined') {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    if (this.ctx && !this.noiseBuffer) {
      const sr = this.ctx.sampleRate;
      const len = sr * 1.2;
      const buf = this.ctx.createBuffer(1, len, sr);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) {
        data[i] = Math.random() * 2 - 1;
      }
      this.noiseBuffer = buf;
    }
    return this.ctx;
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
  }

  public playGunshot(weaponId: WeaponId, distance = 0): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.noiseBuffer) return;

    const atten = distance <= 3 ? 1 : Math.max(0.06, 1 / (1 + distance * 0.045));
    const now = ctx.currentTime;
    const pitchJitter = 0.93 + Math.random() * 0.14;

    const profiles: Record<WeaponId, { crackFreq: number; bodyFreq: number; decay: number; gain: number }> = {
      kar98k: { crackFreq: 1150, bodyFreq: 88, decay: 0.34, gain: 0.52 },
      sks: { crackFreq: 1400, bodyFreq: 110, decay: 0.24, gain: 0.44 },
      m416: { crackFreq: 1650, bodyFreq: 132, decay: 0.18, gain: 0.38 },
      ump45: { crackFreq: 1200, bodyFreq: 155, decay: 0.13, gain: 0.32 },
      p1911: { crackFreq: 1850, bodyFreq: 170, decay: 0.12, gain: 0.28 },
    };
    const p = profiles[weaponId];

    // 1. Supersonic crack noise burst
    const noise = ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(p.crackFreq * pitchJitter * (distance > 35 ? 0.65 : 1), now);
    filter.Q.value = 0.8;

    const noiseGain = ctx.createGain();
    noiseGain.gain.setValueAtTime(p.gain * atten, now);
    noiseGain.gain.exponentialRampToValueAtTime(0.001, now + p.decay);

    noise.connect(filter);
    filter.connect(noiseGain);
    noiseGain.connect(ctx.destination);
    noise.start(now);
    noise.stop(now + p.decay + 0.02);

    // 2. Low-end chamber punch thump
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(p.bodyFreq * pitchJitter, now);
    osc.frequency.exponentialRampToValueAtTime(32, now + p.decay * 0.6);

    const oscGain = ctx.createGain();
    oscGain.gain.setValueAtTime(p.gain * 0.85 * atten, now);
    oscGain.gain.exponentialRampToValueAtTime(0.001, now + p.decay * 0.65);

    osc.connect(oscGain);
    oscGain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + p.decay * 0.7);
  }

  public playHitMarker(isHeadshot: boolean, isKill: boolean): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    osc.type = isHeadshot ? 'sawtooth' : 'triangle';
    osc.frequency.setValueAtTime(isHeadshot ? 1950 : 1280, now);
    osc.frequency.exponentialRampToValueAtTime(isHeadshot ? 780 : 520, now + 0.065);

    const g = ctx.createGain();
    g.gain.setValueAtTime(isHeadshot ? 0.24 : 0.16, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.075);

    osc.connect(g);
    g.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.08);

    if (isKill) {
      const kOsc = ctx.createOscillator();
      kOsc.type = 'sine';
      kOsc.frequency.setValueAtTime(520, now + 0.05);
      kOsc.frequency.exponentialRampToValueAtTime(880, now + 0.16);
      const kg = ctx.createGain();
      kg.gain.setValueAtTime(0.18, now + 0.05);
      kg.gain.exponentialRampToValueAtTime(0.001, now + 0.2);
      kOsc.connect(kg);
      kg.connect(ctx.destination);
      kOsc.start(now + 0.05);
      kOsc.stop(now + 0.21);
    }
  }

  public playReload(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    [0, 0.22].forEach((offset, i) => {
      const osc = ctx.createOscillator();
      osc.type = 'square';
      osc.frequency.setValueAtTime(i === 0 ? 420 : 640, now + offset);
      osc.frequency.exponentialRampToValueAtTime(180, now + offset + 0.05);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.08, now + offset);
      g.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.06);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(now + offset);
      osc.stop(now + offset + 0.07);
    });
  }

  public playLoot(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(580, now);
    osc.frequency.exponentialRampToValueAtTime(920, now + 0.09);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.12, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
    osc.connect(g);
    g.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.12);
  }

  public playFootstep(): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.noiseBuffer) return;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 320 + Math.random() * 110;

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.065, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.075);

    src.connect(lp);
    lp.connect(g);
    g.connect(ctx.destination);
    src.start(now);
    src.stop(now + 0.08);
  }

  public playHurt(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(160, now);
    osc.frequency.exponentialRampToValueAtTime(55, now + 0.16);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.22, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
    osc.connect(g);
    g.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.19);
  }

  public playMatchEnd(victory: boolean): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const notes = victory ? [440, 554.37, 659.25, 880] : [311.13, 277.18, 220];
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      osc.type = victory ? 'triangle' : 'sawtooth';
      osc.frequency.setValueAtTime(freq, now + i * 0.13);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.14, now + i * 0.13);
      g.gain.exponentialRampToValueAtTime(0.001, now + i * 0.13 + 0.45);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(now + i * 0.13);
      osc.stop(now + i * 0.13 + 0.48);
    });
  }
}
