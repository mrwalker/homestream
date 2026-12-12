import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createSign } from "node:crypto";
import { certUrlOk, verifyAlexaRequest, signImage, checkImage, handleAlexa, aplCards, rundown } from "../app/worker/alexa.js";
import { resolveConfig } from "../app/worker/stream.js";
import { HUB } from "./helpers.js";

const SKILL = "amzn1.ask.skill.00000000-0000-0000-0000-000000000000";
const ORIGIN = "https://hub.example.com";
const SECRET = "publish-token";

/** A CA and a leaf for echo-api.amazon.com, made with openssl; null without it. */
function makeChain(san = "echo-api.amazon.com") {
  try {
    const dir = mkdtempSync(join(tmpdir(), "alexa-test-"));
    const run = (...args) => execFileSync("openssl", args, { cwd: dir, stdio: "pipe" });
    run("req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", "ca.key", "-out", "ca.pem", "-days", "2", "-subj", "/CN=Test CA");
    run("req", "-newkey", "rsa:2048", "-nodes", "-keyout", "leaf.key", "-out", "leaf.csr", "-subj", `/CN=${san}`);
    writeFileSync(join(dir, "ext.cnf"), `subjectAltName=DNS:${san}\n`);
    run("x509", "-req", "-in", "leaf.csr", "-CA", "ca.pem", "-CAkey", "ca.key", "-CAcreateserial", "-out", "leaf.pem", "-days", "1", "-extfile", "ext.cnf");
    return { pem: readFileSync(join(dir, "leaf.pem"), "utf8") + readFileSync(join(dir, "ca.pem"), "utf8"), key: readFileSync(join(dir, "leaf.key"), "utf8") };
  } catch {
    return null;
  }
}
const CHAIN = makeChain();
const NO_OPENSSL = CHAIN ? false : "needs openssl";

let certs = 0;
function alexaRequest(envelope, { chain = CHAIN, url = `https://s3.amazonaws.com/echo.api/test-${++certs}.pem`, tamper = false } = {}) {
  const body = JSON.stringify(envelope);
  const signature = createSign("RSA-SHA256").update(body).sign(chain.key, "base64");
  const req = new Request(`${ORIGIN}/api/alexa`, {
    method: "POST",
    headers: { SignatureCertChainUrl: url, "Signature-256": signature, "Content-Type": "application/json" },
    body: tamper ? body.replace("LaunchRequest", "IntentRequest") : body,
  });
  const fetchFn = async u => { assert.equal(u, url); return new Response(chain.pem); };
  return { req, body, fetchFn };
}

const envelope = (request, { apl = true, skill = SKILL, now = Date.now(), attributes } = {}) => ({
  version: "1.0",
  session: { new: true, sessionId: "s", application: { applicationId: skill }, ...(attributes ? { attributes } : {}) },
  context: { System: { application: { applicationId: skill }, device: { supportedInterfaces: apl ? { "Alexa.Presentation.APL": { runtime: { maxVersion: "2023.3" } } } : {} } } },
  request: { requestId: "r", timestamp: new Date(now).toISOString(), ...request },
});

const STREAM = {
  title: "Rivera Hub",
  members: [{ id: "alex", name: "Alex", color: "#2563eb" }],
  cards: [
    { id: "today:family", component: "today", title: "Today", dwell: 12, glance: { headline: "Soccer practice", detail: "3:20 PM", colors: ["#db2777"] } },
    { id: "photos:abc", component: "photos", title: "Photo", dwell: 8, glance: { headline: "", detail: "", image: `${ORIGIN}/api/stream/image/photos%3Aabc` } },
  ],
};
const streamFor = async req => {
  const u = new URL(req.url);
  if (u.pathname === "/api/stream") { assert.equal(u.searchParams.get("output"), "echo-show"); return Response.json(STREAM); }
  return new Response(`image ${u.pathname}${u.search}`);
};

test("only Amazon's certificate URLs are accepted", () => {
  assert.ok(certUrlOk("https://s3.amazonaws.com/echo.api/echo-api-cert.pem"));
  assert.ok(certUrlOk("https://s3.amazonaws.com:443/echo.api/../echo.api/echo-api-cert.pem"));
  assert.ok(certUrlOk("https://S3.AMAZONAWS.COM/echo.api/cert.pem"));
  assert.ok(!certUrlOk("http://s3.amazonaws.com/echo.api/cert.pem"));
  assert.ok(!certUrlOk("https://s3.amazonaws.com/EcHo.aPi/cert.pem"));
  assert.ok(!certUrlOk("https://s3.amazonaws.com/invalid.path/cert.pem"));
  assert.ok(!certUrlOk("https://s3.amazonaws.com/echo.api/../invalid.path/cert.pem"));
  assert.ok(!certUrlOk("https://s3.amazonaws.com:563/echo.api/cert.pem"));
  assert.ok(!certUrlOk("https://evil.example.com/echo.api/cert.pem"));
});

