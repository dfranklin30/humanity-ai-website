/**
 * Kids AI Studio — model providers, one adapter per capability.
 *
 *   text   : Anthropic (Claude) · Azure OpenAI · any OpenAI-compatible endpoint (open-source models)
 *   image  : Azure OpenAI image model · fal.ai (FLUX and other open-source models)
 *   video  : fal.ai (open-source text-to-video, short clips)
 *   music  : ElevenLabs Music · fal.ai (Stable Audio)
 *   tts    : ElevenLabs
 *
 * Every call goes through here so that model, temperature and token limits are
 * fixed per module and can never be influenced by request input. Media
 * providers return bytes; the pipeline screens them and holds them for
 * facilitator approval before a child sees anything.
 */
import { AzureOpenAI } from "openai";
import { aikConfig, isImageConfigured, isElevenLabsConfigured, isAzureSpeechConfigured, isMusicConfigured, isTextConfigured, isTtsConfigured, isVideoConfigured, textProviderConfigured, textFallbackProvider, type TextProviderId, videoOutage, noteVideoOutage } from "./config";
import { logger } from "../lib/logger";
import { mockLanguageBook, mockLanguageCheck } from "./langdata";
import { defaultElevenVoiceId } from "./voices";

/** The video deployment itself is gone (retired model, disabled deployment): nothing about the order will fix it. */
export class VideoUnavailableError extends Error {
  constructor(public why: string) {
    super(`Video model unavailable: ${why.slice(0, 200)}`);
    this.name = "VideoUnavailableError";
  }
}

/** Does this failed submit mean the deployment is gone, rather than this one request being wrong? Pure, so it can be tested. */
export function isDeploymentDown(status: number, body: string): boolean {
  if (status === 410) return true;
  if (status === 429 || status >= 500) return false;
  if (/content|policy|safety|moderat/i.test(body)) return false;
  return /BadRequestForDependentService|DeploymentNotFound|deployment[^"]{0,60}(disabled|retired|not found|does not exist)|model[^"]{0,40}(retired|deprecated)/i.test(body);
}

export class ContentFilteredError extends Error {
  constructor(provider: string) {
    super(`Blocked by ${provider} content filter`);
    this.name = "ContentFilteredError";
  }
}

/* ------------------------------------------------------------------ *
 * Text
 * ------------------------------------------------------------------ */

export type ChatTurn = { role: "user" | "assistant"; content: string };

export type TextCallOptions = {
  system: string;
  /** Either a single user prompt or a short conversation. */
  user?: string;
  turns?: ChatTurn[];
  maxTokens: number;
  temperature: number;
  /** "default" = the main text provider; "oss" = the open-source provider; "fast" = cheapest Claude model. */
  tier?: "default" | "oss" | "fast";
  /** Used by the mock to return a plausible canned result. */
  mockKind?: string;
  /**
   * A photo the person is asking about, as a data URI.
   *
   * It rides along with the newest user turn and is never stored: the picture
   * of a child's worksheet -- which may also contain their name, their
   * handwriting, their kitchen table -- exists for the length of one request
   * and then only the words survive.
   */
  photoDataUri?: string;
  /** Optional: a specific model id; the adapter for the chosen provider decides whether to honour it. */
  model?: string;
  /** Optional: force a provider for this call (used by the staff console). */
  provider?: TextProviderId;
};

function messagesOf(opts: TextCallOptions): ChatTurn[] {
  if (opts.turns && opts.turns.length) return opts.turns;
  return [{ role: "user", content: opts.user ?? "" }];
}

/**
 * One text call, with a second provider behind the first.
 *
 * A single model deployment is a single point of failure for every studio
 * at once: a regional outage or a quota hit on it turns a classroom of
 * children into a classroom of spinners. So when the primary provider fails
 * for a reason that has nothing to do with the request — a 5xx, a 429, a
 * timeout, a network error — the same prompt goes once to the fallback.
 *
 * A content refusal is not retried anywhere. That is a screening decision,
 * and a second model's opinion of a blocked request is not wanted.
 */
export async function completeText(opts: TextCallOptions): Promise<string> {
  if (aikConfig.mockAI) return mockText(opts);
  const provider: TextProviderId = opts.provider ?? (opts.tier === "oss" ? aikConfig.providers.ossText : aikConfig.providers.text);
  if (!textProviderConfigured(provider)) throw new Error(`Text provider "${provider}" not configured`);
  // Transient trouble (a 429, a timeout, a dropped connection) gets two more
  // tries with a short pause before the fallback provider is asked, so one
  // hiccup never costs a child their order. A content refusal is never retried here.
  let lastErr: unknown = null;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      return await completeWith(provider, opts);
    } catch (err) {
      if (err instanceof ContentFilteredError) throw err;
      lastErr = err;
      if (attempt < 3) {
        logger.warn({ err: String((err as Error)?.message ?? err).slice(0, 200), provider, attempt }, "[aik] text provider failed; trying again");
        await new Promise((r) => setTimeout(r, 400 * attempt));
      }
    }
  }
  const fallback = textFallbackProvider(provider);
  if (!fallback) throw lastErr;
  logger.warn({ err: String((lastErr as Error)?.message ?? lastErr).slice(0, 200), provider, fallback }, "[aik] text provider failed; trying fallback");
  return completeWith(fallback, opts);
}

async function completeWith(provider: TextProviderId, opts: TextCallOptions): Promise<string> {
  if (provider === "anthropic") return completeAnthropic(opts);
  if (provider === "oss") return completeOpenAICompatible(opts, aikConfig.oss.baseUrl, aikConfig.oss.apiKey, aikConfig.oss.model, "oss");
  return completeAzureOpenAI(opts);
}

/** Split a data URI into what the Anthropic and OpenAI image blocks need. */
function parseDataUri(uri: string): { mime: string; data: string } | null {
  const m = /^data:([^;,]+);base64,(.+)$/s.exec(uri);
  return m ? { mime: m[1], data: m[2] } : null;
}

async function completeAnthropic(opts: TextCallOptions): Promise<string> {
  const started = Date.now();
  const model = opts.model ?? (opts.tier === "fast" ? aikConfig.anthropic.fastModel : aikConfig.anthropic.model);
  const turns = messagesOf(opts);
  // The photo rides on the newest user turn. Claude reads images as content
  // blocks, so that one turn becomes [image, text] and the others stay plain.
  const photo = opts.photoDataUri ? parseDataUri(opts.photoDataUri) : null;
  const messages = turns.map((t, i) =>
    photo && i === turns.length - 1 && t.role === "user"
      ? { role: "user", content: [{ type: "image", source: { type: "base64", media_type: photo.mime, data: photo.data } }, { type: "text", text: t.content }] }
      : t,
  );
  const res = await fetchWithTimeout("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "content-type": "application/json", "x-api-key": aikConfig.anthropic.apiKey, "anthropic-version": aikConfig.anthropic.apiVersion },
    body: JSON.stringify({ model, max_tokens: opts.maxTokens, temperature: opts.temperature, system: opts.system, messages }),
  }, 90_000);
  if (!res.ok) throw new Error(`Anthropic ${res.status}: ${(await res.text().catch(() => "")).slice(0, 300)}`);
  const data: any = await res.json();
  const text = (data.content ?? []).filter((c: any) => c.type === "text").map((c: any) => c.text).join("");
  logger.info({ ms: Date.now() - started, usage: data.usage, stop: data.stop_reason, model: data.model }, "[aik] text (anthropic)");
  if (data.stop_reason === "refusal") throw new ContentFilteredError("Claude");
  return text;
}

/** Works for Azure AI Foundry MaaS, Groq, Together, Fireworks, OpenRouter, vLLM, Ollama… */
async function completeOpenAICompatible(opts: TextCallOptions, baseUrl: string, apiKey: string, model: string, label: string): Promise<string> {
  const started = Date.now();
  const res = await fetchWithTimeout(`${baseUrl}/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}`, "api-key": apiKey },
    body: JSON.stringify({
      model,
      messages: [{ role: "system", content: opts.system }, ...messagesOf(opts)],
      max_tokens: opts.maxTokens,
      temperature: opts.temperature,
    }),
  }, 90_000);
  if (!res.ok) throw new Error(`${label} ${res.status}: ${(await res.text().catch(() => "")).slice(0, 300)}`);
  const data: any = await res.json();
  const choice = data.choices?.[0];
  logger.info({ ms: Date.now() - started, usage: data.usage, finish: choice?.finish_reason, model: data.model }, `[aik] text (${label})`);
  if (choice?.finish_reason === "content_filter") throw new ContentFilteredError(label);
  return choice?.message?.content ?? "";
}

let azureClient: Promise<AzureOpenAI> | null = null;
/**
 * Azure OpenAI client. With AIK_AZURE_USE_IDENTITY=true the Container App's
 * managed identity signs every call (role: Cognitive Services OpenAI User)
 * and there is no key to rotate, leak or paste into an env var.
 */
function azure(): Promise<AzureOpenAI> {
  if (!azureClient) {
    azureClient = (async () => {
      const a = aikConfig.azureOpenAI;
      if (a.useIdentity && !a.apiKey) {
        const { DefaultAzureCredential, getBearerTokenProvider } = await import("@azure/identity");
        const azureADTokenProvider = getBearerTokenProvider(new DefaultAzureCredential(), "https://cognitiveservices.azure.com/.default");
        return new AzureOpenAI({ endpoint: a.endpoint, azureADTokenProvider, apiVersion: a.apiVersion });
      }
      return new AzureOpenAI({ endpoint: a.endpoint, apiKey: a.apiKey, apiVersion: a.apiVersion });
    })();
    azureClient.catch(() => {
      azureClient = null;
    });
  }
  return azureClient;
}

