# ALM: two tabs of one session, the socket and the durable owner on one page

This is queue item 36 of `plans/active/alm-v1-production-readiness.md`. It is a design. Ruled on 2026-12-05: "Fix for
1.0, design first (Recommended)"; both rulings are copied under that queue item as shown. Nothing is built before the
maintainer answers section 7.

The code was read on `main` at `3b577a639`. The behaviour was run by draft #1067
(`tests/playwright/rallar-black-box/full-stack-two-page-session.spec.ts`, head `b6fe51444`) on `main` at `47f383b51`.

- **[run]** means #1067's test observed it; the step is named.
- **[read]** means the code was read and nothing was run; the file and line are given.

## 1. Recommendation

**A1: being replaced ends the connect.** When the server closes a page's socket as `connection-replaced`, that page's
connect ends the way `rallar.disconnect()` ends it: its runtimes stop and its durable-owner lock is released. The page
that took the socket was already waiting for the lock, is granted it, and sends what the first page left.

- The server already decides which page is live: the newest connect. A1 makes the browser agree, so the socket and the
  owner are on one page by construction, and no page is ever an owner without a socket.
- It adds no new state. The hand-over is the one a disconnect beside a waiting tab already makes. A connect's ownership
  still turns true at most once and never back, the rule the work engine, the checkpoint and the page-lifecycle flush
  are written to.
- It changes no stored row, no cross-tab message and no wire field, so two builds side by side behave as today.
- What it gives up: a replaced page can no longer send. Its sends are refused at the call, at once, where today they
  wait 15 s and expire. The API reference promises more than that today (section 7, question 2).

Built in two slices (section 6). Slice 1 turns #1067's observed steps into required ones.

## 2. What `main` does today

One browser, two pages of one session, a receiver in another browser context. Each line is a step of #1067's test.

- **[run]** "the second page restores the first page's session".
- **[run]** "alone, the first page holds the socket and the durable-owner lock", and "alone, the first page's durable
  ws send is submitted, received and acknowledged" (78 ms, one attempt, `sent`).
- **[run]** "the second connect takes the socket, and the first page's closes as connection-replaced".
  **[read]** The server keeps one socket per session id and closes the earlier one
  (`packages/shared/websocket/json-web-socket-server.ts:187-190`).
- **[run]** "the first page does not reconnect, 8 s later or after the sends". **[read]** The client turns reconnect off
  on that close (`packages/shared/websocket/ws-client-reconnect.ts:60-65`).
- **[run]** "the durable-owner lock stays with the first page, the page without the socket". **[read]** The lock is
  requested once per connect and released only when the connect ends
  (`packages/shared-web/browser/al-runtime/browser-al-durable-work-claim.ts:50-65`;
  `packages/shared-web/browser/connection/browser-transport-runtime.ts:269, 352, 483`). A socket close ends no connect.
- **[run]** "beside the second page, the first page's durable ws send answers not-ready and expires", and "the second
  page's durable ws send answers not-ready and expires as well" (one attempt each, `expired` after 14 977 ms and
  14 976 ms). **[read]** Only the owner drains the durable lane, and its WS submission answers `not-ready` while its
  socket is not open (`packages/shared/services/ws-queue-box-client-service.ts:804-819`).
- **[run]** "the receiver gets only the send made while the first page was alone".

Read, not run:

- **[read]** If the second page then closes, the first page is still the owner, still has no socket and still does not
  reconnect, so its durable sends stay dead until a reload. If the first page closes, the second takes over and works.
- **[read]** The same split is met by one page alone when one session's credentials are in two browser profiles: each
  profile has its own lock, the replaced page stays owner in its profile, and its durable sends expire. The black-box
  runner launches agent pages with a session ticket (`apps/rallar-black-box/src/browser-agent-launch-service.ts:108-109`).
- Not covered by #1067: a volatile send, an RTC send, three pages, a browser without the Locks API.

## 3. Who meets it

What is lost is a send on the **durable lane**: a channel that declares `local-outbox` or `local-inbox`
(`packages/shared/al-contracts/al-policy.ts:446-451`). Every channel purpose defaults to `volatile`
(`packages/shared/al-contracts/resolve-al-channel-send-defaults.ts:29-41`).

