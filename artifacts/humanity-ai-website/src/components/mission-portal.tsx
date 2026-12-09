import { Link } from "wouter";
import { ArrowRight, GraduationCap, Microscope, Users } from "lucide-react";
import type { LucideIcon } from "lucide-react";

/**
 * Entry portal for the home page: three large "bubbles" that route visitors
 * to the three parts of the mission. Education sits in the centre and is the
 * largest; Special Projects and Community & Events flank it.
 *
 * The look draws on the Humanity + AI mark: solid black and white discs joined
 * by circuit traces that end in ring nodes.
 */

type Bubble = {
  key: "projects" | "education" | "community";
  title: string;
  blurb: string;
  href: string;
  icon: LucideIcon;
  links: { label: string; href: string }[];
};

const bubbles: Bubble[] = [
  {
    key: "projects",
    title: "Special Projects",
    blurb: "Research and programs that keep AI working for people.",
    href: "/programs",
    icon: Microscope,
    links: [
      { label: "Programs", href: "/programs" },
      { label: "AI Hub", href: "/ai-hub" },
    ],
  },
  {
    key: "education",
    title: "Education",
    blurb: "Learn to understand, question and safely use AI.",
    href: "/training",
    icon: GraduationCap,
    links: [
      { label: "Learning Hub", href: "/training" },
      { label: "Builder Lab", href: "/training#builder-lab" },
      { label: "Insights", href: "/blog" },
    ],
  },
  {
    key: "community",
    title: "Community & Events",
    blurb: "Talks, podcasts and people building this together.",
    href: "/events",
    icon: Users,
    links: [
      { label: "Events", href: "/events" },
      { label: "Our board", href: "/about" },
      { label: "Get in touch", href: "/contact" },
    ],
  },
];

const sans =
  '-apple-system, BlinkMacSystemFont, "SF Pro Display", "Inter", "Helvetica Neue", Arial, sans-serif';

