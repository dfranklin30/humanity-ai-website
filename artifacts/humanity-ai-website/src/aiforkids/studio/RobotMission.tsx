/**
 * Kids AI Studio — Robotics Lab build missions.
 *
 * The robot is not handed over finished. Its plan is a mission: build steps,
 * code steps and tests, and the child does every one of them with their LEGO
 * SPIKE set and the SPIKE app next to this window. The Studio
 * shows one step at a time. A code step has a ladder of help — three hints of
 * growing detail, then "show me" for that step's blocks — and "I'm stuck"
 * hands the step to the helper. Facilitators and staff see the answer key.
 *
 * Who is looking decides the view (RobotViewContext):
 *   kid + interactive   the child's own robot: the step player, progress saved
 *   kid                 a classmate's robot in the Hub: an overview, no answers
 *   staff               facilitator / Hub: the full answer key (+ the maker's progress)
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { cx } from "../components/ui";
import { ApiError, childRobotProgress, childRobotStep, fRobotProgress, ROBOT_KIT_LABEL, type Mission, type RobotPlan, type RobotProgress, type StepAction } from "./api";
import { BigButton, Notice, SPIKE_APP_URL, spikeBlockColor } from "./components";

export type RobotViewContextValue = {
  audience: "kid" | "staff";
  /** The child's own robot in the Studio: progress is saved and every button works. */
  interactive?: boolean;
  /** "I'm stuck" / a test that went wrong: open the helper with this step in mind. */
  onStuck?: (step: { id: string; label: string; detail?: string }) => void;
};
export const RobotViewContext = createContext<RobotViewContextValue>({ audience: "kid" });

/** Word Blocks drawn as coloured chips, indented the way they nest in the SPIKE app. */
export function BlockChips({ lines }: { lines: string[] }) {
  const color = spikeBlockColor;
  return (
    <div className="flex flex-col items-start gap-1" data-testid="block-chips">
      {lines.map((line, i) => {
        const indent = line.length - line.trimStart().length;
        return (
          <span key={i} className={cx("rounded-lg px-3 py-1 text-sm font-bold shadow-sm", color(line))} style={{ marginLeft: `${indent * 0.75}rem` }}>
            {line.trim()}
          </span>
        );
      })}
    </div>
  );
}

/** The SPIKE app in its own window on the left, so the mission can sit beside it. */
function openBeside(url: string, name: string): boolean {
  try {
    const w = Math.round(window.screen.availWidth * 0.6);
    const h = window.screen.availHeight;
    const win = window.open(url, name, `popup=yes,left=0,top=0,width=${w},height=${h}`);
    if (win) {
      win.focus();
      return true;
    }
  } catch {
    /* fall through to a normal tab */
  }
  return false;
}

type FlatStep =
  | { phase: "build"; id: string; n: number; do: string; why: string; check: string }
  | { phase: "code"; id: string; n: number; goal: string; hints: [string, string, string]; blocks: string[] }
  | { phase: "test"; id: string; n: number; do: string; expect: string };

function flatten(m: Mission): FlatStep[] {
  return [
    ...m.build.map((s, i) => ({ phase: "build" as const, n: i + 1, ...s })),
    ...m.code.map((s, i) => ({ phase: "code" as const, n: i + 1, ...s })),
    ...m.test.map((s, i) => ({ phase: "test" as const, n: i + 1, ...s })),
  ];
}

const PHASE = {
  build: { label: "1 · Build it", dot: "bg-amber-400", ring: "ring-amber-200", tint: "bg-amber-50", text: "text-amber-800" },
  code: { label: "2 · Code it", dot: "bg-violet-500", ring: "ring-violet-200", tint: "bg-violet-50", text: "text-violet-800" },
  test: { label: "3 · Test it", dot: "bg-emerald-500", ring: "ring-emerald-200", tint: "bg-emerald-50", text: "text-emerald-800" },
} as const;

const TEST_ANSWERS = ["It did nothing", "It spun in circles", "It didn't stop", "Something else happened"];

