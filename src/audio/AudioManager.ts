import { Music, type MusicStyle } from "./Music";
import { SongPlayer } from "./Songs";
import type { RaceMusic } from "../save/SaveManager";
/**
 * Procedural audio with the Web Audio API: no sound files needed.
 * - Engine: oscillators at the engine firing frequency, shaped by a waveshaper
 *   and a filter that opens with throttle (load) and rpm.
 * - Tires: band-passed noise that rises with sliding.
 * - Wind and surface rumble: filtered noise rising with speed.
 */

function noiseBuffer(ctx: AudioContext, seconds = 2): AudioBuffer {
  const buf = ctx.createBuffer(1, ctx.sampleRate * seconds, ctx.sampleRate);
  const d = buf.getChannelData(0);
  let last = 0;
  for (let i = 0; i < d.length; i++) {
    // Slightly pinkish noise
    const white = Math.random() * 2 - 1;
    last = 0.97 * last + 0.03 * white;
    d[i] = white * 0.5 + last * 3;
  }
  return buf;
}

function distortionCurve(amount: number): Float32Array<ArrayBuffer> {
  const n = 1024;
  const curve = new Float32Array(new ArrayBuffer(n * 4));
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / n - 1;
    curve[i] = ((1 + amount) * x) / (1 + amount * Math.abs(x));
  }
  return curve;
}

export class EngineVoice {
  private readonly osc1: OscillatorNode;
  private readonly osc2: OscillatorNode;
  private readonly sub: OscillatorNode;
  private readonly filter: BiquadFilterNode;
  private readonly gain: GainNode;
  private readonly intakeGain: GainNode;
  private readonly intakeFilter: BiquadFilterNode;
  readonly output: GainNode;
  readonly panner: PannerNode | null;

  constructor(
    private readonly ctx: AudioContext,
    destination: AudioNode,
    noise: AudioBuffer,
    private readonly cylinders: number,
    positional: boolean,
  ) {
    this.output = ctx.createGain();
    this.output.gain.value = 0;
    if (positional) {
      this.panner = ctx.createPanner();
      this.panner.panningModel = "equalpower";
      this.panner.distanceModel = "inverse";
      this.panner.refDistance = 6;
      this.panner.rolloffFactor = 1.3;
      this.output.connect(this.panner).connect(destination);
    } else {
      this.panner = null;
      this.output.connect(destination);
    }

    const shaper = ctx.createWaveShaper();
    shaper.curve = distortionCurve(cylinders === 0 ? 0.5 : 6);
    this.filter = ctx.createBiquadFilter();
    this.filter.type = "lowpass";
    this.filter.Q.value = 3;
    this.gain = ctx.createGain();
    this.gain.gain.value = 0.25;

    this.osc1 = ctx.createOscillator();
    this.osc1.type = cylinders === 0 ? "sine" : "sawtooth";
    this.osc2 = ctx.createOscillator();
    this.osc2.type = cylinders === 0 ? "triangle" : "square";
    this.sub = ctx.createOscillator();
    this.sub.type = "triangle";
    const g1 = ctx.createGain();
    g1.gain.value = 0.5;
    const g2 = ctx.createGain();
    g2.gain.value = 0.22;
    const g3 = ctx.createGain();
    g3.gain.value = 0.6;
    this.osc1.connect(g1).connect(shaper);
    this.osc2.connect(g2).connect(shaper);
    this.sub.connect(g3).connect(this.filter);
    shaper.connect(this.filter).connect(this.gain).connect(this.output);

    // Intake / mechanical noise layer
    const src = ctx.createBufferSource();
    src.buffer = noise;
    src.loop = true;
    this.intakeFilter = ctx.createBiquadFilter();
    this.intakeFilter.type = "bandpass";
    this.intakeFilter.Q.value = 1.2;
    this.intakeGain = ctx.createGain();
    this.intakeGain.gain.value = 0;
    src.connect(this.intakeFilter).connect(this.intakeGain).connect(this.output);
    src.start();

    this.osc1.start();
    this.osc2.start();
    this.sub.start();
  }

  update(rpm: number, throttle: number, volume: number, limiter: boolean): void {
    const t = this.ctx.currentTime;
    if (this.cylinders === 0) {
      // Electric motor: a clean whine rising with speed, inverter buzz under load.
      const whine = 120 + rpm * 0.11;
      this.osc1.frequency.setTargetAtTime(whine, t, 0.03);
      this.osc2.frequency.setTargetAtTime(whine * 1.5, t, 0.03);
      this.sub.frequency.setTargetAtTime(whine * 0.5, t, 0.03);
      this.filter.frequency.setTargetAtTime(1800 + rpm * 0.2, t, 0.05);
      this.intakeFilter.frequency.setTargetAtTime(3000 + rpm * 0.3, t, 0.05);
      this.intakeGain.gain.setTargetAtTime(0.02 + throttle * 0.05, t, 0.05);
      this.gain.gain.setTargetAtTime(0.05 + 0.09 * throttle + rpm / 150000, t, 0.05);
      this.output.gain.setTargetAtTime(volume, t, 0.08);
      return;
    }
    const fire = (rpm / 60) * (this.cylinders / 2);
    const wobble = limiter ? (Math.random() - 0.5) * 12 : 0;
    this.osc1.frequency.setTargetAtTime(fire + wobble, t, 0.02);
    this.osc2.frequency.setTargetAtTime(fire * 0.5 + 0.7, t, 0.02);
    this.sub.frequency.setTargetAtTime(fire * 0.25, t, 0.02);
    const load = 0.35 + throttle * 0.65;
    this.filter.frequency.setTargetAtTime(250 + rpm * 0.18 * load + throttle * 900, t, 0.04);
    this.intakeFilter.frequency.setTargetAtTime(600 + rpm * 0.4, t, 0.05);
    this.intakeGain.gain.setTargetAtTime(throttle * 0.08 * (rpm / 7000), t, 0.05);
    this.gain.gain.setTargetAtTime(0.16 + 0.14 * load, t, 0.05);
    this.output.gain.setTargetAtTime(volume, t, 0.08);
  }