function BubbleLink({ bubble }: { bubble: Bubble }) {
  const center = bubble.key === "education";
  const Icon = bubble.icon;
  return (
    <div
      className={`flex flex-col items-center ${
        center ? "order-1 md:order-2" : bubble.key === "projects" ? "order-2 md:order-1" : "order-3"
      }`}
    >
      <Link
        href={bubble.href}
        data-testid={`bubble-${bubble.key}`}
        aria-label={`${bubble.title}: ${bubble.blurb}`}
        className={`group relative flex aspect-square flex-col items-center justify-center rounded-full text-center outline-none transition-all duration-500 ease-out hover:-translate-y-1.5 hover:scale-[1.03] focus-visible:ring-4 focus-visible:ring-black/30 ${
          center
            ? "w-[19rem] bg-black text-white shadow-[0_30px_80px_-20px_rgba(0,0,0,0.55)] hover:shadow-[0_40px_90px_-18px_rgba(0,0,0,0.6)] sm:w-[21rem] lg:w-[24rem]"
            : "w-[16rem] bg-white text-black shadow-[0_24px_60px_-24px_rgba(0,0,0,0.35)] ring-1 ring-black/10 hover:shadow-[0_34px_70px_-22px_rgba(0,0,0,0.4)] hover:ring-black/25 sm:w-[17rem] lg:w-[19rem]"
        }`}
      >
        {/* inner ring, echoing the nodes in the logo */}
        <span
          aria-hidden="true"
          className={`pointer-events-none absolute inset-3 rounded-full border ${
            center ? "border-white/15" : "border-black/[0.06]"
          }`}
        />
        <span
          className={`mb-4 flex items-center justify-center rounded-full ${
            center ? "h-16 w-16 bg-white text-black" : "h-14 w-14 bg-black text-white"
          }`}
        >
          <Icon className={center ? "h-8 w-8" : "h-6 w-6"} strokeWidth={1.75} />
        </span>
        <span
          className={`font-semibold tracking-tight ${
            center ? "text-[2rem] leading-none lg:text-[2.5rem]" : "px-6 text-[1.4rem] leading-tight lg:text-[1.6rem]"
          }`}
        >
          {bubble.title}
        </span>
        <span
          className={`mt-3 text-[0.95rem] leading-snug ${
            center ? "max-w-[15rem] text-white/70" : "max-w-[12.5rem] text-black/60"
          }`}
        >
          {bubble.blurb}
        </span>
        <span
          className={`mt-5 inline-flex items-center gap-1.5 text-sm font-medium ${
            center ? "text-white" : "text-black"
          }`}
        >
          Explore
          <ArrowRight className="h-4 w-4 transition-transform duration-300 group-hover:translate-x-1" />
        </span>
      </Link>

      <ul className="mt-5 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-sm text-black/55">
        {bubble.links.map((l) => (
          <li key={l.label}>
            <Link
              href={l.href}
              className="underline-offset-4 transition-colors hover:text-black hover:underline"
              data-testid={`bubble-${bubble.key}-link-${l.label.toLowerCase().replace(/[^a-z]+/g, "-")}`}
            >
              {l.label}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function MissionPortal() {
  return (
    <section
      className="relative isolate overflow-hidden bg-white text-black"
      style={{ fontFamily: sans }}
      data-testid="section-hero"
    >
      {/* soft backdrop */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 -z-10 bg-[radial-gradient(ellipse_at_50%_0%,#f5f5f7_0%,#ffffff_62%)]"
      />

      <div className="mx-auto flex max-w-[1200px] flex-col items-center px-5 pb-16 pt-12 text-center md:px-8 md:pb-24 md:pt-16">
        <img
          src="/humanity-ai-logo.png"
          alt="Humanity + AI logo"
          className="h-20 w-20 object-contain md:h-24 md:w-24"
          data-testid="img-animated-logo"
        />
        <h1
          className="mt-6 text-5xl font-semibold leading-[1.02] tracking-[-0.035em] md:text-7xl lg:text-[5.5rem]"
          data-testid="text-masthead"
        >
          Humanity + AI
        </h1>
        <p
          className="mt-4 max-w-2xl text-xl font-medium leading-snug tracking-tight text-black/60 md:text-2xl"
          data-testid="text-hero-title"
        >
          Keeping the most powerful technology of our time deeply human.
        </p>
        <p
          className="mt-3 text-sm font-medium uppercase tracking-[0.22em] text-black/40"
          data-testid="text-hero-subtitle"
        >
          Choose where to begin
        </p>

        <div className="relative mt-10 w-full md:mt-14">
          {/* circuit traces joining the three discs, as in the logo */}
          <svg
            aria-hidden="true"
            viewBox="0 0 1200 400"
            preserveAspectRatio="none"
            className="pointer-events-none absolute inset-0 -z-10 hidden h-full w-full md:block"
          >
            <path
              d="M150 200 C 330 200, 330 110, 600 110 S 870 200, 1050 200"
              fill="none"
              stroke="#000"
              strokeOpacity="0.14"
              strokeWidth="2"
            />
            <path
              d="M150 250 C 360 250, 360 330, 600 330 S 840 250, 1050 250"
              fill="none"
              stroke="#000"
              strokeOpacity="0.08"
              strokeWidth="2"
            />
          </svg>

          <div className="flex flex-col items-center justify-center gap-10 md:flex-row md:items-start md:gap-6 lg:gap-12">
            {bubbles.map((b) => (
              <div
                key={b.key}
                className={
                  b.key === "education"
                    ? "order-1 md:order-2"
                    : b.key === "projects"
                      ? "order-2 md:order-1 md:pt-10"
                      : "order-3 md:pt-10"
                }
              >
                <BubbleLink bubble={b} />
              </div>
            ))}
          </div>
        </div>

        <div className="mt-12 flex flex-wrap items-center justify-center gap-x-6 gap-y-3 text-[0.95rem]">
          <Link
            href="/donate"
            className="inline-flex h-11 items-center rounded-full bg-black px-6 font-medium text-white transition-colors hover:bg-black/80"
            data-testid="button-hero-membership"
          >
            Become a member
          </Link>
          <Link
            href="/about"
            className="inline-flex items-center gap-1.5 font-medium text-black underline-offset-4 hover:underline"
            data-testid="button-hero-ai"
          >
            About our mission
            <ArrowRight className="h-4 w-4" />
          </Link>
        </div>
      </div>
    </section>
  );
}