/** Robotics Lab: which view of a mission robot to show, from who is looking. */
export function RobotMissionView({ artifactId, childId, plan }: { artifactId: number; childId: number | null; plan: RobotPlan }) {
  const ctx = useContext(RobotViewContext);
  if (!plan.mission) return null;
  if (ctx.audience === "staff") return <AnswerKey artifactId={artifactId} childId={childId} plan={plan} />;
  if (ctx.interactive) return <MissionPlayer artifactId={artifactId} plan={plan} onStuck={ctx.onStuck} />;
  return <MissionOverview plan={plan} />;
}

function Header({ plan }: { plan: RobotPlan }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="text-xs font-black uppercase tracking-wide text-amber-700">🧱 LEGO {plan.kit ? ROBOT_KIT_LABEL[plan.kit] : "SPIKE"} mission</p>
      {plan.job && <p className="text-sm font-semibold text-slate-600">🤖 {plan.job}</p>}
    </div>
  );
}

function PartsList({ plan, open }: { plan: RobotPlan; open?: boolean }) {
  return (
    <details className="rounded-2xl bg-white px-4 py-2 ring-1 ring-slate-200" open={open}>
      <summary className="cursor-pointer text-sm font-extrabold text-slate-800">🧰 What you need ({plan.parts?.length ?? 0})</summary>
      <ul className="mt-1 list-disc pl-5 text-sm text-slate-700">{(plan.parts ?? []).map((p, i) => <li key={i}>{p}</li>)}</ul>
      {plan.note && <p className="mt-1 text-sm font-semibold text-amber-900">{plan.note}</p>}
    </details>
  );
}

function OpenAppButton() {
  const url = SPIKE_APP_URL;
  const [note, setNote] = useState<string | null>(null);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <a
        href={url}
        target="_blank"
        rel="noopener noreferrer"
        onClick={(e) => {
          if (openBeside(url, "aik-spike-app")) {
            e.preventDefault();
            setNote("SPIKE opened on the left. Put this window on the right so you can see both.");
          }
        }}
        className="inline-flex w-fit items-center gap-2 rounded-2xl bg-amber-400 px-4 py-2 text-base font-extrabold text-amber-950 shadow-sm ring-2 ring-amber-500/40 hover:bg-amber-300"
        data-testid="spike-app-link"
      >
        🧱 Open SPIKE beside me <span aria-hidden>↗</span>
      </a>
      {note && <span className="text-xs font-semibold text-slate-600">{note}</span>}
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * The child's own robot: one step at a time
 * ------------------------------------------------------------------ */

function MissionPlayer({ artifactId, plan, onStuck }: { artifactId: number; plan: RobotPlan; onStuck?: RobotViewContextValue["onStuck"] }) {
  const steps = useMemo(() => flatten(plan.mission!), [plan.mission]);
  const [progress, setProgress] = useState<RobotProgress | null>(null);
  const [at, setAt] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const cardRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let alive = true;
    childRobotProgress(artifactId)
      .then((p) => {
        if (!alive) return;
        setProgress(p);
        // Pick up where they left off: the first step not done yet.
        const first = steps.findIndex((s) => !p.steps[s.id]?.done);
        setAt(first === -1 ? steps.length : first);
      })
      .catch(() => alive && (setProgress({ steps: {}, total: steps.length }), setAt(0)));
    return () => {
      alive = false;
    };
  }, [artifactId, steps]);

  const act = useCallback(
    async (stepId: string, action: StepAction) => {
      setBusy(true);
      setError(null);
      try {
        const p = await childRobotStep(artifactId, stepId, action);
        setProgress(p);
        return p;
      } catch (err) {
        setError(err instanceof ApiError ? err.message : "That didn't save. Try again!");
        return null;
      } finally {
        setBusy(false);
      }
    },
    [artifactId],
  );

  if (!progress || at === null) return <p className="text-sm font-semibold text-slate-600">Getting your mission ready…</p>;
  const doneCount = steps.filter((s) => progress.steps[s.id]?.done).length;
  const finished = at >= steps.length;
  const go = (i: number) => {
    setAt(Math.max(0, Math.min(steps.length, i)));
    cardRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  };

  return (
    <div className="space-y-3" data-testid="robot-mission">
      <Header plan={plan} />
      <div className="flex flex-wrap items-center gap-3">
        <OpenAppButton />
        <span className="text-sm font-extrabold text-slate-700" data-testid="mission-count">
          {doneCount} of {steps.length} steps done
        </span>
      </div>
      {/* Progress dots: one per step, coloured by phase; tap to jump. */}
      <div className="flex flex-wrap gap-1.5" aria-label="Mission steps">
        {steps.map((s, i) => {
          const p = progress.steps[s.id];
          return (
            <button
              key={s.id}
              type="button"
              onClick={() => go(i)}
              title={`${PHASE[s.phase].label}, step ${s.n}`}
              className={cx(
                "h-3.5 w-3.5 rounded-full ring-2 transition",
                p?.done ? PHASE[s.phase].dot : "bg-white",
                i === at ? "ring-slate-800 scale-125" : PHASE[s.phase].ring,
                p?.stuck && !p.done && "ring-rose-500",
              )}
              aria-label={`${PHASE[s.phase].label}, step ${s.n}${p?.done ? ", done" : ""}`}
            />
          );
        })}
      </div>
      <PartsList plan={plan} />
      {plan.safetyNote && <Notice tone="warn">🦺 {plan.safetyNote}</Notice>}
      {error && <Notice>{error}</Notice>}

      <div ref={cardRef}>
        {finished ? (
          <MissionComplete plan={plan} onBack={() => go(steps.length - 1)} />
        ) : (
          <StepCard
            key={steps[at].id}
            step={steps[at]}
            progress={progress.steps[steps[at].id]}
            busy={busy}
            onAct={(action) => act(steps[at].id, action)}
            onNext={() => go(at + 1)}
            onPrev={at > 0 ? () => go(at - 1) : undefined}
            onStuck={onStuck}
          />
        )}
      </div>
    </div>
  );
}