  setPosition(x: number, y: number, z: number): void {
    if (!this.panner) return;
    const t = this.ctx.currentTime;
    this.panner.positionX.setTargetAtTime(x, t, 0.05);
    this.panner.positionY.setTargetAtTime(y, t, 0.05);
    this.panner.positionZ.setTargetAtTime(z, t, 0.05);
  }

  stop(): void {
    const t = this.ctx.currentTime;
    this.output.gain.setTargetAtTime(0, t, 0.05);
    setTimeout(() => {
      for (const o of [this.osc1, this.osc2, this.sub]) {
        try {
          o.stop();
        } catch {
          /* already stopped */
        }
      }
      this.output.disconnect();
    }, 400);
  }
}

class NoiseLayer {
  readonly gain: GainNode;
  readonly filter: BiquadFilterNode;
  private readonly src: AudioBufferSourceNode;

  constructor(ctx: AudioContext, dest: AudioNode, noise: AudioBuffer, type: BiquadFilterType, freq: number, q: number) {
    const src = ctx.createBufferSource();
    src.buffer = noise;
    src.loop = true;
    src.playbackRate.value = 0.9 + Math.random() * 0.2;
    this.filter = ctx.createBiquadFilter();
    this.filter.type = type;
    this.filter.frequency.value = freq;
    this.filter.Q.value = q;
    this.gain = ctx.createGain();
    this.gain.gain.value = 0;
    src.connect(this.filter).connect(this.gain).connect(dest);
    src.start();
    this.src = src;
  }

  stop(): void {
    this.src.stop();
    this.gain.disconnect();
  }
}

export class AudioManager {
  ctx: AudioContext | null = null;
  private master!: GainNode;
  private sfx!: GainNode;
  private noise!: AudioBuffer;
  private squeal: NoiseLayer | null = null;
  private wind: NoiseLayer | null = null;
  private rumble: NoiseLayer | null = null;
  private volumes = { master: 0.8, sfx: 0.9, music: 0.5 };
  private musicBus!: GainNode;
  private music: Music | null = null;
  /** Wanted music style (remembered until audio is unlocked) */
  private musicStyle: MusicStyle = "off";
  private songs: SongPlayer | null = null;
  private paused = false;
  /** Songs could not be played this session: the synth music plays instead */
  private songsFailed = false;
  /** What plays in the menus and races: the song files, the synth music, or nothing */
  private musicSource: RaceMusic = "songs";
  /** A song started (its title) */
  onSong: ((title: string) => void) | null = null;

  /** Must be called from a user gesture (browsers block audio until then). */
  unlock(): void {
    if (this.ctx) {
      if (this.ctx.state === "suspended" && !this.paused) void this.ctx.resume();
      return;
    }
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    const comp = this.ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 4;
    this.master.connect(comp).connect(this.ctx.destination);
    this.sfx = this.ctx.createGain();
    this.sfx.connect(this.master);
    this.noise = noiseBuffer(this.ctx);
    this.musicBus = this.ctx.createGain();
    this.musicBus.connect(this.master);
    this.music = new Music(this.ctx, this.musicBus, this.noise);
    if (SongPlayer.available) {
      this.songs = new SongPlayer(this.ctx, this.musicBus);
      this.songs.onSong = (title) => this.onSong?.(title);
      this.songs.onFail = () => {
        this.songsFailed = true;
        this.playMusic(this.musicStyle);
      };
    }
    this.applyVolumes();
    this.playMusic(this.musicStyle);
    document.addEventListener("visibilitychange", () => {
      if (!this.ctx) return;
      if (document.hidden) void this.ctx.suspend();
      else if (!this.paused) void this.ctx.resume();
    });
  }

  /**
   * Game paused: all sound stops (engines, songs) until it resumes. The key or
   * tap that paused also reaches unlock(), which must not wake the sound again.
   */
  setPaused(paused: boolean): void {
    this.paused = paused;
    if (!this.ctx) return;
    if (paused) void this.ctx.suspend();
    else if (!document.hidden) void this.ctx.resume();
  }

  setVolumes(master: number, sfx: number, music: number): void {
    this.volumes = { master, sfx, music };
    this.applyVolumes();
  }

