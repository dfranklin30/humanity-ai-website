/**
 * Kids AI Studio — Code Blocks: the compact "snap script" a program is stored
 * as. Mirrors artifacts/api-server/src/aik/snap.ts type for type; the server
 * whitelists, this side only reads and writes. Change both.
 */

export const SNAP_SPRITES = ["🐱", "🐶", "🐸", "🦊", "🐧", "🐢", "🦄", "🐝", "🚀", "🛸", "🤖", "👾", "🍕", "🌮", "⚽", "🏀", "🎈", "⭐", "🦕", "🐙"] as const;
export const SNAP_BACKDROPS = ["plain", "grass", "space", "ocean", "night", "city", "candy"] as const;
export type SnapBackdrop = (typeof SNAP_BACKDROPS)[number];
export const SNAP_EVENTS = ["start", "click", "key:space", "key:up", "key:down", "key:left", "key:right", "key:a", "key:s", "key:d", "key:w"] as const;
export type SnapEvent = (typeof SNAP_EVENTS)[number];
export const SNAP_SOUNDS = ["pop", "boing", "ding", "whoosh", "drum", "laser", "tada"] as const;
export const SNAP_COLORS = ["red", "orange", "yellow", "green", "blue", "purple", "pink", "black", "white"] as const;
export const SNAP_KEYS = ["space", "up", "down", "left", "right", "a", "s", "d", "w"] as const;
export const SNAP_READERS = ["x", "y", "direction", "size", "mouse_x", "mouse_y", "timer", "costume_number"] as const;

export type SnapValue =
  | number
  | string
  | { v: "reader"; what: (typeof SNAP_READERS)[number] }
  | { v: "random"; lo: SnapValue; hi: SnapValue }
  | { v: "var"; name: string }
  | { v: "math"; op: "+" | "-" | "*" | "/" | "mod"; a: SnapValue; b: SnapValue }
  | { v: "join"; a: SnapValue; b: SnapValue };

export type SnapCond =
  | { c: "touching_edge" }
  | { c: "touching_mouse" }
  | { c: "key"; key: (typeof SNAP_KEYS)[number] }
  | { c: "mouse_down" }
  | { c: "compare"; op: "<" | ">" | "="; a: SnapValue; b: SnapValue }
  | { c: "and"; a: SnapCond; b: SnapCond }
  | { c: "or"; a: SnapCond; b: SnapCond }
  | { c: "not"; a: SnapCond };

export type SnapBlock = { b: string; [field: string]: unknown };
export type SnapScript = { when: SnapEvent; do: SnapBlock[] };
export type SnapCheck =
  | { kind: "value"; block: string; field: string; op: ">=" | "<=" | "="; n: number }
  | { kind: "has"; block: string; min?: number }
  | { kind: "inside"; block: string; outer: string }
  | { kind: "event"; event: SnapEvent }
  | { kind: "var"; name?: string };
export type SnapLevel = { goal: string; hint: string; check: SnapCheck };
export type SnapProgram = { title: string; sprite: string; backdrop: SnapBackdrop; scripts: SnapScript[]; challenge: string; about: string; levels: SnapLevel[] };

/** Does the program on screen pass a level's check? Numbers inside expressions (random, variables) count as "changed" for value checks. */
export function passesCheck(scripts: SnapScript[], check: SnapCheck): boolean {
  const all: { b: SnapBlock; outer: string | null }[] = [];
  const walk = (stack: SnapBlock[], outer: string | null) => {
    for (const b of stack) {
      all.push({ b, outer });
      if (Array.isArray(b.do)) walk(b.do as SnapBlock[], b.b);
      if (Array.isArray(b.else)) walk(b.else as SnapBlock[], b.b);
    }
  };
  for (const s of scripts) walk(s.do, null);
  switch (check.kind) {
    case "value":
      return all.some(({ b }) => {
        if (b.b !== check.block) return false;
        const v = b[check.field];
        if (typeof v === "object" && v !== null) return true;
        const n = Number(v);
        if (!Number.isFinite(n)) return false;
        return check.op === ">=" ? n >= check.n : check.op === "<=" ? n <= check.n : n === check.n;
      });
    case "has":
      return all.filter(({ b }) => b.b === check.block).length >= (check.min ?? 1);
    case "inside":
      return all.some(({ b, outer }) => b.b === check.block && outer === check.outer);
    case "event":
      return scripts.some((s) => s.when === check.event && s.do.length > 0);
    case "var":
      return all.some(({ b }) => (b.b === "set_var" || b.b === "change_var") && (!check.name || String(b.name).toLowerCase() === check.name.toLowerCase()));
    default:
      return false;
  }
}

