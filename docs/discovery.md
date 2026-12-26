# Discovery note: Dellivery NDR rescue pilot

Sources: the client brief, the kick-off call with Ritu (operations head), Karan (TMS) and Fatima (NDR desk lead), the 2,000 pilot events, and our own tests of the TMS sandbox.

## Who uses it

| Person | What they need |
| --- | --- |
| Customer | A short chat in their own language that ends with a clear plan. Fatima: Hinglish in the north, Tamil in Tamil Nadu, Hindi script for older customers in UP and Bihar. |
| NDR desk agent (40 people, Gurugram) | To see only the chats that need a person, with the reason, and take over without asking the customer to repeat anything. |
| Ritu, operations head | One screen showing every chat, how many were rescued, and the cost of each rescue. |
| Courier | One correct booking on the next run. A duplicate booking gets them penalised. |
| Brand | Fewer returns, and no promises made in its name. |

## The process today

1. The courier fails a delivery and marks a reason in the TMS.
2. The event reaches the desk in a spreadsheet, and an agent phones the customer.
3. The desk reaches about 35% of them, usually after the parcel is already marked for return.
4. Each return costs the brand ₹150 to ₹200 in freight. Brands are leaving over it.

The main loss is **time**, not persuasion: 38% of the pilot events are "customer not reachable" and 23% are address problems. All 2,000 are cash on delivery, with an average value of ₹926. Half are already on their second attempt.

## How we will measure success

| Metric | Today | Target in 4 weeks | How we measure it |
| --- | --- | --- | --- |
| RTO rate on pilot brands | 31% | Below 24% | TMS returns ÷ shipments, by brand, against the same brands' previous 4 weeks |
| Re-attempt success | Not given; get in week 1 | Above 70% | Delivered on the booked date ÷ re-attempts we booked |
| Median time to resolve | Not given; get in week 1 | Under 2 hours | First message to confirmed outcome (in the console) |
| Contacted within 30 minutes | About 35% reached, usually late | Every NDR | Failed attempt to first message (in the console) |
| Cost per rescued shipment | Not given | Below ₹10 | Model plus messaging cost ÷ re-attempts booked (in the console) |
| Duplicate bookings, messages after STOP, unapproved promises | At least one incident each for bookings and promises | Zero | TMS timeline and weekly chat review |

"Rescued" in the console means *a re-attempt is booked*. It becomes a real rescue only when the parcel is delivered, so RTO rate and re-attempt success must come from the TMS. The sandbox has no delivery results, so we cannot claim them yet.

## In scope

- All five failure reasons, in English, Hinglish, Hindi and Tamil, on a web chat that behaves like WhatsApp.
- Four fixes written to the TMS: new slot, corrected address, online payment, confirmed return. Plus opt-out.
- One reminder, then an optional call, then the desk.
- Console with filters, takeover, timeline, metrics and rules for each brand.

## Out of scope for the pilot, and why

- **The real WhatsApp channel.** It needs a verified business number and approved templates, which would use up the five days. The chat is one adapter, so it can be swapped later.
- **Refunds, discounts and order changes.** Nobody may promise them. The agent declines and carries on.
- **Predicting which deliveries will fail**, and courier route planning. Useful, but they do not reach today's customers sooner.
- **Delivery outcome reporting.** It needs a TMS field the sandbox does not have.

## Main risks

| Risk | What we do |
| --- | --- |
| **A booking is made twice.** The TMS sometimes saves a change and then loses the reply. | Each decision is saved with its own key before it is sent. Retries reuse that key, and the TMS answer is compared with what we asked. |
| **A reused key hides a lost booking.** In our tests the TMS answered "success" with the *old* booking, even for another shipment. | Keys include the AWB and a decision number. A mismatched answer is never reported as success. |
| **We confirm the wrong day.** "Tomorrow" on a Saturday is a Sunday, which the TMS refuses. | The agent names the exact date and books only after the customer says yes. |
| **An address fix looks finished but is not.** In our tests the failure stayed open until a slot was booked. | After an address or payment change, the agent asks for a day and time. |
| **Personal data reaches a third party.** | Numbers, names and addresses are masked before the model sees anything. Messages that look like an address never go to it. |
| **The agent misreads someone.** | The model only labels messages. Code decides, templates reply, and a third unclear answer in a row brings in a person. |

## Open questions for Dellivery

1. Does an opt-out cover one shipment, one brand, or everything Dellivery sends? We block the phone number until Legal confirms.
2. Should we message at night? The 30-minute goal and quiet hours conflict, and the brief sets neither rule.
3. Can the TMS export delivery results each day, so that success can be measured?
