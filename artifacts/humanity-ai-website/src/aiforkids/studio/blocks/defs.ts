/**
 * Kids AI Studio — Code Blocks: the blocks themselves.
 *
 * Built on Blockly (Google, Apache-2.0), the open-source engine Scratch's own
 * blocks grew out of, with the Zelos renderer so they look and snap like
 * Scratch. This file holds three things that must agree with each other:
 *
 *   1. the block definitions and the toolbox (what a child can drag);
 *   2. the JavaScript generator (what each block does on the stage: every
 *      block becomes a call on the stage API `S`, see stage.ts);
 *   3. the conversion to and from the compact "snap script" the model writes
 *      and the server stores (snap.ts).
 *
 * Blockly is loaded only when a child opens the room (see BlocksStudio.tsx),
 * so everything here takes the loaded module as an argument rather than
 * importing it at the top.
 */
import type * as BlocklyNS from "blockly";
import type { JavascriptGenerator } from "blockly/javascript";
import { EVENT_TEXT, SNAP_BACKDROPS, SNAP_COLORS, SNAP_KEYS, SNAP_READERS, SNAP_SOUNDS, SNAP_SPRITES, type SnapBlock, type SnapCond, type SnapEvent, type SnapProgram, type SnapScript, type SnapValue } from "./snap";

export type Blockly = typeof BlocklyNS;
export type Workspace = BlocklyNS.Workspace;

/** Scratch's palette colours, so a child who has seen Scratch feels at home. */
export const PALETTE = {
  events: "#FFBF00",
  motion: "#4C97FF",
  looks: "#9966FF",
  sound: "#CF63CF",
  pen: "#0FBD8C",
  control: "#FFAB19",
  sensing: "#5CB1D6",
  operators: "#59C059",
  variables: "#FF8C1A",
} as const;

const KEY_LABELS: Record<string, string> = { space: "space", up: "up arrow", down: "down arrow", left: "left arrow", right: "right arrow", a: "a", s: "s", d: "d", w: "w" };
const READER_LABELS: Record<string, string> = { x: "x position", y: "y position", direction: "direction", size: "size", mouse_x: "mouse x", mouse_y: "mouse y", timer: "timer", costume_number: "costume #" };

/** What each block does, in kid words: shown when a block is held or hovered. */
const TIPS: Record<string, string> = {
  snap_when_flag: "Everything under this runs when you press 🏁 Go.",
  snap_when_key: "Everything under this runs each time you press that key. Click the stage first!",
  snap_when_click: "Everything under this runs when you click the sprite.",
  snap_move: "Walks the sprite forward, the way it is facing. Bigger numbers go further.",
  snap_turn: "Spins the sprite. 90 is a quarter turn, 360 is all the way round.",
  snap_goto: "Jumps straight to a spot. (0, 0) is the middle of the stage.",
  snap_glide: "Slides smoothly to a spot, taking that many seconds.",
  snap_point: "Faces a direction: 90 right, 0 up, -90 left, 180 down.",
  snap_bounce: "If the sprite touches the edge, it turns around. Put it inside a loop!",
  snap_change_xy: "Nudges the sprite sideways (x) or up and down (y).",
  snap_set_xy: "Sets just the x or the y, and leaves the other alone.",
  snap_say_for: "Shows a speech bubble for a few seconds, then it goes away.",
  snap_say: "Shows a speech bubble that stays until the sprite says something else.",
  snap_costume: "Changes what the sprite looks like.",
  snap_size_change: "Makes the sprite bigger (positive) or smaller (negative).",
  snap_size_set: "Sets the size. 100 is normal, 200 is double.",
  snap_show: "Makes the sprite visible again.",
  snap_hide: "Makes the sprite invisible. It is still there!",
  snap_note: "Plays a musical note. 60 is middle C; higher numbers are higher notes.",
  snap_sound: "Plays a sound effect right away and keeps going.",
  snap_pen: "Pen down draws a line wherever the sprite moves. Pen up stops drawing.",
  snap_pen_color: "Picks the colour the pen draws with.",
  snap_pen_clear: "Wipes every line and stamp off the stage.",
  snap_stamp: "Leaves a picture of the sprite where it stands.",
  snap_wait: "Pauses the script for that many seconds.",
  snap_repeat: "Runs the blocks inside that many times.",
  snap_forever: "Runs the blocks inside again and again until you press Stop.",
  snap_if: "Runs the blocks inside only when the question is true.",
  snap_if_else: "Runs the first blocks when the question is true, the others when it is false.",
  snap_wait_until: "Pauses until the question becomes true.",
  snap_repeat_until: "Keeps running the blocks inside until the question becomes true.",
  snap_stop: "Stops every script.",
  snap_touching: "Is the sprite touching the edge of the stage, or the mouse pointer?",
  snap_key_pressed: "Is that key being held down right now?",
  snap_mouse_down: "Is the mouse button being held down?",
  snap_reader: "A number the sprite knows: where it is, which way it faces, the timer…",
  snap_compare: "Compares two numbers and answers true or false.",
  snap_math: "Does the maths and gives the answer. mod is the remainder.",
  snap_random: "Picks a surprise number between the two.",
  snap_join: "Glues two things into one piece of text: join “Score: ” and score says Score: 5.",
  snap_logic: "and: both must be true. or: at least one must be true.",
  snap_not: "Flips true to false and false to true.",
  snap_var_get: "The value stored in this variable right now.",
  snap_var_set: "Stores a value in the variable (a score, a number of lives…).",
  snap_var_change: "Adds to the variable. Use a negative number to take away.",
};
function withTips<T extends { type: string; tooltip?: string }>(defs: T[]): T[] {
  return defs.map((d) => (d.tooltip || !TIPS[d.type] ? d : { ...d, tooltip: TIPS[d.type] }));
}

let defined = false;
let snapTheme: BlocklyNS.Theme | null = null;

/** The Scratch-coloured theme, once defineSnapBlocks has run. */
export function theme(): BlocklyNS.Theme | undefined {
  return snapTheme ?? undefined;
}

