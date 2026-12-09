# ALM decisions, D852 to later

Part of the ALM decision record. The index, with every id's title and status, is [`docs/decisions/alm.md`](../alm.md); the format and the rule are in [the README](../README.md).

### D852

- Date: 2026-11-29
- Status: In force
- Question: What does a server-lost close do after a clean close of the same connection?
- Options: in the record below, where the source lists them.
- Decision: "Already closed = no-op (Recommended)". The disconnect that finds its generation already
  closed completes as a no-op, inside AppInbox; only that command's compute step changes.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "Presence slice 3 (R3)", lines 4953 to 4960; #975.

Record, verbatim from the source:

> - **Presence slice 3 (R3), 2026-11-29.** Q-A: "Keep 90 s, add a clause (Recommended)". Q-B: "Yes,
>   close it anyway (Recommended)". Section 7 has both. A server-lost close after a clean close of the
>   same connection, which failed as an idempotency conflict: "Already closed = no-op (Recommended)";
>   the disconnect that finds its generation already closed completes as a no-op, inside AppInbox,
>   and only that command's compute step changes (#975). Whether a room presence row ended by a lost
>   server's close records why it ended, when every room row a socket close ended read `closed`:
>   "Carry the reason (Recommended)"; the room cleanup records the close's reason, so a lost
>   server's rows read `server-lost` and a clean close's `socket-closed` (#987). In pull request B, as the body of #987 quotes the answers, with no question text or other option: Q-B "Yes, close it anyway"; Q-A "Keep 90 s, add a clause" (slice 4); the 90 s figure, "Detection bound": kept as lease + lapse margin + poll at most 90 s, worded as found and enqueued, with slice 4's contract saying the closes then run at cleanup throughput; a second close of one generation, "First instant stands", which leaves a gap its body states as a limit; and the room close reason, "Carry the reason".

### D853

- Date: 2026-11-29
- Status: In force
- Question: Does a room presence row ended by a lost server's close record why it ended?
- Options: in the record below, where the source lists them.
- Decision: "Carry the reason (Recommended)"; "First instant stands". The room cleanup records the
  close's reason (`server-lost` or `socket-closed`); a second close of one generation keeps the first
  instant, a gap stated as a limit.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "Presence slice 3 (R3)", lines 4953 to 4960; #987.

Record, verbatim from the source:

> - **Presence slice 3 (R3), 2026-11-29.** Q-A: "Keep 90 s, add a clause (Recommended)". Q-B: "Yes,
>   close it anyway (Recommended)". Section 7 has both. A server-lost close after a clean close of the
>   same connection, which failed as an idempotency conflict: "Already closed = no-op (Recommended)";
>   the disconnect that finds its generation already closed completes as a no-op, inside AppInbox,
>   and only that command's compute step changes (#975). Whether a room presence row ended by a lost
>   server's close records why it ended, when every room row a socket close ended read `closed`:
>   "Carry the reason (Recommended)"; the room cleanup records the close's reason, so a lost
>   server's rows read `server-lost` and a clean close's `socket-closed` (#987). In pull request B, as the body of #987 quotes the answers, with no question text or other option: Q-B "Yes, close it anyway"; Q-A "Keep 90 s, add a clause" (slice 4); the 90 s figure, "Detection bound": kept as lease + lapse margin + poll at most 90 s, worded as found and enqueued, with slice 4's contract saying the closes then run at cleanup throughput; a second close of one generation, "First instant stands", which leaves a gap its body states as a limit; and the room close reason, "Carry the reason".

### D854

- Date: 2026-11-29
- Status: In force
- Question: Presence slice 4 (R3): does a process also fence itself on a local deadline?
- Options: in the record below, where the source lists them.
- Decision: "Fence on the local deadline too (Recommended)". A timer per process fences it, with the
  same shutdown and 1012 close, when its own clock passes its last answered renewal's send time plus
  the lease.
- Reason, as the question or the chosen option gives it: That is never later than the database's
  expiry, so it fences before a survivor closes its sockets; no new constant, no database write.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "Presence slice 4 (R3)", lines 4961 to 4976; #1004.

Record, verbatim from the source:

> - **Presence slice 4 (R3), 2026-11-29.** The question, word for word: "R3 slice 4, the fence. A
>   process fences itself today only when the database answers that its lease is lost. The suspension
>   recipe passes on main: on resume the overdue renewal is refused, and 55 ms later the process has
>   stopped its workers, closed its sockets with 1012 and exited. It never fences when a renewal gets
>   no answer: one in flight when the process was suspended (up to one 10 s heartbeat of serving), or
>   a database partition, where the renewal can hang with no statement timeout while survivors have
>   already closed its sessions. Should the process also fence itself on a local deadline: its last
>   answered renewal's send time plus the 30 s lease, by its own monotonic clock?" Options: "Fence on
>   the local deadline too (Recommended)": "A timer per process fences it, with the same shutdown and
>   1012 close, when its own clock passes its last answered renewal's send time plus the lease,
>   answered or not. That is never later than the database's expiry, so it fences before a survivor
>   closes its sockets. No new constant, no database write. A renewal slower than 30 s fences a live
>   process."; "Keep the database's answer only": "No code change. The contract states the limit: a
>   process whose renewal gets no answer keeps serving its open sockets after survivors have closed
>   their presence, for up to one heartbeat (10 s) after a suspension, or for as long as a partition
>   makes the renewal hang." Answer: "Fence on the local deadline too (Recommended)" (#1004).

### D855

- Date: 2026-11-29
- Status: In force
- Question: How is a receiver's `delivered` confirmation for a message it completed without a delivery
  corrected (R20)?
- Options: as asked, in [the AppInbox direct-write registry](../../app-inbox-direct-write-registry.md), entry `alm-inbound-admission`.
- Decision: "Fix it on the second path". Rewrite the owner row's `deliveredLocally` in the same direct
  transaction that completes the message without a delivery, as part of the second write path (queue
  item 17).
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "The ordered-drop follow-up (R20), 2026-11-29", lines 4983 to 4990.

### D856

- Date: 2026-11-29
- Status: In force
- Question: Is a live message id admitted again when it names another dedup key?
- Options: in the record below, where the source lists them.
- Decision: "No: pin it, then refuse (Recommended)". The WS server answers such a copy as a duplicate
  of the live id whatever key it names.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "The caps (S7), a live message id admitted again", lines 5021 to 5037; #1018.

Record, verbatim from the source:

> - **The caps (S7), a live message id admitted again under another dedup key, 2026-11-29.** Asked by
>   the maintainer's other session and recorded in its comment on #976 at 12:50 UTC: "Server caps
>   (S7), the one finding #976 still marks 'not ruled'; your AppInbox, R21 and R22 rulings of this
>   afternoon are already recorded there and are not asked again. Found by the review of #964: a
>   second copy of a live message id is admitted again when it names another `semanticKey`, or
>   `msg-id+sender` dedup after `msg-id`. It replaces the envelope row and moves its expiry. #964's
>   ledger charges every such copy, so the 4 MiB bound holds. I have not checked whether recipients
>   are handed the copy twice. Is that re-admission wanted?" Options: "No: pin it, then refuse
>   (Recommended)": "A slice of the caps work: first a red test that pins the re-admission and what a
>   recipient receives, then the WS server answers such a copy as a duplicate of the live id whatever
>   key it names. Design first; any change to what the inbound store writes is put to you in the
>   rule's words, with an AppInbox option."; "Keep it, state the limit": "No change. The limits page
>   says a message id is deduplicated per dedup key only, so a sender can have one id admitted again
>   under another key and move its expiry; the caps ledger charges each copy."; "Pin it only, ask
>   again": "Write the test that shows what a recipient and the stores see of the second copy, change
>   nothing, and bring this question back with that evidence." Answer: "No: pin it, then refuse
>   (Recommended)" (S7, queue item 10).

### D857

- Date: 2026-11-29
- Status: In force
- Question: R22 question 1: is a principal key notice built for a room-less principal broadcast of
  8,000 bytes or more?
- Options: in the record below, where the source lists them.
- Decision: "Fold into the no-stored-row arm (Recommended)". No principal key notice is built; the
  first answer, "Cover it here", rested on a wrong premise (a client's room-less principal broadcast
  is refused at admission).
- Reason, as the question or the chosen option gives it: Nothing a client sends can use it, and the
  server's own principal publication has no stored message to read.
- Code and tests:
  `packages/shared/services/ws-queue-box-server/scope/to-ws-queue-box-server-scope-authorization.ts`
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "The large room unicast's fix (R22), question 1 corrected", lines 5068
  to 5080; #984.

Record, verbatim from the source:

> - **The large room unicast's fix (R22), question 1 corrected, 2026-11-29.** The premise of question
>   1 was wrong, and it was the session's, not the maintainer's: a client's broadcast to a
>   principal's sessions that names no room is not lost, it is refused at admission with a NACK
>   (`packages/shared/services/ws-queue-box-server/scope/to-ws-queue-box-server-scope-authorization.ts`,
>   "addresses a principal without the room it is addressed in"), so no stored message exists for a
>   principal key to read; only the server's own principal publication reaches that arm of the
>   encoder. Asked again with that evidence, "What replaces 'Cover it here'?", with the options
>   "Fold into the no-stored-row arm (Recommended)", "Build the key anyway" and "Admit room-less
>   principal sends": "Fold into the no-stored-row arm (Recommended)". That option read: "No
>   principal key notice is built: nothing a client sends can use it, and the server's own principal
>   publication has no stored message to read. It joins the arm you already ruled 'Pin it here, then
>   design', and the README restatement corrects limit 11, which today reads as if a client could
>   send to a principal's sessions with no room." (R22, queue item 16).

### D858

- Date: 2026-11-29
- Status: In force
- Question: How does a large server or handler publication with no stored row cross processes?
- Options: in the record below, where the source lists them.
- Decision: "Fragments, no write (Recommended)". A live-only publication with no stored row, from
  8,000 bytes to 256 KiB, is split by the PostgreSQL notice transport and reassembled on each process;
  a lost fragment loses the message, as a lost NOTIFY does.
- Reason, as the question or the chosen option gives it: No database write; it travels as a server
  room snapshot already does.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "The large room unicast's fix (R22), the arm with no stored row", lines
  5081 to 5091; #984.

Record, verbatim from the source:

> - **The large room unicast's fix (R22), the arm with no stored row, 2026-11-29.** After its pin: on
>   a server with a live publication a durable CRDT catch-up response of 9,000 characters reaches
>   nobody, not even its requester on the handling process, while a small one arrives; the server's
>   own `publish` of that size is told `failed`. Asked "How should a large server or handler
>   publication cross processes?", with the options "Fragments, no write (Recommended)", "Outbox for
>   the CRDT reply" and "State it as a limit": "Fragments, no write (Recommended)". That option read:
>   "A live-only publication with no stored row, from 8,000 bytes to 256 KiB, is split by the
>   PostgreSQL notice transport and reassembled on each process, as a server room snapshot already
>   travels. No database write. A lost fragment loses the message, as a lost NOTIFY does. Cost: one
>   NOTIFY per 5,500 bytes to every process, 12 for a 64 KiB response. Meets queue-pubsub and
>   api-v1's notice transport; built in #984 test first." (R22, queue item 16).

### D859

- Date: 2026-11-29
- Status: In force
- Question: How is the cost of a large server reply fanned out to every process handled?
- Options: in the record below, where the source lists them.
- Decision: "Local first for a server reply (Recommended)". A server or handler unicast with no stored
  row is written to its addressee's socket on the publishing process when it is open and authorized
  there, and then no notice is published.
- Reason, as the question or the chosen option gives it: Only an addressee on another process costs
  the notice or its fragments.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "The large room unicast's fix (R22), what a server reply costs", lines
  5092 to 5102; #984.

Record, verbatim from the source:

> - **The large room unicast's fix (R22), what a server reply costs, 2026-11-29.** Found by the
>   second review of #984: a large server reply (the CRDT catch-up response) is fanned out to every
>   process as up to 24 NOTIFYs although its requester usually sits on the process that wrote it, and
>   one session may send 20 requests a second, so it can drive about 480 NOTIFYs a second across the
>   cluster. Asked "How should that cost be handled?", with the options "Local first for a server
>   reply (Recommended)", "State the cost as a limit" and "Cap fragmented publications": "Local
>   first for a server reply (Recommended)". That option read: "A server or handler unicast with no
>   stored row is written to its addressee's socket on the publishing process when it is open and
>   authorized there, and then no notice is published at all, small or large. Only an addressee on
>   another process costs the notice or its fragments. A change in the router's live publication
>   (allowed now that #977 has merged), test first, in #984." (R22, queue item 16).

### D860

- Date: 2026-11-29
- Status: In force
- Question: What does local first do when the socket written is not the session's current connection?
- Options: in the record below, where the source lists them.
- Decision: "Guard it as RTC does (Recommended)"; "Database read, as built (Recommended)". After the
  local write, read whether the socket is the session's current connection, with a fresh database read
  (`readCurrentSnapshot`); publish the notice when it is not current or the local write failed.
- Reason, as the question or the chosen option gives it: A stale cache entry would answer "current"
  for the old socket and lose the reply again.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "The large room unicast's fix (R22), local first and a stale socket" and
  "which snapshot the guard reads", lines 5103 to 5123; #984.

Record, verbatim from the source:

> - **The large room unicast's fix (R22), local first and a stale socket, 2026-11-29.** Found by the
>   final review of #984: the local write accepts any open, authorized socket, so when a session has
>   reconnected to another process and its old socket is not yet reaped, the reply is written to the
>   dead socket and nothing is published; `main` publishes first and delivers it. RTC signalling
>   already guards this with a currentness read of the client snapshot. Asked "What should local
>   first do?", with the options "Guard it as RTC does (Recommended)", "Drop local first" and "State
>   it as a limit": "Guard it as RTC does (Recommended)". That option read: "After the local write,
>   read whether the socket written is the session's current connection (the client snapshot read
>   RTC signalling's relay already makes, a read, no write). Publish the notice when it is not
>   current or when the local write failed. Cost: one snapshot read for each reply written locally.
>   Test first, in #984." (R22, queue item 16).
> - **The large room unicast's fix (R22), which snapshot the guard reads, 2026-11-29.** Found by the
>   review of the guard: the ruling named the client snapshot read RTC's relay makes, a cache with a
>   60 s TTL, and the build reads the database instead, because a stale cache entry would answer
>   "current" for the old socket and lose the reply again; the cost is one PostgreSQL query per
>   server reply written locally. Asked "Which read should the guard use?", with the options
>   "Database read, as built (Recommended)" and "Cached read, as the relay": "Database read, as built
>   (Recommended)". That option read: "Keep `readCurrentSnapshot`: fresh, so a reconnect committed
>   elsewhere is seen. One query per reply written here, awaited before `publish` returns. A test
>   pins which read api-v1 composes, and the README names the cost. The relay's own cached read gets
>   its own follow-up." (R22, queue item 16).

### D861

- Date: 2026-11-29
- Status: In force
- Question: May the live-id refusal change the inbound store's rows and write the `WS_OUTBOX` receipt
  row for a refused receipted copy?
- Options: as asked, in [the AppInbox direct-write registry](../../app-inbox-direct-write-registry.md), entry `alm-inbound-admission`.
- Decision: "Approve it (Recommended)". Both writes approved.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "The caps (S7), the live-id refusal's design, 2026-11-29", lines 5135 to
  5142; #994, #1018.

### D862

- Date: 2026-11-29
- Status: In force
- Question: How does the live-id refusal work?
- Options: in the record below, where the source lists them.
- Decision: "Shared planning, all (Recommended)"; "While owner row lives (Recommended)"; "Key by id
  and sender (Recommended)"; "As a same-key duplicate (Recommended)". The check sits in the inbound
  admission's planning for every carrier; an id is live while its owner row lives; the ledger keys a
  data copy by id and sender; such a copy is answered as a same-key duplicate.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "The caps (S7), the live-id refusal's design", lines 5135 to 5142; #1018.

Record, verbatim from the source:

> - **The caps (S7), the live-id refusal's design, 2026-11-29.** Asked one at a time by the session of
>   #994, after the pin on branch `claude/alm-caps-readmission-pin`; the questions and every option
>   are recorded word for word in that pull request's description. Where the check sits: "Shared
>   planning, all (Recommended)". The inbound store's changed rows, in the AppInbox rule's words:
>   "Approve it (Recommended)". How long an id is live: "While owner row lives (Recommended)". The
>   ledger: "Key by id and sender (Recommended)". What such a copy is answered: "As a same-key
>   duplicate (Recommended)". The `WS_OUTBOX` receipt row that answer writes for a receipted copy, in
>   the AppInbox rule's words: "Approve it (Recommended)" (S7).

### D863

- Date: 2026-11-29
- Status: In force
- Question: Membership churn (P1): what does the workload gate and what does it only report?
- Options: in the record below, where the source lists them.
- Decision: "Gate owed frames and others (Recommended)". The owed frames and the other members are
  gated.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "Membership churn (P1)", lines 5447 to 5449; #995.

Record, verbatim from the source:

> - What is gated and what only reported. Options: "Gate owed frames and others (Recommended)";
>   "Gate the stable members only"; "Report everything". Answer: "Gate owed frames and others
>   (Recommended)".

### D864

- Date: 2026-11-29
- Status: In force
- Question: How are the ALM 1.0 documents laid out, and what does the limits page hold (A5, C1, C3)?
- Options: in the record below, where the source lists them.
- Decision: "Four flat files (Recommended)"; "One line, link source (Recommended)"; "Ruled + API
  bounds (Recommended)"; "Listed, state names PR (Recommended)"; "Start docs/alm-limits.md
  (Recommended)". Four flat files in `docs/`; the limits page holds one line per limit with a link to
  its source; it lists the ruled limits and the bounds the API reference states for 1.0 modes;
  Blockers and what open pull requests change are listed with a state that names the pull request.
  R1's ruling 5 started the limits page.
- Reason not recorded.
- Code and tests: `docs/rallar-alm-guide.md`, `docs/rallar-alm-limits.md`,
  `docs/rallar-alm-operations-runbook.md`, `docs/rallar-alm-upgrade-rule.md`
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "The ALM 1.0 documents (A5, C1, C3)" and R1 ruling 5, lines 4647 to 4657
  and 5496 to 5504; #1001, #1002.

Record, verbatim from the source:

> - Ruling 5, the limits page. Question: "R1, question 5 of 5: decision 18 says \"State the ceiling
>   in the limits page\". No limits page exists yet; queue item 9 (A5) is to write it, collecting
>   R4, R17, R19, P10, P11, T2's three, the caps' and the live-path repair's limits. Where does R1's
>   ceiling go in this slice?" Options: "Start docs/alm-limits.md (Recommended)": "Create the limits
>   page now, as docs/alm-limits.md, with R1's entry: the ceiling of about 2 a second at +5 ms on
>   main, with the runs and their loaded host; the figures the browser refuses at; the refusal
>   value; and \"for a faster stream, use edge order (order: 'edge')\". Queue item 9 adds the other
>   stated limits to the same page. The API reference links to it."; "API reference only, for now":
>   "State the ceiling and the refusal in the API reference's ordering section only. Queue item 9
>   creates the limits page and moves the sentence there. R1 closes on that sentence." Answer:
>   "Start docs/alm-limits.md (Recommended)".
>
> […]
>
> - **The ALM 1.0 documents (A5, C1, C3), 2026-11-29.** Asked one at a time, each with its options.
>   The files: four flat files in `docs/`, a folder `docs/alm/`, or three with the upgrade rule in
>   the runbook; ruled "Four flat files (Recommended)". How much of each limit the limits page
>   holds: one line with a link to its source, or the full text copied; ruled "One line, link source
>   (Recommended)". Which limits it lists: the ruled ones and the bounds the API reference states for
>   1.0 modes, the ruled ones only, or also the product description's `PARTIAL` markers; ruled
>   "Ruled + API bounds (Recommended)". How it shows the Blockers and what open pull requests change:
>   listed with a state that names the pull request, or left off; ruled "Listed, state names PR
>   (Recommended)". #1001 writes them. Two scope questions the drafting found, asked the same way:

### D865

- Date: 2026-11-29
- Status: In force
- Question: Is edge order a 1.0 mode?
- Options: in the record below, where the source lists them.
- Decision: "1.0 mode (Recommended)". Edge order is a 1.0 mode.
- Reason, as the question or the chosen option gives it: Decision 18 sends a fast ordered stream to
  edge order, and the director relay declares `order: 'edge'` on its output channel.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "The ALM 1.0 documents", scope question 1, lines 5504 to 5513; #1001.

Record, verbatim from the source:

> (Recommended)". #1001 writes them. Two scope questions the drafting found, asked the same way:
> whether edge order is a 1.0 mode, since decision 4's list names only hop order and decision 18
> sends a fast ordered stream to edge order (options: a 1.0 mode, preview, or left unstated); ruled
> "1.0 mode (Recommended)". Whether the `world` broadcast and the exclusive claim are 1.0 modes,
> which decision 4 names in neither list and no game sends (options: preview, both; 1.0 modes,
> both; left unstated); ruled "Preview, both (Recommended)". The question said no game sends either;
> the verification pass found that wrong for the claim, since AR Eye Hunter's pickup intent becomes
> `ownership: 'exclusive'` in the director relay (`browser-director-relay-transport.ts`), and for
> edge order's question, since the director relay declares `order: 'edge'` on its output channel
> (`browser-director-output-channels.ts`). The claim was asked again with the correction: "a 1.0

### D866

- Date: 2026-11-29
- Status: In force
- Question: Are the `world` broadcast and the exclusive claim 1.0 modes?
- Options: in the record below, where the source lists them.
- Decision: "Preview, both (Recommended)"; "1.0 mode (Recommended)". First ruled preview for both; the
  claim was asked again with the correction that AR Eye Hunter's pickup intent uses `ownership:
  'exclusive'`, and ruled a 1.0 mode. The `world` broadcast stays preview; no game sends it.
- Reason, as the question or the chosen option gives it: The claim has a consumer, AR Eye Hunter's
  pickup intent, and evidence; no game sends the `world` broadcast.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "The ALM 1.0 documents", scope question 2, lines 5507 to 5515; #1001.

Record, verbatim from the source:

> "1.0 mode (Recommended)". Whether the `world` broadcast and the exclusive claim are 1.0 modes,
> which decision 4 names in neither list and no game sends (options: preview, both; 1.0 modes,
> both; left unstated); ruled "Preview, both (Recommended)". The question said no game sends either;
> the verification pass found that wrong for the claim, since AR Eye Hunter's pickup intent becomes
> `ownership: 'exclusive'` in the director relay (`browser-director-relay-transport.ts`), and for
> edge order's question, since the director relay declares `order: 'edge'` on its output channel
> (`browser-director-output-channels.ts`). The claim was asked again with the correction: "a 1.0
> mode" with its consumer and evidence, or "preview, as ruled"; ruled "1.0 mode (Recommended)".
> The `world` broadcast stays preview; no game sends it.

### D867

- Date: 2026-11-29
- Status: In force
- Question: Question 10 of the AppInbox review: are a notice from another server instance and a socket
  opening incoming?
- Options: as asked, in [the AppInbox direct-write registry](../../app-inbox-direct-write-registry.md), entry `alm-receipt-record/confirmation-row`.
- Decision: "Both are incoming". Their writes (outside-audience confirmations, the `WS_OUTBOX` retry
  rewrite, the topology replay cursor, the awaited session's confirmations) join the second write
  path.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "AppInbox (A10), 2026-11-29", lines 5546 to 5550.

### D868

- Date: 2026-11-29
- Status: In force
- Question: Question 4 of the AppInbox review: may the in-call retry loops stay?
- Options: as asked, in [the AppInbox direct-write registry](../../app-inbox-direct-write-registry.md), entries
  `alm-inbound-admission/in-call-retries`, `alm-outbound-admission/in-call-retries`.
- Decision: "Option 1". Allowed: at most three tries in one call, then the parked-work row, written
  into the second path's requirements.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "AppInbox (A10), 2026-11-29", lines 5551 to 5554.

### D869

- Date: 2026-11-29
- Status: In force
- Question: Where is the ledger of the second write path's departures from the doctrine kept?
- Options: as asked, in [the AppInbox direct-write registry](../../app-inbox-direct-write-registry.md#departures), "Departures".
- Decision: "In the registry, checked (Recommended)". In the registry, checked by `npm run
  check:direct-writes`.
- Reason not recorded.
- Code and tests: `scripts/direct-write-check/README.md`
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "AppInbox (A10), 2026-11-29", lines 5555 to 5557.

### D870

- Date: 2026-11-29
- Status: In force
- Question: Question 5 of the AppInbox review: does the row lock on claimed queue rows stay?
- Options: as asked, in [the AppInbox direct-write registry](../../app-inbox-direct-write-registry.md), entry
  `alm-outbound-admission/claimed-row-lock`.
- Decision: "Option 1. But make a follow up task to review that it is actually the right choice and
  not just an agent that did something without checking around.". Approved with the paperwork; the
  follow-up review kept the lock (#981).
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "AppInbox (A10), 2026-11-29", lines 5558 to 5562; #981, #982.

### D871

- Date: 2026-11-29
- Status: In force
- Question: Question 6 of the AppInbox review: may an intermediate work row come before the terminal
  outbox row, or is one transaction required?
- Options: as asked, in [the AppInbox direct-write registry](../../app-inbox-direct-write-registry.md), entry
  `alm-inbound-admission/work-row-before-outbox`.
- Decision: "Keep two steps (Recommended)". Two steps, for the terminal receipt and for the inbound
  path, after a review of one transaction.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "AppInbox (A10), 2026-11-29", lines 5563 to 5567; #983.

### D872

- Date: 2026-11-29
- Status: In force
- Question: Question 7 of the AppInbox review: how often is an arrival's authorization checked across
  its in-call retries?
- Options: as asked, in [the AppInbox direct-write registry](../../app-inbox-direct-write-registry.md), entries
  `alm-inbound-admission/one-authorization-per-call`,
  `alm-outbound-admission/one-authorization-per-call`.
- Decision: "One check per call (Recommended)". One check per call.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "AppInbox (A10), 2026-11-29", lines 5568 to 5569.

### D873

- Date: 2026-11-29
- Status: In force
- Question: Question 8 of the AppInbox review: may final outbox and work rows be insert-if-absent?
- Options: as asked, in [the AppInbox direct-write registry](../../app-inbox-direct-write-registry.md), entries
  `alm-inbound-admission/insert-if-absent`, `alm-outbound-admission/insert-if-absent`.
- Decision: "Allow insert-if-absent (Recommended)". Insert-if-absent is allowed.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "AppInbox (A10), 2026-11-29", lines 5570 to 5574.

### D874

- Date: 2026-11-29
- Status: In force
- Question: Question 9 of the AppInbox review: may results be kept in memory?
- Options: as asked, in [the AppInbox direct-write registry](../../app-inbox-direct-write-registry.md), entries
  `alm-inbound-admission/results-from-stored-rows`, `alm-outbound-admission/results-from-stored-rows`.
- Decision: "Allow in-memory results (Recommended)". In-memory results are allowed.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "AppInbox (A10), 2026-11-29", lines 5575 to 5576.

### D875

- Date: 2026-11-29
- Status: In force
- Question: What happens to the parked control's two gaps (R1b): a differing control dropped under one
  key, and no permission re-check on replay?
- Options: in the record below, where the source lists them.
- Decision: "Fix both in their own slice (Recommended)". A differing control is refused with a NACK
  instead of being dropped, and permission is re-checked on each replay; design first.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "AppInbox (A10), 2026-11-29", lines 5577 to 5581; #1003.

Record, verbatim from the source:

> - The parked control's two gaps (R1b), after the second-path rulings. Options: fix both in their
>   own slice (Recommended); record both as ledger entries; fix the drop, record the replay. Ruled:
>   "Fix both in their own slice (Recommended)": refuse a differing control with a NACK instead of
>   dropping it, and re-check permission on each replay; design first; any write outside AppInbox
>   asked separately with an AppInbox option (queue item 18).

### D876

- Date: 2026-11-29
- Status: In force; amended by D978
- Question: T1 question 1: how does the server state the audience its dequeue recorded?
- Options: in the record below, where the source lists them.
- Decision: "New ordering-report (Recommended)". The `ordering-report` control, once per ordered
  WS-leg row the envelope asks for, receipted or not (P1).
- Reason, as the question or the chosen option gives it: It closes the stall windows W1, W2 and W3 and
  the late joiner's hold; a field on the receipt closes W1 and W3 only.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-fallback-continuity.md`](../../../plans/active/alm-fallback-continuity.md) at
  `2bce325bb6`, section 7, "Rulings", 1, lines 404 to 414; #1006, #1030.

Record, verbatim from the source:

> 1. 2026-11-29, question 1. Asked: "T1 design, question 1 of 7 (#1006). Under rtc-with-ws-fallback, a recipient left out
>    of a WS-leg send reads a gap the RTC origin cannot serve. Today the browser learns the audience only from the
>    `admitted` receipt, which is written before the dequeue and only for receipted sends. Confirmed on main: the stall
>    windows W1, W2 and W3, and the late joiner's 7 to 10.5 s hold. How should the server state the audience its dequeue
>    recorded?"
>    - Options:
>      - "New ordering-report (Recommended)"
>      - "Field on the receipt"
>      - "Keep the floor"
>    - Answer: "New ordering-report (Recommended)".
>    - P1 stands as written.

### D877

- Date: 2026-11-29
- Status: In force
- Question: T1 question 2: is the ordering report durable?
- Options: as asked, in [the AppInbox direct-write registry, "Declined
  writes"](../../app-inbox-direct-write-registry.md#declined-writes), entry `alm-outbound-admission`.
- Decision: "Live only (Recommended)". The report writes no row; a lost report is a stated limit
  (limit 3).
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-fallback-continuity.md`](../../../plans/active/alm-fallback-continuity.md) at
  `2bce325bb6`, section 7, "Rulings", 2, lines 415 to 425; #1006.

### D878

- Date: 2026-11-29
- Status: In force
- Question: T1 question 3: what does an RTC frame sent while a WS-leg send's ordering report is
  pending do?
- Options: in the record below, where the source lists them.
- Decision: "Wait, bounded 1 s (Recommended)". It waits, bounded at 1 s, then stamps the floor (P2;
  limit 2 stands).
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-fallback-continuity.md`](../../../plans/active/alm-fallback-continuity.md) at
  `2bce325bb6`, section 7, "Rulings", 3, lines 426 to 434; #1030.

Record, verbatim from the source:

> 3. 2026-11-29, question 3. Asked: "T1 design, question 3 of 7 (#1006). An RTC frame sent on a track while a WS-leg send's
>    ordering report is still pending must stamp the floor, so a recipient left out of that pending sequence would still
>    read a gap. What should such an RTC frame do?"
>    - Options:
>      - "Wait, bounded 1 s (Recommended)"
>      - "Stamp the floor at once"
>      - "Origin answers not-sent"
>    - Answer: "Wait, bounded 1 s (Recommended)".
>    - P2 stands. Limit 2 stands.

### D879

- Date: 2026-11-29
- Status: In force
- Question: T1 question 4: how is a resumed send's outcome after a reload exposed (D64)?
- Options: in the record below, where the source lists them.
- Decision: "Diagnostic event (Recommended)". The stored row records `fallbackCarrier` so the resumed
  send hands over (P4); a diagnostic event exposes the outcome and the lane cell `hand-over-reload`
  reads it. No public API changes.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-fallback-continuity.md`](../../../plans/active/alm-fallback-continuity.md) at
  `2bce325bb6`, section 7, "Rulings", 4, lines 435 to 444.

Record, verbatim from the source:

> 4. 2026-11-29, question 4. Asked: "T1 design, question 4 of 7 (#1006). D64: a durable RTC send resumed after a reload
>    never hands over to WS, because its stored row records no strategy and it has no handle. The design stores
>    `fallbackCarrier` on the row so that the resumed send hands over. No API reads a send's outcome by id after a reload,
>    so the lane cannot witness the end. How should the resumed send's outcome be exposed?"
>    - Options:
>      - "Diagnostic event (Recommended)"
>      - "Public readOutcome(msgId)"
>      - "Keep D64 as a limit"
>    - Answer: "Diagnostic event (Recommended)".
>    - Slice 4 adds the event, and `hand-over-reload` reads it. No public API changes.

### D880

- Date: 2026-11-29
- Status: In force
- Question: T1 question 5: how does B6 (a frozen non-subscriber handed over to WS stays expected)
  close?
- Options: as asked, in [the AppInbox direct-write registry](../../app-inbox-direct-write-registry.md), entry `alm-receipt-record/confirmation-row`.
- Decision: "Approve, written exception (Recommended)". The widened write on the dequeue path is
  approved as a written exception.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-fallback-continuity.md`](../../../plans/active/alm-fallback-continuity.md) at
  `2bce325bb6`, section 7, "Rulings", 5, lines 445 to 459.

### D881

- Date: 2026-11-29
- Status: In force
- Question: T1 question 6: what is the documented end of a held hand-over (B4)?
- Options: in the record below, where the source lists them.
- Decision: "Same as ws alone (Recommended)". `submitted` while WS is not ready, `expired` at the
  deadline, the same as `ws` alone, documented.
- Reason, as the question or the chosen option gives it: The run showed the hold is the lane's fault
  on both carriers, not a server gate.
- Code and tests: `docs/rallar-api-reference.md`
- Source:
  [`plans/active/alm-fallback-continuity.md`](../../../plans/active/alm-fallback-continuity.md) at
  `2bce325bb6`, section 7, "Rulings", 6, lines 460 to 468.

Record, verbatim from the source:

> 6. 2026-11-29, question 6. Asked: "T1 design, question 6 of 7 (#1006). B4: a send handed over to WS whose WS leg is
>    never ready reads `submitted` until its deadline and `expired` after it, with nothing sent after a late lift. The run
>    showed the hold is the lane's fault on both carriers, not a server gate. A `ws`-only send held not-ready ends the same
>    way. What should the documented end of a held hand-over be?"
>    - Options:
>      - "Same as ws alone (Recommended)"
>      - "A new earlier terminal"
>    - Answer: "Same as ws alone (Recommended)".
>    - Slice 5 documents it in D630's row and the API reference.

### D882

- Date: 2026-11-29
- Status: In force
- Question: T1 question 7: how does 1.0 treat a recipient on another instance that this instance
  drops?
- Options: in the record below, where the source lists them.
- Decision: "Stated limit for 1.0 (Recommended)". Limit 1 stands: the ordering report names only the
  dequeuing instance's drops.
- Reason not recorded.
- Code and tests: `docs/rallar-alm-limits.md`
- Source:
  [`plans/active/alm-fallback-continuity.md`](../../../plans/active/alm-fallback-continuity.md) at
  `2bce325bb6`, section 7, "Rulings", 7, lines 469 to 477.

Record, verbatim from the source:

> 7. 2026-11-29, question 7. Asked: "T1 design, question 7 of 7 (#1006). In a cluster, one instance dequeues a WS-leg row
>    and every instance sends to its own sockets, so the ordering report names only the dequeuing instance's drops. A
>    recipient on another instance that this instance drops between ingress and its send still reads a gap, held up to
>    10.5 s (D713) or until resync. How should 1.0 treat it?"
>    - Options:
>      - "Stated limit for 1.0 (Recommended)"
>      - "One report per instance"
>    - Answer: "Stated limit for 1.0 (Recommended)".
>    - Limit 1 stands. Slice 5 writes it beside the addendum's line that positions cover the dequeuing instance only.

### D883

- Date: 2026-11-29
- Status: In force
- Question: AppInbox direct-writes review (`plans/active/app-inbox-direct-writes-review.md`), question
  1: what becomes of the older ALM transport stores (C1 to C5), written directly on incoming WS
  frames? Its options were (d) keep them as a named second mutation path, (a) confirm them as a stated
  exception, change nothing, (c) move every ALM runtime write behind AppInbox, and a split ruling.
- Options: as asked, in [the AppInbox direct-write registry](../../app-inbox-direct-write-registry.md), entries `alm-inbound-admission`,
  `alm-outbound-admission`.
- Decision: "(d) Keep them, as a named second mutation path in the doctrine with written requirements,
  a registry, a contract test and a guard"; "Keep it under the approved store (Recommended)"; "A
  second write path (Recommended)". The direct writes stay as a named second mutation path, written as
  "the transport admission path"; the inbound and outbound admission stores are on it, and the
  parked-message exception stays under the approved store.
- Reason not recorded.
- Code and tests: `.agents/skills/rallar-code-writing/references/convergent-service-writing.md`
- Source:
  [`plans/active/app-inbox-direct-writes-review.md`](../../../plans/active/app-inbox-direct-writes-review.md)
  at `2bce325bb6`, section 11, question 1 (also section 8 of the readiness plan, "AppInbox (A10),
  2026-11-29"), lines 1006 to 1025; #982, #986.

### D884

- Date: 2026-11-30
- Status: In force
- Question: How does the 128-character rule meet the browser-built `supersedenceKey`?
- Options: in the record below, where the source lists them.
- Decision: "Hash it in the browser (Recommended)". The browser sends a fixed-length digest of the
  stream key, so the 128-character rule stands for every sender-chosen key.
- Reason, as the question or the chosen option gives it: Enforced as written, the rule would refuse
  every live-channel send over WS (237 characters in a three-agent room).
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "The caps (S7), the `supersedenceKey` length", lines 5143 to 5153; #1008.

Record, verbatim from the source:

> - **The caps (S7), the `supersedenceKey` length, 2026-11-30.** Asked: "Caps (S7), from #994's
>   measurements. Your ruling 'Refuse ids over 128 characters (Recommended)' covers `supersedenceKey`.
>   But the browser builds that key itself (`toALPublicationStreamKey`): 237 characters in a
>   three-agent room, growing with a multicast's audience. Once enforced, the rule would refuse every
>   live-channel send over WS; on the WS loss point, all 42 frames. Nothing is enforced yet (#994 only
>   counts). What should the enforcement slice do?" Options: "Hash it in the browser (Recommended)":
>   "The browser sends a fixed-length digest of the stream key, so the 128-character rule stands for
>   every sender-chosen key. A browser change: it costs bundle bytes against a 340 KiB budget at
>   339.06, and the server compares digests."; "Exempt the built key"; "Raise its bound". Answer:
>   "Hash it in the browser (Recommended)". It comes before the enforcement slice, with its bundle
>   cost measured against `main` (S7).

### D885

- Date: 2026-11-30
- Status: In force
- Question: Does the ruling to keep dropping an oversized frame silently stand at the size main
  enforces?
- Options: in the record below, where the source lists them.
- Decision: "Stands; trace the sizes (Recommended)". The ruling meant "keep today's behaviour", so it
  holds at the size main enforces; the limits page and the caps contract state each size exactly.
- Reason not recorded.
- Code and tests: `docs/rallar-alm-limits.md`
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "The caps (S7), the frame-size drop", lines 5154 to 5163; #1008.

Record, verbatim from the source:

> - **The caps (S7), the frame-size drop, 2026-11-30.** Asked: "In the caps design you ruled 'Keep
>   dropping it silently, as today (Recommended)' for a frame over 256 KiB. The 1.0 documents session
>   (#1001) found that `main` drops frames over 128 KiB, not 256 KiB; its limits page states 128 KiB
>   and notes the difference. The router's default message payload limit is also 64 KiB
>   (`RALLAR_DEFAULT_MAX_MESSAGE_PAYLOAD_BYTES`), which I have not traced against that frame limit.
>   Does the ruling stand with the size `main` actually enforces?" Options: "Stands; trace the sizes
>   (Recommended)": "The ruling meant 'keep today's behaviour', so it holds at whatever size main
>   enforces. The caps session traces which limit drops what (the 128 KiB frame, the 64 KiB payload),
>   and the limits page and the caps contract state each one exactly."; "Refuse with a NACK"; "Set it
>   to 256 KiB". Answer: "Stands; trace the sizes (Recommended)" (S7).

### D886

- Date: 2026-11-30
- Status: In force
- Question: May a sender supersede another sender's live stream by naming its key?
- Options: in the record below, where the source lists them.
- Decision: "Own streams only (Recommended)". A sender supersedes only its own streams: the
  latest-wins row is keyed by the proven sender and the key.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "Cross-sender supersedence (S7)", lines 5166 to 5180; #1019.

Record, verbatim from the source:

> - **Cross-sender supersedence (S7), 2026-11-30.** Found by the review of #1008, older than it. Asked:
>   "Found by the review of caps slice 4 (#1008), and older than it: the inbound latest-wins row is
>   keyed by the `supersedenceKey` alone (`${namespace}:supersedence:latest:${key}`), with no sender,
>   and on the WS server that namespace is shared by every WS client. So any room member can name
>   another member's live stream key and keep superseding that member's values at the server (and in
>   a receiving browser's store). The caps ledger is keyed by id and sender, but supersedence is not.
>   Should a sender be able to supersede only its own streams?" Options: "Own streams only
>   (Recommended)": "Yes: a later slice keys the latest-wins row by the proven sender and the key,
>   test first, with a pin of today's cross-sender supersedence first. It changes what the inbound
>   store writes, so that change is put to you in the AppInbox rule's words, with an AppInbox option,
>   before code."; "State it as a limit": "No change: the limits page says a supersedence key is
>   shared by every sender in a store, so a member can supersede another's stream by naming its
>   key."; "Pin it, ask again": "Write the test that shows what the stores and a recipient see when
>   one member names another's stream key, change nothing, and bring this question back with that
>   evidence." Answer: "Own streams only (Recommended)" (S7, queue item 10).

### D887

- Date: 2026-11-30
- Status: In force
- Question: The granted-topic point (P1): what is gated, granted topics being preview?
- Options: in the record below, where the source lists them.
- Decision: "Gate delivery and exclusion (Recommended)". Delivery and exclusion are gated.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "The granted-topic point (P1)", lines 5474 to 5476.

Record, verbatim from the source:

> - What is gated, granted topics being preview (decision 4). Options: "Gate delivery and
>   exclusion (Recommended)"; "Gate exclusion only"; "Report everything". Answer: "Gate delivery
>   and exclusion (Recommended)".

### D888

- Date: 2026-11-30
- Status: In force
- Question: Subscription churn (P1): what is a churner owed, and delivery while unsubscribed?
- Options: in the record below, where the source lists them.
- Decision: "Owed from active; gate none while away on rtc (Recommended)". A churner is owed frames
  from when it is active; nothing is gated while it is away on `rtc`.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "Subscription churn (P1)", lines 5483 to 5485.

Record, verbatim from the source:

> - What a churner is owed, and delivery while unsubscribed. Options: "Owed from active; gate none
>   while away on rtc (Recommended)"; "Same, but report the away count"; "Owed from the subscribe
>   call". Answer: "Owed from active; gate none while away on rtc (Recommended)".

### D889

- Date: 2026-12-01
- Status: In force
- Question: What does a configured QoS value mean to adaptive ALM?
- Options: in the record below, where the source lists them.
- Decision: "Target within bounds (Recommended)". A configured value is the target for good
  conditions; ALM may move the effective value inside bounds; a developer can pin a value as fixed.
- Reason not recorded.
- Code and tests: none recorded
- Source: [`plans/active/alm-adaptiveness.md`](../../../plans/active/alm-adaptiveness.md) at
  `2bce325bb6`, section 2, ruling 1, lines 34 to 46.

Record, verbatim from the source:

> 1. **What a configured value means.** "When a developer sets a QoS value in ALM (an ACK timeout, a
>    retry count, a live cadence, a wait window), how should adaptive ALM treat that value?"
>    - "Target within bounds (Recommended)": adaptive by default. A configured value is the target
>      for good conditions; ALM may move the effective value inside bounds (a floor and a ceiling,
>      defaulted by the platform, overridable by the developer). A developer can pin a value as
>      fixed.
>    - "Fixed unless opted in": today's behaviour stays the default. A channel or send becomes
>      adaptive only when the developer declares it. Safest rollout, but developers who don't know
>      what works get no help.
>    - "Fully automatic": the developer declares intent only (purpose, deadline, priority). ALM owns
>      every timing and rate figure; individual figures are no longer configurable except by
>      operators.
>    - Answer: **"Target within bounds (Recommended)"**.

### D890

- Date: 2026-12-01
- Status: In force
- Question: What does ALM protect last under severe conditions?
- Options: in the record below, where the source lists them.
- Decision: "Platform floor + declared priorities (Recommended)". A fixed platform set (room
  membership, presence, topology and layout control, receipts and repair control); above it
  application channels are shed `live` first, then `notification`, then `command`; a channel can
  declare itself essential.
- Reason not recorded.
- Code and tests: none recorded
- Source: [`plans/active/alm-adaptiveness.md`](../../../plans/active/alm-adaptiveness.md) at
  `2bce325bb6`, section 2, ruling 2, lines 47 to 58.

Record, verbatim from the source:

> 2. **The floor.** "Under severe conditions, what is the 'minimum QoS level that keeps a room
>    online': what must ALM protect last, when everything else has been slowed or shed?"
>    - "Platform floor + declared priorities (Recommended)": ALM always protects a fixed platform set
>      (room membership, presence, topology/layout control, receipts and repair control). Above that,
>      application channels are shed in priority order: `live` first, then `notification`, then
>      `command` last; a channel can declare itself essential.
>    - "Platform floor only": ALM protects only its own room-control traffic. Application traffic is
>      slowed or refused evenly under pressure; the app decides what to stop sending from a QoS-level
>      signal.
>    - "Per-channel declared floors": every channel declares its own minimum. ALM guarantees each
>      floor in priority order and reports which floors it can no longer hold.
>    - Answer: **"Platform floor + declared priorities (Recommended)"**.

### D891

- Date: 2026-12-01
- Status: In force
- Question: May adaptive ALM weaken a promise a send asked for?
- Options: in the record below, where the source lists them.
- Decision: "Never weaken; fail typed (Recommended)". Adaptation changes only how ALM tries; a promise
  that cannot be met ends as a typed value; expiry is never extended.
- Reason not recorded.
- Code and tests: none recorded
- Source: [`plans/active/alm-adaptiveness.md`](../../../plans/active/alm-adaptiveness.md) at
  `2bce325bb6`, section 2, ruling 3, lines 59 to 68.

Record, verbatim from the source:

> 3. **Promises.** "When conditions are severe, may adaptive ALM weaken a promise a send asked for
>    (its receipt mode, durability, ordering or deadline), or only change timing, rate and carrier?"
>    - "Never weaken; fail typed (Recommended)": adaptation changes only how ALM tries: timeouts,
>      backoff, cadence, carrier, wait windows, what is shed first. A promise that cannot be met ends
>      as a typed value (expired, refused, capacity). Expiry is never extended. The app always knows.
>    - "Weaken only if declared": as above, plus a channel may declare an allowed downgrade ladder;
>      ALM steps down it under pressure and states the effective level on the handle.
>    - "Weaken automatically": ALM may downgrade receipts or durability on its own to keep data
>      flowing, and reports it in diagnostics.
>    - Answer: **"Never weaken; fail typed (Recommended)"**.

### D892

- Date: 2026-12-01
- Status: In force
- Question: Where does adaptiveness sit relative to ALM 1.0?
- Options: in the record below, where the source lists them.
- Decision: "After 1.0, measure now (Recommended)". A post-1.0 product line; only measurement-only
  slices that change no behaviour may land before 1.0.
- Reason not recorded.
- Code and tests: none recorded
- Source: [`plans/active/alm-adaptiveness.md`](../../../plans/active/alm-adaptiveness.md) at
  `2bce325bb6`, section 2, ruling 4, lines 69 to 77.

Record, verbatim from the source:

> 4. **Timing against 1.0.** "Where does adaptiveness sit relative to ALM 1.0, which is scoped but
>    not yet called?"
>    - "After 1.0, measure now (Recommended)": adaptiveness is a post-1.0 product line. Only
>      measurement-only slices that change no behaviour (link estimates, a severe-environment
>      conformance profile) may land before 1.0, so the evidence exists when 1.0 is called.
>    - "Strictly after 1.0": nothing lands until 1.0 is called.
>    - "Selected slices in 1.0": pull the slices that reduce a stated 1.0 limit into the 1.0 work,
>      behind a benefit gate; the rest follows 1.0.
>    - Answer: **"After 1.0, measure now (Recommended)"**.

### D893

- Date: 2026-12-02
- Status: In force
- Question: R1 ruling 6: how do lane cells that burst on one ordering key run once the refusal is on?
- Options: in the record below, where the source lists them.
- Decision: "Raise the figure per cell (Recommended)". A harness connect option `almOrderedTrackRate`;
  each bursting cell reconnects with a raised figure, and the `ordered-track-rate` cell runs at the
  shipped default.
- Reason, as the question or the chosen option gives it: The cells keep testing ordering mechanics
  under bursts.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "R1's build", ruling 6, lines 4660 to 4678; #1002.

Record, verbatim from the source:

> - Ruling 6, the lane cells that burst on one ordering key. Question: "R1 build: since the refusal
>   is on (2 sends/s, burst 2 per hop-ordered track, every browser session), 12 ALM lane cells that
>   burst on one ordering key would now be refused: buffered-track-drains (66 at once),
>   churn-bounded-tracks, lost-stream-start and -bounded, seeded-jitter-stream,
>   granted-rtc-ordered-relay, ordering-resync, ordering-gap-repair (hosted), relayed-gap-renewal,
>   the two ordered topic-subscription cells, and capacity-tracks. Their subject is ordering
>   mechanics under bursts (gap repair, resync, drain, entry). How should those cells run?" Options:
>   "Raise the figure per cell (Recommended)": "Add a harness connect option almOrderedTrackRate,
>   exactly as almVolatileLimits is, and have each bursting cell reconnect with a raised figure, so
>   it keeps testing ordering mechanics under bursts. The figure is configuration (design section
>   6). The new ordered-track-rate cell runs at the shipped default and proves the refusal. Cost:
>   the lane exercises hop order at rates an app can no longer send (a modified client still can,
>   over WS)."; "Pace each cell": "Rewrite each bursting cell to send at most 2 a second with a
>   burst of 2, so the lane runs only shapes an app can send. Cost: cells whose subject is a burst
>   (buffered-track-drains, seeded-jitter-stream, the gap cells) lose what they test or get much
>   slower; some may need redesign."; "Raise for the lane as a whole": "The runner connects every
>   lane session with a raised figure, and only the ordered-track-rate cell reconnects at the
>   shipped default. No per-cell edits, but no lane cell runs at the shipped figure except the new
>   one." Answer: "Raise the figure per cell (Recommended)".

### D894

- Date: 2026-12-02
- Status: In force
- Question: How are the latest-wins and replacement rows re-keyed by sender in the approved stores?
- Options: as asked, in [the AppInbox direct-write registry](../../app-inbox-direct-write-registry.md), entries `alm-inbound-admission`,
  `alm-outbound-admission`.
- Decision: "Re-key in approved stores (Recommended)". The rows are re-keyed within the approved
  stores on the same paths and commit; old rows are not migrated and expire by their 5-minute TTL.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "The caps (S7), own-streams-only supersedence's design", question 1,
  lines 5181 to 5202; #1019.

### D895

- Date: 2026-12-02
- Status: In force
- Question: Own-streams supersedence, question 2: where does the sender enter the latest-wins key?
- Options: in the record below, where the source lists them.
- Decision: "At the store row key (Recommended)". At the store's row key, so the plan, the wire key,
  the owner row and diagnostics keep the application's key.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "own-streams-only supersedence's design", question 2, lines 5203 to
  5209; #1019.

Record, verbatim from the source:

> - Question 2: "Own-streams-only supersedence: where does the sender enter the latest-wins key?"
>   Options: "At the store row key (Recommended)": "At the store's row key, so the plan, the wire
>   key, the owner row and diagnostics keep the application's key:
>   `supersedence:latest:<senderId>:<key>`, inbound and outbound."; "In resolveSupersedenceKey":
>   "In `resolveSupersedenceKey`, which returns `<senderId>:<key>` to all four callers. The scoped
>   key then reaches the wire through the applied-supersedence default, the owner rows and
>   diagnostics." Answer: "At the store row key (Recommended)".

### D896

- Date: 2026-12-02
- Status: In force
- Question: Own-streams supersedence, question 3: which sender id scopes the latest-wins row?
- Options: in the record below, where the source lists them.
- Decision: "msg.id.senderId (Recommended)". `msg.id.senderId`, the same for every copy and carrier.
- Reason, as the question or the chosen option gives it: The hop's peer would split one stream per
  carrier and per relay, against the cross-carrier sharing of supersedence rows.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "own-streams-only supersedence's design", question 3, lines 5210 to
  5215; #1019.

Record, verbatim from the source:

> - Question 3: "Own-streams-only supersedence: which sender id scopes the latest-wins row?"
>   Options: "msg.id.senderId (Recommended)": "`msg.id.senderId`, the same for every copy and
>   carrier. It is proven at the WS server, at a browser over WS through the server, and over RTC
>   for proof-verified copies."; "The hop's fromPeerId": "The hop's proven peer (`fromPeerId`). It
>   is proven at every hop, but splits one stream per carrier and per relay, against the
>   cross-carrier sharing of supersedence rows." Answer: "msg.id.senderId (Recommended)".

### D897

- Date: 2026-12-02
- Status: In force
- Question: Own-streams supersedence, question 4: is the replacement row keyed by sender too?
- Options: in the record below, where the source lists them.
- Decision: "Key it by sender (Recommended)". `supersedence:replacement:<senderId>:<msgId>`, so a
  sender's `replacesMsgId` reaches only its own messages.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "own-streams-only supersedence's design", question 4, lines 5216 to
  5222; #1019.

Record, verbatim from the source:

> - Question 4: "Own-streams-only supersedence: the replacement row
>   `supersedence:replacement:<msgId>` is keyed by message id alone, so another sender's
>   `replacesMsgId` can mark a seen message replaced. Key it by sender too?" Options: "Key it by
>   sender (Recommended)": "Key it `supersedence:replacement:<senderId>:<msgId>` as well, so a
>   sender's `replacesMsgId` reaches only its own messages."; "Leave it by msgId": "Leave it keyed
>   by message id alone. Another sender can then still mark a seen message replaced, through
>   `replacesMsgId`." Answer: "Key it by sender (Recommended)".

### D898

- Date: 2026-12-02
- Status: In force
- Question: Own-streams supersedence, question 5: are the outbound latest and replacement rows scoped
  the same way?
- Options: in the record below, where the source lists them.
- Decision: "Scope outbound too (Recommended)". Yes, at the WS server's relays on the durable lane and
  at an RTC relay's forwards.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "own-streams-only supersedence's design", question 5, lines 5223 to
  5232; #1019.

Record, verbatim from the source:

> - Question 5: "Own-streams-only supersedence: the outbound latest and replacement rows are shared
>   across senders too, at the WS server's relays on the durable lane and at an RTC relay's
>   forwards. Scope them the same way?" Options: "Scope outbound too (Recommended)": "Scope the
>   outbound latest and replacement rows the same way: the WS server's relays on the durable lane
>   and an RTC relay's forwards share them across senders today."; "Inbound only": "Inbound only.
>   Relayed durable streams then stay cross-sender at the relay's outbound store." Answer: "Scope
>   outbound too (Recommended)".
> - Decided without asking: the rows written before the deploy are not migrated and expire by their
>   5-minute TTL, by the maintainer's standing rule "no migration"; the sender-chosen stamps do not
>   change, since once streams are per sender a sender can only harm its own stream.

### D899

- Date: 2026-12-02
- Status: In force
- Question: Does a copy under its own dedup key become a duplicate after that key's window while the
  owner row lives?
- Options: in the record below, where the source lists them.
- Decision: "Yes, the id governs (Recommended)". One id and sender is admitted once while its owner
  row lives, whatever key or window a copy names.
- Reason not recorded.
- Code and tests: `packages/shared/alm/inbound/README.md`
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "The caps (S7), the live id and its own dedup window", lines 5249 to
  5262; #1018.

Record, verbatim from the source:

> - **The caps (S7), the live id and its own dedup window, 2026-12-02.** Asked: "Caps slice 5 (#1018),
>   the live-id refusal you ruled (an id is live "While owner row lives", about an hour): implemented
>   that way, it also makes a copy under its OWN dedup key a duplicate after that key's dedup window,
>   while the owner row lives. Two existing RTC tests relied on the old reading: `semantic-key` with a
>   0 window, and `msg-id` with a 0 window and no deadline, where a repeat round past the window was
>   `admitted` and now is `duplicate`; delivery stays once per peer. So for one id and sender, a dedup
>   window shorter than the owner row no longer admits a later copy. Is that what you want?" Options:
>   "Yes, the id governs (Recommended)": "Keep it: one id and sender is admitted once while its owner
>   row lives, whatever key or window a copy names. The inbound README states that a dedup window
>   shorter than the owner row no longer readmits the same id; the two RTC tests keep their new
>   `duplicate` expectations."; "Only another key": "Narrow the rule: the owner row makes a copy a
>   duplicate only when it names another dedup key; a copy under its own key keeps that key's window
>   as before (a semantic-key or msg-id copy past its window is admitted again)." Answer: "Yes, the id
>   governs (Recommended)" (S7, queue item 10).

### D900

- Date: 2026-12-02
- Status: Superseded by D902
- Question: How does the live-id rule hold on the in-memory (volatile) lane, where an unreceipted
  owner row is reclaimed at the next sweep?
- Options: in the record below, where the source lists them.
- Decision: "Keep the row to deadline+30s (Recommended)". The volatile lane keeps an unreceipted
  message's owner row until its deadline plus the 30 s receipt grace.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "The caps (S7), the volatile lane's owner row", lines 5263 to 5277; #1018.

Record, verbatim from the source:

> - **The caps (S7), the volatile lane's owner row, 2026-12-02.** Asked: "Correction to the earlier
>   live-id question: on the in-memory (volatile) lane, an UNRECEIPTED message's owner row is
>   reclaimed at the lane's next sweep (at most 60 s), not kept to the deadline plus the receipt grace
>   as my option text said. A reviewer probe (#1018): after the sweep, a copy under another key is
>   admitted and delivered twice. This affects every browser's in-memory lane on both carriers and an
>   API server in memory mode; a PostgreSQL-mode server keeps only instance-local RTC signals in
>   memory, so its data is not affected. What should the live-id rule do there?" Options: "Keep the
>   row to deadline+30s (Recommended)": "The volatile lane keeps an unreceipted message's owner row
>   until its deadline plus the 30 s receipt grace instead of reclaiming it at the next sweep, so the
>   rule holds there as on the durable lane. Memory only, no database write; it costs one small row
>   per live unreceipted message for its deadline, inside the volatile budgets."; "State it as a
>   limit": "No change: the limits page and the docs say that on the in-memory lane the live-id rule
>   for an unreceipted message ends when the lane's sweep reclaims it, within 60 s, after which a copy
>   under another key is admitted again." Answer: "Keep the row to deadline+30s (Recommended)" (S7,
>   queue item 10).

### D901

- Date: 2026-12-02
- Status: In force
- Question: What does the receipt record write for a copy that is a duplicate only by its live id?
- Options: as asked, in [the AppInbox direct-write registry](../../app-inbox-direct-write-registry.md), entry `alm-receipt-record`.
- Decision: "Open nothing; end approved (Recommended)". A copy whose first head is gone opens nothing
  and gets no receipt; a copy that finds the head open and complete may end it.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "The caps (S7), the receipt record for a live-id duplicate", lines 5278
  to 5300; #1018.

### D902

- Date: 2026-12-02
- Status: In force
- Question: What does the volatile lane keep for the live-id rule, given the memory the kept owner
  rows cost?
- Options: in the record below, where the source lists them.
- Decision: "Keep a small id marker (Recommended)". A small id-and-sender marker is kept until the
  deadline plus 30 s (at most an hour) and the owner row is reclaimed at the sweep as before. Memory
  only, no database write; an entry costs about 200 bytes (corrected 2026-12-03).
- Reason, as the question or the chosen option gives it: The kept owner rows were not bounded by the
  volatile budget, which counts an arrival for 30 s only.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "The caps (S7), the volatile lane's memory cost", lines 5301 to 5320; #1018.

Record, verbatim from the source:

> - **The caps (S7), the volatile lane's memory cost, 2026-12-02.** Asked: "A second correction, to
>   your ruling "Keep the row to deadline+30s" (#1018). My option text said it costs one small row per
>   live unreceipted message "inside the volatile budgets"; the re-review shows that is wrong: the
>   volatile budget counts an arrival for 30 s only, so the kept owner rows are not bounded by it.
>   Measured by reading: about 1,830 owner rows held per message a second of steady unreceipted
>   traffic (3,600 at the 60-minute cap), where it was at most about 60; the lane's 60-second sweep
>   decodes every owner row; and on an API server in memory mode each row carries the room's recipient
>   list, so rows grow with room size. A browser receiving 10 unreceipted messages a second would hold
>   about 18,000 such rows. Which do you choose?" Options: "Keep a small id marker (Recommended)":
>   "Keep the rule, but hold only a small id-and-sender marker until the deadline plus 30 s (at most
>   an hour) and reclaim the owner row at the sweep as before: same live-id answer, a few tens of
>   bytes an entry, nothing for the sweep to decode. Memory only, no database write; the docs state
>   the entry count per message a second."; "Keep the owner row, state cost": "Keep the change as
>   built: the owner row stays until the deadline plus 30 s (at most an hour); the docs and limits
>   page state the memory figures above."; "State it as a limit": "Undo the change: the sweep reclaims
>   an unreceipted message's owner row as before (within 60 s), and the limits page says the live-id
>   rule ends there for an unreceipted in-memory message, after which a copy under another key is
>   admitted again." Answer: "Keep a small id marker (Recommended)" (S7, queue item 10). Correction
>   (2026-12-03, #1018): an entry costs about 200 bytes (its key, its row object and its map slot),
>   not "a few tens of bytes an entry" as the option text said; the count bound stands.

### D903

- Date: 2026-12-02
- Status: In force
- Question: Is held-send charging (a retry charged at each 2 s deadline for a not-ready recipient)
  fixed before 1.0?
- Options: in the record below, where the source lists them.
- Decision: "Stated limit (Recommended)". A stated limit: charged a retry at each 2 s deadline, ends
  `receipt-exhausted` after about 9 s; a release can send more than one copy, which the page drops.
- Reason, as the question or the chosen option gives it: The cost of the fix (a hold per recipient) is
  out of proportion to an effect the at-least-once contract already covers.
- Code and tests: `docs/rallar-alm-limits.md`
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "Rulings of 2026-12-02 on the leftovers", held-send charging, lines 5647
  to 5659; #1023.

Record, verbatim from the source:

> - **Held-send charging, 2026-12-02.** Asked: "Held-send charging: five backlog lines with one cause
>   (backlog 1211-1237). A receipted send's retry timer decides "held" per attempt, not per recipient.
>   Read in code on main: a recipient whose connection is not ready is charged a retry at each 2 s
>   deadline, so the receipt ends `receipt-exhausted` after about 9 s; a later release can hand the
>   carrier more than one copy, which the page drops as a duplicate; a held send commits one timer row
>   per timeout (up to 15 at a 30 s deadline). No message is lost, and none reaches an application
>   twice beyond the at-least-once contract. The fix is a hold per recipient (a send row per recipient
>   per attempt): a large slice of its own, inside the approved outbound store. What should happen to
>   it?" Options: "Stated limit (Recommended)"; "Fix before 1.0". Answer: "Stated limit
>   (Recommended)". That option read: "Print one entry in the limits page ("charged a retry at each 2
>   s deadline, ends receipt-exhausted after about 9 s; a release can send more than one copy, which
>   the page drops") and remove the five backlog lines. No work before 1.0; the cost of the fix is out
>   of proportion to an effect the at-least-once contract already covers." The WS server half of the 9 s figure is the backlog's and roadmap row D693's statement, not traced in code.

### D904

- Date: 2026-12-02
- Status: In force
- Question: Queue claims and lease recovery: what is fixed?
- Options: in the record below, where the source lists them.
- Decision: "Queue the fix (Recommended)". The IndexedDB sweep past 64 rows, the bounded claim read,
  the circuit and the starved sweep; the lease-end index after C2's reclaim. No database write on an
  incoming path changes.
- Reason, as the question or the chosen option gives it: All are latency, not loss; the lease-end
  index is an IndexedDB schema change that waits for the reclaim of an unreadable store.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, leftovers, queue claims and lease recovery, lines 5660 to 5673; #1023.

Record, verbatim from the source:

> - **Queue claims and lease recovery, 2026-12-02.** Asked: "Queue claims and lease recovery: four
>   backlog lines with one owner, the work queue's claim code (backlog 1288-1330). Read on main: (1)
>   no store orders RESERVED rows by lease end, so with more than a page of them a lapsed lease is
>   noticed up to 10 s late, and on IndexedDB the timeout sweep reads only 64 reserved rows per type,
>   so a lease lapsed behind 64 live ones waits until rows ahead of it settle; (2) a claim reads past
>   expired and spent rows with no bound; (3) the dequeue circuit still claims rows it has gated; (4)
>   the timeout sweep is starved under a backlog. All are latency, not loss. A full fix needs an index
>   on lease end: on IndexedDB that is a schema change, which strands stores until the reclaim of an
>   unreadable store (C2, queue item 8) exists. What should happen?" Options: "Queue the fix
>   (Recommended)"; "Sweep fix + stated limit"; "Stated limit only". Answer: "Queue the fix
>   (Recommended)". That option read: "One new queue item, "queue claim and lease recovery": the
>   IndexedDB sweep past 64 rows, the bounded claim read, the circuit and the starved sweep now; the
>   lease-end index after C2's reclaim. No database write on an incoming path changes. The four
>   backlog lines stay as its detail until it lands." (queue item 23).

### D905

- Date: 2026-12-02
- Status: In force
- Question: When does an outbound commit take the sender's version fence?
- Options: in the record below, where the source lists them.
- Decision: "Queue it after #1003 (Recommended)". Fence a commit on its sender only when its decision
  read a row the sender's messages share (D780's read-derived rule); its design puts the AppInbox
  question first.
- Reason, as the question or the chosen option gives it: Commits that touch one message's rows only
  compete for the sender's one version row.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, leftovers, the sender's version fence, lines 5674 to 5689; #1023.

Record, verbatim from the source:

> - **The sender's version fence, 2026-12-02.** Asked: "The sender's version fence (backlog 1394-1405,
>   two lines, one lever). Read on main: several outbound commits take the sender's version fence
>   although they touch one message's rows only: a message end (`fencesSender: true`), each ACK
>   window, the first-hop wait's commits, a repair hint's follow-up and the not-yet-in-sync retry
>   schedule. So a server publication's receipt windows compete for the server's one version row; D780
>   already removed this for dispatch, and R1's note places the receipt backlog in this fence. A stray
>   `nack-retry` after an end is the same lever and harmless. The fix applies D780's read-derived rule
>   to those commits (medium). It changes which fence rows commits on incoming control paths write in
>   the approved outbound store, so before any code it needs the AppInbox question in the rule's
>   words; that question is not decided here. It also waits for #1003, which rewrites the same file.
>   What should happen?" Options: "Queue it after #1003 (Recommended)"; "Close into R1's ceiling".
>   Answer: "Queue it after #1003 (Recommended)". That option read: "A new queue item: fence a commit
>   on its sender only when its decision read a row the sender's messages share. Unblocked by #1003
>   merging; its design puts the AppInbox question to you first. The two backlog lines stay as its
>   detail." (queue item 24). Read for the message end and the retry schedule; the ACK window, the
>   first-hop wait and the repair hint's commits are the backlog's statement.

### D906

- Date: 2026-12-02
- Status: In force
- Question: How are the granted-topic preview's leftovers placed?
- Options: in the record below, where the source lists them.
- Decision: "Harden now, state two (Recommended)". Five small fixes in one hardening item; the D503
  re-subscribe and the witness resync are printed as preview limits; the joiner grant (D494) and the
  version floor (D484) go after 1.0.
- Reason not recorded.
- Code and tests: `docs/rallar-alm-limits.md`
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, leftovers, granted topics and subscriptions, lines 5690 to 5706; #1023.

Record, verbatim from the source:

> - **Granted topics and subscriptions, the preview's leftovers, 2026-12-02.** Asked: "Granted topics
>   and subscriptions ship as preview (decision 4), promoted when each has a consumer, hosted evidence
>   and its open items closed. Nine leftovers on them still hold, none tracked by the plan. Five are
>   small fixes, each read in code: a re-granted election resumes only at the next renewal, up to 20 s
>   (one assert in `browser-topic-subscriptions.ts`); the planner and the generic resolver trust the
>   default resolver alone to narrow a granted audience (two guards); held sends of sessions `a` and
>   `a:b` would wait on each other (one key encoding); the archived-room test would pass on a stuck
>   row (one line). Two are not small: a re-subscribe on one connection counts as one subscription, a
>   deliberate choice (D503); and a session that witnesses ordered copies while deliveries are pending
>   resynchronizes at its next delivered copy (medium fix). Two are new capability: a declared grant
>   for joiners (D494) and a grants-only version floor (D484). None needs a write outside AppInbox.
>   How do you want them placed?" Options: "Harden now, state two (Recommended)"; "All wait for
>   promotion"; "Harden now, fix the witness too". Answer: "Harden now, state two (Recommended)". That
>   option read: "One new queue item, "granted-topic hardening": the five small fixes in one pull
>   request, unblocked now. The D503 re-subscribe and the witness resync are printed as preview limits
>   and their backlog lines removed. The joiner grant and the version floor go to section 5.8, after
>   1.0." (queue item 25). Whether a session id can hold a colon is not established.

### D907

- Date: 2026-12-02
- Status: In force
- Question: R11: is a lost only or last frame of an `ack: 'none'` stream recovered?
- Options: in the record below, where the source lists them.
- Decision: "Stated limit (Recommended)". Printed: a send with ack 'none' has no receipt; a lost only
  or last frame of an ordered stream is never recovered and nothing reports it; ask `receiver` when
  the end of a stream must arrive. The relay double-fault case is printed beside it; a stream-end
  statement goes after 1.0.
- Reason not recorded.
- Code and tests: `docs/rallar-alm-limits.md`,
  `packages/tests/shared/alm/lost-repair-frame-stream.test.ts`
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, leftovers, R11, lines 5707 to 5720; #1023.

Record, verbatim from the source:

> - **R11, a lost only or last frame of an `ack: 'none'` stream, 2026-12-02.** Asked: "R11, a Decide
>   item with no ruling yet: a lost only or last frame of an `ack: 'none'` stream is not recovered. On
>   an ordered track a lost frame is repaired only when a later frame reveals the gap; with no receipt
>   and no later frame, nothing reveals it and nothing reports it. The backlog calls it "a stated
>   limit of the design", pinned by `lost-repair-frame-stream.test.ts`, with one open decision:
>   whether an `ack: 'none'` stream should state its end. That would be a new wire statement. One more
>   unreceipted loss joins this ruling: over RTC, a frame can be lost when a relay's layout changes
>   twice inside one overlap window and the copy on the new path is also lost (derived from code, no
>   test pins it). Neither is printed in the limits page today. How do you rule R11?" Options: "Stated
>   limit (Recommended)"; "Build a stream end". Answer: "Stated limit (Recommended)". That option
>   read: "Print it: "A send with ack 'none' has no receipt; a lost only or last frame of an ordered
>   stream is never recovered and nothing reports it. Ask `receiver` when the end of a stream must
>   arrive." The double-fault case is printed beside it. Both backlog lines are removed and R11
>   closes. A stream-end statement goes to section 5.8, after 1.0."

### D908

- Date: 2026-12-02
- Status: In force
- Question: R14: what happens to an exhausted presence-summary row?
- Options: in the record below, where the source lists them.
- Decision: "Count and report (Recommended)". The outbox reader counts and logs each exhausted outbox
  row by type, the admin read reports it, and the runbook gains a line; the lost delta stays lost
  until the room's next change.
- Reason not recorded.
- Code and tests: `packages/shared/services/outbox-queue-reader.ts`
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, leftovers, R14, lines 5721 to 5734; #1023.

Record, verbatim from the source:

> - **R14, an exhausted presence-summary row, 2026-12-02.** Asked: "R14 (Should, no queue item): a
>   presence-summary work row that fails 20 attempts goes `FAILED`, and its delta is never sent. Read
>   on main: the outbox reader (`packages/shared/services/outbox-queue-reader.ts`) sets no exhaustion
>   hook, though the inbox dequeuer documents one, so nothing counts or reports the row. Members then
>   keep a stale presence summary until the next change in that room writes a new delta. Two fixes are
>   possible, both small. Counting and logging writes no row. A finalizer that enqueues the delta
>   again is a write by a worker, not on an incoming path; its pull request would say so. Which fix is
>   queued?" Options: "Count and report (Recommended)"; "Count, report and send again"; "Stated limit
>   only". Answer: "Count and report (Recommended)". That option read: "Queue a small item: the outbox
>   reader counts and logs each exhausted outbox row by type, the admin read reports it, and the
>   runbook gains a line. The lost delta stays lost until the room's next change; the limits page says
>   so in one sentence." The sentence "Members then keep a stale presence summary until the next
>   change in that room writes a new delta" was the session's inference when it asked; what the limits
>   page prints follows what the code was then read to do (queue item 28).

### D909

- Date: 2026-12-02
- Status: In force
- Question: C5: whose clock times a queue retry?
- Options: in the record below, where the source lists them.
- Decision: "Queue the fix (Recommended)". `next_ts` comes from the database's clock (`now()` plus the
  backoff), not the API process's.
- Reason, as the question or the chosen option gives it: Each retry otherwise comes early or late by
  the drift between the two clocks.
- Code and tests: `packages/shared-server/queuebox/postgres/p-sql-queue-box.ts`
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, leftovers, C5, lines 5735 to 5750; #1023.

Record, verbatim from the source:

> - **C5, the retry's clock, 2026-12-02.** Asked: "C5 (Should, no queue item): queue retries compare
>   an application clock with the database's. Read on main: a released row's `next_ts` is written from
>   the API process's clock (`p-sql-queue-box.ts:392`) and the next claim compares it with
>   PostgreSQL's `now()`; the backlog calls it "latency, not correctness": each retry comes early or
>   late by the drift between the two clocks. A second effect of the same drift is in flight as draft
>   #1022: an outbound fact the expiry sweep deleted on the database's clock read as a corrupt record,
>   and #1022 makes it read as expired (its PostgreSQL test failed 3 of 4 cases without the fix, by
>   its own report; nobody outside it has checked the diff). #1022 does not touch the retry's
>   `next_ts`, and it leaves one read it names, `readCapturedPolicy`'s missing-row arm. The retry fix
>   is small (compute `next_ts` in SQL from `now()` plus the backoff) but sits in the queue every path
>   shares, AppInbox included, so it runs the PostgreSQL integration and medium-scale gates. It writes
>   the same row with another value. What should happen to the retry half?" Options: "Queue the fix
>   (Recommended)"; "Operator limit". Answer: "Queue the fix (Recommended)". That option read: "A new
>   small queue item after #1022: `next_ts` from the database's clock, red-first with a skewed
>   injected clock, plus the read #1022 leaves. C5 records #1022 as in flight for the expiry half."
>   (queue item 30).

### D910

- Date: 2026-12-02
- Status: In force
- Question: A8: does ALM 1.0 wait for the session store in `auth.ts`?
- Options: in the record below, where the source lists them.
- Decision: "Not an ALM 1.0 item (Recommended)". Not an ALM item: it is the auth session, and the
  backlog line stays with D642's ruled shape. `readLane` closes because D611 keeps it.
- Reason, as the question or the chosen option gives it: No ALM mode depends on it.
- Code and tests: `packages/shared/api/auth.ts`
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, leftovers, A8, lines 5751 to 5763; #1023.

Record, verbatim from the source:

> - **A8, the session store in `auth.ts`, 2026-12-02.** Asked: "A8 (Should), the session store in
>   `packages/shared/api/auth.ts`. Read on main: the file keeps one module-wide session (`let
>   configuredStorageKind`, `let activeStorageKind`, `let memorySession`, lines 7-9); 26 non-test
>   files and 26 test files import it. D642 ruled its replacement as a slice of its own: an injected
>   session-store port with a Web Storage implementation in shared-web, both games at once, no
>   compatibility global. Nothing is built, and the plan's A8 names the file without the ruled shape.
>   It is browser state only, no database write, and about 52 files. It is the auth session, not an
>   ALM surface: no ALM mode depends on it. Does ALM 1.0 wait for it?" Options: "Not an ALM 1.0 item
>   (Recommended)"; "Queue it before 1.0". Answer: "Not an ALM 1.0 item (Recommended)". That option
>   read: "Take it out of A8. The backlog line stays, restated with D642's ruled shape, as work of its
>   own outside the ALM plan. A8 keeps its three ALM leftovers: the unused `createDefault*` roots and
>   `validateALMessageInput` are queued as one small deletion, and `readLane` closes because D611
>   keeps it." The file counts in the question were the checking agent's; a recount the same day with `git grep 'shared/api/auth'` finds 26 non-test files and 46 test files, about 72 in all, not 52. The ruling does not rest on the count.

### D911

- Date: 2026-12-02
- Status: In force
- Question: G8: does the control decoder keep accepting a gap NACK that names no range?
- Options: in the record below, where the source lists them.
- Decision: "Restate, then refuse (Recommended)". The 13 tests are restated to production shapes, then
  the decoder refuses a gap NACK with no range. It changes D692's call on this one point.
- Reason, as the question or the chosen option gives it: No producer sends one, and under decision 5
  web and API deploy together, so the refusal costs no peer.
- Code and tests: `packages/tests/shared/al-control.test.ts`
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, leftovers, G8, lines 5773 to 5785; #1023.

Record, verbatim from the source:

> - **G8, a gap NACK that names no range, 2026-12-02.** Asked: "G8 (Should, no queue item): tests pin
>   a shape no producer emits. Read on main: the control decoder still accepts a gap NACK that names
>   no missing range (`packages/tests/shared/al-control.test.ts:230`, "accepts a gap NACK that names
>   no missing range"), and the backlog lists 13 tests built on that shape; no producer sends one. It
>   stays legal by a call the building session made on its own (roadmap row D692: "a range-less gap
>   NACK stays legal"), which you have not confirmed. The backlog's own next step: restate each test
>   to its production shape, then refuse a rangeless gap NACK. No deployed sender emits one, so the
>   refusal costs no peer; under decision 5 web and API deploy together. The work is medium, mostly
>   tests, and overlaps #1003's control admission paths. What do you rule?" Options: "Restate, then
>   refuse (Recommended)"; "Restate the tests only"; "Leave as is". Answer: "Restate, then refuse
>   (Recommended)". That option read: "A new queue item after #1003: the 13 tests restated to
>   production shapes, then the decoder refuses a gap NACK with no range. It changes D692's call on
>   this one point." (queue item 31).

### D912

- Date: 2026-12-02
- Status: In force
- Question: Does the WS server keep the order of a room's messages on the wire?
- Options: in the record below, where the source lists them.
- Decision: "Stated limit (Recommended)". Printed: the WS server does not keep the order of a room's
  messages on the wire; a Rallar receiver's hop ordering restores the order of an ordered track; an
  unordered send promises no order.
- Reason, as the question or the chosen option gives it: Keeping wire order needs a send chain per
  recipient in the fan-out, medium work that costs latency.
- Code and tests: `docs/rallar-alm-limits.md`
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, leftovers, the WS server's wire order, lines 5802 to 5817; #1023.

Record, verbatim from the source:

> - **The WS server's wire order, 2026-12-02.** Asked: "The WS server's wire order (a sub-line of the
>   backlog's "one ordered track" entry). As recorded in the receipt record README, not traced in code
>   for this triage: when two messages of one track are handed off close together on one process, the
>   WS server writes each room fan-out separately and keeps no order between them; a raw socket read
>   14 frames out of order in one loaded run, and a Rallar receiver's ordered delivery restored the
>   order every time. Nothing was lost or duplicated. An unordered send promises no order, and an
>   ordered one is put back in order by the receiver. Keeping wire order would need a send chain per
>   recipient in the fan-out: medium work, and it costs latency. What should happen?" Options: "Stated
>   limit (Recommended)"; "Probe it first". Answer: "Stated limit (Recommended)". That option read:
>   "Print: "The WS server does not keep the order of a room's messages on the wire. A Rallar
>   receiver's hop ordering restores the order of an ordered track; an unordered send promises no
>   order." Remove the backlog sub-line." The question's sentence "Nothing was lost or duplicated"
>   holds at the application and not on the wire: the backlog sub-line this ruling removes also
>   recorded 5 frames read twice at the raw socket in one run of one track at 10 a second, and the
>   receipt record README says the subscriber was handed each message once. The final review of
>   #1023 found the difference; the limits page states both.

### D913

- Date: 2026-12-02
- Status: In force
- Question: Does a page's live publication lane span rooms?
- Options: in the record below, where the source lists them.
- Decision: "Stated limit (Recommended)". Printed: a page's live publications of one topic and message
  type share one lane, one cadence and one stage budget across every room; a per-room lane is decided
  with RallarActor, after 1.0.
- Reason, as the question or the chosen option gives it: A lane key per room would be a behaviour
  change with no measurement behind it.
- Code and tests: `packages/shared/al-contracts/publication/to-al-publication-stream-key.ts`
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, leftovers, one publication lane across rooms, lines 5818 to 5828; #1023.

Record, verbatim from the source:

> - **One publication lane across rooms, 2026-12-02.** Asked: "One publication lane across rooms (QoS
>   addendum; backlog line on "multi-group producers"). Read on main: the publication stage keys a
>   lane by topic and message type only (`toALPublicationLaneKey` returns `topicId/typeId`), so a page
>   that publishes the same live channel in two rooms has one lane, one cadence and one stage budget
>   for both; the streams inside the lane are per room. The addendum says a wider rule "waits for a
>   measured envelope", and the only multi-room publisher planned is RallarActor, which is after 1.0.
>   A lane key per room would be a behaviour change of medium size, with no measurement behind it.
>   What should happen?" Options: "Stated limit (Recommended)"; "Lane key per room now". Answer:
>   "Stated limit (Recommended)". That option read: "Print: "A page's live publications of one topic
>   and message type share one lane, one cadence and one stage budget across every room it publishes
>   them in." Remove the backlog clause. A per-room lane is decided with RallarActor, after 1.0."

### D914

- Date: 2026-12-02
- Status: In force
- Question: Is the 60 s presence expiry sweep configurable?
- Options: in the record below, where the source lists them.
- Decision: "Stated limit (Recommended)". Printed for operators: a session can stay present up to 60 s
  past its lease; the interval is not configurable.
- Reason, as the question or the chosen option gives it: No key is added that nobody has asked for.
- Code and tests: `docs/rallar-alm-limits.md`
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, leftovers, the presence expiry sweep, lines 5829 to 5842; #1023.

Record, verbatim from the source:

> - **The presence expiry sweep, 2026-12-02.** Asked: "The presence expiry sweep (QoS addendum;
>   backlog "window of the durable judgement"). Read on main: a lapsed presence lease is removed by a
>   sweep that runs every 60 s (`DEFAULT_PRESENCE_EXPIRY_RECONCILIATION_INTERVAL_MSECS = 60_000`,
>   passed as a constant in `create-api-v1-runtime.ts:384`), so a session can stay present up to 60 s
>   past its lease; there is no configuration key. This is the presence declared without a socket; a
>   session lost with its server is covered by the 90 s bound of R3. A configuration key is small and
>   adds no write. What should happen?" Options: "Stated limit (Recommended)"; "Make it configurable".
>   Answer: "Stated limit (Recommended)". That option read: "Print for operators: "A lapsed presence
>   lease is removed by a sweep that runs every 60 s, so a session can stay present up to 60 s past
>   its lease. The interval is not configurable." Remove the backlog line. No key is added that nobody
>   has asked for." The sentence "This is the presence declared without a socket; a session lost with
>   its server is covered by the 90 s bound of R3" was the session's reading of R3's note, not checked
>   in code. The backlog line said more than the sweep: a session whose socket closed before its
>   AppInbox close committed is expected one retry longer too, and the limits page prints both.

### D915

- Date: 2026-12-02
- Status: In force
- Question: R9: can one frame follow a message's end or cancel?
- Options: in the record below, where the source lists them.
- Decision: "Stated limit (Recommended)". Printed: at most one frame of the message can still leave
  after `cancel()` resolves, and a receiver may deliver it; ignore a late copy by its message id.
- Reason, as the question or the chosen option gives it: The race is inherent: a fence narrows the
  window but cannot close it, because the carrier write is not in the guard's transaction.
- Code and tests: `docs/rallar-alm-limits.md`
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, leftovers, R9, lines 5843 to 5854; #1023.

Record, verbatim from the source:

> - **R9, one frame after a message's end, 2026-12-02.** Asked: "R9 (Should), its first half: one
>   frame can follow a message's end. Read on main: the send guards are read before the carrier runs
>   and are not fenced (`readSendGuards` in `al-outbound-admission-store.ts`), so an end or a cancel
>   that lands between the guard read and the carrier write does not stop that one frame (D686); the
>   backlog says "fence the guard read on it; no step ruled". A fence on the message's version narrows
>   the window but cannot close it, because the carrier write is not in the guard's transaction. R9's
>   second half, a cancel that dies with its page, is already carried by decision 9 and the open #999.
>   What should happen to the frame half?" Options: "Stated limit (Recommended)"; "Fence the guard
>   read". Answer: "Stated limit (Recommended)". That option read: "Print: "A cancel or an end races a
>   copy already on its way to the carrier: at most one frame of the message can still leave after
>   `cancel()` resolves, and a receiver may deliver it. Ignore a late copy by its message id." Remove
>   the backlog line. The race is inherent."

### D916

- Date: 2026-12-02
- Status: In force
- Question: G6: how does the lane say what a sender wrote?
- Options: in the record below, where the source lists them.
- Decision: "Build it, with item 1 (Recommended)". A product diagnostic, `frame-written`, stated by
  the carrier's sink, and then the cells that read it.
- Reason, as the question or the chosen option gives it: A lane cell cannot tell a repair commit from
  an ACK-timeout retry that wrote a frame, so several cells assert less than they could.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, leftovers, G6, lines 5855 to 5866; #1023.

Record, verbatim from the source:

> - **G6, what a sender wrote, 2026-12-02.** Asked: "G6 (Should, no queue item): the lane cannot say
>   what a sender wrote. The backlog's words: "The lane needs a frame-written signal to say more."
>   Today a lane cell cannot tell a repair commit from an ACK-timeout retry that wrote a frame, so
>   several cells assert less than they could. The fix is a product diagnostic, `frame-written`,
>   stated by the carrier's sink, and then the cells that read it. It ships in the browser facade,
>   which the open #999 measures at 347,280 of 348,160 bytes (340 KiB), so it very likely needs a
>   budget rise, put to you when measured. It writes nothing to a database. Its files are the ones
>   #998 and #999 change, so it lands after them. What should happen?" Options: "Build it, with item 1
>   (Recommended)"; "State it as a lane limit". Answer: "Build it, with item 1 (Recommended)". That
>   option read: "G6 joins queue item 1 (the lane's intermittents and the count), after #998 and #999:
>   the `frame-written` diagnostic, then the cells that need it. The two harness lines (fixed users,
>   about 160 refused room creates a run) join it too."

### D917

- Date: 2026-12-02
- Status: In force
- Question: A3, group 1 of 10: are the calls made while building in D645 and D646 (make-before-break
  routing) the maintainer's rulings?
- Options: in the record below, where the source lists them.
- Decision: "Confirm, fix the two (Recommended)". The calls are the maintainer's rulings as built; an
  incoming accepted offer closes replaced edges oldest first, as an outgoing one does, and one
  predicate drops a planned layout the accepted one has passed.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "The decision rows made while building, confirmed or changed on
  2026-12-02 (A3)", 1 of 10, lines 5877 to 5895; #1023.

Record, verbatim from the source:

> - **D645 and D646, make-before-break routing.** Asked: "Decision rows, 1 of 10: make-before-break
>   routing (D645, D646), calls the building session made on 2026-11-14 that A3 does not list. The
>   rows' own words. D645: "The half split of the window and the 16-entry history guard were ruled by
>   the controller while building and are open to the maintainer." D646: "The ranking under the
>   connection cap for the early dial and the not-yet-in-sync answer to a planned-layout neighbour
>   were ruled by the controller while building and are open to the maintainer." What main does today
>   (read): forwarding over the replaced layout for the first half of the 15 s window, admission for
>   all of it; at most 16 replaced layouts kept; at a full cap accepted peers win, early dials take
>   free slots, replaced edges close last; a frame from a neighbour that promoted the planned layout
>   first is answered `not-yet-in-sync`. Two leftovers sit on these calls: an incoming connection from
>   a newly accepted neighbour is refused while the cap is full of replaced edges, though an outgoing
>   one closes them (`compute-connection-cap-spend.ts:49-54`); and a planned layout the accepted one
>   has passed still counts for up to 60 s. Both fixes are small and browser-only. Do you confirm the
>   calls?" Options: "Confirm, fix the two (Recommended)"; "Confirm as built, state both"; "Change a
>   call". Answer: "Confirm, fix the two (Recommended)". That option read: "D645's split and guard and
>   D646's ranking and answer are your rulings as built. One new queue item, "RTC routing: the cap and
>   a stale planned layout": an incoming accepted offer closes replaced edges oldest first, as an
>   outgoing one does, and one predicate drops a planned layout the accepted one has passed." (queue
>   item 32). D645's window split was on A3's list already.

### D918

- Date: 2026-12-02
- Status: In force
- Question: A3, group 2 of 10: are the calls made while building in D647 (lane determinism) the
  maintainer's rulings?
- Options: in the record below, where the source lists them.
- Decision: "Confirm (Recommended)". Confirmed as built.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "The decision rows made while building, confirmed or changed on
  2026-12-02 (A3)", 2 of 10, lines 5896 to 5905; #1023.

Record, verbatim from the source:

> - **D647, lane determinism.** Asked: "Decision rows, 2 of 10: lane determinism (D647). The row's own
>   words: "Lane determinism: every lane cell starts from a declared, settled room." ... "Ruled by the
>   controller (2026-11-14); cost if wrong: one slice of lane code and its documents." What it
>   decided: a cell settles through three barriers on existing reads (`connected`,
>   `formation-settled`, `armed`) before its body runs, set by the recipe option `cellSettle: { kind:
>   'barriered', rtcReplacedLayoutOverlapMs }`; and the lane variables `_ORDER`, `_SEED`, `_ROOMS` and
>   `_ONLY`, where `_ONLY` supersedes the earlier row D638. You set only the acceptance, on
>   2026-11-14. It is built (`alm-conformance-scenario-definition.ts:35`) and the lane runs on it
>   daily; the open #998 adds a re-settle after a mid-cell change on top of it. Test tooling only. Do
>   you confirm it?" Options: "Confirm (Recommended)"; "Change it". Answer: "Confirm (Recommended)".

### D919

- Date: 2026-12-02
- Status: In force
- Question: A3, group 3 of 10: are the calls made while building in D650, D651, D652 and D695
  (measurement and the local baseline) the maintainer's rulings?
- Options: in the record below, where the source lists them.
- Decision: "Confirm (Recommended)". Confirmed: one home for nearest-rank and the histogram, the four
  stage figures, lane cells asserting relations and not latency, and the refusal order.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "The decision rows made while building, confirmed or changed on
  2026-12-02 (A3)", 3 of 10, lines 5906 to 5920; #1023.

Record, verbatim from the source:

> - **D650, D651, D652 and D695, measurement and the local baseline.** Asked: "Decision rows, 3 of 10:
>   measurement and the local baseline (D650, D651, D652, D695). The rows' own words. D650: "The
>   measurement home, under D642. `packages/shared/measurement` owns `computeNearestRank`,
>   `BoundedHistogram` ... and `computeSameRegimeComparison`" ... "Each caller keeps its own answer
>   for no samples: the primitive returns `undefined` and does not choose a zero." ... "Ruled by the
>   controller (2026-11-16), under D642". D651: "The stage reports per session and payload-free
>   `selectionAgeMs`, `selectionToAdmissionMs`, `drainMessagesPercent` and `drainBytesPercent` as
>   `BoundedHistogram`s on the fixed bounds" ... "Ruled by the controller (2026-11-16), under D642,
>   amended by D656". D652: "The lane reads invariants, not deltas" ... "Ruled by the controller
>   (2026-11-16), under D642, amended by D656". D695: "Chosen while building and not asked: the order
>   refusals come before `different-regime`, and runs of one instant are refused." Your own rulings
>   D656, D672 and D695 already settled the band (10 % or 5 ms) and the run order. Still unconfirmed:
>   the one home for nearest-rank and the histogram, the four stage figures, lane cells asserting
>   relations and not latency, and the refusal order. All built; no gate reads the figures. Do you
>   confirm them?" Options: "Confirm (Recommended)"; "Change one". Answer: "Confirm (Recommended)".

### D920

- Date: 2026-12-02
- Status: In force
- Question: A3, group 4 of 10: are the calls made while building in D653, D654, D658 and D659 (the
  topology plan record and the leave repair) the maintainer's rulings?
- Options: in the record below, where the source lists them.
- Decision: "Confirm (Recommended)". Confirmed, D659's hashed spread among unmeasured pairs included.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "The decision rows made while building, confirmed or changed on
  2026-12-02 (A3)", 4 of 10, lines 5921 to 5937; #1023.

Record, verbatim from the source:

> - **D653, D654, D658 and D659, the plan record and the leave repair.** Asked: "Decision rows, 4 of
>   10: the topology plan record and the leave repair (D653, D654, D658, D659). The rows' own words.
>   D653: "The plan record, under D642. Every published RTC topology plan carries one
>   `RtcTopologyPlanRecord`" ... "Ruled by the controller (2026-11-16), under D642, amended by D655".
>   D654: "One definition of attach, repair and reshape, under D653. `resolveTopologyPlanChange` ...
>   is the only place a plan is named" ... "Ruled by the controller (2026-11-16), under D653, amended
>   by D655 and D657". D658: "The leave repair as built, under D657. The four connect helpers of
>   `tree-dynamics-connect.ts` share one step, the existing `withInsertedEdge`" ... "Ruled by the
>   controller (2026-11-16), under D657". D659: "The ruling named the largest measured RTT; the spread
>   is the room graph's own unmeasured-pair weight, chosen while building so the complete graph reuses
>   the file that builds it, and it is open to the maintainer." Your rulings D655 and D657 answered
>   every question D653 and D654 left open. Still unconfirmed: how D658 factors the leave-repair
>   helpers, and D659's spread: an unmeasured pair weighs the worst measured RTT plus a hashed spread,
>   where your words tied all unmeasured pairs at the largest RTT. The spread changes only
>   tie-breaking between unmeasured pairs. All built and read in code. Do you confirm them?" Options:
>   "Confirm (Recommended)"; "Confirm all but the spread"; "Change another". Answer: "Confirm
>   (Recommended)".

### D921

- Date: 2026-12-02
- Status: In force
- Question: A3, group 5 of 10: are the calls made while building in D668 and D666 (the fault-proof
  harness) the maintainer's rulings?
- Options: in the record below, where the source lists them.
- Decision: "Confirm (Recommended)". Confirmed as built; all four are test harness only.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "The decision rows made while building, confirmed or changed on
  2026-12-02 (A3)", 5 of 10, lines 5938 to 5948; #1023.

Record, verbatim from the source:

> - **D668 and D666, the fault-proof harness.** Asked: "Decision rows, 5 of 10: the fault-proof
>   harness (D668, and two leftovers of D666). The rows' own words. D668: "Controller's choices: the
>   counts live with the page's connection and add up across every arming of one `faultId`, so a
>   reload starts them again; the order is strict, so a repeated value fails." D666: "Controller
>   choices: the target names follow the `RALLAR_API_BASE_URL` suffixes; a restart log is
>   `<log>.restart-<n>`; the lifecycle owner became a class with a state read so that a refusal is
>   decided before a control is called." Your ruling D672 confirmed D666's targets and restore and
>   D667; it did not name D668's two choices, D666's log name or its class. All four are test harness
>   only: no product path reads them, and the backlog already states that a reload restarts the
>   counts. Do you confirm them?" Options: "Confirm (Recommended)"; "Change one". Answer: "Confirm
>   (Recommended)".

### D922

- Date: 2026-12-02
- Status: In force
- Question: A3, group 6 of 10: are the calls made while building in D692 (recovery under loss) the
  maintainer's rulings?
- Options: in the record below, where the source lists them.
- Decision: "Confirm, fix two (Recommended)". The remaining readings are the maintainer's rulings as
  built; the end completes a superseded `ack-timeout` row, and a timed receipt row without
  `firstAttempt` is refused, not read as an older build's row (the no-legacy rule).
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "The decision rows made while building, confirmed or changed on
  2026-12-02 (A3)", 6 of 10, lines 5949 to 5968; #1023.

Record, verbatim from the source:

> - **D692, recovery under loss.** Asked: "Decision rows, 6 of 10: recovery under loss (D692, with the
>   calls it names in D676, D678, D679, D681, D682, D685 and D689). The row's own words: "The
>   controller's rulings made while building D677 to D690, not the maintainer's, each with its cost if
>   wrong." ... "Each is on the maintainer's list." Its readings, in the row's order: `disposed` stays
>   silent to a duplicate; a gap NACK that names no range stays legal; the repair budget is keyed by
>   the receiver that misses the sequence ("open: whether a relay may spend it"); the repair-attempt
>   row moved to a new key with no old-shape reader; two pins of D573 and the D640 characterization
>   restated; the ended marker is a field on the stored row, written on every terminal settlement; no
>   marker without a stored row; "Superseded `ack-timeout` rows a moved deadline leaves are not
>   completed by the end; cost, one no-op work item per moved deadline"; held means every copy (D689);
>   "`firstAttempt` is optional ... one place an older row is read, not refused (for the maintainer)";
>   the inbound double dispatch is no stop; later requests for an ended message are refused without a
>   wire answer. Already settled: its first reading was overturned by D694; the rangeless gap NACK is
>   refused by your ruling today (G8); the budget and the relay go to decision 10's design;
>   held-per-copy is today's stated limit. Do you confirm the rest?" Options: "Confirm, fix two
>   (Recommended)"; "Confirm as built"; "Change another". Answer: "Confirm, fix two (Recommended)".
>   That option read: "The remaining readings are your rulings as built. Two small fixes join the
>   small-fixes queue item, after #1019: the end completes a superseded `ack-timeout` row, and a timed
>   receipt row without `firstAttempt` is refused, not read as an older build's row (the no-legacy
>   rule)." (queue item 26).

