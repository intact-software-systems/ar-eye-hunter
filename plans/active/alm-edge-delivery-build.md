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

- **One stream for one audience.** A page numbers the sends to the whole room in one stream, and those to a fixed list or to
  the leader in others. So a gap is nearly always a loss. A cancelled message leaves one too; the sender ignores the rest.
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

| Send over RTC that asks for a receipt                                  | Way     | Its audience and its end                                                                                                                                                                                     |
| ---------------------------------------------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Whole room, a list, all but some, one principal                        | This    | As today: frozen when it is sent                                                                                                                                                                             |
| To the room's leader (`group-leader`)                                  | This    | The leader at the send alone, whoever leads later (D164). The receipt says `leader`. Without a leader, or when the sender leads, it is refused `no-leader` before either way, and no fallback follows (D165) |
| To nobody, as the page is alone in the room                            | Today's | Complete at once                                                                                                                                                                                             |
| With edge order (`order: 'edge'`)                                      | This    | See below                                                                                                                                                                                                    |
| On a granted topic                                                     | Today's | A player whose tab has not subscribed counts as outside the audience                                                                                                                                         |
| With a receipt of hops or subtrees                                     | Today's | It is about the relays by meaning                                                                                                                                                                            |
| With an order that the relays keep (`orderingKey` and `seq`)           | Today's | Each relay sorts by it                                                                                                                                                                                       |
| A latest value (`latest-wins`)                                         | Today's | A newer one replaces it on the way                                                                                                                                                                           |
| With a fan-out limit or without a resend, so every best-effort one     | Today's | The relays keep the limit; this way sends again at its own waits                                                                                                                                             |
| Kept in a queue of the browser's store (`local-outbox`, `local-inbox`) | Today's | The ledger saves `local-checkpoint` sends alone                                                                                                                                                              |
| With a payload within 1,024 bytes of the largest                       | Today's | A copy has no room for its stamp beside it                                                                                                                                                                   |
| While the page cannot yet freeze its audience                          | Today's | It freezes once the page knows the room                                                                                                                                                                      |
| A message to one peer (unicast)                                        | Today's | No relay counts for it                                                                                                                                                                                       |
| For one owner (`exclusive`)                                            | None    | The RTC carrier refuses it, before either way                                                                                                                                                                |

**Edge order keeps its own number.** A send on such a channel has two. The number of the channel is in the payload. It is taken
when the application calls `send`, and counts the sends of one topic and type to one audience over both carriers. The number of
the ledger is taken when RTC gets the send, and counts all topics of one audience. With one number, a message on another topic,
or one that went to the server, would be a gap to one of the two. So they stay two. A lost message whose repair is asked for
comes well within the 3 s that the director's output waits for it, so the application gets all in order.

**Granted topics stay on today's way.** The other way was tried, and not kept. The signed copies, the
audience of those who hold the grant, one player alone, and a repair to one player worked with about ten more lines. But a player whose
tab has not subscribed counted as having the message. Now it would count as missing it, which is not what today's receipt says either, since a copy asks for no receipt. To go this way it would take:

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
  longer longest wait avoids that, and was tried: see "A page that is slow for a while".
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
- **A page without an open link that goes on sending** reaches the bound of 500 open messages, since none of them ends before its deadline. At 20
  a second over `rtc` alone that is after 25 s; what it sends then is refused `capacity`.
- **Memory.** The bound of 2 MiB counts the payloads of the open messages and nothing else.
- **A topic that became granted** while pages stay connected. A page that connected before reads it as open and sends this way.
  A player whose page knows the grant and has not subscribed does not get the message, and does not confirm it. A page
  confirms only what it hands its own application. So that send ends `failed` and names the player, or the server takes it over; today's receipt counts the player outside
  the audience and is complete. One who got the message, whose confirmation was lost and who unsubscribed before the next copy, is named as missing too. It ends when the sender connects again. **This differs from today and is for the maintainer to judge.**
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

7. **Pages that join, leave, crash, come back and freeze** (built). Two faults of this way found and fixed. See "When the
   room changes".

8. **The conformance lane** (run on the in-memory API before the last changes, one repair open). See "The conformance lane, both
   ways".

After that, not yet in detail: measuring the hold.

- **A receiver that reloaded too.** Its tab forgot what it had handed its application. It hears a message again if its
  confirmation did not reach the sender, or if the sender hands the message to the server, which gets the whole audience of a
  saved message. Both are so today. A receiver whose confirmation was saved hears nothing again over RTC.
- **The last second.** A page that crashes loses what it changed since its last save, at most a second by default. A send of
  that second is lost, as today.
- **`rtc` alone after a reload.** The time over RTC goes on while the links come back, as today. If they take longer, the send
  ends `failed` and nobody holds its handle.
- **A saved send in memory.** Its copies are `volatile` frames, so the first one counts in the page's volatile budget, which
  today's saved send does not. The bounds of the ledger hold for it as well.

## When the room changes

Real RTC pages in memory, five or six in a room, each case over this way and today's, with `rtc` alone. No case ran in a browser.