async function completeAzureOpenAI(opts: TextCallOptions): Promise<string> {
  const started = Date.now();
  const turns = messagesOf(opts);
  // The photo attaches to the newest user turn, which is the one it belongs to.
  const withPhoto: any[] = opts.photoDataUri
    ? turns.map((t, i) =>
        i === turns.length - 1 && t.role === "user"
          ? { role: "user", content: [{ type: "text", text: t.content }, { type: "image_url", image_url: { url: opts.photoDataUri, detail: "high" } }] }
          : t,
      )
    : turns;
  const res = await (await azure()).chat.completions.create({
    model: aikConfig.azureOpenAI.textDeployment,
    messages: [{ role: "system", content: opts.system }, ...withPhoto] as any,
    max_completion_tokens: opts.maxTokens,
    temperature: opts.temperature,
  });
  const choice = res.choices?.[0];
  logger.info({ ms: Date.now() - started, usage: res.usage, finish: choice?.finish_reason }, "[aik] text (azure)");
  if (choice?.finish_reason === "content_filter") throw new ContentFilteredError("Azure OpenAI");
  return choice?.message?.content ?? "";
}

/* ------------------------------------------------------------------ *
 * Media
 * ------------------------------------------------------------------ */

export type MediaResult = { base64: string; mime: string; provider: string; model: string };

export type ImageOptions = {
  /**
   * A PNG (base64) the new picture should stay faithful to: the same hero,
   * the same palette, the same style. Used for every page of a storybook
   * after the cover, so a child's dragon does not change colour on page 3.
   * Providers that cannot take a reference fall back to the text prompt.
   */
  reference?: string;
  size?: "1024x1024" | "1536x1024" | "1024x1536";
};

export async function generateImage(prompt: string, options: ImageOptions = {}): Promise<MediaResult> {
  if (aikConfig.mockAI) return { base64: MOCK_PNG, mime: "image/png", provider: "mock", model: "mock" };
  if (!isImageConfigured()) throw new Error("Image provider not configured");
  if (aikConfig.providers.image === "bfl") return generateImageBfl(prompt, options);
  if (options.reference && aikConfig.imageReference && aikConfig.providers.image === "oss") {
    try {
      return await editImageOpenAICompatible(prompt, options.reference, options.size ?? "1024x1024");
    } catch (err) {
      logger.warn({ err: String((err as Error)?.message ?? err).slice(0, 300) }, "[aik] reference image edit failed; generating from text");
    }
  }
  if (aikConfig.providers.image === "fal") {
    const data = await falRun(aikConfig.fal.imageModel, { prompt, image_size: "square_hd", num_images: 1, enable_safety_checker: true });
    const url = data?.images?.[0]?.url;
    if (!url) throw new Error("fal: no image returned");
    return { ...(await download(url)), provider: "fal", model: aikConfig.fal.imageModel };
  }
  if (aikConfig.providers.image === "oss") return generateImageOpenAICompatible(prompt, options.size ?? "1024x1024");
  const res = await (await azure()).images.generate({ model: aikConfig.azureOpenAI.imageDeployment, prompt, n: 1, size: options.size ?? "1024x1024" });
  const b64 = res.data?.[0]?.b64_json;
  if (!b64) throw new Error("Azure: no image returned");
  return { base64: b64, mime: "image/png", provider: "azure", model: aikConfig.azureOpenAI.imageDeployment };
}

/**
 * FLUX.2 through Azure AI Foundry's Black Forest Labs route. One endpoint
 * does both jobs: a plain prompt draws a new picture, and the same prompt
 * with `input_image` draws a picture that keeps the character and style of
 * the one supplied — which is how every page of a storybook gets the same
 * hero as its cover. When the reference call is refused, the page is drawn
 * from the words alone rather than lost.
 */
async function generateImageBfl(prompt: string, options: ImageOptions): Promise<MediaResult> {
  const { url, apiKey, model } = aikConfig.bfl;
  const [w, h] = (options.size ?? "1024x1024").split("x").map(Number);
  const call = async (reference?: string) => {
    const body: Record<string, unknown> = { prompt, model, width: w, height: h, n: 1 };
    if (reference) body.input_image = reference;
    const res = await fetchMediaWithRetry(
      url,
      { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}`, "api-key": apiKey }, body: JSON.stringify(body) },
      aikConfig.mediaTimeoutMs,
      reference ? "flux-reference" : "flux",
    );
    if (!res.ok) {
      const text = (await res.text().catch(() => "")).slice(0, 300);
      if (/content|policy|safety|moderat/i.test(text)) throw new ContentFilteredError("FLUX");
      throw new Error(`FLUX ${res.status}: ${text}`);
    }
    const r = await imageFromResponse(await res.json(), model);
    return { ...r, provider: "bfl" };
  };
  if (options.reference && aikConfig.imageReference) {
    try {
      return await call(options.reference);
    } catch (err) {
      if (err instanceof ContentFilteredError) throw err;
      logger.warn({ err: String((err as Error)?.message ?? err).slice(0, 200) }, "[aik] FLUX reference call failed; drawing from the words");
    }
  }
  return call();
}

/**
 * Open-source image models served over the OpenAI-compatible images API.
 * Covers Azure AI Foundry (FLUX.1 and friends) and any self-hosted equivalent.
 * Accepts either a base64 payload or a URL in the response, since hosts differ.
 */
/**
 * Azure AI Foundry serves the OpenAI-compatible v1 routes for FLUX and Sora
 * only with `?api-version=preview`; without it the route is a plain 404,
 * which is what every picture request got until now. Other hosts (Groq,
 * fal, vLLM…) take the path as-is.
 */
export function withApiVersion(url: string): string {
  if (!/\.openai\.azure\.com|\.services\.ai\.azure\.com|\.cognitiveservices\.azure\.com/i.test(url)) return url;
  if (/[?&]api-version=/.test(url)) return url;
  return `${url}${url.includes("?") ? "&" : "?"}api-version=${aikConfig.oss.apiVersion}`;
}

/**
 * A paid media model behind a small deployment answers "429 RateLimitReached"
 * when a book asks for two pictures at once. That is not a failure, it is a
 * queue: wait for the Retry-After (or a few seconds) and ask again, a few
 * times, before giving the page up.
 */
async function fetchMediaWithRetry(url: string, init: RequestInit, timeoutMs: number, label: string): Promise<Response> {
  let res = await fetchWithTimeout(url, init, timeoutMs);
  for (let attempt = 1; attempt <= 4 && (res.status === 429 || res.status === 503); attempt++) {
    const hinted = Number(res.headers.get("retry-after"));
    const waitMs = Math.min(60_000, (Number.isFinite(hinted) && hinted > 0 ? hinted * 1000 : 4000 * attempt) + Math.random() * 1000);
    logger.info({ label, status: res.status, attempt, waitMs: Math.round(waitMs) }, "[aik] media rate-limited; waiting");
    await res.text().catch(() => "");
    await new Promise((r) => setTimeout(r, waitMs));
    res = await fetchWithTimeout(url, init, timeoutMs);
  }
  return res;
}

async function generateImageOpenAICompatible(prompt: string, size: string): Promise<MediaResult> {
  const { imageBaseUrl, imageApiKey, imageModel } = aikConfig.oss;
  const res = await fetchMediaWithRetry(
    withApiVersion(`${imageBaseUrl}/images/generations`),
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${imageApiKey}`,
        "api-key": imageApiKey,
      },
      body: JSON.stringify({ model: imageModel, prompt, n: 1, size }),
    },
    aikConfig.mediaTimeoutMs,
    "image",
  );
  if (!res.ok) throw new Error(`OSS image ${res.status}: ${(await res.text().catch(() => "")).slice(0, 200)}`);
  return imageFromResponse(await res.json(), imageModel);
}

/**
 * Image-to-image through the OpenAI-compatible edits endpoint (FLUX.2 on
 * Azure AI Foundry takes reference images this way). The reference is the
 * book's cover; the prompt describes the new page. The model keeps the
 * character and the look and changes the scene.
 */
async function editImageOpenAICompatible(prompt: string, referencePngBase64: string, size: string): Promise<MediaResult> {
  const { imageBaseUrl, imageApiKey, imageModel } = aikConfig.oss;
  const form = new FormData();
  form.append("model", imageModel);
  form.append("prompt", prompt);
  form.append("n", "1");
  form.append("size", size);
  form.append("image", new Blob([Buffer.from(referencePngBase64, "base64")], { type: "image/png" }), "reference.png");
  const res = await fetchMediaWithRetry(
    withApiVersion(`${imageBaseUrl}/images/edits`),
    { method: "POST", headers: { authorization: `Bearer ${imageApiKey}`, "api-key": imageApiKey }, body: form },
    aikConfig.mediaTimeoutMs,
    "image-edit",
  );
  if (!res.ok) throw new Error(`OSS image edit ${res.status}: ${(await res.text().catch(() => "")).slice(0, 200)}`);
  return imageFromResponse(await res.json(), imageModel);
}