### D923

- Date: 2026-12-02
- Status: In force
- Question: A3, group 7 of 10: are the calls made while building in D696, D698, D699 and D701 (the
  held-send path) the maintainer's rulings?
- Options: in the record below, where the source lists them.
- Decision: "Confirm (Recommended)". Confirmed as built.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "The decision rows made while building, confirmed or changed on
  2026-12-02 (A3)", 7 of 10, lines 5969 to 5987; #1023.

Record, verbatim from the source:

> - **D696, D698, D699 and D701, the held-send path.** Asked: "Decision rows, 7 of 10: the held-send
>   path (D696, D698, D699, D701). The rows' own words. D696: "The controller's calls, each the
>   maintainer's to overrule: the snapshot version travels on the authority's answer
>   (`PendingAuthority` `authorized.snapshotVersion`, absent when no room audience was read ...); the
>   replay's authority applies ingress's addressee check, beyond the design's letter ...; the composed
>   fixture runs 12 engine passes per step at one clock reading ...; a kept send that names no
>   deadline keeps the kept row's deadline ...; the hand-over is called in `replayAuthorized` ...; the
>   translation lives in `ws-queue-box-server-receipt-aggregation.ts` ...; the publisher recipe uses a
>   10 s deadline and a witness broadcast ...; `fenced-catch-up` over `ws` gains `acknowledged` ...;
>   the PostgreSQL case waits the existing 5 s ...; two api-v1 statements are restated (D698)." D698:
>   "The controller ruled them restated to the design's table (cost if wrong: none, since a wrong
>   statement fails)". D699: "The controller ruled that no case is added and the finding recorded".
>   D701 (1): "the narrowed audience is `['origin']`, not empty ... (the controller's call; cost if
>   wrong: none)". You approved the design these serve on 2026-11-20, and your ruling D701 already
>   confirmed four of them: the addressee check ("It stands"), the hand-over's call site, the 5 s
>   budget and the publisher recipe's wait. Still unconfirmed: the snapshot version field, the 12-pass
>   fixture, the no-deadline kept send, where the translation lives, the `fenced-catch-up` model,
>   D698, D699 and D701 (1). Do you confirm them?" Options: "Confirm (Recommended)"; "Change one".
>   Answer: "Confirm (Recommended)".

