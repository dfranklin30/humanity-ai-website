import { Link } from "wouter";
import { ArrowRight, ExternalLink, GraduationCap, Microscope, Users } from "lucide-react";
import type { ReactNode } from "react";
import { MSA_AI_EXPLORERS_URL } from "@/components/ai-for-kids-spotlight";

/**
 * Compact announcements strip that sits directly under the mission portal.
 * One card per bubble (Special Projects, Education, Community & Events), in
 * the same order and the same black/white treatment as the bubbles, so each
 * announcement reads as belonging to its part of the mission.
 */

const sans =
  '-apple-system, BlinkMacSystemFont, "SF Pro Display", "Inter", "Helvetica Neue", Arial, sans-serif';

// Mirrors the project cards on /programs (education programs sit under the Education bubble).
const projects: { title: string; note: string }[] = [
  { title: "Project ROSIE", note: "Species intelligence" },
  { title: "A Science of the Canine Mind", note: "Book series" },
  { title: "InclusiCare & InclusiGear", note: "Nonverbal communication" },
  { title: "Tech Leadership Community", note: "Mentoring" },
  { title: "AI Ethics & Governance", note: "Responsible AI" },
  { title: "Humans in the Model", note: "People at the center" },
  { title: "Animal Welfare Advocacy", note: "SOS Galgos & beyond" },
];

type NextEvent = { title: string; date: string; time?: string | null } | undefined;

function formatDate(date: string) {
  return new Date(date + "T00:00:00").toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
}

function Card({
  tone,
  tag,
  icon,
  kicker,
  title,
  children,
  testId,
  order,
}: {
  tone: "dark" | "light";
  tag: string;
  icon: ReactNode;
  kicker: string;
  title: string;
  children: ReactNode;
  testId: string;
  order: string;
}) {
  const dark = tone === "dark";
  return (
    <article
      data-testid={testId}
      className={`flex flex-col rounded-[1.75rem] p-6 md:p-7 ${order} ${
        dark
          ? "bg-black text-white shadow-[0_24px_60px_-28px_rgba(0,0,0,0.6)]"
          : "bg-white text-black ring-1 ring-black/10 shadow-[0_18px_44px_-30px_rgba(0,0,0,0.35)]"
      }`}
    >
      <div className="flex items-center gap-2.5">
        <span
          className={`flex h-8 w-8 items-center justify-center rounded-full ${
            dark ? "bg-white text-black" : "bg-black text-white"
          }`}
        >
          {icon}
        </span>
        <span
          className={`text-[11px] font-semibold uppercase tracking-[0.18em] ${
            dark ? "text-white/70" : "text-black/55"
          }`}
        >
          {tag}
        </span>
      </div>
      <p
        className={`mt-5 text-xs font-medium uppercase tracking-[0.14em] ${
          dark ? "text-white/50" : "text-black/40"
        }`}
      >
        {kicker}
      </p>
      <h3 className="mt-1.5 text-xl font-semibold leading-snug tracking-tight md:text-[1.35rem]">
        {title}
      </h3>
      <div
        className={`mt-2 flex flex-1 flex-col text-[0.95rem] leading-relaxed ${
          dark ? "text-white/70" : "text-black/60"
        }`}
      >
        {children}
      </div>
    </article>
  );
}

const linkRow = "mt-auto flex flex-wrap items-center gap-x-5 gap-y-2 pt-5 text-sm font-medium";

export function MissionAnnouncements({ nextEvent }: { nextEvent: NextEvent }) {
  return (
    <section
      className="bg-white pb-14 text-black md:pb-20"
      style={{ fontFamily: sans }}
      aria-labelledby="mission-announcements-title"
      data-testid="section-mission-announcements"
    >
      <div className="mx-auto max-w-[1200px] px-5 md:px-8">
        <div className="mb-6 flex items-center gap-4">
          <h2
            id="mission-announcements-title"
            className="text-sm font-semibold uppercase tracking-[0.22em] text-black/45"
          >
            What's new
          </h2>
          <span className="h-px flex-1 bg-black/10" />
        </div>

        <div className="grid gap-5 md:grid-cols-3">
          <Card
            tone="light"
            order="order-2 md:order-1"
            tag="Special Projects"
            icon={<Microscope className="h-4 w-4" strokeWidth={1.75} />}
            kicker="Research, tools and advocacy"
            title="Seven special projects"
            testId="announcement-projects"
          >
            <ul className="mt-1 divide-y divide-black/[0.07]" data-testid="announcement-projects-list">
              {projects.map((p) => (
                <li key={p.title}>
                  <Link
                    href="/programs"
                    className="group flex items-baseline justify-between gap-3 py-2 text-black"
                  >
                    <span className="text-[0.95rem] font-medium leading-snug group-hover:underline underline-offset-4">
                      {p.title}
                    </span>
                    <span className="hidden shrink-0 text-xs text-black/45 lg:inline">{p.note}</span>
                  </Link>
                </li>
              ))}
            </ul>
            <div className={linkRow}>
              <Link
                href="/programs"
                className="inline-flex items-center gap-1.5 text-black underline-offset-4 hover:underline"
                data-testid="announcement-projects-link"
              >
                See all programs <ArrowRight className="h-4 w-4" />
              </Link>
            </div>
          </Card>

          <Card
            tone="dark"
            order="order-1 md:order-2"
            tag="Education"
            icon={<GraduationCap className="h-4 w-4" strokeWidth={1.75} />}
            kicker="AI for Kids · Winter 2027"
            title="AI Explorers: after-school AI classes for ages 8–12"
            testId="section-ai-for-kids"
          >
            <p>
              Eight weeks of hands-on AI for grades 3–5 at Montgomery County schools, run with
              the Montgomery Sports Association.
            </p>
            <div className={linkRow}>
              <a
                href={MSA_AI_EXPLORERS_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex h-9 items-center gap-1.5 rounded-full bg-white px-4 text-black transition-colors hover:bg-white/85"
                data-testid="button-ai-for-kids-signup"
              >
                Sign up <ExternalLink className="h-3.5 w-3.5" />
              </a>
              <Link
                href="/aiforkids/"
                className="inline-flex items-center gap-1.5 text-white underline-offset-4 hover:underline"
                data-testid="button-ai-for-kids-site"
              >
                Explore AI for Kids <ArrowRight className="h-4 w-4" />
              </Link>
            </div>
            <Link
              href="/blog"
              className="mt-4 border-t border-white/15 pt-4 text-sm text-white/70 underline-offset-4 hover:text-white hover:underline"
              data-testid="announcement-education-library"
            >
              Also new in the Library: two books by Nirmal Jingar
            </Link>
          </Card>

          <Card
            tone="light"
            order="order-3"
            tag="Community & Events"
            icon={<Users className="h-4 w-4" strokeWidth={1.75} />}
            kicker={nextEvent ? `Next up · ${formatDate(nextEvent.date)}` : "Events"}
            title={nextEvent ? nextEvent.title : "Talks, podcasts and gatherings"}
            testId="announcement-community"
          >
            <p>
              {nextEvent?.time
                ? `${nextEvent.time}. See everything we have coming up, including where our team is speaking.`
                : "See everything we have coming up, including where our team is speaking."}
            </p>
            <div className={linkRow}>
              <Link
                href="/events"
                className="inline-flex items-center gap-1.5 text-black underline-offset-4 hover:underline"
                data-testid="announcement-community-link"
              >
                View the events calendar <ArrowRight className="h-4 w-4" />
              </Link>
            </div>
          </Card>
        </div>
      </div>
    </section>
  );
}
