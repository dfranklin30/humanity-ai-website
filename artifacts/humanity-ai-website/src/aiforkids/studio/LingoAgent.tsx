/**
 * Kids AI Studio — Lingo and Agent Maker views.
 *
 * Lingo: an AI word explained by the child's hero. Five pages, then a check
 * with instant feedback, then where the word shows up in real life and in
 * this Studio.
 *
 * Agent Maker: the agent's card, and three tabs:
 *   Talk           chat with the agent; every answer comes with a thinking
 *                  panel (goal → plan → tool → answer) drawn from the JSON
 *                  record the server sends back (AgentTurn);
 *   Train & test   the behaviour tests written from the child's rule. The
 *                  child runs each one, judges pass/fail, fixes the rules
 *                  with a Change order, and only a fully passing agent is
 *                  "launch-ready" for the Hub: the same loop real agents go
 *                  through before anyone hosts them;
 *   Notebook       what it knows, including what the child taught it.
 */
import { useContext, useEffect, useRef, useState } from "react";
import { cx } from "../components/ui";
import { ApiError, childRequest, childSubmit, hubRequest, hubSubmit, waitForRequest, type Artifact, type Book } from "./api";
import { BigButton, BookView, Notice } from "./components";
import { RobotViewContext } from "./RobotMission";

/* ------------------------------------------------------------------ *
 * Lingo
 * ------------------------------------------------------------------ */

type Lingo = { term: string; meaning?: string; title: string; kidDefinition: string; pages: { text: string; scene?: string }[]; realExample?: string; check: { q: string; options: string[]; answer: number; why: string }[]; tryIt?: string; /** The lesson drawn and read aloud as a picture book (same pipeline as Story Maker). */ book?: Book };

const SCENE_EMOJI: [RegExp, string][] = [
  [/owl/i, "🦉"],
  [/robot/i, "🤖"],
  [/dragon/i, "🐉"],
  [/cat/i, "🐱"],
  [/dog|puppy/i, "🐶"],
  [/book|library|shelf/i, "📚"],
  [/kitchen|chef|cook/i, "🍳"],
  [/moon|space|rocket|planet/i, "🚀"],
  [/rain|storm|cloud/i, "🌧️"],
  [/prize|win|trophy/i, "🏆"],
  [/question|ask/i, "❓"],
  [/notebook|notes|write/i, "📝"],
  [/laugh|funny|silly|wrong/i, "😂"],
];
function sceneEmoji(scene = "", i = 0): string {
  for (const [re, e] of SCENE_EMOJI) if (re.test(scene)) return e;
  return ["✨", "💡", "🔍", "⚠️", "🎯", "⭐"][i % 6];
}

