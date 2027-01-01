# Edge delivery, built completely

A room message that must be confirmed over RTC is, in this build, repaired and accounted for by its two ends. Relays pass
frames on and keep nothing about receipts. The server helps where RTC does not get through, at the same time as today.

**It is a candidate, off by default.** One build runs today's way and this one side by side, so that the two can be
compared as finished code. An honest result against it is as useful as one for it. When the two are close, the simpler one
wins. The research behind it is `plans/active/alm-edge-reliable-rtc.md` on `claude/awesome-curie-x5qofp` (#1373) and the
comparison on `claude/alm-large-room-today`.

## How a message travels

| Step         | What happens                                                                                                                                                                                                                                                                               |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Send         | The page freezes the audience as today, opens the message in its ledger at the next position of a stream, and sends a copy that asks for no receipt                                                                                                                                        |
| Relay        | Forwards the copy, as any message without a receipt                                                                                                                                                                                                                                        |
| Receive      | The page admits the copy, hands the application the original message under its own id, and notes the position                                                                                                                                                                              |
| Confirm      | It states which positions of the stream it has. The first statement goes at once; what arrives within the hold after it shares the next                                                                                                                                                    |
| Ask          | A gap that lasts longer than reordering explains (100 to 150 ms) is asked for at once, in the same statement                                                                                                                                                                               |
| Send again   | To the missing only, one shortest path to each (D1370): when asked, or when the measured round trip has passed, each time after twice the wait, at most 2 s. A copy that the carrier refused goes again after 250 ms. A new copy replaces the one before, which the carrier may still hold |
| End over RTC | 8 s after the send, as today. `rtc-with-ws-fallback` hands over to the server through today's code: same message, same frozen list, only the missing (D1440). `rtc` alone ends `failed` and names them, as today, also a player that left                                                  |

- **One stream for one audience.** A page numbers the sends to the whole room in one stream and those to a fixed list in
  another. So a gap is a loss, and not a message meant for others.
- **The application sees no difference.** A receiver gets the same message with the same id on either carrier and in every
  copy, so the record that already drops a second copy works for all of them.
- **On time.** The page's engine starts the ledger when its time comes, beside a pass whose other tasks still read storage.
- **No flood.** A frame that no open link leads to its recipient goes to nobody, and the resend repairs it.
- **Nothing is stored.** The ledger is in memory (D1340), bounded in messages (500) and bytes (2 MiB).
- **Where the ledger sits.** Behind the RTC carrier's own entry points: admit, cancel, hand over, deliver. So the message
  handle, the fallback, the subscriptions and edge order need no second path.

## Where it differs from the prototype, and why

| Prototype                                            | Here                                                  | Reason                                                                                                       |
| ---------------------------------------------------- | ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Confirms 50 ms after an arrival                      | The first at once, then at most one frame in the hold | The wait made 8 of 2,682 messages wrongly "undelivered": the page closed before it confirmed                 |
| One resend, then the server after about 1.5 s        | Resends at doubled waits, the server after 8 s        | Same time as today keeps the comparison fair and the server's writes no more frequent                        |
| One stream for each room                             | One for each audience                                 | A list would show its other readers gaps that are none                                                       |
| One wait for each message, and a second set for asks | One wait for each recipient                           | An ask, a refusal and a timeout are then the same step at another time                                       |
| One path for every narrow send without a receipt     | Only for the two frames of this way                   | With the setting off nothing changes. D1370 as ruled is wider; AR Eye Hunter's position relay is such a send |

## Slices

1. **The ledgers, pure** (built). Sender and receiver, ranges, round trips, bounds, the ask and the hold as two settings;
   and the one-path rule for the two frames.
2. **One message end to end in the product** (next). The two frames and their checks, the ledger as one task on the page's
   engine, both carriers `rtc` and `rtc-with-ws-fallback`, for a `volatile` room send with a `receiver` receipt. Receiving is
   always on, sending follows the setting. Proof: a mesh of real carriers in memory with lost frames, a closed link and a
   hand-over; then the first bench run beside today's way.

After that, in this order and not yet in detail: confirmations joined at relays; honest leaving; `local-checkpoint`; the
other recipient modes and ordered messages; joins, crashes and frozen pages; measuring the hold; the conformance lane; the
count of what could be deleted.

## Rulings it touches

**Kept as they are:** D1340 (memory only), D1406 (a saved message goes on over RTC), D56, D1440 and D532 (when and how the
server takes over, and a leaver it counts as outside).

**Narrowed here:** D1370, as the table above says.

**Would have to be amended if this way replaced today's**, because they describe receipts that relays keep or carry: D25,
D582, D587, D596, D601, D686, D756, D1126, D1161, D1215, D1218. Nothing of them changes in this pull request.

**Two updates for a new frame** (D1499 in #1612, and `docs/rallar-alm-upgrade-rule.md`): the first release only reads. This
build is such a release as long as the setting is off. A tab older than that takes the copy for a message of a type nobody
listens to. It never confirms, so the server brings it every message after 8 s, and over `rtc` alone it gets none.

## Questions for the maintainer

- **The setting itself.** `AGENTS.md` asks for the maintainer's explicit approval of a new setting. It is described in the pull
  request, is off, and ships nothing until that is given.
- None other yet. A server write that is added, moved or widened is not planned; if one turns out to be needed, that part
  stops and the question comes here.