- **Relic Hunters: yes, every second tab.** [read]
  - It never sets the storage kind, so the session is in `localStorage` (`packages/shared/api/auth.ts:7`) and is
    restored at start (`apps/relic-hunters-v1/src/game/relic-hunters-runtime.ts:211`).
  - A second tab: nothing in the app opens one. It is the player opening the game again.
  - What it loses: no channel declares a durable lane. Commands are `local-checkpoint`
    (`apps/relic-hunters-v1/src/game/send-relic-ws-command.ts:34`), which each page sends itself; the lock only
    decides whether the page saves them. The new tab's commands go out, unsaved; the old tab has no socket and sends
    nothing.
- **AR Eye Hunter: not by default.** [read]
  - The session is in `sessionStorage` unless `VITE_RALLAR_AUTH_STORAGE=local`
    (`apps/ar-eye-hunter-v1/src/main.tsx:21-24`). A new tab starts signed out, and a second sign-in is another
    session. A guest session is in memory and never shared.
  - A tab the browser duplicates copies `sessionStorage` (browser behaviour, not run), and then takes the socket from
    the original.
  - A second tab: nothing in the app opens one. No channel declares a durable lane.
- **Black-box app: yes.** [run], #1067's first step.
  - `localStorage` by default (`packages/shared-test/rallar-bb-test/client-defaults.ts:41`). Agent pages the runner
    launches with a ticket use `sessionStorage`.
  - A second tab: an operator's second tab of the runner.
  - What it loses: every recipe and manual send that declares `local-outbox`, from either tab. This is where #1067
    saw it.

So the full failure is met today by the black-box app and by any application that declares a durable lane. Both games
meet the part every candidate keeps: the older tab has no socket.

## 4. The candidates

In every candidate one of the two tabs has no socket and receives nothing over WS. They differ in which tab that is,
and in what that tab can still do.

Each candidate answers the same six risks: replacements going back and forth; a tab closing mid-send; durable work
in flight at the hand-over; receipts and settlements across tabs; the RTC peers each tab holds; two builds side by
side.

### A1. Being replaced ends the connect (recommended)

- **What changes:** the connect listens for its socket's close with code 1000 and reason `connection-replaced`, and
  ends itself by the path `shutdown()` already is: runtimes stop, then the lock is released
  (`browser-transport-runtime.ts:328-353`). After that a send is refused at the call (`:146-149`), as after any
  disconnect. The application already hears the close with its reason on `rallar.ws.onLifecycle`.
- **Owner files:** `packages/shared-web/browser/connection/browser-transport-runtime.ts`. Two special cases for a
  replaced tab that keeps living become unreachable and are deleted after each is read:
  `browser/messages/topic-subscription/browser-topic-subscriptions.ts:108` and
  `browser/connection/server-clock/start-default-browser-server-clock-session.ts:77`. Nothing in `packages/shared/alm`
  and nothing on the server.
- **Risks:**
  - Back and forth: none from the runtime. Nothing in shared-web connects by itself: there is one call
    (`browser/session/rallar-startup-controller.ts:64`), made by the application. An application that calls `start`
    again on its own after a drop would take the socket back, each time with a consistent hand-over. Slice 1 reads
    both games for that.
  - A tab closing mid-send: today's close hand-over. The row waits out its lease, at most 16.6 s, and the receiver
    deduplicates by msgId.
  - In flight at the hand-over: the disconnect hand-over. The batch in flight is not awaited and leases keep each row
    once (`browser-transport-runtime.ts:350-352`). It now also happens at every replacement.
  - Across tabs: the replaced page's channel closes with its claim, so it hears no settlement for what the new owner
    sends. Slice 1 reads what its open handles then report.
  - RTC peers: they stop with the connect. Today the replaced page keeps them with no signalling.
  - Two builds: no row, channel or wire change. An old-build page that is replaced keeps the lock, as today, until it
    closes.
- **How #1067 reads after it:** the lock is read on the second page from both pages; the second page's durable send is
  acknowledged; the first page's send is refused at the call; the receiver gets the first page's alone send and the
  second page's send; neither page shows a second `connected`.