| What happens                                                         | The sender reads                                                         | Who gets the message                                              | Today                                                                                |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------ | ----------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| A player joins while a send is open                                  | Acknowledged                                                             | The newcomer nothing of it, and every later one                   | Same                                                                                 |
| A player leaves before the copy, or after it with no confirmation    | `failed` after 8 s, naming them                                          | All others. Nothing more goes to who left                         | Same                                                                                 |
| A recipient crashes                                                  | `failed`, naming them                                                    | All others                                                        | Same                                                                                 |
| A relay crashes, and the layout has a way around it                  | All others confirmed within 5 s                                          | All others, before a new layout                                   | Same                                                                                 |
| A relay crashes, and it was the only way; a new layout after 4 s     | `failed`, naming the relay alone                                         | All others, after the new layout                                  | Same. This way failed for all behind the relay before the fix                        |
| The sender crashes                                                   | Nothing                                                                  | Who had it by then; relays send nothing again                     | Same                                                                                 |
| A player comes back with a new session                               | `failed`, naming the old session                                         | The new session gets later messages alone                         | Same                                                                                 |
| A player comes back with the same session in a new page              | Acknowledged                                                             | The new page too, also when the last one had it and was not heard | Same                                                                                 |
| A player's only link closes and opens 3 s later                      | Acknowledged                                                             | Everybody once                                                    | Same                                                                                 |
| The layout changes once, or twice in 60 ms, with frames on their way | Acknowledged                                                             | Everybody once, in at most two copies                             | Same                                                                                 |
| A receiver or a relay freezes for 5 s                                | Acknowledged                                                             | Everybody once                                                    | Same                                                                                 |
| A receiver or a relay freezes for 20 s                               | `failed` after 8 s, naming it and those behind it, who had not confirmed | Everybody once, after the page woke                               | Same                                                                                 |
| A receiver or a relay freezes for 60 s                               | The same                                                                 | Not the page nor those behind it: the message lived 30 s          | Same                                                                                 |
| The sender freezes for 5 or 20 s                                     | Acknowledged after it woke                                               | Everybody once                                                    | Same. This way failed for everybody after 20 s before the fix, or went to the server |
| The sender freezes for 60 s                                          | No receipt: the message is past its deadline                             | Everybody once                                                    | Same                                                                                 |

"Once" is for the application, past the browser's record of what it handed over. That record is bounded in number, not in time, so a
freeze does not make it forget.

**The two faults.**

- **The size of the replaced layout.** A copy to half of the room or more takes every way. The rule asked each layout in
  force. After a relay left, a resend could name half of the new layout and less than half of the old one. Then it took the
  path of the old one alone, over the page that was gone, until the 15 s of overlap were over. The accepted layout decides now.
- **A sender that stood still.** At waking all its times had passed, so it ended each message and named everybody, while
  their confirmations waited unread. Those live 8 s, so after 20 s it could not use them either.

**The rule for a sender that stood still.** It stood still when its page is more than 2 s late for a send.

- **Over RTC alone** that time does not count, until the message's own deadline. Nothing goes again at waking: whoever is
  still missing gets one copy after one more wait, and the send does not end before that copy can be answered.
- **With a fallback carrier** the same holds once for each send. The next time counts, so the server gets its turn. The last 2 s of the
  message's life are left for the server.
- **After a reload** a send with a fallback has used its one time already. Nothing is saved for this rule.

**Other rules that were measured.**

- No credit at all: over RTC alone a send ended `failed` after a freeze of 10 s, although everybody had the message.
- No credit with a fallback: after 10 s the page asked the server about a message that everybody had. The sender read `failed` when the
  server had no route, `rejected` when it was full, and `expired` when nobody confirmed there. After 5 s, 20 such messages made 40 copies.
- No credit after a reload: a send ended `failed` after 10 s away, although it then arrived.
- A count of the credits: it ended sends over RTC alone that could still arrive. Without saving it, a page that froze and
  reloaded again and again kept the server out until the deadline.

**Counted over the same 600 random cases, with the server as fallback.** One player's copies, and one player's confirmations, are lost for up to 7 s. In
half of the cases one player is never reached over RTC. In 440 the sender froze once, for up to 28 s. Simulated rooms of 5 pages.

| What is counted                                                               | Today | This way | Only this way | Only today |
| ----------------------------------------------------------------------------- | ----- | -------- | ------------- | ---------- |
| Lost: a player lacks the message after its 30 s, and the server was not asked | 40    | 20       | 0             | 20         |
| Wrong end in a case with a freeze: names a player who has the message         | 43    | 29       | 18            | 32         |
| Wrong end in a case without a freeze (160 cases)                              | 5     | 11       | 8             | 2          |
| Sends where the server was asked although everybody had the message           | 20    | 18       |               |            |

- The losses count players, all after freezes of 20 s and more. The server counts as delivering when it is asked in time.
- **Before this rule this way lost players whom today's way delivered**: 8 of its 45 in the same cases, at `bf7e875ba` and at `003537794`. Figures
  measured at those commits or before come from that build.
- **Without a freeze this way is probably the worse one.** Four counts point the same way, with 33 wrong ends in 594 cases and 20 over today's
  way: 11 and 7 of 144, 11 and 5 of 160, 6 and 4 of 144, 5 and 4 of 146. No player lacks a message by it. In most of them about 6 s of loss on one
  path came first, and the next copy would have gone after the 8 s. Sending the last copy earlier was tried and gained little: 9 in place of 11.
