/**
 * Kids AI Studio — the Code Blocks room's editor and stage.
 *
 * A Scratch-style editor (Blockly, Zelos renderer) built as a lesson rather
 * than a blank canvas:
 *
 *   - the stage comes first, big, with live x / y / direction readouts;
 *   - the program the helper wrote runs with its blocks lighting up as they
 *     execute, and a slow-motion switch so a child can follow a loop;
 *   - three levels, each one small change checked by the editor itself
 *     (a number changed, a block added, a new event), then free play with
 *     the bigger "try next" idea;
 *   - a palette that starts with four drawers and opens the rest on request;
 *   - tap-to-add: tap a block in the drawer and it snaps under the script
 *     the child last touched, no precision dragging needed;
 *   - "what does this block do?" sends the selected block to the helper.
 *
 * Their version is remembered on this device per program, and the helper chat
 * reads the blocks on screen (programContext.ts). Blockly (about a megabyte)
 * is loaded the first time a program opens. In the Hub ("compact") there is
 * no editor: the program runs on a stage with a green flag.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { cx } from "../../components/ui";
import { BigButton, Notice } from "../components";
import type { Blockly, Workspace } from "./defs";
import { askHelper, setProgramReader, type LabSaver } from "./programContext";
import { listensFor, passesCheck, SNAP_BACKDROPS, SNAP_SPRITES, parseSnapProgram, snapProgramLines, type SnapBackdrop, type SnapProgram } from "./snap";
import { STAGE_H, STAGE_W, Stage } from "./stage";
import { scratchUrl } from "../api";

type Mods = { B: Blockly; gen: import("blockly/javascript").JavascriptGenerator; defs: typeof import("./defs") };
let modsPromise: Promise<Mods> | null = null;

/** Blockly, its JavaScript generator and our block definitions, loaded once. */
function loadBlockly(): Promise<Mods> {
  if (!modsPromise) {
    modsPromise = Promise.all([import("blockly"), import("blockly/javascript"), import("./defs")]).then(([B, js, defs]) => {
      defs.defineSnapBlocks(B as unknown as Blockly, js.javascriptGenerator, js.Order);
      return { B: B as unknown as Blockly, gen: js.javascriptGenerator, defs };
    });
    modsPromise.catch(() => (modsPromise = null));
  }
  return modsPromise;
}

/** Generates the stage program for every hat block on a workspace. */
function generate(m: Mods, ws: Workspace): string {
  m.gen.init(ws);
  let code = "";
  for (const top of ws.getTopBlocks(true)) if (top.type.startsWith("snap_when_")) code += String(m.gen.blockToCode(top));
  return m.gen.finish(code);
}

type Saved = { state: unknown; sprite: string; backdrop: SnapBackdrop; at: number; passed?: number; more?: boolean };
const saveKey = (id: number) => `aik-blocks-${id}`;
function readSaved(id: number): Saved | null {
  try {
    const raw = localStorage.getItem(saveKey(id));
    return raw ? (JSON.parse(raw) as Saved) : null;
  } catch {
    return null;
  }
}
function writeSaved(id: number, saved: Saved | null) {
  try {
    if (saved) localStorage.setItem(saveKey(id), JSON.stringify(saved));
    else localStorage.removeItem(saveKey(id));
  } catch {
    /* private window: edits live until the tab closes */
  }
}

/** Blockly's icons and cursors, served from this site (public/aiforkids/blockly-media) rather than its CDN. */
export const BLOCKLY_MEDIA = "/aiforkids/blockly-media/";

/** Loads a workspace without the change events a load fires, so loading never counts as the child editing. */
export function loadQuietly(B: Blockly, ws: Workspace, load: () => void) {
  B.Events.disable();
  try {
    load();
  } finally {
    B.Events.enable();
  }
}

const BACKDROP_LABEL: Record<SnapBackdrop, string> = { plain: "⬜ Plain", grass: "🌳 Grass", space: "🌌 Space", ocean: "🌊 Ocean", night: "🌙 Night", city: "🏙️ City", candy: "🍬 Candy" };

export function BlocksStudio({ artifactId, content, title, interactive, compact, save }: { artifactId: number; content: string; title: string; interactive: boolean; compact?: boolean; save?: LabSaver }) {
  const program = parseSnapProgram(content);
  if (!program) return <Notice>This program didn't load. Try making it again!</Notice>;
  if (compact || !interactive) return <StagePlayer artifactId={artifactId} program={program} title={title} />;
  return <Editor artifactId={artifactId} program={program} title={title} save={save} />;
}

/* ------------------------------------------------------------------ *
 * The stage with its buttons (shared by both views)
 * ------------------------------------------------------------------ */