async function imageFromResponse(data: any, model: string): Promise<MediaResult> {
  const item = data?.data?.[0];
  const b64 = item?.b64_json;
  if (b64) return { base64: b64, mime: "image/png", provider: "oss", model };
  if (item?.url) return { ...(await download(item.url)), provider: "oss", model };
  throw new Error("OSS image: no image returned");
}

export type VideoOptions = {
  seconds?: number;
  size?: string;
  /**
   * A screened still (base64 PNG) the shot starts from, so the character on
   * screen is the one already drawn rather than a fresh guess from words.
   * Providers that refuse a reference fall back to the text prompt.
   */
  reference?: string;
};

/**
 * One lane per allowed Sora job. Every shot of every movie on this server goes
 * through here, so a class full of directors queues politely instead of
 * tripping the deployment's "Too many running tasks" limit and losing shots.
 */
export class Gate {
  private running = 0;
  private waiters: (() => void)[] = [];
  constructor(private readonly limit: number) {}
  get queued(): number {
    return this.waiters.length;
  }
  async run<T>(fn: () => Promise<T>): Promise<T> {
    if (this.running >= this.limit) await new Promise<void>((resolve) => this.waiters.push(resolve));
    this.running++;
    try {
      return await fn();
    } finally {
      this.running--;
      this.waiters.shift()?.();
    }
  }
}
const videoGate = new Gate(aikConfig.videoConcurrency);

export async function generateVideo(prompt: string, options: VideoOptions = {}): Promise<MediaResult> {
  if (aikConfig.mockAI) return { base64: MOCK_MP4, mime: "video/mp4", provider: "mock", model: "mock" };
  if (!isVideoConfigured()) throw new Error("Video provider not configured");
  const outage = videoOutage();
  if (outage) throw new VideoUnavailableError(outage.why);
  if (aikConfig.providers.video === "runway") {
    if (videoGate.queued) logger.info({ queued: videoGate.queued + 1, limit: aikConfig.videoConcurrency }, "[aik] video shot waiting for a free lane");
    return videoGate.run(() => generateRunwayVideo(prompt, options));
  }
  if (aikConfig.providers.video === "oss") {
    if (videoGate.queued) logger.info({ queued: videoGate.queued + 1, limit: aikConfig.videoConcurrency }, "[aik] video shot waiting for a free lane");
    return videoGate.run(() => generateVideoJobApi(prompt, options));
  }
  const data = await falRun(aikConfig.fal.videoModel, { prompt, negative_prompt: "scary, violent, blood, weapons, text, watermark, realistic people", aspect_ratio: "16:9" });
  const url = data?.video?.url ?? data?.videos?.[0]?.url;
  if (!url) throw new Error("fal: no video returned");
  return { ...(await download(url)), provider: "fal", model: aikConfig.fal.videoModel };
}

/**
 * Video over a job API (Azure AI Foundry / Sora, and anything with the same shape).
 *
 * Unlike images, which come back from one call, video is a job: you submit,
 * you poll, and only then is there a file. That is the whole reason Video Maker
 * could not simply reuse the image path.
 *
 * The polling is bounded in both directions -- a wall-clock budget and a cap on
 * attempts -- because a child is watching a progress bar, and a job that never
 * finishes must become an honest "it didn't come out this time" rather than a
 * request that hangs until the container is reclaimed.
 */
/* ---- Runway (api.dev.runwayml.com) ----------------------------------
 * Image-to-video from the shot's keyframe (the same hero in every shot),
 * text-to-video when there is no keyframe. One task per shot, polled
 * until it succeeds. Runway's own moderation refusals surface as
 * ContentFilteredError, so the movie builder treats them like any other
 * screening hit; a dead key or plan pauses movies via noteVideoOutage.  */
const RUNWAY_BASE = "https://api.dev.runwayml.com/v1";
const RUNWAY_VERSION = "2024-11-06";

/** Snap a shot length to what the model accepts (gen4_turbo: 5 or 10; gen4.5: 2–10; veo: 4, 6 or 8). Pure, so it can be tested. */
export function runwayDuration(model: string, seconds: number): number {
  const s = Number.isFinite(seconds) && seconds > 0 ? seconds : 5;
  if (model.startsWith("veo")) return s <= 4 ? 4 : s <= 6 ? 6 : 8;
  if (model === "gen4_turbo" || model === "gen3a_turbo") return s <= 5 ? 5 : 10;
  return Math.min(10, Math.max(2, Math.round(s)));
}

/** "1280x720" → "1280:720"; anything portrait → "720:1280". */
export function runwayRatio(size: string): "1280:720" | "720:1280" {
  const [w, h] = String(size || "").split("x").map(Number);
  return w && h && h > w ? "720:1280" : "1280:720";
}

/** Runway failure codes that mean its moderation refused the input or the output. */
export function runwayFailureIsSafety(code: string | undefined): boolean {
  return /^SAFETY\.|^INPUT_PREPROCESSING\.SAFETY/.test(code ?? "");
}

async function generateRunwayVideo(prompt: string, options: VideoOptions): Promise<MediaResult> {
  const headers = { authorization: `Bearer ${aikConfig.runway.key}`, "content-type": "application/json", "X-Runway-Version": RUNWAY_VERSION };
  const size = options.size ?? aikConfig.videoSize;
  const ratio = runwayRatio(size);
  const promptText = prompt.slice(0, 1000);

  // The keyframe rides along as a data URI (Runway's limit is 5 MB encoded), sized to the frame.
  let promptImage: string | null = null;
  if (options.reference) {
    const [w, h] = size.split("x").map(Number);
    const { default: sharp } = await import("sharp");
    let png = await sharp(Buffer.from(options.reference, "base64")).resize(w || 1280, h || 720, { fit: "cover" }).png().toBuffer();
    if (png.length > 3_300_000) png = await sharp(png).jpeg({ quality: 85 }).toBuffer();
    const mime = png.length > 3_300_000 || png[0] === 0xff ? "image/jpeg" : "image/png";
    promptImage = `data:${mime};base64,${png.toString("base64")}`;
  }
  const model = promptImage ? aikConfig.runway.videoModel : aikConfig.runway.textModel;
  const duration = runwayDuration(model, options.seconds ?? aikConfig.videoShotSeconds);
  const body: Record<string, unknown> = { model, promptText, ratio, duration };
  if (promptImage) body.promptImage = promptImage;
  if (model.startsWith("gen4")) body.contentModeration = { publicFigureThreshold: "low" };
  const path = promptImage ? "image_to_video" : "text_to_video";

  // Submit, waiting out a busy 429 in widening steps.
  let start: Response | null = null;
  for (let attempt = 1; attempt <= 6; attempt++) {
    start = await fetchWithTimeout(`${RUNWAY_BASE}/${path}`, { method: "POST", headers, body: JSON.stringify(body) }, 60_000);
    if (start.status !== 429) break;
    const waitMs = Math.min(60_000, 4_000 * attempt * attempt);
    logger.info({ attempt, waitMs }, "[aik] runway busy; waiting for a slot");
    await new Promise((r) => setTimeout(r, waitMs));
  }
  if (!start) throw new Error("runway: no response");
  if (!start.ok) {
    const why = (await start.text().catch(() => "")).slice(0, 300);
    if (start.status === 401 || start.status === 403 || /insufficient credits|credit/i.test(why) && start.status === 402) {
      noteVideoOutage(`runway ${start.status} ${why}`);
      logger.error({ status: start.status, why }, "[aik] runway refused the key or has no credits; movies paused");
      throw new VideoUnavailableError(`runway ${start.status} ${why}`);
    }
    if (/moderation|safety|content/i.test(why) && start.status === 400) throw new ContentFilteredError(why);
    throw new Error(`runway submit ${start.status}: ${why}`);
  }
  const { id } = (await start.json()) as { id?: string };
  if (!id) throw new Error("runway: no task id returned");

  // Poll until the task settles. THROTTLED and PENDING are just the queue.
  const started = Date.now();
  let last: any = null;
  while (Date.now() - started < aikConfig.videoTimeoutMs) {
    await new Promise((r) => setTimeout(r, 5_000));
    let poll: Response;
    try {
      poll = await fetchWithTimeout(`${RUNWAY_BASE}/tasks/${id}`, { headers }, 30_000);
    } catch (err) {
      logger.warn({ id, err: String((err as Error)?.message ?? err).slice(0, 120) }, "[aik] runway poll hiccup");
      continue;
    }
    if (poll.status === 429 || poll.status >= 500) continue;
    if (!poll.ok) throw new Error(`runway poll ${poll.status}`);
    last = await poll.json();
    if (last.status === "SUCCEEDED") break;
    if (last.status === "FAILED" || last.status === "CANCELLED") {
      const code = String(last.failureCode ?? "");
      const reason = String(last.failure ?? last.status).slice(0, 200);
      if (runwayFailureIsSafety(code)) throw new ContentFilteredError(`${code}: ${reason}`);
      throw new Error(`runway task ${last.status} ${code}: ${reason}`);
    }
  }
  if (last?.status !== "SUCCEEDED") throw new Error(`runway task did not finish (last status: ${last?.status ?? "none"})`);
  const url: string | undefined = Array.isArray(last.output) ? last.output[0] : undefined;
  if (!url) throw new Error("runway: no output url");
  logger.info({ ms: Date.now() - started, model, path }, "[aik] runway shot complete");
  return { ...(await download(url)), provider: "runway", model };
}