- 600 random cases of short outages of one player's link with random loss: over RTC alone players lacked 231 deliveries of the first 300 cases, and 239 over today's way
  (44 only this way, 52 only today). With the server as fallback, 234 and 267 before it is asked. In the 300 cases drawn afterwards: 267 and 285 over RTC alone (59 only this way, 77 only
  today), and 237 and 245 with the server.
- 4,000 sequences of freezes of 0.5 to 8.75 s with a player nobody reaches: the message expired before the server was asked in 205 over today's way
  and in none this way. The server was asked after 21.8 s and 15.3 s in the middle case.

**What the rule costs, where today's way is better.** In the first three the sender can read a wrong end.

- **A second freeze soon after the first, with a fallback.** Frozen for 10 s, awake for 0.3 s, reloaded and frozen for 10 s again, the page asks
  the server about a message that everybody has. Without a route there the sender reads `failed`, and `acknowledged` today. With 2.5 s awake, or
  with freezes of 5 s, both read `acknowledged`.
- **A page that wakes when 2 s or less of the message's life are left, with a fallback.** It asks the server at once, before it reads the
  confirmations that wait. Without a route there the sender reads `failed`, and `acknowledged` today. Examples: a message that lives 10 s and a freeze
  until 8 s, or one that lives 30 s and a freeze until 28 s. To leave the server only half of what is left was tried. It repaired 2 of 48 such cases and
  none of the 600, and with a server that needs 0.5 s it lost 4 players whom today's way delivers. So it is left out: a lost message weighs more.
- **A slow server.** In the 600 cases the server answered at once. If it needs 0.5 s, still no player lacks a message only this way. If it needs 1 s, 4 do, and in
  all 28 this way and 49 over today's.
- **A freeze of 1 to 1.5 s near the end of the 8 s.** The page is then less than 2 s late, so nothing is passed over. Both ways can end wrong there.
- With a fallback, a page that stands still twice asks the server once for each open send. The server brings it to each player whose
  confirmation the page has not read, also to those who have it. Read from the code, not measured: if every page of a room
  wakes with one such send, 30 messages go up and 870 copies down in a room of 30, and 200 and 39,800 in a room of 200.
- Over RTC alone a page that freezes again and again goes on for a message with a long deadline of its own, one copy each time
  it wakes. Today's way ends it `failed` after four waits: 24 s at freezes of 5 s, 240 s at freezes of 59 s. Without a
  deadline of its own a message lives 30 s.
- A machine that stalls in a comparison counts as a page that stood still. So each run states how late its pages were.

**What differs from today.**

- **A relay that wakes passes on every copy that waited.** Each resend of this way is a message of its own, so after 20 s with
  six messages open a relay passed 6 copies of each to each child, and today's 2. In all 82 frames crossed links then, and 90 today.
- **After the sender woke**, today's way reads the old ACKs at once. This way needs one more copy and its answer, about 2 s, if the page froze
  for more than the 8 s that a confirmation lives.
- **A confirmation read late** counts as a slow round trip. So the page waits up to 2 s, as today's does, for its next resends.
- **Two or more relays between sender and player.** Today's way does not repair a copy lost there, over RTC: each resend ends
  at the first relay, whose own record of the message ended when its child confirmed (`message-ended`; D686). Over `rtc` alone
  such a send failed in each of five layouts tried, also in a room that does not change. This way repaired it in the one of them where it was tried. Not fixed here.

**A hidden page.** Read in the code: `visibilitychange` to hidden, `freeze` and `pagehide` each end its server clock and take it out of
its rooms in the same tick. It confirms what it has, and its links close. To the others it is a player who left. Its own `volatile` sends end
with the connection, as today; a saved one goes on. Shown again, an app that uses `startRejoinAfterSuspension` connects with the same session
and gets what is still open for it, and the tab still knows what it had handed over.

**A frozen page that no event told**, as on a laptop that sleeps or behind a long task, keeps its connection: its clock counts what it
slept, and widens by 2 ms a second. Its neighbours see an open link, and the dead-link report counts closed ones alone. So the
rows above hold for it. Whether the browser keeps the links that long is not tested.

## The conformance lane, both ways

The lane's own cells run with the setting on through a second Playwright config. It adds one connect option to each page, and
nothing starts it by itself. The lane's own config and recipes are as they were. The command, and without `--config` the baseline:

```sh
RALLAR_BLACK_BOX_ALM_CARRIERS=rtc RALLAR_BLACK_BOX_ALM_SCOPE=full npm run test:rallar:full-stack:memory:alm -- \
  --workers=1 --trace off --config apps/rallar-black-box/playwright.full-stack-edge-delivery.config.ts
```

A hold or a drop of the lane names a message's type or id, or ACKs. Edge delivery puts both in frames of its own, so at first
none of them did anything. A scripted fault now meets a copy by the message in it, and a confirmation as an ACK.

Scope `full`, in-memory API, one machine with 4 cores. One run each on 2027-01-02 on the frozen code, with nothing heavy beside it. Cells that passed:

| Family           | `rtc`, off | `rtc`, on | `rtc-with-ws-fallback`, off | `rtc-with-ws-fallback`, on |
| ---------------- | ---------- | --------- | --------------------------- | -------------------------- |
| `two-agent`      | 47 of 47   | 44 of 47  | 42 of 42                    | 38 of 42                   |
| `addressed`      | 5 of 5     | 5 of 5    | 7 of 7                      | 7 of 7                     |
| `three-agent`    | 29 of 29   | 24 of 29  | 19 of 19                    | 16 of 19                   |
| `same-principal` | 5 of 5     | 5 of 5    | 4 of 4                      | 4 of 4                     |
| `four-role`      | 6 of 6     | 6 of 6    | 6 of 6                      | 6 of 6                     |
| `same-context`   | 2 of 2     | 1 of 2    | 1 of 1                      | 1 of 1                     |

On, 85 of 94 and 72 of 79 passed. The 9 and 7 that failed are the 11 cells of the table below, 5 of them over both carriers, and no other. They are the same as
at `bf7e875ba`. With the setting off every cell passed.

**Repaired.** The first was found here and repaired otherwise later. Each has a test that failed before.

| What an application or an operator saw                                                                                                                               | Cell                                              | Repair                                             |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- | -------------------------------------------------- |
| A best-effort message that asks for a receipt waited at a full channel and ended `failed`, `receipt-exhausted`. Today it is refused at once: `rejected`, `congested` | `backpressure-refused`, `backpressure-hands-over` | No best-effort send goes this way any more         |
| `held-send-expired` named the id of a copy, which no application knows                                                                                               | `deadline-expiry`                                 | It names the message                               |
| `readUsage().congestionEpisodes` never ended an episode, and `readLinkEstimateDiagnostics()` counted a message sent again as one that needed no resend               | none, found beside the one above                  | The wait and the resends are stated of the message |

**Repaired: a send while no channel is open.** The time over RTC started at the send, so such a send ended `failed` after 8 s and could
still arrive later. It starts now when the first copy leaves the page, as today. Until then the message waits for as long as it lives. The
saved row says whether one has left: then the time goes on after a reload, also when no link comes back. With a fallback carrier it goes on in any case.

**What fails because the cell looks inside today's way.** Nothing was weakened for these. Where the rest of the cell did not run, a
copy of the cell without that line ran once, and it passed except where the table says otherwise. For the last row, the events of the
run itself say it.

| Cell                                                        | The line that cannot hold                                                                                                                                          | What the application gets                                                                                                           | What a cell could ask of both ways                                                                                                                        |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `delivery-lifecycle`                                        | The sender admits a control `al.control.ack.v3`; `confirmedHopPeerIds` is not empty                                                                                | The same states, and the receiver in `confirmedRecipientPeerIds`                                                                    | The handle goes through the same states and ends `acknowledged`, and `confirmedRecipientPeerIds` holds the receiver                                       |
| `receipted-relay-path` (`rtc`)                              | One confirmed hop beside two confirmed recipients proves the relay                                                                                                 | Both recipients confirm                                                                                                             | Both recipients are confirmed and got the message once, and the relay forwarded a frame of its trace                                                      |
| `missing-recipient-retry`                                   | The second copy is a `duplicate` of the first by its id and type. The cell holds the confirmation back until it reads that, so over `rtc` the sender ends `failed` | With the hold released after 3 s instead, 2 of 2 runs ended `acknowledged`, and the player got the message once                     | The player who lost the first copy gets the message once, and the sender reads them as confirmed after that                                               |
| `not-yet-in-sync-expires`, `fenced-catch-up`                | The receiver refuses a message of the cell's type; the sender admits a `not-yet-in-sync` NACK                                                                      | The refusal is stated, for a message of type `al.edge.copy` with the same trace. It expires, or arrives once after the roster moved | The receiver states a refusal with the trace of the message; the application gets it once after the roster moved, or never; the sender reads the same end |
| `unsigned-ack-refused`, `forged-recipient-ack` (`rtc`)      | The ACK is refused as `missing-proof`                                                                                                                              | It is refused, as no message waits for an ACK, and counts for nobody                                                                | The sender refuses the forged confirmation for any reason, and reads that player as not confirmed                                                         |
| `checkpoint-recovery`, `flush-on-hide` (`rtc`)              | The restored store claims a row of its work queue                                                                                                                  | Both deliver after the reload                                                                                                       | After the reload the receiver's application gets the message once                                                                                         |
| `receipt-exhausted-fallback`, `hand-over-reload-checkpoint` | The server's copy is refused as a `duplicate` on arrival                                                                                                           | The page admits it, and the application hears the message once                                                                      | The application hears the message once, whatever the page says of the second copy                                                                         |

If this way ships, these 11 cells have to be written so, or twice. That is part of its cost.

**The same meaning, field by field.** Compared on the same room with both ways: all confirm, one copy lost, a deadline of 5 s, a cancel, a hand-over,
and a sender that some members no longer hold for a member.