### D924

- Date: 2026-12-02
- Status: In force
- Question: A3, group 8 of 10: are the calls made while building in D704, D705, D707, D708, D722,
  D727, D728, D729 and D734 (the relay statement rules, part C) the maintainer's rulings?
- Options: in the record below, where the source lists them.
- Decision: "Confirm (Recommended)". Confirmed, including D728's current key and D734's cutover to
  `al.control.nack.v5` that refuses `v4`.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "The decision rows made while building, confirmed or changed on
  2026-12-02 (A3)", 8 of 10, lines 5988 to 6005; #1023.

Record, verbatim from the source:

> - **D704, D705, D707, D708, D722, D727, D728, D729 and D734, the relay statement rules' part C.**
>   Asked: "Decision rows, 8 of 10: the relay statement rules, part C (D704, D705, D707, D708, D722,
>   D727, D728, D729, D734). The rows' own words. D703 says of them: "Cost if wrong: none is a
>   controller's call; each is the maintainer's to restate." D704: "`isALOwnWord`, which the
>   controller placed in `al-contracts/receipt-proof/al-receipt-proof.ts` rather than the plan's
>   `al-control.ts`". D705: "The controller's call: the forward set is the transition's, not stored
>   state". D707: "The controller's calls: five unnamed pins restated". D708: the copy pin "restated
>   to `duplicate`" and "`never-sent` added to the black-box safe view's list of guard names". D727:
>   "The controller ruled 11 further pins restated". D728: "(controller's option B: no key was frozen
>   for such a send, none stored)", so a relayed unreceipted gap NACK is verified against the key the
>   room registers for that recipient now. D729: "`readUpstreamPeerId` is a required runtime
>   dependency (controller, by the required-by-default rule ...)". D734: "Controller's calls:
>   `nack.v5` (`v4` refused `unsupported`), room-size grant, lazy read." D722: "(the controller's
>   call; cost if wrong: none, the receiver re-checks)". Two are behavioural: D728's current key, and
>   D734's cutover to `al.control.nack.v5` that refuses `v4`; the limits page already prints what that
>   cutover costs an open tab across a deploy. D729's other call was replaced by your ruling 18. The
>   rest are file placement and test restatements. Do you confirm them?" Options: "Confirm
>   (Recommended)"; "Change one". Answer: "Confirm (Recommended)".

### D925

- Date: 2026-12-02
- Status: In force
- Question: A3, group 9 of 10: are the calls made while building in D601 to D606 and the controller
  parts of D582, D586, D595 and D597 (Slice 8's receipt statements) the maintainer's rulings?
- Options: in the record below, where the source lists them.
- Decision: "Confirm (Recommended)". They are the maintainer's rulings as built and as later rulings
  amended them.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "The decision rows made while building, confirmed or changed on
  2026-12-02 (A3)", 9 of 10, lines 6006 to 6025; #1023.

Record, verbatim from the source:

> - **D601 to D606 and the controller parts of D582, D586, D595 and D597, Slice 8's receipt
>   statements.** Asked: "Decision rows, 9 of 10: Slice 8's receipt statements (D601 to D606, and the
>   controller parts of D582, D586, D595 and D597), made on 2026-11-11. A3's table names the range
>   D513 to D641, which holds them, but A3's text names Slices 3 to 7 and D607 to D641 only, so they
>   were never put to you. The rows' own words. D601: "C1, the statement rule. Two child controls (ACK
>   or NACK) about one recipient are one statement when they name it and either carry the same proof
>   identity ... or are both that recipient's own word on its own channel" ... "Ruled by the
>   controller (2026-11-11, in planning)". D602: "The bounded re-forward. ... Ruled by the controller
>   during execution". D603: "The outside-list capacity check spares a listed recipient. ... Ruled by
>   the controller during execution (2026-11-11, against the plan's 'the check stays')". D604: "The
>   three observation cells as built." D605: "The receipt-role identity join reads the ending
>   receipt." D606: "One statement is a proof and what it signs. ... Ruled by the controller in the
>   fix wave". D582: "(a controller ruling, overruling the plan's `missing-proof` for an honest
>   non-recipient hop-end)". Since then your rulings replaced D601's permissive fallback ("Forward
>   every control") and closed D606's pairwise encode, and you approved the relay-rules design built
>   on D601 and D606. D602 is S4, where relay-side verification was declined. D603 to D605 are
>   untouched. Signed receipts through relays ship as preview. Do you confirm them?" Options: "Confirm
>   (Recommended)"; "Change one". Answer: "Confirm (Recommended)". That option read: "D601 to D606 and
>   the controller parts of D582, D586, D595 and D597 are your rulings as built and as your later
>   rulings amended them. A3's text is corrected to name Slice 8."

### D926

- Date: 2026-12-02
- Status: In force
- Question: A3, group 10 of 10: does D403's `setPublisher` stay?
- Options: in the record below, where the source lists them.
- Decision: "Replace by construction (Recommended)". D403's call is changed: the publisher is
  constructed before the cluster publication, as D649 did for the connection service.
- Reason, as the question or the chosen option gives it: The code standard bans setter injection
  ("Visible construction"); it was the one call found that contradicts a standing rule.
- Code and tests:
  `packages/shared/services/ws-queue-box-server/ws-queue-box-server-cluster-publication.ts`
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "The decision rows made while building, confirmed or changed on
  2026-12-02 (A3)", 10 of 10, lines 6026 to 6039; #1023, #1118.

Record, verbatim from the source:

> - **D403, `setPublisher`.** Asked: "Decision rows, 10 of 10: `setPublisher` (D403, Release 7). The
>   row's own words: "V1c formation tail 6: controller rulings from the final review; the connect
>   asserts its read twice, `setPublisher` stays." The setter is still on main: `setPublisher` in
>   `ws-queue-box-server-cluster-publication.ts:69`, called from `ws-queue-box-server-service.ts:814`.
>   The code standard bans setter injection ("Visible construction ... construct dependencies before
>   consumers"), and you had the connection service's setters replaced by construction in D649 ("In
>   this PR"). Row D410 lists "D403's `setPublisher`" as deferred; nothing confirms it. It is the one
>   call found that contradicts a standing rule. Replacing it is small, in server composition only,
>   with no database write; the open #1002 and #1003 both change the service file, so it would land
>   after them. What do you rule?" Options: "Replace by construction (Recommended)"; "Keep it,
>   registered". Answer: "Replace by construction (Recommended)". That option read: "D403's call is
>   changed: the publisher is constructed before the cluster publication, as D649 did for the
>   connection service. It joins the small-fixes queue item, after #1002 and #1003." (queue item 26).
>   Built in #1118.

### D927

- Date: 2026-12-02
- Status: In force
- Question: T1 ruling 9: how does a track whose sequences reach WS out of order close?
- Options: in the record below, where the source lists them.
- Decision: "Track-level hand-over (Recommended)". When any sequence of a track goes to WS, every
  lower sequence of that track still live on RTC is handed over first, in order.
- Reason, as the question or the chosen option gives it: Otherwise recipients wait for a sequence the
  server dropped as stale, a regression from main for the fresh-send case.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-fallback-continuity.md`](../../../plans/active/alm-fallback-continuity.md) at
  `2bce325bb6`, section 7, "Rulings", 9, lines 492 to 503; #1006.

Record, verbatim from the source:

> 9. 2026-12-02, a question from slice 1's final review. Asked: "Fallback continuity slice 1 (#1006), Fable review. A
>    track's sequences can reach WS out of order: send 3 takes an admission-time fallback (no-route, circuit-open,
>    congested) or hands over first, while send 2 is still live on RTC and hands over after it. The server reads 3, then
>    drops 2 as stale. Recipients told by 3's record that they were sent 2 wait for a 2 the server never forwards. This was
>    proven in a scratch test, and for the fresh-send case it is a regression from main. How should it close?"
>    - Options:
>      - "Track-level hand-over (Recommended)"
>      - "Server forwards late copies"
>      - "Pin red, stated limit"
>    - Answer: "Track-level hand-over (Recommended)".
>    - When any sequence of a track goes to WS, every lower sequence of that track still live on RTC is handed over first,
>      in order. Slice 1 builds it.

### D928

- Date: 2026-12-02
- Status: In force
- Question: T1 ruling 10: do both carriers' volatile pairs of one session share one memory backend?
- Options: in the record below, where the source lists them.
- Decision: "Share one memory backend (Recommended)". Yes, so the latest-value row is shared on the
  volatile lane as it is on the durable one.
- Reason, as the question or the chosen option gives it: Otherwise a handed-over volatile latest-value
  send still counts as current on WS when a later send on the same key stayed on RTC.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-fallback-continuity.md`](../../../plans/active/alm-fallback-continuity.md) at
  `2bce325bb6`, section 7, "Rulings", 10, lines 504 to 515; #1006.

Record, verbatim from the source:

> 10. 2026-12-02, a question from slice 1's third fix round. Asked: "Ruling 10 (T1 slice 1, item D). Each carrier's
>     volatile memory pair has its own memory backend, so the shared supersedence row (its latest-value row per key)
>     covers only the durable pairs. Result: an unsequenced volatile latest-value send that is handed over to WS still
>     counts as current on WS when a later send on the same key stayed on RTC. The receiver can get the stale value late.
>     Durable pairs already share one IndexedDB namespace for heads and supersedence. What should slice 1 do?"
>     - Options:
>       - "Share one memory backend (Recommended)"
>       - "Stated limit for 1.0"
>       - "Fold into slice 2"
>     - Answer: "Share one memory backend (Recommended)".
>     - Both carriers' volatile pairs of one session use one memory backend, so the latest-value row is shared on the
>       volatile lane as it is on the durable one. Slice 1 builds it.

### D929

- Date: 2026-12-03
- Status: In force
- Question: How is a busy lane's late boundary treated (P12)?
- Options: in the record below, where the source lists them.
- Decision: "Drift is the contract (Recommended)". The drift is the contract; a point at or above the
  cadence is gated on what its stage measured admitted. No product change.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "Put by #1031", P12, lines 4131 to 4136; #1031.

Record, verbatim from the source:

> - **P12 again, with its figure.** A busy lane's boundary runs about 2 ms late on a loaded 4-CPU
>   machine, which costs 2 % of a grid's opportunities at a 100 ms cadence, 4 % at 50 ms and 5 to
>   6 % at 33 ms (P12). Options: "Drift is the contract (Recommended)": keep the drift as the
>   contract and gate a point at or above the cadence on what its stage measured admitted, as
>   #1031's test does; "Put the boundary on a grid"; "Gate a cadence-dependent share". Answer:
>   "Drift is the contract (Recommended)". No product change; P12 is closed.

### D930

- Date: 2026-12-03
- Status: In force
- Question: How is a publication workload point offered above its cadence parameterised (P1, P12)?
- Options: in the record below, where the source lists them.
- Decision: "A required `lateness` parameter (Recommended)". A required `lateness` parameter,
  `not-measured` or `measured`, which turns diagnostics on on the publishers' pages.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "#1031's decisions", first, lines 4493 to 4497; #1031.

Record, verbatim from the source:

> - **How a rate above the cadence is parameterised (P1, P12).** Options: a required `lateness`
>   parameter, `not-measured` or `measured`, which turns diagnostics on on the publishers' pages
>   (taken); measure whenever the interval is under the cadence, with no parameter; read the
>   boundaries from the subscribers' arrival times, with no diagnostics. If wrong: one parameter and
>   its validator are renamed or removed; the figures stay. Confirmed: "A required `lateness` parameter (Recommended)".

### D931

- Date: 2026-12-03
- Status: In force
- Question: Where does the lateness regime start (P12)?
- Options: in the record below, where the source lists them.
- Decision: "At or above the cadence (Recommended)". At a send interval not longer than the cadence; a
  point at or above it retains one value and has no loss and no churn.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "#1031's decisions", second, lines 4498 to 4501; #1031.

Record, verbatim from the source:

> - **Where the regime starts (P12).** Options: at a send interval not longer than the cadence,
>   P12's "at or above the cadence" (taken), which also refuses the unmeasured point at exactly the
>   cadence that `main` admitted; only under the cadence. A point at or above it retains one value
>   and has no loss and no churn, each refused. If wrong: one comparison and three refusals change. Confirmed: "At or above the cadence (Recommended)".

### D932

- Date: 2026-12-03
- Status: In force
- Question: What does a point at or above the cadence gate (P12)?
- Options: in the record below, where the source lists them.
- Decision: "Nothing lateness-dependent (Recommended)". Every offered frame staged, every staged value
  settled, no boundary less than a cadence after the one before, and each subscriber getting
  `minReceiveRatio` of what its room's stages measured admitted.
- Reason, as the question or the chosen option gives it: A share of the grid's admissions is ruled out
  by P12, and report-only would pass a broken run.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "#1031's decisions", third, lines 4502 to 4506; #1031.

Record, verbatim from the source:

> - **What such a point gates (P12).** Options: nothing that depends on lateness: every offered
>   frame staged, every staged value settled, no boundary less than a cadence after the one before,
>   and each subscriber getting `minReceiveRatio` of what its room's stages measured admitted
>   (taken); a share of the grid's admissions, which the ruling rules out; report only, which a
>   broken run would pass. If wrong: the test's gates are replaced once P12 is decided again. Confirmed: "Nothing lateness-dependent (Recommended)".

### D933

- Date: 2026-12-03
- Status: In force
- Question: Is the registry entry for the in-memory live-id marker (`toALInboundLiveIdMarkerKey`,
  class browser-or-memory) accepted?
- Options: in the record below, where the source lists them.
- Decision: "Accept the entry (Recommended)". Accepted. The entry records a memory-only marker and
  adds no database write.
- Reason not recorded.
- Code and tests: `docs/app-inbox-direct-write-registry.md`
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "The caps (S7), the live-id marker's registry entry", lines 5321 to
  5335; #1018.

Record, verbatim from the source:

> - **The caps (S7), the live-id marker's registry entry, 2026-12-03.** Asked: "#1018 (caps slice 5,
>   live-id refusal) adds one entry to docs/app-inbox-direct-write-registry.md and its pins: the row
>   family `toALInboundLiveIdMarkerKey`, class browser-or-memory. It records the in-memory live-id
>   marker you ruled on 2026-12-02 ("Keep a small id marker (Recommended)": memory only, no database
>   write). Do you accept that registry entry? What I read on head 4092e3615: the marker is a key and
>   two booleans in the in-memory pair, written only after a call that throws for any transaction but
>   an in-memory one, with tests pinning that no durable lane writes it; `check:direct-writes` reports
>   that one entry. The database writes of this pull request you approved on 2026-12-02 in the rule's
>   words; this entry adds none. One correction to what you approved: the option text said "a few tens
>   of bytes an entry"; the description's risk section now says about 200 bytes each, up to 3,600
>   entries per unreceipted message a second at the hour cap (about 0.7 MB per message a second)."
>   Options: "Accept the entry (Recommended)"; "Accept, but shrink the marker"; "Hold #1018". Answer:
>   "Accept the entry (Recommended)" (S7, queue item 10). Since #1018 merged `main` with #1005, which
>   removed the owner row's `originAuthenticated`, the marker holds a key and one boolean,
>   `deliveredLocally`.

