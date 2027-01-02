# Rallar Stage

One signed-in host runs a live show from a laptop. A big screen and up to 16 phones follow it, and they need no
account. The host puts a line on the big screen, asks the audience to vote, takes its questions, and invites one guest
at a time up on stage. Guests cheer.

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

## What people can do

- **Vote.** The host writes a question with two to four answers and can mark one as right. A guest can change the vote
  until the result comes. Before that the big screen shows only how many have voted, and no page but the host's gets a
  single vote or the right answer. The host's page shows the answers, marks the right one, and then shows the totals.
- **Ask.** While the host takes questions, each guest can have one at the host at a time. The host sees the name and
  puts the question on the big screen or removes it, and then the guest can ask the next one.
- **Come up on stage.** The host invites a guest who waits with a question, or anyone from the list of who is in the
  room. That guest's phone gets a field, and each line of up to 120 characters goes straight to the big screen and every
  phone. This lasts until the host takes the stage back. Two guests can have the same name. To invite the right one,
  let them ask a question and invite from there. The list leaves out the big screen, which it knows only by its name,
  **Big screen**. A guest with exactly that name can be invited after asking a question.
- **Cheer.** A clap, a heart or a star shows for two seconds on the big screen and every phone that the connections
  between the devices reach. **Hide cheers** hides them on that phone until its page is loaded again.

## How it uses the topics

| Topic                     | From and to                                  | Purpose        | Carrier                |
| ------------------------- | -------------------------------------------- | -------------- | ---------------------- |
| `room.granted.stage.show` | the host and the guest on stage, to everyone | `notification` | `rtc-with-ws-fallback` |
| `room.stage.to-host`      | a guest to the host's page                   | `command`      | the server             |
| `room.stage.cheers`       | everyone to everyone                         | `live`         | between the devices    |

### The show

Only the host, and a guest for as long as the host has invited that guest up, may send on `room.granted.stage.show`.

- **Its name gives it rights.** A topic whose name starts with `room.granted.` always needs rights (D1515), so the server
  needs no setting for it.
- **The host gives the rights.** The room belongs to the host's account. The host's page gives everyone `subscribe`,
  and `publish` only to itself and the guest on stage. A page subscribes as soon as it reads that right, and again after
  each time it was disconnected.
- **Every message of the host is the whole show.** It carries a revision that grows with each change. A follower takes a
  state only if it is newer, names this room and comes from the room's owner.
- **The host repeats it.** A granted topic does not send a missed message again after an absence. The host's page
  therefore sends the state at once after a change or an arrival, again after 0.5, 1, 2, 4 and 8 seconds, and then
  every 15 seconds. The close repeats are for a newcomer, who can subscribe only when the right has arrived. From
  **Join** to the line takes about 1.3 seconds on one computer with one guest connected at a time (median of 24
  joins).
- **Many changes go out together.** The page sends at most every 250 ms, so 16 votes in one second make a few
  messages and stay far from the limits of the server.

### Why the purpose is `notification`

A `live` value ends after 1 second, and a lost one is not sent again. That suits a position that changes many times a
second, but a line on the big screen can stand for minutes. A `notification` has 30 seconds to arrive, and between the
devices it is sent again, up to three times, until the follower's page confirms it. The server sends it to each
follower once: on a topic with rights it does not send a lost copy again. The next repeat by the host's page brings the
line then. A copy that arrives twice or late does no harm, because the follower compares the revision.

### A guest on stage

- **The host decides who it is.** The show names the guest and gives each time on stage a number of its own. The
  host's page compares the rights in the room with the show after every change, and at least every 15 seconds. A request
  that failed is therefore made again, also after a reload of the host's page.
- **A line goes straight to everyone.** The guest's phone sends it on the topic of the show, not through the host's page.
  It carries the number of this time on stage, and a number that grows with each line.
- **Every page decides by the show.** It shows a line only if the platform names the guest on stage as its sender, and
  only for this time on stage. That ends with the next state from the host. The right to send ends a little later,
  because the server and each device have to learn of it first.
- **Taking the stage back takes only `publish`.** The guest goes on following without a break.
- **The show is the confirmation here too.** The host's page hears the line like everyone else and puts it in the show,
  for whoever comes later. The phone sends the line again every 5 seconds until the show has it, and only then says "Your
  line is in the show".
- **Both may be away for a moment.** A guest who reloads or locks the phone is still on stage, with the line and the
  unsent text. The host's page says that the guest is away. While the host is away, lines still reach everyone who is
  there, and the phone says that it keeps the line for the host.

### Votes and questions

- **They go to the host alone.** A phone sends with `sendWs` and names the host's pages in the room as the only
  recipients. Every member may send on the topic, but no other phone gets the message.
- **The platform names the sender.** The server refuses a message whose sender is not the connection it came over. The
  host's page looks that sender up in the room and ignores the message when it is not a guest there. So a message names
  no guest, and a guest has one vote: the one sent last.
- **The show itself is the confirmation.** The receipt of a `command` says that the host's page got it, not that the
  page kept it. The host's page therefore saves the vote first and then lists its random id in the show. A phone that
  finds its own id says "Your vote is in". Nobody else knows whose id it is.
- **The phone keeps it until then.** It sends again every 5 seconds, and at once when the host or the phone comes back,
  without a new tap. A copy or an older one that comes late changes nothing, because each message carries a number that
  grows. One that comes after the result does not count. The phone then says so, and which earlier choice counted.
- **A reload loses nothing.** The host's page goes on with every vote and question that it confirmed. A phone keeps its
  own last vote and question in `sessionStorage`, so it still shows them after a reload of the same tab. In a new tab it
  shows neither. A new vote there replaces the one before it. A new question there waits until the host has shown or
  removed the one before it, and until then the phone says that the host takes one at a time.

### Cheers

They go between the devices only, and a lost one stays lost. From five pages in the room on, not every page is
connected to every other, and the pages in between pass a cheer on. A phone sends at most one every 400 ms: of faster
taps, the last one of each kind waits for its turn. A page shows at most 12 at once and ignores the rest, so nobody can
fill a screen. A phone without a connection to any other device neither sends nor gets any. Where the device asks for
less motion, they appear without moving.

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
