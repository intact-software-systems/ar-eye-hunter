# Rallar scheduling product plan

**Recommendation for December 2026.** Pilot the scheduling experience now. Rallar can already take a temporary guest from a weekly invitation through a full session, a standby offer in another room, and explicit entry into play. The next product question is whether organizers trust the attendance view and whether another developer can build that journey from the SDK. A third calendar rule would answer neither question.

This is a proposal for prioritization. Only the first two slices below are candidates for immediate work. The investment decisions and pilot thresholds are proposals for discussion.

## What Rallar can sell today

| Customer need | Capability on main | Boundary that matters |
|---|---|---|
| Run a recurring pickup night | Weekly dates in a named time zone, date-specific bookings, guest hosts, exceptions, cancellation and reconfirmation | A seat belongs to one occurrence. A forwarded invitation lets another visitor book independently. |
| Fill the last seat while people are doing something else | Ordered standby, exclusive expiring offers, WebSocket updates, opt-in Web Push, explicit acceptance and entry | Accepting an offer can release a reviewed prior seat. Opening an old notification reads current state. |
| Keep running when people leave | Device transfer, recoverable room state, host succession, attendance totals and next expiry | A booking, an accepted seat, presence and a host role mean different things. An app must show which action the person can take. |
| Coordinate play after entry | Shared deadlines, room timelines, parties, group moves, matchmaking readiness and individual tournaments | These are building blocks. A scheduled reservation currently promises an individual place. It makes no promise about a party's future allocation or a particular physical court. |