/** Registers the blocks, theme and generator once per page. Safe to call again. */
export function defineSnapBlocks(B: Blockly, gen: JavascriptGenerator, Order: typeof import("blockly/javascript").Order): void {
  if (defined) return;
  defined = true;

  B.Extensions.register("snap_hat", function (this: BlocklyNS.Block) {
    this.hat = "cap";
    // The highlight prefix goes on the statements under the hat, never on the hat itself (its code is the thread wrapper).
    (this as unknown as { suppressPrefixSuffix: boolean }).suppressPrefixSuffix = true;
  });

  const num = (name: string) => ({ type: "input_value", name });
  const bool = (name: string) => ({ type: "input_value", name, check: "Boolean" });
  const stmt = (name: string) => ({ type: "input_statement", name });
  const dd = (name: string, options: [string, string][]) => ({ type: "field_dropdown", name, options });

  B.defineBlocksWithJsonArray(withTips([
    // ---- Events --------------------------------------------------------
    { type: "snap_when_flag", message0: "when 🏁 clicked", nextStatement: null, style: "events_blocks", extensions: ["snap_hat"], tooltip: "Runs when you press the green flag." },
    { type: "snap_when_key", message0: "when %1 key pressed", args0: [dd("KEY", SNAP_KEYS.map((k) => [KEY_LABELS[k], k]))], nextStatement: null, style: "events_blocks", extensions: ["snap_hat"] },
    { type: "snap_when_click", message0: "when this sprite clicked", nextStatement: null, style: "events_blocks", extensions: ["snap_hat"] },
    // ---- Motion --------------------------------------------------------
    { type: "snap_move", message0: "move %1 steps", args0: [num("N")], previousStatement: null, nextStatement: null, style: "motion_blocks" },
    { type: "snap_turn", message0: "turn %1 %2 degrees", args0: [dd("DIR", [["↻ right", "right"], ["↺ left", "left"]]), num("N")], previousStatement: null, nextStatement: null, style: "motion_blocks" },
    { type: "snap_goto", message0: "go to x: %1 y: %2", args0: [num("X"), num("Y")], previousStatement: null, nextStatement: null, style: "motion_blocks" },
    { type: "snap_glide", message0: "glide %1 secs to x: %2 y: %3", args0: [num("SECS"), num("X"), num("Y")], previousStatement: null, nextStatement: null, style: "motion_blocks" },
    { type: "snap_point", message0: "point in direction %1", args0: [num("DIR")], previousStatement: null, nextStatement: null, style: "motion_blocks", tooltip: "90 is right, 0 is up, -90 is left, 180 is down." },
    { type: "snap_bounce", message0: "if on edge, bounce", previousStatement: null, nextStatement: null, style: "motion_blocks" },
    { type: "snap_change_xy", message0: "change %1 by %2", args0: [dd("AXIS", [["x", "x"], ["y", "y"]]), num("N")], previousStatement: null, nextStatement: null, style: "motion_blocks" },
    { type: "snap_set_xy", message0: "set %1 to %2", args0: [dd("AXIS", [["x", "x"], ["y", "y"]]), num("N")], previousStatement: null, nextStatement: null, style: "motion_blocks" },
    // ---- Looks ---------------------------------------------------------
    { type: "snap_say_for", message0: "%1 %2 for %3 seconds", args0: [dd("KIND", [["say", "say"], ["think", "think"]]), num("TEXT"), num("SECS")], previousStatement: null, nextStatement: null, style: "looks_blocks" },
    { type: "snap_say", message0: "%1 %2", args0: [dd("KIND", [["say", "say"], ["think", "think"]]), num("TEXT")], previousStatement: null, nextStatement: null, style: "looks_blocks" },
    { type: "snap_costume", message0: "switch costume to %1", args0: [dd("EMOJI", SNAP_SPRITES.map((e) => [e, e]))], previousStatement: null, nextStatement: null, style: "looks_blocks" },
    { type: "snap_size_change", message0: "change size by %1", args0: [num("N")], previousStatement: null, nextStatement: null, style: "looks_blocks" },
    { type: "snap_size_set", message0: "set size to %1 %%", args0: [num("N")], previousStatement: null, nextStatement: null, style: "looks_blocks" },
    { type: "snap_show", message0: "show", previousStatement: null, nextStatement: null, style: "looks_blocks" },
    { type: "snap_hide", message0: "hide", previousStatement: null, nextStatement: null, style: "looks_blocks" },
    // ---- Sound ---------------------------------------------------------
    { type: "snap_note", message0: "play note %1 for %2 beats", args0: [num("NOTE"), num("BEATS")], previousStatement: null, nextStatement: null, style: "sound_blocks", tooltip: "60 is middle C. Higher numbers are higher notes." },
    { type: "snap_sound", message0: "play sound %1", args0: [dd("NAME", SNAP_SOUNDS.map((s) => [s, s]))], previousStatement: null, nextStatement: null, style: "sound_blocks" },
    // ---- Pen -----------------------------------------------------------
    { type: "snap_pen", message0: "pen %1", args0: [dd("STATE", [["down", "down"], ["up", "up"]])], previousStatement: null, nextStatement: null, style: "pen_blocks" },
    { type: "snap_pen_color", message0: "set pen color to %1", args0: [dd("COLOR", SNAP_COLORS.map((c) => [c, c]))], previousStatement: null, nextStatement: null, style: "pen_blocks" },
    { type: "snap_pen_clear", message0: "erase all", previousStatement: null, nextStatement: null, style: "pen_blocks" },
    { type: "snap_stamp", message0: "stamp", previousStatement: null, nextStatement: null, style: "pen_blocks" },
    // ---- Control -------------------------------------------------------
    { type: "snap_wait", message0: "wait %1 seconds", args0: [num("SECS")], previousStatement: null, nextStatement: null, style: "control_blocks" },
    { type: "snap_repeat", message0: "repeat %1 %2", args0: [num("N"), stmt("DO")], previousStatement: null, nextStatement: null, style: "control_blocks" },
    { type: "snap_forever", message0: "forever %1", args0: [stmt("DO")], previousStatement: null, style: "control_blocks" },
    { type: "snap_if", message0: "if %1 then %2", args0: [bool("COND"), stmt("DO")], previousStatement: null, nextStatement: null, style: "control_blocks" },
    { type: "snap_if_else", message0: "if %1 then %2 else %3", args0: [bool("COND"), stmt("DO"), stmt("ELSE")], previousStatement: null, nextStatement: null, style: "control_blocks" },
    { type: "snap_wait_until", message0: "wait until %1", args0: [bool("COND")], previousStatement: null, nextStatement: null, style: "control_blocks" },
    { type: "snap_repeat_until", message0: "repeat until %1 %2", args0: [bool("COND"), stmt("DO")], previousStatement: null, nextStatement: null, style: "control_blocks" },
    { type: "snap_stop", message0: "stop all", previousStatement: null, style: "control_blocks" },
    // ---- Sensing -------------------------------------------------------
    { type: "snap_touching", message0: "touching %1 ?", args0: [dd("WHAT", [["edge", "edge"], ["mouse-pointer", "mouse"]])], output: "Boolean", style: "sensing_blocks" },
    { type: "snap_key_pressed", message0: "key %1 pressed?", args0: [dd("KEY", SNAP_KEYS.map((k) => [KEY_LABELS[k], k]))], output: "Boolean", style: "sensing_blocks" },
    { type: "snap_mouse_down", message0: "mouse down?", output: "Boolean", style: "sensing_blocks" },
    { type: "snap_reader", message0: "%1", args0: [dd("WHAT", SNAP_READERS.map((r) => [READER_LABELS[r], r]))], output: "Number", style: "sensing_blocks" },
    // ---- Operators (our own, so they read like Scratch) ----------------
    { type: "snap_compare", message0: "%1 %2 %3", args0: [num("A"), dd("OP", [["<", "<"], [">", ">"], ["=", "="]]), num("B")], output: "Boolean", style: "operators_blocks", inputsInline: true },
    { type: "snap_math", message0: "%1 %2 %3", args0: [num("A"), dd("OP", [["+", "+"], ["-", "-"], ["×", "*"], ["÷", "/"], ["mod", "mod"]]), num("B")], output: "Number", style: "operators_blocks", inputsInline: true },
    { type: "snap_random", message0: "pick random %1 to %2", args0: [num("LO"), num("HI")], output: "Number", style: "operators_blocks", inputsInline: true },
    { type: "snap_join", message0: "join %1 %2", args0: [num("A"), num("B")], output: "String", style: "operators_blocks", inputsInline: true },
    { type: "snap_logic", message0: "%1 %2 %3", args0: [bool("A"), dd("OP", [["and", "and"], ["or", "or"]]), bool("B")], output: "Boolean", style: "operators_blocks", inputsInline: true },
    { type: "snap_not", message0: "not %1", args0: [bool("A")], output: "Boolean", style: "operators_blocks" },
    // ---- Variables (ours, so the stage can show them) -------------------
    { type: "snap_var_get", message0: "%1", args0: [{ type: "field_variable", name: "VAR", variable: "score" }], output: null, style: "variables_blocks" },
    { type: "snap_var_set", message0: "set %1 to %2", args0: [{ type: "field_variable", name: "VAR", variable: "score" }, num("VALUE")], previousStatement: null, nextStatement: null, style: "variables_blocks" },
    { type: "snap_var_change", message0: "change %1 by %2", args0: [{ type: "field_variable", name: "VAR", variable: "score" }, num("BY")], previousStatement: null, nextStatement: null, style: "variables_blocks" },
  ]));

  snapTheme = B.Theme.defineTheme("snap_kids", {
    name: "snap_kids",
    base: B.Themes.Zelos,
    blockStyles: Object.fromEntries(Object.entries(PALETTE).map(([k, c]) => [`${k}_blocks`, { colourPrimary: c, colourSecondary: c, colourTertiary: shade(c, -18) }])),
    categoryStyles: Object.fromEntries(Object.entries(PALETTE).map(([k, c]) => [`${k}_category`, { colour: c }])),
    componentStyles: { workspaceBackgroundColour: "#f8fafc", toolboxBackgroundColour: "#ffffff", flyoutBackgroundColour: "#f1f5f9", flyoutOpacity: 1, scrollbarColour: "#cbd5e1" },
    fontStyle: { family: "ui-rounded, 'Nunito', system-ui, sans-serif", weight: "700", size: 11 },
  });

  /* ---- JavaScript generator: every block is a call on the stage API S ---- */
  gen.addReservedWords("S");
  // Every statement first tells the stage which block is running, so the editor can light it up (and slow motion can pause there).
  gen.STATEMENT_PREFIX = "await S.hl(%1);\n";
  const v = (b: BlocklyNS.Block, name: string, fallback = "0") => gen.valueToCode(b, name, Order.NONE) || fallback;
  const c = (b: BlocklyNS.Block, name: string) => gen.valueToCode(b, name, Order.NONE) || "false";
  const body = (b: BlocklyNS.Block, name: string) => gen.statementToCode(b, name);
  const varName = (b: BlocklyNS.Block) => {
    const f = b.getField("VAR") as unknown as { getVariable?: () => { getName?: () => string; name?: string } | null; getText: () => string } | null;
    const model = f?.getVariable?.();
    return gen.quote_(model?.getName?.() ?? model?.name ?? f?.getText() ?? "score");
  };

  // Hat blocks collect the stack under them themselves, so scrub_ must not append it again.
  const hat = (event: string) => (b: BlocklyNS.Block) => {
    const next = b.getNextBlock();
    const stack = next ? String(gen.blockToCode(next)) : "";
    // Each thread gets its own copy of the API (the parameter shadows the registrar), so a stop sign reaches it.
    return `S.on(${gen.quote_(event)}, async (S) => {\n${gen.prefixLines(stack, gen.INDENT)}});\n`;
  };
  const scrub = gen.scrub_.bind(gen);
  gen.scrub_ = (b, code, thisOnly) => (b.type.startsWith("snap_when_") ? code : scrub(b, code, thisOnly));

  gen.forBlock.snap_when_flag = hat("start");
  gen.forBlock.snap_when_click = hat("click");
  gen.forBlock.snap_when_key = (b) => hat(`key:${b.getFieldValue("KEY")}`)(b);

  gen.forBlock.snap_move = (b) => `await S.move(${v(b, "N")});\n`;
  gen.forBlock.snap_turn = (b) => `await S.turn(${b.getFieldValue("DIR") === "left" ? "-" : ""}(${v(b, "N")}));\n`;
  gen.forBlock.snap_goto = (b) => `await S.goto(${v(b, "X")}, ${v(b, "Y")});\n`;
  gen.forBlock.snap_glide = (b) => `await S.glide(${v(b, "SECS", "1")}, ${v(b, "X")}, ${v(b, "Y")});\n`;
  gen.forBlock.snap_point = (b) => `await S.point(${v(b, "DIR", "90")});\n`;
  gen.forBlock.snap_bounce = () => `await S.bounce();\n`;
  gen.forBlock.snap_change_xy = (b) => `await S.changeXY(${gen.quote_(b.getFieldValue("AXIS"))}, ${v(b, "N")});\n`;
  gen.forBlock.snap_set_xy = (b) => `await S.setXY(${gen.quote_(b.getFieldValue("AXIS"))}, ${v(b, "N")});\n`;
  gen.forBlock.snap_say_for = (b) => `await S.say(${v(b, "TEXT", '""')}, ${v(b, "SECS", "2")}, ${gen.quote_(b.getFieldValue("KIND"))});\n`;
  gen.forBlock.snap_say = (b) => `await S.say(${v(b, "TEXT", '""')}, 0, ${gen.quote_(b.getFieldValue("KIND"))});\n`;
  gen.forBlock.snap_costume = (b) => `await S.costume(${gen.quote_(b.getFieldValue("EMOJI"))});\n`;
  gen.forBlock.snap_size_change = (b) => `await S.sizeChange(${v(b, "N")});\n`;
  gen.forBlock.snap_size_set = (b) => `await S.sizeSet(${v(b, "N", "100")});\n`;
  gen.forBlock.snap_show = () => `await S.visible(true);\n`;
  gen.forBlock.snap_hide = () => `await S.visible(false);\n`;
  gen.forBlock.snap_note = (b) => `await S.note(${v(b, "NOTE", "60")}, ${v(b, "BEATS", "0.5")});\n`;
  gen.forBlock.snap_sound = (b) => `S.sound(${gen.quote_(b.getFieldValue("NAME"))});\n`;
  gen.forBlock.snap_pen = (b) => `S.pen(${b.getFieldValue("STATE") === "down"});\n`;
  gen.forBlock.snap_pen_color = (b) => `S.penColor(${gen.quote_(b.getFieldValue("COLOR"))});\n`;
  gen.forBlock.snap_pen_clear = () => `S.penClear();\n`;
  gen.forBlock.snap_stamp = () => `S.stamp();\n`;
  gen.forBlock.snap_wait = (b) => `await S.wait(${v(b, "SECS", "1")});\n`;
  gen.forBlock.snap_repeat = (b) => `for (let i = 0, n = Number(${v(b, "N", "10")}); i < n; i++) {\n${body(b, "DO")}${gen.INDENT}await S.tick();\n}\n`;
  gen.forBlock.snap_forever = (b) => `while (true) {\n${body(b, "DO")}${gen.INDENT}await S.tick();\n}\n`;
  gen.forBlock.snap_if = (b) => `if (${c(b, "COND")}) {\n${body(b, "DO")}}\n`;
  gen.forBlock.snap_if_else = (b) => `if (${c(b, "COND")}) {\n${body(b, "DO")}} else {\n${body(b, "ELSE")}}\n`;
  gen.forBlock.snap_wait_until = (b) => `while (!(${c(b, "COND")})) {\n${gen.INDENT}await S.tick();\n}\n`;
  gen.forBlock.snap_repeat_until = (b) => `while (!(${c(b, "COND")})) {\n${body(b, "DO")}${gen.INDENT}await S.tick();\n}\n`;
  gen.forBlock.snap_stop = () => `S.stopAll();\nreturn;\n`;
  gen.forBlock.snap_touching = (b) => [`S.touching(${gen.quote_(b.getFieldValue("WHAT"))})`, Order.FUNCTION_CALL];
  gen.forBlock.snap_key_pressed = (b) => [`S.keyDown(${gen.quote_(b.getFieldValue("KEY"))})`, Order.FUNCTION_CALL];
  gen.forBlock.snap_mouse_down = () => [`S.mouseDown()`, Order.FUNCTION_CALL];
  gen.forBlock.snap_reader = (b) => [`S.get(${gen.quote_(b.getFieldValue("WHAT"))})`, Order.FUNCTION_CALL];
  gen.forBlock.snap_compare = (b) => {
    const op = b.getFieldValue("OP");
    return [`S.cmp(${gen.quote_(op)}, ${v(b, "A")}, ${v(b, "B")})`, Order.FUNCTION_CALL];
  };
  gen.forBlock.snap_math = (b) => [`S.math(${gen.quote_(b.getFieldValue("OP"))}, ${v(b, "A")}, ${v(b, "B")})`, Order.FUNCTION_CALL];
  gen.forBlock.snap_random = (b) => [`S.random(${v(b, "LO", "1")}, ${v(b, "HI", "10")})`, Order.FUNCTION_CALL];
  gen.forBlock.snap_join = (b) => [`S.join(${v(b, "A", '""')}, ${v(b, "B", '""')})`, Order.FUNCTION_CALL];
  gen.forBlock.snap_logic = (b) => [b.getFieldValue("OP") === "and" ? `(${c(b, "A")} && ${c(b, "B")})` : `(${c(b, "A")} || ${c(b, "B")})`, Order.ATOMIC];
  gen.forBlock.snap_not = (b) => [`!(${c(b, "A")})`, Order.LOGICAL_NOT];
  gen.forBlock.snap_var_get = (b) => [`S.v(${varName(b)})`, Order.FUNCTION_CALL];
  gen.forBlock.snap_var_set = (b) => `S.setV(${varName(b)}, ${v(b, "VALUE")});\n`;
  gen.forBlock.snap_var_change = (b) => `S.changeV(${varName(b)}, ${v(b, "BY", "1")});\n`;
}