### D934

- Date: 2026-12-03
- Status: In force
- Question: Caps enforcement, decision D1 of #1029: what does a frame the connection gate refuses get?
- Options: in the record below, where the source lists them.
- Decision: "NACK if it decodes (Recommended)". The `overloaded` NACK when the frame decoded to a data
  message whose claimed sender is the connection's peer, inside the 10-a-second budget; silent
  otherwise.
- Reason, as the question or the chosen option gives it: The ruling gives a refused sender one NACK
  and words its budget per connection.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "The caps (S7), enforcement (slice 6, #1029)", D1, lines 5341 to 5347; #1029.

Record, verbatim from the source:

> - D1. What a frame the connection gate refuses gets. Options: (a) dropped silently, always; (b)
>   the `overloaded` NACK when the frame decoded to a data message whose claimed sender is the
>   connection's peer, inside the 10-a-second budget, silent otherwise; (c) close the connection.
>   Taken: (b), since the ruling gives a refused sender one NACK and words its budget per
>   connection. Cost if wrong: up to 10 small frames a second written to a flooding connection;
>   switching to (a) deletes one call. Answer (2026-12-03): "NACK if it decodes (Recommended)"; (b),
>   as built.

### D935

- Date: 2026-12-03
- Status: In force
- Question: Caps enforcement, decision D2 of #1029: what `ALMessageRejection` code does a capacity
  refusal carry?
- Options: in the record below, where the source lists them.
- Decision: "A new `capacity` (Recommended)". A new code `capacity`, the refusal's own code and the
  browser's word for the same thing.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "The caps (S7), enforcement (slice 6, #1029)", D2, lines 5348 to 5353; #1029.

Record, verbatim from the source:

> - D2. The `ALMessageRejection` code of a capacity refusal. Options: (a) `oversized`, the code the
>   router's payload cap already pairs with an `overloaded` NACK, no contract change; (b) a new
>   `overloaded`; (c) a new `capacity`, the refusal's own code, the browser's word for the same
>   thing, and already in the black-box observation allowlist. Taken: (c). Cost if wrong: one
>   union member to rename; `Record<code, number>` holders (the cell's `rejectedByCode` and its
>   tests) gain a key. Answer (2026-12-03): "A new `capacity` (Recommended)"; (c), as built.

### D936

- Date: 2026-12-03
- Status: In force
- Question: Caps enforcement, decision D3 of #1029: what NACK reason does a refusal no retry can cure
  get?
- Options: in the record below, where the source lists them.
- Decision: "`overloaded` for all (Recommended)". `overloaded` for every limit, as the ruling is
  worded.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "The caps (S7), enforcement (slice 6, #1029)", D3, lines 5354 to 5359; #1029.

Record, verbatim from the source:

> - D3. The NACK reason for a refusal no retry can cure (`deadline-horizon`, `id-length`, a cost
>   above a burst). Options: (a) `overloaded` for every limit, as the ruling is worded; (b) a
>   terminal reason (`unsupported`) for those, so the origin ends the send at once. Taken: (a).
>   Cost if wrong: such a receipted send is offered three more times and ends `receipt-exhausted`
>   instead of ending rejected at once; (b) is a later change of one mapping. Answer (2026-12-03):
>   "`overloaded` for all (Recommended)"; (a), as built.

### D937

- Date: 2026-12-03
- Status: In force
- Question: Caps enforcement, decision D4 of #1029: what shape is the NACK budget?
- Options: in the record below, where the source lists them.
- Decision: "A contract figure (Recommended)". A figure of the limits contract,
  `connection.refusalNackRate`, default 10 a second with a burst of 10, configurable and shown in the
  admin read; the burst of 10 is confirmed.
- Reason, as the question or the chosen option gives it: Limits are contract, figures are
  configuration.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "The caps (S7), enforcement (slice 6, #1029)", D4, lines 5360 to 5365; #1029.

Record, verbatim from the source:

> - D4. The NACK budget's shape. Options: (a) a constant in code; (b) a figure of the limits
>   contract, `connection.refusalNackRate`, default 10 a second with a burst of 10, configurable
>   and shown in the admin read. Taken: (b), under "Limits are contract, figures are
>   configuration"; the burst of 10 is not ruled. Cost if wrong: one more figure in the admin read,
>   OpenAPI and recipe. Answer (2026-12-03): "A contract figure (Recommended)"; (b), as built; this
>   also confirms the burst of 10.

### D938

- Date: 2026-12-03
- Status: In force
- Question: Caps enforcement, decision D5 of #1029: what does a refusal past the NACK budget get?
- Options: in the record below, where the source lists them.
- Decision: "Silent, and counted (Recommended)". Refused silently and counted
  (`refusalNacks.withheld`).
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "The caps (S7), enforcement (slice 6, #1029)", D5, lines 5366 to 5369; #1029.

Record, verbatim from the source:

> - D5. What a refusal past the NACK budget gets. Options: (a) refused silently and counted
>   (`refusalNacks.withheld`); (b) NACKs queued for later. Taken: (a). Cost if wrong: a receipted
>   sender learns of the refusal at its first-hop deadline instead of at once. Answer (2026-12-03):
>   "Silent, and counted (Recommended)"; (a), as built.

### D939

- Date: 2026-12-03
- Status: In force
- Question: Caps enforcement, decision D6 of #1029: is there a retry-after on the wire?
- Options: in the record below, where the source lists them.
- Decision: "No retry-after (Recommended)". None; the refusals' internal retry-after, horizon and
  field values, which nothing read, are deleted.
- Reason, as the question or the chosen option gives it: A new `retryAfterMs` changes the control
  codec, and an older client refuses the NACK.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "The caps (S7), enforcement (slice 6, #1029)", D6, lines 5370 to 5374; #1029.

Record, verbatim from the source:

> - D6. A retry-after on the wire. Options: (a) none; (b) a new optional `retryAfterMs` on
>   `ALNackPayload`. Taken: (a); (b) changes the control codec and an older client refuses the
>   NACK. Cost if wrong: clients retry on their first-hop schedule, not the bucket's. Answer
>   (2026-12-03): "No retry-after (Recommended)"; (a), as built; the refusals' internal retry-after,
>   horizon and field values, which nothing read, are deleted.

### D940

- Date: 2026-12-03
- Status: In force
- Question: Caps enforcement, decision D7 of #1029: where do the figures become configuration?
- Options: in the record below, where the source lists them.
- Decision: "Sparse `wsCapacityLimits` (Recommended)". A top-level `wsCapacityLimits`, sparse, merged
  over the shared defaults, with one JSON environment override.
- Reason, as the question or the chosen option gives it: Writing every figure out puts the ruled
  figures in two places; one variable per figure adds 18 names to the allowlist.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "The caps (S7), enforcement (slice 6, #1029)", D7, lines 5375 to 5380; #1029.

Record, verbatim from the source:

> - D7. Where the figures become configuration. Options: (a) a top-level `wsCapacityLimits`,
>   sparse, merged over the shared defaults, with one JSON environment override; (b) every figure
>   written out in `defaults-config.json`; (c) one environment variable per figure. Taken: (a); (b)
>   puts the ruled figures in two places, (c) adds 18 names to the allowlist. Cost if wrong: a
>   reshuffle of one decoder and its tests. Answer (2026-12-03): "Sparse `wsCapacityLimits`
>   (Recommended)"; (a), as built.

### D941

- Date: 2026-12-03
- Status: In force
- Question: Caps enforcement, decision D8 of #1029: is there a count-only switch?
- Options: in the record below, where the source lists them.
- Decision: "No switch (Recommended)". None: enforcement is the only mode, and an operator's lever is
  the figures.
- Reason, as the question or the chosen option gives it: Both need a restart, and a mode key keeps the
  counting branch alive at every refusal site.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "The caps (S7), enforcement (slice 6, #1029)", D8, lines 5381 to 5385; #1029.

Record, verbatim from the source:

> - D8. A count-only switch. Options: (a) none: enforcement is the only mode, and an operator's
>   lever is the figures; (b) a `mode: 'count' | 'enforce'` key. Taken: (a); both need a restart,
>   and (b) keeps the counting branch alive at every refusal site. Cost if wrong: turning
>   enforcement off in an incident means raising the figures one by one, not flipping one key.
>   Answer (2026-12-03): "No switch (Recommended)"; (a), as built.

### D942

- Date: 2026-12-03
- Status: In force
- Question: Caps enforcement, decision D9 of #1029: what are the admin read's names?
- Options: in the record below, where the source lists them.
- Decision: "Rename and drop `enforced`". `wouldRefuse` is `refused`, and the always-true `enforced`
  is removed from the counts, the admin read, OpenAPI, the recipe, the cell and the docs. Changed from
  the option taken overnight.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "The caps (S7), enforcement (slice 6, #1029)", D9, lines 5386 to 5392; #1029.

Record, verbatim from the source:

> - D9. The admin read's names. Options: (a) rename `wouldRefuse` to `refused`, keep `enforced`
>   and report `true`; (b) keep the name `wouldRefuse` with a new meaning; (c) rename and drop
>   `enforced`. Taken: (a). Cost if wrong: a breaking rename of an admin field that is days old;
>   the recipe, cell and docs are its only readers in the repository. Answer (2026-12-03): "Rename
>   and drop `enforced`"; changed to option (c): `wouldRefuse` is `refused` and the always-true
>   `enforced` is removed from the counts, the admin read, OpenAPI, the recipe, the cell and the
>   docs.

### D943

- Date: 2026-12-03
- Status: In force
- Question: Caps enforcement, decision D10 of #1029: are tabs from before #1008 exempt from the id
  rule?
- Options: in the record below, where the source lists them.
- Decision: "We don't have any production data to take care of. Not sure what the two options are. No
  legacy to retain, no migration logic or code. Does this answer it?". Enforced now: there is no
  exemption code for old tabs, and such a tab must reload.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "The caps (S7), enforcement (slice 6, #1029)", D10, lines 5393 to 5400; #1029.

Record, verbatim from the source:

> - D10. Tabs from before #1008. Options: (a) enforce now and state that such a tab must reload;
>   (b) exempt `supersedenceKey` from the id rule for one release. Taken: (a); (b) is code written
>   to be deleted and leaves the one unbounded key the rule was ruled to bound. Cost if wrong: a
>   tab left open across the deploy silently loses its live-channel sends over WS until reloaded.
>   Answer (2026-12-03): "We don't have any production data to take care of. Not sure what the two
>   options are. No legacy to retain, no migration logic or code. Does this answer it?"; told that
>   it does (there is no exemption code for old tabs, and the server enforces as built): (a), as
>   built.

### D944

- Date: 2026-12-03
- Status: In force
- Question: Caps enforcement, decision D11 of #1029: does the service's public `acceptIncomingMessage`
  refuse too?
- Options: in the record below, where the source lists them.
- Decision: "Refuse there too (Recommended)". The sender gate's refusal as on the socket path, with no
  connection gate.
- Reason, as the question or the chosen option gives it: One path, one answer.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "The caps (S7), enforcement (slice 6, #1029)", D11, lines 5401 to 5404; #1029.

Record, verbatim from the source:

> - D11. The service's public `acceptIncomingMessage`. Options: (a) the sender gate's refusal as on
>   the socket path, no connection gate; (b) leave it counting only. Taken: (a): one path, one
>   answer; its only callers are tests and the room-send cell. Cost if wrong: the cell's 1 × 10/s
>   shape shows refusals. Answer (2026-12-03): "Refuse there too (Recommended)"; (a), as built.

### D945

- Date: 2026-12-03
- Status: In force
- Question: Caps enforcement, decision D14 of #1029: what happens to a refusal whose connection is no
  longer open when its NACK is due?
- Options: in the record below, where the source lists them.
- Decision: "Count it unaddressed (Recommended)". Counted `unaddressed`, with no budget spent and no
  gate state started for the closed generation.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "The caps (S7), enforcement (slice 6, #1029)", D14, lines 5415 to 5420; #1029.

Record, verbatim from the source:

> - D14. A refusal whose connection is no longer open when its NACK is due. Options: (a) counted
>   `unaddressed`, with no budget spent and no gate state started for the closed generation; (b)
>   spend the budget, starting a state for that generation that no close would drop again, and try
>   the peer's other sockets. Taken: (a). Cost if wrong: a sender whose replacing connection is
>   open here misses the NACK of a refusal on its closing one, and its first-hop wait answers
>   instead. Answer (2026-12-03): "Count it unaddressed (Recommended)"; (a), as built.

### D946

- Date: 2026-12-03
- Status: In force
- Question: Caps enforcement, decision D15 of #1029: which NACK budget does the direct path use when
  no frame started the connection's gate state?
- Options: in the record below, where the source lists them.
- Decision: "Start the connection's state (Recommended)". The first refusal NACK starts that
  connection's state: one budget per connection whichever path refused.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "The caps (S7), enforcement (slice 6, #1029)", D15, lines 5421 to 5426; #1029.

Record, verbatim from the source:

> - D15. The direct path's NACK budget, where no frame started the connection's gate state.
>   Options: (a) the first refusal NACK starts that connection's state, which `held.connections`
>   then counts until the connection closes; (b) no NACK on the direct path; (c) a budget map of
>   its own. Taken: (a): one budget per connection whichever path refused. Cost if wrong: the cell's
>   and the tests' connections appear in `held.connections`. Answer (2026-12-03): "Start the
>   connection's state (Recommended)"; (a), as built.

### D947

- Date: 2026-12-03
- Status: In force
- Question: How does the origin admit a control while its durable batch runs (R1b, P4)?
- Options: in the record below, where the source lists them.
- Decision: "Batch admits between claims (Recommended)"; "Every composition (Recommended)"; "A page of
  turns, then direct (Recommended)"; "Accept the design (Recommended)"; "Those waiting when reached
  (Recommended)"; "Run them directly (Recommended)"; "3 s per step, then direct (Recommended)". The
  batch admits waiting controls between claims, in every composition, up to a page of turns and then
  directly; a batch's end runs those waiting when reached, and runs waiting turns directly; a turn
  waits at most 3 s per step behind the claim in flight, then goes direct.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "AppInbox (A10), 2026-11-29", decisions confirmed on 2026-12-03 (R1b and
  P4), lines 5600 to 5622; #1003, #1024, #1025.

Record, verbatim from the source:

> - Decided under the maintainer's overnight instruction of 2026-12-02 and confirmed by the
>   maintainer on 2026-12-03, each asked alone with its options as #1003, #1024 and #1025 state them
>   (R1b and P4, queue item 18):
>   - #1003's one line of registry description moved to #1024: "Move it to its own PR
>     (Recommended)", over "Keep it in #1003". The line itself, asked on 2026-12-03 with its before
>     and after sentences in full. Options: "Accept the line (Recommended)", "Change the wording",
>     "Hold #1024". Ruled: "Accept the line (Recommended)".
>   - How the origin admits a control while its batch runs: "Batch admits between claims
>     (Recommended)", as built.
>   - Where it applies: "Every composition (Recommended)", as built.
>   - The bound: "A page of turns, then direct (Recommended)", as built.
>   - The design itself: "Accept the design (Recommended)".
>   - The batch's end: "Those waiting when reached (Recommended)", as built.
>   - Where the turn queue lives, changed: "Move to shared/resilience (Recommended)", over "Keep it
>     in alm/work". The option read: "A generic turn queue under `packages/shared/resilience/` with
>     its own tests, composed by the ALM work handler; that directory's reviewed density
>     disposition goes from 22 to 23, which you approve by choosing this. One file moves and is
>     renamed; a small follow-up pull request." Recommended against the overnight choice because on
>     2026-10-15 (#668) the maintainer asked that generic mechanisms live as library classes under
>     `packages/shared/resilience/`, composed by the domain class. Built as `BoundedTurnQueue`,
>     with no change in behaviour.
>   - A batch's end with turns waiting: "Run them directly (Recommended)", as built.
>   - A turn's wait behind the claim in flight: "3 s per step, then direct (Recommended)", as built.

### D948

- Date: 2026-12-03
- Status: In force
- Question: Where does the turn queue live?
- Options: in the record below, where the source lists them.
- Decision: "Move to shared/resilience (Recommended)". A generic turn queue under
  `packages/shared/resilience/`, composed by the ALM work handler; built as `BoundedTurnQueue`.
- Reason, as the question or the chosen option gives it: On 2026-10-15 (#668) the maintainer asked
  that generic mechanisms live as library classes under `packages/shared/resilience/`, composed by the
  domain class.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, R1b and P4, the turn queue, lines 5613 to 5620; #1025.

Record, verbatim from the source:

> - Where the turn queue lives, changed: "Move to shared/resilience (Recommended)", over "Keep it
>   in alm/work". The option read: "A generic turn queue under `packages/shared/resilience/` with
>   its own tests, composed by the ALM work handler; that directory's reviewed density
>   disposition goes from 22 to 23, which you approve by choosing this. One file moves and is
>   renamed; a small follow-up pull request." Recommended against the overnight choice because on
>   2026-10-15 (#668) the maintainer asked that generic mechanisms live as library classes under
>   `packages/shared/resilience/`, composed by the domain class. Built as `BoundedTurnQueue`,
>   with no change in behaviour.

### D949

- Date: 2026-12-03
- Status: In force
- Question: Where does a client read the topic policy?
- Options: in the record below, where the source lists them.
- Decision: "A field of /api/config (Recommended)". A field of `/api/config`, `wsTopicPolicy`, read at
  every connect, before any carrier exists.
- Reason, as the question or the chosen option gives it: The policy is the deployment's and not a
  room's.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "Topic-policy advertisement (A7)", lines 6078 to 6082; #1026.

Record, verbatim from the source:

> - **Where a client reads the topic policy.** Options: a field of `/api/config` (Recommended); with
>   the room snapshot; a frame the server sends when a socket opens; a new read route. Taken: a field
>   of `/api/config`, `wsTopicPolicy`. The policy is the deployment's and not a room's; the page reads
>   that response at every connect, before any carrier exists. Cost if wrong: one DTO field, one
>   decoder and two server compositions move. Confirmed: "A field of /api/config (Recommended)", with the note in front of the maintainer that `/api/config` is unauthenticated and now lists declared topic ids and proxy selectors.

### D950

- Date: 2026-12-03
- Status: In force
- Question: What is advertised in the topic policy?
- Options: in the record below, where the source lists them.
- Decision: "The declarations (Recommended)". The server's declarations, so the page runs the server's
  own functions.
- Reason, as the question or the chosen option gives it: A proxy rule may select by type alone, so one
  resolved answer per topic cannot state every answer.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "Topic-policy advertisement (A7)", lines 6083 to 6086; #1026.

Record, verbatim from the source:

> - **What is advertised.** Options: the server's declarations, so the page runs the server's own
>   functions (Recommended); one resolved answer per topic; only the granted and the outbox topic
>   ids. Taken: the declarations. A proxy rule may select by type alone, so the other two cannot
>   state every answer. Cost if wrong: the value's shape changes; the functions stay. Confirmed: "The declarations (Recommended)".

### D951

- Date: 2026-12-03
- Status: In force
- Question: What decides at a page that a topic is granted?
- Options: in the record below, where the source lists them.
- Decision: "The advertised policy alone (Recommended)". The advertised policy alone; the channel
  declaration and the grant-row inference of D517 are deleted, and a channel that disagrees is
  refused.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "Topic-policy advertisement (A7)", lines 6087 to 6092; #1026.

Record, verbatim from the source:

> - **What decides that a topic is granted at a page.** Options: the advertised policy alone, with
>   the channel declaration and the grant-row inference of D517 deleted and a channel that disagrees
>   refused (Recommended); the advertised policy beside the two inferences. Taken: the policy alone.
>   Cost if wrong: a page that relied on a grant row or its own declaration to make a topic granted
>   over RTC, with no server declaration, now sends it as `members` or is refused; the server never
>   treated such a topic as granted. Confirmed: "The advertised policy alone (Recommended)".

### D952

- Date: 2026-12-03
- Status: In force
- Question: Is a live publication on an `outbox` topic delivered over RTC?
- Options: in the record below, where the source lists them.
- Decision: "Refused on every carrier (Recommended)". Refused on every carrier.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "Topic-policy advertisement (A7)", lines 6093 to 6096; #1026.

Record, verbatim from the source:

> - **A live publication on an `outbox` topic over RTC.** Options: refused on every carrier
>   (Recommended); delivered over RTC as a by-design difference. Taken: refused on every carrier.
>   Cost if wrong: an application that publishes live over RTC on an `outbox` topic is refused; no
>   product topic is one. Confirmed: "Refused on every carrier (Recommended)".

### D953

- Date: 2026-12-03
- Status: In force
- Question: Where does a topic-policy refusal surface?
- Options: in the record below, where the source lists them.
- Decision: "On the handle at the origin (Recommended)". At the origin, on the handle, `rejected` with
  a `refused` failure and no attempt, with no hand-over to the other carrier.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "Topic-policy advertisement (A7)", lines 6097 to 6100; #1026.

Record, verbatim from the source:

> - **Where the refusal surfaces.** Options: at the origin, on the handle, `rejected` with a
>   `refused` failure and no attempt, as a granted send without `publish` ends (Recommended); thrown
>   at the call. Taken: at the origin, with no hand-over to the other carrier. Cost if wrong: the
>   refusal moves to the call and three matrix rows change their `by`. Confirmed: "On the handle at the origin (Recommended)".

### D954

- Date: 2026-12-03
- Status: In force
- Question: What happens to a send on a topic the WS server does not carry?
- Options: in the record below, where the source lists them.
- Decision: "Refuse the WS leg only (Recommended)". The WS leg is refused at the origin and RTC is
  left.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "Topic-policy advertisement (A7)", lines 6101 to 6104; #1026.

Record, verbatim from the source:

> - **A topic the WS server does not carry.** Options: refuse the WS leg at the origin and leave RTC
>   (Recommended); refuse on every carrier; leave it to the server. Taken: refuse the WS leg. Relic's
>   authority client sends on a peer-only topic its server could not carry. Cost if wrong: one
>   condition. Confirmed: "Refuse the WS leg only (Recommended)".

### D955

- Date: 2026-12-03
- Status: In force
- Question: How does the topic policy stay current?
- Options: in the record below, where the source lists them.
- Decision: "Read at every connect (Recommended)". Read at every connect; the server's refusal answers
  a page with an older policy, and the skew is listed.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "Topic-policy advertisement (A7)", lines 6105 to 6109; #1026.

Record, verbatim from the source:

> - **How the policy stays current.** Options: read at every connect, the server's refusal answers a
>   page with an older policy, the skew is listed (Recommended); the registry refuses a declaration
>   after `install()`; a policy version on each NACK and a re-read; a push on a reserved topic.
>   Taken: read at every connect. Cost if wrong: a page that never reconnects after a deploy keeps
>   the refusal after the send for the topics that changed. Confirmed: "Read at every connect (Recommended)".

### D956

- Date: 2026-12-03
- Status: In force
- Question: What does `removeTopic` of a granted topic do?
- Options: in the record below, where the source lists them.
- Decision: "Forget the id (Recommended)". `removeTopic` forgets the id once no granted declaration
  names it, so the router, the recipient filters and the advertised policy agree.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "Topic-policy advertisement (A7)", lines 6110 to 6118; #1026.

Record, verbatim from the source:

> - **`removeTopic` of a granted topic.** On `main` the server's granted-topic set never forgot a
>   topic id, so after `removeTopic` the id stayed granted with no declaration: its publications were
>   refused as unknown and its stored rows kept their grant check. The advertised policy is read
>   from the declarations and could not state that. Options: `removeTopic` forgets the id once no
>   granted declaration names it, so the router, the recipient filters and the advertised policy
>   agree, and with implicit topics on the id becomes a `members` topic (Recommended); keep the id
>   granted for the life of the process and advertise removed ids as well. Taken: forget it. No
>   product code calls `removeTopic`. Cost if wrong: a server that removes a granted topic while it
>   runs exposes that topic's later publications, and rows already stored for it, to every member. Confirmed: "Forget the id (Recommended)".

### D957

- Date: 2026-12-03
- Status: In force
- Question: How do the advertised policy and Q5 (#1005) combine at an RTC receiver?
- Options: in the record below, where the source lists them.
- Decision: "Q5 decides (Recommended)". Q5 decides: a frame its origin marked granted is held
  `authority-ahead` while the receiver's snapshot is older, admitted once the refreshed snapshot
  grants its publisher, and refused `no-publish-grant` when a snapshot as new as the frame holds no
  grant.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "Topic-policy advertisement (A7)", lines 6119 to 6130; #1026.

Record, verbatim from the source:

> - **How the advertised policy and Q5 combine at an RTC receiver.** Q5 (#1005, the maintainer's
>   ruling) judges a frame its origin marked granted as granted. A7 makes the receiver's advertised
>   policy, not a grant row, decide what the receiver itself reads as granted. They meet when the
>   origin marked a frame and the receiver's policy does not declare its topic granted, which two
>   pages reach only with different policies. Options: Q5 decides, so the frame is held
>   `authority-ahead` while the receiver's snapshot is older than the frame, admitted once the
>   refreshed snapshot grants its publisher, and refused `no-publish-grant` when a snapshot as new
>   as the frame holds no grant (Recommended); the receiver's policy decides, so the frame is
>   refused `proof-not-required`, as A7 had it before #1005 merged. Taken: Q5 decides. Cost if
>   wrong: one condition in `computeRtcPublicationAdmission` and the two expectations of
>   `rtc-publication-authority-refresh.test.ts`; until then a page with an older policy delivers a
>   marked frame by its snapshot's grants, where the other option drops it. Confirmed: "Q5 decides (Recommended)".

### D958

- Date: 2026-12-03
- Status: In force
- Question: Is a declared topic's `maxPayloadBytes` advertised and bound before a send leaves the
  page, on every carrier?
- Options: in the record below, where the source lists them.
- Decision: "Bind on every carrier (Recommended)". Advertised and bound at the origin on every
  carrier.
- Reason, as the question or the chosen option gives it: A7 exists so that ws, rtc and
  rtc-with-ws-fallback answer one send the same way.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "Topic-policy advertisement (A7)", lines 6132 to 6141; #1034.

Record, verbatim from the source:

> **Ruled on 2026-12-03, the question A7 left open.** The question as the controller session put it:
> "should a declared topic's `maxPayloadBytes` be advertised in the topic policy and bind a send
> before it leaves the page, and on RTC as well as WS? Today the page does not know the figure; over
> WS the server's `overloaded` NACK answers after the send, and over RTC nothing binds it. The
> session gave no recommendation; the one below is mine, on the ground that A7 exists so that ws,
> rtc and rtc-with-ws-fallback answer one send the same way." Options: "Bind on every carrier
> (Recommended)": advertise it and refuse an oversized send at the origin on every carrier, like
> decision 4, at the cost that a peer-to-peer send larger than a topic's declared figure is refused
> although no server would carry it; "Bind the WS leg only"; "Leave it a stated limit". Answer, word
> for word as relayed: "Bind on every carrier (Recommended)".

### D959

- Date: 2026-12-03
- Status: In force
- Question: What does CRDT do when the bound refuses an oversized update?
- Options: in the record below, where the source lists them.
- Decision: "Refuse, and CRDT tells the app (Recommended)". CRDT states the refusal to the
  application, so `applyLocal`'s caller learns that the edit did not propagate.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "Topic-policy advertisement (A7)", lines 6143 to 6157; #1034, #1044.

Record, verbatim from the source:

> **Ruled on 2026-12-03, what that ruling means for CRDT.** Found while building it (#1034): the
> CRDT topics declare a limit (16 KiB for an update, 64 KiB for a sync frame), and the browser's
> CRDT sends each update over both carriers and checks no size. Before, an update between 16 and
> 64 KiB reached peers over RTC while the server refused it `overloaded`, unseen by CRDT; with the
> limit bound on every carrier both legs are refused at the origin and the update stays pending on
> the page that made it. The question as the controller session put it, with those facts and the
> note that real update sizes are not known, had four options: "Refuse, and CRDT tells the app
> (Recommended)": as ruled, and CRDT states the refusal to the application, so `applyLocal`'s
> caller learns that the edit did not propagate, a CRDT change in its own slice, #1034 landing
> first with the limit stated; "Refuse, state it as a limit"; "Raise CRDT update to 64 KiB"; "Bind
> the WS leg only". Answer, word for word as relayed: "Refuse, and CRDT tells the app
> (Recommended)". The follow-up starts with a design note put to the maintainer, since it changes
> what the public CRDT surface returns or reports; until it landed (#1044) the application learned
> of a refused update only from the document's sync error in diagnostics, which a test in #1034
> pinned.

### D960

- Date: 2026-12-03
- Status: In force
- Question: R10 decision 1: how is one charge per repair request found across routes?
- Options: in the record below, where the source lists them.
- Decision: "From the count and number (Recommended)". From the receiver's count and the request's
  number, with no stored change: the count is the highest request number charged.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "R10, 2026-12-02", decision 1, lines 6300 to 6313 and 6315 to 6328; #1027.

Record, verbatim from the source:

> Confirmed by the maintainer on 2026-12-03. Each was asked alone with its options as written here,
> and the controller session relayed the answers, word for word: decision 1, "From the count and
> number (Recommended)"; decision 2, ruled as question C below, "Serve each route (Recommended)";
> decision 3, "No, the id keeps the hop (Recommended)"; decision 4, "`failed`, hop-refused
> (Recommended)"; decision 5, "Rule 2 from the NACK history (Recommended)"; decision 6, "At the
> refusal, else next timeout (Recommended)"; decision 7, "No, it stays whole (Recommended)";
> decision 8, "It ends nothing (Recommended)"; decision 9, "No public type change now
> (Recommended)"; decision 10, "Unit and carrier tests (Recommended)"; decision 11, "Yes: nothing
> added or widened (Recommended)"; decision 12, "Raise it to 446 KiB (Recommended)". Each is option
> (a), as built. Decision 11 was put in the AppInbox rule's words: "This writes outside AppInbox:
> rule 1 writes the repair-attempt row and the repair's send rows in the alm-outbound-admission store
> on the transport admission path … two values differ … What AppInbox would cost instead: not
> measured. Is that reading yours too?" Decisions 5, 6 and 9 were confirmed as the state until
> question A is built; question A's ruling, below, replaces them.
>
> […]
>
> 1. **How one charge per request is found across routes.** Keying the attempt identity by the
>    receiver does not by itself stop the double charge: the charge is found by the attempt's send
>    rows, a send row is named by its prepared copy, and the RTC repair planner addresses the copy to
>    the hop that asked. Options: (a) from the receiver's count and the request's number, no stored
>    change: the count is the highest request number charged, and a receiver's requests numbered 1 to
>    `maxRepairs` are served, a higher number finding the budget spent; (b) the charged request
>    numbers recorded in the repair-attempt row, exact, a reshaped stored row and so a maintainer
>    question; (c) the identity change alone, which leaves the double charge. Taken: (a), with the
>    identity change. Cost if wrong: a request lost on the way counts as spent, so with a budget
>    lowered below the receiver's four requests a lost first request leaves a later one refused
>    unserved; a repair request that carries no number counts against the same budget, so a receiver
>    that sends both kinds can draw up to `maxRepairs` of each; and a receiver whose copy changes
>    between reports (a re-plan, or a reload that restarts its numbering) can draw a frame per
>    distinct copy for a request already charged.

### D961

- Date: 2026-12-03
- Status: In force
- Question: R10 decision 3: does the repair hint's id drop the hop too?
- Options: in the record below, where the source lists them.
- Decision: "No, the id keeps the hop (Recommended)". No: each route's hint carries its route in its
  payload, and one id with two payloads is refused as conflicting content.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "R10, 2026-12-02", decision 3, lines 6300 to 6313 and 6335 to 6338; #1027.

Record, verbatim from the source:

> Confirmed by the maintainer on 2026-12-03. Each was asked alone with its options as written here,
> and the controller session relayed the answers, word for word: decision 1, "From the count and
> number (Recommended)"; decision 2, ruled as question C below, "Serve each route (Recommended)";
> decision 3, "No, the id keeps the hop (Recommended)"; decision 4, "`failed`, hop-refused
> (Recommended)"; decision 5, "Rule 2 from the NACK history (Recommended)"; decision 6, "At the
> refusal, else next timeout (Recommended)"; decision 7, "No, it stays whole (Recommended)";
> decision 8, "It ends nothing (Recommended)"; decision 9, "No public type change now
> (Recommended)"; decision 10, "Unit and carrier tests (Recommended)"; decision 11, "Yes: nothing
> added or widened (Recommended)"; decision 12, "Raise it to 446 KiB (Recommended)". Each is option
> (a), as built. Decision 11 was put in the AppInbox rule's words: "This writes outside AppInbox:
> rule 1 writes the repair-attempt row and the repair's send rows in the alm-outbound-admission store
> on the transport admission path … two values differ … What AppInbox would cost instead: not
> measured. Is that reading yours too?" Decisions 5, 6 and 9 were confirmed as the state until
> question A is built; question A's ruling, below, replaces them.
>
> […]
>
> 3. **Whether the hint's id drops the hop too.** Options: (a) no: each route's hint carries its
>    route in its payload, and one id with two payloads is refused as conflicting content; (b) yes,
>    with the route moved out of the payload. Taken: (a). Cost if wrong: two hint rows per request on
>    two routes, as before.

### D962

- Date: 2026-12-03
- Status: In force
- Question: R10 decision 4: what does a receipt end as when one recipient refuses and the others
  confirm?
- Options: in the record below, where the source lists them.
- Decision: "`failed`, hop-refused (Recommended)". `receipt-exhausted`, `hop-refused`, the handle
  `failed`.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "R10, 2026-12-02", decision 4, lines 6300 to 6313 and 6339 to 6346; #1027.

Record, verbatim from the source:

> Confirmed by the maintainer on 2026-12-03. Each was asked alone with its options as written here,
> and the controller session relayed the answers, word for word: decision 1, "From the count and
> number (Recommended)"; decision 2, ruled as question C below, "Serve each route (Recommended)";
> decision 3, "No, the id keeps the hop (Recommended)"; decision 4, "`failed`, hop-refused
> (Recommended)"; decision 5, "Rule 2 from the NACK history (Recommended)"; decision 6, "At the
> refusal, else next timeout (Recommended)"; decision 7, "No, it stays whole (Recommended)";
> decision 8, "It ends nothing (Recommended)"; decision 9, "No public type change now
> (Recommended)"; decision 10, "Unit and carrier tests (Recommended)"; decision 11, "Yes: nothing
> added or widened (Recommended)"; decision 12, "Raise it to 446 KiB (Recommended)". Each is option
> (a), as built. Decision 11 was put in the AppInbox rule's words: "This writes outside AppInbox:
> rule 1 writes the repair-attempt row and the repair's send rows in the alm-outbound-admission store
> on the transport admission path … two values differ … What AppInbox would cost instead: not
> measured. Is that reading yours too?" Decisions 5, 6 and 9 were confirmed as the state until
> question A is built; question A's ruling, below, replaces them.
>
> […]
>
> 4. **What a receipt ends as when one recipient refuses and the others confirm.** A refusal is
>    its recipient's own word, and a later confirmation or outside-audience answer outranks it. Options: (a)
>    `receipt-exhausted`, `hop-refused`, the handle `failed`; (b) `acknowledged`, the refuser set
>    aside as an outside-audience recipient is. Taken: (a). Cost if wrong: a sender that wanted "all
>    who could take it took it" reads `failed` and must read the confirmed list. Over RTC the origin
>    sends a recipient that refused no retry and routes none through it, so a recipient reachable only
>    through it is not retried and the receipt ends by its budget; a copy another hop forwards can
>    still reach the one that refused.

### D963

- Date: 2026-12-03
- Status: Superseded by D971
- Question: R10 decision 5: what is built of rule 2 before the receipt row is ruled?
- Options: in the record below, where the source lists them.
- Decision: "Rule 2 from the NACK history (Recommended)". The rule from the stored NACK history.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "R10, 2026-12-02", decision 5, lines 6300 to 6313 and 6347 to 6350; #1027.

Record, verbatim from the source:

> Confirmed by the maintainer on 2026-12-03. Each was asked alone with its options as written here,
> and the controller session relayed the answers, word for word: decision 1, "From the count and
> number (Recommended)"; decision 2, ruled as question C below, "Serve each route (Recommended)";
> decision 3, "No, the id keeps the hop (Recommended)"; decision 4, "`failed`, hop-refused
> (Recommended)"; decision 5, "Rule 2 from the NACK history (Recommended)"; decision 6, "At the
> refusal, else next timeout (Recommended)"; decision 7, "No, it stays whole (Recommended)";
> decision 8, "It ends nothing (Recommended)"; decision 9, "No public type change now
> (Recommended)"; decision 10, "Unit and carrier tests (Recommended)"; decision 11, "Yes: nothing
> added or widened (Recommended)"; decision 12, "Raise it to 446 KiB (Recommended)". Each is option
> (a), as built. Decision 11 was put in the AppInbox rule's words: "This writes outside AppInbox:
> rule 1 writes the repair-attempt row and the repair's send rows in the alm-outbound-admission store
> on the transport admission path … two values differ … What AppInbox would cost instead: not
> measured. Is that reading yours too?" Decisions 5, 6 and 9 were confirmed as the state until
> question A is built; question A's ruling, below, replaces them.
>
> […]
>
> 5. **What is built before the receipt row is ruled (question A below).** Options: (a) the rule from
>    the stored NACK history; (b) nothing of rule 2; (c) the NACK ends nothing and its sender is
>    retried to the budget's end. Taken: (a). Cost if wrong: the code of (a) is replaced when the row
>    is ruled.

### D964

- Date: 2026-12-03
- Status: Superseded by D971
- Question: R10 decision 6: when does a receipt that owes only refused peers end?
- Options: in the record below, where the source lists them.
- Decision: "At the refusal, else next timeout (Recommended)". At the refusal's commit when it is the
  last answer, else at the next ACK timeout.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "R10, 2026-12-02", decision 6, lines 6300 to 6313 and 6351 to 6354; #1027.

Record, verbatim from the source:

> Confirmed by the maintainer on 2026-12-03. Each was asked alone with its options as written here,
> and the controller session relayed the answers, word for word: decision 1, "From the count and
> number (Recommended)"; decision 2, ruled as question C below, "Serve each route (Recommended)";
> decision 3, "No, the id keeps the hop (Recommended)"; decision 4, "`failed`, hop-refused
> (Recommended)"; decision 5, "Rule 2 from the NACK history (Recommended)"; decision 6, "At the
> refusal, else next timeout (Recommended)"; decision 7, "No, it stays whole (Recommended)";
> decision 8, "It ends nothing (Recommended)"; decision 9, "No public type change now
> (Recommended)"; decision 10, "Unit and carrier tests (Recommended)"; decision 11, "Yes: nothing
> added or widened (Recommended)"; decision 12, "Raise it to 446 KiB (Recommended)". Each is option
> (a), as built. Decision 11 was put in the AppInbox rule's words: "This writes outside AppInbox:
> rule 1 writes the repair-attempt row and the repair's send rows in the alm-outbound-admission store
> on the transport admission path … two values differ … What AppInbox would cost instead: not
> measured. Is that reading yours too?" Decisions 5, 6 and 9 were confirmed as the state until
> question A is built; question A's ruling, below, replaces them.
>
> […]
>
> 6. **When a receipt that owes only refused peers ends.** Options: (a) at the refusal's commit when
>    it is the last answer, else at the next ACK timeout; (b) the NACK history read at every ACK's
>    admission, one more row read per ACK on every carrier. Taken: (a). Cost if wrong: up to one ACK
>    timeout between the last confirmation and `failed`.

### D965

- Date: 2026-12-03
- Status: In force
- Question: R10 decision 7: is a peer's `resync-required` narrowed too?
- Options: in the record below, where the source lists them.
- Decision: "No, it stays whole (Recommended)". No, the relay rejection stays whole (D640).
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "R10, 2026-12-02", decision 7, lines 6300 to 6313 and 6355 to 6357; #1027.

Record, verbatim from the source:

> Confirmed by the maintainer on 2026-12-03. Each was asked alone with its options as written here,
> and the controller session relayed the answers, word for word: decision 1, "From the count and
> number (Recommended)"; decision 2, ruled as question C below, "Serve each route (Recommended)";
> decision 3, "No, the id keeps the hop (Recommended)"; decision 4, "`failed`, hop-refused
> (Recommended)"; decision 5, "Rule 2 from the NACK history (Recommended)"; decision 6, "At the
> refusal, else next timeout (Recommended)"; decision 7, "No, it stays whole (Recommended)";
> decision 8, "It ends nothing (Recommended)"; decision 9, "No public type change now
> (Recommended)"; decision 10, "Unit and carrier tests (Recommended)"; decision 11, "Yes: nothing
> added or widened (Recommended)"; decision 12, "Raise it to 446 KiB (Recommended)". Each is option
> (a), as built. Decision 11 was put in the AppInbox rule's words: "This writes outside AppInbox:
> rule 1 writes the repair-attempt row and the repair's send rows in the alm-outbound-admission store
> on the transport admission path … two values differ … What AppInbox would cost instead: not
> measured. Is that reading yours too?" Decisions 5, 6 and 9 were confirmed as the state until
> question A is built; question A's ruling, below, replaces them.
>
> […]
>
> 7. **Whether a peer's `resync-required` is narrowed too.** Options: (a) no, the relay rejection
>    stays whole (D640); (b) yes. Taken: (a). Cost if wrong: one receiver past its repair window
>    still ends everyone's receipt, as `relay-rejected`.

### D966

- Date: 2026-12-03
- Status: In force
- Question: R10 decision 8: what does a terminal NACK from a peer the receipt does not count do?
- Options: in the record below, where the source lists them.
- Decision: "It ends nothing (Recommended)". It ends nothing while the receipt owes anyone.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "R10, 2026-12-02", decision 8, lines 6300 to 6313 and 6358 to 6361; #1027.

Record, verbatim from the source:

> Confirmed by the maintainer on 2026-12-03. Each was asked alone with its options as written here,
> and the controller session relayed the answers, word for word: decision 1, "From the count and
> number (Recommended)"; decision 2, ruled as question C below, "Serve each route (Recommended)";
> decision 3, "No, the id keeps the hop (Recommended)"; decision 4, "`failed`, hop-refused
> (Recommended)"; decision 5, "Rule 2 from the NACK history (Recommended)"; decision 6, "At the
> refusal, else next timeout (Recommended)"; decision 7, "No, it stays whole (Recommended)";
> decision 8, "It ends nothing (Recommended)"; decision 9, "No public type change now
> (Recommended)"; decision 10, "Unit and carrier tests (Recommended)"; decision 11, "Yes: nothing
> added or widened (Recommended)"; decision 12, "Raise it to 446 KiB (Recommended)". Each is option
> (a), as built. Decision 11 was put in the AppInbox rule's words: "This writes outside AppInbox:
> rule 1 writes the repair-attempt row and the repair's send rows in the alm-outbound-admission store
> on the transport admission path … two values differ … What AppInbox would cost instead: not
> measured. Is that reading yours too?" Decisions 5, 6 and 9 were confirmed as the state until
> question A is built; question A's ruling, below, replaces them.
>
> […]
>
> 8. **A terminal NACK from a peer the receipt does not count.** Options: (a) it ends nothing while
>    the receipt owes anyone; (b) it ends the whole receipt, as before. Taken: (a). Cost if wrong: a
>    next hop that is no recipient refuses for good and the recipients behind it are retried to the
>    budget's end.

### D967

- Date: 2026-12-03
- Status: Superseded by D971
- Question: R10 decision 9: does the public contract change now?
- Options: in the record below, where the source lists them.
- Decision: "No public type change now (Recommended)". No public type changes now.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "R10, 2026-12-02", decision 9, lines 6300 to 6313 and 6362 to 6364; #1027.

Record, verbatim from the source:

> Confirmed by the maintainer on 2026-12-03. Each was asked alone with its options as written here,
> and the controller session relayed the answers, word for word: decision 1, "From the count and
> number (Recommended)"; decision 2, ruled as question C below, "Serve each route (Recommended)";
> decision 3, "No, the id keeps the hop (Recommended)"; decision 4, "`failed`, hop-refused
> (Recommended)"; decision 5, "Rule 2 from the NACK history (Recommended)"; decision 6, "At the
> refusal, else next timeout (Recommended)"; decision 7, "No, it stays whole (Recommended)";
> decision 8, "It ends nothing (Recommended)"; decision 9, "No public type change now
> (Recommended)"; decision 10, "Unit and carrier tests (Recommended)"; decision 11, "Yes: nothing
> added or widened (Recommended)"; decision 12, "Raise it to 446 KiB (Recommended)". Each is option
> (a), as built. Decision 11 was put in the AppInbox rule's words: "This writes outside AppInbox:
> rule 1 writes the repair-attempt row and the repair's send rows in the alm-outbound-admission store
> on the transport admission path … two values differ … What AppInbox would cost instead: not
> measured. Is that reading yours too?" Decisions 5, 6 and 9 were confirmed as the state until
> question A is built; question A's ruling, below, replaces them.
>
> […]
>
> 9. **The public contract.** Options: (a) no public type changes now; (b) refused lists now, read
>    from the history. Taken: (a). Cost if wrong: an application cannot list refused recipients until
>    question A is ruled.

### D968

- Date: 2026-12-03
- Status: In force
- Question: R10 decision 10: how are the receipt rules proved per carrier?
- Options: in the record below, where the source lists them.
- Decision: "Unit and carrier tests (Recommended)". Unit and carrier-level tests cited by the carrier
  matrix.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "R10, 2026-12-02", decision 10, lines 6300 to 6313 and 6365 to 6367; #1027.

Record, verbatim from the source:

> Confirmed by the maintainer on 2026-12-03. Each was asked alone with its options as written here,
> and the controller session relayed the answers, word for word: decision 1, "From the count and
> number (Recommended)"; decision 2, ruled as question C below, "Serve each route (Recommended)";
> decision 3, "No, the id keeps the hop (Recommended)"; decision 4, "`failed`, hop-refused
> (Recommended)"; decision 5, "Rule 2 from the NACK history (Recommended)"; decision 6, "At the
> refusal, else next timeout (Recommended)"; decision 7, "No, it stays whole (Recommended)";
> decision 8, "It ends nothing (Recommended)"; decision 9, "No public type change now
> (Recommended)"; decision 10, "Unit and carrier tests (Recommended)"; decision 11, "Yes: nothing
> added or widened (Recommended)"; decision 12, "Raise it to 446 KiB (Recommended)". Each is option
> (a), as built. Decision 11 was put in the AppInbox rule's words: "This writes outside AppInbox:
> rule 1 writes the repair-attempt row and the repair's send rows in the alm-outbound-admission store
> on the transport admission path … two values differ … What AppInbox would cost instead: not
> measured. Is that reading yours too?" Decisions 5, 6 and 9 were confirmed as the state until
> question A is built; question A's ruling, below, replaces them.
>
> […]
>
> 10. **The proofs per carrier.** Options: (a) unit and carrier-level tests cited by the carrier
>     matrix; (b) new browser lane scenarios. Taken: (a). Cost if wrong: no browser-level cell shows a
>     refusal among several recipients or a two-route receiver's budget.

### D969

- Date: 2026-12-03
- Status: In force
- Question: R10 decision 11: does the built part of R10 add, move or widen a write outside AppInbox?
- Options: as asked, in [the AppInbox direct-write registry](../../app-inbox-direct-write-registry.md), entry `alm-outbound-admission`.
- Decision: "Yes: nothing added or widened (Recommended)". The reading is confirmed: nothing is added,
  moved or widened.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "R10, 2026-12-02", decision 11, lines 6300 to 6313 and 6368 to 6377; #1027.

### D970

- Date: 2026-12-03
- Status: In force
- Question: R10 decision 2: how many frames may one receiver's repair budget draw per message
  (question C)?
- Options: in the record below, where the source lists them.
- Decision: "Serve each route (Recommended)". One charge per numbered request and a frame per route:
  at most `maxRepairs` per route.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "R10, 2026-12-02", decision 2, lines 6300 to 6313 and 6394 to 6409; #1027.

Record, verbatim from the source:

> Confirmed by the maintainer on 2026-12-03. Each was asked alone with its options as written here,
> and the controller session relayed the answers, word for word: decision 1, "From the count and
> number (Recommended)"; decision 2, ruled as question C below, "Serve each route (Recommended)";
> decision 3, "No, the id keeps the hop (Recommended)"; decision 4, "`failed`, hop-refused
> (Recommended)"; decision 5, "Rule 2 from the NACK history (Recommended)"; decision 6, "At the
> refusal, else next timeout (Recommended)"; decision 7, "No, it stays whole (Recommended)";
> decision 8, "It ends nothing (Recommended)"; decision 9, "No public type change now
> (Recommended)"; decision 10, "Unit and carrier tests (Recommended)"; decision 11, "Yes: nothing
> added or widened (Recommended)"; decision 12, "Raise it to 446 KiB (Recommended)". Each is option
> (a), as built. Decision 11 was put in the AppInbox rule's words: "This writes outside AppInbox:
> rule 1 writes the repair-attempt row and the repair's send rows in the alm-outbound-admission store
> on the transport admission path … two values differ … What AppInbox would cost instead: not
> measured. Is that reading yours too?" Decisions 5, 6 and 9 were confirmed as the state until
> question A is built; question A's ruling, below, replaces them.
>
> […]
>
> - **Question C, how many frames a receiver's repair budget allows.** The question, word for word:
>   "R10 (#1027), question C: how many retransmitted frames may one receiver's repair budget draw per
>   message? This writes outside AppInbox: each retransmitted frame writes one send row in the
>   sender's store on the transport admission path (registry entry alm-outbound-admission, approved
>   with #986), which departs from the rule that every incoming database mutation goes through
>   AppInbox. Before #1027 every served frame was charged, so one receiver drew at most 4 frames per
>   message (maxRepairs 4). What AppInbox would cost instead for these rows: not measured. Two routes
>   to one sender exist only over RTC, where the store is the page's own IndexedDB." Options: "Serve
>   each route (Recommended)": as built; one charge per numbered request, a frame per route: at most
>   4 per route, so 8 frames and send rows on two routes where the cap was 4; an unnumbered request
>   counts against the same budget, so 4 more are possible, on the WS server too; the only option
>   under which one receiver can cause more writes per message than before; no code change. "First
>   route only": at most 4 frames in all, the old cap; a lost frame waits for the receiver's renewal;
>   code and tests change; another gate. "Charge every frame, default 8": at most 8 in all whatever
>   the routes; the public default of maxRepairs changes; code and tests change; another gate.
>   Answer: "Serve each route (Recommended)". So decision 2 stands as built.

### D971

- Date: 2026-12-03
- Status: In force
- Question: R10 question A: is a refused class kept in the outbound `pending-ack` row?
- Options: as asked, in [the AppInbox direct-write registry](../../app-inbox-direct-write-registry.md), entry
  `alm-outbound-admission/pending-ack-refused-list`.
- Decision: "Widen the row (Recommended)"; "Keep the exception (Recommended)"; "Yes, covered
  (Recommended)". One field on that row lists the refused peers with their reasons; it is added to by
  the incoming NACK alone and carried or shrunk by the commits that already wrote the row.
- Reason, as the question or the chosen option gives it: Keeping the refusal in the receipt row
  removes three of the history reading's four limits: the receipt ends at the last confirmation's
  commit, a refusal cannot fall out of a bounded history, and the public receipt can list every
  refused recipient.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "R10", question A, lines 6414 to 6459; #1035.

Record, verbatim from the source:

> - **Question A, a refused class in the outbound receipt row.** This writes outside AppInbox. It
>   departs from the rule "AppInbox is mandatory for every incoming database mutation". Rows: the
>   `pending-ack` row of the outbound admission store (`alm-outbound-admission`, approved), widened
>   by one field that lists the refused peers with their reasons. Path: an incoming NACK control
>   addressed to the WS server, `acceptServerControl` ->
>   `outboundRuntime.acceptControlMessage(message, 'peer')` -> `ALOutboundControlAdmission.admit`, in
>   the store's own transaction. What AppInbox would cost instead: not measured. The question, word
>   for word: "Rule 2 of decision 10 is built from the stored NACK history, with four stated limits.
>   Keeping the refusal in the receipt row removes three of them: the receipt ends at the last
>   confirmation's commit, a refusal cannot fall out of a bounded history, and the public receipt can
>   list every refused recipient. It widens the `pending-ack` row of the WS server's outbound store
>   by one field, written on an incoming NACK outside AppInbox. Which do you choose?" Options: "Widen
>   the row (Recommended)": the field, the public refused lists on the acknowledgement fact and the
>   receipt evidence, and `hop-refused` naming every refusal, with the registry entry's row list
>   restated; "Keep the history reading": nothing stored changes and the four limits stand for 1.0;
>   "Move the receipt row's writes behind AppInbox": a redesign of the server's control path, cost
>   not measured. Answer: "Widen the row (Recommended)". That is the maintainer's approval, in the
>   rule's words, of one field on that row, written on that path, and of nothing else: the public
>   refused lists on the acknowledgement fact and the receipt evidence, `hop-refused` naming every
>   refusal, and the registry entry's row list restated. Any other stored change the build needs (a
>   new row, another path, another store) is asked before it is written. Built in #1035, which needed
>   no other stored change. Three points of that build were put to the maintainer on 2026-12-03, each
>   alone, and the controller session relayed the answers. The form of the registry record, shown as
>   built (the exception `alm-outbound-admission/pending-ack-refused-list` with question A, its one
>   write, its paths and R1, R2 and R3 in full): options "Keep the exception (Recommended)" and "Row
>   list only"; answer "Keep the exception (Recommended)". After that, the final review corrected two
>   sentences of the exception, R1 (the refused list is written only into that row, and the NACK is
>   appended to the control history as every admitted NACK is) and the excluded paths (the server's
>   receipt settling the row is named); #1035's description quotes both before and after. The public
>   failure shape: options "Replace with `refusals` (Recommended)" and "Keep both"; answer "Replace
>   with `refusals` (Recommended)": `{ cause: 'hop-refused', hopPeerId, nackReason }` becomes `{
>   cause: 'hop-refused', refusals: [{ peerId, reason }] }`. The scope of the approval, a question
>   from the final review, put in the rule's words: "#1035 (R10 question A), a scope question from its
>   final review. This writes outside AppInbox. It departs from the rule \"AppInbox is mandatory for
>   every incoming database mutation\". Your approval of question A named one write: an incoming NACK
>   adds a refused peer to the `refusedPeers` field of the `pending-ack` row in the WS server's
>   alm-outbound-admission store. As built, other commits through the same control admission also
>   rewrite that field on the same row: an ACK or an outside-audience NACK from a refused peer takes
>   its entry out, and the server-receipt settlement rewrites the row. Those commits already wrote
>   that row before this change; they now also carry or shrink the list, and never add to it. What
>   AppInbox would cost instead: not measured. Is removing or carrying an entry on those paths covered
>   by your approval?" Options: "Yes, covered (Recommended)" and "No: only the NACK may write it";
>   answer "Yes, covered (Recommended)". So the field is added to by the incoming NACK alone, and
>   carried or shrunk by the commits that already wrote that row. Not asked, as it follows a standing
>   rule: a `pending-ack` row of another build is a corrupt record (no legacy, no migration). What
>   that costs across a deploy and between two tabs of one session is in the limits page, "Upgrade

### D972

- Date: 2026-12-03
- Status: In force
- Question: R10 question A's build: what is the public failure shape of a hop refusal?
- Options: in the record below, where the source lists them.
- Decision: "Replace with `refusals` (Recommended)". `{ cause: 'hop-refused', hopPeerId, nackReason }`
  becomes `{ cause: 'hop-refused', refusals: [{ peerId, reason }] }`.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "R10, 2026-12-02", question A's build, lines 6441 to 6446; #1035.

Record, verbatim from the source:

> appended to the control history as every admitted NACK is) and the excluded paths (the server's
> receipt settling the row is named); #1035's description quotes both before and after. The public
> failure shape: options "Replace with `refusals` (Recommended)" and "Keep both"; answer "Replace
> with `refusals` (Recommended)": `{ cause: 'hop-refused', hopPeerId, nackReason }` becomes `{
> cause: 'hop-refused', refusals: [{ peerId, reason }] }`. The scope of the approval, a question
> from the final review, put in the rule's words: "#1035 (R10 question A), a scope question from its

### D973

- Date: 2026-12-03
- Status: In force
- Question: Does the cross-tab settlement channel's envelope move to version 2 when its settlements
  change?
- Options: in the record below, where the source lists them.
- Decision: "Bump to version 2 (Recommended)". The envelope is version 2, and a tab ignores a message
  of any other version.
- Reason, as the question or the chosen option gives it: Old and new tabs ignore each other's relayed
  settlements instead of misreading them; no migration code.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "R10, 2026-12-02", question A's build, the cross-tab channel, lines 6460
  to 6475; #1035.

Record, verbatim from the source:

> skew". Two more points of the build were put to the maintainer on 2026-12-03, each alone, and
> the controller session relayed the answers. The cross-tab channel, the question word for word:
> "#1035, first of two: the cross-tab channel. Tabs of one browser session relay message
> settlements to each other over a BroadcastChannel whose envelope says `version: 1`. #1035
> changes what those settlements carry. If a tab on the old build and a tab on the new build are
> open together, a new tab throws a TypeError on an old tab's acknowledgement, and an old tab
> reads a new refusal without its peer id. Should #1035 bump the envelope to `version: 2`, so tabs
> on different builds ignore each other's channel messages?" Options: "Bump to version 2
> (Recommended)": A small change in #1035. Old and new tabs ignore each other's relayed
> settlements instead of misreading them; a send whose owner tab is on the other build ends by its
> own timeout rather than by a relayed result. No migration code. The session's recommendation and
> mine; it fits your earlier answer that there is no production data or legacy to keep; "Leave it;
> state the limit": No code change. The limits page says old and new tabs must not be open
> together during a deploy, and what goes wrong if they are (the TypeError, the missing peer id).
> Answer: "Bump to version 2 (Recommended)". Built in #1035: the envelope is version 2, and a tab
> ignores a message of any other version. The browser store's schema id, the question word for

### D974

- Date: 2026-12-03
- Status: In force
- Question: Is the browser store's schema id bumped when a stored row's shape changes?
- Options: in the record below, where the source lists them.
- Decision: "No bump; amend the rule (Recommended)". No bump; the upgrade rule gains one sentence: a
  field-level change of a row is refused per row, not per database, and the id is bumped for an index
  or store change.
- Reason, as the question or the chosen option gives it: A bump would leave every browser with the
  older database without a usable durable ALM store until it is cleared by hand, since the reclaim
  (C2) was not built.
- Code and tests: `docs/rallar-alm-upgrade-rule.md`
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "R10, 2026-12-02", question A's build, the schema id, lines 6475 to
  6496; #1035.

Record, verbatim from the source:

> ignores a message of any other version. The browser store's schema id, the question word for
> word: "#1035, second of two: the browser store's schema id. Your written rule
> (docs/rallar-alm-upgrade-rule.md) says the id "is bumped on any change of a stored row's shape
> or an index". #1035 changes a stored row's shape (the `pending-ack` row gains `refusedPeers`)
> and does not bump the id, which is `rallar-alm-2026-10-roster-fence`. With a bump, a new build
> refuses the whole older database and leaves it in place; the code that would then clear it (C2,
> a 1.0 Blocker) is not built, so a browser holding the older database has no usable durable ALM
> store in that application and workspace until it is cleared by hand. Without a bump the database
> opens, and each receipt row written by the other build reads as a corrupt record for its one
> message. Merged slices since October changed row shapes without a bump (#1005 removed a stored
> field). Which do you want?" Options: "No bump; amend the rule (Recommended)": As built. The
> upgrade rule gains one sentence: a field-level change of a row is refused per row, not per
> database, and the id is bumped for an index or store change. The limits page states the per-row
> effect. The session's recommendation and mine; "Bump it, as the rule says": The id is bumped in
> #1035. Nothing is read in a shape its reader does not know, but every browser with the older
> database, including development and test browsers, must clear it by hand until C2 is built. You
> said earlier there is no production data to keep, so the cost falls on existing browsers only;
> "Build the reclaim first": Hold #1035 until C2 (clearing an unreadable browser store) is built
> as its own slice, then bump. #1035 waits. Answer: "No bump; amend the rule (Recommended)". The
> upgrade rule and the comment on `AL_ADMISSION_SCHEMA_ID` are amended in #1035. The headless
> budget was set to 448 KiB at the merge with `main` `ea5e6e0e2`, the figure `main` `f410a9c56`
> then carried itself, so at its merge #1035 moves neither budget line (P9's note). Decided under the maintainer's overnight instruction of

### D975

- Date: 2026-12-03
- Status: In force
- Question: R10 question B: is a refusal counted in the receipt record?
- Options: as asked, in [the AppInbox direct-write registry, "Declined
  writes"](../../app-inbox-direct-write-registry.md#declined-writes), entry `alm-receipt-record`.
- Decision: "Stated limit for 1.0 (Recommended)". Nothing is built; on `ws` the origin reads
  `timed-out` at the deadline, and the limits page states it.
- Reason not recorded.
- Code and tests: `docs/rallar-alm-limits.md`
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "R10", question B, lines 6504 to 6522.

### D976

- Date: 2026-12-03
- Status: In force
- Question: T1 ruling 11: does a WS-leg send whose sequence skips past the track's head state the
  origin's word?
- Options: in the record below, where the source lists them.
- Decision: "Skipping send: no word (Recommended)". A fresh WS-leg send more than one above the shared
  head states neither record nor carrier prior, so the server keeps its own gap rule there; a
  hand-over mints nothing.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-fallback-continuity.md`](../../../plans/active/alm-fallback-continuity.md) at
  `2bce325bb6`, section 7, "Rulings", 11, lines 516 to 539; #1006.

Record, verbatim from the source:

> 11. 2026-12-03, a question from slice 1's sixth fix round, first decided under the maintainer's overnight instruction
>     of 2026-12-02 and confirmed by the maintainer on 2026-12-03. Asked: "Fallback continuity slice 1 (#1006), fix round 6. Every WS-leg send now states
>     the origin's word, plain `ws` sends included. A send whose sequence the application set past the track's head (1,
>     then 300) reaches the server with a carrier prior, which reads 2 to 299 as sent over RTC and passes 300 as an
>     omission; the receiver, which the server's copy gives no record, reads a gap past the repair window and invokes its
>     recovery owner. On `main` the server refuses the jump `resync-required`, and the ws row of the matrix
>     (`resync-recovery-owner`) and the cell `ordering-resync` require that. How should slice 1 treat a send that skips
>     sequences?"
>     - Options:
>       - "A skipping send states no word (Recommended)": a fresh WS-leg send whose sequence lies more than one above the
>         head both carriers share states neither record nor carrier prior, so the server keeps its own gap rule there,
>         as on `main`. Cost if wrong: on a track RTC also carried, an application-set jump over WS makes the server ask
>         for the RTC-carried sequences between its position and the jump, which stall the track to the bounded hold or
>         resync, as on `main`.
>       - "Only the fallback strategy's WS leg states the word": the strategy travels from the dispatch through the WS
>         client to the admission plan; a plain `ws` send behaves as on `main` whatever its sequence. Cost: plumbing
>         through four browser files against 0.6 KiB of facade headroom, and a plain `ws` send on a track RTC carried
>         meets B3 as on `main`.
>       - "The server passes the jump and its copy tells the receiver": moves the ws refusal from the server to the
>         receiver, which changes the matrix row a gate asserts; not decided overnight.
>     - Taken: "A skipping send states no word". A hand-over mints nothing and keeps the word its RTC admission gave its
>       sequence.
>     - Answer: "Skipping send: no word (Recommended)".
>     - That is the option recorded above as "A skipping send states no word (Recommended)", as built.

### D977

- Date: 2026-12-03
- Status: In force
- Question: T1 ruling 12: where is the ordering report sent from in a cluster?
- Options: in the record below, where the source lists them.
- Decision: "Every instance (Recommended)". Every instance, from the row's cluster notice: whichever
  instance holds the origin's socket delivers it; one control id per row.
- Reason, as the question or the chosen option gives it: The report is live only, so it cannot go
  through the control outbox; the dequeuing instance rarely holds the origin's socket.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-fallback-continuity.md`](../../../plans/active/alm-fallback-continuity.md) at
  `2bce325bb6`, section 7, "Rulings", 12, lines 540 to 558; #1030.

Record, verbatim from the source:

> 12. 2026-12-03, first decided under the maintainer's overnight instruction of 2026-12-02 and confirmed by the
>     maintainer on 2026-12-03. Question: "T1
>     slice 2 (#1030). In a cluster one instance dequeues a WS-leg row, and that instance rarely holds the origin's
>     socket. The report is live only (ruling 2), so it cannot go through the control outbox, which writes a row. Where
>     should the report be sent from?"
>     - Options:
>       - "Every instance, from the row's cluster notice (Recommended)": the dequeuing instance sends it to a local
>         origin socket after its dequeue commit, and every instance that receives the row's notice sends it from the
>         notice's own judgement (`droppedSessionIds`), so whichever instance holds the origin's socket delivers it.
>       - "The dequeuing instance alone": a report is lost whenever the origin is on another instance, so every later
>         RTC send on that track waits the full 1 s and then stamps the floor.
>       - "A written control row": writes outside AppInbox; departs from ruling 2.
>     - Taken: "Every instance, from the row's cluster notice". `queue-box-pub-sub-bridge.ts`
>       (`sendRemoteQueueBoxOutboxEntry`) calls `WsQueueBoxServerService.sendOrderingReport`. One control id per row
>       (`al-ordering-report:<fnv1a64(origin, msgId)>`), so a repeat is the same report and moves nothing.
>     - Cost if wrong: a cluster bridge that sends a control it did not dequeue; reverting it is one call, and the
>       reports then reach only an origin on the dequeuing instance.
>     - Answer: "Every instance (Recommended)", the option recorded above as "Every instance, from the row's cluster
>       notice (Recommended)", as built.

### D978

- Date: 2026-12-03
- Status: In force
- Question: T1 ruling 13: which sends ask for the ordering report?
- Options: in the record below, where the source lists them.
- Decision: "Every WS-leg copy (Recommended)". Every WS-leg copy that states the origin's word, wider
  than ruling 1's wording; one live control per such row.
- Reason, as the question or the chosen option gives it: Every send that adds itself to the floor must
  be taken off it, or each RTC send on its track waits the full 1 s.
- Code and tests: `packages/tests/shared/alm/outbound/al-outbound-ordering-report-cost.test.ts`
- Source:
  [`plans/active/alm-fallback-continuity.md`](../../../plans/active/alm-fallback-continuity.md) at
  `2bce325bb6`, section 7, "Rulings", 13, lines 559 to 589; #1030.

Record, verbatim from the source:

> 13. 2026-12-03, first decided under the maintainer's overnight instruction of 2026-12-02 and confirmed by the
>     maintainer on 2026-12-03. Question: "T1
>     slice 2 (#1030). Ruling 1 says the browser asks for the report on every ordered room send its WS leg carries under
>     `rtc-with-ws-fallback`. But every WS first admission of a sequenced room send on a shared head (plain `ws` and
>     `ws-then-rtc` too) adds its sequence to the room floor, and only a report takes it off. Which sends should ask?"
>     - Options:
>       - "Every WS-leg copy that states the origin's word (Recommended)": the flag rides beside
>         `originPriorSeqByRecipient` and `carrierPriorSeq` (`toALOutboundOriginOrdering`), so every send that adds
>         itself to the floor asks; costs one live control per such row.
>       - "Only under the strategy": a plain `ws` or `ws-then-rtc` send adds itself to the floor and is never taken off
>         until its message expires, so each RTC send on its track waits the full 1 s (P2) and stamps the floor.
>       - "Keep `unreceiptedSeq` for sends that ask no report": keeps two floor rules; the W2 stall stays for them.
>     - Taken: "Every WS-leg copy that states the origin's word", wider than ruling 1's wording.
>     - Measured cost at the origin (fix round, 2026-12-03): each report is one control admission and one sender-fenced
>       commit writing a position row per reached recipient. A focused benchmark of ordered plain `ws` sends (`ack:
>       'none'`, 4 tracks, a 14-recipient audience, the report 20 ms after each admission) found:
>       - memory store, 400 sends at about 400/s: 800 commits instead of 400, no conflict, send admission p50/p95 0.9/1.2
>         ms on slice 2 with reports against 0.9/1.3 ms on slice 1;
>       - IndexedDB (fake-indexeddb), 100 sends at 50/s: about 70 sender-fence conflicts per 100 sends (none without
>         reports), every report committed, send admission p50/p95/p99 3.2/6.4/17.3 ms against 3.1/4.8/17.2 ms on slice
>         1;
>       - IndexedDB at about 400/s saturates the fake store on either slice (about 17 of 400 sends admitted at once, the
>         rest retained); reports add about 3 % to its conflicts.
>     - Cost if wrong: one live control per WS-leg sequenced room row outside the strategy; narrowing it later means a
>       floor rule for sends that ask no report.
>     - Answer: "Every WS-leg copy (Recommended)", the option recorded above as "Every WS-leg copy that states the
>       origin's word (Recommended)", as built. Put to the maintainer in the AppInbox rule's words: "This writes outside
>       AppInbox: each report the origin page receives is one control admission and one commit that writes a
>       `sent-position` row per reached recipient in the page's own alm-outbound-admission store, on the transport
>       admission path, which departs from the rule that every incoming database mutation goes through AppInbox; the
>       wider the set of sends that ask, the more such commits. What AppInbox would cost instead: not measured."

### D979

- Date: 2026-12-03
- Status: In force
- Question: T1 ruling 14: do the server's receipt and ordering-report controls share one builder?
- Options: in the record below, where the source lists them.
- Decision: "One builder (Recommended)". One builder, `newALServerControlMessage(id, control)`; both
  per-control builders leave `al-control.ts` and the `@shared/mod.ts` surface.
- Reason not recorded.
- Code and tests: `packages/shared/al-contracts/al-control.ts`
- Source:
  [`plans/active/alm-fallback-continuity.md`](../../../plans/active/alm-fallback-continuity.md) at
  `2bce325bb6`, section 7, "Rulings", 14, lines 590 to 610; #1030.

Record, verbatim from the source:

> 14. 2026-12-03, first decided under the maintainer's overnight instruction of 2026-12-02 and confirmed by the
>     maintainer on 2026-12-03. Question: "T1
>     slice 2 (#1030). The server's receipt and its ordering report each had a builder in `al-control.ts`
>     (`newALReceiptControlMessage`, `newALOrderingReportControlMessage`), which left the file at 12 runtime value exports
>     (the changed-style gate's responsibility-count threshold). `@shared/mod.ts` re-exports the whole file. Should the
>     server's two controls share one builder?"
>     - Options:
>       - "One builder, `newALServerControlMessage(id, control)` (Recommended)": it takes the `ALServerControlMessage`
>         union slice 2 already names (`{ type: 'receipt' | 'ordering-report', payload }`), as `isALServerControlMessage`
>         and `acceptServerControl` do. Both per-control builders leave `al-control.ts` and the `@shared/mod.ts` surface.
>         22 files change their call (2 product, 20 tests); none of them wakes a `boundary.unknown` finding (measured per
>         file before the change).
>       - "Keep one builder per control": the file stays at 12 and needs a registered exception or a reviewed
>         disposition; not decided overnight.
>       - "Move another export out of `al-control.ts`": `isALHopCompletionAck`, `toALControlRecipientPeerId` and
>         `AL_RECEIPT_DEADLINE_GRACE_MS` each belong to the control contract; no other file owns them.
>     - Taken: "One builder, `newALServerControlMessage(id, control)`".
>     - Cost if wrong: a consumer outside this repository that imports `newALReceiptControlMessage` from `@shared/mod.ts`
>       no longer finds it. Restoring it is one exported function, which takes the file back to 12 exports.
>     - Answer: "One builder (Recommended)", the option recorded above as "One builder,
>       `newALServerControlMessage(id, control)` (Recommended)", as built.

### D980

- Date: 2026-12-03
- Status: In force
- Question: T1 ruling 15: does the ordering report's commit keep its sender fence?
- Options: in the record below, where the source lists them.
- Decision: "Fence only dropped ones (Recommended)". The sender fence is kept only for a report whose
  sequence the floor dropped; a report that changes the floor commits under the floor's guard without
  it.
- Reason, as the question or the chosen option gives it: The fence on every report conflicted with
  every concurrent admission of the sender; measured: 56 to 69 report conflicts per 100 sends with it,
  0 with the floor guard.
- Code and tests: `packages/tests/shared/alm/outbound/al-outbound-ordering-report-cost.test.ts`
- Source:
  [`plans/active/alm-fallback-continuity.md`](../../../plans/active/alm-fallback-continuity.md) at
  `2bce325bb6`, section 7, "Rulings", 15, lines 612 to 656; #1030.

Record, verbatim from the source:

> 15. 2026-12-03, first decided under the maintainer's overnight instruction of 2026-12-02, corrected and re-decided in
>     the final small round the same day, and confirmed by the maintainer on 2026-12-03. Question: "T1 slice 2 (#1030). The ordering report's commit was
>     fenced on the sender, so it conflicted with every concurrent admission of the same sender on any track. Only
>     reports write the shared `ordering-head` sent positions (`compute-al-outbound-ordering-report-admission.ts`);
>     recording admissions write their pair's own namespace (`al-outbound-admission-mutations.ts`,
>     `toALOutboundOrderingTrackMutations`), so a position moved backwards only by two reports of one track that read it
>     before either commits. Two such reports already conflict on the `room-sent-floor` guard while the floor still waits
>     on their sequences; the sender fence added protection only for a report whose sequence has left the floor (the 64
>     cap, `AL_OUTBOUND_MAX_PENDING_REPORT_SEQS`). Should the report's commit keep its sender fence?"
>     - Options:
>       - "Fence the sender only for a report whose sequence the floor dropped (Recommended, taken)": every report that
>         moves a position writes the floor under its guard, changed when the floor waits on its sequence and written
>         back unchanged when the floor dropped it. A report that changes the floor commits without the sender fence:
>         every other report and every WS-leg mint of the track writes that row. A report whose sequence the floor
>         dropped keeps the sender fence, since two of them change nothing on the floor; every mint moves the sender
>         version, so it also sees a report whose sequence was minted after its read. `assertALOutboundBundleRows`
>         admits a shared position without the sender fence only beside a floor change of its track. No row shape, guard
>         kind or backend changes.
>       - "Drop the sender fence and have every report guard the floor row" (the review's (a)): rejected, it is not
>         correct. Two reports whose sequences the floor both dropped each write the floor back unchanged, so neither
>         guard sees the other's commit, and the later commit moves a recipient back (the second pin below fails under
>         it: the held report commits instead of conflicting).
>       - "Keep the sender fence on every report" (the previous choice): correct, at the measured cost below.
>       - "Guard each position row on its read value": a new `sent-position` guard kind in the admission store's mutation
>         vocabulary; not needed once the floor carries the guard.
>     - Measured (`npm run perf:alm:ordering-report-cost`, IndexedDB, 4 tracks, 50 ordered WS-leg sends a second, each
>       report 20 ms after its send, 3 runs each, load 4.3 to 5.3): sender fence on every report, 56, 69 and 58 report
>       conflicts and 19, 13 and 20 send conflicts per 100 sends, send admission p95 6.7, 6.1 and 6.1 ms; the floor
>       guard, 0 conflicts of either kind, p95 5.0, 4.9 and 5.0 ms; no reports at all, p95 5.1, 4.0 and 4.6 ms.
>     - Pinned in `al-outbound-shared-ordering-head.test.ts`: a report of a sequence the floor dropped, held after its
>       read while a later report of the track commits, conflicts and leaves the recipients at the later sequence; two
>       reports of sequences the floor both dropped do the same. `al-outbound-admission-fences.test.ts` pins that an
>       unfenced shared position beside a floor written back unchanged is refused.
>     - One effect of the change: an RTC recording admission that read the floor before a report committed no longer
>       conflicts with that report, so it stamps the floor as read (each reached recipient at the pending sequence), the
>       conservative record limit 2 already allows; before, its retry read the exact positions. The P2 wait keeps the
>       window to a report landing between that wait's last read and the admission's commit.
>     - Cost if wrong: if the floor guard misses a writer of the shared positions not named here, a recipient's position
>       moves back and it reads a sequence it was sent as a gap, held for at most D713's bound. Restoring the fence is
>       one field (`fencesSender: true`) in `toALOutboundOrderingReportCommit`.
>     - The benchmark is committed as `packages/tests/shared/alm/outbound/al-outbound-ordering-report-cost.test.ts`,
>       skipped unless `RALLAR_ORDERING_REPORT_COST_MEASUREMENT=1`; the unit lane selects it, so it needs no
>       `tests/manual-suites.json` entry (the registry owns only files no CI command selects).
>     - Answer: "Fence only dropped ones (Recommended)", the option recorded above as "Fence the sender only for a report
>       whose sequence the floor dropped (Recommended, taken)", as built.

### D981

- Date: 2026-12-03
- Status: In force
- Question: T1 ruling 16: is the registry entry for `toALOutboundSentPositionTrackPrefix` (class
  transport-direct, store `alm-outbound-admission`) accepted?
- Options: in the record below, where the source lists them.
- Decision: "Accept the entry (Recommended)". Accepted. The function is a key prefix used in reads and
  a key decoder, never in a write; by the asker's reading it adds no new, moved or widened write
  outside AppInbox.
- Reason not recorded.
- Code and tests: `docs/app-inbox-direct-write-registry.md`
- Source:
  [`plans/active/alm-fallback-continuity.md`](../../../plans/active/alm-fallback-continuity.md) at
  `2bce325bb6`, section 7, "Rulings", 16, lines 657 to 670; #1006.

Record, verbatim from the source:

> 16. 2026-12-03, the registry entry of slice 1 (#1006), put by the controller session to the maintainer. Numbered 16
>     because slice 2's branch already holds 12 to 15. Asked: "#1006 (T1 slice 1, fallback continuity) adds one entry to
>     docs/app-inbox-direct-write-registry.md and its pins: the row family `toALOutboundSentPositionTrackPrefix`, class
>     transport-direct, store alm-outbound-admission. Do you accept that registry entry? What I checked on its head
>     ce25559c6: the function is a key prefix for the `sent-position` rows, whose family is already on main
>     (`toALOutboundSentPositionKey`); it is used in one place, the admission reads (al-outbound-admission-reads.ts:876),
>     and in a key decoder, never in a write; `check:direct-writes` reports +1 −0 ~0, that entry alone, and fails without
>     it because the check records every exported key builder of the store. So by my reading this adds no new, moved or
>     widened write outside AppInbox; the check does not see everything, so that is a reading, not a proof."
>     - Options:
>       - "Accept the entry (Recommended)"
>       - "No entry: make it private"
>       - "Hold #1006"
>     - Answer: "Accept the entry (Recommended)".

### D982

- Date: 2026-12-04
- Status: In force
- Question: How are #1035's upgrade-skew points 2, 3 and 4 ruled for 1.0?
- Options: in the record below, where the source lists them.
- Decision: "Stated limit for 1.0 (Recommended)". Each is a stated limit for 1.0 on the limits page
  under "Upgrade skew": an RTC control for another build's row is logged and dropped; a work dropped
  as a corrupt record states no end; a memory-only server loses open receipts at a restart.
- Reason not recorded.
- Code and tests: `docs/rallar-alm-limits.md`
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "R10, 2026-12-02", #1035's points 2, 3 and 4, lines 6559 to 6597; #1053.

Record, verbatim from the source:

> - **Point 2.** Question: "Draft #1053 states four upgrade-skew points of #1035 on the limits
>   page as 'Stated; not ruled'. Point 2, read from the code, not run: over RTC, an ACK or NACK for
>   a receipted send whose pending-ack row the other build wrote is logged ('Callback onMessage
>   failed') and dropped where it arrives. The channel and peer connection stay open, the peer
>   that sent the control is told nothing, no other frame is affected, and that one send gets no
>   receipt, no retry and no hand-over to WS. It applies only to receipted durable sends in flight
>   across a reload over the deploy, or taken over by a tab of the other build. How do you rule it
>   for 1.0?" Options: "Stated limit for 1.0 (Recommended)": The limits page says it as a limit of
>   a deploy that changes the receipt row; nothing is built. It costs one unreceipted send per
>   message caught across the deploy. "Catch and end the send": A slice of its own: the RTC path
>   catches the corrupt row and the send ends with a stated cause instead of silence. It adds work
>   to the 1.0 queue. "Leave it not ruled": The entry stays 'Stated; not ruled' on the limits page
>   and comes back to you later. Answer: "Stated limit for 1.0 (Recommended)"
> - **Point 3.** Question: "#1053, point 3, read from the code, not run: when a tab of the other
>   build takes over a receipted durable send after its first attempt, the send states a failed
>   attempt marked willRetry, but the work engine then drops that work for good as a corrupt
>   record and logs it. So nothing is retried, willRetry is untrue in this one case, and the lane
>   states and stores no end. A handle in that tab reads 'expired' at the message's own deadline
>   once it is read or waited on; an application that only listens is told nothing. How do you
>   rule it for 1.0?" Options: "Stated limit for 1.0 (Recommended)": The limits page says it as a
>   limit of a deploy that changes the receipt row; nothing is built. A listener-only application
>   misses the end of the sends caught across the deploy. "State an end for it": A slice of its
>   own: a work dropped as a corrupt record states an end to listeners, and willRetry is false
>   there. It adds work to the 1.0 queue, on every carrier. "Leave it not ruled": The entry stays
>   'Stated; not ruled' on the limits page and comes back to you later. Answer: "Stated limit for
>   1.0 (Recommended)"
> - **Point 4.** Question: "#1053, point 4, read from the code, not run: the WS server's receipt
>   record survives an API restart on PostgreSQL and is lost, with every open receipt, on a
>   memory-only server. #1035 did not change the record's rows, so each build reads the other's
>   record, and a client's receipted send in flight across the deploy keeps every ACK counted
>   before the stop. Only a server's own publication in flight across the deploy fails by itself,
>   logged and dropped. The entry's remedy is 'nothing planned; letting receipted sends drain
>   before the stop avoids it'. How do you rule it for 1.0?" Options: "Stated limit for 1.0
>   (Recommended)": The limits page says it as it is; nothing is built. A memory-only server loses
>   open receipts at a restart, and a server publication caught across a deploy is dropped. "Drain
>   before the stop": A slice of its own: the API's stop waits for open receipted sends up to a
>   bound before it exits. It adds work to the 1.0 queue and lengthens a deploy. "Leave it not
>   ruled": The entry stays 'Stated; not ruled' on the limits page and comes back to you later.
>   Answer: "Stated limit for 1.0 (Recommended)"

### D983

- Date: 2026-12-05
- Status: In force
- Question: What carries AR Eye's director pose feed (P13)?
- Options: in the record below, where the source lists them.
- Decision: "One pose frame a tick (Recommended)". The director publishes all poses together as one
  live publication a tick; no ALM limit changes.
- Reason, as the question or the chosen option gives it: About 11 sends a second at any room size, all
  inside the RTC limit; the per-pose feed was refused from three players under the WS caps and peers
  held the director stale.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "Put by #1037", the director's pose feed, lines 4154 to 4171; #1037, #1078.

Record, verbatim from the source:

> - **What carries the director's pose feed.** Asked as: "P13: AR Eye's director republishes every
>   pose as its own send (about 18 a second per player). With the WS caps enforced (#1029) it is
>   refused from three players, heartbeats included, and peers hold it stale 1 to 3 times a minute.
>   What should carry the director's pose feed?" Options: "One pose frame a tick (Recommended)":
>   "The director publishes all poses together as a live publication, e.g. every 100 ms: about 11
>   sends a second at any room size, all inside the RTC limit. A game change in a slice of its own;
>   #1029 waits for it; no ALM limit changes. A non-neighbour's pose is up to one tick older.";
>   "Scope limits by stream": "RTC limiter per sender and channel, server send bucket per session
>   and topic. Protects the heartbeat and snapshot for every app, but pose events are still refused
>   from three players. Changes the shared limiter and the caps' ruled shape."; "Raise the figures":
>   "Raise the RTC limiter to about 120 a second, or the AR Eye deployment's server send rate to
>   about 100 a second and 310 KB a second. No game change; the relay load a peer bears at six times
>   today's figure is unmeasured."; "Change nothing": "#1029 merges as it is and the limits page
>   states that the director loses poses, snapshots and heartbeats from three players. The measured
>   state: director stale on its peers several times a minute." Answer: "One pose frame a tick
>   (Recommended)" (queue item 37). A correction to an option not taken: the 310 KB a second of
>   "Raise the figures" came from the 3,058-byte envelope; at the 4.7 kB a WS frame the runs
>   measured it is about 470 kB a second.

### D984

- Date: 2026-12-05
- Status: In force
- Question: Should the heartbeat get a bucket of its own (limits scoped by stream)?
- Options: in the record below, where the source lists them.
- Decision: "Yes, queue a slice". A design-first slice scopes the server's send bucket and the RTC
  limiter by stream (queue item 38). Answered against the session's recommendation.
- Reason, as the question or the chosen option gives it: To protect a later director that sends too
  much.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "Put by #1037", a bucket for the heartbeat, lines 4172 to 4182.

Record, verbatim from the source:

> - **A bucket of its own for the heartbeat.** Asked as: "With one pose frame a tick the director
>   sends about 11 a second, so nothing in the repository comes near the WS send bucket. Should the
>   heartbeat still get a bucket of its own (limits scoped by stream), to protect a later director
>   that sends too much?" Options: "No, keep caps as ruled (Recommended)": "The caps keep one bucket
>   per sender session. The limits page states that a sender past 20 sends a second loses heartbeats
>   with everything else. No code; revisit if a second sender ever reaches the bucket."; "Yes, queue
>   a slice": "A design-first slice scopes the server's send bucket by session and topic, and the
>   RTC limiter by sender and channel. It changes the caps' ruled shape and needs a bound on the
>   topics a session may open, or a sender multiplies its allowance."; "Yes, before #1029 merges":
>   "The same change, but #1029 waits for it as well as for the pose-frame slice." Answer: "Yes,
>   queue a slice", against the session's recommendation (queue item 38).

### D985

- Date: 2026-12-05
- Status: In force
- Question: Item 37, point 3: what replaces the per-pose event?
- Options: in the record below, where the source lists them.
- Decision: "do not retain legacy, avoid duplicating code, prefer shared libraries, delete unused
  code, no migration needed". Not asked: the maintainer's instruction settles it, so
  `director-player-state` goes, with its producer, receiver and message kind.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "Put by #1078", preamble, lines 4198 to 4202; #1078.

Record, verbatim from the source:

> Asked by #1078's session on 2026-12-05, each alone, in this order, after the design in
> `playground/alm/alm-ar-eye-director-pose-frame.md` (queue item 37). Point 3 of the design, what
> replaces the pose event, was not asked: the maintainer's instruction of the same day settles it,
> "do not retain legacy, avoid duplicating code, prefer shared libraries, delete unused code, no
> migration needed", so `director-player-state` goes, with its producer, receiver and message kind.

### D986

- Date: 2026-12-05
- Status: In force
- Question: Item 37, point 1: what cadence does the director's pose frame use?
- Options: in the record below, where the source lists them.
- Decision: "100 ms (Recommended)". 10 frames a second.
- Reason, as the question or the chosen option gives it: Leaves about 9 of the RTC carrier's 20 sends
  a second for the snapshot, heartbeat and combat events; a non-neighbour's pose is up to 100 ms
  older.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "Put by #1078", the cadence, lines 4204 to 4214; #1078.

Record, verbatim from the source:

> - **The cadence.** Asked as: "Item 37, point 1 of 5 — the cadence. AR Eye's director will offer
>   one pose frame (all recent poses together) to a `live` channel whose publication stage sends at
>   most one frame per cadence. The RTC carrier hands on 20 of the director's own sends a second;
>   the snapshot (≤1/s), heartbeat (0.2/s) and shot, hit and pickup events share that. What cadence
>   should the frame use?" Options: "100 ms (Recommended)": "10 frames a second; leaves about 9 of
>   the RTC carrier's 20 for the snapshot, heartbeat and combat events. A non-neighbour's pose is up
>   to 100 ms older than today."; "66 ms": "15 frames a second; about 4 left for everything else, so
>   a busy fight's events spill to WS."; "50 ms": "20 a second, the lane's own rate; nothing left
>   under the RTC limiter, so events and the snapshot go to WS."; "200 ms": "5 frames a second; the
>   most headroom, but a non-neighbour's pose is up to 200 ms older." Answer: "100 ms
>   (Recommended)".

### D987

- Date: 2026-12-05
- Status: In force
- Question: Item 37, point 2: what does a pose frame carry?
- Options: in the record below, where the source lists them.
- Decision: "Whole poses, last 1 s (Recommended)". Each player's latest accepted PlayerPose, only if
  accepted in the last second.
- Reason, as the question or the chosen option gives it: Receivers use the same validation and write
  as before, and a player who stops sending drops out within a second instead of being repeated
  forever.
- Code and tests: `packages/tests/ar-eye-hunter-v1/arena-live-frame-bytes.test.ts`
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "Put by #1078", the frame's shape, lines 4215 to 4226; #1078.

Record, verbatim from the source:

> - **The frame's shape.** Asked as: "Item 37, point 2 of 5 — the frame's shape. A frame holds the
>   poses the director heard (at most six players' worth). A whole PlayerPose is ~1.5 KB of JSON
>   (569 bytes of it the avatar profile); six whole poses make ~11 KB of payload in a ~12 KB
>   envelope, against the 64 KiB payload and 128 KiB envelope limits. What should a frame carry?"
>   Options: "Whole poses, last 1 s (Recommended)": "Each player's latest accepted PlayerPose, only
>   if accepted in the last second. Receivers use the same validation and write as today; a player
>   who stops sending drops out within a second instead of being repeated forever."; "Motion fields
>   only": "Position, rotation, velocities, seq, sentAt: about a third of the bytes. Receivers merge
>   into a held pose, and have nothing to show for a non-neighbour they hold no pose of until the
>   next snapshot."; "Every pose in the snapshot": "All players the director's snapshot holds, fresh
>   or not. Simplest to build, but repeats stale poses and keeps departed players alive past the
>   10 s prune." Answer: "Whole poses, last 1 s (Recommended)".

### D988

- Date: 2026-12-05
- Status: In force
- Question: Item 37, point 4: where is the director's live pose channel declared?
- Options: in the record below, where the source lists them.
- Decision: "Rallar Game match (Recommended)". `createRallarGameMatch` declares a `live` channel
  beside its director relay; the match handle gets a director-only publish and an `onLive` handler
  with the same fresh-director, room and epoch checks as events.
- Reason, as the question or the chosen option gives it: The browser director relay would grow
  `browser/rallar.ts` past its budget, and an AR Eye-only channel would duplicate what Rallar Game
  owns.
- Code and tests: `packages/shared-web/game/README.md`
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "Put by #1078", the channel, lines 4227 to 4241; #1078.

Record, verbatim from the source:

> - **The channel.** Asked as: "Item 37, point 4 of 5 — the channel (point 3 is settled by your
>   instruction: the per-pose event is removed, no migration). Where should the director's live
>   pose channel be declared? Note: AR Eye's director does not use rallar-game-authority-client.ts
>   (that is the server-authority client Relic uses); its events go createRallarGameMatch → the
>   game's director relay runtime → rallar.director.createRelay, whose output channel is
>   `notification`. browser/rallar.ts measured 343.6 of its 344 KiB budget on 2026-12-03." Options:
>   "Rallar Game match (Recommended)": "createRallarGameMatch declares a `live` channel beside its
>   director relay (type <topic>.live.v1, a new envelope kind); the match handle gets a
>   director-only publish and an onLive handler with the same fresh-director, room and epoch checks
>   as events. Grows game/mod.ts's API snapshot; no measured bundle."; "Browser director relay":
>   "rallar.director.createRelay gains a live output any director app could use. Grows
>   browser/rallar.ts past its 344 KiB budget unless the budget moves."; "AR Eye app only": "AR Eye
>   declares the channel itself via rallar.messages.room and does its own director checks. No
>   shared change, but duplicates what Rallar Game owns." Answer: "Rallar Game match
>   (Recommended)".

### D989

- Date: 2026-12-05
- Status: In force
- Question: Item 37, point 5: what does a receiver do with a pose in a frame older than one it holds?
- Options: in the record below, where the source lists them.
- Decision: "Skip unless newer seq (Recommended)". A frame's pose is applied only when its seq is
  newer than the held pose's.
- Reason, as the question or the chosen option gives it: A frame then never moves a player back and
  never refreshes a pose the motion lane already delivered.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "Put by #1078", a frame older than a held pose, lines 4242 to 4252; #1078.

Record, verbatim from the source:

> - **A frame older than a held pose.** Asked as: "Item 37, point 5 of 5 — a frame older than a pose
>   the page already holds. Between direct neighbours the motion lane delivers a player's pose
>   before the director's frame repeats it, up to 100 ms later. Today's guard on the remote-player
>   map drops only a strictly older seq; an equal seq overwrites and refreshes lastSeenEpochMs. What
>   should a receiver do with each pose in a frame?" Options: "Skip unless newer seq
>   (Recommended)": "Apply a frame's pose only when its seq is newer than the held pose's, so a
>   frame never moves a player back and never refreshes a pose the lane already delivered.";
>   "Today's guard": "Drop only a strictly older seq; an equal seq overwrites and refreshes
>   lastSeenEpochMs, as the per-pose event does now."; "Skip lane peers": "Ignore every player in
>   the frame that the page has a ready motion-lane peer for; apply the rest with today's guard."
>   Answer: "Skip unless newer seq (Recommended)".

### D990

- Date: 2026-12-05
- Status: In force
- Question: How does the caller of a CRDT mutation method learn of the refusal?
- Options: in the record below, where the source lists them.
- Decision: "Either with typed Left (Recommended)". The eleven mutation methods return
  `Promise<Either<RallarCrdtUpdateRefusal, RallarCrdtUpdateEnvelope>>`.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "Topic-policy advertisement (A7)", lines 6165 to 6173 and 6209 to 6212; #1044.

Record, verbatim from the source:

> 1. **How the caller of a mutation method learns of the refusal.** Options: (A) the eleven mutation
>    methods (`applyLocal` and the ten that call it) return
>    `Promise<Either<RallarCrdtUpdateRefusal, RallarCrdtUpdateEnvelope>>`, `Left` being
>    `{ kind: 'refused', reason: 'oversized', update }` (Recommended); (B) the return type stays and
>    the refused update is listed in `failedPendingUpdates()` with `retryable: false`; (C) the
>    return value grows to `{ update, propagation }`; (D) CRDT refuses before the edit is applied,
>    which needs the engine to build an update without applying it and CRDT to read the topic policy.
>    Taken: A. Cost if wrong: eleven public return types change back, and with them the diagnostics
>    editor, the guide, the API reference and the quickstart; no game calls these methods.
>
> […]
>
> Confirmed by the maintainer on 2026-12-05, each asked on its own with every option, answers word
> for word: question 1, "Either with typed Left (Recommended)"; question 2, "Stays pending, listed
> failed (Recommended)" (against "Leaves pending, listed failed" and "Leaves pending, served on
> request"); question 3, "Oversized only (Recommended)"; question 4, "Leave as is (Recommended)".

### D991

- Date: 2026-12-05
- Status: In force
- Question: What becomes of a refused update applied before the page knew the limit?
- Options: in the record below, where the source lists them.
- Decision: "Stays pending, listed failed (Recommended)". It stays pending and is listed in
  `failedPendingUpdates()` with `retryable: false`; since the refuse-before-applying ruling this
  applies only to an update applied before the page knew the limit.
- Reason, as the question or the chosen option gives it: Leaving the pending set would block every
  later edit from that page at every peer, since a sync response answers from the pending set only.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "Topic-policy advertisement (A7)", lines 6174 to 6212; #1044.

Record, verbatim from the source:

> 2. **What becomes of the refused update.** Options: (A) it leaves the pending set and is listed in
>    `failedPendingUpdates()` with `retryable: false`, as a server-rejected append already is; (B) it
>    stays pending and is listed as failed too; (C) it is dropped and the edit taken back, which the
>    engine cannot do. First taken: A, on a cost that was misstated. The review of the built slice
>    found it: the refused update stays a head of the local document, so the page's next update names
>    it as a parent, and a peer that applies that next update is blocked on the refused one until it
>    receives it. A sync response answers from the pending set only, so under A the peer never
>    receives it and every later edit from that page stays blocked at every peer. Under #1034 the
>    peer did receive it, in a sync response under the sync type's 64 KiB. Taken instead, on
>    2026-12-04 under the same instruction: B, which changes nothing in how an update travels
>    relative to #1034 and adds only the telling. Cost if wrong: the refused update stays in
>    `pendingUpdates()` for good, each `sync()` resends it, is refused again and ends `deferred`, and
>    `pendingUpdateCount` never returns to zero for that document; changing to A is one call and
>    brings the blocked edits back.
> 3. **Which refusals are stated this way.** Options: (A) `oversized` only, the refusal the ruling is
>    about and one no retry changes (Recommended); (B) every refusal the page gives at the origin,
>    `unsupported` and `no-publish-grant` as well, of which the second can pass later. Taken: A.
>    Cost if wrong: an update refused at the origin for another reason stays pending and is stated
>    only by `health()`, as before; widening is one predicate.
> 4. **Whether the list of failed updates is the application's to clear.** Options: (A) leave it as
>    it is: nothing removes a failed update today, for any kind of failure (Recommended); (B) add
>    `discardFailedUpdate(updateId)` in the same slice. Taken: A. Cost if wrong:
>    `failedPendingUpdateCount` never falls and the local store keeps the refused update; a discard
>    method is an addition, not a change.
>
> Built in #1044. What the application sees: a mutation method answers `Left`
> `{ kind: 'refused', reason: 'oversized', update }`; the edit is in the local document and, with tab
> sync on, in that browser's other tabs; the update stays pending, is listed in
> `failedPendingUpdates()` with `retryable: false`, and is counted by
> `health().failedPendingUpdateCount`; a peer receives it only inside a sync response it asked this
> page for; an update made while no carrier was up answers `Right`, and a later `sync()` that the
> page refuses lists it failed in the same way.
> Superseded by the refuse-before-applying ruling of 2026-12-05 below: `Left` now means the edit was
> not applied, and this bookkeeping stays only for an update applied before the page knew the limit.
>
> Confirmed by the maintainer on 2026-12-05, each asked on its own with every option, answers word
> for word: question 1, "Either with typed Left (Recommended)"; question 2, "Stays pending, listed
> failed (Recommended)" (against "Leaves pending, listed failed" and "Leaves pending, served on
> request"); question 3, "Oversized only (Recommended)"; question 4, "Leave as is (Recommended)".

### D992

- Date: 2026-12-05
- Status: In force
- Question: Which refusals does CRDT state this way?
- Options: in the record below, where the source lists them.
- Decision: "Oversized only (Recommended)". `oversized` only.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "Topic-policy advertisement (A7)", lines 6188 to 6192 and 6209 to 6212; #1044.

Record, verbatim from the source:

> 3. **Which refusals are stated this way.** Options: (A) `oversized` only, the refusal the ruling is
>    about and one no retry changes (Recommended); (B) every refusal the page gives at the origin,
>    `unsupported` and `no-publish-grant` as well, of which the second can pass later. Taken: A.
>    Cost if wrong: an update refused at the origin for another reason stays pending and is stated
>    only by `health()`, as before; widening is one predicate.
>
> […]
>
> Confirmed by the maintainer on 2026-12-05, each asked on its own with every option, answers word
> for word: question 1, "Either with typed Left (Recommended)"; question 2, "Stays pending, listed
> failed (Recommended)" (against "Leaves pending, listed failed" and "Leaves pending, served on
> request"); question 3, "Oversized only (Recommended)"; question 4, "Leave as is (Recommended)".

### D993

- Date: 2026-12-05
- Status: In force
- Question: Is the list of failed updates the application's to clear?
- Options: in the record below, where the source lists them.
- Decision: "Leave as is (Recommended)". Left as it is: nothing removes a failed update, for any kind
  of failure.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "Topic-policy advertisement (A7)", lines 6193 to 6197 and 6209 to 6212; #1044.

Record, verbatim from the source:

> 4. **Whether the list of failed updates is the application's to clear.** Options: (A) leave it as
>    it is: nothing removes a failed update today, for any kind of failure (Recommended); (B) add
>    `discardFailedUpdate(updateId)` in the same slice. Taken: A. Cost if wrong:
>    `failedPendingUpdateCount` never falls and the local store keeps the refused update; a discard
>    method is an addition, not a change.
>
> […]
>
> Confirmed by the maintainer on 2026-12-05, each asked on its own with every option, answers word
> for word: question 1, "Either with typed Left (Recommended)"; question 2, "Stays pending, listed
> failed (Recommended)" (against "Leaves pending, listed failed" and "Leaves pending, served on
> request"); question 3, "Oversized only (Recommended)"; question 4, "Leave as is (Recommended)".

### D994

- Date: 2026-12-05
- Status: In force
- Question: Is an oversized CRDT update refused before the edit is applied?
- Options: in the record below, where the source lists them.
- Decision: "Refuse before applying, in #1044 (Recommended)". CRDT measures the update before the
  engine applies it; over the limit the edit never enters the document, and `Left` means "not
  applied".
- Reason, as the question or the chosen option gives it: A refused update left in the local document
  forks the page from the stored history.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "Topic-policy advertisement (A7)", lines 6214 to 6222; #1044.

Record, verbatim from the source:

> Ruled on 2026-12-05, the fork a refused update leaves. The question: a refused oversized update
> stays in the local document, the server never stores it, and the page's later updates name it as a
> parent, so that page is forked from the stored history, on `main` too. Options put: refuse before
> the edit is applied, in #1044; land #1044 as built and refuse before applying in the next slice;
> raise the update limit to 64 KiB; state the fork as a limit. Answer, word for word: "Refuse before
> applying, in #1044 (Recommended)". What it means: CRDT measures the update before the engine
> applies it; over the limit the edit never enters the document, and `Left` means "not applied". The
> bookkeeping of question 2 stays for an update that was applied before the page knew the limit. Built
> in #1044.

### D995

- Date: 2026-12-05
- Status: In force
- Question: Is the router's own payload limit advertised and bound?
- Options: in the record below, where the source lists them.
- Decision: "Advertise and bind it (Recommended)". The advertised `wsTopicPolicy` states the router's
  own `maxPayloadBytes`, and the page refuses an oversized send at the origin on every carrier.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "Topic-policy advertisement (A7)", lines 6229 to 6240; #1084.

Record, verbatim from the source:

> Ruled on 2026-12-05, the two questions #1034 left. The router's own payload limit, which covers a
> topic that declares none and equals the page's own 64 KiB today: options "Advertise and bind it"
> and "Leave it, state it as a limit"; answer, word for word: "Advertise and bind it (Recommended)".
> A send that names no room on a topic declared `scope: 'room'`, which today gets `unauthorized` from
> the server after the send over WS and nothing over RTC: options "Advertise scope, refuse at origin"
> and "Leave it, state it as a limit"; answer, word for word: "Advertise scope, refuse at origin
> (Recommended)". Both extend the advertised topic policy. Built in #1084: the advertised
> `wsTopicPolicy` states the router's own `maxPayloadBytes` and each topic's `scope`, and the page
> refuses both sends at the origin on every carrier (`isRallarServerWsOversizedPayload`,
> `isRallarServerWsRoomlessRoomTopicSend`). CRDT's update limit is the same rule's answer
> (`resolveRallarServerWsMaxPayloadBytes`): the update topic's declared limit, else the router's
> advertised limit, and still the smaller of that and the page's own.

### D996

- Date: 2026-12-05
- Status: In force
- Question: Is a send that names no room on a topic declared `scope: 'room'` refused at the origin?
- Options: in the record below, where the source lists them.
- Decision: "Advertise scope, refuse at origin (Recommended)". The advertised policy states each
  topic's `scope`, and the page refuses such a send at the origin on every carrier.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "Topic-policy advertisement (A7)", lines 6229 to 6240; #1084.

Record, verbatim from the source:

> Ruled on 2026-12-05, the two questions #1034 left. The router's own payload limit, which covers a
> topic that declares none and equals the page's own 64 KiB today: options "Advertise and bind it"
> and "Leave it, state it as a limit"; answer, word for word: "Advertise and bind it (Recommended)".
> A send that names no room on a topic declared `scope: 'room'`, which today gets `unauthorized` from
> the server after the send over WS and nothing over RTC: options "Advertise scope, refuse at origin"
> and "Leave it, state it as a limit"; answer, word for word: "Advertise scope, refuse at origin
> (Recommended)". Both extend the advertised topic policy. Built in #1084: the advertised
> `wsTopicPolicy` states the router's own `maxPayloadBytes` and each topic's `scope`, and the page
> refuses both sends at the origin on every carrier (`isRallarServerWsOversizedPayload`,
> `isRallarServerWsRoomlessRoomTopicSend`). CRDT's update limit is the same rule's answer
> (`resolveRallarServerWsMaxPayloadBytes`): the update topic's declared limit, else the router's
> advertised limit, and still the smaller of that and the page's own.

### D997

- Date: 2026-12-05
- Status: In force
- Question: What does `Left` carry when nothing was applied, and what of an edit made before any topic
  policy was read, and which limit is measured?
- Options: in the record below, where the source lists them.
- Decision: "Sizes, no update (Recommended)"; "Right, listed failed (Recommended)"; "Check the smaller
  (Recommended)". `Left` is `{ kind: 'refused', reason: 'oversized', payloadBytes, maxPayloadBytes }`;
  an edit made before the page has read any policy is applied and answers `Right`, listed failed if a
  later send is refused; the update is measured against the smaller of the declared limit and the
  page's own.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "Topic-policy advertisement (A7)", lines 6271 to 6287; #1044.

Record, verbatim from the source:

> Ruled on 2026-12-05, three points of refusing before applying, each asked alone with every option.
> Decided from the code, not asked: CRDT reads the update topic's limit from the topic policy the page
> read at its last connect, the one the dispatch binds, and measures with the same shared rule
> (`resolveRallarServerWsMaxPayloadBytes`, which the dispatch's `isRallarServerWsOversizedPayload`
> reads too); a constant in the page would copy the server's default, which
> `maxUpdateBytes` can change. What `Left` carries when nothing was applied: options "Sizes, no
> update", "Keep the update field" (an envelope that was never applied, stored or sent) and "Bare
> refusal"; answer, word for word: "Sizes, no update (Recommended)", so `Left` is
> `{ kind: 'refused', reason: 'oversized', payloadBytes, maxPayloadBytes }`. An edit made before the
> page has read any topic policy cannot be measured and is applied: options "Right, listed failed"
> (a later send the page refuses lists it in `failedPendingUpdates()` with `retryable: false`, so
> `Left` always means "not applied" and question 2's bookkeeping stays for this case only), "Measure
> against a default" and "Second Left kind"; answer, word for word: "Right, listed failed
> (Recommended)". The page's own payload limit (`messages.maxPayloadBytes`, 64 KiB by default):
> options "Check the smaller" (measure against the smaller of the declared limit and the page's own,
> with the same `Left`) and "Declared limit only"; answer, word for word: "Check the smaller
> (Recommended)".

### D998

- Date: 2026-12-05
- Status: In force
- Question: With two tabs of one session open, how are the socket and the durable owner kept on one
  page?
- Options: in the record below, where the source lists them.
- Decision: "Yes, still fix for 1.0 (Recommended)"; "End the replaced tab's connect (Recommended)".
  Fixed for 1.0: the newer tab becomes the owner at once and sends what the older tab left; the older
  tab is disconnected and its sends are refused at the call.
- Reason, as the question or the chosen option gives it: One browser file; no new state, row, channel
  or wire change.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "R10, 2026-12-02", point 1, the design, lines 6619 to 6650; #1067, #1070.

Record, verbatim from the source:

> - **Whether the fix stands with the narrower reach.** Question: "A correction to what I showed you
>   before you ruled 'Fix for 1.0, design first'. My option text said that until the fix lands
>   'every session with two tabs loses its durable ws sends'. The design (draft #1070) reads it
>   narrower, from the code, not run: the full failure needs a channel that declares local-outbox or
>   local-inbox. Neither game declares one: Relic's commands are local-checkpoint, which the new tab
>   still sends, unsaved, and AR Eye keeps its session per tab by default. Today the failure is met
>   by the black-box app and by any application that declares a durable lane. The design's
>   recommended fix is small: one browser file, no server code, no stored row, no wire change. With
>   that narrower reach, does your ruling stand?" Options: "Yes, still fix for 1.0 (Recommended)":
>   The fix is one browser file and removes a failure every application with a durable lane would
>   meet; I put the design's questions to you next. "Stated limit for 1.0 instead": Nothing is
>   built: the limits page says a session open in two tabs gets no durable ws sends while both stay
>   open, #1067's test pins it, and the design is kept for after 1.0. "Fix, but after the drafts":
>   The ruling stands, but the build waits behind #1044, #1046 and #1030 instead of being scheduled
>   now; I still put the design's questions to you next. Answer: "Yes, still fix for 1.0
>   (Recommended)"
> - **The design.** Question: "With two tabs of one session open, the newer tab has the socket and
>   the older tab keeps the durable-owner lock, so durable ws sends from both expire (#1067). How
>   should the socket and the owner be kept on one page? (The design's question 1, draft #1070; its
>   recommendation first. None of the four adds, moves or widens a database write on an incoming
>   path; none changes server code.)" Options: "End the replaced tab's connect (Recommended)": The
>   newer tab becomes the owner at once and sends what the older tab left; the older tab is
>   disconnected and its sends are refused at the call. One browser file; no new state, no row,
>   channel or wire change. "Replaced tab stays a waiting tab": The older tab hands the lock over
>   but keeps admitting durable sends, which the newer tab sends. It is what the API reference
>   describes. Ownership must become reversible in four shared files and two browser files, and a
>   checkpoint is restored while the page that wrote it still holds its rows. "Owner tab retakes the
>   socket": The older tab reconnects and the newer tab loses its socket. Small, but the tab the
>   user just opened receives nothing, and one session in two browser profiles replaces itself
>   without end. "Owner sends through the other tab": The lock and the socket stay apart and frames
>   cross tabs. A new protocol between tabs, and two builds stop hearing each other. Answer: "End
>   the replaced tab's connect (Recommended)"

### D999

- Date: 2026-12-06
- Status: In force
- Question: What does a page do with a topic policy that states no router limit?
- Options: in the record below, where the source lists them.
- Decision: "Required; connect fails (Recommended)". `wsTopicPolicy.maxPayloadBytes` is a required
  number; a page of this build refuses an `/api/config` without it.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "Topic-policy advertisement (A7)", lines 6242 to 6247; #1084.

Record, verbatim from the source:

> Asked on 2026-12-06 while building #1084, each asked alone with both options. Q1, the page reads a
> policy that states no router limit (an older server). What then? Options: "Required; the connect
> fails" (Recommended). `wsTopicPolicy.maxPayloadBytes` is a required number; a page of this build
> refuses an `/api/config` without it. The router refuses, at construction, a limit that is not a
> finite number of bytes at or above 0. "Optional; bind nothing". Absent means the page knows no limit
> and binds none. Answer, word for word: "Required; connect fails (Recommended)". Q2, what does "names

### D1000

- Date: 2026-12-06
- Status: In force
- Question: What does "names no room" mean at the page and in the router?
- Options: in the record below, where the source lists them.
- Decision: "No room GroupRef (Recommended)". The rule is `scope === 'room'` and
  `readALTargetGroupRef(message) === undefined`; the router refuses by the same function before it
  calls its room authorizer.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "Topic-policy advertisement (A7)", lines 6247 to 6256; #1084.

Record, verbatim from the source:

> and binds none. Answer, word for word: "Required; connect fails (Recommended)". Q2, what does "names
> no room" mean at the page and in the router? Options: "No room `GroupRef` in the targets"
> (Recommended). The rule is `scope === 'room'` and `readALTargetGroupRef(message) === undefined`; the
> router refuses by the same function before it calls its room authorizer. Cost: a custom
> `authorizeRoomMessage` that admits such a send by room id alone no longer sees it; API-v1's roomless
> send that stamped a snapshot floor answers `unauthorized` where it answered `not-yet-in-sync`; a
> world send on such a topic under strategy `rtc` ends `unauthorized` at the origin where its RTC leg
> said `unsupported`. "The router's rule as it is". No room id by the router's own reading
> (`route.contextId` on a `room.` topic counts). No server answer changes, and it binds no topic any
> server here declares. Answer, word for word: "No room GroupRef (Recommended)". The lane key: the

### D1001

- Date: 2026-12-06
- Status: In force
- Question: How is a roomless send on a room-scoped topic proved?
- Options: in the record below, where the source lists them.
- Decision: "Can we have both?". Both: the row keeps its unit-test proofs, and `roomScopedWsTopics` /
  `RALLAR_ROOM_SCOPED_WS_TOPICS_JSON` declares `app.alm-conformance-room-scoped` for the lane cell.
- Reason not recorded.
- Code and tests: `docs/environment-variables.md`
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "Topic-policy advertisement (A7)", lines 6256 to 6262; #1084.

Record, verbatim from the source:

> server here declares. Answer, word for word: "No room GroupRef (Recommended)". The lane key: the
> lane could not stage a roomless send on a room-scoped topic: the lane server's only non-granted
> room-scoped topics have `room.` ids, whose world send the page refuses at the call. Asked whether to
> add an API-v1 configuration key for a room-scoped lane topic, or to prove the row by unit tests
> alone. Answer, word for word: "Can we have both?". Both are built: the row keeps its unit-test
> proofs, and `roomScopedWsTopics` / `RALLAR_ROOM_SCOPED_WS_TOPICS_JSON` declares
> `app.alm-conformance-room-scoped` for the lane cell.

### D1002

- Date: 2026-12-08
- Status: In force
- Question: Item 38, question 1: what is a stream (the key of limits scoped by stream)?
- Options: in the record below, where the source lists them.
- Decision: "Answer: (a).". Topic and message type, one key for both carriers (the browser's channel);
  the key is a digest.
- Reason, as the question or the chosen option gives it: It separates the heartbeat with no game
  change, at the cost that a sender picks both strings.
- Code and tests: `packages/shared/services/ws-queue-box-server/README.md`
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "Put by item 38's design", question 1, lines 4267 to 4272; #1126.

Record, verbatim from the source:

> - **Question 1, what a stream is (the key).** The item said "session and topic" and "sender and
>   channel". Options: (a) topic and message type, one key for both carriers, the browser's channel,
>   which separates the heartbeat with no game change, at the cost that a sender picks both strings
>   and the key is a digest (recommended); (b) topic only, as worded, which leaves AR Eye's and every
>   Rallar Game match's heartbeat in the pose frame's bucket until a game change gives it a topic of
>   its own; (c) topic, type and room, which multiplies a page's floors by its rooms. Answer: (a).

### D1003

- Date: 2026-12-08
- Status: In force
- Question: Item 38, question 2: how does a session's total stay bounded?
- Options: in the record below, where the source lists them.
- Decision: "Answer: (a).". A floor per stream in front of the ruled session bucket, whose figures
  stay and become shared; a worst case of the ruled figure plus streams times the floor, 52 a second
  at the defaults.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "Put by item 38's design", question 2, lines 4273 to 4279; #1126.

Record, verbatim from the source:

> - **Question 2, how a session's total stays bounded (changes item 10's ruled shape).** Options:
>   (a) a floor per stream in front of the ruled session bucket, whose figures stay and become
>   shared, a worst case of the ruled figure plus streams times the floor, 52 a second at the
>   defaults (recommended); (b) a full bucket per stream with a bound on streams and no session
>   bucket, 320 a second at 16 streams, and a page past the bound refused; (c) a bucket per stream
>   under the ruled session bucket as a ceiling, which protects against one busy stream only.
>   Answer: (a).

### D1004

- Date: 2026-12-08
- Status: In force
- Question: Item 38, question 3: what are the default floor figures?
- Options: in the record below, where the source lists them.
- Decision: "Answer: (a).". A floor of 2 a second (burst 4) and 16 KiB a second (burst 32 KiB), 16
  streams; a worst case of 52 a second and 512 KiB a second.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "Put by item 38's design", question 3, lines 4280 to 4285; #1126.

Record, verbatim from the source:

> - **Question 3, the default figures.** Options: (a) a floor of 2 a second (burst 4) and 16 KiB a
>   second (burst 32 KiB), 16 streams, a worst case of 52 a second and 512 KiB a second
>   (recommended); (b) 1 a second (burst 2) and 16 KiB a second, 16 streams, a worst case of 36 a
>   second, where a once-a-second snapshot sits on the floor's edge; (c) 2 a second and 16 KiB a
>   second, 32 streams, a worst case of 84 a second and 768 KiB a second; (d) 5 a second (burst 10)
>   and 64 KiB a second, 8 streams, a worst case of 60 a second and 768 KiB a second. Answer: (a).

### D1005

- Date: 2026-12-08
- Status: In force
- Question: Item 38, question 4: what happens to a stream past the bound?
- Options: in the record below, where the source lists them.
- Decision: "Answer: (a).". It holds no floor and draws from the session bucket only, counted
  `floorless`, with no new refusal.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "Put by item 38's design", question 4, lines 4286 to 4289; #1126.

Record, verbatim from the source:

> - **Question 4, a stream past the bound.** Options: (a) it holds no floor and draws from the
>   session bucket only, counted `floorless`, with no new refusal (recommended); (b) its send is
>   refused with a new limit `streams`, in the refusal union, the counts, OpenAPI and the recipe.
>   Answer: (a).

### D1006

- Date: 2026-12-08
- Status: In force
- Question: Item 38, question 5: does the RTC carrier get the same shape?
- Options: in the record below, where the source lists them.
- Decision: "Answer: (a), as slice B.". The same shape with constants in code: 20 a second shared and
  a floor of 2 a second for 16 channels.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "Put by item 38's design", question 5, lines 4290 to 4293.

Record, verbatim from the source:

> - **Question 5, the RTC carrier.** Options: (a) the same shape with constants in code, 20 a
>   second shared and a floor of 2 a second for 16 channels (recommended); (b) leave the RTC
>   limiter as it is and state it; (c) the same shape with figures the application configures.
>   Answer: (a), as slice B.

### D1007

- Date: 2026-12-08
- Status: In force
- Question: Item 17, question 1: may the approved store `alm-inbound-admission` rewrite
  `deliveredLocally` in transactions it already opens?
- Options: as asked, in [the AppInbox direct-write registry](../../app-inbox-direct-write-registry.md), entry `alm-inbound-admission`.
- Decision: "Approve, in store entry (Recommended)". Approved and recorded in the store's registry
  entry, row 4 included.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "Put by item 17's design", question 1, lines 4410 to 4452; #1132.

### D1008

- Date: 2026-12-08
- Status: In force
- Question: Item 17, question 2: what is a later copy answered once the owner row reads `false`?
- Options: in the record below, where the source lists them.
- Decision: "not-subscribed, both (Recommended)". `subtree-complete-not-subscribed`, for the frozen
  audience and the unicast addressee.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "Put by item 17's design", question 2, lines 4453 to 4457; #1132.

Record, verbatim from the source:

> - **What a later copy is answered once the owner row reads `false` (question 2).** Options:
>   `subtree-complete-not-subscribed` for the frozen audience and the unicast addressee
>   (Recommended); the same for the frozen audience only; silence, with a third state on the row.
>   Answer: "not-subscribed, both (Recommended)": `subtree-complete-not-subscribed`, for the frozen
>   audience and the unicast addressee (slice A).

### D1009

- Date: 2026-12-08
- Status: In force
- Question: Item 17, question 3: what happens in the window before the release?
- Options: in the record below, where the source lists them.
- Decision: "Hold and record". The answer is held while the deferred slot is still stored, recording
  the copy's carrier on the slot, so the release answers every recorded carrier.
- Reason, as the question or the chosen option gives it: No write at the completion can undo an answer
  sent before it.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "Put by item 17's design", question 3, lines 4458 to 4463; #1125.

Record, verbatim from the source:

> - **The window before the release (question 3).** No write at the completion can undo an answer
>   sent before it. Options: hold the answer while the deferred slot is still stored, recording the
>   copy's carrier on the slot, so the release answers every recorded carrier (Recommended; a copy
>   that arrives between a release's commit and its completion waits one more retry); hold the
>   answer and record nothing; state it as the one remaining limit. Answer: "Hold and record"
>   (slice B, #1125).

### D1010

- Date: 2026-12-08
- Status: In force
- Question: Item 17, question 4: what expiry does the owner row get on the rewrite?
- Options: in the record below, where the source lists them.
- Decision: "Restate by release rule (Recommended)". The expiry is restated by the release's rule.
- Reason, as the question or the chosen option gives it: Keeping the stored expiry would need the read
  port to return it.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "Put by item 17's design", question 4, lines 4464 to 4466; #1132.

Record, verbatim from the source:

> - **The owner row's expiry on the rewrite (question 4).** Options: restate it by the release's rule
>   (Recommended); keep the stored expiry, which needs the read port to return it. Answer: "Restate by
>   release rule (Recommended)" (slice A).

### D1011

- Date: 2026-12-08
- Status: In force
- Question: Item 17, question 5: is an unordered message, or an ordered one admitted in order,
  answered at dispatch?
- Options: in the record below, where the source lists them.
- Decision: "Leave out, name as limit (Recommended)". Such messages are answered `delivered` at
  admission, before dispatch; left out of item 17 and named on the limits page.
- Reason not recorded.
- Code and tests: `docs/rallar-alm-limits.md`
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "Put by item 17's design", question 5, lines 4467 to 4470; #1125.

Record, verbatim from the source:

> - **Scope beyond the four (question 5).** An unordered message, and an ordered one admitted in
>   order, are answered `delivered` at admission, before dispatch. Options: leave it out and name it
>   on the limits page (Recommended); design it as its own slice. Answer: "Leave out, name as limit
>   (Recommended)": left out of item 17 and named on the limits page (#1125).

### D1012

- Date: 2026-12-08
- Status: In force
- Question: A copy recorded during the release's completion made that completion lose; what changes?
- Options: in the record below, where the source lists them.
- Decision: "Narrow the guard (Recommended)". The recorded pairs are left out of the completion's
  compare-and-set guard, so such a copy is answered at its next retry, with no new write.
- Reason, as the question or the chosen option gives it: Three lost attempts in a row handed a message
  the application already held back to be dispatched again.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "Put by item 17's design", after slice B's review, lines 4471 to 4479; #1125.

Record, verbatim from the source:

> - **A copy recorded during the release's completion (asked after slice B's review).** Each new
>   carrier and peer pair a held copy records between a completion attempt's read and its write made
>   that attempt lose, and three in a row handed a message the application already held back to be
>   dispatched again (reproduced on the store). Options: leave the recorded pairs out of the
>   completion's compare-and-set guard, so such a copy is answered at its next retry, as question 3's
>   answer already allows, with no new write (Recommended); stop holding once the release has
>   committed, with a `released` marker written on the slot in the release's commit, a decoder change
>   and a new AppInbox question; state it as a limit. Answer: "Narrow the guard (Recommended)"
>   (slice B, #1125).

### D1013

- Date: 2026-12-08
- Status: In force
- Question: Should ALM gain a per-recipient carrier fallback for `live` channels?
- Options: in the record below, where the source lists them.
- Decision: "Build Option C in ALM (Recommended)". A live channel send option narrows the WS leg to
  the peers the RTC leg did not accept, keeping one `msgId` and ALM's dedup and receipt lifecycle.
- Reason, as the plan states it: The fallback is a delivery-semantics concern, and ALM already owns
  identity, dedup, deadlines and the carrier lifecycle; Option B would create a second, envelope-free
  carrier pair.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-per-recipient-fallback.md`](../../../plans/active/alm-per-recipient-fallback.md)
  at `2bce325bb6`, section 11, ruling 1 (and section 4), lines 106 to 108 and 286 to 295.

Record, verbatim from the source:

> Option C was chosen (ruling 1) because the fallback is, by definition, a delivery-semantics concern, and
> ALM already owns identity, dedup, deadlines, and the carrier lifecycle. B would create a second,
> envelope-free carrier pair that must independently re-learn dedup and ordering.
>
> […]
>
> 1. 2026-12-08, the plan's open decision. Asked: "Rallar has no per-recipient carrier fallback:
>    `realtime.room` reports per-peer results but has no fallback, and ALM's `rtc-with-ws-fallback`
>    hands the whole audience to WS. Should ALM gain a per-recipient fallback for `live` channels
>    (Option C above), or is the split-channel pattern with `realtime` acceptable long-term?"
>    - Options:
>      - "(1) build Option C (recommended)"
>      - "(2) build Option B in `realtime`"
>      - "(3) leave as-is (Option A) and keep the skill's escape hatch"
>    - Answer: "Build Option C in ALM (Recommended)"
>    - Slices 1 and 2 (section 8) are startable.

### D1014

- Date: 2026-12-08
- Status: In force
- Question: How is per-recipient fallback spelled?
- Options: in the record below, where the source lists them.
- Decision: "fallback: 'per-recipient' (Recommended)". A `fallback: 'per-recipient'` modifier beside
  `strategy: 'rtc-with-ws-fallback'`, not a new strategy value.
- Reason, as the plan states it: The modifier keeps the carrier verb and only narrows the hand-over
  granularity.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-per-recipient-fallback.md`](../../../plans/active/alm-per-recipient-fallback.md)
  at `2bce325bb6`, section 11, ruling 2 (and section 6), lines 142 to 143 and 296 to 302.

Record, verbatim from the source:

> The modifier keeps the carrier verb (`rtc-with-ws-fallback`) and only narrows the hand-over
> granularity. Absent, behavior is unchanged — a live send keeps today's whole-audience fallback.
>
> […]
>
> 2. 2026-12-08, section 6's spelling, which the plan left "to be decided".
>    - Options:
>      - "a `fallback: 'per-recipient'` modifier beside `strategy: 'rtc-with-ws-fallback'`
>        (recommended)"
>      - "a new strategy value `rtc-with-per-recipient-ws-fallback`"
>    - Answer: "fallback: 'per-recipient' (Recommended)"
>    - Section 6 records the modifier; Slice 2 builds it.

### D1015

- Date: 2026-12-08
- Status: In force
- Question: Which per-peer acceptance does the RTC leg surface?
- Options: in the record below, where the source lists them.
- Decision: "Hop-level at admission (Recommended)". Accepted is the planned next hops whose lane is
  open; refused is the owned children dropped for a closed lane; exact in a mesh layout. Stated as
  `ALDeliveryEvidence.rtcHopAcceptance`.
- Reason, as the question or the chosen option gives it: ALM's RTC leg has no per-peer data-channel
  verdict at admission.
- Code and tests: `packages/shared/multicast/compute-rtc-origin-hop-acceptance.ts`,
  `packages/tests/shared/multicast/compute-rtc-origin-hop-acceptance.test.ts`,
  `packages/tests/shared-web/messages/browser-message-rtc-hop-acceptance.test.ts`
- Source:
  [`plans/active/alm-per-recipient-fallback.md`](../../../plans/active/alm-per-recipient-fallback.md)
  at `2bce325bb6`, section 11, ruling 3, lines 303 to 319.

Record, verbatim from the source:

> 3. 2026-12-08, the premise of Slice 1. Asked: "Per-recipient fallback slice 1 hit a wrong premise in the plan.
>    ALM's RTC leg has no per-peer data-channel verdict at admission: the fan-out only plans next hops whose lane is open
>    (dropping the rest unrecorded), the native per-hop send result arrives later on attempt-settled with no peer id, and
>    under a relayed layout a hop is not a recipient. Which per-peer acceptance should slice 1 surface on the RTC leg?"
>    - Options:
>      - "Hop-level at admission (Recommended)" — "accepted = planned next hops (lane open), refused = owned children
>        dropped for a closed lane; exact in a mesh layout. Lane readiness, not the send result. Slice 2 hands the
>        whole audience over when a refused hop relays others. ~1 day; minimal touch of T1 slice 4's dispatch file."
>      - "Recipient-level at admission" — "accepted = frozen recipients reached through an open-lane hop (direct or in
>        its subtree); exact in any layout. Needs a new reachability computation over the layout adjacency. ~1.5–2
>        days."
>      - "Hop-level after the send" — "Each RTC attempt-settled names its hop and folds realtime's sent/queued/replaced
>        verdict into evidence. Asynchronous; bumps the cross-tab session-channel envelope version; still hop-level and
>        blind to unplanned peers. ~1.5 days."
>    - Recommended: "Hop-level at admission".
>    - Answer: "Hop-level at admission (Recommended)"
>    - Section 5.2 is corrected by section 8's "Slice 1 as built".

### D1016

- Date: 2026-12-09
- Status: In force
- Question: Item 38, question 8: are the stream floors enforced with the slice, without a
  counting-only slice first?
- Options: in the record below, where the source lists them.
- Decision: "Keep enforcing (Recommended)". Enforced with the slice. As finally stated: the rate
  bucket never admits fewer in total (fuzzed); a byte-bound sender can admit fewer, larger sends; and
  a sender whose floor sends fill the live-message ledger with long deadlines can admit fewer.
- Reason, as the question or the chosen option gives it: Heartbeat starvation is fixed now; counting
  first would have kept it (2-7 of 12 heartbeats, gaps up to 25.5 s under load).
- Code and tests: `packages/tests/shared/services/ws-queue-box-server-capacity/send-admission.test.ts`
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "Put by item 38's design", question 8 (sixth asking; the five earlier
  askings carry the same answer), lines 4316 to 4326 and 4385 to 4402; #1126.

Record, verbatim from the source:

> 1. "Keep enforcing (Recommended)": "(a) No code change. Commit the reproducing test as a pin of
>    this behaviour, and reword the PR's risk line and the plan's Q8 premise: no send main admits
>    is refused for rate or bytes, but a sender at up to 52/s can reach its unchanged
>    live-message limits sooner. Heartbeat starvation is fixed now."
> 2. "Separate floor allowance": "(b) Floor-path sends get their own live-message allowance per
>    sender, apart from the session's. Cost: a second ledger per sender, new limits for you to
>    rule on, new counts, OpenAPI, recipe and doc changes, and more memory per sender in the worst
>    case. It is not yet proven that this restores "main admits ⇒ slice admits" in every case."
> 3. "Count first": "(c) Your original Q8 option b: ship counting only, and enforce in a later
>    slice. Cost: the heartbeat starvation stays (2–7 of 12 heartbeats, gaps up to 25.5 s under
>    load), plus a second slice and a counting branch to delete afterwards."
>
> […]
>
> - **Question 8, a sixth time, on the corrected bytes premise.** Asked on 2026-12-09, because part
>   (1) of the fifth asking said that by rate and by bytes the floors never admit fewer in total,
>   which is false for bytes (review 5 of slice A, I1; pinned in `send-admission.test.ts`). Asked as:
>   "38A Q8, one more correction. In the last question I said that, by rate and by bytes, the floors
>   never admit fewer sends in total. The rate half holds. The bytes half is false: across those 9,000
>   fuzzed sequences every payload was 'hello', so the bytes bucket never filled. A reviewer has now
>   built a single-stream sequence on the real code, with valid payloads under 64 KiB and no ledger
>   involved. Main admits 11 sends; the slice admits 9 (18% fewer) but more bytes (529,517 against
>   516,743). The cause: the first send uses the stream's floor, which leaves session bytes free for
>   one more 64 KB send, and three later 17 KB sends no longer fit. So a byte-bound sender can admit
>   fewer, but larger, sends. The ledger part is unchanged. Do you keep the ruling?" Options:
>   1. "Keep enforcing (Recommended)": "No code change. Every place states three parts: the rate
>      bucket never admits fewer in total (fuzzed); a byte-bound sender can admit fewer, larger sends
>      (this sequence, pinned as a test); and the live-message ledger part as before."
>   2. "Reconsider Q8": "Hold the slice. I bring Q8's options back on this full premise, including
>      floors that take rate only and leave bytes to the session bucket."
>      Answer: "Keep enforcing (Recommended)".

### D1017

- Date: 2026-11-28
- Status: In force
- Question: R20: does the fix leave forwarding unchanged?
- Options: in the record below, where the source lists them.
- Decision: "Yes, leave forwarding unchanged (Recommended)". Yes; only local delivery is fixed.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 5.1, R20 (the ordered-drop defect), lines 1261 to 1274; #965.

Record, verbatim from the source:

> - **R20.** [Reproduced: a red unit test in a scratch copy and a probe in the lane, 2026-11-28.] A
>   receiver dropped an ordered send it held buffered when, at the release, the relay the copy had
>   arrived over had left the room or the layout more than 15 s before: the application never got
>   it, nothing was stated, and on a receipted track the origin's handle read `acknowledged`. `rtc`
>   and the RTC leg of `rtc-with-ws-fallback` only; 3 of 242 recorded releases in the lane (the flake
>   ledger). Put to the maintainer with the mechanism, they ruled "Fix it now as its own slice
>   (Recommended)", and the defect was a 1.0 Blocker until #965 merged. Its rulings: "Yes, leave
>   forwarding unchanged (Recommended)", so only local delivery is fixed; "Yes, deliver it
>   (Recommended)" for a held copy whose relay has since been removed; "Narrow the sentence, fix later
>   (Recommended)" for three cases where a receiver still answers `delivered` for a message it
>   completed without a delivery, and "State it as a 4th limit (Recommended)" for a fourth, a retry
>   answered from a dedup row that outlives the deadline. The API reference's Limits paragraph names
>   the four. "Approve putting it off (Recommended)" leaves the multicast manager's split, at a
>   cognitive load of 117, to a slice of its own.

### D1018

- Date: 2026-11-28
- Status: In force
- Question: R20: is a held copy whose relay has since been removed delivered?
- Options: in the record below, where the source lists them.
- Decision: "Yes, deliver it (Recommended)". Yes, it is delivered.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 5.1, R20 (the ordered-drop defect), lines 1261 to 1274; #965.

Record, verbatim from the source:

> - **R20.** [Reproduced: a red unit test in a scratch copy and a probe in the lane, 2026-11-28.] A
>   receiver dropped an ordered send it held buffered when, at the release, the relay the copy had
>   arrived over had left the room or the layout more than 15 s before: the application never got
>   it, nothing was stated, and on a receipted track the origin's handle read `acknowledged`. `rtc`
>   and the RTC leg of `rtc-with-ws-fallback` only; 3 of 242 recorded releases in the lane (the flake
>   ledger). Put to the maintainer with the mechanism, they ruled "Fix it now as its own slice
>   (Recommended)", and the defect was a 1.0 Blocker until #965 merged. Its rulings: "Yes, leave
>   forwarding unchanged (Recommended)", so only local delivery is fixed; "Yes, deliver it
>   (Recommended)" for a held copy whose relay has since been removed; "Narrow the sentence, fix later
>   (Recommended)" for three cases where a receiver still answers `delivered` for a message it
>   completed without a delivery, and "State it as a 4th limit (Recommended)" for a fourth, a retry
>   answered from a dedup row that outlives the deadline. The API reference's Limits paragraph names
>   the four. "Approve putting it off (Recommended)" leaves the multicast manager's split, at a
>   cognitive load of 117, to a slice of its own.

### D1019

- Date: 2026-11-28
- Status: In force; amended by D855
- Question: R20: what of three cases where a receiver still answers `delivered` for a message it
  completed without a delivery?
- Options: in the record below, where the source lists them.
- Decision: "Narrow the sentence, fix later (Recommended)". The API reference's sentence is narrowed;
  the fix comes later.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 5.1, R20 (the ordered-drop defect), lines 1261 to 1274; #965.

Record, verbatim from the source:

> - **R20.** [Reproduced: a red unit test in a scratch copy and a probe in the lane, 2026-11-28.] A
>   receiver dropped an ordered send it held buffered when, at the release, the relay the copy had
>   arrived over had left the room or the layout more than 15 s before: the application never got
>   it, nothing was stated, and on a receipted track the origin's handle read `acknowledged`. `rtc`
>   and the RTC leg of `rtc-with-ws-fallback` only; 3 of 242 recorded releases in the lane (the flake
>   ledger). Put to the maintainer with the mechanism, they ruled "Fix it now as its own slice
>   (Recommended)", and the defect was a 1.0 Blocker until #965 merged. Its rulings: "Yes, leave
>   forwarding unchanged (Recommended)", so only local delivery is fixed; "Yes, deliver it
>   (Recommended)" for a held copy whose relay has since been removed; "Narrow the sentence, fix later
>   (Recommended)" for three cases where a receiver still answers `delivered` for a message it
>   completed without a delivery, and "State it as a 4th limit (Recommended)" for a fourth, a retry
>   answered from a dedup row that outlives the deadline. The API reference's Limits paragraph names
>   the four. "Approve putting it off (Recommended)" leaves the multicast manager's split, at a
>   cognitive load of 117, to a slice of its own.

### D1020

- Date: 2026-11-28
- Status: In force
- Question: R20: what of a retry answered from a dedup row that outlives the deadline?
- Options: in the record below, where the source lists them.
- Decision: "State it as a 4th limit (Recommended)". A fourth stated limit; the API reference's Limits
  paragraph names the four.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 5.1, R20 (the ordered-drop defect), lines 1261 to 1274; #965.

Record, verbatim from the source:

> - **R20.** [Reproduced: a red unit test in a scratch copy and a probe in the lane, 2026-11-28.] A
>   receiver dropped an ordered send it held buffered when, at the release, the relay the copy had
>   arrived over had left the room or the layout more than 15 s before: the application never got
>   it, nothing was stated, and on a receipted track the origin's handle read `acknowledged`. `rtc`
>   and the RTC leg of `rtc-with-ws-fallback` only; 3 of 242 recorded releases in the lane (the flake
>   ledger). Put to the maintainer with the mechanism, they ruled "Fix it now as its own slice
>   (Recommended)", and the defect was a 1.0 Blocker until #965 merged. Its rulings: "Yes, leave
>   forwarding unchanged (Recommended)", so only local delivery is fixed; "Yes, deliver it
>   (Recommended)" for a held copy whose relay has since been removed; "Narrow the sentence, fix later
>   (Recommended)" for three cases where a receiver still answers `delivered` for a message it
>   completed without a delivery, and "State it as a 4th limit (Recommended)" for a fourth, a retry
>   answered from a dedup row that outlives the deadline. The API reference's Limits paragraph names
>   the four. "Approve putting it off (Recommended)" leaves the multicast manager's split, at a
>   cognitive load of 117, to a slice of its own.

### D1021

- Date: 2026-11-28
- Status: In force
- Question: Caps design (S7): what is a sender, for the per-sender rate limit?
- Options: in the record below, where the source lists them.
- Decision: "One session, same figures for all (Recommended)". A sender is one session, and every
  session has the same figures.
- Reason not recorded.
- Code and tests:
  `packages/shared/services/ws-queue-box-server/capacity/ws-queue-box-server-sender-capacity.ts`
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 5.2, S7, the caps design's questions "all ruled on 2026-11-28, each as
  recommended", lines 1406 to 1410; #964, #1008, #1029.

Record, verbatim from the source:

> The browser side is bounded (volatile budgets, stage limits, 256-entry histories). Ruled on
> 2026-11-27 (decision 11): caps on the WS server's inbound stores and a per-sender rate limit
> before 1.0, design first. The design's questions were all ruled on 2026-11-28, each as
> recommended:
>
> - a sender is "One session, same figures for all (Recommended)";

### D1022

- Date: 2026-11-28
- Status: In force
- Question: Caps design (S7): where does the limiter's state live?
- Options: in the record below, where the source lists them.
- Decision: "In memory on the server holding the socket (Recommended)". In memory on the WS server
  that holds the socket. A shared limiter in the database, which would have written outside AppInbox,
  was not asked.
- Reason not recorded.
- Code and tests:
  `packages/shared/services/ws-queue-box-server/capacity/ws-queue-box-server-connection-capacity.ts`,
  `packages/shared/services/ws-queue-box-server/capacity/ws-queue-box-server-sender-capacity.ts`
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 5.2, S7, the caps design's questions "all ruled on 2026-11-28, each as
  recommended", lines 1411 to 1412; #964, #1008, #1029.

Record, verbatim from the source:

> - the limiter's state is "In memory on the server holding the socket (Recommended)", so no shared
>   limiter in the database, which would have written outside AppInbox, was asked;

### D1023

- Date: 2026-11-28
- Status: In force; amended by D984, D1003
- Question: Caps design (S7): what are the default figures, and when are they enforced?
- Options: in the record below, where the source lists them.
- Decision: "These figures, enforced only after a counting-only slice (Recommended)". Frames 200 a
  second with a burst of 400 and 1 MiB a second; 400 frames and 4 MiB in flight; sends 20 a second
  with a burst of 40 and 256 KiB a second (the per-session send bucket); 1,000 live messages and 4
  MiB; 256 tracks; a 30-minute horizon, 60 s for signaling. A counting-only slice comes before
  enforcement.
- Reason not recorded.
- Code and tests:
  `packages/shared/services/ws-queue-box-server/capacity/ws-queue-box-server-capacity-limits.ts`,
  `apps/api-v1/src/configuration/decode-api-v1-ws-capacity-limits.ts`
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 5.2, S7, the caps design's questions "all ruled on 2026-11-28, each as
  recommended", lines 1413 to 1416; #964, #1008, #1029.

Record, verbatim from the source:

> - the default figures are "These figures, enforced only after a counting-only slice
>   (Recommended)": frames 200 a second with a burst of 400 and 1 MiB a second; 400 frames and 4 MiB
>   in flight; sends 20 a second with a burst of 40 and 256 KiB a second; 1,000 live messages and
>   4 MiB; 256 tracks; a 30-minute horizon, 60 s for signaling;

### D1024

- Date: 2026-11-28
- Status: In force
- Question: Caps design (S7): what does a refused sender get?
- Options: in the record below, where the source lists them.
- Decision: "One `overloaded` NACK to the sender only (Recommended)". One `overloaded` NACK, to the
  sender only, at most 10 a second a connection.
- Reason not recorded.
- Code and tests:
  `packages/shared/services/ws-queue-box-server/ingress/ws-queue-box-server-capacity-nack.ts`
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 5.2, S7, the caps design's questions "all ruled on 2026-11-28, each as
  recommended", lines 1417 to 1418; #964, #1008, #1029.

Record, verbatim from the source:

> - a refused sender gets "One `overloaded` NACK to the sender only (Recommended)", at most 10 a
>   second a connection; a capacity refusal is "Retryable, as today (Recommended)";

### D1025

- Date: 2026-11-28
- Status: In force
- Question: Caps design (S7): is a capacity refusal retryable?
- Options: in the record below, where the source lists them.
- Decision: "Retryable, as today (Recommended)". Retryable, as before the caps.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 5.2, S7, the caps design's questions "all ruled on 2026-11-28, each as
  recommended", lines 1417 to 1418; #964, #1008, #1029.

Record, verbatim from the source:

> - a refused sender gets "One `overloaded` NACK to the sender only (Recommended)", at most 10 a
>   second a connection; a capacity refusal is "Retryable, as today (Recommended)";

### D1026

- Date: 2026-11-28
- Status: In force
- Question: Caps design (S7): are the limits and their figures contract or configuration?
- Options: in the record below, where the source lists them.
- Decision: "Limits are contract, figures are configuration (Recommended)". Which limits exist is
  contract; their figures are configuration.
- Reason not recorded.
- Code and tests:
  `packages/shared/services/ws-queue-box-server/capacity/ws-queue-box-server-capacity-limits.ts`,
  `apps/api-v1/src/configuration/decode-api-v1-ws-capacity-limits.ts`
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 5.2, S7, the caps design's questions "all ruled on 2026-11-28, each as
  recommended", lines 1419 to 1419; #964, #1008, #1029.

Record, verbatim from the source:

> - "Limits are contract, figures are configuration (Recommended)";

### D1027

- Date: 2026-11-28
- Status: In force
- Question: Caps design (S7): what of a deadline far in the future?
- Options: in the record below, where the source lists them.
- Decision: "Refuse a deadline over 30 minutes (Recommended)". A deadline more than 30 minutes ahead
  is refused.
- Reason not recorded.
- Code and tests:
  `packages/shared/services/ws-queue-box-server/capacity/resolve-ws-queue-box-server-message-deadline.ts`
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 5.2, S7, the caps design's questions "all ruled on 2026-11-28, each as
  recommended", lines 1420 to 1420; #964, #1008, #1029.

Record, verbatim from the source:

> - "Refuse a deadline over 30 minutes (Recommended)";

### D1028

- Date: 2026-11-28
- Status: In force
- Question: Caps design (S7): is a room-level cap or a connection flood in scope?
- Options: in the record below, where the source lists them.
- Decision: "No: the threat is one member (Recommended)". No. The threat the caps answer is one
  member; a room-level cap and a connection flood are out of scope and a stated limit.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 5.2, S7, the caps design's questions "all ruled on 2026-11-28, each as
  recommended", lines 1421 to 1422; #964, #1008, #1029.

Record, verbatim from the source:

> - "No: the threat is one member (Recommended)", so no room-level cap or connection flood is in
>   scope, a stated limit;

### D1029

- Date: 2026-11-28
- Status: In force
- Question: Caps design (S7): does the browser pace its own WS sends in this work?
- Options: in the record below, where the source lists them.
- Decision: "Not in this work (Recommended)". No; the browser's pacing of its WS sends is not in this
  work.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 5.2, S7, the caps design's questions "all ruled on 2026-11-28, each as
  recommended", lines 1423 to 1423; #964, #1008, #1029.

Record, verbatim from the source:

> - "Not in this work (Recommended)" for the browser pacing its WS sends;

### D1030

- Date: 2026-11-28
- Status: In force; confirmed by D885
- Question: Caps design (S7): what happens to a frame over 256 KiB?
- Options: in the record below, where the source lists them.
- Decision: "Keep dropping it silently, as today (Recommended)". It is dropped silently, as before.
- Reason not recorded.
- Code and tests:
  `packages/shared/services/ws-queue-box-server/capacity/compute-ws-queue-box-server-frame-admission.ts`
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 5.2, S7, the caps design's questions "all ruled on 2026-11-28, each as
  recommended", lines 1424 to 1424; #964, #1008, #1029.

Record, verbatim from the source:

> - "Keep dropping it silently, as today (Recommended)" for a frame over 256 KiB;

### D1031

- Date: 2026-11-28
- Status: In force
- Question: Caps design (S7): what is the bound on a sender-chosen id or key?
- Options: in the record below, where the source lists them.
- Decision: "Refuse ids over 128 characters (Recommended)"; "Same rule: refuse over 128 characters
  (Recommended)". An id over 128 characters is refused, and the same rule, asked twice more, covers
  the other sender-chosen keys, five in all.
- Reason not recorded.
- Code and tests:
  `packages/shared/services/ws-queue-box-server/capacity/validate-ws-queue-box-server-message-keys.ts`
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 5.2, S7, the caps design's questions "all ruled on 2026-11-28, each as
  recommended", lines 1425 to 1426; #964, #1008, #1029.

Record, verbatim from the source:

> - "Refuse ids over 128 characters (Recommended)", and "Same rule: refuse over 128 characters
>   (Recommended)" twice more, for the five sender-chosen keys in all.

### D1032

- Date: 2026-11-28
- Status: In force
- Question: The durable send's `al-admission` pin rose from 10 to 11 in #869, against D87's rule that
  the figure may only fall: fold the read, accept 11 with a decision row, or leave criterion 5
  partial?
- Options: in the record below, where the source lists them.
- Decision: "Accept 11 with a decision row". A ruled exception to D87, for #869's reason that the
  decision read also reads the message version; no code changes, and criterion 5 is met with one note.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 5.6, criterion 5, lines 2096 to 2101; #869.

Record, verbatim from the source:

> Criterion 5 is ruled met. Asked on 2026-11-28 about the rise of the durable send's
> `al-admission` pin from 10 to 11 in #869, against D87's rule that the figure may only fall, with
> three options (check whether the read can be folded; accept 11 with a decision row; leave it
> partial), the maintainer answered "Accept 11 with a decision row". This note is that row: a
> ruled exception to D87, for #869's reason, that the decision read also reads the message
> version; no code changes, and criterion 5 is met with one note. Asked after #943 merged,

### D1033

- Date: 2026-11-28
- Status: In force
- Question: Does the confirmation-row exception cover all three paths: an ACK, a recipient's
  outside-audience NACK of a server publication, and the server's own `not-sent` record?
- Options: as asked, in [the AppInbox direct-write registry](../../app-inbox-direct-write-registry.md), entry `alm-receipt-record/confirmation-row`.
- Decision: "Yes, cover all three paths (Recommended)". Yes; the exception covers all three.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 5.6 (A10), the exceptions as they stand on `main`, lines 2225 to 2232; #971.

### D1034

- Date: 2026-11-28
- Status: In force
- Question: Does the parked-message exception cover both `retainPending` paths: a frame the WS server
  cannot judge yet, and an admission whose in-call attempts all lost their write?
- Options: as asked, in [the AppInbox direct-write registry](../../app-inbox-direct-write-registry.md), entry `alm-inbound-admission/parked-message`.
- Decision: "Yes, cover both paths (Recommended)". Yes; the exception covers both.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 5.6 (A10), the exceptions as they stand on `main`, lines 2233 to 2238; #971, #988.

### D1035

- Date: 2026-11-28
- Status: In force
- Question: The torn read's remaining case (R15), a PostgreSQL commit torn by the expiry sweep: how is
  it closed, and does R15 close with the fix?
- Options: in the record below, where the source lists them.
- Decision: "let's do option 1"; "Close with the fix plus a log line (Recommended)". Option 1: one
  more read of the slot's key through the store's own backend, made only before the corruption throw.
  R15 closes with that fix plus one log line for a claim that ends on `ALAdmissionCorruptionError`.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "The torn read's remaining case (R15), 2026-11-28"; also section 5.1,
  R15, lines 1159 to 1166 and 4977 to 4980; #955, #963.

Record, verbatim from the source:

> Closed. #955 reads the slot a second time when its message row is absent: a slot gone is no
> slot, a slot still stored is corruption as before, on memory, IndexedDB and PostgreSQL. Inside a
> PostgreSQL commit the throw remained. Asked how to close that case (2026-11-28), the maintainer
> first asked why each option, then answered "let's do option 1": one more read of the slot's key
> through the store's own backend, made only before the corruption throw. Asked whether R15 closes
> with that fix, they answered "Close with the fix plus a log line (Recommended)". #963 built both:
> a torn commit answers `conflict`, and a claim that ends on `ALAdmissionCorruptionError` logs one
> line. What stays, from the ruling and #963: a slot rewritten at the same sequence and an instance
>
> […]
>
> - **The torn read's remaining case (R15), 2026-11-28.** How to take it on, with three options
>   (design now; a stated limit; hold #955): "Design the fix now (Recommended)", with #955 merging
>   first as the narrowed fix. How to close it, and whether R15 closes with the fix: "let's do
>   option 1", and "Close with the fix plus a log line (Recommended)" (R15).

### D1036

- Date: 2026-11-29
- Status: In force
- Question: #1003: when the sender's socket is not on this instance, is the `identity-conflict` NACK
  written as an outbox row?
- Options: as asked, in [the AppInbox direct-write registry, "Declined
  writes"](../../app-inbox-direct-write-registry.md#declined-writes), entry `alm-outbound-admission`.
- Decision: "Live only, no row (Recommended)". No. The NACK is sent live only; with no socket on this
  instance it is dropped and counted (`almInbound.losses.droppedIdentityConflictNacks`), and no outbox
  row is written.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 4, "#1003, R1b's two gaps and the version-fence question", lines 689 to
  696; #1003.

### D1037

- Date: 2026-11-29
- Status: In force
- Question: The two confirmation writes entered by a notice from another instance or by a socket
  opening are incoming: are they covered by the confirmation-row exception?
- Options: as asked, in [the AppInbox direct-write registry](../../app-inbox-direct-write-registry.md), entry `alm-receipt-record`.
- Decision: "Incoming, store stays under review (Recommended)". No. They are incoming writes of the
  receipt record, outside the exception and under review with the store.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 5.6 (A10), "Ruled on 2026-11-29", question 10, lines 2277 to 2283; #993.

### D1038

- Date: 2026-11-30
- Status: In force
- Question: Item 22 (P1), ruling 1 of 8: how does a relay that leaves a room stop costing its
  subscribers frames?
- Options: in the record below, where the source lists them.
- Decision: "O1 drain, then leave (Recommended)". O1: the relay drains first, then leaves.
- Reason not recorded.
- Code and tests:
  `packages/shared-server/rallar-system/group-state/mutation/presence/compute-drain-group-presence.ts`,
  `packages/shared-test/black-box-runner/tests/api-v1/api-v1-group-presence-relay-drain.json`
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 7, queue item 22 (a relay that leaves, P1), "Rulings", lines 3482 to 3490; #1011.

Record, verbatim from the source:

> - **Rulings.** Eight, asked one at a time in #1011, recommended option first. The answers, word
>   for word: 1, "O1 drain, then leave (Recommended)"; 2, "At the drain's end (Recommended)"; 3,
>   "Half the overlap (Recommended)"; 4, "Presence session state (Recommended)"; 5, "State it as a
>   1.0 limit (Recommended)"; 6, "Drain passes the hold (Recommended)"; 7, "Switch waits for the
>   drain (Recommended)"; 8, "Only a relay may drain (Recommended)". On 2026-11-30: 1, O1, drain then leave; 2, `rooms.leave` resolves at the drain's
>   end; 3, the relay keeps relaying for half the overlap; 4, the mark is a presence session
>   state; 5, a relay that unloads or crashes is a stated 1.0 limit; 6, a drain passes a
>   commanded room's hold. On 2026-12-02: 7, a room switch waits for the drain; 8, only a relay
>   may drain.

### D1039

- Date: 2026-11-30
- Status: In force
- Question: Item 22 (P1), ruling 2 of 8: when does a draining relay's `rooms.leave` resolve?
- Options: in the record below, where the source lists them.
- Decision: "At the drain's end (Recommended)". `rooms.leave` resolves at the drain's end.
- Reason not recorded.
- Code and tests:
  `packages/shared-server/rallar-system/group-state/mutation/presence/compute-drain-group-presence.ts`,
  `packages/shared-test/black-box-runner/tests/api-v1/api-v1-group-presence-relay-drain.json`
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 7, queue item 22 (a relay that leaves, P1), "Rulings", lines 3482 to 3490; #1011.

Record, verbatim from the source:

> - **Rulings.** Eight, asked one at a time in #1011, recommended option first. The answers, word
>   for word: 1, "O1 drain, then leave (Recommended)"; 2, "At the drain's end (Recommended)"; 3,
>   "Half the overlap (Recommended)"; 4, "Presence session state (Recommended)"; 5, "State it as a
>   1.0 limit (Recommended)"; 6, "Drain passes the hold (Recommended)"; 7, "Switch waits for the
>   drain (Recommended)"; 8, "Only a relay may drain (Recommended)". On 2026-11-30: 1, O1, drain then leave; 2, `rooms.leave` resolves at the drain's
>   end; 3, the relay keeps relaying for half the overlap; 4, the mark is a presence session
>   state; 5, a relay that unloads or crashes is a stated 1.0 limit; 6, a drain passes a
>   commanded room's hold. On 2026-12-02: 7, a room switch waits for the drain; 8, only a relay
>   may drain.

### D1040

- Date: 2026-11-30
- Status: In force
- Question: Item 22 (P1), ruling 3 of 8: how long does a leaving relay keep relaying?
- Options: in the record below, where the source lists them.
- Decision: "Half the overlap (Recommended)". For half the overlap.
- Reason not recorded.
- Code and tests:
  `packages/shared-server/rallar-system/group-state/mutation/presence/compute-drain-group-presence.ts`,
  `packages/shared-test/black-box-runner/tests/api-v1/api-v1-group-presence-relay-drain.json`
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 7, queue item 22 (a relay that leaves, P1), "Rulings", lines 3482 to 3490; #1011.

Record, verbatim from the source:

> - **Rulings.** Eight, asked one at a time in #1011, recommended option first. The answers, word
>   for word: 1, "O1 drain, then leave (Recommended)"; 2, "At the drain's end (Recommended)"; 3,
>   "Half the overlap (Recommended)"; 4, "Presence session state (Recommended)"; 5, "State it as a
>   1.0 limit (Recommended)"; 6, "Drain passes the hold (Recommended)"; 7, "Switch waits for the
>   drain (Recommended)"; 8, "Only a relay may drain (Recommended)". On 2026-11-30: 1, O1, drain then leave; 2, `rooms.leave` resolves at the drain's
>   end; 3, the relay keeps relaying for half the overlap; 4, the mark is a presence session
>   state; 5, a relay that unloads or crashes is a stated 1.0 limit; 6, a drain passes a
>   commanded room's hold. On 2026-12-02: 7, a room switch waits for the drain; 8, only a relay
>   may drain.

### D1041

- Date: 2026-11-30
- Status: In force
- Question: Item 22 (P1), ruling 4 of 8: where is the drain marked?
- Options: in the record below, where the source lists them.
- Decision: "Presence session state (Recommended)". The mark is a presence session state.
- Reason not recorded.
- Code and tests:
  `packages/shared-server/rallar-system/group-state/mutation/presence/compute-drain-group-presence.ts`,
  `packages/shared-test/black-box-runner/tests/api-v1/api-v1-group-presence-relay-drain.json`
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 7, queue item 22 (a relay that leaves, P1), "Rulings", lines 3482 to 3490; #1011.

Record, verbatim from the source:

> - **Rulings.** Eight, asked one at a time in #1011, recommended option first. The answers, word
>   for word: 1, "O1 drain, then leave (Recommended)"; 2, "At the drain's end (Recommended)"; 3,
>   "Half the overlap (Recommended)"; 4, "Presence session state (Recommended)"; 5, "State it as a
>   1.0 limit (Recommended)"; 6, "Drain passes the hold (Recommended)"; 7, "Switch waits for the
>   drain (Recommended)"; 8, "Only a relay may drain (Recommended)". On 2026-11-30: 1, O1, drain then leave; 2, `rooms.leave` resolves at the drain's
>   end; 3, the relay keeps relaying for half the overlap; 4, the mark is a presence session
>   state; 5, a relay that unloads or crashes is a stated 1.0 limit; 6, a drain passes a
>   commanded room's hold. On 2026-12-02: 7, a room switch waits for the drain; 8, only a relay
>   may drain.

### D1042

- Date: 2026-11-30
- Status: In force
- Question: Item 22 (P1), ruling 5 of 8: what of a relay that unloads or crashes instead of leaving?
- Options: in the record below, where the source lists them.
- Decision: "State it as a 1.0 limit (Recommended)". A stated 1.0 limit.
- Reason not recorded.
- Code and tests: `docs/rallar-alm-limits.md`
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 7, queue item 22 (a relay that leaves, P1), "Rulings", lines 3482 to 3490; #1011.

Record, verbatim from the source:

> - **Rulings.** Eight, asked one at a time in #1011, recommended option first. The answers, word
>   for word: 1, "O1 drain, then leave (Recommended)"; 2, "At the drain's end (Recommended)"; 3,
>   "Half the overlap (Recommended)"; 4, "Presence session state (Recommended)"; 5, "State it as a
>   1.0 limit (Recommended)"; 6, "Drain passes the hold (Recommended)"; 7, "Switch waits for the
>   drain (Recommended)"; 8, "Only a relay may drain (Recommended)". On 2026-11-30: 1, O1, drain then leave; 2, `rooms.leave` resolves at the drain's
>   end; 3, the relay keeps relaying for half the overlap; 4, the mark is a presence session
>   state; 5, a relay that unloads or crashes is a stated 1.0 limit; 6, a drain passes a
>   commanded room's hold. On 2026-12-02: 7, a room switch waits for the drain; 8, only a relay
>   may drain.

### D1043

- Date: 2026-11-30
- Status: In force
- Question: Item 22 (P1), ruling 6 of 8: does a drain pass a commanded room's hold?
- Options: in the record below, where the source lists them.
- Decision: "Drain passes the hold (Recommended)". Yes; a drain passes a commanded room's hold.
- Reason not recorded.
- Code and tests:
  `packages/shared-server/rallar-system/group-state/mutation/presence/compute-drain-group-presence.ts`,
  `packages/shared-test/black-box-runner/tests/api-v1/api-v1-group-presence-relay-drain.json`
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 7, queue item 22 (a relay that leaves, P1), "Rulings", lines 3482 to 3490; #1011.

Record, verbatim from the source:

> - **Rulings.** Eight, asked one at a time in #1011, recommended option first. The answers, word
>   for word: 1, "O1 drain, then leave (Recommended)"; 2, "At the drain's end (Recommended)"; 3,
>   "Half the overlap (Recommended)"; 4, "Presence session state (Recommended)"; 5, "State it as a
>   1.0 limit (Recommended)"; 6, "Drain passes the hold (Recommended)"; 7, "Switch waits for the
>   drain (Recommended)"; 8, "Only a relay may drain (Recommended)". On 2026-11-30: 1, O1, drain then leave; 2, `rooms.leave` resolves at the drain's
>   end; 3, the relay keeps relaying for half the overlap; 4, the mark is a presence session
>   state; 5, a relay that unloads or crashes is a stated 1.0 limit; 6, a drain passes a
>   commanded room's hold. On 2026-12-02: 7, a room switch waits for the drain; 8, only a relay
>   may drain.

### D1044

- Date: 2026-11-30
- Status: In force
- Question: Exit criterion 2 says R1 is read closed in the measurement cell of #927, but decision 18
  builds no lever, so it never will. How should its last sentence read?
- Options: in the record below, where the source lists them.
- Decision: "Refusal plus ceiling (Recommended)". "R1 is closed by its typed refusal on `main` and its
  ceiling in the limits page, the ceiling measured on `main` in the cell of #927 (#1002)." The cell
  still measures the figure; it no longer has to keep up.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "Exit criterion 2 (R1), 2026-11-30", lines 4561 to 4571; #1002.

Record, verbatim from the source:

> - **Exit criterion 2 (R1), 2026-11-30.** Asked: "Exit criterion 2 of the ALM 1.0 plan reads: 'No
>   silent loss or duplication is known in the 1.0 modes. Every Blocker in 5.1 and 5.7 is closed, and
>   every Decide and Should is either closed or printed in a limits page an application developer
>   reads. R1 is read closed in the measurement cell of #927, at its reference shapes.' Its last
>   sentence no longer fits decision 18 ('No: limit plus refusal'): no lever is built, so R1 will
>   never read closed in that cell. The plan says amending the criterion is yours. How should the
>   last sentence read?" Options: "Refusal plus ceiling (Recommended)": "'R1 is closed by its typed
>   refusal on `main` and its ceiling in the limits page, the ceiling measured on `main` in the cell
>   of #927 (#1002).' The cell still measures the figure; it no longer has to keep up."; "Drop the
>   sentence"; "Keep it as written". Answer: "Refusal plus ceiling (Recommended)". Section 6 carries
>   the amended sentence.

### D1045

- Date: 2026-12-02
- Status: In force
- Question: #1007 changes a value an approved transport-admission store writes: the WS server's
  cluster hand-off stamps its own gap NACK or repair control that has no expiry of its own at its
  creation time plus 30 s. Is it approved?
- Options: in the record below, where the source lists them.
- Decision: "Approve id.ts + 30 s". Approved. A re-send meets its stored row as a duplicate and not as
  a corrupt record; a control first handed off more than 30 s after it was built is expired and not
  sent. AppInbox cost not measured.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 4, "#1007" (the answer is undated; #1007 merged on 2026-12-02), lines 625
  to 631; #1007.

Record, verbatim from the source:

> - **#1007** (`5ee78d373`). The WS server's cluster hand-off stamps its own gap NACK or repair
>   control that has no expiry of its own at its creation time plus 30 s, the same on every attempt,
>   so a re-send meets its stored row as a duplicate and not as a corrupt record, the fault #994's
>   body found under load; the dequeue's captured-policy read checks the canonical facts only while
>   the row is live. Its body says it "changes a value an approved transport-admission store writes",
>   asked and answered "Approve id.ts + 30 s"; AppInbox cost not measured. A control first handed off
>   more than 30 s after it was built is expired and not sent.

### D1046

- Date: 2026-12-02
- Status: In force
- Question: Item 22 (P1), ruling 7 of 8: does a room switch wait for the drain?
- Options: in the record below, where the source lists them.
- Decision: "Switch waits for the drain (Recommended)". Yes; a room switch waits for the drain.
- Reason not recorded.
- Code and tests: `packages/tests/rallar-black-box/drain-live-rtc-layout-switch-receivers.test.ts`
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 7, queue item 22 (a relay that leaves, P1), "Rulings", lines 3482 to 3490; #1011.

Record, verbatim from the source:

> - **Rulings.** Eight, asked one at a time in #1011, recommended option first. The answers, word
>   for word: 1, "O1 drain, then leave (Recommended)"; 2, "At the drain's end (Recommended)"; 3,
>   "Half the overlap (Recommended)"; 4, "Presence session state (Recommended)"; 5, "State it as a
>   1.0 limit (Recommended)"; 6, "Drain passes the hold (Recommended)"; 7, "Switch waits for the
>   drain (Recommended)"; 8, "Only a relay may drain (Recommended)". On 2026-11-30: 1, O1, drain then leave; 2, `rooms.leave` resolves at the drain's
>   end; 3, the relay keeps relaying for half the overlap; 4, the mark is a presence session
>   state; 5, a relay that unloads or crashes is a stated 1.0 limit; 6, a drain passes a
>   commanded room's hold. On 2026-12-02: 7, a room switch waits for the drain; 8, only a relay
>   may drain.

### D1047

- Date: 2026-12-02
- Status: In force
- Question: Item 22 (P1), ruling 8 of 8: which sessions may drain?
- Options: in the record below, where the source lists them.
- Decision: "Only a relay may drain (Recommended)". Only a relay; the server marks only a relay, and
  the planner leaves a draining session out.
- Reason not recorded.
- Code and tests:
  `packages/shared-server/rallar-system/group-state/mutation/presence/compute-drain-group-presence.ts`,
  `packages/shared-test/black-box-runner/tests/api-v1/api-v1-group-presence-relay-drain.json`
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 7, queue item 22 (a relay that leaves, P1), "Rulings", lines 3482 to 3490; #1011.

Record, verbatim from the source:

> - **Rulings.** Eight, asked one at a time in #1011, recommended option first. The answers, word
>   for word: 1, "O1 drain, then leave (Recommended)"; 2, "At the drain's end (Recommended)"; 3,
>   "Half the overlap (Recommended)"; 4, "Presence session state (Recommended)"; 5, "State it as a
>   1.0 limit (Recommended)"; 6, "Drain passes the hold (Recommended)"; 7, "Switch waits for the
>   drain (Recommended)"; 8, "Only a relay may drain (Recommended)". On 2026-11-30: 1, O1, drain then leave; 2, `rooms.leave` resolves at the drain's
>   end; 3, the relay keeps relaying for half the overlap; 4, the mark is a presence session
>   state; 5, a relay that unloads or crashes is a stated 1.0 limit; 6, a drain passes a
>   commanded room's hold. On 2026-12-02: 7, a room switch waits for the drain; 8, only a relay
>   may drain.

### D1048

- Date: 2026-12-02
- Status: In force
- Question: Fallback continuity slice 1 (#1006): an earlier WS send that arrives after D713's bounded
  hold is dropped as `stale` without an answer, so the sender's handle retries until
  `receipt-exhausted`; over RTC the same case gets a `before-entry` NACK. How should slice 1 treat it?
- Options: in the record below, where the source lists them.
- Decision: "Fold into slice 2 (Recommended)". Folded into slice 2: the server answers a WS-leg copy
  below its position by naming its recipients outside the audience, so the handle completes as it does
  over RTC.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-fallback-continuity.md`](../../../plans/active/alm-fallback-continuity.md) at
  `2bce325bb6`, section 7, "Rulings", 8, lines 479 to 490; #1006.

Record, verbatim from the source:

> 8. 2026-12-02, a question from slice 1. Asked: "Fallback continuity slice 1 (#1006). The WS server now holds a first
>    WS-leg copy behind the WS send it names (`carrierPriorSeq`), and ends in D713's bounded hold (7 s) when that send never
>    comes. If the earlier send arrives after the hold has ended, the server drops it as `stale` without answering. The
>    sender's handle then retries until `receipt-exhausted`. Over RTC the same case gets a `before-entry` NACK, and the
>    origin records the recipient outside the audience. How should slice 1 treat it?"
>    - Options:
>      - "Fold into slice 2 (Recommended)"
>      - "Stale NACK in slice 1"
>      - "Stated limit"
>    - Answer: "Fold into slice 2 (Recommended)".
>    - Slice 2 makes the server answer a WS-leg copy below its position by naming its recipients outside the audience, so
>      the handle completes as it does over RTC. Slice 1 leaves it as an open item.

### D1049

- Date: 2026-12-04
- Status: In force
- Question: Item 26 (c): a send with no receipt row can be re-claimed after a reload that lands
  between its dispatch commit and its queue row's completion; if that re-plan is refused
  `unsupported`, its handle settles `rejected` although recipients hold the copy. How is it closed?
- Options: in the record below, where the source lists them.
- Decision: "Keep as a stated limit (Recommended)". A stated limit; the limits page states it under
  "Delivery and repeats".
- Reason not recorded.
- Code and tests: `docs/rallar-alm-limits.md`
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 7, queue item 26 (c), lines 3582 to 3588.

Record, verbatim from the source:

> refused path, which closes only a send with an open first-hop wait; none is built. Closed by
> ruling as a limit on 2026-12-04: the question put was "Item 26 (c), the part still open: a
> send with no receipt row can be re-claimed after a reload that lands between its dispatch
> commit and its queue row's completion; if that re-plan is refused `unsupported`, the sender's
> handle settles `rejected` although recipients hold the copy. No concrete trigger for that
> refusal has been found. How should it be closed?", and the maintainer's words were "Keep as a
> stated limit (Recommended)". The limits page states it under "Delivery and repeats".

### D1050

- Date: 2026-12-04
- Status: In force
- Question: How does a lane state the deadline of a send it released held?
- Options: in the record below, where the source lists them.
- Decision: "Build it with no new stored row (Recommended)". A browser lane states `expired` to the
  handle and the `held-send-expired` outbound diagnostic at the deadline, from memory; no row, column
  or write is added.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 7, queue item 28, lines 3662 to 3668; #1057.

Record, verbatim from the source:

> Built in #1057 by the ruling of 2026-12-04, "Build it with no new stored row (Recommended)": a
> browser lane states `expired` to the handle and the `held-send-expired` outbound diagnostic at
> the deadline of a send it released held, from memory; no row, column or write is added. Two more
> rulings of 2026-12-04 shape it: "Should the WS server's lane also state a held send's
> deadline?", answered "Browser lanes only (Recommended)"; and "should the ALM smoke cell
> `deadline-expiry` wait for the new `held-send-expired` diagnostic over `rtc`?", answered "Add
> the wait (Recommended)". Built in #1116, as built: a business message's

### D1051

- Date: 2026-12-04
- Status: In force
- Question: Should the WS server's lane also state a held send's deadline?
- Options: in the record below, where the source lists them.
- Decision: "Browser lanes only (Recommended)". No; only the browser lanes state it.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 7, queue item 28, lines 3662 to 3668; #1057.

Record, verbatim from the source:

> Built in #1057 by the ruling of 2026-12-04, "Build it with no new stored row (Recommended)": a
> browser lane states `expired` to the handle and the `held-send-expired` outbound diagnostic at
> the deadline of a send it released held, from memory; no row, column or write is added. Two more
> rulings of 2026-12-04 shape it: "Should the WS server's lane also state a held send's
> deadline?", answered "Browser lanes only (Recommended)"; and "should the ALM smoke cell
> `deadline-expiry` wait for the new `held-send-expired` diagnostic over `rtc`?", answered "Add
> the wait (Recommended)". Built in #1116, as built: a business message's

### D1052

- Date: 2026-12-05
- Status: In force
- Question: Item 39, ruling 12: what happens to the API reference's promise that a tab with no socket
  still sends durable messages through the owner?
- Options: in the record below, where the source lists them.
- Decision: "Reword the reference with the build (Recommended)". The reference is reworded with the
  build: a replaced tab is disconnected, and what it had admitted is sent by the tab that replaced it.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 7, queue item 39 (two tabs of one session), "Ruling as shown", "12", lines
  3901 to 3906; #1070.

Record, verbatim from the source:

> - **Ruling as shown, "12. The API reference's promise (design question 2)".**
>   - Question: "The API reference says a tab with no socket still sends durable messages through the owner (docs/rallar-api-reference.md:1646-1653). Ending the replaced tab's connect removes that for a replaced tab. What happens to the promise?"
>   - "Reword the reference with the build (Recommended)": It says a replaced tab is disconnected and what it had admitted is sent by the tab that replaced it.
>   - "Reword, and state it on the limits page": The same, plus an entry that a replaced tab cannot send.
>   - "Reword now, waiting tab on the backlog": The same rewording, and the waiting-tab design is recorded in plans/backlog.md for after 1.0.
>   - Answer: "Reword the reference with the build (Recommended)"

### D1053

- Date: 2026-12-05
- Status: In force
- Question: Item 39, ruling 13: how does an application learn that its tab was replaced?
- Options: in the record below, where the source lists them.
- Decision: "The close event it already gets (Recommended)". `rallar.ws.onLifecycle` already delivers
  the close with code 1000 and reason `connection-replaced`; no public type changes.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 7, queue item 39 (two tabs of one session), "Ruling as shown", "13", lines
  3907 to 3911; #1070.

Record, verbatim from the source:

> - **Ruling as shown, "13. What the application is told (design question 3)".**
>   - Question: "With the replaced tab's connect ended, how does an application learn that its tab was replaced?"
>   - "The close event it already gets (Recommended)": rallar.ws.onLifecycle already delivers the close with code 1000 and reason connection-replaced. No public type changes.
>   - "A typed state": A named state on the public surface, so a game can show 'open in another tab' without matching a reason string. It changes the public API snapshots and the bundle measure.
>   - Answer: "The close event it already gets (Recommended)"

### D1054

- Date: 2026-12-05
- Status: In force
- Question: Item 39, ruling 15: what do the open handles on a replaced tab report?
- Options: in the record below, where the source lists them.
- Decision: "End them as unobservable at once (Recommended)". When a connect ends as replaced, every
  open handle on that tab ends at once as `unobservable`; a later connect on that tab does not follow
  those sends again.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 7, queue item 39 (two tabs of one session), "Ruling as shown", "15", lines
  3919 to 3924; #1070.

Record, verbatim from the source:

> - **Ruling as shown, "15. Open handles on the replaced tab".**
>   - Question: "The two-tab fix ends the replaced tab's connect. A send that tab had made and that was not settled yet keeps an open handle there, and that tab can no longer hear how it ends: today's code would let the handle read 'expired' at the message's deadline even when the newer tab delivered it, and leave a handle with no deadline open until sign-out. (This is what rallar.disconnect() does to open handles today; the fix makes a replaced tab meet it. Read from the code by the R10 session before any product change.) What should those handles report?"
>   - "End them as unobservable at once (Recommended)": When a connect ends as replaced, every open handle on that tab ends at once as the existing state 'unobservable' ("The observation was lost before a terminal settlement."). No false 'expired', no handle left open. One lifecycle participant and a unit test in shared-web; no public type, no row, no wire field. A later connect on that tab does not follow those sends again.
>   - "Leave them as a disconnect leaves them": No code. 'expired' at the deadline even when the message was delivered, and no end without a deadline; the API reference says so.
>   - "Leave them, and state it on the limits page": The same, plus a limits-page entry.
>   - Answer: "End them as unobservable at once (Recommended)"

### D1055

- Date: 2026-12-05
- Status: In force
- Question: Item 39, ruling 17: the build needed internal state (a `replaced` flag in internal WS
  health and a lifecycle flag that refuses an on-demand connect until the app calls
  `rallar.connect()`); is it accepted?
- Options: in the record below, where the source lists them.
- Decision: "Accept, state it on limits page". Both internal flags are kept, and the limits page
  states that a replaced tab stays disconnected until the application calls `rallar.connect()`. Chosen
  over the recommended option, which stated nothing.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 7, queue item 39 (two tabs of one session), "Ruling as shown", "17", lines
  3927 to 3932; #1070.

Record, verbatim from the source:

> - **Ruling as shown, "17. New state in the two-tab build".**
>   - Question: "#1070, two tabs: to make a replaced tab's sends "refused at the call", the build needed internal state, though the option you ruled said "no new state". Without it, the replaced page reconnected itself on its next send, took the socket back, and the room presence was lost (the spec showed this). The state is a `replaced` flag in internal WS health, plus a lifecycle flag that refuses an operation's on-demand connect until the app calls rallar.connect() itself. There is no public type, row, wire or server change. Do you accept this?"
>   - "Accept as built (Recommended)": Keep both internal flags. The spec is green and the PR text discloses them. Nothing else changes.
>   - "Accept, state it on limits page": Same code, plus a limits-page entry: a replaced tab stays disconnected until the application calls rallar.connect().
>   - "Refuse; rethink first": Hold #1070. A session puts a different way to keep the replaced tab from reconnecting to you before any more code.
>   - Answer: "Accept, state it on limits page"

### D1056

- Date: 2026-12-05
- Status: In force
- Question: Item 39, ruling 18: an application that calls `rallar.disconnect()` inside its listener
  for the replaced tab's `close` hears `disconnected` twice, as a disconnect racing a lost server
  clock already can. What should happen?
- Options: in the record below, where the source lists them.
- Decision: "Fix both now, in #1070 (Recommended)". A connect ends once: whichever end comes second is
  dropped, for both the replaced and the server-clock case.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 7, queue item 39 (two tabs of one session), "Ruling as shown", "18", lines
  3933 to 3938; #1070.

Record, verbatim from the source:

> - **Ruling as shown, "18. Double end".**
>   - Question: "#1070: if an application calls rallar.disconnect() synchronously inside its listener for the replaced tab's `close`, it hears `disconnected` twice: first `connection-replaced`, then `rallar-disconnect`. A disconnect that races a lost server clock can already do the same today. No test covers either case. What should happen?"
>   - "Fix both now, in #1070 (Recommended)": A connect ends once: whichever end comes second is dropped, for both the replaced and the server-clock case. Test first, one shared-web file, no public type change; the bundle grows a few bytes.
>   - "Fix only the replaced case": Only the race this PR adds is closed; the older server-clock race stays as it is.
>   - "Leave it, state it": No code. The PR and the API reference say an app can hear disconnected twice if it disconnects inside the close listener.
>   - Answer: "Fix both now, in #1070 (Recommended)"

### D1057

- Date: 2026-12-05
- Status: In force
- Question: Item 39, ruling 19: the limits page's receipt-row entry under "Upgrade skew" was changed
  beyond the point ruled on, read from the code and never run on two builds. Is the new wording
  accepted?
- Options: in the record below, where the source lists them.
- Decision: "Accept as written (Recommended)". Accepted as written; the pull request says it was read
  from the code, not run on two builds.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 7, queue item 39 (two tabs of one session), "Ruling as shown", "19", lines
  3939 to 3943; #1070.

Record, verbatim from the source:

> - **Ruling as shown, "19. Limits text".**
>   - Question: "#1070: the limits page's receipt-row entry under "Upgrade skew" was changed beyond the point you ruled on. It used to say that row corruption holds "for two tabs of one session on two builds for as long as both stay open". It now says it holds "for a tab of one build that takes over the session's durable work from a tab of the other build", and it adds a sentence that starts "Two tabs of one session are not connected side by side since #1070". This was read from the code and never run on two builds. Do you accept the new wording?"
>   - "Accept as written (Recommended)": The entry stays as it now reads, and the PR says it was read from the code, not run on two builds.
>   - "Revert to point 1 only": The entry goes back to main's wording, except for moving point 1 to Closed, so it overstates the two-tab case until someone runs it on two builds.
>   - Answer: "Accept as written (Recommended)"

### D1058

- Date: 2026-12-08
- Status: In force
- Question: May B6 receipts end on the ACK path, writing the ended head and its `AL_RECEIPT_ENDED`
  row, which the confirmation-row exception does not cover?
- Options: as asked, in [the AppInbox direct-write registry](../../app-inbox-direct-write-registry.md), entry `alm-receipt-record`.
- Decision: "Approve, R2/R3 still govern (Recommended)". Approved; the end stays under R2 and R3.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-fallback-continuity.md`](../../../plans/active/alm-fallback-continuity.md) at
  `2bce325bb6`, the B6 slice, "The receipt end (review I2)", lines 1146 to 1150.

### D1059

- Date: 2026-12-09
- Status: In force
- Question: Item 26 (j), R12: a send with `qos.expiry` `ttlHops: 0` has expired before it starts; its
  handle now reads `expired` from the first read. What should a `ttlHops: 0` send do?
- Options: in the record below, where the source lists them.
- Decision: "Keep the early expired (Recommended)". No further change: the handle states the store's
  own verdict at once, with `expiresAtMs` 0, and a test pins it.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 7, queue item 26 (j), lines 3619 to 3633.

Record, verbatim from the source:

> merged with `main` at #1102); the facade stays inside 354.2 (353.896). A send with
> `ttlHops: 0` now reads `expired` from its first read. Asked on 2026-12-09, header "26j
> ttlHops 0": "Item 26 (j), R12: the delivery handle now takes its deadline from the message's
> resolved expiry, the same rule the stores use. That changes one edge case. A send with
> `qos.expiry` `ttlHops: 0` has expired before it starts, so it is never sent, on main or on
> this branch. On main, its handle first read `submitted`, then turned `expired` within the
> same send when the carrier refused it. Now it reads `expired` from the first read, with
> `expiresAtMs` 0. What should a `ttlHops: 0` send do?" Options: "Keep the early expired
> (Recommended)" — No further change. The handle states the store's own verdict at once, and
> a test pins it. "Also refuse it at the call" — browser-message-input-validator.ts:266 also
> refuses ttlHops: 0, so the send throws a validation issue instead of returning an expired
> handle. Cost: the public input contract changes; callers and the reference follow. "Carve
> it out in the registry" — The registry keeps reading submitted for this case. Cost:
> duplicates the resolver's rule, and the handle disagrees with the store again (the defect
> R12 fixes). The maintainer answered "Keep the early expired (Recommended)".

### D1060

- Date: 2026-12-09
- Status: In force
- Question: Item 35, question 1: are the publication-QoS addendum's contracts adopted, and on what
  scope, default and cutover (A1)?
- Options: as put to the maintainer on 2026-12-09; not recorded in the repository.
- Decision: "Adopt as shipped (Recommended)". The contracts on `main` are adopted at D797's scope
  (decision 4), with `members` the default and no default grants, and the upgrade rule (D798, decision 5)
  as the cutover; preview promises only what the limits page prints.
- Reason not recorded.
- Code and tests: `playground/alm/alm-publication-qos-addendum.md`, `docs/rallar-alm-guide.md`,
  `docs/rallar-alm-upgrade-rule.md`
- Source: the maintainer's answer of 2026-12-09 to question 1 of queue item 35 in
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md),
  put one question at a time and relayed by the controller session; the answer is quoted as given. The
  question's text and options are not in the repository.

### D1061

- Date: 2026-12-09
- Status: In force
- Question: Item 35, question 2: the addendum asks for a truthful security and revocation contract
  before adoption; where is it stated (A1)?
- Options: as put to the maintainer on 2026-12-09; not recorded in the repository.
- Decision: "One guide section (Recommended)". A "Trust and revocation" section in the developer guide
  collects the stated facts, each sentence linked to its source; no behaviour change.
- Reason not recorded.
- Code and tests: `docs/rallar-alm-guide.md`, `docs/rallar-alm-limits.md`
- Source: the maintainer's answer of 2026-12-09 to question 2 of queue item 35 in
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md),
  put one question at a time and relayed by the controller session; the answer is quoted as given. The
  question's text and options are not in the repository.

### D1062

- Date: 2026-12-09
- Status: In force
- Question: Item 35, question 3: what of a page that cannot use the session's key store (PL27)?
- Options: as put to the maintainer on 2026-12-09; not recorded in the repository.
- Decision: "Reproduce first (Recommended)". A red test with two pages of one session over a failing
  store decides whether a fix slice follows.
- Reason not recorded.
- Code and tests: `packages/shared/signature/read-or-create-publication-crypto.ts`,
  `packages/shared-web/browser/composition/create-default-publication-key-store.ts`
- Source: the maintainer's answer of 2026-12-09 to question 3 of queue item 35 in
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md),
  put one question at a time and relayed by the controller session; the answer is quoted as given. The
  question's text and options are not in the repository.

### D1063

- Date: 2026-12-09
- Status: In force
- Question: Item 35, question 4: how many ordered tracks may one browser session open (D632, with
  D641)?
- Options: as put to the maintainer on 2026-12-09; not recorded in the repository.
- Decision: "Fold into item 38 design (Recommended)". Item 38's follow-up design proposes whether
  ordered room sends count against a cap; until then the limits page states today's gap in one line.
- Reason not recorded.
- Code and tests:
  `packages/shared-test/rallar-bb-test/conformance/alm/scenarios/volatile-bound/capacity-tracks.ts`
- Source: the maintainer's answer of 2026-12-09 to question 4 of queue item 35 in
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md),
  put one question at a time and relayed by the controller session; the answer is quoted as given. The
  question's text and options are not in the repository.

### D1064

- Date: 2026-12-09
- Status: In force
- Question: Item 35, question 5: how is the addendum's requirement-to-evidence matrix (its section 8,
  17 rows) marked (A1)?
- Options: as put to the maintainer on 2026-12-09; not recorded in the repository.
- Decision: "Mark the 17 rows once (Recommended)". Each row is marked met (with its test or cell),
  preview (with its limits entry) or not offered in 1.0, in the carrier matrix document.
- Reason not recorded.
- Code and tests: `packages/shared-test/rallar-bb-test/docs/alm-carrier-matrix.md`
- Source: the maintainer's answer of 2026-12-09 to question 5 of queue item 35 in
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md),
  put one question at a time and relayed by the controller session; the answer is quoted as given. The
  question's text and options are not in the repository.

### D1065

- Date: 2026-12-09
- Status: In force
- Question: Item 35, question 6: what of the four leftovers Slice 9 parked (D612, D613, D622, D624)?
- Options: as put to the maintainer on 2026-12-09; not recorded in the repository.
- Decision: "Do all four now (Recommended)". One cleanup slice under item 26 takes all four; D622's
  builders fold into `toApiWsUrl` unless their stated reason holds in the code.
- Reason not recorded.
- Code and tests: `packages/shared/alm/al-runtime-state-stores.ts`
- Source: the maintainer's answer of 2026-12-09 to question 6 of queue item 35 in
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md),
  put one question at a time and relayed by the controller session; the answer is quoted as given. The
  question's text and options are not in the repository.

### D1066

- Date: 2026-12-09
- Status: In force
- Question: Item 35, question 7: are the 76 rows built on `main` as they read, or as later rulings
  amended them, confirmed as rulings?
- Options: as put to the maintainer on 2026-12-09; not recorded in the repository.
- Decision: "Confirm all (Recommended)". All 76 are confirmed as built or as amended. 52 are record
  entries, each marked "confirmed by" this entry. The other 24 have no record id; they are listed only
  in the bodies of #777, #787 and #789: PL9 to PL16, PL18 to PL25 and PL28 (Slice 3), and S4ii-R1,
  S4ii-R2, S4ii-R3, S4ii-R4, S4ii-R6, S4ii-R9 and S4ii-R10 (Slice 4).
- Reason not recorded.
- Code and tests: none recorded
- Source: the maintainer's answer of 2026-12-09 to question 7 of queue item 35 in
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md),
  put one question at a time and relayed by the controller session; the answer is quoted as given. The
  question's text and options are not in the repository.

### D1067

- Date: 2026-12-09
- Status: In force
- Question: Item 35, question 8: do the 14 rows replaced by a later ruling or by `main` leave A3's
  list with no question?
- Options: as put to the maintainer on 2026-12-09; not recorded in the repository.
- Decision: "Retire all (Recommended)". All 14 are superseded, each by what the question named: D608
  by the readiness plan's queue; D609 by #841, which deleted the schema-reset vocabulary; D610 and
  D611 by D910; D621 by #812's participant-core composition; D630 by the carrier matrix, which runs
  `repair-exhausted` over `ws` and `rtc`; D634 and D638 by D647; D639 by D702; D757 by D796 and #1005,
  which deleted its readmission rule. Four have no record id (the bodies of #777 and #789): PL17,
  replaced by T1; S4ii-R5, by item 1's full-scope reload cell; S4ii-R7, now owned by T1; and S4ii-R8,
  built in Slices 5 and 7 and, for the server's record under fallback, owned by T1.
- Reason not recorded.
- Code and tests: none recorded
- Source: the maintainer's answer of 2026-12-09 to question 8 of queue item 35 in
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md),
  put one question at a time and relayed by the controller session; the answer is quoted as given. The
  question's text and options are not in the repository.
