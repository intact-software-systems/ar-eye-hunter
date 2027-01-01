# Edge delivery, built completely

A room message that must be confirmed over RTC is, in this build, repaired and accounted for by its two ends. Relays pass
frames on and keep nothing about receipts. The server helps where RTC does not get through, at the same time as today.

**It is a candidate, off by default.** One build runs today's way and this one side by side, so that the two can be
compared as finished code. An honest result against it is as useful as one for it. When the two are close, the simpler one
wins. The research behind it is `plans/active/alm-edge-reliable-rtc.md` on `claude/awesome-curie-x5qofp` (#1373) and the
comparison on `claude/alm-large-room-today`.

## How a message travels

| Step         | What happens                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Send         | The page freezes the audience as today, opens the message in its ledger at the next position of a stream, and sends a copy that asks for no receipt                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Relay        | Forwards the copy, as any message without a receipt                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Receive      | The page admits the copy, hands the application the original message under its own id, and notes the position                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Confirm      | It states which positions of the stream it has, for a first copy and for one that came again. The ledger lets the first statement go without a wait; what arrives within 25 ms after it shares the next. A page with more than one open link then joins the confirmations for one neighbour, its own too, and sends them at the next 25 ms mark of the clock (`joinConfirmationsMs`). So only a page with one link confirms at once                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Ask          | A gap that lasts longer than reordering explains (100 to 150 ms) is asked for in the next statement, which names the position up to which it asks                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Send again   | To the missing only: when asked, or when the wait for the player's confirmation has passed: its measured round trip with room for variation, at least 500 ms and at most 2 s, and twice as long after each miss. A copy carries its number and the confirmation names it, so a round trip is measured after resends too. For a player that was not measured yet, the round trips to all the others say the wait; a page that has measured nobody waits 2 s. A copy that left before that was known waits by the first measurement as soon as there is one. The first resend takes one shortest path to each (D1370). The second takes every way, in case a link on the path is open and loses everything, and each confirmation that answers it takes its first way and one way around that. Later ones take one path again. A copy that the carrier refused goes again after 250 ms. An older copy that the carrier still holds is withdrawn once nobody waits for it |
| End over RTC | When today's receipts of the same message would end, 8 s after the send by default. `rtc-with-ws-fallback` hands over to the server through today's code: same message, same frozen list, only the missing (D1440). `rtc` alone ends `failed` and names them, as today, also a player that left                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |

- **One stream for one audience.** A page numbers the sends to the whole room in one stream and those to a fixed list in
  another. So a gap is nearly always a loss. A cancelled message leaves one too; the sender ignores the rest.
- **Repairs cost the application nothing.** A copy that goes again and a confirmation spend no send quota and take no place
  in the page's volatile budget. A message is counted once at its sender. The relays and
  receivers count each copy as an arrival, which they never refuse.
- **Before it goes.** In this product a page that hides, freezes or closes disconnects in the same tick, as `disconnect()`
  does. Each of them ends in `closeBrowserTransportResources`, which first confirms what the page has and passes on what it
  holds of others. The links close once these frames left, at most 100 ms later (a page that is frozen then keeps them until it runs again), and the server clock answers its last
  reading until then. A page that owes no confirmation closes at once. No timer is in the path of a confirmation, as a
  closed page runs none. A page that leaves its room, and stays, confirms while it is still a member, and holds no
  confirmation for the next 250 ms.
- **Once.** A message that ended or was cancelled is not sent again. The page remembers the last 4,096 of them.
- **The application sees no difference.** A receiver gets the same message with the same id on either carrier and in every
  copy, so the record that already drops a second copy works for all of them.
- **On time.** The page's engine starts the ledger when its time comes, beside a pass whose other tasks still read storage.
- **No flood.** A frame that no open link leads to its recipient goes to nobody, and the resend repairs it.
- **What is stored.** The ledger is in memory (D1340), bounded in messages (500) and bytes (2 MiB). Of an open
  `local-checkpoint` send the page also saves one row: the frozen message, who has confirmed, whether it has a fallback
  carrier, and when its time over RTC ends. The row is in the store that already saves such sends of the RTC carrier, at most
  once a second. It goes when the send ends: everybody confirmed, cancelled, handed over, expired, or its time over without a
  fallback carrier. Nothing is stored of a `volatile` send, and nothing at a relay or a receiver.
- **After a reload.** The page that owns the session's work first lets the fallback watch the saved sends, as today. Then it
  sends each again, in a new stream, to those alone who had not confirmed. A page with the setting off goes on with them
  too, and a page with the setting on goes on with those of today's way: each ends the way it began.
- **Where the ledger sits.** Behind the RTC carrier's own entry points: admit, cancel, hand over, deliver. So the message
  handle, the fallback, the subscriptions and edge order need no second path.

## Which sends go this way

| Send over RTC that asks for a receipt                        | Way     | Its audience and its end                                                                                                                                                                                     |
| ------------------------------------------------------------ | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Whole room, a list, all but some, one principal              | This    | As today: frozen when it is sent                                                                                                                                                                             |
| To the room's leader (`group-leader`)                        | This    | The leader at the send alone, whoever leads later (D164). The receipt says `leader`. Without a leader, or when the sender leads, it is refused `no-leader` before either way, and no fallback follows (D165) |
| To nobody, as the page is alone in the room                  | Today's | Complete at once                                                                                                                                                                                             |
| With edge order (`order: 'edge'`)                            | This    | See below                                                                                                                                                                                                    |
| On a granted topic                                           | Today's | A player whose tab has not subscribed counts as outside the audience                                                                                                                                         |
| With a receipt of hops or subtrees                           | Today's | It is about the relays by meaning                                                                                                                                                                            |
| With an order that the relays keep (`orderingKey` and `seq`) | Today's | Each relay sorts by it                                                                                                                                                                                       |
| A latest value (`latest-wins`)                               | Today's | A newer one replaces it on the way                                                                                                                                                                           |
| For one owner (`exclusive`)                                  | None    | The RTC carrier refuses it, before either way                                                                                                                                                                |

**Edge order keeps its own number.** A send on such a channel has two. The number of the channel is in the payload. It is taken
when the application calls `send`, and counts the sends of one topic and type to one audience over both carriers. The number of
the ledger is taken when RTC gets the send, and counts all topics of one audience. With one number, a message on another topic,
or one that went to the server, would be a gap to one of the two. So they stay two. A lost message whose repair is asked for
comes well within the 3 s that the director's output waits for it, so the application gets all in order.

**Granted topics stay on today's way.** The other way was tried, and not kept. The signed copies, the
audience of those who hold the grant, one player alone, and a repair to one player worked with about ten more lines. But a player whose
tab has not subscribed counted as having the message, since a copy asks for no receipt. To go this way it would take:

- a word "has it, not subscribed" in the statement, and a third state beside "has it" and "misses it" in both ledgers, the saved row and both receipts;
- a receipt that stays open when everybody is outside the audience, as today;
- an end at once when the sender lost the right to publish. Today's next resend says so after 2 s, and this way ran out after 8 s;
- no resend to a player who lost the right to subscribe.

No app in this repository has such a topic, and the limits document calls them a preview. Nothing of today's code could go for it
either, as the other sends above still need it. The word in the statement would be a change of the wire format, with two updates
of its own.

## Where it differs from the prototype, and why

| Prototype                                            | Here                                                                                              | Reason                                                                                                                                                                                                      |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Confirms 50 ms after an arrival                      | The first without that wait, then at most one frame in the hold                                   | The wait made 8 of 2,682 messages wrongly "undelivered": the page closed before it confirmed                                                                                                                |
| One resend, then the server after about 1.5 s        | Resends at doubled waits, the server when today's receipt would end, 8 s by default               | Same time as today keeps the comparison fair. Whether the server writes more often is not measured yet                                                                                                      |
| One stream for each room                             | One for each audience                                                                             | A list would show its other readers gaps that are none                                                                                                                                                      |
| One wait for each message, and a second set for asks | One wait for each recipient                                                                       | An ask, a refusal and a timeout are then the same step at another time                                                                                                                                      |
| One path for every narrow send without a receipt     | Only for the two frames of this way; a confirmation takes its paths however many senders it names | With the setting off nothing changes. D1370 as ruled is wider; AR Eye Hunter's position relay is such a send. In a mesh of 30 a confirmation that names 15 senders crosses 22 links so, and 79 on every way |

## Limits

- **One path for the first resend.** A link that is open and loses everything costs each message on that path two copies,
  about 1.5 s, before the second resend goes around it. The first message of a page takes as long once any other player has
  confirmed it, and 4 s when nobody has. The second resend goes every way, so it costs as much as one of today's sends
  to the same players. Each answer takes its first way and one way around that, if the layout has one: answers on
  every way would flood the mesh. So any one link or page that loses everything is got around where that is possible. When it is lost as well, the later ones take one path again until the time over RTC ends.
- **A slow network that gets fast.** The wait comes back as SCTP's does: after a round trip of 3 s it takes 31 measurements of
  20 ms until it is 500 ms again. Until then a loss is repaired later, by 2 s at most.
- **A network whose round trip is longer than 2 s** gets each message twice though nothing was lost, as it does today. A
  longest wait of 4 s avoids that, and then fewer messages were confirmed in time on the poor network.
- **A member that lies** about the copy it confirms, or how long it held the confirmation, moves the wait for itself and for
  players that were not measured yet, between 500 ms and 2 s. A number that no copy has, or a hold longer than the copy is
  out, counts for nothing.
- **Leaving.** A page that crashes does not confirm what it still holds. Nor does one whose channel is full when it goes, as
  there is no second try, or one that goes before the copy arrives.
- **Two layouts in force.** For some seconds after each join and leave, pages hold a new layout and the one it replaced. A
  frame follows the new one, and the old one only where the new one has no open way. The rare answer on two ways takes them in both. Following both, as D1370 says, sent one
  confirmation over 142 links on average in a mesh of 100, where the shortest way is 5.3. While some pages do not know the
  new layout yet, it is 16 to 26 links, and up to 4.5 % of the confirmations miss and need a resend. Those are confirmations to one
  sender; one that names five costs about 220 then. These figures are of the
  routing function alone. In a run of 100 pages the change took the confirmation frames of a message from 381 to 166.
- **A hostile sender** can make up streams and push those of others out of the 4,096 that a page remembers. Those senders
  then hear of fewer positions and send again.
- **A busy main thread** delays the ledger like any other work of the page. Confirmations and resends are then late.
- **The join delays** a confirmation at each page with more than one link. Measured over four links in a row: 82 ms added when
  a link takes 2 ms, 28 ms when it takes 20 ms.
- **Memory.** The bound of 2 MiB counts the payloads of the open messages and nothing else.
- **A topic that became granted** while pages stay connected. A page that connected before reads it as open and sends this way.
  A page that connected after it, and has not subscribed, then confirms a message that its application does not get. Today's way
  counts it outside. It ends when the sender connects again.
- **An old tab as a relay** cannot read a joined frame, so every confirmation joined towards it is lost. Only an answer to the
  second resend, whose other way leads around the old tab, still arrives.

## Slices

1. **The ledgers, pure** (built). Sender and receiver, ranges, round trips, bounds, the ask and the hold as two settings;
   and the one-path rule for the two frames.
2. **One message end to end in the product** (built). The two frames and their checks, the ledger as one task on the page's
   engine, both carriers `rtc` and `rtc-with-ws-fallback`, for a `volatile` room send with a `receiver` receipt. Receiving is
   always on, sending follows the setting. Proof: a mesh of real carriers in memory with lost frames, a closed link and a
   hand-over; then the first bench run beside today's way.
3. **Confirmations joined at relays** (built). Those for one neighbour share one frame, each as its author signed it.
4. **Honest leaving** (built, not yet measured in the bench). What a page holds goes out before its links close. Checked in
   Chromium with two pages of the product and the in-memory API: the second of two messages in a row was confirmed in 40 of 40
   ends (`disconnect()`, a page told that it is hidden, navigating away, closing the tab; holds of 25 and 2,000 ms), and in 4 of 40 before.
   The end for a message that only misses players who left stays as today until the maintainer answers.
5. **Saved messages** (built). A `local-checkpoint` send goes this way too, and goes on after a reload (D1406). Every test
   of a reload runs over both ways: time, hand-over, a page that does not own the work yet, a store that cannot be read.

6. **Every recipient mode, and order** (built). Sends to the room's leader go this way too. The section "Which sends go this
   way" says which do not, and each of those has a test that it goes and ends with the setting on as with it off.

After that, in this order and not yet in detail: measuring the hold; joins, crashes, hidden and frozen pages; the conformance lane; the count of what could be deleted.

- **A receiver that reloaded too.** Its tab forgot what it had handed its application. It hears a message again if its
  confirmation did not reach the sender, or if the sender hands the message to the server, which gets the whole audience of a
  saved message. Both are so today. A receiver whose confirmation was saved hears nothing again over RTC.
- **The last second.** A page that crashes loses what it changed since its last save, at most a second by default. A send of
  that second is lost, as today.
- **`rtc` alone after a reload.** The time over RTC goes on while the links come back, as today. If they take longer, the send
  ends `failed` and nobody holds its handle.
- **A saved send in memory.** Its copies are `volatile` frames, so the first one counts in the page's volatile budget, which
  today's saved send does not. The bounds of the ledger hold for it as well.

## Saving who confirmed, or sending to everybody again

D1406 says that the page sends the saved message to its whole audience again. Both were measured on the in-memory room: one
player missed the message, and the sender reloaded 1.2 s after the send. Frames are counted on every link, confirmations too.

| Pages | Frames after the reload, to the missing alone | To everybody | Today's way |
| ----- | --------------------------------------------- | ------------ | ----------- |
| 5     | 2                                             | 8            | 2           |
| 15    | 6                                             | 97           | 28          |
| 30    | 24                                            | 369          | 71          |

Saving who confirmed takes about 15 lines, and no more writes: a page saves once a second at most, however often the row
changed. In the run with 30 pages the sender wrote 3 times with either. Until the reload all 30 pages together wrote 4 rows
(4 KB) this way and 265 rows (330 KB) today's way, as today each relay saves what it passes on. It also spares an
application that reloaded a second copy. So the page saves it.

**The time left.** Today a page that reloads at once ends 8 s after the send, and one that was away for 12 s still had 4 s. So
time without a page does not count. Here a row is saved each time the send falls due for a missing player, also for one who has left the room and gets no copy.
That is at most 4 s apart, and only what passed beyond that
counts as time away: 8 s, and 2 to 5 s.

## Rulings it touches

**Kept as they are:** D1340 (the ledger itself is in memory only), D1406 (a saved message goes on over RTC; the page also saves
who confirmed, which that entry did not ask for), D56, D1440 and D532 (when and how the
server takes over, and a leaver it counts as outside).

**Narrowed here:** D1370, as the table above says.

**Would have to be amended if this way replaced today's**, because they describe receipts that relays keep or carry: D25,
D582, D587, D596, D601, D686, D756, D1126, D1161, D1215, D1218. Nothing of them changes in this pull request.

**Two updates for a new frame** (D1499 in #1612, and `docs/rallar-alm-upgrade-rule.md`): the first release only reads. This
build is such a release as long as the setting is off. A tab older than that takes the copy for a message of a type nobody
listens to. It never confirms, so the server brings it every message once the time over RTC is over,
and over `rtc` alone it gets none.

## Questions for the maintainer

- **The setting itself.** `AGENTS.md` asks for the maintainer's explicit approval of a new setting. It is described in the pull
  request, is off, and ships nothing until that is given.
- None other yet. A server write that is added, moved or widened is not planned; if one turns out to be needed, that part
  stops and the question comes here.
