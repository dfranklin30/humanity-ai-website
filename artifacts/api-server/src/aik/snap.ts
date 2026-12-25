/**
 * Kids AI Studio — Code Blocks: the "snap script" format.
 *
 * The Code Blocks room is a Scratch-style editor (Google's open-source Blockly
 * engine, the same one Scratch's blocks grew out of) with one sprite on a
 * stage. The model never writes Blockly's own serialisation: it is verbose and
 * easy to get subtly wrong. Instead it writes this compact script, which the
 * Studio turns into real blocks in the editor. The child then edits, runs and
 * breaks it, which is the whole point.
 *
 * Everything here is a whitelist. Unknown blocks, conditions and values are
 * dropped rather than failing the whole program, so a mostly-right script
 * still becomes something a child can run and fix.
 *
 * The same file is mirrored, type for type, in the frontend's
 * src/aiforkids/studio/blocks/snap.ts. Change both.
 */

export const SNAP_SPRITES = ["🐱", "🐶", "🐸", "🦊", "🐧", "🐢", "🦄", "🐝", "🚀", "🛸", "🤖", "👾", "🍕", "🌮", "⚽", "🏀", "🎈", "⭐", "🦕", "🐙"] as const;
export const SNAP_BACKDROPS = ["plain", "grass", "space", "ocean", "night", "city", "candy"] as const;
export type SnapBackdrop = (typeof SNAP_BACKDROPS)[number];

export const SNAP_EVENTS = ["start", "click", "key:space", "key:up", "key:down", "key:left", "key:right", "key:a", "key:s", "key:d", "key:w"] as const;
export type SnapEvent = (typeof SNAP_EVENTS)[number];

/** Statement blocks: name → the number/string/child fields each takes. */
export const SNAP_BLOCKS = {
  // Motion (blue in the editor)
  move: ["n"],
  turn_right: ["n"],
  turn_left: ["n"],
  goto: ["x", "y"],
  glide: ["secs", "x", "y"],
  point: ["dir"],
  bounce: [],
  change_x: ["n"],
  change_y: ["n"],
  set_x: ["n"],
  set_y: ["n"],
  // Looks (purple)
  say: ["text", "secs"],
  think: ["text", "secs"],
  costume: ["emoji"],
  size_change: ["n"],
  size_set: ["n"],
  show: [],
  hide: [],
  // Sound (magenta)
  note: ["note", "beats"],
  sound: ["name"],
  // Pen (green)
  pen_down: [],
  pen_up: [],
  pen_color: ["color"],
  pen_clear: [],
  stamp: [],
  // Control (orange)
  wait: ["secs"],
  repeat: ["n", "do"],
  forever: ["do"],
  if: ["cond", "do"],
  if_else: ["cond", "do", "else"],
  wait_until: ["cond"],
  repeat_until: ["cond", "do"],
  stop: [],
  // Variables (dark orange)
  set_var: ["name", "value"],
  change_var: ["name", "by"],
} as const;
export type SnapBlockName = keyof typeof SNAP_BLOCKS;

export const SNAP_SOUNDS = ["pop", "boing", "ding", "whoosh", "drum", "laser", "tada"] as const;
export const SNAP_COLORS = ["red", "orange", "yellow", "green", "blue", "purple", "pink", "black", "white"] as const;
export const SNAP_KEYS = ["space", "up", "down", "left", "right", "a", "s", "d", "w"] as const;
export const SNAP_READERS = ["x", "y", "direction", "size", "mouse_x", "mouse_y", "timer", "costume_number"] as const;
export const SNAP_MATH_OPS = ["+", "-", "*", "/", "mod"] as const;
export const SNAP_COMPARES = ["<", ">", "="] as const;

/** A number, something the sprite knows, a random pick, a variable or arithmetic. */
export type SnapValue =
  | number
  | string
  | { v: "reader"; what: (typeof SNAP_READERS)[number] }
  | { v: "random"; lo: SnapValue; hi: SnapValue }
  | { v: "var"; name: string }
  | { v: "math"; op: (typeof SNAP_MATH_OPS)[number]; a: SnapValue; b: SnapValue }
  | { v: "join"; a: SnapValue; b: SnapValue };