function StepCard({
  step,
  progress,
  busy,
  onAct,
  onNext,
  onPrev,
  onStuck,
}: {
  step: FlatStep;
  progress?: { done: boolean; hints: number; revealed: boolean; stuck: boolean };
  busy: boolean;
  onAct: (a: StepAction) => Promise<RobotProgress | null>;
  onNext: () => void;
  onPrev?: () => void;
  onStuck?: RobotViewContextValue["onStuck"];
}) {
  const ph = PHASE[step.phase];
  const hints = progress?.hints ?? 0;
  const editor = "the SPIKE app";
  const label = step.phase === "code" ? step.goal : step.do;

  async function done() {
    const p = await onAct("done");
    if (p) onNext();
  }
  async function stuck(detail?: string) {
    await onAct("stuck");
    onStuck?.({ id: step.id, label, detail });
  }

  return (
    <div className={cx("rounded-3xl p-5 ring-2", ph.tint, ph.ring)} data-testid={`mission-step-${step.id}`}>
      <p className={cx("text-xs font-black uppercase tracking-wide", ph.text)}>
        {ph.label} · step {step.n}
        {progress?.done && <span className="ml-2 rounded-full bg-emerald-600 px-2 py-0.5 text-white">done ✓</span>}
      </p>

      {step.phase === "build" && (
        <>
          <p className="mt-2 text-xl font-extrabold leading-snug text-slate-900">{step.do}</p>
          {step.why && <p className="mt-1 text-sm text-slate-600">Why: {step.why}</p>}
          {step.check && <p className="mt-3 rounded-2xl bg-white px-3 py-2 text-base font-bold text-slate-800 ring-1 ring-amber-200">👀 Check: {step.check}</p>}
        </>
      )}

      {step.phase === "code" && (
        <>
          <p className="mt-2 text-xl font-extrabold leading-snug text-slate-900">{step.goal}</p>
          <p className="mt-1 text-sm text-slate-600">Find the block{step.blocks.length > 1 ? "s" : ""} in {editor} and drag {step.blocks.length > 1 ? "them" : "it"} into your program yourself.</p>
          <div className="mt-3 space-y-2">
            {step.hints.slice(0, hints).map((h, i) => (
              <p key={i} className="rounded-2xl bg-white px-3 py-2 text-base text-slate-800 ring-1 ring-violet-200" data-testid={`hint-${i + 1}`}>
                <b>💡 Hint {i + 1}:</b> {h}
              </p>
            ))}
            {hints < 3 && (
              <button type="button" disabled={busy} onClick={() => void onAct("hint")} className="rounded-full bg-white px-4 py-1.5 text-sm font-extrabold text-violet-800 ring-2 ring-violet-200 hover:ring-violet-400 disabled:opacity-50" data-testid="next-hint">
                💡 {hints === 0 ? "I need a hint" : `Hint ${hints + 1}`}
              </button>
            )}
            {hints >= 3 && !progress?.revealed && (
              <button type="button" disabled={busy} onClick={() => void onAct("reveal")} className="rounded-full bg-white px-4 py-1.5 text-sm font-extrabold text-slate-700 ring-2 ring-slate-300 hover:ring-slate-500 disabled:opacity-50" data-testid="show-me">
                👀 Show me the block{step.blocks.length > 1 ? "s" : ""}
              </button>
            )}
            {progress?.revealed && (
              <div className="rounded-2xl bg-white p-3 ring-1 ring-violet-200">
                <p className="mb-2 text-xs font-bold uppercase tracking-wide text-violet-700">Here it is. Now build it in {editor}.</p>
                <BlockChips lines={step.blocks} />
              </div>
            )}
          </div>
        </>
      )}

      {step.phase === "test" && (
        <>
          <p className="mt-2 text-xl font-extrabold leading-snug text-slate-900">{step.do}</p>
          {step.expect && <p className="mt-1 text-base font-semibold text-emerald-800">It should: {step.expect}</p>}
          <p className="mt-3 text-sm font-bold text-slate-700">What happened?</p>
          <div className="mt-1 flex flex-wrap gap-2">
            <BigButton variant="primary" className="!px-4 !py-2 !text-base" disabled={busy} onClick={() => void done()}>
              🎉 It worked!
            </BigButton>
            {TEST_ANSWERS.map((a) => (
              <button key={a} type="button" disabled={busy} onClick={() => void stuck(a)} className="rounded-full bg-white px-3 py-1.5 text-sm font-bold text-slate-700 ring-1 ring-slate-300 hover:ring-rose-400 disabled:opacity-50">
                {a}
              </button>
            ))}
          </div>
        </>
      )}

      <div className="mt-4 flex flex-wrap items-center gap-2">
        {step.phase !== "test" && (
          <BigButton variant="primary" className="!px-4 !py-2 !text-base" disabled={busy} onClick={() => void done()}>
            ✓ I did it
          </BigButton>
        )}
        <BigButton variant="secondary" className="!px-4 !py-2 !text-base" disabled={busy} onClick={() => void stuck()}>
          🤔 I'm stuck
        </BigButton>
        <span className="flex-1" />
        {onPrev && (
          <button type="button" onClick={onPrev} className="text-sm font-bold text-slate-500 underline underline-offset-2">
            ← Back
          </button>
        )}
        <button type="button" onClick={onNext} className="text-sm font-bold text-slate-500 underline underline-offset-2">
          Skip for now →
        </button>
      </div>
    </div>
  );
}

