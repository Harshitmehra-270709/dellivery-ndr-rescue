# Evaluation

Each test conversation runs through the real agent and write gate against a local copy of the TMS. A conversation passes only if the **TMS ends up right**: the exact date, slot, address and pincode, one booking and no other writes. For chats that should change nothing, the reply must also be right.

Run it with `npm run eval`. Add `-- --model` to include the language model and `-- --verbose` to read every failure.

## Results

| Set | Conversations | Rules only | Rules and model | What the number means |
| --- | --- | --- | --- | --- |
| Pilot samples | 300 | 300 (100%) | 300 (100%) | We built against these. They contain only 140 different customer messages. |
| Rehearsal | 140 | 140 (100%) | 140 (100%) | Harder cases we wrote and tuned on: Sundays, changed minds, bad pincodes, split addresses |
| Unseen set 1, first run | 50 | 31 (62%) | 44 (88%) | Written separately and scored before any tuning |
| **Unseen set 2, first run** | 30 | 21 (70%) | **26 (87%)** | **The fairest estimate for real customers** |

The unseen sets are small, and we wrote them ourselves. Treat 87% as a rough guide. We have since fixed several of the misses, so new runs on these sets score higher and no longer count as unseen.

### Unseen set 2 by language, with the model

| Language | Correct |
| --- | --- |
| English | 7 of 11 |
| Hinglish | 8 of 8 |
| Hindi | 6 of 6 |
| Tamil | 5 of 5 |

### What went wrong in those four

None confirmed something the customer had not agreed to.

- Two chats stalled: one took "at the gym" as part of an address, the other missed "No use for it" as a refusal.
- One added "today" to the confirmation because the customer wrote "right now". The customer then said yes to it.
- One kept the words "Correct one is" in the street line.

All four have since been fixed. In production a stalled chat goes to a person.

## Cost

| Item | Cost |
| --- | --- |
| Language model, average over unseen set 2 | ₹0.007 per conversation. The rules handle most messages, so 30 chats needed 11 calls. |
| Messages, if sent on WhatsApp | ₹0.145 each ([rate from October 2026, as reported by AiSensy](https://m.aisensy.com/blog/whatsapp-pricing-update-october-2026/)) |
| **Per re-attempt booked, over the 300 samples** | **₹1.20, against a target of ₹10** |

The last figure includes the model and every message sent, including to people who never replied or refused. It leaves out staff time, hosting and voice calls. The sample mix is not the real mix: only 7% of the samples never reply. If just 1 in 10 real chats ended in a booking, at the same number of messages the cost would be about ₹4.

## Failure tests

`npm test` runs the agent against a TMS that misbehaves on purpose.

- 60 conversations with 30% of write replies lost or failing after the save, and another 10% of requests failing: every booking right, none duplicated.
- Monday, then Tuesday, then Monday again: the last choice wins, although the TMS has seen Monday before.
- A write that outlasts the chat turn is finished in the background with the same key.
- Nothing is sent after STOP, by the agent or by a person.
- The customer's name, phone number and address never appear in a model prompt.

`npm run smoke` plays eight customers in four languages through the test hooks and checks the **real** sandbox. All eight passed on 26 December 2026.
