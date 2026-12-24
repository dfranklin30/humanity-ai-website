/**
 * Kids AI Studio — Robotics Lab: a LEGO SPIKE robot on screen.
 *
 * A top-down arena, 200 x 150 cm, with a two-wheeled robot the program
 * drives exactly as it would drive the real one: movement blocks turn the
 * paired motors, single-motor blocks spin whichever port they name. Sensors
 * read the arena: the distance sensor sees the obstacle (drag it around) and
 * the walls, the colour sensor sees the coloured patches on the floor, and
 * the force sensor, hub buttons and "shake" are buttons in the panel.
 *
 * The simulator is not a physics engine; it is a place to find out that the
 * program drives forward forever because the "wait until" is outside the
 * loop, before the real robot drives off the table.
 */

export const ARENA_W = 200; // cm
export const ARENA_H = 150;
export const PX = 2; // canvas pixels per cm

const STOP = Symbol("stop");

const PATCHES: { x: number; y: number; w: number; h: number; color: string; reflect: number; fill: string }[] = [
  { x: 20, y: 110, w: 60, h: 8, color: "black", reflect: 8, fill: "#111827" },
  { x: 120, y: 20, w: 10, h: 60, color: "red", reflect: 45, fill: "#ef4444" },
  { x: 150, y: 100, w: 30, h: 30, color: "blue", reflect: 35, fill: "#3b82f6" },
  { x: 20, y: 20, w: 30, h: 30, color: "green", reflect: 40, fill: "#22c55e" },
  { x: 85, y: 125, w: 40, h: 12, color: "yellow", reflect: 75, fill: "#facc15" },
  { x: 60, y: 60, w: 24, h: 24, color: "white", reflect: 96, fill: "#ffffff" },
];

const IMAGES: Record<string, string[]> = {
  heart: ["01010", "11111", "11111", "01110", "00100"],
  happy: ["00000", "01010", "00000", "10001", "01110"],
  sad: ["00000", "01010", "00000", "01110", "10001"],
  smile: ["00000", "00000", "00000", "10001", "01110"],
  silly: ["10001", "00000", "11111", "00101", "00111"],
  surprised: ["01010", "00000", "00100", "01010", "00100"],
  asleep: ["00000", "11011", "00000", "01110", "00000"],
  yes: ["00000", "00001", "00010", "10100", "01000"],
  no: ["10001", "01010", "00100", "01010", "10001"],
  arrow: ["00100", "01110", "10101", "00100", "00100"],
};

const LETTERS: Record<string, string[]> = {
  H: ["10001", "10001", "11111", "10001", "10001"],
  I: ["11111", "00100", "00100", "00100", "11111"],
  "?": ["01110", "10001", "00110", "00000", "00100"],
};

const HUB_COLORS: Record<string, string> = { red: "#ef4444", green: "#22c55e", blue: "#3b82f6", yellow: "#facc15", white: "#f8fafc", magenta: "#d946ef", orange: "#f97316", off: "#334155" };

type Handler = (R: SimApi) => Promise<void>;

export type SimApi = {
  on(event: string, fn: Handler): void;
  /** Lights up the block about to run. */
  hl(id: string): Promise<void>;
  tick(): Promise<void>;
  wait(secs: number): Promise<void>;
  setPair(pair: string): void;
  startMoving(dir: string): void;
  moveFor(dir: string, cm: number): Promise<void>;
  turn(dir: string, deg: number): Promise<void>;
  stopMoving(): void;
  setMoveSpeed(pct: number): void;
  motorRunFor(port: string, dir: string, rotations: number): Promise<void>;
  motorStart(port: string, dir: string): void;
  motorStop(port: string): void;
  motorSpeed(port: string, pct: number): void;
  lightImage(name: string, secs: number): Promise<void>;
  lightWrite(text: unknown): Promise<void>;
  lightOff(): void;
  hubLight(color: string): void;
  beep(note: number, secs: number): Promise<void>;
  stopAll(): void;
  distance(port: string): number;
  color(port: string): string;
  reflection(port: string): number;
  pressed(port: string): boolean;
  button(side: string): boolean;
  shaken(): boolean;
  cmp(op: string, a: unknown, b: unknown): boolean;
  random(lo: number, hi: number): number;
};