export function LingoView({ artifact, compact }: { artifact: Artifact; compact?: boolean }) {
  let l: Lingo | null = null;
  try {
    l = JSON.parse(artifact.content);
  } catch {
    /* fall through */
  }
  const [page, setPage] = useState(0);
  const [picked, setPicked] = useState<Record<number, number>>({});
  if (!l || !Array.isArray(l.pages)) return <Notice>This lesson didn't load. Try making it again!</Notice>;
  const total = l.pages.length;
  // With a picture book, the book is the lesson and the check sits under it.
  const hasBook = Boolean(l.book && Array.isArray(l.book.pages) && l.book.pages.length);
  const atCheck = hasBook || page >= total;
  const score = l.check.filter((c, i) => picked[i] === c.answer).length;
  const answered = Object.keys(picked).length;
  return (
    <div className="space-y-3" data-testid="lingo-view">
      <div className="flex flex-wrap items-center gap-2">
        <span className="rounded-full bg-indigo-600 px-3 py-1 text-sm font-black text-white">🗣️ {l.term}</span>
        <span className="text-sm font-semibold text-slate-700">{l.kidDefinition}</span>
      </div>
      {hasBook && l.book && (
        <div data-testid="lingo-book">
          <BookView artifactId={artifact.id} book={l.book} compact={compact} />
        </div>
      )}
      {!atCheck ? (
        <div className="rounded-3xl bg-white p-5 ring-2 ring-indigo-100" data-testid={`lingo-page-${page + 1}`}>
          <div className="flex items-start gap-4">
            <span className="text-5xl" aria-hidden>
              {sceneEmoji(l.pages[page].scene, page)}
            </span>
            <div className="min-w-0">
              <p className="text-xs font-black uppercase tracking-wide text-indigo-600">
                Page {page + 1} of {total}
              </p>
              <p className="mt-1 text-lg leading-relaxed text-slate-900">{l.pages[page].text}</p>
              {l.pages[page].scene && <p className="mt-2 text-xs italic text-slate-500">Picture: {l.pages[page].scene}</p>}
            </div>
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <button type="button" disabled={page === 0} onClick={() => setPage((p) => p - 1)} className="rounded-full bg-white px-4 py-2 text-sm font-extrabold text-slate-700 ring-2 ring-slate-200 hover:ring-slate-400 disabled:opacity-40">
              ← Back
            </button>
            <BigButton onClick={() => setPage((p) => p + 1)} className="!px-5 !py-2 !text-base">
              {page + 1 === total ? (l.check.length ? "Try the check →" : "Finish →") : "Next →"}
            </BigButton>
            <div className="ml-auto flex gap-1" aria-hidden>
              {l.pages.map((_, i) => (
                <span key={i} className={cx("h-2 w-2 rounded-full", i === page ? "bg-indigo-600" : i < page ? "bg-indigo-300" : "bg-slate-200")} />
              ))}
            </div>
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          {l.check.length > 0 && (
            <div className="rounded-3xl bg-amber-50 p-4 ring-2 ring-amber-200" data-testid="lingo-check">
              <p className="text-xs font-black uppercase tracking-wide text-amber-800">Quick check · {score} of {l.check.length} right</p>
              {l.check.map((c, i) => (
                <div key={i} className="mt-3">
                  <p className="font-extrabold text-slate-900">
                    {i + 1}. {c.q}
                  </p>
                  <div className="mt-1 flex flex-wrap gap-2">
                    {c.options.map((o, j) => {
                      const chosen = picked[i] === j;
                      const done = picked[i] !== undefined;
                      const right = j === c.answer;
                      return (
                        <button
                          key={j}
                          type="button"
                          disabled={done}
                          onClick={() => setPicked((p) => ({ ...p, [i]: j }))}
                          className={cx("rounded-2xl px-3 py-1.5 text-sm font-bold ring-2 transition", done && right ? "bg-emerald-500 text-white ring-emerald-500" : chosen ? "bg-rose-100 text-rose-900 ring-rose-300" : "bg-white text-slate-800 ring-slate-200 hover:ring-indigo-300 disabled:opacity-70")}
                        >
                          {o}
                        </button>
                      );
                    })}
                  </div>
                  {picked[i] !== undefined && <p className="mt-1 text-sm text-slate-700">{picked[i] === c.answer ? "✅ Yes!" : "🤔 Not quite."} {c.why}</p>}
                </div>
              ))}
              {answered === l.check.length && <p className="mt-3 text-base font-black text-emerald-800">{score === l.check.length ? "🏆 You've got it. You can explain this word to a friend now." : "Nice try! Read the pages once more and go again."}</p>}
            </div>
          )}
          {l.realExample && (
            <p className="rounded-2xl bg-white px-4 py-3 text-sm text-slate-800 ring-1 ring-slate-200">
              <b>🌍 In real life:</b> {l.realExample}
            </p>
          )}
          {l.tryIt && (
            <p className="rounded-2xl bg-indigo-50 px-4 py-3 text-sm text-indigo-900 ring-1 ring-indigo-200">
              <b>🎒 Try it in the Studio:</b> {l.tryIt}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => setPage(0)} className="rounded-full bg-white px-4 py-2 text-sm font-extrabold text-slate-700 ring-2 ring-slate-200 hover:ring-slate-400">
              ↺ Read it again
            </button>
            {answered > 0 && (
              <button type="button" onClick={() => setPicked({})} className="rounded-full bg-white px-4 py-2 text-sm font-extrabold text-slate-700 ring-2 ring-slate-200 hover:ring-slate-400">
                Retry the check
              </button>
            )}
          </div>
        </div>
      )}
      {compact && <p className="text-xs text-slate-500">{total} pages · {l.check.length} check questions</p>}
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * Agent Maker
 * ------------------------------------------------------------------ */

type AgentSpec = { name: string; job: string; personality: string; rule: string; tools: string[]; greeting: string; notebook: string[]; memory: string[]; tryAsking: string[]; tests: { ask: string; should: string }[] };
type AgentTurn = { agent: true; goal: string; plan: string[]; tool: { id: string; name: string; input: string; output: string } | null; say: string; learned?: string };
type Msg = { role: "user" | "agent" | "system"; text: string; turn?: AgentTurn };

const TOOL_LABEL: Record<string, string> = { lookup: "📓 look things up", remember: "🧠 remember", math: "🧮 calculator", time: "🕒 clock", dice: "🎲 dice" };

function parseTurn(message: string | null | undefined): AgentTurn | null {
  try {
    const j = JSON.parse(message ?? "");
    return j && j.agent === true && typeof j.say === "string" ? (j as AgentTurn) : null;
  } catch {
    return null;
  }
}

const testsKey = (id: number) => `aik-agent-tests-${id}`;

export function AgentView({ artifact, compact }: { artifact: Artifact; compact?: boolean }) {
  const ctx = useContext(RobotViewContext);
  let spec: AgentSpec | null = null;
  try {
    spec = JSON.parse(artifact.content);
  } catch {
    /* fall through */
  }
  const [tab, setTab] = useState<"talk" | "test" | "notebook">("talk");
  const [messages, setMessages] = useState<Msg[]>([]);
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState("");
  const [memory, setMemory] = useState<string[]>([]);
  const [results, setResults] = useState<Record<number, "pass" | "fail">>(() => {
    try {
      return JSON.parse(localStorage.getItem(testsKey(artifact.id)) ?? "{}");
    } catch {
      return {};
    }
  });
  const [testReplies, setTestReplies] = useState<Record<number, AgentTurn>>({});
  const listRef = useRef<HTMLDivElement | null>(null);
  const interactive = ctx.interactive === true;

  useEffect(() => {
    if (spec) {
      setMessages([{ role: "agent", text: spec.greeting }]);
      setMemory(Array.isArray(spec.memory) ? spec.memory : []);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [artifact.id]);
  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: "smooth" });
  }, [messages]);

  if (!spec) return <Notice>This agent didn't load. Try making it again!</Notice>;
  const s = spec;

  async function talk(text: string): Promise<AgentTurn | null> {
    if (busy) return null;
    setBusy(true);
    setMessages((m) => [...m, { role: "user", text }]);
    try {
      const staff = ctx.audience === "staff";
      const { request } = staff
        ? await hubSubmit({ mode: "agent", kind: "chat", projectArtifactId: artifact.id, input: { message: text } })
        : await childSubmit({ mode: "agent", kind: "chat", projectArtifactId: artifact.id, input: { message: text } });
      const settled = await waitForRequest(request.id, staff ? hubRequest : childRequest, undefined, 120_000);
      const turn = settled.status === "done" ? parseTurn(settled.message) : null;
      if (turn) {
        setMessages((m) => [...m, { role: "agent", text: turn.say, turn }]);
        if (turn.learned) setMemory((mem) => [...mem, turn.learned!]);
        return turn;
      }
      setMessages((m) => [...m, { role: "system", text: settled.message ?? "Your agent got stuck. Try again!" }]);
      return null;
    } catch (err) {
      setMessages((m) => [...m, { role: "system", text: err instanceof ApiError ? err.message : "Your agent is taking a break. Try again in a moment." }]);
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function runTest(i: number) {
    const turn = await talk(s.tests[i].ask);
    if (turn) {
      setTestReplies((r) => ({ ...r, [i]: turn }));
      setTab("test");
    }
  }
  function judge(i: number, v: "pass" | "fail") {
    const next = { ...results, [i]: v };
    setResults(next);
    try {
      localStorage.setItem(testsKey(artifact.id), JSON.stringify(next));
    } catch {
      /* fine */
    }
  }

  const passed = s.tests.filter((_, i) => results[i] === "pass").length;
  const launchReady = s.tests.length > 0 && passed === s.tests.length;

  const card = (
    <div className="rounded-3xl bg-white p-4 ring-2 ring-fuchsia-100" data-testid="agent-card">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-3xl" aria-hidden>
          🕵️
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-xl font-black text-slate-900">{s.name}</p>
          <p className="text-sm text-slate-700">{s.job}</p>
        </div>
        {launchReady ? <span className="rounded-full bg-emerald-500 px-3 py-1 text-xs font-black text-white">🚀 Launch-ready</span> : <span className="rounded-full bg-amber-100 px-3 py-1 text-xs font-black text-amber-900">🧪 {passed} of {s.tests.length} tests passed</span>}
      </div>
      <div className="mt-2 flex flex-wrap gap-1.5 text-xs">
        <span className="rounded-full bg-fuchsia-50 px-2 py-0.5 font-bold text-fuchsia-900 ring-1 ring-fuchsia-200">😊 {s.personality}</span>
        <span className="rounded-full bg-rose-50 px-2 py-0.5 font-bold text-rose-900 ring-1 ring-rose-200">📏 Rule: {s.rule}</span>
        {s.tools.map((t) => (
          <span key={t} className="rounded-full bg-sky-50 px-2 py-0.5 font-bold text-sky-900 ring-1 ring-sky-200">
            {TOOL_LABEL[t] ?? t}
          </span>
        ))}
      </div>
    </div>
  );

  if (!interactive || compact) {
    return (
      <div className="space-y-3" data-testid="agent-view">
        {card}
        <p className="text-xs text-slate-500">{ctx.audience === "kid" ? "An agent only talks to the person who built it. Make your own in Agent Maker!" : "Open it from My work to talk to it."}</p>
        <details className="rounded-2xl bg-slate-50 p-3 text-sm ring-1 ring-slate-200">
          <summary className="cursor-pointer font-bold text-slate-700">📓 Notebook ({s.notebook.length + memory.length})</summary>
          <ul className="mt-2 list-disc pl-5 text-slate-700">{[...s.notebook, ...memory].map((f, i) => <li key={i}>{f}</li>)}</ul>
        </details>
      </div>
    );
  }

  return (
    <div className="space-y-3" data-testid="agent-view">
      {card}
      <div className="flex gap-1 rounded-full bg-fuchsia-50 p-1" role="tablist">
        {(
          [
            ["talk", "💬 Talk"],
            ["test", `🧪 Train & test (${passed}/${s.tests.length})`],
            ["notebook", `📓 Notebook (${s.notebook.length + memory.length})`],
          ] as const
        ).map(([id, label]) => (
          <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)} className={cx("rounded-full px-3 py-1.5 text-xs font-extrabold", tab === id ? "bg-white text-fuchsia-900 shadow" : "text-fuchsia-800 hover:bg-white/60")}>
            {label}
          </button>
        ))}
      </div>

      {tab === "talk" && (
        <div className="space-y-2" data-testid="agent-talk">
          <div ref={listRef} className="max-h-[420px] space-y-2 overflow-y-auto rounded-2xl bg-slate-50 p-3 ring-1 ring-slate-200">
            {messages.map((m, i) => (
              <div key={i} className={cx("flex", m.role === "user" ? "justify-end" : "justify-start")}>
                <div className={cx("max-w-[92%] rounded-2xl px-3 py-2 text-sm", m.role === "user" ? "bg-violet-600 text-white" : m.role === "system" ? "bg-amber-50 text-amber-900 ring-1 ring-amber-200" : "bg-white text-slate-900 ring-1 ring-slate-200")}>
                  {m.turn && <ThinkingPanel turn={m.turn} />}
                  <p className={cx(m.turn && "mt-2 border-t border-slate-100 pt-2")}>{m.role === "agent" ? `${s.name}: ` : ""}{m.text}</p>
                </div>
              </div>
            ))}
            {busy && <p className="text-xs font-bold text-slate-500">🤔 {s.name} is thinking…</p>}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {s.tryAsking.map((t) => (
              <button key={t} type="button" disabled={busy} onClick={() => void talk(t)} className="rounded-full bg-white px-3 py-1 text-xs font-bold text-fuchsia-900 ring-1 ring-fuchsia-200 hover:ring-fuchsia-400 disabled:opacity-50">
                {t}
              </button>
            ))}
          </div>
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              const t = draft.trim();
              if (!t) return;
              setDraft("");
              void talk(t);
            }}
          >
            <input value={draft} onChange={(e) => setDraft(e.target.value)} maxLength={300} placeholder={`Say something to ${s.name}…`} className="min-w-0 flex-1 rounded-2xl border-2 border-slate-200 px-3 py-2 text-base focus:border-fuchsia-400 focus:outline-none" disabled={busy} data-testid="agent-input" />
            <BigButton type="submit" disabled={busy || !draft.trim()} className="!px-4 !py-2 !text-base">
              Send
            </BigButton>
          </form>
        </div>
      )}

      {tab === "test" && (
        <div className="space-y-3" data-testid="agent-tests">
          <p className="text-sm text-slate-700">
            Before an agent is launched for other people, it gets tested. Run each test, read what {s.name} did in its thinking panel, and judge it. If it fails, fix its rule with a <b>Change it</b> order on the left and run the test again.
          </p>
          {s.tests.map((t, i) => {
            const reply = testReplies[i];
            return (
              <div key={i} className={cx("rounded-2xl p-3 ring-2", results[i] === "pass" ? "bg-emerald-50 ring-emerald-200" : results[i] === "fail" ? "bg-rose-50 ring-rose-200" : "bg-white ring-slate-200")} data-testid={`agent-test-${i}`}>
                <p className="text-xs font-black uppercase tracking-wide text-slate-500">Test {i + 1}</p>
                <p className="font-extrabold text-slate-900">Ask: “{t.ask}”</p>
                <p className="text-sm text-slate-700">It should: {t.should}</p>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <button type="button" disabled={busy} onClick={() => void runTest(i)} className="rounded-full bg-sky-600 px-3 py-1 text-xs font-extrabold text-white hover:bg-sky-500 disabled:opacity-50">
                    ▶ Run test
                  </button>
                  {reply && (
                    <>
                      <button type="button" onClick={() => judge(i, "pass")} className={cx("rounded-full px-3 py-1 text-xs font-extrabold ring-2", results[i] === "pass" ? "bg-emerald-500 text-white ring-emerald-500" : "bg-white text-emerald-800 ring-emerald-300")}>
                        ✅ It passed
                      </button>
                      <button type="button" onClick={() => judge(i, "fail")} className={cx("rounded-full px-3 py-1 text-xs font-extrabold ring-2", results[i] === "fail" ? "bg-rose-500 text-white ring-rose-500" : "bg-white text-rose-800 ring-rose-300")}>
                        ❌ It failed
                      </button>
                    </>
                  )}
                </div>
                {reply && (
                  <div className="mt-2 rounded-xl bg-white p-2 text-sm ring-1 ring-slate-200">
                    <ThinkingPanel turn={reply} />
                    <p className="mt-2 border-t border-slate-100 pt-2">{s.name}: {reply.say}</p>
                  </div>
                )}
              </div>
            );
          })}
          <div className={cx("rounded-2xl p-3 text-sm ring-2", launchReady ? "bg-emerald-50 ring-emerald-300" : "bg-slate-50 ring-slate-200")}>
            {launchReady ? (
              <p className="font-extrabold text-emerald-900">🚀 All tests passed. {s.name} is launch-ready: press <b>Put in the Hub</b> so your class can meet it. That's what launching an agent means: tested first, then hosted for others.</p>
            ) : (
              <p className="text-slate-700">
                <b>Launch checklist:</b> {passed} of {s.tests.length} tests passed. An agent that fails a test isn't ready: change its rule, run the test again.
              </p>
            )}
          </div>
        </div>
      )}

      {tab === "notebook" && (
        <div className="space-y-2" data-testid="agent-notebook">
          <p className="text-sm text-slate-700">This is what {s.name} can look up. When you tell it something to remember, it lands here, and it stays.</p>
          <ul className="space-y-1">
            {s.notebook.map((f, i) => (
              <li key={`n${i}`} className="rounded-xl bg-white px-3 py-1.5 text-sm text-slate-800 ring-1 ring-slate-200">
                📓 {f}
              </li>
            ))}
            {memory.map((f, i) => (
              <li key={`m${i}`} className="rounded-xl bg-fuchsia-50 px-3 py-1.5 text-sm text-fuchsia-950 ring-1 ring-fuchsia-200">
                🧠 {f} <span className="text-xs text-fuchsia-700">· you taught it this</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/** Goal → plan → tool → answer: the part a child is here to see. */
function ThinkingPanel({ turn }: { turn: AgentTurn }) {
  return (
    <div className="rounded-xl bg-slate-50 p-2 text-xs ring-1 ring-slate-200" data-testid="thinking-panel">
      <p className="font-black uppercase tracking-wide text-slate-500">🧠 Thinking</p>
      <p>
        <b>Goal:</b> {turn.goal}
      </p>
      <ol className="ml-4 list-decimal">
        {turn.plan.map((p, i) => (
          <li key={i}>{p}</li>
        ))}
      </ol>
      {turn.tool ? (
        <p className="mt-1 rounded-lg bg-sky-50 px-2 py-1 text-sky-950 ring-1 ring-sky-200">
          <b>Tool:</b> {turn.tool.name} ← “{turn.tool.input}” → <span className="whitespace-pre-wrap">{turn.tool.output}</span>
        </p>
      ) : (
        <p className="mt-1 text-slate-500">No tool needed this time.</p>
      )}
    </div>
  );
}
