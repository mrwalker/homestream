/**
 * The Echo Show: the stream on an Alexa smart display (docs/outputs.md#echo-show).
 *
 * A family makes its own private Alexa skill (app/alexa/README.md) and points its
 * endpoint at the hub. Alexa can't sign in to Cloudflare Access, so these paths are
 * left out of Access and the Worker checks every request itself:
 *
 *   POST /api/alexa                     — the skill's endpoint. Requests must carry
 *                                         Alexa's signature and the family's skill id.
 *   GET  /api/alexa/image/<card>?v=&exp=&sig=
 *                                       — a card's photo, by a link the Worker signed
 *                                         when it drew the card. Links last a day.
 *
 * Opening the skill draws the stream (output "echo-show") as an APL pager of glance
 * cards. The pager turns itself and wraps round. Its cards are the ones it opened with:
 * a real Show never asks for fresh ones (the simulator's refresh, a UserEvent, still
 * redraws).
 *
 * Worker secrets:
 *   ALEXA_SKILL_ID — the skill's id (amzn1.ask.skill.…), from the Alexa developer console
 *   PUBLISH_TOKEN  — already set; signs the photo links
 *
 * How long a Show keeps a skill's screen up is what v3.1's spike measures
 * (docs/roadmap.md). The document asks for the longest idle timeout it may;
 * `?idle=<ms>` on the endpoint URL overrides it while testing.
 */

import { json } from "./util.js";

export const OUTPUT_ID = "echo-show";
const CLOCK_SKEW_MS = 150_000;            // Amazon's limit on a request's timestamp
const IMAGE_LINK_MS = 24 * 3600_000;      // photo links last a day, from the start of the day
const DEFAULT_IDLE_MS = 30 * 60_000;      // what the document asks for; the device may cap it
const CERT_TTL_MS = 6 * 3600_000;
const certCache = new Map();              // cert chain URL → { at, pem }

/* ------------------------------------------------------------ verification */

/**
 * Amazon's rules for the URL of a signing certificate chain: https, host
 * s3.amazonaws.com, port 443, and a path under /echo.api/.
 */
export function certUrlOk(raw) {
  let u;
  try { u = new URL(raw); } catch { return false; }
  if (u.protocol !== "https:") return false;
  if (u.hostname.toLowerCase() !== "s3.amazonaws.com") return false;
  if (u.port && u.port !== "443") return false;
  // new URL() has already resolved any ".." segments.
  return u.pathname.startsWith("/echo.api/");
}

const pemBlocks = pem => (String(pem).match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g) ?? []);

async function certChain(url, fetchFn) {
  const hit = certCache.get(url);
  if (hit && Date.now() - hit.at < CERT_TTL_MS) return hit.pem;
  const res = await fetchFn(url);
  if (!res.ok) throw new Error(`Couldn't read Alexa's signing certificate (HTTP ${res.status})`);
  const pem = await res.text();
  certCache.set(url, { at: Date.now(), pem });
  return pem;
}

/**
 * Checks that a request came from Alexa, for this family's skill, just now.
 * Returns the parsed request body; throws with the reason otherwise.
 *
 * The chain is fetched over HTTPS from Amazon's own bucket (certUrlOk), which is
 * what vouches for it; the Worker then checks each certificate is in date, that
 * each is signed by the next, that the first is for echo-api.amazon.com, and that
 * it signed this body.
 */
