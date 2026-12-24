/**
 * Kids AI Studio — the Code Blocks room's editor and stage.
 *
 * A Scratch-style workspace (Blockly, Zelos renderer) on the left and a
 * stage on the right. The helper's starter program loads as real blocks; the
 * child drags, changes and runs it. Their version is remembered on this
 * device per program, and the helper chat reads the blocks on screen
 * (programContext.ts) so "why won't it move?" gets an answer about THEIR
 * program.
 *
 * Blockly (about a megabyte) is loaded the first time a program opens, so
 * the rest of the Studio pays nothing for it. In the Hub ("compact") there is
 * no editor: the program runs on a stage with a green flag, like the Arcade.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { cx } from "../../components/ui";
import { BigButton, Notice } from "../components";
import type { Blockly, Workspace } from "./defs";
import { setProgramReader } from "./programContext";
import { SNAP_BACKDROPS, SNAP_SPRITES, parseSnapProgram, snapProgramLines, type SnapBackdrop, type SnapProgram } from "./snap";
import { STAGE_H, STAGE_W, Stage } from "./stage";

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

type Saved = { state: unknown; sprite: string; backdrop: SnapBackdrop; at: number };
const saveKey = (id: number) => `aik-blocks-${id}`;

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

const BACKDROP_LABEL: Record<SnapBackdrop, string> = { plain: "⬜ Plain", grass: "🌳 Grass", space: "🌌 Space", ocean: "🌊 Ocean", night: "🌙 Night", city: "🏙️ City", candy: "🍬 Candy" };

export function BlocksStudio({ artifactId, content, title, interactive, compact }: { artifactId: number; content: string; title: string; interactive: boolean; compact?: boolean }) {
  const program = parseSnapProgram(content);
  if (!program) return <Notice>This program didn't load. Try making it again!</Notice>;
  if (compact || !interactive) return <StagePlayer program={program} title={title} />;
  return <Editor artifactId={artifactId} program={program} title={title} />;
}

/* ------------------------------------------------------------------ *
 * The stage with its buttons (shared by both views)
 * ------------------------------------------------------------------ */

