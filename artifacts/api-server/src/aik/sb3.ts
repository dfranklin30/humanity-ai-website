/**
 * Kids AI Studio — Code Blocks → a real Scratch 3 project (.sb3).
 *
 * The Code Blocks room runs on Blockly, but every block in it has a twin in
 * Scratch 3. This file writes the child's program as a Scratch project file:
 * a zip with project.json, one costume per emoji the program uses and one
 * backdrop. The file opens in the Scratch 3 editor (scratch.mit.edu → File →
 * Load from your computer, or the Scratch desktop app) with the same scripts
 * in the same colours, so what a child built here keeps growing in Scratch.
 *
 * Reference: https://en.scratch-wiki.info/wiki/Scratch_File_Format
 *
 * Costumes are SVGs with the emoji as text, which Scratch renders with the
 * computer's own emoji font; a pale disc behind it keeps the sprite visible
 * even on a machine without colour emoji.
 */
import { createHash } from "node:crypto";
import { zipStore } from "./export";
import type { SnapBlock, SnapCond, SnapProgram, SnapScript, SnapValue } from "./snap";

type Input = unknown[];
type Sb3Block = { opcode: string; next: string | null; parent: string | null; inputs: Record<string, Input>; fields: Record<string, [string, string | null]>; shadow: boolean; topLevel: boolean; x?: number; y?: number; mutation?: Record<string, unknown> };

const KEY_NAME: Record<string, string> = { space: "space", up: "up arrow", down: "down arrow", left: "left arrow", right: "right arrow", a: "a", s: "s", d: "d", w: "w" };
const PEN_COLORS: Record<string, string> = { red: "#ef4444", orange: "#f97316", yellow: "#facc15", green: "#22c55e", blue: "#3b82f6", purple: "#8b5cf6", pink: "#ec4899", black: "#0f172a", white: "#ffffff" };
/** Our sound effects as Scratch music-extension drums (the closest thing that needs no audio file). */
const SOUND_DRUM: Record<string, string> = { pop: "5", boing: "10", ding: "7", whoosh: "4", drum: "2", laser: "13", tada: "8" };

const BACKDROP_SVG: Record<string, string> = {
  plain: `<rect width="480" height="360" fill="#ffffff"/>`,
  grass: `<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#bae6fd"/><stop offset="0.7" stop-color="#e0f2fe"/></linearGradient></defs><rect width="480" height="360" fill="url(#g)"/><rect y="259" width="480" height="101" fill="#86efac"/><rect y="259" width="480" height="6" fill="#4ade80"/><circle cx="420" cy="50" r="28" fill="#fde047"/>`,
  space: `<rect width="480" height="360" fill="#0b1035"/><circle cx="70" cy="60" r="22" fill="#c4b5fd"/>${Array.from({ length: 40 }, (_, i) => `<circle cx="${(i * 97) % 480}" cy="${(i * 53) % 360}" r="${i % 5 === 0 ? 2 : 1}" fill="#fff" opacity="0.8"/>`).join("")}`,
  ocean: `<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#67e8f9"/><stop offset="1" stop-color="#0e7490"/></linearGradient></defs><rect width="480" height="360" fill="url(#g)"/>`,
  night: `<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1e1b4b"/><stop offset="1" stop-color="#312e81"/></linearGradient></defs><rect width="480" height="360" fill="url(#g)"/><circle cx="400" cy="70" r="30" fill="#fef3c7"/><circle cx="412" cy="62" r="26" fill="#1e1b4b"/>${Array.from({ length: 8 }, (_, i) => `<rect x="${i * 64}" y="${320 - (i % 3) * 30}" width="50" height="120" fill="#0f172a"/>`).join("")}`,
  city: `<rect width="480" height="360" fill="#dbeafe"/>${Array.from({ length: 10 }, (_, i) => `<rect x="${i * 50 - 10}" y="${360 - (90 + ((i * 37) % 120))}" width="44" height="${90 + ((i * 37) % 120)}" fill="${["#94a3b8", "#64748b", "#cbd5e1"][i % 3]}"/>`).join("")}<rect y="346" width="480" height="14" fill="#334155"/>`,
  candy: `<rect width="480" height="360" fill="#fce7f3"/>${Array.from({ length: 12 }, (_, i) => `<circle cx="${(i * 83) % 480}" cy="${(i * 131) % 360}" r="${18 + (i % 4) * 8}" fill="#f9a8d4"/>`).join("")}<rect y="330" width="480" height="30" fill="#a7f3d0"/>`,
};

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function costumeSvg(emoji: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 96 96"><circle cx="48" cy="48" r="44" fill="#f1f5f9" fill-opacity="0.6"/><text x="48" y="50" font-size="60" text-anchor="middle" dominant-baseline="central" font-family="'Apple Color Emoji','Segoe UI Emoji','Noto Color Emoji',sans-serif">${esc(emoji)}</text></svg>`;
}

