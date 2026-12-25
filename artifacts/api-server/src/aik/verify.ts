/**
 * Smoke-testing generated games before anyone sees them.
 *
 * Until now a generated game went straight to the child: if the model wrote
 * `ctx.fillRect` before defining `ctx`, the first anyone knew was a black
 * rectangle and a disappointed eight-year-old. This module runs the code
 * first and reports what broke, precisely enough for the model to fix it.
 *
 * WHY NOT A REAL BROWSER: Playwright would be more faithful, but it adds
 * ~400MB to an image on a scale-to-zero Container App, which buys cold starts
 * measured in tens of seconds for every child signing in. Instead the script
 * runs in node:vm against a deliberately small DOM and canvas stub. That
 * catches what actually goes wrong in practice — syntax errors, references to
 * things that don't exist, exceptions during setup, a missing game loop,
 * nothing ever drawn — while staying honest about what it cannot see:
 * gameplay feel, collision correctness, and anything that only appears
 * after real time passes.
 *
 * Everything here is read-only analysis. It never executes network code
 * (there is no network in the sandbox) and it always terminates.
 */
import vm from "node:vm";

export type VerifyIssue = {
  kind: "syntax" | "runtime" | "missing" | "quality";
  /** Phrased for the model to act on, not for a child to read. */
  detail: string;
};

export type VerifyReport = {
  ok: boolean;
  issues: VerifyIssue[];
  /** What the stub observed, useful in the critique step. */
  observed: {
    drawCalls: number;
    hasLoop: boolean;
    listeners: string[];
    canvasSize: [number, number] | null;
    scriptChars: number;
  };
};

const SCRIPT_RE = /<script\b[^>]*>([\s\S]*?)<\/script>/gi;

export function extractScripts(html: string): string[] {
  const out: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = SCRIPT_RE.exec(html))) if (m[1]?.trim()) out.push(m[1]);
  return out;
}

/** A canvas context that records what a game tried to draw. */
function makeCanvasStub(state: { drawCalls: number }) {
  const noop = () => state.drawCalls++;
  const ctx: any = new Proxy(
    {
      canvas: null as any,
      fillStyle: "#000",
      strokeStyle: "#000",
      font: "10px sans-serif",
      lineWidth: 1,
      globalAlpha: 1,
      textAlign: "left",
      textBaseline: "alphabetic",
      measureText: () => ({ width: 10 }),
      createLinearGradient: () => ({ addColorStop: () => {} }),
      createRadialGradient: () => ({ addColorStop: () => {} }),
      createPattern: () => ({}),
      getImageData: () => ({ data: new Uint8ClampedArray(4) }),
      putImageData: noop,
      drawImage: noop,
      save: () => {},
      restore: () => {},
    },
    {
      get(target: any, prop: string) {
        if (prop in target) return target[prop];
        // Any other 2D context method: count it as a draw and carry on.
        return noop;
      },
      set(target: any, prop: string, value: any) {
        target[prop] = value;
        return true;
      },
    },
  );
  return ctx;
}

/**
 * The smallest DOM that a single-file canvas game realistically touches.
 * Unknown elements and methods resolve to harmless stubs rather than throwing,
 * so the report reflects the game's own mistakes instead of gaps in the stub.
 */
type Handler = (ev: any) => void;