function shade(hex: string, amount: number): string {
  const n = parseInt(hex.slice(1), 16);
  const ch = (x: number) => Math.max(0, Math.min(255, x + amount));
  return `#${[ch(n >> 16), ch((n >> 8) & 255), ch(n & 255)].map((x) => x.toString(16).padStart(2, "0")).join("")}`;
}

/* ------------------------------------------------------------------ *
 * Toolbox
 * ------------------------------------------------------------------ */

const shadowNum = (value: number) => ({ shadow: { type: "math_number", fields: { NUM: value } } });
const shadowText = (value: string) => ({ shadow: { type: "text", fields: { TEXT: value } } });
const block = (type: string, inputs?: Record<string, unknown>, fields?: Record<string, unknown>) => ({ kind: "block", type, ...(inputs ? { inputs } : {}), ...(fields ? { fields } : {}) });

export const TOOLBOX = {
  kind: "categoryToolbox",
  contents: [
    { kind: "category", name: "Events", categorystyle: "events_category", contents: [block("snap_when_flag"), block("snap_when_key"), block("snap_when_click")] },
    {
      kind: "category",
      name: "Motion",
      categorystyle: "motion_category",
      contents: [
        block("snap_move", { N: shadowNum(10) }),
        block("snap_turn", { N: shadowNum(15) }),
        block("snap_goto", { X: shadowNum(0), Y: shadowNum(0) }),
        block("snap_glide", { SECS: shadowNum(1), X: shadowNum(0), Y: shadowNum(0) }),
        block("snap_point", { DIR: shadowNum(90) }),
        block("snap_bounce"),
        block("snap_change_xy", { N: shadowNum(10) }),
        block("snap_set_xy", { N: shadowNum(0) }),
      ],
    },
    {
      kind: "category",
      name: "Looks",
      categorystyle: "looks_category",
      contents: [
        block("snap_say_for", { TEXT: shadowText("Hello!"), SECS: shadowNum(2) }),
        block("snap_say", { TEXT: shadowText("Hello!") }),
        block("snap_costume"),
        block("snap_size_change", { N: shadowNum(10) }),
        block("snap_size_set", { N: shadowNum(100) }),
        block("snap_show"),
        block("snap_hide"),
      ],
    },
    { kind: "category", name: "Sound", categorystyle: "sound_category", contents: [block("snap_note", { NOTE: shadowNum(60), BEATS: shadowNum(0.5) }), block("snap_sound")] },
    { kind: "category", name: "Pen", categorystyle: "pen_category", contents: [block("snap_pen"), block("snap_pen_color"), block("snap_pen_clear"), block("snap_stamp")] },
    {
      kind: "category",
      name: "Control",
      categorystyle: "control_category",
      contents: [
        block("snap_wait", { SECS: shadowNum(1) }),
        block("snap_repeat", { N: shadowNum(10) }),
        block("snap_forever"),
        block("snap_if"),
        block("snap_if_else"),
        block("snap_wait_until"),
        block("snap_repeat_until"),
        block("snap_stop"),
      ],
    },
    { kind: "category", name: "Sensing", categorystyle: "sensing_category", contents: [block("snap_touching"), block("snap_key_pressed"), block("snap_mouse_down"), block("snap_reader")] },
    {
      kind: "category",
      name: "Operators",
      categorystyle: "operators_category",
      contents: [
        block("snap_math", { A: shadowNum(1), B: shadowNum(1) }),
        block("snap_random", { LO: shadowNum(1), HI: shadowNum(10) }),
        block("snap_join", { A: shadowText("apple "), B: shadowText("banana") }),
        block("snap_compare", { A: shadowNum(1), B: shadowNum(10) }),
        block("snap_logic"),
        block("snap_not"),
      ],
    },
    { kind: "category", name: "Variables", categorystyle: "variables_category", custom: "VARIABLE" },
  ],
};