type Listens = { keys: string[]; click: boolean };

const KEY_PAD_LABEL: Record<string, string> = { up: "▲", down: "▼", left: "◀", right: "▶", space: "space", a: "A", s: "S", d: "D", w: "W" };

/**
 * On-screen keys for the keys the program listens for, so a program that says
 * "use the arrow keys" also works on a tablet or a touch screen. Holding a
 * button holds the key (for "key pressed?" inside a loop); each press also
 * fires the "when key pressed" scripts, like the real key would.
 */
function KeyPad({ stageRef, listens }: { stageRef: React.MutableRefObject<Stage | null>; listens: Listens }) {
  if (!listens.keys.length && !listens.click) return null;
  const hold = (k: string) => ({
    onPointerDown: (e: React.PointerEvent<HTMLButtonElement>) => {
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      stageRef.current?.pressKey(k);
    },
    onPointerUp: () => stageRef.current?.releaseKey(k),
    onPointerCancel: () => stageRef.current?.releaseKey(k),
    onLostPointerCapture: () => stageRef.current?.releaseKey(k),
    onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
  });
  const key = (k: string, extra = "") => (
    <button key={k} type="button" {...hold(k)} className={cx("select-none rounded-xl bg-white text-base font-black text-slate-800 shadow-sm ring-2 ring-slate-300 active:bg-sky-100 active:ring-sky-400", k === "space" ? "px-5 py-2" : "h-11 w-11", extra)} style={{ touchAction: "none" }} aria-label={`${KEY_PAD_LABEL[k] ?? k} key`} data-testid={`pad-${k}`}>
      {KEY_PAD_LABEL[k] ?? k}
    </button>
  );
  const arrows = ["up", "down", "left", "right"].filter((k) => listens.keys.includes(k));
  const letters = listens.keys.filter((k) => !["up", "down", "left", "right", "space"].includes(k));
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-2xl bg-slate-50 px-3 py-2 ring-1 ring-slate-200" data-testid="blocks-keypad">
      <span className="text-[11px] font-bold text-slate-500">Touch keys:</span>
      {arrows.length > 0 && (
        <div className="grid grid-cols-3 gap-1" style={{ gridTemplateAreas: '". up ." "left down right"' }}>
          {arrows.includes("up") ? key("up", "[grid-area:up]") : <span />}
          {arrows.includes("left") ? key("left", "[grid-area:left]") : <span />}
          {arrows.includes("down") ? key("down", "[grid-area:down]") : <span />}
          {arrows.includes("right") ? key("right", "[grid-area:right]") : <span />}
        </div>
      )}
      {letters.map((k) => key(k))}
      {listens.keys.includes("space") && key("space")}
      {listens.click && (
        <button type="button" onClick={() => stageRef.current?.clickSprite()} className="rounded-xl bg-white px-3 py-2 text-sm font-black text-violet-800 shadow-sm ring-2 ring-violet-300 active:bg-violet-100" data-testid="pad-click">
          👆 Tap the sprite
        </button>
      )}
    </div>
  );
}