function backdropSvg(name: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="360" viewBox="0 0 480 360">${BACKDROP_SVG[name] ?? BACKDROP_SVG.plain}</svg>`;
}

function md5(bytes: Buffer): string {
  return createHash("md5").update(bytes).digest("hex");
}

/** Builds the Scratch project. Returns the .sb3 bytes. */
export function snapToSb3(p: SnapProgram): Buffer {
  const blocks: Record<string, Sb3Block> = {};
  const variables: Record<string, [string, number]> = {};
  let n = 0;
  const id = () => `b${(n++).toString(36)}`;
  const varId = (name: string) => {
    const key = name.trim() || "score";
    const existing = Object.entries(variables).find(([, [nm]]) => nm === key);
    if (existing) return existing[0];
    const vid = `v${Object.keys(variables).length}`;
    variables[vid] = [key, 0];
    return vid;
  };
  const costumes = new Set<string>([p.sprite]);

  const add = (opcode: string, parent: string | null, extra: Partial<Sb3Block> = {}): string => {
    const bid = id();
    blocks[bid] = { opcode, next: null, parent, inputs: {}, fields: {}, shadow: false, topLevel: parent === null, ...extra };
    return bid;
  };
  /** A dropdown shadow block (key menus, costume menus, touching menus…). */
  const menu = (opcode: string, parent: string, field: string, value: string): Input => {
    const bid = add(opcode, parent, { shadow: true });
    blocks[bid].fields[field] = [value, null];
    return [1, bid];
  };

  const num = (v: SnapValue, parent: string, kind = 4): Input => {
    if (typeof v === "number" || typeof v === "string") return [1, [kind, String(v)]];
    const rid = value(v, parent);
    return rid ? [3, rid, [kind, "0"]] : [1, [kind, "0"]];
  };
  const str = (v: SnapValue, parent: string): Input => {
    if (typeof v === "number" || typeof v === "string") return [1, [10, String(v)]];
    const rid = value(v, parent);
    return rid ? [3, rid, [10, ""]] : [1, [10, ""]];
  };
  /**
   * A reporter for a value object: a block id, or for a variable its primitive
   * form [12, name, id], which sits in an input exactly where a block id would.
   */
  const value = (v: SnapValue, parent: string): string | Input | null => {
    if (typeof v !== "object" || v === null) return null;
    switch (v.v) {
      case "var":
        return [12, v.name, varId(v.name)];
      case "reader": {
        const op = { x: "motion_xposition", y: "motion_yposition", direction: "motion_direction", size: "looks_size", mouse_x: "sensing_mousex", mouse_y: "sensing_mousey", timer: "sensing_timer", costume_number: "looks_costumenumbername" }[v.what];
        const rid = add(op, parent);
        if (v.what === "costume_number") blocks[rid].fields.NUMBER_NAME = ["number", null];
        return rid;
      }
      case "random": {
        const rid = add("operator_random", parent);
        blocks[rid].inputs.FROM = num(v.lo, rid);
        blocks[rid].inputs.TO = num(v.hi, rid);
        return rid;
      }
      case "math": {
        const op = { "+": "operator_add", "-": "operator_subtract", "*": "operator_multiply", "/": "operator_divide", mod: "operator_mod" }[v.op];
        const rid = add(op, parent);
        blocks[rid].inputs.NUM1 = num(v.a, rid);
        blocks[rid].inputs.NUM2 = num(v.b, rid);
        return rid;
      }
      case "join": {
        const rid = add("operator_join", parent);
        blocks[rid].inputs.STRING1 = str(v.a, rid);
        blocks[rid].inputs.STRING2 = str(v.b, rid);
        return rid;
      }
      default:
        return null;
    }
  };
  const numIn = num;
  const strIn = str;

  const cond = (c: SnapCond | unknown, parent: string): Input | undefined => {
    if (!c || typeof c !== "object") return undefined;
    const o = c as SnapCond;
    switch (o.c) {
      case "touching_edge":
      case "touching_mouse": {
        const bid = add("sensing_touchingobject", parent);
        blocks[bid].inputs.TOUCHINGOBJECTMENU = menu("sensing_touchingobjectmenu", bid, "TOUCHINGOBJECTMENU", o.c === "touching_edge" ? "_edge_" : "_mouse_");
        return [2, bid];
      }
      case "key": {
        const bid = add("sensing_keypressed", parent);
        blocks[bid].inputs.KEY_OPTION = menu("sensing_keyoptions", bid, "KEY_OPTION", KEY_NAME[o.key] ?? "space");
        return [2, bid];
      }
      case "mouse_down":
        return [2, add("sensing_mousedown", parent)];
      case "compare": {
        const bid = add({ "<": "operator_lt", ">": "operator_gt", "=": "operator_equals" }[o.op] ?? "operator_equals", parent);
        blocks[bid].inputs.OPERAND1 = strIn(o.a, bid);
        blocks[bid].inputs.OPERAND2 = strIn(o.b, bid);
        return [2, bid];
      }
      case "and":
      case "or": {
        const bid = add(o.c === "and" ? "operator_and" : "operator_or", parent);
        const a = cond(o.a, bid);
        const b = cond(o.b, bid);
        if (a) blocks[bid].inputs.OPERAND1 = a;
        if (b) blocks[bid].inputs.OPERAND2 = b;
        return [2, bid];
      }
      case "not": {
        const bid = add("operator_not", parent);
        const a = cond(o.a, bid);
        if (a) blocks[bid].inputs.OPERAND = a;
        return [2, bid];
      }
      default:
        return undefined;
    }
  };

  /** Appends a stack under `parent`; returns the first block's id. */
  const stack = (list: SnapBlock[], parent: string, asSubstack: boolean): string | null => {
    let first: string | null = null;
    let prev: string | null = null;
    for (const b of list) {
      const bid = block(b, prev ?? parent);
      if (!bid) continue;
      if (!first) first = bid;
      if (prev) blocks[prev].next = bid;
      prev = bid;
    }
    if (first && asSubstack) blocks[first].parent = parent;
    return first;
  };
  const sub = (b: SnapBlock, key: string, parent: string, input: string) => {
    const first = stack(Array.isArray(b[key]) ? (b[key] as SnapBlock[]) : [], parent, true);
    if (first) blocks[parent].inputs[input] = [2, first];
  };

  const block = (b: SnapBlock, parent: string): string | null => {
    const v = (k: string, fb: SnapValue = 0): SnapValue => (b[k] === undefined || b[k] === null ? fb : (b[k] as SnapValue));
    switch (b.b) {
      case "move": {
        const bid = add("motion_movesteps", parent);
        blocks[bid].inputs.STEPS = numIn(v("n", 10), bid);
        return bid;
      }
      case "turn_right":
      case "turn_left": {
        const bid = add(b.b === "turn_right" ? "motion_turnright" : "motion_turnleft", parent);
        blocks[bid].inputs.DEGREES = numIn(v("n", 15), bid);
        return bid;
      }
      case "goto": {
        const bid = add("motion_gotoxy", parent);
        blocks[bid].inputs.X = numIn(v("x"), bid);
        blocks[bid].inputs.Y = numIn(v("y"), bid);
        return bid;
      }
      case "glide": {
        const bid = add("motion_glidesecstoxy", parent);
        blocks[bid].inputs.SECS = numIn(v("secs", 1), bid);
        blocks[bid].inputs.X = numIn(v("x"), bid);
        blocks[bid].inputs.Y = numIn(v("y"), bid);
        return bid;
      }
      case "point": {
        const bid = add("motion_pointindirection", parent);
        blocks[bid].inputs.DIRECTION = numIn(v("dir", 90), bid, 8);
        return bid;
      }
      case "bounce":
        return add("motion_ifonedgebounce", parent);
      case "change_x":
      case "change_y":
      case "set_x":
      case "set_y": {
        const op = { change_x: "motion_changexby", change_y: "motion_changeyby", set_x: "motion_setx", set_y: "motion_sety" }[b.b];
        const bid = add(op, parent);
        blocks[bid].inputs[{ change_x: "DX", change_y: "DY", set_x: "X", set_y: "Y" }[b.b]] = numIn(v("n", 10), bid);
        return bid;
      }
      case "say":
      case "think": {
        const timed = Number(b.secs) > 0;
        const bid = add(b.b === "say" ? (timed ? "looks_sayforsecs" : "looks_say") : timed ? "looks_thinkforsecs" : "looks_think", parent);
        blocks[bid].inputs.MESSAGE = strIn(v("text", "Hello!"), bid);
        if (timed) blocks[bid].inputs.SECS = numIn(v("secs", 2), bid);
        return bid;
      }
      case "costume": {
        const emoji = String(b.emoji || "🐱");
        costumes.add(emoji);
        const bid = add("looks_switchcostumeto", parent);
        blocks[bid].inputs.COSTUME = menu("looks_costume", bid, "COSTUME", emoji);
        return bid;
      }
      case "size_change": {
        const bid = add("looks_changesizeby", parent);
        blocks[bid].inputs.CHANGE = numIn(v("n", 10), bid);
        return bid;
      }
      case "size_set": {
        const bid = add("looks_setsizeto", parent);
        blocks[bid].inputs.SIZE = numIn(v("n", 100), bid);
        return bid;
      }
      case "show":
        return add("looks_show", parent);
      case "hide":
        return add("looks_hide", parent);
      case "note": {
        const bid = add("music_playNoteForBeats", parent);
        const noteV = v("note", 60);
        if (typeof noteV === "object") blocks[bid].inputs.NOTE = numIn(noteV, bid);
        else {
          const sh = add("note", bid, { shadow: true });
          blocks[sh].fields.NOTE = [String(noteV), null];
          blocks[bid].inputs.NOTE = [1, sh];
        }
        blocks[bid].inputs.BEATS = numIn(v("beats", 0.5), bid);
        return bid;
      }
      case "sound": {
        const bid = add("music_playDrumForBeats", parent);
        blocks[bid].inputs.DRUM = menu("music_menu_DRUM", bid, "DRUM", SOUND_DRUM[String(b.name)] ?? "1");
        blocks[bid].inputs.BEATS = [1, [4, "0.25"]];
        return bid;
      }
      case "pen_down":
        return add("pen_penDown", parent);
      case "pen_up":
        return add("pen_penUp", parent);
      case "pen_color": {
        const bid = add("pen_setPenColorToColor", parent);
        blocks[bid].inputs.COLOR = [1, [9, PEN_COLORS[String(b.color)] ?? "#3b82f6"]];
        return bid;
      }
      case "pen_clear":
        return add("pen_clear", parent);
      case "stamp":
        return add("pen_stamp", parent);
      case "wait": {
        const bid = add("control_wait", parent);
        blocks[bid].inputs.DURATION = numIn(v("secs", 1), bid, 5);
        return bid;
      }
      case "repeat": {
        const bid = add("control_repeat", parent);
        blocks[bid].inputs.TIMES = numIn(v("n", 10), bid, 6);
        sub(b, "do", bid, "SUBSTACK");
        return bid;
      }
      case "forever": {
        const bid = add("control_forever", parent);
        sub(b, "do", bid, "SUBSTACK");
        return bid;
      }
      case "if":
      case "if_else": {
        const bid = add(b.b === "if" ? "control_if" : "control_if_else", parent);
        const c = cond(b.cond, bid);
        if (c) blocks[bid].inputs.CONDITION = c;
        sub(b, "do", bid, "SUBSTACK");
        if (b.b === "if_else") sub(b, "else", bid, "SUBSTACK2");
        return bid;
      }
      case "wait_until": {
        const bid = add("control_wait_until", parent);
        const c = cond(b.cond, bid);
        if (c) blocks[bid].inputs.CONDITION = c;
        return bid;
      }
      case "repeat_until": {
        const bid = add("control_repeat_until", parent);
        const c = cond(b.cond, bid);
        if (c) blocks[bid].inputs.CONDITION = c;
        sub(b, "do", bid, "SUBSTACK");
        return bid;
      }
      case "stop": {
        const bid = add("control_stop", parent, { mutation: { tagName: "mutation", children: [], hasnext: "false" } });
        blocks[bid].fields.STOP_OPTION = ["all", null];
        return bid;
      }
      case "set_var": {
        const name = String(b.name ?? "score");
        const bid = add("data_setvariableto", parent);
        blocks[bid].fields.VARIABLE = [name, varId(name)];
        blocks[bid].inputs.VALUE = strIn(v("value"), bid);
        return bid;
      }
      case "change_var": {
        const name = String(b.name ?? "score");
        const bid = add("data_changevariableby", parent);
        blocks[bid].fields.VARIABLE = [name, varId(name)];
        blocks[bid].inputs.VALUE = numIn(v("by", 1), bid);
        return bid;
      }
      default:
        return null;
    }
  };

  let y = 40;
  for (const s of p.scripts as SnapScript[]) {
    let hat: string;
    if (s.when === "start") hat = add("event_whenflagclicked", null, { x: 40, y });
    else if (s.when === "click") hat = add("event_whenthisspriteclicked", null, { x: 40, y });
    else {
      hat = add("event_whenkeypressed", null, { x: 40, y });
      blocks[hat].fields.KEY_OPTION = [KEY_NAME[s.when.slice(4)] ?? "space", null];
    }
    const first = stack(s.do, hat, false);
    if (first) blocks[hat].next = first;
    y += 80 + 48 * countBlocks(s.do);
  }

  // Assets.
  const files: { name: string; bytes: Buffer }[] = [];
  const asset = (svg: string) => {
    const bytes = Buffer.from(svg, "utf8");
    const hash = md5(bytes);
    const name = `${hash}.svg`;
    if (!files.some((f) => f.name === name)) files.push({ name, bytes });
    return { assetId: hash, md5ext: name, dataFormat: "svg" };
  };
  const backdrop = asset(backdropSvg(p.backdrop));
  const costumeList = [...costumes].map((emoji) => ({ name: emoji, bitmapResolution: 1, ...asset(costumeSvg(emoji)), rotationCenterX: 48, rotationCenterY: 48 }));

  const project = {
    targets: [
      {
        isStage: true,
        name: "Stage",
        variables,
        lists: {},
        broadcasts: {},
        blocks: {},
        comments: {},
        currentCostume: 0,
        costumes: [{ name: p.backdrop, bitmapResolution: 1, ...backdrop, rotationCenterX: 240, rotationCenterY: 180 }],
        sounds: [],
        volume: 100,
        layerOrder: 0,
        tempo: 60,
        videoTransparency: 50,
        videoState: "off",
        textToSpeechLanguage: null,
      },
      {
        isStage: false,
        name: p.title.slice(0, 40) || "Sprite",
        variables: {},
        lists: {},
        broadcasts: {},
        blocks,
        comments: {},
        currentCostume: 0,
        costumes: costumeList,
        sounds: [],
        volume: 100,
        layerOrder: 1,
        visible: true,
        x: 0,
        y: 0,
        size: 100,
        direction: 90,
        draggable: false,
        rotationStyle: "all around",
      },
    ],
    monitors: Object.entries(variables).map(([vid, [name, val]], i) => ({ id: vid, mode: "default", opcode: "data_variable", params: { VARIABLE: name }, spriteName: null, value: val, width: 0, height: 0, x: 5, y: 5 + i * 27, visible: true, sliderMin: 0, sliderMax: 100, isDiscrete: true })),
    extensions: ["pen", "music"],
    meta: { semver: "3.0.0", vm: "1.0.0", agent: "Humanity + AI Kids Studio" },
  };
  files.unshift({ name: "project.json", bytes: Buffer.from(JSON.stringify(project), "utf8") });
  return zipStore(files);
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
