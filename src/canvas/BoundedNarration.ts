export type NarrationTransport = Pick<HTMLAudioElement, 'currentTime' | 'duration' | 'paused' | 'seeking' | 'play' | 'pause'>;

type AudioOwner = { pause(): void };

/** One decoded recording per upload, shared by playback and every preview. */
export class NarrationSource {
  readonly decoded: Promise<AudioBuffer>;
  duration = 0;
  private context: AudioContext | undefined;
  private owner: AudioOwner | undefined;

  constructor(blob: Blob) {
    this.decoded = blob.arrayBuffer().then(bytes =>
      new OfflineAudioContext(1, 1, 48000).decodeAudioData(bytes)).then(buffer => {
      this.duration = buffer.duration;
      return buffer;
    });
    void this.decoded.catch(() => {});
  }

  unlock() {
    this.context ??= new AudioContext();
    void this.context.resume().catch(() => {});
  }

  activate(owner: AudioOwner) {
    if (this.owner !== owner) this.owner?.pause();
    this.owner = owner;
    this.context ??= new AudioContext();
    return this.context;
  }

  release(owner: AudioOwner) {
    if (this.owner === owner) this.owner = undefined;
  }

  dispose() {
    this.owner?.pause();
    void this.context?.close().catch(() => {});
  }
}

/** Schedule each segment by sample, independently of the render thread. */
export class BoundedNarration implements NarrationTransport {
  private context: AudioContext | undefined;
  private node: AudioBufferSourceNode | null = null;
  private offset = 0;
  private startedAt = 0;
  private segmentEnd = 0;
  private rangeEnd = Infinity;
  private running = false;
  private pending = false;
  private revision = 0;
  private updateTimer: number | undefined;
  private readonly recording: NarrationSource;
  private readonly cuts: readonly number[];
  private readonly onTime: (time: number) => void;
  private readonly onEnd: () => void;

  constructor(recording: NarrationSource, cuts: readonly number[], onTime: (time: number) => void, onEnd: () => void) {
    this.recording = recording;
    this.cuts = cuts;
    this.onTime = onTime;
    this.onEnd = onEnd;
  }

  get duration() { return this.recording.duration; }
  get currentTime() {
    return this.running && this.context
      ? Math.min(this.segmentEnd, this.offset + (this.context.currentTime - this.startedAt)) : this.offset;
  }
  set currentTime(time: number) {
    if (!Number.isFinite(time)) return;
    const restart = this.running || this.pending;
    this.pause();
    this.offset = Math.max(0, this.duration > 0 ? Math.min(time, this.duration) : time);
    if (restart) void this.play().catch(() => {});
  }
  get paused() { return !this.running && !this.pending; }
  get seeking() { return this.pending; }

  playRange(start: number, end: number) {
    this.pause();
    this.currentTime = start;
    this.rangeEnd = end;
    return this.play();
  }

  async play() {
    if (this.running && this.currentTime < this.segmentEnd) return;
    if (this.running) this.pause();
    const revision = ++this.revision;
    this.pending = true;
    try {
      const context = this.recording.activate(this);
      this.context = context;
      const [buffer] = await Promise.all([this.recording.decoded, context.resume()]);
      if (revision !== this.revision) return;
      this.offset = Math.min(this.offset, buffer.duration);
      const offset = this.offset;
      const cut = this.cuts.find(time => time > offset) ?? Infinity;
      const rangeEnd = Math.min(this.rangeEnd, buffer.duration);
      const end = Math.min(cut, rangeEnd);
      if (end <= offset) {
        this.recording.release(this);
        this.onEnd();
        return;
      }
      const node = context.createBufferSource();
      node.buffer = buffer;
      node.connect(context.destination);
      this.startedAt = context.currentTime;
      this.segmentEnd = end;
      node.onended = () => {
        if (this.node !== node) return;
        this.onTime(end);
        if (end === rangeEnd) {
          this.pause();
          this.offset = end;
          this.onEnd();
        }
        // At a page cut the clock stays at the cut until the incoming page is ready.
      };
      node.start(this.startedAt, offset, end - offset);
      this.node = node;
      this.running = true;
      this.updateTimer = window.setInterval(() => this.onTime(this.currentTime), 200);
    } catch (error) {
      if (revision === this.revision) this.pause();
      throw error;
    } finally {
      if (revision === this.revision) this.pending = false;
    }
  }

  pause() {
    this.revision++;
    this.pending = false;
    this.offset = this.currentTime;
    this.running = false;
    clearInterval(this.updateTimer);
    this.recording.release(this);
    const node = this.node;
    this.node = null;
    if (node) {
      node.onended = null;
      node.stop();
      node.disconnect();
    }
  }
}
