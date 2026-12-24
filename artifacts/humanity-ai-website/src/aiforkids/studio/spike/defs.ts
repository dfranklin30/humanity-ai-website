/**
 * Kids AI Studio — the Robotics Lab's Code Lab: LEGO SPIKE blocks.
 *
 * The blocks read exactly like LEGO's Word Blocks ("move forward for 10 cm",
 * "wait until C is closer than 10 cm"), because that is the vocabulary the
 * mission's hints and the coach use, and because a child who learns them
 * here can sit down at the SPIKE app and find the same blocks. They are
 * built with Blockly (Zelos renderer) like the Code Blocks room.
 *
 * One program, three outputs, all from the same tree (readProgram):
 *   toPython   MicroPython for the hub's SPIKE 3 firmware, sent over Bluetooth
 *   toSim      JavaScript for the on-screen simulator (sim.ts)
 *   toLines    one block per line, for the helper and the mission's answer key
 */
import type * as BlocklyNS from "blockly";
import type { RobotKit } from "../api";

type Blockly = typeof BlocklyNS;

export const SPIKE_PALETTE = {
  events: "#FFBF00",
  movement: "#FF66AB",
  motors: "#3B82F6",
  light: "#9966FF",
  sound: "#CF63CF",
  control: "#FFAB19",
  sensors: "#5CB1D6",
  operators: "#59C059",
} as const;

export const IMAGES = ["heart", "happy", "sad", "smile", "silly", "surprised", "asleep", "yes", "no", "arrow"] as const;
export const COLORS = ["red", "green", "blue", "yellow", "white", "black", "magenta", "none"] as const;
export const HUB_COLORS = ["red", "green", "blue", "yellow", "white", "magenta", "orange", "off"] as const;
const PORTS_PRIME = ["A", "B", "C", "D", "E", "F"] as const;
const PORTS_ESSENTIAL = ["A", "B"] as const;
const PAIRS_PRIME = ["A+B", "B+A", "C+D", "D+C", "E+F", "F+E"];
const PAIRS_ESSENTIAL = ["A+B", "B+A"];

export function portsFor(kit: RobotKit): readonly string[] {
  return kit === "spike_essential" ? PORTS_ESSENTIAL : PORTS_PRIME;
}

let defined = false;
let spikeTheme: BlocklyNS.Theme | null = null;
export function theme(): BlocklyNS.Theme | undefined {
  return spikeTheme ?? undefined;
}