/** The first four drawers: enough for a first program, nothing to get lost in. "More blocks" opens the rest. */
export const TOOLBOX_EASY = { kind: "categoryToolbox", contents: TOOLBOX.contents.filter((c) => ["Events", "Motion", "Looks", "Control"].includes((c as { name?: string }).name ?? "")) };

/** The Variables flyout: ours instead of Blockly's stock blocks, so the stage can show the values. */
export function variablesFlyout(B: Blockly, ws: BlocklyNS.WorkspaceSvg): Element[] {
  const out: Element[] = [];
  const button = document.createElement("button");
  button.setAttribute("text", "Make a variable");
  button.setAttribute("callbackKey", "CREATE_VARIABLE");
  out.push(button);
  const vars = ws.getVariableMap().getAllVariables();
  if (!vars.length) return out;
  const first = vars[0];
  const mk = (type: string, inner = "") => {
    const el = B.utils.xml.textToDom(`<xml><block type="${type}"><field name="VAR" id="${first.getId()}">${esc(first.getName())}</field>${inner}</block></xml>`).firstElementChild!;
    return el;
  };
  out.push(mk("snap_var_set", '<value name="VALUE"><shadow type="math_number"><field name="NUM">0</field></shadow></value>'));
  out.push(mk("snap_var_change", '<value name="BY"><shadow type="math_number"><field name="NUM">1</field></shadow></value>'));
  for (const vm of vars) {
    out.push(B.utils.xml.textToDom(`<xml><block type="snap_var_get"><field name="VAR" id="${vm.getId()}">${esc(vm.getName())}</field></block></xml>`).firstElementChild!);
  }
  return out;
}

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
}