export type SnapCond =
  | { c: "touching_edge" }
  | { c: "touching_mouse" }
  | { c: "key"; key: (typeof SNAP_KEYS)[number] }
  | { c: "mouse_down" }
  | { c: "compare"; op: (typeof SNAP_COMPARES)[number]; a: SnapValue; b: SnapValue }
  | { c: "and"; a: SnapCond; b: SnapCond }
  | { c: "or"; a: SnapCond; b: SnapCond }
  | { c: "not"; a: SnapCond };

export type SnapBlock = { b: SnapBlockName; [field: string]: unknown };

export type SnapScript = { when: SnapEvent; do: SnapBlock[] };

/**
 * A level is one small change the child makes to the program, checked by the
 * editor against the blocks on screen (no model call): a number changed, a
 * block added, an idea used. Three levels turn a starter program into a lesson.
 */
export type SnapCheck =
  | { kind: "value"; block: SnapBlockName; field: string; op: ">=" | "<=" | "="; n: number }
  | { kind: "has"; block: SnapBlockName; min?: number }
  | { kind: "inside"; block: SnapBlockName; outer: SnapBlockName }
  | { kind: "event"; event: SnapEvent }
  | { kind: "var"; name?: string };
export type SnapLevel = { goal: string; hint: string; check: SnapCheck };

export type SnapProgram = {
  title: string;
  sprite: string;
  backdrop: SnapBackdrop;
  scripts: SnapScript[];
  /** One thing the child is invited to change or add next, in kid words. */
  challenge: string;
  /** One line about what the program does, read aloud and shown above the stage. */
  about: string;
  /** Up to three levels, each one small change the editor can check. */
  levels: SnapLevel[];
};

const MAX_BLOCKS = 120;
const MAX_DEPTH = 6;
const MAX_TEXT = 60;
const MAX_VAR = 20;

function num(v: unknown, fallback: number, lo = -10000, hi = 10000): number {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
  if (!Number.isFinite(n)) return fallback;
  return Math.max(lo, Math.min(hi, Math.round(n * 100) / 100));
}