function StageBox({ stageRef, sprite, backdrop, running, onGo, onStop, onReset, small, slow, onSlow, listens }: { stageRef: React.MutableRefObject<Stage | null>; sprite: string; backdrop: SnapBackdrop; running: boolean; onGo: () => void; onStop: () => void; onReset: () => void; small?: boolean; slow?: boolean; onSlow?: (v: boolean) => void; listens?: Listens }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [readout, setReadout] = useState({ x: 0, y: 0, dir: 90, size: 100 });
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const stage = new Stage(canvas);
    stageRef.current = stage;
    const t = window.setInterval(() => {
      const s = stage.sprite;
      setReadout((r) => (r.x === Math.round(s.x) && r.y === Math.round(s.y) && r.dir === Math.round(s.dir) && r.size === Math.round(s.size) ? r : { x: Math.round(s.x), y: Math.round(s.y), dir: Math.round(s.dir), size: Math.round(s.size) }));
    }, 100);
    return () => {
      window.clearInterval(t);
      stage.dispose();
      if (stageRef.current === stage) stageRef.current = null;
    };
  }, [stageRef]);
  useEffect(() => {
    if (stageRef.current) {
      stageRef.current.sprite.costume = sprite;
      stageRef.current.backdrop = backdrop;
    }
  }, [sprite, backdrop, stageRef]);
  useEffect(() => {
    if (stageRef.current) stageRef.current.slow = Boolean(slow);
  }, [slow, stageRef]);
  return (
    <div className="space-y-2" data-testid="blocks-stage">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={onGo} className="rounded-full bg-emerald-500 px-5 py-2 text-lg font-black text-white shadow-sm ring-2 ring-emerald-300 hover:bg-emerald-400" data-testid="blocks-go" title="Green flag: run the program">
          🏁 Go
        </button>
        <button type="button" onClick={onStop} disabled={!running} className="rounded-full bg-rose-500 px-4 py-2 text-base font-black text-white shadow-sm ring-2 ring-rose-300 hover:bg-rose-400 disabled:opacity-40" data-testid="blocks-stop">
          🛑 Stop
        </button>
        <button type="button" onClick={onReset} className="rounded-full bg-white px-3 py-2 text-sm font-extrabold text-slate-700 ring-2 ring-slate-200 hover:ring-slate-400">
          ↺ Reset
        </button>
        {onSlow && (
          <label className={cx("ml-auto flex cursor-pointer items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-extrabold ring-2", slow ? "bg-amber-100 text-amber-900 ring-amber-400" : "bg-white text-slate-600 ring-slate-200")} title="Pause on every block so you can watch what each one does">
            <input type="checkbox" className="sr-only" checked={Boolean(slow)} onChange={(e) => onSlow(e.target.checked)} />
            🐢 Slow motion
          </label>
        )}
      </div>
      <canvas
        ref={canvasRef}
        tabIndex={0}
        aria-label="The stage. Click it, then use the keys your program listens for."
        className={cx("block w-full rounded-2xl bg-white shadow-inner ring-2 ring-slate-200 focus:outline-none focus:ring-violet-400", small ? "max-w-[360px]" : "max-w-[560px]")}
        style={{ aspectRatio: `${STAGE_W} / ${STAGE_H}`, touchAction: "none" }}
      />
      <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-bold text-slate-600" aria-live="off">
        <span className="rounded-full bg-sky-100 px-2 py-0.5 text-sky-900">x {readout.x}</span>
        <span className="rounded-full bg-sky-100 px-2 py-0.5 text-sky-900">y {readout.y}</span>
        <span className="rounded-full bg-sky-100 px-2 py-0.5 text-sky-900">direction {readout.dir}</span>
        <span className="rounded-full bg-violet-100 px-2 py-0.5 text-violet-900">size {readout.size}%</span>
        <span className="text-slate-400">· click the stage so it hears your keys</span>
        {running && <span className="ml-auto text-emerald-700">▶ running</span>}
      </div>
      {listens && <KeyPad stageRef={stageRef} listens={listens} />}
    </div>
  );
}

/**
 * The program as a real Scratch 3 project: downloads the .sb3, then shows the
 * two steps to open it in the Scratch editor (scratch.mit.edu asks for no
 * account to load a file; the Scratch app works too).
 */