  private applyVolumes(): void {
    if (!this.ctx) return;
    this.master.gain.value = this.volumes.master;
    this.sfx.gain.value = this.volumes.sfx;
    this.musicBus.gain.value = this.volumes.music;
  }

  /**
   * Switches the background music (menu, race or off). With songs, the menus
   * and races both play random songs: a race starts on a new one, and the
   * menus keep whatever is playing.
   */
  playMusic(style: MusicStyle): void {
    const enteringRace = style === "race" && this.musicStyle !== "race";
    this.musicStyle = style;
    let synth = style;
    const songs = style !== "off" && this.musicSource === "songs" && this.songs !== null && !this.songsFailed;
    if (songs || this.musicSource === "off") synth = "off";
    if (songs) {
      if (enteringRace) this.songs!.change();
      else this.songs!.start();
    } else this.songs?.stop();
    this.music?.play(synth);
  }

  /** Changes what plays (songs, synth or nothing); takes effect at once. */
  setMusicSource(mode: RaceMusic): void {
    if (mode === this.musicSource) return;
    this.musicSource = mode;
    this.playMusic(this.musicStyle);
  }

  /** 0..1: more layers in the race music (final lap). */
  setMusicIntensity(v: number): void {
    if (this.music) this.music.intensity = v;
  }

  createEngine(cylinders: number, positional: boolean): EngineVoice | null {
    if (!this.ctx) return null;
    return new EngineVoice(this.ctx, this.sfx, this.noise, cylinders, positional);
  }

  /** Starts the continuous player-car layers (tires, wind, rumble). */
  startRaceLayers(): void {
    if (!this.ctx || this.squeal) return;
    this.squeal = new NoiseLayer(this.ctx, this.sfx, this.noise, "bandpass", 1150, 6);
    this.wind = new NoiseLayer(this.ctx, this.sfx, this.noise, "lowpass", 500, 0.5);
    this.rumble = new NoiseLayer(this.ctx, this.sfx, this.noise, "lowpass", 160, 1);
  }

  stopRaceLayers(): void {
    for (const l of [this.squeal, this.wind, this.rumble]) l?.gain.gain.setTargetAtTime(0, this.ctx!.currentTime, 0.05);
    this.squeal = this.wind = this.rumble = null;
  }

  updateRaceLayers(speed: number, sliding: number, offroad: number): void {
    if (!this.ctx || !this.squeal || !this.wind || !this.rumble) return;
    const t = this.ctx.currentTime;
    this.squeal.gain.gain.setTargetAtTime(Math.min(0.35, Math.max(0, sliding - 0.2) * 0.45), t, 0.05);
    this.squeal.filter.frequency.setTargetAtTime(950 + sliding * 300 + Math.sin(t * 13) * 40, t, 0.05);
    this.wind.gain.gain.setTargetAtTime(Math.min(0.25, (speed / 80) ** 2 * 0.25), t, 0.1);
    this.wind.filter.frequency.setTargetAtTime(300 + speed * 12, t, 0.1);
    this.rumble.gain.gain.setTargetAtTime(Math.min(0.5, offroad * Math.min(1, speed / 15) * 0.5), t, 0.05);
  }

  setListener(px: number, py: number, pz: number, fx: number, fy: number, fz: number): void {
    if (!this.ctx) return;
    const l = this.ctx.listener;
    const t = this.ctx.currentTime;
    if (l.positionX) {
      l.positionX.setTargetAtTime(px, t, 0.05);
      l.positionY.setTargetAtTime(py, t, 0.05);
      l.positionZ.setTargetAtTime(pz, t, 0.05);
      l.forwardX.setTargetAtTime(fx, t, 0.05);
      l.forwardY.setTargetAtTime(fy, t, 0.05);
      l.forwardZ.setTargetAtTime(fz, t, 0.05);
      l.upX.value = 0;
      l.upY.value = 1;
      l.upZ.value = 0;
    }
  }

  impact(strength: number): void {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = "lowpass";
    f.frequency.value = 400 + Math.min(1, strength) * 1800;
    const g = ctx.createGain();
    const t = ctx.currentTime;
    g.gain.setValueAtTime(Math.min(0.9, 0.2 + strength * 0.7), t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.35);
    src.connect(f).connect(g).connect(this.sfx);
    src.start(t, Math.random());
    src.stop(t + 0.4);
  }