| What is read                                                               | Today                                                                                   | This way                                                                                                          |
| -------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `state`, `failure`, `receiptAlgo`                                          |                                                                                         | The same                                                                                                          |
| `confirmedRecipientPeerIds`, `unconfirmedRecipientPeerIds`                 |                                                                                         | The same                                                                                                          |
| `expectedRecipientPeerIds`                                                 | In the order of the audience                                                            | The confirmed first                                                                                               |
| `confirmedHopPeerIds`, `unconfirmedHopPeerIds`                             | The neighbours                                                                          | Empty, as for a send over WS                                                                                      |
| `refusedRecipientPeerIds`, `relayRejection`                                | Those that refused in their own word                                                    | Empty: a copy asks for no answer, so a refusal reads as not confirmed. In the cases compared both ways were empty |
| `outsideAudienceRecipientPeerIds`                                          | Those on a granted topic who have not subscribed                                        | Empty, as such sends go today's way                                                                               |
| `attempts`                                                                 | One row for each frame and neighbour                                                    | The same; fewer resends in 8 s                                                                                    |
| `reason` of an ended receipt                                               | "The receipt ran out of retries after 3 of 3."                                          | "1 of 4 recipients did not confirm in time"                                                                       |
| A receiver that is behind the room                                         | `not-yet-in-sync-exhausted` can hand the message over before the receipt's time is over | It goes to the server when the time over RTC is over                                                              |
| Outbound `control-admission`, `receipt-confirmation`, `rtc-ack-submission` | One for each ACK                                                                        | None: a confirmation is a message of type `al.edge.confirmation`                                                  |
| `admission-outcome` of a receiver, and `commit-phases`                     | The message's id and type                                                               | The copy's. The trace is the message's                                                                            |

**Not run:** the PostgreSQL API, the cluster, the severe environment, and `ws`, which has no edge delivery.

## Saving who confirmed, or sending to everybody again

