# Echo Show

The hub on an Alexa smart display. Say "Alexa, open family hub skill" and the Show turns through
[the stream](../../docs/stream.md): every card drawn from its glance, its photo filling the
screen, two album photos between cards (`outputs.echo-show.stream` in `family.yaml` changes
that). When it has shown every card it fetches a fresh stream.

An Echo without a screen reads today's rundown: the first card of today, chores, trips and
the grocery list, each its name, headline and detail line. So does the Echo Spot, which has a
screen but doesn't draw a skill's cards.

It's your own private Alexa skill. It stays in development, so it never goes through Amazon's
certification. Amazon makes it available only on the devices registered to the account that
made it. The skill has no code of its own: its endpoint is your hub, and the Worker answers
it (`app/worker/alexa.js`).

**This is a spike.** How long a Show keeps a skill's screen up decides how much of v3.1 is
cards and how much is voice ([roadmap](../../docs/roadmap.md#v3-the-calendar-is-the-plan)).
[Measuring it](#the-spike-how-long-does-the-screen-stay-up) is below.

## 1. An Amazon developer account

The developer account must use **the same Amazon login as your Echo devices**. A skill in
development only appears on that account's devices.

1. Go to [developer.amazon.com](https://developer.amazon.com) and choose **Sign in**. Sign
   in with the Amazon account your Echo Shows are registered to (the Alexa app → More →
   Settings → Your Profile shows which one).
2. Amazon asks for a developer profile the first time: a name, an address and agreeing to
   the terms. It's free, and nothing is published.
3. Open the [Alexa developer console](https://developer.amazon.com/alexa/console/ask).

## 2. Create the skill

1. **Create Skill.** Name it after your hub ("Family Hub"), pick your language and choose
   **Next**.
2. Experience: **Other**. Model: **Custom**. Hosting: **Provision your own**. Choose
   **Next**, then **Start from Scratch**, then **Create Skill**.
3. **Interaction Model → JSON Editor.** Paste [`interaction-model.json`](interaction-model.json).
   Change `invocationName` if you'd rather say something else (two words or more, lower
   case). Choose **Save**, then **Build skill**.
4. **Interfaces.** Turn on **Alexa Presentation Language**, tick every device shape, and
   **Save**.
5. **Endpoint.** Choose **HTTPS**. Default Region: `https://<your hub>/api/alexa`. For the
   certificate, choose **My development endpoint is a sub-domain of a domain that has a
   wildcard certificate from a certificate authority**. Cloudflare's certificates usually
   list a wildcard name (`*.hub.example.com`), and with the other choices Alexa refuses them
   ("Certificate for host … contains wildcard"). **Save**, then **Build skill** again: a
   changed endpoint isn't used until the skill is built.
6. Copy the **Skill ID** at the top of the Endpoint page (`amzn1.ask.skill.…`).

## 3. Let Alexa reach the hub

Alexa can't sign in to Cloudflare Access, so `/api/alexa` is left out of it. The Worker
checks every request itself: Amazon's signature, a timestamp from the last two and a half
minutes, and your skill's id. Photos go to the Show by links the Worker signs, which last a
day.

1. **Tell the Worker your skill's id.** In your hub repo:
   ```bash
   npx wrangler secret put ALEXA_SKILL_ID     # paste amzn1.ask.skill.…
   ```
2. **Leave the path out of Access.** In Cloudflare Zero Trust → Access → Applications, add
   a **Self-hosted** application.
   - **Destinations:** choose **+ Add public hostname**, and fill in Subdomain (`hub`),
     Domain (pick yours) and Path (`api/alexa`). Delete any empty **Private hostnames** or
     **Private IPs** row: those are for private networks, and the save fails with
     "destination does not contain a valid cidr or hostname" while one is there.
   - **Policies:** create one (say `Alexa Skill Policy`) whose action is **Bypass** and
     whose rule includes **Everyone**. Not Allow: Allow still asks for a sign-in.

   Cloudflare applies the most specific application, so this one governs only
   `/api/alexa…`, and the rest of the hub stays behind your main application.
3. **Check it.** `curl -X POST https://<your hub>/api/alexa` should answer
   `{"error":"Not signed by Alexa"}`. A Cloudflare sign-in page means the bypass isn't
   attached yet.

## 4. Try it

In the developer console, open **Test** and set **Skill testing is enabled in** to
**Development**. Then, on any Echo Show on your account: "Alexa, open family hub skill."

Say **skill** at the end. Alexa+ (and the console's simulator, which runs Alexa+) answers
"open family hub" itself ("Family Hub isn't something I can open on this device") and
never asks your skill; with
"skill" on the end it opens it.

If Alexa answers on its own (it can't open that, or offers your calendar) and nothing
reaches the hub's log, check you said "skill" at the end. If it still doesn't open, choose
a more unusual invocation name and build the skill again.

If one Show says "I can't find that skill" while others on the same account open it, unplug
it for 30 seconds and try again: a Show can hold on to an old list of its skills. A Show
registered to a different account needs that account made a beta tester (below).

"Alexa, stop" closes it. "Alexa, show the hub" while it's open redraws it.

If nothing shows, the Worker's log says why (`npx wrangler tail`): each request is a line
beginning `Alexa:`, and a refused one says what was wrong with it.

## Devices on another Amazon account

A skill in development only opens on the devices of the account that made it. A device
registered to anyone else says "I can't find that skill", even in the same household. Make
each other account a beta tester:

1. **On the skill's account:** Distribution → Availability → **Beta Test**. Amazon wants the
   skill's store details and Privacy & Compliance answers filled in first. Use
   [`icon-108.png`](icon-108.png) and [`icon-512.png`](icon-512.png) for the small and large
   icons. The skill still never goes public.
2. **On the other account:** sign up at [developer.amazon.com](https://developer.amazon.com)
   with that account's Amazon login. Beta testers must be developers too.
3. Add that email as a tester. Amazon sends an invitation with a link; you can also copy the
   link from the Beta Test page.
4. **Open the link on a phone, in the Alexa app** signed in to the other account. Opening it
   in a web browser doesn't work.
5. In the Alexa app: **More → Skills & Games → Your Skills**, find Family Hub (under Beta,
   with the outdated skills) and enable it.

## The spike: how long does the screen stay up?

The document asks the Show to keep it up for 30 minutes (`settings.idleTimeout`), keeps the
session open without the microphone, and turns a card on a timer, round and round. It doesn't ask
for fresh cards: the Shows tried never sent that request, and some left the skill at the end
of a pass when the document sent it. Reopen the skill to get today's cards.

With `npx wrangler tail` running, open the skill on each Show and leave it. For each model,
note:

- **How long it stays up.** Time it. When the Show gives up, the tail may log a
  `SessionEndedRequest` with a reason, though a Show can also leave without one. Opening
  the skill again on a Show that still has it ends the old session with `USER_INITIATED`,
  `Ns after the last draw`.
- **Whether it survives the screen sleeping.** Let the screen sleep, wake it, and see
  whether the cards are still turning.
- **A shorter timeout.** Add `?idle=<ms>` to the endpoint URL to ask for less (say
  `?idle=120000`), save, and open the skill again. It shows whether the Show caps the
  timeout or ignores it.
- **How the cards look**, on a round or a small screen especially.

Then record what you found in [docs/roadmap.md](../../docs/roadmap.md) under v3.1's open
questions.