export function defineSpikeBlocks(B: Blockly): void {
  if (defined) return;
  defined = true;
  if (!B.Extensions.isRegistered("spk_hat")) {
    B.Extensions.register("spk_hat", function (this: BlocklyNS.Block) {
      this.hat = "cap";
    });
  }
  const num = (name: string) => ({ type: "input_value", name });
  const bool = (name: string) => ({ type: "input_value", name, check: "Boolean" });
  const stmt = (name: string) => ({ type: "input_statement", name });
  const dd = (name: string, options: (readonly [string, string])[]) => ({ type: "field_dropdown", name, options: options.map((o) => [o[0], o[1]]) });
  const ports = PORTS_PRIME.map((p) => [p, p] as const);
  const dir = dd("DIR", [["forward", "forward"], ["backward", "backward"]]);
  const spin = dd("DIR", [["clockwise", "cw"], ["counterclockwise", "ccw"]]);

  B.defineBlocksWithJsonArray([
    { type: "spk_when_start", message0: "when program starts", nextStatement: null, style: "events_blocks", extensions: ["spk_hat"] },
    { type: "spk_when_button", message0: "when %1 button pressed", args0: [dd("SIDE", [["left", "left"], ["right", "right"]])], nextStatement: null, style: "events_blocks", extensions: ["spk_hat"] },
    { type: "spk_when_shaken", message0: "when hub shaken", nextStatement: null, style: "events_blocks", extensions: ["spk_hat"] },

    { type: "spk_set_pair", message0: "set movement motors to %1", args0: [dd("PAIR", PAIRS_PRIME.map((p) => [p, p] as const))], previousStatement: null, nextStatement: null, style: "movement_blocks" },
    { type: "spk_start_moving", message0: "start moving %1", args0: [dir], previousStatement: null, nextStatement: null, style: "movement_blocks" },
    { type: "spk_move_for", message0: "move %1 for %2 cm", args0: [dir, num("N")], previousStatement: null, nextStatement: null, style: "movement_blocks" },
    { type: "spk_turn", message0: "turn %1 %2 degrees", args0: [dd("DIR", [["left", "left"], ["right", "right"]]), num("N")], previousStatement: null, nextStatement: null, style: "movement_blocks" },
    { type: "spk_stop_moving", message0: "stop moving", previousStatement: null, nextStatement: null, style: "movement_blocks" },
    { type: "spk_set_move_speed", message0: "set movement speed to %1 %%", args0: [num("N")], previousStatement: null, nextStatement: null, style: "movement_blocks" },

    { type: "spk_motor_run_for", message0: "%1 run %2 for %3 rotations", args0: [dd("PORT", ports), spin, num("N")], previousStatement: null, nextStatement: null, style: "motors_blocks" },
    { type: "spk_motor_start", message0: "%1 start motor %2", args0: [dd("PORT", ports), spin], previousStatement: null, nextStatement: null, style: "motors_blocks" },
    { type: "spk_motor_stop", message0: "%1 stop motor", args0: [dd("PORT", ports)], previousStatement: null, nextStatement: null, style: "motors_blocks" },
    { type: "spk_motor_speed", message0: "set %1 speed to %2 %%", args0: [dd("PORT", ports), num("N")], previousStatement: null, nextStatement: null, style: "motors_blocks" },

    { type: "spk_light_image", message0: "turn on %1 for %2 seconds", args0: [dd("IMAGE", IMAGES.map((i) => [i, i] as const)), num("N")], previousStatement: null, nextStatement: null, style: "light_blocks" },
    { type: "spk_light_write", message0: "write %1", args0: [num("TEXT")], previousStatement: null, nextStatement: null, style: "light_blocks" },
    { type: "spk_light_off", message0: "turn off pixels", previousStatement: null, nextStatement: null, style: "light_blocks" },
    { type: "spk_hub_light", message0: "set hub light to %1", args0: [dd("COLOR", HUB_COLORS.map((c) => [c, c] as const))], previousStatement: null, nextStatement: null, style: "light_blocks" },

    { type: "spk_beep", message0: "play beep %1 for %2 seconds", args0: [num("NOTE"), num("SECS")], previousStatement: null, nextStatement: null, style: "sound_blocks", tooltip: "72 is a high C. Lower numbers are lower notes." },

    { type: "spk_wait", message0: "wait %1 seconds", args0: [num("SECS")], previousStatement: null, nextStatement: null, style: "control_blocks" },
    { type: "spk_forever", message0: "forever %1", args0: [stmt("DO")], previousStatement: null, style: "control_blocks" },
    { type: "spk_repeat", message0: "repeat %1 %2", args0: [num("N"), stmt("DO")], previousStatement: null, nextStatement: null, style: "control_blocks" },
    { type: "spk_if", message0: "if %1 then %2", args0: [bool("COND"), stmt("DO")], previousStatement: null, nextStatement: null, style: "control_blocks" },
    { type: "spk_if_else", message0: "if %1 then %2 else %3", args0: [bool("COND"), stmt("DO"), stmt("ELSE")], previousStatement: null, nextStatement: null, style: "control_blocks" },
    { type: "spk_wait_until", message0: "wait until %1", args0: [bool("COND")], previousStatement: null, nextStatement: null, style: "control_blocks" },
    { type: "spk_stop", message0: "stop", previousStatement: null, style: "control_blocks" },

    { type: "spk_closer", message0: "%1 is closer than %2 cm", args0: [dd("PORT", ports), num("N")], output: "Boolean", style: "sensors_blocks" },
    { type: "spk_color_is", message0: "%1 color is %2", args0: [dd("PORT", ports), dd("COLOR", COLORS.map((c) => [c, c] as const))], output: "Boolean", style: "sensors_blocks" },
    { type: "spk_pressed", message0: "%1 is pressed", args0: [dd("PORT", ports)], output: "Boolean", style: "sensors_blocks" },
    { type: "spk_button", message0: "%1 button pressed", args0: [dd("SIDE", [["left", "left"], ["right", "right"]])], output: "Boolean", style: "sensors_blocks" },
    { type: "spk_shaken", message0: "hub shaken", output: "Boolean", style: "sensors_blocks" },
    { type: "spk_darker", message0: "%1 reflected light is darker than %2 %%", args0: [dd("PORT", ports), num("N")], output: "Boolean", style: "sensors_blocks" },
    { type: "spk_distance", message0: "%1 distance in cm", args0: [dd("PORT", ports)], output: "Number", style: "sensors_blocks" },

    { type: "spk_compare", message0: "%1 %2 %3", args0: [num("A"), dd("OP", [["<", "<"], [">", ">"], ["=", "="]]), num("B")], output: "Boolean", style: "operators_blocks", inputsInline: true },
    { type: "spk_logic", message0: "%1 %2 %3", args0: [bool("A"), dd("OP", [["and", "and"], ["or", "or"]]), bool("B")], output: "Boolean", style: "operators_blocks", inputsInline: true },
    { type: "spk_not", message0: "not %1", args0: [bool("A")], output: "Boolean", style: "operators_blocks" },
    { type: "spk_random", message0: "pick random %1 to %2", args0: [num("LO"), num("HI")], output: "Number", style: "operators_blocks", inputsInline: true },
  ]);

  spikeTheme = B.Theme.defineTheme("spike_kids", {
    name: "spike_kids",
    base: B.Themes.Zelos,
    blockStyles: Object.fromEntries(Object.entries(SPIKE_PALETTE).map(([k, c]) => [`${k}_blocks`, { colourPrimary: c, colourSecondary: c, colourTertiary: c }])),
    categoryStyles: Object.fromEntries(Object.entries(SPIKE_PALETTE).map(([k, c]) => [`${k}_category`, { colour: c }])),
    componentStyles: { workspaceBackgroundColour: "#fffbeb", toolboxBackgroundColour: "#ffffff", flyoutBackgroundColour: "#fef3c7", flyoutOpacity: 1, scrollbarColour: "#cbd5e1" },
    fontStyle: { family: "ui-rounded, 'Nunito', system-ui, sans-serif", weight: "700", size: 11 },
  });
}