function ScratchButton({ artifactId, title, beforeDownload }: { artifactId: number; title: string; beforeDownload?: () => Promise<unknown> }) {
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState(false);
  const file = `${(title || "program").replace(/[^a-z0-9 _-]/gi, "").trim().slice(0, 60) || "my-program"}.sb3`;
  async function download() {
    if (busy) return;
    setBusy(true);
    try {
      await beforeDownload?.();
    } catch {
      /* the server copy may be a moment old; the download still works */
    }
    const a = document.createElement("a");
    a.href = scratchUrl(artifactId);
    a.download = file;
    a.click();
    setBusy(false);
    setShown(true);
  }
  return (
    <div className="space-y-2">
      <button type="button" onClick={() => void download()} disabled={busy} className="rounded-full bg-amber-400 px-4 py-1.5 text-sm font-extrabold text-amber-950 shadow-sm ring-2 ring-amber-500/40 hover:bg-amber-300 disabled:opacity-60" data-testid="open-in-scratch">
        🐱 Open in Scratch
      </button>
      {shown && (
        <div className="rounded-2xl bg-amber-50 px-3 py-2 text-sm text-amber-950 ring-1 ring-amber-200" data-testid="scratch-steps">
          <p className="font-bold">Your program is saved as <code className="rounded bg-white px-1">{file}</code>. Now:</p>
          <ol className="mt-1 list-decimal space-y-0.5 pl-5">
            <li>
              Open the{" "}
              <a href="https://scratch.mit.edu/projects/editor/" target="_blank" rel="noopener noreferrer" className="font-bold text-violet-800 underline underline-offset-2">
                Scratch editor ↗
              </a>{" "}
              (or the Scratch app).
            </li>
            <li>
              Click <b>File → Load from your computer</b> and pick <b>{file}</b>.
            </li>
          </ol>
          <p className="mt-1 text-xs text-amber-900">Same blocks, same colours. Keep building there, or come back here anytime.</p>
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * Hub / classmate view: stage only
 * ------------------------------------------------------------------ */

function StagePlayer({ artifactId, program, title }: { artifactId: number; program: SnapProgram; title: string }) {
  const stageRef = useRef<Stage | null>(null);
  const listens = listensFor(program.scripts);
  const [running, setRunning] = useState(false);
  const [ready, setReady] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [how, setHow] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    loadBlockly()
      .then((m) => {
        if (!alive) return;
        const ws = new m.B.Workspace();
        try {
          m.B.serialization.workspaces.load(m.defs.snapToState(program) as never, ws);
          setReady(generate(m, ws));
        } finally {
          ws.dispose();
        }
      })
      .catch(() => alive && setError("The blocks didn't load. Check your connection and try again."));
    return () => {
      alive = false;
    };
  }, [program]);

  useEffect(() => {
    const st = stageRef.current;
    if (!st || ready === null) return;
    st.onRunning = setRunning;
    st.load(ready);
  }, [ready]);

  return (
    <div className="space-y-2">
      <p className="text-sm font-semibold text-slate-700">
        {program.sprite} {program.about || title}
      </p>
      {error && <Notice>{error}</Notice>}
      {how && <Notice tone="info">This one doesn't start with the flag — {how.replace(/!$/, "")} on the stage.</Notice>}
      <StageBox
        stageRef={stageRef}
        sprite={program.sprite}
        backdrop={program.backdrop}
        running={running}
        small
        listens={listens}
        onGo={() => {
          stageRef.current?.reset(program.sprite, program.backdrop);
          stageRef.current?.start();
          setHow(stageRef.current && !stageRef.current.events().includes("start") ? stageRef.current.startHint() : null);
        }}
        onStop={() => stageRef.current?.stopAll()}
        onReset={() => stageRef.current?.reset(program.sprite, program.backdrop)}
      />
      <details className="rounded-xl bg-slate-50 p-3 text-xs ring-1 ring-slate-200">
        <summary className="cursor-pointer font-bold text-slate-700">The blocks ({snapProgramLines(program).filter(Boolean).length} lines)</summary>
        <pre className="mt-2 whitespace-pre-wrap font-mono text-[11px] leading-relaxed text-slate-700">{snapProgramLines(program).join("\n")}</pre>
      </details>
      <ScratchButton artifactId={artifactId} title={program.title || title} />
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * Confetti for a finished level
 * ------------------------------------------------------------------ */

function Confetti({ burst }: { burst: number }) {
  if (!burst) return null;
  const bits = ["⭐", "🎉", "✨", "🧩", "💫", "🎈", "⭐", "✨", "🎉", "💫", "🌟", "🎊"];
  return (
    <div className="aik-confetti pointer-events-none absolute inset-0 overflow-visible" aria-hidden key={burst}>
      {bits.map((b, i) => {
        const a = (i / bits.length) * Math.PI * 2;
        const r = 70 + (i % 3) * 30;
        return (
          <span key={i} style={{ ["--dx" as string]: `${Math.cos(a) * r}px`, ["--dy" as string]: `${Math.sin(a) * r - 40}px`, fontSize: 18 + (i % 3) * 6 }}>
            {b}
          </span>
        );
      })}
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * The child's own program: lesson + editor + stage
 * ------------------------------------------------------------------ */

function Editor({ artifactId, program, title, save }: { artifactId: number; program: SnapProgram; title: string; save?: LabSaver }) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const wsRef = useRef<import("blockly").WorkspaceSvg | null>(null);
  const modsRef = useRef<Mods | null>(null);
  const stageRef = useRef<Stage | null>(null);
  const saveTimer = useRef<number | null>(null);
  const serverTimer = useRef<number | null>(null);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "failed">("idle");
  const lastSelected = useRef<string | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [running, setRunning] = useState(false);
  const saved = readSaved(artifactId);
  const [edited, setEdited] = useState(() => Boolean(saved));
  const [sprite, setSprite] = useState(saved?.sprite ?? program.sprite);
  const [backdrop, setBackdrop] = useState<SnapBackdrop>(saved?.backdrop ?? program.backdrop);
  const [problem, setProblem] = useState<string | null>(null);
  const [slow, setSlow] = useState(false);
  const [more, setMore] = useState(Boolean(saved?.more));
  const [passed, setPassed] = useState(saved?.passed ?? 0);
  const [hintOpen, setHintOpen] = useState(false);
  const [burst, setBurst] = useState(0);
  const [selected, setSelected] = useState<{ id: string; text: string } | null>(null);
  const [listens, setListens] = useState<Listens>(() => listensFor(program.scripts));
  const spriteRef = useRef(sprite);
  const backdropRef = useRef(backdrop);
  const passedRef = useRef(passed);
  const moreRef = useRef(more);
  spriteRef.current = sprite;
  backdropRef.current = backdrop;
  passedRef.current = passed;
  moreRef.current = more;
  const levels = program.levels ?? [];
  const lessonDone = passed >= levels.length;

  const currentSnap = useCallback((): SnapProgram | null => {
    const m = modsRef.current;
    const ws = wsRef.current;
    if (!m || !ws) return null;
    return m.defs.stateToSnap(ws, { title: program.title || title, sprite: spriteRef.current, backdrop: backdropRef.current, challenge: program.challenge, about: program.about, levels: program.levels });
  }, [program, title]);

  const persist = useCallback(() => {
    const m = modsRef.current;
    const ws = wsRef.current;
    if (!m || !ws) return;
    writeSaved(artifactId, { state: m.B.serialization.workspaces.save(ws), sprite: spriteRef.current, backdrop: backdropRef.current, at: Date.now(), passed: passedRef.current, more: moreRef.current });
    setEdited(true);
    // And to the server, a little later, so the program follows the child to another device and the Hub plays their version.
    if (save) {
      if (serverTimer.current) window.clearTimeout(serverTimer.current);
      serverTimer.current = window.setTimeout(() => {
        const p = currentSnap();
        if (!p) return;
        setSaveState("saving");
        save({ program: p })
          .then(() => setSaveState("saved"))
          .catch(() => setSaveState("failed"));
      }, 1500);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [artifactId, save]);

  // Level checks run against the blocks on screen after every change.
  const checkLevels = useCallback(() => {
    const p = currentSnap();
    if (!p) return;
    let n = passedRef.current;
    while (n < levels.length && passesCheck(p.scripts, levels[n].check)) n++;
    if (n !== passedRef.current) {
      passedRef.current = n;
      setPassed(n);
      setHintOpen(false);
      setBurst(Date.now());
      stageRef.current?.fanfare();
      persist();
    }
  }, [currentSnap, levels, persist]);

  // Inject the editor once Blockly is here; load the child's saved version or the helper's program.
  useEffect(() => {
    let alive = true;
    let ws: import("blockly").WorkspaceSvg | null = null;
    let onResize: (() => void) | null = null;
    loadBlockly()
      .then((m) => {
        if (!alive || !hostRef.current) return;
        modsRef.current = m;
        ws = m.B.inject(hostRef.current, {
          toolbox: (moreRef.current ? m.defs.TOOLBOX : m.defs.TOOLBOX_EASY) as never,
          renderer: "zelos",
          theme: m.defs.theme(),
          media: BLOCKLY_MEDIA,
          trashcan: true,
          scrollbars: true,
          sounds: false,
          zoom: { controls: true, wheel: false, startScale: 0.8, minScale: 0.5, maxScale: 1.4, pinch: true },
          // No wheel: a child scrolling the page with a trackpad over the editor would scroll the blocks out of view instead.
          move: { scrollbars: true, drag: true, wheel: false },
          grid: { spacing: 24, length: 2, colour: "#e2e8f0", snap: false },
        });
        ws.registerToolboxCategoryCallback("VARIABLE", (w) => m.defs.variablesFlyout(m.B, w as import("blockly").WorkspaceSvg));
        ws.registerButtonCallback("CREATE_VARIABLE", (btn) => m.B.Variables.createVariableButtonHandler(btn.getTargetWorkspace()));
        wsRef.current = ws;
        const stored = readSaved(artifactId);
        loadQuietly(m.B, ws, () => {
          try {
            m.B.serialization.workspaces.load((stored?.state as never) ?? (m.defs.snapToState(program) as never), ws!);
          } catch {
            m.B.serialization.workspaces.load(m.defs.snapToState(program) as never, ws!);
          }
          if (!stored) ws!.cleanUp();
        });
        ws.addChangeListener((e) => {
          if (!ws) return;
          // Remember the script the child last touched, for tap-to-add and "what does this do?".
          if (e.type === m.B.Events.SELECTED) {
            const id = (e as unknown as { newElementId?: string | null }).newElementId ?? null;
            // Opening a drawer deselects, so "last touched" is only ever replaced by a real block, never cleared.
            if (id) lastSelected.current = id;
            const b = id ? ws.getBlockById(id) : null;
            if (b && !b.isShadow()) {
              const one = m.defs.readOne(b);
              const text = one ? snapProgramLines({ title: "", sprite: "", backdrop: "plain", about: "", challenge: "", levels: [], scripts: [{ when: "start", do: [one] }] })[1]?.trim() : b.type.startsWith("snap_when_") ? "the hat block that starts this script" : null;
              setSelected(text && id ? { id, text } : null);
            } else setSelected(null);
            return;
          }
          // Tap-to-add: a block tapped in the drawer (not dragged) snaps under the last script the child touched.
          if (e.type === m.B.Events.BLOCK_CREATE && !ws.isDragging()) {
            const created = ws.getBlockById((e as unknown as { blockId: string }).blockId);
            const target = lastSelected.current ? ws.getBlockById(lastSelected.current) : null;
            if (created && target && created !== target && created.previousConnection && !created.getParent() && !created.outputConnection && target.getRootBlock() !== created) {
              // Right under the block they tapped (Blockly slides the rest of the stack down); a block with no
              // "next" (forever, stop) gets the new block inside it, or else at the end of its script.
              let at: import("blockly").Connection | null = target.nextConnection;
              if (!at) {
                const inner = target.inputList.find((i) => i.type === m.B.inputs.inputTypes.STATEMENT)?.connection ?? null;
                if (inner) {
                  let last: import("blockly").Block | null = inner.targetBlock();
                  while (last?.getNextBlock()) last = last.getNextBlock();
                  at = last ? last.nextConnection : inner;
                } else {
                  let tail: import("blockly").Block = target.getRootBlock();
                  while (tail.getNextBlock()) tail = tail.getNextBlock()!;
                  at = tail.nextConnection;
                }
              }
              if (at) {
                try {
                  at.connect(created.previousConnection);
                  lastSelected.current = created.id;
                } catch {
                  /* a block that cannot go there stays where it landed */
                }
              }
            }
          }
          if (e.isUiEvent) return;
          if (saveTimer.current) window.clearTimeout(saveTimer.current);
          saveTimer.current = window.setTimeout(() => {
            persist();
            checkLevels();
            const p = currentSnap();
            if (p) setListens(listensFor(p.scripts));
          }, 300);
        });
        onResize = () => m.B.svgResize(ws!);
        window.addEventListener("resize", onResize);
        setStatus("ready");
        // Levels already done in this program (on another device, say) light up without a fanfare.
        const p = m.defs.stateToSnap(ws, { title: "", sprite: "", backdrop: "plain", challenge: "", about: "", levels: program.levels });
        let n = passedRef.current;
        while (n < levels.length && passesCheck(p.scripts, levels[n].check)) n++;
        if (n !== passedRef.current) {
          passedRef.current = n;
          setPassed(n);
        }
      })
      .catch((err) => {
        console.warn("[blocks] editor failed", err);
        if (alive) setStatus("error");
      });
    return () => {
      alive = false;
      if (onResize) window.removeEventListener("resize", onResize);
      if (saveTimer.current) window.clearTimeout(saveTimer.current);
      if (serverTimer.current) window.clearTimeout(serverTimer.current);
      ws?.dispose();
      wsRef.current = null;
    };
    // The program is loaded once per artifact; later edits are the child's.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [artifactId]);

  // The helper reads the blocks on screen.
  useEffect(() => {
    setProgramReader(() => {
      const p = currentSnap();
      return p ? snapProgramLines(p).join("\n") : "";
    });
    return () => setProgramReader(null);
  }, [currentSnap]);

  // The stage lights up the block that is running.
  useEffect(() => {
    const st = stageRef.current;
    if (!st) return;
    st.onRunning = setRunning;
    st.onHighlight = (id) => {
      try {
        wsRef.current?.highlightBlock(id);
      } catch {
        /* a block deleted while running */
      }
    };
  }, [status]);

  function toggleMore() {
    const m = modsRef.current;
    const ws = wsRef.current;
    if (!m || !ws) return;
    const next = !more;
    setMore(next);
    moreRef.current = next;
    ws.updateToolbox((next ? m.defs.TOOLBOX : m.defs.TOOLBOX_EASY) as never);
    persist();
  }

  function go() {
    const m = modsRef.current;
    const ws = wsRef.current;
    const st = stageRef.current;
    if (!m || !ws || !st) return;
    setProblem(null);
    try {
      const code = generate(m, ws);
      st.reset(sprite, backdrop);
      st.load(code);
      st.start();
      if (!st.events().includes("start")) {
        const hint = st.startHint();
        setProblem(hint && hint !== "No blocks yet!" ? `This program doesn't start with the flag: ${hint.replace(/!$/, "")} on the stage. Want it to start on 🏁? Open Events (yellow) and tap “when 🏁 clicked”.` : "Nothing happens on 🏁 yet. Open Events (yellow) and tap “when 🏁 clicked”, then put your blocks under it.");
      }
      st.focus();
    } catch (err) {
      console.warn("[blocks] run failed", err);
      setProblem("Something in the program didn't run. Ask the helper to read your blocks with you.");
    }
  }

  function startOver() {
    const m = modsRef.current;
    const ws = wsRef.current;
    if (!m || !ws) return;
    if (!window.confirm("Put the helper's starter program back? Your changes on this device will be gone.")) return;
    loadQuietly(m.B, ws, () => {
      ws.clear();
      m.B.serialization.workspaces.load(m.defs.snapToState(program) as never, ws);
      ws.cleanUp();
    });
    setSprite(program.sprite);
    setBackdrop(program.backdrop);
    setPassed(0);
    passedRef.current = 0;
    writeSaved(artifactId, null);
    setEdited(false);
    stageRef.current?.reset(program.sprite, program.backdrop);
  }

  function download() {
    const p = currentSnap();
    if (!p) return;
    const blob = new Blob([JSON.stringify(p, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${(p.title || "program").replace(/[^a-z0-9]+/gi, "-")}.blocks.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  function explain() {
    if (!selected) return;
    const ok = askHelper(`What does the block “${selected.text}” do in my program? Explain it with one tiny example.`);
    if (!ok) setProblem("Open “Ask the helper” to talk about your blocks.");
  }
  function readBack() {
    const ok = askHelper("Read my program back to me in kid words, one script at a time, and tell me one thing I could try.");
    if (!ok) setProblem("Open “Ask the helper” to talk about your blocks.");
  }

  const level = levels[passed];

  return (
    <div className="aik-lab space-y-3" data-testid="blocks-studio">
      {program.about && <p className="text-base font-semibold text-slate-800">🧩 {program.about}</p>}

      {/* Stage first; the lesson beside it when the card is wide. */}
      <div className="aik-lab-grid">
        <StageBox stageRef={stageRef} sprite={sprite} backdrop={backdrop} running={running} onGo={go} onStop={() => stageRef.current?.stopAll()} onReset={() => stageRef.current?.reset(sprite, backdrop)} slow={slow} onSlow={setSlow} listens={listens} />
        <div className="space-y-2">
          {levels.length > 0 && (
            <div className={cx("relative rounded-3xl p-4 ring-2", lessonDone ? "bg-emerald-50 ring-emerald-200" : "bg-amber-50 ring-amber-200")} data-testid="blocks-lesson">
              <Confetti burst={burst} />
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-black uppercase tracking-wide text-amber-800">{lessonDone ? "🏆 Lesson done" : `Level ${passed + 1} of ${levels.length}`}</p>
                <div className="flex gap-1" aria-label={`${passed} of ${levels.length} levels done`}>
                  {levels.map((_, i) => (
                    <span key={i} className={cx("text-lg", i < passed ? "" : "opacity-25")} aria-hidden>
                      ⭐
                    </span>
                  ))}
                </div>
              </div>
              {lessonDone || !level ? (
                <>
                  <p className="mt-1 text-lg font-extrabold text-emerald-900">You did all three. Now it's yours!</p>
                  {program.challenge && (
                    <p className="mt-1 text-sm text-slate-700">
                      <b>⭐ Try next:</b> {program.challenge}
                    </p>
                  )}
                </>
              ) : (
                <>
                  <p className="mt-1 text-lg font-extrabold leading-snug text-slate-900">{level.goal}</p>
                  <p className="mt-1 text-xs text-slate-600">Change the blocks, then press 🏁 Go to see it. The star lights up by itself when it's done.</p>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <button type="button" onClick={() => setHintOpen((v) => !v)} className="rounded-full bg-white px-3 py-1 text-xs font-extrabold text-violet-800 ring-2 ring-violet-200 hover:ring-violet-400" data-testid="level-hint">
                      💡 {hintOpen ? "Hide hint" : "I need a hint"}
                    </button>
                    <button type="button" onClick={() => void askHelper(`I'm stuck on this level: “${level.goal}”. Don't do it for me, give me one small nudge.`)} className="text-xs font-bold text-slate-600 underline underline-offset-2">
                      ask the helper
                    </button>
                  </div>
                  {hintOpen && level.hint && <p className="mt-2 rounded-2xl bg-white px-3 py-2 text-sm text-slate-800 ring-1 ring-violet-200">💡 {level.hint}</p>}
                </>
              )}
            </div>
          )}
          {levels.length === 0 && program.challenge && (
            <div className="rounded-2xl bg-amber-50 px-3 py-2 text-sm text-amber-900 ring-1 ring-amber-200">
              <b>⭐ Try next:</b> {program.challenge}
            </div>
          )}
          {problem && <Notice tone="warn">{problem}</Notice>}
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={explain} disabled={!selected} className="rounded-full bg-white px-3 py-1.5 text-xs font-extrabold text-violet-800 ring-2 ring-violet-200 hover:ring-violet-400 disabled:opacity-40" title={selected ? `Ask about “${selected.text}”` : "Tap a block first"} data-testid="explain-block">
              💬 {selected ? `What does “${selected.text.length > 26 ? `${selected.text.slice(0, 24)}…` : selected.text}” do?` : "Tap a block, then ask what it does"}
            </button>
            <button type="button" onClick={readBack} className="rounded-full bg-white px-3 py-1.5 text-xs font-extrabold text-slate-700 ring-2 ring-slate-200 hover:ring-slate-400">
              📖 Read my program to me
            </button>
          </div>
          <details className="rounded-2xl bg-white p-3 ring-1 ring-slate-200">
            <summary className="cursor-pointer text-xs font-black uppercase tracking-wide text-violet-700">{sprite} Sprite &amp; backdrop</summary>
            <div className="mt-2 flex flex-wrap gap-1">
              {SNAP_SPRITES.map((e) => (
                <button
                  key={e}
                  type="button"
                  onClick={() => {
                    setSprite(e);
                    spriteRef.current = e;
                    persist();
                  }}
                  className={cx("rounded-xl px-2 py-1 text-xl ring-2", e === sprite ? "bg-violet-100 ring-violet-400" : "bg-white ring-transparent hover:ring-slate-200")}
                  aria-label={`Sprite ${e}`}
                  aria-pressed={e === sprite}
                >
                  {e}
                </button>
              ))}
            </div>
            <div className="mt-2 flex flex-wrap gap-1">
              {SNAP_BACKDROPS.map((b) => (
                <button
                  key={b}
                  type="button"
                  onClick={() => {
                    setBackdrop(b);
                    backdropRef.current = b;
                    persist();
                  }}
                  className={cx("rounded-full px-3 py-1 text-xs font-bold ring-2", b === backdrop ? "bg-violet-100 text-violet-900 ring-violet-400" : "bg-white text-slate-700 ring-slate-200 hover:ring-slate-400")}
                  aria-pressed={b === backdrop}
                >
                  {BACKDROP_LABEL[b]}
                </button>
              ))}
            </div>
          </details>
        </div>
      </div>

      {/* The editor, full width. */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
        <span>
          <b>Tap</b> a block in the drawer to snap it under the script you last touched, or <b>drag</b> it anywhere. Tap a number to change it.
        </span>
        <button type="button" onClick={toggleMore} className={cx("rounded-full px-3 py-1 font-extrabold ring-2", more ? "bg-violet-100 text-violet-900 ring-violet-300" : "bg-white text-violet-800 ring-violet-200 hover:ring-violet-400")} data-testid="more-blocks">
          {more ? "🧩 Fewer blocks" : "✨ More blocks"}
        </button>
      </div>
      <div className="relative min-h-[440px] overflow-hidden rounded-2xl ring-2 ring-slate-200">
        <div ref={hostRef} className="absolute inset-0" data-testid="blocks-editor" />
        {status === "loading" && <div className="absolute inset-0 flex items-center justify-center bg-white/80 text-sm font-bold text-slate-600">Getting the blocks ready…</div>}
        {status === "error" && <div className="absolute inset-0 flex items-center justify-center bg-white/90 p-4 text-center text-sm font-bold text-rose-700">The block editor didn't load. Check your connection, then open the program again.</div>}
      </div>
      <div className="flex flex-wrap items-center gap-2 text-xs">
        {edited && <span className="font-semibold text-slate-600">{saveState === "saving" ? "💾 Saving…" : saveState === "failed" ? "⚠️ Saved on this device only (couldn't reach the Studio)" : saveState === "saved" ? "✅ Saved to your Studio" : "✏️ Your version is saved on this device."}</span>}
        {edited && (
          <button type="button" onClick={startOver} className="font-bold text-violet-700 underline underline-offset-2">
            Start over
          </button>
        )}
        <BigButton variant="ghost" onClick={download}>
          ⬇️ Save my blocks
        </BigButton>
      </div>
      <ScratchButton
        artifactId={artifactId}
        title={program.title || title}
        beforeDownload={async () => {
          // The Scratch file is built from the server's copy: send the blocks on screen first.
          if (serverTimer.current) window.clearTimeout(serverTimer.current);
          const p = currentSnap();
          if (save && p) await save({ program: p });
        }}
      />
    </div>
  );
}