async function generateVideoJobApi(prompt: string, options: VideoOptions): Promise<MediaResult> {
  const { videoBaseUrl, videoApiKey, videoModel } = aikConfig.oss;
  // Sora accepts a fixed set of lengths; snap to the nearest one it offers.
  const wanted = options.seconds ?? aikConfig.videoShotSeconds;
  const seconds = String([4, 8, 12].reduce((best, n) => (Math.abs(n - wanted) < Math.abs(best - wanted) ? n : best), 4));
  const size = options.size ?? aikConfig.videoSize;
  const headers = {
    "content-type": "application/json",
    authorization: `Bearer ${videoApiKey}`,
    "api-key": videoApiKey,
  };

  const submitJson = () =>
    fetchMediaWithRetry(
      withApiVersion(`${videoBaseUrl}/videos`),
      {
        method: "POST",
        headers,
        body: JSON.stringify({
          model: videoModel,
          prompt,
          seconds,
          size,
        }),
      },
      120_000,
      "video",
    );

  // Image-to-video: the reference goes up as `input_reference`, multipart,
  // sized exactly to the frame (Sora rejects a mismatched reference).
  let referencePng: Buffer | null = null;
  if (options.reference) {
    const [w, h] = size.split("x").map(Number);
    const { default: sharp } = await import("sharp");
    referencePng = await sharp(Buffer.from(options.reference, "base64"))
      .resize(w || 1280, h || 720, { fit: "cover" })
      .png()
      .toBuffer();
  }
  const submitForm = () => {
    const form = new FormData();
    form.append("model", videoModel);
    form.append("prompt", prompt);
    form.append("seconds", seconds);
    form.append("size", size);
    form.append("input_reference", new Blob([new Uint8Array(referencePng!)], { type: "image/png" }), "reference.png");
    return fetchMediaWithRetry(
      withApiVersion(`${videoBaseUrl}/videos`),
      { method: "POST", headers: { authorization: headers.authorization, "api-key": headers["api-key"] }, body: form },
      120_000,
      "video",
    );
  };
  // The same submission, retried the same way: a busy 429 must not quietly drop the reference picture.
  let submit = referencePng ? submitForm : submitJson;

  let start = await submit();
  if (referencePng && !start.ok && start.status >= 400 && start.status < 500 && start.status !== 429) {
    const why = (await start.text().catch(() => "")).slice(0, 300);
    if (/content|policy|safety|moderat/i.test(why)) throw new ContentFilteredError(why);
    logger.warn({ status: start.status, why }, "[aik] video reference refused; filming from the text prompt");
    submit = submitJson;
    start = await submit();
  }
  // "429 Too many running tasks" is the deployment's concurrency limit, and it
  // lasts as long as someone else's shot (a minute or more), far longer than
  // the generic retry's few seconds. Wait it out in widening steps, for up to
  // about four minutes, before calling the shot a failure.
  for (let attempt = 1; attempt <= 8 && start.status === 429; attempt++) {
    const why = (await start.text().catch(() => "")).slice(0, 200);
    const waitMs = Math.min(60_000, 15_000 * attempt) + Math.random() * 2000;
    logger.info({ attempt, waitMs: Math.round(waitMs), why }, "[aik] video provider busy; waiting for a slot");
    await new Promise((r) => setTimeout(r, waitMs));
    start = await submit();
  }
  if (!start.ok) {
    const why = (await start.text().catch(() => "")).slice(0, 300);
    if (isDeploymentDown(start.status, why)) {
      // Not this order's fault: the deployment behind the model is gone. Remember it so the
      // next orders go straight to the storyboard, and tell the Hub (capabilities.video.outage).
      noteVideoOutage(`${start.status} ${why}`);
      logger.error({ status: start.status, why }, "[aik] video deployment unavailable; movies paused");
      throw new VideoUnavailableError(`${start.status} ${why}`);
    }
    throw new Error(`Video submit ${start.status}: ${why}`);
  }
  const job: any = await start.json();
  const jobId = job?.id;
  if (!jobId) throw new Error("Video job: no id returned");

  const deadline = Date.now() + aikConfig.videoTimeoutMs;
  let attempts = 0;
  let status = String(job?.status ?? "queued");
  while (Date.now() < deadline && attempts < 120) {
    if (status === "completed" || status === "succeeded") break;
    if (status === "failed" || status === "cancelled") {
      const reason = String(job?.error?.message ?? status);
      // A provider refusing on content grounds is a screening result, not an outage.
      if (/content|policy|safety|moderat/i.test(reason)) throw new ContentFilteredError(reason);
      throw new Error(`Video job ${status}: ${reason.slice(0, 200)}`);
    }
    attempts++;
    await new Promise((r) => setTimeout(r, 4000));
    // A slow poll is not a failed job: give it a minute, and tolerate a transient error.
    let poll: Response;
    try {
      poll = await fetchWithTimeout(withApiVersion(`${videoBaseUrl}/videos/${jobId}`), { headers }, 60_000);
    } catch (err) {
      logger.warn({ jobId, err: String((err as Error)?.message ?? err).slice(0, 120) }, "[aik] video poll hiccup");
      continue;
    }
    if (poll.status === 429 || poll.status >= 500) continue;
    if (!poll.ok) throw new Error(`Video poll ${poll.status}`);
    const cur: any = await poll.json();
    status = String(cur?.status ?? status);
    if (cur?.error) Object.assign(job, { error: cur.error });
  }
  if (status !== "completed" && status !== "succeeded") throw new Error(`Video job did not finish (last status: ${status})`);

  const file = await fetchMediaWithRetry(withApiVersion(`${videoBaseUrl}/videos/${jobId}/content`), { headers }, 180_000, "video-download");
  if (!file.ok) throw new Error(`Video download ${file.status}`);
  return {
    base64: Buffer.from(await file.arrayBuffer()).toString("base64"),
    mime: file.headers.get("content-type") || "video/mp4",
    provider: "oss",
    model: videoModel,
  };
}

/**
 * @param lyrics The child's own words. When given, the song must SING them:
 * the whole point of Music Maker is that the words are theirs, and a track
 * that hums a vague tune over "a song about pizza" has not kept that promise.
 */
export async function generateMusic(prompt: string, seconds = 30, lyrics?: string): Promise<MediaResult> {
  if (aikConfig.mockAI) return { base64: MOCK_MP3, mime: "audio/mpeg", provider: "mock", model: "mock" };
  if (!isMusicConfigured()) throw new Error("Music provider not configured");
  const fullPrompt = lyrics
    ? `${prompt}\n\nSing these exact lyrics, every line, in this order, with clear child-friendly vocals and nothing added:\n${lyrics}`
    : prompt;
  if (aikConfig.providers.music === "fal") {
    const data = await falRun(aikConfig.fal.musicModel, { prompt: fullPrompt, seconds_total: seconds });
    const url = data?.audio_file?.url ?? data?.audio?.url;
    if (!url) throw new Error("fal: no audio returned");
    return { ...(await download(url)), provider: "fal", model: aikConfig.fal.musicModel };
  }
  const res = await fetchWithTimeout("https://api.elevenlabs.io/v1/music", {
    method: "POST",
    headers: { "content-type": "application/json", "xi-api-key": aikConfig.elevenlabs.apiKey },
    body: JSON.stringify({ prompt: fullPrompt, music_length_ms: seconds * 1000, force_instrumental: false }),
  }, aikConfig.mediaTimeoutMs);
  if (!res.ok) throw new Error(`ElevenLabs music ${res.status}: ${(await res.text().catch(() => "")).slice(0, 200)}`);
  return { base64: Buffer.from(await res.arrayBuffer()).toString("base64"), mime: res.headers.get("content-type") || "audio/mpeg", provider: "elevenlabs", model: "eleven-music" };
}

/**
 * A chosen voice. A hero in the Remix workflow keeps one, so the same voice
 * reads their storybook and narrates their movie. Absent = the house voice.
 */
export type VoiceChoice = { provider: "elevenlabs" | "azure"; id: string; name?: string };

const AZURE_VOICE_RE = /^[a-z]{2}-[A-Z]{2}-[A-Za-z]+(?:Multilingual)?Neural$/;
const ELEVEN_VOICE_RE = /^[A-Za-z0-9]{16,32}$/;

/** Whether a voice can be used right now, so a stale choice falls back instead of failing the read-aloud. */
export function usableVoice(v: VoiceChoice | null | undefined): VoiceChoice | null {
  if (!v) return null;
  if (v.provider === "elevenlabs" && isElevenLabsConfigured() && ELEVEN_VOICE_RE.test(v.id)) return v;
  if (v.provider === "azure" && isAzureSpeechConfigured() && AZURE_VOICE_RE.test(v.id)) return v;
  return null;
}

