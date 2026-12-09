import { useEffect, useState } from "react";
import { Link } from "wouter";
import { Heart, ArrowRight, X } from "lucide-react";

const DISMISS_KEY = "fundraising-banner-dismissed-v1";

export function FundraisingBanner() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    try {
      setVisible(localStorage.getItem(DISMISS_KEY) !== "1");
    } catch {
      setVisible(true);
    }
  }, []);

  if (!visible) return null;

  const dismiss = () => {
    setVisible(false);
    try {
      localStorage.setItem(DISMISS_KEY, "1");
    } catch {
      /* ignore */
    }
  };

  return (
    <div
      className="relative w-full bg-black text-white"
      data-testid="banner-fundraising"
    >
      <div className="max-w-[1400px] mx-auto px-4 py-1.5 pr-10 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-center">
        <span className="inline-flex items-center gap-2 text-white/85 font-medium tracking-wide text-[11px] sm:text-xs">
          <Heart className="h-3.5 w-3.5" />
          Help us fund the initiatives shaping responsible AI
        </span>
        <Link href="/donate" data-testid="link-banner-donate">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-white text-black font-semibold text-[11px] px-3 py-0.5 hover:bg-white/85 transition-colors cursor-pointer">
            Donate <ArrowRight className="h-3 w-3" />
          </span>
        </Link>
      </div>
      <button
        type="button"
        onClick={dismiss}
        aria-label="Dismiss fundraising banner"
        className="absolute right-3 top-1/2 -translate-y-1/2 text-white/60 hover:text-white transition-colors"
        data-testid="button-dismiss-banner"
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}