### A2. The replaced tab yields the lock and stays a waiting tab

- **What changes:** on that close the claim releases the lock and asks again behind the new tab. The page keeps its
  runtimes, admits durable sends, announces them, and reads their settlements over the cross-tab channel. This is the
  model the API reference describes (`docs/rallar-api-reference.md:1646-1653`).
- **Owner files:** seven, four of them shared code the server also runs. `browser-al-durable-work-claim.ts`, and every
  reader of "ownership never turns back": `packages/shared/alm/work/al-durable-work-ownership.ts:21-23`,
  `al-work-engine-membership.ts:36-44, 86-92`, `al-work-handler.ts:366-373`,
  `packages/shared/alm/checkpoint/al-checkpoint.ts:92, 105-120`,
  `browser/al-runtime/browser-page-lifecycle-flush.ts:41-61`. It also needs the reverse rule in
  `ws-client-reconnect.ts`: a waiting tab that is granted the lock while its socket is closed as replaced must
  reconnect, or the defect returns when the live tab closes.
- **Risks:**
  - Back and forth: none. The page still counts as connected, as today.
  - A tab closing mid-send: as A1.
  - In flight at the hand-over: **a new state.** The yielding runtimes stay alive beside the new owner. The new owner
    restores a checkpoint whose rows the yielding page still holds in memory, so two live runtimes hold one message.
  - Across tabs: the designed use. Both tabs' handles settle.
  - RTC peers: kept by a page with no signalling. Not run.
  - Two builds: as A1.
- **How #1067 reads after it:** the lock moves to the second page; both pages' durable sends are acknowledged.

### B. The owner keeps or retakes the socket; later pages send through it