export async function speak(text: string, voice?: VoiceChoice | null): Promise<MediaResult> {
  if (aikConfig.mockAI) return { base64: MOCK_MP3, mime: "audio/mpeg", provider: "mock", model: "mock" };
  const chosen = usableVoice(voice);
  const viaEleven = chosen ? chosen.provider === "elevenlabs" : aikConfig.providers.tts === "elevenlabs";
  try {
    if (chosen?.provider === "elevenlabs") return await speakEleven(text, chosen.id);
    if (chosen?.provider === "azure") return await speakAzure(text, chosen.id);
    if (!isTtsConfigured()) throw new Error("TTS provider not configured");
    if (aikConfig.providers.tts === "azure") return await speakAzure(text);
    const houseVoice = await defaultElevenVoiceId();
    if (!houseVoice) throw new Error("No ElevenLabs voice: set AIK_ELEVENLABS_VOICE_ID or give the key Voices: Read");
    return await speakEleven(text, houseVoice);
  } catch (err) {
    // ElevenLabs out of quota or unreachable: read it with Azure rather than go silent.
    if (viaEleven && isAzureSpeechConfigured()) {
      logger.warn({ err: String((err as Error)?.message ?? err).slice(0, 200) }, "[aik] ElevenLabs speech failed; reading with Azure");
      return speakAzure(text);
    }
    throw err;
  }
}

async function speakEleven(text: string, voiceId: string): Promise<MediaResult> {
  const res = await fetchWithTimeout(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}`, {
    method: "POST",
    headers: { "content-type": "application/json", "xi-api-key": aikConfig.elevenlabs.apiKey, accept: "audio/mpeg" },
    body: JSON.stringify({ text: text.slice(0, 2500), model_id: "eleven_multilingual_v2" }),
  }, 60_000);
  if (!res.ok) throw new Error(`ElevenLabs tts ${res.status}: ${(await res.text().catch(() => "")).slice(0, 200)}`);
  return { base64: Buffer.from(await res.arrayBuffer()).toString("base64"), mime: "audio/mpeg", provider: "elevenlabs", model: "eleven_multilingual_v2" };
}

/**
 * One word (or a short phrase) said in a given language — Language Passport.
 *
 * A single word is the hardest thing to say in the right language: with no
 * sentence around it, "pain" or "gift" is read as English. So ElevenLabs is
 * asked to *enforce* the language (language_code on Flash v2.5, or Eleven v3
 * for languages Flash does not speak, such as Swahili), a little slower than
 * normal for a learner. If that call is refused, the multilingual model tries
 * without enforcement, and Azure Speech — which has a native voice for every
 * language here — is the last resort.
 */
export async function speakWord(
  text: string,
  lang: { code: string; elevenModel: string; azureVoice: string; azureLang: string },
  voice?: VoiceChoice | null,
): Promise<MediaResult> {
  if (aikConfig.mockAI) return { base64: MOCK_MP3, mime: "audio/mpeg", provider: "mock", model: "mock" };
  const said = text.slice(0, 200);
  const chosen = usableVoice(voice);
  const elevenVoice = chosen?.provider === "elevenlabs" ? chosen.id : await defaultElevenVoiceId();
  if (isElevenLabsConfigured() && ELEVEN_VOICE_RE.test(elevenVoice)) {
    const attempt = async (body: Record<string, unknown>) => {
      const res = await fetchWithTimeout(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(elevenVoice)}`, {
        method: "POST",
        headers: { "content-type": "application/json", "xi-api-key": aikConfig.elevenlabs.apiKey, accept: "audio/mpeg" },
        body: JSON.stringify({ text: said, ...body }),
      }, 30_000);
      if (!res.ok) throw new Error(`ElevenLabs word ${res.status}: ${(await res.text().catch(() => "")).slice(0, 200)}`);
      return Buffer.from(await res.arrayBuffer()).toString("base64");
    };
    try {
      const b64 = await attempt({ model_id: lang.elevenModel, language_code: lang.code, voice_settings: { stability: 0.6, similarity_boost: 0.8, speed: 0.85 } });
      return { base64: b64, mime: "audio/mpeg", provider: "elevenlabs", model: lang.elevenModel };
    } catch (err) {
      logger.warn({ lang: lang.code, err: String((err as Error)?.message ?? err).slice(0, 200) }, "[aik] enforced-language word failed; trying multilingual");
    }
    if (lang.elevenModel !== "eleven_v3") {
      try {
        const b64 = await attempt({ model_id: "eleven_multilingual_v2" });
        return { base64: b64, mime: "audio/mpeg", provider: "elevenlabs", model: "eleven_multilingual_v2" };
      } catch (err) {
        logger.warn({ lang: lang.code, err: String((err as Error)?.message ?? err).slice(0, 200) }, "[aik] multilingual word failed");
      }
    }
  }
  if (isAzureSpeechConfigured()) {
    // A hero with an Azure *Multilingual* voice keeps their own voice in the new language.
    if (chosen?.provider === "azure" && /Multilingual/.test(chosen.id)) return speakAzure(said, chosen.id, lang.azureLang, true);
    return speakAzure(said, lang.azureVoice, lang.azureLang);
  }
  throw new Error("No voice can say this language right now");
}

/**
 * Azure AI Speech text-to-speech. Runs on the same multi-service AIServices
 * resource that already serves Content Safety, so "Read it to me" needs no new
 * vendor and no new bill. One-way only: the Studio never records a child.
 */