AR Eye and Relic already consume scheduling. The pickup-event example is a useful starting point for a multi-room event. The new proof should exercise a different consumer or a different operational decision. [Product reference](../../docs/product.md#scheduled-sessions) · [Pickup event example](../../examples/pickup-event/README.md) · [Merged live standby slice](https://github.com/intact-software-systems/ar-eye-hunter/pull/1020)

## Next two slices

### 1. Run Court Night twice with the existing product

Use an existing game for the first outing. One organizer publishes two weekly dates with two rooms, fills one, and shares an invitation with a first-time guest. The guest waits while playing in the other room. When a seat opens, ask the guest what accepting will release *before* they tap. Have the host decide when to start from the attendance view. On the second date the organizer runs the event without coaching.

Record counts and short observations with participant consent. Capture how many invitations reached preview, how many players understood a proposed switch, how many admitted players entered, and why people who accepted did not enter. A decline or a decision to keep playing is a valid outcome. Keep an absent notification separate from an offer the player chose to ignore.

**Decision gate.** Proceed to broader pilots if the organizer can run date two unaided, the guest can explain the seat exchange, and observed allocations agree with both players' screens. Fix any wrong seat, silent release or stale admission first. If people forget the date, try calendar export. If people arrive and hesitate, test clearer invitation or switch wording. Two dates surface usability failures; they give little evidence about adoption rates.

### 2. Build Office Hours as a thin, independent SPA

Give a developer the public SDK, documentation and an empty SPA. A facilitator hosts two help rooms while attendees work in a common room. A guest reserves a slot, waits from the common room, reloads after an offer, and chooses whether to enter. The facilitator sees attendance and hands the session to a replacement. Keep the question being discussed and the order in which facilitators answer questions inside the app.

**Acceptance.** With two browser contexts on different API nodes, release one seat. The oldest eligible waiter sees the offer while still in the common room. Disconnect before delivery and reopen to recover the offer or its expiry. Accept twice using the same pending decision and verify one allocation. Verify the replacement facilitator sees the same totals and an ordinary attendee sees only their own offer. Observe an idle period with no repeated HTTP reads. Physical closed-app Android delivery has its own open qualification. [Android follow-up](https://github.com/intact-software-systems/ar-eye-hunter/issues/996)

**Decision gate.** Inventory every place the developer needed a private import, copied game logic, or reconstructed server authority. Fix a documentation gap in the docs. Promote a repeated state transition into the SDK when both the independent SPA and an existing consumer need it. The SPA can remain small once it answers that question.

## Opportunities worth keeping open

Effort is relative. Small means a consumer or SDK change, medium adds a shared workflow, and large introduces a new agreement the server must enforce under concurrency.

| Proposal | Product benefit and signal to build | Cost or hard decision |
|---|---|---|
| **Add this occurrence to my calendar** | A small, useful improvement if players book successfully and then forget. Export the selected date with its time zone and a link back to the current invitation. | Small for a download. It can go stale after an edit. A subscribed calendar adds revocable access, stable event IDs, revisions and cancellations. Choose it only if organizers routinely reschedule. |
| **A personal agenda across rooms** | Combine reservations, offers and host duties into “Where do I need to be next?” if players repeatedly open individual invitations to find out. Start from existing personal session views. | Small for a workspace view, medium for conflict warnings. Keep other players' calendars private. Visiting multiple rooms is intentional, so an overlap should initially be advisory. |
| **Schedule a party together** | Combine parties and scheduled seats so a group can answer “Can all four of us play Thursday?” Existing party matchmaking already solves playing together now. | Large. Decide whether four seats must open together and when solo waiters may pass an oversized party. Never silently split a party or let its leader accept for absent members. |
| **Minimum attendance and ready checks** | Combine the host attendance view, deadlines and existing readiness patterns when organizers routinely chase confirmations shortly before start. Show “three of four ready” and let the host act. | Medium for a recoverable confirmation window. A reservation is weaker than a ready signal. Automatic cancellation or reassignment needs a separate policy decision. |
| **Reserve a court, station or facilitator** | Two individually valid sessions may need the same exclusive resource. A shared allocator could serve sports courts, workshop benches and staffed help rooms. | Large. Define interval overlap, turnaround time, who owns the resource, and what happens to booked people if a reschedule fails. Pilot a manual assignment board first. |
| **Find a time before publishing** | A private availability poll can turn a party or community's preferred times into a proposed session. Useful when organizers spend more effort agreeing on a date than filling seats. | Small as an SPA experiment using polls and session creation. A vote carries no reservation or consent to publish a person's availability. |
| **More recurrence rules and reminders** | Alternating weeks, monthly dates, or a configurable pre-start reminder may help clubs with a demonstrated cadence or attendance problem. | Each rule multiplies exception, time-zone and edit-preview cases. Check whether explicit dates or one reminder already solve the observed problem. |

**Highest-value larger bet:** exclusive resources, if two organizers independently hit a real double-booking. This would extend Rallar from admitting people to coordinating people *and* scarce facilities. **Strongest game-specific alternative:** party booking, if players routinely abandon a date because only part of their group fits. The fairness rules differ enough that I would choose one of these investments first.

## Additional SPA proposals

| SPA and audience | First screen and decisive action | What the proof establishes |
|---|---|---|
| **Court Night Board** for a sports club | Two courts, the player's current place and the host's attendance view. A player on court B accepts the last seat on A. | Two nodes agree on the released seat, promotion order and destination. The player stays in B until choosing entry. Build a standalone board only if the existing-game pilot exposes an unmet operator need. |
| **Workshop Stations** for a makerspace | An organizer places two classes on a timetable with one shared machine. Two organizers try to reserve the same interval. | First simulate manual assignment. If resource allocation earns investment, require exactly one confirmed booking, an actionable refusal for the other, and preservation of the old booking after a failed move. Two independent workspaces may use the same station label. |
| **Squad Night** for a gaming community | A party compares upcoming dates and asks for four places together while solo players are waiting. | Prototype the choices with real players before building allocation. An eventual platform proof would race two requests and recover a coherent group decision after reconnect, with no unexplained queue jumps or partial admissions. |

Office Hours is the first SPA I would build. Court Night tests whether people understand Rallar today. Workshop Stations and Squad Night test whether Rallar should make a new promise. Their screens can be prototyped cheaply before committing to server contracts.

## Platform investment rule

Keep the server authoritative for scarce allocations, revisions, expiry and replay. Use WebSockets for live changes, a fresh authorized snapshot on reconnect, and opt-in Web Push for closed-app prompts. Keep sport rules, class subjects, coaching assignments and tournament scoring with consumers. Advance a new shared capability when a pilot reveals a recurring problem, a second concrete consumer benefits, and an executable cross-room journey can distinguish success from failure. If the first two slices uncover only wording and onboarding friction, improving those and shipping scheduling as it stands is a successful outcome.