[D1520](https://github.com/intact-software-systems/ar-eye-hunter/pull/1373) allows this for a saved message in this draft: the page also stores who has confirmed, whether a copy left, when the time over
RTC ends, when the row was saved and whether the server may take over. It amends D1340 and D1406. It was built before it was asked.
Anything more in the row is a new question.

D1406 said that the page sends the saved message to its whole audience again. Both were measured on the in-memory room: one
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
time without a page does not count. Here a row is saved each time the send falls due for a missing player, also for one who has left the room and gets no copy, and each time a copy leaves.
That is at most 2 s apart, and only what passed beyond that
counts as time away.

**Open: the number of copies starts again after a reload.** The third copy takes every way, past a link that is open and loses everything.
A page that reloads after 1 s and then every 1 to 3.5 s never sends a third one. In a room with such a link its send ended `failed`, and the player never got it,
where today's way delivered. With one reload it arrived after 5.3 s. Not repaired: either the row saves the number in place of
`hasLeft`, which D1520 does not name, or the first copy after a reload takes every way, which costs frames.

## Against today's way

Simulated rooms of real pages, every page sending, three rounds each unless it says otherwise. Each cell: kB a message on all links,
kB/s of the busiest page, and on the two worse networks the messages acknowledged. The versions before the last reviews were measured; the frozen commit is measured again.

| Room and network                         | Today                 | #1612          | This way       |
| ---------------------------------------- | --------------------- | -------------- | -------------- |
| 30 pages, mobile-like                    | 638, 71.7, 323 of 353 | 517, 58.9, 330 | 357, 43.2, 320 |
| 30 pages, poor                           | 362, 35.7, 214 of 347 | 356, 36.0, 218 | 394, 42.3, 220 |
| 30 pages, good (longest wait 2 s, fixed) | 600, 33.0             | 419, 22.0      | 279, 16.0      |
| 100 pages, good, one round (same)        | 4,259, 51.8           | 2,789, 32.3    | 2,017, 26.4    |

No run had a missed or doubled message, or a wrong `acknowledged` or `failed`. Changes of rows at the server are within about 3 %. A poor network of
100 pages is more than any way carries: 7 or 8 of 27 messages were acknowledged.

**Measured on the frozen code by the session for rooms of 100** (`plans/active/alm-edge-reliable-rtc-large-room-comparison.md`, branch `claude/alm-large-room-today`, commit
`3da0da8f2`), merged into a later `main`. 16 rounds of each way on a good and a mobile-like network, and the replay of one busy relay in Chromium:

- In 88,647 pairs no message was missed or doubled, and there was no wrong `acknowledged`. At 100 pages on the good network this way holds, as #1612 and M2+ do, and today's does not.
- Its busiest page sent the fewest bytes in all 16 rounds: 43.7 kB/s in the mean at 100 pages with one sender, against 62.4 for #1612.
- **A relay checks far more signatures:** about 2,900 in 90 messages, where the other ways check 90 to 97. It takes 22 to 26 % of the main thread, against 19 to 22 for #1612 and 14 to 17 for M2+.
- **Four messages ended `expired` though every player had them**, all on the mobile-like network. The cause is not known. Today's way had 29, #1612 6 and M2+ 1.
- No page was slow in these rounds, so the known weakness below is not in them.

To trace the four, as that session told it (not run here): merge `4e5b622a8` into `main` `3393a5016`, take the bench of `claude/alm-large-room-today` at `ab8680c00`
(`tests/playwright/alm/edge-reliable-rtc/room-bench/main.ts`). One seed gives the same run again, in about 4 minutes.

```sh
--arm today-fallback --edge-delivery '<the default policy as JSON>' --condition mobile-like --pages 30 --churn 10000 --seconds 90 --drain 32 --record p<n>,...
# two cases:       --round 40007 --interval 1000 --senders first-page
# one case each:   --round 40017 (and 40018) --interval 30000 --senders every-page
```

**What it repairs that today's way does not.** Over `rtc` alone today's resend stops at a relay that has finished, a stated limit
(D1215). In a chain of four pages a copy lost past the second relay ended the message undelivered after three resends. This way
it arrived after 0.6 s.

**Where this way is worse, or not known to be better:**

| Point                                                              | Today                                         | This way                                                                  |
| ------------------------------------------------------------------ | --------------------------------------------- | ------------------------------------------------------------------------- |
| Bytes on a poor network, 30 pages                                  | 362 kB a message                              | 394                                                                       |
| Code                                                               |                                               | About 3,300 lines more, and none of today's can go with this scope        |
| Timers                                                             | 3                                             | 7                                                                         |
| A room with an old tab                                             | Works                                         | The old tab never confirms, and loses the confirmations it should pass on |
| A player not subscribed to a topic granted meanwhile               | Outside the audience, the receipt is complete | Named as missing                                                          |
| A relay that wakes                                                 | Passes on 2 waiting copies of a message       | 6                                                                         |
| A sender that wakes after more than 8 s                            | Reads the waiting ACKs at once                | Needs one more copy and its answer, about 2 s                             |
| A second freeze soon after the first, with a fallback              | `acknowledged`                                | Asks the server; `failed` if it has no route                              |
| A freeze until the last 2 s of the message's life, with a fallback | `acknowledged`                                | `failed` if the server has no route                                       |
| Confirmations lost for about 6 s, no freeze                        | 5 wrong ends in 160 cases                     | 11                                                                        |
| A page that freezes again and again, RTC alone                     | `failed` after four waits                     | Goes on until the message's own deadline                                  |
| Reloads every 1 to 3.5 s behind a link that loses everything       | Delivered                                     | `failed`, and the player gets nothing                                     |
| A page that is slow for 30 s, 10 pages                             | 38 % late after it, 1 of 16 rounds recovered  | 83 %, none of 16                                                          |
| A round trip longer than 2 s                                       | Every message goes twice                      | The same                                                                  |
| CPU on a phone, real networks, a long stay                         | Not measured here                             | Not measured                                                              |

## A page that is slow for a while: a known weakness

Ten browser pages, a message each 1.5 s from each. The page that most others rely on runs 8 times slower for 30 s, and the server reads
the oldest message first. Found by the session that compares the ways. **This way does not recover.** The four copies of each message wait one behind
the other at the slowed relay, before their admission, and the confirmations that would stop them wait behind those.

**The yardstick** was set after the first runs were seen. Of the messages sent from 15 s after the page is fast again, without the pairs of that page, the median
is under 1 s and under 10 % are later than 3 s.

| On one machine                                  | Today's way | This way     | A+C: longest wait 8 s, and C | C: confirmations in the line of the controls | B+C: and no copy waits behind one that serves the same players |
| ----------------------------------------------- | ----------- | ------------ | ---------------------------- | -------------------------------------------- | -------------------------------------------------------------- |
| Rounds that recovered                           | 1 of 16     | 0 of 16      | 7 of 8                       | 0 of 4                                       | 0 of 8                                                         |
| Later than 3 s then                             | 38 %        | 83 %         | 1 %                          | 52 %                                         | 51 %                                                           |
| Pairs of the other pages lost                   | 4           | 168          | 0                            | 85                                           | 0                                                              |
| Pairs of the slowed page lost, all those rounds | 406         | 282          | 4                            | 646                                          | 864                                                            |
| The same in eight paired rounds                 | 58 of 8,048 | 151 of 8,667 |                              |                                              | 864 of 7,569, more than today in each of the eight             |

- The pairs of other pages were lost in 4 of 16 rounds, each after a page had closed its connection to the server as it no longer knew the server's time (D1199).
- **Only figures of one machine can be set side by side.** On the comparing session's machine today's way recovered in most rounds, and this way in none of 6.

- In the eight paired rounds more messages of the slowed page were lost this way than over today's, and over all 16 rounds fewer. So which way loses more of them is not known.

**What was tried, and why it is not in.**

- **A+C: a longest wait of 8 s, for silence too.** It cured the slowed page. On a poor network over RTC alone it brought 98 % within 18 s in place of 72 %, with 6.9 kB a
  delivery in place of 11.9 (7 pages, three rounds), and on a mobile-like one 96 % within 3 s in place of 78 %. Out, as after an outage the next message has one try in its 8 s: in 300
  random cases of short outages players lacked 327 deliveries, 239 over today's way and 231 over this way (121 only there, 33 only today).
- **A2+C: the same for measured round trips alone.** It recovered in 1 of 7 rounds, with 33 % late, and on poor brought 96 % within 18 s in place of 73 %. It passed the outages
  (267 against 285 over today's way). Out, as a fresh review found that one confirmation that took 3 s leaves the next message one try: one lost frame, and the message never
  arrives, where today's way brings it after 2.2 s.
- So a longer wait inside a fixed 8 s takes tries away. Any cure has to leave the sender its tries.
- **C alone** leaves them. 52 % late in place of 88 in the same four rounds. Out, as it lost 85 pairs of other pages in one round, 646 of the slowed page in four, and on poor 178
  deliveries in three rounds where this way lost 122.
- **B+C** leaves them too, and lost no pair of other pages. Out, as it lost more of the slowed player's messages than today's way in each of eight rounds, whose page closed its server connection
  in all eight. On poor 309 deliveries were lacking in six rounds against 214.
- **An option, not tried:** the longest wait of 8 s and C only where the server can take over, since the loss it brings is over RTC alone.

**Rounds used for choosing or confirming**, to keep out of any counted round: slowed 66931 to 66934, 66941 to 66944, 66971 to 66974, 67001 to 67004; poor 66951 to 66953, 66981 to 66983,
67011 to 67013; mobile-like 66961 to 66963, 66991 to 66993.

## What could be deleted

**Measured on 2027-01-01 by an agent that built none of the ways**, in the comparison's own page (`plans/active/alm-edge-reliable-rtc-joint-trial.md`, branch
`claude/alm-resend-wait-trial`). It deleted for real, until `packages/shared`, `shared-web` and `shared-server` passed their type checks.

| Product lines against `main`, net                  | Today's way | O+     | M2+    | This way |
| -------------------------------------------------- | ----------- | ------ | ------ | -------- |
| As built, and with the modes of today's way kept   | 0           | +447   | +1,260 | +3,361   |
| With those modes given up, and what they need gone | −2,260      | −1,814 | −1,263 | −2,018   |

- **So this way lets 5,379 lines go if those modes are given up, and is then smaller than O+ and M2+, but not than today's way.** This page said 2,827, which was too low.
- **It needs four more small things to go** that O+ and M2+ do not: a best-effort send with a receipt, a receipted send with a fan-out limit or without a resend, a payload within
  1 KB of the largest, and a receipted send before the page knows its room. If one of them stays, this way ends near +1,100 (calculated), the largest of all.
- The −2,018 is calculated: the deletion was made on an earlier commit of this way. Whether the tests of the modes that stay are as green after the deletion was not proven.

The rest of this section was read and searched in the code before that. Its lines are a first count, and too low.

**With today's scope nothing goes: no file, no line, no test.** Each mode that stays on today's way runs the same relay code.

| What goes only when modes move to this way or are given up      | Product lines | It goes without                                                                                      |
| --------------------------------------------------------------- | ------------- | ---------------------------------------------------------------------------------------------------- |
| The relay's receipt rows and the ACKs it passes on              | 1,374         | subtree receipts, a latest value or relay order with a receipt, granted topics, browser-store queues |
| The relay's own resend to its children                          | 123           | the same, and hop receipts                                                                           |
| The sender's repair over the relays                             | 134           | a latest value or relay order with a receipt, granted topics, browser-store queues                   |
| Late children and alternate parents of hop and subtree receipts | 490           | hop and subtree receipts                                                                             |
| Gap requests that relays pass on                                | 706           | every send that the relays order, also without a receipt                                             |
| **Together**                                                    | **2,827**     | all of them. Of the tests, 15 files with 128 cases go and 12 files are rewritten                     |

The few sends of almost the largest payload, with a fan-out limit or without a resend need the first three rows too.

| Mode that stays on today's way over RTC | Who uses it                                                                                     |
| --------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Hop and subtree receipts                | No app. The public API and the black-box recipes can ask for them                               |
| An order that the relays keep           | No app over RTC. The public API, conformance scenarios                                          |
| A latest value with a receipt           | No app. The public API, one conformance scenario. Live channels use it, and may ask no receipt  |
| Granted topics                          | No app. The public API, conformance scenarios                                                   |
| A queue in the browser's store          | No app. The public API                                                                          |
| One owner                               | AR Eye Hunter's pickup claim. RTC refuses it and the server takes it, so it keeps nothing alive |

To delete today's way also takes a third release: tabs of the first one still send today's way and need relays that count.

**Rows of one receipted message** that are no longer written: 2 at the sender, 2 or 3 at each relay, and a work row for each link that an
ACK crosses. For a `volatile` message these are rows in memory. This way's own frames still cost each page they cross the
ordinary rows of a message.

**What it adds**, before the fixes of the last reviews: 3,190 product lines net. It is 3,341 now.

| Purpose                                             | Lines |
| --------------------------------------------------- | ----- |
| The two ends: ledgers, round trips, streams, frames | 1,669 |
| Joined confirmations                                | 308   |
| The ways of its frames                              | 300   |
| Saved messages                                      | 227   |
| Leaving                                             | 187   |
| Its task in the page's engine                       | 125   |
| What a copy's results say of its message            | 123   |
| Choice between the two ways                         | 75    |
| No quota for resends and confirmations              | 74    |
| Wiring, fault tooling, recipient modes              | 102   |
| Old tabs (reading is always on)                     | 0     |

Only about 20 of them fall away if this is the only way. Against today's way it does not pay for itself in lines under any choice above.

## How much there is to understand

A receipted room send over RTC. #1612 is today's way with bundled ACKs. M2 is #1612 with another resend, on trial in
`claude/alm-resend-wait-trial` (`65cd56dab`): when the sender's wait ends, a new message goes to the missing players alone, one
shortest way to each. Everything here is read from the code; the files and lines are counted.

|                                                     | Today                                                               | #1612                   | M2                                                                                          | This way                                                                                                                                                                                          |
| --------------------------------------------------- | ------------------------------------------------------------------- | ----------------------- | ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| States of a relay                                   | A receipt row with every child, widened or given a new parent later | Same                    | Same, and again for each resend                                                             | None. It may hold confirmations for up to 25 ms                                                                                                                                                   |
| States of the sender                                | A receipt row with attempts and the hops that completed             | Same                    | The same row; in memory the ids of its resends, its misses and a round trip for each player | Open, awaits hand-over, ended; each recipient owes or has confirmed                                                                                                                               |
| States of a receiver                                | Delivered, held, not subscribed, outside                            | Same                    | And "had it under another id"                                                               | The positions it has of each stream                                                                                                                                                               |
| Timers of receipts                                  | 3, of 2 s each                                                      | 4, with a 25 ms mark    | 4. The sender's wait is 500 ms to 8 s by the round trips, and 500 ms before it measured any | 7: resend 500 ms to 2 s by the round trips and 2 s before it measured any, refused 250 ms, shared resend 50 ms, end 8 s, hold 25 ms, gap ask 100 to 150 ms, join 25 ms. Two more when a page goes |
| Words on the wire                                   | The message, ACK, NACK                                              | And a bundle of ACKs    | And the id of the message that a resend stands for                                          | The copy and the confirmation, each with a form for more ways, and the joined frame                                                                                                               |
| Rows for receipts alone                             | Sender 2 or 3, each relay 2 or 3                                    | The same, fewer commits | The same at the sender, and a set at each relay for each resend                             | None, or 1 at the sender of a saved message                                                                                                                                                       |
| Who decides to send again                           | 4 places                                                            | 4 places                | The same 4                                                                                  | 1, the sender's ledger. A receiver can ask                                                                                                                                                        |
| Files for one lost message                          | 12, of 3,455 lines                                                  | 14, of 4,100            | 21, of 4,818                                                                                | 11, of 2,320                                                                                                                                                                                      |
| Product lines added and removed                     |                                                                     | 513 and 152             | 1,211 and 254                                                                               | 3,550 and 209                                                                                                                                                                                     |
| A link on the way that is open and loses everything | Takes every way                                                     | Same                    | Every resend takes the one way, so it may fail; not tested                                  | The second resend takes every way                                                                                                                                                                 |

The first three ways were counted by one list of files and this way by another, so the numbers compare roughly. Today's files serve other messages too.
On all four a full or opening channel is tried again every 50 ms.

All four share admission, the ordinary rows of a message, signing, the circuit breaker, forwarding and the hand-over to the server. This way replaces the
receipts and not the carrier under them, and it is a second receipt system: while both exist, a developer must know both. M2 keeps one for all modes.

**One lost message, today.** The sender's 2 s end; it plans a copy for the hops that may lead to the player; the relay sees a repeat,
sends its stored ACKs up again and passes the copy to the children that still owe; the player's ACK goes up through each relay's row;
the sender counts it. **This way.** The wait for the player ends, or the player asks; the sender sends a new copy to the player alone;
relays pass it on; the player states what it has; the sender marks it. **M2.** The sender's measured wait ends; it signs a new message for the missing
players; each relay on the way opens a receipt row for it; the player hands it on under the first id, or only confirms it; the ACK goes up through those rows; the sender counts it for the first message.

## Rulings it touches

**Kept as they are:** D56, D1440 and D532 (when and how the
server takes over, and a leaver it counts as outside).

**Narrowed here:** D1370, as the table above says.

**Amended for it:** D1340 and D1406, by [D1520](https://github.com/intact-software-systems/ar-eye-hunter/pull/1373), for saved messages.

**Would have to be amended if this way replaced today's**, because they describe receipts that relays keep or carry: D25,
D582, D587, D596, D601, D686, D756, D1126, D1161, D1215, D1218. Nothing of them changes in this pull request.

**Two updates for a new frame** (D1499 in #1612, and `docs/rallar-alm-upgrade-rule.md`): the first release only reads. This
build is such a release as long as the setting is off. A tab older than that takes the copy for a message of a type nobody
listens to. It never confirms, so the server brings it every message once the time over RTC is over,
and over `rtc` alone it gets none.

## Questions for the maintainer

- **The setting itself.** `AGENTS.md` asks for the maintainer's explicit approval of a new setting. It is described in the pull
  request, is off, and ships nothing until that is given.
- **Two changes to D1370**: the second resend takes every way, and a frame follows the new layout before the replaced one (D1510).
- **Players who left.** Over `rtc` alone a message that only misses them ends `failed` and names them, as today. Should it say that they left?
- **A topic that became granted** while pages stay connected: is "missing" right for a player who has not subscribed, where today's receipt leaves them out?
- **A sender that stood still.** Over RTC alone the time does not count, until the message's deadline; with a fallback carrier it does not count once (D1510). Today's way stretches both, by its own count of waits.
- **The modes that stay on today's way.** No app uses them over RTC. Only if they move or go can any of today's code go.
- **The bundle budget.** `browser/rallar.ts` measures 399.4 KiB and its limit is 390, as on `main`. So that check fails in this draft.
- None other yet. A server write that is added, moved or widened is not planned; if one turns out to be needed, that part
  stops and the question comes here.