/* ------------------------------------------------------------------ *
 * Toolbox, by kit
 * ------------------------------------------------------------------ */

const shadowNum = (value: number) => ({ shadow: { type: "math_number", fields: { NUM: value } } });
const shadowText = (value: string) => ({ shadow: { type: "text", fields: { TEXT: value } } });
const block = (type: string, inputs?: Record<string, unknown>, fields?: Record<string, unknown>) => ({ kind: "block", type, ...(inputs ? { inputs } : {}), ...(fields ? { fields } : {}) });

export function toolboxFor(kit: RobotKit) {
  const prime = kit !== "spike_essential";
  const p = (i: number) => portsFor(kit)[Math.min(i, portsFor(kit).length - 1)];
  return {
    kind: "categoryToolbox",
    contents: [
      { kind: "category", name: "Events", categorystyle: "events_category", contents: [block("spk_when_start"), ...(prime ? [block("spk_when_button")] : []), block("spk_when_shaken")] },
      {
        kind: "category",
        name: "Movement",
        categorystyle: "movement_category",
        contents: [block("spk_set_pair"), block("spk_start_moving"), block("spk_move_for", { N: shadowNum(10) }), block("spk_turn", { N: shadowNum(90) }), block("spk_stop_moving"), block("spk_set_move_speed", { N: shadowNum(50) })],
      },
      {
        kind: "category",
        name: "Motors",
        categorystyle: "motors_category",
        contents: [block("spk_motor_run_for", { N: shadowNum(1) }, { PORT: p(0) }), block("spk_motor_start", undefined, { PORT: p(0) }), block("spk_motor_stop", undefined, { PORT: p(0) }), block("spk_motor_speed", { N: shadowNum(75) }, { PORT: p(0) })],
      },
      {
        kind: "category",
        name: "Light",
        categorystyle: "light_category",
        contents: prime ? [block("spk_light_image", { N: shadowNum(2) }), block("spk_light_write", { TEXT: shadowText("Hi") }), block("spk_light_off"), block("spk_hub_light")] : [block("spk_hub_light")],
      },
      ...(prime ? [{ kind: "category", name: "Sound", categorystyle: "sound_category", contents: [block("spk_beep", { NOTE: shadowNum(72), SECS: shadowNum(0.2) })] }] : []),
      {
        kind: "category",
        name: "Control",
        categorystyle: "control_category",
        contents: [block("spk_wait", { SECS: shadowNum(1) }), block("spk_forever"), block("spk_repeat", { N: shadowNum(10) }), block("spk_if"), block("spk_if_else"), block("spk_wait_until"), block("spk_stop")],
      },
      {
        kind: "category",
        name: "Sensors",
        categorystyle: "sensors_category",
        contents: [
          ...(prime ? [block("spk_closer", { N: shadowNum(10) }, { PORT: "C" }), block("spk_distance", undefined, { PORT: "C" })] : []),
          block("spk_color_is", undefined, { PORT: prime ? "D" : "B" }),
          block("spk_darker", { N: shadowNum(50) }, { PORT: prime ? "D" : "B" }),
          ...(prime ? [block("spk_pressed", undefined, { PORT: "E" }), block("spk_button")] : []),
          block("spk_shaken"),
        ],
      },
      { kind: "category", name: "Operators", categorystyle: "operators_category", contents: [block("spk_compare", { A: shadowNum(1), B: shadowNum(10) }), block("spk_logic"), block("spk_not"), block("spk_random", { LO: shadowNum(1), HI: shadowNum(10) })] },
    ],
  };
}

/** A blank program: the first block is already there, so the first thing a child does is add, not search. */
export function starterState() {
  return { blocks: { languageVersion: 0, blocks: [{ type: "spk_when_start", x: 24, y: 24 }] } };
}

/* ------------------------------------------------------------------ *
 * Reading the workspace into a small tree
 * ------------------------------------------------------------------ */

type Val = number | string | { k: "random"; lo: Val; hi: Val } | { k: "distance"; port: string };
type Cond =
  | { k: "closer"; port: string; n: Val }
  | { k: "color"; port: string; color: string }
  | { k: "pressed"; port: string }
  | { k: "button"; side: string }
  | { k: "shaken" }
  | { k: "darker"; port: string; n: Val }
  | { k: "compare"; op: string; a: Val; b: Val }
  | { k: "logic"; op: string; a: Cond; b: Cond }
  | { k: "not"; a: Cond }
  | { k: "false" };