export const EVENT_TEXT: Record<SnapEvent, string> = {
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

export function parseSnapProgram(content: string): SnapProgram | null {
  try {
    const j = JSON.parse(content);
    if (!j || !Array.isArray(j.scripts)) return null;
    return { title: String(j.title ?? ""), sprite: String(j.sprite ?? "🐱"), backdrop: (SNAP_BACKDROPS as readonly string[]).includes(j.backdrop) ? j.backdrop : "plain", scripts: j.scripts, challenge: String(j.challenge ?? ""), about: String(j.about ?? ""), levels: Array.isArray(j.levels) ? j.levels.filter((l: SnapLevel) => l && l.goal && l.check) : [] };
  } catch {
    return null;
  }
}

function valueText(v: SnapValue | unknown): string {
  if (typeof v === "number" || typeof v === "string") return String(v);
  if (!v || typeof v !== "object") return "0";
  const o = v as Exclude<SnapValue, number | string>;
  switch (o.v) {
    case "reader":
      return o.what.replace("_", " ");
    case "random":
      return `pick random ${valueText(o.lo)} to ${valueText(o.hi)}`;
    case "var":
      return o.name;
    case "math":
      return `(${valueText(o.a)} ${o.op} ${valueText(o.b)})`;
    case "join":
      return `join ${valueText(o.a)} ${valueText(o.b)}`;
    default:
      return "0";
  }
}

/** The events a program listens for, from its scripts: what the stage's touch pad needs to offer. */
export function listensFor(scripts: SnapScript[]): { keys: string[]; click: boolean } {
  const keys = new Set<string>();
  let click = false;
  const walkCond = (c: unknown) => {
    if (!c || typeof c !== "object") return;
    const o = c as SnapCond;
    if (o.c === "key") keys.add(o.key);
    if (o.c === "and" || o.c === "or") {
      walkCond(o.a);
      walkCond(o.b);
    }
    if (o.c === "not") walkCond(o.a);
  };
  const walk = (stack: SnapBlock[]) => {
    for (const b of stack) {
      if (b.cond) walkCond(b.cond);
      if (Array.isArray(b.do)) walk(b.do as SnapBlock[]);
      if (Array.isArray(b.else)) walk(b.else as SnapBlock[]);
    }
  };
  for (const s of scripts) {
    if (s.when === "click") click = true;
    if (s.when.startsWith("key:")) keys.add(s.when.slice(4));
    walk(s.do);
  }
  return { keys: (SNAP_KEYS as readonly string[]).filter((k) => keys.has(k)), click };
}

function condText(c: SnapCond | unknown): string {
  if (!c || typeof c !== "object") return "touching edge?";
  const o = c as SnapCond;
  switch (o.c) {
    case "touching_edge":
      return "touching edge?";
    case "touching_mouse":
      return "touching mouse-pointer?";
    case "mouse_down":
      return "mouse down?";
    case "key":
      return `key ${o.key} pressed?`;
    case "compare":
      return `${valueText(o.a)} ${o.op} ${valueText(o.b)}`;
    case "and":
      return `${condText(o.a)} and ${condText(o.b)}`;
    case "or":
      return `${condText(o.a)} or ${condText(o.b)}`;
    case "not":
      return `not ${condText(o.a)}`;
    default:
      return "touching edge?";
  }
}

/** One block per line, as it reads in the editor; nested stacks indent two spaces. What the helper is shown. */
export function snapProgramLines(p: SnapProgram): string[] {
  const lines: string[] = [];
  const v = valueText;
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
          case "if_else":
            return `if <${condText(b.cond)}> then`;
          case "wait_until":
            return `wait until <${condText(b.cond)}>`;
          case "repeat_until":
            return `repeat until <${condText(b.cond)}>`;
          case "stop":
            return "stop all";
          case "set_var":
            return `set ${b.name} to ${v(b.value)}`;
          case "change_var":
            return `change ${b.name} by ${v(b.by)}`;
          default:
            return b.b;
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
    lines.push(EVENT_TEXT[s.when] ?? `when ${s.when}`);
    walk(s.do, "  ");
    lines.push("");
  }
  while (lines.length && lines[lines.length - 1] === "") lines.pop();
  return lines;
}
