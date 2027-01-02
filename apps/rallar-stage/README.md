# Rallar Stage

One signed-in host runs a live show from a laptop. A big screen and up to 16 phones follow it, and they need no
account. This first part lets people join and lets the host put a line on the big screen.

Rallar Stage runs on your own computer only. It is not deployed, and the granted topics it uses are
[preview](../../docs/rallar-alm-guide.md#preview-capabilities).

## Run it

Use two terminals in the root of the repository:

```sh
npm run start:rallar -w rallar-stage
npm run dev -w rallar-stage
```

Open <http://127.0.0.1:5581>, create an account and open a show. The server keeps everything in memory, so a restart
ends every show and removes every account. The page answers on this computer only, so to try a guest, open the link for
guests in a private window or another browser.

One browser holds one place in a show. The big screen may run in the host's browser, but a guest in that same browser
would take the big screen's place.

Open the big screen before the guests join, since no place is kept for it. **Open the big screen** opens a window of its
own, to move to the big screen. Rallar disconnects a page that is hidden, so keep the host's page in sight too. A browser
that blocks the window opens a tab instead, and the host is away until the host's page is in sight again.

## How it uses the topic

The show is one topic, `room.granted.stage.show`, that only the host may send on.

- **The server declares it.** `scripts/start-rallar.ts` names it in `RALLAR_GRANTED_WS_TOPICS_JSON` for the local
  server. Without that declaration every send is refused.
- **The host gives the rights.** The room belongs to the host's account. The host's page gives itself `publish` and
  each newcomer `subscribe`, never both. A follower subscribes as soon as its page reads that right, and again after
  each time it was disconnected.
- **Every message is the whole show.** It carries a revision that grows with each change. A follower takes a state only
  if it is newer, names this room and comes from the room's owner.
- **The host repeats it.** A granted topic does not send a missed message again after an absence. The host's page
  therefore sends the state at once after a change or an arrival, again after 0.5, 1, 2, 4 and 8 seconds, and then
  every 15 seconds. The close repeats are for a newcomer, who can subscribe only when the right has arrived. From
  **Join** to the line takes about 1.6 seconds on one computer, and an even repeat every 0.5 seconds was no faster
  (median of 24 joins each: 1.5 and 1.6 seconds).
- **It sends with `rtc-with-ws-fallback`.**

### Why the purpose is `notification`

A `live` value is best effort: it ends after 1 second, and a lost one is not sent again. That suits a position that
changes many times a second. A line on the big screen can stand for minutes, so a lost one would be missed. A
`notification` is sent at least once and has 30 seconds to arrive. A copy that arrives twice or late does no harm,
because the follower compares the revision.

## The room

- It is private and not listed, and takes 18: the host, the big screen and 16 guests.
- Guests enter by an invitation that the server ends after 15 minutes. A new one replaces the one before it at once.
  The host's page renews it every 10 minutes, and the code on the big screen follows with the next message. Someone
  who scanned the old code but has not joined yet is asked to scan again.
- The message carries the invitation, so every follower can read the link, as everyone who sees the big screen can.
- A place lasts 4 hours and then asks for a new scan. Until then nothing frees it: a guest cannot leave, and the host
  cannot remove one. A guest who closes the page keeps the place.
- Ending the show closes the room. A room that nobody is in for 24 hours closes too. The server removes a closed room
  after 7 days.
- The host's browser keeps a copy of the show until it ends. A reload goes on from it, but another computer cannot.

## Test it

```sh
npx vitest run packages/tests/rallar-stage
npm run test:browser -w rallar-stage
```

The browser tests start both programs themselves, so stop your own first. No CI workflow runs them
(`tests/manual-suites.json`).