type Node = { t: string; id?: string; [f: string]: unknown; do?: Node[]; else?: Node[]; cond?: Cond };
export type Hat = { when: "start" | "button:left" | "button:right" | "shaken"; body: Node[] };
export type SpikeProgram = { hats: Hat[] };

function readVal(b: BlocklyNS.Block | null, fallback: Val = 0): Val {
  if (!b) return fallback;
  switch (b.type) {
    case "math_number":
      return Number(b.getFieldValue("NUM")) || 0;
    case "text":
      return String(b.getFieldValue("TEXT") ?? "");
    case "spk_random":
      return { k: "random", lo: readVal(b.getInputTargetBlock("LO"), 1), hi: readVal(b.getInputTargetBlock("HI"), 10) };
    case "spk_distance":
      return { k: "distance", port: b.getFieldValue("PORT") };
    default:
      return fallback;
  }
}

function readCond(b: BlocklyNS.Block | null): Cond {
  if (!b) return { k: "false" };
  const port = () => String(b.getFieldValue("PORT") ?? "A");
  switch (b.type) {
    case "spk_closer":
      return { k: "closer", port: port(), n: readVal(b.getInputTargetBlock("N"), 10) };
    case "spk_color_is":
      return { k: "color", port: port(), color: b.getFieldValue("COLOR") };
    case "spk_pressed":
      return { k: "pressed", port: port() };
    case "spk_button":
      return { k: "button", side: b.getFieldValue("SIDE") };
    case "spk_shaken":
      return { k: "shaken" };
    case "spk_darker":
      return { k: "darker", port: port(), n: readVal(b.getInputTargetBlock("N"), 50) };
    case "spk_compare":
      return { k: "compare", op: b.getFieldValue("OP"), a: readVal(b.getInputTargetBlock("A")), b: readVal(b.getInputTargetBlock("B")) };
    case "spk_logic":
      return { k: "logic", op: b.getFieldValue("OP"), a: readCond(b.getInputTargetBlock("A")), b: readCond(b.getInputTargetBlock("B")) };
    case "spk_not":
      return { k: "not", a: readCond(b.getInputTargetBlock("A")) };
    default:
      return { k: "false" };
  }
}

function readStack(first: BlocklyNS.Block | null): Node[] {
  const out: Node[] = [];
  for (let b = first; b; b = b.getNextBlock()) {
    const n = readNode(b);
    if (n) out.push({ ...n, id: b.id });
  }
  return out;
}

function readNode(b: BlocklyNS.Block): Node | null {
  const val = (name: string, fb: Val = 0) => readVal(b.getInputTargetBlock(name), fb);
  const f = (name: string) => String(b.getFieldValue(name) ?? "");
  switch (b.type) {
    case "spk_set_pair":
      return { t: "set_pair", pair: f("PAIR") };
    case "spk_start_moving":
      return { t: "start_moving", dir: f("DIR") };
    case "spk_move_for":
      return { t: "move_for", dir: f("DIR"), n: val("N", 10) };
    case "spk_turn":
      return { t: "turn", dir: f("DIR"), n: val("N", 90) };
    case "spk_stop_moving":
      return { t: "stop_moving" };
    case "spk_set_move_speed":
      return { t: "set_move_speed", n: val("N", 50) };
    case "spk_motor_run_for":
      return { t: "motor_run_for", port: f("PORT"), dir: f("DIR"), n: val("N", 1) };
    case "spk_motor_start":
      return { t: "motor_start", port: f("PORT"), dir: f("DIR") };
    case "spk_motor_stop":
      return { t: "motor_stop", port: f("PORT") };
    case "spk_motor_speed":
      return { t: "motor_speed", port: f("PORT"), n: val("N", 75) };
    case "spk_light_image":
      return { t: "light_image", image: f("IMAGE"), n: val("N", 2) };
    case "spk_light_write":
      return { t: "light_write", text: val("TEXT", "Hi") };
    case "spk_light_off":
      return { t: "light_off" };
    case "spk_hub_light":
      return { t: "hub_light", color: f("COLOR") };
    case "spk_beep":
      return { t: "beep", note: val("NOTE", 72), secs: val("SECS", 0.2) };
    case "spk_wait":
      return { t: "wait", secs: val("SECS", 1) };
    case "spk_forever":
      return { t: "forever", do: readStack(b.getInputTargetBlock("DO")) };
    case "spk_repeat":
      return { t: "repeat", n: val("N", 10), do: readStack(b.getInputTargetBlock("DO")) };
    case "spk_if":
      return { t: "if", cond: readCond(b.getInputTargetBlock("COND")), do: readStack(b.getInputTargetBlock("DO")) };
    case "spk_if_else":
      return { t: "if_else", cond: readCond(b.getInputTargetBlock("COND")), do: readStack(b.getInputTargetBlock("DO")), else: readStack(b.getInputTargetBlock("ELSE")) };
    case "spk_wait_until":
      return { t: "wait_until", cond: readCond(b.getInputTargetBlock("COND")) };
    case "spk_stop":
      return { t: "stop" };
    default:
      return null;
  }
}