/* ------------------------------------------------------------------ *
 * snap script → Blockly workspace state
 * ------------------------------------------------------------------ */

type State = Record<string, unknown>;
type Vars = Map<string, string>;

function varId(vars: Vars, name: string): string {
  const key = name.trim() || "score";
  if (!vars.has(key)) vars.set(key, `v_${key.replace(/[^a-zA-Z0-9]/g, "_")}_${vars.size}`);
  return vars.get(key)!;
}

/** The reporter block for a value object (a reader, a random pick, a variable, maths, a join), or undefined for a plain number or string. */
function valueBlock(v: unknown, vars: Vars): State | undefined {
  if (!v || typeof v !== "object") return undefined;
  const o = v as Exclude<SnapValue, number | string>;
  switch (o.v) {
    case "reader":
      return { type: "snap_reader", fields: { WHAT: o.what } };
    case "random":
      return { type: "snap_random", inputs: { LO: valueState(o.lo, vars, 1), HI: valueState(o.hi, vars, 10) } };
    case "var":
      return { type: "snap_var_get", fields: { VAR: { id: varId(vars, o.name) } } };
    case "math":
      return { type: "snap_math", fields: { OP: o.op }, inputs: { A: valueState(o.a, vars), B: valueState(o.b, vars) } };
    case "join":
      return { type: "snap_join", inputs: { A: textState(o.a, vars), B: textState(o.b, vars) } };
    default:
      return undefined;
  }
}