test("a request Alexa signed for this skill is trusted", { skip: NO_OPENSSL }, async () => {
  const { req, body, fetchFn } = alexaRequest(envelope({ type: "LaunchRequest" }));
  const env = await verifyAlexaRequest(req, body, SKILL, { fetchFn });
  assert.equal(env.request.type, "LaunchRequest");
});

test("a request that can't be trusted is refused, with the reason", { skip: NO_OPENSSL }, async () => {
  const refuse = async (opts, why, { skill = SKILL, env = envelope({ type: "LaunchRequest" }) } = {}) => {
    const { req, fetchFn } = alexaRequest(env, opts);
    await assert.rejects(verifyAlexaRequest(req, await req.text(), skill, { fetchFn }), why);
  };
  await refuse({ tamper: true }, /Signature doesn't match/);
  await refuse({ url: "https://evil.example.com/echo.api/c.pem" }, /isn't Amazon's/);
  await refuse({ chain: makeChain("evil.example.com") }, /isn't for echo-api.amazon.com/);
  await refuse({}, /different skill/, { env: envelope({ type: "LaunchRequest" }, { skill: "amzn1.ask.skill.other" }) });
  await refuse({}, /more than 150 seconds from now/, { env: envelope({ type: "LaunchRequest" }, { now: Date.now() - 10 * 60_000 }) });
  await refuse({}, /ALEXA_SKILL_ID isn't set/, { skill: null });
  await assert.rejects(verifyAlexaRequest(new Request(`${ORIGIN}/api/alexa`, { method: "POST" }), "{}", SKILL), /Not signed by Alexa/);
});

test("opening the skill draws the echo-show stream as glance cards, photos by signed links", { skip: NO_OPENSSL }, async () => {
  const { req, fetchFn } = alexaRequest(envelope({ type: "LaunchRequest" }));
  const res = await handleAlexa(req, { ALEXA_SKILL_ID: SKILL, PUBLISH_TOKEN: SECRET }, "", streamFor, { fetchFn });
  assert.equal(res.status, 200);
  const out = await res.json();
  assert.equal(out.response.shouldEndSession, undefined, "the session stays open, without the microphone, while the screen is up");
  const [render] = out.response.directives;
  assert.equal(render.type, "Alexa.Presentation.APL.RenderDocument");
  const ds = render.datasources.stream;
  assert.equal(ds.dwellMs, 8000);
  assert.deepEqual(ds.cards.map(c => c.headline), ["Soccer practice", ""]);
  assert.equal(ds.cards[0].color, "#db2777");
  assert.equal(ds.cards[1].color, "#111111", "a photo's card is dark under its photo, never a bright member color");
  assert.match(ds.cards[1].image, /^https:\/\/hub\.example\.com\/api\/alexa\/image\/photos%3Aabc\?exp=\d+&sig=/);
  // A tick moves to the next card by setting a value, which works in fast mode; no
  // long-running command that a touch or a sleeping screen could cancel.
  const cards = render.document.mainTemplate.items[0];
  const next = { type: "SetValue", componentId: "cards", property: "i", value: "${(i + 1) % stream.cards.length}" };
  assert.deepEqual(cards.bind, [{ name: "i", type: "number", value: 0 }]);
  assert.deepEqual(cards.handleTick, [{ minimumDelay: 8000, commands: [next] }]);
  assert.deepEqual(cards.onPress, [next]);
  const drawn = JSON.stringify(cards.item);
  assert.match(drawn, /stream\.cards\[i\]\.headline/);
  assert.doesNotMatch(drawn, /\bdata\./, "every binding reads card i");
  assert.doesNotMatch(drawn, /"when"/, "when is checked once; display follows i");
  assert.match(drawn, /"display":"\$\{\(stream\.cards\[i\]\.headline\) \? 'normal' : 'none'\}"/);
  assert.doesNotMatch(JSON.stringify(render.document), /AutoPage|SetPage|Pager|SendEvent/);
  assert.doesNotMatch(JSON.stringify(render.document), /SendEvent/);

  // The photo link works without signing in; a changed one doesn't.
  const img = new URL(ds.cards[1].image);
  const ok = await handleAlexa(new Request(img), { PUBLISH_TOKEN: SECRET }, img.pathname.replace("/api/alexa", ""), streamFor);
  assert.equal(await ok.text(), "image /api/stream/image/photos%3Aabc");
  img.pathname = "/api/alexa/image/photos%3Aother";
  const bad = await handleAlexa(new Request(img), { PUBLISH_TOKEN: SECRET }, img.pathname.replace("/api/alexa", ""), streamFor);
  assert.equal(bad.status, 403);
});

test("a Show draws the newest document it can: the gradient from APL 2023, else 1.4", { skip: NO_OPENSSL }, async () => {
  const doc = async maxVersion => {
    const env = envelope({ type: "LaunchRequest" });
    env.context.System.device.supportedInterfaces["Alexa.Presentation.APL"].runtime.maxVersion = maxVersion;
    const { req, fetchFn } = alexaRequest(env);
    const out = await (await handleAlexa(req, { ALEXA_SKILL_ID: SKILL, PUBLISH_TOKEN: SECRET }, "", streamFor, { fetchFn })).json();
    return out.response.directives[0].document;
  };
  assert.equal((await doc("2026.2")).version, "2023.3");
  assert.equal((await doc("1.4")).version, "1.4");
  assert.ok(!JSON.stringify(await doc("1.4")).includes('"background"'), "no gradient for an older Show");
  assert.ok((await doc("1.4")).mainTemplate.items[0].handleTick, "an older Show moves on by tick too");
});

test("a refused request never reaches the stream", { skip: NO_OPENSSL }, async () => {
  const { req, fetchFn } = alexaRequest(envelope({ type: "LaunchRequest" }), { tamper: true });
  const res = await handleAlexa(req, { ALEXA_SKILL_ID: SKILL, PUBLISH_TOKEN: SECRET }, "", () => assert.fail("stream read"), { fetchFn });
  assert.equal(res.status, 400);
  assert.match((await res.json()).error, /Signature/);
});

test("the pager's refresh redraws; stop ends; a speaker hears the first card", { skip: NO_OPENSSL }, async () => {
  const call = async (request, opts) => {
    const { req, fetchFn } = alexaRequest(envelope(request, opts));
    return (await handleAlexa(req, { ALEXA_SKILL_ID: SKILL, PUBLISH_TOKEN: SECRET }, "", streamFor, { fetchFn })).json();
  };
  const refresh = await call({ type: "Alexa.Presentation.APL.UserEvent", arguments: ["refresh"] }, { attributes: { renderedAt: new Date().toISOString() } });
  assert.equal(refresh.response.directives[0].type, "Alexa.Presentation.APL.RenderDocument");
  assert.equal((await call({ type: "IntentRequest", intent: { name: "AMAZON.StopIntent" } })).response.shouldEndSession, true);
  const spoken = await call({ type: "LaunchRequest" }, { apl: false });
  assert.equal(spoken.response.outputSpeech.text, "Today: Soccer practice, 3:20 PM.");
  assert.equal(spoken.response.directives, undefined);
});

test("photo links: other sites pass through; expired links are refused", async () => {
  assert.equal(await signImage("https://example.org/poster.jpg", ORIGIN, SECRET), "https://example.org/poster.jpg");
  const now = Date.parse("2027-06-21T12:00:00Z");
  const link = new URL(await signImage(`${ORIGIN}/api/stream/image/trips%3Abeach?v=p1`, ORIGIN, SECRET, now));
  assert.equal(await checkImage(link, SECRET, now), "/image/trips%3Abeach?v=p1");
  assert.equal(await checkImage(link, SECRET, now + 3 * 24 * 3600_000), null);
  assert.equal(await checkImage(link, "another-secret", now), null);
  const cards = await aplCards({ cards: [{ id: "x", component: "today", glance: { headline: "H" } }], members: [] }, ORIGIN, SECRET);
  assert.equal(cards[0].image, null);
});

test("echo-show is a screen with its own defaults", () => {
  const cfg = resolveConfig(HUB, "echo-show");
  assert.equal(cfg.photosBetween, 2);
  assert.equal(cfg.dwell.default, 12);
});

test("a speaker's rundown: today, chores, trips, grocery, each card's first, read aloud", () => {
  const card = (component, title, headline, detail) => ({ id: `${component}:x`, component, title, glance: { headline, detail } });
  const said = rundown({ title: "Rivera Hub", cards: [
    card("photos", "Photo", "", ""),
    card("grocery", "Grocery", "8 items", "Milk · eggs · bread"),
    card("trips", "Beach Week", "12 days", "Jul 3–9"),
    card("today", "Today", "Soccer practice", "3:20 PM · in 25 min"),
    card("today", "Today", "Piano", "5 PM"),
    card("movies", "Movies", "Dune", "Everyone wants to see it"),
  ] });
  assert.equal(said, "Today: Soccer practice, 3:20 PM, in 25 min. Beach Week: 12 days, Jul 3 to 9. Grocery: 8 items, Milk, eggs, bread.");
  assert.equal(rundown({ title: "Rivera Hub", cards: [card("photos", "Photo", "", "")] }), "Nothing on Rivera Hub today.");
});