function text(v: unknown, max = MAX_TEXT): string {
  return String(v ?? "")
    .replace(/[\u0000-\u001f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

function oneOf<T extends readonly string[]>(v: unknown, list: T, fallback: T[number]): T[number] {
  const s = String(v ?? "").trim().toLowerCase();
  return (list as readonly string[]).includes(s) ? (s as T[number]) : fallback;
}

function varName(v: unknown): string {
  const s = text(v, MAX_VAR).replace(/[^a-zA-Z0-9 _]/g, "").trim();
  return s || "score";
}

function cleanValue(v: unknown, depth = 0): SnapValue {
  if (typeof v === "number") return num(v, 0);
  if (typeof v === "string") {
    const n = Number(v);
    // A piece of a join keeps its edge space ("Score: " + score), so no trim here.
    return v.trim() !== "" && Number.isFinite(n) ? num(n, 0) : String(v).replace(/[\u0000-\u001f]/g, " ").replace(/\s+/g, " ").slice(0, MAX_TEXT);
  }
  if (!v || typeof v !== "object" || depth > MAX_DEPTH) return 0;
  const o = v as Record<string, unknown>;
  switch (o.v) {
    case "reader":
      return { v: "reader", what: oneOf(o.what, SNAP_READERS, "x") };
    case "random":
      return { v: "random", lo: cleanValue(o.lo, depth + 1), hi: cleanValue(o.hi, depth + 1) };
    case "var":
      return { v: "var", name: varName(o.name) };
    case "math":
      return { v: "math", op: oneOf(o.op, SNAP_MATH_OPS, "+"), a: cleanValue(o.a, depth + 1), b: cleanValue(o.b, depth + 1) };
    case "join":
      return { v: "join", a: cleanValue(o.a, depth + 1), b: cleanValue(o.b, depth + 1) };
    default:
      return 0;
  }
}

/** Words to say: a string, or a value (a variable, a join, a number the sprite knows) that is read out when the block runs. */
function cleanText(v: unknown, depth: number): SnapValue {
  if (typeof v === "object" && v !== null) {
    const cleaned = cleanValue(v, depth);
    // A value that cleaned down to a bare 0 was not a real expression: say something instead of "0" or "[object Object]".
    return typeof cleaned === "object" ? cleaned : "Hello!";
  }
  if (typeof v === "number") return num(v, 0);
  return text(v) || "Hello!";
}

function cleanCond(v: unknown, depth = 0): SnapCond {
  if (!v || typeof v !== "object" || depth > MAX_DEPTH) return { c: "touching_edge" };
  const o = v as Record<string, unknown>;
  switch (o.c) {
    case "touching_edge":
    case "touching_mouse":
    case "mouse_down":
      return { c: o.c };
    case "key":
      return { c: "key", key: oneOf(o.key, SNAP_KEYS, "space") };
    case "compare":
      return { c: "compare", op: oneOf(o.op, SNAP_COMPARES, "<"), a: cleanValue(o.a, depth + 1), b: cleanValue(o.b, depth + 1) };
    case "and":
    case "or":
      return { c: o.c, a: cleanCond(o.a, depth + 1), b: cleanCond(o.b, depth + 1) };
    case "not":
      return { c: "not", a: cleanCond(o.a, depth + 1) };
    default:
      return { c: "touching_edge" };
  }
}

/** Whitelists one block (and, for C-blocks, the stacks inside it). Returns null for an unknown block. */
function cleanBlock(raw: unknown, depth: number, budget: { left: number }): SnapBlock | null {
  if (!raw || typeof raw !== "object" || depth > MAX_DEPTH || budget.left <= 0) return null;
  const o = raw as Record<string, unknown>;
  const name = String(o.b ?? "") as SnapBlockName;
  const fields = (SNAP_BLOCKS as Record<string, readonly string[]>)[name];
  if (!fields) return null;
  budget.left--;
  const out: SnapBlock = { b: name };
  for (const f of fields) {
    switch (f) {
      case "n":
      case "x":
      case "y":
      case "dir":
      case "secs":
      case "beats":
      case "note":
      case "value":
      case "by": {
        const fallback = f === "secs" ? 1 : f === "beats" ? 0.5 : f === "note" ? 60 : f === "dir" ? 90 : f === "n" && name === "repeat" ? 10 : f === "n" && name === "size_set" ? 100 : f === "n" ? 10 : 0;
        // Numbers may be whole expressions (a reader, a random pick, a variable).
        out[f] = typeof o[f] === "object" && o[f] !== null ? cleanValue(o[f], depth + 1) : num(o[f], fallback);
        break;
      }
      case "text":
        // Say/think text may be a whole value (a variable, a join), as in Scratch's "say (join ...)".
        out[f] = cleanText(o[f], depth + 1);
        break;
      case "emoji":
        out[f] = SNAP_SPRITES.includes(String(o[f] ?? "") as (typeof SNAP_SPRITES)[number]) ? String(o[f]) : text(o[f], 4) || "🐱";
        break;
      case "name":
        out[f] = name === "sound" ? oneOf(o[f], SNAP_SOUNDS, "pop") : varName(o[f]);
        break;
      case "color":
        out[f] = oneOf(o[f], SNAP_COLORS, "blue");
        break;
      case "cond":
        out[f] = cleanCond(o[f], depth + 1);
        break;
      case "do":
      case "else":
        out[f] = cleanStack(o[f], depth + 1, budget);
        break;
    }
  }
  return out;
}

function cleanStack(raw: unknown, depth: number, budget: { left: number }): SnapBlock[] {
  if (!Array.isArray(raw)) return [];
  const out: SnapBlock[] = [];
  for (const item of raw) {
    const b = cleanBlock(item, depth, budget);
    if (b) out.push(b);
  }
  return out;
}

/**
 * Turns whatever the model (or a child's saved file) sent into a program the
 * editor will load: unknown blocks vanish, numbers are clamped, text is short.
 * Returns null only when there is nothing runnable at all.
 */
export function cleanSnapProgram(raw: unknown, fallbackTitle = "My program"): SnapProgram | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const budget = { left: MAX_BLOCKS };
  const scripts: SnapScript[] = [];
  const seen = new Set<string>();
  for (const s of Array.isArray(o.scripts) ? o.scripts : []) {
    if (!s || typeof s !== "object") continue;
    const so = s as Record<string, unknown>;
    const when = oneOf(so.when, SNAP_EVENTS, "start");
    const stack = cleanStack(so.do, 0, budget);
    if (!stack.length) continue;
    // One script per event keeps the first program readable; a child can add more themselves.
    if (seen.has(when) && when !== "start") continue;
    seen.add(when);
    scripts.push({ when, do: stack });
    if (scripts.length >= 6) break;
  }
  if (!scripts.length) return null;
  const levels: SnapLevel[] = [];
  for (const l of Array.isArray(o.levels) ? o.levels : []) {
    const lv = cleanLevel(l);
    if (lv) levels.push(lv);
    if (levels.length >= 3) break;
  }
  const sprite = String(o.sprite ?? "");
  return {
    title: text(o.title, 40) || fallbackTitle,
    sprite: SNAP_SPRITES.includes(sprite as (typeof SNAP_SPRITES)[number]) ? sprite : [...sprite].slice(0, 2).join("") || "🐱",
    backdrop: oneOf(o.backdrop, SNAP_BACKDROPS, "plain"),
    scripts,
    challenge: text(o.challenge, 160),
    about: text(o.about, 160),
    levels,
  };
}

const CHECK_FIELDS = new Set(["n", "x", "y", "secs", "dir", "note", "beats", "value", "by"]);

function cleanLevel(raw: unknown): SnapLevel | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const c = (o.check && typeof o.check === "object" ? o.check : {}) as Record<string, unknown>;
  const block = String(c.block ?? "") as SnapBlockName;
  const known = block in SNAP_BLOCKS;
  let check: SnapCheck | null = null;
  switch (c.kind) {
    case "value":
      if (known && CHECK_FIELDS.has(String(c.field)) && Number.isFinite(Number(c.n))) check = { kind: "value", block, field: String(c.field), op: c.op === "<=" ? "<=" : c.op === "=" ? "=" : ">=", n: num(c.n, 0) };
      break;
    case "has":
      if (known) check = { kind: "has", block, min: Math.max(1, Math.min(20, Math.round(num(c.min, 1)))) };
      break;
    case "inside": {
      const outer = String(c.outer ?? "") as SnapBlockName;
      if (known && ["repeat", "forever", "if", "if_else", "repeat_until"].includes(outer)) check = { kind: "inside", block, outer };
      break;
    }
    case "event":
      check = { kind: "event", event: oneOf(c.event, SNAP_EVENTS, "key:space") };
      break;
    case "var":
      check = { kind: "var", ...(c.name ? { name: varName(c.name) } : {}) };
      break;
  }
  if (!check) return null;
  const goal = text(o.goal, 120);
  if (!goal) return null;
  return { goal, hint: text(o.hint, 160), check };
}

/** Every piece of human-readable text in a program, for safety screening and search. */
export function snapProgramText(p: SnapProgram): string {
  const out: string[] = [p.title, p.about, p.challenge, ...p.levels.flatMap((l) => [l.goal, l.hint])];
  const walk = (stack: SnapBlock[]) => {
    for (const b of stack) {
      if (typeof b.text === "string") out.push(b.text);
      else if (b.text && typeof b.text === "object") out.push(...valueStrings(b.text as SnapValue));
      if (Array.isArray(b.do)) walk(b.do as SnapBlock[]);
      if (Array.isArray(b.else)) walk(b.else as SnapBlock[]);
    }
  };
  for (const s of p.scripts) walk(s.do);
  return out.filter(Boolean).join("\n");
}

/** Every literal string inside a value (join pieces), for safety screening. */
function valueStrings(v: SnapValue): string[] {
  if (typeof v === "string") return [v];
  if (typeof v !== "object" || v === null) return [];
  if (v.v === "join" || v.v === "math" || v.v === "random") return [...valueStrings((v as { a?: SnapValue }).a ?? (v as { lo: SnapValue }).lo), ...valueStrings((v as { b?: SnapValue }).b ?? (v as { hi: SnapValue }).hi)];
  return [];
}

function valueText(v: SnapValue): string {
  if (typeof v === "number" || typeof v === "string") return String(v);
  if (!v || typeof v !== "object") return "0";
  switch (v.v) {
    case "reader":
      return v.what.replace("_", " ");
    case "random":
      return `pick random ${valueText(v.lo)} to ${valueText(v.hi)}`;
    case "var":
      return v.name;
    case "math":
      return `(${valueText(v.a)} ${v.op} ${valueText(v.b)})`;
    case "join":
      return `join ${valueText(v.a)} ${valueText(v.b)}`;
    default:
      return "0";
  }
}

function condText(c: SnapCond): string {
  switch (c.c) {
    case "touching_edge":
      return "touching edge?";
    case "touching_mouse":
      return "touching mouse-pointer?";
    case "mouse_down":
      return "mouse down?";
    case "key":
      return `key ${c.key} pressed?`;
    case "compare":
      return `${valueText(c.a)} ${c.op} ${valueText(c.b)}`;
    case "and":
      return `${condText(c.a)} and ${condText(c.b)}`;
    case "or":
      return `${condText(c.a)} or ${condText(c.b)}`;
    case "not":
      return `not ${condText(c.a)}`;
  }
}

const EVENT_TEXT: Record<SnapEvent, string> = {
  start: "when green flag clicked",
  click: "when this sprite clicked",
  "key:space": "when space key pressed",
  "key:up": "when up arrow key pressed",
  "key:down": "when down arrow key pressed",
  "key:left": "when left arrow key pressed",
  "key:right": "when right arrow key pressed",
  "key:a": "when a key pressed",
  "key:s": "when s key pressed",
  "key:d": "when d key pressed",
  "key:w": "when w key pressed",
};

/** One block per line, the way it reads in the editor; nested stacks indent two spaces. Used by the helper and exports. */
export function snapProgramLines(p: SnapProgram): string[] {
  const lines: string[] = [];
  const v = (x: unknown) => valueText(x as SnapValue);
  const walk = (stack: SnapBlock[], indent: string) => {
    for (const b of stack) {
      const line = ((): string => {
        switch (b.b) {
          case "move":
            return `move ${v(b.n)} steps`;
          case "turn_right":
            return `turn right ${v(b.n)} degrees`;
          case "turn_left":
            return `turn left ${v(b.n)} degrees`;
          case "goto":
            return `go to x: ${v(b.x)} y: ${v(b.y)}`;
          case "glide":
            return `glide ${v(b.secs)} secs to x: ${v(b.x)} y: ${v(b.y)}`;
          case "point":
            return `point in direction ${v(b.dir)}`;
          case "bounce":
            return "if on edge, bounce";
          case "change_x":
            return `change x by ${v(b.n)}`;
          case "change_y":
            return `change y by ${v(b.n)}`;
          case "set_x":
            return `set x to ${v(b.n)}`;
          case "set_y":
            return `set y to ${v(b.n)}`;
          case "say":
            return Number(b.secs) > 0 ? `say ${v(b.text)} for ${v(b.secs)} seconds` : `say ${v(b.text)}`;
          case "think":
            return Number(b.secs) > 0 ? `think ${v(b.text)} for ${v(b.secs)} seconds` : `think ${v(b.text)}`;
          case "costume":
            return `switch costume to ${b.emoji}`;
          case "size_change":
            return `change size by ${v(b.n)}`;
          case "size_set":
            return `set size to ${v(b.n)} %`;
          case "show":
            return "show";
          case "hide":
            return "hide";
          case "note":
            return `play note ${v(b.note)} for ${v(b.beats)} beats`;
          case "sound":
            return `play sound ${b.name}`;
          case "pen_down":
            return "pen down";
          case "pen_up":
            return "pen up";
          case "pen_color":
            return `set pen color to ${b.color}`;
          case "pen_clear":
            return "erase all";
          case "stamp":
            return "stamp";
          case "wait":
            return `wait ${v(b.secs)} seconds`;
          case "repeat":
            return `repeat ${v(b.n)}`;
          case "forever":
            return "forever";
          case "if":
            return `if <${condText(b.cond as SnapCond)}> then`;
          case "if_else":
            return `if <${condText(b.cond as SnapCond)}> then`;
          case "wait_until":
            return `wait until <${condText(b.cond as SnapCond)}>`;
          case "repeat_until":
            return `repeat until <${condText(b.cond as SnapCond)}>`;
          case "stop":
            return "stop all";
          case "set_var":
            return `set ${b.name} to ${v(b.value)}`;
          case "change_var":
            return `change ${b.name} by ${v(b.by)}`;
        }
      })();
      lines.push(indent + line);
      if (Array.isArray(b.do)) walk(b.do as SnapBlock[], indent + "  ");
      if (b.b === "if_else") {
        lines.push(indent + "else");
        walk((b.else as SnapBlock[]) ?? [], indent + "  ");
      }
    }
  };
  for (const s of p.scripts) {
    lines.push(EVENT_TEXT[s.when]);
    walk(s.do, "  ");
    lines.push("");
  }
  while (lines.length && lines[lines.length - 1] === "") lines.pop();
  return lines;
}

/** The format, explained to the model once, in the system prompt. */
export const SNAP_FORMAT_PROMPT = `OUTPUT FORMAT: reply with ONLY a JSON object, no markdown fences:
{"title": string, "sprite": one emoji from ${SNAP_SPRITES.join(" ")}, "backdrop": ${SNAP_BACKDROPS.map((b) => `"${b}"`).join(" | ")},
 "about": string, "challenge": string,
 "scripts": [{"when": ${SNAP_EVENTS.map((e) => `"${e}"`).join(" | ")}, "do": [Block, ...]}],
 "levels": [{"goal": string, "hint": string, "check": Check} x3]}

A Block is {"b": NAME, ...fields}. The blocks (NAME: fields):
MOTION  move: n (steps) · turn_right: n (degrees) · turn_left: n · goto: x, y · glide: secs, x, y · point: dir (90 = right, 0 = up, -90 = left, 180 = down) · bounce (if on edge, bounce) · change_x: n · change_y: n · set_x: n · set_y: n
LOOKS   say: text, secs (0 = keep it on screen) · think: text, secs · costume: emoji · size_change: n · size_set: n (percent, 100 = normal) · show · hide
SOUND   note: note (MIDI 48–84, 60 = middle C), beats · sound: name (${SNAP_SOUNDS.join(" | ")})
PEN     pen_down · pen_up · pen_color: color (${SNAP_COLORS.join(" | ")}) · pen_clear · stamp
CONTROL wait: secs · repeat: n, do · forever: do · if: cond, do · if_else: cond, do, else · wait_until: cond · repeat_until: cond, do · stop
VARIABLES set_var: name, value · change_var: name, by
The stage is 480 wide and 360 tall; x runs -240..240 and y runs -180..180; (0, 0) is the middle. The sprite starts at (0, 0) facing right (direction 90).
A number field may instead be a value object: {"v": "reader", "what": ${SNAP_READERS.map((r) => `"${r}"`).join(" | ")}} · {"v": "random", "lo": 1, "hi": 10} · {"v": "var", "name": "score"} · {"v": "math", "op": "+"|"-"|"*"|"/"|"mod", "a": value, "b": value}.
The "text" of say/think is a plain string, or a value object to read out: to show a score, write {"v": "join", "a": "Score: ", "b": {"v": "var", "name": "score"}} (never put a value object anywhere else in text).
LEVELS: exactly three, in order, each ONE small change the child makes in the editor that the editor can check by itself. "goal" is what to do in kid words (under 15 words), "hint" says where to find it (palette colour + block words). Checks:
 {"kind": "value", "block": NAME, "field": "n"|"x"|"y"|"secs"|"dir"|"note"|"beats"|"value"|"by", "op": ">="|"<="|"=", "n": number}  → a block of that type has that number (level 1 is always this: change a number already in the program, e.g. move 10 → at least 20)
 {"kind": "has", "block": NAME, "min": 1}  → the program contains that block (level 2: add one block that is not in the program yet, e.g. a sound or a say)
 {"kind": "inside", "block": NAME, "outer": "repeat"|"forever"|"if"|"if_else"|"repeat_until"}  → that block sits inside that C-block
 {"kind": "event", "event": EVENT}  → a script starts with that event (level 3 often: add a "click" or "key:space" script)
 {"kind": "var", "name": string}  → a variable with that name is set
A cond is one of: {"c": "touching_edge"} · {"c": "touching_mouse"} · {"c": "mouse_down"} · {"c": "key", "key": ${SNAP_KEYS.map((k) => `"${k}"`).join(" | ")}} · {"c": "compare", "op": "<"|">"|"=", "a": value, "b": value} · {"c": "and"|"or", "a": cond, "b": cond} · {"c": "not", "a": cond}.`;


/* ------------------------------------------------------------------ *
 * Does it run? Repairs that make a loadable program a working one.
 * ------------------------------------------------------------------ */

function countBlocks(scripts: SnapScript[], name: string): number {
  let n = 0;
  const walk = (stack: SnapBlock[]) => {
    for (const b of stack) {
      if (b.b === name) n++;
      if (Array.isArray(b.do)) walk(b.do as SnapBlock[]);
      if (Array.isArray(b.else)) walk(b.else as SnapBlock[]);
    }
  };
  scripts.forEach((s) => walk(s.do));
  return n;
}

function levelPasses(scripts: SnapScript[], check: SnapCheck): boolean {
  const all: { b: SnapBlock; outer: string | null }[] = [];
  const walk = (stack: SnapBlock[], outer: string | null) => {
    for (const b of stack) {
      all.push({ b, outer });
      if (Array.isArray(b.do)) walk(b.do as SnapBlock[], b.b);
      if (Array.isArray(b.else)) walk(b.else as SnapBlock[], b.b);
    }
  };
  scripts.forEach((s) => walk(s.do, null));
  switch (check.kind) {
    case "value":
      return all.some(({ b }) => {
        if (b.b !== check.block) return false;
        const v = b[check.field];
        if (typeof v === "object" && v !== null) return true;
        const n = Number(v);
        return Number.isFinite(n) && (check.op === ">=" ? n >= check.n : check.op === "<=" ? n <= check.n : n === check.n);
      });
    case "has":
      return all.filter(({ b }) => b.b === check.block).length >= (check.min ?? 1);
    case "inside":
      return all.some(({ b, outer }) => b.b === check.block && outer === check.outer);
    case "event":
      return scripts.some((s) => s.when === check.event && s.do.length > 0);
    case "var":
      return all.some(({ b }) => (b.b === "set_var" || b.b === "change_var") && (!check.name || String(b.name).toLowerCase() === check.name.toLowerCase()));
  }
}

/**
 * Makes sure a program a child is about to get actually does something when
 * they press the flag, and that its levels are real work:
 *  - no "start" script → one is added that sets the scene and says how to begin;
 *  - a forever/repeat loop with nothing that moves, draws, says or waits gets a
 *    wait, so it is visible instead of a silent spin;
 *  - a "value" level whose block is not in the program is dropped;
 *  - a level the starter program already passes is tightened ("has" → one more
 *    than there is) or dropped, so a star is never free.
 * Returns what was repaired, in kid words, for the note under the result.
 */
export function verifySnapProgram(p: SnapProgram): string[] {
  const fixes: string[] = [];
  if (!p.scripts.some((s) => s.when === "start")) {
    const events = p.scripts.map((s) => s.when);
    const hint = events.includes("click") ? "Click me!" : events.some((e) => /^key:(up|down|left|right)$/.test(e)) ? "Use the arrow keys!" : events.includes("key:space") ? "Press space!" : events.find((e) => e.startsWith("key:")) ? `Press ${events.find((e) => e.startsWith("key:"))!.slice(4)}!` : "Hello!";
    p.scripts.unshift({ when: "start", do: [{ b: "goto", x: 0, y: 0 }, { b: "show" }, { b: "say", text: hint, secs: 0 }] });
    fixes.push("added a green-flag script so Go does something");
  }
  const VISIBLE = new Set(["move", "turn_right", "turn_left", "goto", "glide", "change_x", "change_y", "set_x", "set_y", "say", "think", "costume", "size_change", "size_set", "show", "hide", "note", "sound", "stamp", "wait", "pen_clear", "if", "if_else", "wait_until", "repeat_until", "repeat", "forever", "stop"]);
  const walk = (stack: SnapBlock[]) => {
    for (const b of stack) {
      if ((b.b === "forever" || b.b === "repeat") && Array.isArray(b.do)) {
        const inner = b.do as SnapBlock[];
        if (!inner.some((x) => VISIBLE.has(x.b))) {
          inner.push({ b: "wait", secs: 0.1 });
          fixes.push("put a wait in a loop that had nothing to show");
        }
      }
      if (Array.isArray(b.do)) walk(b.do as SnapBlock[]);
      if (Array.isArray(b.else)) walk(b.else as SnapBlock[]);
    }
  };
  p.scripts.forEach((s) => walk(s.do));
  p.levels = p.levels.filter((l) => {
    if (l.check.kind === "value" && countBlocks(p.scripts, l.check.block) === 0) return false;
    if (levelPasses(p.scripts, l.check)) {
      if (l.check.kind === "has") {
        l.check.min = countBlocks(p.scripts, l.check.block) + 1;
        return true;
      }
      return false;
    }
    return true;
  });
  return fixes;
}