function valueState(v: unknown, vars: Vars, fallback = 0): State {
  if (typeof v === "number") return { shadow: { type: "math_number", fields: { NUM: v } } };
  if (typeof v === "string") {
    const n = Number(v);
    return v.trim() !== "" && Number.isFinite(n) ? { shadow: { type: "math_number", fields: { NUM: n } } } : { shadow: { type: "text", fields: { TEXT: v } } };
  }
  const shadow = { type: "math_number", fields: { NUM: fallback } };
  const block = valueBlock(v, vars);
  return block ? { shadow, block } : { shadow };
}

/** A text slot (say, think, join): a string stays text; a value object (a variable, a join) sits over an empty text shadow. */
function textState(v: unknown, vars: Vars): State {
  if (typeof v === "number") return { shadow: { type: "text", fields: { TEXT: String(v) } } };
  if (typeof v === "string") return { shadow: { type: "text", fields: { TEXT: v } } };
  const block = valueBlock(v, vars);
  return block ? { shadow: { type: "text", fields: { TEXT: "" } }, block } : { shadow: { type: "text", fields: { TEXT: "Hello!" } } };
}

function condState(c: unknown, vars: Vars): State | undefined {
  if (!c || typeof c !== "object") return undefined;
  const o = c as SnapCond;
  switch (o.c) {
    case "touching_edge":
      return { block: { type: "snap_touching", fields: { WHAT: "edge" } } };
    case "touching_mouse":
      return { block: { type: "snap_touching", fields: { WHAT: "mouse" } } };
    case "mouse_down":
      return { block: { type: "snap_mouse_down" } };
    case "key":
      return { block: { type: "snap_key_pressed", fields: { KEY: o.key } } };
    case "compare":
      return { block: { type: "snap_compare", fields: { OP: o.op }, inputs: { A: valueState(o.a, vars), B: valueState(o.b, vars) } } };
    case "and":
    case "or":
      return { block: { type: "snap_logic", fields: { OP: o.c }, inputs: { A: condState(o.a, vars), B: condState(o.b, vars) } } };
    case "not":
      return { block: { type: "snap_not", inputs: { A: condState(o.a, vars) } } };
    default:
      return undefined;
  }
}

function stackState(stack: SnapBlock[], vars: Vars): State | undefined {
  let head: State | undefined;
  let tail: State | undefined;
  for (const b of stack) {
    const s = blockState(b, vars);
    if (!s) continue;
    if (!head) head = tail = s;
    else {
      tail!.next = { block: s };
      tail = s;
    }
  }
  return head;
}

