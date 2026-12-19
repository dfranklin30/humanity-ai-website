/**
 * Advanced Special Training results (roadmap 6.2).
 *
 * A website is one HTML document, hardened on the server exactly like a game
 * and shown in the same locked sandbox. An adventure is JSON: pages with
 * choices; the reader taps a choice and the next page appears. Both land in
 * My stuff like any other piece and can go to the Hub Gallery.
 *
 * "Read it to me" reads the page and its choices in the Studio's own voice
 * (ElevenLabs, like the picture books), for the child who made it, a
 * classmate in the Gallery and staff in the Hub alike.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { ApiError, downloadUrl, speakAdventurePage, type Artifact, type VoiceChoice } from "./api";
import { GameFrame } from "./components";

export function SiteView({ artifact, compact }: { artifact: Artifact; compact?: boolean }) {
  return (
    <div className="space-y-3">
      <GameFrame html={artifact.content} title={artifact.title} tall={!compact} />
      {!compact && (
        <a href={downloadUrl(artifact.id)} className="inline-block rounded-2xl bg-white px-4 py-2 text-base font-bold text-indigo-800 ring-2 ring-indigo-200 hover:bg-indigo-50">
          ⬇️ Download the website (opens in any browser)
        </a>
      )}
    </div>
  );
}

export type AdventurePage = { id: string; text: string; choices: { text: string; go: string }[] };
export type Adventure = { format: "adventure"; title: string; start: string; pages: AdventurePage[] };

export function parseAdventure(content: string): Adventure | null {
  try {
    const j = JSON.parse(content);
    return j && Array.isArray(j.pages) && j.pages.length ? (j as Adventure) : null;
  } catch {
    return null;
  }
}

/** The reader voice a child picked in the Studio, if it is an ElevenLabs one; otherwise the house voice. */
function savedElevenVoice(): VoiceChoice | null {
  try {
    const v = JSON.parse(localStorage.getItem("aik.readVoice") || "null") as VoiceChoice | null;
    return v?.provider === "elevenlabs" && v.id ? v : null;
  } catch {
    return null;
  }
}

export function AdventureView({ artifact }: { artifact: Artifact }) {
  const story = useMemo(() => parseAdventure(artifact.content), [artifact.content]);
  const [at, setAt] = useState<string | null>(null);
  const [trail, setTrail] = useState<string[]>([]);
  const [reading, setReading] = useState<"idle" | "loading" | "playing">("idle");
  const [readError, setReadError] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const turn = useRef(0);
  // Turning the page (or leaving) stops the voice, like the picture books.
  useEffect(() => {
    turn.current++;
    audioRef.current?.pause();
    audioRef.current = null;
    setReading("idle");
    setReadError(null);
  }, [at]);
  useEffect(() => () => audioRef.current?.pause(), []);
  if (!story) return <p className="text-sm font-semibold text-slate-600">This adventure didn't load. Try again!</p>;
  const current = story.pages.find((p) => p.id === (at ?? story.start)) ?? story.pages[0];
  const ending = current.choices.length === 0;
  const endings = story.pages.filter((p) => p.choices.length === 0).length;
  const readAloud = async () => {
    if (reading === "playing") {
      audioRef.current?.pause();
      audioRef.current = null;
      setReading("idle");
      return;
    }
    if (reading === "loading") return;
    const mine = turn.current;
    setReading("loading");
    setReadError(null);
    try {
      const { audio, mime } = await speakAdventurePage(artifact.id, current.id, savedElevenVoice());
      if (mine !== turn.current) return; // the page turned while the voice was on its way
      const a = new Audio(`data:${mime};base64,${audio}`);
      audioRef.current = a;
      a.onended = () => setReading("idle");
      await a.play();
      setReading("playing");
    } catch (err) {
      if (mine !== turn.current) return;
      setReading("idle");
      setReadError(err instanceof ApiError ? err.message : "The reader is taking a break. Try again!");
    }
  };
  return (
    <div className="rounded-3xl bg-white p-5 ring-2 ring-indigo-100">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-black uppercase tracking-wide text-indigo-700">🗺️ Choose your own adventure · page {trail.length + 1}</p>
        <p className="text-xs font-semibold text-slate-500">
          {story.pages.length} pages · {endings} ending{endings === 1 ? "" : "s"}
        </p>
      </div>
      <p className="text-lg leading-relaxed text-slate-800">{current.text}</p>
      <button
        type="button"
        onClick={() => void readAloud()}
        disabled={reading === "loading"}
        className="mt-2 inline-flex w-fit items-center gap-2 rounded-2xl bg-indigo-100 px-4 py-2 text-base font-bold text-indigo-900 hover:bg-indigo-200 disabled:opacity-60"
        data-testid="adventure-read-aloud"
      >
        {reading === "playing" ? "⏸ Stop" : reading === "loading" ? "🔊 Getting ready…" : "🔊 Read it to me"}
      </button>
      {readError && <p className="mt-1 text-sm font-semibold text-slate-500">{readError}</p>}
      {ending ? (
        <div className="mt-4 rounded-2xl bg-emerald-50 p-3 ring-1 ring-emerald-200">
          <p className="font-black text-emerald-900">🏁 The End — one of {endings}.</p>
          <button
            type="button"
            onClick={() => {
              setAt(null);
              setTrail([]);
            }}
            className="mt-2 rounded-full bg-indigo-600 px-4 py-2 text-sm font-black text-white hover:bg-indigo-700"
          >
            ↩ Start over and pick a different path
          </button>
        </div>
      ) : (
        <div className="mt-4 flex flex-col gap-2">
          {current.choices.map((c, i) => (
            <button
              key={`${current.id}-${i}`}
              type="button"
              onClick={() => {
                setTrail((t) => [...t, current.id]);
                setAt(c.go);
              }}
              className="rounded-2xl bg-indigo-50 px-4 py-3 text-left text-base font-bold text-indigo-900 ring-1 ring-indigo-200 transition hover:bg-indigo-100"
            >
              ➜ {c.text}
            </button>
          ))}
        </div>
      )}
      {trail.length > 0 && !ending && (
        <button
          type="button"
          onClick={() => {
            const back = trail[trail.length - 1];
            setTrail((t) => t.slice(0, -1));
            setAt(back);
          }}
          className="mt-3 text-sm font-bold text-slate-500 underline"
        >
          ← Go back a page
        </button>
      )}
    </div>
  );
}