export async function verifyAlexaRequest(request, body, skillId, { fetchFn = fetch, now = Date.now(), x509 = null } = {}) {
  if (!skillId) throw new Error("ALEXA_SKILL_ID isn't set. Set it to the skill's id from the Alexa developer console: wrangler secret put ALEXA_SKILL_ID");
  const certUrl = request.headers.get("SignatureCertChainUrl");
  const signature = request.headers.get("Signature-256");
  if (!certUrl || !signature) throw new Error("Not signed by Alexa");
  if (!certUrlOk(certUrl)) throw new Error("Signing certificate isn't Amazon's");

  const { X509Certificate } = x509 ?? await import("node:crypto").catch(() => {
    throw new Error("The Worker needs the nodejs_compat compatibility flag (wrangler.jsonc) to check Alexa's signature");
  });
  const certs = pemBlocks(await certChain(certUrl, fetchFn)).map(p => new X509Certificate(p));
  if (!certs.length) throw new Error("Signing certificate is empty");
  for (const c of certs) {
    if (now < Date.parse(c.validFrom) || now > Date.parse(c.validTo)) throw new Error("Signing certificate is out of date");
  }
  for (let i = 0; i + 1 < certs.length; i++) {
    if (!certs[i].verify(certs[i + 1].publicKey)) throw new Error("Signing certificate chain is broken");
  }
  const names = String(certs[0].subjectAltName ?? "");
  if (!/(^|,\s*)DNS:echo-api\.amazon\.com(,|$)/.test(names)) throw new Error("Signing certificate isn't for echo-api.amazon.com");

  // node:crypto's createVerify isn't in Workers; WebCrypto checks the signature.
  const key = await crypto.subtle.importKey("spki", certs[0].publicKey.export({ type: "spki", format: "der" }), { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  let sig;
  try { sig = Uint8Array.from(atob(signature), c => c.charCodeAt(0)); } catch { throw new Error("Signature doesn't match"); }
  if (!await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, sig, new TextEncoder().encode(body))) throw new Error("Signature doesn't match");

  let envelope;
  try { envelope = JSON.parse(body); } catch { throw new Error("Body isn't JSON"); }
  const at = Date.parse(envelope?.request?.timestamp ?? "");
  if (!Number.isFinite(at) || Math.abs(now - at) > CLOCK_SKEW_MS) throw new Error("Request's timestamp is more than 150 seconds from now: check the clock of whatever sent it");
  const appId = envelope?.context?.System?.application?.applicationId ?? envelope?.session?.application?.applicationId;
  if (appId !== skillId) throw new Error("Request is for a different skill");
  return envelope;
}

/* ------------------------------------------------------------ photo links */

async function hmac(secret, message) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(`alexa-image:${secret}`), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message));
  return btoa(String.fromCharCode(...new Uint8Array(sig))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

const imageMessage = (card, v, exp) => `${card}\n${v}\n${exp}`;

/**
 * A stream image link (…/api/stream/image/<card>?v=…) as one the Show can load
 * without signing in. Links to other sites pass through unchanged.
 */
export async function signImage(src, origin, secret, now = Date.now()) {
  if (!src || !secret) return src ?? null;
  let u;
  try { u = new URL(src, origin); } catch { return null; }
  const m = u.origin === origin && u.pathname.match(/^\/api(?:\/page)?\/stream\/image\/(.+)$/);
  if (!m) return u.href;
  const card = decodeURIComponent(m[1]);
  const v = u.searchParams.get("v") ?? "";
  // The same link all day, so the Show can keep the photo.
  const exp = (Math.floor(now / IMAGE_LINK_MS) + 2) * IMAGE_LINK_MS;
  const q = new URLSearchParams({ ...(v ? { v } : {}), exp: String(exp), sig: await hmac(secret, imageMessage(card, v, exp)) });
  return `${origin}/api/alexa/image/${encodeURIComponent(card)}?${q}`;
}

/** Checks a signed photo link; returns the stream image path to serve, or null. */
export async function checkImage(url, secret, now = Date.now()) {
  const m = url.pathname.match(/^\/api\/alexa\/image\/(.+)$/);
  if (!m || !secret) return null;
  const card = decodeURIComponent(m[1]);
  const v = url.searchParams.get("v") ?? "";
  const exp = Number(url.searchParams.get("exp"));
  if (!Number.isFinite(exp) || exp < now) return null;
  const sig = url.searchParams.get("sig") ?? "";
  if (sig !== await hmac(secret, imageMessage(card, v, exp))) return null;
  return `/image/${encodeURIComponent(card)}${v ? `?v=${encodeURIComponent(v)}` : ""}`;
}

/* ------------------------------------------------------------ responses */

const speech = text => ({ type: "PlainText", text });

function response({ say = null, directives = [], end = undefined, attributes = undefined } = {}) {
  const r = { ...(say ? { outputSpeech: speech(say) } : {}), ...(directives.length ? { directives } : {}) };
  // Left out, the session stays open without the microphone while the screen is up.
  if (end !== undefined) r.shouldEndSession = end;
  return json({ version: "1.0", ...(attributes ? { sessionAttributes: attributes } : {}), response: r });
}

/** The newest APL a device draws, as a number: 2023.3 → 2023.3, 1.4 → 1.4. */
export const aplYear = envelope => Number(envelope?.context?.System?.device?.supportedInterfaces?.["Alexa.Presentation.APL"]?.runtime?.maxVersion) || 0;

const supportsApl = envelope => !!envelope?.context?.System?.device?.supportedInterfaces?.["Alexa.Presentation.APL"];

/**
 * The APL document: one page per card, each its photo (or the member's color)
 * under the headline, detail line and emoji. It shows one card at a time and a
 * tick moves to the next every `dwellMs`, round and round; a tap moves on too.
 */
export function aplDocument({ idleTimeout = DEFAULT_IDLE_MS, modern = false, dwellMs = 12000 } = {}) {
  const small = "@viewportProfile == @hubRoundSmall || @viewportProfile == @hubLandscapeSmall";
  const text = {
    type: "Container",
    items: [
      { type: "Text", when: "${data.emoji}", text: "${data.emoji}", fontSize: `\${${small} ? '40dp' : '64dp'}` },
      { type: "Text", when: "${data.headline}", text: "${data.headline}", fontWeight: "bold", color: "white", maxLines: 2,
        fontSize: `\${${small} ? '36dp' : '64dp'}` },
      { type: "Text", when: "${data.detail}", text: "${data.detail}", color: "#eeeeee", maxLines: 2, paddingTop: "8dp",
        fontSize: `\${${small} ? '22dp' : '36dp'}` },
      { type: "Text", when: "${data.label}", text: "${data.label}", color: "#bbbbbb", paddingTop: "12dp",
        fontSize: `\${${small} ? '16dp' : '24dp'}` },
    ],
  };
  // Shade so the text reads over any photo: a gradient up from the bottom where the Show
  // draws one, else a shade just the size of the text.
  const shade = modern
    ? [{
        type: "Frame", when: "${data.image && !data.art}", position: "absolute", left: 0, bottom: 0,
        width: "100vw", height: "45vh",
        background: { type: "linear", angle: 0, colorRange: ["rgba(0,0,0,0.8)", "rgba(0,0,0,0)"], inputRange: [0, 1] },
      }]
    : [];
  const caption = modern
    ? { ...text, position: "absolute", left: "5vw", right: "5vw", bottom: "6vh" }
    : { type: "Frame", position: "absolute", left: "4vw", bottom: "4vh", maxWidth: "92vw",
        backgroundColor: "${data.image && !data.art ? 'rgba(0,0,0,0.55)' : 'transparent'}",
        borderRadius: "12dp", paddingLeft: "16dp", paddingRight: "16dp", paddingTop: "8dp", paddingBottom: "12dp",
        items: [text] };
  const page = {
    type: "Container",
    width: "100vw",
    height: "100vh",
    items: [
      { type: "Frame", position: "absolute", width: "100vw", height: "100vh", backgroundColor: "${data.color}" },
      // A photo whole, over a blurred copy of itself that fills the screen: nothing cropped,
      // as the hub page and the TVs draw it. Under the blurred copy, a dimmed sharp one, for
      // a Show that can't blur (an Echo Show 5 on the newer Echo OS skips the blurred image).
      {
        type: "Image", when: "${data.image && !data.art}", position: "absolute",
        width: "100vw", height: "100vh", source: "${data.image}", scale: "best-fill", align: "center",
        overlayColor: "rgba(0,0,0,0.6)",
      },
      {
        type: "Image", when: "${data.image && !data.art}", position: "absolute",
        width: "100vw", height: "100vh", source: "${data.image}", scale: "best-fill", align: "center",
        filters: [{ type: "Blur", radius: 40 }],
        overlayColor: "rgba(0,0,0,0.35)",
      },
      {
        type: "Image", when: "${data.image && !data.art}", position: "absolute",
        width: "100vw", height: "100vh", source: "${data.image}", scale: "best-fit", align: "center",
      },
      ...shade,
      {
        type: "Image", when: "${data.image && data.art}", position: "absolute",
        left: "50vw", top: "6vh", width: "44vw", height: "60vh", source: "${data.image}", scale: "best-fit",
      },
      caption,
    ],
  };
  const next = { type: "SetValue", componentId: "cards", property: "i", value: "${(i + 1) % stream.cards.length}" };
  return {
    type: "APL",
    // Older Shows won't draw a document newer than they support: they get 1.4, which has
    // everything here but the gradient (image blur came in 1.3).
    version: modern ? "2023.3" : "1.4",
    import: [{ name: "alexa-viewport-profiles", version: "1.1.0" }],
    settings: { idleTimeout },
    theme: "dark",
    mainTemplate: {
      parameters: ["stream"],
      // One card at a time, card number `i`; a tick, or a tap, moves to the next. No pager:
      // a touch, a swipe or the screen sleeping cancels a turning command (AutoPage) for
      // good, and ticks run in fast mode, which ignores SetPage. Setting a value works in
      // fast mode, and ticks keep coming for as long as the document is up (APL 1.4).
      items: [{
        type: "TouchWrapper", id: "cards", width: "100vw", height: "100vh",
        bind: [{ name: "i", type: "number", value: 0 }],
        handleTick: [{ minimumDelay: dwellMs, commands: [next] }],
        onPress: [next],
        item: forCardI(page),
      }],
    },
    // Nothing asks for a fresh stream: a real Show never sent that request, and Shows left
    // the skill at the end of a pass, when the document sent it.
  };
}

/**
 * The page, drawn from card `i`: every binding reads `stream.cards[i]`, and each `when`
 * becomes `display`, because APL checks `when` once, when it draws the component, and
 * `display` follows `i` as it changes.
 */
function forCardI(node) {
  if (Array.isArray(node)) return node.map(forCardI);
  if (typeof node === "string") return node.replace(/\bdata\./g, "stream.cards[i].");
  if (!node || typeof node !== "object") return node;
  const out = {};
  for (const [k, v] of Object.entries(node)) {
    if (k === "when") out.display = `\${(${forCardI(v).slice(2, -1)}) ? 'normal' : 'none'}`;
    else out[k] = forCardI(v);
  }
  return out;
}

/** The stream's cards as the document draws them: glance, and nothing private. */
export async function aplCards(stream, origin, secret, now = Date.now()) {
  const fallback = stream.members?.[0]?.color ?? "#334155";
  return Promise.all((stream.cards ?? []).map(async c => ({
    id: c.id,
    headline: c.glance?.headline ?? c.title ?? "",
    detail: c.glance?.detail ?? "",
    emoji: c.glance?.emoji ?? "",
    image: await signImage(c.glance?.image, origin, secret, now),
    art: c.glance?.art === true,
    // A photo's card sits on near-black while its photo loads, or if it can't.
    color: c.glance?.image && c.glance?.art !== true ? "#111111" : (c.glance?.colors?.[0] ?? fallback),
    label: c.component === "photos" ? "" : (c.title ?? ""),
  })));
}

/** What a speaker reads, in order: the first card of each, if it has one. */
export const SPOKEN = ["today", "chores", "trips", "grocery"];

/** Card text as it reads aloud: "3:20 PM · in 25 min" → "3:20 PM, in 25 min". */
const spoken = t => String(t ?? "").replace(/\s*·\s*/g, ", ").replace(/\s*[–—]\s*/g, " to ").replace(/\s+/g, " ").trim();

/**
 * Today's rundown for a speaker, from the stream's own cards: each card's title,
 * headline and detail. "Today: Soccer practice, 3:20 PM, in 25 min. Beach Week: 12 days, …"
 */
export function rundown(stream) {
  const lines = SPOKEN.map(id => (stream.cards ?? []).find(c => c.component === id && c.glance?.headline)).filter(Boolean).map(c => {
    const title = spoken(c.title);
    const headline = spoken(c.glance.headline);
    const detail = spoken(c.glance.detail);
    const body = detail ? `${headline}, ${detail}` : headline;
    return title && title.toLowerCase() !== headline.toLowerCase() ? `${title}: ${body}.` : `${body}.`;
  });
  return lines.length ? lines.join(" ") : `Nothing on ${stream.title} today.`;
}

async function render(envelope, ctx, { say = null } = {}) {
  const stream = await ctx.loadStream();
  // A speaker without a screen (an Echo Dot, or an Echo Spot, which doesn't draw APL)
  // hears today's rundown.
  if (!supportsApl(envelope)) return response({ say: rundown(stream), end: true });
  const cards = await aplCards(stream, ctx.origin, ctx.secret, ctx.now);
  if (!cards.length) return response({ say: `Nothing on ${stream.title} right now.`, end: true });
  const dwell = Math.min(...(stream.cards ?? []).map(c => c.dwell).filter(Number.isFinite), 60) || 15;
  return response({
    say,
    directives: [{
      type: "Alexa.Presentation.APL.RenderDocument",
      token: "hub",
      document: aplDocument({ idleTimeout: ctx.idleTimeout, modern: aplYear(envelope) >= 2023, dwellMs: dwell * 1000 }),
      datasources: { stream: { cards, dwellMs: dwell * 1000, title: stream.title } },
    }],
    attributes: { renderedAt: new Date(ctx.now).toISOString() },
  });
}

/**
 * The skill. `loadStream()` gives the stream for output echo-show, the same one
 * every other screen gets.
 */
export async function answer(envelope, ctx) {
  const req = envelope.request ?? {};
  // How long the screen stayed up is what the spike is after: say so in the log.
  const since = envelope.session?.attributes?.renderedAt;
  // Which device and session, so several Shows can be told apart in one log.
  const apl = envelope?.context?.System?.device?.supportedInterfaces?.["Alexa.Presentation.APL"];
  const device = apl ? `screen, APL ${apl.runtime?.maxVersion ?? "?"}` : "speaker";
  const session = String(envelope.session?.sessionId ?? "").slice(-6);
  console.log(`Alexa: ${req.type}${req.intent ? ` ${req.intent.name}` : ""} (${device}${session ? `, session …${session}` : ""})${since ? `, ${Math.round((ctx.now - Date.parse(since)) / 1000)}s after the last draw` : ""}${req.type === "SessionEndedRequest" ? `, reason ${req.reason ?? "none given"}` : ""}`);
  switch (req.type) {
    case "LaunchRequest":
      return render(envelope, ctx);
    case "Alexa.Presentation.APL.UserEvent":
      return render(envelope, ctx);
    case "IntentRequest": {
      const name = req.intent?.name;
      if (name === "AMAZON.StopIntent" || name === "AMAZON.CancelIntent" || name === "AMAZON.NavigateHomeIntent") return response({ end: true });
      if (name === "AMAZON.HelpIntent") return response({ say: "I show your family's hub. Say stop to close it.", end: false });
      return render(envelope, ctx);
    }
    case "SessionEndedRequest":
      if (req.error) console.log(`Alexa: session ended: ${req.error.type}: ${req.error.message}`);
      return json({ version: "1.0", response: {} });
    default:
      return json({ version: "1.0", response: {} });
  }
}

/**
 * Routes /api/alexa… . `streamFor(request)` answers like GET /api/stream does.
 */
export async function handleAlexa(request, env, path, streamFor, { fetchFn = fetch, now = Date.now(), x509 = null } = {}) {
  const url = new URL(request.url);

  if (path.startsWith("/image/")) {
    if (request.method !== "GET") return json({ error: "Method not allowed" }, 405);
    const image = await checkImage(url, env.PUBLISH_TOKEN, now);
    if (!image) return json({ error: "This photo link isn't valid, or has expired" }, 403);
    return streamFor(new Request(`${url.origin}/api/stream${image}`));
  }
  if (path !== "") return json({ error: "Not found" }, 404);
  if (request.method !== "POST") return json({ error: "Alexa sends POST requests here. See app/alexa/README.md" }, 405);

  const body = await request.text();
  let envelope;
  try {
    envelope = await verifyAlexaRequest(request, body, env.ALEXA_SKILL_ID, { fetchFn, now, x509 });
  } catch (err) {
    console.log(`Alexa: refused: ${err.message}`);
    return json({ error: err.message }, 400);
  }

  const idle = Number(url.searchParams.get("idle"));
  return answer(envelope, {
    now,
    origin: url.origin,
    secret: env.PUBLISH_TOKEN,
    idleTimeout: Number.isFinite(idle) && idle > 0 ? idle : DEFAULT_IDLE_MS,
    loadStream: async () => {
      const res = await streamFor(new Request(`${url.origin}/api/stream?output=${OUTPUT_ID}`));
      return res.json();
    },
  });
}
