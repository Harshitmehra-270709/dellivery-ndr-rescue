# Dellivery NDR Rescue

When a delivery fails, this app chats with the customer in their language, agrees a fix, and saves it in Dellivery's TMS. The NDR desk sees every chat and can take over any of them.

![The ops console: chats, a conversation, and the timeline of one shipment](docs/console.png)

**Live site:** https://dellivery-ndr-rescue-ijdp.onrender.com (the console needs the team password)

**Read next:** [architecture](ARCHITECTURE.md) · [discovery note](docs/discovery.md) · [evaluation](docs/evaluation.md)

| | |
| --- | --- |
| Languages | English, Hinglish, Hindi, Tamil (including Tamil and Hindi script) |
| Fixes saved to the TMS | New slot, corrected address, online payment, confirmed return, opt-out |
| Sample conversations right | 300 of 300, plus 26 of 30 on conversations it had never seen |
| Cost per re-attempt booked | ₹1.20 on the samples, with messages priced as WhatsApp. The target is ₹10. |

## Run it

You need Node 22. No database, TMS key or model key is required.

```bash
npm ci && npm run build
EVAL_HOOKS=true TMS_SANDBOX=true npm start
```

Open http://localhost:8080 and sign in with any name (locally there is no password). `TMS_SANDBOX=true` creates your own sandbox copy of the 2,000 failed deliveries on first start. Choose **New test shipment**, then **Open customer chat**, and reply as the customer.

| Command | What it does |
| --- | --- |
| `npm test` | Unit and failure tests, including lost TMS replies |
| `npm run eval` | Scores the 300 samples and the extra sets |
| `npm run smoke` | Plays 8 customers through the test hooks and checks the real sandbox. Needs `APP_URL` and `TMS_API_KEY`. |
| `npm run simulate -- 12` | Adds 12 test shipments with simulated customers. Needs `APP_URL` and `OPS_PASSWORD`. |

## How it works

```mermaid
flowchart LR
  TMS[(Dellivery TMS)] -- "failed deliveries" --> Poll[Poller]
  Poll --> Conv[Conversation]
  Chat[Customer chat] <--> Conv
  Call[Voice call] <--> Conv
  Conv --> Read["Read the message: rules, then model on masked text"]
  Read --> Policy["Decide the next step: plain code"]
  Policy --> Reply["Reply from approved templates"]
  Reply --> Chat
  Policy -- "customer said yes" --> Gate[Write gate]
  Desk[Ops console] --> Gate
  Gate -- "one key per decision" --> TMS
```

- **The model only reads.** It labels a message ("wants it, tomorrow, evening") when the rules are unsure. Code decides and templates reply, so it cannot invent a discount, a slot or a refund. If the model is down, the rules carry on alone.
- **There is one way to write to the TMS.** Each decision is saved with its idempotency key *before* it is sent. Retries reuse the key, and the answer is compared with the decision before anyone is told it worked. People in the console go through the same gate.
- **Nothing is booked without a yes** to an exact date and slot.
- **Every step is on the shipment's timeline**: what the customer said, what was offered, what was sent, each retry, and what the TMS answered.

### What we learned by testing the sandbox

These are not in its docs, and each one shaped the design.

| What the sandbox does | What we do |
| --- | --- |
| A reused key returns "success" with the *old* booking, even for another shipment | Put the AWB and a decision number in the key, and compare the answer with the request |
| An address or payment change leaves the delivery failure open | Ask for a day and time next |
| Closing a failure shifts the later pages of the feed | Read every page before starting any chat |
| Sunday is refused, so "tomorrow" on a Saturday fails | Offer Monday, by date, and ask again |
| After an opt-out, every write is refused | Stop at once and block both the agent and the desk |

## Test hooks

These exist only when `EVAL_HOOKS=true`.

```
POST /api/eval/conversations                {"awb", "tms_api_key"}  →  {"conversation_id", "messages": [{"text"}]}
POST /api/eval/conversations/{id}/messages  {"text"}                →  {"messages": [{"text"}]}
```

The second call returns after the TMS write is confirmed. If the TMS stays down for about 25 seconds, the reply says the change is not confirmed yet, and the app finishes it in the background with the same key. After STOP, `messages` is empty.

## Privacy and safety