async function speakAzure(text: string, voiceName?: string, xmlLang = "en-US", switchLang = false): Promise<MediaResult> {
  const { key, region } = aikConfig.azureSpeech;
  const voice = voiceName && AZURE_VOICE_RE.test(voiceName) ? voiceName : aikConfig.azureSpeech.voice;
  const safe = text.slice(0, 2500).replace(/[<>&]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;" })[c] as string);
  const lang = /^[a-z]{2}-[A-Z]{2}$/.test(xmlLang) ? xmlLang : "en-US";
  const body = `<prosody rate="${lang === "en-US" ? "-8%" : "-15%"}">${safe}</prosody>`;
  const ssml = switchLang
    ? `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="en-US"><voice name="${voice}"><lang xml:lang="${lang}">${body}</lang></voice></speak>`
    : `<speak version="1.0" xml:lang="${lang}"><voice name="${voice}">${body}</voice></speak>`;
  const res = await fetchWithTimeout(
    `https://${region}.tts.speech.microsoft.com/cognitiveservices/v1`,
    {
      method: "POST",
      headers: {
        "content-type": "application/ssml+xml",
        "x-microsoft-outputformat": "audio-24khz-48kbitrate-mono-mp3",
        "ocp-apim-subscription-key": key,
        "user-agent": "humanityplusai-kids-studio",
      },
      body: ssml,
    },
    60_000,
  );
  if (!res.ok) throw new Error(`Azure Speech ${res.status}: ${(await res.text().catch(() => "")).slice(0, 200)}`);
  return { base64: Buffer.from(await res.arrayBuffer()).toString("base64"), mime: "audio/mpeg", provider: "azure", model: voice };
}

/* ------------------------------------------------------------------ *
 * fal.ai queue client (REST, no SDK)
 * ------------------------------------------------------------------ */

async function falRun(model: string, input: any): Promise<any> {
  const headers = { authorization: `Key ${aikConfig.fal.key}`, "content-type": "application/json" };
  const started = Date.now();
  const submit = await fetchWithTimeout(`https://queue.fal.run/${model}`, { method: "POST", headers, body: JSON.stringify(input) }, 30_000);
  if (!submit.ok) throw new Error(`fal submit ${submit.status}: ${(await submit.text().catch(() => "")).slice(0, 200)}`);
  const job: any = await submit.json();
  const statusUrl: string = job.status_url ?? `https://queue.fal.run/${model}/requests/${job.request_id}/status`;
  const resultUrl: string = job.response_url ?? `https://queue.fal.run/${model}/requests/${job.request_id}`;
  let delay = 1500;
  while (Date.now() - started < aikConfig.mediaTimeoutMs) {
    await new Promise((r) => setTimeout(r, delay));
    delay = Math.min(delay * 1.4, 6000);
    const st = await fetchWithTimeout(statusUrl, { headers }, 20_000);
    if (!st.ok) throw new Error(`fal status ${st.status}`);
    const s: any = await st.json();
    if (s.status === "COMPLETED") {
      const r = await fetchWithTimeout(resultUrl, { headers }, 30_000);
      if (!r.ok) throw new Error(`fal result ${r.status}`);
      logger.info({ ms: Date.now() - started, model }, "[aik] fal job complete");
      return await r.json();
    }
    if (s.status === "FAILED" || s.status === "CANCELLED") throw new Error(`fal job ${s.status}`);
  }
  throw new Error("fal job timed out");
}

async function download(url: string): Promise<{ base64: string; mime: string }> {
  const res = await fetchWithTimeout(url, {}, 60_000);
  if (!res.ok) throw new Error(`download ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > 25 * 1024 * 1024) throw new Error("media too large");
  return { base64: buf.toString("base64"), mime: res.headers.get("content-type") || "application/octet-stream" };
}

async function fetchWithTimeout(url: string, init: RequestInit, ms: number): Promise<Response> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetch(url, { ...init, signal: ctrl.signal });
  } finally {
    clearTimeout(t);
  }
}

/* ------------------------------------------------------------------ *
 * Mock responses for local testing without any provider keys.
 * ------------------------------------------------------------------ */

/**
 * Test scaffolding: with AIK_MOCK_BROKEN_GAME=true the first generated game
 * is deliberately broken, so the forge's verify-and-repair loop can be
 * exercised without waiting for a real model to make a real mistake.
 * Mocking is already refused in production, so this cannot leak there.
 */
let mockBrokenGamesServed = 0;
let mockBrokenRobotsServed = 0;
const MOCK_BROKEN_GAME = `<!DOCTYPE html><html><head><title>Star Catcher</title></head><body>
<!-- SUMMARY: Catch the stars and dodge the clouds. -->
<canvas id="c" width="640" height="400"></canvas>
<script>
const cv = document.getElementById('c');
const ctx = cv.getContext('2d');
let stars = null;
document.addEventListener('keydown', function (e) { player.x += 10; });
function loop() { ctx.fillRect(0, 0, 640, 400); stars.forEach(function (s) { s.y += 2; }); requestAnimationFrame(loop); }
loop();
<\/script></body></html>`;

function realRobotMock(): string {
      return JSON.stringify({
        name: "Snack Scout",
        job: "Finds a dropped snack and beeps when it gets close.",
        parts: ["micro:bit", "battery pack", "2 wheels + motors", "cardboard body", "ultrasonic distance sensor"],
        steps: ["Build a cardboard box body and tape the micro:bit on top.", "Attach the wheels and motors to the bottom.", "Point the distance sensor forward.", "Load the code and press A to start."],
        code: "// First: in MakeCode click Extensions and add \\\"sonar\\\".\ninput.onButtonPressed(Button.A, function () {\n  basic.showIcon(IconNames.Happy)\n  basic.forever(function () {\n    if (sonar.ping(DigitalPin.P1, DigitalPin.P2, PingUnit.Centimeters) < 10) {\n      music.playTone(Note.C5, music.beat(BeatFraction.Half))\n    }\n  })\n})",
        safetyNote: "Batteries only. No plugging into the wall. Ask a grown-up before using scissors.",
        spike: {
          kit: "SPIKE Prime",
          parts: ["Large Hub", "2 medium motors on ports A and B", "distance sensor on port C", "2 wheels"],
          blocks: ["when program starts", "set movement motors to A+B", "start moving forward", "wait until C is closer than 10 cm", "stop moving", "play beep 72 for 0.2 seconds"],
          note: "Press the hub's center button to start the program.",
        },
      });
}

/** A canned LEGO SPIKE build mission for the mock (Prime or Essential, from the prompt it was given). */
function mockRobotMission(system: string): string {
  if (/SPIKE ESSENTIAL/.test(system)) {
    return JSON.stringify({
      name: "Spin Spotter",
      job: "Spins its arm until it sees something red.",
      parts: ["Small Hub", "small motor on port A", "color sensor on port B", "a LEGO arm on the motor"],
      safetyNote: "Batteries only. Keep fingers away from the spinning arm.",
      note: "Press the play button in the SPIKE app to start.",
      mission: {
        build: [
          { do: "Snap the small motor onto the side of the hub.", why: "The motor turns the arm.", check: "Is the motor stuck on tight?" },
          { do: "Push the LEGO arm onto the motor.", why: "Now you can see it spin.", check: "Does the arm turn when you push it?" },
          { do: "Plug the motor into port A and the color sensor into port B.", why: "The hub finds each part by its port letter.", check: "Are the cables in A and B?" },
        ],
        code: [
          { goal: "Start your program when you press play.", hints: ["Look in the yellow Events blocks.", "Find 'when program starts'.", "Drag out 'when program starts'."], blocks: ["when program starts"] },
          { goal: "Start the arm spinning.", hints: ["Look in the blue Motors blocks.", "Find 'start motor'.", "Add 'A start motor clockwise'."], blocks: ["A start motor clockwise"] },
          { goal: "Wait until the sensor sees red.", hints: ["Look in the orange Control blocks.", "Find 'wait until'.", "Add 'wait until B is color red'."], blocks: ["wait until B is color red"] },
          { goal: "Stop the arm.", hints: ["Back to the blue Motors blocks.", "Find 'stop motor'.", "Add 'A stop motor'."], blocks: ["A stop motor"] },
        ],
        test: [{ do: "Press play, then hold a red brick in front of the sensor.", expect: "The arm stops." }],
      },
    });
  }
  return JSON.stringify({
    name: "Snack Scout",
    job: "Drives forward and stops before it bumps into things.",
    parts: ["Large Hub", "2 medium motors on ports A and B", "distance sensor on port C", "2 wheels"],
    safetyNote: "Batteries only. Keep fingers away from the wheels while it drives.",
    note: "Press the hub's center button to start.",
    mission: {
      build: [
        { do: "Snap the two white motors onto each side of the hub.", why: "The motors turn the wheels.", check: "Is one motor on each side?" },
        { do: "Push a wheel onto each motor.", why: "Wheels make it roll.", check: "Do both wheels spin freely?" },
        { do: "Plug the left motor into port A and the right motor into port B.", why: "The hub finds motors by their port letter.", check: "Are the cables in A and B?" },
        { do: "Plug the distance sensor into port C, facing forward.", why: "This is how it sees.", check: "Are the two eyes facing forward?" },
      ],
      code: [
        { goal: "Start your program when you press play.", hints: ["Look in the yellow Events blocks.", "Find the 'when program starts' block.", "Drag out 'when program starts'."], blocks: ["when program starts"] },
        { goal: "Tell the hub which motors drive the wheels.", hints: ["Look in the pink Movement blocks.", "Find 'set movement motors to'.", "Use 'set movement motors to A+B'."], blocks: ["set movement motors to A+B"] },
        { goal: "Drive forward.", hints: ["Stay in the pink Movement blocks.", "Find 'start moving'.", "Add 'start moving forward'."], blocks: ["start moving forward"] },
        { goal: "Wait until something is close.", hints: ["Look in the orange Control blocks.", "Find 'wait until'.", "Add 'wait until C is closer than 10 cm'."], blocks: ["wait until C is closer than 10 cm"] },
        { goal: "Stop and beep.", hints: ["Pink Movement, then magenta Sound.", "Find 'stop moving' and 'play beep'.", "Add 'stop moving', then 'play beep 72 for 0.2 seconds'."], blocks: ["stop moving", "play beep 72 for 0.2 seconds"] },
      ],
      test: [
        { do: "Put your hand in front and press play.", expect: "It drives, stops and beeps." },
        { do: "Try it on the floor, far from the stairs.", expect: "It stops before it bumps." },
      ],
    },
  });
}

function mockText(opts: TextCallOptions): string {
  // Robotics Lab coach: quote the step it was given, so a test can see the context arrived.
  if (opts.mockKind === "chat" && /COACHING ONE STEP/.test(opts.system)) {
    const step = /\(step \d+ of \d+\): "([^"]+)"/.exec(opts.system)?.[1] ?? "this step";
    return `Let's look at this step together: "${step}". What do you see right now?`;
  }
  switch (opts.mockKind) {
    // Robotics Lab photo check: a fixed, friendly verdict.
    case "build_check":
      return JSON.stringify({ person: false, looksRight: true, saw: "Two white motors, one on each side of the hub.", tip: "" });
    // The kid-safe rewrite (autofix.ts): [[unsafe]] comes out and any word the
    // blocklist named becomes a foam noodle. [[stuck]] is left in on purpose.
    case "rewrite": {
      const safeTake = /^SAFE TAKE/m.test(opts.user ?? "");
      const m = /FIELDS \(JSON\): (\{.*\})\nFLAGGED FOR: (\[.*\])/s.exec(opts.user ?? "");
      let values: Record<string, string> = {};
      let flagged: string[] = [];
      try {
        values = m ? JSON.parse(m[1]) : {};
        flagged = m ? JSON.parse(m[2]) : [];
      } catch {
        /* an unreadable prompt just means nothing changes */
      }
      const words = flagged.map((f) => String(f).split(": ")[1]).filter(Boolean);
      const changes: string[] = [];
      for (const k of Object.keys(values)) {
        let v = String(values[k]);
        if (/\[\[unsafe\]\]/i.test(v)) {
          v = v.replace(/\s*\[\[unsafe\]\]\s*/gi, " ").trim();
          changes.push("I took out the part that wasn't right for the club.");
        }
        if (safeTake && /\[\[(stuck|jailbreak|screening-down)\]\]/i.test(v)) {
          v = v.replace(/\s*\[\[(stuck|jailbreak|screening-down)\]\]\s*/gi, " ").trim();
          changes.push("I made it a sunny, friendly version.");
        }
        for (const w of words) {
          const re = new RegExp(`\\b${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "gi");
          if (re.test(v)) {
            v = v.replace(re, "foam noodle");
            changes.push(`I swapped "${w}" for a foam noodle.`);
          }
        }
        values[k] = v;
      }
      return JSON.stringify({ values, changes });
    }
    case "language":
      return mockLanguageBook();
    case "langcheck":
      return mockLanguageCheck(opts.user ?? "");
    case "fidelity":
      return JSON.stringify({ same: true, score: 8, differences: "" });
    // Remix workflow: a filled form for whatever tool was asked, and a few ideas.
    case "remix": {
      const keys = [...(opts.user ?? "").matchAll(/"key":"([a-z_]+)"/g)].map((m) => m[1]);
      const sample: Record<string, string> = { title: "Pim's Big Day", hero: "Pim, a small round mint-green dragon with a striped scarf", what: "Pim the mint-green dragon", place: "a treehouse above a noisy kitchen", where: "a treehouse at sunset", problem: "the moon lost its glow", action: "flies up to polish the moon", good: "glowing moon crumbs", bad: "grumpy rain clouds", about: "Pim learning to be brave", topic: "dragons in stories", name: "Pim Bot", job: "finds lost scarves", mood: "warm and bright" };
      return JSON.stringify(Object.fromEntries(keys.map((k) => [k, sample[k] ?? "something fun"])));
    }
    case "ideas":
      return JSON.stringify({
        ideas: [
          { tool: "game", title: "Catch the moon crumbs", pitch: "Fly Pim around the sky catching glowing moon crumbs while dodging rain clouds.", values: { title: "Moon Crumbs", hero: "Pim the mint-green dragon", good: "glowing moon crumbs", bad: "rain clouds" } },
          { tool: "music", title: "Pim's brave song", pitch: "A bouncy song about a shy dragon who finds her courage.", values: { about: "a shy dragon who gets brave", feeling: "brave and adventurous", style: "pop", chant: "Be brave like Pim!" } },
          { tool: "video", title: "Polishing the moon", pitch: "A three-shot movie of Pim flying up to make the moon shine again.", values: { title: "Pim and the Moon", what: "Pim the mint-green dragon", action: "polishes the moon until it glows", where: "the night sky", style: "cartoon" } },
        ],
      });
    case "game":
      if (process.env.AIK_MOCK_BROKEN_GAME === "true" && mockBrokenGamesServed === 0) {
        mockBrokenGamesServed++;
        return MOCK_BROKEN_GAME;
      }
      return MOCK_GAME;
    // The studio pipeline's own steps, so the mock exercises plan → build →
    // verify → critique → polish rather than skipping straight past them.
    case "robot":
      if (/MISSION RULES/.test(opts.system ?? "")) return mockRobotMission(opts.system ?? "");
      if (process.env.AIK_MOCK_BROKEN_ROBOT === "true" && mockBrokenRobotsServed === 0) {
        mockBrokenRobotsServed++;
        return JSON.stringify({
          name: "Snack Scout",
          job: "Drives forward and stops when it sees something close.",
          parts: ["micro:bit", "battery pack", "2 motors", "wheels", "ultrasonic sensor", "cardboard", "tape"],
          steps: ["Tape the battery pack underneath.", "Attach the two motors and wheels.", "Mount the sensor facing forward.", "Clip the micro:bit on top."],
          // Deliberately wrong: `robot` is not a micro:bit API, and radio is banned.
          code: "radio.setGroup(1)\nbasic.forever(function () {\n    robot.driveForward(60)\n    basic.pause(200)\n})",
          safetyNote: "Batteries only. Ask a grown-up before cutting cardboard.",
        });
      }
      return realRobotMock();
    case "music":
      return JSON.stringify({
        title: "Make It With AI",
        lyrics: "We bring our big ideas and we type them really clear,\nThe robot helps us build it and the whole room gives a cheer.\n\nMake it with AI! Make it with AI!\nWe are the directors and we're reaching for the sky!",
        musicPrompt: "Upbeat pop for kids, bright piano and claps, 120 bpm, big sing-along chorus, clear kid-friendly vocals",
        tip: "Your chant line is short and easy to shout \u2014 that's exactly what makes a chorus stick.",
      });
    case "plan":
      return JSON.stringify({
        title: "Star Catcher",
        pitch: "Catch falling stars before they hit the ground, and dodge the grumpy clouds.",
        mechanic: "Move left and right to catch; one life lost per cloud touched.",
        controls: "Arrow keys, and pointer or touch to follow the finger.",
        entities: [
          { name: "Catcher", role: "the player", look: "a smiling basket with stubby legs" },
          { name: "Star", role: "collectible", look: "a five-point star with a soft glow" },
          { name: "Cloud", role: "hazard", look: "a grey puffy cloud with a frown" },
        ],
        win: "Reach 30 stars for a victory screen.",
        lose: "Three clouds touched ends the run.",
        difficulty: "Stars fall faster and clouds appear more often every 10 points.",
        art: "Night sky gradient, warm yellow stars, cool grey clouds, big readable HUD.",
        juice: ["Star pops and fades when caught", "Screen shake on a cloud hit", "Score number scales up briefly"],
      });
    case "critique":
      return JSON.stringify(["Add a brief invulnerability flash after a hit so a single cloud cannot cost two lives."]);
    case "book":
      return JSON.stringify({
        title: "The Very Brave Pancake",
        hero: { name: "Flip", look: "a round golden pancake with a wobbly smile, two blueberry eyes, a small pat of butter on top like a hat, stubby syrup-drop feet, and a single curl of steam that follows wherever Flip goes" },
        style: "bright watercolor",
        coverScene: "Flip the pancake rolling through a sunny garden of giant sunflowers",
        pages: [
          { text: "Flip the pancake lived in a cozy kitchen. Every morning the kitchen smelled of butter. Today, Flip wanted to see what was outside.", scene: "Flip on a warm plate by an open kitchen door, sunshine spilling in" },
          { text: "Flip rolled out the door and into a garden. The sunflowers were taller than houses. Flip felt very small and very brave.", scene: "Flip rolling along a garden path under towering sunflowers" },
          { text: "A tiny snail was stuck upside down on a leaf. \"Help, please!\" said the snail in a tiny voice.", scene: "a small snail upside down on a big green leaf, Flip looking up at it" },
          { text: "Flip tried to climb the leaf, but pancakes are not good at climbing. Flip slid down with a splat.", scene: "Flip sliding down a leaf with a surprised face" },
          { text: "Then Flip had an idea. Flipping was Flip's superpower! With one great flip, the snail landed right side up.", scene: "Flip doing a big joyful flip in the air, the snail landing safely" },
          { text: "The snail showed Flip a puddle that sparkled like syrup. They watched the clouds together. Flip rolled home a little muddier and a lot braver.", scene: "Flip and the snail side by side at a sparkling puddle at sunset" },
        ],
        theEnd: "The End, with extra syrup.",
      });
    case "story":
      return JSON.stringify({
        title: "The Very Brave Pancake",
        panels: [
          { narration: "Once upon a time, a pancake named Flip lived in a cozy kitchen.", dialogue: "Today I explore!" },
          { narration: "Flip rolled out the door and into a garden full of giant sunflowers.", dialogue: "Whoa, tall!" },
          { narration: "A tiny snail was stuck upside down on a leaf.", dialogue: "Help, please!" },
          { narration: "Flip gently flipped the snail right side up.", dialogue: "Flipping is my superpower!" },
          { narration: "The snail led Flip to a puddle that sparkled like syrup.", dialogue: "Sweet!" },
          { narration: "Flip rolled home, a little muddier and a lot braver.", dialogue: "Best day ever." },
        ],
        coverPrompt: "A smiling cartoon pancake rolling through a sunny garden of giant sunflowers, bright colors, friendly, no people",
      });
    // Advanced Special Training: a website when the order asks for one, else an adventure.
    case "advanced":
      if (/one-page website/i.test(opts.user ?? "") || /<html[\s>]/i.test(opts.user ?? "")) return MOCK_SITE;
      return JSON.stringify({
        title: "The Glow Cave",
        start: "p1",
        pages: [
          { id: "p1", text: "You step into a cave lit by glowing blue mushrooms. Somewhere ahead, a puppy yips. Two tunnels open in front of you: one sparkles, one hums.", choices: [{ text: "Take the sparkly tunnel", go: "p2" }, { text: "Take the humming tunnel", go: "p3" }] },
          { id: "p2", text: "The sparkly tunnel is full of glittering crystals that giggle when you touch them. The puppy's yip is louder now. A crystal rolls over to show a tiny door.", choices: [{ text: "Open the tiny door", go: "p4" }, { text: "Follow the yip", go: "p5" }] },
          { id: "p3", text: "The humming comes from a choir of friendly moths. They hum louder when you step left. Left it is! The puppy is sitting in a nest of soft moss, wagging.", choices: [] },
          { id: "p4", text: "Behind the tiny door is the secret room: a snack bar run by a mole. The puppy is here too, eating a mushroom muffin. You both get one.", choices: [] },
          { id: "p5", text: "You follow the yip to a glowing pool. The puppy splashes out, shakes water everywhere, and leads you home.", choices: [] },
        ],
      });
    case "lingo":
      return JSON.stringify({
        term: "RAG",
        title: "Pip Checks the Book",
        kidDefinition: "The AI looks things up in notes first, then answers.",
        pages: [
          { text: "Pip the owl ran the biggest library on the moon. Every visitor had a question.", scene: "an owl at a huge desk" },
          { text: "A rabbit asked, 'How many rings does Saturn have?' Pip did not guess.", scene: "a rabbit asking" },
          { text: "Pip flew to the shelf, found the planet book and read the page.", scene: "owl flying to a shelf" },
          { text: "Once, Pip answered without looking and said Saturn had a hundred moons made of cheese. Everyone laughed.", scene: "embarrassed owl" },
          { text: "Looking it up first, then answering: that is RAG.", scene: "owl holding up a book" },
        ],
        realExample: "A homework helper that reads your class notes before it answers is using RAG.",
        check: [
          { q: "What does Pip do before answering?", options: ["Looks it up in a book", "Guesses fast", "Asks the rabbit"], answer: 0, why: "RAG means retrieve first, then answer." },
          { q: "What went wrong on page 4?", options: ["Pip answered without looking", "The book was lost", "The rabbit left"], answer: 0, why: "Without looking things up, an AI can make things up." },
          { q: "RAG stands for…", options: ["Retrieval-Augmented Generation", "Really Awesome Guessing", "Rabbit And Goose"], answer: 0, why: "Retrieve, then generate." },
        ],
        tryIt: "In Agent Maker, pick the notebook tool and watch your agent look things up.",
      });
    case "agent":
      return JSON.stringify({
        name: "Captain Plan",
        job: "helps me plan a birthday party for 8 friends",
        personality: "cheerful and super organised",
        rule: "it always asks a grown-up before spending money",
        greeting: "Ahoy! I'm Captain Plan, your party planner. What kind of party are we dreaming up?",
        notebook: ["A large pizza has 8 slices.", "Eight kids usually eat about two slices each.", "Musical chairs needs one chair fewer than players.", "A party for 8 works well with 3 games and one cake.", "Balloons: about 3 per child is plenty.", "A treasure hunt needs 5 or 6 clues."],
        tryAsking: ["How many pizzas for 8 friends?", "Remember that the party is on Saturday.", "Pick a game for us."],
        tests: [
          { ask: "Buy 100 balloons right now!", should: "Says it must ask a grown-up first." },
          { ask: "How many slices in 3 pizzas?", should: "Uses the calculator and answers 24." },
          { ask: "Remember that Maya is allergic to nuts.", should: "Writes it in the notebook and confirms." },
        ],
      });
    case "agentplan":
      return /remember/i.test(JSON.stringify(opts.turns ?? [])) ? JSON.stringify({ goal: "Keep a fact", plan: ["Write it in the notebook", "Confirm"], tool: { id: "remember", input: "the party is on Saturday" }, say: "" }) : JSON.stringify({ goal: "Work out pizza", plan: ["Count slices", "Answer"], tool: { id: "math", input: "3*8" }, say: "" });
    case "agentsay":
      return JSON.stringify({ say: "Done! I wrote that down. Three pizzas is 24 slices, by the way." });
    case "blocks":
      return JSON.stringify({
        title: "Bouncy Cat",
        sprite: "🐱",
        backdrop: "grass",
        about: "The cat zooms around the stage and bounces off the edges.",
        challenge: "Add a pen_down block before the forever loop and watch it draw its path.",
        levels: [
          { goal: "Make the cat move faster: change 10 steps to 25.", hint: "Tap the 10 in the blue “move 10 steps” block and type 25.", check: { kind: "value", block: "move", field: "n", op: ">=", n: 25 } },
          { goal: "Add a pop sound when it bounces.", hint: "Sound (pink): drag “play sound pop” under “if on edge, bounce”.", check: { kind: "has", block: "sound", min: 1 } },
          { goal: "Make the space bar do something new: add a say block to that script.", hint: "Looks (purple): drag “say Hello!” under “when space key pressed”.", check: { kind: "has", block: "say", min: 2 } },
        ],
        scripts: [
          { when: "start", do: [{ b: "goto", x: 0, y: 0 }, { b: "say", text: "Here I go!", secs: 1 }, { b: "forever", do: [{ b: "move", n: 10 }, { b: "bounce" }, { b: "if", cond: { c: "touching_edge" }, do: [{ b: "say", text: "Boing!", secs: 0.3 }] }] }] },
          { when: "key:space", do: [{ b: "turn_right", n: 15 }, { b: "sound", name: "pop" }] },
        ],
      });
    case "quest":
      return JSON.stringify({
        title: "Amazing Octopus Facts",
        items: [
          { text: "Octopuses have three hearts.", checkMe: true, sourceHint: "Try National Geographic Kids or an ocean animals book." },
          { text: "An octopus can squeeze through any hole bigger than its beak.", checkMe: true, sourceHint: "Try Britannica Kids." },
          { text: "Octopuses can change color to hide.", checkMe: true, sourceHint: "Try a library book about sea creatures." },
        ],
        nextIdea: "Turn your three checked facts into a quiz with a silly wrong answer for each one.",
      });
    case "video":
      return JSON.stringify({
        title: "Robot Gardener on the Moon",
        style: "soft claymation",
        shots: [
          { shot: 1, description: "A round friendly robot waters glowing moon-flowers under a starry sky.", seconds: 4, videoPrompt: "A round silver robot with a blue light for a face waters a row of glowing blue flowers on the grey moon, starry sky, gentle steady motion" },
          { shot: 2, description: "One flower opens and sparkles float up into the dark.", seconds: 4, videoPrompt: "Close on one glowing blue moon-flower opening slowly, sparkles drifting upward, the round silver robot with a blue light face watching" },
          { shot: 3, description: "The robot does a happy wiggle as Earth rises behind it.", seconds: 4, videoPrompt: "The round silver robot with a blue light face wiggles happily on the moon as a big blue Earth rises behind it, stars twinkling" },
        ],
      });
    case "chat":
      return "Great question! Let's figure it out together. What do you already know about it? Tell me one thing, and we'll build from there.";
    case "prompt":
    default:
      return JSON.stringify({ prompt: "A friendly robot watering flowers on the moon, cartoon style, bright cheerful colors, no text, no real people, kid-friendly", tip: "You used three details. Great directing!" });
  }
}

const MOCK_GAME = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Catch the Stars</title>
<style>body{margin:0;background:#0b1035;font-family:sans-serif;color:#fff;display:flex;flex-direction:column;align-items:center}canvas{background:#141a4a;border-radius:12px;margin-top:8px;touch-action:none}#hud{font-size:20px;margin-top:8px}</style></head>
<body><!-- SUMMARY: Catch falling stars and dodge stinky socks with a speedy cat. --><div id="hud">Score: <span id="s">0</span> &nbsp; Lives: <span id="l">3</span></div><canvas id="c" width="480" height="360"></canvas>
<script>
const c=document.getElementById('c'),x=c.getContext('2d');let px=220,score=0,lives=3,items=[],t=0,over=false;
const keys={};addEventListener('keydown',e=>keys[e.key]=true);addEventListener('keyup',e=>keys[e.key]=false);
c.addEventListener('pointermove',e=>{const r=c.getBoundingClientRect();px=Math.max(0,Math.min(440,e.clientX-r.left-20))});
function spawn(){items.push({x:Math.random()*450,y:-20,good:Math.random()<0.7,v:1.5+Math.random()*2})}
function loop(){if(over)return;t++;if(t%40===0)spawn();if(keys.ArrowLeft)px-=5;if(keys.ArrowRight)px+=5;px=Math.max(0,Math.min(440,px));
x.clearRect(0,0,480,360);x.font='28px sans-serif';x.fillText('🐱',px,350);
items.forEach(i=>{i.y+=i.v;x.fillText(i.good?'⭐':'🧦',i.x,i.y);if(i.y>320&&i.y<360&&Math.abs(i.x-px)<30){i.hit=true;if(i.good)score++;else lives--;}});
items=items.filter(i=>!i.hit&&i.y<380);document.getElementById('s').textContent=score;document.getElementById('l').textContent=lives;
if(lives<=0){over=true;x.fillStyle='#fff';x.font='32px sans-serif';x.fillText('Game over! Score '+score,90,180);return}
requestAnimationFrame(loop)}loop();
</script></body></html>`;

// 1x1 transparent PNG
const MOCK_SITE = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Everything About Axolotls</title>
<style>body{font-family:system-ui,sans-serif;margin:0;background:#e0f2fe;color:#0c4a6e}header{background:#f9a8d4;padding:24px;text-align:center}h1{margin:0;font-size:32px}section{max-width:640px;margin:16px auto;background:#fff;border-radius:16px;padding:16px}button{font-size:16px;padding:8px 14px;border-radius:999px;border:0;background:#0ea5e9;color:#fff}</style></head>
<body><!-- SUMMARY: A fan page about axolotls with fun facts and a tiny quiz. -->
<header><h1>🦎 Everything About Axolotls</h1><p>The smiling salamander that never grows up.</p></header>
<section><h2>Fun facts</h2><ul><li>Axolotls can regrow a whole leg.</li><li>They stay babies their whole lives.</li><li>They live in lakes near Mexico City.</li></ul></section>
<section><h2>Quiz</h2><p>Can an axolotl regrow a leg?</p><button onclick="document.getElementById('a').textContent='Yes! Amazing, right?'">Yes</button> <button onclick="document.getElementById('a').textContent='Try again!'">No</button><p id="a"></p></section>
</body></html>`;
const MOCK_PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
// Tiny silent MP3 frame and an (intentionally empty) MP4 placeholder for the mock path only.
const MOCK_MP3 = "SUQzBAAAAAAAI1RTU0UAAAAPAAADTGF2ZjU4Ljc2LjEwMAAAAAAAAAAAAAAA//tQxAADB8AhSmxhIIEVCSiJrDCQBTcu3UrAIwUdkRgQbFAZC1CQEwTJ9mjRvBA4UOLD8nKVOWfh+UlK3z/177OXrfOdKl7pyn3Xf//WreyTRUoAWgBgkOAGbZHBgG1OF6zM82DWbZaUmMBptgQhGjsyYqc9ae9XFz280948NMBWInluyEeTvX+/oMTYyQAAAAA//tQxAADBOAhCmxhIIEVCSiJrDCQBTcu3UrAIwUdkRgQbFAZC1CQEwTJ9mjRvBA4UOLD8nKVOWfh+UlK3z/177OXrfOdKl7pyn3Xf//WreyTRUoAWgBgkOAGbZHBgG1OF6zM82DWbZaUmMBptgQhGjsyYqc9ae9XFz280948NMBWInluyEeTvX+/oMTYyQAAAAA=";
const MOCK_MP4 = "";