export function readProgram(ws: BlocklyNS.Workspace): SpikeProgram {
  const hats: Hat[] = [];
  for (const top of ws.getTopBlocks(true)) {
    let when: Hat["when"] | null = null;
    if (top.type === "spk_when_start") when = "start";
    else if (top.type === "spk_when_shaken") when = "shaken";
    else if (top.type === "spk_when_button") when = top.getFieldValue("SIDE") === "right" ? "button:right" : "button:left";
    if (!when) continue;
    hats.push({ when, body: readStack(top.getNextBlock()) });
  }
  return hats.length ? { hats } : { hats: [{ when: "start", body: [] }] };
}

/* ------------------------------------------------------------------ *
 * Lines, the way the blocks read
 * ------------------------------------------------------------------ */

function valText(v: Val): string {
  if (typeof v === "number" || typeof v === "string") return String(v);
  return v.k === "random" ? `pick random ${valText(v.lo)} to ${valText(v.hi)}` : `${v.port} distance in cm`;
}

function condText(c: Cond): string {
  switch (c.k) {
    case "closer":
      return `${c.port} is closer than ${valText(c.n)} cm`;
    case "color":
      return `${c.port} color is ${c.color}`;
    case "pressed":
      return `${c.port} is pressed`;
    case "button":
      return `${c.side} button pressed`;
    case "shaken":
      return "hub shaken";
    case "darker":
      return `${c.port} reflected light is darker than ${valText(c.n)} %`;
    case "compare":
      return `${valText(c.a)} ${c.op} ${valText(c.b)}`;
    case "logic":
      return `${condText(c.a)} ${c.op} ${condText(c.b)}`;
    case "not":
      return `not ${condText(c.a)}`;
    default:
      return "";
  }
}

const HAT_TEXT: Record<Hat["when"], string> = { start: "when program starts", "button:left": "when left button pressed", "button:right": "when right button pressed", shaken: "when hub shaken" };
const SPIN: Record<string, string> = { cw: "clockwise", ccw: "counterclockwise" };

export function toLines(p: SpikeProgram): string[] {
  const out: string[] = [];
  const walk = (nodes: Node[], ind: string) => {
    for (const n of nodes) {
      const v = (x: unknown) => valText(x as Val);
      const line = ((): string => {
        switch (n.t) {
          case "set_pair":
            return `set movement motors to ${n.pair}`;
          case "start_moving":
            return `start moving ${n.dir}`;
          case "move_for":
            return `move ${n.dir} for ${v(n.n)} cm`;
          case "turn":
            return `turn ${n.dir} ${v(n.n)} degrees`;
          case "stop_moving":
            return "stop moving";
          case "set_move_speed":
            return `set movement speed to ${v(n.n)} %`;
          case "motor_run_for":
            return `${n.port} run ${SPIN[String(n.dir)] ?? n.dir} for ${v(n.n)} rotations`;
          case "motor_start":
            return `${n.port} start motor ${SPIN[String(n.dir)] ?? n.dir}`;
          case "motor_stop":
            return `${n.port} stop motor`;
          case "motor_speed":
            return `set ${n.port} speed to ${v(n.n)} %`;
          case "light_image":
            return `turn on [${n.image}] for ${v(n.n)} seconds`;
          case "light_write":
            return `write ${v(n.text)}`;
          case "light_off":
            return "turn off pixels";
          case "hub_light":
            return `set hub light to ${n.color}`;
          case "beep":
            return `play beep ${v(n.note)} for ${v(n.secs)} seconds`;
          case "wait":
            return `wait ${v(n.secs)} seconds`;
          case "forever":
            return "forever";
          case "repeat":
            return `repeat ${v(n.n)}`;
          case "if":
          case "if_else":
            return `if <${condText(n.cond!)}> then`;
          case "wait_until":
            return `wait until <${condText(n.cond!)}>`;
          case "stop":
            return "stop";
          default:
            return n.t;
        }
      })();
      out.push(ind + line);
      if (n.do) walk(n.do, ind + "  ");
      if (n.t === "if_else") {
        out.push(ind + "else");
        walk(n.else ?? [], ind + "  ");
      }
    }
  };
  for (const h of p.hats) {
    out.push(HAT_TEXT[h.when]);
    walk(h.body, "  ");
    out.push("");
  }
  while (out.length && out[out.length - 1] === "") out.pop();
  return out;
}

/* ------------------------------------------------------------------ *
 * MicroPython for the hub (SPIKE 3 firmware)
 * ------------------------------------------------------------------ */