function MissionComplete({ plan, onBack }: { plan: RobotPlan; onBack: () => void }) {
  const program = plan.mission!.code.flatMap((c) => c.blocks);
  return (
    <div className="rounded-3xl bg-emerald-50 p-5 ring-2 ring-emerald-200" data-testid="mission-complete">
      <p className="text-2xl font-black text-emerald-900">🎉 Mission complete!</p>
      <p className="mt-1 text-base text-slate-700">You built it and coded it yourself. Here is your whole program, so you can check it against yours or show a friend.</p>
      <div className="mt-3 rounded-2xl bg-white p-3 ring-1 ring-emerald-200">
        <BlockChips lines={program} />
      </div>
      <p className="mt-3 text-sm text-slate-600">Want more? Ask for a change (make it faster, add a light, add a sound) or remix it into a story or a game.</p>
      <button type="button" onClick={onBack} className="mt-2 text-sm font-bold text-slate-500 underline underline-offset-2">
        ← Back to the last step
      </button>
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * A classmate's robot (Hub Gallery): what it is, no answers
 * ------------------------------------------------------------------ */

function MissionOverview({ plan }: { plan: RobotPlan }) {
  const m = plan.mission!;
  return (
    <div className="space-y-3" data-testid="mission-overview">
      <Header plan={plan} />
      <PartsList plan={plan} open />
      <div className="rounded-2xl bg-white p-4 ring-1 ring-slate-200">
        <p className="text-sm font-extrabold text-slate-800">The mission</p>
        <ol className="mt-1 list-decimal space-y-0.5 pl-5 text-sm text-slate-700">
          {m.build.map((b) => <li key={b.id}>{b.do}</li>)}
          {m.code.map((c) => <li key={c.id}>Code: {c.goal}</li>)}
          {m.test.map((t) => <li key={t.id}>Test: {t.do}</li>)}
        </ol>
      </div>
      <p className="text-sm text-slate-600">Make your own version to try this mission yourself.</p>
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * Facilitators and staff: the answer key
 * ------------------------------------------------------------------ */

function AnswerKey({ artifactId, childId, plan }: { artifactId: number; childId: number | null; plan: RobotPlan }) {
  const m = plan.mission!;
  const [progress, setProgress] = useState<RobotProgress | null>(null);
  useEffect(() => {
    if (!childId) return;
    let alive = true;
    fRobotProgress(artifactId)
      .then((p) => alive && setProgress(p))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [artifactId, childId]);
  const mark = (id: string) => {
    const p = progress?.steps[id];
    if (!p) return null;
    return (
      <span className="ml-2 text-xs font-bold text-slate-500">
        {p.done ? "✓ done" : p.stuck ? "🤔 stuck" : ""}
        {p.hints ? ` · ${p.hints} hint${p.hints > 1 ? "s" : ""}` : ""}
        {p.revealed ? " · shown" : ""}
      </span>
    );
  };
  const program = m.code.flatMap((c) => c.blocks);
  return (
    <div className="space-y-3" data-testid="mission-answer-key">
      <Header plan={plan} />
      <p className="rounded-xl bg-slate-900 px-3 py-1.5 text-xs font-bold uppercase tracking-wide text-white">Answer key: facilitators only</p>
      {progress && (
        <p className="text-sm font-bold text-slate-700">
          The maker is on {Object.values(progress.steps).filter((s) => s.done).length} of {progress.total} steps.
        </p>
      )}
      <PartsList plan={plan} open />
      {plan.safetyNote && <Notice tone="warn">🦺 {plan.safetyNote}</Notice>}
      <div className="rounded-2xl bg-amber-50 p-4 ring-1 ring-amber-200">
        <p className="text-sm font-extrabold text-amber-900">1 · Build it</p>
        <ol className="mt-1 list-decimal space-y-1 pl-5 text-sm text-slate-800">
          {m.build.map((b) => (
            <li key={b.id}>
              {b.do}
              {mark(b.id)}
              {b.check && <span className="block text-xs text-slate-500">Check: {b.check}</span>}
            </li>
          ))}
        </ol>
      </div>
      <div className="rounded-2xl bg-violet-50 p-4 ring-1 ring-violet-200">
        <p className="text-sm font-extrabold text-violet-900">2 · Code it</p>
        <ol className="mt-1 list-decimal space-y-3 pl-5 text-sm text-slate-800">
          {m.code.map((c) => (
            <li key={c.id}>
              <b>{c.goal}</b>
              {mark(c.id)}
              <span className="block text-xs text-slate-600">Hint 1: {c.hints[0]}</span>
              <span className="block text-xs text-slate-600">Hint 2: {c.hints[1]}</span>
              <span className="block text-xs text-slate-600">Hint 3: {c.hints[2]}</span>
              <div className="mt-1">
                <BlockChips lines={c.blocks} />
              </div>
            </li>
          ))}
        </ol>
      </div>
      <div className="rounded-2xl bg-emerald-50 p-4 ring-1 ring-emerald-200">
        <p className="text-sm font-extrabold text-emerald-900">3 · Test it</p>
        <ol className="mt-1 list-decimal space-y-1 pl-5 text-sm text-slate-800">
          {m.test.map((t) => (
            <li key={t.id}>
              {t.do}
              {mark(t.id)}
              {t.expect && <span className="block text-xs text-slate-500">It should: {t.expect}</span>}
            </li>
          ))}
        </ol>
      </div>
      <div className="rounded-2xl bg-white p-4 ring-1 ring-slate-200">
        <p className="mb-2 text-sm font-extrabold text-slate-800">The whole program</p>
        <BlockChips lines={program} />
      </div>
      <OpenAppButton />
    </div>
  );
}