export class RobotSim {
  private canvas: HTMLCanvasElement;
  private g: CanvasRenderingContext2D;
  private raf = 0;
  private last = 0;
  private epoch = 0;
  private threads = 0;
  private handlers = new Map<string, Handler[]>();
  private audio: AudioContext | null = null;
  private disposed = false;
  private drag: { dx: number; dy: number } | null = null;

  /** Robot pose in cm and degrees (0 = facing right, clockwise positive). */
  robot = { x: 50, y: 75, heading: 0, vl: 0, vr: 0 };
  obstacle = { x: 140, y: 62, w: 20, h: 26 };
  pair: [string, string] = ["A", "B"];
  moveSpeed = 50;
  motorSpeed = new Map<string, number>();
  /** Spinning motors by port: rotations per second (sign = direction). */
  spinning = new Map<string, number>();
  motorAngle = new Map<string, number>();
  matrix: boolean[][] = blank();
  matrixText = "";
  hubColor = "off";
  held = new Set<string>();
  shakenAt = 0;
  log: string[] = [];
  onRunning: ((running: boolean) => void) | null = null;
  onChange: (() => void) | null = null;
  onHighlight: ((id: string | null) => void) | null = null;
  private lastHl: string | null = null;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = ARENA_W * PX * dpr;
    canvas.height = ARENA_H * PX * dpr;
    this.g = canvas.getContext("2d")!;
    this.g.scale(dpr * PX, dpr * PX);
    canvas.addEventListener("pointerdown", this.onDown);
    canvas.addEventListener("pointermove", this.onMove);
    canvas.addEventListener("pointerup", this.onUp);
    canvas.addEventListener("pointerleave", this.onUp);
    const loop = (t: number) => {
      if (this.disposed) return;
      const dt = Math.min(0.05, (t - (this.last || t)) / 1000);
      this.last = t;
      this.step(dt);
      this.draw();
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
  }

  dispose() {
    this.disposed = true;
    this.stopAll();
    cancelAnimationFrame(this.raf);
    this.canvas.removeEventListener("pointerdown", this.onDown);
    this.canvas.removeEventListener("pointermove", this.onMove);
    this.canvas.removeEventListener("pointerup", this.onUp);
    this.canvas.removeEventListener("pointerleave", this.onUp);
    void this.audio?.close().catch(() => {});
  }

  /* ---- Program ---------------------------------------------------------- */

  load(code: string) {
    this.stopAll();
    this.handlers.clear();
    try {
      new Function("R", code)(this.api(this.epoch));
    } catch (err) {
      console.warn("[spike-sim] program failed to load", err);
      this.say("The program didn't load.");
    }
  }

  start() {
    this.stopAll();
    this.log = [];
    this.fire("start");
  }

  stopAll() {
    this.epoch++;
    this.robot.vl = this.robot.vr = 0;
    this.spinning.clear();
    if (this.lastHl !== null) {
      this.lastHl = null;
      this.onHighlight?.(null);
    }
  }

  reset() {
    this.stopAll();
    this.robot = { x: 50, y: 75, heading: 0, vl: 0, vr: 0 };
    this.matrix = blank();
    this.matrixText = "";
    this.hubColor = "off";
    this.motorSpeed.clear();
    this.moveSpeed = 50;
    this.log = [];
    this.onChange?.();
  }

  get running() {
    return this.threads > 0;
  }

  /** The panel's buttons: hold the force sensor or a hub button, or shake. */
  press(name: string, down: boolean) {
    if (down) {
      this.held.add(name);
      if (name === "left" || name === "right") this.fire(`button:${name}`);
    } else this.held.delete(name);
  }
  shake() {
    this.shakenAt = performance.now();
    this.fire("shaken");
  }

  private say(line: string) {
    this.log = [...this.log.slice(-5), line];
    this.onChange?.();
  }