const IMAGE_CONST: Record<string, string> = { heart: "IMAGE_HEART", happy: "IMAGE_HAPPY", sad: "IMAGE_SAD", smile: "IMAGE_SMILE", silly: "IMAGE_SILLY", surprised: "IMAGE_SURPRISED", asleep: "IMAGE_ASLEEP", yes: "IMAGE_YES", no: "IMAGE_NO", arrow: "IMAGE_ARROW_N" };
const COLOR_CONST: Record<string, string> = { red: "color.RED", green: "color.GREEN", blue: "color.BLUE", yellow: "color.YELLOW", white: "color.WHITE", black: "color.BLACK", magenta: "color.MAGENTA", orange: "color.ORANGE" };

const PY_HEADER = `# Made in the Humanity + AI Kids Studio Code Lab (LEGO SPIKE, firmware 3)
from hub import port, button, motion_sensor, light
import motor, motor_pair, color_sensor, color, runloop, random
try:
    from hub import light_matrix
except ImportError:
    light_matrix = None
try:
    from hub import sound
except ImportError:
    sound = None
try:
    import distance_sensor
except ImportError:
    distance_sensor = None
try:
    import force_sensor
except ImportError:
    force_sensor = None

PAIR = motor_pair.PAIR_1
_speed = 50
_mspeed = {}

def _v(pct):
    return int(max(-100, min(100, pct)) * 10)

def _dist_cm(p):
    if distance_sensor is None:
        return 999
    d = distance_sensor.distance(p)
    return 999 if d < 0 else d / 10

def _pressed(p):
    return force_sensor is not None and force_sensor.pressed(p)

def _shaken():
    return motion_sensor.gesture() == motion_sensor.SHAKEN

def _freq(note):
    return int(440 * 2 ** ((note - 69) / 12))
`;

function pyVal(v: Val): string {
  if (typeof v === "number") return String(v);
  if (typeof v === "string") return JSON.stringify(v);
  return v.k === "random" ? `random.randint(int(${pyVal(v.lo)}), int(${pyVal(v.hi)}))` : `_dist_cm(port.${v.port})`;
}

function pyCond(c: Cond): string {
  switch (c.k) {
    case "closer":
      return `(_dist_cm(port.${c.port}) < (${pyVal(c.n)}))`;
    case "color":
      return c.color === "none" ? `(color_sensor.color(port.${c.port}) < 0)` : `(color_sensor.color(port.${c.port}) == ${COLOR_CONST[c.color] ?? "color.RED"})`;
    case "pressed":
      return `_pressed(port.${c.port})`;
    case "button":
      return `(button.pressed(button.${c.side === "right" ? "RIGHT" : "LEFT"}) > 0)`;
    case "shaken":
      return "_shaken()";
    case "darker":
      return `(color_sensor.reflection(port.${c.port}) < (${pyVal(c.n)}))`;
    case "compare":
      return `((${pyVal(c.a)}) ${c.op === "=" ? "==" : c.op} (${pyVal(c.b)}))`;
    case "logic":
      return `(${pyCond(c.a)} ${c.op} ${pyCond(c.b)})`;
    case "not":
      return `(not ${pyCond(c.a)})`;
    default:
      return "False";
  }
}

