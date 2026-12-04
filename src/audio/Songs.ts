/**
 * Songs: the audio files in src/audio/songs, played in a shuffled order in
 * the menus and during races, one after another. They stream from an <audio> element
 * (no decoding of whole files into memory) routed into the music bus, so the
 * music volume setting controls them like the synth music.
 */
const FILES = import.meta.glob("./songs/*.{mp3,ogg,m4a,wav}", { query: "?url", import: "default", eager: true }) as Record<string, string>;

export interface Song {
  title: string;
  url: string;
}

export const SONGS: Song[] = Object.entries(FILES)
  .map(([path, url]) => ({ title: path.replace(/^.*\//, "").replace(/\.[^.]+$/, ""), url }))
  .sort((a, b) => a.title.localeCompare(b.title));

/** Level of the songs inside the music bus: mastered songs are much louder than the synth. */
const SONG_GAIN = 0.35;

export class SongPlayer {
  private readonly el: HTMLAudioElement;
  private readonly out: GainNode;
  private order: number[] = [];
  private pos = -1;
  private wanted = false;
  private failures = 0;
  private stopTimer: number | null = null;
  /** A new song started (title for the HUD) */
  onSong: ((title: string) => void) | null = null;
  /** No song could be played (missing files, offline): fall back to the synth music */
  onFail: (() => void) | null = null;

  constructor(
    private readonly ctx: AudioContext,
    dest: AudioNode,
  ) {
    this.el = new Audio();
    this.el.preload = "auto";
    this.out = ctx.createGain();
    this.out.gain.value = 0;
    ctx.createMediaElementSource(this.el).connect(this.out).connect(dest);
    this.el.addEventListener("ended", () => this.next());
    this.el.addEventListener("playing", () => (this.failures = 0));
    this.el.addEventListener("error", () => {
      if (!this.wanted) return;
      if (++this.failures >= SONGS.length) {
        this.stop();
        this.onFail?.();
      } else this.next();
    });
    // The game suspends the audio context on pause and in background tabs:
    // the element would keep playing silently, so pause it too.
    ctx.addEventListener("statechange", () => {
      if (!this.wanted) return;
      if (ctx.state === "running") this.resume();
      else this.el.pause();
    });
  }

  static get available(): boolean {
    return SONGS.length > 0;
  }

  /** Starts the next song with a short fade-in (a song already playing goes on). */
  start(): void {
    if (!SONGS.length || this.wanted) return;
    if (this.stopTimer !== null) clearTimeout(this.stopTimer);
    this.stopTimer = null;
    this.wanted = true;
    this.failures = 0;
    this.next();
    const t = this.ctx.currentTime;
    this.out.gain.cancelScheduledValues(t);
    this.out.gain.setValueAtTime(0, t);
    this.out.gain.setTargetAtTime(SONG_GAIN, t + 0.1, 0.4);
  }

  /** A different song (a race starts): quick fade-out of the current one, then the next one fades in. */
  change(): void {
    if (!this.wanted) return this.start();
    const t = this.ctx.currentTime;
    this.out.gain.cancelScheduledValues(t);
    this.out.gain.setTargetAtTime(0, t, 0.08);
    if (this.stopTimer !== null) clearTimeout(this.stopTimer);
    this.stopTimer = window.setTimeout(() => {
      this.stopTimer = null;
      if (!this.wanted) return;
      this.next();
      const t2 = this.ctx.currentTime;
      this.out.gain.cancelScheduledValues(t2);
      this.out.gain.setTargetAtTime(SONG_GAIN, t2 + 0.05, 0.3);
    }, 350);
  }

  /** Fades out, then pauses. */
  stop(): void {
    if (!this.wanted) return;
    this.wanted = false;
    const t = this.ctx.currentTime;
    this.out.gain.cancelScheduledValues(t);
    this.out.gain.setTargetAtTime(0, t, 0.2);
    if (this.stopTimer !== null) clearTimeout(this.stopTimer);
    this.stopTimer = window.setTimeout(() => {
      this.stopTimer = null;
      if (!this.wanted) this.el.pause();
    }, 900);
  }

  /** Skips to the next song of the shuffled list (reshuffled after the last one). */
  next(): void {
    if (!SONGS.length) return;
    if (++this.pos >= this.order.length) this.shuffle();
    const song = SONGS[this.order[this.pos]];
    this.el.src = song.url;
    this.onSong?.(song.title);
    this.resume();
  }

  private resume(): void {
    if (this.ctx.state !== "running") return;
    this.el.play().catch(() => undefined);
  }

  private shuffle(): void {
    const last = this.order[this.order.length - 1];
    this.order = SONGS.map((_, i) => i);
    for (let i = this.order.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [this.order[i], this.order[j]] = [this.order[j], this.order[i]];
    }
    // Never the same song twice in a row across a reshuffle.
    if (this.order.length > 1 && this.order[0] === last) [this.order[0], this.order[1]] = [this.order[1], this.order[0]];
    this.pos = 0;
  }
}
