# Handing over to the missing recipients alone

A trial for measurement. The maintainer answered "Build the trial" on 2026-12-26 to that question alone. Nothing here is approved to ship.
It follows [the comparison of an earlier hand-over](alm-edge-reliable-rtc-early-handover.md), which found that a hand-over to the whole room
sends the server's copy to many recipients that already have the message.

**What it does.** When the RTC leg of a room send ends without every confirmation, the server gets the message for the recipients that have
not confirmed, and not for the whole room. The sender's own record of who confirmed decides.

## What had to change, and where

**The server did not change, nor any contract, and no database write is touched.** The server already takes a room message that names some
of the room's sessions:

- `toWsQueueBoxServerFrozenAudience` opens the receipt for exactly the sessions the message names, less its sender.
- `resolveALAdmittedRoomAudience` delivers to the named sessions the room still authorizes, so naming can narrow and never widen.

The change is in the sender's page:

| Where                                | What                                                                                                                              |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------- |
| `al-frozen-multicast-audience.ts`    | `toALMissingRecipientsMessage`: the message with its confirmed recipients taken off, without the proof that signed the whole list |
| `browser-rallar-message-dispatch.ts` | The hand-over builds the server's copy from what the message's handle says was confirmed                                          |
| `compute-al-delivery-lifecycle.ts`   | The final receipt joins both: whom RTC confirmed stays confirmed beside whom the server answers for                               |

The server's copy carries no publisher's proof. The proof signs the list of recipients, so the old one would be refused. The server
knows the sender by its own login, and it takes the proof off every copy it sends on already.

**The whole room is still named in four cases:** nobody has confirmed; the message is ordered on a track, since its positions belong to
its whole audience; it is a publication on a granted topic, which only its proof shows as granted; and a send resumed after a reload,
whose confirmations the new page does not know.

## The cases to watch

| Case                                                       | What happens                                                                                                                                  | Shown by  |
| ---------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| It confirmed to a relay, and not yet to the sender         | It is named, gets the server's copy as a duplicate, gives the application nothing twice, and confirms again to the server                     | Test      |
| It joined between the send and the hand-over               | As today: the list was fixed at the send, so neither way sends it the message                                                                 | Code read |
| It left, and others are missing too                        | As today: it is named, the server sends it nothing, and the message ends `expired` naming it                                                  | Code read |
| It left, and is the only one missing                       | The server sends nobody a copy. The message ends `expired`, naming it alone; the whole-room copy ends the same way, after a copy to everybody | Test      |
| A confirmation arrives while the hand-over is on its way   | It is not counted, as today. That recipient stays named and confirms to the server                                                            | Test      |
| The receiver still holds the RTC copy for want of its room | The two copies differ in whom they name; the message is given once                                                                            | Test      |
| The server never answers                                   | The message ends `failed` and keeps naming who confirmed and who did not. Today that end names nobody                                         | Test      |

**One case tells a wrong outcome that today does not.** If the only recipient named leaves between the server taking the message and
sending it on, the server records it as outside the audience. A receipt whose every recipient is outside stays open to its deadline, by
rule, since "nobody confirmed". For the whole room the others' confirmations complete it. So the sender hears `expired` where today it
hears `acknowledged`. The time for it is the few milliseconds the message waits in the server. A repair needs the server to know that others
confirmed, which is a change of the contract, so it is not built.