  private fire(event: string) {
    const list = this.handlers.get(event);
    if (!list) return;
    const epoch = this.epoch;
    for (const fn of list) void this.run(fn, epoch);
  }

  private async run(fn: Handler, epoch: number) {
    this.threads++;
    if (this.threads === 1) this.onRunning?.(true);
    try {
      await fn(this.api(epoch));
    } catch (err) {
      if (err !== STOP) {
        console.warn("[spike-sim] script error", err);
        this.say("The program hit a snag.");
      }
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

  /* ---- Physics ---------------------------------------------------------- */

  private step(dt: number) {
    const r = this.robot;
    const track = 11; // cm between the wheels
    const v = (r.vl + r.vr) / 2;
    // Screen y points down, so a positive heading turns clockwise: the left wheel pulling ahead turns the robot right.
    const w = (r.vl - r.vr) / track; // rad/s
    const rad = (r.heading * Math.PI) / 180;
    let nx = r.x + Math.cos(rad) * v * dt;
    let ny = r.y + Math.sin(rad) * v * dt;
    r.heading = ((r.heading + (w * dt * 180) / Math.PI) % 360 + 360) % 360;
    // Walls and the obstacle stop the robot; it does not drive through them.
    const half = 9;
    nx = Math.max(half, Math.min(ARENA_W - half, nx));
    ny = Math.max(half, Math.min(ARENA_H - half, ny));
    const o = this.obstacle;
    if (nx + half > o.x && nx - half < o.x + o.w && ny + half > o.y && ny - half < o.y + o.h) {
      // Push back out along the way we came.
      nx = r.x;
      ny = r.y;
    }
    r.x = nx;
    r.y = ny;
    for (const [port, rps] of this.spinning) this.motorAngle.set(port, ((this.motorAngle.get(port) ?? 0) + rps * 360 * dt) % 360);
  }

  /** Distance from the front of the robot to the first thing ahead, in cm (max 200 like the real sensor). */
  private rayDistance(): number {
    const r = this.robot;
    const rad = (r.heading * Math.PI) / 180;
    const dx = Math.cos(rad);
    const dy = Math.sin(rad);
    const sx = r.x + dx * 9;
    const sy = r.y + dy * 9;
    let best = 200;
    // Walls
    if (dx > 0) best = Math.min(best, (ARENA_W - sx) / dx);
    if (dx < 0) best = Math.min(best, -sx / dx);
    if (dy > 0) best = Math.min(best, (ARENA_H - sy) / dy);
    if (dy < 0) best = Math.min(best, -sy / dy);
    // Obstacle (axis-aligned box)
    const o = this.obstacle;
    let tmin = -Infinity;
    let tmax = Infinity;
    for (const [p, d, lo, hi] of [
      [sx, dx, o.x, o.x + o.w],
      [sy, dy, o.y, o.y + o.h],
    ] as const) {
      if (Math.abs(d) < 1e-6) {
        if (p < lo || p > hi) {
          tmin = Infinity;
          break;
        }
      } else {
        const t1 = (lo - p) / d;
        const t2 = (hi - p) / d;
        tmin = Math.max(tmin, Math.min(t1, t2));
        tmax = Math.min(tmax, Math.max(t1, t2));
      }
    }
    if (tmin <= tmax && tmax >= 0) best = Math.min(best, Math.max(0, tmin));
    return Math.round(best * 10) / 10;
  }

  private patchUnderSensor() {
    const r = this.robot;
    const rad = (r.heading * Math.PI) / 180;
    const sx = r.x + Math.cos(rad) * 7;
    const sy = r.y + Math.sin(rad) * 7;
    return PATCHES.find((p) => sx >= p.x && sx <= p.x + p.w && sy >= p.y && sy <= p.y + p.h) ?? null;
  }

  /* ---- Pointer: drag the obstacle ------------------------------------------ */

  private toCm(e: PointerEvent) {
    const rect = this.canvas.getBoundingClientRect();
    return { x: ((e.clientX - rect.left) / rect.width) * ARENA_W, y: ((e.clientY - rect.top) / rect.height) * ARENA_H };
  }
  private onDown = (e: PointerEvent) => {
    const p = this.toCm(e);
    const o = this.obstacle;
    if (p.x >= o.x - 3 && p.x <= o.x + o.w + 3 && p.y >= o.y - 3 && p.y <= o.y + o.h + 3) {
      this.drag = { dx: p.x - o.x, dy: p.y - o.y };
      this.canvas.setPointerCapture(e.pointerId);
    }
  };
  private onMove = (e: PointerEvent) => {
    if (!this.drag) return;
    const p = this.toCm(e);
    this.obstacle.x = Math.max(0, Math.min(ARENA_W - this.obstacle.w, p.x - this.drag.dx));
    this.obstacle.y = Math.max(0, Math.min(ARENA_H - this.obstacle.h, p.y - this.drag.dy));
  };
  private onUp = () => {
    this.drag = null;
  };

  /* ---- Drawing ---------------------------------------------------------------- */

  private draw() {
    const g = this.g;
    g.fillStyle = "#f1f5f9";
    g.fillRect(0, 0, ARENA_W, ARENA_H);
    g.strokeStyle = "#e2e8f0";
    g.lineWidth = 0.4;
    for (let x = 0; x <= ARENA_W; x += 10) {
      g.beginPath();
      g.moveTo(x, 0);
      g.lineTo(x, ARENA_H);
      g.stroke();
    }
    for (let y = 0; y <= ARENA_H; y += 10) {
      g.beginPath();
      g.moveTo(0, y);
      g.lineTo(ARENA_W, y);
      g.stroke();
    }
    for (const p of PATCHES) {
      g.fillStyle = p.fill;
      g.fillRect(p.x, p.y, p.w, p.h);
      if (p.color === "white") {
        g.strokeStyle = "#cbd5e1";
        g.strokeRect(p.x, p.y, p.w, p.h);
      }
    }
    // Obstacle
    const o = this.obstacle;
    g.fillStyle = "#a16207";
    g.fillRect(o.x, o.y, o.w, o.h);
    g.fillStyle = "#ca8a04";
    g.fillRect(o.x + 2, o.y + 2, o.w - 4, o.h - 4);
    g.fillStyle = "#713f12";
    g.font = "bold 5px system-ui, sans-serif";
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText("drag me", o.x + o.w / 2, o.y + o.h / 2);
    // Distance ray
    const r = this.robot;
    const rad = (r.heading * Math.PI) / 180;
    const d = this.rayDistance();
    g.strokeStyle = "rgba(14,165,233,0.6)";
    g.setLineDash([2, 2]);
    g.lineWidth = 0.8;
    g.beginPath();
    g.moveTo(r.x + Math.cos(rad) * 9, r.y + Math.sin(rad) * 9);
    g.lineTo(r.x + Math.cos(rad) * (9 + d), r.y + Math.sin(rad) * (9 + d));
    g.stroke();
    g.setLineDash([]);
    // Robot
    g.save();
    g.translate(r.x, r.y);
    g.rotate(rad);
    g.fillStyle = "#1f2937";
    g.fillRect(-7, -7.5, 3, 15); // wheels
    g.fillRect(4, -7.5, 3, 15);
    g.fillStyle = "#fde047";
    roundRect(g, -8, -6, 16, 12, 2);
    g.fill();
    g.strokeStyle = "#ca8a04";
    g.lineWidth = 0.6;
    g.stroke();
    // Hub with its light
    g.fillStyle = "#f8fafc";
    roundRect(g, -4, -4, 8, 8, 1);
    g.fill();
    g.fillStyle = HUB_COLORS[this.hubColor] ?? "#334155";
    g.beginPath();
    g.arc(0, 0, 1.4, 0, Math.PI * 2);
    g.fill();
    // Distance sensor "eyes" and colour sensor dot at the front
    g.fillStyle = "#0ea5e9";
    g.beginPath();
    g.arc(8, -3, 1.6, 0, Math.PI * 2);
    g.arc(8, 3, 1.6, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = "#a855f7";
    g.beginPath();
    g.arc(7, 0, 1, 0, Math.PI * 2);
    g.fill();
    g.restore();
  }

  /* ---- Sound ----------------------------------------------------------------- */

  private tone(freq: number, secs: number) {
    try {
      if (!this.audio) this.audio = new AudioContext();
      if (this.audio.state === "suspended") void this.audio.resume();
      const ac = this.audio;
      const o = ac.createOscillator();
      const gn = ac.createGain();
      o.type = "square";
      o.frequency.value = freq;
      gn.gain.setValueAtTime(0.06, ac.currentTime);
      gn.gain.exponentialRampToValueAtTime(0.001, ac.currentTime + secs);
      o.connect(gn).connect(ac.destination);
      o.start();
      o.stop(ac.currentTime + secs + 0.02);
    } catch {
      /* no audio: the beep shows in the log instead */
    }
  }

  /* ---- The API ------------------------------------------------------------- */

  private api(epoch: number): SimApi {
    const sim = this;
    const alive = () => {
      if (sim.epoch !== epoch || sim.disposed) throw STOP;
    };
    const frame = () => new Promise<void>((res) => requestAnimationFrame(() => res()));
    const num = (x: unknown, fb = 0) => {
      const n = Number(x);
      return Number.isFinite(n) ? n : fb;
    };
    const cmPerSec = (pct: number) => Math.max(-100, Math.min(100, pct)) * 0.49;
    const wheelFor = (port: string): "l" | "r" | null => (port === sim.pair[0] ? "l" : port === sim.pair[1] ? "r" : null);
    const api: SimApi = {
      on(event, fn) {
        const list = sim.handlers.get(event) ?? [];
        list.push(fn);
        sim.handlers.set(event, list);
      },
      async hl(id) {
        alive();
        if (sim.lastHl !== id) {
          sim.lastHl = id;
          sim.onHighlight?.(id);
        }
      },
      async tick() {
        alive();
        await frame();
        alive();
      },
      async wait(secs) {
        const until = performance.now() + Math.max(0, num(secs)) * 1000;
        do await api.tick();
        while (performance.now() < until);
      },
      setPair(pair) {
        const [a, b] = String(pair).split("+");
        sim.pair = [a || "A", b || "B"];
        sim.onChange?.();
      },
      startMoving(dir) {
        alive();
        const v = cmPerSec(sim.moveSpeed) * (dir === "backward" ? -1 : 1);
        sim.robot.vl = sim.robot.vr = v;
      },
      async moveFor(dir, cm) {
        const dist = Math.abs(num(cm));
        const v = cmPerSec(Math.max(5, sim.moveSpeed)) * (dir === "backward" ? -1 : 1);
        const from = { x: sim.robot.x, y: sim.robot.y };
        sim.robot.vl = sim.robot.vr = v;
        try {
          let stuck = 0;
          let lastD = 0;
          for (;;) {
            await api.tick();
            const d = Math.hypot(sim.robot.x - from.x, sim.robot.y - from.y);
            if (d >= dist) break;
            if (d - lastD < 0.01) stuck++;
            else stuck = 0;
            lastD = d;
            if (stuck > 30) break; // bumped into something
          }
        } finally {
          sim.robot.vl = sim.robot.vr = 0;
        }
      },
      async turn(dir, deg) {
        const want = Math.abs(num(deg));
        const v = cmPerSec(Math.max(5, sim.moveSpeed)) * 0.6;
        const sign = dir === "left" ? -1 : 1;
        sim.robot.vl = sign * v;
        sim.robot.vr = -sign * v;
        const start = sim.robot.heading;
        try {
          for (;;) {
            await api.tick();
            let turned = (sim.robot.heading - start) * sign;
            turned = ((turned % 360) + 360) % 360;
            if (turned >= want - 1) break;
          }
        } finally {
          sim.robot.vl = sim.robot.vr = 0;
        }
      },
      stopMoving() {
        sim.robot.vl = sim.robot.vr = 0;
      },
      setMoveSpeed(pct) {
        sim.moveSpeed = Math.max(0, Math.min(100, num(pct, 50)));
      },
      async motorRunFor(port, dir, rotations) {
        const sign = dir === "ccw" ? -1 : 1;
        const pct = sim.motorSpeed.get(port) ?? 75;
        const w = wheelFor(port);
        const secs = Math.abs(num(rotations)) / Math.max(0.1, (pct / 100) * 2.8);
        if (w) sim.robot[w === "l" ? "vl" : "vr"] = sign * cmPerSec(pct);
        else sim.spinning.set(port, sign * (pct / 100) * 2.8);
        try {
          await api.wait(secs);
        } finally {
          if (w) sim.robot[w === "l" ? "vl" : "vr"] = 0;
          else sim.spinning.delete(port);
        }
      },
      motorStart(port, dir) {
        const sign = dir === "ccw" ? -1 : 1;
        const pct = sim.motorSpeed.get(port) ?? 75;
        const w = wheelFor(port);
        if (w) sim.robot[w === "l" ? "vl" : "vr"] = sign * cmPerSec(pct);
        else sim.spinning.set(port, sign * (pct / 100) * 2.8);
      },
      motorStop(port) {
        const w = wheelFor(port);
        if (w) sim.robot[w === "l" ? "vl" : "vr"] = 0;
        else sim.spinning.delete(port);
      },
      motorSpeed(port, pct) {
        sim.motorSpeed.set(port, Math.max(0, Math.min(100, num(pct, 75))));
      },
      async lightImage(name, secs) {
        alive();
        sim.matrix = (IMAGES[name] ?? IMAGES.heart).map((row) => row.split("").map((c) => c === "1"));
        sim.matrixText = "";
        sim.onChange?.();
        await api.wait(secs);
        sim.matrix = blank();
        sim.onChange?.();
      },
      async lightWrite(text) {
        alive();
        const s = String(text ?? "");
        sim.matrixText = s;
        const first = s.trim().charAt(0).toUpperCase();
        sim.matrix = (LETTERS[first] ?? LETTERS["?"]).map((row) => row.split("").map((c) => c === "1"));
        sim.onChange?.();
        await api.wait(Math.max(0.5, s.length * 0.35));
      },
      lightOff() {
        sim.matrix = blank();
        sim.matrixText = "";
        sim.onChange?.();
      },
      hubLight(color) {
        sim.hubColor = color in HUB_COLORS ? color : "off";
        sim.onChange?.();
      },
      async beep(note, secs) {
        alive();
        const f = 440 * Math.pow(2, (Math.max(36, Math.min(108, num(note, 72))) - 69) / 12);
        const s = Math.max(0.05, num(secs, 0.2));
        sim.tone(f, s);
        sim.say(`🔊 beep ${Math.round(num(note, 72))}`);
        await api.wait(s);
      },
      stopAll() {
        sim.stopAll();
      },
      distance() {
        return sim.rayDistance();
      },
      color() {
        return sim.patchUnderSensor()?.color ?? "none";
      },
      reflection() {
        return sim.patchUnderSensor()?.reflect ?? 82;
      },
      pressed(port) {
        return sim.held.has(`port:${port}`) || sim.held.has("force");
      },
      button(side) {
        return sim.held.has(side);
      },
      shaken() {
        return performance.now() - sim.shakenAt < 500;
      },
      cmp(op, a, b) {
        const x = num(a);
        const y = num(b);
        return op === "<" ? x < y : op === ">" ? x > y : x === y;
      },
      random(lo, hi) {
        const a = Math.round(num(lo, 1));
        const b = Math.round(num(hi, 10));
        return Math.min(a, b) + Math.floor(Math.random() * (Math.abs(b - a) + 1));
      },
    };
    return api;
  }

  /** Live readings for the panel. */
  readings() {
    return { distance: this.rayDistance(), color: this.patchUnderSensor()?.color ?? "none", reflection: this.patchUnderSensor()?.reflect ?? 82, heading: Math.round(this.robot.heading) };
  }
}

function blank(): boolean[][] {
  return Array.from({ length: 5 }, () => Array(5).fill(false));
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