function pyBody(nodes: Node[], ind: string): string[] {
  const out: string[] = [];
  const spin = (d: unknown) => (d === "ccw" ? "-1" : "1");
  for (const n of nodes) {
    switch (n.t) {
      case "set_pair": {
        const [a, b] = String(n.pair).split("+");
        out.push(`${ind}motor_pair.pair(PAIR, port.${a}, port.${b})`);
        break;
      }
      case "start_moving":
        out.push(`${ind}motor_pair.move(PAIR, 0, velocity=${n.dir === "backward" ? "-" : ""}_v(_speed))`);
        break;
      case "move_for":
        out.push(`${ind}await motor_pair.move_for_degrees(PAIR, ${n.dir === "backward" ? "-" : ""}int((${pyVal(n.n as Val)}) * 20.45), 0, velocity=_v(_speed))`);
        break;
      case "turn":
        out.push(`${ind}await motor_pair.move_for_degrees(PAIR, int((${pyVal(n.n as Val)}) * 2), ${n.dir === "left" ? "-100" : "100"}, velocity=_v(_speed))`);
        break;
      case "stop_moving":
        out.push(`${ind}motor_pair.stop(PAIR)`);
        break;
      case "set_move_speed":
        out.push(`${ind}_speed = ${pyVal(n.n as Val)}`);
        break;
      case "motor_run_for":
        out.push(`${ind}await motor.run_for_degrees(port.${n.port}, ${spin(n.dir)} * int((${pyVal(n.n as Val)}) * 360), _v(_mspeed.get("${n.port}", 75)))`);
        break;
      case "motor_start":
        out.push(`${ind}motor.run(port.${n.port}, ${spin(n.dir)} * _v(_mspeed.get("${n.port}", 75)))`);
        break;
      case "motor_stop":
        out.push(`${ind}motor.stop(port.${n.port})`);
        break;
      case "motor_speed":
        out.push(`${ind}_mspeed["${n.port}"] = ${pyVal(n.n as Val)}`);
        break;
      case "light_image":
        out.push(`${ind}if light_matrix: light_matrix.show_image(light_matrix.${IMAGE_CONST[String(n.image)] ?? "IMAGE_HEART"})`);
        out.push(`${ind}await runloop.sleep_ms(int((${pyVal(n.n as Val)}) * 1000))`);
        out.push(`${ind}if light_matrix: light_matrix.clear()`);
        break;
      case "light_write":
        out.push(`${ind}if light_matrix: await light_matrix.write(str(${pyVal(n.text as Val)}))`);
        break;
      case "light_off":
        out.push(`${ind}if light_matrix: light_matrix.clear()`);
        break;
      case "hub_light":
        out.push(n.color === "off" ? `${ind}light.color(light.POWER, color.BLACK)` : `${ind}light.color(light.POWER, ${COLOR_CONST[String(n.color)] ?? "color.WHITE"})`);
        break;
      case "beep":
        out.push(`${ind}if sound: await sound.beep(_freq(${pyVal(n.note as Val)}), int((${pyVal(n.secs as Val)}) * 1000), 100)`);
        out.push(`${ind}else: await runloop.sleep_ms(int((${pyVal(n.secs as Val)}) * 1000))`);
        break;
      case "wait":
        out.push(`${ind}await runloop.sleep_ms(int((${pyVal(n.secs as Val)}) * 1000))`);
        break;
      case "forever":
        out.push(`${ind}while True:`, ...pyBody(n.do ?? [], ind + "    "), `${ind}    await runloop.sleep_ms(10)`);
        break;
      case "repeat":
        out.push(`${ind}for _ in range(int(${pyVal(n.n as Val)})):`, ...pyBody(n.do ?? [], ind + "    "), `${ind}    await runloop.sleep_ms(1)`);
        break;
      case "if":
        out.push(`${ind}if ${pyCond(n.cond!)}:`, ...(n.do?.length ? pyBody(n.do, ind + "    ") : [`${ind}    pass`]));
        break;
      case "if_else":
        out.push(`${ind}if ${pyCond(n.cond!)}:`, ...(n.do?.length ? pyBody(n.do, ind + "    ") : [`${ind}    pass`]), `${ind}else:`, ...(n.else?.length ? pyBody(n.else, ind + "    ") : [`${ind}    pass`]));
        break;
      case "wait_until":
        out.push(`${ind}await runloop.until(lambda: ${pyCond(n.cond!)})`);
        break;
      case "stop":
        out.push(`${ind}return`);
        break;
    }
  }
  return out;
}

export function toPython(p: SpikeProgram, title = "My robot"): string {
  const lines: string[] = [PY_HEADER.replace("Code Lab", `Code Lab: ${title.replace(/[\r\n]/g, " ")}`), ""];
  const names: string[] = [];
  p.hats.forEach((h, i) => {
    const name = `_script_${i}`;
    names.push(name);
    lines.push(`async def ${name}():`, `    global _speed, _mspeed`);
    const body = pyBody(h.body, "    ");
    if (h.when === "start") lines.push(...(body.length ? body : ["    pass"]));
    else {
      const cond = h.when === "shaken" ? "_shaken()" : `button.pressed(button.${h.when === "button:right" ? "RIGHT" : "LEFT"}) > 0`;
      const release = h.when === "shaken" ? "await runloop.sleep_ms(600)" : `await runloop.until(lambda: not (${cond}))`;
      lines.push("    while True:", `        await runloop.until(lambda: ${cond})`, ...body.map((l) => "    " + l), `        ${release}`);
    }
    lines.push("");
  });
  lines.push(`runloop.run(${names.map((n) => `${n}()`).join(", ")})`, "");
  return lines.join("\n");
}

/* ------------------------------------------------------------------ *
 * JavaScript for the simulator
 * ------------------------------------------------------------------ */

function jsVal(v: Val): string {
  if (typeof v === "number") return String(v);
  if (typeof v === "string") return JSON.stringify(v);
  return v.k === "random" ? `R.random(${jsVal(v.lo)}, ${jsVal(v.hi)})` : `R.distance(${JSON.stringify(v.port)})`;
}

function jsCond(c: Cond): string {
  switch (c.k) {
    case "closer":
      return `(R.distance(${JSON.stringify(c.port)}) < (${jsVal(c.n)}))`;
    case "color":
      return `(R.color(${JSON.stringify(c.port)}) === ${JSON.stringify(c.color)})`;
    case "pressed":
      return `R.pressed(${JSON.stringify(c.port)})`;
    case "button":
      return `R.button(${JSON.stringify(c.side)})`;
    case "shaken":
      return "R.shaken()";
    case "darker":
      return `(R.reflection(${JSON.stringify(c.port)}) < (${jsVal(c.n)}))`;
    case "compare":
      return `R.cmp(${JSON.stringify(c.op)}, ${jsVal(c.a)}, ${jsVal(c.b)})`;
    case "logic":
      return `(${jsCond(c.a)} ${c.op === "and" ? "&&" : "||"} ${jsCond(c.b)})`;
    case "not":
      return `(!${jsCond(c.a)})`;
    default:
      return "false";
  }
}