- **What changes:** the client reconnects after `connection-replaced` when its claim owns the work
  (`ws-client-reconnect.ts:60-65`), or a later page opens no socket while another tab holds the lock and opens one at
  its takeover (`browser-transport-runtime.ts`, the connect's order).
- **Risks:**
  - Back and forth: **endless** when one session is in two browser profiles. Each page owns under its own lock and
    each retakes; the lock cannot tell them apart, so a guard must come from somewhere else.
  - **The tab the user just opened has no socket:** no subscriptions, and it receives nothing.
  - A tab closing mid-send, and in flight at the hand-over: as today; the owner does not change.
  - Across tabs: the second page is a waiting tab, and the relays work as designed.
  - RTC peers: the owner keeps its own; the later page's are lost with its socket. Not run.
  - Two builds: an old-build owner never retakes, as today.
- **How #1067 reads after it:** the first page takes the socket back and the second page's closes; the lock stays on
  the first page; both pages' durable sends are acknowledged. This is what
  `packages/shared-test/rallar-bb-test/docs/schema-and-capabilities.md:1284-1285` says today.

### C. The owner sends through whichever page holds the socket

- **What changes:** a new body on the cross-tab channel carries the owner's frames to the page with the socket, which
  writes frames it did not admit (`browser/al-runtime/browser-al-session-channel.ts`, version 2 to 3;
  `ws-queue-box-client-service.ts:804-819`). Receipts need nothing new: whichever tab hears one admits it
  (`packages/shared/alm/outbound/al-outbound-message-runtime.ts:977-1001`).
- **Risks:**
  - Back and forth: none.
  - A tab closing mid-send: **new.** A frame posted to the channel and never written; nothing tells the owner.
  - In flight at the hand-over: none; the owner does not change.
  - Across tabs: receipts already cross; the submit half is a new protocol between tabs, the largest change here.
  - RTC peers: unchanged. Not run.
  - Two builds: **the version bump makes two builds ignore every cross-tab message**, today's `committed` and
    `settlement` too.
- **How #1067 reads after it:** the socket and the lock stay on different pages; both pages' durable sends are
  acknowledged.

## 5. Database writes

No candidate adds, moves or widens a database write on an incoming path. None changes server code or a server store:
the server still sees one socket per session and the same frames. In the browser, each candidate writes only the rows
the durable lanes already write to the page's own IndexedDB store, by the handlers that write them today; A1's
hand-over writes what a disconnect's hand-over writes.

One alternative would, and is not a candidate: the server keeping several sockets per session. It changes whom the
server counts as a session's connection, which the receipt record's confirmation row is keyed by. If it is wanted, it
is a question in the rule's words before anything is designed.

## 6. Slices

Each slice is test first. Slice 1 starts from #1067's branch, so the test and the fix land together or in that order.

1. **A replaced page's connect ends, and the page that took the socket owns the work.**
   - Red first, in #1067's spec, as requirements and no longer "observed": the lock is on the second page; the second
     page's durable `ws` send is acknowledged; the first page's send is refused at the call; neither page connects
     again within 8 s.
   - A unit test of the transport runtime: a close with 1000 and `connection-replaced` stops the runtimes and then
     releases the claim; any other close releases nothing.
   - Read first, each stated in the pull request: what an open handle on the replaced page reports; whether Relic or
     AR Eye calls `start` again on its own; each of the two special cases before it is deleted.
   - Validation: the spec; `packages/shared-web` typecheck; the public API snapshots (no change expected); the bundle
     measure; the ALM lane's `smoke` scope over `ws` and `rtc`.
2. **What the replaced page left, and the documents.**
   - A test that the first page admits durable sends while the second connects: the receiver's application gets each
     once, and the second page's handles settle.
   - A test of one session in two browser contexts: the replaced page's connect ends there too.
   - The API reference (`:1646-1657`), `packages/shared-web/browser/README.md:236-266` and
     `schema-and-capabilities.md:1284-1285` say what is built. The limits page gets an entry only if question 2 asks for one.

After that, by ruling only: A2, if the replaced tab should keep sending.

## 7. Questions for the maintainer

Put one at a time; the recommended option is first.

1. **Which design.** "With two tabs of one session open, the newer tab has the socket and the older tab keeps the
   durable-owner lock, so durable ws sends from both expire (#1067). How should the socket and the owner be kept on
   one page?"
   - "End the replaced tab's connect (Recommended)": the newer tab becomes the owner at once and sends what the older
     tab left; the older tab is disconnected and its sends are refused at the call. One browser file; no new state, no
     row, channel or wire change.
   - "Replaced tab stays a waiting tab": the older tab hands the lock over but keeps admitting durable sends, which the
     newer tab sends. It is what the API reference describes. Ownership must become reversible in four shared files
     and two browser files, and a checkpoint is restored while the page that wrote it still holds its rows.
   - "Owner tab retakes the socket": the older tab reconnects and the newer tab loses its socket. Small, but the tab
     the user just opened receives nothing, and one session in two browser profiles replaces itself without end.
   - "Owner sends through the other tab": the lock and the socket stay apart and frames cross tabs. A new protocol
     between tabs, and two builds stop hearing each other.
2. **The promise in the API reference**, if question 1 is answered as recommended. "The API reference says a tab with
   no socket still sends durable messages through the owner (docs/rallar-api-reference.md:1646-1653). Ending the
   replaced tab's connect removes that for a replaced tab. What happens to the promise?"
   - "Reword the reference with the build (Recommended)": it says a replaced tab is disconnected and what it had
     admitted is sent by the tab that replaced it.
   - "Reword, and state it on the limits page": the same, plus an entry that a replaced tab cannot send.
   - "Reword now, waiting tab on the backlog": the same rewording, and the waiting-tab design is recorded in
     `plans/backlog.md` for after 1.0.
3. **What the application is told**, if question 1 is answered as recommended. "How does an application learn that its
   tab was replaced?"
   - "The close event it already gets (Recommended)": `rallar.ws.onLifecycle` already delivers the close with code 1000
     and reason `connection-replaced`. No public type changes.
   - "A typed state": a named state on the public surface, so a game can show "open in another tab" without matching a
     reason string. It changes the public API snapshots and the bundle measure.
4. **Where #1067's test runs.** "#1067 adds its spec to `test:rallar:full-stack:memory`, which puts it in the
   `e2e-app` lane and adds about 30 s there. Where should it run?"
   - "In the e2e-app lane (Recommended)": the fix's requirement is then gated on every ready pull request.
   - "Manual suite until the fix lands": registered in `tests/manual-suites.json` now, moved into the lane by slice 1.
