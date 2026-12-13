import { createRoot } from "react-dom/client";
import App from "./App";
import "./index.css";

// index.html and the server (api-server/src/seo.ts) put description, canonical,
// Open Graph and Twitter tags in <head> for crawlers that do not run scripts.
// Each page renders its own set through <PageMeta>/<Seo>, and React 19 adds
// those beside the old ones rather than replacing them, so drop the old ones
// first: otherwise a page can end up with two canonicals that disagree.
// A server-sent robots "noindex" stays, since it is always right for the URL.
document
  .querySelectorAll('head meta[data-seo]:not([name="robots"]), head link[data-seo]')
  .forEach((el) => el.remove());
// The hidden text preview of the page for non-script crawlers; the app renders
// the real page (and its single <h1>).
document.getElementById("prerender-content")?.remove();

createRoot(document.getElementById("root")!).render(<App />);