function blockState(b: SnapBlock, vars: Vars): State | undefined {
  const inner = (key: string) => {
    const s = stackState(Array.isArray(b[key]) ? (b[key] as SnapBlock[]) : [], vars);
    return s ? { block: s } : undefined;
  };
  switch (b.b) {
    case "move":
      return { type: "snap_move", inputs: { N: valueState(b.n, vars, 10) } };
    case "turn_right":
      return { type: "snap_turn", fields: { DIR: "right" }, inputs: { N: valueState(b.n, vars, 15) } };
    case "turn_left":
      return { type: "snap_turn", fields: { DIR: "left" }, inputs: { N: valueState(b.n, vars, 15) } };
    case "goto":
      return { type: "snap_goto", inputs: { X: valueState(b.x, vars), Y: valueState(b.y, vars) } };
    case "glide":
      return { type: "snap_glide", inputs: { SECS: valueState(b.secs, vars, 1), X: valueState(b.x, vars), Y: valueState(b.y, vars) } };
    case "point":
      return { type: "snap_point", inputs: { DIR: valueState(b.dir, vars, 90) } };
    case "bounce":
      return { type: "snap_bounce" };
    case "change_x":
      return { type: "snap_change_xy", fields: { AXIS: "x" }, inputs: { N: valueState(b.n, vars, 10) } };
    case "change_y":
      return { type: "snap_change_xy", fields: { AXIS: "y" }, inputs: { N: valueState(b.n, vars, 10) } };
    case "set_x":
      return { type: "snap_set_xy", fields: { AXIS: "x" }, inputs: { N: valueState(b.n, vars) } };
    case "set_y":
      return { type: "snap_set_xy", fields: { AXIS: "y" }, inputs: { N: valueState(b.n, vars) } };
    case "say":
    case "think":
      return Number(b.secs) > 0
        ? { type: "snap_say_for", fields: { KIND: b.b }, inputs: { TEXT: textState(b.text, vars), SECS: valueState(b.secs, vars, 2) } }
        : { type: "snap_say", fields: { KIND: b.b }, inputs: { TEXT: textState(b.text, vars) } };
    case "costume":
      return { type: "snap_costume", fields: { EMOJI: (SNAP_SPRITES as readonly string[]).includes(String(b.emoji)) ? String(b.emoji) : "🐱" } };
    case "size_change":
      return { type: "snap_size_change", inputs: { N: valueState(b.n, vars, 10) } };
    case "size_set":
      return { type: "snap_size_set", inputs: { N: valueState(b.n, vars, 100) } };
    case "show":
      return { type: "snap_show" };
    case "hide":
      return { type: "snap_hide" };
    case "note":
      return { type: "snap_note", inputs: { NOTE: valueState(b.note, vars, 60), BEATS: valueState(b.beats, vars, 0.5) } };
    case "sound":
      return { type: "snap_sound", fields: { NAME: (SNAP_SOUNDS as readonly string[]).includes(String(b.name)) ? String(b.name) : "pop" } };
    case "pen_down":
      return { type: "snap_pen", fields: { STATE: "down" } };
    case "pen_up":
      return { type: "snap_pen", fields: { STATE: "up" } };
    case "pen_color":
      return { type: "snap_pen_color", fields: { COLOR: (SNAP_COLORS as readonly string[]).includes(String(b.color)) ? String(b.color) : "blue" } };
    case "pen_clear":
      return { type: "snap_pen_clear" };
    case "stamp":
      return { type: "snap_stamp" };
    case "wait":
      return { type: "snap_wait", inputs: { SECS: valueState(b.secs, vars, 1) } };
    case "repeat":
      return { type: "snap_repeat", inputs: { N: valueState(b.n, vars, 10), DO: inner("do") } };
    case "forever":
      return { type: "snap_forever", inputs: { DO: inner("do") } };
    case "if":
      return { type: "snap_if", inputs: { COND: condState(b.cond, vars), DO: inner("do") } };
    case "if_else":
      return { type: "snap_if_else", inputs: { COND: condState(b.cond, vars), DO: inner("do"), ELSE: inner("else") } };
    case "wait_until":
      return { type: "snap_wait_until", inputs: { COND: condState(b.cond, vars) } };
    case "repeat_until":
      return { type: "snap_repeat_until", inputs: { COND: condState(b.cond, vars), DO: inner("do") } };
    case "stop":
      return { type: "snap_stop" };
    case "set_var":
      return { type: "snap_var_set", fields: { VAR: { id: varId(vars, String(b.name ?? "score")) } }, inputs: { VALUE: valueState(b.value, vars) } };
    case "change_var":
      return { type: "snap_var_change", fields: { VAR: { id: varId(vars, String(b.name ?? "score")) } }, inputs: { BY: valueState(b.by, vars, 1) } };
    default:
      return undefined;
  }
}

/** Builds the state Blockly's serialization loads: one stack per script, laid out in a column. */
export function snapToState(p: SnapProgram): State {
  const vars: Vars = new Map();
  const blocks: State[] = [];
  let y = 20;
  for (const s of p.scripts) {
    const hatType = s.when === "start" ? "snap_when_flag" : s.when === "click" ? "snap_when_click" : "snap_when_key";
    const hat: State = { type: hatType, x: 20, y, ...(hatType === "snap_when_key" ? { fields: { KEY: s.when.slice(4) } } : {}) };
    const stack = stackState(s.do, vars);
    if (stack) hat.next = { block: stack };
    blocks.push(hat);
    y += 60 + 34 * countBlocks(s.do);
  }
  return { blocks: { languageVersion: 0, blocks }, variables: [...vars.entries()].map(([name, id]) => ({ name, id })) };
}

function countBlocks(stack: SnapBlock[]): number {
  let n = 0;
  for (const b of stack) {
    n += 1;
    if (Array.isArray(b.do)) n += countBlocks(b.do as SnapBlock[]);
    if (Array.isArray(b.else)) n += countBlocks(b.else as SnapBlock[]);
  }
  return n;
}

/* ------------------------------------------------------------------ *
 * Blockly workspace → snap script (for the helper, saving and sharing)
 * ------------------------------------------------------------------ */

function readValue(b: BlocklyNS.Block | null, fallback: SnapValue = 0): SnapValue {
  if (!b) return fallback;
  switch (b.type) {
    case "math_number":
      return Number(b.getFieldValue("NUM")) || 0;
    case "text":
      return String(b.getFieldValue("TEXT") ?? "");
    case "snap_reader":
      return { v: "reader", what: b.getFieldValue("WHAT") };
    case "snap_random":
      return { v: "random", lo: readValue(b.getInputTargetBlock("LO"), 1), hi: readValue(b.getInputTargetBlock("HI"), 10) };
    case "snap_var_get":
      return { v: "var", name: fieldVarName(b) };
    case "snap_math":
      return { v: "math", op: b.getFieldValue("OP"), a: readValue(b.getInputTargetBlock("A")), b: readValue(b.getInputTargetBlock("B")) };
    case "snap_join":
      return { v: "join", a: readValue(b.getInputTargetBlock("A"), ""), b: readValue(b.getInputTargetBlock("B"), "") };
    default:
      return fallback;
  }
}

function fieldVarName(b: BlocklyNS.Block): string {
  const f = b.getField("VAR") as unknown as { getVariable?: () => { getName?: () => string; name?: string } | null; getText: () => string } | null;
  const m = f?.getVariable?.();
  return m?.getName?.() ?? m?.name ?? f?.getText() ?? "score";
}