- Phone numbers, names and addresses are masked before the model sees a message. Messages that look like an address are never sent to it.
- Message text is never written to the logs. TMS keys are encrypted in the database.
- STOP is checked first on every message, by rules and without the model. The phone number is then blocked for all later live chats. Sandbox test shipments all share one number, so there the block applies to the single shipment.
- Requests for refunds, discounts or free delivery are declined.
- **Use a paid Gemini key for real customers.** [Google's terms](https://ai.google.dev/gemini-api/terms) let it use content sent on the free tier to improve its products.

## Production protections

| Protection | How it works |
| --- | --- |
| Sign-in | A signed JWT (HS256) in an `HttpOnly`, `Secure`, `SameSite=Strict` cookie. It lasts 1 hour, renews while in use, and ends after 12 hours. Signing out blocks that session, even for a copied token. |
| Password guessing | 10 tries a minute per address. Every fifth wrong password locks that address, for a minute longer each time. |
| Rate limits | Per address each minute: 600 requests by default, 60 chat messages, 20 new test shipments. Each chat link takes 20 messages a minute from everyone together. |
| Test hooks | 600 requests a minute per address and route, far above the TMS's own limit of 30 a minute per key. |
| Gemini spending | At most 3,000 calls in 24 hours and 25 in one chat. After that, the rules answer alone. |
| Browser | A strict content security policy, HSTS, no framing, and no referrer, because chat links are private. |
| Cross-site requests | Changes in the console are refused if they come from another website. |
| Requests | Every input is checked with a schema. Bodies stop at 64 KB, slow requests at 30 seconds, live-update connections at 30 per address. |
| Dependencies | GitHub checks for known serious vulnerabilities on every push, and Dependabot proposes updates weekly. |

These are tested in [`test/security.test.ts`](test/security.test.ts). Limits are kept in memory, which is right for one instance. Running several needs a shared store such as Redis.

## Deploy

[`render.yaml`](render.yaml) sets up a free Render web service and a free Postgres database.

1. In Render, choose **New → Blueprint** and pick this repository.
2. Enter `OPS_PASSWORD` (your choice) and `GEMINI_API_KEY` (optional) when asked. Everything else is filled in.
3. For your own copy, set the GitHub repository variable `APP_URL` to its address, so the keep-awake job pings the right site.

Limits of the free plan: the service sleeps after 15 minutes without visitors and takes about a minute to wake, which the keep-awake pings are there to prevent. The free database [expires after 30 days](https://render.com/docs/free). Run one instance only, because the rate limit and the locks live in memory. All settings are in [`.env.example`](.env.example).

## Known limits

- The chat is a web page that looks like WhatsApp. It is not connected to WhatsApp.
- The voice call runs in the browser and works best in Chrome. Real phone calls need a Twilio account, and that path has not been tested with one.
- "Rescued" means a delivery is booked again. The sandbox does not report whether it was then delivered.
- The console has one shared team password. A full rollout needs single sign-on.
- The Hindi and Tamil templates should be read by a native speaker before launch.

## Code map

| Folder | What is in it |
| --- | --- |
| `src/agent` | Reading messages, deciding, templates, masking |
| `src/tms` | TMS client, rate limiter, and a local TMS that fails on purpose |
| `src/core` | Conversations, write gate, jobs, metrics, brand rules |
| `src/http` | API, test hooks, sign-in, rate limits, security headers |
| `web` | Console, customer chat, call page |
| `eval` | Test conversations and the scoring harness |

## The problems we solve, and why customers get a better deal

**The problems**

- **Late contact:** the desk reaches only about 35% of customers, usually after the parcel is already marked for return.
- **Costly returns:** 31% of pilot shipments go back, and each return costs the brand ₹150 to ₹200 in freight.
- **Wrong or double bookings:** a lost TMS reply can book a delivery twice, and "tomorrow" can fall on a Sunday, when nothing is delivered.
- **Too much manual work:** 40 agents call from a spreadsheet, even when all the customer needs is a new time.

**What makes us different** from a manual calling desk or a typical chatbot

- **Your language:** customers reply in English, Hinglish, Hindi or Tamil, with no app to install and no menu to work through.
- **No surprises:** nothing is booked until the customer says yes to an exact date and time slot.
- **"Done" means done:** we confirm a change only after the TMS has saved it, and never book the same decision twice.
- **No false promises:** replies come from approved templates, so the AI cannot invent a refund, discount or slot.
- **A person when it matters:** the desk can take over any chat with the full history, so customers never repeat themselves.
- **Respect for privacy:** STOP works at once, and phone numbers, names and addresses are masked before the AI sees a message.
