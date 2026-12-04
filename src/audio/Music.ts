/**
 * Procedural music: a small step sequencer built on Web Audio oscillators.
 * "menu" is a slow, warm pad in a minor key; "race" adds bass, an arpeggio
 * and drums. `intensity` (0..1) brings in extra layers (final lap).
 */
export type MusicStyle = "menu" | "race" | "off";

// A–minor–ish progressions (semitones from A2 = 110 Hz).
const PROGRESSIONS: Record<"menu" | "race", number[][]> = {
  menu: [
    [0, 3, 7, 12],
    [-4, 0, 3, 8],
    [-7, -3, 0, 5],
    [-5, -1, 2, 7],
  ],
  race: [
    [0, 3, 7, 10],
    [-4, 0, 3, 7],
    [-2, 2, 5, 9],
    [-5, -1, 2, 7],
  ],
};

const hz = (semi: number) => 110 * 2 ** (semi / 12);

export class Music {
  private readonly out: GainNode;
  private readonly drumBus: GainNode;
  private readonly delay: DelayNode;
  private style: MusicStyle = "off";
  private timer: number | null = null;
  private nextTime = 0;
  private step = 0;
  intensity = 0;

  constructor(
    private readonly ctx: AudioContext,
    dest: AudioNode,
    private readonly noise: AudioBuffer,
  ) {
    this.out = ctx.createGain();
    this.out.gain.value = 0;
    this.out.connect(dest);
    this.drumBus = ctx.createGain();
    this.drumBus.connect(this.out);
    // A soft echo gives the synths some space.
    this.delay = ctx.createDelay(1);
    this.delay.delayTime.value = 0.375;
    const fb = ctx.createGain();
    fb.gain.value = 0.32;
    const wet = ctx.createGain();
    wet.gain.value = 0.25;
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 2200;
    this.delay.connect(lp).connect(fb).connect(this.delay);
    lp.connect(wet).connect(this.out);
  }

  get current(): MusicStyle {
    return this.style;
  }

  play(style: MusicStyle): void {
    if (style === this.style) return;
    const t = this.ctx.currentTime;
    this.out.gain.cancelScheduledValues(t);
    this.out.gain.setTargetAtTime(0, t, 0.25);
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
    this.style = style;
    if (style === "off") return;
    this.step = 0;
    this.intensity = 0;
    this.nextTime = t + 0.6;
    this.out.gain.setTargetAtTime(style === "menu" ? 0.5 : 0.38, t + 0.5, 0.6);
    // Schedule ~0.3 s ahead every 100 ms (robust to frame drops).
    this.timer = window.setInterval(() => this.schedule(), 100);
    this.schedule();
  }

  private get stepDur(): number {
    // 16th notes: menu 76 bpm, race 128 bpm.
    return 60 / (this.style === "menu" ? 76 : 128) / 4;
  }

  private schedule(): void {
    if (this.style === "off") return;
    if (this.ctx.state !== "running") {
      this.nextTime = this.ctx.currentTime + 0.1;
      return;
    }
    // After a long pause, skip ahead instead of firing a burst of notes.
    if (this.nextTime < this.ctx.currentTime - 0.2) this.nextTime = this.ctx.currentTime + 0.05;
    while (this.nextTime < this.ctx.currentTime + 0.3) {
      this.playStep(this.step, this.nextTime);
      this.nextTime += this.stepDur;
      this.step++;
    }
  }

  private playStep(step: number, t: number): void {
    const style = this.style as "menu" | "race";
    const bar = Math.floor(step / 16);
    const s = step % 16;
    const chord = PROGRESSIONS[style][bar % 4];
    const d = this.stepDur;
    if (style === "menu") {
      if (s === 0) for (const n of chord) this.pad(hz(n + 12), t, d * 16 * 1.05, 0.05);
      if (s === 0) this.tone(hz(chord[0] - 12), t, d * 16, "sine", 0.12, 300);
      if (s % 4 === 2 && Math.random() < 0.6) {
        const n = chord[Math.floor(Math.random() * chord.length)] + 24;
        this.pluck(hz(n), t, 0.045);
      }
      return;
    }
    // Race
    const hot = this.intensity > 0.5;
    if (s === 0) for (const n of chord) this.pad(hz(n + 12), t, d * 16, 0.028);
    // Bass: driving eighths with an octave jump.
    if (s % 2 === 0) this.tone(hz(chord[0] - 12 + (s % 8 === 6 ? 12 : 0)), t, d * 1.7, "sawtooth", 0.09, 420);
    // Arpeggio
    const arp = [0, 1, 2, 3, 2, 1, 2, 3];
    if (hot || bar % 2 === 1 || s >= 8) this.pluck(hz(chord[arp[s % 8]] + 24), t, hot ? 0.05 : 0.035);
    // Drums
    if (s % 4 === 0) this.kick(t);
    if (s === 4 || s === 12) this.snare(t);
    if (s % 2 === 1 || hot) this.hat(t, s % 4 === 2 ? 0.05 : 0.03);
  }

  private env(t: number, peak: number, attack: number, release: number, dur: number): GainNode {
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(peak, t + attack);
    g.gain.setValueAtTime(peak, t + Math.max(attack, dur - release));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur + release);
    g.connect(this.out);
    return g;
  }

  private tone(f: number, t: number, dur: number, type: OscillatorType, vol: number, cutoff: number): void {
    const o = this.ctx.createOscillator();
    o.type = type;
    o.frequency.value = f;
    const lp = this.ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = cutoff;
    o.connect(lp).connect(this.env(t, vol, 0.01, 0.08, dur));
    o.start(t);
    o.stop(t + dur + 0.2);
  }

  private pad(f: number, t: number, dur: number, vol: number): void {
    const g = this.env(t, vol, dur * 0.25, dur * 0.3, dur);
    const lp = this.ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 1400;
    lp.connect(g);
    for (const detune of [-7, 7]) {
      const o = this.ctx.createOscillator();
      o.type = "sawtooth";
      o.frequency.value = f;
      o.detune.value = detune;
      o.connect(lp);
      o.start(t);
      o.stop(t + dur * 1.4);
    }
  }

  private pluck(f: number, t: number, vol: number): void {
    const o = this.ctx.createOscillator();
    o.type = "triangle";
    o.frequency.value = f;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
    o.connect(g);
    g.connect(this.out);
    g.connect(this.delay);
    o.start(t);
    o.stop(t + 0.4);
  }

  private kick(t: number): void {
    const o = this.ctx.createOscillator();
    o.frequency.setValueAtTime(140, t);
    o.frequency.exponentialRampToValueAtTime(42, t + 0.12);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.32, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.25);
    o.connect(g).connect(this.drumBus);
    o.start(t);
    o.stop(t + 0.3);
  }

  private noiseHit(t: number, type: BiquadFilterType, freq: number, vol: number, len: number): void {
    const src = this.ctx.createBufferSource();
    src.buffer = this.noise;
    const f = this.ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + len);
    src.connect(f).connect(g).connect(this.drumBus);
    src.start(t, Math.random() * 0.5);
    src.stop(t + len + 0.02);
  }

  private snare(t: number): void {
    this.noiseHit(t, "bandpass", 1800, 0.22, 0.16);
    this.tone(190, t, 0.05, "triangle", 0.08, 2000);
  }

  private hat(t: number, vol: number): void {
    this.noiseHit(t, "highpass", 7500, vol, 0.04);
  }

  dispose(): void {
    this.play("off");
    this.out.disconnect();
  }
}