function readCond(b: BlocklyNS.Block | null): SnapCond {
  if (!b) return { c: "touching_edge" };
  switch (b.type) {
    case "snap_touching":
      return b.getFieldValue("WHAT") === "mouse" ? { c: "touching_mouse" } : { c: "touching_edge" };
    case "snap_key_pressed":
      return { c: "key", key: b.getFieldValue("KEY") };
    case "snap_mouse_down":
      return { c: "mouse_down" };
    case "snap_compare":
      return { c: "compare", op: b.getFieldValue("OP"), a: readValue(b.getInputTargetBlock("A")), b: readValue(b.getInputTargetBlock("B")) };
    case "snap_logic":
      return { c: b.getFieldValue("OP") === "and" ? "and" : "or", a: readCond(b.getInputTargetBlock("A")), b: readCond(b.getInputTargetBlock("B")) };
    case "snap_not":
      return { c: "not", a: readCond(b.getInputTargetBlock("A")) };
    default:
      return { c: "touching_edge" };
  }
}

function readStack(first: BlocklyNS.Block | null): SnapBlock[] {
  const out: SnapBlock[] = [];
  for (let b = first; b; b = b.getNextBlock()) {
    const s = readBlock(b);
    if (s) out.push(s);
  }
  return out;
}

function readBlock(b: BlocklyNS.Block): SnapBlock | null {
  const val = (name: string, fallback: SnapValue = 0) => readValue(b.getInputTargetBlock(name), fallback);
  const inner = (name: string) => readStack(b.getInputTargetBlock(name));
  switch (b.type) {
    case "snap_move":
      return { b: "move", n: val("N", 10) };
    case "snap_turn":
      return { b: b.getFieldValue("DIR") === "left" ? "turn_left" : "turn_right", n: val("N", 15) };
    case "snap_goto":
      return { b: "goto", x: val("X"), y: val("Y") };
    case "snap_glide":
      return { b: "glide", secs: val("SECS", 1), x: val("X"), y: val("Y") };
    case "snap_point":
      return { b: "point", dir: val("DIR", 90) };
    case "snap_bounce":
      return { b: "bounce" };
    case "snap_change_xy":
      return { b: b.getFieldValue("AXIS") === "y" ? "change_y" : "change_x", n: val("N", 10) };
    case "snap_set_xy":
      return { b: b.getFieldValue("AXIS") === "y" ? "set_y" : "set_x", n: val("N") };
    case "snap_say_for":
      return { b: b.getFieldValue("KIND") === "think" ? "think" : "say", text: val("TEXT", "Hello!"), secs: val("SECS", 2) };
    case "snap_say":
      return { b: b.getFieldValue("KIND") === "think" ? "think" : "say", text: val("TEXT", "Hello!"), secs: 0 };
    case "snap_costume":
      return { b: "costume", emoji: b.getFieldValue("EMOJI") };
    case "snap_size_change":
      return { b: "size_change", n: val("N", 10) };
    case "snap_size_set":
      return { b: "size_set", n: val("N", 100) };
    case "snap_show":
      return { b: "show" };
    case "snap_hide":
      return { b: "hide" };
    case "snap_note":
      return { b: "note", note: val("NOTE", 60), beats: val("BEATS", 0.5) };
    case "snap_sound":
      return { b: "sound", name: b.getFieldValue("NAME") };
    case "snap_pen":
      return { b: b.getFieldValue("STATE") === "down" ? "pen_down" : "pen_up" };
    case "snap_pen_color":
      return { b: "pen_color", color: b.getFieldValue("COLOR") };
    case "snap_pen_clear":
      return { b: "pen_clear" };
    case "snap_stamp":
      return { b: "stamp" };
    case "snap_wait":
      return { b: "wait", secs: val("SECS", 1) };
    case "snap_repeat":
      return { b: "repeat", n: val("N", 10), do: inner("DO") };
    case "snap_forever":
      return { b: "forever", do: inner("DO") };
    case "snap_if":
      return { b: "if", cond: readCond(b.getInputTargetBlock("COND")), do: inner("DO") };
    case "snap_if_else":
      return { b: "if_else", cond: readCond(b.getInputTargetBlock("COND")), do: inner("DO"), else: inner("ELSE") };
    case "snap_wait_until":
      return { b: "wait_until", cond: readCond(b.getInputTargetBlock("COND")) };
    case "snap_repeat_until":
      return { b: "repeat_until", cond: readCond(b.getInputTargetBlock("COND")), do: inner("DO") };
    case "snap_stop":
      return { b: "stop" };
    case "snap_var_set":
      return { b: "set_var", name: fieldVarName(b), value: val("VALUE") };
    case "snap_var_change":
      return { b: "change_var", name: fieldVarName(b), by: val("BY", 1) };
    default:
      return null;
  }
}

/** One block (not its neighbours) as a snap block, for "what does this do?". Null for hats, values and conditions. */
export function readOne(b: BlocklyNS.Block): SnapBlock | null {
  const one = readBlock(b);
  if (!one) return null;
  // The block alone: its own fields, not the stacks inside it.
  const { do: _d, else: _e, ...rest } = one;
  return rest as SnapBlock;
}

/** The scripts on the workspace, hat by hat. Loose blocks with no hat are left out, as Scratch does when it runs. */
export function stateToSnap(ws: Workspace, base: Pick<SnapProgram, "title" | "sprite" | "backdrop" | "challenge" | "about" | "levels">): SnapProgram {
  const scripts: SnapScript[] = [];
  for (const top of ws.getTopBlocks(true)) {
    let when: SnapEvent | null = null;
    if (top.type === "snap_when_flag") when = "start";
    else if (top.type === "snap_when_click") when = "click";
    else if (top.type === "snap_when_key") when = `key:${top.getFieldValue("KEY")}` as SnapEvent;
    if (!when || !(when in EVENT_TEXT)) continue;
    scripts.push({ when, do: readStack(top.getNextBlock()) });
  }
  return { ...base, scripts };
}

export { SNAP_BACKDROPS };