function makeDom(state: { drawCalls: number; listeners: string[]; loopCalls: number; canvasSize: [number, number] | null }) {
  // Every element, window and document keep their handlers, so the harness can
  // press Play, tap the canvas and press a key the way a child would before it
  // decides that "nothing animates".
  const handlers: { on: string; fn: Handler; el: any }[] = [];
  const makeEl = (tag: string): any => {
    const el: any = {
      tagName: String(tag).toUpperCase(),
      style: {},
      dataset: {},
      children: [] as any[],
      classList: { add: () => {}, remove: () => {}, toggle: () => {}, contains: () => false },
      setAttribute: () => {},
      getAttribute: () => null,
      removeAttribute: () => {},
      appendChild: (c: any) => (el.children.push(c), c),
      removeChild: () => {},
      insertBefore: (c: any) => (el.children.push(c), c),
      addEventListener: (t: string, fn: Handler) => {
        state.listeners.push(`${String(tag).toLowerCase()}:${t}`);
        if (typeof fn === "function") handlers.push({ on: t, fn, el });
      },
      removeEventListener: (t: string, fn: Handler) => {
        const i = handlers.findIndex((h) => h.on === t && h.fn === fn && h.el === el);
        if (i >= 0) handlers.splice(i, 1);
      },
      focus: () => {},
      blur: () => {},
      click: () => fire("click", el),
      remove: () => {},
      getBoundingClientRect: () => ({ left: 0, top: 0, right: 640, bottom: 400, width: 640, height: 400, x: 0, y: 0 }),
      querySelector: (sel: string) => makeEl(sel && sel.includes("canvas") ? "canvas" : "div"),
      querySelectorAll: () => [],
      innerHTML: "",
      textContent: "",
      value: "",
      width: 640,
      height: 400,
    };
    // Every element answers getContext. A game commonly reaches its canvas
    // through getElementById or querySelector, and the stub has no idea which
    // element that is — so being lenient here keeps the report about the
    // game's mistakes rather than the harness's ignorance.
    el.getContext = () => {
      const c = makeCanvasStub(state);
      c.canvas = el;
      return c;
    };
    Object.defineProperty(el, "width", {
      get: () => state.canvasSize?.[0] ?? 640,
      set: (v: number) => (state.canvasSize = [Number(v) || 640, state.canvasSize?.[1] ?? 400]),
      configurable: true,
    });
    Object.defineProperty(el, "height", {
      get: () => state.canvasSize?.[1] ?? 400,
      set: (v: number) => (state.canvasSize = [state.canvasSize?.[0] ?? 640, Number(v) || 400]),
      configurable: true,
    });
    return el;
  };

  const doc: any = {
    body: makeEl("body"),
    documentElement: makeEl("html"),
    head: makeEl("head"),
    createElement: (t: string) => makeEl(t),
    createTextNode: () => ({}),
    getElementById: () => makeEl("div"),
    querySelector: (s: string) => makeEl(s.includes("canvas") ? "canvas" : "div"),
    querySelectorAll: () => [],
    addEventListener: (t: string, fn: Handler) => {
      state.listeners.push(`document:${t}`);
      if (typeof fn === "function") handlers.push({ on: t, fn, el: null });
    },
    removeEventListener: (t: string, fn: Handler) => {
      const i = handlers.findIndex((h) => h.on === t && h.fn === fn && h.el === null);
      if (i >= 0) handlers.splice(i, 1);
    },
    readyState: "complete",
  };

  const win: any = {
    document: doc,
    innerWidth: 800,
    innerHeight: 600,
    devicePixelRatio: 1,
    addEventListener: (t: string, fn: Handler) => {
      state.listeners.push(`window:${t}`);
      if (typeof fn === "function") handlers.push({ on: t, fn, el: null });
    },
    removeEventListener: (t: string, fn: Handler) => {
      const i = handlers.findIndex((h) => h.on === t && h.fn === fn && h.el === null);
      if (i >= 0) handlers.splice(i, 1);
    },
    // The loop runs a bounded number of frames, then stops. Long enough to
    // surface an exception inside the loop; short enough to always return.
    requestAnimationFrame: (fn: (t: number) => void) => {
      state.loopCalls++;
      if (state.loopCalls <= 30) queueTick(() => fn(state.loopCalls * 16.7));
      return state.loopCalls;
    },
    cancelAnimationFrame: () => {},
    // Timers count as "something animates" too, as the issue text promises.
    setTimeout: (fn: () => void) => (state.loopCalls++, queueTick(fn), 1),
    clearTimeout: () => {},
    setInterval: (fn: () => void) => (state.loopCalls++, queueTick(fn), 1),
    clearInterval: () => {},
    performance: { now: () => state.loopCalls * 16.7 },
    Math,
    Date,
    JSON,
    console: { log: () => {}, warn: () => {}, error: () => {}, info: () => {} },
    // Pictures: the art script sets src on an Image and waits for onload. In
    // the sandbox a picture "loads" on the next tick, so the game's onload
    // paths run too.
    Image: class {
      width = 256;
      height = 256;
      complete = false;
      naturalWidth = 256;
      naturalHeight = 256;
      onload: null | (() => void) = null;
      onerror: null | (() => void) = null;
      private _src = "";
      addEventListener(t: string, fn: () => void) {
        if (t === "load") this.onload = fn;
      }
      set src(v: string) {
        this._src = v;
        this.complete = true;
        queueTick(() => this.onload?.());
      }
      get src() {
        return this._src;
      }
    },
  };
  win.window = win;
  win.self = win;
  win.globalThis = win;

  const queue: (() => void)[] = [];
  function queueTick(fn: () => void) {
    if (queue.length < 200) queue.push(fn);
  }
  /** Fires one event type on every handler registered for it (optionally only on one element). Handler errors are returned, not thrown. */
  function fire(type: string, only?: any): unknown[] {
    const errors: unknown[] = [];
    const ev: any = {
      type,
      key: type.startsWith("key") ? "ArrowRight" : undefined,
      code: type.startsWith("key") ? "ArrowRight" : undefined,
      keyCode: type.startsWith("key") ? 39 : undefined,
      which: type.startsWith("key") ? 39 : undefined,
      clientX: 320,
      clientY: 200,
      offsetX: 320,
      offsetY: 200,
      pageX: 320,
      pageY: 200,
      button: 0,
      buttons: 1,
      touches: [{ clientX: 320, clientY: 200, pageX: 320, pageY: 200, identifier: 1 }],
      changedTouches: [{ clientX: 320, clientY: 200, pageX: 320, pageY: 200, identifier: 1 }],
      preventDefault: () => {},
      stopPropagation: () => {},
      target: only ?? doc.body,
      currentTarget: only ?? doc.body,
    };
    for (const h of [...handlers]) {
      if (h.on !== type) continue;
      if (only && h.el !== only) continue;
      try {
        h.fn(ev);
      } catch (err) {
        errors.push(err);
      }
    }
    return errors;
  }
  // The harness also presses the keys a game listens for by name.
  function fireKey(key: string): unknown[] {
    const errors: unknown[] = [];
    for (const t of ["keydown", "keyup"]) {
      const ev: any = { type: t, key, code: key === " " ? "Space" : key, keyCode: key === " " ? 32 : key === "Enter" ? 13 : 39, which: key === " " ? 32 : key === "Enter" ? 13 : 39, preventDefault: () => {}, stopPropagation: () => {}, repeat: false };
      for (const h of [...handlers]) {
        if (h.on !== t) continue;
        try {
          h.fn(ev);
        } catch (err) {
          errors.push(err);
        }
      }
    }
    return errors;
  }
  return { win, doc, queue, fire, fireKey, handlers };
}

