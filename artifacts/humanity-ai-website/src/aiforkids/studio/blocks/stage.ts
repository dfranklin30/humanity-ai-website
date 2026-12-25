/**
 * Kids AI Studio — Code Blocks: the stage.
 *
 * One sprite (an emoji) on a 480x360 canvas with Scratch's coordinates: x
 * runs -240..240, y runs -180..180, (0,0) is the middle, direction 90 is
 * right and 0 is up. The generated program (defs.ts) is plain JavaScript
 * made only of calls on the API below, so a program can never reach past
 * this file. Every loop body awaits `tick()`, which yields a frame and is how
 * the stop sign works: it throws once the program has been stopped, and the
 * thread unwinds.
 *
 * Each script runs as its own thread with its own copy of the API (so a stop
 * aimed at one epoch cannot be missed by a thread started in the next one).
 */
import { SNAP_SPRITES, type SnapBackdrop } from "./snap";

export const STAGE_W = 480;
export const STAGE_H = 360;

const STOP = Symbol("stop");

const COLORS: Record<string, string> = { red: "#ef4444", orange: "#f97316", yellow: "#facc15", green: "#22c55e", blue: "#3b82f6", purple: "#8b5cf6", pink: "#ec4899", black: "#0f172a", white: "#ffffff" };

const BACKDROPS: Record<SnapBackdrop, (g: CanvasRenderingContext2D) => void> = {
  plain: (g) => fill(g, "#ffffff"),
  grass: (g) => {
    const sky = g.createLinearGradient(0, 0, 0, STAGE_H);
    sky.addColorStop(0, "#bae6fd");
    sky.addColorStop(0.7, "#e0f2fe");
    fill(g, sky);
    g.fillStyle = "#86efac";
    g.fillRect(0, STAGE_H * 0.72, STAGE_W, STAGE_H * 0.28);
    g.fillStyle = "#4ade80";
    g.fillRect(0, STAGE_H * 0.72, STAGE_W, 6);
    g.fillStyle = "#fde047";
    g.beginPath();
    g.arc(420, 50, 28, 0, Math.PI * 2);
    g.fill();
  },
  space: (g) => {
    fill(g, "#0b1035");
    g.fillStyle = "#ffffff";
    let seed = 7;
    for (let i = 0; i < 70; i++) {
      seed = (seed * 9301 + 49297) % 233280;
      const x = (seed / 233280) * STAGE_W;
      seed = (seed * 9301 + 49297) % 233280;
      const y = (seed / 233280) * STAGE_H;
      g.globalAlpha = 0.4 + (i % 5) * 0.15;
      g.fillRect(x, y, i % 7 === 0 ? 2 : 1, i % 7 === 0 ? 2 : 1);
    }
    g.globalAlpha = 1;
    g.fillStyle = "#c4b5fd";
    g.beginPath();
    g.arc(70, 60, 22, 0, Math.PI * 2);
    g.fill();
  },
  ocean: (g) => {
    const sea = g.createLinearGradient(0, 0, 0, STAGE_H);
    sea.addColorStop(0, "#67e8f9");
    sea.addColorStop(1, "#0e7490");
    fill(g, sea);
    g.strokeStyle = "rgba(255,255,255,0.35)";
    g.lineWidth = 3;
    for (let y = 40; y < STAGE_H; y += 60) {
      g.beginPath();
      for (let x = 0; x <= STAGE_W; x += 10) g.lineTo(x, y + Math.sin((x + y) / 25) * 6);
      g.stroke();
    }
  },
  night: (g) => {
    const sky = g.createLinearGradient(0, 0, 0, STAGE_H);
    sky.addColorStop(0, "#1e1b4b");
    sky.addColorStop(1, "#312e81");
    fill(g, sky);
    g.fillStyle = "#fef3c7";
    g.beginPath();
    g.arc(400, 70, 30, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = "#1e1b4b";
    g.beginPath();
    g.arc(412, 62, 26, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = "#0f172a";
    for (let i = 0; i < 8; i++) g.fillRect(i * 64, STAGE_H - 40 - (i % 3) * 30, 50, 120);
  },
  city: (g) => {
    fill(g, "#dbeafe");
    const tints = ["#94a3b8", "#64748b", "#cbd5e1"];
    for (let i = 0; i < 10; i++) {
      const h = 90 + ((i * 37) % 120);
      g.fillStyle = tints[i % 3];
      g.fillRect(i * 50 - 10, STAGE_H - h, 44, h);
      g.fillStyle = "#fef08a";
      for (let w = 0; w < 4; w++) for (let r = 0; r < Math.floor(h / 24) - 1; r++) if ((i + w + r) % 3) g.fillRect(i * 50 - 4 + w * 10, STAGE_H - h + 10 + r * 24, 5, 8);
    }
    g.fillStyle = "#334155";
    g.fillRect(0, STAGE_H - 14, STAGE_W, 14);
  },
  candy: (g) => {
    fill(g, "#fce7f3");
    g.fillStyle = "#f9a8d4";
    for (let i = 0; i < 12; i++) {
      g.beginPath();
      g.arc((i * 83) % STAGE_W, (i * 131) % STAGE_H, 18 + (i % 4) * 8, 0, Math.PI * 2);
      g.fill();
    }
    g.fillStyle = "#a7f3d0";
    g.fillRect(0, STAGE_H - 30, STAGE_W, 30);
  },
};

function fill(g: CanvasRenderingContext2D, style: string | CanvasGradient) {
  g.fillStyle = style;
  g.fillRect(0, 0, STAGE_W, STAGE_H);
}

type Handler = (S: ThreadApi) => Promise<void>;
type Bubble = { text: string; kind: "say" | "think" } | null;

/** What the generated program may call. One instance per running thread (see ThreadApi). */
export type ThreadApi = {
  on(event: string, fn: Handler): void;
  /** Called before every statement with the block's id: lights the block up, and in slow motion pauses there. */
  hl(id: string): Promise<void>;
  tick(): Promise<void>;
  wait(secs: number): Promise<void>;
  move(n: number): Promise<void>;
  turn(deg: number): Promise<void>;
  goto(x: number, y: number): Promise<void>;
  glide(secs: number, x: number, y: number): Promise<void>;
  point(dir: number): Promise<void>;
  bounce(): Promise<void>;
  changeXY(axis: string, n: number): Promise<void>;
  setXY(axis: string, n: number): Promise<void>;
  say(text: unknown, secs: number, kind: string): Promise<void>;
  costume(emoji: string): Promise<void>;
  sizeChange(n: number): Promise<void>;
  sizeSet(n: number): Promise<void>;
  visible(on: boolean): Promise<void>;
  note(n: number, beats: number): Promise<void>;
  sound(name: string): void;
  pen(down: boolean): void;
  penColor(color: string): void;
  penClear(): void;
  stamp(): void;
  stopAll(): void;
  touching(what: string): boolean;
  keyDown(key: string): boolean;
  mouseDown(): boolean;
  get(what: string): number;
  cmp(op: string, a: unknown, b: unknown): boolean;
  math(op: string, a: unknown, b: unknown): number;
  random(lo: number, hi: number): number;
  join(a: unknown, b: unknown): string;
  v(name: string): number | string;
  setV(name: string, value: unknown): void;
  changeV(name: string, by: unknown): void;
};

export class Stage {
  private canvas: HTMLCanvasElement;
  private g: CanvasRenderingContext2D;
  private pen: HTMLCanvasElement;
  private pg: CanvasRenderingContext2D;
  private raf = 0;
  private epoch = 0;
  private threads = 0;
  private handlers = new Map<string, Handler[]>();
  private keys = new Set<string>();
  private mouse = { x: 0, y: 0, down: false, over: false };
  private startedAt = performance.now();
  private audio: AudioContext | null = null;
  private disposed = false;

  sprite = { x: 0, y: 0, dir: 90, size: 100, costume: "🐱", visible: true, bubble: null as Bubble, penDown: false, penColor: "#3b82f6" };
  backdrop: SnapBackdrop = "plain";
  vars = new Map<string, number | string>();
  /** Called whenever the number of running threads changes between zero and more. */
  onRunning: ((running: boolean) => void) | null = null;
  /** Called for a sprite click, a key, etc. so the UI can show what fired. */
  onEvent: ((event: string) => void) | null = null;
  /** Called with the id of the block about to run (null when the program stops). */
  onHighlight: ((id: string | null) => void) | null = null;
  /** Slow motion: pause on every block so a child can follow along. */
  slow = false;
  private lastHl: string | null = null;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = STAGE_W * dpr;
    canvas.height = STAGE_H * dpr;
    this.g = canvas.getContext("2d")!;
    this.g.scale(dpr, dpr);
    this.pen = document.createElement("canvas");
    this.pen.width = STAGE_W * dpr;
    this.pen.height = STAGE_H * dpr;
    this.pg = this.pen.getContext("2d")!;
    this.pg.scale(dpr, dpr);
    canvas.addEventListener("pointermove", this.onPointerMove);
    canvas.addEventListener("pointerdown", this.onPointerDown);
    canvas.addEventListener("pointerup", this.onPointerUp);
    canvas.addEventListener("pointerleave", this.onPointerLeave);
    canvas.addEventListener("keydown", this.onKeyDown);
    canvas.addEventListener("keyup", this.onKeyUp);
    canvas.addEventListener("blur", () => this.keys.clear());
    const loop = () => {
      if (this.disposed) return;
      this.draw();
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
  }

  dispose() {
    this.disposed = true;
    this.stopAll();
    cancelAnimationFrame(this.raf);
    this.canvas.removeEventListener("pointermove", this.onPointerMove);
    this.canvas.removeEventListener("pointerdown", this.onPointerDown);
    this.canvas.removeEventListener("pointerup", this.onPointerUp);
    this.canvas.removeEventListener("pointerleave", this.onPointerLeave);
    this.canvas.removeEventListener("keydown", this.onKeyDown);
    this.canvas.removeEventListener("keyup", this.onKeyUp);
    void this.audio?.close().catch(() => {});
  }

  /* ---- Program lifecycle ---------------------------------------------- */

  /** Replaces the program. `code` is what defs.ts generated: only `S.on(...)` registrations. */
  load(code: string): void {
    this.stopAll();
    this.handlers.clear();
    const registrar = this.api(this.epoch);
    try {
      // The code is built from blocks by our own generator, never from typed text.
      new Function("S", code)(registrar);
    } catch (err) {
      console.warn("[blocks] program failed to load", err);
    }
  }

  /** The green flag: resets the timer and runs every "start" script. With no start script, the sprite says how to begin instead. */
  start(): void {
    this.stopAll();
    this.startedAt = performance.now();
    if (!this.handlers.has("start")) {
      const hint = this.startHint();
      if (hint) this.sprite.bubble = { text: hint, kind: "say" };
      return;
    }
    this.fire("start");
  }

  /** The events the program listens for. */
  events(): string[] {
    return [...this.handlers.keys()];
  }

  /** How to make a program with no green-flag script go, in the sprite's words. */
  startHint(): string | null {
    const ev = this.events();
    if (!ev.length) return "No blocks yet!";
    if (ev.includes("click")) return "Click me!";
    const keys = ev.filter((e) => e.startsWith("key:")).map((e) => e.slice(4));
    if (keys.some((k) => ["up", "down", "left", "right"].includes(k))) return "Use the arrow keys!";
    if (keys.length) return `Press ${keys[0] === "space" ? "the space bar" : keys[0]}!`;
    return null;
  }

  stopAll(): void {
    this.epoch++;
    this.sprite.bubble = null;
    if (this.lastHl !== null) {
      this.lastHl = null;
      this.onHighlight?.(null);
    }
  }

  /** Back to the middle, facing right, pen up, variables kept (Scratch keeps them too). */
  reset(costume?: string, backdrop?: SnapBackdrop): void {
    this.stopAll();
    this.sprite = { x: 0, y: 0, dir: 90, size: 100, costume: costume ?? this.sprite.costume, visible: true, bubble: null, penDown: false, penColor: "#3b82f6" };
    if (backdrop) this.backdrop = backdrop;
    this.pg.clearRect(0, 0, STAGE_W, STAGE_H);
  }

  /** A little fanfare (a level done). */
  fanfare(): void {
    this.playPreset("tada");
  }

  /** Keyboard focus to the stage, so keys reach the program. */
  focus(): void {
    this.canvas.focus({ preventScroll: true });
  }

  get running(): boolean {
    return this.threads > 0;
  }

  private fire(event: string): void {
    const list = this.handlers.get(event);
    this.onEvent?.(event);
    if (!list) return;
    const epoch = this.epoch;
    for (const fn of list) void this.run(fn, epoch);
  }

  private async run(fn: Handler, epoch: number): Promise<void> {
    this.threads++;
    if (this.threads === 1) this.onRunning?.(true);
    try {
      await fn(this.api(epoch));
    } catch (err) {
      if (err !== STOP) console.warn("[blocks] script error", err);
    } finally {
      this.threads--;
      if (this.threads === 0) {
        this.onRunning?.(false);
        if (this.lastHl !== null) {
          this.lastHl = null;
          this.onHighlight?.(null);
        }
      }
    }
  }

  /* ---- Input ------------------------------------------------------------ */

  private toStage(e: PointerEvent) {
    const r = this.canvas.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * STAGE_W - STAGE_W / 2, y: STAGE_H / 2 - ((e.clientY - r.top) / r.height) * STAGE_H };
  }
  private onPointerMove = (e: PointerEvent) => {
    const p = this.toStage(e);
    this.mouse.x = p.x;
    this.mouse.y = p.y;
    this.mouse.over = true;
  };
  private onPointerDown = (e: PointerEvent) => {
    this.canvas.focus();
    const p = this.toStage(e);
    this.mouse = { x: p.x, y: p.y, down: true, over: true };
    if (this.sprite.visible && this.hitSprite(p.x, p.y)) this.fire("click");
  };
  private onPointerUp = () => {
    this.mouse.down = false;
  };
  private onPointerLeave = () => {
    this.mouse.over = false;
    this.mouse.down = false;
  };
  private static KEY: Record<string, string> = { " ": "space", ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right", a: "a", s: "s", d: "d", w: "w", A: "a", S: "s", D: "d", W: "w" };
  private onKeyDown = (e: KeyboardEvent) => {
    const k = Stage.KEY[e.key];
    if (!k) return;
    e.preventDefault();
    if (this.keys.has(k)) return;
    this.keys.add(k);
    this.fire(`key:${k}`);
  };
  private onKeyUp = (e: KeyboardEvent) => {
    const k = Stage.KEY[e.key];
    if (k) this.keys.delete(k);
  };

  /** A key from the on-screen pad (tablets have no arrow keys): fires the key's scripts and holds it for "key pressed?" until released. */
  pressKey(k: string): void {
    if (this.keys.has(k)) return;
    this.keys.add(k);
    this.fire(`key:${k}`);
  }
  releaseKey(k: string): void {
    this.keys.delete(k);
  }
  /** The on-screen "click the sprite" button: the same as clicking it on the stage. */
  clickSprite(): void {
    if (this.sprite.visible) this.fire("click");
  }

  private half(): number {
    return (this.sprite.size / 100) * 24;
  }
  private hitSprite(x: number, y: number): boolean {
    const h = this.half();
    return Math.abs(x - this.sprite.x) <= h && Math.abs(y - this.sprite.y) <= h;
  }

  /* ---- Drawing ---------------------------------------------------------- */

  private draw(): void {
    const g = this.g;
    g.save();
    (BACKDROPS[this.backdrop] ?? BACKDROPS.plain)(g);
    g.restore();
    g.drawImage(this.pen, 0, 0, STAGE_W, STAGE_H);
    const s = this.sprite;
    if (s.visible) {
      const px = STAGE_W / 2 + s.x;
      const py = STAGE_H / 2 - s.y;
      g.save();
      g.translate(px, py);
      // Direction 90 draws the costume upright; other headings rotate it, and a left-facing sprite flips rather than turning upside down.
      const rot = ((s.dir - 90) * Math.PI) / 180;
      if (s.dir < 0 || s.dir > 180) {
        g.scale(-1, 1);
        g.rotate(-rot - Math.PI);
      } else g.rotate(rot);
      g.font = `${Math.max(8, (48 * s.size) / 100)}px system-ui, "Apple Color Emoji", "Segoe UI Emoji", sans-serif`;
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.fillText(s.costume, 0, 4);
      g.restore();
      if (s.bubble) this.drawBubble(px, py, s.bubble);
    }
    // Variable monitors, top left, like Scratch.
    let y = 8;
    for (const [name, value] of this.vars) {
      g.font = "bold 12px system-ui, sans-serif";
      const label = `${name}`;
      const val = String(value);
      const w = g.measureText(label).width + g.measureText(val).width + 30;
      g.fillStyle = "rgba(255,255,255,0.9)";
      g.strokeStyle = "#cbd5e1";
      roundRect(g, 8, y, w, 22, 6);
      g.fill();
      g.stroke();
      g.fillStyle = "#334155";
      g.textAlign = "left";
      g.textBaseline = "middle";
      g.fillText(label, 14, y + 11);
      g.fillStyle = "#f97316";
      roundRect(g, 14 + g.measureText(label).width + 6, y + 3, g.measureText(val).width + 12, 16, 5);
      g.fill();
      g.fillStyle = "#fff";
      g.fillText(val, 20 + g.measureText(label).width + 6, y + 11);
      y += 26;
    }
  }

  private drawBubble(px: number, py: number, b: NonNullable<Bubble>) {
    const g = this.g;
    g.font = "bold 14px system-ui, sans-serif";
    const text = b.text.slice(0, 60);
    const w = Math.min(220, g.measureText(text).width + 20);
    const h = 30;
    const x = Math.max(4, Math.min(STAGE_W - w - 4, px + 20));
    const y = Math.max(4, py - this.half() - h - 12);
    g.fillStyle = "#ffffff";
    g.strokeStyle = "#94a3b8";
    g.lineWidth = 2;
    roundRect(g, x, y, w, h, 12);
    g.fill();
    g.stroke();
    if (b.kind === "think") {
      for (const [r, dx, dy] of [
        [5, 14, h + 6],
        [3, 6, h + 14],
      ]) {
        g.beginPath();
        g.arc(x + dx, y + dy, r, 0, Math.PI * 2);
        g.fill();
        g.stroke();
      }
    } else {
      g.beginPath();
      g.moveTo(x + 14, y + h - 1);
      g.lineTo(x + 8, y + h + 10);
      g.lineTo(x + 26, y + h - 1);
      g.fill();
      g.stroke();
    }
    g.fillStyle = "#1e293b";
    g.textAlign = "left";
    g.textBaseline = "middle";
    g.fillText(text, x + 10, y + h / 2, w - 20);
  }

  /* ---- Sound ------------------------------------------------------------ */

  private ac(): AudioContext | null {
    try {
      if (!this.audio) this.audio = new (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)();
      if (this.audio.state === "suspended") void this.audio.resume();
      return this.audio;
    } catch {
      return null;
    }
  }

  private tone(freqFrom: number, freqTo: number, secs: number, type: OscillatorType = "sine", gain = 0.15) {
    const ac = this.ac();
    if (!ac) return;
    const o = ac.createOscillator();
    const gn = ac.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freqFrom, ac.currentTime);
    o.frequency.exponentialRampToValueAtTime(Math.max(20, freqTo), ac.currentTime + secs);
    gn.gain.setValueAtTime(gain, ac.currentTime);
    gn.gain.exponentialRampToValueAtTime(0.001, ac.currentTime + secs);
    o.connect(gn).connect(ac.destination);
    o.start();
    o.stop(ac.currentTime + secs + 0.02);
  }

  private noise(secs: number, gain = 0.2) {
    const ac = this.ac();
    if (!ac) return;
    const buf = ac.createBuffer(1, Math.floor(ac.sampleRate * secs), ac.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length);
    const src = ac.createBufferSource();
    src.buffer = buf;
    const gn = ac.createGain();
    gn.gain.value = gain;
    src.connect(gn).connect(ac.destination);
    src.start();
  }

  private playPreset(name: string) {
    switch (name) {
      case "pop":
        return this.tone(600, 120, 0.12);
      case "boing":
        return this.tone(320, 90, 0.35, "triangle", 0.2);
      case "ding":
        return this.tone(880, 860, 0.5, "sine", 0.12);
      case "whoosh":
        return this.noise(0.35, 0.12);
      case "drum":
        this.noise(0.08, 0.3);
        return this.tone(140, 50, 0.18, "sine", 0.3);
      case "laser":
        return this.tone(1400, 180, 0.22, "square", 0.08);
      case "tada": {
        this.tone(523, 523, 0.15, "triangle", 0.15);
        setTimeout(() => this.tone(659, 659, 0.15, "triangle", 0.15), 120);
        setTimeout(() => this.tone(784, 784, 0.4, "triangle", 0.15), 240);
        return;
      }
    }
  }

  /* ---- The API handed to each thread ------------------------------------ */

  private api(epoch: number): ThreadApi {
    const stage = this;
    const alive = () => {
      if (stage.epoch !== epoch || stage.disposed) throw STOP;
    };
    const frame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));
    const num = (x: unknown, fallback = 0) => {
      const n = Number(x);
      return Number.isFinite(n) ? n : fallback;
    };
    const s = () => stage.sprite;
    const penTo = (nx: number, ny: number) => {
      if (!s().penDown) return;
      const pg = stage.pg;
      pg.strokeStyle = s().penColor;
      pg.lineWidth = 3;
      pg.lineCap = "round";
      pg.beginPath();
      pg.moveTo(STAGE_W / 2 + s().x, STAGE_H / 2 - s().y);
      pg.lineTo(STAGE_W / 2 + nx, STAGE_H / 2 - ny);
      pg.stroke();
    };
    const moveTo = (nx: number, ny: number) => {
      nx = Math.max(-STAGE_W / 2 - 40, Math.min(STAGE_W / 2 + 40, nx));
      ny = Math.max(-STAGE_H / 2 - 40, Math.min(STAGE_H / 2 + 40, ny));
      penTo(nx, ny);
      s().x = nx;
      s().y = ny;
    };
    const api: ThreadApi = {
      on(event, fn) {
        const list = stage.handlers.get(event) ?? [];
        list.push(fn);
        stage.handlers.set(event, list);
      },
      async hl(id) {
        alive();
        if (stage.lastHl !== id) {
          stage.lastHl = id;
          stage.onHighlight?.(id);
        }
        if (stage.slow) await api.wait(0.4);
      },
      async tick() {
        alive();
        await frame();
        alive();
      },
      async wait(secs) {
        const until = performance.now() + Math.max(0, num(secs)) * 1000;
        do {
          await api.tick();
        } while (performance.now() < until);
      },
      async move(n) {
        alive();
        const rad = (s().dir * Math.PI) / 180;
        moveTo(s().x + Math.sin(rad) * num(n), s().y + Math.cos(rad) * num(n));
      },
      async turn(deg) {
        alive();
        s().dir = norm(s().dir + num(deg));
      },
      async goto(x, y) {
        alive();
        moveTo(num(x), num(y));
      },
      async glide(secs, x, y) {
        const from = { x: s().x, y: s().y };
        const to = { x: num(x), y: num(y) };
        const ms = Math.max(0, num(secs)) * 1000;
        const t0 = performance.now();
        if (ms === 0) return moveTo(to.x, to.y);
        for (;;) {
          await api.tick();
          const t = Math.min(1, (performance.now() - t0) / ms);
          moveTo(from.x + (to.x - from.x) * t, from.y + (to.y - from.y) * t);
          if (t >= 1) break;
        }
      },
      async point(dir) {
        alive();
        s().dir = norm(num(dir, 90));
      },
      async bounce() {
        alive();
        const h = stage.half();
        const sp = s();
        if (sp.x + h > STAGE_W / 2 || sp.x - h < -STAGE_W / 2) sp.dir = norm(-sp.dir);
        if (sp.y + h > STAGE_H / 2 || sp.y - h < -STAGE_H / 2) sp.dir = norm(180 - sp.dir);
        sp.x = Math.max(-STAGE_W / 2 + h, Math.min(STAGE_W / 2 - h, sp.x));
        sp.y = Math.max(-STAGE_H / 2 + h, Math.min(STAGE_H / 2 - h, sp.y));
      },
      async changeXY(axis, n) {
        alive();
        if (axis === "y") moveTo(s().x, s().y + num(n));
        else moveTo(s().x + num(n), s().y);
      },
      async setXY(axis, n) {
        alive();
        if (axis === "y") moveTo(s().x, num(n));
        else moveTo(num(n), s().y);
      },
      async say(text, secs, kind) {
        alive();
        s().bubble = { text: String(text ?? ""), kind: kind === "think" ? "think" : "say" };
        if (num(secs) > 0) {
          await api.wait(secs);
          if (s().bubble?.text === String(text ?? "")) s().bubble = null;
        }
      },
      async costume(emoji) {
        alive();
        s().costume = String(emoji || "🐱").slice(0, 4);
      },
      async sizeChange(n) {
        alive();
        s().size = Math.max(5, Math.min(400, s().size + num(n)));
      },
      async sizeSet(n) {
        alive();
        s().size = Math.max(5, Math.min(400, num(n, 100)));
      },
      async visible(on) {
        alive();
        s().visible = Boolean(on);
      },
      async note(n, beats) {
        alive();
        const secs = Math.max(0.05, num(beats, 0.5));
        const f = 440 * Math.pow(2, (Math.max(24, Math.min(108, num(n, 60))) - 69) / 12);
        stage.tone(f, f, secs, "triangle", 0.12);
        await api.wait(secs);
      },
      sound(name) {
        stage.playPreset(name);
      },
      pen(down) {
        s().penDown = Boolean(down);
      },
      penColor(color) {
        s().penColor = COLORS[color] ?? "#3b82f6";
      },
      penClear() {
        stage.pg.clearRect(0, 0, STAGE_W, STAGE_H);
      },
      stamp() {
        const pg = stage.pg;
        pg.save();
        pg.translate(STAGE_W / 2 + s().x, STAGE_H / 2 - s().y);
        pg.font = `${Math.max(8, (48 * s().size) / 100)}px system-ui, "Apple Color Emoji", "Segoe UI Emoji", sans-serif`;
        pg.textAlign = "center";
        pg.textBaseline = "middle";
        pg.globalAlpha = 0.85;
        pg.fillText(s().costume, 0, 4);
        pg.restore();
      },
      stopAll() {
        stage.stopAll();
      },
      touching(what) {
        const sp = s();
        const h = stage.half();
        if (what === "mouse") return stage.mouse.over && stage.hitSprite(stage.mouse.x, stage.mouse.y);
        return sp.x + h >= STAGE_W / 2 || sp.x - h <= -STAGE_W / 2 || sp.y + h >= STAGE_H / 2 || sp.y - h <= -STAGE_H / 2;
      },
      keyDown(key) {
        return stage.keys.has(key);
      },
      mouseDown() {
        return stage.mouse.down;
      },
      get(what) {
        const sp = s();
        switch (what) {
          case "x":
            return Math.round(sp.x);
          case "y":
            return Math.round(sp.y);
          case "direction":
            return Math.round(sp.dir);
          case "size":
            return Math.round(sp.size);
          case "mouse_x":
            return Math.round(stage.mouse.x);
          case "mouse_y":
            return Math.round(stage.mouse.y);
          case "timer":
            return Math.round((performance.now() - stage.startedAt) / 100) / 10;
          case "costume_number":
            return Math.max(1, (SNAP_SPRITES as readonly string[]).indexOf(sp.costume) + 1);
          default:
            return 0;
        }
      },
      cmp(op, a, b) {
        const na = Number(a);
        const nb = Number(b);
        const numeric = Number.isFinite(na) && Number.isFinite(nb) && String(a).trim() !== "" && String(b).trim() !== "";
        if (op === "<") return numeric ? na < nb : String(a) < String(b);
        if (op === ">") return numeric ? na > nb : String(a) > String(b);
        return numeric ? na === nb : String(a).toLowerCase() === String(b).toLowerCase();
      },
      math(op, a, b) {
        const x = num(a);
        const y = num(b);
        switch (op) {
          case "+":
            return x + y;
          case "-":
            return x - y;
          case "*":
            return x * y;
          case "/":
            return y === 0 ? 0 : x / y;
          case "mod":
            return y === 0 ? 0 : ((x % y) + y) % y;
          default:
            return 0;
        }
      },
      random(lo, hi) {
        const a = num(lo, 1);
        const b = num(hi, 10);
        const min = Math.min(a, b);
        const max = Math.max(a, b);
        if (Number.isInteger(a) && Number.isInteger(b)) return min + Math.floor(Math.random() * (max - min + 1));
        return min + Math.random() * (max - min);
      },
      join(a, b) {
        return `${String(a ?? "")}${String(b ?? "")}`.slice(0, 200);
      },
      v(name) {
        return stage.vars.get(String(name)) ?? 0;
      },
      setV(name, value) {
        const n = Number(value);
        stage.vars.set(String(name), Number.isFinite(n) && String(value).trim() !== "" ? n : String(value ?? ""));
      },
      changeV(name, by) {
        stage.vars.set(String(name), num(stage.vars.get(String(name))) + num(by));
      },
    };
    return api;
  }
}

function norm(d: number): number {
  let x = ((d + 180) % 360) - 180;
  if (x <= -180) x += 360;
  return x;
}

function roundRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}