  beep(freq: number, duration = 0.15, volume = 0.3): void {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const o = ctx.createOscillator();
    o.type = "sine";
    o.frequency.value = freq;
    const g = ctx.createGain();
    const t = ctx.currentTime;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(volume, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.001, t + duration);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + duration + 0.05);
  }

  /** Coin pick-up: a bright two-note chime, higher and longer for richer coins. */
  coin(kind: number): void {
    const base = [988, 1175, 1319, 1568][kind] ?? 988;
    this.beep(base, 0.08, 0.16);
    const notes = kind === 3 ? [1.26, 1.5, 2] : [1.335];
    notes.forEach((m, i) => setTimeout(() => this.beep(base * m, 0.18 + i * 0.04, 0.15), 60 + i * 70));
  }

  /** An asteroid hitting the road (`strength` 0..1 with the distance). */
  asteroid(strength: number): void {
    if (!this.ctx || strength <= 0) return;
    this.boom(0.35 + 0.65 * strength, 1.1);
  }

  /** Unicorns: popcorn bursting on the road, a quick run of pops (`strength` 0..1). */
  popcorn(strength: number): void {
    if (!this.ctx || strength <= 0) return;
    const ctx = this.ctx;
    const pops = 5 + Math.round(strength * 5);
    for (let i = 0; i < pops; i++) {
      const t = ctx.currentTime + i * (0.03 + Math.random() * 0.06);
      const src = ctx.createBufferSource();
      src.buffer = this.noise;
      const bp = ctx.createBiquadFilter();
      bp.type = "bandpass";
      bp.frequency.value = 900 + Math.random() * 1600;
      bp.Q.value = 2.5;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.5 * strength + 0.1, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.05);
      src.connect(bp).connect(g).connect(this.sfx);
      src.start(t, Math.random());
      src.stop(t + 0.07);
    }
  }

  /** Space: the bubble carries the car away: a warping sweep and a sparkle. */
  bubble(): void {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    o.type = "sine";
    o.frequency.setValueAtTime(1400, t);
    o.frequency.exponentialRampToValueAtTime(160, t + 0.35);
    o.frequency.exponentialRampToValueAtTime(1800, t + 0.8);
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 22;
    const lg = ctx.createGain();
    lg.gain.value = 60;
    lfo.connect(lg).connect(o.frequency);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.2, t + 0.04);
    g.gain.setValueAtTime(0.2, t + 0.6);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.95);
    o.connect(g).connect(this.sfx);
    o.start(t);
    lfo.start(t);
    o.stop(t + 1);
    lfo.stop(t + 1);
    [2093, 2637, 3136].forEach((f, i) => setTimeout(() => this.beep(f, 0.12, 0.07), 520 + i * 70));
  }

  /** Space: a black hole is coming: a low, slow throb. */
  blackHoleWarning(): void {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    o.type = "sawtooth";
    o.frequency.setValueAtTime(55, t);
    o.frequency.linearRampToValueAtTime(41, t + 2.2);
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 220;
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 3;
    const lg = ctx.createGain();
    lg.gain.value = 0.12;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.22, t + 0.4);
    g.gain.setValueAtTime(0.22, t + 1.6);
    g.gain.linearRampToValueAtTime(0, t + 2.3);
    lfo.connect(lg).connect(g.gain);
    o.connect(lp).connect(g).connect(this.sfx);
    o.start(t);
    lfo.start(t);
    o.stop(t + 2.4);
    lfo.stop(t + 2.4);
  }

  /** Space: swallowed by the black hole: everything sucked down into a deep rumble. */
  blackHoleSwallow(): void {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const len = 2.6;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.setValueAtTime(3000, t);
    lp.frequency.exponentialRampToValueAtTime(90, t + len);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.05, t);
    g.gain.linearRampToValueAtTime(0.6, t + 0.6);
    g.gain.setValueAtTime(0.6, t + 1.6);
    g.gain.exponentialRampToValueAtTime(0.001, t + len);
    src.connect(lp).connect(g).connect(this.sfx);
    src.start(t, Math.random());
    src.stop(t + len + 0.05);
    const o = ctx.createOscillator();
    o.type = "sine";
    o.frequency.setValueAtTime(320, t);
    o.frequency.exponentialRampToValueAtTime(28, t + len * 0.8);
    const og = ctx.createGain();
    og.gain.setValueAtTime(0, t);
    og.gain.linearRampToValueAtTime(0.35, t + 0.3);
    og.gain.exponentialRampToValueAtTime(0.001, t + len);
    o.connect(og).connect(this.sfx);
    o.start(t);
    o.stop(t + len + 0.05);
  }

  /** Space: thrown out of the white hole: a bright rising blast and a sparkle. */
  whiteHoleSpit(): void {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    const bp = ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.Q.value = 0.8;
    bp.frequency.setValueAtTime(300, t);
    bp.frequency.exponentialRampToValueAtTime(4000, t + 0.5);
    bp.frequency.exponentialRampToValueAtTime(900, t + 1.6);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.7, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 1.7);
    src.connect(bp).connect(g).connect(this.sfx);
    src.start(t, Math.random());
    src.stop(t + 1.75);
    const o = ctx.createOscillator();
    o.type = "triangle";
    o.frequency.setValueAtTime(180, t);
    o.frequency.exponentialRampToValueAtTime(1600, t + 0.45);
    const og = ctx.createGain();
    og.gain.setValueAtTime(0.25, t);
    og.gain.exponentialRampToValueAtTime(0.001, t + 0.7);
    o.connect(og).connect(this.sfx);
    o.start(t);
    o.stop(t + 0.75);
    [1568, 2093, 2637, 3136].forEach((f, i) => setTimeout(() => this.beep(f, 0.12, 0.06), 150 + i * 60));
  }

  /** Boost pad: a rising whoosh. */
  boost(): void {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    o.type = "sawtooth";
    o.frequency.setValueAtTime(180, t);
    o.frequency.exponentialRampToValueAtTime(900, t + 0.45);
    const f = ctx.createBiquadFilter();
    f.type = "lowpass";
    f.frequency.setValueAtTime(600, t);
    f.frequency.exponentialRampToValueAtTime(3500, t + 0.45);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.22, t + 0.05);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.7);
    o.connect(f).connect(g).connect(this.sfx);
    o.start(t);
    o.stop(t + 0.75);
  }

  /** Water splash: a short burst of filtered noise. */
  splash(strength: number): void {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const hp = ctx.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.value = 500;
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.setValueAtTime(5200, t);
    lp.frequency.exponentialRampToValueAtTime(900, t + 0.6);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.18 + 0.3 * Math.min(1, strength), t + 0.03);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.7);
    src.connect(hp).connect(lp).connect(g).connect(this.sfx);
    src.start(t, Math.random());
    src.stop(t + 0.75);
  }

  /** Driving through fire: a deep roar that swells and fades. */
  fireRoar(seconds: number): void {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.setValueAtTime(350, t);
    lp.frequency.linearRampToValueAtTime(900, t + seconds * 0.5);
    lp.frequency.linearRampToValueAtTime(300, t + seconds);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.45, t + 0.25);
    g.gain.setValueAtTime(0.45, t + Math.max(0.3, seconds - 0.4));
    g.gain.linearRampToValueAtTime(0, t + seconds);
    src.connect(lp).connect(g).connect(this.sfx);
    src.start(t, Math.random());
    src.stop(t + seconds + 0.05);
  }

  /** Filtered noise burst: the base of the weapon sounds. */
  private noiseBurst(type: BiquadFilterType, f0: number, f1: number, seconds: number, gain: number, q = 1, delay = 0): void {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t = ctx.currentTime + delay;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.loop = seconds > 1.5;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.Q.value = q;
    f.frequency.setValueAtTime(f0, t);
    f.frequency.exponentialRampToValueAtTime(f1, t + seconds);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + Math.min(0.15, seconds * 0.2));
    g.gain.setValueAtTime(gain, t + seconds * 0.6);
    g.gain.linearRampToValueAtTime(0, t + seconds);
    src.connect(f).connect(g).connect(this.sfx);
    src.start(t, Math.random());
    src.stop(t + seconds + 0.05);
  }

  /** A pitch sweep (sine or other wave). */
  private sweep(type: OscillatorType, f0: number, f1: number, seconds: number, gain: number, delay = 0): void {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t = ctx.currentTime + delay;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(f1, t + seconds);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.001, t + seconds);
    o.connect(g).connect(this.sfx);
    o.start(t);
    o.stop(t + seconds + 0.05);
  }

  /** Booster: a pop, a roaring blast of flame and a rising whoosh. */
  booster(): void {
    if (!this.ctx) return;
    this.sweep("sine", 140, 45, 0.35, 0.35);
    this.noiseBurst("lowpass", 500, 2400, 2.4, 0.3, 0.8);
    this.noiseBurst("bandpass", 900, 3200, 1.2, 0.12, 2, 0.05);
    this.boost();
  }

  /** NEXUS R-1 takes off, at volume `k` (0..1: another player's car further off). */
  flyUp(k: number): void {
    this.sweep("sine", 60, 190, 1.1, 0.3 * k);
    this.sweep("triangle", 180, 560, 1.2, 0.08 * k, 0.05);
    this.noiseBurst("lowpass", 300, 1400, 1.1, 0.28 * k, 0.9);
  }

  /** NEXUS R-1 can fly again. */
  flyReady(): void {
    this.sweep("sine", 1047, 1047, 0.12, 0.05);
    this.sweep("sine", 1568, 1568, 0.22, 0.06, 0.08);
  }

  /**
   * NEXUS R-1's electric voice: a low hum standing still that climbs with the
   * speed and the motor's work, and the flowing of the energy it flies on.
   */
  createNexusHum(): { update(speed: number, throttle: number, fly: number): void; mute(): void; stop(): void } | null {
    if (!this.ctx) return null;
    const ctx = this.ctx;
    const out = ctx.createGain();
    out.gain.value = 0;
    out.connect(this.sfx);
    const voice = (type: OscillatorType, freq: number) => {
      const osc = ctx.createOscillator();
      osc.type = type;
      osc.frequency.value = freq;
      const gain = ctx.createGain();
      gain.gain.value = 0;
      osc.connect(gain).connect(out);
      osc.start();
      return { osc, gain };
    };
    const low = voice("sine", 62);
    const high = voice("triangle", 190);
    const float = voice("sine", 88);
    const flow = new NoiseLayer(ctx, out, this.noise, "bandpass", 620, 1.6);
    return {
      update: (speed, throttle, fly) => {
        const t = ctx.currentTime;
        out.gain.setTargetAtTime(1, t, 0.3);
        const s = Math.min(1, speed / 133);
        low.osc.frequency.setTargetAtTime(62 + s * 90, t, 0.08);
        low.gain.gain.setTargetAtTime(0.07 + throttle * 0.04, t, 0.1);
        high.osc.frequency.setTargetAtTime(190 + s * 1050, t, 0.1);
        high.gain.gain.setTargetAtTime(s * (0.015 + throttle * 0.03), t, 0.1);
        float.osc.frequency.setTargetAtTime(88 + fly * 30 + Math.sin(t * 7) * 4, t, 0.08);
        float.gain.gain.setTargetAtTime(fly * 0.16, t, 0.1);
        flow.gain.gain.setTargetAtTime(fly * 0.2, t, 0.1);
      },
      mute: () => out.gain.setTargetAtTime(0, ctx.currentTime, 0.1),
      stop: () => {
        const t = ctx.currentTime;
        out.gain.setTargetAtTime(0, t, 0.06);
        for (const v of [low, high, float]) v.osc.stop(t + 0.5);
        setTimeout(() => {
          flow.stop();
          out.disconnect();
        }, 600);
      },
    };
  }

  /** Weapon thrown: a whoosh, coloured by the weapon. */
  weaponLaunch(kind: string): void {
    if (kind === "snow") {
      // The cannon's boom, then the snowflake whooshing off with a frosty sparkle.
      this.boom(0.7, 0.8);
      this.noiseBurst("highpass", 2500, 6000, 0.7, 0.14, 0.7, 0.05);
      [2637, 3136, 3951].forEach((f, i) => this.sweep("sine", f, f * 1.01, 0.4, 0.05, 0.1 + i * 0.07));
      return;
    }
    if (kind === "rocket") {
      // The cannon fires, and the rocket motor roars off.
      this.boom(0.75, 0.8);
      this.noiseBurst("bandpass", 500, 2800, 0.9, 0.32, 1.4, 0.03);
      this.sweep("sawtooth", 160, 420, 0.7, 0.06, 0.03);
      return;
    }
    if (kind === "electro") {
      // A crackling zap.
      this.sweep("sawtooth", 2400, 180, 0.35, 0.16);
      this.noiseBurst("highpass", 2000, 5000, 0.3, 0.3);
      return;
    }
    if (kind === "dabcha") {
      // Party popper and a whistle.
      this.noiseBurst("bandpass", 1800, 900, 0.18, 0.4, 0.8);
      this.sweep("sine", 900, 2400, 0.3, 0.12, 0.05);
      return;
    }
    if (kind === "tornado") {
      // A storm wind winding up into a roar.
      this.noiseBurst("lowpass", 250, 900, 1.1, 0.4, 1);
      this.noiseBurst("bandpass", 500, 1800, 1, 0.22, 3, 0.1);
      return;
    }
    if (kind === "backwards") {
      // A tape rewinding: a fast falling warble and a hiss.
      this.sweep("sawtooth", 2200, 260, 0.45, 0.08);
      this.sweep("square", 1600, 200, 0.45, 0.04, 0.03);
      this.noiseBurst("bandpass", 3000, 900, 0.45, 0.16, 2);
      return;
    }
    if (kind === "sleep") {
      // A pillow thrown: a soft, low whoosh.
      this.noiseBurst("lowpass", 500, 1300, 0.5, 0.35, 0.8);
      return;
    }
    if (kind === "human") {
      // A magic sparkle: a rising twinkle of bells and a soft whoosh.
      [1568, 2093, 2637, 3136].forEach((f, i) => this.sweep("sine", f, f * 1.02, 0.35, 0.07, i * 0.05));
      this.noiseBurst("bandpass", 1200, 4000, 0.45, 0.18, 1.5);
      return;
    }
    if (kind === "food") this.sweep("sine", 300, 700, 0.25, 0.18);
    else if (kind === "ice") this.sweep("triangle", 1800, 2600, 0.3, 0.1);
    this.noiseBurst("bandpass", kind === "fire" ? 300 : 600, kind === "fire" ? 1400 : 2600, 0.5, 0.35, 1.2);
  }

  /** Weapon hit the car ahead. */
  weaponHit(kind: string, seconds?: number): void {
    switch (kind) {
      case "fire":
        this.fireRoar(seconds ?? 3);
        break;
      case "wind":
        // A howl that rises and falls over the spin.
        this.noiseBurst("bandpass", 400, 1500, 1.5, 0.3, 6);
        this.noiseBurst("bandpass", 1500, 350, 1.5, 0.3, 6, 1.5);
        break;
      case "food":
        // Boing as the car swells up.
        this.sweep("sine", 140, 520, 0.5, 0.3);
        this.sweep("sine", 520, 260, 0.35, 0.2, 0.5);
        break;
      case "ice":
        this.noiseBurst("highpass", 3000, 6000, 0.35, 0.25);
        [2093, 2637, 3136].forEach((f, i) => this.sweep("sine", f, f * 0.98, 0.5, 0.08, i * 0.06));
        break;
      case "electro":
        this.electricBuzz(Math.min(2.5, seconds ?? 2.5));
        break;
      case "dabcha":
        this.danceMusic(seconds ?? 10);
        break;
      case "human":
        this.weaponPoof();
        break;
      case "tornado": {
        // The tornado howls as it lifts the car, then the splash into the river.
        const len = seconds ?? 12;
        this.noiseBurst("bandpass", 300, 1400, Math.min(1.8, len * 0.3), 0.35, 4);
        this.noiseBurst("lowpass", 700, 220, Math.min(1.8, len * 0.3), 0.3, 1, 0.3);
        const splash = Math.min(1.8, len * 0.3) + Math.min(0.5, len * 0.1);
        this.noiseBurst("lowpass", 3000, 250, 0.7, 0.5, 0.7, splash);
        this.noiseBurst("highpass", 2500, 6000, 0.5, 0.18, 1, splash + 0.05);
        break;
      }
      case "backwards":
        // A reversed whoosh (rising into the hit) and a falling "wah".
        this.noiseBurst("bandpass", 300, 3200, 0.5, 0.3, 1.5);
        this.sweep("triangle", 520, 140, 0.6, 0.2, 0.45);
        break;
      case "rocket":
        // A big explosion, debris crackling down, then the wreck burning.
        this.boom(1, 1.8);
        this.noiseBurst("lowpass", 1800, 120, 1.6, 0.45, 0.8);
        this.noiseBurst("highpass", 3000, 1500, 0.9, 0.12, 1, 0.25);
        this.fireRoar(Math.min(3, seconds ?? 3));
        break;
      case "icecream":
        // A soft splat, then the ice cream van's little tune.
        this.noiseBurst("lowpass", 900, 200, 0.4, 0.35, 0.8);
        [1568, 1319, 1568, 2093].forEach((f, i) => this.sweep("sine", f, f, 0.18, 0.1, 0.15 + i * 0.16));
        break;
      case "sleep":
        // A soft thump, a few notes of a music box, then snoring (in the sleep's time).
        this.noiseBurst("lowpass", 600, 120, 0.4, 0.45, 0.7);
        [1319, 1568, 1319, 1047].forEach((f, i) => this.sweep("sine", f, f, 0.4, 0.08, 0.25 + i * 0.3));
        for (let t = 1.8; t < (seconds ?? 13) * 0.77 - 1.2; t += 2.6) {
          this.noiseBurst("bandpass", 160, 320, 0.9, 0.4, 5, t);
          this.sweep("sine", 900, 620, 0.7, 0.03, t + 1.1);
        }
        break;
      case "snow":
        // A heavy flump of snow landing, a crunch, and a frosty tinkle.
        this.noiseBurst("lowpass", 1200, 140, 0.9, 0.6, 0.7);
        this.noiseBurst("bandpass", 2600, 800, 0.6, 0.22, 1.2, 0.08);
        [3136, 2637, 2093].forEach((f, i) => this.sweep("sine", f, f * 0.99, 0.5, 0.05, 0.25 + i * 0.08));
        break;
    }
  }

  /** Hu-Changer: a soft magic poof as a car turns into a human (and back). */
  weaponPoof(): void {
    if (!this.ctx) return;
    this.noiseBurst("lowpass", 2400, 300, 0.5, 0.4, 0.8);
    this.sweep("sine", 420, 1300, 0.22, 0.16);
    [2637, 3520].forEach((f, i) => this.sweep("sine", f, f * 0.99, 0.4, 0.05, 0.12 + i * 0.08));
  }

  /** A gun or explosion boom: a hard crack, a falling low thump and a rumbling tail. */
  private boom(gain: number, seconds: number): void {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    // Rumble: lowpassed noise with an instant attack and a long decay.
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = "lowpass";
    f.frequency.setValueAtTime(2200, t);
    f.frequency.exponentialRampToValueAtTime(120, t + seconds);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.9 * gain, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + seconds);
    src.connect(f).connect(g).connect(this.sfx);
    src.start(t, Math.random());
    src.stop(t + seconds + 0.05);
    // Thump: a sine dropping from 120 Hz.
    const o = ctx.createOscillator();
    o.type = "sine";
    o.frequency.setValueAtTime(120, t);
    o.frequency.exponentialRampToValueAtTime(32, t + 0.45);
    const og = ctx.createGain();
    og.gain.setValueAtTime(0.85 * gain, t);
    og.gain.exponentialRampToValueAtTime(0.001, t + 0.55);
    o.connect(og).connect(this.sfx);
    o.start(t);
    o.stop(t + 0.6);
    // Crack at the start.
    const c = ctx.createBufferSource();
    c.buffer = this.noise;
    const cf = ctx.createBiquadFilter();
    cf.type = "highpass";
    cf.frequency.value = 1800;
    const cg = ctx.createGain();
    cg.gain.setValueAtTime(0.5 * gain, t);
    cg.gain.exponentialRampToValueAtTime(0.001, t + 0.09);
    c.connect(cf).connect(cg).connect(this.sfx);
    c.start(t, Math.random());
    c.stop(t + 0.12);
  }

  /** Mains hum and crackle: a shocked car. */
  private electricBuzz(seconds: number): void {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    o.type = "sawtooth";
    o.frequency.value = 100;
    const f = ctx.createBiquadFilter();
    f.type = "bandpass";
    f.frequency.value = 900;
    f.Q.value = 2;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.16, t + 0.05);
    g.gain.setValueAtTime(0.16, t + seconds - 0.4);
    g.gain.linearRampToValueAtTime(0, t + seconds);
    o.connect(f).connect(g).connect(this.sfx);
    o.start(t);
    o.stop(t + seconds + 0.05);
    for (let i = 0; i < 9; i++) this.noiseBurst("highpass", 3000, 1500, 0.06, 0.3, 1, Math.random() * seconds);
  }

  /** The Dabcha dance loop, while it plays (null otherwise) */
  private dance: GainNode | null = null;

  /**
   * Dabcha: `seconds` of four-on-the-floor dance music at 128 BPM (kick,
   * clap, hats, offbeat bass, chord stabs, arpeggio in A minor). The race
   * music ducks under it.
   */
  danceMusic(seconds: number): void {
    if (!this.ctx) return;
    this.stopDance();
    const ctx = this.ctx;
    const t0 = ctx.currentTime + 0.05;
    const end = t0 + seconds;
    const out = ctx.createGain();
    out.gain.setValueAtTime(1, t0);
    out.gain.setValueAtTime(1, end - 0.4);
    out.gain.linearRampToValueAtTime(0, end);
    out.connect(this.sfx);
    this.dance = out;
    const m = this.musicBus.gain;
    const low = this.volumes.music * 0.15;
    m.cancelScheduledValues(ctx.currentTime);
    m.setValueAtTime(m.value, ctx.currentTime);
    m.linearRampToValueAtTime(low, ctx.currentTime + 0.3);
    m.setValueAtTime(low, end - 0.3);
    m.linearRampToValueAtTime(this.volumes.music, end + 0.3);
    setTimeout(() => {
      if (this.dance === out) this.dance = null;
    }, (seconds + 0.5) * 1000);

    const env = (node: AudioNode, t: number, peak: number, decay: number) => {
      const g = ctx.createGain();
      g.gain.setValueAtTime(peak, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + decay);
      node.connect(g).connect(out);
    };
    const osc = (type: OscillatorType, f: number, t: number, peak: number, decay: number, lowpass = 0) => {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.value = f;
      let node: AudioNode = o;
      if (lowpass) {
        const lp = ctx.createBiquadFilter();
        lp.type = "lowpass";
        lp.frequency.value = lowpass;
        node = o.connect(lp);
      }
      env(node, t, peak, decay);
      o.start(t);
      o.stop(t + decay + 0.02);
    };
    const noise = (type: BiquadFilterType, f: number, t: number, peak: number, decay: number) => {
      const src = ctx.createBufferSource();
      src.buffer = this.noise;
      const flt = ctx.createBiquadFilter();
      flt.type = type;
      flt.frequency.value = f;
      env(src.connect(flt), t, peak, decay);
      src.start(t, Math.random());
      src.stop(t + decay + 0.02);
    };
    const beat = 60 / 128;
    // A minor: Am, F, G, E; the bass walks on the offbeats.
    const chords = [[220, 261.63, 329.63], [174.61, 220, 261.63], [196, 246.94, 293.66], [164.81, 207.65, 246.94]];
    const bass = [55, 43.65, 49, 41.2];
    for (let i = 0; t0 + i * beat < end - 0.1; i++) {
      const t = t0 + i * beat;
      const chord = chords[Math.floor(i / 4) % 4];
      // Kick: a fast falling sine.
      const k = ctx.createOscillator();
      k.frequency.setValueAtTime(150, t);
      k.frequency.exponentialRampToValueAtTime(45, t + 0.12);
      env(k, t, 0.9, 0.3);
      k.start(t);
      k.stop(t + 0.32);
      if (i % 2 === 1) noise("bandpass", 1500, t, 0.35, 0.14); // clap on 2 and 4
      noise("highpass", 7500, t + beat / 2, 0.14, 0.05); // open hat on the offbeat
      osc("sawtooth", bass[Math.floor(i / 4) % 4] * 2, t + beat / 2, 0.3, beat * 0.45, 500);
      if (i % 4 === 0 || i % 4 === 2) for (const f of chord) osc("square", f, t + (i % 4 === 2 ? beat / 2 : 0), 0.05, 0.22, 2400);
      // Arpeggio in eighths an octave up.
      for (let j = 0; j < 2; j++) osc("triangle", chord[(i * 2 + j) % 3] * 2, t + (j * beat) / 2, 0.06, 0.16);
    }
  }

  /** Cuts the dance music (race over, quit). */
  stopDance(): void {
    if (!this.ctx || !this.dance) return;
    const t = this.ctx.currentTime;
    this.dance.gain.cancelScheduledValues(t);
    this.dance.gain.setValueAtTime(0, t);
    this.dance.disconnect();
    this.dance = null;
    const m = this.musicBus.gain;
    m.cancelScheduledValues(t);
    m.setValueAtTime(this.volumes.music, t);
  }

  /** The ice cube cracks apart. */
  iceBreak(): void {
    this.noiseBurst("highpass", 2500, 800, 0.45, 0.35);
    [1760, 2349, 2794].forEach((f, i) => this.sweep("triangle", f, f * 0.9, 0.3, 0.06, i * 0.05));
  }

  click(): void {
    this.beep(880, 0.05, 0.12);
  }
}