/** Errors thrown inside the game, not by the harness. */
function describeError(err: unknown): string {
  const e = err as any;
  const msg = String(e?.message ?? e);
  const line = typeof e?.stack === "string" ? e.stack.split("\n")[1]?.trim() : "";
  return line && !line.includes("verify.ts") ? `${msg} (${line})` : msg;
}

export function verifyGameHtml(html: string): VerifyReport {
  const issues: VerifyIssue[] = [];
  const state = { drawCalls: 0, listeners: [] as string[], loopCalls: 0, canvasSize: null as [number, number] | null };
  const scripts = extractScripts(html);
  const scriptChars = scripts.reduce((n, s) => n + s.length, 0);

  if (!/<canvas/i.test(html) && !/document\.createElement\(['"]canvas/i.test(html)) {
    issues.push({ kind: "missing", detail: "There is no <canvas> element. The game needs one to draw on." });
  }
  if (scripts.length === 0) {
    issues.push({ kind: "missing", detail: "There is no <script>. The game has no code." });
    return { ok: false, issues, observed: { drawCalls: 0, hasLoop: false, listeners: [], canvasSize: null, scriptChars: 0 } };
  }

  const { win, doc, queue, fire, fireKey, handlers } = makeDom(state);
  const sandbox: any = win;
  sandbox.document = doc;
  // Inline handlers (<button onclick="startGame()">) are how many games start.
  // Register each as a handler that runs its code in the game's own scope.
  const inlineRe = /\son(click|pointerdown|mousedown|touchstart|keydown)\s*=\s*(["'])([\s\S]*?)\2/gi;
  let im: RegExpExecArray | null;
  while ((im = inlineRe.exec(html))) {
    const code = im[3].replace(/&quot;/g, '"').replace(/&amp;/g, "&");
    const type = im[1].toLowerCase();
    handlers.push({
      on: type,
      el: null,
      fn: (event: unknown) => {
        sandbox.event = event;
        new vm.Script(code, { filename: `inline-${type}.js` }).runInContext(sandbox, { timeout: 1000 });
      },
    });
    state.listeners.push(`inline:${type}`);
  }

  for (const src of scripts) {
    // 1. Does it parse at all?
    try {
      new vm.Script(src, { filename: "game.js" });
    } catch (err) {
      issues.push({ kind: "syntax", detail: `The JavaScript does not parse: ${describeError(err)}` });
      return { ok: false, issues, observed: { drawCalls: 0, hasLoop: false, listeners: [], canvasSize: null, scriptChars } };
    }
    // 2. Does it survive being set up?
    try {
      vm.createContext(sandbox);
      new vm.Script(src, { filename: "game.js" }).runInContext(sandbox, { timeout: 2000 });
    } catch (err) {
      issues.push({ kind: "runtime", detail: `The game threw while starting: ${describeError(err)}` });
    }
  }

  // 3. Does it survive a few frames?
  let ticks = 0;
  const drain = (): boolean => {
    while (queue.length && ticks < 400) {
      const fn = queue.shift()!;
      ticks++;
      try {
        fn();
      } catch (err) {
        issues.push({ kind: "runtime", detail: `The game threw while running: ${describeError(err)}` });
        return false;
      }
    }
    return true;
  };
  let alive = drain();

  // 3b. A game that waits on a title screen is not a broken game. Do what a
  // child does: press Play (every click handler, inline ones included) and tap
  // the canvas, give it frames, then press the arrow keys, Space and Enter and
  // give it frames again — only then judge whether anything animates.
  if (alive && (state.loopCalls === 0 || state.drawCalls === 0)) {
    const errors: unknown[] = [];
    for (const t of ["click", "pointerdown", "mousedown", "touchstart"]) errors.push(...fire(t));
    for (const t of ["pointerup", "mouseup", "touchend"]) fire(t);
    if (errors.length) issues.push({ kind: "runtime", detail: `The game threw when the player pressed Play: ${describeError(errors[0])}` });
    alive = errors.length === 0 && drain();
    if (alive) {
      const keyErrors: unknown[] = [];
      for (const k of ["ArrowRight", " ", "Enter"]) keyErrors.push(...fireKey(k));
      if (keyErrors.length) issues.push({ kind: "runtime", detail: `The game threw when the player pressed a key: ${describeError(keyErrors[0])}` });
      alive = keyErrors.length === 0 && drain();
    }
  }
  // 3c. And a game that is running should survive the player doing things mid-game.
  if (alive && state.loopCalls > 0) {
    const errors = [...fireKey("ArrowLeft"), ...fire("pointerdown"), ...fire("pointermove"), ...fire("pointerup")];
    if (errors.length) issues.push({ kind: "runtime", detail: `The game threw when the player moved: ${describeError(errors[0])}` });
    else drain();
  }

  // 4. Did it behave like a game?
  const hasLoop = state.loopCalls > 0;
  if (!hasLoop) issues.push({ kind: "missing", detail: "Nothing animates: requestAnimationFrame, setInterval and setTimeout were never called." });
  if (state.drawCalls === 0) issues.push({ kind: "missing", detail: "Nothing was ever drawn to the canvas." });
  const hasInput = state.listeners.some((l) => /key|pointer|mouse|touch|click/.test(l));
  if (!hasInput) issues.push({ kind: "missing", detail: "No keyboard, pointer, mouse or touch listener was registered, so the player cannot control anything." });

  return {
    ok: issues.length === 0,
    issues,
    observed: { drawCalls: state.drawCalls, hasLoop, listeners: [...new Set(state.listeners)], canvasSize: state.canvasSize, scriptChars },
  };
}

/** One compact line per issue, for feeding back to the model. */
export function issuesForModel(report: VerifyReport): string {
  return report.issues.map((i, n) => `${n + 1}. [${i.kind}] ${i.detail}`).join("\n");
}


/* ------------------------------------------------------------------ *
 * micro:bit starter code
 *
 * Robotics Lab hands a child JavaScript they will paste into MakeCode and
 * flash onto real hardware. Nothing checked it. A child who pastes code with
 * a syntax error gets an error wall in MakeCode and no idea why, in a
 * 25-minute Make block — the worst possible moment to lose them.
 *
 * This parses the program and checks it against the micro:bit API surface the
 * prompt allows. It cannot run it: there is no micro:bit here, and the
 * behaviour depends on real sensors. Syntax and vocabulary are what it knows.
 * ------------------------------------------------------------------ */

/** Namespaces the Robotics Lab prompt permits. `radio` is deliberately absent. */
const MICROBIT_NAMESPACES = ["basic", "input", "music", "pins", "led", "control", "Math", "console", "serial", "images", "game"];

/**
 * MakeCode's enums. These read like undefined identifiers to a plain parser
 * but are exactly what correct micro:bit code uses — `Button.A`,
 * `AnalogPin.P0` — so leaving them out flags good programs as broken.
 */
const MICROBIT_ENUMS = [
  "Button", "AnalogPin", "DigitalPin", "TouchPin", "Pin", "Gesture", "Direction", "Dimension",
  "Note", "BeatFraction", "Rotation", "DisplayMode", "PulseValue", "NumberFormat", "LedSpriteProperty",
  "EventBusSource", "EventBusValue", "MesDpadButtonInfo", "Colors", "SoundExpression", "Sound",
  "IconNames", "PingUnit", "ArrowNames", "Delimiters", "SerialPin", "BaudRate", "AcceleratorRange",
];

/**
 * Namespaces that exist only once a child installs a MakeCode *extension*.
 * `sonar` is the common one: the Robotics Lab lists an ultrasonic sensor as an
 * allowed part, so the model reaches for it — but a child pasting that into a
 * fresh MakeCode project hits an error wall with no idea why. Allowed, as long
 * as the code says out loud that the extension has to be added first.
 */
const MICROBIT_EXTENSIONS: Record<string, string> = {
  sonar: "sonar (for the ultrasonic distance sensor)",
  neopixel: "neopixel (for addressable LED strips)",
  servos: "servos",
  motors: "motors",
  Kitronik: "the Kitronik board extension",
};

export function verifyMicrobitCode(code: string): VerifyReport {
  const issues: VerifyIssue[] = [];
  const trimmed = (code ?? "").trim();
  const observed = { drawCalls: 0, hasLoop: false, listeners: [] as string[], canvasSize: null, scriptChars: trimmed.length };

  if (!trimmed) {
    issues.push({ kind: "missing", detail: "There is no code at all." });
    return { ok: false, issues, observed };
  }

  // 1. Does it parse? MakeCode JavaScript is ordinary JavaScript.
  try {
    new vm.Script(trimmed, { filename: "microbit.js" });
  } catch (err) {
    issues.push({ kind: "syntax", detail: `The code does not parse, so MakeCode will refuse it: ${describeError(err)}` });
    return { ok: false, issues, observed };
  }

  // 2. Is every namespace it calls one a micro:bit actually has?
  const used = new Set<string>();
  for (const m of trimmed.matchAll(/\b([A-Za-z_$][\w$]*)\s*\./g)) used.add(m[1]);
  const declared = new Set<string>();
  for (const m of trimmed.matchAll(/\b(?:let|const|var|function)\s+([A-Za-z_$][\w$]*)/g)) declared.add(m[1]);
  for (const m of trimmed.matchAll(/\bfunction\s*\(([^)]*)\)/g)) for (const a of m[1].split(",")) if (a.trim()) declared.add(a.trim());
  for (const name of used) {
    if (declared.has(name) || MICROBIT_NAMESPACES.includes(name) || MICROBIT_ENUMS.includes(name)) continue;
    if (MICROBIT_EXTENSIONS[name]) {
      // Fine to use, as long as the child is told to add it.
      const mentioned = new RegExp(`(extension|add|import)[^\n]*${name}|${name}[^\n]*extension`, "i").test(trimmed);
      if (!mentioned) {
        issues.push({
          kind: "quality",
          detail: `Uses the "${name}" namespace, which needs the MakeCode extension ${MICROBIT_EXTENSIONS[name]}. Add a first-line comment telling the child to add that extension in MakeCode before pasting the code, or rewrite it using only core APIs (pins, basic, input, music).`,
        });
      }
      continue;
    }
    if (name === "radio") {
      issues.push({ kind: "missing", detail: "Uses radio, which is not allowed in this program. Do the same job without radio." });
    } else {
      issues.push({ kind: "missing", detail: `Uses "${name}", which is not a micro:bit API and is never defined in this code.` });
    }
  }

  // 3. Does it do anything? A micro:bit program that registers no handler and
  //    has no forever loop flashes fine and then simply sits there.
  const hasEntry = /basic\s*\.\s*forever|input\s*\.\s*on|control\s*\.\s*in|basic\s*\.\s*show|led\s*\.\s*plot|pins\s*\./.test(trimmed);
  if (!hasEntry) {
    issues.push({ kind: "missing", detail: "Nothing ever runs: there is no basic.forever, no input.on... handler, and nothing shown or driven." });
  } else {
    observed.hasLoop = /basic\s*\.\s*forever/.test(trimmed);
  }

  const lines = trimmed.split("\n").filter((l) => l.trim()).length;
  if (lines > 40) issues.push({ kind: "quality", detail: `The program is ${lines} lines. Children retype this: get it under 25.` });

  return { ok: issues.length === 0, issues, observed };
}