function jsBody(nodes: Node[], ind: string): string[] {
  const out: string[] = [];
  const q = JSON.stringify;
  for (const n of nodes) {
    // The simulator lights up the block that is running.
    if (n.id) out.push(`${ind}await R.hl(${q(n.id)});`);
    switch (n.t) {
      case "set_pair":
        out.push(`${ind}R.setPair(${q(n.pair)});`);
        break;
      case "start_moving":
        out.push(`${ind}R.startMoving(${q(n.dir)});`);
        break;
      case "move_for":
        out.push(`${ind}await R.moveFor(${q(n.dir)}, ${jsVal(n.n as Val)});`);
        break;
      case "turn":
        out.push(`${ind}await R.turn(${q(n.dir)}, ${jsVal(n.n as Val)});`);
        break;
      case "stop_moving":
        out.push(`${ind}R.stopMoving();`);
        break;
      case "set_move_speed":
        out.push(`${ind}R.setMoveSpeed(${jsVal(n.n as Val)});`);
        break;
      case "motor_run_for":
        out.push(`${ind}await R.motorRunFor(${q(n.port)}, ${q(n.dir)}, ${jsVal(n.n as Val)});`);
        break;
      case "motor_start":
        out.push(`${ind}R.motorStart(${q(n.port)}, ${q(n.dir)});`);
        break;
      case "motor_stop":
        out.push(`${ind}R.motorStop(${q(n.port)});`);
        break;
      case "motor_speed":
        out.push(`${ind}R.motorSpeed(${q(n.port)}, ${jsVal(n.n as Val)});`);
        break;
      case "light_image":
        out.push(`${ind}await R.lightImage(${q(n.image)}, ${jsVal(n.n as Val)});`);
        break;
      case "light_write":
        out.push(`${ind}await R.lightWrite(${jsVal(n.text as Val)});`);
        break;
      case "light_off":
        out.push(`${ind}R.lightOff();`);
        break;
      case "hub_light":
        out.push(`${ind}R.hubLight(${q(n.color)});`);
        break;
      case "beep":
        out.push(`${ind}await R.beep(${jsVal(n.note as Val)}, ${jsVal(n.secs as Val)});`);
        break;
      case "wait":
        out.push(`${ind}await R.wait(${jsVal(n.secs as Val)});`);
        break;
      case "forever":
        out.push(`${ind}while (true) {`, ...jsBody(n.do ?? [], ind + "  "), `${ind}  await R.tick();`, `${ind}}`);
        break;
      case "repeat":
        out.push(`${ind}for (let i = 0, n = Number(${jsVal(n.n as Val)}); i < n; i++) {`, ...jsBody(n.do ?? [], ind + "  "), `${ind}  await R.tick();`, `${ind}}`);
        break;
      case "if":
        out.push(`${ind}if (${jsCond(n.cond!)}) {`, ...jsBody(n.do ?? [], ind + "  "), `${ind}}`);
        break;
      case "if_else":
        out.push(`${ind}if (${jsCond(n.cond!)}) {`, ...jsBody(n.do ?? [], ind + "  "), `${ind}} else {`, ...jsBody(n.else ?? [], ind + "  "), `${ind}}`);
        break;
      case "wait_until":
        out.push(`${ind}while (!${jsCond(n.cond!)}) { await R.tick(); }`);
        break;
      case "stop":
        out.push(`${ind}R.stopAll(); return;`);
        break;
    }
  }
  return out;
}

export function toSim(p: SpikeProgram): string {
  const out: string[] = [];
  for (const h of p.hats) out.push(`R.on(${JSON.stringify(h.when)}, async (R) => {`, ...jsBody(h.body, "  "), "});");
  return out.join("\n");
}

/** Which hardware the program touches, for the sim's panel and the "send to hub" check. */
export function usedPorts(p: SpikeProgram): Set<string> {
  const ports = new Set<string>();
  const walk = (nodes: Node[]) => {
    for (const n of nodes) {
      if (typeof n.port === "string") ports.add(n.port);
      if (n.t === "set_pair") String(n.pair).split("+").forEach((x) => ports.add(x));
      if (n.cond) condPorts(n.cond, ports);
      if (n.do) walk(n.do);
      if (n.else) walk(n.else);
    }
  };
  p.hats.forEach((h) => walk(h.body));
  return ports;
}
function condPorts(c: Cond, ports: Set<string>) {
  if ("port" in c) ports.add(c.port);
  if (c.k === "logic") {
    condPorts(c.a, ports);
    condPorts(c.b, ports);
  }
  if (c.k === "not") condPorts(c.a, ports);
}