function StageBox({ stageRef, sprite, backdrop, running, onGo, onStop, onReset, small }: { stageRef: React.MutableRefObject<Stage | null>; sprite: string; backdrop: SnapBackdrop; running: boolean; onGo: () => void; onStop: () => void; onReset: () => void; small?: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const stage = new Stage(canvas);
    stageRef.current = stage;
    return () => {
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
  return (
    <div className="space-y-2" data-testid="blocks-stage">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={onGo} className="rounded-full bg-emerald-500 px-4 py-1.5 text-base font-black text-white shadow-sm ring-2 ring-emerald-300 hover:bg-emerald-400" data-testid="blocks-go" title="Green flag: run the program">
          🏁 Go
        </button>
        <button type="button" onClick={onStop} disabled={!running} className="rounded-full bg-rose-500 px-4 py-1.5 text-base font-black text-white shadow-sm ring-2 ring-rose-300 hover:bg-rose-400 disabled:opacity-40" data-testid="blocks-stop">
          🛑 Stop
        </button>
        <button type="button" onClick={onReset} className="rounded-full bg-white px-3 py-1.5 text-sm font-extrabold text-slate-700 ring-2 ring-slate-200 hover:ring-slate-400">
          ↺ Reset
        </button>
        {running && <span className="text-xs font-bold text-emerald-700">running…</span>}
      </div>
      <canvas
        ref={canvasRef}
        tabIndex={0}
        aria-label="The stage. Click it, then use the keys your program listens for."
        className={cx("block w-full rounded-2xl bg-white shadow-inner ring-2 ring-slate-200 focus:outline-none focus:ring-violet-400", small ? "max-w-[360px]" : "max-w-[480px]")}
        style={{ aspectRatio: `${STAGE_W} / ${STAGE_H}`, touchAction: "none" }}
      />
      <p className="text-xs text-slate-500">Click the stage first so it hears your keys.</p>
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * Hub / classmate view: stage only
 * ------------------------------------------------------------------ */

function StagePlayer({ program, title }: { program: SnapProgram; title: string }) {
  const stageRef = useRef<Stage | null>(null);
  const [running, setRunning] = useState(false);
  const [ready, setReady] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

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
      <StageBox
        stageRef={stageRef}
        sprite={program.sprite}
        backdrop={program.backdrop}
        running={running}
        small
        onGo={() => {
          stageRef.current?.reset(program.sprite, program.backdrop);
          stageRef.current?.start();
        }}
        onStop={() => stageRef.current?.stopAll()}
        onReset={() => stageRef.current?.reset(program.sprite, program.backdrop)}
      />
      <details className="rounded-xl bg-slate-50 p-3 text-xs ring-1 ring-slate-200">
        <summary className="cursor-pointer font-bold text-slate-700">The blocks ({snapProgramLines(program).filter(Boolean).length} lines)</summary>
        <pre className="mt-2 whitespace-pre-wrap font-mono text-[11px] leading-relaxed text-slate-700">{snapProgramLines(program).join("\n")}</pre>
      </details>
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * The child's own program: editor + stage
 * ------------------------------------------------------------------ */

function Editor({ artifactId, program, title }: { artifactId: number; program: SnapProgram; title: string }) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const wsRef = useRef<import("blockly").WorkspaceSvg | null>(null);
  const modsRef = useRef<Mods | null>(null);
  const stageRef = useRef<Stage | null>(null);
  const saveTimer = useRef<number | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [running, setRunning] = useState(false);
  const [edited, setEdited] = useState(() => Boolean(readSaved(artifactId)));
  const saved = readSaved(artifactId);
  const [sprite, setSprite] = useState(saved?.sprite ?? program.sprite);
  const [backdrop, setBackdrop] = useState<SnapBackdrop>(saved?.backdrop ?? program.backdrop);
  const [problem, setProblem] = useState<string | null>(null);
  const spriteRef = useRef(sprite);
  const backdropRef = useRef(backdrop);
  spriteRef.current = sprite;
  backdropRef.current = backdrop;

  const currentSnap = useCallback((): SnapProgram | null => {
    const m = modsRef.current;
    const ws = wsRef.current;
    if (!m || !ws) return null;
    return m.defs.stateToSnap(ws, { title: program.title || title, sprite: spriteRef.current, backdrop: backdropRef.current, challenge: program.challenge, about: program.about });
  }, [program, title]);

  const persist = useCallback(() => {
    const m = modsRef.current;
    const ws = wsRef.current;
    if (!m || !ws) return;
    writeSaved(artifactId, { state: m.B.serialization.workspaces.save(ws), sprite: spriteRef.current, backdrop: backdropRef.current, at: Date.now() });
    setEdited(true);
  }, [artifactId]);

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
          toolbox: m.defs.TOOLBOX as never,
          renderer: "zelos",
          theme: m.defs.theme(),
          media: BLOCKLY_MEDIA,
          trashcan: true,
          scrollbars: true,
          sounds: false,
          zoom: { controls: true, wheel: false, startScale: 0.75, minScale: 0.45, maxScale: 1.3, pinch: true },
          move: { scrollbars: true, drag: true, wheel: true },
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
          if (e.isUiEvent || !ws) return;
          if (saveTimer.current) window.clearTimeout(saveTimer.current);
          saveTimer.current = window.setTimeout(persist, 400);
        });
        onResize = () => m.B.svgResize(ws!);
        window.addEventListener("resize", onResize);
        setStatus("ready");
      })
      .catch((err) => {
        console.warn("[blocks] editor failed", err);
        if (alive) setStatus("error");
      });
    return () => {
      alive = false;
      if (onResize) window.removeEventListener("resize", onResize);
      if (saveTimer.current) window.clearTimeout(saveTimer.current);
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

  useEffect(() => {
    if (stageRef.current) stageRef.current.onRunning = setRunning;
  }, [status]);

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
      if (!ws.getTopBlocks(false).some((b) => b.type === "snap_when_flag")) setProblem("Nothing happens on 🏁 yet. Drag a “when 🏁 clicked” block from Events and snap your blocks under it.");
      st.start();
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

  return (
    <div className="aik-lab space-y-3" data-testid="blocks-studio">
      {program.about && <p className="text-base font-semibold text-slate-800">🧩 {program.about}</p>}
      {/* Side by side only when this card itself is wide enough (container query), not the window: inside the Studio the card is a column. */}
      <div className="aik-lab-grid">
        <div className="relative min-h-[460px] overflow-hidden rounded-2xl ring-2 ring-slate-200">
          <div ref={hostRef} className="absolute inset-0" data-testid="blocks-editor" />
          {status === "loading" && <div className="absolute inset-0 flex items-center justify-center bg-white/80 text-sm font-bold text-slate-600">Getting the blocks ready…</div>}
          {status === "error" && <div className="absolute inset-0 flex items-center justify-center bg-white/90 p-4 text-center text-sm font-bold text-rose-700">The block editor didn't load. Check your connection, then open the program again.</div>}
        </div>
        <div className="space-y-3">
          <StageBox stageRef={stageRef} sprite={sprite} backdrop={backdrop} running={running} onGo={go} onStop={() => stageRef.current?.stopAll()} onReset={() => stageRef.current?.reset(sprite, backdrop)} />
          {problem && <Notice tone="warn">{problem}</Notice>}
          <div className="rounded-2xl bg-white p-3 ring-1 ring-slate-200">
            <p className="text-xs font-black uppercase tracking-wide text-violet-700">Sprite</p>
            <div className="mt-1 flex flex-wrap gap-1">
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
            <p className="mt-2 text-xs font-black uppercase tracking-wide text-violet-700">Backdrop</p>
            <div className="mt-1 flex flex-wrap gap-1">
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
          </div>
          {program.challenge && (
            <div className="rounded-2xl bg-amber-50 px-3 py-2 text-sm text-amber-900 ring-1 ring-amber-200" data-testid="blocks-challenge">
              <b>⭐ Try next:</b> {program.challenge}
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2 text-xs">
            {edited && <span className="font-semibold text-slate-600">✏️ You've changed the helper's program (saved on this device).</span>}
            {edited && (
              <button type="button" onClick={startOver} className="font-bold text-violet-700 underline underline-offset-2">
                Start over
              </button>
            )}
            <BigButton variant="ghost" onClick={download}>
              ⬇️ Save my blocks
            </BigButton>
          </div>
        </div>
      </div>
    </div>
  );
}
