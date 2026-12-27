# Architecture

How Dellivery NDR Rescue is put together, and why. For what it does and how to run it, see the [README](README.md).

## The idea in four rules

1. **The model only reads.** It turns a message into labels. It never decides, writes to the TMS or talks to the customer.
2. **Code decides, and approved templates speak.** The same input always leads to the same step, and no reply can contain an invented promise.
3. **There is one way to write to the TMS.** The agent and the people in the console both go through the write gate.
4. **Nothing is booked without a yes** to an exact date and time slot.

## The parts

One Node.js 22 process (TypeScript, Fastify) serves the API and the React pages and runs the background jobs. Postgres holds everything that must survive a restart.

```mermaid
flowchart TB
  subgraph Browser
    Console[Ops console]
    Chat[Customer chat]
    Call[Voice call page]
  end
  Tests[Test hooks]
  subgraph Server["Node process"]
    HTTP["HTTP layer: sign-in, limits, headers"]
    Engine[Conversation engine]
    Agent["Agent: understand, decide, reply"]
    Gate[Write gate]
    Jobs["Jobs: poll, follow up, finish writes"]
    Client["TMS client: rate limit, retries"]
  end
  DB[(Postgres)]
  Gemini[Gemini]
  TMS[(Dellivery TMS)]
  Console & Chat & Call & Tests --> HTTP --> Engine
  Jobs --> Engine
  Jobs --> Client
  Engine --> Agent
  Agent -. "masked text, only when rules are unsure" .-> Gemini
  Engine --> Gate --> Client --> TMS
  Engine --> DB
  Gate --> DB
```

| Folder | Responsibility | Start reading at |
| --- | --- | --- |
| `src/agent` | Understand a message, decide the next step, choose the reply | [`understand.ts`](src/agent/understand.ts), [`policy.ts`](src/agent/policy.ts) |
| `src/core` | Conversations, write gate, background jobs, metrics, brand rules | [`conversations.ts`](src/core/conversations.ts), [`writeGate.ts`](src/core/writeGate.ts) |
| `src/tms` | TMS client, rate limiter, and a local TMS that fails on purpose | [`client.ts`](src/tms/client.ts) |
| `src/http` | Routes, test hooks, sign-in, limits, security headers | [`app.ts`](src/http/app.ts) |
| `src/db` | Tables, and one interface over Postgres and PGlite | [`schema.ts`](src/db/schema.ts) |
| `web` | Console, customer chat, call page | [`Ops.tsx`](web/src/Ops.tsx) |

## What happens to one message

```mermaid
sequenceDiagram
  participant C as Customer
  participant E as Engine
  participant M as Gemini
  participant G as Write gate
  participant T as TMS
  C->>E: "kal shaam ko bhej do"
  Note over E: Lock this shipment
  E->>E: Rules read date and slot
  opt Rules are unsure
    E->>M: Masked text
    M-->>E: Labels only
  end
  E-->>C: Offer an exact date and slot
  C->>E: "haan"
  E->>G: Book it
  G->>G: Save the decision and its key
  G->>T: POST with the key
  T--xG: Reply lost
  G->>T: Same POST, same key
  T-->>G: Saved
  G->>G: Compare the answer with the decision
  E-->>C: "Delivery booked"
```

- **Rules run first** because they are free, instant and work without the model. STOP is always decided by rules.
- **The model is asked** when the rules find nothing to act on, or when a longer message mixes signals.
- **One lock per shipment** means two messages, or a customer and a desk agent, can never write at the same time.

## Writing to the TMS safely

The TMS can save a change and then lose the reply, so "no answer" does not mean "not booked". The write gate handles it in this order:

1. **Save first.** The decision goes into `write_intents` as `pending`, with its idempotency key, before anything is sent. A crash cannot forget it.
2. **Retry with the same key**, with growing waits, for up to 25 seconds within the chat.
3. **Check the answer.** The sandbox answers a reused key with "success" and old data, so the returned shipment must match what we asked for.
4. **Finish later if needed.** After 25 seconds the customer is told it is still being saved. A job retries with the same key and messages them when it is done. If the TMS refuses, the chat goes to the desk.

The key holds the AWB, the action, a decision number, and hashes of the content and the conversation. The decision number matters: a customer who picks Monday, then Tuesday, then Monday again needs three keys, or the last one would replay the first answer.

## States of a conversation

```mermaid
stateDiagram-v2
  [*] --> waiting_customer
  waiting_customer --> resolved: TMS confirmed the fix
  waiting_customer --> saving: customer agreed, TMS not confirmed
  saving --> resolved: background retry worked
  saving --> needs_ops: TMS refused
  waiting_customer --> needs_ops: unclear, or silent after one reminder
  needs_ops --> waiting_customer: desk hands it back
  needs_ops --> resolved: desk fixes it
  waiting_customer --> opted_out: STOP
  needs_ops --> opted_out: STOP
```

A chat can also be `closed` politely when there is nothing to book.

## Data

| Table | What it holds |
| --- | --- |
| `shipments` | The failed delivery and the last known TMS state |
| `conversations`, `messages` | Chat state, who is handling it, and every message |
| `events` | The timeline of each shipment: every decision, attempt and answer |
| `write_intents` | Every TMS write, with its key, status and number of attempts |
| `llm_calls` | Masked input, output, tokens and cost of each model call |
| `opt_outs` | Hashed phone numbers that must never be messaged again |
| `tenants` | TMS keys, encrypted |
| `brand_overrides`, `revoked_sessions` | Brand rules set in the console, and signed-out sessions |

Without `DATABASE_URL` the app uses PGlite, which is Postgres inside the process. Local runs and tests therefore need no database.

## Background jobs

| Job | How often | What it does |
| --- | --- | --- |
| Poll | Every 10 minutes on the live site | Reads every page of open failures, then starts chats, newest first |
| Finish writes | 15 seconds | Retries pending writes with their original keys |
| Follow up | 20 seconds | Sends one reminder, then hands the chat to the desk |

Polling uses at most two thirds of the TMS limit of 30 requests a minute, so there is always room for a customer's booking.

## Main choices and what they cost

| Choice | Why | Cost |
| --- | --- | --- |
| Model labels, code decides | No invented promises, testable, survives a model outage | New kinds of request need code |
| Templates instead of generated replies | A brand can approve every sentence | Less varied wording |
| One process | Simple to run, and fits free hosting | Locks and rate limits live in memory, so only one instance can run |
| Polling, with a webhook route ready | Works without setup on the TMS side | A new failure can wait until the next poll |
| Web chat instead of WhatsApp | Needs no business approval | A real channel must be connected before a rollout |

## If this had to grow

1. Move locks and rate limits to Redis or Postgres, so several instances can run.
2. Put background work on a queue, and use the TMS webhook to start chats at once.
3. Connect WhatsApp Business in place of the web chat.
4. Replace the shared console password with single sign-on and roles.

## How it is tested

- **Unit and failure tests** (`npm test`) run against a local TMS that loses replies and returns errors, including 60 chats at once.
- **Conversation scoring** (`npm run eval`) checks what was written to the TMS, not only what was said. Results are in [docs/evaluation.md](docs/evaluation.md).
- **Smoke test** (`npm run smoke`) plays 8 customers through the test hooks against the real sandbox.
- **Security tests** cover sign-in, forged tokens, limits and requests from other websites.
