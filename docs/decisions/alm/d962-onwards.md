# ALM decisions, D962 to later

Part of the ALM decision record. The index, with every id's title and status, is [`docs/decisions/alm.md`](../alm.md); the format and the rule are in [the README](../README.md).

### D962

- Date: 2026-12-03
- Status: In force
- Question: R10 decision 4: what does a receipt end as when one recipient refuses and the others
  confirm?
- Options: in the record below.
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
- Options: in the record below.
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
- Options: in the record below.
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
- Options: in the record below.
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
- Options: in the record below.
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
- Options: in the record below.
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
- Options: in the record below.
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
- Options: in the record below.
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
- Other entries: supersedes D963, D964, D967.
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
- Options: in the record below.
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
- Options: in the record below.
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
- Other entries: amends D798.
- Question: Is the browser store's schema id bumped when a stored row's shape changes?
- Options: in the record below.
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
- Options: in the record below.
- Decision: "Skipping send: no word (Recommended)". A fresh WS-leg send more than one above the shared
  head states neither record nor carrier prior, so the server keeps its own gap rule there; a
  hand-over mints nothing.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-fallback-continuity.md`](https://github.com/intact-software-systems/ar-eye-hunter/blob/2bce325bb635b3eba8a1e353853b2344b4d21172/plans/active/alm-fallback-continuity.md#L516-L539) at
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
- Options: in the record below.
- Decision: "Every instance (Recommended)". Every instance, from the row's cluster notice: whichever
  instance holds the origin's socket delivers it; one control id per row.
- Reason, as the question or the chosen option gives it: The report is live only, so it cannot go
  through the control outbox; the dequeuing instance rarely holds the origin's socket.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-fallback-continuity.md`](https://github.com/intact-software-systems/ar-eye-hunter/blob/2bce325bb635b3eba8a1e353853b2344b4d21172/plans/active/alm-fallback-continuity.md#L540-L558) at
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
- Other entries: amends D876.
- Question: T1 ruling 13: which sends ask for the ordering report?
- Options: in the record below.
- Decision: "Every WS-leg copy (Recommended)". Every WS-leg copy that states the origin's word, wider
  than ruling 1's wording; one live control per such row.
- Reason, as the question or the chosen option gives it: Every send that adds itself to the floor must
  be taken off it, or each RTC send on its track waits the full 1 s.
- Code and tests: `packages/tests/shared/alm/outbound/al-outbound-ordering-report-cost.test.ts`
- Source:
  [`plans/active/alm-fallback-continuity.md`](https://github.com/intact-software-systems/ar-eye-hunter/blob/2bce325bb635b3eba8a1e353853b2344b4d21172/plans/active/alm-fallback-continuity.md#L559-L589) at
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
- Options: in the record below.
- Decision: "One builder (Recommended)". One builder, `newALServerControlMessage(id, control)`; both
  per-control builders leave `al-control.ts` and the `@shared/mod.ts` surface.
- Reason not recorded.
- Code and tests: `packages/shared/al-contracts/al-control.ts`
- Source:
  [`plans/active/alm-fallback-continuity.md`](https://github.com/intact-software-systems/ar-eye-hunter/blob/2bce325bb635b3eba8a1e353853b2344b4d21172/plans/active/alm-fallback-continuity.md#L590-L610) at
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
- Options: in the record below.
- Decision: "Fence only dropped ones (Recommended)". The sender fence is kept only for a report whose
  sequence the floor dropped; a report that changes the floor commits under the floor's guard without
  it.
- Reason, as the question or the chosen option gives it: The fence on every report conflicted with
  every concurrent admission of the sender; measured: 56 to 69 report conflicts per 100 sends with it,
  0 with the floor guard.
- Code and tests: `packages/tests/shared/alm/outbound/al-outbound-ordering-report-cost.test.ts`
- Source:
  [`plans/active/alm-fallback-continuity.md`](https://github.com/intact-software-systems/ar-eye-hunter/blob/2bce325bb635b3eba8a1e353853b2344b4d21172/plans/active/alm-fallback-continuity.md#L612-L656) at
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
- Options: in the record below.
- Decision: "Accept the entry (Recommended)". Accepted. The function is a key prefix used in reads and
  a key decoder, never in a write; by the asker's reading it adds no new, moved or widened write
  outside AppInbox.
- Reason not recorded.
- Code and tests: `docs/app-inbox-direct-write-registry.md`
- Source:
  [`plans/active/alm-fallback-continuity.md`](https://github.com/intact-software-systems/ar-eye-hunter/blob/2bce325bb635b3eba8a1e353853b2344b4d21172/plans/active/alm-fallback-continuity.md#L657-L670) at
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
- Options: in the record below.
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
- Options: in the record below.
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
- Other entries: amends D1023.
- Question: Should the heartbeat get a bucket of its own (limits scoped by stream)?
- Options: in the record below.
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
- Options: not recorded.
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
- Options: in the record below.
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
- Options: in the record below.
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
- Options: in the record below.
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
- Options: in the record below.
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
- Options: in the record below.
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
- Options: in the record below.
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
- Options: in the record below.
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
- Options: in the record below.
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
- Options: in the record below.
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
- Options: in the record below.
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
- Options: in the record below.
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
- Options: in the record below.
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
- Options: in the record below.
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
- Options: in the record below.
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
- Options: in the record below.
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
- Options: in the record below.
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
- Options: in the record below.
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
- Other entries: amends D1023.
- Question: Item 38, question 2: how does a session's total stay bounded?
- Options: in the record below.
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
- Options: in the record below.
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
- Options: in the record below.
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
- Options: in the record below.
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
- Options: in the record below.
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
- Options: in the record below.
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
- Options: in the record below.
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
- Options: in the record below.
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
- Options: in the record below.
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
- Options: in the record below.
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
- Options: in the record below.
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
- Options: in the record below.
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
- Options: in the record below.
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
- Options: not recorded.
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
- Options: not recorded.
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
- Options: not recorded.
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
- Options: not recorded.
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
- Options: not recorded.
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
- Options: not recorded.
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
- Options: not recorded.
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
- Options: not recorded.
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
- Options: not recorded.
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
- Options: not recorded.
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
- Options: not recorded.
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
- Options: not recorded.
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
- Options: not recorded.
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
- Options: not recorded.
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
- Options: not recorded.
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
- Other entries: amends D87.
- Question: The durable send's `al-admission` pin rose from 10 to 11 in #869, against D87's rule that
  the figure may only fall: fold the read, accept 11 with a decision row, or leave criterion 5
  partial?
- Options: in the record below.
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
- Status: In force; amended by D1214, D1232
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
- Options: in the record below.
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
- Status: In force; amended by D1214, D1232
- Question: The two confirmation writes entered by a notice from another instance or by a socket
  opening are incoming: are they covered by the confirmation-row exception?
- Options: as asked, in [the AppInbox direct-write registry](../../app-inbox-direct-write-registry.md), entry `alm-receipt-record/confirmation-row`.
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
- Options: in the record below.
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
- Options: in the record below.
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
- Options: in the record below.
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
- Options: in the record below.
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
- Options: in the record below.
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
- Options: in the record below.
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
- Options: in the record below.
- Decision: "Refusal plus ceiling (Recommended)". The criterion's last sentence now reads that R1 is
  closed by its typed refusal on `main` and its ceiling in the limits page, the ceiling measured on
  `main` in the cell of #927 (#1002). The cell still measures the figure; it no longer has to keep up.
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
- Options: not recorded.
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
- Options: in the record below.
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
- Options: in the record below.
- Decision: "Only a relay may drain (Recommended)". Only a relay may drain.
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
- Options: in the record below.
- Decision: "Fold into slice 2 (Recommended)". Folded into slice 2: the server answers a WS-leg copy
  below its position by naming its recipients outside the audience, so the handle completes as it does
  over RTC.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-fallback-continuity.md`](https://github.com/intact-software-systems/ar-eye-hunter/blob/2bce325bb635b3eba8a1e353853b2344b4d21172/plans/active/alm-fallback-continuity.md#L479-L490) at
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
- Options: not recorded.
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
- Options: not recorded.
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
- Options: not recorded.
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
- Options: in the record below.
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
- Options: in the record below.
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
- Options: in the record below.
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
- Options: in the record below.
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
- Options: in the record below.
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
- Options: in the record below.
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
- Options: as asked, in [the AppInbox direct-write registry](../../app-inbox-direct-write-registry.md), entry `alm-receipt-record/confirmation-row`.
- Decision: "Approve, R2/R3 still govern (Recommended)". Approved; the end stays under R2 and R3.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-fallback-continuity.md`](https://github.com/intact-software-systems/ar-eye-hunter/blob/2bce325bb635b3eba8a1e353853b2344b4d21172/plans/active/alm-fallback-continuity.md#L1146-L1150) at
  `2bce325bb6`, the B6 slice, "The receipt end (review I2)", lines 1146 to 1150.

### D1059

- Date: 2026-12-09
- Status: In force
- Question: Item 26 (j), R12: a send with `qos.expiry` `ttlHops: 0` has expired before it starts; its
  handle now reads `expired` from the first read. What should a `ttlHops: 0` send do?
- Options: in the record below.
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
- Other entries: confirms D797, D798.
- Question: Item 35, question 1: are the publication-QoS addendum's contracts adopted, and on what
  scope, default and cutover (A1)? Asked as question 1 of 8; the question and every option, word for
  word, are below.
- Options: as asked, below.
- Decision: "Adopt as shipped (Recommended)". The contracts on `main` are adopted at D797's scope
  (decision 4), with `members` the default and no default grants, and the upgrade rule (D798, decision 5)
  as the cutover; preview promises only what the limits page prints.
- Reason not recorded.
- Code and tests: `playground/alm/alm-publication-qos-addendum.md`, `docs/rallar-alm-guide.md`,
  `docs/rallar-alm-upgrade-rule.md`
- Source: Maintainer answer in the session of 2026-12-09, question 1 of 8.

Question 1 of 8 and its options, word for word as put to the maintainer on 2026-12-09:

> Adoption question 1 of 8 (A1, a 1.0 blocker). Over nine slices, the publication addendum added public and stored contracts: paced `live` publications, topic grants and subscriptions, signed publishers, ordered entry, and signed receipts. Its header still says "Adoption is not decided". Most of it is already ruled in pieces:
>
> - Scope is decision 4: 1.0 covers the modes with consumers and evidence; granted topics, subscriptions, signed relay receipts, ordered subscription entry and hop/subtree receipts ship as preview. Paced `live` is in 1.0, and AR Eye uses it.
> - Default: a channel is `members` unless it declares `access: 'granted'`. No app declares one, and there's no default grant.
> - Cutover is decision 5: no wire freeze, the written upgrade rule, no migration.
>
> One thing is unsaid: what "preview" promises. Nothing in the code marks a capability as preview.
>
> Options:
>
> - **Adopt as shipped (Recommended)**: The contracts on main are adopted at decision 4's scope, with `members` as the default and the upgrade rule as cutover. Preview promises only what the limits page prints. No code; one sentence each in the addendum header and the guide.
> - **Adopt + mark preview in code**: As above, plus a doc comment or type marker on the preview options, so a caller sees "preview" at the call. One small PR across the public contracts, the API snapshot and the bundles.
> - **Adopt + promote one now**: Also bring one preview capability, for example granted topics, into 1.0. That needs a game consumer, hosted evidence and its open limits closed: several slices.

### D1061

- Date: 2026-12-09
- Status: In force
- Question: Item 35, question 2: the addendum asks for a truthful security and revocation contract
  before adoption; where is it stated (A1)? Asked as question 2 of 8; the question and every option,
  word for word, are below.
- Options: as asked, below.
- Decision: "One guide section (Recommended)". A "Trust and revocation" section in the developer guide
  collects the stated facts, each sentence linked to its source; no behaviour change.
- Reason not recorded.
- Code and tests: `docs/rallar-alm-guide.md`, `docs/rallar-alm-limits.md`
- Source: Maintainer answer in the session of 2026-12-09, question 2 of 8.

Question 2 of 8 and its options, word for word as put to the maintainer on 2026-12-09:

> Adoption question 2 of 8 (A1's second clause). The addendum asks for "a truthful security and revocation contract" before adoption. The facts are already ruled, but spread over four documents, and neither the guide nor the limits page has a trust or security heading:
>
> - A relay can read payload bytes. The signature proves who published, not secrecy.
> - A page learns its grant was revoked only at its next subscription renewal, up to 20 s later (your 2026-12-02 ruling, "Harden now, state two").
> - An unsubscribe followed by a subscribe on one connection counts as one subscription, so repair can send a message published in between.
> - A stored granted publication is re-sent only while its origin holds `publish`. After a revoke, it settles as rejected.
> - A copy a relay handed over while it was authorized is still delivered after that relay leaves.
>
> Options:
>
> - **One guide section (Recommended)**: Add "Trust and revocation" to the developer guide, collecting all of the above. Every sentence links to its source, and no behaviour changes. One documentation PR.
> - **Accept the scattered docs**: The limits page and the API reference are the contract as they stand. Nothing gets built, and the contract stays spread over four places.
> - **Push revokes to the page**: The server tells a subscriber about a revoke at once, which closes the 20 s window. A server and browser slice. This reverses the 2026-12-02 ruling that keeps the window as a stated limit.

### D1062

- Date: 2026-12-09
- Status: In force
- Question: Item 35, question 3: what of a page that cannot use the session's key store (PL27)? Asked
  as question 3 of 8; the question and every option, word for word, are below.
- Options: as asked, below.
- Decision: "Reproduce first (Recommended)". A red test with two pages of one session over a failing
  store decides whether a fix slice follows.
- Reason, as the question or the chosen option gives it: It follows the standing rule of no platform
  change on a theory read from code.
- Code and tests: `packages/shared/signature/read-or-create-publication-crypto.ts`,
  `packages/shared-web/browser/composition/create-default-publication-key-store.ts`
- Source: Maintainer answer in the session of 2026-12-09, question 3 of 8.

Question 3 of 8 and its options, word for word as put to the maintainer on 2026-12-09:

> Adoption question 3 of 8 (PL27). A session's tabs share one signing key pair through IndexedDB. If that store fails, each tab signs with a key of its own. Since #1005 every RTC room send is signed, so this is a 1.0 path. The suspected defect: two tabs of one session share one presence row, and each heartbeat writes its own key there. So the row would hold one tab's key at a time, and receivers would refuse the other tab's frames as `unknown-key`. That is the bug PL27 fixed, coming back when the store fails. This comes from reading the code and has not been run; the limits page doesn't mention it.
>
> Options:
>
> - **Reproduce first (Recommended)**: Write a red test: two pages of one session over a failing store. If it fails, a small slice decides the behaviour; if it passes, PL27 is confirmed and one limits line says why. This follows your rule: no platform change on a theory read from code.
> - **State as a limit now**: One line on the limits page. The behaviour stays unproven.
> - **Confirm PL27, state nothing**: No cost, but a behaviour on a 1.0 path stays unprinted.

### D1063

- Date: 2026-12-09
- Status: In force
- Other entries: amends D632, D641.
- Question: Item 35, question 4: how many ordered tracks may one browser session open (D632, with
  D641)? Asked as question 4 of 8; the question and every option, word for word, are below.
- Options: as asked, below.
- Decision: "Fold into item 38 design (Recommended)". Item 38's follow-up design proposes whether
  ordered room sends count against a cap; until then the limits page states today's gap in one line.
- Reason not recorded.
- Code and tests:
  `packages/shared-test/rallar-bb-test/conformance/alm/scenarios/volatile-bound/capacity-tracks.ts`
- Source: Maintainer answer in the session of 2026-12-09, question 4 of 8.

Question 4 of 8 and its options, word for word as put to the maintainer on 2026-12-09:

> Adoption question 4 of 8 (D632). A browser session's bound on open ordered tracks (`maxTracks`, default 64) counts only ordered `world` broadcasts, a preview capability. It does not count ordered room sends, which ride the durable lane. So the number of ordered room tracks one session can open has no bound, and the limits page doesn't say so. Each track is rate-limited to 2 sends/s and holds a head row plus up to 256 position rows until its TTL ends. Earlier today you ruled on the item 38 follow-up: "design measures tracks per sender and proposes a cap, asks before code". That overlaps this question.
>
> Options:
>
> - **Fold into item 38 design (Recommended)**: Item 38's design measures tracks per sender and proposes whether ordered room sends count against a cap, and which cap; you rule then. Until it does, the limits page says today's gap in one line.
> - **Confirm as built, print it**: The bound stays world-only, with one limits line. Item 38's design then proposes a cap only for what it already covers.
> - **Count room tracks now**: The 65th ordering key of a session is refused `capacity`/`tracks`. A product change; a game using many keys gets refused where it works today.

### D1064

- Date: 2026-12-09
- Status: In force
- Question: Item 35, question 5: how is the addendum's requirement-to-evidence matrix (its section 8,
  17 rows) marked (A1)? Asked as question 5 of 8; the question and every option, word for word, are
  below.
- Options: as asked, below.
- Decision: "Mark the 17 rows once (Recommended)". Each row is marked met (with its test or cell),
  preview (with its limits entry) or not offered in 1.0, in the carrier matrix document.
- Reason, as the question or the chosen option gives it: It reuses the matrix that tests already
  check, and the addendum is deleted in the documents' cleanup.
- Code and tests: `packages/shared-test/rallar-bb-test/docs/alm-carrier-matrix.md`
- Source: Maintainer answer in the session of 2026-12-09, question 5 of 8.

Question 5 of 8 and its options, word for word as put to the maintainer on 2026-12-09:

> Adoption question 5 of 8 (A1's third clause). Section 8 of the addendum lists 17 requirements and the evidence each needs. It says "future acceptance requirements, not results", and no row is marked met, partial or not offered. Some rows are for things 1.0 doesn't offer: a native attachment, receive-policy negotiation, a snapshot/live hand-off. Nothing says so. Separately, the carrier matrix, which tests check, lists 26 capabilities per carrier, each with a proof.
>
> Options:
>
> - **Mark the 17 rows once (Recommended)**: In the carrier matrix document, mark each of the 17 rows: met (with its test or cell), preview (with its limits entry), or not offered in 1.0. One documentation PR and no code. It reuses the matrix tests already check, and the addendum is deleted in the docs cleanup anyway.
> - **Carrier matrix is enough**: Nothing gets built. The rows on pacing, bounds and permission changes, which the carrier matrix doesn't hold, stay unmarked.
> - **Wait for the first rung**: Do it with the measured capacity (item 7). A1 stays open until then.

### D1065

- Date: 2026-12-09
- Status: In force
- Other entries: amends D612, D613, D622, D624.
- Question: Item 35, question 6: what of the four leftovers Slice 9 parked (D612, D613, D622, D624)?
  Asked as question 6 of 8; the question and every option, word for word, are below.
- Options: as asked, below.
- Decision: "Do all four now (Recommended)". One cleanup slice under item 26 takes all four; D622's
  builders fold into `toApiWsUrl` unless their stated reason holds in the code.
- Reason, as the question or the chosen option gives it: The standing rule is no duplicated code.
- Code and tests: `packages/shared/alm/al-runtime-state-snapshots.ts`
- Source: Maintainer answer in the session of 2026-12-09, question 6 of 8.

Question 6 of 8 and its options, word for word as put to the maintainer on 2026-12-09:

> Adoption question 6 of 8. When Slice 9 gave duplicated code one owner, it deliberately left four parts undone, and main still has them:
>
> - **D612:** about 21 places outside ALM and WS still count UTF-8 bytes inline instead of calling `computeUtf8ByteLength`.
> - **D613:** the black-box runner keeps three raw proof-socket classes.
> - **D622:** two WS URL builders exist beside `toApiWsUrl`: the live preflight's and the hosted smoke's. Each has a stated reason.
> - **D624:** `al-runtime-state-stores.ts` holds no store, only snapshot interfaces, yet keeps that name across 44 importers.
>
> None of these touches a 1.0 mode, but your standing rule is no duplicated code.
>
> Options:
>
> - **Do all four now (Recommended)**: One cleanup slice under item 26. It uses the shared byte counter everywhere, gives the runner one proof socket, and renames the file to what it holds. D622's two builders fold into `toApiWsUrl` unless the code shows their stated reason really holds; if it does, the slice says why. Names and harness code only.
> - **Only D612 and D613**: Fix the byte counting and the proof sockets. Keep D622's builders and D624's name as built.
> - **Leave all four out of 1.0**: As you ruled for `auth.ts` on 2026-12-02: the backlog lines leave ALM 1.0, and the duplication stays until someone takes them.

### D1066

- Date: 2026-12-09
- Status: In force
- Question: Item 35, question 7: are the 76 rows built on `main` as they read, or as later rulings
  amended them, confirmed as rulings? Asked as question 7 of 8; the question and every option, word
  for word, are below.
- Options: as asked, below.
- Decision: "Confirm all (Recommended)". All 76 are confirmed as built or as amended. 52 are record
  entries, each marked "confirmed by D1066". The other 24 have no id of their own: 17 of the Slice 3
  planning rulings that #777 lists (PL9 to PL28 less PL17, PL26 and PL27) and 7 of the Slice 4 rulings
  that #789 lists (S4ii-R1 to S4ii-R10 less S4ii-R5, S4ii-R7 and S4ii-R8). Each is listed below by
  name with the entry that carries it, and those entries are marked "confirmed by D1066" too.
- Reason not recorded.
- Code and tests: none recorded
- Source: Maintainer answer in the session of 2026-12-09, question 7 of 8.

The 24 rows with no id of their own, each with the entry that carries it and its text as its pull request lists it:

- PL9, carried by [D518](d477-d681.md#d518). #777 lists it as: "relays re-originate a `not-subscribed`
  NACK upward per logical recipient, as ACKs; the relay admits a NACK for a forwarded row when its
  logical recipient is in the frame's frozen audience."
- PL10, carried by [D518](d477-d681.md#d518). #777 lists it as: "at the origin the NACK is per
  recipient, never terminal for the row: the recipient is recorded outside, and the receipt converges
  on the rest."
- PL11, carried by [D518](d477-d681.md#d518). #777 lists it as: "a frozen recipient that may not
  deliver NACKs itself and sends no self ACK, and as a relay still relays its children's ACKs and
  NACKs (admission answer `forward-not-subscribed`)."
- PL12, carried by [D518](d477-d681.md#d518). #777 lists it as: "a `pending` token and a revoked
  `subscribe` both read `not-subscribed`."
- PL13, carried by [D518](d477-d681.md#d518). #777 lists it as: "a granted `group-leader` send is
  admitted on RTC only when the director holds `subscribe`; otherwise `unsupported` (no director keeps
  `no-leader`)."
- PL14, carried by [D518](d477-d681.md#d518). #777 lists it as: "the grant filter joins the freeze, so
  the signed `targets` carry the narrowed audience; the WS server's intersection stays the WS truth."
- PL15, carried by [D518](d477-d681.md#d518). #777 lists it as: "the interim's code, text and cell are
  deleted, replaced by two cells."
- PL16, carried by [D518](d477-d681.md#d518). #777 lists it as: "the receipt row keeps
  `expectedPeerIds` and gains `outsideAudiencePeerIds`; complete = every expected peer acked or
  outside, one acked; the harness identity is `expected = confirmed + unconfirmed + outsideAudience`."
- PL18, carried by [D518](d477-d681.md#d518). #777 lists it as: "`toNackReason` is exhaustive at build
  time."
- PL19, carried by [D521](d477-d681.md#d521). #777 lists it as: "the relay-only cell is role-agnostic
  — the receiver subscribes, recipient-b holds `publish` only, next hops recorded, not asserted, and
  the non-delivering member proven by its RTC admission plus an arrival absence."
- PL20, carried by [D521](d477-d681.md#d521). #777 lists it as: "optional `connect.minReadyPeers`,
  absent = `peers − 1`."
- PL21, carried by [D519](d477-d681.md#d519). #777 lists it as: "one `computeRtcRepairAuthorization`
  (now `computeRtcRepairRefusal`) covers repair, re-plan and dequeue; a revoke settles `rejected`
  `no-publish-grant` (Q1: only that reason is terminal)."
- PL22, carried by [D519](d477-d681.md#d519), amended by [D1118](#d1118): under `hop`/`subtree` a
  target outside the frozen audience is admitted only when its subtree holds a frozen recipient.
  #777 lists it as: "the responder re-checks a repair target's `subscribe` and frozen membership
  (skipped under `hop`/`subtree`); a repair control from a peer other than its channel is refused
  `unauthorized`."
- PL23, carried by [D519](d477-d681.md#d519). #777 lists it as: "`ws-then-rtc` stays WS-only; fallback
  parity under churn proven on `rtc-with-ws-fallback`."
- PL24, no entry states it (D521 describes the four-role family's cells, but not this row). #777 lists
  it as: "the four-role family over `rtc` and `rtc-with-ws-fallback` counts the outside audience; over
  `ws` the server's intersection keeps expected = confirmed."
- PL25, carried by [D517](d477-d681.md#d517). #777 lists it as: "`rtc.send observe: 'rejected'`; the
  publish-refused cell on the lane entry."
- PL28, carried by [D513](d477-d681.md#d513) and [D523](d477-d681.md#d523) (D523 names it, with PL27,
  as the session key #777 carries). #777 lists it as: "a key-only presence change bumps
  `presenceRevision` and fans out the delta but replans no topology."
- S4ii-R1, carried by [D531](d477-d681.md#d531). #789 lists it as: "As designed: a browser reopen
  participant with its own register of entered rooms re-asserts presence on every open after the
  first, and the server adds a `stale-generation` guard on `connectPresence`."
- S4ii-R2, carried by [D531](d477-d681.md#d531). #789 lists it as: "`subscription-ordered-reconnect`
  is built from the omission cell plus the socket drop. The lane's continuation names its role, and
  `subscription-reconnect` (which pinned the defect) is deleted."
- S4ii-R3, carried by [D534](d477-d681.md#d534). #789 lists it as: "The S3-ii outside-audience NACK
  path at the relay becomes the relayed-NACK path. `gap` writes no row. The origin admits a next hop's
  gap NACK for an owed recipient and checks the D530 floor on that recipient."
- S4ii-R4, no entry states it (D537 names the S4ii rulings only as a range, under which #789 landed). #789
  lists it as: "A new fixture suite is the blocking proof, and the duplicated chain helpers are
  extracted first. `granted-rtc-ordered-relay` records the drawn layout and does not depend on it."
- S4ii-R6, no entry states it (D537 names the S4ii rulings only as a range, under which #789 landed). #789
  lists it as: "`readUsage().ordering` is fed by a per-connect counting tee. The dimensions are stated
  in the inbound README and the diagnostic contract."
- S4ii-R9, no entry states it (a spent process row; D537 names the S4ii rulings only as a range, under
  which #789 landed). #789 lists it as: "The documents in the counters survey's §C are updated. §8 is
  not edited. The proposal is deleted. No Release 12."
- S4ii-R10, no entry states it (a spent process row; D537 names the S4ii rulings only as a range,
  under which #789 landed). #789 lists it as: "One draft pull request, never marked ready; the gates
  below, including `test:api-v1:black-box:postgres:medium-scale`. Hosted manifests are unchanged
  (D505)."

Question 7 of 8 and its options, word for word as put to the maintainer on 2026-12-09:

> Adoption question 7 of 8: confirm all. 76 earlier rulings are built on main as they read, or as your later rulings amended them:
>
> - Slice 3's PL9 to PL28 (17)
> - Slice 4's D524 to D537 and S4ii (21)
> - the builder calls of Slices 5 to 7 (15)
> - Slice 9's D607 to D641 (21)
> - #868's D717 and D719 (2)
>
> Each row is listed with its file:line in [a session file, not kept in the repository], under "Question 7". Confirming changes no code. It records them as your rulings in the decision record, which closes A3's list. Eleven are "spent" process rows (how merged work landed) and were not re-checked line by line.
>
> Options:
>
> - **Confirm all (Recommended)**: All 76 are recorded as confirmed rulings, as built or as amended.
> - **Confirm all but some**: Name the rows to hold back in the notes; I'll take each one separately.

The bracketed words "[a session file, not kept in the repository]" stand for the path of a file of the session that asked; the rows that file listed are the rows above.

### D1067

- Date: 2026-12-09
- Status: In force
- Question: Item 35, question 8: do the 14 rows replaced by a later ruling or by `main` leave A3's
  list with no question? Asked as question 8 of 8; the question and every option, word for word, are
  below.
- Options: as asked, below.
- Decision: "Retire all (Recommended)". All 14 are superseded, each by what the question named: D608
  by the readiness plan's queue; D609 by #841, which deleted the schema-reset vocabulary; D610 and
  D611 by D910; D621 by #812's participant-core composition; D630 by the carrier matrix, which runs
  `repair-exhausted` over `ws` and `rtc`; D634 and D638 by D647; D639 by D702; D757 by D796 and #1005,
  which deleted its readmission rule. D611 leaves the list because D910 closed `readLane` by keeping
  it, so `readLane` stays as D910 rules. Four rows have no id of their own; each is listed below with
  the entry that states it, and D518, D525, D533 and D537 read "amended by D1067" for the part that is
  retired.
- Reason not recorded.
- Code and tests: none recorded
- Source: Maintainer answer in the session of 2026-12-09, question 8 of 8.

The four rows with no id of their own, each with the entry that states it, what replaced it, and its text as its pull request lists it:

- PL17, carried by [D518](d477-d681.md#d518); replaced by T1: the WS dequeue now records a frozen
  session that never subscribes outside the receipt, by T1 question 5 (D880) and #1114. #777 lists it
  as: "after a hand-over the carriers may disagree; documented in the API reference in both cases, not
  reconciled."
- S4ii-R5, no entry states it; replaced on 2026-12-02 by the readiness plan's queue item 1, which
  takes a full-scope cell that witnesses an ordered track's minted sequence across a reload; that is a
  queue item, not a record entry. #789 lists it as: "The restart proof runs on `RtcRecoveryOwner` over
  real IndexedDB, with a cross-carrier twin. There is no browser-lane variant."
- S4ii-R7, carried by [D525](d477-d681.md#d525); owned by T1 now: the three stall windows are the
  readiness plan's R5, which T1 holds (its rulings of 2026-11-29 are D876 to D882). #789 lists it as:
  "Per-recipient positions come from the `admitted` receipt. The room floor stays effective until the
  receipt arrives. "Closes" becomes "narrows", with the residual windows."
- S4ii-R8, carried by [D533](d477-d681.md#d533) and [D537](d477-d681.md#d537); producer-row positions
  and the cross-instance record were built in Slices 5 and 7 (D540, D541 and D543, as D533 states);
  the server's record under fallback is T1's (D876 to D882). #789 lists it as: "Producer-row positions
  and the `(track, seq)` index, the cross-instance record and outside class, and the server's record
  under fallback are later outcomes."

Question 8 of 8 and its options, word for word as put to the maintainer on 2026-12-09:

> Adoption question 8 of 8: retire stale rows. 14 rows were replaced by a later ruling or by main, or you have ruled on them since. Examples:
>
> - D757, signing only receipted RTC sends: replaced by #1005, which signs every send.
> - D639, the lane is non-blocking: replaced, since `ws` full scope has been required since #1109.
> - D610 and D611 (`auth.ts`, `readLane`): your ruling of 2026-12-02.
>
> All 14, each with what replaced it: PL17, S4ii-R5, S4ii-R7, S4ii-R8, D608, D609, D610, D611, D621, D630, D634, D638, D639, D757. They're in the same file, under "Question 8". Retiring them means each is marked superseded in the decision record, with what replaced it, and none is asked again.
>
> Options:
>
> - **Retire all (Recommended)**: All 14 are marked superseded in the record, each with its replacing ruling or PR.
> - **Keep some**: Name the rows to keep in the notes; I'll take each one separately.

### D1068

- Date: 2026-11-29
- Status: In force
- Question: Membership churn (P1): how does a churning member leave and come back?
- Options: in the record below.
- Decision: "close, then connect (Recommended)". The member closes its socket, then connects again.
- Reason not recorded.
- Code and tests: `packages/shared-test/rallar-bb-test/conformance/alm/publication-workload`
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "Membership churn (P1), 2026-11-29", lines 5442 to 5444; #995.

Record, verbatim from the source:

> - How a churning member leaves and comes back. Options: "close, then connect (Recommended)";
>   "HTTP left/active, then connect"; "Both, as a parameter". Answer: "close, then connect
>   (Recommended)".

### D1069

- Date: 2026-11-29
- Status: In force
- Question: Membership churn (P1): who churns, and at what rate?
- Options: in the record below.
- Decision: "Subscribers, by cycles (Recommended)". Subscribers churn, by cycles.
- Reason not recorded.
- Code and tests: `packages/shared-test/rallar-bb-test/conformance/alm/publication-workload`
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "Membership churn (P1), 2026-11-29", lines 5445 to 5446; #995.

Record, verbatim from the source:

> - Who churns, and at what rate. Options: "Subscribers, by cycles (Recommended)"; "Subscribers,
>   staggered"; "Publishers too". Answer: "Subscribers, by cycles (Recommended)".

### D1070

- Date: 2026-11-29
- Status: In force
- Question: Membership churn (P1): are receipts part of the workload?
- Options: in the record below.
- Decision: "Live only (Recommended)". The workload sends live only; no receipted send is added.
- Reason not recorded.
- Code and tests: `packages/shared-test/rallar-bb-test/conformance/alm/publication-workload`
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "Membership churn (P1), 2026-11-29", lines 5450 to 5451; #995.

Record, verbatim from the source:

> - Receipts. Options: "Live only (Recommended)"; "Add a receipted send". Answer: "Live only
>   (Recommended)".

### D1071

- Date: 2026-11-29
- Status: In force
- Question: Membership churn (P1): which local points run, and is there churn with seeded loss?
- Options: in the record below.
- Decision: "Three and six agents (Recommended)". Points of three and six agents; no loss-and-churn
  point.
- Reason not recorded.
- Code and tests: `packages/shared-test/rallar-bb-test/conformance/alm/publication-workload`
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "Membership churn (P1), 2026-11-29", lines 5452 to 5453; #995.

Record, verbatim from the source:

> - The local points, and churn with seeded loss. Options: "Three and six agents (Recommended)";
>   "Add a loss-and-churn point"; "Six agents only". Answer: "Three and six agents (Recommended)".

### D1072

- Date: 2026-11-29
- Status: In force
- Question: Membership churn (P1): a stable subscriber lost 2 of 60 live frames when its relay left
  (one run). What follows?
- Options: in the record below.
- Decision: "Record it, queue a fix design (Recommended)". Recorded, and a fix design queued as item
  22 (a relay that leaves, P1), which D1038 to D1043, D1046 and D1047 then ruled.
- Reason not recorded.
- Code and tests: `packages/shared-test/rallar-bb-test/conformance/alm/publication-workload`
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "Membership churn (P1), 2026-11-29", lines 5454 to 5456; #995.

Record, verbatim from the source:

> - A stable subscriber lost 2 of 60 live frames when its relay left (one run). Options: "Record
>   it, queue a fix design (Recommended)"; "State it as a 1.0 limit"; "Gate it exactly, red until
>   fixed". Answer: "Record it, queue a fix design (Recommended)" (queue item 22).

### D1073

- Date: 2026-11-29
- Status: In force
- Question: Membership churn (P1): the same relay gap failed a run of the band. What happens to the
  gate?
- Options: in the record below.
- Decision: "Keep the gate; red is the witness (Recommended)". The gate is kept; its red run is the
  witness of the relay gap until the fix lands.
- Reason not recorded.
- Code and tests: `packages/shared-test/rallar-bb-test/conformance/alm/publication-workload`
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "Membership churn (P1), 2026-11-29", lines 5457 to 5459; #995.

Record, verbatim from the source:

> - The same gap failed a run of the band. Options: "Keep the gate; red is the witness
>   (Recommended)"; "Fix the relay gap here"; "Split the gate by path". Answer: "Keep the gate; red
>   is the witness (Recommended)".

### D1074

- Date: 2026-11-29
- Status: In force
- Question: Membership churn (P1): a slow rejoin left a cycle no frame after its ready point. What
  changes?
- Options: in the record below.
- Decision: "45 s window for churn points (Recommended)". Churn points run a 45 s window.
- Reason not recorded.
- Code and tests: `packages/shared-test/rallar-bb-test/conformance/alm/publication-workload`
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "Membership churn (P1), 2026-11-29", lines 5460 to 5462; #995.

Record, verbatim from the source:

> - A slow rejoin left a cycle no frame after its ready point. Options: "45 s window for churn
>   points (Recommended)"; "Shorter present stretch"; "Keep the timing". Answer: "45 s window for
>   churn points (Recommended)".

### D1075

- Date: 2026-11-30
- Status: In force
- Question: The granted-topic point (P1): which topic does it publish on?
- Options: in the record below.
- Decision: "The family's own topic (Recommended)". The family declares a topic of its own; it does
  not reuse the lane's.
- Reason not recorded.
- Code and tests: `packages/shared-test/rallar-bb-test/conformance/alm/publication-workload`
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "The granted-topic point (P1), 2026-11-30", lines 5470 to 5471.

Record, verbatim from the source:

> - The topic. Options: "The family's own topic (Recommended)"; "Reuse the lane's topic"; "An
>   undeclared topic, rtc only". Answer: "The family's own topic (Recommended)".

### D1076

- Date: 2026-11-30
- Status: In force
- Question: The granted-topic point (P1): who is in the room?
- Options: in the record below.
- Decision: "Required topic parameter (Recommended)". Who is in the room follows a required topic
  parameter.
- Reason not recorded.
- Code and tests: `packages/shared-test/rallar-bb-test/conformance/alm/publication-workload`
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "The granted-topic point (P1), 2026-11-30", lines 5472 to 5473.

Record, verbatim from the source:

> - Who is in the room. Options: "Required topic parameter (Recommended)"; "Subscribed members
>   only"; "Non-holders only". Answer: "Required topic parameter (Recommended)".

### D1077

- Date: 2026-11-30
- Status: In force
- Question: The granted-topic point (P1): which local points run?
- Options: in the record below.
- Decision: "One rtc room of five (Recommended)". One room of five over `rtc`.
- Reason not recorded.
- Code and tests: `packages/shared-test/rallar-bb-test/conformance/alm/publication-workload`
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "The granted-topic point (P1), 2026-11-30", lines 5477 to 5478.

Record, verbatim from the source:

> - The local points. Options: "One rtc room of five (Recommended)"; "Add the same point over ws";
>   "A room of three only". Answer: "One rtc room of five (Recommended)".

### D1078

- Date: 2026-11-30
- Status: In force
- Question: Subscription churn (P1): how is it parameterised?
- Options: in the record below.
- Decision: "Extend churn with what churns (Recommended)". The churn parameter gains what churns; no
  separate parameter.
- Reason not recorded.
- Code and tests: `packages/shared-test/rallar-bb-test/conformance/alm/publication-workload`
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "Subscription churn (P1), 2026-11-30", lines 5481 to 5482.

Record, verbatim from the source:

> - How it is parameterised. Options: "Extend churn with what churns (Recommended)"; "A separate
>   parameter". Answer: "Extend churn with what churns (Recommended)".

### D1079

- Date: 2026-11-30
- Status: In force
- Question: Subscription churn (P1): what is the local point over `rtc`?
- Options: in the record below.
- Decision: "As proposed (Recommended)". The granted room of five, one of its two subscribers
  churning, 90 frames in 45 s, two cycles of 6 s and 3 s.
- Reason not recorded.
- Code and tests: `packages/shared-test/rallar-bb-test/conformance/alm/publication-workload`
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "Subscription churn (P1), 2026-11-30", lines 5486 to 5488.

Record, verbatim from the source:

> - The local point over `rtc`. Options: "As proposed (Recommended)": the granted room of five,
>   one of its two subscribers churning, 90 frames in 45 s, two cycles of 6 s and 3 s; "Both
>   subscribers churn"; "Shorter cycles". Answer: "As proposed (Recommended)".

### D1080

- Date: 2026-11-30
- Status: In force
- Question: Subscription churn (P1): is there a `ws` run?
- Options: in the record below.
- Decision: "Add a ws run (Recommended)". Yes; a `ws` run is added beside the `rtc` one.
- Reason not recorded.
- Code and tests: `packages/shared-test/rallar-bb-test/conformance/alm/publication-workload`
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "Subscription churn (P1), 2026-11-30", lines 5489 to 5490.

Record, verbatim from the source:

> - A `ws` run. Options: "Add a ws run (Recommended)"; "rtc only". Answer: "Add a ws run
>   (Recommended)".

### D1081

- Date: 2026-12-02
- Status: In force
- Question: R1 ruling 7: `ordering-resync`, the one lane cell that cannot raise the ordered-track
  figure at its first connect in the hosted combined recipe: how should it run?
- Options: in the record below.
- Decision: "Pause before the pair (Recommended)". The cell waits 600 ms (one refill) after seq 1's
  acknowledgement, before 299 and 300; nothing else in it changes, and manifest 18 keeps its order.
- Reason, as the question or the chosen option gives it: The cell's subject, the resync after a gap
  past the repair window, does not depend on the pace: 299 and 300 still go back to back inside the
  burst of 2.
- Code and tests: `packages/shared-test/rallar-bb-test/conformance/alm/scenarios/ordering-resync.ts`
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "R1's build, rulings 6 to 8", ruling 7, lines 4679 to 4691; #1002.

Record, verbatim from the source:

> - Ruling 7, `ordering-resync`, the one cell that cannot raise the figure. Question: "R1 lane,
>   ordering-resync (over rtc and rtc-with-ws-fallback; it is in hosted manifest 18): your ruling 6
>   says bursting cells raise the figure per cell. This one cell cannot raise it at its own first
>   connect in the hosted combined recipe, which keeps only one prologue. A mid-cell reconnect would
>   move the cell to the end of manifest 18. Its burst is seq 299 and 300 after seq 1 is
>   acknowledged. How should it run?" Options: "Pause before the pair (Recommended)": "Wait 600 ms
>   (one refill) after seq 1's acknowledgement, before 299 and 300; nothing else in the cell
>   changes. Its subject, the resync after a gap past the repair window, does not depend on the
>   pace: 299 and 300 still go back to back inside the burst of 2. Manifest 18 keeps its order and
>   gains this wait."; "Reconnect raised, reorder": "Reconnect the sender with the raised figure
>   inside the cell, as ruling 6 reads, and accept that the hosted combined recipe moves
>   ordering-resync to the end of manifest 18 (its closing-senders pin is updated)." Answer: "Pause
>   before the pair (Recommended)".

### D1082

- Date: 2026-12-03
- Status: In force
- Question: Publication workload family (#1031): which lateness points run (P1)?
- Options: in the record below.
- Decision: "500, 100 and 50 ms (Recommended)". `one-room` with its lateness measured at 500, 100 and
  50 ms, three runs each.
- Reason not recorded.
- Code and tests: `packages/shared-test/rallar-bb-test/conformance/alm/publication-workload`
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "#1031's decisions under the overnight instruction of 2026-12-02,
  confirmed on 2026-12-03", lines 4507 to 4509; #1031.

Record, verbatim from the source:

> - **The lateness points (P1).** Options: `one-room` with its lateness measured at 500, 100 and
>   50 ms, three runs each (taken); the point above the cadence alone. If wrong: two points are
>   removed. Confirmed: "500, 100 and 50 ms (Recommended)".

### D1083

- Date: 2026-12-03
- Status: In force
- Question: Publication workload family (#1031): how are the games' frames measured (P1)?
- Options: in the record below.
- Decision: "From the games' builders (Recommended)". From the games' own builders and the product's
  sender in vitest, pinned exactly.
- Reason not recorded.
- Code and tests:
  `packages/shared-test/rallar-bb-test/conformance/alm/publication-workload/game-frames`
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "#1031's decisions under the overnight instruction of 2026-12-02,
  confirmed on 2026-12-03", lines 4510 to 4512; #1031.

Record, verbatim from the source:

> - **How the games' frames are measured (P1).** Options: from the games' own builders and the
>   product's sender in vitest, pinned exactly (taken); captured from a running two-player match in
>   a browser; both. If wrong: the capture is added; the pins stay as its cross-check. Confirmed: "From the games' builders (Recommended)".

### D1084

- Date: 2026-12-03
- Status: In force
- Question: Publication workload family (#1031): which sizes do the points send, and how (P1)?
- Options: in the record below.
- Decision: "Three sizes at game rates (Recommended)". An AR Eye pose as its director republishes it
  (1,867 bytes) and a Relic motion frame (464 bytes) with the game's rate as the cadence, offered
  above it, and the eight-player arena snapshot (21,084 bytes) once a second.
- Reason not recorded.
- Code and tests:
  `packages/shared-test/rallar-bb-test/conformance/alm/publication-workload/game-frames`
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "#1031's decisions under the overnight instruction of 2026-12-02,
  confirmed on 2026-12-03", lines 4513 to 4517; #1031.

Record, verbatim from the source:

> - **Which sizes the points send, and how (P1).** Options: an AR Eye pose as its director
>   republishes it (1,867 bytes) and a Relic motion frame (464 bytes) with the game's rate as the
>   cadence, offered above it so the lane stays busy, and the eight-player arena snapshot (21,084
>   bytes) once a second (taken); the same sizes all at the family's 500 ms; every measured kind.
>   If wrong: three points' parameters change. Confirmed: "Three sizes at game rates (Recommended)".

### D1085

- Date: 2026-12-03
- Status: In force
- Question: Publication workload family (#1031): the motion point failed its delivery gate over `rtc`
  in three runs of three (the RTC carrier refused 266 to 269 of about 950 admitted frames,
  `rate-limited`); what should the point do (P13)?
- Options: in the record below.
- Decision: "Run on rtc-with-ws-fallback (Recommended)". The point runs on `rtc-with-ws-fallback`, the
  gate stays, and the `rtc` result is recorded as a finding.
- Reason not recorded.
- Code and tests: `packages/shared-test/rallar-bb-test/conformance/alm/publication-workload`
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "#1031's decisions under the overnight instruction of 2026-12-02,
  confirmed on 2026-12-03", lines 4518 to 4523; #1031.

Record, verbatim from the source:

> - **The motion point's carrier, after it failed over `rtc` (P13).** Asked as: "The motion point
>   failed its delivery gate in three runs of three: the RTC carrier refused 266 to 269 of about 950
>   admitted frames, `rate-limited`. What should the point do?" Options: run it on
>   `rtc-with-ws-fallback`, keep the gate, and record the `rtc` result as a finding (taken); keep it
>   on `rtc`, red, as the witness; take the refused hand-offs out of the gate. If wrong: one word of
>   the point changes. Confirmed: "Run on rtc-with-ws-fallback (Recommended)".

### D1086

- Date: 2026-12-03
- Status: In force
- Question: Publication workload family (#1031): where are a hosted manifest's principals resolved
  (P1, G4)?
- Options: in the record below.
- Decision: "When the run is materialised (Recommended)". When the run is materialised: the manifest
  names each grantee by its agent, and the materialiser replaces it from a file the runner gives it.
- Reason not recorded.
- Code and tests: `packages/shared-test/rallar-bb-test/conformance/alm/publication-workload`
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "#1031's decisions under the overnight instruction of 2026-12-02,
  confirmed on 2026-12-03", lines 4524 to 4531; #1031.

Record, verbatim from the source:

> - **Where a hosted manifest's principals are resolved (P1, G4).** Asked as: "A recipe cannot carry
>   a principal it learns during the run into a grant's path. How do a hosted manifest's roles get
>   their principals?" Options: when the run is materialised, the manifest naming each grantee by
>   its agent and the materialiser replacing it from a file the runner gives it (taken); in the
>   recipes, each member announcing its principal and the owner granting from what it heard, which
>   needs a harness-runtime change that ships in the headless agent's bundle; not now, only a
>   room-topic manifest. If wrong: the materialiser's input and one resolver module are removed; the
>   manifest and its tests stay. Confirmed: "When the run is materialised (Recommended)".

### D1087

- Date: 2026-12-03
- Status: In force
- Question: Publication workload family (#1031): which point does the hosted manifest run (P1)?
- Options: in the record below.
- Decision: "granted-one-room, 5 agents (Recommended)". `granted-one-room`, five agents for 30 s.
- Reason, as the question or the chosen option gives it: It is the smallest point that needs a
  principal.
- Code and tests: `packages/shared-test/rallar-bb-test/conformance/alm/publication-workload`
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "#1031's decisions under the overnight instruction of 2026-12-02,
  confirmed on 2026-12-03", lines 4532 to 4534; #1031.

Record, verbatim from the source:

> - **Which point the manifest runs (P1).** Options: `granted-one-room`, five agents for 30 s, the
>   smallest point that needs a principal (taken); the first rung's room of 15, which needs none.
>   If wrong: one more entry is added. Confirmed: "granted-one-room, 5 agents (Recommended)".

### D1088

- Date: 2026-12-03
- Status: In force
- Question: Publication workload family (#1031): what does the materialiser do with a manifest that
  still names a principal (P1)?
- Options: in the record below.
- Decision: "Refuse it (Recommended)". It refuses every materialised manifest whose text holds
  `{principal:`, and one that names principals when no file is given.
- Reason not recorded.
- Code and tests: `packages/shared-test/rallar-bb-test/conformance/alm/publication-workload`
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "#1031's decisions under the overnight instruction of 2026-12-02,
  confirmed on 2026-12-03", lines 4535 to 4538; #1031.

Record, verbatim from the source:

> - **The materialiser refuses any manifest that still names a principal (P1).** Options: refuse
>   every materialised manifest whose text holds `{principal:`, and one that names principals when
>   no file is given (taken); pass an unresolved manifest on and let its first grant fail in the
>   run. If wrong: two refusals are removed. Confirmed: "Refuse it (Recommended)".

### D1089

- Date: 2026-12-03
- Status: In force
- Question: Publication workload family (#1031): how does the lane's resolver treat a principal that
  is itself a placeholder (G4)?
- Options: in the record below.
- Decision: "One resolver, check first (Recommended)". It checks for a malformed placeholder before
  substituting, so `{principal:agent-2}` can be re-keyed to `{principal:controller-02}` with the one
  resolver.
- Reason not recorded.
- Code and tests: `packages/shared-test/rallar-bb-test/conformance/alm/publication-workload`
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "#1031's decisions under the overnight instruction of 2026-12-02,
  confirmed on 2026-12-03", lines 4539 to 4542; #1031.

Record, verbatim from the source:

> - **The lane's resolver admits a principal that is itself a placeholder (G4).** Options: check for
>   a malformed placeholder before substituting, so `{principal:agent-2}` can be re-keyed to
>   `{principal:controller-02}` with the one resolver (taken); a second function for re-keying. If
>   wrong: one hunk is reverted and the re-keying gets its own function. Confirmed: "One resolver, check first (Recommended)".

### D1090

- Date: 2026-12-03
- Status: In force
- Question: Publication workload family (#1031): the hosted manifests' test refuses any manifest
  string that holds "token"; what of the family's subscribe command id (P1)?
- Options: in the record below.
- Decision: "Rename the command (Recommended)". The `-subscribe-token` command is renamed
  `-subscribe-election`.
- Reason not recorded.
- Code and tests:
  `packages/shared-test/rallar-bb-test/conformance/alm/publication-workload/create-publication-workload-grant-commands.ts`
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "#1031's decisions under the overnight instruction of 2026-12-02,
  confirmed on 2026-12-03", lines 4543 to 4546; #1031.

Record, verbatim from the source:

> - **The family's subscribe command id (P1).** The hosted manifests' test refuses any manifest
>   string that holds "token". Options: rename the family's `-subscribe-token` command to
>   `-subscribe-election` (taken); exempt the family's manifest from that check, which would weaken
>   it. If wrong: the id is renamed back and the hit is classified in that test. Confirmed: "Rename the command (Recommended)".

### D1091

- Date: 2026-12-03
- Status: In force
- Question: Publication workload family (#1031): is the hosted runner's step that reads each agent's
  principal built now (P1)?
- Options: in the record below.
- Decision: "Left unbuilt (Recommended)". Left unbuilt, and the materialiser refuses the manifest
  until the step exists.
- Reason, as the question or the chosen option gives it: Only a hosted run can prove the step.
- Code and tests: `packages/shared-test/rallar-bb-test/conformance/alm/publication-workload`
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "#1031's decisions under the overnight instruction of 2026-12-02,
  confirmed on 2026-12-03", lines 4547 to 4549; #1031.

Record, verbatim from the source:

> - **No change to the hosted runner tonight (P1).** Options: leave the step that reads each
>   agent's principal unbuilt, since only a hosted run can prove it, and have the materialiser
>   refuse the manifest until it exists (taken); write the step unrun. If wrong: nothing to undo. Confirmed: "Left unbuilt (Recommended)".

### D1092

- Date: 2026-12-03
- Status: In force
- Question: Caps enforcement, decision D12 of #1029: how does the black-box recipe pin a real refusal?
- Options: in the record below.
- Decision: "A too-long id (Recommended)". A deterministic `id-length` refusal (a 129-character
  `semanticKey`) answered `overloaded`; the recipe asserts the NACK on the wire only, never a count.
- Reason, as the question or the chosen option gives it: A burst of 41 sends depends on arrival
  timing; counts are process-local and the cluster profile may read another process.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "The caps (S7), enforcement (slice 6, #1029)", D12, lines 5405 to 5410; #1029.

Record, verbatim from the source:

> - D12. The black-box pin of a real refusal. Options: (a) a deterministic `id-length` refusal (a
>   129-character `semanticKey`) answered `overloaded`; (b) a burst of 41 sends. Taken: (a); (b)
>   depends on arrival timing. The recipe asserts the NACK on the wire only, never a count, since
>   counts are process-local and the cluster profile may read another process. Cost if wrong: the
>   rate path is pinned by unit tests alone. Answer (2026-12-03): "A too-long id (Recommended)";
>   (a), as built.

### D1093

- Date: 2026-12-03
- Status: In force
- Question: Caps enforcement, decision D13 of #1029: what changes for the room-send cell?
- Options: in the record below.
- Decision: "No change; report it (Recommended)". No stand-in change: the three #994 shapes run
  locally and are reported beside #994's table.
- Reason not recorded.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "The caps (S7), enforcement (slice 6, #1029)", D13, lines 5411 to 5414; #1029.

Record, verbatim from the source:

> - D13. The room-send cell. Options: (a) no stand-in change; run the three #994 shapes locally and
>   report beside #994's table; (b) change the shape or the stand-in so the 1 × 10/s run refuses
>   nothing. Taken: (a). Cost if wrong: one shape's figures get worse and say why. Answer
>   (2026-12-03): "No change; report it (Recommended)"; (a), as built.

### D1094

- Date: 2026-12-03
- Status: In force
- Question: Caps enforcement, decision D16 of #1029: what of the tests whose traffic passed a figure
  the caps now refuse?
- Options: in the record below.
- Decision: "Realistic fixture deadline (Recommended)". A fixture signal carries the deadline a
  client's carrier stamps (`toALOutboundMessage`, 30 s), as every real signal does; a case that needs
  a deadline past 30.5 minutes or an id past 128 characters gets its fixture's own figures.
- Reason, as the question or the chosen option gives it: Each case keeps its subject and no default
  figure changes.
- Code and tests: none recorded
- Source:
  [`plans/active/alm-v1-production-readiness.md`](../../../plans/active/alm-v1-production-readiness.md)
  at `2bce325bb6`, section 8, "The caps (S7), enforcement (slice 6, #1029)", D16, lines 5427 to 5435; #1029.

Record, verbatim from the source:

> - D16. Tests whose traffic passed a figure once refused (step 0 found 20: 13 in
>   `rtc-signaling-admission`, 2 in `rtc-signaling-relay-lane`, 3 in `ws-queue-box-server-receipt-record`,
>   1 in `ws-queue-box-server-receipt-aggregation`, 1 in `ws-queue-box-server-ingress`; none in the
>   Bun suites or the memory black-box run). Options: (a) a fixture signal carries the deadline a
>   client's carrier stamps (`toALOutboundMessage`, 30 s), as every real signal does, and a case
>   that needs a deadline past 30.5 minutes or an id past 128 characters gets its fixture's own
>   figures; (b) own figures for all; (c) rewrite each expectation to the capacity refusal. Taken:
>   (a): each case keeps its subject and no default figure changes. Cost if wrong: test-only. Answer
>   (2026-12-03): "Realistic fixture deadline (Recommended)"; (a), as built.

### D1095

- Date: 2026-12-04
- Status: In force
- Question: Should the ALM smoke cell `deadline-expiry` wait for the new `held-send-expired`
  diagnostic over `rtc`?
- Options: not recorded.
- Decision: "Add the wait (Recommended)". Yes; the cell waits for the diagnostic.
- Reason not recorded.
- Code and tests: `packages/shared-test/rallar-bb-test/conformance/alm/scenarios/deadline-expiry.ts`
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

### D1096

- Date: 2026-12-09
- Status: In force
- Other entries: amends D64.
- Question: T1, ruling 18: a `local-checkpoint` send with a WS fallback that a reload resumed is not
  listed, because the resumed listing reads only the durable pair, so it cannot hand over to WS.
  What should happen to it?
- Options: in the record below.
- Decision: "Reproduce, build first (Recommended)". A red test first; the resumed listing reads the
  checkpoint pair too, so such a send hands over to WS after a reload, as a durable one does (D879).
- Reason not recorded.
- Code and tests: `packages/shared/alm/outbound/lane/al-outbound-store-lane.ts`,
  `packages/shared/alm/outbound/fallback-carrier/al-outbound-resumed-fallback-watch.ts`,
  `packages/shared/alm/work/al-work-loop.ts`,
  `packages/tests/shared/alm/outbound/al-outbound-resumed-checkpoint-fallbacks.test.ts`,
  `packages/tests/shared-web/messages/browser-message-resumed-checkpoint-hand-over.test.ts`,
  `packages/tests/shared/alm/work/al-work-loop-hold.test.ts`,
  `packages/shared-test/rallar-bb-test/conformance/alm/scenarios/hand-over/hand-over-reload.ts`
- Source:
  [`plans/active/alm-fallback-continuity.md`](https://github.com/intact-software-systems/ar-eye-hunter/blob/affa6495cff7573ed07a52c2e3e69e78850b4bae/plans/active/alm-fallback-continuity.md#L1255-L1267) at
  `affa6495cf`, "Slice 4 as built", "Not closed here", lines 1255 to 1267; #1142.

Record, verbatim from the source:

> A `local-checkpoint` send with a WS fallback that
> a reload resumed is not listed: the listing reads the durable pair only, and no slice of this plan places it.
> Ruled on 2026-12-09 (ruling 18). Asked (header "T1 checkpoint"): "T1, second question. T1 slice 4 made one case work:
> a durable RTC send, resumed by a reload, can hand over to WS. A `local-checkpoint` send with a WS fallback is not
> covered, because the resumed listing reads only the durable pair. So after a reload, such a send cannot hand over.
> The plan's words: \"no slice of this plan places it.\" What should happen to it?"
>
> - Options:
>   - "Reproduce, build first (Recommended)": A red test first; the listing reads the checkpoint pair too. Cost: one
>     more browser slice, with a bundle measure.
>   - "State as a limit, close T1": One line on the limits page under D64. Cost: the reload promise holds for durable
>     sends only.
>   - "Queue as own item, close T1": The readiness plan gains a queue item; T1 closes without it.
> - Answer: "Reproduce, build first (Recommended)".

### D1097

- Date: 2026-12-10
- Status: In force
- Other entries: amends D686
- Question: What do a message's receipt timer and its first-hop wait do once a newer message's
  admission has settled it `superseded`, while its receipt row or wait is still open? Asked in the
  session of 2026-12-10; the question and every option, word for word, are below.
- Options: as asked, below.
- Decision: "Keep rows, timers write nothing (Recommended)". Each timer leaves the open row as it
  stands and writes nothing, and the row expires at the message deadline, as D686 keeps an ended
  message's incomplete receipt row. The repair read states `superseded` by the send guards' predicate
  (`isStoredMessageSuperseded`). `retryPendingAck` returns with no write for an incomplete receipt row
  of a superseded message (`isALOutboundReceiptRowKept`, which also holds D686's ended-message rule),
  and `computeALOutboundFirstHopTimeout` answers `superseded` for a live superseded message, on which
  `ALOutboundFirstHopWait.retry` writes nothing. A complete receipt row is still cleared, and the wait
  of a message that is no longer live keeps its orphaned cleanup. Before this, each timer kept charging
  its windows, the resend's dispatch exited `superseded` with no frame, and the spent budget stated
  `receipt-exhausted` and wrote the end marker after the replacing commit had stated `superseded`; a
  receipt whose copy was still queued committed an uncharged window at every deadline to the message
  deadline.
- Reason, as the question or the chosen option gives it: `superseded` is a terminal delivery state,
  which the replacing commit states (D27), and the send guards already treat a superseded message as
  one that is never sent again; the chosen option only removes writes, so it adds no write outside
  AppInbox. "Timer deletes the row" and "End it in the replacing commit" each add a write on a path
  that does not write today: the second widens the replacing commit's writes in the approved transport
  store `alm-outbound-admission` to another message's rows; each would need the AppInbox question
  first. R7 (#1133), which ends a superseded message's waiting sends in the replacing commit, is
  unchanged. Limits: the predicate's supersedence track lasts `supersedenceTrackTtlMs` (5 minutes by
  default), after which the message reads current again; by then the timer chain has ended, since the
  timer that returned early wrote no successor, unless a later dispatch opens a new timer. Every repair
  read of a latest-wins message reads its supersedence rows.
- Code and tests: `packages/shared/alm/outbound/admission/al-outbound-admission-reads.ts`,
  `packages/shared/alm/outbound/message-end/is-al-outbound-receipt-row-kept.ts`,
  `packages/shared/alm/outbound/al-outbound-repair-admission.ts`,
  `packages/shared/alm/outbound/first-hop/compute-al-outbound-first-hop-wait.ts`,
  `packages/shared/alm/outbound/first-hop/al-outbound-first-hop-wait.ts`,
  `packages/tests/shared/alm/outbound/al-outbound-receipt-exhaustion.test.ts`,
  `packages/tests/shared/alm/outbound/first-hop/al-outbound-first-hop-wait.test.ts`
- Source: Maintainer answer in the session of 2026-12-10; #1162.

The question and its options, word for word as put to the maintainer on 2026-12-10:

> when a newer message replaces an older one (latest-wins), what should happen to the older message's
> open delivery receipt and first-hop wait?
>
> - Options:
>   - "Keep rows, timers write nothing (Recommended)"
>   - "Timer deletes the row"
>   - "End it in the replacing commit"
> - Answer: "Keep rows, timers write nothing (Recommended)".

### D1098

- Date: 2026-12-11
- Status: In force; amended by D1138 and D1146
- Other entries: amends D671.
- Question: T25: `hand-over-mid-stream` over `rtc-with-ws-fallback` stalls (`received-10` or the sender's
  `acknowledged-4`): a send held on RTC is claimed once and not again before the cell's deadline, so it never reaches
  the third `not-ready` attempt that hands it to WS (D56). Where is the defect, and what is the rule?
- Options: release each claim when it ends instead of at its batch's end (the alternative D786 names as not
  tried); keep a `not-ready` release's readiness instant in due order. Neither was put to the maintainer.
- Decision: taken by the implementer under the maintainer's standing overnight instruction ("choose recommended option
  through the night"): **a `not-ready` release keeps the instant its claim said the row would be ready.** A work loop
  releases its batch's claims when the batch ends (`flushReleases`), and the ALM work port turned a `not-ready`
  outcome into a delay of at least 1 ms from that release, so a row whose readiness instant passed while its batch ran
  fell due at the batch's end, behind every row that came due during the batch. The port now passes the delay from the
  release to the readiness instant as it is, zero or less once the instant has passed, and the shared queue's release
  accepts such a delay for a `not-ready` release only; a release after a processing attempt still waits at least
  1 ms. Every store computes the due time as before (`releasedAt + delay`; PostgreSQL `now() + delay`), so the row
  ranks by its readiness instant on the queue's own clock and D671's order holds for it. No row shape, index or
  schema changes.
- Reason, as the implementer gives it: shown in the two failing runs with artifacts (#1144 job 148965437856, #1124
  job 148986031682): each copy of sends 5 and 6 ran once, in a batch of 8.9 s and 7.3 s, answered `not-ready`, and
  did not run again before the cell's deadline. The next batch claimed a full page of 16 and ended `aborted`; at least
  12 (#1124) to 14 (#1144) rows ran in it ahead of the held sends, among them ACK timers whose effect ids name due
  instants after the sends' readiness (`ack-timeout` of sends 9 and 10, and send 5's own second timer). The drain
  record lists only the claims that ran, so it does not show whether the held copies were outside that page or in its
  unreached tail (#1124's four unlisted claims equal the four held copies in number). Reproduced on both browser
  stores by `outbound-work-readiness-starvation.test.ts`. Releasing at claim end would also shorten the wait to the
  batch's end, but costs a queue write per claim and changes the work loop's one-write-per-batch rule; it is not
  needed for the order and is not done here.
  Limits: the fix removes one proven cause of the stall; it does not by itself close T25.

  - Releases still wait for their batch's end. Read from #1144, send 5's third attempt would run at about +36.5 s and
    arrive at about +37.8 s against the recipients' failure at +39.43 s, about 1.7 s of margin; about 2 s in #1124.
  - The 7 to 9 s batches are unexplained: the #1144 batch ran 774 ms of work in 8,949 ms, most of the rest between
    claims. A batch about two seconds longer fails the cell again. This is a named follow-up.
  - A hosted proof at the fix is owed: the ready-time observation run covers `rtc-with-ws-fallback` once, and further
    hosted runs wait for the maintainer.
- Code and tests: `packages/shared/alm/work/al-work-queue-port.ts`,
  `packages/shared/queuebox/compute-resource-inbox-release.ts`, `packages/shared/queuebox/queue-box-types.ts`,
  `packages/tests/shared/alm/outbound-work-readiness-starvation.test.ts`,
  `packages/tests/shared-server/integration/postgres/queuebox-retry-database-clock.test.ts`
- Source: the T25 pull request.

### D1099

- Date: 2026-12-11
- Status: In force
- Other entries: confirms D878
- Question: Under `rtc-with-ws-fallback` an RTC send waits up to 1 s for a pending ordering report, and
  the documents say the report is later than that "only while the origin's WS socket is down". A
  report was later with the socket up. What changes? Asked in the session of 2026-12-11; the question
  and every option, word for word, are below.
- Options: as asked, below.
- Decision: "Correct docs, keep 1 s (Recommended)". D878's wait stays 1 s. The documents state that a
  report later than the wait has its sequence counted for every recipient whether the origin's WS
  socket is down or the report is only slow, so a genuine late joiner then holds. Hosted runs after
  #1167 are read for how often it still happens. No product code changes.
- Reason, as the question or the chosen option gives it: the sentence is wrong whatever the new rate
  is. The evidence is one recorded run: in #1144's hosted `hand-over-late-joiner` run over
  `rtc-with-ws-fallback` (2026-12-10) the origin committed an ordering report 2,794 ms after the WS leg
  it reports on, and admitted other WS messages from the server in between. It is one observation, not
  a bound, and it does not show whether the server or the origin's page was slow.
- Code and tests: `packages/shared/alm/outbound/server-control/al-outbound-ordering-report-wait.ts`,
  `packages/shared/alm/outbound/admission/sequencing/al-outbound-room-sent-floor.ts`,
  `packages/tests/shared/alm/outbound/al-outbound-shared-ordering-head.test.ts`
- Source: Maintainer answer in the session of 2026-12-11; #1169.

The question and its options, word for word as put to the maintainer on 2026-12-11:

> T27 (merged as #1167): under rtc-with-ws-fallback, an RTC send waits up to 1 s for the server's
> report on who received the previous WS message. If the report is later than that, someone who just
> joined sees a gap that isn't real and holds messages for 7 to 10 s. The docs say this happens "only
> while the origin's WS socket is down". Hosted runs have shown reports up to about 2.8 s late with the
> socket up, so that sentence is wrong. What should we do?
>
> - Options:
>   - "Correct docs, keep 1 s (Recommended)": "Fix the sentence in the limits doc and the API reference
>     now, keep the 1 s wait, and read hosted runs after #1167 to see how often it still happens.
>     Differs from the PR's suggestion to re-measure before touching the docs: the sentence is wrong
>     whatever the new rate is."
>   - "Re-measure first": "Change nothing yet. Decide on the docs and the wait once several hosted runs
>     after #1167 are in. The wrong sentence stays until then."
>   - "Make reports faster": "Open a task to find out why hosted reports take up to 2.8 s and shorten
>     that. Most work, and the cause is not known yet."
> - Answer: "Correct docs, keep 1 s (Recommended)".

### D1100

- Date: 2026-12-11
- Status: In force
- Question: Which sessions does a manual formation `plan` cover, and what should the contract be? A
  manager who plans as soon as the member list shows everyone can activate a room in which a late
  player has no connection, and the room stays that way. Asked in the session of 2026-12-11; the
  question and every option, word for word, are below.
- Options: as asked, below.
- Decision: "Keep it, document it (Recommended)". A plan covers the sessions in `activeSessions`
  when its layout is computed. The OpenAPI, the API reference, the quickstart and the group
  formation architecture say so; they tell a caller to wait for `activeSessions`
  (`rooms.waitForPresence`), not for members, before `plan`; they say that `connect` dials the
  layout it names; and they say that, under `commanded` replanning, a stale layout
  (`layoutStale: true`, `remediation: 'awaiting-application'`) means a listed session has no
  connection until a lifecycle `reconfigure` and a `connect` of its layout. No behaviour change;
  one code comment.
- Reason, as the question or the chosen option gives it: planning after `activeSessions` showed
  every player gave 0 of 20 browser rooms and 0 of 200 HTTP runs in the stuck state, against 25 of
  50 rooms and 60 of 400 runs for a plan taken from the member list with 40 rooms planning at once;
  no app or game in the repository calls a manual `plan`; and a `connect` of a layout planned before
  the late player joined gives the same stuck room with nothing lagging (60 of 60 HTTP runs), so a
  rule on `plan` alone cannot close it.
- Code and tests: `apps/api-v1/resources/api-v1-openapi.yaml`, `docs/rallar-api-reference.md`,
  `docs/rallar-quickstart-and-recipes.md`, `docs/rallar-group-formation-architecture.md`,
  `packages/shared/api/group-lifecycle/group-lifecycle-policy-presets.ts`
- Source: Maintainer answer in the session of 2026-12-11; #1171.

The question and its options, word for word as put to the maintainer on 2026-12-11:

> Manual `plan` (evidence done): a room manager who plans as soon as the member list shows everyone
> can activate a room in which a late player has no connection, and it stays that way. With 40 rooms
> planning at once, that happened in 25 of 50 browser rooms and 60 of 400 HTTP runs. Planning after
> the room's active-player list (`activeSessions`) shows both, as the docs' `waitForPresence` does,
> gave 0 of 20 rooms and 0 of 200 runs. No app or game in this repo calls a manual plan. Calling
> `connect` with a layout planned before the late player joined gives the same stuck room even when
> nothing lags (60 of 60 HTTP runs), so a rule on `plan` alone cannot close it. No doc says which
> players a plan covers. What should the contract be?
>
> - Options:
>   - "Keep it, document it (Recommended)": A plan covers the players in `activeSessions` when its
>     layout is computed. The OpenAPI, the API reference and the quickstart say to wait for
>     `activeSessions` (`waitForPresence`), and that a stale layout under `commanded` replanning
>     means a listed player has no connection until `reconfigure`. Docs only.
>   - "Connect refuses it": `connect` refuses a layout that leaves out a listed player. That matches
>     the `match` promise that a player who isn't connected doesn't start, and covers both ways in.
>     Untested, adds a typed refusal callers must handle, and players the list doesn't show yet would
>     still slip through.
>   - "Plan refuses or waits": `plan` refuses, or waits, while presence updates are pending. Refusing
>     would have turned away 97 of 100 plans sent right after a presence answer; waiting adds 14-35
>     ms normally and up to 0.8 s under load. Neither closes the `connect` way in.
> - Answer: "Keep it, document it (Recommended)".

### D1137

- Date: 2026-12-22 (the first answer 2026-12-21)
- Status: In force; amended by D1149
- Other entries: D1140 (its `generationVersion` is the number this entry orders by), D1136 (part
  (a)), D1132 (the live delivery slice that found the misorder).
- Question, asked in eight parts: which of two connections of one session is the newer one? `main`
  compared the start times each API process read from its own clock, then the random ids as text.
  With the old process's clock ahead, or both starts in one millisecond, the newer connection was
  refused, or the session marked disconnected while connected. Each part below gives its question
  and options as #1224 records them.
- **First answer, 2026-12-21, in person; replaced on 2026-12-22.** "What should order the
  connections?" Options: "Per-session counter (Recommended)": "A counter per session, raised inside
  the existing AppInbox connect transaction and written into the rows it already writes. Order no
  longer depends on any clock. Changes the stored shape of those rows. Not measured."; "Database
  clock stamp"; "Keep it, state the limit". The maintainer: "Per-session counter (Recommended)".
  Tests then showed that a connect which commits after its replacement takes the higher counter,
  replaces the live connection, and disconnects the session when it closes; `main`'s clocks were
  right there when they agreed.
- **Asked again, 2026-12-22, relayed by the orchestrator.** "What should order a session's
  connections?" Options: "Order by the connect's inbox row number (Recommended)"; "Database clock
  stamp on the connect's inbox row"; "Counter as ruled, late connect stated as a limit"; "Keep
  server clocks, record the limit". The maintainer: "gather evidence and ask me again". No option
  was chosen.
- **The order, 2026-12-22, relayed by the orchestrator.** "What should order one session's
  connections in #1224: option 1, 2, 3, 4 or 5?", with the evidence below. Options:
  1. "Number given when the ticket is issued (Recommended, with a proof step first)"
  2. "Connect's inbox row number, sequence one at a time"
  3. "Database clock stamp on the connect's row only"
  4. "Counter as ruled, limits stated"
  5. "Keep clocks, state the limit"

  Asked beside it, for group presence: "Fix it here too" or "Separate PR (Recommended)"; answered
  under (d). The maintainer: "1224 ticket number", that is option 1. It replaces the answer of
  2026-12-21.
- **(a) The number's source, 2026-12-22.** "you ruled that a connection's order number is given when
  its WebSocket ticket is issued. Where should that number come from? Both options write inside
  AppInbox only and both passed 6 of 6 in both failure cases on PostgreSQL." Options: "Inbox row
  number (Recommended)"; "New per-session counter row". The maintainer: "Inbox row number
  (Recommended)". As #1224 records it, this approves the migration that makes `trans_inbox_seq` hand
  out one number at a time.
- **(b) Two tabs sharing one session, 2026-12-22.** "Two tabs sharing one session: fix or state as a
  limit?" Options: "State as a limit (Recommended)"; "Fix it". The maintainer: "State as a limit
  (Recommended)".
- **(c) An HTTP connect, which has no ticket, 2026-12-22.** "How is an HTTP connect without a ticket
  numbered?" Options: "Own inbox row number (Recommended)"; "Never replaces, keeps stored number".
  The maintainer: "Own inbox row number (Recommended)".
- **(d) Group presence, which has the same misorder, 2026-12-22.** #1224 records the options and
  not the question's text. Options: "Separate pull request (Recommended)"; "Fix it in #1224";
  "State as a limit". The maintainer: "Separate pull request (Recommended)".
- **A request stored again over its own expired inbox row, 2026-12-22.** "#1224: a WebSocket ticket
  or connect request sent again under the same request id, more than a day after it completed (1 h at
  the lowest setting) and in the roughly 15 seconds before its old inbox row is swept, keeps its old
  order number and can be refused (409). Shown on PostgreSQL that the number is kept; the refusal is
  read from the code. No caller in the repository was found that does this; third-party clients were
  not checked. What should we do?" Options:
  1. "State as a limit (Recommended)": "Written on the limits page and pinned by a test. No inbox
     change. The client recovers by sending a new request id."
  2. "Fresh number on replacement": "Change the shared inbox statement, inside AppInbox, so a
     replaced row gets a new number. That clause is shared with the APP and WS outbox inserts, and
     the claim-order and medium-scale gates must be rerun. Only tried as a SQL experiment."
  3. "Refuse the reuse": "Reject a ticket or connect request that lands on its own expired row, so
     the client must use a new id. Narrower than option 2, but a new refusal clients can see. Not
     built or measured."

  The maintainer: "State as a limit (Recommended)".
- Decision, as built and worded by the implementing sessions, not said by the maintainer: the
  number is the AppInbox row number of the request that issued the WebSocket ticket. The ticket row
  stores it as `generationVersion`, and the connect copies it into the session row. A connect
  replaces the stored connection only when its number is greater. A WebSocket connect that is not
  ends `inactive` (reason `generation-superseded`): it consumes its ticket, writes nothing else, and
  the route answers `409` and registers no socket. An HTTP connect uses its own inbox row number.
  `trans_inbox_seq` hands out one number at a time. Every write stays in the AppInbox transactions
  that already wrote those rows.
- Reason, as the evidence put with the questions gives it. LATE is a connect that commits after its
  replacement; FROZEN is one whose process freezes before it enqueues the connect. Cells passed of
  6, on PostgreSQL 16.16 except where marked:

  | Order                                               | LATE                                                  | FROZEN   |
  | --------------------------------------------------- | ----------------------------------------------------- | -------- |
  | Each process's clock (`main`)                       | 3                                                     | 4        |
  | Counter raised at the connect's commit              | 4                                                     | 0        |
  | The connect's inbox row number, one at a time       | 6                                                     | 0        |
  | Database clock on the connect's row                 | 6                                                     | 0        |
  | The ticket request's row number, one at a time      | 6                                                     | 6        |
  | The same, with the sequence in blocks of 100        | 6, or 0 when the later ticket's block was drawn first | the same |
  | A new per-session counter row, raised at the ticket | 6                                                     | 6        |

  With 15 connections issuing tickets for one session at once, the row number had no order violation
  in 44,775 ordered pairs and no retry; the counter row had 5,859 conflict retries. One number at a
  time cost no enqueue time above the run spread, on a host that cannot resolve less than about
  10 %. How often either case happens in deployment is not measured.
- Consequences, stated by the implementing sessions:
  - An HTTP connect always replaces a live WebSocket connection of its session that was ticketed
    before it, and nothing closes the replaced socket. That socket's later close names its own
    generation and ends nothing of the new one. The HTTP connect writes no holder record, so the
    lost-server sweep has none to end it by either: the session stays active until a disconnect names
    its generation or it expires, by default 24 h after its last heartbeat when the request names no
    expiry. After a logout no disconnect can come, because the HTTP disconnect needs the login: the
    logged-out session then stays active, in its room too, until it expires. It keeps no access: its
    token is refused and its socket closed. `main` had this for an HTTP connect alone and for one
    that sends a start time; this order adds the one that sends none. Run once per case on
    2026-12-23 against one API process on PostgreSQL, not kept. No caller of the HTTP connect was
    found in the browser package or the apps. Left as it is by D1193.
  - Of two tabs of one session, the one ticketed later holds the connection, whichever socket
    arrives last. Two connects can both commit, in ticket order, and the older one's socket still
    open last. On one API process that socket is refused by the same rule as the row, greater is
    newer: the route answers `409` before the upgrade and enqueues the older generation's disconnect,
    and a socket that reaches registration anyway is closed as `connection-replaced`. The process
    compares only with a connection it has open, so if the newer one has already closed, the older
    socket opens although the session row names the newer, disconnected one. (Since then that connect
    is refused with `409` too: D1149.) On two processes nothing
    closes the older socket: both stay open, and the session row names the later. The older socket
    still receives messages addressed to the principal, 2 of 2 runs (measured 2026-12-22 on two
    instances with PostgreSQL, not published). `plans/backlog.md` holds the later fix. (Since then the
    process of the older socket closes it: D1149.) A tab whose
    first connect is refused stops there; a tab refused at a reconnect asks for a new ticket once and
    takes the connection. Neither goes on in a loop. Stated in `docs/rallar-alm-limits.md`, as is the
    reused request id.
  - Room presence orders its generations by its own rule and is not covered here: after a reconnect
    across skewed clocks, the session row and room presence can disagree about which connection is
    current.
  - The number orders connections of one session; it is not a time, and a row number orders
    statement completion, not commit.
  - An API build from before the number cannot decode a ticket that carries it, so a rollback
    refuses the tickets then outstanding, which live 30 seconds. The deploy meets the reverse: a
    ticket the old build issued carries no number, and an upgrade that presents it to the new build
    is answered `500` until the ticket expires, at most 30 seconds later. Read from the code, not run.

- How a connection closes, chosen by the implementing sessions and not asked of the maintainer. A
  close ends only the connection it names, so closes need no order against each other, and the
  client-side close guard, which compared start times from process clocks, is gone. Two rows decide a
  connect. The ticket row decides whether it can still open: the connect deletes that row in its own
  transaction, so a repeated or late connect finds no ticket and ends `ticket-rejected`. The session
  row decides which connection is newer. Only the upgrade route can end a connect whose outcome it
  never saw; it sends an abandon that names the ticket. If the stored ticket, expired or not, is
  still that ticket, the abandon deletes it, and only one of connect and abandon can commit.
  Otherwise the abandon is an ordinary disconnect. A repeated ticket request can store the same
  digest again, so both also compare the ticket's issue time.
- Why not the number in the close guard, the holder record and the disconnect, as first planned: that
  was built and measured. Real API processes on PostgreSQL left every disconnect queued at a normal
  stop, and the new build refused all of them for their old shape, so users who did not return stayed
  online. The design above keeps `main`'s shapes for disconnects and holder records; the same runs
  then closed every session.
- A connect queued by an older build has no issue time and is refused at the deploy. Its socket ended
  with its process, and the runs left no session active. After a rollback, an older build cannot
  decode a queued abandon or a new connect; read from the code, not run.
- Code and tests: `packages/shared-server/rallar-system/client-state/mutation/compute/compute-client-session-connect.ts`,
  `packages/shared-server/rallar-system/client-state/inbox/client-state-inbox-computation.ts`,
  `apps/api-v1/prisma/migrations/20261222120000_trans_inbox_seq_single_value/`;
  `packages/tests/shared-server/integration/postgres/expired-request-generation-order.test.ts`,
  `apps/api-v1/test/db/pglite-ws-ticket-connect.test.ts` and `apps/api-v1/test/ws-routes.test.ts`
  (two committed connects whose older socket opens last),
  `packages/tests/shared-web/websocket/refused-older-tab-connect.test.ts`,
  `packages/tests/shared-web/connection/browser-transport-cleanup.test.ts`,
  `packages/shared-test/black-box-runner/tests/api-v1/api-v1-ws-ticket-replay.json`.
- Source: the maintainer, in person on 2026-12-21 and by question cards on 2026-12-22 relayed by the
  orchestrator; #1224, "Ruling", "Evidence gathered", "Proof step" and "Rulings".

### D1193

- Date: 2026-12-23
- Status: In force. The maintainer can change it: this is not the maintainer's own ruling.
- Other entries: D1137 (its HTTP connect takes its own number), D1141 (logout closes a session's
  sockets).
- Question, put to the coordinating session by #1224: a session whose connection came from an HTTP
  connect stays active after its logout until it expires. Does #1224 end it at the logout, or is it
  separate work?
- Decision: the coordinating session, under delegation from the maintainer, 2026-12-23: "the case
  stays out of #1224". #1224 states the limit and records the later work in `plans/backlog.md`.
- Reason, as that session gave it: "presence only, no access (401 in all 8 cases), main has it in
  two of three forms, no caller found in the browser package or the apps, and the fix needs a lookup
  that does not exist".
- Evidence: one real API process for each tree on PostgreSQL, `main` at `53d2bc6` and #1224 at
  `f8997e4`, one run per case, read 4 s after the logout by a second user in the room; not kept.
  "Active" is with 24 h left.

  | Connection before the logout                      | `main` | #1224  |
  | ------------------------------------------------- | ------ | ------ |
  | WebSocket only                                    | gone   | gone   |
  | HTTP connect only                                 | active | active |
  | WebSocket, then HTTP connect with a start time    | active | active |
  | WebSocket, then HTTP connect without a start time | gone   | active |

  In all eight cases the old token was answered `401`, a ticket issued before the logout opened no
  socket, and an open WebSocket was closed with 1000 `auth-logout`. A socket on a second API process
  was not tested.
- Source: #1224.

### D1200

- Date: 2026-12-23
- Status: In force. Not the maintainer's own answer: decided under delegation, and open to being
  overturned by the maintainer.
- Other entries: D1177 (the page restores every room it entered), whose room store this uses. D1202
  covers a page that stays connected and learns late that it lost its room; this entry does not.
- Question, as the working session put it to the coordinating session: after a reconnect
  `rooms.onChange` reported no current room, and the same room again 1.6 to 3.4 s after the reconnect.
  AR Eye Hunter clears its match on that: the guest's match started over in 17 of 25 runs.
- Options, word for word, in the order shown:
  - "The platform keeps naming the room while the page is on its way back to it (my recommendation)."
    "Apps then see "no room" only when the page has really left or was removed. It fits after D1177,
    whose room store already knows which room the page is returning to. It changes what every app
    hears from `rooms.onChange`, so Dropworks, Relic Hunters and Grumpy Town need a check."
  - "The game ignores a short "no room" after a reconnect." "Only AR Eye changes. But the game cannot
    tell this gap from being removed from the room, so it needs a waiting time, and a removed player
    would see the old match for that long."
  - "State it as a limit." "No code. A guest who drops for about 10 s usually loses their local match
    state, and on `main` 2 of 10 were stuck outside."
- Decision: the coordinating session, 2026-12-23, "decided by the orchestrator under the maintainer's
  delegation: option 1, the page keeps naming the room it is a member of while it returns to it;
  removal, archive, delete, refusal and logout say "no room" at once; while the server keeps failing
  the room stays named and `onPresenceRestore` says retrying".
- The rule: the selected room is also current while the page has entered it and not left it, the room is
  active, and the snapshot the page holds lists the player as an active member. Before, the snapshot had
  to list the page's own session, which the server drops with the connection. The page still names no
  other room in its place.
- A refusal is a 403 or 404 to the read of the room (`ended`) or to the presence write (`failed`), such as at a session
  limit. The page then stops naming the room at once, also when its snapshot still lists the presence it had before the
  outage; a snapshot that lists a later presence names it again. After a refused write the room stays selected and entered,
  so no other room takes its place, and it is named again once a later return succeeds or the player enters it again.
  After `ended` another room the page is present in may be named. Any other `failed` return is no refusal, and the room
  stays named.
- A leave that fails can still have ended the page's presence: the server keeps its last owner a member, or the answer was
  lost. No return is assumed then, as before this change: the page names the room only until a snapshot shows the presence
  gone, whatever ended it, and names it again if its next socket or its presence policy brings it back. Without this rule
  Relic Hunters entered the room again from its link in 0 of 3 runs of `full-stack-continuity.spec.ts`; with it 3 of 3, as
  on `main`.
- Limit: a page that hears nothing of the room for 60 s drops its snapshot, and then names no room
  (`BROWSER_STATE_CACHE_TTL_MS`). `rooms.onChange` reports that only with the next change.
- Result in AR Eye Hunter: the match started over in none of 7 runs where the socket came back into the
  running match, against 5 of 5 without this change.
- What it costs: while the server keeps failing, a page names a room it has no presence in.
- Relic Hunters takes about a second longer after a long outage (25 s), and that is accepted (the
  coordinating session under delegation, 2026-12-23): "Submit Plan" could be pressed 3.0 to 3.7 s after
  the connection opened, against 2.2 to 2.5 s before, 3 runs each. The game checks its current expedition
  before it enters a room (`change-relic-room.ts`); the moment without a room had skipped that check.
- A return after a 10 s outage is also slower in Relic Hunters, by about half a second, and that is accepted (the
  coordinating session under delegation, 2026-12-23): presence went out 1.4 to 1.8 s after the connection opened, against
  0.8 to 1.5 s, 6 runs each. The time goes to drawing the scene, which now stays on screen: with drawing stopped it was
  0.32 to 0.38 s against 0.30 to 0.36 s, 3 runs each. These runs drew without a graphics card; a player's device was not
  measured.
- The game must read itself again once it is back in its room. Relic Hunters did so only because its room had disappeared.
  A round that ended between the return of the socket and that of the page was then missed: the guest saw the review in 0
  of 3 runs, against 3 of 3 before this change. `subscribeViewRecovery` now also reads when `onPresenceRestore` reports
  `restored`: 3 of 3. AR Eye Hunter's tournament view reads again then too, shown by a unit test, not in a browser.
- AR Eye Hunter when the director drops (with #1286, 4 runs each): before, the arena was not ready for 1.1 to 1.7 s and the
  match was gone for 0.4 to 5.3 s; with this change neither happened, and no extra director request was made.
- Code and tests: `rooms/room-state-store.ts`, `rooms/entry/room-absences.ts`, `rooms/entry/entered-room-restore.ts` and `api/subscribe-view-recovery.ts`
  in `packages/shared-web/browser`; `room-state-store-current-room.test.ts`, `entry/entered-rooms-restore.test.ts`,
  `api/subscribe-view-recovery.test.ts`, `relic-hunters/use-relic-hunters-auth-lifecycle.test.ts` and
  `ar-eye-hunter-v1/arena-tournament-client.test.ts`.
- Source: the coordinating session's message of 2026-12-23 04:04 UTC. The browser figures are in the
  pull request.

### D1102

- Date: 2026-12-09
- Status: In force
- Question: Item 17, slice C: may the approved store `alm-inbound-admission`, in the admission commit
  of a held newer message of a supersedence key that deletes the held slot it replaces, also rewrite
  the buffered slot row of another held message on the same ordered track that waited on that slot?
- Options: as asked, in [the AppInbox direct-write registry](../../app-inbox-direct-write-registry.md), entry `alm-inbound-admission`.
- Decision: "Approve, in store entry (Recommended)". The admission commit rewrites each slot that
  waited on a deleted one, the newer message's own included, to an `omitted` observation whose
  `priorSeq` is what the deleted slot waited on, and the gap-closing commit writes no
  `release-buffered` row for a deleted sequence a stored slot steps over. Recorded in the store's
  registry entry.
- Reason, as the question or the chosen option gives it: "One more conditional row in an existing
  commit; no new transaction, work row or caller." The bounded hold already rewrites slots this way
  in its own commit.
- Code and tests: `packages/shared/alm/inbound/admission/al-inbound-delivery-mutations.ts`,
  `packages/shared/alm/inbound/admission/al-inbound-delivery-progress.ts`,
  `packages/shared/alm/inbound/admission/al-inbound-buffered-copy-carriers.ts`,
  `packages/shared/alm/inbound/al-inbound-effect-intent.ts`,
  `packages/tests/shared/alm/inbound/al-inbound-superseded-held-release.test.ts`,
  `packages/tests/shared-server/integration/postgres/al-inbound-superseded-held-release.test.ts`
- Source: Maintainer answer in the session of 2026-12-09, recorded word for word in the registry
  entry above; #1138.

### D1103

- Date: 2026-12-09
- Status: In force
- Question: Item 17, slice C, after its fifth review: on fuzzed records that contradict each other,
  the round-5 delivery gate stops 21 silent losses at a cost of 8 more cases ending
  `resync-required`. Keep the strict gate? Asked in the session of 2026-12-09; the question and both
  options, word for word, are below.
- Options: as asked, below.
- Decision: "Keep strict gate (Recommended)". `readOrderedDelivery` waits on a delivery still owed
  between the track's progress and a delivery's own sequence (`isALInboundDeliveryOwedBelow`), so a
  slot released above a lower copy that can never be delivered, one that names a sequence a newer
  message of a key already deleted, ends with that copy: both end `NON_RETRYABLE` and are sent
  `resync-required`.
- Reason, as the question or the chosen option gives it: "Nothing delivers past an undelivered
  stored lower copy, as the earlier ruling says. 21 silent losses become 0; 8 contradictory cases end
  with resync-required, which tells the app, instead of delivering." The question adds: "Consistent
  records behave identically to before."
- Code and tests: `packages/shared/alm/inbound/al-inbound-durable-effect-store.ts`,
  `packages/shared/alm/inbound/admission/al-inbound-delivery-progress.ts`,
  `packages/tests/shared/alm/inbound/admission/al-inbound-delivery-progress.test.ts`,
  `packages/tests/shared/alm/inbound/al-inbound-superseded-held-release.test.ts`,
  `packages/tests/shared/alm/inbound/al-inbound-buffered-slot-expiry-contract.ts`,
  `packages/tests/shared-server/integration/postgres/al-inbound-superseded-held-release.test.ts`
- Source: Maintainer answer in the session of 2026-12-09 (asked at 19:44 UTC, header "#1138
  stalls"); #1138.

The question and its options, word for word as put to the maintainer on 2026-12-09:

> #1138 (ALM item 17 slice C) round 5 fixed the delivery gate: a message no longer goes out ahead of
> an older one of its ordering key that is stored but not yet delivered. On fuzzed records that
> contradict each other (a lower copy names a sequence a newer keyed message already deleted), that
> stops 21 cases where a message was silently lost, at a cost of 8 more cases (553 instead of 545 of
> 5,600) where the slot above waits and ends with resync-required instead of being delivered.
> Consistent records behave identically to before. Keep the strict gate?
>
> - Options:
>   - "Keep strict gate (Recommended)": Nothing delivers past an undelivered stored lower copy, as
>     the earlier ruling says. 21 silent losses become 0; 8 contradictory cases end with
>     resync-required, which tells the app, instead of delivering.
>   - "Wait only on a ready lower": Build a gate that waits only when the lower delivery itself is
>     ready. Needs the lower slot's full readiness read inside the gate; the agent's one cheap attempt
>     did not fix the reported case, so this is another fix round with no proof yet that it works.
> - Answer: "Keep strict gate (Recommended)".

### D1104

- Date: 2026-12-09
- Status: In force
- Question: What should a left member's RTC room send end as? T6-1, asked in the session of
  2026-12-09; the question and every option, word for word, are below.
- Options: as asked, below.
- Decision: "Rejected by own refusal (Recommended)". An RTC origin judges its own room send by its
  own member row in its room snapshot: once that row reads `left`, `removed` or `banned`, the origin
  refuses the send at its first admission, `rejected` with `failure: { kind: 'refused', reason:
  'unauthorized' }` and no attempt, receipted or not, on an exact overlay and in a carrier gap
  alike, and a peer-addressed send that names the room as well as a multicast. The refusal is the
  origin's own, so `rtc-with-ws-fallback` hands the send to no carrier.
  The page reads its departure from the answer of its own `rooms.leave`, which it already stores in
  its room cache: no server change, no new wire value, no stored field. The second point the
  question raised, a receiptless send that is never told, is resolved by the same option, and was
  not asked separately.
- Reason, as the question or the chosen option gives it: once the page has its leave's answer, the
  refusal closes the delivery window from the sender's side for every send it admits after that
  answer, and ends the receiptless silence for those sends, through the authority refusal that
  already exists.
- Limit: the refusal reaches only a send the origin admits after the page read its leave's answer.
  - Sends made while the leave request is in flight still go out, and their receivers deliver or
    fence them as before.
  - A page that departs by another path (another tab, a removal by another member, a request the
    server answers to someone else) does not read its departure. It still sends, and a receiver that
    has read the departure fences the copy as before.
  - A send the origin held in a carrier gap under `rtc` before the leave and dequeues after it is
    never sent, but its handle ends `expired`, not `rejected`: the dispatch authority reads the
    refusal, the dequeued plan drops the send `unauthorized`, and the row completes with no
    settlement.
  - A send the origin admitted before the page read its leave, but submits after it, meets the
    refusal at send time: its attempts end `no-targets` and the handle `failed` (`attempt-failed`,
    `no-targets`), not `rejected`, under both strategies, receipted or not.
  - A send whose audience the origin froze before the page read its leave, but signs after it, fails
    its signature `key-not-registered` (the room no longer names the page's key) and is refused
    `unsupported`: `rejected` under `rtc`, handed to WS under the fallback strategy.
  - These three post-admission ends are 1.0 limits, as ruled on 2026-12-11 ("State as limits now
    (Recommended)", below). The question named the first two; the third is stated under the same
    ruling and has the same character, since nothing goes out over RTC.
  - A receipted send already sent before the leave stays `transport-accepted` and ends `expired` when
    no receiver answers it. Under `rtc-with-ws-fallback`, a send handed to WS in a carrier gap before
    the leave is carried by WS, whose server refuses a departed member's send `membership-fenced`.
  - The origin's carriage refusals run before its room authority. An exclusive send, a
    `local-checkpoint` send that asks for a sequence, and a send on a granted topic (the left page's
    key is gone from the room) are refused `unsupported` first: `rejected` under `rtc`, handed to WS
    under the fallback strategy. A `group-leader` send and an ordered send meet the departure
    refusal.
  - That the WS server fences each send handed to it here is traced from code and from the `ws`
    cell `fenced-rejection`; no test hands these sends to a real server.
  - A guest is refused like any member, as traced from code, not tested: the page's principal is its
    client id (`initialise-browser-middleware.ts`), which is the principal of its member row
    (`room-guest-request.ts`).

  The limits page states these.
- Code and tests: `packages/shared/multicast/compute-rtc-outbound-carrier-availability.ts`,
  `packages/shared/multicast/room-authority/resolve-rtc-room-peer-denial.ts`,
  `packages/shared/multicast/web-rtc-overlay-multicast-manager.ts`, and
  `DEPARTED_GROUP_MEMBER_STATUSES` in `packages/shared/api/group-types.ts`;
  `packages/tests/shared-web/messages/browser-left-sender-origin-end.test.ts`,
  `packages/tests/shared/multicast/compute-rtc-outbound-carrier-availability.test.ts`; the lane cell
  `left-sender-own-refusal` over `rtc` and `rtc-with-ws-fallback`, which leaves through the page's
  own `rooms.leave` recipe command; the carrier matrix's `left-sender-send` row.
- Source: Maintainer answers in the sessions of 2026-12-09 (T6-1) and 2026-12-11 (the post-admission
  ends); #1173.

The question and its options, word for word as put to the maintainer on 2026-12-09:

> T6-1. When a member leaves a room, their page doesn't learn that it left: the server refuses its
> room read and pushes the new state only to the members still in the room. So over RTC the left
> page keeps sending room messages. Over WS the server refuses them at once as `membership-fenced`.
> Over RTC, what happens is up to the receivers: (a) a receiver that hasn't applied the leave yet
> (about 1 s locally) delivers and acknowledges the message, so a non-member's message reaches the
> room; (b) once the receivers have the leave, plain `rtc` ends `failed` (`receipt-exhausted`, hop
> refused) and the fallback strategy hands over to WS and ends `rejected` `membership-fenced`; (c) a
> send without receipts stays `transport-accepted` forever, with no word. What should a left
> member's RTC room send end as?
>
> - Options:
>   - "Rejected by own refusal (Recommended)": The page learns its own leave (e.g. from its leave's
>     mutation response) and refuses its own send before it goes out, through the existing
>     authority refusal: `rejected`, reason `unauthorized`. This closes the delivery window from the
>     sender's side and ends the receiptless silence. Cost: a way for the page to learn its leave, an
>     origin-only check, a first-admission verdict for it.
>   - "Rejected, membership-fenced": As above, but the reason reads `membership-fenced`, as WS says.
>     Cost: everything above, plus a new refusal reason in the shared lifecycle contract, its
>     decoders and the matrix vocabulary, and a rule that the strategy must not fall back on it.
>   - "Keep it and state it": No product change. The matrix records today's ends, including that a
>     left member's message is delivered while receivers lag, and that receiptless sends are never
>     told. That is a security-relevant statement, so stating it is itself a ruling.
> - Answer: "Rejected by own refusal (Recommended)".
> - Second point (receiptless silence): resolved by option 1 — the origin refuses before sending, so
>   no separate asking.

The question on the post-admission ends and its options, word for word as put to the maintainer on
2026-12-11:

> T6 (#1173): after a page reads its own leave, a new RTC room send now ends `rejected`
> (unauthorized) before anything goes out, as you ruled. A send admitted before the leave was read
> ends differently. If it was waiting in a carrier gap, it is dropped when released and ends
> `expired` at its deadline. If it was admitted but not yet sent, it ends `failed` (attempt-failed,
> no-targets). In both cases nothing goes out, but the app sees `expired` or `failed` rather than
> `rejected`. Should these end `rejected` too?
>
> - Options:
>   1. "State as limits now (Recommended)": Keep #1173 as it is: both ends are pinned by tests and
>      stated in D1104, the limits page and the API reference. Nothing is sent either way, so it
>      only affects which end state the app reads. A refusal found at release time currently
>      settles nothing for any cause, so changing it is a wider change to the outbound lane best
>      done on its own later, if ever.
>   2. "Fix in its own PR now": Make a refusal found after admission, at release or at send time,
>      settle the handle `rejected` for every refusal cause, not only departure. A change to the
>      outbound lane's dequeue settlement, test first, with its own review.
>   3. "Fix it inside #1173": Same fix, but in T6's PR. #1173 grows into the outbound lane and needs
>      another review round before it can land.
> - Answer: "State as limits now (Recommended)".

### D1106

- Date: 2026-12-11; changed 2026-12-12, 2026-12-15 and 2026-12-16
- Status: In force; amended by D1173, D1174
- Question: At the WS server's `every-track` observer an ordered track could stop for good. The
  release let a held copy go only when the delivered position equalled the copy's stated
  predecessor exactly, so a copy whose predecessor the position had already passed waited forever.
  Five questions were put, the fifth twice; each, with its options and answer, is quoted word for word
  below.
- Options: as asked, below.
- Decision: "Own PR now, test first (Recommended)" (2026-12-11), "Deliver both in order
  (Recommended)" and "Extend #1176 now (Recommended)" (2026-12-12), "No write, fix the check
  (Recommended)" (2026-12-15), "State it as a limit (Recommended)", confirmed on corrected facts
  with "Ruling stands (Recommended)" (2026-12-16).

  The rule, at the WS server only. A held copy is released once the position reaches or passes a
  position its owner offers it at (`resolveReleasableSeq`, `toALInboundBufferedPriorSeqs`). Before a
  copy that passes stored copies, each stored copy between is released too, lowest first, on all
  three paths: a release, an arrival admitted in order, and the bounded hold's entry (`toStoredSeqs`).
  A copy's carrier prior is the origin's word that it awaited nothing between that prior and the
  copy, so a stored copy between waits on nothing that will come. The rule is as sound as that word.
  The word is wrong where the origin's walk stops: it reads at most 32 lower sends, and when all of
  them ended or were replaced it states 0 though an older send it still awaits lies below
  (`resolveALOutboundCarrierPriorSeq`). The WS server then passes that send, as `main` does (limits
  page).

  Delivery decides the rest; no stored row is rewritten. A released copy's slot can still wait on a
  sequence the position passed and no slot stores (a newer copy of its key deleted it, or it
  expired). For such a sequence readiness (`readOrderingPredecessor`) answers that the WS server waits
  no longer, and the delivery then waits on each delivery still owed below it, so copies released
  together are delivered lowest first in any claim order. Readiness answers `ready` with the
  progress it decided at (`readyThrough`). The completion's write reads only the copy's slot and the
  progress, as on `main`, and commits when the slot's own predecessor completed or the progress is
  still the one readiness decided at (`computeALInboundDeliveryCompletion`); otherwise it conflicts.
  Every completion carries that progress, also of a copy its plan drops, so a copy handed to the
  application is not refused for a change in what it waited on. The next copy in such a run is
  handed on directly (`readOrderedSuccessor` at `every-track` takes the lowest slot the position
  passed). The WS server reads the 8 sequences above the progress one by one and lists the track
  only past them, so copies up to 8 apart cost a few reads each; copies further apart cost one or
  more lists of the track each, more as there are more of them, a stated limit (the store offers no
  ordered or limited read).

  Why not the rewrite: the second and third rulings rewrote each released slot to wait on the copy
  before it, outside AppInbox. The review of 2026-12-15 showed it missed slots, depending on the
  order the queue claimed rows in, and the track stopped (`[1, 2, 4]` and nothing more). The fourth
  ruling replaced it; the rewrite, its retention clip and its registry text are gone. Nothing in this
  decision writes outside AppInbox.

  What changes besides: a WS server track whose position rests on a sequence with no stored slot now
  continues, where `main` ended later copies `resync-required`. This includes a copy that is next in
  order and whose consumer fails until its lifetime ends: `main` delivers `[1]` and answers 3 and 4
  `resync-required`; now `[1, 3, 4]` is delivered and nobody is told 2 was lost. The WS server
  announces no skipped sequence, and #1185 does not add one there. A copy its plan drops now reads
  readiness before it completes, on both observers, as a release already did on `main`: a session
  answers such a copy `resync-required` once its track stopped there, where `main`'s dispatch retried
  it until it expired. In the fuzz this told the application of more copies in 36 of 4,400 session
  cases, each a superset of `main`'s, and delivered the same copies.

  What stays open: a session (`addressed`) keeps `main`'s answer, `resync-required`, and stops there,
  until #1185 (ruled 2026-12-12, D1109). At the WS server, a copy can be handed over while another
  worker's application still holds the one before it, once that one's slot expired mid-consumer;
  `main` did so only for a released copy next to the expired one. With `main`'s other way to the same
  overlap, a handler past the 10 s lease, it is a stated limit (ruled 2026-12-16, limits page).
  Ordered means that messages start in order. A held older copy of a latest-wins key that a newer one replaced is not delivered,
  by design.
- Reason, as the chosen options give it: "release the lowest held message whose predecessor is at
  or below the position"; "No loss, no wait, and consistent with D1103"; "No stored copy is lost on
  any path; D1103 holds fully"; "The rule lives where delivery is decided, so no row can be missed".
- Evidence: the tests listed below, each red on `main` or at the head it fixed. The realistic-prior
  fuzz against `main`: `addressed` delivers the same copies in 4,399 of 4,400 cases and answers more
  copies `resync-required` in 36 (above); `every-track` gains deliveries and adds no disorder or
  double delivery. Two runtimes on one store with forced conflicts (250 cases each,
  e6c1c963f9): no message missed, `main` 138; no disorder. Real origin and WS server:
  `chat-1` to `chat-7` in order where `main` lost `chat-4` and `chat-5`.
- Code and tests: `packages/shared/alm/compute-al-ordering-observation.ts`,
  `packages/shared/alm/inbound/admission/al-inbound-delivery-progress.ts`,
  `packages/shared/alm/inbound/al-inbound-durable-effect-store.ts`,
  `packages/shared/alm/inbound/al-inbound-ordered-delivery.ts`,
  `packages/shared/alm/inbound/al-inbound-admitted-delivery.ts`,
  `packages/tests/shared/alm/inbound/al-inbound-carrier-prior-below-position.test.ts`,
  `packages/tests/shared/alm/compute-al-ordering-observation-carrier-prior.test.ts`,
  `packages/tests/shared/alm/inbound/gap-renewal/compute-al-ordering-held-entry.test.ts`,
  `packages/tests/shared/services/ws-queue-box-server-ws-leg-carrier-prior-passed.test.ts`,
  `packages/tests/shared-server/integration/postgres/al-inbound-delivery-completion.test.ts`
- Source: Maintainer answers in the sessions of 2026-12-11, 2026-12-12, 2026-12-15 and 2026-12-16;
  #1176.
  Closes the limits entries "two held WS-leg copies of one ordered track that name the same carrier
  prior" and the stored copy the WS server steps over (R26).

The question and its options, word for word as put to the maintainer on 2026-12-11:

> On main, an ordered WS stream can stall for good. In a test with a real sender and the real WS
> server, faults were only lost or delayed frames, never reordered or replayed ones. One message was
> lost and one expired before the stall. After that the receiver got messages 1-3 but never message
> 5, the newest value of its key, and kept receiving nothing for 40 s while the sender kept sending.
> The stall clears only if the sender goes quiet past every held message's deadline, or after the
> server buffers 256 messages, or the track's 60-minute lifetime ends. The cause is in the server's
> release step: it releases a held message only when the delivered position equals its stated
> predecessor exactly, so a message whose predecessor was already passed waits forever. This is a
> known 'Stated; not ruled' limit; the run is the first proof of it at a real server, and it shows a
> cause the limits page doesn't name. The proposed fix: release the lowest held message whose
> predecessor is at or below the position. No stored-row change, and no write outside AppInbox. How
> should this be handled?
>
> - Options:
>   - "Own PR now, test first (Recommended)": A new PR fixes the release rule at the WS server,
>     starting from the two red tests already written (unit and real-path). It is reviewed against
>     main and fuzzed against main for new stalls. The limits entry is closed, citing the fix. It is
>     independent of #1172 and #1175, except that #1175 must keep main's recovery path, which its
>     implementer is checking now.
>   - "Fold into #1172": #1172 already changes this file family. One fewer PR, but #1172 just came
>     back from a critical review finding and would grow again before it can land.
>   - "Keep it as a 1.0 limit": Rule the existing limits entry as a 1.0 limit and update it with this
>     cause and the evidence. No code change. Ordered latest-wins streams over WS keep stalling in this
>     case.
> - Answer: "Own PR now, test first (Recommended)".

The second question and its options, word for word as put to the maintainer on 2026-12-12:

> #1176 and #1175 disagree on one WS server case. The server holds copy 4, waiting for send 3,
> which the sender gave up on. Then copy 5 arrives, whose stated predecessor is 2. Copy 5's
> predecessor shows the sender no longer waited on 3 or 4 when it sent 5, so delivering 4 then 5 in
> order looks safe; no counter-case was found. #1176 (and main) deliver 5 and drop stored copy 4:
> one message lost, no wait. #1175 delivers neither; in the real-path test both waited 70 s or more
> and were then lost. Your strict-gate ruling (D1103) says nothing is delivered past an undelivered
> stored lower copy. Delivering 4 then 5 needs a new write. This writes outside AppInbox: when a
> copy is released this way, the WS server rewrites each released stored copy's slot row to the
> position it was released at (a set-buffered write in the approved transport store
> alm-inbound-admission, PostgreSQL), on the inbound release path of the transport admission path.
> That departs from the rule that every incoming database mutation goes through AppInbox, and
> widens that store's approved writes. What AppInbox would cost instead: not measured. Which should
> the WS server do?
>
> - Options:
>   - "Deliver both in order (Recommended)": Release 4 then 5, with the slot rewrite above (one
>     write per stepped-over copy). No loss, no wait, and consistent with D1103. Covers the release
>     path only. The arrival and bounded-hold paths also let a stored copy go, as main already does;
>     that comes back to you as a separate question with evidence. Built test first in #1176, with a
>     fresh review; #1175 then drops its own rule.
>   - "Deliver 5, drop 4": #1176 as built, same as main: no new write, no wait; copy 4 is lost.
>     Stated as a limit beside D1103.
>   - "Hold both": #1175 as built: nothing is delivered past stored copy 4, but both wait until the
>     next send and are then lost. No new write.
> - Answer: "Deliver both in order (Recommended)".

The third question and its options, word for word as put to the maintainer on 2026-12-12:

> #1176 now delivers a stepped-over stored copy in order on the release path, as you ruled. Two
> other WS server paths still drop such a copy, as main does. (1) Arrival: 1 and 2 delivered, copy 4
> stored waiting for send 3, then copy 5 arrives naming 2: 5 is delivered at once and 4 is lost. (2)
> Bounded hold: when a track's start hold ends, it delivers 3 and 6 and loses stored 5. Both shown by
> tests and probes. Delivering those copies in order needs the same slot rewrite on those paths.
> This writes outside AppInbox: the WS server would rewrite each such stored copy's slot row (a
> set-buffered write in the approved transport store alm-inbound-admission, PostgreSQL) in the
> arrival's admission commit and in the bounded hold's own commit, on the transport admission path.
> That departs from the rule that every incoming database mutation goes through AppInbox, and
> widens that store's approved writes beyond your release-path ruling. What AppInbox would cost
> instead: not measured. What should happen?
>
> - Options:
>   - "Extend #1176 now (Recommended)": Same rule and same write on both paths, built test first in
>     #1176 before its review starts, so one review covers all three paths. No stored copy is lost on
>     any path; D1103 holds fully. Larger PR.
>   - "Separate PR after #1176": Merge #1176 as is (release path only), then build the two paths in
>     their own PR with the same write. Smaller reviews; the two losses stay until the second PR
>     lands.
>   - "State as limits": No new write; the arrival and bounded-hold losses stay as stated 1.0 limits
>     beside D1103.
> - Answer: "Extend #1176 now (Recommended)".

The fourth question and its options, word for word as put to the maintainer on 2026-12-15:

> #1176 can stop a track for good at the WS server. Example: message 3 was given up by its sender,
> 4 and 5 are held, then 2 arrives. The PR delivers 1, 2, 4 and then nothing; main delivers 1, 2, 6,
> 7 and loses 4 and 5. The PR tells later steps that 3 was passed by rewriting held messages' stored
> rows, outside AppInbox. It misses some rows, and which ones matter depends on queue order. The
> alternative needs no such write: just before delivering, the WS server already looks up the
> message being waited for. If the track has passed that message and no copy is stored, it would
> deliver the next one in order instead of ending it as 'resync required'. The skipped message is
> not announced to the app until a later change. In tests on a trial build this fixed every WS
> server case, and 2,400 random cases showed no disorder or double delivery. Not yet run on
> PostgreSQL. How should #1176 be fixed?
>
> - Options:
>   - "No write, fix the check (Recommended)": The rule lives where delivery is decided, so no row
>     can be missed. Removes the PR's write outside AppInbox and its registry text, and leaves
>     browser sessions as on main. It changes one stated limit: a WS server track whose missing
>     message expired or was replaced now continues instead of stopping.
>   - "Keep the write, rewrite all": Every released held message's row is rewritten to wait on the
>     track's position. Also passed all new tests and is a one-line change. This writes outside
>     AppInbox: the same rows in store alm-inbound-admission, but with new content in more of them,
>     and also for browser sessions. AppInbox cost: not measured.
> - Answer: "No write, fix the check (Recommended)".

The fifth question and its options, word for word as put to the maintainer on 2026-12-16, with the
header "Overlap":

> This is about #1176, the fix for ordered conversations that stop for good at the WS server. Should an ordered message be allowed to start while the app is still handling the one before it?
>
> It only concerns servers: two or more API processes on one database, with a slow handler. Browser pages behave as on main.
>
> main already allows it in two cases. One is when a handler takes longer than 10 s: the same message is then also handled twice. The other is when two released messages wait on the same earlier one.
>
> #1176 adds a third case: a message expires while its handler is still running, and the next one starts. On main the conversation stopped there instead. It needs a message with less than about 10 s left to live and a handler slower than that.
>
> The harm: a handler that reads, works and then writes can put an older value over a newer one. An app avoids this by comparing message numbers when it writes.
>
> Shown with two workers on an in-memory store, not on real PostgreSQL. What should happen?
>
> - "State it as a limit (Recommended)": No code change. The limits page names all three cases, and the developer guide tells apps to compare message numbers when they write. Ordered then means messages start in order, not that only one is handled at a time. Both reviewers recommend this, because closing only the new case would still leave the two on main.
> - "Close the new case": The server keeps a message's stored row until its handler is done, so the next one waits. This writes outside AppInbox: the held message's row (buffered:<track>:<seq>) in the approved store alm-inbound-admission, PostgreSQL, on the message delivery path. It departs from the rule that every incoming database mutation goes through AppInbox. AppInbox cost: not measured. A crashed server could block the conversation until the row expires (not tested). The two cases on main stay.
> - "Close all cases, own PR": #1176 merges with the limit stated, and a separate design looks at one handler at a time on the server, including handlers slower than 10 s. Nothing is designed or measured yet, and it would probably need new writes, which would come back to you. It adds work before ALM can be called production ready.
> - Answer: "State it as a limit (Recommended)".

Correction, found 2026-12-16 after the answer: the question's second case was misdescribed: waiting on
the same earlier message does not by itself let the later one start early. On `main` that happens when
a handler runs past the 10 s lease (the first case), or when a released message expires while its
handler runs and the next is the adjacent sequence.

The ruling was put again on the corrected facts and stands. The question and its options, word for
word as put to the maintainer on 2026-12-16, with the header "Overlap":

> This is about #1176, the fix for ordered conversations that stop for good at the WS server. You ruled that an ordered message may start while the app still handles the one before it, stated as a limit. One of the cases I described to you was wrong. Does your ruling still stand?
>
> What I got wrong: I said main already allows it when two released messages wait on the same earlier one. That alone does not cause it.
>
> What is true, shown with two workers on an in-memory store, not on real PostgreSQL:
>
> 1. A handler takes longer than 10 s. Same on main, and the message is then also handled twice.
> 2. A message expires while its handler is still running. On main this happens only when the next message has the very next number. With #1176 it can happen with any next message; on main the conversation stopped or waited there instead.
>
> The harm is unchanged: a slow handler can write an older value over a newer one, unless the app compares message numbers when it writes.
>
> - "Ruling stands (Recommended)": No code change. The limits page and developer guide already describe the two real cases. The reason still holds: closing only the new case would leave both cases on main.
> - "Close the new case": The server keeps a message's stored row until its handler is done, so the next one waits. This writes outside AppInbox: the held message's row (buffered:<track>:<seq>) in the approved store alm-inbound-admission, PostgreSQL, on the message delivery path. It departs from the rule that every incoming database mutation goes through AppInbox. AppInbox cost: not measured. A crashed server could block the conversation until the row expires (not tested). #1176 waits for this.
> - "Close all, own PR": #1176 merges with the limit stated. A separate design then looks at one handler at a time on the server, including handlers slower than 10 s. Nothing is designed or measured yet, and any new write would come back to you.
> - Answer: "Ruling stands (Recommended)".

A question on a limit this entry leaves open, the WS server's wait behind a send that never reaches
it, word for word as put to the maintainer on 2026-12-16, with the header "Server wait". It approves
a design in its own pull request, and no write:

> Should the WS server get a time limit for waiting on an ordered message that never arrives?
>
> Today it has none once a conversation has started, on main and after #1176. If a message sent without a receipt request never reaches the server, not even when resent, the messages after it are held. Each one names the message before it, so the hold lasts as long as the sender keeps sending. The held messages expire one by one, and nobody is told.
>
> In a run with a real sender and the real WS server, where one message was dropped on purpose every time, messages 1 and 2 arrived and then nothing, while 47 more were sent over 48 s. It ends when the sender goes quiet long enough, when 256 messages are held, or after about 60 minutes without a send. Conversations that ask for receipts recover when the lost message ends.
>
> How often this happens in real use is not measured. A browser page already gets such a limit in #1185: it gives up after 7 to 10.5 s, tells the app and carries on.
>
> - "Design it now, own PR (Recommended)": A failing test and a design for a limit at the server, after #1185. No code before you approve the design. The fix would probably write the conversation's position and held messages in the store alm-inbound-admission, PostgreSQL, which writes outside AppInbox. This answer does not approve that: the exact rows, path and AppInbox cost come back to you first. It adds one PR before ALM is called production ready.
> - "Keep it as a 1.0 limit": No code change. The limits page already describes it, and apps that need every conversation to recover ask for receipts. Cost: one lost message without a receipt can silently stop a busy conversation at the server.
> - "Measure first": Measure on hosted runs how often a message sent over WS never arrives, for example around reconnects, and bring you the numbers before deciding. Cost: one measuring round, and the decision stays open until then.
> - Answer: "Design it now, own PR (Recommended)".

### D1107

- Date: 2026-12-11
- Status: In force
- Other entries: amends D573.
- Question: T17: one un-numbered `retransmit` repair request is charged twice against the outbound
  repair budget when its hint runs again after an expired lease across a layout change (#1152's
  characterisation). Where does the second charge come from, and what is the rule, and what bounds
  the uncharged resends? The three questions on the resends and their options, word for word, are
  below.
- Options: for the charge, not recorded; none was put to the maintainer. The maintainer's answer to
  starting the fix, word for word: "Yes, start both". For the resends, as asked, below.
- Decision: the charge was decided by the implementer within that fix: a repair attempt is charged
  once, whatever copy its plan makes. The dispatch read answers `repairAttemptCommitted` from the
  message's sent row: a send its `sendEffectIds` names under the attempt's message, phase and
  identity (`hasALOutboundAttemptSend`) means the commit that wrote it charged the attempt. Before
  this, the read looked for a work row of each copy the attempt plans now, named by the copy's place
  and fingerprint; the RTC overlay planner re-plans the copy from the current layout, so a hint run
  again after its lease expired across a layout change found no row of its new copy, and an
  un-numbered request, which has no number its requester's count covers, was charged again.
  Numbered requests are unchanged: a number the count covers was free before and still is.

  The resends were decided by the maintainer: first "Cap free resends (Recommended)", then, once
  that cap was found to take frames from routes that report one request, "Cap re-plans only
  (Recommended)", which replaces it, and last, on 2026-12-12, "State it as a limit (Recommended)" for
  the one case where the cap as built still takes a route's frame (the second limit below). Each
  reporting route keeps its own frame, and only a rerun of the same hint is capped:
  - Each route's report is its own hint (`toALOutboundRepairHintEffectId` names the reporting hop),
    so one numbered request reported directly and through two relays draws a frame on each route,
    whatever the order, as on `main` and as R10 question C's "Serve each route" has it.
  - A hint's run knows its claim of the hint's work row: the lane passes the claim count it already
    holds (`ALOutboundEffectSnapshot.attempts`) to `retransmitFromRepairHint`. A hint's first claim
    and its second send what they plan. A run past the second claim sends no copy the attempt has
    not sent, once the attempt has sent one (`isALOutboundRepairDispatchSkipped`); the skipped copy
    writes no send row and no frame and is not charged. A run whose copies are all sent is left to
    the served check, which the same function answers.
  - No stored row, effect identity or wire name changes, and nothing new is read or written: the
    claim count is the work row's own, and the sent row is the one the hint already reads.
  - The cap holds on every executor that commits requested repairs through
    `ALOutboundRepairRetransmission`. Each builds its lanes through `ALOutboundMessageRuntime`
    (`create-al-outbound-store-lanes.ts`), whose `ALOutboundStoreLane` passes the claim count: the
    RTC page (`web-rtc-overlay-multicast-manager.ts`), the WS server
    (`ws-queue-box-server-service.ts:567`) and the WS client (`ws-queue-box-client-service.ts:267`,
    which has no repair planner and repairs with the message's own plan).
- Reason, as the implementer gives it for the charge: the sent row names every send its commits
  wrote and never drops one, so the attempt's identity holds for the message's repairable lifetime
  whatever copy it carries, where D573's cost if wrong was that it holds only while the first
  attempt's send rows exist. The charge rule reads what the read already holds; a fix in the pure
  charge would need the attempt and its sends handed down beside the flag, and one in the send's
  effect identity would change a stored identity and stop the re-planned copy from being written.
  Uncapped, a re-executed hint wrote the send row of each copy it re-planned, uncharged, bounded only
  by the hint's executions (the work row's 20 attempts, one per 10 s lease, before the message's
  deadline); on `main` each such copy of an un-numbered attempt was charged, so it wrote at most
  `maxRepairs` of them before `repair-exhausted` ended the message, and a numbered attempt's
  re-planned copies were already uncharged. These are writes on the transport admission path of the
  approved store `alm-outbound-admission`, beyond R10 question C's count, so they were put to the
  maintainer. The sent row cannot tell one route's sends from another's (its effect identities name
  the attempt, the copy's place and its fingerprint, not the route), so the cap counts the hint's own
  claims, which need no stored change.
- Limit: the cap counts claims, not sends.
  - A second run that re-sent its first copy still spends the rerun: a new route at the third run
    is capped.
  - A claim that failed before it dispatched spends a run. A hint whose first two claims failed that
    way (a storage error, three lost write races in one claim (`AL_OUTBOUND_COMMIT_ATTEMPTS`), a
    page reload) sends at its third only while its attempt has no send. If another route's hint
    already sent for the attempt, it sends nothing, so that route loses its copy, with no layout
    change; `main` sends it. The maintainer ruled to state this as a limit rather than name the
    route in the send's stored identity (the third question below). The receiver still has the other
    route's copy; if that is lost too, its next numbered request brings a fresh one. That request
    comes 1, 2 or 4 s after the one before it, each interval stretched by up to 1.5
    (`gapRenewalMaxStretch`), so up to 1.5, 3 or 6 s later. A route capped at request 4, the last of
    the default budget, gets no further request and no copy. With one failed claim, or none, the
    route's hint sends. How often two claims fail this way in real use is not measured.
  - One hint sends at most two runs' copies. Each reporting route's hint does, so a request reported
    on N routes writes at most 2N runs' copies.
  - A run past the second claim is capped only once its read of the sent row shows a send of the
    attempt. Runs whose claims overlap (a lease that ends while its run is still going) and that read
    the sent row before any of them committed each send their copy, so N such runs can send N copies.
  - A capped copy is not sent, whatever its plan tracks: a capped plan that tracks a receipt or a
    supersedence key does not dispatch, so it moves neither the receipt's deadline nor the key's
    last use. A plan whose copies are all sent and that tracks either still dispatches.
  - What covers a capped copy's gap depends on the request: a numbered request's receiver asks again
    under its next number, which is charged; an un-numbered request's repeat is a `duplicate`, so
    nothing more is sent for it.
- Code and tests: `packages/shared/alm/outbound/to-al-outbound-effect-id.ts`,
  `packages/shared/alm/outbound/admission/al-outbound-admission-reads.ts`,
  `packages/shared/alm/outbound/repair-budget/compute-al-outbound-repair-attempt-charge.ts`,
  `packages/shared/alm/outbound/al-outbound-repair-retransmission.ts`,
  `packages/shared/alm/outbound/lane/al-outbound-store-lane.ts`,
  `packages/tests/shared/multicast/rtc-two-route-repair-charge.test.ts`,
  `packages/tests/shared/alm/outbound/al-outbound-served-repair-attempt.test.ts`
- Source: #1152's characterisation test; the maintainer's answer in the session of 2026-12-11; the
  maintainer's three rulings on #1178's questions, the third on 2026-12-12; #1178.

The first question on the resends and its options, word for word as put to the maintainer:

> #1178 (T17) stops charging a receiver twice for one retransmit request. Side effect: when the
> sender's repair work crashes and reruns, each rerun that picks a different route for the frame now
> sends it again for free. Main charged each such resend and ended the message after 4. Now up to 20
> per request until the message deadline; in practice about one per 10 s of message life. A receiver
> cannot cause these alone (a repeated request is a duplicate); only the sender's own failures cause
> them. Numbered requests already behaved this way on main. This writes outside AppInbox: each resend
> writes one send row in the sender's store on the transport admission path (approved store
> alm-outbound-admission; the WS server's PostgreSQL and the page's IndexedDB), departing from the
> rule that every incoming database mutation goes through AppInbox, and beyond your R10 question C
> count (4 per route). What AppInbox would cost instead: not measured. Which should #1178 do?
>
> - Options:
>   1. "Cap free resends (Recommended)": A request's first plan plus one re-planned route are sent; a
>      third distinct route is not sent, and the receiver's next renewal (charged) covers the gap.
>      Applied to every request, numbered too, so it also bounds main's existing numbered case.
>      Reads only rows the dispatch already holds; code, tests and a review round.
>   2. "Keep as built": Up to 20 uncharged send rows per request before the message deadline, only
>      after sender failures. No code change; stated as a limit.
>   3. "Charge every k-th resend": Bounds rows at k × 4 per requester, but the receiver pays for the
>      sender's failures again and can hit repair-exhausted, the end T17 removed, just k times less
>      often.
> - Answer: "Cap free resends (Recommended)".

The second question and its options, word for word as put to the maintainer:

> #1178: the resend cap you ruled for ("Cap free resends") turns out to apply more widely than my
> question said. I said only the sender's own failures cause extra resends. But when one receiver
> reports the same numbered gap over three routes (directly and through two relays), all three
> reports share one request identity. Main sends a frame on each route; with the cap the third route
> gets nothing, with no failure at all. In one ordering it is the receiver's own direct report that
> gets no copy. The frame then waits for the receiver's next renewal (1, 2, 4 s); after its 4th
> request there is none. Likewise, in a two-route layout a later re-plan gets no copy. No test pins
> either. This writes outside AppInbox (one send row per frame in alm-outbound-admission on the
> transport admission path), as in your earlier ruling. What AppInbox would cost instead: not
> measured. Which should the cap do?
>
> - Options:
>   1. "Cap re-plans only (Recommended)": Each reporting route keeps its own frame, as main and your
>      question C ruling ('Serve each route') have it. Only a rerun of the same hint that picks a new
>      route is capped at one. If this needs a stored-row change, it comes back to you. Built test
>      first.
>   2. "Keep cap as built": At most two plans' frames per request whatever the cause; a third
>      reporting route waits for a renewal. Fewest send rows. Stated in D1107 and the README, pinned
>      by a test.
> - Answer: "Cap re-plans only (Recommended)".

The third question and its options, word for word as put to the maintainer on 2026-12-12 (header
"Route's resend"):

> From "ALM task receiving", on #1178 (T17, an un-numbered resend request is counted once).
>
> Background: a receiver missing a message can report it over two routes, and normally each route
> gets its own resent copy. Your ruling "Cap re-plans only" says each reporting route keeps its own
> copy. As built, the cap counts how many times a route's repair work has run, because the stored
> send rows don't say which route they are for. So if one route's repair fails twice before sending
> anything (a storage error, losing a write race three times, or the page reloading twice), and the
> other route has already sent, the failed route's third try sends nothing. Main would send it. The
> receiver still gets the other route's copy. If that one is lost too, its next numbered request, 1,
> 2 or 4 s later, brings a fresh copy, so the message arrives late but isn't lost while the receiver
> keeps asking. How often this happens in real use is not measured.
>
> Option 2 writes outside AppInbox: it changes the stored identity (effect ids and work keys) of the
> repair send rows in the approved transport store alm-outbound-admission, in the page's IndexedDB
> and the WS server's PostgreSQL, written on the transport admission path. The rule it departs from
> is "AppInbox is mandatory for every incoming database mutation". It adds no new rows or writes. The
> cost of using AppInbox instead: not measured.
>
> Which should #1178 do?
>
> - Options:
>   1. "State it as a limit (Recommended)": No code change. D1107, the README and the code comments
>      say that a route whose repair failed twice before sending loses its copy when another route
>      already sent, and a test pins it. Cost: in that rare case, that route's copy is replaced by the
>      receiver's next request, 1 to 4 s later.
>   2. "Name the route in the row": The repair's stored send identity includes the reporting route,
>      so each route is counted exactly and keeps its copy through any failures. Approves the stored
>      identity change described above. Needs code, tests and a review round.
> - Answer: "State it as a limit (Recommended)".

### D1110

- Date: 2026-12-18
- Status: In force
- Other entries: amends D671, D673.
- Question: Item 23's remaining part, and C2-b: how do the queue stores order RESERVED rows by lease
  end, so that ALM's readiness scan no longer advertises a lapsed lease behind a page of live ones
  up to one lease late (D673); and what does the reclaim of a browser store need so that a real
  browser does not refuse it?
- Options: not recorded; none was put to the maintainer. The fix was queued by the ruling of
  2026-12-02 on queue claims and lease recovery, word for word: "Queue the fix (Recommended)", whose
  option put "the lease-end index after C2's reclaim" (readiness plan, item 23).
- Decision: decided by the implementer within #1197.
  - **A `due` page of RESERVED rows reads them by reservation start, on every store.** An owner's
    leases are one length, so start order is lease-end order. Memory places a reserved row at its
    start in its work index (`toResourceEntryDueEpochNanoseconds`). IndexedDB reads the new index
    `by-type-status-start-key` (`typeId`, `status`, `reservationStartEpochMs`, `keyString`), over a
    field only a reserved row carries; the index bumps the ALM schema id to
    `rallar-alm-2026-12-lease-order`, so #1146's reclaim empties a database of the older schema at a
    page's first open. PostgreSQL orders by `start_ts, expire_ts, ri_row_id`, the order of the
    existing `resource_inbox_reserved_timeout_ix`, so no migration. The page keeps no bound of
    expired rows, as no page of a status other than NEW and RETRY does
    (`resource-inbox-claim-order.ts`).
  - **ALM's readiness scan reads all three statuses, NEW, RETRY and RESERVED, in due order**
    (`read-al-work-ready-at.ts`), where D671 read RESERVED by key. A lapsed lease behind a page of
    live reservations is advertised at once, except behind a page made only of rows whose own sweep
    is closed (the finalization sweep for a row that has spent its attempts, the timeout sweep for
    one with attempts left): those are read but never advertised, so such a page still hides a
    lapsed lease whose sweep is open, as key order did, until the closed window opens (up to one
    lease; `docs/rallar-alm-limits.md`). The timeout sweeps are unchanged: each already reached
    such a lease (#1046).
  - **The opener's schema reads finish their transactions before the reclaim closes the handle.**
    `readIndexedDbSchemaIssues` and `readStoredSchemaRow` resolve once their transactions have
    completed. WebKit, and Chromium under load, report `blocked` for a connection closed with a
    transaction still in flight, so the opener's own first handle refused its reclaim; Firefox
    reports none and waits for the transaction. Since those reads queue behind another page's
    closing write on the stores they read, such a write delays the reclaim instead of refusing it
    on a database with the current store names (upgrade rule).
- Reason, as the plan states it: the late advertisement was pinned as behaviour in
  `outbound-work-readiness-reserved.test.ts`, and the lease-end index waited for the reclaim because
  on IndexedDB it is a schema change. The blocked reclaim was found red by the two-page spec: WebKit
  refused every only-page reclaim, and Chromium 9 of 120 under load.
- Code and tests: `packages/shared/queuebox/indexed-db-queue-box-store.ts`,
  `packages/shared/queuebox/read-indexed-db-due-entries.ts`,
  `packages/shared/queuebox/indexed-db-queue-box-entry-codec.ts`,
  `packages/shared/queuebox/resource-inbox/resource-inbox-claim-order.ts`,
  `packages/shared-server/queuebox/postgres/p-sql-resource-inbox-reservation-repository.ts`,
  `packages/shared/alm/work/read-al-work-ready-at.ts`, `packages/shared/alm/work/al-work-queue-port.ts`,
  `packages/shared/alm/open-indexed-db-admission-database.ts`,
  `packages/shared/persistence/open-indexed-db.ts`,
  `packages/tests/shared/queuebox/queue-due-order-contract.ts`,
  `packages/tests/shared/alm/outbound-work-readiness-reserved.test.ts`,
  `packages/tests/shared-server/integration/postgres/list-predicate-array-parameters.test.ts`,
  `packages/tests/shared/persistence/validated-open-transaction-completion.test.ts`,
  `packages/tests/shared-web/al-runtime/browser-al-storage-reset.test.ts`,
  `tests/playwright/rallar-black-box/browser-al-schema-reclaim-two-tabs.spec.ts`
- Source: #1197 (its body, "Changes" and "Acceptance"); readiness plan, item 23.

### D1111

- Date: 2026-12-18
- Status: In force
- Other entries: none.
- Question: a not-yet-in-sync NACK's retry is lost when a commit of the same sender lands between the
  NACK's commit and the retry's schedule. Should the NACK and the retry it owes commit together?
  The question, its options and the answer, word for word, are below.
- Options: "(a) One transaction (Recommended)", "(b) Re-plan on duplicate", "(c) Leave it".
- Decision: the maintainer's answer, "(a) One transaction (Recommended)". This writes outside
  AppInbox: it departs from the rule "AppInbox is mandatory for every incoming database mutation".
  The write runs on an incoming control path (a WS control frame or an RTC control, through
  `ALOutboundStoreLane.acceptControlMessage` and `ALOutboundRepairAdmission`) in the approved
  transport store `alm-outbound-admission`. What AppInbox would cost instead: not measured.
  - Before: transaction 1 (`ALOutboundControlAdmission.writeControlAdmission`) wrote the control
    history row, the pending-ACK and state writes and the per-message fence (`msg-version`); after
    it committed, `ALOutboundRepairAdmission` read the message again and transaction 2
    (`ALOutboundControlAdmission.commitRetrySchedule`) wrote the `nack-retry` work row
    (`nack-retry:<msgId>:not-yet-in-sync:<attempt>`), the retry record
    `<ns>:not-yet-in-sync-retry:<msgId>` and bumped the sender version `<ns>:version:<senderId>`,
    guarded by that version. A sender commit between the two conflicted transaction 2; the claim's
    replay then found the NACK a `duplicate` and planned no retry, so the message was never tried
    again.
  - After: one transaction. `ALOutboundRepairAdmission` reads the message's plan outside the
    transaction, as its repair authority already did, and hands the retry policy (budget, delay,
    message deadline) to `ALOutboundControlAdmission.admit`; a relay's child NACK and a room send
    whose own hop answers for it (no repair planner) get none. The admission reads the retry record
    and whether its work row still waits in the read session that reads the message version;
    `computeALOutboundNotYetInSyncRetry` decides: a waiting retry writes no second one, a spent
    budget or a message past its deadline is exhausted and states `not-yet-in-sync-exhausted` once
    the commit lands, carrying the NACK's trace as the other control facts do (it carried the sent
    message's; a peer's NACK is built with that trace), an ended message owes nothing, otherwise the
    next attempt is scheduled. The `nack-retry` work row and the retry record are written in the NACK's own commit, fenced on the
    message version and the observed work rows. No sender version moves on this path. Every write of
    the retry record moves the message version, so two NACKs of one message cannot both count the
    same attempt.
  - Removed: `ALOutboundControlAdmission.scheduleNotYetInSyncRetry`, `commitRetrySchedule`, its
    sender-version check and bump, `ALOutboundNotYetInSyncRetrySchedule` and its result type, and
    the repair admission's post-commit schedule and its `RetryableConflictError`.
- Ownership note, not a maintainer ruling: by agreement with the #1195 session, slice B owns this
  fix on #1200.
- Code and tests: `packages/shared/alm/outbound/repair-budget/compute-al-outbound-not-yet-in-sync-retry.ts`,
  `packages/shared/alm/outbound/control/al-outbound-control-admission.ts`,
  `packages/shared/alm/outbound/compute-al-outbound-control-admission.ts`,
  `packages/shared/alm/outbound/al-outbound-repair-admission.ts`,
  `packages/tests/shared/alm/al-outbound-control-admission.test.ts`,
  `packages/tests/shared/alm/outbound/al-outbound-admission-fences.test.ts`,
  `packages/tests/shared/multicast/rtc-relay-child-not-yet-in-sync.test.ts`
- Source: the maintainer's answer in the session of 2026-12-18; #1200.

The plain explanation put to the maintainer before the question, word for word:

> When a peer is not yet in sync with a message, it answers with a "not-yet-in-sync" refusal. The
> sender records that refusal and owes it one more try later. Today the refusal and the planned
> retry are saved in two separate steps. If any other save for the same sender lands between the
> two, the second step fails. On its next attempt the refusal is seen as already recorded, so the
> retry is never planned and the message is not tried again. Fix (a) saves the refusal and its
> retry together, so they land or fail as one. Fix (b) keeps the two steps and plans the retry again
> whenever the same refusal shows up a second time. Option (c) changes nothing and records this as a
> known limit.

The question and its options, word for word as put to the maintainer:

> This writes outside AppInbox. It departs from the rule 'AppInbox is mandatory for every incoming
> database mutation': the write runs on an incoming control path (a WS control frame or an RTC
> control, through ALOutboundStoreLane.acceptControlMessage and ALOutboundRepairAdmission) in the
> approved transport store alm-outbound-admission. Rows today: transaction 1 writes the control
> history row, the pending-ACK and state writes, and the per-message fence; transaction 2 writes a
> nack-retry work row, the retry record '<ns>:not-yet-in-sync-retry:<msgId>', and bumps the sender
> version '<ns>:version:<senderId>'. What AppInbox would cost instead: not measured. Which do you
> choose?
>
> - Options:
>   1. "(a) One transaction (Recommended)"
>   2. "(b) Re-plan on duplicate"
>   3. "(c) Leave it"
> - Answer: "(a) One transaction (Recommended)".

### D1159

- Date: 2026-12-22
- Status: In force
- Other entries: D1106 (its 2026-12-16 ruling ordered the design of the first fault), D1129 (no
  production browser opens a hop-ordered WebSocket track).
- Question: two faults of a hop-ordered track at the WS server, both printed on the limits page
  under "Delivery and repeats" as stated and not ruled: a track that has delivered waits
  without bound behind a WS send that never arrives while the origin keeps sending unreceipted; and
  an older send the origin still awaits is passed and lost once the 32 sends just below the next
  one all ended or were replaced. Nobody is told of either. What should happen to them? Put to the
  maintainer on a question card by the orchestrating session.
- Options, word for word, in the order shown:
  - "Design and size both (Recommended)": "A session reproduces both on today's main, writes the
    design you ordered for (a) and one for (b), and measures trial fixes. I then ask you to fix or
    accept, with figures. The criterion waits."
  - "Fix both before 1.0": "Decided now without knowing the cost. The design still comes to you
    before any code, as you ruled for (a)."
  - "State both as limits": "The limits page already describes them. This would replace your
    2026-12-16 ruling for (a). Ordered messages over WebSocket could then stop or be lost silently
    in 1.0."
- Decision: the maintainer, 2026-12-22, relayed by the orchestrating session: "Design and size both
  (Recommended)". No product code before the maintainer answers the design. The answer approves no
  database write.
- Reason, as the chosen option gives it: the option's own text above.
- Answered by D1173 (the first fault) and D1174 (the second), on the design's measurements.
- Code and tests: `ws-queue-box-server-hop-order-loss.test.ts` and, on PostgreSQL,
  `ws-hop-order-loss.test.ts`.
- Source: the maintainer's answer of 2026-12-22 to a question card of the orchestrating session,
  relayed by it; #1243.

### D1173

- Date: 2026-12-22
- Status: In force
- Other entries: answers D1159's first fault; amends D1106 (its 2026-12-16 order to design the bound); D1129 (its condition for reopening this work); D1147 (the AppInbox cost
  quoted).
- Question: "One lost message can silently stop an ordered WebSocket stream. What should ALM 1.0 do about it? If a message never reaches the server, the server holds everything sent after it on that stream, for as long as the sender keeps sending. Each held message is lost when its own lifetime ends (30 s by default), and nobody is told. Reproduced in memory and on PostgreSQL. In one run 145 messages were sent over 85 seconds and the receiver got 2. No app sends such a stream today, but it is a documented 1.0 option. Another kind of ordering, edge order, doesn't have this problem. Both outside-AppInbox options depart from "AppInbox is mandatory for every incoming database mutation"."
- Correction, told to the orchestrating session after the answer: "nobody is told" and "for as long as the sender keeps
  sending" hold only without a receipt. With a `receiver` receipt the sender is told about 8 s after the lost send and
  the stream moves at its next send; held messages can still expire first, and the receiving app is not told.
- Options, word for word, in the order shown:
  - "Keep the limit for 1.0 (Recommended)": "No fix now. The guide warns beside the option and points to edge order. The
    fix is built when an app first uses such a stream, the condition you set in D1129. Until then, using it can lose
    messages untold."
  - "Give up and tell the app": "After 7 to 10.5 s the server moves on and the receiver is told. 14 files, a new field,
    two releases; late messages are refused. This writes outside AppInbox: in the stores alm-inbound-admission (position,
    progress, each held message, one work row each) and alm-outbound-admission (the new field)."
  - "Give up and tell, via AppInbox": "Same for the app, but the server's step runs as an AppInbox command. Not built or
    measured for this write; a similar one took 17 database round trips instead of 7 and about 9 ms more. Needs a change
    to how that store writes first."
  - "Give up without telling": "4 files, one release. Messages are skipped and nobody is told. This writes outside
    AppInbox, to alm-inbound-admission only, same rows as above."
- Decision: the maintainer, 2026-12-22, relayed by the orchestrating session: "Keep the limit for 1.0 (Recommended)". No
  server write is approved.
- Reason, as the chosen option gives it: the option's own text above.
- For whoever builds the bound, what trial fixes outside the branch showed:
  - The fix lets the last `renew-gap` timer, which today only ends a hold on a track that delivered nothing, end a gap
    above the position too (4 files, 10 lines added). The track moves on at its lowest live held copy. Held copies went
    out 8.7 s after the gap with 14 held (0.5 s for all), 9.6 s with 60 (2.2 s), 22.9 s with 250 (9.1 s), on PostgreSQL;
    the last two only with the 2-a-second rate limit lifted. An ordinary message costs no statement more.
  - One timer covers a whole missing range, which can hold several gaps: 3 to 6 missing behind 7, then only 5 arrives.
    The timer must run again until its range is settled, or the track stays stuck. The trial ran it again at once after
    every answer that ended nothing; a lasting refusal would loop, so a build keeps a delay for those.
  - A gap a best-effort message revealed has no timer, and later at-least-once messages do not start one: 2 of 31 were
    delivered. The trial does not bound that.
  - Late messages are the price: one that arrives after the bound, within its lifetime, is refused where today it is
    delivered.
  - Telling the app needs a new optional field on the first copy after the gap (10 more files). Older decoders refuse an
    unknown field, so readers ship one release before a writer (D1140), and the server must refuse the field on a
    browser's own frame.
  - The write, which needs its own answer first: in `alm-inbound-admission`, in that store's transaction, the track's
    `ordering` and `delivered` rows, the `buffered` row and one `release-buffered` work row for each released copy, and a
    longer expiry on the `renew-gap` row; for telling, the field on the forwarded message's row in
    `alm-outbound-admission`.
  - The path of the write: a WebSocket message that reveals a gap arms the timer; the timer's work row, claimed by the
    inbound worker, writes in `PSqlAdmissionWorkBackend.write`. First guard: the written row whose key sorts first, at
    the revision read. When every held copy has expired, only the `ordering` and `delivered` rows are written. The
    telling field is written in a later transaction.
  - Through AppInbox, two writes would still be outside it: the longer expiry on the `renew-gap` row, and the field on
    the forwarded message's row. The option as asked did not say so.
  - Ten existing tests pin today's rule, and telling changes two more. D1174's test of a send that arrives late must then
    expect a told skip, since the server gives that send up before it arrives.
  - Telling stays silent when the first copy after the gap is not addressed to a recipient or every held copy has
    expired, and can name a message that was not meant for the recipient.
  - Turned down: moving the bound to the origin, with no server write (it freed only a track whose origin keeps
    sending); telling by naming the missing message as the predecessor (about 7 s later, and once it named a message
    never sent to that recipient); passing an old gap on a later arrival (needs a new stored field, and does not help
    when the origin stops).
  - The full design is `plans/active/alm-ws-ordered-hold-bound.md` at `a150999b` in #1243, with the measurements of R10
    and R18; red tests for a stopped origin and for two gaps in one range are at `fe781882`.
- Code and tests: "holds the copies behind it while the origin keeps sending" in
  `ws-queue-box-server-hop-order-loss.test.ts` and `ws-hop-order-loss.test.ts` (PostgreSQL) pins the limit; the guide
  and the API reference warn beside the option.
- Source: the maintainer's answer of 2026-12-22 to a question card of the orchestrating session, relayed by it; #1243.

### D1174

- Date: 2026-12-22
- Status: In force
- Other entries: answers D1159's second fault; amends D1129 (reopens its paused sender work for this fix only) and
  D1106 (the limit of 32 lower sends its text describes is gone). The refusal after a reconnect (`membership-fenced`) is
  a separate fault with its own work.
- Question, asked twice the same day; the second is in force. The first: "An older message can be lost behind newer values on an ordered WebSocket stream. Should that be fixed? If more than 32 newer values that replace each other are sent after a message that is still waiting, for example while the connection is down for 17 seconds, the older message can be lost when the newest goes out first. That happened in 2 of 48 runs with a random reconnect moment, and nobody is told. Reproduced in memory and on PostgreSQL. No app sends such a stream today."
- Options of the first: "Fix it in the browser (Recommended)": "The browser looks past 32 to the first message still
  waiting. 2 files, less code than today, no server write and no change to messages. With 60 values waiting, one send
  took 9.6 ms instead of 24.5 ms in a test database. It changes sender code that D1129 paused work on." "Keep the limit":
  "No code. The guide tells apps to put replaceable values on a stream of their own." Answer: "Fix it in the browser
  (Recommended)".
- The first question had two facts wrong, found when the fix ran in a real browser: its outage example is mostly not
  fixed, and the receiving app is told. After the second question the unordered loss was seen in one more run.
- The second question: "You chose to fix the lost older message on an ordered WebSocket stream in the browser. Two facts I gave you were wrong. Do you still want the fix? What holds: when a message is lost on the way, the fix works in real Chrome. All 35 messages arrived in order in 4 of 4 runs. Without it, only the first and last arrived. Wrong 1: my example, a connection down for 17 seconds, is mostly not fixed. After a real 18-second outage the browser sends the waiting messages before the server has let the player back into the room, so the server refuses them. The older message arrived in 1 of 6 runs with the fix. This also hit messages with no ordering at all (1 run). It is a separate fault, and I will have it investigated whatever you choose here. Wrong 2: I said nobody is told. The receiver's app is in fact told that messages were given up. Only the sender is not."
- Options of the second, in the order shown: "Keep the fix (Recommended)": "2 files, 57 fewer lines than today, no server
  write. It heals loss on the way, and outages once the player is back in the room (1 run each: with the fix the older
  message arrived, without it was lost)." "Drop it, state the limit": "No code. The guide tells apps to put values that
  replace each other on a stream of their own. No app sends such a stream today."
- Decision: the maintainer, 2026-12-22, relayed by the orchestrating session: "Keep the fix (Recommended)". The origin's
  walk to the send the server may still await has no limit of its own; a send of a key already read superseded costs its
  sent row alone.
- Reason, as the chosen option gives it: the option's own text above.
- What stays: values replaced before they were sent leave their sequences behind, so the receiving app is told `gave-up`
  for them and the newest value waited about 7 s at a real browser receiver, on `main` too.
- Code and tests: `readHighestAwaitedSeq` in `al-outbound-admission-reads.ts`, `isALOutboundCarrierSendAwaited`;
  `al-outbound-ws-leg-origin-record.test.ts`, `ws-queue-box-server-hop-order-loss.test.ts` and, on PostgreSQL,
  `ws-hop-order-loss.test.ts`.
- Source: the maintainer's two answers of 2026-12-22 to question cards of the orchestrating session, relayed by it; #1243.

### D1112

- Date: 2026-12-18
- Status: In force; amended by D1113
- Other entries: confirms D854
- Question: How do database deadlines affect the holder lease and loss detection?
- Options: “Derive it from lease + lapse margin + poll interval (126 seconds by default)” or
  “Add a separate configurable maximum and reject settings that exceed it”.
- Decision: “Implement both slices with a 20-second database deadline and a 120-second lease.”
  “Derive it from lease + lapse margin + poll interval (126 seconds by default)”.
  This replaces the 90 s R3 detection target. The 60 s drain test stays independent.
- Reason: A renewal blocked on PostgreSQL could fail while the process still held a valid lease.
  Keep the last confirmed local deadline during a confirmed database timeout. Verify expiry
  after locking and defer loss while a renewal can still commit. The configured detection
  window assumes a responsive database and timely polls.
- Code and tests: `apps/api-v1/src/db/postgres-operation-deadline.ts`,
  `packages/shared-server/rallar-system/client-state/connection-holder/ws-connection-holder-loss-bound.ts`,
  `apps/api-v1/test/db/api-v1-database-deadline.test.ts` and
  `packages/tests/shared-server/integration/postgres/rtc-topology-delivery-stream-lease.test.ts`.
- Source: Maintainer answers in the discussion of [PR #1201](https://github.com/intact-software-systems/ar-eye-hunter/pull/1201)
  and [PostgreSQL evidence](https://github.com/intact-software-systems/ar-eye-hunter/pull/1201#issuecomment-7854529743).

### D1113

- Date: 2026-12-19
- Status: In force; amended by D1114
- Other entries: amends D1112
- Question: Should the holder lease depend on an application database deadline?
- Options: not recorded
- Decision: “We need to Remove your timeout mechanism completely. Keep the lease configs.
  Investigate how to configure postgres sql transactional timeouts and leave read out for now.”
  Restore normal driver scheduling for reads and writes. Remove the special renewal retry
  for an aborted database operation. Keep the 120 s lease, local fence, expiry checks and
  derived 126 s default detection window. No new PostgreSQL setting is enabled.
- Reason, as measured in the PR: the adapter comparison failed the performance gate.
  Reserving a connection alone increased elapsed time in four local read trials.
- Code and tests: `apps/api-v1/src/db/postgres-sql-adapter.ts`,
  `apps/api-v1/test/db/postgres-sql-adapter.test.ts` and
  `packages/tests/shared-server/rallar-system/topology/replay/delivery/rtc-topology-delivery-stream-service.test.ts`.
- Source: [PR #1201](https://github.com/intact-software-systems/ar-eye-hunter/pull/1201#issuecomment-7855778948)
  and the maintainer's follow-up.

### D1114

- Date: 2026-12-19
- Status: In force; amended by D1115
- Other entries: amends D1113
- Question: How should the application pool limit long PostgreSQL statements?
- Options: a global default, a connection startup setting, or SET LOCAL in write transactions.
- Decision: “Let's do both recommendations.” Exercise expiration backlogs on disposable
  PostgreSQL and configure the application pool's statement_timeout at connection startup.
  The default is 20,000 ms per statement for reads and writes. The listener and migration
  settings remain independent. Keep normal pool scheduling and the 120 s lease.
- Reason, as measured in the PR: no individual statement was shown to need 20 s on Hetzner.
  Even at twice the observed table populations, each synthetic cleanup completed within
  10 s without contention. Lock waits can still exhaust the limit. PostgreSQL cancels
  the statement and the driver can reuse the connection after rollback.
- Code and tests: `apps/api-v1/src/db/api-v1-database-lifecycle.ts`,
  `apps/api-v1/resources/configuration/defaults-config.json` and
  `apps/api-v1/test/db/api-v1-query-planning.test.ts`.
- Source: [Hetzner investigation](https://github.com/intact-software-systems/ar-eye-hunter/pull/1201#issuecomment-7862763415)
  and [backlog and cancellation trials](https://github.com/intact-software-systems/ar-eye-hunter/pull/1201#issuecomment-7863484811).

### D1115

- Date: 2026-12-19
- Status: In force
- Other entries: amends D1114
- Question: What happens when a PostgreSQL renewal statement times out?
- Options: wait for the next scheduled heartbeat within the confirmed lease or fence immediately.
- Decision: “Keep the confirmed lease on statement timeout and retry on the next heartbeat.
  Preserve fencing on loss or expiry.” Warn once per timed-out renewal. Only a confirmed
  success moves the deadline. A refusal, an uncertain outcome or any other failure still fences.
  SQLSTATE 57014 also covers manual cancellation. Require ERROR severity and the exact
  PostgreSQL statement timeout message. Unrecognized messages fail closed.
- Reason, as measured in the PR: a 32 s lock triggered the health failure callback at 30 s
  despite a valid 120 s lease. A timeout cancelled the renewal without revoking the lease.
- Code and tests: `packages/shared-server/rallar-system/topology/replay/delivery/rtc-topology-delivery-stream-service.ts`,
  `packages/shared-server/rallar-system/topology/replay/delivery/rtc-topology-delivery-validation.ts`,
  `packages/tests/shared-server/rallar-system/topology/replay/delivery/rtc-topology-delivery-stream-service.test.ts`
  and `apps/api-v1/test/db/api-v1-query-planning.test.ts`.
- Source: [PostgreSQL reproduction and recovery in #1194](https://github.com/intact-software-systems/ar-eye-hunter/issues/1194#issuecomment-7863702654)
  and the maintainer's decision on [PR #1201](https://github.com/intact-software-systems/ar-eye-hunter/pull/1201).

### D1149

- Date: 2026-12-22
- Status: In force
- Other entries: amends D1137 (two of its stated consequences, the last addition below); D1132 (the
  lease the handover relies on when no release arrives); D1153 (the general rule for a NOTIFY that
  writes no row).
- Question: as the coordinating session showed it on a question card: "#1229's ownership view needs a
  notice between API processes when a session reconnects on another process. May it be a PostgreSQL
  NOTIFY issued from the WebSocket connect path after the connect's AppInbox commit, and from the
  predecessor when it has closed its socket? It writes no row: NOTIFY inserts, updates and deletes
  nothing, and check:direct-writes does not see it. I still ask because it is a database statement on
  an incoming path outside AppInbox and the rule says "database write on an incoming path". Measured
  on PostgreSQL 16 with three API processes, 25 superseding reconnects per run. Two existing NOTIFYs
  on incoming paths (the RTC signal relay and the live publication) are recorded nowhere; that they
  exist is not offered as a reason."
- Options, word for word, in the order shown:
  - "NOTIFY only (Recommended)": "2 statements per superseding reconnect, no transaction, no row. Old
    socket closed at median 2-3 ms, release received at median 3-4 ms (max 6-20). A lost notice is
    covered by re-publishing the claim until answered and by the lease lapse; lost or reordered
    notices not yet tested."
  - "Outbox rows in AppInbox": "Claim row in the connect's AppInbox transaction, release row in the
    disconnect mutation. 7-8 statements; closed at median 6-7 ms, release at median 45-47 ms (max
    55-64). It still ends in a NOTIFY for the cross-process leg, as WS outbox rows do today."
  - "Neither now": "Wait for the later slice that builds server-to-server links. The view, and the
    stale-socket and simultaneous-reconnect proofs it turns green, wait with it."
- Decision: the maintainer, 2026-12-22: "NOTIFY only (Recommended)". It covers the claim and release
  notices only. Worded by the coordinating session, not said by the maintainer: lost and reordered
  notices are tested before the view is called done.
- Reason, as the chosen option gives it: the option's own text above.
- Added by the implementing session, not said by the maintainer and not asked of him:
  - The claim goes to every other process that holds a record of the session, not only to the direct
    predecessor the question speaks of. A model of three processes showed two owners otherwise: the
    direct predecessor can close, or never open its socket, while an older one is still open elsewhere.
  - A claim says whether its own connection is open. An older socket is closed as `connection-replaced`,
    after which a browser stays away, only for a newer one that is counted open; otherwise with `1012`
    `replacement-not-open`, after which it reconnects. A claim counts its connection open while its socket
    is. The session row counts one open from its commit, and one of a dead process until its lease lapses:
    then both tabs of a session can end up disconnected, stated in `docs/rallar-alm-limits.md`.
  - Where no notice arrives, reads end the handover and nothing is written: the claimant stops awaiting
    a connection whose holder record is gone, and every 15 s each process closes a socket whose session
    row names a newer WebSocket connection. The lease stays the bound for a killed or frozen process
    (D1132).
  - Two consequences stated in D1137 no longer hold. On two processes the older socket of a session is
    closed, as above. And an older connect whose socket is late is refused with `409` wherever its
    process knows of the newer connection, not only while that one is open there. A process knows of
    one it stored itself, one whose claim it heard, and one it read at its comparison with the database
    every 15 s. It remembers the newest number for 120 s after it stored it, last held or claimed for
    it, or last heard or read of it, and refuses a connect that began longer ago. So where the newer connection has
    already closed, the older socket no longer opens. A browser's first connect that is refused is not
    retried, and the session then has no connected tab until an application connects again; a refused
    reconnect asks for a new ticket and connects. Stated in `docs/rallar-alm-limits.md`.
- Code and tests: `packages/shared-server/rallar-system/websocket/session-route/`,
  `packages/shared-server/rallar-system/client-state/connection-holder/`,
  `apps/api-v1/src/composition/create-api-v1-session-route-handover.ts`,
  `apps/api-v1/src/db/create-postgres-session-route-notice-transport.ts`,
  `apps/api-v1/src/routes/ws-routes.ts`;
  `packages/tests/shared-server/rallar-system/websocket/session-route/`,
  `packages/tests/shared-server/integration/postgres/ws-session-holder-records.test.ts`,
  `packages/shared-test/black-box-runner/cluster-proofs/session-ownership/`.
- Source: the maintainer's answer of 2026-12-22 to a question card of the coordinating session,
  relayed by it; #1229.

### D1254

- Date: 2026-12-23
- Status: In force
- Other entries: amends D1132 (its second answer: the accepted hold of about two minutes becomes no hold; its first
  answer, that fencing relies on the existing lease, stands and is what the drop below reads) and D1122 (for these
  messages a process no longer fails closed on every uncertainty, and the new connection is served before the old
  process has acknowledged or its lease has lapsed; the rest of D1122 stands); D1149 (the comparison every 15 s that
  bounds the stated cost); D1137 (the order that makes a connection the newest).
- Question: asked in the live delivery orchestrating session. "When a player reconnects on another server, the new
  server does not know for a while whether the old one has stopped. What should happen to a connection signal for that
  player in that time?" The whole question, with its figures and options, is quoted below.
- Options: A, "Drop while uncertain (the plan's rule, D1132)"; B, "Deliver to the newest connection on this server; drop
  only when this server's own lease is no longer valid (recommended)"; C, "Keep today's database read for every
  signal". Their text is quoted below.
- Decision: the maintainer: "yes, deliver to the newest connection, continue". That is option B.
- Reason, as the question gives it: "I recommend B because removing the read is the purpose of the slice, and the window
  is the stated bound #1300 already carries."
- The rule, as worded by the session and not said by the maintainer:
  - A process writes a message to the session's newest connection it holds when its view answers `here`, and also when
    the view answers `uncertain` only because other holders are still awaited while this process's own lease is valid.
    As built, the view names the two causes: `awaiting-holders` and `lease-lapsed`, and no longer answers `uncertain`.
  - It writes nothing when its own lease is not valid, and publishes nothing for that session either.
  - When the view answers `elsewhere`, or the process has no open socket of the session, the sender's process publishes
    the message and a process that receives the publication does nothing.
  - No database read decides any of this.
- What the code on `main` had for it before #1229, read at `45701c351`:
  - `SessionRouteView.resolveRoute`
    (`packages/shared-server/rallar-system/websocket/session-route/session-route-view.ts:193`) answers `elsewhere` for
    a connection that is not the one this process claims for, `here` when no holder is awaited and the lease is valid,
    and otherwise `uncertain`, without saying which of the two made it so (`:198`). The rule needs that cause.
  - "Its own lease is valid" is `isOwnLeaseValid` (`session-route-view.ts:20`): the topology delivery stream lease
    D1132 relies on (`apps/api-v1/src/composition/create-api-v1-runtime.ts:332`), and always true where no other
    process exists (`apps/api-v1/src/composition/create-api-v1-session-route-handover.ts:31`).
  - No delivery asks the view. The relay writes to the socket here and then reads the session's row
    (`packages/shared-server/rallar-system/communication/install-rtc-signaling-ws-topic.ts:176`). The server's own
    unicast does the same (`packages/shared-server/rallar-system/websocket/router/publish-rallar-server-live-ws-notice.ts:116`,
    `:159`). A process that receives a publication writes to any open, authorised socket of the session
    (`apps/api-v1/src/services/filter-eligible-live-ws-session-ids.ts:55`).
- Stated by the session, not said by the maintainer:
  - The two checks the question names as not covered were run before the rule was built: a server frozen past its
    two-minute lease and resumed under B, and the twelve existing proof scenarios under today's read and under B. Their
    result is below.
  - The cost the question states is a limit, written on `docs/rallar-alm-limits.md` when the rule is built: a sender on
    a process that has not heard of the reconnect reaches only the old connection until that process notices. Measured
    3 to 8 s; the bound is about 15 s, the comparison with the database every 15 s that #1300 added
    (`RECONCILIATION_INTERVAL_MS`,
    `packages/shared-server/rallar-system/websocket/session-route/start-newer-ws-connection-reconciliation.ts:17`).
  - Where the figures come from: an experiment that is never merged, branch
    `claude/live-delivery-route-rule-experiment-never-merge`, commit `b2afd7403`, cut from #1300's branch one commit of
    documents and comments before the head that was merged. One environment variable, `ROUTE_RULE=today|drop|newest`,
    chose the rule: `today` is the first column, `drop` is A, `newest` is B, and C is `today` in the scenario of the
    sender that never heard. 57 runs on one 4-core container, PostgreSQL 16, three API processes. The artifacts are kept
    outside the repository, and none of it is a test.
  - The "drop" figures of 111 to 121 s with the old server frozen or killed come from runs that sent a batch again
    every 250 ms.
  - The runs exercised two of the places that write such a message: the relay on the sender's process and the
    subscriber on a process that receives the publication. The experiment also built the rule into the server's own
    unicast, and no scenario exercised it there.
- The two checks, and a third, run on the experiment branch at `d84194781` (the same container; artifacts outside the
  repository; none of it a test):
  - A process frozen past its lease (129.7 s) and resumed, 10 sessions a run, 5 runs under B and 4 under today's read:
    0 signal frames and 0 frames of any kind on the old socket after the resume; signals from another process reached
    the new connection only, 50 of 50 in every phase.
  - B's own drop fired 0 times in those runs. On resume the process finds its lease lost by its own clock
    (`#fenceAtLeaseDeadline`,
    `packages/shared-server/rallar-system/topology/replay/delivery/rtc-topology-delivery-stream-service.ts:232`) and
    closes its sockets with `1012 rtc-topology-delivery-lease-lost`
    (`apps/api-v1/src/runtime/serve-api-application.ts:116`) before it reads a frame or a notice: the old socket closed
    16 to 51 ms after the resume. The refusal is therefore a second line behind the fence that no cluster run reaches.
    It is kept, as the ruling words it, and held by unit tests at the view and at each place that writes.
  - A sender connected to the resumed process lost what it sent, 100 of 100 signals, the same under today's read.
    `docs/rallar-alm-limits.md` states it.
  - The twelve session ownership scenarios, the whole proof: 1 run under today's read and 3 under B. All passed, with no
    violation, no setup failure, the same two "part not exercised" lines in all four, and 0 drops.
  - The server's own unicast, a CRDT catch-up answer: 10 sessions, 2 runs a cell, asked on the new socket as it opened
    and about 1 s later. Answered 20 of 20 on the new socket under today's read and under B, with the old holder healthy
    and frozen, and 0 on the old socket. Under A with a frozen holder, 0 of 20.
- Built in #1229:
  - `SessionRouteView.resolveRoute` answers `here`, `elsewhere`, `awaiting-holders` or `lease-lapsed`; a lapsed lease
    wins over an awaited holder.
  - One decision, `SessionRouteHandover.decideDelivery` (`write`, `refuse`, `not-here`;
    `packages/shared-server/rallar-system/websocket/session-route/session-route-delivery.ts`), asked by the four
    places that write a unicast: the RTC signal relay (`install-rtc-signaling-ws-topic.ts`), the server's own unicast
    and the local copy of a client's unicast (`publishUnicastLiveWsNotice` in
    `publish-rallar-server-live-ws-notice.ts`), and the subscriber of a published unicast
    (`filter-eligible-live-ws-session-ids.ts`).
  - A client's unicast still publishes its notice before the local write, as before; only the local write follows the
    decision, and a refused one publishes nothing. Room, principal and broad audiences are outside the ruling and do
    not ask the route.
  - A refusal is counted: WS delivery diagnostic `unicast-refused-lease-lapsed`, read as
    `wsUnicastRefusedLeaseLapsedCount` in the group formation metrics of the admin realtime read.
  - Deleted: `readAuthorisedWsConnectionCurrentness`, `createCurrentAuthorisedWsConnectionReader`, the router option
    `readConnectionCurrentness`, the relay's `currentnessMs` stage and the trace summary's `localGenerationReads`.
  - No row is written, no stored field is added, and the direct-write registry is unchanged.
- Corrected after a review of #1229 at `c15920074`, stated by the session and not said by the maintainer:
  - "Nothing on both" in option B's text holds where it was measured: with the old process healthy and told, frozen,
    killed or resumed. It does not hold while a healthy old process has not heard of the reconnect and the sender is on
    a third process: that process publishes, the new connection's process writes it there, and the old process, which
    still holds the newest connection it knows of, writes its old socket too. In a test of three processes one signal
    reached both sockets from one publication (`rtc-signaling-cluster-delivery.test.ts`, "reaches both sockets from a
    third process…"). The same happened on `main` before the rule, and it lasts as long as the window of the sender on
    the old process: 15 s at most. The Carriers entry of `docs/rallar-alm-limits.md` states both.
  - The second bullet of the rule covers a connection the process holds. For a session it holds no open socket of, the
    third bullet applies whatever its lease: it publishes, counts nothing, and the process that holds the connection
    decides for itself (`session-route-delivery.test.ts`; the same test of three processes).
  - "The four places" are those that write a live unicast. A stored unicast sent from the outbox
    (`queue-box-pub-sub-bridge.ts`), the router's NACK to a sender (`rallar-server-ws-router.ts`), a view resync and
    topology replay write to one session's socket and do not ask the route; the ruling's question was about a
    connection signal, and they are as on `main`.
  - A client's unicast asks the route twice: before its notice, to know whether anything is published, and again at
    the local write, because the answer can change while the notice is published. A probe showed the first answer
    alone wrote after a lapse.
  - The refusal counter counts a unicast not written to a held connection. At the subscriber of another process's
    publication that unicast was published, by that other process.
  - #1291 (D1154) merged first and extends the same `lost-notices` scenario. The two run one after the other in the
    window before the old process closes the socket: the renames through that process with the two others paused,
    then the second sender on it until the close. Three runs of the combined scenario on a trial branch before #1291
    merged (`e4a02d26b`), and four after the merge of `main` (two alone, one in the short set, one in the whole proof):
    in each, 12 of 12 rows sent by the old process and none written to its socket, 6 of 6 renames on the new one,
    35 of 35 unheard signals on the old socket only, and a whole batch afterwards from each sender. The close came
    13.6 to 13.7 s after the handover in the trial's three and 13.9 to 14.1 s in the four after the merge.
  - The black-box pool harness's mode for the deleted read went too: `RALLAR_BLACK_BOX_RTC_RESERVE`, the SQL matcher,
    the `generationRead` and `reserved` query fields, the `localShared` and `localReserved` routes and the
    notice-contention test. The hand-run full-stack signaling spec lost its assertions on them and was not run.
- Code and tests: `session-route-delivery.test.ts`, `session-route-view.test.ts`,
  `rtc-signaling-cluster-delivery.test.ts`, `rtc-signaling-relay-copy-handed-again.test.ts`,
  `rallar-server-ws-live-publication.test.ts`, `apps/api-v1/test/services/filter-eligible-live-ws-session-ids.test.ts`;
  the `lost-notices`, `delayed-close` and `pause-past-expiry` scenarios of the session ownership proof.
  `plans/active/live-delivery.md`.
- Source: the maintainer's answer of 2026-12-23 in the live delivery orchestrating session; #1229.

> When a player reconnects on another server, the new server does not know for a while whether the old one has stopped.
> What should happen to a connection signal for that player in that time?
>
> Each figure is from 30 sessions for each rule and scenario, three passes of 10. Times are from the new connection
> opening to the first complete batch of 5 signals on it: lowest, median, highest.
>
> | The old server is | Today (database read) | A: drop while uncertain | B: deliver to the newest connection |
> | ----------------- | --------------------- | ----------------------- | ----------------------------------- |
> | healthy           | 51 / 79 / 131 ms      | 101 / 162 / 414 ms      | 51 / 128 / 264 ms                   |
> | frozen            | 50 / 76 / 160 ms      | 111 to 113 s            | 51 / 76 / 135 ms                    |
> | killed            | 51 / 76 / 105 ms      | 119 to 121 s            | 51 / 78 / 138 ms                    |
>
> A. Drop while uncertain (the plan's rule, D1132)
>
> - With the old server frozen or killed, no signal reached the player for about two minutes after reconnecting.
> - With the old server frozen for 2 s and then resumed, all 150 signals sent during the freeze were lost, and 37 of 150
>   sent at the resume.
> - What the drop is meant to prevent did not happen once without it: 0 signals reached the old connection under
>   today's rule or under B, in the healthy, frozen, killed and resumed cases.
>
> B. Deliver to the newest connection on this server; drop only when this server's own lease is no longer valid
> (recommended)
>
> - Matched today in all four cases: nothing lost, nothing on the old connection, nothing on both.
> - One measured cost, which A shares: a sender on a server that never heard of the reconnect has its signals written
>   only to the old connection until that server notices by itself. That took 3 to 8 s in these runs and can take about
>   15 s. All 855 such signals went to the old connection only.
>
> C. Keep today's database read for every signal
>
> - The only rule under which that sender still reached the new connection: 924 of 935 arrived on both connections, 11
>   on the new one only.
> - It keeps the read that slice 1 exists to remove. These runs did not measure what the read costs.
>
> Where the figures point: clearly to B over A. Between B and C they do not decide by themselves: it is one database
> read for every signal against a window of up to about 15 s that only opens when a server has lost its notices. I
> recommend B because removing the read is the purpose of the slice, and the window is the stated bound #1300 already
> carries.
>
> Not covered by these runs
>
> - B's own drop condition never fired: no run froze a server past its two-minute lease and resumed it under B.
> - The twelve existing proof scenarios were not run under A or B.
>
> If you choose B, I run both of those before building it, and come back if either shows a signal on a connection the
> player left. B changes D1132's accepted two-minute hold into no hold, so it is recorded as a new decision that amends
> D1132.
>
> Answered: "yes, deliver to the newest connection, continue"

### D1116

- Date: 2026-12-19
- Status: In force
- Other entries: decision 5 of `plans/active/alm-v1-production-readiness.md` (2026-11-27); C1-Q1 (2026-12-09, #1144).
- Question: how an open tab is told to reload (C1) and how the upgrade rule is rehearsed (G5). Five questions, each
  put on its own. C1-Q2 and C1-Q3, named in #1144's follow-up, have no recorded wording or answer, so they were asked
  fresh as Q1 to Q3.
- Options and decision, per question:
  - Q1, which server build counts as "the platform changed under this page": "A. A server build different from the
    page's and committed later (Recommended)", "B. Any server build different from the page's, rollbacks included",
    "C. A server build different from the first one this page saw". Answer: "Server build is newer (Recommended)"
    (A). A build of `null`, on either side, never signals.
  - Q2, what happens when the page learns it is out of date: "A. The platform states a signal on a public port, once
    per server build, and the app decides when to reload; ALM keeps running meanwhile (Recommended)", "B. The
    platform reloads the page itself", "C. A signal as in A, and the platform refuses new ALM sends ('superseded')
    until the reload". Answer: "Signal the app (Recommended)" (A). The platform's own apps reload on it at a safe
    point.
  - Q3, how a page knows its own build: "A. Each app's build bakes in the build at build time, as a Vite define of
    the same two values the API is given (`RALLAR_BUILD_ID`, `RALLAR_BUILD_COMMITTED_AT_EPOCH_MS`) (Recommended)",
    "B. The build writes a static build.json beside the page, and the page fetches it at startup", "C. No page
    build". Answer: "Baked in at build time (Recommended)" (A): all six apps and both deploy paths (`deploy.yml` and
    the Hetzner rollout); a local build bakes in nothing.
  - Q4, what an open page does when a tab of another build empties its ALM database under it: "A. Answer it as a
    storage failure with a new cause 'superseded', stated failing on the storage port, and raise the same reload
    signal as Q2 with the reason 'storage-reclaimed' (Recommended)", "B. Only the storage failure value, cause
    'superseded', with no reload signal", "C. Keep it thrown and document it". Answer: "Storage failure plus reload
    signal (Recommended)" (A).
  - Q5, how the rule is rehearsed once, and when: "A. Locally, scripted, after C1-b is on main, with a hosted
    observation at the maintainer's next real deploy (Recommended)", "B. Hosted only", "C. Locally, in this pull
    request, with both builds cut from this branch". Answer: "Local script after merge, then hosted row
    (Recommended)" (A). The rehearsal is a follow-up pull request, not #1205.
  - Q6, asked after Q2, when the platform's own apps reload: the question put, word for word: "Tab signal
    (#1205): when the platform tells one of our own apps that the server is newer, when should the app reload? Your
    earlier ruling was 'Signal the app', with the platform's own apps reloading at a safe point; this settles what
    'safe point' means per app. A reload at the wrong moment drops a player out of a live match or breaks a recipe
    run. The builder mapped the safe points from the code: AR Eye when no match is active and the page is not the
    director; Relic in the lobby, when finished, or after this player's turn is submitted; Dropworks and Grumpy Town
    when a round is finished or the lobby is settled; the black-box operator page when nothing is being saved.
    Black-box agent pages and headless agents are unsafe while connected to a run: they hold the run's progress in
    memory, so a reload loses or duplicates evidence, and a server rollout would reload the whole fleet
    mid-recipe." Options: "Reload at the next safe point; agents never (Recommended)" (each game and the operator
    page reload by themselves at their next safe point; black-box agent pages and headless agents never reload by
    themselves: they record the signal in their run evidence and are restarted between runs; one safe-point check
    and one test per app; agents stay on the old build until a run ends), "Show a notice, reload on click", "Reload
    at once everywhere". Answer: "Reload at the next safe point; agents never (Recommended)".
  - Q7, asked after Q6's review, the question put, word for word: "Tab signal (#1205), AR Eye safe point: should the
    director's page also reload when no match is running? The mapped rule was 'no match active and this page is not
    the director'. Review found that every AR Eye room appoints a director automatically within 750 ms, so one page
    per room, and every player alone in a room, would never reload while it stays in the room. When no match is
    running the director holds nothing a reload loses: the room appoints another director within about a second and
    the reloaded page rejoins." Options: "Director reloads too between matches (Recommended)", "Director never reloads
    in the room". Answer: "Director reloads too between matches (Recommended)".
  - Builder's note on Q7, not a maintainer ruling (2026-12-19): the question's premise "the room appoints another
    director within about a second" is not what the code does. A page attempts its automatic appointment only when its
    connection or room changes (`useArenaAutomaticAppointment`, removed for Q9, in
    `apps/ar-eye-hunter-v1/src/game/arena-runtime/actions/use-arena-session-actions.ts`), so the other pages in the
    room do not appoint while the director's page reloads; the reloaded page, its connection and room new, appoints
    itself again. The room has no running director while that page is away. Between matches the director still holds
    the room's completed match, the one its players' result shows; the follow-up question on the director's reload at a
    completed match is Q9.
  - Q8, asked after Q6's review, the question put, word for word: "Tab signal (#1205), the result screen: when a
    match ends, should a page that holds a reload signal reload at once? The mapped rule counted 'finished' as a safe
    point in Relic, Grumpy Town and Dropworks, and 'no match active' in AR Eye. Review found that this reloads the
    page at the moment the match ends, taking the winner overlay and the rematch controls away before the player has
    seen the result." Options: "Reload once the player leaves the result (Recommended)" (safe once the player
    dismisses the result, starts a rematch or returns to the lobby; each app's check reads one more state it already
    has; a player who leaves the result open stays on the old build until they act), "Reload when the match ends".
    Answer: "Reload once the player leaves the result (Recommended)".
  - Q9, asked after the Q7 note, the question put, word for word: "Tab signal (#1205), AR Eye director, asked again
    because my earlier premise was wrong: a signalled director that reloads wipes the result and the rematch roster for
    the whole room, because it alone holds the arena state and nobody takes over. What should the director do when it
    holds a reload signal?" Answer: "Hand over first, then reload (Recommended)" (other pages retry the appointment
    when the director goes stale; a signalled director releases its appointment, waits until a peer holding the state
    is elected, then reloads; makes the earlier ruling true and also closes main's existing gap when a director's tab
    closes; a change to AR Eye's director election with new tests, in this PR; the wipe is proven in a test first). The
    corrected premise: the director holds the room's finished match, and no page replaces a director that goes away.
  - Q10, asked after Q9, the question put, word for word: "Tab signal (#1205), AR Eye director hand-over: a member
    cannot take the director role while the owner director is still in the room, so the ruled hand-over needs more
    than app code. How should the owner director hand over before it reloads?" Options: "Use room director succession
    (Recommended)" (the mechanism Dropworks and Grumpy Town already use: the director appoints the elected peer
    atomically, waits for that peer's heartbeat and a snapshot as new as its own, then reloads; a closed tab is covered
    by the server's recorded loss; cost: the succession helper moves from the Dropworks app into shared-web (a
    platform change, to avoid a copy); AR Eye casual rooms switch to succession; series and tournament rooms refuse
    succession, so their director stays on the old build while the room plays), "App only: hand over when someone is
    eligible", "Change the server rule", "App only now; succession as its own PR". Answer: "Use room director
    succession (Recommended)".
- Builder's calls inside Q9 and Q10, not maintainer rulings (2026-12-19, by agreement with the coordinating session):
  - The hand-over runs at the director's "Play again" while the page holds a signal it has not reloaded on. The
    successor must show it holds the room's completed match before it is appointed: the director publishes an offer
    event naming only the offer (`director-hand-over-offer`), every player page answers with an intent naming the offer
    and carrying the arena it holds, or none (`player-hand-over-answer`, accepted only from its own session,
    `arena-director-offer-answers.ts`; a page that answers again replaces its answer), and the director appoints, among
    the pages holding its match at its revision or newer, the session the election ranks first, else the one holding
    the highest revision, then the first session in order, so the order the answers arrived in decides nothing
    (`resolveNewestArenaAnswer`). The director publishes the offer again each second until the answers settle it, so
    one lost offer does not keep the room (`offer-arena-director-state.ts`). A capability report cannot prove this: it
    is keyed by session, and a session's report from before its own reload stays counted. Without an answer the
    director keeps the room. It then reloads once that session's heartbeat names it the fresh director and a snapshot
    of the same match, at least as new as the one it held, has reached the page after the appointment. It asks the
    successor for that snapshot once its heartbeat arrives, and again at its next read if the request was not sent. A
    page that holds its arena back as it starts to direct (the recovery below) offers the room only once that ends
    (`ArenaDirectorStateRecovery.waitForRelease`), with the arena it took: a page has one open offer, and an offer
    opened during the recovery's would end it, which would then read no answers, wait its full window and take
    nothing. The rules that keep the room are read again after that wait, and the wait counts within the 20 s bound
    below.
  - The whole hand-over, the answer included, is bounded at 20 s, two of AR Eye's 10 s heartbeat TTLs
    (`DEFAULT_RALLAR_GAME_HEARTBEAT_TTL_MS`, `packages/shared-web/game/match.ts`); the successor's first heartbeat and
    its snapshot each arrive within one. A successor that does not catch up in time leaves the director to appoint
    itself again, keep the room, stay on its build and send its confirmation. A director whose own appointment back
    the room refuses has been replaced (`superseded`): it stays on its build and confirms, as does a director whose
    hand-over failed; only a released room reloads, and a director whose player leaves the result ends the hand-over
    (its signal aborts) and sends nothing more. The succession runtime answers a refused command as a value
    (`Either`, with the room it read back), not by throwing.
  - A player page holding a completed match refuses a director snapshot that would take it away: one without a match,
    or one of the same match at an older revision (`isArenaSnapshotBehindCompletedMatch`,
    `packages/ar-eye-hunter/arena-match.ts`), as a director that reloaded without the room's state would publish. A
    rematch starts a new match id at a newer revision, so it applies.
  - A director alone in its room reloads at once, as before. A series occurrence's director keeps the room and stays on
    its build, since the server refuses succession there (`computeGroupDirectorAppointment`: "Use the series
    occurrence host offer to hand over play."); so does a director that is not the room's owner or admin, which the
    succession rule does not let appoint another session. A tournament match has no browser director: AR Eye starts no
    match runtime outside casual mode (`roomId: casual ? state.roomId : undefined` in `use-rallar-arena.ts`).
  - A room takes succession at its first hand-over, not when it opens: an appointment by succession in a room without
    one inherits the server's 5 s default heartbeat TTL, half of AR Eye's 10 s, which heartbeats each half TTL, so its
    director would turn stale between heartbeats. Configuring first keeps the room's own appointment and its 10 s TTL;
    the moved helper's tests state that. Its policy is the one Dropworks used, now one shared default beside the
    runtime (`PLAYER_HOSTED_ROOM_DIRECTOR_POLICY`: 5 s reconnect window, 2 s deputy window, no deputy), which both
    apps use.
  - The appointment is attempted again from the 1 s director status poll while the room's presence does not hold its
    appointed session (`arena-director-away-watch.ts`), not merely while the director's heartbeat is stale: a page that cannot
    place the server's time reads every director as inactive, and such a page attempts nothing. A closed director tab
    therefore leaves the room without a director until its session leaves the room's presence, when its socket closes
    or its presence lease expires (`computeGroupPresenceSummary`), and one read after that; the one-shot rule at
    connection and room change is gone. The check is made again right before the attempt. Attempts that the room
    refuses or that elect another page back off from 1 s, doubling to 8 s; a page reports its capability again only
    once half of the election's capability TTL has passed, unless its player asks. Outside casual mode, where AR Eye
    starts no match runtime, nothing is attempted. A page attempts nothing at start while another session in the room's
    presence is appointed, since an owner or admin may appoint over a live director. A room's own record picks the
    rule: a room with a succession record is claimed by the shared succession rule (`refresh`, which claims a lost seat
    as a player once its reconnect window has passed after the server's recorded loss), since the server refuses the
    old appointment there; a page that holds none of the room's state reads that window one more reconnect window
    later, so a page holding the match claims first and a page holding none still claims in the end. An owner's or
    admin's "Appoint this SPA" in a room on succession appoints its own session by the succession rule. Any other room
    is taken by the elected appointment, as before; there an elected page need not hold the match, and the snapshot
    refusal above keeps the match on the pages that do.
  - A page that becomes the room's fresh director by any of those paths (the elected appointment, an owner's "Appoint
    this SPA", a succession claim, or the hand-over itself) asks the room for its arena before it publishes one: it
    makes the same offer, and holds back its scene's snapshots (`publishCurrentArenaSnapshot`, which the scene calls
    each frame), its relay's snapshot and its answer to a sync request (`ArenaDirectorStateRecovery.holds`,
    `arena-director-state-recovery.ts`). The highest revision of the room's arena wins: the arena's revision is one
    counter across its matches (`startArenaMatch` and the rematch's `startPreparedArenaMatch` each take the next one),
    so a player's rematch at revision 51 is ahead of the completed match a director holds at 50, and a free-play arena
    (scores and pickups, no match) at a higher revision is ahead of one that holds no match either; an arena without a
    match is never ahead of one that holds a match, since an arena that started a match never holds none again
    (`isArenaSnapshotAhead`, `packages/ar-eye-hunter/arena-match.ts`). Among the answers it takes the highest
    revision, answers at the same revision resolving to the first answering session in order, so their arrival order
    decides nothing (`resolveNewestArenaAnswer`). Without that, a director without the room's state splits the
    room: its players refuse its snapshot without the match, and it refuses their ready and "Play again" commands as
    against a stale preparation. The wait ends once every other player the room's presence names at that read
    answered, so a player that leaves the room meanwhile is not waited for, else after one reconnect window (5 s,
    `PLAYER_HOSTED_ROOM_DIRECTOR_POLICY`), and the page then publishes the arena it holds, reliably; that is also the
    snapshot a hand-over's predecessor waits for. Its scene publishes again on the next frame, from the arena it took.
  - During the wait the page also defers the intents that move its arena on (`acceptArenaStateIntent` in
    `acceptance/accept-arena-match-intent.ts`): a rematch command, a player hit, a pickup and its own match start,
    since each takes the arena's next revision and could make the arena it held win over the newer one its players
    answer with. It judges each once the wait ends and it has published the arena it took, against that arena, by the
    intent's own rules, and only while it still directs the room (`ArenaDirectorStateRecovery.waitForRelease`); the
    intent's delivery does not wait, since the answers that end the wait can arrive behind it. So a rematch command is
    accepted or refused against the room's newest match, and its player need not confirm again; a pickup touched during
    the wait is taken then, where a dropped one was lost to its player, whose page does not send it again while the
    pickup stays in the arena (`detectLocalPickup`, `sentPickupIds`), and held from other players for the 4 s claim TTL
    (`PICKUP_CLAIM_TTL_MS`); a hit is refused as stale when it waited more than 1.5 s after it was sent
    (`resolvePlayerHitIntent`), and its player fires again. A shot, which moves no arena state, is relayed as before.
    A limit: an intent deferred by a page that stops directing during the wait is dropped, not passed on to the room's
    next director. A rematch command's player confirms again and a hit's player fires again, but a pickup is then lost
    to its player, whose page does not send it again while the pickup stays in the arena. That takes a change of
    director inside a wait of at most 5 s, and loses only a pickup touched during that wait.
  - Any current player of the room can now supply the arena a new director adopts: the director takes an answer from
    the session that sent it and names itself in it (an answer naming another session is not counted), and trusts the
    arena in it as its players' own. That is the player-hosted trust model of a casual room, where the director is
    itself a player's page; a tournament room has no browser director and makes no offer.
  - A director in the room's presence whose heartbeat is not fresh is away once this page has read it stale for one
    more heartbeat TTL (`arena-director-away-watch.ts`), so a hung director page is replaced; the check stands behind
    the clock-window guard above, so a page that cannot place the server's time still attempts nothing. The grace
    counts only while this page's own socket is open (`rallar.ws.status().isOpen`), since a director's heartbeats
    reach its players on the socket first (`sendHeartbeat`, `bestEffortFirst: 'ws'`), and a page whose socket is down
    reads every director as silent; once it reopens, the grace counts again from its next stale read. A socket that
    reads open but delivers nothing is not detected by this check. An automatic
    attempt that throws, as a network error does, backs off as a refused one does.
  - The page learns whether it holds a signal it has not reloaded on from `PageReloadAtSafePoint.isSignalled()`, the
    same condition `reloadIfSignalled()` acts on: `rallar.pageReload.state()` names a page stale even when its tab
    remembers that signal and does not reload, and the signal is stated once, to the subscribers present then.
  - The succession helper has one home, `packages/shared-web/game/director/room-director-succession-runtime.ts`
    (`RoomDirectorSuccessionRuntime`, moved from Dropworks' `workshop-succession.ts`), imported by path outside
    `rallar.ts`; its policy is now an input. Grumpy Town keeps its own use: it already calls the shared resolver
    (`resolveRoomDirectorSuccessionCommand`) with its own candidates and presence policy, so it holds no copy.
- Builder's calls inside Q8, not maintainer rulings (2026-12-19, by agreement with the coordinating session): a
  rematch must not reload its page into a match that is starting, so each app reloads before its rematch begins or
  waits for its next break, as its code allows. AR Eye's next match starts from the result with no break, so a
  signalled page reloads at its player's "Play again", before the confirmation is sent, and shows the result again on
  the new build while the room's arena state holds the completed match, which its director holds; whether the
  director's own page should reload there is Q9. Its result also ends when its
  player returns to the tournament bracket or leaves the arena; the tab's `sessionStorage` remembers the outcome its
  player returned from, so a page that reloads at the bracket does not show that result again, while a later one
  shows. Relic's rematch starts its first round at once, so a page waits for its next break, this hunter's submitted
  plan (Q6). Grumpy Town's rematch opens a lobby, a break before the next round, where a director also waits while a
  write of the guest round clock is in flight, the close of the ended round's clock included, or while the clock names
  the lobby's own match, which a start writes before its round is committed; it does not wait for a close that
  failed. Dropworks has no lobby: a seat leaves the result when its host opens the
  next attempt, and a signalled seat reloads at that attempt's first showing, before it holds a stroke or a ready
  vote of the seat's. A page that holds the signal only after that moment waits for the next one.
- Provisional (awaiting ruling), inside Q8, 2026-12-20: which reload of the tournament bracket hides the result its
  player left. The ar-eye-tournaments lane of run 50571076586 failed at `tournament-journey.ts:137`: after a return to
  the bracket and a reload, the journey waits 15 s for the final's result, which the remembered outcome hid; on `main`
  it shows again after a reload. The question as put to the maintainer's relay: "After a player returns to the bracket
  and the page reloads, should the result show again?" Options:
  1. "Only stay quiet after an automatic upgrade reload (Recommended)".
  2. "Never show it again after any reload".
  3. "Always show it again, as on main".

  Answer: option 1, decided overnight under the maintainer's standing instruction of 2026-12-20 ("Choose evidence first
  if the recommended option is a hand-wave opinion by an agent. Then choose recommended options through the night."),
  by the analysis session, not the maintainer's own pick. Built: quiet after an automatic reload whether the signal came
  before or after the return; shown again after a reload by hand. The page decides at the reload, not at the return, since a signal can come after the return while the player waits
  at the bracket, and the page then reloads at once. `PageReloadAtSafePoint` marks the tab's `sessionStorage` just
  before the reload it starts on a signal; the page that reload opens reads and clears the mark
  (`wasOpenedBySignal()`). `use-returned-arena-outcome.ts` keeps every return in the tab's `sessionStorage` and
  honours it only on a page a signal opened. So a signalled reload stays quiet at the bracket, the signal held before
  the return or arriving after it; a reload by hand shows the result again, as on `main`, a reload by hand after a
  signalled one included; a tab that refuses its storage shows it again. Pinned by `app-diagnostics-lifecycle.test.ts`
  ("shows the result again when its player reloads the tournament bracket by hand", "opens the page a signalled
  return to the tournament bracket reloads without the result its player left", "opens the page a signal reloads at
  the tournament bracket without the result its player left", "shows the result again when its player reloads by
  hand after a signalled reload") and `page-reload-at-safe-point.test.ts` ("the page a reload opens").
- Builder's calls inside the rulings, not maintainer rulings (2026-12-19, by agreement with the coordinating
  session): "once per server build" holds per tab across reloads, remembered in the tab's `sessionStorage`, because a
  page whose web host still serves an older bundle than the API would otherwise reload into the same bundle and be
  signalled again; such a page stays on its bundle, quiet, until a later server build or a new tab, and `state()` still
  names it stale. The `storage-reclaimed` signal is remembered per tab too, as the page build it signalled, because two tabs on two
  bundles reclaim each other at every load; a reload onto another bundle is signalled at its own first reclaim. A tab whose `sessionStorage` cannot remember a signal is signalled neither reason, for the same loop; `state()` still names it stale. The clock decoder refuses a clock answer without `build` (the contract requires it since
  #1144); every hosted producer states it (checked 2026-12-19), so this adds no compatibility read.
- Code and tests, by slice of #1205:
  - The page's own build (Q3): `packages/shared-web/browser/page-reload/page-build.ts`; the `vite.config.ts` of
    `apps/ar-eye-hunter-v1`, `apps/relic-hunters-v1`, `apps/dropworks`, `apps/grumpy-town`, `apps/rallar-black-box`
    and `apps/rallar-black-box-headless`; `.github/workflows/deploy.yml`,
    `scripts/hosted-rallar/controller/rallar-public-spa-env.sh`, `rallar-controller-role.sh`,
    `rallar-games-prod-profile.sh`; `apps/api-v1/src/configuration/decode-api-v1-platform-build.ts`. Tests:
    `packages/tests/shared-web/page-reload/page-build.test.ts`, `packages/tests/shared/api/platform-build-environment-spellings.ts`,
    `packages/tests/hetzner/spa-env-script.test.ts`, `packages/tests/hetzner/deploy-release-gate.test.ts`,
    `packages/tests/hetzner/bun-server-units-script.test.ts`, `packages/tests/hetzner/api-prod-profile-lifecycle.sh`,
    `apps/api-v1/test/configuration/platform-build-configuration.test.ts`.
  - Read and compare; the signal port (Q1, Q2): `packages/shared/api/api-config.ts` (`decodeServerTimeResponse`,
    `computeIsNewerPlatformBuild`), `browser-server-clock.ts`, `read-server-clock-sample.ts`,
    `read-socket-clock-sample.ts` and `start-default-browser-server-clock-session.ts` under
    `packages/shared-web/browser/connection/server-clock/`; `browser-page-reload.ts` and
    `rallar-page-reload-facade.ts` under `packages/shared-web/browser/page-reload/`;
    `packages/shared-web/browser/connection/browser-transport-runtime.ts`, the composition files and
    `rallar-facade-contract.ts`. Tests: `packages/tests/shared/api/compute-is-newer-platform-build.test.ts`,
    `read-server-clock-sample.test.ts`, `read-socket-clock-sample.test.ts`, `browser-server-clock.test.ts`,
    `browser-server-clock-session.test.ts` and `start-default-browser-server-clock-session.test.ts` under
    `packages/tests/shared-web/connection/`; `packages/tests/shared-web/page-reload/browser-page-reload.test.ts`;
    `packages/tests/shared-web/shared-web-public-api-snapshots.test.ts`.
  - The storage case (Q4): `packages/shared/alm/open-indexed-db-admission-database.ts`
    (`ALStorageSchemaMismatchError`), `packages/shared/alm/storage/al-storage-unavailable.ts`,
    `packages/shared/alm/storage/al-storage-health.ts`, `packages/shared-web/browser/al-runtime/browser-al-storage-availability.ts`,
    `packages/shared-web/browser/session/session-auth-lifecycle.ts`. Tests:
    `packages/tests/shared/alm/open-indexed-db-admission-database.test.ts`,
    `packages/tests/shared/alm/storage/al-storage-health.test.ts`, `al-storage-readiness.test.ts`,
    `al-storage-unavailable.test.ts`, `packages/tests/shared-web/al-runtime/browser-al-reclaim-under-open-session.test.ts`,
    `packages/tests/shared-web/page-reload/browser-page-reload-connect.test.ts`,
    `packages/tests/shared-web/session/browser-auth-session-cleanup.test.ts`.
  - The apps' safe-point reload (Q6): `packages/shared-web/browser/page-reload/page-reload-at-safe-point.ts`,
    `packages/shared-react/page-reload/use-page-reload-at-safe-point.ts`; the checks
    `apps/ar-eye-hunter-v1/src/game/arena-runtime/is-arena-reload-safe-point.ts`,
    `apps/relic-hunters-v1/src/is-relic-reload-safe-point.ts`, `apps/grumpy-town/src/match/is-town-match-reload-safe-point.ts`,
    `apps/rallar-black-box/src/app/is-operator-reload-safe-point.ts`, wired by each app's `app.tsx` or `main.tsx`,
    `apps/dropworks/src/multiplayer/workshop-page-reload.ts` and `workshop-view.ts`,
    `apps/grumpy-town/src/town-page-reload.ts` and `online/online-match.ts`, and
    `apps/rallar-black-box/src/app/use-operator-page-reload.ts`; the agents' record in
    `packages/shared-test/black-box-runner/browser/rallar-browser-runtime/black-box-rallar-diagnostics.ts`
    (`startBlackBoxRallarPageReloadRecording`). Tests: `packages/tests/shared-web/page-reload/page-reload-at-safe-point.test.ts`,
    `packages/tests/dropworks/multiplayer/workshop-view.test.ts`,
    `packages/tests/grumpy-town/is-town-match-reload-safe-point.test.ts`, `online-match-page-reload.test.ts`,
    `packages/tests/rallar-black-box/is-operator-reload-safe-point.test.ts`, `use-operator-page-reload.test.ts`,
    `packages/tests/ar-eye-hunter-v1/app-diagnostics-lifecycle.test.ts`,
    `packages/tests/relic-hunters/relic-web-app.browser.test.ts`,
    `packages/tests/shared-test/rallar-browser-runtime/diagnostics.test.ts`.
  - The director between matches and the result screen (Q7, Q8): the same checks; `reloadIfSignalled` in
    `page-reload-at-safe-point.ts`; AR Eye's shown outcome in `apps/ar-eye-hunter-v1/src/arena-ui/match-winner-overlay.tsx`
    (`resolveShownArenaOutcome`), the outcome its player returned from in `use-returned-arena-outcome.ts`, and its
    "Play again" in `arena-rematch-controls.tsx`; Dropworks' next attempt in
    `apps/dropworks/src/multiplayer/workshop-view.ts`. Tests: `page-reload-at-safe-point.test.ts`,
    `app-diagnostics-lifecycle.test.ts`, `packages/tests/ar-eye-hunter-v1/arena-rematch-feedback.test.ts`,
    `relic-web-app.browser.test.ts`, `is-town-match-reload-safe-point.test.ts`, `workshop-view.test.ts`. The
    reloaded page's own appointment back in its room: `packages/tests/ar-eye-hunter-v1/arena-director-delivery.test.ts`
    ("auto-appoints regular room members when the owner is offline").
  - The director's hand-over (Q9, Q10): `apps/ar-eye-hunter-v1/src/game/arena-runtime/match/hand-over-arena-director.ts`,
    `arena-director-offer-answers.ts`, `offer-arena-director-state.ts`, `arena-director-state-recovery.ts`,
    `arena-director-succession-seat.ts`, `arena-director-away-watch.ts` and `use-arena-director-appointment.ts` beside
    it; the offer's answer and the recovery's hold in `create-arena-match-runtime.ts` and
    `acceptance/accept-arena-match-intent.ts`; the scene's hold in `game-actions/use-arena-world-actions.ts`;
    `isArenaSnapshotBehindCompletedMatch`, `isArenaSnapshotAhead` and `resolveNewestArenaAnswer` in
    `packages/ar-eye-hunter/arena-match.ts`; `playAgainAfterReload` in
    `apps/ar-eye-hunter-v1/src/arena-ui/arena-rematch-controls.tsx`; the poll's retry in
    `apps/ar-eye-hunter-v1/src/game/arena-runtime/transport/use-arena-connection-session-lifecycle.ts`;
    `isSignalled` in `page-reload-at-safe-point.ts`; the moved
    `packages/shared-web/game/director/room-director-succession-runtime.ts`. Tests:
    `packages/tests/ar-eye-hunter-v1/arena-director-reload-handover.test.ts` (pages with real director relays, through
    the page's own `handOverDirector`: the hand-over to the page holding the match, not an unsynced one; no answer;
    the 20 s bound; a refused re-appointment; an abort; a sync request sent again; another room; the solo, series and
    member directors; a player page that keeps its match from a director without it, and takes a rematch; an offer
    made again until answered; a hand-over started during the recovery's hold; the newest holder when the election
    ranks none; a new director that ends its hold when a player leaves during it; a new director that takes a
    player's completed match and plays on, one that takes a newer revision, one that takes a player's rematch over the
    completed match it holds, and one that publishes its own arena after the bound),
    `arena-director-offer-answers.test.ts`, `arena-game-realtime.test.ts` (the scene's hold, the intents judged after
    it, and an answer naming another session),
    `packages/tests/ar-eye-hunter-v1/arena-director-retry.test.ts` (the closed director tab by presence, the backoff,
    the backoff of attempts that fail on the network, a present director that stopped heartbeating, its silence
    counted only while the page's socket is open, the
    owner page that loads into a room another session directs, a page without the server's time, the claims of a lost
    seat by a page holding the match and one holding none, the owner's own appointment by succession, a page without a
    match runtime), `packages/tests/ar-eye-hunter/arena-completed-match-snapshot.test.ts`,
    `arena-rematch-feedback.test.ts` (a failed hand-over, a replaced director, a player leaving the result mid
    hand-over), `page-reload-at-safe-point.test.ts`,
    `packages/tests/shared-web/game/room-director-succession-runtime.test.ts`.
  - The rehearsal (Q5) is not built in #1205; its follow-up is `plans/active/alm-tab-signal-upgrade.md`.
  - Q5's local script, the follow-up pull request's calls (2026-12-21; builder's calls, not maintainer rulings): the
    previous build is `main` `595cec6b41`; the new build is that commit with `AL_ADMISSION_SCHEMA_ID` changed, made for
    the rehearsal and never merged. The SPA is served as the deploy builds it (`vite build`, `vite preview`); the ALM in
    its tab is the build's browser runtime bundled from the same checkout with the same page build and injected into
    the tab, because the SPA's bundle exposes no handle to its facade, and the Vite dev server reloads every tab when it
    comes back. Each engine runs two contexts, the new tab logged in as another user or on the old tab's stored
    session, since the plan named neither. The record is held to eight checks (seven when the first two runs were made;
    `tabs-present`, that the record is complete, was added after); the other seven restate the upgrade rule or #1070
    (`tests/playwright/alm-upgrade-rehearsal/compute-alm-upgrade-rehearsal-checks.ts`); the plan set no pass criteria
    of its own. Result in `docs/rallar-alm-upgrade-rule.md`, "The rehearsal".
- Source: the maintainer's answers in the session of 2026-12-19, relayed by the coordinating session; #1205.

The questions were drafted with a plain explanation, the options and their costs as recorded in #1205's plan entry
`plans/active/alm-tab-signal-upgrade.md`. The maintainer was shown a shortened plain version of each explanation; the
option texts were the drafted options with their costs. The shortened wording shown is not recorded here.

### D1166

- Date: 2026-12-22
- Status: In force
- Question: an RTC message's deadline is made on the server's clock and was compared with the
  device's own clock in the RTC data channel, so a page whose clock runs fast by a message's
  lifetime sent nothing over RTC and forwarded nothing for others. When should this be fixed?
- Options: "Own PR now (Recommended)": "Failing test first, then the check uses the server's clock,
  relays included. It also covers the fallback mode and searches for other deadlines checked on the
  device's clock. Counted as open for ALM 1.0 until merged."; "State it as a limit": "The limits
  page says device clocks must not run fast by more than a message's lifetime. No code; players with
  a wrong clock stay silent in games."; "Not now": "Recorded in the backlog, not required for 1.0."
- Decision: "Own PR now (Recommended)".
- Reason, as the question or the chosen option gives it: the option's own text above.
- As built, a data channel is given two clocks and has no default for either. A send's deadline is
  judged by the latest time it can be on the server, the platform's rule for expiry, unchanged: for
  a new send, for one that waits in the channel's queue, and again before it leaves that queue. A
  wait's `maxAgeMs` is not a deadline but elapsed time, and stays on the device's clock.
- As built, without a calibrated server time a send that has a deadline is refused as `closed`,
  never as `expired`, and one that waits is ended the same way when it is next judged; a send
  without a deadline is not affected. In a browser the loss of the server time ends the connection.
- As built, a device clock that jumps while a message waits changes nothing about its deadline. It
  can still end or prolong a wait that `maxAgeMs` limits.
- Also corrected here, the same mixing of clocks: a replaced room layout is dated by the server's
  clock, which its overlap was already judged by (in Chromium, a device 20 s off lost the overlap
  whole, and one 3 s ahead lost its first 3 s); and `messages.readUsage()` reads the session's memory bound at the server's time (on a
  fast device the read released admissions that were still held). A replaced layout is dated no
  earlier than the one recorded before it, since the earliest server time can step back with a less
  precise sample; the older layout so keeps its open overlap.
- Not corrected here: a player whose device is ahead by more than what is left of the presence lease
  (120 s by default) can still go silent in a game match, because the match judges the lease by the
  device's clock. That is corrected by D1206. The other comparisons the search found, in the
  games and on the server, are listed in the pull request.
- Unchanged: the page's cached room snapshots live 60 s of elapsed device time, so a device clock
  that jumps ahead by more than 60 s expires them at once.
- Code and tests: `packages/shared/webrtc/qrtc-data-channel.ts` (`QRtcDataChannel.Clocks`),
  `packages/shared/webrtc/rtc-data-channel-send-queue.ts`,
  `packages/shared-web/browser/connection/initialise-browser-middleware.ts`;
  `packages/tests/shared/webrtc/rtc-send-deadline-clock.test.ts`,
  `tests/playwright/rallar-black-box/full-stack-device-clock-skew.spec.ts`
  (`npm run test:rallar:full-stack:memory`).
- Source: the maintainer in person, 2026-12-22, by a question card of the coordinating session,
  relayed by it; #1249.

### D1194

- Date: 2026-12-23
- Status: In force
- Question: "What should happen after a failed frame in the shared frame loop?" One error while
  drawing a frame ended the loop for good, so the player kept a frozen picture in a game that ran on.
- Options: "1. skip that frame and keep drawing; stop only after several failures in a row."; "2.
  Stop, and show a message with a reload button."; "3. Leave it as it is."
- Decision: option 1, in its own pull request, red test first. Decided by the coordinating session
  under the maintainer's delegation of 2026-12-22 ("Choose recommended if backed by evidence"), not by
  the maintainer in person; the maintainer can change it.
- Reason: the forced failure below. No earlier ruling chose the stop: it came with #775, and the
  decision record does not mention it.
- As built, the loop catches the error, because Babylon asks for no further frame once an error
  leaves its callback. The first error of a series is reported to the page's own error event; a drawn
  frame ends the series.
- As built, frames that fail in a row for 5 s, and at least 10 of them, end the loop and throw the
  last error. The longest effect a game draws lasts about 1.7 s, so a fault that ends with one effect
  does not end the loop, at any screen rate. The 10 frames keep a loop whose page was hidden after its
  first few failures; after nine, the first failure on return ends it. An effect whose own update
  throws is never removed, so it does end the loop.
- As built, failures that alternate with drawn frames never end the loop, and each is reported.
- As built, a loop that has not drawn any frame yet still stops at its first error.
- Not built: the picture stays frozen without words after the final stop. Telling the player is in
  the backlog.
- Code and tests: `packages/shared/resilience/timing/capped-frame-loop.ts`;
  `packages/tests/shared/resilience/timing/capped-frame-loop.test.ts`.
- Source: the coordinating session, 2026-12-23.

### D1117

- Date: 2026-12-18
- Status: In force; amended by D1138, D1232
- Question: Readiness plan item 41 (R28): a handler or a batch that holds a work claim past the
  10 s lease has its row run again, and its own outcome is dropped. How should the ALM work loop
  keep the claims it still holds? Seven questions were put, one at a time, and three more after the
  build; each, with its options and answer, is quoted word for word below.
- Evidence: `packages/tests/shared/alm/work/al-work-claim-renewal.test.ts` runs two real
  `ALWorkLoop`s over one in-memory or IndexedDB queue, and the first handler outlives the lease. On
  `main` four of its five cases fail on both stores: the second loop sweeps the row and runs it
  again (`['first:w-long', 'second:w-long']`); the first loop's `completed` release is refused
  (`ResourceInboxLostReservationError`) and `releaseALWorkClaims` drops it without a word; the row
  ends `RETRY` with attempts 2, so work that is already done runs a third time. No hosted run has
  shown one handler over 10 s. The paths that can get there: a batch holds every claim until its one
  release flush (`packages/shared/alm/work/al-work-loop.ts#ALWorkLoop.flushReleases`), and D786
  states that a page of its own 16 claims at about 0.6 s a claim still passes the lease; waits with
  no deadline inside a claim (the server's inbound dispatch, PostgreSQL statements with no
  `statement_timeout`, the browser's app consumer, `writeEndedReceipt`); and outbound claims
  retained after their batch, which run until the lease ends by design.
- Options: as asked, below.
- Decision: the seven answers, and the three later ones (rulings 8, 9 and 10), built in #1203.
  - **The store operation.** `QueueBoxResourceEntryRepository.renewReservations(observed, outliveTs)`
    (`packages/shared/queuebox/queue-box-types.ts`) on all three stores: each observed row still
    RESERVED exactly as observed, and live past `outliveTs` from the renewal's start (rulings 9 and
    10), gets its `dequeueAudit.startTs` set to the store's own
    clock, the one its reservations stamp and its lease sweep compares against; nothing else in the
    row moves, and the answer holds the renewed rows. A row left out is a claim lost to a sweep, a
    release, its expiry or its removal. Memory and IndexedDB share the pure compute
    (`packages/shared/queuebox/resource-inbox/compute-resource-inbox-renewal.ts#computeResourceInboxRenewal`,
    which uses the release's observed-entry comparison `hasSameResourceEntryValue`;
    `packages/shared/queuebox/in-memory-queue-box.ts#InMemoryQueueBox.renewReservations`,
    `packages/shared/queuebox/indexed-db-queue-box.ts#IndexedDbQueueBox.renewReservations` through
    `packages/shared/queuebox/write-renewed-indexed-db-queue-reservations.ts#writeRenewedIndexedDbQueueReservations`, which
    reads the rows, computes with
    `packages/shared/queuebox/compute-indexed-db-queue-release.ts#computeIndexedDbQueueRenewals` and
    writes revision-guarded puts, as the release does; a row another writer changed after the read
    conflicts that write, so each row is then read and renewed on its own and that row is lost
    alone; a row that then fails is lost alone too, the failure raised only when no row was renewed).
    PostgreSQL renews them all in one autocommit statement,
    `update resource_inbox set start_ts = now() at time zone 'UTC' ... returning`, guarded by the
    observed-row predicate and `ri_status = RESERVED`
    (`packages/shared-server/queuebox/postgres/replace-observed-resource-inbox-entry.ts#renewObservedResourceInboxReservations`,
    through `packages/shared-server/queuebox/postgres/p-sql-queue-box.ts#PSqlQueueBox.renewReservations`).
  - **The port.** `ALWorkQueuePort.renewAll(leases)` renews every lease in one queue write and
    answers each renewed lease by queue key; the port now carries its `leaseMs`, which the renewed
    lease end and the renewal's due time are computed from
    (`packages/shared/alm/work/al-work-queue-port.ts#renewALWorkLeases`). A renewal only moves a
    reserved row's lease end later, so it owes no `ALWorkLoop.committed()`. A renewed row is ready
    later than the readiness memory says, so the next probe may come early; that costs nothing.
  - **The live-claim owner.** `packages/shared/alm/work/al-work-claim-leases.ts#ALWorkClaimLeases`,
    one per `ALWorkLoop`, holds every claim from its reservation until its release is handed to the
    queue: selected, expedited, successor and finalization claims, and a claim retained after its
    batch. Every lane gets it with no lane code: inbound, outbound and receipt-record, browser and
    server.
  - **Cadence.** A claim is due for renewal half the lease after its last renewal was asked for,
    or after its reservation's answer reached the loop, read on the loop's own clock: the store
    stamps the lease on its clock (ruling 3), which may run apart from the loop's, so a due time
    taken from the stamp spun at 0 ms with the store's clock half a lease behind, and renewed after
    the store's lease end with it ahead. One timer at the earliest due time, and a check before each
    claim of a batch (`ALWorkLoop.runClaimedWork` calls `ALWorkClaimLeases.renewIfDue`), which costs
    no statement when nothing is due: a batch that awaits one long handler after another may not
    yield to the timer in time. A renewal the store does not answer is reported as a batch failure
    and tried again a tenth of the lease after the failure reached the loop; a report that throws is
    logged, so it cannot reject the releases waiting for the renewal.
  - **What a claim keeps.** A claim keeps the entry it was claimed with and its first lease end, so
    `leaseUntilMs` and every deadline taken from it (the outbound hold and the RTC send expiry) stay
    at the first lease end. Only its release names the renewed snapshot and lease end, so the
    release still passes its guard; `ALWorkClaimLeases.takeReleases` waits for a renewal in flight
    before it hands the releases on. The finished row keeps the last renewed `startTs`, because a
    release copies it from the store's current row, so PostgreSQL's release timing
    (`reservationStartedAt`, `p-sql-queue-release-timing.ts`) and the captured-policy timing report
    the last renewal, not the first reservation.
  - **A batch that throws.** A batch's release flush drops every claim still held that it neither
    released nor retained (`ALWorkClaimLeases.dropUnretained`): a claim group, turn or successor
    step that threw left them live, renewed for the process's life. They are not released, a throw
    is not an outcome; each row waits for its lease to end, as before renewal. A retained claim stays
    held until its release. `ALWorkLoop.dispose` joins the batch and the retained releases, so no
    renewal timer outlives it.
  - **A lost claim.** Its release is skipped on purpose, not refused; its signal aborts
    (`ALWorkLoop.getClaimSignal`, which the outbound dequeue wait and the prepared RTC send take,
    `packages/shared/alm/outbound/lane/al-outbound-dequeued-admission.ts`,
    `packages/shared/alm/outbound/lane/al-outbound-store-lane.ts`), with its own reason
    (`isALWorkClaimLost`); and it is counted as `lostClaimCount` in the `work-batch` diagnostic
    (`ALWorkBatchDiagnostics`) and in the outbound `effect-drain`
    (`packages/shared/alm/outbound/lane/to-al-outbound-work-diagnostic.ts`). The count is taken only
    by a batch that states a `work-batch`, so a batch that states none keeps it for the next. It is
    not visible on the inbound `effect-drain`, built in #1195's
    `packages/shared/alm/inbound/lane/al-inbound-store-lane.ts`, which this pull request does not
    touch, nor on the receipt record, whose loop states no diagnostics
    (`packages/shared/alm/receipt-record/al-receipt-record-worker.ts`, `diagnostics: undefined`). A
    lost claim's outcome leaves the batch's counts, so its batch restores no readiness answer.
    A claim found lost before its turn in a batch is not run. A prepared send its loss cancels states
    `attempt-settled` `cancelled` with `willRetry: false` and a detail naming the lost claim
    (`packages/shared/alm/outbound/al-outbound-message-effects.ts`), not the disposal's or the
    sender's cancel: a claim is lost when its row was taken over, ended or expired, so this owner
    does not run it again and cannot say whether another does. On a lane with the held-send watch
    the lost attempt's row is watched to its deadline as any held row is (review round 3,
    `al-outbound-held-send-deadlines.ts`). Where only this runtime claims the row (a memory lane, or
    a browser connect holding the session's Web Lock), its next claim takes it and settles the
    message, and a row no claim takes, or one already expired, is stated `expired`, since an expired
    row is never claimed again. Where the Locks API is missing or its request fails
    (`al-browser-locks.ts`, `browser-al-durable-work-claim.ts`), every tab owns the durable work,
    and the watch can state `expired` a message another tab took over and sent, as the outbound
    README already states for a released row. A newer claim of a row decides it in place of an
    older, lost one, and takes over the watched row and the statement the older one held. An application callback already
    running cannot be stopped; only its outcome is discarded.
  - **The hold ceiling (ruling 8).** `AL_WORK_CLAIM_HOLD_CEILING_MS` (60 s,
    `packages/shared/alm/work/al-work-claim-leases.ts`) is AppInbox's own reservation lease,
    `APP_INBOX_RESERVATION_LEASE_MS` (`packages/shared-server/rallar-system/app-inbox/app-inbox-options.ts:6`),
    which `packages/shared` cannot import; no shared constant carries it. A total hold time, not a
    lease count: the ruling gives AppInbox's 60 s as the value. A claim is renewed only while the
    renewal's lease, ending a lease after it is asked for, ends within the ceiling of its
    reservation's answer on the loop's clock (`ALWorkClaimLeases.takeUnlapsed`). At the renewal
    past it the claim lapses as a lost claim does (ruling 4): its release is skipped, its signal
    aborts, it is counted, and the lease sweep recovers its row once its last lease ends. With the
    10 s lease: ten renewals, the signal aborts at 55 s, the row's lease ends at 60 s.
  - **The rows' end (ruling 9).** A renewal never carries a lease to its row's end: each store
    leaves out a row whose expiry falls at or before the renewal's start plus the span the caller
    names, on the store's own clock (`computeResourceInboxRenewal` asks `isExpiredResourceEntry` at
    that bound; PostgreSQL adds `expire_ts > now() + outliveMs`); as ruling 9 was first built, the
    span was the lease. It is the expiry check the renewal already
    made, one lease later, in the store and not in the loop, so the clock that stamps the lease is
    the one it is judged on. A lease ending at the expiry itself is refused: the row is expired from
    that instant (`isExpiredAudit`, `>=`). The claim is lost there while its row still lives, its
    last lease ending before the row's end, so another owner can take the row over. The claim lapses
    at the first renewal whose lease would reach the row's end, so as first built its last lease
    ended between half a lease before the row's end and the row's end: another owner could recover
    the row only in that window, 0 to 5 s with the 10 s lease. Tested with #1195, a gap of 1 ms or
    200 ms left the other tab too late (`held-message-expired` for a message the app still held),
    and gaps of 2.5 s or more reported `delivery-unfinished`; ruling 10 was asked on that evidence.
    With ruling 8 the earlier bound decides: the store refuses a renewal asked for (rulings 9 and
    10), and the loop does not ask for one past the ceiling (ruling 8); both are tested in either
    order (`packages/tests/shared/alm/work/al-work-claim-leases.test.ts`), and the boundary in
    `packages/tests/shared/queuebox/queue-reservation-renewal.test.ts` and its contract, which runs
    on PostgreSQL too. The registry's PostgreSQL rows state the guard.
  - **Half a lease before the rows' end (ruling 10).** The store's one check is unchanged; the
    port names a longer span. `renewALWorkLeases` passes `computeALWorkRenewalOutliveMs(leaseMs)`,
    the lease plus `leaseMs / AL_WORK_RENEWAL_RECOVERY_MARGIN_DIVISOR` (2), rounded up
    (`packages/shared/alm/work/al-work-queue-port.ts`), as `outliveTs`; the store still sets
    `startTs` and nothing else, so the span is only the refusal bound, and the renewed lease end
    stays one lease after the stamp (`computeALWorkLeaseUntilMs`). The margin is ALM's choice, the
    room another owner needs to recover a lapsed claim, so it lives in the port and not in the
    store contract, and no store gains a second check. With the 10 s lease, renewals half a lease
    apart and a row ending at E: the store refuses a renewal at t where t + 15 s reaches E, so the
    last renewal it accepts is at a t in [E − 20 s, E − 15 s), the claim's last lease ends in
    [E − 10 s, E − 5 s), and another owner has more than 5 s and at most 10 s of the row to recover
    it in. The claim lapses at the refused renewal, in [E − 15 s, E − 10 s): 5 s earlier than as
    first built for the same phase, so a handler loses up to 5 s more of hold, and an outbound send
    in flight, whose row ends at its deadline, is cancelled more than 10 s and at most 15 s before
    it (between one lease and one and a half) where it was more than 5 s and at most 10 s. This
    holds for a claim taken more than one and a half leases before its row's end: a claim whose own
    first lease already ends within half a lease of the row's end is refused at its first renewal
    and keeps that lease, which no renewal set. Tested at lifetimes putting E at different phases
    of the renewals (`al-work-claim-leases.test.ts`, E = lifetime + 10 s for lifetimes of 10 s,
    10.001 s, 10.2 s, 12.5 s, 14.999 s, 15 s, 15.001 s and 17.5 s, all red with the lease as the
    span), and the outbound cancellation at 22 s, 24.999 s and 25.001 s lifetimes
    (`al-outbound-claim-renewal.test.ts`, red too). With #1195 a tab that stops running past the
    rows' end stays #1195's stated limit; no backstop is pending: #1195's owner will not build a
    stored "was claimed" mark.
  - **The live lease end.** `ALWorkLoop.getClaimLeaseUntilMs(claim)` (through
    `ALWorkClaimLeases.getLeaseUntilMs`) answers the held claim's lease end as last renewed, and 0
    once the claim is not held. #1203 has no caller of it: the seam was agreed with #1195's owner,
    and its consumer is now the inbound lane (`al-inbound-store-lane.ts`), which hands it to
    `ALSessionDeliveryEnds` as `ALInboundHeldClaim.getLeaseUntilMs`, never below the first lease end. A merge fact for whichever of the two
    lands second: #1195 (`4edd253861`) made `recovered` a required field of `ALWorkClaim`, which on
    #1203 extends `ALWorkLease`; `renewALWorkLeases` (`packages/shared/alm/work/al-work-queue-port.ts`)
    builds each renewed lease as `{ entry, leaseUntilMs }`, and a release keeps the claim's own
    fields (`{ ...release.claim, ...live.lease }`), so `recovered` survives a renewal while it stays
    on `ALWorkClaim`. `ALWorkLease.recovered` is not made optional: whichever of the two lands
    second copies `recovered` in `renewALWorkLeases`.
    A check #1195 owes when it lands (it was owed by whichever of #1195 and #1197 merged second,
    and #1197 is merged): it tests #1197's lease-end ordering of RESERVED rows (D1110) and #1195's
    claim-row rule (a browser session's copy is kept until the claim's first lease end) together on
    the merged tree.
  - **The registry.** Ruling 1's write is recorded in the `rows` of the three stores' entries of
    `docs/app-inbox-direct-write-registry.md`, with the question and answer; no store's review
    changes, and `alm-receipt-record` stays `under-review`. The browser and in-memory stores' write
    is class `browser-or-memory`, outside the rule, which is a server rule.
- The questions as they were put:
  1. The doctrine question was asked in this form: "This writes outside AppInbox. It departs from
     the rule 'AppInbox is mandatory for every incoming database mutation'. Rows: start_ts on the
     resource_inbox rows of alm-inbound-admission, alm-outbound-admission and alm-receipt-record,
     set only if the row is still reserved as observed. Path: ALWorkLoop -> renewAll ->
     renewReservations; a batch can start from committed() on an incoming WS path. What AppInbox
     would cost instead: not measured. May the ALM work loop renew its own claims by this write?"
     - Options: "Approve the write (Recommended)" (approve it in the registry entries that already
       record these stores' claims and releases; alm-receipt-record stays under review), "Route
       through AppInbox", "No new write".
     - Answer: "Approve the write (Recommended)".
  2. The mechanism. Options: "Renew at half the lease (Recommended)", "Per-claim release", "Longer
     lease", "Attempt deadline". Answer: "Renew at half the lease (Recommended)".
  3. The clock for the renewed start. Options: "The store's own clock (Recommended)", "The caller's
     clock". Answer: "The store's own clock (Recommended)".
  4. A lost renewal. Options: "Skip, abort, count (Recommended)", "Skip and count only". Answer:
     "Skip, abort, count (Recommended)".
  5. Deadlines taken from the lease. Options: "First lease end (Recommended)", "Follow the renewed
     lease". Answer: "First lease end (Recommended)".
  6. Fencing. Options: "No token; state the limit (Recommended)", "Fencing token". Answer: "No
     token; state the limit (Recommended)".
  7. Scope. Options: "Browser and server (Recommended)", "Server only". Answer: "Browser and server
     (Recommended)".
  8. The upper bound, asked on 2026-12-18 after #1203 was built: "Claim renewal (#1203): should
     renewal of a work claim have an upper bound? Today on main a claim's lease is 10 s and nothing
     renews it, so a slow handler loses its claim and another loop runs the same row again (the bug
     #1203 fixes). As built, #1203 renews every held claim every 5 s with no limit: a handler that
     never returns keeps its row, and the unstarted rows of its batch (up to 16), reserved for as
     long as the process or page lives, and nobody else runs them."
     - Options: "Ceiling of N leases (Recommended)" (renew only up to a ceiling, e.g. 6 leases = 60
       s, AppInbox's own lease; then the claim lapses, the sweep recovers it as today, and the
       lapsed claim's signal aborts; one constant and one test, no extra writes; a handler slower
       than the ceiling runs twice again), "No bound, state the limit", "Only the running claim
       renews", "Ceiling plus handler abort".
     - Answer: "Ceiling of N leases (Recommended)".
  9. The rows' end, with #1195, asked on 2026-12-18 after #1203 was built: "Claim renewal (#1203)
     with #1195: what happens when a renewed browser claim outlives its message's stored rows? #1195
     fixes the rows of an ordered copy in the browser to end at the message's lifetime plus one 10 s
     lease. With renewal, a handler can still hold the claim past that. Tested in a scratch merge of
     the two PRs with two tabs: the renewal keeps the other tab from taking the claim over until the
     rows are gone, and the app is then told 'held-message-expired' for a message its handler is in
     fact still running, which contradicts #1195's own rule that a handed message is reported as
     'delivery-unfinished'."
     - Options: "Renewal stops at the rows' end (Recommended)" (renewal never carries a lease past
       the rows' own end; the claim lapses with the rows, the live tab recovers it and reports
       'delivery-unfinished'; no extra writes; code on #1203's side; a handler running past
       lifetime + 10 s is told unfinished, a stated limit), "Rows follow the renewed lease", "Keep
       as is, state the limit".
     - Answer: "Renewal stops at the rows' end (Recommended)".
  10. Half a lease before the rows' end, asked on 2026-12-19 after ruling 9 was built: "Claim
      renewal (#1203): should renewal stop a margin before the rows' end? You ruled that renewal
      never carries a lease past the rows' end, so the claim lapses with the rows and the other tab
      recovers it and reports 'delivery-unfinished'. As built, renewals come every 5 s and only a
      lease that would reach the rows' end is refused, so the last lease can end anywhere from 5 s
      to 1 ms before the rows vanish. Tested with #1195: when that gap is 1 ms or 200 ms the other
      tab is too late and reports 'held-message-expired' for a message the app still holds; with
      gaps of 2.5 s or more it reports 'delivery-unfinished'."
      - Options: "Stop half a lease earlier (Recommended)" (the store refuses a renewal whose lease
        end plus 5 s would reach the rows' end; the other tab then always has 5 to 10 s to recover;
        no extra writes; a handler loses up to 5 s more of hold before the rows' end, and an
        outbound send in flight is cancelled up to 15 s before its deadline instead of 10 s), "Keep
        as built, state the limit", "Leave it to #1195 only".
      - Answer: "Stop half a lease earlier (Recommended)".
- Limits (`docs/rallar-alm-limits.md`, "Delivery and repeats"): renewal makes a second run rare,
  not impossible. A crash, a missed renewal (a throttled or frozen browser page, an event loop
  blocked past the lease) or a renewal that loses to a sweep still redelivers; application dispatch,
  carrier sends and `writeEndedReceipt` are not fenced. A handler slower than the 60 s hold
  ceiling runs twice again (ruling 8): its claim lapses and the sweep gives its row to the next
  owner; `ALWorkLoop.dispose` waits for the handler, renewing up to the ceiling meanwhile. Losses found after the loop's last stated batch are not stated.
  A claim that rulings 9 and 10 lapse leaves another owner more than 5 s and at most 10 s to
  recover its row before the row ends (for a claim taken more than one and a half leases before
  that end); its handler loses up to 5 s more of hold than as ruling 9 was first built, and an
  outbound send in flight is cancelled between one and one and a half leases before its deadline.
  With #1195, a tab that stops running past the rows' end stays #1195's stated limit; no backstop
  is pending.
- Alternatives rejected:
  - A longer lease, 60 s like AppInbox: crash recovery becomes about six times slower, and the
    outbound holds tied to the lease grow with it.
  - A lease per work type: the same tradeoff, per lane.
  - An attempt deadline (D270, `runWithClaimableDeadline`): it cannot stop an application callback,
    and it does not bound a batch's accumulated time.
  - Release each claim as it ends (D786's untried fix): it needs no new kind of write and removes
    the measured batch case, but it costs up to 16 release statements a batch, and it does nothing
    for one slow handler. It was the fallback had the doctrine answer been no.
  - A fencing token on domain writes: it stops stale writes, but not a second delivery to the
    application.
- Code and tests: `packages/shared/alm/work/al-work-claim-leases.ts`,
  `packages/shared/alm/work/al-work-loop.ts`, `packages/shared/alm/work/al-work-queue-port.ts`,
  `packages/shared/alm/work/al-work-batch-report.ts`, `packages/shared/queuebox/queue-box-types.ts`,
  `packages/shared/queuebox/resource-inbox/compute-resource-inbox-renewal.ts`,
  `packages/shared/queuebox/in-memory-queue-box.ts`, `packages/shared/queuebox/indexed-db-queue-box.ts`,
  `packages/shared/queuebox/write-renewed-indexed-db-queue-reservations.ts`,
  `packages/shared/queuebox/indexed-db-queue-box-entry.ts`,
  `packages/shared/queuebox/compute-indexed-db-queue-release.ts`,
  `packages/shared-server/queuebox/postgres/p-sql-queue-box.ts`,
  `packages/shared-server/queuebox/postgres/p-sql-resource-inbox-reservation-repository.ts`,
  `packages/shared-server/queuebox/postgres/replace-observed-resource-inbox-entry.ts`,
  `packages/shared/alm/outbound/lane/al-outbound-dequeued-admission.ts`,
  `packages/shared/alm/outbound/lane/al-outbound-store-lane.ts`,
  `packages/shared/alm/outbound/al-outbound-message-effects.ts`,
  `packages/tests/shared/alm/work/al-work-claim-renewal.test.ts`,
  `packages/tests/shared/alm/work/al-work-claim-leases.test.ts`,
  `packages/tests/shared/alm/work/al-work-queue-port.test.ts`,
  `packages/tests/shared/alm/outbound/lane/al-outbound-claim-renewal.test.ts`,
  `packages/tests/shared/queuebox/queue-reservation-renewal-contract.ts`,
  `packages/tests/shared/queuebox/queue-reservation-renewal.test.ts`,
  `packages/tests/shared-server/queuebox/p-sql-queue-box-renewal.test.ts`,
  `packages/tests/shared-server/integration/postgres/queuebox-reservation-renewal.test.ts`
- Source: #1203 (its body records the design, the evidence and rulings 1 to 10, quoted here); the
  design was written under #1197 and retired by #1203; readiness plan, item 41 (R28).
- Amendment, 2026-12-19 (#1213): a renewed claim keeps its work in the commits that fence the
  claimed row itself. As #1203 built it, a renewal moved the row's `dequeueAudit.startTs`, while the
  outbound dequeue dispatch (its canonical-fact fence and observed canonical row) and the replay of
  a retained pending admission (its `pending-admission` fence) still compared the row as first
  claimed; every commit attempt of a claim held past half the lease conflicted and released the row
  `RETRY` for a second run. This surfaced as the `rallar-middleware-queue-wake.test.ts` red on
  `main` (about half of the `Unit tests (2/2)` runs). Those commits now read the claim's row as last
  renewed at each commit attempt, after any renewal still running has answered
  (`ALWorkLoop.readClaimEntry(claim)`, by claim identity, which each dispatch's `readClaimedRow`
  calls). A claim no longer held falls back to the row as first
  claimed, which the fence refuses once the row has moved (a renewal, a release or another owner's
  claim); a claim the loop dropped without the row moving still commits, as before #1203. The
  attempt identity keeps the first reservation's stamp. It restores what this decision ruled, so it
  took no new ruling. Inbound, the work-row release and the receipt record were checked and do not
  compare the first-claimed row (#1213's survey).

### D1118

- Date: 2026-12-19
- Status: In force; amended by D1126
- Other entries: amends D519, D25, D590.
- Question: an RTC responder repairs a gap NACK's missing sequences to the requester after the
  control admission judged the requester against the message that revealed the gap only. Should the
  repair target check that D519 applies to granted publications apply to every frozen room send?
  And, found in review: should a `hop` or `subtree` receipt still admit any hop, when the hop's
  subtree holds none of the repaired sequence's frozen audience?
- Options: not recorded; none was put to the maintainer. The fix was set aside as its own pull
  request by `plans/active/alm-ordered-delivery.md` on #1195's branch ("On `main` the RTC sender
  re-sends a message meant for others to a neighbour that asks"). The first send over a layout
  that cannot place a recipient (F1) was put to the maintainer; its questions, options and answers
  are quoted under the decision.
- Decision: decided by the implementer, except F1, which the maintainer ruled.
  - **A repair never widens the audience its origin froze, on every room send.**
    `computeRtcRepairTargetAdmission` refuses `outside-frozen-audience` a target that the
    message's frozen audience leaves out, for an ordinary (ungranted) room send as for a granted
    publication: a direct requester, and the logical recipient a relay asks a copy for. A
    message that carries no frozen audience (a unicast, a non-room send) keeps only the room
    membership check of `planTargetedRepairDispatch`.
  - **A hop is admitted only for a subtree that holds some of the audience.** Under a `hop` or
    `subtree` receipt a target is a hop (R-S2c-ii-9): it is admitted when it is a frozen
    recipient, or when the repair's copy toward it serves one, that is when its subtree, rooted
    away from the responder over each layout in force, holds a frozen recipient of that message.
    The check asks that a recipient the copy serves is a frozen one, not only that the copy names
    some; a copy that states no served recipients serves none.
    The served recipients are the ones the targeted repair plan already states for its one copy
    (`toRtcServedRecipientPeerIds`, which `toRtcTargetedRepairDispatchPlan` calls). Since F1 (below)
    no copy serves a recipient a layout in force does not place, so over a layout that cannot place
    every recipient a hop is admitted only when it is a frozen recipient or its subtree holds a
    placed one; a layout without an adjacency still makes the copy serve all of them. A direct leaf
    outside a sequence's audience, and a relay whose subtree holds none of it, now get no copy.
    This amends D519's (PL22's) `hop`/`subtree` exemption for granted publications too: the
    exemption skips only the `subscribe` check now, not the frozen audience.
    The origin's missing-recipient retry runs only under a logical receipt, where each failed peer
    is judged as a target of its own, so it passes no served recipients, which only a hop receipt
    reads.
  - **A re-routed receipt retry is held to the same check.** Found after review: the origin's
    receipt retry under a hop receipt re-plans around the un-ACKed hops
    (`planRtcAlternateParentRepair`), which marks them visited. When the only layout in force
    routes a frozen recipient through such a hop alone, the dispatch planner finds no route toward
    it and its fallback addresses every remaining neighbour, so a sequence frozen to `c` went to a
    relay `r` whose subtree held only `b`. The re-planned copies now go only to the hops this check
    admits, each with the recipients the plan states its copy serves; the dispatch planner's
    fallback is unchanged. A retry whose copies are all refused sends nothing. Its receipt is
    narrowed with its copies (`toRtcReceiptCopiesAddressedToAny`): the hops it sends through
    (`ackTracking.nextHopPeerIds`, `receiptNextHopPeerIds`) and, under `hop` and `subtree`, the
    hops it expects are those of the copies kept, so the receipt never waits on a hop the retry
    sends no copy. Found in the second review: a fallback that kept `b`'s copy and dropped `r`'s
    still expected `r`, so a `hop` receipt completed only after one more retry and a `subtree`
    receipt not at all. Under `receiver` and `leader` the expected peers are the frozen
    recipients, which no copy narrows. The missing-recipient retry keeps its re-plan's hop view:
    there a hop the original send reached and the retry skips still owes its subtree, and the
    receipt reports it unconfirmed.
  - **The named message is read through the same check.** `readRepairAuthority`
    (`packages/shared/alm/outbound/al-outbound-repair-admission.ts`) plans the repair of the message
    a control names through `planRepairMessage`, which reads this check. A requester outside the
    named message's audience (or, under a hop receipt, a hop whose subtree holds none of it) is
    therefore `not-handled` on RTC before the control admission's validation runs, rather than
    refused with the reason that validation states. Pinned by `rtc-repair-frozen-audience.test.ts`
    (a gap NACK naming a sequence whose audience leaves the requester out).
  - **The grant part stays for granted publications.** The snapshot `no-authority` gate, the
    refusal of a granted publication without a frozen audience under any receipt but a hop one,
    and the `subscribe` check (S3-R8, skipped under a hop receipt) apply only to a message repaired
    as granted, as before. The function reads the sequence once: the authority gate for a granted
    publication, the frozen-audience rule for every message, the `subscribe` check for a granted
    publication under any other receipt; each refusal keeps its kind.
  - **One check, where it lived.** The carrier's `isRepairTargetAdmitted` no longer passes an
    ordinary send unchecked; the requester-targeted repair (`toRequesterAdmittedPlan`), the
    origin's missing-recipient retry and its re-routed retry (`planRtcFailedPeerRepair`) read it,
    each passing the recipients its copy serves where a hop receipt reads them
    (`RtcSignedPublicationCarrier.RepairTargetAdmission`).
  - **A refused requester gets nothing back.** No copy and no refusal control: it holds its gap
    to its own give-up, as D530's granted case does. Pinned by
    `rtc-repair-frozen-audience.test.ts` (the relay case) and `rtc-relay-gap-repair.test.ts`
    (D530). WS needs nothing: its server answers a ranged repair per sequence to that sequence's
    audience (`ws-queue-box-server-ordered-repair.test.ts`).
  - **A first send or repair over a layout that cannot place a recipient goes only to the
    audience (F1).** Ruled by the maintainer, 2026-12-19, in two questions, word for word:
    - First question: "RTC audience check (#1207), a finding from its tests: what should a sender
      do with a message for a limited audience when it has no accepted room layout yet? Today,
      with no layout, the first send of a message frozen to recipient b goes to every direct
      neighbour, so neighbour c, who is not in the audience, receives the bytes too (shown red on
      main; the code comments document it as intended fan-out). The same happens on a repair when
      the layout cannot place every recipient." Options: "Send to in-audience neighbours, hold the
      rest (Recommended)", "Hold the whole send", "Keep the fan-out, state the limit". Answer:
      "Send to in-audience neighbours, hold the rest (Recommended)".
    - On the follow-up question about the held copy, which put three options (in-audience
      neighbours with the held recipient served only where a resend exists, hold the whole send,
      a new per-recipient hold), the maintainer answered first: "It is hard to rule on these three
      options until I see some evidence. Your recommendation, is it really the best one? And why?"
    - Second question, asked with the evidence (no production caller affected; 843 joins p50
      0.86 s max 2.3 s, draining up to 5 s, held replanning unbounded; same recovery as today in
      every joiner case; whole-send hold ended unroutable 22 of 22 and still leaked in the
      overlap; per-recipient hold 400–700 lines; an unmodified out-of-audience page forwards but
      never delivers): "RTC audience check (#1207), held copy, asked again with the evidence
      above: what should happen to a recipient the layout has no place for yet, when the message
      is best-effort and nothing resends it?" Options: "Waiting recipient may miss best-effort
      (Recommended)" (send only to in-audience neighbours; the unplaced recipient is served later
      only where a resend exists (receiver/leader receipts, ordered gap repair); a message whose
      whole audience is unplaced is held, or handed to WS on a fallback connection; a future
      caller's best-effort message can miss a late joiner for about 1 s, unbounded if the app
      holds replanning; 17 tests change; no current caller affected), "Same, plus WS for the whole
      send", "Hold the whole send", "New per-recipient hold". Answer: "Waiting recipient may miss
      best-effort (Recommended)".
    - Built, narrowed to a layout that has an adjacency and no row, or a row without edges, for a
      recipient: the routing
      decision in `resolve-al-owned-child-peer-ids.ts` sends a copy only to a neighbour that is a
      recipient or whose subtree holds one, and `toRtcServedRecipientPeerIds` no longer counts an
      unplaced recipient as served, so a repair copy is filtered the same way. Relays forward by the
      same decision: a relay keeps only the children toward a recipient its adjacency places, and
      none when it places none; a placed recipient behind it in every layout in force still keeps
      every neighbour, as before. The relay behaviour is part of the same ruling, not ruled
      separately: the rule is "send only to in-audience neighbours", and it lives in the one shared
      routing function, which has no origin-only parameter; review found that it reaches relays too
      (pinned by `rtc-relay-unplaced-ordered-gap-repair.test.ts`). The origin's missing-recipient retry
      (`computeMissingRecipientRepair`) no longer copies every completed hop for a recipient the
      layout does not place: no hop gets a copy for it until a layout places it. A layout without an
      adjacency (test fixtures only; an accepted server layout always carries one) keeps its
      fan-out. A persisted send routed to no neighbour is held by the carrier-gap hold
      (`resolve-rtc-unplaced-audience-hold.ts`), re-checked at each dequeue, and released once a
      plan routes it toward some recipient: a layout that places one, or a lane toward a placed
      one turning ready. On a leg with a WS fallback it is handed over, since the origin owns no ready
      child (`isRtcOriginRouteUnavailable`). A volatile one on a plain `rtc` leg ends
      `unroutable` (`no-route`), as a volatile send at a carrier gap does today: the implementer's
      refinement of the ruling's "held, or handed to WS", since the existing carrier-gap hold
      takes persisted sends only. A recipient whose row in the adjacency has no edges counts as
      unplaced, as one with no row does: no subtree can hold it, so it opens no disagreement fallback
      (found in review; `isALSessionPlaced`). A validated server layout of two or more sessions has
      no edgeless row, so this check is defensive.
    - The limit this leaves is stated in the [ALM limits page](../../rallar-alm-limits.md#delivery-and-repeats):
      a best-effort (`none`, `hop`, `subtree`) limited-audience send can miss a recipient the
      layout has no row for yet.
- Reason, as the plan states it: the copy carries the message's payload to a page outside its
  frozen audience; the receiver's own admission does not deliver it, but the bytes are on that
  page.
- Code and tests: `packages/shared/multicast/publication/compute-rtc-repair-target-admission.ts`,
  `packages/shared/multicast/publication/rtc-signed-publication-carrier.ts`,
  `packages/shared/multicast/web-rtc-overlay-missing-recipient-repair.ts`,
  `packages/shared/al-contracts/resolve-al-owned-child-peer-ids.ts`,
  `packages/shared/multicast/dispatch-plan/to-rtc-served-recipient-peer-ids.ts`,
  `packages/shared/multicast/dispatch-plan/resolve-rtc-unplaced-audience-hold.ts`,
  `packages/shared/multicast/compute-rtc-origin-hop-acceptance.ts`,
  `packages/tests/shared/multicast/rtc-unplaced-frozen-audience-dispatch.test.ts`,
  `packages/tests/shared/multicast/rtc-relay-unplaced-ordered-gap-repair.test.ts`,
  `packages/tests/shared/multicast/rtc-repair-frozen-audience.test.ts`,
  `packages/tests/shared/multicast/publication/compute-rtc-repair-target-admission.test.ts`,
  `packages/tests/shared/multicast/rtc-relay-gap-repair.test.ts`,
  `packages/tests/shared/services/ws-queue-box-server-ordered-repair.test.ts`
- Source: #1207.

### D1161

- Date: 2026-12-22
- Status: In force; confirmed by D1175, D1218
- Other entries: amends D1126 (its limits 1 and 2).
- Question: "When someone joins a room, messages sent in the next second or so can be lost for that
  person. Should this be fixed for ALM 1.0?", with the figures of #1245.
- Options: "Fix the relay now (Recommended)": "Fixes the common case, and the related one where a
  relay just got a new parent. Small changes in the browser's relay code, no server write. The
  two-step case goes on the limits page."; "Fix the two-step case too": "Covers every miss that
  could be explained. A larger change, and it amends your earlier rule D686 that a relay sends
  nothing more for a message it has finished."; "State it, fix nothing": "Plain RTC keeps losing
  these and tells the sender; the fallback keeps delivering about 8 seconds late."
- Decision: "Fix the relay now (Recommended)". As built, under a `receiver` or `leader` receipt:
  - A relay that kept no row opens one for the late-placed hops of a resend, whether or not the
    receipt counts it: on the copy of the peer it first admitted the message from, or of the
    origin. A counted relay that delivered the message then repeats `accepted` while the row waits,
    so its parent keeps waiting on it. This ends D1126's limit 1.
  - The copy that gives a row a new parent widens the row first. This ends D1126's limit 2.
  - The recorded parent and the peer the relay first admitted the message from are never late-placed
    hops.
  - No hop is added once the volatile lane's 60 s sweep released the message's envelope. A row
    that owes a hop without its envelope made every later sweep throw, a fault D1126's widening
    already had. For the same reason a row of a message with no deadline is kept no longer than its
    envelope.
- Correction to the figures the question was put with: it said 12 of 18 natural churn misses were a
  relay without a row and 3 the two-step case. Traced again, 12 were the two-step case, 3 a relay
  without a row and 3 a member that rejoined. The figures for joins to a room of four stand.
- Measured in browsers before and after (#1245), plain RTC: 12 joins to a room of four, 60 of 194
  messages through a relay missed before and 0 of 211 after; with the WS fallback 58 of 194 arrived
  over WS before and 1 of 203 after. Two 90 s runs of joins and leaves in rooms of 5 to 8: 13 of
  2,557 pairs missed before, 10 of them the two-step case, and 14 of 2,896 after, 13 of them the
  two-step case. No application got a duplicate.
- Limits that stay:
  1. The two-step case: a member placed below a relay's child that already confirmed gets no
     resend, and the receipt ends `receipt-exhausted`. Left out here; D1175 orders its design.
     Pinned in `rtc-relay-late-placed-child-receiver-repair.test.ts`.
  2. Found, not ruled: a resend after the sweep above reaches no late-placed member. Pinned in
     `compute-al-inbound-duplicate-changes.test.ts`, and seen once in the runs after the fix.
  3. Found, not ruled: a member that lost its own first copy and moves below a former sibling gets
     no resend, because the relay's stored first copy names it visited. Pinned in
     `rtc-relay-late-placed-child-receiver-repair.test.ts`; not seen in a browser run.
  4. A relay without a row opens none on the copy of a new parent that is neither the origin nor the
     peer it first admitted the message from. Pinned in
     `compute-al-inbound-duplicate-changes.test.ts`.
  5. D1126's limits 3 and 4 are unchanged.
- Reason, as the chosen option gives it: "Fixes the common case, and the related one where a relay
  just got a new parent. Small changes in the browser's relay code, no server write."
- Code and tests: `packages/shared/alm/inbound/control/to-al-inbound-widened-hops-row.ts`,
  `packages/shared/alm/inbound/admission/compute-al-inbound-duplicate-changes.ts`;
  `packages/tests/shared/alm/inbound/compute-al-inbound-duplicate-changes.test.ts`,
  `packages/tests/shared/multicast/rtc-relay-late-placed-child-receiver-repair.test.ts`.
- Source: the maintainer in person, 2026-12-22, by a question card of the coordinating session,
  relayed by it; #1245.

### D1175

- Date: 2026-12-22
- Status: In force; confirmed by D1215
- Other entries: confirms D1161, put again with its figures corrected.
- Question: "I gave you a wrong figure when you chose "Fix the relay now" for late joiners. What
  should happen with the case that fix leaves out? The case left out is the "two-step" one: a player
  joins or moves behind a relay whose own supplier has already confirmed the message, so no copy is
  sent again. I told you it was 3 of 18 natural losses. It was 12 of 18; the worker had swapped two
  numbers. The fix you chose is built and works for joining a small room: 60 of 194 relayed messages
  were lost before, 0 of 211 after. In rooms of 5 to 8 with people coming and going, it did not
  lower the losses: 13 of 2,557 before, 14 of 2,896 after (about 0.5 %). 13 of those 14 are the
  two-step case. On plain RTC the sender is told that it failed. With the WebSocket fallback, the
  message arrives about 8 seconds late."
- Options: "Design and size it first (Recommended)": "#1245 goes ahead with the fix you chose. The
  two-step fix is designed and tried separately, with its cost and extra traffic measured, and you
  decide then. It would change an earlier decision, D686."; "State it as a limit": "No more code.
  The limits page names the two-step case with these figures: about 0.5 % in rooms of 5 to 8 with
  people coming and going."; "Fix it for 1.0 now": "Built without coming back to you first. A larger
  change that amends D686; not designed or measured yet, so cost and extra traffic are unknown."
- Decision: "Design and size it first (Recommended)". #1245 ships D1161's fix alone. The two-step
  case stays a stated limit, and D686 stays unchanged, until the maintainer rules on the design.
- Reason, as the chosen option gives it: the two-step fix's "cost and extra traffic measured, and
  you decide then".
- Code and tests: none of its own; the case is pinned in
  `packages/tests/shared/multicast/rtc-relay-late-placed-child-receiver-repair.test.ts`.
- Source: the maintainer in person, 2026-12-22, by a question card of the coordinating session,
  relayed by it; #1245.

### D1215

- Date: 2026-12-23
- Status: In force
- Other entries: confirms D1175, whose design it rules on. D686 stays unchanged.
- Question: "In larger groups, players pass messages on to each other. If a player joins late or moves
  to a new place two steps down that chain, they can miss a message. In the test, that was 10 of 5,879
  messages (0.17%). Over plain rtc the sender is told. With the WebSocket fallback nothing was lost;
  those messages arrived 8 to 9.6 seconds late. What should happen for 1.0?"
- Options:
  - "State it as a limit (Recommended)": "Nothing is built. The loss is small, the sender knows about
    it, and the fallback delivers. It goes on the page of known limits."
  - "A: send again to the next player": "The relay sends the message again to a neighbour that already
    confirmed it, so it gets passed on. In the test 3 of 5,861 were still lost; the test was too small
    to prove the gain. Changes the earlier decision D686. No extra traffic seen."
  - "B: replay to newly placed players": "Each relay keeps the last 10 seconds and sends them to
    players newly placed below it. In the test 3 of 5,974 were still lost; also not proven. About 6%
    more confirmation messages. D686 stays."
  - "A or B, plus the cleanup fix": "Also closes a second gap that caused most of the remaining losses:
    relays forget messages after 60 seconds. Probably the most complete option, but not measured.
    Copies are kept about 60 seconds longer."
- Decision: "State it as a limit (Recommended)". No product code; the entry on the limits page is a
  stated limit for 1.0.
- Reason, as the chosen option gives it: "The loss is small, the sender knows about it, and the
  fallback delivers."
- Not covered by the answer: D1126's limits 3 and 4; an origin's resend after a relay's 60 s sweep
  released its copy; and the two rarer placements on the limits page (a member that lost its first
  copy and moves below a former sibling, and a relay without a row under another new parent). D1218
  rules on them.
- What was measured, for whoever takes it up again: 24 browser runs of 90 s, 8 for each arm, 7
  pages, a join or leave about every 6.5 s, in-memory API, nothing injected. Counts are
  message-and-recipient pairs. Plain `rtc`, two-step misses: 10 of 5,879 today, 3 of 5,861 with A, 3
  of 5,974 with B; the chance of such a drop with no real effect is 0.09 and 0.11 (one-sided), so
  neither gain is shown. Late over WS on the fallback: 11, 4 and 2; lost there: none. Pairs whose
  member or sender left around the send, about 30 %, are left out by one rule for all arms; joins
  are not.
  - A resends to a confirmed child whose subtree holds an unconfirmed recipient: inbound duplicate
    admission, the RTC multicast manager and the outbound end guard. It needs D686 amended.
  - B keeps received messages for 10 s in the RTC receive service and admits one again when the layout
    places a member below the relay. It must check the copy's publication proof.
  - The sweep was behind 2 of the 3 misses left with A and 2 of the 3 with B. A sweep fix needs a clock
    in `evict-terminal-volatile-inbound-messages.ts` and an arrival time on the stored row; it was not
    built.
  - Neither shape, nor the sweep fix, writes to the server's database.
- Code and tests: none of its own; the case stays pinned in
  `packages/tests/shared/multicast/rtc-relay-late-placed-child-receiver-repair.test.ts`.
- Source: the maintainer in person, 2026-12-23, by a question card of the coordinating session, relayed
  by it; #1267, whose description holds the full figures.

### D1218

- Date: 2026-12-23
- Status: In force
- Other entries: confirms D1126 (its limits 3 and 4) and D1161 (what it found and left). D686 stays
  unchanged. Puts again, for D1126's limits 3 and 4, the question D1160 left until they had been run.
- Question: "Four more rare ways to miss a message passed on by other players remain. Over plain rtc the
  sender is told after about 8 seconds; the WebSocket fallback delivers about 8 seconds late. Only one
  was seen without faults added on purpose: 7 of 5,879 messages (0.12%), when the relay had already
  cleared its copy after 60 seconds. Two others showed up only in tests that break something on purpose
  (5 of 5 each), and the fourth never in a browser. Not measured: larger rooms, phones and real networks.
  What should happen for 1.0?"
- Options:
  - "State all four as limits (Recommended)": "Nothing is built. The same reasoning as for the relay gap
    you just accepted, and the rate is lower."
  - "Fix the cleared copy only": "Relays keep a copy until the sender's last resend can have arrived. Only
    in browser memory. Measured before and after first; effect and memory use aren't known yet. The other
    three become limits."
  - "Fix one more as well": "In addition, a resend that goes to an old and a new neighbour together is no
    longer refused as a whole. Looks small in the code, but isn't built, and no natural case has been
    seen."
- Decision: "State all four as limits (Recommended)". No product code. The four entries on the limits page
  are stated limits for 1.0:
  1. An origin's resend after a relay's 60 s sweep released its copy.
  2. D1126's limit 3: a relay past its own receipt's end sends one copy and never retries it.
  3. D1126's limit 4: a resend to an already served child and a newly placed session together is refused
     whole.
  4. The two rarer placements, one entry: a member that lost its first copy and moves below a former
     sibling, and a relay without a row under another new parent.
- Reason, as the chosen option gives it: "The same reasoning as for the relay gap you just accepted, and the
  rate is lower." That gap is D1215's.
- What was measured: the 7 of 5,879 are message-and-recipient pairs of D1215's runs, 1 of them also a
  two-step miss. Limits 3 and 4 missed 5 of 5 over plain `rtc` with frames dropped or delayed on purpose
  (#1245). The fourth is pinned by a mesh test and a unit test.
- Code and tests: none of its own; the entries on the limits page name the tests that pin each case.
- Source: the maintainer in person, 2026-12-23, by a question card of the coordinating session, relayed by
  it; #1267.

### D1119

- Date: 2026-12-19
- Status: In force
- Question: T1 slice 5b. Ruled first on 2026-12-09 (ruling 17 of T1's design). Asked (header "T1
  open item"): "T1 (RTC-to-WS hand-over) has one recorded open item, and its last slice deletes the
  plan, so the item needs a new home. Here is the problem. A send can be handed from RTC to WS, and
  then the server drops one recipient at dequeue. That recipient was already counted as sent in the
  sender's RTC record. So the next RTC send on the same track looks like a gap to it, and it waits
  for a message that never comes until its hold expires. What should happen to it?" Options:
  - "Reproduce, fix first (Recommended)": A red test first on main; if red, a slice 5b fixes it and
    T1 closes after it. Cost: T1 stays open one slice longer; the fix is in
    packages/shared/alm/outbound/admission/, where R7 and #1124 are active, so it queues behind
    them.
  - "State as a limit, close T1": The limits page gains the line, the backlog keeps the item. Cost:
    the promise 'the track's order is kept across the hand-over' has a stated hole.
  - "Queue as own item, close T1": The readiness plan gains a queue item. Cost: the same hole,
    tracked instead of stated.
  - Answer: "Reproduce, fix first (Recommended)".

  The red test reproduced it on #1204: expected `{ d: 1 }`, got `{}`. Which correction should be
  built? The sequence of asks on 2026-12-19; the question text of the first two asks is not
  recorded:
  - First ask. Answer: "I don't fully understand option 1. Explain it clearer".
  - Second ask, after a plain explanation, between "Correct the RTC record, and wait for the
    report" (A) and "Separate 'dropped' row, and wait for the report" (B), as #1204's description
    names them. Answer: "I am torn between A and B. Why not B?".
  - Asked whether to decide now, or whether the builder should first check what depends on the
    forward-only rule. Answer: "Check first".
  - The findings, as #1204 summarizes them: `main` relies on forward-only sent positions;
    setting the entry back fails when two handed-over messages both drop the recipient and needs a
    fence exemption; the note was correct in every order tested.
  - Asked: "RTC connection (#1204), dropped recipient after a WS hand-over, asked again with the
    evidence above: which correction should be built?"
- Options: "Separate 'dropped' note (Recommended)": the report writes a note per dropped message
  that the next send consults; entries stay forward-only; the next RTC send after a hand-over waits
  up to 1 s for the report; ~170 lines in 6 files, one new stored row kind with the same expiry as
  the entry it corrects, two readers changed; an early-expired note falls back to today's
  behaviour. "Set the entry back". "Record only when RTC really sends".
- Decision: "Separate 'dropped' note (Recommended)". As built in #1204:
  - The note: `toALOutboundDroppedPositionKey` in the shared head's namespace, one row per track,
    recipient and handed-over sequence, holding the prior that sequence stated for the recipient.
    Only an ordering report writes it, for each audience member it names dropped whose sequence
    stated a prior below it, in the commit that writes its sent-position rows, once, with the
    track's expiry (at least 1 h on the durable pair).
  - The reader: an RTC send on a shared head lists the track's notes (one list read) and reads a
    recipient recorded at a dropped sequence at the prior that sequence stated, note by note down;
    the walk steps only down, so it ends whatever the notes hold.
  - The wait: the recording carrier's end of the hand-over adds the sequence to the room floor in
    its commit, so every later RTC send of the track waits up to 1 s for the report from that end
    on; the WS leg's first admission finds the sequence there and adds nothing. An end retained as
    work after a conflict adds nothing, since it may run after the report; the WS leg's admission
    adds it then. So does the WS leg's admission of a row an earlier end ended before the
    hand-over (a receipt exhausted, say): that hand-over writes neither floor nor stamp
    (`writeALOutboundMessageEnd`), and every send of the row ran, as on `main`.
- Reason, as the question or the chosen option gives it: entries stay forward-only, which `main`
  relies on; setting the entry back fails when two handed-over messages both drop the recipient;
  the note was correct in every order tested.
- Limits (`docs/rallar-alm-limits.md`, Carriers): a report later than the 1 s wait, lost or absent
  leaves the dropped recipient reading the gap until its bounded hold ends (D713); past the wait
  every recipient reads at least the handed-over sequence, so a late joiner outside the
  handed-over send's audience holds behind it too, which before 5b it did not. The notes are never
  pruned and every RTC send of the track lists them; on fake-indexeddb an admission took about 3
  to 4 ms with 0 or 10 notes on its track, 7 ms with 100 and 55 ms with 500 (p50). A handed-over
  sequence the WS leg never admits stays on the room floor until its message expires: the WS leg
  refuses it (capacity, a track's rate), the readmit throws (`writeFallback` in
  `browser-message-fallback-controller.ts`), or the page closes between the end's commit and the
  WS admission. No report is asked for, so every RTC send of the track pays the 1 s wait once for
  it, and past the wait outsiders and late joiners read the sequence and hold behind it until
  D713's bound; a scratch run measured the next send's wait at 1 068 ms and the one after at
  54 ms.
- The AppInbox confirmation of the report's dropped-position rows, ruled on 2026-12-19. Question:
  "RTC connection (#1204): This writes outside AppInbox. It departs from the rule 'AppInbox is
  mandatory for every incoming database mutation'. Rows written: one 'dropped-position' row per
  dropped recipient of a handed-over message, in the page's own ALM outbound store (browser
  IndexedDB or memory; no server database). Path: an incoming ordering report from the server,
  ALOutboundOrderingReportAdmission to toALOutboundOrderingReportCommit, in the same fenced commit
  as the existing sent-position rows. What AppInbox would cost instead: not measured (AppInbox is a
  server pipeline; this row is browser-local, as its registered sibling rows are). Do you approve
  the write?" Options: "Approve as built (Recommended)", "Refuse". Answer: "Approve as built
  (Recommended)". The registry entry `alm-outbound-admission` in
  [the AppInbox direct-write registry](../../app-inbox-direct-write-registry.md) records it.
- The AppInbox approval (B) of the hand-over end commit's two changes, ruled on 2026-12-19, its own
  approval and not covered by the dropped-position approval above: the `mayHoldPeerIds` stamp on the
  ended sent row, and the completion of the message's RTC send rows still new or awaiting their
  first retry. Question: "RTC connection (#1204): This writes outside AppInbox. It departs from the
  rule 'AppInbox is mandatory for every incoming database mutation'. It widens an existing write:
  the hand-over's end commit, in the page's own ALM outbound store (browser IndexedDB or memory; no
  server database), now also (1) stamps a 'may hold' recipient list on the ended sent-position row
  and (2) completes the message's RTC send rows that are still new or awaiting their first retry,
  through the existing ended-sends path. Path: the RTC end of a hand-over, in one fenced commit.
  What AppInbox would cost instead: not measured (AppInbox is a server pipeline; these rows are
  browser-local). Do you approve the write?" Options: "Approve as built (Recommended)", "Approve the
  list, not the row completion", "Refuse". Answer: "Approve as built (Recommended)". The same
  registry entry records it.
- Risk 1, in the plan's words: "RTC may already have delivered sequence S to `d` before the
  hand-over; `d` then drops S as stale if S+1 arrives first." Earlier answer: "Get evidence first
  (Recommended)". Then, on 2026-12-19, the question: "RTC connection (#1204), the late-RTC-copy
  risk, with the evidence you asked for. Shown in tests against the real receiver: with the
  'dropped' note, if RTC had already put message 2 on the wire to d, then the send is handed over
  and the WS server drops d, arrival order 1, 3, 2 delivers [1, 3] and throws 2 away; main delivers
  [1, 2, 3]. But if 2 never arrives, the note delivers [1, 3] while main delivers [1] and d's track
  stalls for good (400 s simulated, nothing more delivered). The bad case needs four things at
  once: a receipt-tracked hand-over, d's WS down while its RTC link is alive, d still in the room,
  and 2 arriving after 3 (a relay retry or layout change). Which should be built?" Options:
  - "Note only recipients RTC cannot have reached (Recommended)": at hand-over, read which
    recipients RTC already served or confirmed and mark them 'may hold this message'; the report
    writes no note for them; keeps R7; one read per send row at each hand-over and one per report
    that names drops; no new row kind; cost not measured; left over: if RTC reached d but the
    message is lost for good, d stalls as on main.
  - "Keep as built, state a limit".
  - "Receiver gives up on a gap after a bound".
  - "Record every RTC send per recipient".
- Answer to risk 1: "Note only recipients RTC cannot have reached (Recommended)". As built in #1204:
  - The stamp: the recording carrier's own end of a hand-over (`writeALOutboundMessageEnd`) reads
    the RTC row's canonical row and each send row it names, and writes `mayHoldPeerIds` on the
    ended sent row in the end's commit: every recipient the row records that a send serves which a
    carrier claimed or sent (RESERVED, COMPLETED, or a counted attempt), or that answered the
    receipt (acknowledged, outside the audience or refused). A send row gone counts for every
    recipient, and so does a claimed or sent one that serves every recipient. A send this page
    completed without sending after its in-memory hand-over mark
    (`ALOutboundSendControls.recordEndedBeforeEffect`, from the lane's settle-before-effect read),
    while its row still reads that first claim (attempt 1), and a send no carrier claimed (NEW, or
    RETRY with no counted attempt: a not-ready carrier submitted nothing) count for none, whomever
    they serve; a recorded send another tab claimed again after this page's lease lapsed counts. The
    end commit completes each unclaimed one under its read's guard, as an admission past a
    superseded sequence does. The decoder
    refuses a stamp naming a recipient the row does not record.
  - The report: the WS leg reads the RTC row (one more read, only for a report that names drops)
    and writes no dropped-position row for a stamped recipient; with no stamp (the row ended
    another way before the hand-over) it writes none, which is `main`'s behaviour. An end retained
    as work after a conflict stamps when it runs (`runEnd`, which ends it as `handed-over`); only
    the floor waits for the WS leg's admission, since a retained end has no `handOverFloorAtMs`.
  - Proven against `ALInboundMessageRuntime` at `d` (rtc-peer source `b`): RTC sent 2 toward `d`
    before the hand-over, the WS server drops `d`, arrival 1, 3, 2 delivers [1, 2, 3] and 3 states
    `d` at 2; RTC never sent 2, the WS server drops `d`, 3 states `d` at 1 and [1, 3] is
    delivered.
  - Measured on fake-indexeddb (scratch benchmark, not committed): the end read of a hand-over
    with one send row takes 2 more store operations (9.1 against 7.15) and about 0.05 to 0.3 ms
    more; a report naming drops takes 1 more (11 against 10), within the run's noise in time.
  - Left over, stated in `docs/rallar-alm-limits.md`: if RTC reached `d` (a claimed or sent
    send, or a receipt answer) but the message is then lost for good, `d` stalls as on `main`
    until its bounded hold ends (D713) or resync. An end that read a claim in flight, or another
    tab's claim, counts it as reached.
- Code and tests:
  `packages/shared/alm/outbound/admission/sequencing/al-outbound-dropped-positions.ts`,
  `packages/shared/alm/outbound/admission/al-outbound-ordering-track-keys.ts`,
  `packages/shared/alm/outbound/admission/to-al-outbound-sent-position-priors.ts`,
  `packages/shared/alm/outbound/admission/sequencing/al-outbound-room-sent-floor.ts`,
  `packages/shared/alm/outbound/admission/sequencing/compute-al-outbound-sequence-mint.ts`,
  `packages/shared/alm/outbound/server-control/compute-al-outbound-ordering-report-admission.ts`,
  `packages/shared/alm/outbound/server-control/read-al-outbound-report-track-positions.ts`,
  `packages/shared/alm/outbound/message-end/write-al-outbound-message-end.ts`,
  `packages/shared/alm/outbound/message-end/compute-al-outbound-hand-over-holders.ts`,
  `packages/shared/alm/outbound/admission/sequencing/read-al-outbound-stored-sends.ts`,
  `packages/shared/alm/outbound/lane/al-outbound-send-controls.ts`,
  `packages/tests/shared/alm/outbound/al-outbound-ws-leg-origin-record.test.ts`,
  `packages/tests/shared/alm/outbound/al-outbound-hand-over-late-rtc-copy.test.ts`,
  `packages/tests/shared/alm/outbound/message-end/compute-al-outbound-hand-over-holders.test.ts`,
  `packages/tests/shared/alm/outbound/message-end/write-al-outbound-hand-over-stamp.test.ts`,
  `packages/tests/shared/alm/outbound/server-control/to-al-outbound-ordering-report-commit.test.ts`,
  `packages/tests/shared/alm/outbound/admission/sequencing/al-outbound-dropped-positions.test.ts`,
  `packages/tests/shared/alm/outbound/admission/sequencing/al-outbound-room-sent-floor.test.ts`
- Source: #1204; ruling 17 as T1's design recorded it, at
  [`plans/active/alm-fallback-continuity.md`](https://github.com/intact-software-systems/ar-eye-hunter/blob/95b78b32bf6b284719222d53b9bb00bf4cd1ca83/plans/active/alm-fallback-continuity.md)
  on `main` before #1204 deleted the plan.

### D1186

- Date: 2026-12-23
- Status: In force
- Question: as the measuring session wrote it for the maintainer: "A connection drop of more than about 1.5 seconds keeps
  a page offline for about 15 seconds, even if the network is back after 2. Should the page come back sooner?"
- Options, word for word, in the order given:
  - "Come back within about 2 seconds of the network (Recommended)": "trial B. Two files, no server change, no database
    write. After a server restart each page would ask every 2 to 3 seconds instead of every 20, so random spread between
    pages should be added; many pages at once was not measured."
  - "Only stop counting requests that got no answer": "trial A. One file. Helps drops of about 1.5 to 7.5 seconds; longer
    ones stay as today."
  - "State it as a limit": "no code. A drop over 1.5 seconds costs about 15 seconds, and one over 15.5 seconds about 31."
- Decision: taken by the coordinating session on the maintainer's behalf, 2026-12-22, who can overturn it: the first
  option, on the condition that many pages at once were measured first, that the server copes, and that nobody waits
  longer than before. "a 429 or 503 there must still slow the pages down." While its ticket requests get
  no answer, a page now tries again after 0.5, 1 and 2 s and then every 2.5 s, each wait changed at random by up to half.
  After a try that the server answered, or that hung, the waits double up to 20 s as before. The page stops after 55
  tries or 250 s. A page whose tries fail at once therefore goes on for up to 250 s, where it stopped after 132 s. Its
  ticket circuit breaker no longer counts a request that found no server, except the one that probes after a pause.
- Reason, as the measurements give it: the breaker opened on the third request that got no answer and refused the next two
  tries inside the page. With 100 pages and the API process away for 5 s, in one run each, the
  ticket route saw at most 46 requests in a second instead of 75, none was refused, and the last page was back 9.8 s after
  the server instead of 14.7 s.
- Code and tests: `packages/shared-web/browser/auth/websocket-ticket-http-api.ts`,
  `packages/shared-web/browser/websocket/create-browser-web-socket-queue-box.ts`,
  `packages/shared/services/ws-queue-box-client-service.ts`, `packages/shared/websocket/ws-client-reconnect.ts`,
  `packages/shared/resilience/try-with-policy.ts`;
  `packages/tests/shared-web/auth/websocket-ticket-http-api.test.ts`,
  `packages/tests/shared-web/websocket/create-browser-web-socket-queue-box.test.ts`,
  `packages/tests/shared/services/ws-queue-box-client-reconnect.test.ts`.
- Source: the coordinating session's message of 2026-12-22; #1262, whose description holds the runs.

### D1120

- Date: 2026-12-20
- Status: In force; amended by D1129
- Question: #1195 round 14 rulings. Four questions ruled by the maintainer, each relayed (R-A2 from
  the previous owner's hand-over, Q1 to Q3 by the analysis session through the orchestrator); two
  decisions first made overnight (O1, O2), then ruled by the maintainer in person on 2026-12-20; and
  the outage-loss question (O5), the lane cell's told start (O3) and the never-settling listener
  (O4), ruled by the maintainer in person on 2026-12-20, O3 and O4 first decided overnight. The
  in-person rulings are the maintainer's own picks via question cards, relayed by the analysis
  session. Then, in person on 2026-12-20, a governing statement on time promises and two rulings
  that follow from O5: the merge order, and what `buffered-track-drains` requires over RTC.
- Options: word for word below, the picked option first.
- Decision:
  - **R-A2, the two relayed cells.** Question: "What should #1195 do for these two cells
    (relayed-gap-renewal with receipts, granted-rtc-ordered-relay)?" Answer: "Accept skip here too
    (Recommended)". Option text: "Both cells pass when the message is delivered in order OR exactly
    one skip is told, as in the cell you ruled on. Consequence: until the sender is made faster
    (#1211, slice 4), one lost message on a relayed RTC path will often be skipped rather than
    repaired; the app is always told. #1195 can go on to ready." Not picked: "Wait longer once the
    sender answers"; "Hold #1195 for the sender fix".
  - **Q1, the reason for a message no app code received.** Question as shown: "When an ordered
    message can never be delivered, the page tells the app once, with a reason. Today the reason is
    `delivery-unfinished` whenever the page tried to hand the message to the app and that did not
    complete. That includes two cases where no app code ever received it: the message had already
    expired before any listener ran, or the only listener left mid-delivery. So an app can be told
    'delivery unfinished' about a message it never saw. Either way the app is told once and should
    resync. What should the reason be in those two cases?" Answer: "Keep delivery-unfinished
    (Recommended)". Option text: "The reason means 'a handler may have run'. The app resyncs either
    way, so only the wording differs. Consequence: no code or storage change; the limits page
    already says this; an app cannot tell 'my handler may have half-run' from 'nothing ran'." Not
    picked: "Exact reason when nothing ran".
  - **Q2, a conversation dropped at the cap.** Question as shown: "#1195: each browser page
    remembers its place in at most 256 conversations. When a 257th arrives, the oldest record is
    dropped. If a message then arrives on the dropped conversation, the page no longer knows where
    it was, so it starts again and tells the app `started-here` covering messages 1 up to the one
    before the new message, although the app already received most of those. The app is told once
    and nothing is silent, but the range it is told is too wide. What should happen for a
    conversation dropped at the cap?" Answer: "Keep it and state it (Recommended)". Option text:
    "The app is told once and resyncs. Consequence: no code or storage change; the limits page
    already states it. The told range stays too wide in this rare case, because an exact range
    would need the very record the cap just removed." Not picked: "Keep a marker per dropped one",
    "Raise the cap above 256".
  - **Q3, `held-message-lost`.** Question as shown: "#1195: when the page skips an ordered message,
    it tells the app one of eight reasons. Two of them are close: `held-message-expired` means the
    message's own lifetime ran out while the page was holding it for its turn. `held-message-lost`
    means the message stated no lifetime, and the page's own retention ended before it could
    deliver it. You were told about `held-message-lost` earlier and did not object, but it was
    never ruled, and it is part of the public list apps can see. Should it stay a separate public
    reason?" Answer: "Keep held-message-lost (Recommended)". Option text: "It says something
    different: the message did not expire, the page ran out of time to keep it. Consequence: no
    code change; the public list stays at eight reasons for apps to know." Not picked: "Fold into
    held-message-expired".
  - **O1, seed 15: a skip told twice under refused writes. Ruled by the maintainer in person on
    2026-12-20.** Picked: "Keep it as a limit (Recommended)". Not picked: "Narrow the test's
    excuse", "Never tell twice". The limits page keeps the stated cost: the rule test does not by
    itself catch a tab that never renews; that bug has its own unit test. First decided overnight
    under the maintainer's standing instruction of 2026-12-20 ('Choose evidence first if the
    recommended option is a hand-wave opinion by an agent. Then choose recommended options through
    the night.'), by the analysis session, as option (a); the record of that decision follows.
    Tab A tells a skip, its removal write is refused, its claim renewal is refused, the case's clock
    jumps; A's 5 s claim lapses and tab B tells the skip again. A claim the storage will not let you
    renew cannot be held. Options: (a, chosen overnight) state the limit and let the test accept
    exactly that case: the telling tab committed nothing on that track for at least the claim's
    length and the second telling is by a different tab; (b) make the claim survive refused writes
    (longer lease or renewal retries): moves the window, does not close it; (c) leave seed 15 red. A
    test oracle change made overnight without the maintainer, since ruled as above. Seed-31 caveat:
    "the widened excuse hides one class the rule used to catch, covered by a unit test instead":
    with the seed-31 fix reverted the rule test passes, but the committed teller test `b38629044e`
    fails (2 tests, memory and IndexedDB). Ignoring another tab's claim still fails the rule (pages
    seeds 1, 5). How often a real browser refuses a tab's every write for 5 s: not measured.
  - **O2 (C2), a skip told before the app subscribes. Ruled by the maintainer in person on
    2026-12-20.** Picked: "State it: subscribe first (Recommended)". Not picked: "Replay to a late
    listener", "Hold the notice for a listener". It stays listed as open against Done, as a stated
    limit. First decided overnight under the maintainer's standing instruction of 2026-12-20
    ('Choose evidence first if the recommended option is a hand-wave opinion by an agent. Then
    choose recommended options through the night.'), by the analysis session, as option (a); the
    record of that decision follows. A skip told before an app subscribes to
    `rallar.messages.onOrderingTrackBreak` is lost, and a `local-inbox` reload does not tell it
    again. Options: (a, chosen overnight) keep it and state "subscribe before connecting"; (b) hold
    the notice until a first listener, stalling the conversation up to the notice's lifetime when
    no one listens; needs a shared-web change; (c) tell it again at the next listener without
    holding deliveries (a bounded replay buffer per page). Why it was not settled overnight: (a) it
    is a product choice among three behaviours; the maintainer's "try once for each listener" was
    said about listeners that exist; (b) the maintainer was told earlier, as decided while
    building, that the notice would wait for the first subscriber; this reverses that, on the
    finding that a held notice holds back later messages; (c) it leaves one "skip the app is not
    told" open against the plan's Done section. That a held notice holds back later messages is
    shown by `al-session-notice-teller.test.ts:151-189` and the code
    (`al-inbound-delivery-progress.ts:48`, `al-session-notice-teller.ts:141-150`,
    `compute-al-session-telling.ts:44-51`, `al-inbound-ordered-delivery.ts:430-441`); the stall
    under option (b) itself is inferred, not built. No first-party app is exposed: Relic Hunters
    re-reads after every subscribe (connect, then listeners, then the bootstrap read; pinned by
    "round skip told while connecting" in `relic-hunters-runtime.test.ts`); AR Eye and the
    black-box app do not use the listener.
  - **O5, outage loss (the `buffered-track-drains` rtc failure). Ruled by the maintainer in person
    on 2026-12-20.** Question as shown: "#1195's failed hosted cell is a real loss case. After a
    short RTC outage a sender resends its backlog out of order, 16 at a time with pauses. A #1195
    receiver sees a later message while an earlier one is still in the sender's backlog, waits 7 to
    10.5 s, gives up, then refuses the earlier messages as stale when they arrive. Hosted: 12 of 66
    delivered, 54 refused. Locally under a 6x CPU throttle the branch fails 5 of 5 and main passes 5
    of 5 (main never gives up; it can wait forever instead). What should we do?" Answer: "Fix the
    sender first (Recommended)". Option text: "After an outage the sender resends a conversation's
    backlog oldest first. Built test-first as its own change, coordinated with #1211 which owns that
    code. #1195 stays in draft until it lands, then its cell must pass under the 6x throttle. #1195
    and #1212 land later; no known loss case ships." Not picked: "Land #1195 now, fix sender next",
    "State the limit, no sender fix", "Shrink the test burst". The sender fix is draft PR #1214
    (D1128). #1195 changes no cell and no burst. Superseded as far as ordering goes by the merge-order
    ruling below: #1195 no longer waits for #1214 or #1211, and no 6x run is a condition for it.
  - **O3 (C3e), the told start of `lost-stream-start-bounded` where a run records no told notice.
    Ruled by the maintainer in person on 2026-12-20.** Question as shown: "#1195, a test-strength
    question; nothing changes for apps. When the first message of an ordered conversation never
    arrives, a tab waits 7 to 10.5 s, tells the app 'started here' and delivers from message 2. Some
    test-lab runs do not record what the app is told. There the test still sees 2 and 3 arrive in
    order, 1 never arrive, and the receiver ask for 1, but not the 'started here' notice itself.
    Overnight I accepted that as a stated gap. How should the start be proven in those runs?"
    Answer: "Record the notice in the harness (Recommended)". Not picked: "Accept the stated gap",
    "Add a product diagnostic". Found from the code: the gate `isAlmToldSkipRecorded`
    (`alm-cell-told-skip-waits.ts`) is false only where a caller of `createAlmConformanceRecipes`
    passes no `trackBreakListener`: the Hetzner entries (manifests 18 and 22,
    `hetzner-alm-manifest-entries.ts`, the hosted combined recipe) and unit-test fixtures. The lane
    (`full-stack-alm-conformance.spec.ts`), local and in every hosted Actions lane, always passes
    `record`. The Hetzner entries withhold `lost-stream-start-bounded` on its every carrier (D669;
    pinned in `hetzner-alm-manifest-entries.test.ts`), so no run of the cell went without the
    notice: the overnight record that the hosted combined recipe ran it unrecorded was wrong. Built
    (`7f3f254543`, the pin test red first): the cell waits for the told `started-here` 1-1 whatever
    its caller records; its unrecorded branch, dead in every run, is deleted, and a run that
    recorded none would fail the wait, not pass without it. No second check was added. The gate
    stays: other cells use it, and `volatile-default`, which the Hetzner entries carry, uses it to
    wait for a start-up event of the cell's own connect, which a combined recipe drops. Recording
    was not turned on for Hetzner: it runs no cell with the told check, it would add told-skip guard
    waits to every cell it carries, and manifests 18 and 22 stay as recorded. Not proven: nothing
    left for this cell. The same for the four other cells behind the gate, `715e997592` (one test
    red first for each: "creates %s with the same commands whatever its caller records" in
    `alm-cell-told-skip-guard.test.ts`): `hand-over-late-joiner`, `repair-exhausted`,
    `ordering-skips-told` and the two relayed gap renewal cells, each withheld from Hetzner
    (`hetzner-alm-manifest-entries.ts` :162, :147, :153, :234 and :235; pinned in
    `hetzner-alm-manifest-entries.test.ts` :292, :288, :207, :297 and :298). The control-server port
    model now tells each receiver the gap it gives up. The gate stays for `volatile-default` and
    `granted-rtc-ordered-relay`. First decided overnight under the maintainer's standing instruction
    of 2026-12-20, by the analysis session, as a stated gap: the `entered-2` witness not restored,
    the entry witnessed where no listener is recorded only by 2 and 3 in order, 1 absent, and the
    sender's gap NACK.
  - **O4, a message listener that never settles. Ruled by the maintainer in person on 2026-12-20.**
    Question as shown: "#1195. If an app's message listener for an ordered conversation never
    finishes (its promise never resolves), that conversation delivers nothing more while the tab is
    open: every later message waits behind the stuck one, and the app is not told why. Other
    conversations keep working. It is a bug in the app's listener, but the platform answers it with
    silence. What should the platform do?" Answer: "State the limit, pin with a test (Recommended)".
    Not picked: "Stop and tell the app", "Give up and move on". No product change and no timer.
    Pinned by `al-session-unsettled-listener.test.ts` ("a session whose app listener never settles
    on one ordered conversation", three cases, memory and IndexedDB; `c48c886806`). It shows more
    than the question said. The page's lane hands its claims one at a time (`runClaimedWork` in
    `al-work-loop.ts`; the inbound lane passes no `runClaimGroup`), so the stuck lane delivers
    nothing more at all: not that conversation, not another conversation on the same carrier
    (`beside 1`), not an unordered message. Only the page's other carrier's lane delivers on
    (`other-lane 1`, `other-lane 2`). So "Other conversations keep working" holds only for
    conversations that arrive over the other carrier. Nothing is told while the stuck copies' rows
    last (copies living 600 s, run to 90 s, past the claim's 60 s hold ceiling; the stuck
    conversation has no gap, so no give-up applies). Once their rows end (lifetime plus 10 s; copies
    living 30 s, run to 120 s) the other lane tells each ordered copy the stuck lane holds:
    `delivery-unfinished` for the one the listener holds, `held-message-expired` for the others; the
    unordered copy ends untold; with only the stuck lane running nothing is told. On `main`
    (84b353ee88) the first case's shape freezes the same: delivered exactly `stuck 1`, `other-lane
    1`, `other-lane 2` on memory and IndexedDB, no resync. Adapted for main only where it lacks: no
    session-conversation fixtures (head's `session()` copied inline with a fixed 600 s lifetime,
    `T0`, the storages and a 0.5 s run loop inline), no told-skip listener and no `appHandOvers`
    (lanes straight from `createInboundTestRuntime`, ws and rtc on the same stores; "nothing told"
    read through `onResyncRequired`), only `Date` faked, a 120 s case timeout. First decided
    overnight under the maintainer's standing instruction of 2026-12-20, by the analysis session, as
    the limits page's entry (`f3f1ef9628`, "Stated; not measured"), open against the plan's Done.
  - **O4, again, with the corrected facts. Ruled by the maintainer in person on 2026-12-20.**
    Question as shown: "The facts behind your 'stuck listener' ruling changed. You ruled 'State the
    limit, pin with a test' believing one stuck listener freezes one ordered conversation. The new
    test shows more: an app listener that never finishes stops every message arriving over the same
    carrier (WS or RTC) on that page, other conversations and unordered messages included, because
    that carrier's inbound work runs one item at a time. Messages over the page's other carrier keep
    working. The app is told only via the other carrier, after the stuck message's lifetime plus 10
    s; with one carrier in use, never. main freezes the same way today (shown for one of three
    cases; the other two are running). Do you still want it stated as a limit?" Picked: "Keep as a
    limit, corrected wording (Recommended)". Not picked: "Fix it in its own slice after #1195", "Fix
    it inside #1195". It supersedes the premise of the first O4 ruling, kept word for word above:
    one stuck listener stops its carrier's lane, not one conversation. No product change and no
    timer. Main 84b353ee88, all three cases in head's shape at 34d0a547d4 (memory and IndexedDB,
    `Tests 6 passed (6)`): delivery matches head in every case (cases 1 and 2 `stuck 1`, `other-lane
    1`, `other-lane 2`; case 3 `stuck 1`; `beside 1` and the unordered copy never delivered), so
    main freezes the same way. Telling differs in case 2: main tells the app nothing when the stuck
    copies' rows end (no `onResyncRequired`, no `omitted` ordering position), where head's other
    lane tells `delivery-unfinished` and `held-message-expired`; cases 1 and 3 tell nothing on
    either. Adapted for main only where it lacks: no session-conversation fixtures (head's
    `session()` inline, with the lifetime as a parameter; `T0` and the storages inline); lanes
    straight from `createInboundTestRuntime` on one store pair, with no `appHandOvers`; only `Date`
    faked, as main's `runInboundWorkDueNow` awaits a real `setTimeout(0)`, so no claim renewal runs
    (main has none); "told" read as `onResyncRequired` on either lane, main's only app callback for
    it, with `omitted` ordering positions recorded besides; a 600 s case timeout.
  - **No time promise. Said by the maintainer in person on 2026-12-20, as a governing statement:**
    "This is not something any application or framework can promise: "the message gets there in
    under 10 seconds". It is impossible. It is a best-effort promise." It was said about the summary
    line "the sender must get the repair there in under" the receiver's 7 to 10.5 s wait. What it
    means for the work is not ruled yet. From then on no claim in the pull request, the plan, the
    docs or a decision is worded as a time promise: a wait is a setting the page's timers keep as
    best they can, and a speed is a measurement, stated as one.
  - **Merge order. Ruled by the maintainer in person on 2026-12-20, typed by the maintainer.**
    Question as shown: "#1195 makes the receiver give up on a missing ordered message after 7 to
    10.5 s and tell the app 'skipped'. Today, after a short RTC outage, the sender resends its
    queued messages out of order (4, 5, 6, 55, 7 …). On main the receiver waits and all arrive. With
    #1195 it gives up, and late ones are refused: in one hosted run 12 of 64 were delivered and the
    app was told about the rest; locally it happened 5 of 5 with the CPU slowed 6x and 0 of 5 at
    normal speed. #1214 makes the sender resend in order (failing test exists, fix not built).
    Should #1195 wait for #1214?" (Its "12 of 64" counts the 64 buffered sends; the cell sends 66.)
    Options shown: "Wait for #1214 only (Recommended)"; "Land #1195 now, #1214 after". Answer,
    typed: "We merge whichever is ready first." It supersedes O5's "Fix the sender first
    (Recommended)" as far as ordering goes: #1195 no longer waits for #1214 or #1211, and no 6x run
    is a condition for it.
  - **`buffered-track-drains` over RTC. Ruled by the maintainer in person on 2026-12-20, their own
    pick.** Question as shown: "A correction first: the test cell 'buffered-track-drains' over RTC
    does not block merging. Only its WebSocket run is required; the RTC run is an observation
    nothing waits for. So #1195 can go green with it red. The cell requires all 66 messages
    delivered. With #1195 and the sender still resending out of order, it failed in the one hosted
    RTC run (12 of 66, rest told as skipped) and passes locally at normal speed 5 of 5. How often it
    fails hosted is not measured. Until #1214 fixes the resend order, what should the cell require
    over RTC?" Picked: "Leave the test as it is (Recommended)". Not picked: "Accept told skips over
    RTC"; "Accept skips now, restore in #1214". No assertion of the cell changes; "keep 64"
    (2026-12-19) stands. Until #1214 lands, `buffered-track-drains` can be red in the RTC
    observation. Why: after the cell's RTC hold is released the sender resends its held backlog out
    of sequence order, the receiver gives an earlier sequence up while it still waits at the sender,
    and refuses the late copies as stale. Nothing is silent: each skip is told to the app. Measured,
    not promised: hosted run 50596648729 (job 156122129341, head `d5db4bb48a`) delivered 12 of 66;
    locally, the cell only, head `6132d3e757` failed 5 of 5 under a 6x CPU throttle and passed 5 of
    5 unthrottled, and `main` passed 5 of 5 both ways. How often it fails hosted is not measured.
    The RTC run is an observation nothing waits for; the cell's `ws` run is required. Its cause is
    entered in the lane's flake ledger (`alm-lane-flake-causes.json`, key
    `rtc/two-agent/buffered-track-drains`), though the ledger lists every failure of that key
    against it; the entry's text says which failures it explains (a failure whose artifact shows
    another cause is not explained by it); the ledger is a report and excuses or reruns nothing.
- Reason, as the picked options give it: R-A2, the app is always told and #1195 can go on to ready;
  Q1, the app resyncs either way, so only the wording differs; Q2, an exact range would need the
  record the cap just removed; Q3, the message did not expire, the page ran out of time to keep it.
  O1 and O2: as each states. O5: no known loss case ships. O3: every run of the cell records the
  notice, so the existing told check runs in each. O4: as the picked option states, the limit is
  stated and pinned; ruled again with the corrected facts, the corrected wording. Merge order: as
  typed. The cell over RTC: the test stays as it is. The principle: no application or framework can
  promise a delivery time.
- Limits (`docs/rallar-alm-limits.md`): Q1's entry on `delivery-unfinished` with nothing after it,
  Q2's on the 256 ordering snapshots, Q3's `held-message-lost` in the entry closed by #1195; O1 and
  O2 in the entry on telling each skip once, both ruled by the maintainer on 2026-12-20. O5 and the
  cell over RTC: the entry on a backlog resent out of order after an RTC outage, open until #1214.
  The principle: the page's reading note that its times are settings or measurements. O3: no
  limits entry. O4: the entry on a message listener that never settles, ruled by the maintainer on
  2026-12-20.
- Code and tests: R-A2,
  `packages/shared-test/rallar-bb-test/conformance/alm/scenarios/relay-path/relayed-gap-outcome.ts` and
  `packages/tests/shared-test/alm-relayed-gap-outcome.test.ts`; O1, the excuse
  `isRetoldPastALapsedClaim` in `packages/tests/shared/alm/inbound/session-gap-rule-checks.ts` and
  the committed seed 15 case; O2,
  `packages/tests/shared/alm/inbound/session-conversation/al-session-late-track-break-listener.test.ts`
  and `apps/relic-hunters-v1/tests/relic-hunters-runtime.test.ts`. Q1 to Q3: no change. O5: no
  change in #1195; the sender change is #1214's (D1128). The cell over RTC: no assertion changed;
  its cause entered in
  `packages/shared-test/rallar-bb-test/conformance/alm/ledger/alm-lane-flake-causes.json`. O3,
  `packages/shared-test/rallar-bb-test/conformance/alm/scenarios/fault-streams/lost-stream-start-bounded.ts`
  and its pin in `packages/tests/shared-test/alm-conformance-fault-streams.test.ts`; O4,
  `packages/tests/shared/alm/inbound/session-conversation/al-session-unsettled-listener.test.ts`; the four
  other cells (`715e997592`), pinned in `packages/tests/shared-test/alm-cell-told-skip-guard.test.ts`.
- Source: #1195, round 14;
  [`plans/active/alm-ordered-delivery.md`](../../../plans/active/alm-ordered-delivery.md), section 2.

### D1121

- Date: 2026-12-19
- Status: In force; amended by D1251
- Question: What is the live delivery contract?
- Options: recorded below, selected option first unless the answer supplies a separate ruling.
- Decision: ALM offers immediate events and paced latest values. After any sender pacing, attempt delivery once end to end. Drop on pressure, return the local result without waiting for a queue, a worker or the network (over RTC after signing, as ruled below) and never infer receipt. Enforce topic permission, bounded capacity, duplicate suppression and expiry. WebSocket unicast and ICE candidates come first. Offers and answers require separate evidence.
- Reason, as the plan states it: The previous signaling worker could leave a short-lived signal waiting until expiry. Staging has independent value for replaceable streams.
- Code and tests: `packages/shared/webrtc/ws-rtc-signaling-transport-using-ws-q-box.ts`, `examples/room-live-channel/README.md` (existing boundaries).
- Source: Maintainer design discussion for the live delivery plan (`plans/active/live-delivery.md`), [#1194](https://github.com/intact-software-systems/ar-eye-hunter/issues/1194).

> What should an application be promised when it sends a live message? I recommend one immediate attempt. If the destination or transport can’t accept it now, Rallar reports that outcome and never queues it for later delivery. A successful local write still doesn’t prove receipt.
>
> Selected: “One immediate attempt, drop under pressure”
>
> Other options: “Allow a short bounded wait for capacity” / “Keep only the latest pending value per stream”

> Rallar’s existing `purpose: 'live'` stages replaceable values such as poses until the next scheduled send. ICE candidates are distinct events. How should apps select immediate delivery?
>
> Selected: “Offer two explicit live modes, immediate events and paced latest values”
>
> Other options: “Make all live sends immediate and move pacing to applications” / “Keep immediate mode internal to ALM for now”

> Which RTC signals should adopt immediate delivery first? The browser currently retries rejected signaling once after 250 ms because losing an offer can strand negotiation. I recommend ICE candidates first and separate proof of negotiation recovery before moving offers and answers.
>
> Selected: “ICE candidates first, then prove offers and answers separately”
>
> Other options: “Plan all three together, with explicit negotiation recovery” / “Keep offers and answers on their existing delivery path indefinitely”

> Should the lightweight live path extend all the way from the sending application to the receiving application?
>
> Selected: “End-to-end immediate delivery (recommended)”
>
> Other options: “Server-side only” / “Server and sender only”

> Which addressing modes should immediate live delivery support?
>
> Selected: “Unicast, multicast and room broadcast (recommended)”
>
> Other options: “Unicast only” / “Unicast and multicast only”

> What guarantees should immediate live delivery provide?
>
> Selected: “No ordering guarantee, with lightweight duplicate protection (recommended)”
>
> Other options: “No ordering or duplicate protection” / “Configurable ordering”

> When Rallar receives a live message, how should it invoke application code?
>
> Selected: “Invoke immediately without awaiting completion (recommended)”
>
> Other options: “Invoke immediately and await completion” / “Dispatch through a separate application execution queue”

> How should Rallar protect itself when applications generate more live traffic than the transport or receiver can handle?
>
> Selected: “Bounded capacity at each delivery boundary (recommended)”
>
> Other options: “Transport limits only” / “Adaptive capacity management”

> What should the sending application receive when it sends an immediate live message?
>
> Selected: “Immediate local result with independent diagnostics (recommended)”
>
> Other options: “Fire and forget” / “Optional end-to-end delivery feedback”

> Should immediate live delivery be available over both WebSocket and WebRTC data channels?
>
> Selected: “WebSocket and WebRTC (recommended)”
>
> Other options: “WebSocket only”

> Who decides whether immediate delivery is allowed?
>
> Selected: “Application requests, topic policy authorizes (recommended)”
>
> Other options: “Application decides” / “Platform-defined topics only”

> Should paced live delivery reuse the immediate path?
>
> Selected: “One lightweight live delivery path with optional sender-side pacing (recommended)”
>
> Other options: “Separate delivery implementations”

> Should immediate live messages have a configurable maximum size?
>
> Selected: “Configurable limits per transport and topic (recommended)”
>
> Other options: “One universal limit of 8 KB” / “Support transparent fragmentation”

> The plan promises that an immediate send returns its result at once, in the same step, on WebSocket and on RTC. But every RTC room send is signed since #1005, so a room member cannot send under another member's name, and signing in the browser cannot be done in the same step (it is asynchronous; all sends today return a promise). What should an immediate send over RTC do? (Asked in a review of the plan, 2026-12-19.)
>
> Selected: “Keep signing, result a moment later (Recommended)”
>
> Other options: “Unsigned immediate RTC sends” / “Immediate mode on WebSocket only”

### D1196

- Date: 2026-12-23
- Status: In force
- Other entries: amends D702 (where a streak starts); D1129 (stays paused); D1131. D1146 and D1192 are on the branches
  of #1237 and #1233.
- Question: how does the ALM conformance lane run its test page? It opened React's development build of the black-box
  page, which slows down as the page's event history grows.
- Options: not put as a question card. Measured: the development build, the same build with its redraw limited to one
  in 5 s, and the production build.
- Decision: the coordinating session, under the maintainer's delegation: the lane runs the production build. For the
  ALM lane's two scripts only; the other suites keep the page server they had, and several of them, such as
  `full-stack-shared-deadline-poll`, need the development server to load source files. Conditions: the build runs in the lane's own job and counts against its time limit; the
  lane fails when the build is missing or another server holds the page's port; no second, test-only variant of the
  page; the page is built from the source of the commit under test.
- Reason: it removes a wait that grows with the page's event history, and under the load below a run costs a third of the
  processor time (API, browsers and runner together). The page keeps
  every event and redraws at most every 100 ms. At each redraw React's development build compares every changed input,
  the whole event history among them. Median wait of a `local-outbox` send from stored to first attempt, 5 sends a
  second over `rtc`, API in memory, 2 cores, two runs each (the first development run failed, its second phase not finishing in time):

  | Page                               | First phase | Second phase   | Third phase       | Processor time a run |
  | ---------------------------------- | ----------- | -------------- | ----------------- | -------------------- |
  | Development build                  | 165 / 35 ms | 3,397 / 973 ms | 13,675 / 5,731 ms | 422 / 417 s          |
  | Development build, redraw each 5 s | 22 / 160 ms | 25 / 21 ms     | 22 / 23 ms        | 183 / 187 s          |
  | Production build                   | 27 / 22 ms  | 20 / 21 ms     | 21 / 18 ms        | 133 / 139 s          |

- Measured after the change was written: on one long-open page the lane's red cells follow the page build. Whole
  three-agent family (`full` scope), one machine, 2 cores, API in memory, `main` at c5968f0bb, two runs a side, the second
  pair in reverse order:

  | Carrier                | Page        | Runs failed | Cells red in both runs                                                              | Length            | Start to `receipted-relay-path` |
  | ---------------------- | ----------- | ----------- | ----------------------------------------------------------------------------------- | ----------------- | ------------------------------- |
  | `rtc`                  | Development | 2 of 2      | `granted-rtc-ordered-relay`, `relayed-gap-renewal`, `granted-rtc-edge-order-stream` | 2,042 and 1,774 s | 1,035 and 928 s                 |
  | `rtc`                  | Production  | 0 of 2      | none                                                                                | 726 and 723 s     | 495 and 501 s                   |
  | `rtc-with-ws-fallback` | Development | 2 of 2      | `hand-over-mid-stream`                                                              | 817 and 769 s     | not read                        |
  | `rtc-with-ws-fallback` | Production  | 0 of 2      | none                                                                                | 487 and 483 s     | not read                        |

- Not shown: that a slower machine cannot fail the production page, or that every red of these cells had this cause.
  Each cell run alone on a fresh page, failed of 4 runs a side:

  | Cell                        | Carrier                | Cores | Development build | Redraw limited |
  | --------------------------- | ---------------------- | ----- | ----------------- | -------------- |
  | `hand-over-mid-stream`      | `rtc-with-ws-fallback` | 2     | 1                 | 0              |
  | `hand-over-mid-stream`      | `rtc-with-ws-fallback` | 1.75  | 0                 | 0              |
  | `relayed-gap-renewal`       | `rtc`                  | 2     | 0                 | 0              |
  | `granted-rtc-ordered-relay` | `rtc`                  | 2     | 0                 | 0              |
  | `buffered-track-drains`     | `rtc`                  | 2     | 1                 | 0              |

  At 1.5 cores `hand-over-mid-stream` failed 2 of 2 on the development build and 1 of 2 with the redraw limited, so the
  page is at most a part of its cause. Earlier the same night it failed 17 of 18 at 2 cores on the development build; the container was restarted in between, and the later machine was probably faster, so the
  two sets do not compare.
- D1129 stays paused: nothing here meets its conditions for reopening. The measurements behind D1129's "does not pay for itself" were taken on the development build, so they are taken again if it is ever reopened.
- What follows: the lane's times, its milliseconds an operation and its failure rates from before and after this change
  do not compare. Waits measured late in the life of the development page do not measure how long a player's page
  waits; a defect they exposed (D1131, D1146) stands on its own tests. D1192's 540 s and its counts describe the
  development page only. The lane also no longer runs the messaging beside a page that starves it by accident.
- Also decided by the coordinating session under the same delegation: a carrier's ten green counted runs (D702) start
  at the first `main` run on the production page and never span the change, which is the stricter reading of D702;
  older failures still need a recorded cause. The ledger does not know the page build, so runs before the change are
  left out by the reader.
- D1146's fix (#1237) also bears on `rtc`. If both land close together, a greener `rtc` can come from either; the
  commits of the `main` runs tell them apart.
- Code and tests: `apps/rallar-black-box/playwright-full-stack-page-server.ts`,
  `packages/tests/rallar-black-box/full-stack-page-server.test.ts`; `RALLAR_BLACK_BOX_PAGE_BUILD` in the two
  `test:rallar:full-stack:*:alm` scripts.
- Source: the coordinating session, 2026-12-23, on the implementing session's measurements; #1266, and the family runs of the same day. The id was given by the
  coordinating session.

### D1224

- Date: 2026-12-23
- Status: In force
- Other entries: D573 (one gap's reports are one repair attempt), D1160 (its card on ordered sends without a receipt),
  D1196 (the faster page).
- Question: `buffered-track-drains` over `ws` lost its last message in gate run 51271651884 (65 of 66). How does the
  cell stop failing for that reason without testing less of the server's drain?
- Cause: since #1195 the sender held its 64 later sends and released them together. The page emptied them in 0.94 s,
  past the WS server's send rate for one session (20 a second, burst 40). The server refused four as `overloaded`. A
  refused send without a receipt comes back only when a later sequence shows its gap, and seq 66 is the last.
- Options: not put as a question card.
  - A closing send: one more ordered message, seq 67, once the burst has left the page and the rate has refilled.
  - Paced sends: over `ws` the 64 are not held. They leave as they are sent, 75 ms apart, at most about 13 a second.
  - Raise the lane's session send rate. Not needed, so the ruling of 2026-12-09 (S7-T2), every other caps figure the
    default, stands; so does the one of 2026-12-19, 64 sends.
- Decision: the coordinating session, under the maintainer's delegation: paced sends over `ws`. `rtc` keeps the hold,
  since its receiver gives a gap up after 7 to 10.5 s.
- Reason: the closing send repairs the fault the cell must catch. With the page made to lose every frame after the first
  34 distinct ones, it still ended at 67 of 67 arrivals: 64 to 66, never repaired in the held form, were repaired once
  seq 67 had left. The paced cell ends at 35 of 66. The cell alone over `ws`,
  PostgreSQL, production page:

  | Case                                      | Held and released (before) | Closing send           | Paced sends      |
  | ----------------------------------------- | -------------------------- | ---------------------- | ---------------- |
  | Server burst lowered to 20                | failed 3 of 4              | passed 4 of 4          | passed 2 of 2    |
  | Default limits                            | passed 1 of 1              | passed 1 of 1          | passed 12 of 12  |
  | Page loses every frame after the first 34 | failed, 63 of 66           | failed, but 67 arrived | failed, 35 of 66 |
  | Server does not release past seq 34       | failed, 34 of 66           | failed, 34 of 67       | failed, 34 of 66 |

  The closing send's run with the lost frames failed at the receiver's wait for the sender's cue, not at the count; why
  the cue did not come was not established. The paced cell also passed once at 1.5 cores and once at 1 core, and in one
  whole `ws` two-agent family at 4 cores.
- Not covered any more: over `ws`, the browser draining a held backlog of 64 in one burst, which #1195 had brought in
  with the hold.
- Not shown: that no run can pass the rate. The pace is the page's; a long stall followed by a fast drain could still
  bunch more than 44 frames. Neither form catches D573's fault when it is put back; its unit test does.
- Open: in one run of the held form at burst 20 a gap's repair was itself refused, and the 61 messages behind it did not
  arrive in the 22 s left. The server had armed no renewal timer for that gap: a WS copy asks only for the send its
  carrier prior names, and `computeALInboundNewlyMissingRanges` arms timers only above the highest sequence held, so
  when seq 60 arrived first only 59 got one. The coordinating session made that its own work; nothing in the platform
  changes here.
- Code and tests: `scenarios/fairness/buffered-track-drains.ts`, `alm-conformance-fairness.test.ts`; the cause is in
  `alm-lane-flake-causes.json`.
- Source: the coordinating session, 2026-12-23, on the implementing session's measurements; #1273. The id was given by
  the coordinating session.

### D1122

- Date: 2026-12-19
- Status: In force; amended by D1254
- Question: When may a replica deliver a live message?
- Options: recorded below, selected option first unless the answer supplies a separate ruling.
- Decision: Only with current, scoped, in-memory ownership and permission evidence. PostgreSQL remains authoritative. Propagate changes and reconcile separately. Fence the old owner by acknowledgement or proven safe expiry before activating its successor. Fail closed on uncertainty. This rule concerns the new live path. D860 still governs ordinary local-first replies.
- Reason, as the plan states it: A stale socket can take a send intended for its successor. A durable read for each signal delays unrelated work behind it.
- Code and tests: `apps/api-v1/src/runtime/rtc-topology/authorised-ws-connection-registry.ts`, `packages/tests/shared-server/rallar-system/communication/rtc-signaling-cluster-delivery.test.ts` (existing boundaries).
- Source: Maintainer design discussion for the live delivery plan (`plans/active/live-delivery.md`), [#1194](https://github.com/intact-software-systems/ar-eye-hunter/issues/1194).

> During a reconnect, the old replica may still believe it owns the socket. What should Rallar guarantee? I recommend fencing the old owner before activating the new one. That can delay reconnect if the old replica is unreachable, while ordinary live sends stay immediate.
>
> Selected: “Fence the old owner before activation and drop while ownership is uncertain”
>
> Other options: “Activate immediately and tolerate brief loss or duplicate delivery during handover” / “During handover, publish through the cluster and deduplicate at the recipient”

> How should a replica determine where to send a live message?
>
> Selected: “Maintain a distributed in-memory ownership registry (recommended)”
>
> Other options: “Broadcast to every replica” / “Directed routing with broadcast on unknown ownership”

> How should replicas keep their ownership registries synchronized?
>
> Selected: “Authoritative PostgreSQL state with event-driven updates and reconciliation (recommended)”
>
> Other options: “PostgreSQL notifications only” / “Distributed ownership entirely in memory”

> When a browser reconnects to a different replica, how should we ensure the previous replica stops delivering messages?
>
> Selected: “Wait for explicit acknowledgement or lease expiry (recommended)”
>
> Other options: “Wait for acknowledgement with a short timeout” / “Immediately activate the new generation”

> How should Rallar maintain the information needed to authorize live traffic?
>
> Selected: “Maintain an event-driven, in-memory authorization view (recommended)”
>
> Other options: “Reuse the existing room membership cache” / “Validate room membership through PostgreSQL for every message”

> How should we enforce room membership and permissions?
>
> Selected: “Maintain authorization at both endpoints (recommended)”
>
> Other options: “Authorize only when establishing the peer connection” / “Restrict immediate room delivery to WebSocket”

### D1167

- Date: 2026-12-22
- Status: In force
- Question 1: as the coordinating session put it on a question card: "Grumpy Town players can lose
  their controls when the direct connection is blocked and the game uses the server route instead. How
  should it be fixed?"
- Options, word for word, in the order shown:
  - "1 second in this game (Recommended)": "Only the server-route controls in Grumpy Town live longer.
    Small change, failing test first; it must also show that an older press never overrides a newer
    one."
  - "Better clock check": "After a slow check the platform checks again soon, so short lifetimes keep
    working in every app. Changes the platform; not built or measured."
  - "Both": "The game fix now, and the clock check as its own measured platform work afterwards."
  - "Accept it": "Stated as a limit of play without a direct connection."
- Question 2: "In Grumpy Town, should the live positions of other players over the server route also be
  valid for 1 second, like the controls?"
- Options, word for word, in the order shown:
  - "1 second too (Recommended)": "Other players keep moving on a slow connection, at worst shown about
    1 second late. Same small pull request, failing test first."
  - "Keep 250 ms": "Players on a slow connection see others move in steps. The browser test is changed
    to accept that."
- Decision: the maintainer, 2026-12-22, relayed by the coordinating session: "1 second in this game
  (Recommended)" and "1 second too (Recommended)". RTC is unchanged.
- Reason, as the chosen options give it: the options' own text above.
- Code and tests: `apps/grumpy-town/src/match/realtime/town-match-transport.ts`,
  `packages/tests/grumpy-town/match-transport.test.ts`,
  `packages/tests/grumpy-town/match-simulation.test.ts`.
- Source: the maintainer's answers of 2026-12-22 to two question cards of the coordinating session,
  relayed by it.

### D1237

- Date: 2026-12-23
- Status: In force. Decided by the coordinating session under delegation, not by the maintainer.
- Question: when Grumpy Town's players have no direct (RTC) connection, the server never delivers about 17%
  of the host's checkpoint messages, and a round can pause although nobody left. What should give way?
- Cause: the server takes 20 sends a second from one player, with a burst of 40 and a floor of 2 a second
  for each stream, and drops the rest, whatever they carry. A host that sends its poses over WS too offered
  about 23 a second. With the rate raised in the test server only, nothing was lost.
- Decision: while a live frame (poses, controls) needs WS for any recipient, live frames go at most every
  100 ms; with RTC to everyone they keep the 50 ms cadence. Checkpoint messages are never held back. A
  guest addresses its controls to the host only, since nobody else uses them. The server's limits stay.
- Not taken: a higher server limit, which the coordinating session ruled out; a new pacing mechanism, since
  the shared cadence function that Dropworks uses is enough.
- Measured, everything over WS, no added delay, `main` at a5148bdd0 without and with the change:

  | Players and length     | Host's checkpoint messages lost, before | After      | Confirmed states a second, before / after |
  | ---------------------- | --------------------------------------- | ---------- | ----------------------------------------- |
  | 2, three runs of 1 min | 143 of 858                              | 0 of 1,545 | 1.2 to 1.6 / 3.6 to 3.9                   |
  | 3, three runs of 1 min | 91 of 887                               | 0 of 1,334 | 1.4 to 1.6 / 3.1 to 3.2                   |
  | 2, two runs of 3 min   | not run                                 | 1 of 4,273 | not run / 3.9 to 4.0                      |

  Lost counts acknowledgements and commits. One of the three 2-player runs without the change paused, for
  3.5 s; no run with it did.
- Known limits:
  - A checkpoint costs the host three sends, at most 15 a second by its 100 ms exchange, so a fast host can
    still pass the rate for a while and lives on the burst. The host's acknowledgement of its own proposal
    says nothing new; leaving it out would save a third, and is a protocol change of its own.
  - More live frames arrive more than 250 ms after the last one, when a receiver stops using it: 0.3% of
    them against 0.03%, at most 288 ms. Before the change single gaps reached 2.2 s.
  - One recipient without RTC lowers the rate for the others too.
- Code and tests: `apps/grumpy-town/src/match/realtime/town-match-transport.ts`,
  `apps/grumpy-town/src/match/realtime/to-town-frame-recipients.ts`,
  `packages/tests/grumpy-town/match-transport.test.ts`,
  `packages/tests/grumpy-town/to-town-frame-recipients.test.ts`.
- Source: the coordinating session, 2026-12-23, which gave the id.

### D1123

- Date: 2026-12-19
- Status: In force
- Question: How do Rallar Server replicas communicate?
- Options: recorded below, selected option first unless the answer supplies a separate ruling.
- Decision: Use a general Rallar Server transport. Live delivery defaults to direct native Bun WebSockets over mutually authenticated links. The later transport choice narrows the database-free requirement to that path. An explicit live override may select PostgreSQL NOTIFY for remote publication only. No live fallback. Discover replicas through PostgreSQL and reuse existing leases where possible. Heartbeats never transfer ownership.
- Reason, as the plan states it: Live delivery needs a direct path independent of database scheduling and a way to compare transports without changing application semantics.
- Code and tests: `apps/api-v1/src/db/create-postgres-live-ws-notice-transport.ts`, `apps/api-v1/src/db/api-v1-database-lifecycle.ts` (existing boundaries).
- Source: Maintainer design discussion for the live delivery plan (`plans/active/live-delivery.md`), [#1194](https://github.com/intact-software-systems/ar-eye-hunter/issues/1194).

> For live messages crossing API replicas, should the plan require a transport independent of PostgreSQL? I recommend making that the target, with PostgreSQL retained for connection ownership and recovery. This adds an inter-replica transport to operate.
>
> Selected: “Require a database-free live path across replicas”
>
> Other options: “Keep PostgreSQL NOTIFY if it can accept immediately or drop” / “Leave the transport choice open pending a measured comparison”

> How should replicas exchange live events? For the current three replicas I recommend persistent, authenticated links directly between replicas, with a replaceable transport interface. A dedicated broker would add infrastructure but could simplify a larger fleet.
>
> Answer: “Agreed. Plan it as a general Rallar Server capability with native Bun WebSockets as the first implementation and live delivery as the first consumer. Make it easy to configure between pg notify and bun-ws.”
>
> Options: “Direct links between replicas first” / “Use a dedicated pub/sub broker first” / “Define the contract now and compare transports before choosing”

> Should transport selection apply globally or per capability?
>
> Selected: “Global default with capability-specific overrides (recommended)”
>
> Other options: “Global configuration” / “Explicit configuration per capability”

> How should replicas find each other when they start?
>
> Selected: “Automatic discovery through PostgreSQL (recommended)”
>
> Other options: “Static configuration” / “Support both”

> What should happen when `bun-ws` is configured but the connection to another replica is unavailable?
>
> Selected: “Drop immediately (recommended)”
>
> Other options: “Fall back to PostgreSQL NOTIFY” / “Make fallback configurable per capability”

> How should replicas connect to each other?
>
> Selected: “Full mesh with one bidirectional connection per pair (recommended)”
>
> Other options: “Two directional connections per pair” / “Central relay”

> We agreed that live delivery should be database-free, while also making it easy to switch between `postgres-notify` and `bun-ws`. How should those requirements coexist?
>
> Selected: “Support both transports for immediate live delivery (recommended)”
>
> Other options: “Require `bun-ws` for immediate live delivery”

> How should Rallar Server replicas establish trust when connecting through `bun-ws`?
>
> Selected: “Mutual TLS (recommended)”
>
> Other options: “Shared cluster secret” / “Shared secret initially, mutual TLS later”

> How should Rallar determine whether a direct replica connection is healthy enough to carry live traffic?
>
> Selected: “Independent transport heartbeats (recommended)”
>
> Other options: “Rely on WebSocket connection state” / “Reuse the PostgreSQL server lease for transport health”

### D1191

- Date: 2026-12-23
- Status: In force
- Other entries: D711, which adds the row; D191, whose cap evicts the tracks it names.
- Question: how to repair the volatile inbound sweep, which refused a row the inbound store itself
  writes. Once a page held more than 256 ordered streams in its volatile lane, the store wrote one row
  naming the streams it evicted, and the sweep's list of known rows did not name it. Each sweep, one a
  minute per carrier lane, then failed before it released an envelope: the page kept the envelopes of
  finished messages until each expired, logged the error, and could send a gap repair request due in
  that pass a few seconds late. No message was lost, and the state ended one hour after the last
  eviction or on a reload.
- Options: its own small pull request (chosen); into #1254 (rejected: "that PR changes no product
  code"); state it as a limit.
- Decision: the sweep accepts the exact evicted-tracks key, still refuses a row it does not know, and
  leaves the row to its own expiry. By the coordinating session, 2026-12-23, under delegation; not the
  maintainer, who can overturn it.
- Reason: "The fault is proven at its own level (256 streams pass, 257 fail), no message is lost, so it
  is not a 1.0 blocker; one line and two tests are smaller than a stated limit."
- Code and tests: `packages/shared/alm/inbound/admission/evict-terminal-volatile-inbound-messages.ts`,
  `packages/tests/shared/alm/inbound/evict-terminal-volatile-inbound-messages.test.ts`.
- Source: the coordinating session's ruling of 2026-12-23, relayed by it.

### D1124

- Date: 2026-12-19
- Status: In force
- Question: How is the design qualified and adopted?
- Options: recorded below, selected option first unless the answer supplies a separate ruling.
- Decision: Keep existing package boundaries. Use bounded counters and optional tracing. Require correctness and measured improvement before direct replacement, with no migration, temporary switch or retained superseded path. Prove progressively through 100 browsers. Absolute latency figures are objectives.
- Reason, as the plan states it: The plan separates measured performance from correctness and keeps one implementation for each responsibility.
- Code and tests: `packages/shared-test/rallar-bb-test/distributed-artifact-analysis/rtc-signaling/compute-observed-queue.ts`, `tests/playwright/rallar-black-box/full-stack-rtc-signaling-postgres.spec.ts` (existing boundaries).
- Source: Maintainer design discussion for the live delivery plan (`plans/active/live-delivery.md`), [#1194](https://github.com/intact-software-systems/ar-eye-hunter/issues/1194).

> How much instrumentation should the lightweight live path include?
>
> Selected: “Always-on lightweight counters with opt-in detailed diagnostics (recommended)”
>
> Other options: “Diagnostics disabled by default” / “Full tracing by default”

> How should we introduce the new live delivery architecture?
>
> Selected: “Replace the existing implementation immediately”
>
> Other options: “Controlled rollout with temporary comparison support (recommended)” / “Retain both delivery implementations permanently”

> What performance targets should the architecture be designed to meet?
>
> Selected: “Make architectural and correctness requirements mandatory, with latency targets treated as initial performance objectives until measured.”
>
> Other options: “Adopt these targets as mandatory acceptance criteria.” / “Define different targets.”

> At what scale should we consider the new architecture proven?
>
> Selected: “Progressive qualification through 100 agents (recommended)”
>
> Other options: “75 agents” / “Design for larger scale immediately”

> Is immediate live delivery part of what ALM 1.0 must contain, or does it come after 1.0? The readiness plan's “scope” exit criterion is marked met today, with immediate mode not in it. (Asked in a review of the plan, 2026-12-19.)
>
> Selected: “After 1.0, own track (Recommended)”
>
> Other options: “Part of 1.0” / “Only the signaling fix is 1.0”

> Where should the new capabilities live in the codebase?
>
> Answer: “Use existing Rallar separation of concerns. Use existing Rallar libraries. Do not duplicate implementations. Do not retain legacy. Do not migrate, clean cut off. Keep repo consistent. Delete unused code. Follow repo code guidelines.”
>
> Options: “Adopt this separation within the existing Rallar packages.” / “Introduce a separate reusable replica networking package.” / “Keep replica networking inside `apps/api-v1` initially.”

### D1251

- Date: 2026-12-23
- Status: In force
- Other entries: amends D1121 ("Invoke immediately without awaiting completion (recommended)"): it
  extends that answer, given for application code, to a server-side handler on a topic that allows
  immediate delivery. This line and D1121's `amended by D1251` were set on 2026-12-24 by the session
  that corrected this entry, under the status rule of `docs/decisions/README.md` ("change, narrow,
  extend or retire a part of it"). They were not ruled separately.
- Question: Live delivery, slice 2 (`plans/active/live-delivery.md`): on a topic that allows
  immediate delivery, what happens to a server-side handler, which today runs and is awaited before
  the message is written to the recipient's socket?
- Options: three, quoted below word for word, in the order shown.
- Decision: the maintainer, 2026-12-23, in their own words: "yes, write first then run the handler,
  continue". That is option 1. Worded by the session that asked, not said by the maintainer:
  - On a topic that allows immediate delivery the server writes first and then runs the topic's
    handlers without waiting for them. A handler that rejects or throws there is observed, never
    awaited, and cannot stop or repeat the delivery; the plan's words for application code are
    "handle synchronous throws and observe asynchronous rejection without awaiting completion".
  - A topic is not eligible for immediate delivery when it has a proxy rule or an asynchronous
    `validate` or `authorize`. The question states this under every option, so it is taken as
    accepted with the answer.
  - Ordinary topics keep today's order: handlers, then proxy rules, then the topic's fan-out.
- Reason, as the question and the chosen option give it: the immediate path "must write before the
  originating callback yields", which cannot hold beside a handler that is awaited first. "None of
  the five loses anything. The cost is a documented difference between immediate and ordinary
  topics." Not measured: how long today's handlers hold a message back.
- What the code shows, read on 2026-12-23 at `b8d21852b`:
  - Today's order is in `RallarServerWsRouter.route`
    (`packages/shared-server/rallar-system/websocket/router/rallar-server-ws-router.ts:259-293`):
    it awaits `notifyListeners` (270), then `dispatchProxyRules` (272), then `publishDefaultFanout`
    (286). `notifyListeners` awaits each matching listener in turn
    (`packages/shared-server/rallar-system/websocket/router/rallar-server-ws-topic-registry.ts:156-166`).
  - Five calls register a handler outside tests and examples, each with a function that returns a
    promise:
    `packages/shared-server/rallar-system/crdt/realtime/install-rallar-crdt-ws-topics.ts:85`
    (CRDT), `apps/relic-hunter-server-v1/src/relic-game-service.ts:129` (the Relic command),
    `packages/shared-server/rallar-ai/install-rallar-server-ai-websocket-topic.ts:115` (the AI
    request, which Relic's planning reaches through
    `apps/relic-hunter-server-v1/src/relic-planning-ai-topic.ts:95`), and
    `packages/shared-server/game/install-rallar-game-authority-server.ts:224` and `:230` (the game
    authority's command and sync request).
  - The proxy rules are the three `createPrincipalPeerRelayRule` rules, one per peer envelope kind
    (`install-rallar-crdt-ws-topics.ts:61,80,150`); the rule's `targets` awaits
    `readSenderPrincipalId` (160).
  - The baseline that records today's order: "an application event behind a topic handler that has
    not returned" is written once the handler returns within the event's lifetime and never after
    it (`packages/tests/shared-server/rallar-system/middleware/rtc-signaling-relay-lane.test.ts`, the
    rows titled "an application event behind a topic handler that has not returned").
    The event that is never written is dropped by the work queue at its end; the router is not handed it.
- Corrected on 2026-12-24, read on #1229's code: the question's sentence "None checks or changes
  the message. They observe, enqueue or reply." is wrong as worded. None of the five changes the
  message, but three check it before their own work: the game authority's command handler checks
  the room, decodes the command and accepts the envelope
  (`packages/shared-server/game/install-rallar-game-authority-server.ts`, `receiveCommandMessage`),
  the Relic command handler checks the room and reads the sender's session
  (`apps/relic-hunter-server-v1/src/relic-game-service.ts`), and Relic's planning wrapper awaits a
  permission read (`apps/relic-hunter-server-v1/src/relic-planning-ai-topic.ts`). Each check gates
  only the handler's own work, never the topic's fan-out. None of the five topics would be
  immediate: four declare `fanout: 'none'` and the CRDT topics have proxy rules. So, as the
  session that made this correction reads it, "none of the five loses anything" still holds and the
  ruling needs no change. That reading is the session's, not the maintainer's: the maintainer
  answered the question with the wrong sentence in it and has not yet confirmed the ruling against
  the corrected one.
- Code and tests: none beyond that baseline; the immediate path is built in slice 2.
  `plans/active/live-delivery.md`.
- Source: the maintainer's answer of 2026-12-23 to the live delivery orchestrating session, in that
  session's own conversation. The question was not written down in the repository before this
  entry, so it is quoted here with every option. The id was given by that session.

Record, the question as it was put and the answer, word for word:

> On a topic that allows immediate delivery, what happens to a server-side handler?
>
> Today the server runs a topic's handler, and waits for it, before it writes the message to the
> recipient's socket. A slow handler delays its own message. A handler that throws stops that
> attempt, and the message is retried. Slice 2's immediate path must write before the originating
> callback yields, so both cannot hold.
>
> What exists today, from reading `main`:
>
> - 5 places register handlers in production code, all asynchronous: CRDT, the Relic command, the
>   Relic AI planning request and the game authority. None checks or changes the message. They
>   observe, enqueue or reply.
> - Checks do not need a handler. A topic's own `validate` and `authorize` run before the write and
>   can refuse.
> - No application sends a best-effort message to one peer today. The best-effort room sends in
>   Dropworks and Grumpy Town are on topics with no handler.
> - No public document promises that a handler runs before delivery or can stop it.
> - D1121, your answer on application code: "Invoke immediately without awaiting completion
>   (recommended)". It does not say whether that covers server-side handlers or only the receiving
>   page's callback.
>
> Options:
>
> 1. Write first, then run the handler without waiting for it (recommended). A handler can no
>    longer delay or stop its message. None of the five loses anything. The cost is a documented
>    difference between immediate and ordinary topics.
> 2. A topic with a handler cannot be immediate. It excludes nothing that exists today and keeps
>    one ordering rule everywhere. The cost is that a server can never observe an immediate topic.
> 3. Handlers on immediate topics must be synchronous. All five would have to be rewritten, and a
>    synchronous handler can still block or throw before the write.
>
> Under every option, a topic would also be ineligible for immediate delivery when it has a proxy
> rule or an asynchronous `validate` or `authorize`. The three proxy rules that exist redirect CRDT
> frames and read the database to do it, so they cannot run after the write. The plan already
> forbids an unawaited authorizer.
>
> Not measured: how long today's handlers hold a message back.
>
> Answer: "yes, write first then run the handler, continue"

### D1252

- Date: 2026-12-23
- Status: In force. Decided by the live delivery orchestrating session under delegation, not by the
  maintainer.
- Other entries: follows D1121 (the local result of a live send); amends nothing.
- Question: Live delivery, slice 2 (`plans/active/live-delivery.md`, "Still to be asked", item 2:
  "Slice 2: the public result names, after the fit check against the existing send results"): does
  an immediate send need a new public result name?
- Options: not recorded. No question was put to the maintainer.
- Decision: no new public result name. An immediate send returns the `RallarMessageHandle` every
  `rallar.messages` send returns, and its outcome is read from states and reasons that exist:

  | The plan's local result | The handle's state   | Reason                             |
  | ----------------------- | -------------------- | ---------------------------------- |
  | `accepted`              | `transport-accepted` | none                               |
  | `expired`               | `expired`            | none                               |
  | `rejected`              | `rejected`           | a refusal reason that exists       |
  | `dropped`, no route     | `failed`             | unroutable, `no-route`             |
  | `dropped`, no capacity  | `rejected`           | refused, `capacity` or `congested` |

  The plan's word `accepted` is not used for the result: the handle's `accepted` is the state an
  admission gives a message before any carrier has sent it.
- Not decided here, and still to be asked: how an application asks for an immediate send (a new
  channel purpose, an option on `live`, or nothing public yet).
- Basis: the maintainer's instruction to the session, 2026-12-23: "When there are questions for me
  I want to choose recommended when the evidence is clear and points to recommended." The
  maintainer was told this choice in the session and can overrule it.
- Reason, as the plan states it: "One vocabulary is kept; the maintainer is asked before a new
  public name is added".
- What the code shows, read on 2026-12-23 at `b8d21852b`:
  - Every lane's `send` resolves a `RallarMessageHandle`, whose `lifecycle()` returns an
    `ALDeliveryLifecycle` (`packages/shared-web/browser/messages/rallar-message-contracts.ts:202,212,226`)
    with a `state` of type `ALDeliveryState`
    (`packages/shared/alm/delivery/al-delivery-lifecycle.ts:441`).
  - `ALDeliveryState` holds `rejected`, `accepted`, `transport-accepted`, `expired` and `failed`
    (`al-delivery-lifecycle.ts:15-28`). `no-route` is an unroutable reason (64); `capacity` and
    `congested` are refusal reasons (69-78).
  - A failure of kind `refused` reads `rejected`, `unroutable` reads `failed` and `expired` reads
    `expired` (`packages/shared/alm/delivery/compute-al-delivery-lifecycle.ts:306-316`); the
    failure carries its reason (`packages/shared/alm/delivery/al-delivery-failure.ts:30-44`).
  - An admitted message with no queued attempt reads `accepted`
    (`compute-al-delivery-lifecycle.ts:366-382`).
- Code and tests: none; the immediate send is built in slice 2. `plans/active/live-delivery.md`.
- Source: the live delivery orchestrating session, 2026-12-23, which gave the id.

### D1126

- Date: 2026-12-19
- Status: In force; amended by D1161; confirmed by D1218
- Other entries: amends D25, D686, D1118; confirms D706.
- Question: three questions from #1210, the faults #1207 (D1118) left behind relays. First, put to
  the maintainer: under a `hop` or `subtree` receipt, a recipient behind a relay gets no gap
  repair, by D706, so an ordered recipient placed late loses the sequences it missed, which D1118's
  F1 record says a resend serves. What should happen? Second, decided by the implementer: during a
  layout overlap, which hops may a resent copy leave unvisited, so that a relay reaches the frozen
  recipient its admission states (F4)? Third, put to the maintainer: a relay that already passed a
  `receiver` or `leader` receipted message on drops the origin's resend as a duplicate, so a
  recipient a newer layout places below it is never served (F1r, F2). Fix it?
- Options: the first and third questions', word for word below. The second's: not recorded; none
  was put to the maintainer.
- Decision: the first and third ruled by the maintainer, the second decided by the implementer.
  - **Late-placed recipient under `hop` and `subtree` (F1h): D706 stands and the limit is stated.**
    Ruled by the maintainer, 2026-12-19, word for word: "Late-placed recipient (#1210): under a hop
    or subtree receipt, a recipient behind a relay gets no gap repair at all, by an earlier decision
    (D706). So an ordered recipient placed late loses the messages it missed, and #1207's record
    says otherwise. No product code uses hop or subtree receipts today. What should happen?"
    Options: "Keep D706 and state the limit (Recommended)", "Reopen D706: repair under hop and
    subtree". Answer: "Keep D706 and state the limit (Recommended)".
    - Three gates keep the repair closed: the relay forwards a gap NACK it holds no row for only
      under `none` (`packages/shared/alm/inbound/control/al-inbound-control-admission.ts:446-450`,
      D728 6c); the origin takes only the recipient's own word under a hop receipt
      (`packages/shared/alm/outbound/control/validate-al-outbound-relayed-nack.ts:27-47`); the
      recipient signs no gap NACK under `hop`
      (`packages/shared/alm/inbound/receipt-proof/is-al-inbound-recipient-receipt.ts:43-54`,
      ruling 19).
    - What a recipient sees, pinned under `hop` and under `subtree` by
      `rtc-relay-late-placed-child-hop-gap-repair.test.ts`: the relay leaves its gap NACKs
      `not-handled` (under `none` it commits the same NACK); the recipient delivers the next
      sequence after its bounded hold of 7 to 10.5 s from the gap it sees (7.3 to 10.65 s from that
      sequence's send on that fixture;
      `packages/shared/alm/inbound/gap-renewal/al-inbound-gap-renewal.ts:125-129`), and never the
      missed ones; no copy goes to the peer outside the audience. No product caller
      asks for `hop` or `subtree`.
    - This corrects D1118's F1 record, whose chosen option names "ordered gap repair" among the
      resends that serve an unplaced recipient: D706 closes relayed gap recovery under `hop` and
      `subtree`, so behind a relay that repair runs under `none` only, and a recipient placed below
      a relay after it missed sequences never gets them there. Under `receiver` a relay that
      already held the copy dropped the repair as a duplicate; the third ruling below decides that.
      The limit is stated in the
      [ALM limits page](../../rallar-alm-limits.md#delivery-and-repeats).
  - **A resent copy leaves unvisited only the hops it carries toward a recipient it is sent for
    (F4).** Decided by the implementer. The targeted repair (`toRtcTargetedRepairCopy`) and the
    origin's missing-recipient retry (`toRtcRetriedCopies`) restamp each copy they keep
    (`toRtcResentCopy`). A dispatch hop that gets no copy is left unvisited in a copy when, in a
    layout in force, the layout does not link the hop to this peer, the hop sits in the copy's
    branch, and a walk from the hop that passes neither this peer nor the copy's hop reaches a
    recipient, the hop itself included (`resolveRtcCarriedHopPeerIds`,
    `packages/shared/multicast/dispatch-plan/resolve-rtc-carried-hop-peer-ids.ts`). So a carried
    hop is a recipient or leads to one, and of two paths through unsent hops to one recipient both
    are carried. Every other hop of the dispatch stays visited. The recipients are the frozen
    audience for the targeted repair and the frozen recipients the retry still misses (the frozen
    audience less the confirmed) for the retry: a confirmed recipient on no way to a missing one
    stays visited, so the retry never resends to it through the relay. Pinned by
    `rtc-repair-frozen-audience.test.ts` (the `hop` and `subtree` repairs to a relay with the
    replaced layout in force, the same after a frozen recipient refused the sequence, and the
    receiver retry toward a recipient a newer layout places below a relay),
    `web-rtc-overlay-missing-recipient-repair.test.ts` ("the RTC origin's receiver retry through a
    relay during a layout overlap (D1118)" and "the RTC origin's targeted repair copy to a relay
    during a layout overlap (D1126)") and `dispatch-plan/resolve-rtc-carried-hop-peer-ids.test.ts`.
    - The receiver retry toward a recipient a newer layout places below a relay reaches that
      recipient's new parent only; the parent passes it on by the third ruling below.
    - Before, during an overlap the re-plan also addressed the frozen recipient through the replaced
      layout, so the relay's copy named it visited although only the relay's copy was sent; the
      relay never forwarded to it and, holding one layout, sent the sequence to a neighbour outside
      the audience instead.
    - A hop whose terminal NACK refused the message stays visited in every copy of the retry and
      of the targeted repair, so neither routes anything through it: both read the refusals of the
      message (`ALOutboundRepairRequest.refusedPeerIds`), which the targeted repair passes on to its
      copy (`toRtcTargetedRepairDispatchPlan`). Those are the standing refusals of the receipt row
      and, under `hop` and `subtree`, whose row expects only the origin's own hops, every recipient
      the message's NACK history holds a terminal NACK for that the row never counts acked, such as a
      recipient below a relay (`toALOutboundStandingRefusedPeerIds`,
      `packages/shared/alm/outbound/control/to-al-outbound-receipt-classes.ts`). The recipient is
      the NACK's `logicalRecipientPeerId`, never its `fromPeerId`, which a relay that forwards the
      NACK rewrites to itself, the hop the repair still routes through (pinned by
      `to-al-outbound-receipt-classes.test.ts`). The history is the
      one the repair's read already holds (`ALOutboundRepairReadDto.nacks`): no read, row or write
      is added. Pinned under `hop` and `subtree` by "keeps the recipient that refused ..." in
      `rtc-repair-frozen-audience.test.ts`. The repair admission and retransmission pass the same
      refusals on the WS server, whose repair planner does not read them: only the RTC planner's
      code under `packages/shared/multicast/` reads `refusedPeerIds` (read from the code).
    - Each unsent carried hop goes to the first kept copy that carries it, so it gets one copy.
    - A sibling the layout links directly to this peer stays visited, so the copy's hop never owns
      it (R-S2c-ii-8); each route keeps its own copy, as D573 and D1107 count them
      (`rtc-two-route-repair-charge.test.ts`, unedited).
    - A layout in force without an adjacency, or a message without a frozen audience, proves nothing
      the copy carries: the copy is resent as planned. Only test fixtures build a layout without an
      adjacency.
    - The retry keeps the recipients its re-plan states each kept copy serves
      (`toRtcCopiesAddressedToAny`), and reads the layouts in force only on this path, from the
      same observation as the accepted layout's adjacency (`RtcRepairPlanner`). A copy that leaves
      no hop unsent reads no layout.
    - Unchanged, read from the code (not tested by #1210): the alternate-parent retry
      (`planRtcAlternateParentRepair`) marks the failed and refused hops visited on purpose, so its
      fresh plan routes around them; unvisiting one would route back through it. The relay forward
      retry (`toRtcRelayForwardRetryPlan`) narrows the relay's own forwarding plan to the children
      its row still owes; the children it drops already answered.
    - This amends the old contract of `toRtcTargetedRepairCopy` ("the siblings of that peer stay
      visited and it never owns them") and, for a resent copy, the rule of
      `toRtcTransportVisitedPeerIds` that a copy names every next hop of its dispatch visited.
  - **A relay passes the parent's resend under `receiver` and `leader` on to the hops a newer
    layout places below it (F1r, F2).** Ruled by the maintainer, 2026-12-19, word for word: "Late-placed
    recipient (#1210): a relay that already passed a receipted message on never passes the sender's
    retry to a session a newer layout puts below it. The fix widens browser-local stored rows at
    the relay and lets it resend an already-ended message as a retried forward. Fix it?" Options:
    "Fix at the relay (Recommended)" (about 80 lines across the receiver's admission and control
    code and the sender's dispatch: widen or open the relay's record and index on the retry, and
    add a named rule that lets a relay resend an ended message as a retried forward; restores
    delivery and the receipt on RTC for receiver and leader receipts; no server write, reverses no
    decision; cost: edits files the ordered-delivery PR owns (hunks agreed first) and a sender file
    #1204 touches, so it merges after #1204), "Forward only, no record change", "Leave it and state
    the limit". Answer: "Fix at the relay (Recommended)".
    - Before the question the maintainer was told: the fault; who it reaches (AR Eye's match
      started and ended events, rooms of 5 or more sessions, corrected 1 to 8 s later by WS or a
      snapshot, the banner can be lost); what the fix writes; that the prototype was green; and what
      was not checked: real IndexedDB, any browser run, and that the WS server never reaches the
      new code.
    - The rule: on the parent's copy of a message under a `receiver` or `leader` receipt, the next
      hops the relay's current layout names for the retried copy that its relay row never waited on
      widen the row (`toALInboundWidenedHopsRow`,
      `packages/shared/alm/inbound/control/to-al-inbound-widened-hops-row.ts`), and the
      control-owner index gains them under the message's sender, so their answers reach the row
      (`toALInboundControlOwnersMutation`, `al-inbound-control-rows.ts`). The parent is answered from
      the widened row, which forwards the copy to the hops it still waits on. A relay with no row
      opens one for the copy of the peer it first admitted the message from when the receipt does
      not count it (the `leader` case: a relay that forwarded to nobody; `toALInboundOpenedHopsRow`):
      the row ends with the status the relay's own ACK states, and that own ACK still goes to the
      parent again, which may have lost it.
    - A relay resends an ended message as a retried forward to a late-placed hop only. Its outbound
      store sends that retried forward although its sent row ended when its own receipt completed
      or was exhausted: the dispatch of a relay's retried forward under a logical receipt is not
      refused as `message-ended` when none of the hops it sends through is a child hop the relay's
      ended forward record already expected, the record's first-dispatch hops
      (`policy.ackTracking.nextHopPeerIds` of the stored sent row; `isALOutboundEndedForDispatch`,
      `packages/shared/alm/outbound/message-end/is-al-outbound-ended-for-dispatch.ts`). The retried
      copy's plan states its receipt over the hops it sends to alone, so that is what the rule
      judges (`toRtcRetriedCopyRetransmission`,
      `packages/shared/multicast/web-rtc-overlay-missing-recipient-repair.ts`). It sends the copy
      only, past the message's end: it opens no receipt row, rewrites none and arms no ack-timeout,
      whatever receipt row the end kept (`isALOutboundPastEndRetriedForward`,
      `packages/shared/alm/outbound/message-end/is-al-outbound-ended-for-dispatch.ts`), so the relay
      never settles a receipt for the hops it resends to. A receipt that ended `receipt-exhausted`
      or refused keeps its row incomplete as the end's final snapshot, so the rule cannot ask
      whether a receipt row is open: it holds for every retried forward of an ended message that
      the late-placed hop rule lets through. Pinned by "gets the relay's retried forward to it alone
      after the relay's receipt ended exhausted ..." in
      `rtc-relay-late-placed-child-receiver-repair.test.ts`: the kept row stays as it ended, not
      rewritten to `[c,u]` with a new deadline, and `u` receives the copy. Any other retried
      forward, under `hop`, `subtree` or no receipt, or of a message that has not ended, keeps its
      receipt tracking as before (pinned by the "pin: ..." cases of
      `is-al-outbound-ended-for-dispatch.test.ts`, each of which changes one fact of an ended
      message's late-placed retried forward). So a relay with no forward record, the `leader`
      relay that forwarded to nobody, opens its own receipt toward the late-placed hop, which
      completes on that hop's ACK (pinned in the `leader` case of
      `rtc-relay-late-placed-child-receiver-repair.test.ts`). Only the relay's retransmission of a copy it admitted from its
      parent marks its dispatch `retriedForward` (`retransmitAdmittedMessage`, which only
      `forwardRetriedCopy` in `packages/shared/multicast/web-rtc-overlay-multicast-manager.ts`
      calls), and an admitted copy is always another sender's message, so the origin's own resends
      of an ended message are still refused. A child the record expected is still refused
      (D686): a relay whose receipt toward its child `c` ended `receipt-exhausted` with `c`
      unconfirmed, and whose inbound row still owes `c`, sends `c` nothing on the parent's next
      resend, which answers `skipped`/`message-ended`. A retry through `c` and a late-placed hop
      together is refused whole, to both: the outbound store cannot tell which copy goes to which
      hop (a prepared copy is opaque there), so it judges the dispatch whole. Pinned by "pin: a
      child the relay already forwarded to and never heard from ..." and "pin: the parent's resend
      through that child and a late-placed hop is refused whole ..." in
      `rtc-relay-late-placed-child-receiver-repair.test.ts`, and by the pins of
      `is-al-outbound-ended-for-dispatch.test.ts`. The sent row stays ended through the retried
      forward, so a later retry through `c`, alone or beside the late-placed hop, is still refused:
      pinned by "pin: after the relay's retried forward to the late-placed hop, a retried forward
      through the child its ended record expected is still refused" in the same file.
    - The narrowing to late-placed hops was made after the ruling, by the implementer, to keep D686
      for the children the ended record already expected; its cost is the mixed case, limit 4
      below.
    - What it writes: browser-local ALM store rows only, in the relay's IndexedDB database
      `rallar-al-runtime` (`packages/shared/alm/al-runtime-stores.ts:151,228`), or in memory on the
      volatile lane (`:412`). These are class `browser-or-memory`, outside the AppInbox rule, which
      is a server rule (`docs/app-inbox-direct-write-registry.md:280`); no server row is written.
      - The relay's inbound store: the control pending row (`set-control-pending`, key
        `${ns}:control:pending:<msgId>:<senderId>`) and the control owner index
        (`set-control-owners`, key `${ns}:control:owners:<msgId>`), both through
        `applyALInboundControlMutation` (`packages/shared/alm/inbound/control/al-inbound-control-rows.ts`);
        and the effect rows the relay already writes for a retried forward: the `forward-message`
        effect naming the hops it forwards to, and the `send-control` effects of its answer to the
        parent (its stored child controls, its own ACK, its terminal ACK).
      - The relay's outbound store, for the retried forward's dispatch: the message owner row
        (`set-msg-owner`) and the sent row (`set-sent-message`), which stays ended and gains the new
        send effect ids (an ended row stays ended on every dispatch, `toSentMessageMutation`, and its
        dispatch states no new acknowledgement, `toALOutboundCommitSettlements`); the `send-prepared`
        effect rows of the copies, each marked `pastEnd: true`, an optional field of the existing
        payload and no new row kind, so the send's guard (kind `past-end`, against `receipted` for
        every other send) sends the copy although the row ended and reads no receipt row for it
        (`readALOutboundSendGuards`,
        `packages/shared/alm/outbound/admission/read-al-outbound-send-guards.ts`); the outbox row it
        marks `COMPLETED`; and, for an ordered message, the ordering rows every dispatch of it writes
        (`set-ordering-message` with its head and sent positions). It writes no receipt row, deletes
        none (the receipt row the relay kept, complete or ended `receipt-exhausted` or refused,
        stays as every end leaves it), and writes no `ack-timeout` effect (`computeReceiptWrites`,
        `packages/shared/alm/outbound/compute-al-outbound-dispatch.ts`).
      - WS: the WS lanes compose no `forwardRetriedCopy`, so their reads name no retried next hop and
        never reach the inbound branches; pinned by "pin: on a lane that forwards no retried copy
        ..." in `compute-al-inbound-duplicate-changes.test.ts` and by
        `al-inbound-ws-relay-retried-copy.test.ts`. No WS lane marks a dispatch `retriedForward`:
        only `web-rtc-overlay-multicast-manager.ts` calls `retransmitAdmittedMessage` (read from the
        code, not pinned).
    - Pinned by `rtc-relay-late-placed-child-receiver-repair.test.ts`: the ordered `receiver` repair,
      the ack-timeout retry (also with the relay's inbound rows in IndexedDB), and the `leader`
      send. The relay's second terminal ACK reaches the origin after the receipt completed and is
      rejected there with no effect.
    - This amends D25's relay tree, each peer's local hop view, for these receipts: a relay row's
      child hops are no longer only those of its first admission. It amends D686's "a dispatch
      answers `skipped`/`message-ended`" for a relay's retried forward under a `receiver` or
      `leader` receipt.
    - Four limits, on the [ALM limits page](../../rallar-alm-limits.md#delivery-and-repeats):
      1. A counted recipient that keeps no row answers with its own ACK only, so a child a newer
         layout places below it is not served, and the receipt ends `receipt-exhausted` (inferred).
         Pinned by "pin: a rowless relay its receipt counts opens no row ..." in
         `compute-al-inbound-duplicate-changes.test.ts` (`toALInboundOpenedHopsRow`).
      2. The copy of a new parent after the recorded parent left does not widen the row. Pinned by
         "pin: the origin's copy that reparents the row ..." in the same file.
      3. A relay's retried forward of an ended message sends the copy only: it opens or rewrites no
         receipt row and arms no ack-timeout, so the relay never retries toward the new child itself, and only the
         origin's next resend serves it again (`isALOutboundPastEndRetriedForward`,
         `packages/shared/alm/outbound/message-end/is-al-outbound-ended-for-dispatch.ts`). Pinned by
         `rtc-relay-late-placed-child-receiver-repair.test.ts` (no `receipt-exhausted`, no
         receipt row and an ended sent row at the relay) and `is-al-outbound-ended-for-dispatch.test.ts`.
         A relay that kept no forward record, such as the `leader` relay that forwarded to nobody,
         is outside this limit: its retried forward opens its own receipt toward the new child.
      4. After the relay's own receipt ended, a retry through a child the ended record expected and
         a late-placed hop together is refused whole, so the late-placed hop misses that resend too:
         the outbound store cannot tell one prepared copy's hop from another's. It is reachable only
         when the relay's receipt ends before its parent's last resend reaches it and the
         unconfirmed child is still in the relay's layout; the pins inject that resend. Pinned by
         "pin: the parent's resend through that child and a late-placed hop is refused whole ..."
         and "pin: after the relay's retried forward to the late-placed hop, ..." in
         `rtc-relay-late-placed-child-receiver-repair.test.ts`, and "pin: refuses a retried forward
         to a late-placed hop and a hop the ended record expected, whole" in
         `is-al-outbound-ended-for-dispatch.test.ts`.
  - Not decided here: an ordered late joiner's start on a track held at position 0 (F3j), a
    receiver ordering rule that the ordered-delivery work (#1195) owns.
- Reason, as the question gives it for the first: "No product code uses hop or subtree receipts
  today." For the second, the implementer's: a copy serves what its admission states (D1118), and a
  hop marked visited that no copy reached is never reached. For the third, as the chosen option
  gives it: "restores delivery and the receipt on RTC for receiver and leader receipts; no server
  write, reverses no decision".
- Code and tests: `packages/shared/multicast/dispatch-plan/resolve-rtc-carried-hop-peer-ids.ts`,
  `packages/shared/alm/outbound/control/to-al-outbound-receipt-classes.ts`,
  `packages/shared/alm/outbound/al-outbound-message-runtime.ts`,
  `packages/tests/shared/alm/outbound/message-end/is-al-outbound-ended-for-dispatch.test.ts`,
  `packages/tests/shared/alm/outbound/control/to-al-outbound-receipt-classes.test.ts`,
  `packages/shared/alm/outbound/admission/read-al-outbound-send-guards.ts`,
  `packages/tests/shared/alm/outbound/al-outbound-send-guards.test.ts`,
  `packages/shared/alm/inbound/control/to-al-inbound-widened-hops-row.ts`,
  `packages/shared/alm/inbound/admission/compute-al-inbound-duplicate-changes.ts`,
  `packages/shared/alm/inbound/control/al-inbound-control-rows.ts`,
  `packages/shared/alm/outbound/message-end/is-al-outbound-ended-for-dispatch.ts`,
  `packages/shared/alm/outbound/compute-al-outbound-dispatch.ts`,
  `packages/shared/alm/outbound/al-outbound-repair-admission.ts`,
  `packages/shared/alm/outbound/al-outbound-repair-retransmission.ts`,
  `packages/tests/shared/alm/inbound/compute-al-inbound-duplicate-changes.test.ts`,
  `packages/tests/shared/alm/inbound/al-inbound-ws-relay-retried-copy.test.ts`,
  `packages/tests/shared/multicast/rtc-relay-late-placed-child-receiver-repair.test.ts`,
  `packages/shared/multicast/web-rtc-overlay-missing-recipient-repair.ts`,
  `packages/shared/multicast/dispatch-plan/to-rtc-targeted-repair-dispatch-plan.ts`,
  `packages/shared/multicast/rtc-repair-planner.ts`,
  `packages/shared/multicast/to-rtc-transport-visited-peer-ids.ts`,
  `packages/tests/shared/multicast/dispatch-plan/resolve-rtc-carried-hop-peer-ids.test.ts`,
  `packages/tests/shared/multicast/rtc-repair-frozen-audience.test.ts`,
  `packages/tests/shared/multicast/web-rtc-overlay-missing-recipient-repair.test.ts`,
  `packages/tests/shared/multicast/rtc-relay-late-placed-child-hop-gap-repair.test.ts`,
  `docs/rallar-alm-limits.md`
- Source: #1210.

### D1206

- Date: 2026-12-23
- Status: In force; amended by D1207, D1233
- Other entries: completes D1166, whose "not corrected here" names this fault.
- Question: Relic Hunters and AR Eye Hunter judged server times (presence leases, the end of a
  round, the director's heartbeat) by the device's own clock, so a player with a wrong clock was
  taken for absent, or their plan was sent early or late. What decides, and what does a page do
  while it does not know the server's time?
- Options: none were put to the maintainer; the coordinating session decided it on their behalf.
- Decision: presence in a match has three answers, `present`, `absent` and `unknown`. A lease is
  judged by the latest possible server time. `unknown` decides nothing: nobody is removed, no role
  changes and no hand-over starts.
- As built, one owner answers it for the games on the shared match code:
  `readRallarGameSessionParticipation` (`packages/shared-web/game/match/rallar-game-participation.ts`).
  The server clock is a required input and no game keeps an offset of its own. Grumpy Town judges its
  own leases, by server time already.
- Not corrected here, for D1207 in AR Eye Hunter, measured in a browser with one clock wrong: a hit is
  refused when two players' clocks differ by more than 1.5 s (10 of 10 hits counted at 1.0 s, none at
  1.7 s, and the shooter is not told). The match time and the pickups' end come from the host's clock:
  a page 10 s ahead shows 0:00 for the last 10 s, skips its own time out after a kill and collected no
  pickup. The tournament page is off in the same way. The election of a director
  (`packages/shared-web/game/director/election.ts`) compares reports stamped by two devices: with one
  clock 20 s off both pages elect themselves, and the server refuses the second. The heartbeat's age in
  the diagnostics drawer uses the device's clock. The match start is not affected.
- Also not corrected: a page whose clock runs fast cannot schedule a session that starts soon
  (`packages/shared-react/scheduled-sessions-panel.tsx`).
- Source: the coordinating session, 2026-12-23, under the maintainer's delegation; #1264.

### D1207

- Date: 2026-12-23
- Status: In force; amended by D1299
- Other entries: completes D1206, which names this fault; builds on D1233, which says what the clock does
  without a server reading; amends D1183, D1208 and D1245, whose limits came from the devices' clocks.
- Question: AR Eye Hunter dated and judged a match by each device's own clock. D1206 lists what a wrong
  clock did to hits, the match time, a player's time out and the pickups. Which clock should a match read?
- Options: none were put to the maintainer; the coordinating session decided it on their behalf.
- Decision: one clock for the whole page, the server's time. The network code and the scene read the same
  one. No match message, server code or stored row changes.
- As built, `main.tsx` creates one `ArenaPageClock` (`apps/ar-eye-hunter-v1/src/game/arena-page-clock.ts`)
  and hands it down. It has three times, and each reading names the one it needs:
  - `nowMatchEpochMs`, the match clock of D1233: poses, shots, hits, pickups, waves, a player's time out,
    the match's start and end, the countdown, and the age of the director's heartbeat in the diagnostics.
  - `nowDeviceEpochMs`: the age of a match start, which stays there by D1234; the squad notices; the
    page's own diagnostics; the wait for a new WebSocket ticket, which the browser code dates that way.
  - `nowMonotonicMs`: the length of a drawn frame, a hit stop, the speed a page states of its player, the
    interval between poses and between snapshots, the second for which the director publishes a pose it
    took, when a page last heard of another player, and the drawing of that player. The match clock may
    stand still for a moment, and none of these must.
- As built, `match.startedAtEpochMs` and a player's `updatedAtEpochMs` are on the match clock, as D1183
  needs, and so are the two times `finishArenaMatchWithDeparted` compares (D1245). The clocks of two
  directors no longer differ by what their devices do.
- As built, the totals a tab keeps over a reload (D1183, D1208) are dated by the match clock. Their ages
  are compared with a length the director works out from match times, the page counts them only in a room,
  so after its first server reading, and a device clock that is corrected between the two loads does not
  move them.
- As built, waits that belong to one page run on elapsed time: the 20 s of a director hand-over, the retry
  of an appointment, the watch for an absent director, the age of a stated capability and the spacing of
  the tournament controls. A device clock that is set back no longer lengthens them.
- The first reading: until a page has connected, its match clock shows the device's time, so it steps once.
  A page has the reading before it names a room, because the browser connection starts its server clock
  before it reports itself connected. The scene of a room is made anew for that room, so its player starts
  on the server's time. The preview without a room is not made anew when the page connects, so it runs on a
  time of its own that no reading steps (`to-arena-scene-clock.ts`). A shot or dash in the preview so holds
  nothing back, there or in the arena.
- Known limits, each by the server clock's policy of 2026-12-23 and `rallar-game-match-clock.test.ts`:
  - After an outage or a closer reading the match clock steps forward at once, or stands still until the
    time has caught up. Either is at most about one round trip, 500 ms by that policy, and 0.1 % of the
    outage, so 60 ms more for each minute. That assumes a server clock and a monotonic clock that run at
    nearly the same rate.
  - A longer stand comes only from the server's side: its clock is set back, or a page reconnects to a
    process whose clock is behind. The match clock then stands still for the whole difference.
  - While it stands still, the page moves its player, sends their poses and draws the others. What waits
    for a match time does not come: after one shot, dash or slide the next is not ready, a dead player does
    not return, and the countdown and the pickups stand. A dash or slide begun then lasts until the stand
    ends. A page also dates its messages with the time it holds, so a hit from it is refused if that is
    more than 1.5 s from the director's time.
  - After a sleep that stopped the monotonic clock, the match time is behind by the whole sleep for as long
    as a reading from before the sleep still counts. With a simulated clock on `main`, 60 s of sleep left it
    60 s behind for 14 s awake, until the connection ended; #1268 (D1199) ends that at the first read after
    waking. This needs a page that was not reported hidden or frozen, and was not checked on a device that
    slept.
  - A page of an earlier version still dates by its device, so a room that mixes versions behaves as before.
- As built, the election of a director reads the match clock: a page dates its capability report by it and
  judges the others' by it. `nowEpochMs` is a required input of `createRallarGameMatch` and
  `electRallarGameHost`, with no device clock behind it. Two members whose devices are 20 s apart elect the
  same host once they have heard each other, where each elected itself before. No sent field changed.
- As built, a page that holds no server time reports nothing and elects nobody, before its first reading and
  in an outage (D1206), so no report is dated by a device. It drops a report it hears then, as it cannot
  place the sender, and hears the page's next one.
- Known limit: a page that has not yet heard another page's report still elects itself. Just after a
  director has left, that is usual: in 2 of 2 browser runs, the devices 20 s apart, both pages asked within
  0.2 s of each other and the server refused the second, which then showed the text below.
- As built, that refusal is an answer of its own (`refused`), shown in the server's words and not as the
  request with its JSON, and it stays on screen while the page waits. The page asks again by itself at its
  next read of the director, once a second, when its room has a new revision, and otherwise after 15 s. The
  server judges the room's members and the presence leases that have not ended when it answers. Most changes
  of these give the room a new revision, but not all: a lease may end, or an owner come and go before the
  room's presence is summed up again, with none. A page that waited for a revision alone could so leave
  its room without a director.
- As built, the player's own click skips every such wait. It still sends no appointment when the page is not
  the elected host or may not appoint. A failure that is no refusal is tried again as before, 1 s apart,
  doubling to 8 s. So is a claim refused in a room on director succession: that room keeps its own retry,
  without the 15 s.
- Measured without the match clock, in unit tests with two directors whose devices are 10 s to either side:
  a returning player who had 100 points at the start was measured from 80 or from 160, and D1245's 20 s
  kept a player who left 25 s before the end or dropped one who left 15 s before it. A tab whose device
  clock was corrected by 20 s over its reload was measured wrongly in the same way. All are right with it.
- The 1.5 s limit on a hit stays (2026-12-24): a director refuses a hit when its match time is more than 1.5
  s from the hit's (`resolvePlayerHitIntent`). With right clocks that is the hit's age. The target is judged
  where the director has it at that moment, so in a simulation a hit on a target that walks or runs sideways
  failed by itself after 0.07 to 0.18 s; the limit matters for one that stands still. It keeps out what a
  stalled connection or a waiting director delivers late, and it is shorter than the 1.65 s until a player
  returns, so with right clocks a shot fired before a player fell does not hurt them after their return.
- Measured with two pages in Chromium on one machine, with the added delay in software and no real device.
  Age of a hit when it was judged, in ms:

  | Case                                                          | Hits | Median | Highest | Over 1.5 s |
  | ------------------------------------------------------------- | ---- | ------ | ------- | ---------- |
  | RTC, no added delay, 5 hits a second                          | 124  | 19     | 56      | 0          |
  | RTC, 100 ms round trip                                        | 124  | 111    | 133     | 0          |
  | RTC, 300 ms round trip                                        | 124  | 319    | 354     | 0          |
  | RTC, 1 s round trip, jitter, 4% of messages held 1.2 s        | 199  | 761    | 1941    | 32         |
  | RTC, both pages draw the scene at 6 to 7 fps                  | 76   | 116    | 235     | 0          |
  | WebSocket, one hit in 2.5 s, no added delay                   | 10   | 33     | 52      | 0          |
  | WebSocket, the same, both pages 300 ms from the server        | 15   | 336    | 347     | 0          |
  | WebSocket, the same, director 500 ms from it, jitter, 2% loss | 29   | 617    | 1324    | 0          |
  | WebSocket, 5 hits a second, no added delay                    | 124  | 2493   | 7093    | 99         |

- After an outage the clocks still agreed: from 5 s after a guest's socket had been away for 3 s its hits
  were at most 102 ms old, and hits fired during the outage were not judged. A connection that stood
  still for 3 s without closing delivered its hits afterwards, up to 3.05 s old: 9 of 16 were refused.
- The clock's part: a page's match clock is ahead of the server by at most the round trip of its best
  reading and 2 ms, 502 ms with `BROWSER_SERVER_CLOCK_DEFAULTS`, and by up to 562 ms at the end of a
  reading's 30 s when the clocks drift as far as that policy allows. That leaves a hit about 1.0 s for its
  way in the worst case. A policy that takes round trips of 1000 ms would leave about 0.5 s. In a
  simulation with that policy, 0.03% of the hits between two pages 500 ms from the server, with 100 ms of
  jitter and 2% loss, came over 1.5 s. A higher limit would come within the 1.65 s, and a lower one would
  refuse more hits on a poor connection.
- The last row is neither the clock nor the network. RTC was cut off there, and the director's page waited up
  to 1 s after each counted hit before it judged the next. D1299 ends that.
- Known limit: with RTC cut off, all of a guest's hits were refused as `player-missing` in two cases: after
  its socket had been away for 3 s, and with the guest 500 ms from the server. D1299 has the cause.
- As built, a refused hit is counted by its reason on the page that refuses it: "Hits refused here" in the
  diagnostics drawer, and `playerHitRefusals` in the JSON it copies. Each room starts from none. The
  shooter is not told.
- Code and tests: `apps/ar-eye-hunter-v1/src/game/arena-page-clock.ts`,
  `apps/ar-eye-hunter-v1/src/game/scene/to-arena-scene-clock.ts`,
  `apps/ar-eye-hunter-v1/src/game/arena-runtime/use-rallar-arena.ts`
  and `apps/ar-eye-hunter-v1/src/game/scene/arena-scene-step.ts`,
  `packages/shared-web/game/director/rallar-game-host-election-runtime.ts` and
  `rallar-game-director-appointment-runtime.ts` beside it, and
  `apps/ar-eye-hunter-v1/src/game/arena-runtime/match/arena-automatic-appointment-retry.ts`;
  `packages/tests/shared-web/rallar-game-host-election-clock.test.ts`,
  `packages/tests/ar-eye-hunter-v1/arena-match-clock.test.ts`, `arena-director-retry.test.ts`,
  `arena-match-start.test.ts` and `app-diagnostics-lifecycle.test.ts` beside it, and
  `tests/playwright/ar-eye-hunter/device-clock.spec.ts`.
- Source: the coordinating session, 2026-12-23, under the maintainer's delegation.

### D1299

- Date: 2026-12-24
- Status: In force; amended by D1302
- Other entries: amends D1207, whose known limit of about one counted hit a second it ends, and gives the cause
  of its other one.
- Question: without a direct connection (RTC), only about one player hit a second counted in AR Eye Hunter.
  How does the director's page judge them all in time?
- Finding: the page takes WebSocket messages one after the other. After each counted hit or pickup it waited
  until its snapshot was sent over RTC, up to 1 s while no lane is open (`arena-rallar-defaults.ts`). The next
  hits waited behind it and were refused once they were more than 1.5 s old.
- Options: none were put to the maintainer. Waiting only 0.1 s for a lane was tried for D1207 and helps, but a
  hit then still waits for a send.
- Decision: judging a hit or a pickup waits for no snapshot. No match message, server code or stored row
  changes, and neither does the 1.5 s limit.
- As built, each counted hit or pickup starts a best-effort send of the arena the page holds at that moment
  (`sendHeldArenaSnapshot`), and nothing waits for it. Several sends can wait for a lane at once, each for up to 1 s.
  The shared realtime send keeps only the newest of them: on the snapshot lane a newer value of the same key replaces
  one that waits (`packages/shared-web/browser/realtime/browser-realtime-waiting-sends.ts`), and one older than 0.5 s
  is not sent. Snapshots are numbered as they are sent, so a page also refuses an older one that arrives late.
- As built, none of these is sent while a new director still asks its players for their arena. A send without an open
  lane ends as `not-ready` and is not shown; one that throws shows in the diagnostics drawer.
- As built, the snapshot that follows a match start or a rematch is also the arena held at that moment. It was
  the one from before the start was announced, which a hit could have moved on meanwhile.
- Measured with two pages in Chromium, RTC cut off, 25 s of fire, no added delay. The machine had other work
  too; "free" is the share of its processor time left as a run began. "First" is the first build of this change,
  which had a class of its own that ran one send at a time; "final" is the build described above:

  | Case                    | Build  | Free | Hits | Counted | Median age | Highest  | Over 1.5 s |
  | ----------------------- | ------ | ---- | ---- | ------- | ---------- | -------- | ---------- |
  | 5 hits a second         | before | 29%  | 124  | 24      | 2418 ms    | 7673 ms  | 100        |
  | 5 hits a second         | before | 0%   | 87   | 8       | 2442 ms    | 10768 ms | 79         |
  | 5 hits a second         | before | 0%   | 83   | 9       | 2316 ms    | 5563 ms  | 74         |
  | 5 hits a second         | first  | 27%  | 124  | 124     | 35 ms      | 152 ms   | 0          |
  | 5 hits a second         | first  | 22%  | 124  | 124     | 54 ms      | 358 ms   | 0          |
  | 5 hits a second         | first  | 2%   | 124  | 122     | 703 ms     | 1642 ms  | 2          |
  | 5 hits a second         | first  | 2%   | 124  | 124     | 406 ms     | 925 ms   | 0          |
  | 5 hits a second         | final  | 8%   | 124  | 124     | 105 ms     | 288 ms   | 0          |
  | 5 hits a second         | final  | 6%   | 124  | 124     | 148 ms     | 586 ms   | 0          |
  | 2 hits a second         | before | 4%   | 49   | 25      | 1498 ms    | 4734 ms  | 24         |
  | 2 hits a second         | first  | 2%   | 49   | 49      | 33 ms      | 136 ms   | 0          |
  | RTC on, 5 hits a second | before | 33%  | 124  | 124     | 17 ms      | 48 ms    | 0          |
  | RTC on, 5 hits a second | first  | 10%  | 124  | 124     | 21 ms      | 61 ms    | 0          |
  | RTC on, 5 hits a second | final  | 9%   | 124  | 124     | 23 ms      | 52 ms    | 0          |

  Over WebSocket a hit waits in the director's page for at most 19 ms with the final build; before, it was up to
  7.7 s in the first run of the table and 3.1 and 3.9 s in the two busy ones. The rest of its age passed between the two sockets.
- Order: after the change every run judged and announced the hits in the order they were fired. Before, each
  WebSocket run of the table judged some out of order; why is not traced. In no run, before or after, did a snapshot have an older
  revision than the one before it; the unit test forces that case.
- WebSocket messages: the snapshots of a hit never go over it, and several sends that wait for a lane cost no more
  signalling: one message a page, before and after. In 25 s the guest sent 261 before and 251 with the final build.
  The director sent 605 in the first run before, and 722 and 718 with the final build. Its announcements to the room
  grew by 120: 100 more hits that count, and about 20 more shots that it reached within the 25 s. Its confirmations
  of what the guest sent grew by 18, and its position frames were about 20 fewer.
- Known limit, with the cause of `player-missing`: a player's position reaches the director over RTC alone
  (`sendInput`), and the director adds a player to the arena only from a position. So:
  - A guest whose RTC stops keeps its place, at the last position the director has.
  - A guest whose socket was away for 3 s left the room's presence, so the director's page dropped it. No
    position could bring it back, and 26 of its 33 judged hits, all after the outage, were refused.
  - A guest 500 ms from the server had sent no position before RTC was cut, and never entered the director's arena:
    15 of 15 refused. With RTC off from the start, the director's page did not show the guest within 60 s.

  A relay service is configured for the live API; its effect is not measured. A repair would send positions over the
  WebSocket, which means more messages, so it is not part of this (`plans/backlog.md`).
- Known limit: with both pages 500 ms from the server and RTC cut off, a guest's shots hit nobody. The director's
  position frames live 1 s (`AL_LIVE_CHANNEL_TTL_MS`). About 0.17 s of it was left when they arrived, and a page
  judges expiry by the latest time the server's clock can show, which at that distance is further ahead. So it
  drops them, and removes the director after 10 s without a position. As a trial with 2 s, 15 of 15 hits counted;
  with 1 s it fired one hit in 40 s. That value belongs to every live channel, so it is not changed here.
- Known limit: with RTC cut off, no snapshot of the director reached the guest while it fired in these runs, before or
  after this change. The director relay tries plain `rtc` before the WebSocket for the once-a-second snapshot. A lane that is
  closed or connecting answers `queued`, which counts as sent, and the message then expires. Only without any
  connection object does it go on to the WebSocket. Answers to a sync request and the snapshots of a rematch and a
  hand-over take the same way. The guest still gets positions and announced hits. D1302 ends this.
- Other games, from reading: Relic Hunters, Dropworks and Grumpy Town do not wait for a lane while they take a message.
  The shared send is unchanged: its wait for a lane is what a caller asks for.
- Code and tests: `apps/ar-eye-hunter-v1/src/game/arena-runtime/match/acceptance/accept-arena-match-intent.ts` and
  `apps/ar-eye-hunter-v1/src/game/arena-runtime/state/use-arena-state-acceptance.ts`;
  `packages/tests/ar-eye-hunter-v1/arena-hit-delivery.test.ts`, which sends through the shared realtime send, and
  `arena-incoming-publication.test.ts` beside it.
- Database writes outside AppInbox: none.
- Source: the coordinating session's order of 2026-12-24. The scripts that ran the figures are not in the
  repository.

### D1302

- Date: 2026-12-24
- Status: In force
- Other entries: amends D1299, whose third known limit it ends.
- Question: without a direct connection (RTC), a director's reliable snapshot reached nobody. How does it get to
  the players?
- Finding: the director relay sent a snapshot over RTC and turned to the WebSocket only when RTC did not take it.
  RTC takes a message while a connection exists, even if its lane is closed or still connecting. That counted as
  sent, and the message ran out after 5 s. Only with no connection at all did the snapshot go over the WebSocket.
- Options: none were put to the maintainer. The repair is the way the relay already sends its outputs.
- Decision: a snapshot is one `rtc-with-ws-fallback` message to the room, as an output is.
- As built, `sendRoomEnvelope` sends outputs and snapshots. The relay's own order of carriers is left for the
  heartbeat alone, which goes over the WebSocket first. No server code, stored row or payload format changes.
- What changes for a snapshot:
  - It is still best effort, without a receipt, and lives 5 s. A send over the WebSocket keeps the message id and
    the deadline of the first try; before, it was a second message with 5 s of its own.
  - The send result carries it as `receipt`, no longer as `rtc` or `ws`. No product code read those.
  - Over the WebSocket the server sends it to the room's live sessions, as before. Only when RTC had taken it first
    does it name the members the director's page knew then: with a full buffer, a lane that is not ready three
    times in a row, or a page that has no signing key. A member that page did not know yet misses that snapshot.
  - It is 41 bytes larger, because it states that it is not stored. The limit is 64 KiB on every carrier; an AR
    Eye Hunter snapshot is 8.8 to 29.7 KB for 2 to 16 players.
  - It turns to the WebSocket when no lane is open, when RTC refuses it for its rate, a full buffer or a message it
    cannot carry, and when an open lane is not ready three times in a row. When RTC throws,
    gives no answer for 5 s, or refuses it because the page's own session or the room's layout has ended, it no
    longer does. A Rallar Game match does not send without a live session of its own.
- Order: a snapshot that comes late over the WebSocket does not replace a newer one in a Rallar Game match, which
  takes only a higher sequence. A test covers it. A relay used without a match hands over both, as it already
  could; its `onSnapshot` compares `sentAtEpochMs` or a revision.
- Users: AR Eye Hunter is the only game that sends snapshots over the relay. Grumpy Town uses the relay without a
  snapshot. Relic Hunters and Dropworks do not use it. The black-box director controller and an application's own
  relay get the change too.
- Measured with two pages in Chromium, 25 s of fire at 5 hits a second, no added delay. "Out" and "in" are the
  once-a-second snapshots the director sent and the guest got. The machine had other work; "idle" is its free
  processor time:

  | Case        | Build  | Idle | Out | In | Median age | Snapshots over WS | All WS messages of the director |
  | ----------- | ------ | ---- | --- | -- | ---------- | ----------------- | ------------------------------- |
  | RTC cut off | before | 24%  | 23  | 0  | -          | 0                 | 738                             |
  | RTC cut off | after  | 26%  | 23  | 23 | 98 ms      | 23                | 767                             |
  | RTC cut off | before | 1%   | 20  | 3  | 250 ms     | 5                 | 619                             |
  | RTC cut off | after  | 7%   | 23  | 23 | 132 ms     | 23                | 752                             |
  | RTC on      | before | 50%  | 22  | 22 | 14 ms      | 1                 | 9                               |
  | RTC on      | after  | 50%  | 23  | 23 | 15 ms      | 0                 | 8                               |
  | RTC on      | before | 20%  | 23  | 23 | 18 ms      | 0                 | 7                               |
  | RTC on      | after  | 49%  | 23  | 23 | 15 ms      | 0                 | 12                              |

  In the busy run three got through before the change, all within 2 s. The likely cause, not traced, is that the
  page held no connection at all for that time.
- WebSocket messages: one more a second for the director, about 15 KB with two players. The server allows a sender
  20 sends a second in general, and each kind of message 2 sends and 16 KiB a second of its own before that. The
  snapshots of these runs stay within the latter, and no refusal for rate was seen.
- Known limit: a snapshot of over 16 KiB, about 20 KB for two full players or 29.7 KB for 16, draws partly on the
  general allowance. In runs of the server's limiter alone, five of 120 s for each case, the share of snapshots
  refused was:

  | Other messages a second                      | 15.5 KB, every 1 s | 20.5 KB, every 1 s | 29.7 KB, every 1 s | Either, every 2 s |
  | -------------------------------------------- | ------------------ | ------------------ | ------------------ | ----------------- |
  | 9 position frames, 10 announcements: as here | 0%                 | 0%                 | 0%                 | 0%                |
  | 9 position frames, 16 announcements          | 0%                 | 2%                 | 5%                 | 0%                |
  | 9 position frames, 25 announcements          | 0%                 | 10%                | 25%                | 0%                |

  Confirmations do not count against the limits. So a snapshot is refused only in a busier match than the one
  measured, and one every 2 s, or one that stays under 16 KiB, would not be. That is not built: the next snapshot
  follows a second later, and before the change none arrived. In the last row the limiter also refuses 28% of the
  other messages, with or without this change.
- Known limit: with one lane open and another closed, the snapshot goes over the open one alone and the other
  player misses it, as before. So does a player who joins, whose lane is still connecting, and asks for the arena. A
  test shows the same outcome on both builds. A repair would hand a message over to the WebSocket for
  the one recipient whose lane is closed; that is planned as work of its own.
- Code and tests: `packages/shared-web/browser/director/browser-director-relay-transport.ts` and
  `browser-director-relay-session.ts` beside it; `packages/tests/shared-web/director/director-snapshot-carriers.test.ts`
  and `packages/tests/shared-web/rallar-game-order-across-carriers.test.ts`.
- Database writes outside AppInbox: none.
- Source: the coordinating session's order of 2026-12-24. The scripts that ran the figures are not in the
  repository.

### D1209

- Date: 2026-12-23
- Status: In force
- Other entries: follows from D1206 and D1171.
- Question: what should a Relic Hunters round do when the page loses the server's time in the middle
  of it? A hidden tab ends its connection, and its server clock with it.
- Options: count on by elapsed device time; send nothing until the server's time is back; let the
  server end the round. They were put to the coordinating session, not to the maintainer.
- Decision: the live server time alone decides. Without it the page shows no countdown, sends no plan
  by itself and does not offer "Resolve Timed-Out Round". The plan of a hidden tab goes out just after
  the player returns, once, for its own round. Until then the round waits for it, unless a player
  resolves it by hand; that plan then does not count, and the text at the button says so.
- First decided and built the other way: the page counted on by elapsed time and sent the plan while
  hidden, 60.4 s into a 60 s round. With #1265 (D1171) a disconnected page sends no command, and the
  clock's end ends the connection in the same step, so the count could decide nothing any more. It was
  removed before the merge.
- Measured, one run each with a really hidden tab, in seconds from the start of planning: on `main`
  (`6618b58f`) the tab was shown again at 104.3 and round 2 began at 117.1; on this change, 99.8 and
  107.4. The wait for a hidden player came with #1265; D1171 did not rule on it.
- As built, the countdown, the automatic plan, the round's repair and the button share one reading,
  `readRelicRoundClock` (`apps/relic-hunters-v1/src/game/runtime/read-relic-round-clock.ts`).
- A round that the server ends by itself would also cover a hidden or closed tab. It is in the backlog.
- Source: the coordinating session, 2026-12-23, under the maintainer's delegation; #1264.

### D1212

- Date: 2026-12-23
- Status: In force
- Other entries: follows from D1209.
- Question: a Relic Hunters plan did not say which round it was for, so one that reached the server
  after its round had ended counted in the next round. How should it be kept out? And how should the
  change go live, since page and server must match?
- Options for the first: "the plan names its round", or the page asks the server for the round before
  it sends. They were put to the coordinating session, not to the maintainer.
- Decision, the first: the plan names its round. `submit-action` carries a required `round`, taken
  from the snapshot the plan was made on and kept when the plan is sent again. The server's rules
  refuse a plan for any other round as an ordinary refusal, on the same AppInbox path and with no new
  database write.
- Added later the same day by the coordinating session: the plan also names its game, `plannedGameId`,
  because a late plan for round 1 was applied to round 1 of the next game after a reset or a rematch.
  It goes in here since page and server change together anyway.
- Decision, the second: ruled by the maintainer, 2026-12-23, word for word: "#1264 (Relic Hunters)
  makes every plan name its round. Without it, a plan that arrives late can count in the next round; a
  test proved this on the old code. The page and the game server must match, and you update the game
  server by hand. While they differ, no plan is accepted: the player gets an error after about 32
  seconds and can submit again. Pages that are already open work again after a reload once both sides
  are new. How should it go live?" Options: "In one step (Recommended)": "I merge only when you're
  ready. As soon as the new page is live, you update the game server with the script at a quiet time.
  In between, nobody can plan. How long the script takes hasn't been measured. No old form stays in
  the code."; "In two steps": "First a server that also accepts plans without a round, then the page,
  then a small pull request that makes the round required. Nobody is interrupted, but it needs two
  server updates and keeps the old form for a while, which you normally don't want." Answer: "In one
  step (Recommended)".
- As built, a refusal by the rules ends the automatic repeats of a plan; any other failure is tried
  again. Over the live connection a refusal for membership or for a closed room comes after the receipt
  and is not published, so the page takes that plan as accepted.
- As built, a plan still waiting in the server's inbox when the server is updated ends as a malformed
  command after one attempt, with the game unchanged. That hunter loses one plan and is not told.
- As built, over the live connection the page cannot tell this refusal from a server that does not
  answer, because the router answers a payload its topic's check refuses with `no-route`, which means
  "try again". So the page names an update only as a possibility. Over HTTP it can tell, and says so.
- Source: the coordinating session, 2026-12-23, under the maintainer's delegation, for the first; the
  maintainer in person, 2026-12-23, by a question card of the coordinating session, relayed by it, for
  the second; #1264.

### D1229

- Date: 2026-12-23
- Status: In force
- Other entries: follows from D1212, whose rules refuse the plan this entry is about.
- Question, by the maintainer's question card, word for word: "Relic Hunters: what should the game do
  for a hunter who chooses nothing in a round? Today the page sends the hunter's last plan again. If
  that was a move, the room is now the one they stand in, so the move is refused every time (3 of 3
  browser runs, 8,160 of 8,160 simulated rounds). Nobody is told: the page says "Waiting on your
  plan", and the whole party waits until someone presses Resolve. The same happens on main today. An
  untouched steal can also block the round when nobody is left in the room (158 of 494 simulated)."
- Options: "Search instead (Recommended)": "Each new round starts from "search", which is always
  allowed and already is the plan of a hunter who never touches anything. A choice made in the round
  but not sent stays, and becomes "search" only if it is no longer possible. Page only, own small
  pull request after #1264."; "Send nothing, tell them": "The hunter is told the choice is no longer
  possible. The party still waits for them."; "Move to the first room": "The hunter walks to the
  first possible room, which they did not choose."
- Decision: "Search instead (Recommended)".
- As built, `computeRelicGameViewModel` (`apps/relic-hunters-v1/src/game/game-view-model.ts`) names
  one `selectedAction`: the draft while it is possible, otherwise a search. The page shows that action
  as selected and sends that action, by hand or at the round's end. Its move and steal targets are the
  ones the hunter is offered.
- As built, a choice ends with the round its plan was sent for (`use-relic-turn.ts`), whatever the
  answer: accepted, refused, failed or none. The ruling keeps only a choice that was not sent. The
  answer cannot decide it: over the live connection a refusal comes later, as an event, and a refused
  second copy says nothing about the first, which may have counted. Within the round the choice stays.
- As built, a choice made after a plan that went out but is not locked is a new, unsent choice and
  stays for the next round. A choice made while the plan is locked does not. A lock the page sees also
  ends a choice when another tab on the same session sent the plan, or, in a tournament, another
  session of the same hunter. Elsewhere another session is another hunter.
- As built, pressing an action that is not possible here, such as "Escape" away from the exit, changes
  nothing: the earlier choice stays selected, and the button says why it is not possible.
- Kept: pressing "Move" selects the room picked on the map when it can be reached, otherwise the first
  room; pressing "Steal" selects the first hunter. It is visible at once and open to change.
- Measured by a script outside the repository: 500 seeded games of three hunters, played through the
  real rules, with each hunter's plan sent by the page's own `useRelicTurn`. Hunters choosing in half
  of the rounds: automatic plans refused 3,622 before and 0 after, plans that could not be sent 158
  and 0, rounds left waiting 2,764 of 4,974 and 0 of 4,961. Choosing in the first round only: 4,538
  and 0 refused, 3,032 of 4,970 and 0 of 4,970 rounds waiting.
- Source: the maintainer in person, 2026-12-23, by a question card of the coordinating session,
  relayed by it.

### D1233

- Date: 2026-12-23
- Status: In force
- Other entries: an exception to D1206, whose build note says that no game keeps an offset of its own.
- Question: D1207 gives a match one clock, the server's time. What does that clock show while the page has
  no server reading: before it connects, and during an outage?
- Options:
  - A: it runs on from the last reading by the device's monotonic clock. Before the first reading it shows
    the device's time.
  - B: without a reading it stops, or falls back to the device's clock. It needs no kept offset. It costs
    the match: a clock that stops freezes shots, pickups and the countdown for as long as the outage lasts,
    and one that falls back brings the device's error into the middle of a match, and out of it again.
- Decision: A. The coordinating session chose it, 2026-12-23, under the maintainer's delegation.
- The exception: the match clock keeps one offset between the device's monotonic clock and the server's
  time. It is the shared match code's, one for each page, and it is time to play and to draw by. Whether a
  player is present, a lease has run out or a deadline has passed is still answered by the `rallar` facade,
  which says when it does not know (D1206).
- As built, every reading gives the latest possible server time, so the smallest offset is the closest one
  and is kept. An offset that has fallen behind the earliest possible time, as after a sleep that stopped
  the monotonic clock, is replaced. After the first reading the clock never runs backwards: it stands still
  until the time has caught up.
- Nothing is written to a database and no message changes.
- Code and tests: `packages/shared-web/game/match/rallar-game-match-clock.ts`;
  `packages/tests/shared-web/rallar-game-match-clock.test.ts`.
- Source: the coordinating session, 2026-12-23, under the maintainer's delegation.

### D1234

- Date: 2026-12-23
- Status: In force
- Question: AR Eye Hunter refused a match start that was judged more than 5 s after the host's click,
  and said nothing. How should a start that has to wait be judged, and what does the host see?
- Facts, found by reading and by tests on `68127ebd`: a start can wait twice. A new director first asks
  its players for the room's arena, up to 5 s (D1116 Q9): with one silent player and timers 100 ms late
  the start was judged after 5,100 ms and refused. In a scheduled room the page then makes two server
  calls, bounded by 10 s together: at 2.6 s each the start was refused, while the server had already
  started the session and closed standby. A second click then started the match, with no second session
  start.
- Facts, what only the age stopped: a page that slept 180 s inside either wait woke as the director of the
  same epoch and, without the age check, started the match. Leaving the room, becoming a spectator and a
  new director epoch were stopped by the other fences. A player who left during the wait was stopped by
  nothing before either; a match has no minimum number of players and stays open to later ones.
- Facts, two quick clicks: they started one match but sent two session starts, and the server's refusal
  of the second was shown as an error.
- Decision: the age check goes, and the fences stay: the same room, the same connection, still the
  director in the same epoch, no match in the arena. From the click until the match runs or the start is
  refused the page shows "Starting…" with the start buttons off. A refusal shows a plain text, and the
  buttons come back.
- As built, a start older than 30 s is refused as "The match did not start in time. Start it again.": twice
  the 15 s that the two waits can take on a page that is awake. The age is read from the device's clock, so
  a clock put forward by 30 s reads as a page that slept, and the text is true for both. The age is read
  before the server is asked, and again before the session start is sent, so a page that slept before the
  session start was sent starts no session. The age stays on the device's wall clock: a clock on elapsed
  time may stand still while a machine sleeps, and the match clock of D1207 must not take its place.
- As built, there is no cancel button. An awake page waits 15 s at most: the wait for the players runs on
  elapsed time, which a device clock set back does not lengthen, and the two server calls have 10 s
  together. A guest host's reads of this browser's credential store are outside those 10 s. The length
  cannot be changed meanwhile because the buttons are off.
- As built, what ends a waiting start: a hidden tab, because the page's suspension ends its connection; and
  New Arena, Quick Join and leaving the room. None of them takes back a session start already sent: the
  server's session is started then, and the next click starts the match without a second one. After a
  hidden tab the page connects again and the text says "Start it again." as soon as its buttons are on.
- As built, the start buttons are off while the page is not connected.
- As built, a final refusal of the session start by the server is shown in the server's words where it sends
  them, otherwise as "the server refused it"; any other failure is "the server did not confirm it". Relic
  Hunters shows what it showed before.
- The schedule cannot change once the lobby is open, and a session start that names another revision than
  the server's is refused.
- As built, the host can start alone, as before, also when the other players left during the wait. The other
  players see nothing until the match runs. The arena has no team setting that could change meanwhile.
- As built, `useArenaMatchStartState` owns the state, and refusals are values with a reason. The scheduled
  session's own refusal moved from the page's error line to the match panel. The status strip shows
  "Starting…" too, and with the Ops drawer closed the refusal shows among the squad notices, where a click dismisses it. On a narrow or
  touch screen the strip hides the match for players, as before, and "Starting…" is under Stats and in Ops.
- Source: the coordinating session, 2026-12-23, under the maintainer's delegation.

### D1129

- Date: 2026-12-20
- Status: In force; amended by D1130, D1131, D1174
- Other entries: amends D1120 (O5, and the merge-order and `buffered-track-drains` rulings, which
  name #1214 as the change that removes the outage loss).
- Question: three draft pull requests change how a browser page sends a hop-ordered track (one
  that names an `orderingKey` and a `seq`): #1211 and its split #1215 make a repair leave sooner,
  #1214 and #1216 hold a first send while the send before it on the same track is still pending,
  and #1212 caps how many such tracks a page opens. In production no browser sends one. Should
  they go on?
- Options: not put as a question card. The analysis session recommended: "Pause #1216 once its
  modelling report is in. Reduce #1215 to its diagnostics. Treat #1212 as low priority."
- Decision: the maintainer, in person, 2026-12-20: "Pause these, close the PRs when we have the
  useful code in main, if anything. Can we keep diagnostics? Document the decision and why."
  Paused, their branches kept and not merged: #1211 (diagnostics, the per-batch bound and the change
  #1211 calls Repairs to the front), #1214 and #1216 (the sender hold on a track's first sends), #1215's per-batch
  bound (its part (b), `ALOutboundBatchExpedite`), and #1212 (the ordered room track cap). Nothing
  of them lands on `main`, and `main` keeps its sender as #1195 left it.
  - The ordered-delivery plan's slices, ruled by the maintainer in person the same day, relayed by
    the analysis session. The maintainer: "I think we should do slice 3. regarding slice 6, Missing
    messages over websockets is a bit hypothetical right?" The analysis session answered that slice
    6 is largely hypothetical (a WebSocket loses and reorders nothing within a connection, the
    server's ordered inbound has no production sender, and it would add a write outside AppInbox),
    that slice 3 as scoped runs between pages over RTC, the path paused here, so it would be
    groundwork with no shipped caller, and asked whether to record "slice 3 stays open and is
    next, slice 6 is paused". The maintainer: "Yes." So slice 3 (one report, M3 and M8) stays open
    and is the plan's next slice: designed first (which room a conversation belongs to, who confirms
    a WS copy in a mixed fallback range, `hop` and `subtree` receipts, what a reload does to a report,
    and what a relay's receipt row lives on), its listed questions put to the maintainer before
    any code; it changes the wire, so its design says what old and new pages do to each other; it
    runs between pages over RTC, a path with no shipped caller today. Slice 6 (the WS server) is
    paused.
  - Read from the ruling by the analysis session, not said by the maintainer: slices 4 and 5, which
    make the browser sender of a hop-ordered track keep, repair and bound its sends, serve the same
    path and are paused with the pull requests; so is the fix of the relayed gap cells'
    slow-runner failures (#1199's diagnosis), which #1211 was.
  - "Can we keep diagnostics?": not answered by the maintainer. The analysis session answered no,
    the diagnostics are not kept, with the cost and readers below; the maintainer has not ruled on
    it. Nothing of them is on `main`.
  - What `main` keeps as a result, stated: on the browser hop-order send path (used only by the
    lane), more told skips under load where a slow sender's copy arrives after the receiver's
    wait; `buffered-track-drains` over `rtc` red in the observation run (below); slower repairs at
    a 6x CPU throttle than #1211 measured. Every skip is told; none is silent. The `ws` run of
    `buffered-track-drains`, which is required, is not affected.
  - What would reopen it: a production browser sender of hop order, or evidence that a server-sent
    track is harmed by the sender path these pull requests change.
- Reason, as the maintainer and the analysis session gave it:
  - The maintainer, earlier the same day: "Hop order is counter-intuitive and how does it help any
    app?" On #1211's measurements: "the stats look worse from main", then "Prepare the split" and
    "and update decisions".
  - Who sends hop order, read from the code at `e8f7246718`. Only the server does, over WS through
    its outbox:
    - Relic round transitions: `packages/relic-hunters/server/compute-relic-game-publications.ts:223-227`;
    - state-sync group deltas: `packages/shared-server/rallar-system/state-sync/state-sync-entry-computation.ts:186`;
    - the activation-status clock (`group-state/activation-status-clock-outbox-entry.ts:127`), the
      formation timer (`group-state/formation-timer-outbox-entry.ts:283`), the group connect
      trigger (`group-state/group-connect-trigger-outbox-entry.ts:95`) and the topology promotion
      (`group-state/topology-promotion-outbox-entry.ts:121`), all under
      `packages/shared-server/rallar-system/`;
    - the RTC topology (`topology/mutation/rtc-topology-outbox-entry.ts:260`) and its replay
      revision (`topology/replay/work/rtc-topology-coalesced-group-revision-work.ts:523`), under
      the same folder;
    - the presence summary: `packages/shared/queuebox/GroupPresenceSummaryEntryContract.ts:110`.
  - No browser app and no shared-web code outside tests sets `orderingKey` or `seq`.
    `packages/shared-web/browser/messages/browser-rallar-message-sender.ts:740` and `:771` only
    pass an app's input through (`:771` names the room's key when only `seq` is given), and no
    production caller gives either; Relic's page only reads the server's track
    (`apps/relic-hunters-v1/src/game/subscribe-relic-round-transitions.ts:45`, `:57`). Only the
    ALM conformance lane, the black-box manifests, tests and an api-v1 performance script
    (`apps/api-v1/scripts/perf/alm-room-send/to-room-send-message.ts:80`) build hop-ordered room
    sends. D836
    already says the same: no game sends a hop-ordered room send from a browser, and a fast
    ordered stream uses edge order.
  - So the hold, the bound and the cap act on a send path that only the lane exercises, and what
    they were measured to do there does not pay for itself:
    - #1211 against `main`, hosted, the hand-over cell (`rtc-with-ws-fallback`, three-agent):
      `main` 84b353ee88 (run 50598050271) received 10 and 10 of 10 and passed, with its longest
      batch 6.2 s; #1211 as built before its bound (50599100565) received 7 and 7, with a 16.7 s
      batch and 18 claims lost; with the bound (50637336258, 50642031829) 8 and 10, then 8 and 8.
      `edge-order-late-join` over `rtc` failed once on #1211 (50642031829, `receipt-exhausted`)
      where `main` passed its last 8 observation runs; the cause is undetermined. Locally, the
      relayed gap cells' arrival to repair send under a 6x CPU throttle improved (median p50 3.3
      to 2.7 s and 4.1 to 2.2 s), and on slow hosted runners (38 to 42 ms per operation) a repair
      still left 18 to 23 s after the request.
    - #1214, `buffered-track-drains` over `rtc` on a scratch merge with #1195's head, the cell
      unchanged, 5 runs each: 0 of 5 passed unthrottled (66 of 66 delivered, no track break, the
      cell's `promoted-release` step failed: the hold kept seq 3 to 66 behind the held seq 2, so
      the receiver never buffered) and 0 of 5 at 6x (3 at `promoted-release`, 2 at the count, 60
      and 43 of 66); release to last arrival 1.8 to 2.6 s unthrottled and 12.5 to 25.2 s at 6x.
      With the cell's loss moved after submission (a scratch variant, not a cell change), `main`
      passed 5 of 5 unthrottled and failed 5 of 5 at 6x; #1195 the same, with 11 to 15 skips
      told; #1195 with #1214 passed 5 of 5 unthrottled and 4 of 5 at 6x, gap to repair 27 to 104
      ms unthrottled and 0.3 to 2.0 s at 6x.
    - A stuck send, read from the code on #1216's branch at `f9b9b91f90` (which includes the
      `1ecaaafe7b` candidate below), not measured: a not-ready outcome returns
      the row as a retry with no attempt counted (`packages/shared/alm/work/al-work-queue-port.ts`,
      `toReleaseDisposition`); the hold keeps every later first send to that send's recipients
      back, rechecking every 50 ms up to the row's expiry (`readHold` in
      `packages/shared/alm/outbound/track-order/al-outbound-predecessor-gate.ts:151-164`); an outbound message lives 30 s by default
      (`packages/shared/alm/outbound/to-al-outbound-message.ts:5`). #1216's model adds: on `main`
      the later sends leave within 0.3 to 1.6 s and the receiver skips the stuck one within its 7
      to 10.5 s wait; the hold keeps the later sends until the stuck send ends, which can be its
      lifetime; #1216 infers, not measured, that in run 50666729901, where seq 63 was
      not-ready from 81.1 to 257.9 s, it would have lasted past 176 s. A hold that lasts to the stuck send's
      lifetime is not measured: in the fixture the stuck send's index row vanished 2 to 4 s after
      release, cause not found.
    - #1216's model (at `f9b9b91f90`): unit level, fake time, the real fixture runtime on memory
      stores; a store read costs 10 ms, a claimed row 80 ms, a carrier attempt 1 ms, an idle batch
      50 ms; 64 first sends on one track, the carrier `not-ready` for 1 s. Claims, reads, pages
      that sent nothing, release to last send, order:
      - `main` `e8f7246718`: 64, 128, 0, 6.5 s, broken (34 breaks);
      - #1215 `6ecb2b6b76`: 64, 128, 0, 6.5 s, broken (26 breaks);
      - the hold: 219, 1346, 3, 31.0 s, kept;
      - its best candidate, a held row due 1 ms after its holder, capped at +50 ms
        (`1ecaaafe7b`): 70, 601, 0, 11.7 s, kept.

      So on the model the slow drain is the hold's, and the best candidate still releases the
      backlog 1.8 times slower than `main`. `main`'s reordering comes from one place: each
      not-ready row stamps its own due time (`al-outbound-message-effects.ts:372`) and claims are
      taken in due order. A narrower change there, without a hold, was not measured.
    - `main` after #1195, observation run 50666729901 at `e8f7246718`, `rtc` two-agent,
      `buffered-track-drains` failed at 16.52 ms per operation, read from the run's artifacts by
      the analysis session: of 66 sends, 20 were delivered in order, 14 give-ups were told
      (`ordering_track_break`, `gave-up`) covering 42 sequences, and 31 copies were refused as
      stale. Seqs 63 and 64 never reached the receiver, which opened the gap 63-64 when 65 arrived
      at 82.17 s and asked for it at 82.18, 84.71 and 86.28 s; 65 and 66 were held and still
      inside their wait when the cell ended at 89.9 s, due to be told at about 92.7 s, so no
      sequence was past its wait and untold. On the sender, 63 and 64 first ran at 81.1 s and were
      answered not-ready on every claim (352 claims for 63, still not-ready at 257.9 s) while 65
      completed at 83.85 s; why they were not ready is not determined. The job passed on the 9
      `main` runs before it. In the same run, `relayed-gap-renewal` over `rtc` three-agent failed
      on a slow runner (54.48 ms per operation; it failed on `main` before #1195 too, in 50463885070
      at 50.75 ms per operation), and the re-plan exposure job failed it on a normal runner (23.97
      ms per operation) with both send-2 handles still queued; cause undetermined; that it is new with
      #1195 is not shown.
      - Amended by D1131: why they were not ready is answered there.
    - A partial local matrix, stopped by this ruling: `edge-order-late-join`, `rtc` two-agent, on
      `main` `e8f7246718` and #1215 `6ecb2b6b76`, alternating; 11 of 36 planned runs finished and
      all 11 passed (`main` 3 unthrottled and 3 at 6x, #1215 3 and 2). 7 of the 11 started without
      a quiet window, so this is weak evidence.
  - The diagnostics (#1215's part (a): commit-phase repair-hint timings, the repair hint's effect
    id, the control-admission phase split) have no reader in the repository: no lane analysis,
    ledger, observation regime or artifact document reads them; only scratch scripts read them for
    #1211. They cost, measured by the bundle guards on `main` `e8f7246718` with (a) alone,
    `browser/rallar.ts` 377.760 to 378.438 KiB (+0.68) and the headless agent 484.771 to 485.474
    KiB (+0.70). Their code and tests are on #1215 at `df1fa4f2ff` and `ba84154c61`.
- Looked at again, 2026-12-23: the coordinating session keeps it paused, and no question was put to the maintainer.
  Neither reopen condition above is met: no production browser sends hop order, and no harm to a server-sent track was
  found. The multi-second waits that prompted the look came from the ALM lane's development page (D1196).
  - Relic Hunters, two players, 16 submissions a run: click to frame at most 44 ms at 2 cores or more and 98 ms at 1
    core, none missing.
  - Size of what is paused, product code only: #1211 +783 -216 lines in 17 files; #1215 +637 -178 in 16 files.
  - A smaller change for a different wait, not built or measured, about 20 lines by estimate: name a new stored send
    through `ALWorkLoop.expedite()` and let `BoundedTurnQueue.runWaiting` stop between two control messages when one
    waits. It would change D947's order in the loop every carrier and the server share, so it needs a bound on how long
    control messages wait, and measurements on the memory, browser and PostgreSQL stores.
  - Without it a stored send waits for the control messages waiting before it. In a forced run of 8 sends with 4 control
    messages each that was 195 ms at normal cost and 12.4 s at the slow page's 380 ms a control message. No game was
    seen to reach that.
- Where the work of each pull request lives: each pull request's work is on its branch at the head
  below. Closing a pull request keeps its branch, so nothing below is lost.
  - #1172 at `832088bab9`: the one-report-per-gap code (D1101). Replaced by #1195's design; slice 3
    is its open descendant.
  - #1185 at `114e38fc14`: D1109's text, the `relayed-loss-repair` lane cell,
    `to-alm-cell-skip-guard.ts` and `rtc-relay-gap-give-up.test.ts`. Replaced by #1195, which
    carried its session tests.
  - #1211 at `34c8397f50`: the change it calls Repairs to the front, the per-batch bound and the
    diagnostics, as built first; the front change is also on #1214.
  - #1212 at `ce9aecbe7d`: the 256-track cap, the `capacity-room-tracks` cell, D1127 and its plan.
  - #1214 at `8a398ff819`: nothing that #1211 and #1216 do not also hold.
  - #1215 at `6ecb2b6b76`: the diagnostics (`df1fa4f2ff`, `ba84154c61`), the per-batch bound and
    D1125.
  - #1216 at `f9b9b91f90`: the hold, its model test `al-outbound-held-backlog-order.test.ts`, the
    candidate `1ecaaafe7b` and D1128.
- Ids of these pull requests with no entry on `main`: each entry's text lives only on the branches
  named, and is not landed for the reason given.
  - D1101: #1172 at `832088bab9`; replaced by #1195's design. Not cited on `main`.
  - D1109: #1185 at `114e38fc14`; #1185 was replaced by #1195. Cited on `main` by D1106,
    `plans/backlog.md` and the headers of three session tests carried from #1185.
  - D1125: #1211 at `34c8397f50` and #1215 at `6ecb2b6b76` (also on #1214 and #1216); paused
    here. Not cited on `main`.
  - D1127: #1212 at `ce9aecbe7d`; paused here. Not cited on `main`.
  - D1128: #1216 at `f9b9b91f90` (also on #1214); paused here. Cited on `main` by D1120, its index
    line, `plans/active/alm-ordered-delivery.md` and `docs/rallar-alm-limits.md` (this entry removes
    the last).
- Carried as a test: one case from #1215 (`4890df1c65`), test only:
  `packages/tests/shared/alm/outbound/validate-al-outbound-control-admission.test.ts`, "answers an
  unverified or unauthorized repeat of a committed request as before, writing nothing (D707)". A
  forged or unsigned repeat of a committed gap request is refused for its proof. A repeat after the
  repair authority is revoked is not handled. None writes a work row. `main` checked a repeated
  NACK's refused proof only at the validator (`outbound-control-version-candidate.test.ts`); no
  runtime case covered a repeated gap request that is forged, unsigned or no longer authorized, or
  showed that it writes nothing. It passes on `main` unchanged.
- Code and tests: `docs/rallar-alm-limits.md`, `plans/active/alm-ordered-delivery.md`,
  `plans/active/alm-v1-production-readiness.md`, `plans/active/alm-gap-cells-evidence.md`,
  `plans/backlog.md`,
  `packages/shared-test/rallar-bb-test/conformance/alm/ledger/alm-lane-flake-causes.json`,
  `packages/shared-test/rallar-bb-test/docs/schema-and-capabilities.md`,
  `packages/tests/shared/alm/outbound/validate-al-outbound-control-admission.test.ts`
- Source: the maintainer in person, 2026-12-20, relayed by the analysis session; #1172, #1185,
  #1211, #1212, #1214, #1215, #1216.

### D1130

- Date: 2026-12-20
- Status: In force
- Other entries: amends D1129 (its "slice 3 (one report, M3 and M8) stays open and is the plan's
  next slice": slice 3 is designed and not built).
- Question: as the coordinating session showed it on a question card: "Slice 3, 'one report': how
  much to build? The design's reading of the code: it serves nobody that ships today. Only the
  server sends ordered messages to pages, over WebSocket; between pages over RTC only tests do.
  Three things you were not told when you chose it. (1) It would not replace today's repair
  messages: WebSocket keeps them, so ordered messages would have two repair protocols until the
  paused server slice. (2) After the upgrade, a page that kept an ordered conversation in storage
  drops it and its app is told the conversation broke; this is the one effect that reaches shipped
  apps. (3) If the report also carries delivery confirmations, relays lose your 'Fix at the relay'
  fix. All figures below are unit-level arithmetic for one lost message with 20 behind it; nothing
  is measured in a browser."
- Options: four, in the order shown: "Build nothing now (Recommended)"; "The report for gaps
  only"; "Gaps and confirmations"; "No report; ask once per gap". How it was shown differs from
  the design's own question (`plans/active/alm-one-report-design.md`, section 9, Q1), which put
  "The report for gaps only" first and recommended it: the coordinating session put "Build nothing
  now" first and marked it recommended as its own recommendation and the orchestrator's note, and
  said in that option that the design's builder recommends "The report for gaps only" instead. The
  text of each option as shown is not recorded beyond these labels.
- Decision: the maintainer, in person, 2026-12-20, by their own pick on the card: "Build nothing
  now (Recommended)". Not picked: "The report for gaps only", "Gaps and confirmations", "No
  report; ask once per gap". It supersedes "I think we should do slice 3" (D1129) as far as
  building goes. Slice 3 of `plans/active/alm-ordered-delivery.md` is designed, not built. Worded by
  the coordinating session, not said by the maintainer: the design is kept until an app sends
  ordered messages between pages, which is D1129's condition for the paused sender work, "a
  production browser sender of hop order". Its other questions (the
  design's Q2 to Q5) are not asked. No code, wire, storage or server change follows.
- Reason, as the question or the chosen option gives it: the question's own text above. The
  findings behind it, from the design, with the code at `e8f7246718`:
  - Only the server sends hop order (an `orderingKey` with a `seq`) to pages, over WebSocket, on
    two tracks: Relic round transitions
    (`packages/relic-hunters/server/compute-relic-game-publications.ts:223-227`, a WS outbox row at
    `:134`, at most two messages a track) and client state-sync events
    (`packages/shared-server/rallar-system/state-sync/state-sync-entry-computation.ts:185-187`).
    No browser app and no shared browser code sends it (D836, D1129); between pages over RTC only
    lanes, tests and the black box do.
  - The shipped use of the gap NACK, the `missing-seq` repair request and the ordered ACK is a
    page answering the server over WS, unsigned
    (`packages/shared/services/ws-queue-box-client-service.ts:305-313`), which a report between
    pages over RTC does not touch. WS and unordered RTC traffic keep those controls, so the report
    would be a fourth control beside them.
  - A stored conversation record of the previous build would be dropped by the path ruled on
    2026-12-18, "Drop it and tell the app (Recommended)", on WS conversations too.
  - With delivery confirmations in the report, a relay's receipt row has nothing to live on, and
    the fix ruled in D1126 (F1r and F2, "Fix at the relay (Recommended)") goes for hop-ordered
    messages.
  - Figures, for one lost message with 20 behind it, with receipts, signed as over RTC:

    | Design                                         | Controls | Bytes  |
    | ---------------------------------------------- | -------- | ------ |
    | Today                                          | 64       | 78,702 |
    | Today's controls, asking once per gap          | 26       | 30,993 |
    | The report for gaps, ACKs kept                 | 24       | 29,888 |
    | The report for gaps and delivery confirmations | 5        | 8,035  |

    Measured, at unit level on memory and IndexedDB: today's counts (22 gap NACKs, 22 repair
    requests, 20 ACKs: every message held behind an open gap asks again) and each control's size
    (gap NACK 1,421 bytes signed, repair request 1,090, ACK 1,173, a candidate report 1,607). All
    four rows are arithmetic from those counts and sizes; only the counts and the sizes were measured. Nothing is measured in a browser,
    over a real link or on the shipped WS path; no lane was run.

- Code and tests: none. `plans/active/alm-one-report-design.md` (the kept design),
  `plans/active/alm-ordered-delivery.md`, `plans/active/alm-v1-production-readiness.md`.
- Source: the maintainer in person, 2026-12-20, by a question card of the coordinating session,
  relayed by it; #1218.
- Record, verbatim from the source:
  The source is the coordinating session's copy of each option's text as the card showed it, added
  on 2026-12-21; the sentence above that says it is not recorded predates it.
  1. "Build nothing now (Recommended)": "Keep the design in the repository until an app sends ordered messages between pages. No wire change, no storage drop, nothing for shipped apps to notice. Consistent with today's pause of the browser ordered-send path. This is my recommendation and the orchestrator's note; the design's builder recommends the next option instead."
  2. "The report for gaps only": "The builder's recommendation. One signed report replaces the two messages a page sends for a missing message. Confirmations, relays and receipts stay as today. A wire change over RTC: until old tabs reload, old and new tabs get no gap repair between them and the app is told the skip. Unit level: 24 messages, about 30 kB, against 64 and about 79 kB today."
  3. "Gaps and confirmations": "The plan's full version. Fewest messages (unit level: 5, about 8 kB). Three more decisions for you: relays lose 'Fix at the relay', a preview receipt kind must be refused, and when a sender hears of a delivery."
  4. "No report; ask once per gap": "No wire change. A page stops asking again for every message held behind a gap (what closed #1172 did). Loses the repeat that covers a lost first ask. Unit level: 26 messages, about 31 kB. Changes nothing for Relic on the shipped WebSocket path."

### D1177

- Date: 2026-12-22
- Status: In force
- Other entries: D1165 (a hidden page is not brought back), which this entry keeps as it is.
- Question: "When a page is in two rooms and its connection drops, only the room it entered last comes
  back. What should Rallar do? In 2 of 2 runs with real browsers and PostgreSQL, the page never asked
  to return to the other room, and the app was not told. Messages from others there never arrived, yet
  their senders saw "acknowledged". The page's own messages to that room reached nobody; in a run that
  waited longer, they ended as "expired". None of our games or examples were found to use two rooms
  this way, so players don't meet it today. But the API reference offers it to app authors: "Use
  leaveCurrent: false when the browser should stay in the previous room too"."
- Options, word for word, in the order shown:
  - "Restore every room (Recommended)": "Own pull request. The page keeps its own list of rooms it is
    in, and never returns to one it left, was removed from or replaced. About 4 more requests per
    extra room at each reconnect; estimated from the code, not built."
  - "Tell the app": "Only the last room comes back. The app is told which rooms were lost and can
    rejoin them itself."
  - "State it as a limit": "No code. The API reference warns beside the option. An app using two rooms
    loses one silently at each drop."
  - "Allow one room per page": "The option is removed, and creating a room leaves the earlier one.
    Breaks any outside app that uses two rooms."
- Decision: the maintainer, 2026-12-22, relayed by the coordinating session: "Restore every room
  (Recommended)". Each room is restored on its own, so one that fails holds up no other, and
  `rooms.onPresenceRestore` tells the application how each restore ended. A room entered only by
  `rooms.acceptInvite` counts as entered.
- Decided by the coordinating session under delegation, 2026-12-22, not by the maintainer: a page that
  stays visible while its server clock runs out in a network outage also gets its rooms back on its
  next connection, if a fact the page already holds tells that case from a hidden page. The page's own
  hide, freeze and leave events do: they empty its list of rooms, and a clock that runs out does not.
  D1165 stands for a hidden, frozen or left page.
- What follows for director relays: a relay created with `director.createRelay` stops where the page
  leaves all its rooms, and runs on where they are kept. Its timers send nothing while the page
  has no connection. Before, every lost connection stopped the page's relays for good. An application
  that kept its match in the restored room then never heard the room's director again.
- Reason, as the chosen option gives it: the option's own text above.
- Code and tests: `rooms/entry/entered-rooms.ts`, `rooms/entry/entered-room-recovery.ts` and
  `rooms/entry/entered-room-restore.ts` in `packages/shared-web/browser`;
  `entered-room-recovery.test.ts` and `room-state-store-current-room.test.ts`. The relays:
  `composition/browser-product-composition.ts` and `director/browser-director-relay-session.ts`;
  `browser-director-relay-runtime.test.ts`.
- Source: the maintainer's answer of 2026-12-22 to a question card of the coordinating session,
  relayed by it.

### D1204

- Date: 2026-12-23
- Status: In force
- Other entries: D1177 (a page is restored to every room it was in, so one refused room beside healthy
  ones is met more often).
- Question: the server refuses the heartbeat of one room, for example an archived one. The page
  stored none of its other rooms' renewals and repeated the round at the retry pace. In a real
  browser against a real server, a healthy, selected room left the page's own view about 59 s after
  the archive: for up to 0.1 s with Dropworks' setting, 0.2 to 2.1 s with Grumpy Town's and 12.5 to
  12.8 s with the default one, three runs each. The server and the other members kept the page in that
  room. What should the page do?
- Decided by the coordinating session under delegation, 2026-12-23, not by the maintainer: each room's
  heartbeat answer is taken by itself. Renewals that succeed are stored even when another room is
  refused, and a refused room never counts as "all failed". There is no server change. Two points are
  accepted as they are built:
  - A refused room is asked again at the normal interval until the next room list drops it. It is not
    left out until then.
  - A failure of another room that a new attempt may cure (408, 429, a server error, no network, an
    answer that cannot be read) repeats the whole round at the retry pace, and the refused room is
    asked again with it.
- Exceptions, as before this entry: a 401 on any room is the session's and ends its heartbeat. A guest
  has no room list; the page keeps asking for its one room instead.
- Limit, as before this entry: a room whose heartbeat gets no answer in time holds the round. With a
  `groupPresence` policy the round ends at `requestTimeoutMs`, and the page stores no renewal of that
  round, although the server has renewed the rooms that answered. Without one the round waits for the
  request to end.
- Reason: a refusal that was only temporary heals within one interval, and leaving refused rooms out
  would need the page to remember them, with a rule for when to forget.
- Code and tests: `refreshStateHeartbeat` in `packages/shared-web/browser/session/refresh-state-heartbeat.ts`;
  `browser-session-heartbeat-recovery.test.ts` ("stores the renewal of a room beside one that …") and
  `refresh-state-heartbeat-http.test.ts`.
- Source: the coordinating session, 2026-12-23, which gave the id; #1263.

### D1231

- Date: 2026-12-23
- Status: In force. Decided by the coordinating session under delegation, not by the maintainer.
- Question: on a slow connection a player's round in Grumpy Town pauses with "Connection paused" although
  nobody left. A page renews its presence in a room, but drops the answer when another member's change
  arrives first. What should it keep from an overtaken answer?
- Cause: a renewal that changes nothing but the lease raises no revision and sends no delta, so the renewed
  lease reaches the page only in the answer to its own request. A room director's renewal does raise the
  group revision, and its delta carries only the director's session. When that delta arrives first, the
  answer is older than the held snapshot and was dropped whole. After several such answers in a row the
  page's own lease ends in its cache while the server still has it. Grumpy Town's director renews about
  once a second and its lease is 11 s.
- Decision: an overtaken answer still gives its later session leases to the held snapshot, each only when
  the session is in the held snapshot with the same content otherwise. Everything else in the held snapshot
  stays: a member that left, was removed, reconnected or started to drain after the answer does not come
  back. No server change and no change to what is sent.
- Not taken: every active session's lease in each delta. It would make every director renewal carry every
  member, for a fact the page is already told.
- Measured in Grumpy Town, two players, one minute of play a run, all traffic over WS, the delay on the
  guest only:

  | Code                | Round trip | Runs with a pause, without / with | Runs in which the guest's lease ended, without / with |
  | ------------------- | ---------- | --------------------------------- | ----------------------------------------------------- |
  | `main` at a5148bdd0 | 400 ms     | 4 of 10 / 0 of 10                 | 4 of 10 / 0 of 10                                     |
  | #1268 at 7a7c8f019  | 600 ms     | 11 of 12 / 1 of 12                | 11 of 12 / 0 of 12                                    |

  `main` refuses a clock answer slower than 500 ms, so a 600 ms player cannot sign in there. The one pause
  left lasted 1 s and has another cause: agreement messages of the host that never reached the guest.
- Who it can reach: a room whose members' renewals raise its revision more often than an answer takes, with
  a short `groupPresence` lease. Grumpy Town and Dropworks (lease 15 s, renewal every 2.5 s) set such a
  policy; Dropworks was not measured. AR Eye Hunter has a director too and the default lease of 120 s,
  which leaves far more room.
- Limit, as before this entry: a full room snapshot at a later revision still replaces the held one with its
  own, possibly older, leases. The next heartbeat answer brings the later lease back.
- Code and tests: `adoptGroupSnapshotsFromHeartbeat` in
  `packages/shared-web/browser/state-cache/group-heartbeat-snapshot-adoption.ts`,
  `toGroupSnapshotWithLaterLeases` in `packages/shared/repository/group-state-snapshot-revision.ts`;
  `packages/tests/shared-web/state-cache/browser-group-authority-retention.test.ts`.
- Source: the coordinating session, 2026-12-23, which gave the id; first seen by the session of #1268.

### D1131

- Date: 2026-12-21
- Status: In force; amended by D1138
- Other entries: amends D1129 (its note on run 50666729901, "why they were not ready is not
  determined", is answered here; and its note that the cause of the relayed cells' failure was
  undetermined gains the `relayed-gap-renewal` finding below, for its reopen condition).
- Question: in run 50666729901 (`main` at `e8f7246718`), why did seqs 63 and 64 of
  `buffered-track-drains` over `rtc` stay not-ready, and why did both send-2 handles of
  `relayed-gap-renewal` over `rtc` three-agent (the re-plan exposure job) stay `queued`? Asked by
  the maintainer in person on 2026-12-21, relayed by the coordinating session: evidence first.
  The findings below led to a second question, put to the maintainer on 2026-12-21 by the
  coordinating session on a question card, as its copy shows it: "#1220: a browser message sent
  over RTC that waits more than 10 s inside a busy batch is refused by its own carrier, although
  the channel is open, and goes back behind older work. On main's hosted run 16 of 16 such sends
  were refused (13 were then never sent, because the receiver had left). No shipped app sends
  this way today; it would reach CRDT over RTC, AI results over RTC, the director relay. The
  inbound side already lets such work run while the page owns it. Should the outbound side?"
- Options, as shown: "Let the send go out (Recommended)", shown with "built on draft #1220; needs
  a bundle-budget raise of about 0.2 KiB; does not turn the two red rtc observation tests green";
  "Leave it, state the limit"; "Leave it until an app uses it"; "Refused send to the front". The
  coordinating session's copy gives only the labels for the last three options.
- Decision: "Let the send go out (Recommended)", the maintainer's own pick on the card. An
  outbound RTC send attempt takes its deadline from its claim's lease as last renewed while the
  claim is held (`ALWorkLoop.getClaimRenewedLeaseUntilMs`), read when the carrier submits, never
  earlier than the claim's first lease end; the dequeue hold still ends at the first lease end.
  It does not turn the two red `rtc` observation cells green, as the card says; hosted run
  50712297997 at `7583439500` sent 4 of 4 late claims, against 16 of 16 refused on `main`. A
  batch held past the renewal at which its claims lapse, about 50 to 55 s after its reservation
  (no renewal carries a lease past the 60 s hold ceiling), sends a claim it already finished
  again, on `main` alike (#1227); this change can widen that, since a send it no longer refuses
  is then exposed too (not measured). Corrected on 2026-12-22 by #1227: measured, and closed by
  D1138. In a fake-timer model over the real outbound lane on memory stores (23 scenarios, one
  run each on the merge base `13d5219701` and on #1220's head `21973e3a26`), batches were no
  longer with this change, and more sends repeated in a batch over 50 s: a send that reaches its
  carrier 11 s into a batch then held 70 s went out once before and twice with it, and of 16
  sends in a batch of 55 to 56 s, 1 to 2 went out twice or more before and 10 to 15 with it;
  under 50 s nothing repeated on either. The findings that led to it, read from the run's
  artifacts and from the code at `7463ca0023`.
  Times count from each cell's first command (`buffered-track-drains` 1797794536367,
  `relayed-gap-renewal` 1797794160835, epoch ms), so they run about 0.5 s earlier than D1129's
  figures for the same run.
  - Why 63 and 64 were not ready, which D1129 left undetermined: an outbound RTC send attempt took
    its deadline from its claim's first lease end (`AL_OUTBOUND_WORK_LEASE_MS`, 10 s,
    `packages/shared/alm/outbound/al-outbound-work-entry.ts:111-113`, passed on at
    `lane/al-outbound-store-lane.ts:733`), though the work loop renews the claim; the RTC carrier
    passed it to the channel as the send's expiry
    (`packages/shared/multicast/rtc-outbound-submission.ts:148`) and answered an expired send that
    was never submitted as not-ready, "RTC attempt lease elapsed before native submission."
    (`:228-235`). The inbound lane already read the renewed lease
    (`packages/shared/alm/inbound/lane/al-inbound-store-lane.ts:615`). In the run one batch
    reserved 16 sends at 64.04 s and reached 13 of them only at 80.58 s, with the RTC lane still
    open; all 13 were refused so. Released for a retry due 50 ms later behind rows due earlier,
    they were next claimed at 96.99 s, after the receiver had left, and stayed not-ready until
    their deadline (about 198 s, `computeBufferedTrackTtlMs`), where the lane stated them
    expired. A unit test reproduces the refusal on `595cec6b41` and on `84b353ee88`, before #1195.
    The refusal is not confined to hop order: it applies to any browser RTC send through the
    outbound lane, a relay's forward rows included, which the lane admits as its own rows
    (`packages/shared/multicast/web-rtc-overlay-multicast-manager.ts:625`) and sends through the
    same carrier.
  - What made the batch long in that run was hop-order control traffic. Before its 4th claim the
    batch ran 16 waiting control-admission turns, gap NACKs and repairs, one after another from
    64.86 to 73.67 s, 8.8 s in all, as D947 rules: between two claims a batch runs the page of
    turns waiting (`packages/shared/alm/work/al-work-loop.ts`, `shiftClaim`), and time spent
    running turns counts toward no bound (`packages/shared/resilience/bounded-turn-queue.ts`). 75
    more admissions found the page full and ran at arrival, beside them, 0.3 to 5.2 s each; the
    batch recorded 97 backend-fence and 46 message-version control-admission commit conflicts. Why
    a turn cost 0.01 to 3.2 s is not determined. Then 40 expedited control claims ran to 80.28 s.
  - The `relayed-gap-renewal` finding, added to D1129's reopen notes: on the paused browser
    hop-order path, and not a send that never ends. The receivers had given up seq 2 before either
    origin released it; the relay refused each copy as stale (`before-entry`) and forwarded none,
    so the receipt still owed a recipient and the handle stayed `queued` while the receipt had
    attempts left, as a best-effort receipt does. The sender's receipt was charged at 84.21, 88.94
    and 93.73 s and the owner's at 89.26 and 92.62 s; the 30 s handle reads ended at 94.03 and
    95.56 s and the pages closed. That the sender's next window, due at 95.74 s, would have
    exhausted the receipt is inferred, not observed: the send's own `maxAttempts` was not read (the
    default is 3, `packages/shared/al-contracts/normalize-al-qos-policy.ts:332`). Not determined:
    why the receiver's second gap request came 10.7 s after its first.
- Reason, as the second question gives it: "The inbound side already lets such work run while
  the page owns it." The first question's reason: "evidence first".
- Code and tests: `packages/shared/alm/work/al-work-loop.ts` (`getClaimRenewedLeaseUntilMs`),
  `packages/shared/alm/outbound/al-outbound-message-runtime.ts` (`SendLifecycle.getLeaseUntilMs`),
  `packages/shared/alm/outbound/lane/al-outbound-store-lane.ts`,
  `packages/shared/alm/inbound/lane/al-inbound-store-lane.ts`,
  `packages/shared/multicast/rtc-outbound-submission.ts`;
  `packages/tests/shared/multicast/rtc-outbound-transport-results.test.ts`,
  `packages/tests/shared/alm/work/al-work-claim-leases.test.ts`.
- Source: #1220; ALM Conformance Observation runs 50666729901 (artifacts 17384291063 and
  17383176993) and 50712297997.

### D1176

- Date: 2026-12-22
- Status: In force
- Other entries: D145 and D146 (the WS server fences every missing live session), which stand unchanged; D1177 (a page
  restores every room it was in after a reconnect).
- Question: as the coordinating session relayed it from its question card: "Room messages that are waiting when the
  connection drops are refused and lost, because the browser sends them before it is back in the room. Fix it in the
  browser? This is on main today and even a momentary drop causes it. In real Chrome it happened in 8 of 8 runs in
  memory and 6 of 8 on PostgreSQL. An app that asked for a receipt is told; otherwise nobody is. Shared documents
  (CRDT) suffer most: after one refused edit, the other person sees no further edits until the page syncs by hand (2 of
  2 runs). Relic Hunters lost nothing in 2 of 2 runs. AR Eye Hunter looks exposed from the code, but was not run. The
  cause is known: the browser does wait for its place in the room, but it checks an old record that still names the
  closed connection. The trial fix removed it: 0 refusals in 64 runs on PostgreSQL, against 754 in 64 runs without it.
  No duplicates in 2,871 messages."
- Options, word for word, in the order shown:
  - "Fix it in the browser (Recommended)": "3 files, no server change, no database write. A player really removed from
    the room still gets nothing through, but their app hears "expired" at the deadline instead of "rejected" at once. 1
    of 64 trial runs never got back into the room; that must be explained before merging."
  - "State it as a limit": "No code. Waiting messages stay lost at a drop, and shared documents stay blocked until
    synced by hand."
- Decision: the maintainer, 2026-12-22, relayed by the coordinating session: "Fix it in the browser (Recommended)". A
  room send over the WS server waits until the page's own presence row in that room names the socket that is open now
  (`connectionGenerationId`). While that socket's generation is not known, it waits too. The cached room snapshot is the
  one owner of "the page is back in this room": the check reads it for each message's own room and keeps no state of its
  own. A send to a room the page is not restored to waits and ends `expired`. It ends at
  its own deadline, 30 s by default, with a reason, also when the presence never comes to name the open connection.
- Limit: a page that finds itself listed in a room it did not enter does not learn its connection's generation until its
  next heartbeat (50 s after the page opened, in the runs), so its sends there end `expired`. The real server did not
  list such a page: with the old connection kept open and its close withheld, a new page of the same session that had no
  saved room showed no room (1 run with this change, 1 without). A page with a saved room entered it again and sent.
- Reason, as the chosen option gives it: the option's own text above.
- Code and tests: `packages/shared-web/browser/websocket/compute-browser-ws-room-submission-ineligibility.ts`,
  `packages/shared-web/browser/websocket/create-browser-web-socket-queue-box.ts`,
  `packages/shared-web/browser/connection/initialise-browser-middleware.ts`;
  `packages/tests/shared-web/websocket/ws-durable-owner-recovery.test.ts`,
  `packages/tests/shared-web/websocket/ws-room-submission-readiness.test.ts`,
  `packages/tests/shared-web/connection/initialise-browser-middleware.test.ts`.
- Source: the maintainer's answer of 2026-12-22 to a question card of the coordinating session, relayed by it; #1255,
  whose description holds the runs.

### D1132

- Date: 2026-12-21
- Status: In force; amended by D1254
- Question: Live delivery, slice 1 (`plans/active/live-delivery.md`). This entry records two questions:
  - May fencing rely on the existing topology delivery stream lease?
  - How long may fencing hold back live messages for a browser whose old server froze or died?
- Options: recorded below, with the selected option first. The text of each option beyond its label is not recorded
  here.
- Decision:
  - Fencing relies on the existing lease: "Yes, rely on it (Recommended)".
  - The longest hold is today's lease: "Today's lease, about 2 min (Recommended)".
- Reason, as the questions give it:
  - Each server already renews the lease. The renewal is a database write that exists today outside AppInbox
    (`update:rtc_topology_delivery_stream`, recorded in `docs/app-inbox-direct-write-registry.md`). Fencing gives it a
    second job with no new row or column.
  - A healthy old server confirms at once, measured usable in 65 to 71 ms. If the old server froze or died, the only
    proof is its lease running out. How often a server freezes or dies is not measured.
- Added on 2026-12-23 by the implementing session, not said by the maintainer: the second question did not state that
  live messages reach the new connection without any wait today, and that it is holding them back that would make
  them wait. What each costs is measured since (`plans/active/live-delivery.md`, slice 1, "What dropping while
  uncertain would cost"). Dropping is not built until the maintainer has weighed that; the ruling stands as given.
- Code and tests: none. `plans/active/live-delivery.md`.
- Source: the maintainer in person, 2026-12-21, by question cards of the coordinating session, relayed by it; #1219.

> Live delivery, lease reliance. Each server process already renews a 2-minute ownership lease in the database every
> 10 s. That is a database write that exists today outside AppInbox and is recorded in the direct-write registry. The
> live-delivery design would give the lease a second job, "fencing": deciding that an old server has stopped serving a
> browser that reconnected elsewhere. No new row or column is added; the lease's meaning widens. Note: "fenced means
> silent" is not true on main yet; the stale-socket finding (#1225) closes that. May fencing rely on the existing lease?
>
> Selected: "Yes, rely on it (Recommended)"
>
> Other options: "No, its own record"

> Live delivery, reconnect delay. With fencing, a browser that reconnects to another server gets live messages, such as
> RTC connection setup, only once its old server has provably stopped. A healthy old server confirms at once, measured
> usable in 65 to 71 ms. If the old server froze or died, the only proof is its lease running out. How long may fencing
> hold back live messages for such a browser? How often a server freezes or dies is not measured.
>
> Selected: "Today's lease, about 2 min (Recommended)"
>
> Other options: "Shorten the lease, e.g. 30 s" / "Separate short lease"

### D1133

- Date: 2026-12-21
- Status: In force
- Other entries: completes D1116 Q5 (the rehearsal's two parts) and answers the question #1221 put;
  D733 (the two windows it named).
- Question: as the coordinating session showed it on a question card: "Upgrade rehearsal (G5, exit
  criterion 7). The local two-build rehearsal ran 8 of 8 checks on two build pairs in Chromium,
  WebKit and Firefox, and is on main (#1221). Still missing: one hosted row from a real deploy with
  an operator page open. Not rehearsed: two older upgrade windows (D733's copyCarriers and
  al.control.nack.v5), because no build that carries the reload signal can come before them. Do G5
  and criterion 7 close once the hosted row is recorded?"
- Options: two, in the order shown: "Close with the hosted row (Recommended)"; "Also rehearse the
  old windows". The text of each option beyond its label is not recorded here.
- Decision: the maintainer, in person, 2026-12-21, by their own pick on the card: "Close with the
  hosted row (Recommended)". Not picked: "Also rehearse the old windows". Worded by the coordinating
  session, not said by the maintainer: G5, row 10 and exit criterion 7 of the readiness plan close
  when the hosted row is recorded at the next real deploy, and D733's `copyCarriers` and
  `al.control.nack.v5` windows are not rehearsed and stay stated limits on the limits page.
- Reason, as the question gives it: no build that carries #1205's reload signal can come before
  those two windows.
- Code and tests: none. `docs/rallar-alm-upgrade-rule.md`, `docs/rallar-alm-limits.md`,
  `plans/active/alm-tab-signal-upgrade.md`, `plans/active/alm-v1-production-readiness.md`.
- Source: the maintainer in person, 2026-12-21, by a question card of the coordinating session,
  relayed by it; #1221.

### D1155

- Date: 2026-12-22
- Status: In force
- Question: as the coordinating session put it on a question card: "How should Grumpy Town's
  timing-sensitive browser tests run on test machines without a graphics card?"
- Options, word for word, in the order shown:
  - "Coarser picture in tests (Recommended)": "The test run draws at a lower resolution; game rules,
    network and time limits stay the same. Runs on today's machines. The full-quality picture is then
    not tested for speed there."
  - "Only with a graphics card": "Keeps the real picture, but today's test machines have no card, so
    these tests would not guard pull requests until such a machine is set up."
  - "Longer time limits": "Keeps the real picture on today's machines, but a real slowdown in the game
    would then be noticed later or not at all."
- Decision: the maintainer, 2026-12-22, relayed by the coordinating session: "Coarser picture in tests
  (Recommended)". The Playwright run builds in Vite mode `coarse-picture`, which sets the picture's
  scale and nothing else, into `dist-coarse-picture`; deployment builds and publishes `dist`.
- Reason, as the chosen option gives it: the option's own text above.
- Code and tests: `apps/grumpy-town/playwright.config.ts`, `apps/grumpy-town/vite.config.ts`,
  `apps/grumpy-town/src/practice-scene.ts`.
- Source: the maintainer's answer of 2026-12-22 to a question card of the coordinating session,
  relayed by it; #1244.

### D1156

- Date: 2026-12-22
- Status: In force
- Question: as the coordinating session put it on a question card: "When a Grumpy Town host loses the
  connection for a moment, must that same player get the host role back?"
- Options, word for word, in the order shown:
  - "Any host, same match (Recommended)": "What matters is that the match continues; either the
    returning host or another player may run it. No game change, the test is corrected to check that
    the match goes on."
  - "Reserve the role longer": "The same host nearly always returns, for example with a 2-second
    reservation. When the host is really gone, everyone waits that much longer for a new one."
  - "Make return faster": "Keeps the 0.5-second rule and the test, and speeds up how quickly presence
    comes back. This is platform work, its effort is not measured, and it may not get below 0.5
    seconds."
- Decision: the maintainer, 2026-12-22, relayed by the coordinating session: "Any host, same match
  (Recommended)".
- Reason, as the chosen option gives it: the option's own text above.
- Code and tests: `tests/playwright/grumpy-town/online-match.spec.ts`.
- Source: the maintainer's answer of 2026-12-22 to a question card of the coordinating session,
  relayed by it; #1244, which measured presence back 0.64 to 1.46 s after a drop.

### D1164

- Date: 2026-12-22
- Status: In force
- Question: as the coordinating session put it on a question card: "In Grumpy Town, should other
  players be able to start a match if the owner leaves before ever starting one?"
- Options, word for word, in the order shown:
  - "Keep the rule (Recommended)": "Only an organizer opens a room for the first time. No game change.
    The guest's message is made clearer: that an organizer must start the first match."
  - "Let guests start": "If the owner is gone for a while, the next player may start the first match.
    Changes who may take control of a room, including private ones, so it needs its own design and
    tests."
  - "Keep it, change nothing": "Rule and message stay as they are; the test already matches."
- Decision: the maintainer, 2026-12-22, relayed by the coordinating session: "Keep the rule
  (Recommended)".
- Reason, as the chosen option gives it: the option's own text above.
- Code and tests: `apps/grumpy-town/src/match/town-host-policy.ts`,
  `packages/tests/grumpy-town/town-presence.test.ts`,
  `tests/playwright/grumpy-town/online-responsiveness.spec.ts`.
- Source: the maintainer's answer of 2026-12-22 to a question card of the coordinating session,
  relayed by it; #1244.

### D1188

- Date: 2026-12-23
- Status: In force. Not the maintainer's own answer: decided under delegation, and open to being
  overturned by the maintainer.
- Question, as the working session put it to the coordinating session: "One Grumpy Town test checks
  that other players move smoothly between confirmed game states. It also needs 4 confirmations within
  1.5 seconds, which this slow test machine sometimes misses although the movement is smooth. What
  should the test do?"
- Options, word for word, in the order shown:
  - "Watch until 4 confirmations (Recommended)": "The smoothness check stays the same. The test no
    longer checks how fast confirmations come."
  - "Keep 1.5 seconds": "The test also guards the speed of confirmations, and fails now and then on
    slow machines: 1 of 5 here."
- Decision: the coordinating session, 2026-12-23, "decided by me under delegation tonight (not the
  maintainer's own answer [...])": option 1, with a bound: "fail if 4 confirmations do not come within
  10 s, and print how long they took, so a stall still turns red and the speed stays visible".
- Reason, as given: "the smoothness is what the case measures, and movement was smooth (88 of 89
  frames) in the failed run".
- Code and tests: `tests/playwright/grumpy-town/online-responsiveness.spec.ts`.
- Source: the coordinating session's message of 2026-12-23 to the working session; #1244.

### D1284

- Date: 2026-12-23
- Status: In force. Decided by the coordinating session under delegation, not by the maintainer.
- Question: a Grumpy Town round with a room guest has a clock in the room, which says how long the guest may
  finish. When a start is lost and the round is started again, which start does that clock follow?
- Cause: a round started again keeps its match id, and the page wrote no clock when the room's clock already
  named that id. The clock kept the end of the lost start.
- Decision: every start of a round with a guest writes the clock. The request id is made from the content of the
  request, for a start, an extension and the end of a round: a request without an answer is repeated under the same
  id, and any other content gets an id of its own. The room keeps a refusal under its id and refuses that id with
  other content, so before, a start refused because a player had left stayed refused after the roster was right.
- Follows from it: a round started again is refused, as a first start is, when a guest's time is over or a player
  is no longer in the room.
- Measured in a browser, a host cut off at the start and a guest who starts again, "Extend by 1 minute"
  pressed in the last 8 s: refused in 2 of 2 runs before ("Only a live or paused phase can be revised."),
  accepted in 2 of 2 after. The clock had ended about 14 s too early.
- Database writes: no new path. One more update of the room, through its existing route and AppInbox
  (`GROUP_UPDATE`), when a round with a guest is started again, or started twice before the start is confirmed.
- Limits: a start whose answer is lost and which is pressed again before the page sees the new clock keeps the
  first press's end. A refused request with the same content stays refused until the clock or the host changes, so
  also a start refused because a player left, once the same player is back. A round started again without its guest
  writes no clock; an extension after the lost start's end is then refused.
- Code and tests: `apps/grumpy-town/src/match/guest-round-clock.ts`;
  `packages/tests/grumpy-town/town-guest-round-clock.test.ts`.
- Source: the coordinating session, 2026-12-23, which gave the id.

### D1244

- Date: 2026-12-23
- Status: In force
- Question: when does a page close its peer connection to a member the server removes from the room?
- Decision: at once, when the member's row in the room snapshot turns to `removed` or `banned`. The 15-second grace stays for every other cause: a drop, a reload, a member that leaves, a new layout. Decided by the coordinating session under delegation.
- When the member's page is still present in another shared room, the connection stays by the ordinary rules. The room that removed the member delivers nothing more from it to its `realtime.room(...)` listeners until it admits it again. Media, `realtime.onJson(...)`, `realtime.onBinary(...)`, targeted channels and call channels belong to the connection, not to a room, and go on.
- A removal counts once, in the first reconcile pass after it: a later drop or departure from another room gets the ordinary grace. So does a member that was removed, admitted again and removed again while this page was out of the room.
- Reason: the room snapshot already tells a removal from an absence, so nothing on the server changes.
- The maintainer's ruling of 2026-12-23, relayed by the coordinating session. Question, in short: two members share two rooms and one is removed or banned from the first; should camera and sound between them stop although both are still in the second? Options: "State it as a limit (Recommended)"; "Stop camera and sound" (also stops in the second room); "Let apps choose the room" (new public interface). Answer: "State it as a limit (Recommended)". `docs/rallar-api-reference.md` states it.
- Code and tests: `packages/shared/services/group-dial/revoked-room-peers.ts`, `packages/shared/services/group-dial/retained-peer-connections.ts`, `packages/shared-web/browser/realtime/browser-room-realtime-runtime.ts`, `packages/tests/shared/web-rtc-group-manager-removed-member.test.ts`, `packages/tests/shared-web/realtime/browser-room-realtime-runtime.test.ts`
- Source: the coordinating session's message of 2026-12-23.

### D1201

- Date: 2026-12-23
- Status: In force. Not the maintainer's own answer: decided under delegation, and open to being
  overturned by the maintainer.
- Question, as the working session put it to the coordinating session: "When a host loses connection
  just after confirming a moment the other player never saw confirmed, whose ending counts?"
- Options, word for word, in the order shown:
  - "The round as it ended (Recommended)": "the returning host accepts the result of the player who
    took over. Costs the host the last moment of play, about 0.2 s in the recorded case (7 ticks),
    including points from it. Allowed only for an ended round under a newer host."
  - "The later confirmed moment": "the player who took over switches to it. Nothing confirmed is lost,
    but a result already on screen changes, and that player must keep the unconfirmed state after
    ending the round."
- Decision: the coordinating session, 2026-12-23, "decided by the orchestrator under the maintainer's
  delegation: option A, the round as it ended counts", "only for an ended round, only under a newer
  host (a proven takeover, not merely a later message)", with a test for each case it must still
  refuse.
- Measured before the change, on `main` at 31ea89171 with #1244 and #1251 merged in, in a browser with
  the connection cut at the last confirmation: in 3 of 4 probe runs the returning host was still stuck
  when the watch ended (after 46 to 86 s), on "Connection paused. Waiting for confirmed match state…" or
  on its own finished result, and the other player's "New round" did nothing. In the fourth run the
  returning page recovered by itself within about 5 s. After the host closed its page, a second "New
  round" press about 20 s later opened a lobby; an earlier press was not tried. The browser test failed
  5 of 6 times without the change and passed 3 of 3 with it.
- Measured on `main` at 98965cd52 with #1244, on the older browser case "a host returning from silent
  network loss", 12 runs each: without the change 5 of 12 runs ended stuck, with it none. One of the 12
  with the change failed later, on another fault: a pending "New round" is dropped when a player leaves and
  re-enters the player list. That fault is there without the change too, and is not fixed here.
- Who gives way: only a player that has to catch up: its own connection was interrupted, it was replaced
  as host, or a returned host reported that it is still at the last confirmed moment. A player who stayed
  and heard the last confirmation keeps it; without this limit two players could each wait for the other
  for ever.
- Bound: the ending may lie at most one checkpoint lead (4.5 s of round time) before the last confirmed
  moment, because a host never simulates further ahead than that. If two confirmations in a row were
  lost and are together longer, the ending is still refused.
- Cost: the returning host loses the play after the other player's last confirmed moment, points
  included; 1 to 13 ticks (up to 0.4 s) in the forced cases, at most 4.5 s. A loss of points was
  not measured: no one had scored in the forced rounds. When recovery could not be confirmed, the
  interrupted round's text says that points count up to the last moment every player confirmed; a round
  ended by a roster change keeps its own text.
- Known limit, ruled on by the maintainer: a returning host that had already confirmed the round as
  finished sees its result replaced by "Round interrupted" (seen twice in a browser; how often it
  happens was not measured). Question, on a card of the coordinating session, 2026-12-23: "Grumpy Town:
  the host loses their connection in the middle of a round, and another player takes over as host. When
  the first host comes back, their page ends the old round as "interrupted", without a winner. Sometimes
  the round had already finished properly on the first host's screen. Should the winners then count on
  both screens?" Options, word for word:
  - "Keep 'interrupted' for 1.0 (Recommended)": "Same ending as in every other case where the host drops
    out. Small and almost done. The first host may briefly have seen a winner that then no longer counts.
    How often this happens hasn't been measured."
  - "Let the winners count on both screens": "The finished result has to be sent to the new host, who
    must check and accept it. A larger change with its own pull request; size not measured."
  - Answer: "Keep 'interrupted' for 1.0 (Recommended)", relayed by the coordinating session.
- Code and tests: `apps/grumpy-town/src/match/agreement/checkpoint-policy.ts`,
  `apps/grumpy-town/src/match/agreement/match-checkpoints.ts`,
  `apps/grumpy-town/src/match/agreement/town-match-recovery-window.ts`,
  `apps/grumpy-town/src/online/online-match.ts`,
  `packages/tests/grumpy-town/returning-host-ending.test.ts`,
  `tests/playwright/grumpy-town/online-match.spec.ts`.
- Source: the coordinating session's messages of 2026-12-23 to the working session.

### D1210

- Date: 2026-12-23
- Status: In force. Not the maintainer's own answer: decided under delegation, and open to being
  overturned by the maintainer.
- Question: a host loses its connection and another player takes over. When the first host comes back,
  that player is already in a new lobby, or is back in the lobby because it never saw the round start
  confirmed. What does the returning page do?
- Options:
  - "Join the new lobby": the returning page drops its old round and joins the newer host's lobby.
  - "Show the ending first": the returning page ends the old round on screen and joins the lobby after
    that. Not chosen.
- Decision: the coordinating session, 2026-12-23, "Join the new lobby", with four conditions: only a
  player whose own connection was interrupted; only a lobby; only from a host appointed later than the
  one it knew; and an older or equal host's lobby must still be refused, also when messages arrive late.
- Measured before the change, in a browser, on the head of #1281 (0b7891408), which has the faster
  reconnect of #1262. Each run watched the page for 15 to 30 s after the connection was back:
  - away about 20 s, new lobby open: 8 of 10 runs stayed on "Connection paused. Waiting for confirmed
    match state…"; 2 joined by themselves within 5 s;
  - the connection cut at the confirmation of the round start: 4 of 4 stayed there;
  - the new round already being played: 2 of 2 joined as an observer within about 7 s. No change was
    needed there.
- Measured with the change: 10 of 10 joined the open lobby within about 5 s. The two browser cases go on
  until both players play a new round; without the change they fail 4 of 4, with its final form they pass
  24 of 24. In 1 of 73 runs of the second case, all series together, the returned host was in the lobby but
  its press on "Ready" sent nothing. In the 52 runs that logged each press, every press arrived. The cause
  is not known.
- Who counts as away: a player whose own connection was interrupted, and a host that was replaced. This
  is narrower than "has to catch up" (D1201), which also covers a player whose host went back to the last
  confirmed moment. Such a player keeps a confirmed round start; with the wider rule it could lose it.
- What "later than the one it knew" means in the code: later than the host whose checkpoint the page last
  confirmed. A page that already follows the new host, but still holds a checkpoint of the old one, joins
  the new host's lobby too.
- Costs:
  - The old round leaves the returning page without its own ending; the player who took over saw "Round
    interrupted" for it.
  - A round start that some players confirmed and the new host missed is lost if a player who was away
    accepts the new host's lobby before its recovery report arrives. Before, that report could bring the
    new host to the start. Everyone is then in the lobby and gets ready again; no played time is lost.
    Shown on the checkpoint state machine, not measured in a browser.
- Code and tests: `apps/grumpy-town/src/match/agreement/checkpoint-policy.ts`,
  `apps/grumpy-town/src/match/agreement/match-checkpoints.ts`,
  `apps/grumpy-town/src/match/realtime/resolve-town-frame-match-id.ts`,
  `packages/tests/grumpy-town/returning-host-ending.test.ts`,
  `tests/playwright/grumpy-town/online-match.spec.ts`.
- Source: the coordinating session's messages of 2026-12-23 to the working session.

### D1134

- Date: 2026-12-21
- Status: In force
- Other entries: D726 (`copyCarriers`, the first stored-row shape change made without a schema
  change). The finding is #1223's (limits page, "Upgrade skew").
- Question: as the coordinating session showed it on a question card: "#1195 changed the shape of
  one stored browser row (a held ordered message) without bumping the storage version. A page that
  reloads onto the new build while holding such an old row silently refuses every later message on
  that ordered stream until the row expires and a 60 s sweep deletes it. Shown by a test (#1223).
  Relic's window has closed; a state-sync row could still be live until about 19:03Z today (read
  from code, 24 h default lifetime; no affected page is known). What should be done?"
- Options: the picked label, "Add a review check (Recommended)", is recorded. The other options'
  labels as shown on the card are not recorded here. #1223's body proposed, in this order: add a
  review-time check; change the schema id now; treat an undecodable slot as expired and tell the
  app; state it and do nothing.
- Decision: the maintainer, in person, 2026-12-21, by their own pick on the card: "Add a review
  check (Recommended)". Worded by the coordinating session, not said by the maintainer: a
  review-time check is to catch a change to a stored row's shape made without a change of
  `AL_ADMISSION_SCHEMA_ID`, and another builder builds it. Nothing is done for the live case:
  #1195's change stays as it is, with no schema change and no decoder change.
- Reason, as the question gives it: the question's own text above.
- Code and tests: none in this entry. The characterisation is
  `packages/tests/shared-web/al-runtime/browser-al-pre-1195-buffered-slot.test.ts` (#1223).
  `docs/rallar-alm-limits.md`, `docs/rallar-alm-upgrade-rule.md`,
  `plans/active/alm-tab-signal-upgrade.md`.
- Source: the maintainer in person, 2026-12-21, by a question card of the coordinating session,
  relayed by it; #1223.

### D1138

- Date: 2026-12-22
- Status: In force; amended by D1146, D1232
- Other entries: amends D1117 (rulings 8 to 10, the 60 s hold ceiling and the renewal a row's
  end refuses, now let only a claim still running lapse; a finished claim is released at that
  renewal), D1098 (the batch's end still writes one release; a renewal may write one or two before it)
  and D1131 (its "(not measured)" is measured, and the repeat it names is closed).
- Question: an AppInbox ruling, so the question, every option and the answer are word for word in
  [the AppInbox direct-write registry](../../app-inbox-direct-write-registry.md), in the `rows` of
  its three stores' entries ("The release of a finished claim at the renewal that would let it
  lapse (D1138)"). In short: a work-loop batch releases the claims it finished only when the
  batch ends, so a batch held longer than about 50 s lost the claims it finished early and a
  later batch, or another server instance, ran them again; what should close it?
- Options, by their labels: "1a. Release a finished claim at the renewal that would lapse it, at
  the ceiling and at the row's end (Recommended)"; "1b. The same, at the ceiling only"; "2.
  Release a finished claim when it finishes"; "3. Exempt finished claims from the lapse"; "4.
  State it as a limit". The card showed 1a, 1b, 2 and 4; option 3 was in the coordinating
  session's earlier chat presentations of the question and not on the card.
- Decision: "1a (Recommended)", the maintainer's own pick on the card, 2026-12-22. As the
  coordinating session relayed it, this approves the changed frequency of the release write
  outside AppInbox as disclosed, with the direct-write registry updated only if the check or its
  rules call for it. As built:
  - The work loop states a claim's finished outcome to `ALWorkClaimLeases` (`owe`) where it keeps
    the release for the batch's write; a grouped claim's is stated when its attempt settles. A
    renewal that would let such a claim lapse writes its release instead, each naming its row as
    last renewed: the claims past their hold ceiling in one `releaseAll` before the renewal is
    asked, since their last lease has half a lease left and does not wait for the store's answer,
    and the claims the store refused in one `releaseAll` after its answer. The batch's end writes
    the rest in its one write and writes none twice. A claim still running lapses as before. A
    row this loop reserves again while its release is in flight is counted released, not lost.
  - The count question the option left open: the store can tell a row's end from a takeover, by a
    read. A renewal's answer only leaves a row out. For a finished claim it left out, the leases
    read the row back (`readEntry`): still reserved exactly as last renewed, it was refused for
    its row's end and is released and counted completed; anything else, it is lost and counted
    lost, with no write. The diagnostics test the option named is unchanged.
  - Where the build differs from the first question's words "no new row, caller or path": the
    write is the same `releaseAll` of the same rows, and its caller is a new function,
    `ALWorkClaimLeases.releaseLapsing`, which `npm run check:direct-writes` reported unregistered.
    That was put to the maintainer as a second question the same day, by the coordinating session
    on a card; the registry rows hold it word for word with its three options ("Approve the caller
    as built (Recommended)", "Keep the loop as the only release caller", "Withdraw the write").
    The maintainer's answer: "Approve the caller as built (Recommended)". The registry gained one
    `downstream-work` caller entry and its review pin for it, beside `ALWorkClaimLeases.renew`; no
    store's review changed, and `alm-receipt-record` stays `under-review`. The read-back is a
    read.
  - Not spelled out by the ruling and built so: a release the store does not answer at a renewal
    leaves the claims held, is reported, and is written again a tenth of a lease later, each
    time, until it lands or the batch's end writes it; a grouped claim whose attempt threw is owed the
    failure outcome its turn gives it; `releaseDurationMs` counts these writes with the reads
    before them, time two of them share once, and a read that leaves nothing to release not at
    all. The two releases of one renewal do not wait for each other, and nothing is written when
    no refused claim is still held.
  - What stays exposed: a claim still running past the ceiling or its row's end lapses and its
    row runs again (D1117). The release has the claim's last half lease (5 s) to land: a store
    that answers it later than that, a renewal tick that comes late (a throttled page, a blocked
    event loop), or a store that keeps rejecting it lets another owner take the row, and the work
    repeats. A release written after such a takeover is refused by the store without an answer
    and the claim is still counted completed. Claims with their own reservation time (expedited,
    successor and finalization claims) reach their own ceiling, so a long batch can write one
    release for each such time. At the ceiling no row is read back, and a row taken over between a
    read-back and its release is refused by the store without an answer; in both the claim is
    counted completed, as the batch's own release counts it.
- Reason, as the question gives it: "closes the repeat on every lane and on grouped claims; the
  60 s ceiling, the lapse of a claim still running, and rulings 9 and 10 stay as ruled."
- Code and tests: `packages/shared/alm/work/al-work-claim-leases.ts`,
  `packages/shared/alm/work/read-al-work-leases-held.ts`, `packages/shared/alm/work/al-work-loop.ts`;
  `packages/tests/shared/alm/work/al-work-claim-lapse-release.test.ts` and
  `al-work-claim-lapse-release-contract.ts` (memory, IndexedDB, PGlite, PostgreSQL),
  `packages/tests/shared/alm/outbound/lane/al-outbound-grouped-claim-hold-ceiling.test.ts`,
  `packages/tests/shared/multicast/rtc-outbound-hold-ceiling-send-once.test.ts`,
  `packages/tests/shared/alm/inbound/al-inbound-hold-ceiling-dispatch-once.test.ts`,
  `packages/tests/shared/services/ws-queue-box-server-hold-ceiling-hand-over.test.ts`;
  `docs/app-inbox-direct-write-registry.md`, `docs/rallar-alm-limits.md`.
- Source: the maintainer in person, 2026-12-22, by a question card of the coordinating session,
  relayed by it; #1227, whose body holds the evidence and the three earlier rounds of the
  question.

### D1136

- Date: 2026-12-21
- Status: In force
- Question: as the coordinating session showed it on a question card: "#1225: a server process
  frozen past its 2-minute ownership lease, then resumed, still writes to a browser's old socket for
  tens of milliseconds after it has fenced itself. In 3 runs the old socket received 4 to 5
  messages, 2 of them state updates meant for the browser's replacement connection. Only that same
  session's old connection can receive them (shown by a test); two tests fail on main. What should
  close it?"
- Options: four, in the order shown: "Both checks (Recommended)"; "Shutdown order only"; "Compare
  at the send only"; "State it as a limit". The picked option was shown as: "Compare the message's
  target connection with the socket at the send, and at shutdown stop listening and close sockets
  before waiting for workers. The first changes the shape of a record written inside the AppInbox
  transaction (it also records each session's connection; no new row, path or transaction).
  Measured: every stale message came after the fence, so the shutdown order alone would have refused
  them. Send-time compare and shutdown cost: not measured." The text of the other options beyond
  their labels is not recorded here.
- Decision: the maintainer, in person, 2026-12-21, by their own pick on the card: "Both checks
  (Recommended)". Not picked: "Shutdown order only", "Compare at the send only", "State it as a
  limit". Worded by the implementing session, not said by the maintainer: (b) when RTC topology
  delivery health fails, of which a lost lease is the case that needs it, the process drops each
  QueueBox cluster notice that arrives from then on and closes its sockets before it joins its
  queue workers; it holds once the close succeeds, and a failed close is reported and the join goes
  on with the sockets open; it writes nothing to the database and leaves the normal stop path, the
  live WS notice subscriber and the AppInbox completion-notice subscriber as they were. (a) the
  producer proof written inside the AppInbox transaction records each target session's connection,
  and the live send refuses a frame whose target connection is not the socket's. The entries
  this rests on, neither changed by it: D1122 (fence the old owner by acknowledgement or proven
  safe expiry before its successor activates) and D1132, the entry #1219 records (fencing relies on
  the existing topology delivery lease).
- Reason, as the question gives it: the question's own text above.
- Code and tests (b): `apps/api-v1/src/runtime/rtc-topology/rtc-topology-delivery-health-shutdown.ts`,
  `packages/shared-server/rallar-system/queue-pubsub/queue-box-pub-sub-bridge.ts`
  (`stopReceiving`), `packages/shared-server/rallar-system/middleware/rallar-middleware-runtime.ts`
  (`stopReceivingClusterNotices`);
  `packages/tests/api-v1/fenced-process-stale-socket-delivery.test.ts`,
  `apps/api-v1/test/services/rtc-topology-delivery-health-shutdown.test.ts`,
  `packages/tests/shared-server/rallar-system/queue-pubsub/queue-box-pub-sub-bridge.test.ts`,
  `packages/tests/shared-server/rallar-system/middleware/rallar-middleware-group-delta-delivery.test.ts`.
- Source: the maintainer in person, 2026-12-21, by a question card of the coordinating session,
  relayed by it; #1225.

### D1163

- Date: 2026-12-22
- Status: In force
- Other entries: none. Dropworks has no index of its own; the id was assigned by the coordinating
  session.
- Question: what should happen to a drawing a Dropworks guest finished before the host granted its
  place on the board, when the guest then loses its host? As the coordinating session put the
  finding: the host answers a guest's hello in the same serial queue as its checkpoint saves; after
  6.5 s of silence the guest pauses, and a stroke whose reservation is not granted yet is dropped.
  The card's own wording of the question was not passed on.
- Options, word for word, in the order shown:
  - "Keep and resend it (Recommended)": "Own PR, failing test first: a finished drawing is kept from
    the moment the player lifts the pen, and sent after reconnecting. Changes that existing test, and
    storage must hold up to 16 waiting drawings instead of one. The host also answers guests while it
    saves."
  - "Only answer during saves": "Smaller: the host no longer looks silent while saving, so this case
    stops. A real disconnect at that moment still loses the drawing."
  - "Lose it, but tell the player": "Keeps today's rule, with a clear message that the drawing was
    not saved."
  - "Not now": "Backlog. The gate keeps failing at random on this test, about 1 run in 8."
- Decision: the maintainer, 2026-12-22, relayed by the coordinating session: "Keep and resend it
  (Recommended)". Worded by the implementing session, not said by the maintainer: a command queue
  still ends with its connection, so nothing stamped with an earlier join enters a later one; what
  is sent after a reconnect is the kept drawing, under the new join. A drawing is refused only
  when the board has no place for it: the player is told and it is not sent again. After any other
  failure it stays kept, no later drawing or Undo of its player overtakes it, and the player's Ready
  waits for it. A drawing still under the pen is not kept. While the host saves, it answers a joined
  guest only from the round it last published.
- Reason, as the chosen option gives it: the option's own text above.
- Code and tests: `apps/dropworks/src/multiplayer/`;
  `packages/tests/dropworks/multiplayer/workshop-kept-strokes.test.ts`, and
  `workshop-kept-order.test.ts` and `workshop-host-answers.test.ts` beside it. The test it changes,
  "admits up to sixteen local gestures and sends none of the queued ones after a disconnect", came
  from #1103, whose JavaScript form gave its reason: "no queued reservation, finish or release may
  enter a later connection".
- Source: the maintainer's answer of 2026-12-22 to a question card of the coordinating session,
  relayed by it.

### D1168

- Date: 2026-12-22
- Status: In force
- Other entries: D1163 (the lost drawing whose test runs showed the slow saves).
- Question, as the coordinating session relayed it: "How should Dropworks send its own small control
  messages (a guest's regular "I'm here", a player's commands, the host's round state)?", with the
  figures below.
- Options, word for word, in the order shown:
  - "All without confirmation (Recommended)": "About 3 lines in Dropworks plus tests. A lost message
    shows as a delay of up to about 1.5 seconds instead of being retried by the platform."
  - "Only "I'm here"": "Commands and round state stay confirmed. Little gain."
  - "Change nothing": "Saves stay slow, and the gate keeps failing now and then on this test."
- Decision: the maintainer, 2026-12-22, relayed by the coordinating session: "All without
  confirmation (Recommended)". Worded by the implementing session, not said by the maintainer: a
  guest's hello goes to the host alone, the one seat that answers it. Added by the implementing
  session on the coordinating session's request, not ruled: a save, a read-back, or a reconnect's
  reads that the room has not answered after 15 s have failed, so nothing waits behind them for good.
- Figures: four players draw one shape each, 4 cores, in-memory API, 3 runs and 24 saves per option.
  Today: median save 0.52 s, slowest 1.29 s, boards agree after 4.8 to 7.1 s. Only the hello: 0.45 s,
  1.01 s, 5.1 to 6.2 s. All: 0.13 s, 0.37 s, 2.8 to 2.9 s. The API's one thread was full in the first
  case: about 8 durable, receipted messages a second at over 100 SQL statements each.
- Code and tests: `apps/dropworks/src/multiplayer/workshop-transport.ts`, `guest/workshop-guest.ts`;
  `packages/tests/dropworks/multiplayer/workshop-lost-messages.test.ts`.
- Source: the maintainer's answer of 2026-12-22 to a question card of the coordinating session,
  relayed by it.

### D1135

- Date: 2026-12-21
- Status: In force
- Id: to verify at merge; the next free id may have moved.
- Other entries: amends D120 (its "a session switch purges the previous session": a tab no longer
  switches; a login purges a previous session only when no open tab holds it).
- Question: as the coordinating session showed it on a question card, with four options in this
  order: "Tab stops as old user (Recommended)": "Each tab remembers its session, watches the shared
  key, and checks it on every send-time path. When another session appears, the tab stops, emits an
  auth change and sends nothing, so the app shows signed out or reloads. A login deletes only
  sessions no open tab still holds. Apps need only their existing auth-change handling."; "Tab
  follows, app is told"; "One login per tab everywhere"; "State it as a limit". This pull request's
  own option, pin and refuse, was folded into the first on the card.
- Decision: the maintainer, in person, 2026-12-21, first "Not sure. What speaks against C? What
  speaks for A?", then, after the session's explanation, "Still don't know, but let's got with A
  and let me know if there are other cons." Picked: "Tab stops as old user (Recommended)". Not
  picked: "Tab follows, app is told", "One login per tab everywhere", "State it as a limit".
- Second question, the same day, as the coordinating session put it: "When the same user logs in
  again in a second tab, should the first tab stop as ruled, or quietly follow to the new session
  since the user is the same?" The maintainer, in person, 2026-12-21: "Follow quietly".
- Third question, 2026-12-22, as the coordinating session put it: "Should #1222 move Grumpy Town's
  guest entry onto the auth facade: option 1, 2 or 3?", with three options: 1 "Move it onto the
  facade (Recommended)", the guest enters with `rallar.auth.activateGuest`, as Dropworks does; 2
  "Leave Grumpy Town as on main", the direct write to the session store stays, safe only while no
  code on the guest page reads the session first; 3 change the platform so a guest activation does
  not count the stored account as replaced, then move Grumpy Town onto it. The maintainer, relayed
  by the coordinating session: "Move to facade".
- Fourth question, 2026-12-22, as the coordinating session put it: "#1222: under your ruling
  "Follow quietly", when the same user logs in again in a second tab, the first tab moves to the
  new session and at its next connect deletes its own unsent messages (they are keyed to the old
  session). A unit test asserts this; the question put to you on 2026-12-21 did not mention it. On
  main today the second tab's login deletes them instead. What should #1222 do about the first
  tab's unsent messages?", with three options: "Keep, state as a limit (Recommended)", #1222 lands
  as built, the loss is written into the limits page, and carrying them over can be queued later;
  "Carry them over, separate PR"; "Carry them over in #1222". The maintainer, relayed by the
  coordinating session: "Keep, state as a limit (Recommended)". The limit is stated in
  `docs/rallar-alm-limits.md`, under "Delivery and repeats".
- What it means in code, worded by the coordinating and building sessions, not said by the
  maintainer:
  - One decision, high in the call path: `resolveTabSessionChange(pinned, stored)`
    (`packages/shared-web/browser/session/resolve-tab-session-change.ts`) returns `keep` for the
    same `clientId` and the same `sessionId`, compared as two fields (a token renewal); `follow`
    for another session of the same `clientId`, the user's id the server issues at login, when neither session is a room guest's
    (`guestRoom` unset on both); and `stop` for anything else: another `clientId`, a room guest on
    either side, an empty key. A display name (`username`) is never compared. It is called from one
    place, `BrowserTabSession.read` (`browser-tab-session.ts`).
  - A follow is quiet: no auth change is emitted. The tab runs as the new session from that read
    on, takes the new session's hold and releases the old one's; a hold read waits for that
    release. Its connection stays the old session's until the next connect, which disconnects it,
    ends the old session's deliveries and purges the old session's rows unless another tab holds
    it, then connects as the new session. A `storage` event moves the pin at once but does not
    reconnect. The old session's unsent rows are not carried over: they are not sent, and the purge
    at that connect deletes them, or, while another tab holds the old session, the liveness rule or
    the expiry sweep later does.
  - The page's one `BrowserTabSession` (`browserTabSession`) is the pin. Every send-time read the
    composition roots inject now reads through it, as do the transport runtime, the HTTP fallback
    (`send-api-http-request.ts`) and `rallar.auth.isLoggedIn()`. A stopped tab emits one
    `{ authenticated: false, reason: 'replaced' }`, ends its deliveries and disconnects; it neither
    clears nor revokes, and it purges none of its own session's rows. Its own login re-pins it.
  - A tab holds the shared Web Lock `rallar:auth-session-held:<sessionId>` while pinned. A login
    purges a previous session's rows only when no tab holds it; without Web Locks it purges, as
    before. The shared hold lives in `packages/shared/web-locks/shared-lock-holds.ts`, which the
    publication-key store now uses too.
  - A `storage` event on `auth.session` runs the same read in a pinned tab.
  - `rallar.auth.restore()` adopts the stored session only while the tab is unpinned; it does not
    re-pin a stopped tab, because apps call it as a getter (Relic's runtime polls it), and a re-pin
    there would make the tab follow, the option not picked. This departs from the design's "its
    login or restore re-pins it".
  - Under `packages/shared-web/browser`, four files read the raw store, which
    `browser-stored-session-read-boundary.test.ts` holds: the pin, the lifecycle (the session a
    login replaces, and the end's guards), and two files of fail-closed comparisons at five sites:
    `initialise-browser-middleware.ts:614, 1002` and
    `create-browser-web-socket-queue-box.ts:105, 118, 146` compare the stored session with the
    connection's own and refuse on a mismatch; none sends as another session.
  - Relic's HTTP calls (`apps/relic-hunters-v1/src/game/api.ts`) pass `rallar.session()`, the tab's
    session, instead of the raw `readSession()` (con 6 of the pull request).
  - The black box takes an agent ticket's session through `rallar.auth.endLocalSession()` and
    `rallar.auth.activateSession(session)`, and its "Clear local session" action ends the tab's
    session through the facade (con 5). Both methods are new public facade members.
  - A logout or local end in a stopped tab sends nothing and leaves the stored session, also when
    it is the tab's first read after the other tab's login. A logout in a tab that followed ends
    the session it runs as, the newer one: it clears and revokes that session and disconnects the
    old session's connection.
  - The tab's own end of the session it runs as tells its app (`logout`, `expired`,
    `unauthorized`), also when
    another tab logs in while the end's revoke is awaited; only the tab's own login in between
    replaces the notice.
  - A connection the tab still has as a session it followed away from is cleaned where it is
    disconnected, at the next connect, a disconnect, a login, a logout or a stop: the old
    session's deliveries end and its rows are purged unless another tab holds it. A followed tab
    that has no such connection leaves the old session's rows to the expiry sweep.
  - A login or end whose read of a session's hold fails (`navigator.locks.query()` rejects)
    completes, and keeps that session's rows: an unanswered hold reads as held.
  - Grumpy Town's guest page enters with `rallar.auth.activateGuest` and ends ended access with
    `rallar.auth.endLocalSession()`; it no longer writes the session store. A guest entry is a
    login in its tab: a stored account session stays stored, and its unsent local messages are
    deleted unless another open tab runs as it. `packages/shared-web/browser/rooms/README.md`
    states this for application developers.
  - The black box's "Restore session" and its read after a logout take the tab's session through
    the facade; where the facade module fails to load, the read after a logout is the stored
    session, since that page has pinned none. Its recipe runtime still fills `{auth.*}` placeholders from the stored session
    (`create-rallar-black-box-browser-test-runtime.ts`), a stated limit of that test tool.
- Tests: `session-auth-lifecycle-notifications.test.ts`, "uses current auth for an operation even
  while cached middleware belongs to the previous session", is unchanged: its replacement is the
  same user's, which the tab follows. Tests whose assertions pinned a tab following another user,
  or acting on an emptied key, now state the ruled behaviour and keep what they protected:
  `browser-ice-config-refresh.test.ts` (a late response is fenced after the tab's own end and
  after another tab empties the key), `room-membership.test.ts` (an obsolete result is not
  published, for a follow and for a stop), `room-deadlines.test.ts`, `join-room.test.ts`,
  `browser-auth-session-contract.test.ts` (its mock no longer empties the key at expiry, which
  the real store never does), and `recipe-rtc-capture-application.test.ts` (the refusal keeps the
  capture receipt; the stopped tab has disconnected by then).
- Reason: the maintainer's ruling above.
- Code and tests: `packages/shared-web/browser/session/browser-tab-session.ts`,
  `resolve-tab-session-change.ts`, `session-auth-lifecycle.ts`,
  `packages/shared/web-locks/shared-lock-holds.ts`; tests under
  `packages/tests/shared-web/session/` (`browser-tab-session.test.ts`,
  `resolve-tab-session-change.test.ts`, `browser-auth-session-cleanup.test.ts`,
  `browser-stored-session-read-boundary.test.ts`),
  `packages/tests/shared/web-locks/shared-lock-holds.test.ts`,
  `packages/tests/shared-web/api/send-api-http-request.test.ts`,
  `packages/tests/relic-hunters/relic-web-api.test.ts`,
  `packages/tests/rallar-black-box/auth-command-center-panel.test.ts`,
  `packages/tests/rallar-black-box/logout-rallar-black-box-session.test.ts`,
  `packages/tests/grumpy-town/open-guest-match-session.test.ts`,
  `packages/tests/grumpy-town/open-guest-invitation-activation-failure.test.ts`, and, in a real
  browser with two tabs, `tests/playwright/rallar-black-box/browser-tab-session-two-tabs.spec.ts`.
- Source: the maintainer in person, 2026-12-21, by a question card of the coordinating session,
  relayed by it; the third answer on 2026-12-22, relayed by the coordinating session; #1222.

### D1140

- Date: 2026-12-22
- Status: In force
- Question: as the coordinating session put it: "#1225 part (a), the send-time connection check: you
  ruled its new proof field optional. A run showed that a row written by a new process and read by
  an old one during a rolling deploy fails as corrupt (`unknown fields`), is marked non-retryable
  and is never delivered. How should (a) handle a rolling deploy?" The earlier question it names,
  as the coordinating session put it: "For part (a)'s new proof field: optional or required?"
- Options: three, in the order shown. "Readers first, two steps (Recommended)": "Ship the decoder
  that accepts the field first; the writer starts writing it in a later release. No row is lost in
  either deploy. Costs two releases and a note in the upgrade rule." "State as a limit": "One
  release. Rows a new process writes while old processes still run can be dropped undelivered
  during the deploy window; written into the limits page and the upgrade rule." "Old decoders
  ignore unknown fields": "Change the proof decoder to tolerate unknown fields. One release, but it
  loosens a strict decoder that today treats unknown fields as corruption, for every future field
  too." For the earlier question, two buttons, "Optional field" and "Required field", under the
  implementing session's text: "the proof gains a field. "Optional field (Recommended)": old proofs
  still read; a new proof read by a not-yet-upgraded process is still rejected and its row never
  delivered (shown), so the writer side must deploy after every reader, or the limit is stated.
  "Required field": both directions reject during a rolling deploy."
- Decision: the maintainer, 2026-12-22, relayed by the coordinating session: "Readers first, two
  steps (Recommended)". Not picked: "State as a limit", "Old decoders ignore unknown fields". On the
  earlier question, the same day, the maintainer's own words: "Optional field". Worded by the
  implementing session, not said by the maintainer: the two stored shapes that will carry the
  field, the WS outbox producer proof and the captured outbound policy, each decode an optional
  `admittedConnections` field, a record from a session id of the admitted audience to that
  session's connection: `generationId`, and `generationVersion`, the client session's number
  (an inbox row number: larger is newer, and one session's numbers are not consecutive) and not
  group presence's connect time. The proof's digest binds the field when it is
  present and is unchanged when it is absent. A process of this release carries a field it reads
  from the proof into the captured policy it stores: each entry unchanged for a session its dequeue
  re-check keeps, and no field when it keeps none of the named sessions. No part of it acts on the
  field. The field enters through a proof only, never through an enqueue plan. No producer writes
  the field until a later release than this one.
- Reason, as the question or the chosen option gives it: the question's own text above, and the
  chosen option's "No row is lost in either deploy."
- Code and tests: `packages/shared/alm/outbound/admission/admitted-connections/al-outbound-admitted-connections.ts`,
  `packages/shared/alm/outbound/admission/al-outbound-admission-validation.ts`,
  `packages/shared/alm/outbound/al-outbound-message-effects.ts`,
  `packages/shared/services/ws-queue-box-server/ws-queue-box-server-dequeue-authority.ts`,
  `packages/shared-server/rallar-system/websocket/outbox/ws-outbox-provenance.ts`;
  `packages/tests/shared/alm/outbound/admission/admitted-connections/al-outbound-admitted-connections.test.ts`,
  `packages/tests/shared/alm/outbound-admitted-audience.test.ts`,
  `packages/tests/shared/alm/al-outbound-pending-admission.test.ts`,
  `packages/tests/shared/services/ws-dequeue-authority.test.ts`,
  `packages/tests/shared-server/rallar-system/websocket/outbox/ws-outbox-provenance-dequeue.test.ts`,
  `packages/tests/shared-server/rallar-system/websocket/outbox/ws-outbox-provenance.test.ts`;
  `docs/rallar-alm-upgrade-rule.md`.
- Source: the maintainer, 2026-12-22, by two question cards of the coordinating session, relayed by
  it; D1136 part (a).

### D1142

- Date: 2026-12-22
- Status: In force
- Other entries: D1132 (live delivery slice 1, whose plan removes the read after the send; not
  changed by this entry).
- Question: as the coordinating session put it: "Found on main, now deterministic (5 of 5 runs on
  PostgreSQL): when one API process loses the database, each RTC signal it relays to a local socket
  is delivered 7 to 9 times (35 to 45 frames for 5 signals) until the process closes its sockets
  about 9.5 s after the cut. Cause as read in code: the relay sends locally, then awaits a database
  read; when the read throws, the failed copy is handed on again. Not covered: a partition where
  reads hang. No fix is prototyped. Live delivery slice 1 removes that read after the send, but it
  waits on #1224. When should this be fixed?"
- Options: three, in the order shown: "Own PR now, test first (Recommended)"; "Let slice 1 remove
  it"; "State as a limit". The picked option, as the coordinating session described it to the
  implementing session, not the card's own text: a separate small pull request: the red proof, then
  the fix at the level the evidence shows; the session prototypes before building and brings the
  design back if it changes a contract; slice 1 later keeps the proof green. The text of the
  options beyond their labels is not recorded here.
- Decision: the maintainer, 2026-12-22: "Own PR now, test first (Recommended)". Not picked: "Let
  slice 1 remove it", "State as a limit". Worded by the implementing session, not said by the
  maintainer: the RTC signaling relay remembers which connection generation it wrote each signal
  to, and a copy the inbound lane hands again after a failed currentness read or a failed cluster
  publication is not written to that connection again; the read and the publication are repeated,
  so a signal only a stale socket took is still published when the read or the transport returns,
  and a session that reconnected to the same process is written on its new socket. The memory is
  the shared `AtMostOnceRuns`, 4,096 writes, in the process's memory; past it the oldest write is
  forgotten and a copy of that signal handed again is written again. The inbound lane's rule, that
  a handler that throws is handed its copy again, is unchanged, and so are the relay's contract and
  every stored shape. A copy handed again for any other reason, such as a later handler of the
  same message that throws after the relay returned, is not written twice either. The timing row
  of a copy handed again names the one socket that took the signal (one recipient, one sent), as
  the row of its first hand-over does. A read that never answers holds one hand-over and writes
  one frame, before and after.
- Reason, as the question and the chosen option give it: the question's own text above; the fix
  goes "at the level the evidence shows".
- Code and tests: `packages/shared-server/rallar-system/communication/install-rtc-signaling-ws-topic.ts`;
  `packages/tests/shared-server/rallar-system/communication/rtc-signaling-relay-copy-handed-again.test.ts`.
  `docs/rallar-alm-limits.md`, `plans/active/live-delivery.md`.
- Source: the maintainer, 2026-12-22, by a question of the coordinating session, relayed by it;
  #1236, whose description holds the implementing session's comparison of the candidates it
  prototyped and did not keep, and its runs on PostgreSQL. Those runs measured 8 writes a signal
  and a close about 6 s after the cut, where the question says 7 to 9 and about 9.5 s; the limits
  page carries the measured figures.

### D1144

- Date: 2026-12-22
- Status: In force
- Other entries: for fault 1 on a `live` point, adds a reconnect bound and a void rule to the ruling of 2026-11-27
  named M2 in the campaign document, which stands for the loss fault; applies the condition of the readiness plan's decision 13 (the rung's go-ahead is asked again
  "when the workload family runs hosted and the hosted fault step exists") without changing it; settles which of
  two texts holds for the ruling of 2026-11-27 named M1 in the campaign document.
- Question: eight questions on ALM 1.0's hosted proof chain (the readiness plan's rows 12, 13, 14 and 17), each put
  to the maintainer on a question card by the coordinating session and relayed by it, in this order.
  1. "ALM 1.0's hosted proof chain (rows 12, 13, 14, 17: hosted prerequisites, hosted runs, the fault step and
     first rung of about 14 hosted runs, measured capacity) is serial and cannot start: row 12 needs a host secret
     from you to move hosted workers off the API host, and row 14 needs your go-ahead, which you declined on
     2026-11-27 until the workload family runs hosted. Nothing hosted has run; cost per run is not on record with
     me. How do you want to proceed on the hosted chain?"
  2. "Hosted chain (#1233): the first rung cannot be asked yet by decision 13's own condition (the workload family
     has not run hosted; no script stops one API replica). A hosted run creates no server and runner minutes are
     unbilled. Ready today are only the two guidance runs of manifests 07 and 09 you approved on 2026-11-13. Shown
     from scripts and logs: each run restarts the whole production API (about 8 s with no replica up, as every
     selected main push does) and leaves a topology setting that plans rooms of 16 to 50 sessions as a tree until a
     clearing rollout (a third restart, or the next selected main push); 100 test users and 2 groups stay in the
     store. How do you want to proceed?"
  3. "First rung, the second fault leg (seeded loss): the campaign document's total says it runs on 2 carriers, 4
     runs, 14 runs in all; your ruling M1 of 2026-11-27, quoted in the same document and in the plan, put `ws` into
     that leg, which makes 3 carriers, 6 runs, 16 in all. One text is stale. Which holds?"
  4. "Row 12 says the hosted chain "needs a host secret" to move hosted workers off the API host. Found: the first
     rung as you ruled it runs its browsers on GitHub-hosted runners and reaches the API host only for a prepare
     step and an operator poll (a past run's log shows that mode). The secret is needed only for runs whose agents
     are the Hetzner worker service, and adding it would also require splitting five workflows over two hosts.
     Should the host secret stay a prerequisite of the rung?"
  5. "First rung of the hosted chain: which payload size should its messages carry? The rung sends 2 messages a
     second. The games' real frames, pinned byte for byte by tests: Relic motion 464 bytes (every 33 ms in the
     game); AR Eye pose 1,867 bytes (20 a second in the game); AR Eye arena snapshot 21,084 bytes for eight players
     (about once a second). Ran in scratch: the rung's point is accepted with the 464-byte and with the 21,084-byte
     payload. No game sends pose or motion at 2 a second; the snapshot's rate is the nearest."
  6. "First rung, topology: how should its 15-agent rooms get their layout? Read in code, none run: a 15-session
     room is planned as a tree on the API's defaults (tree from 5, mesh from 16). A manifest that carries a
     topology key forces a full production restart (about 8 s, all three replicas) before every run. Without the
     key, a run skips the restart only if its server-timing input matches what the last rollout left; and the
     layout is then whatever the last rollout left (a leftover key from another run would change it). The API has
     a per-room topology config route the conformance lane already uses, readable and settable by the room owner.
     Not verified: that the rung's recipe can carry that step and assert a response field."
  7. "First rung, fault 1 (one API replica stopped for 30 s, over rtc and rtc-with-ws-fallback): which rule judges
     a run? Read in the texts: the rung's workload sends `live` frames only. Your ruling M2 replaced the 45 s
     recovery window for `live` with a delivery claim (over rtc, every admitted frame arrives, once) and kept the
     45 s rule for receipted workloads; it was worded for the loss fault. As written, a fault-1 run then passes
     with no time by which a dropped session must be back, and passes trivially if no session sat on the stopped
     replica (about 5 of 15 land on each by chance). Not verified: what a stopped replica does to a room's RTC
     traffic at all; only the hosted run shows it."
  8. Correcting 5: "A correction to a card I showed you: you picked "Pose, 1,867 bytes" for the first rung on the
     statement that the three sizes are "pinned byte for byte by tests". For 1,867 that was false. It is the
     per-pose event AR Eye's director sent until #1078; the game no longer builds it, and no test pins it (it
     survives as one literal in a browser spec). What AR Eye sends today, pinned by tests: the lane pose, 1,524
     bytes; the director's pose frame for six players, 7,137 bytes (one per 100 ms). The other two sizes (464 and
     21,084) were pinned as stated. Which size should the rung carry?"
- Options: as shown, in the order shown.
  1. "Prepare, ask me again (Recommended)", shown as: a session does everything row 12 allows without the secret
     (the Metered ICE check, runner capacity, the exact secret and steps needed, the run list and cost for rows 13
     and 14) and brings that back for the go-ahead; "I will add the secret now"; "Not now". The text of the other
     two options beyond their labels is not recorded here.
  2. "Build first, no hosted run yet (Recommended)": "Build what the rung needs, each proven locally: the rung's
     manifests in the catalogue, the fault script with its always-restart guard, the clock-offset figure, the
     memory and row-count recorders, manifest 25's principal step. No production restart now; the guidance runs
     and the go-ahead come back to you together." "Guidance runs now, build beside": "The session's
     recommendation: dispatch 07 and 09 once each at main now, plus a clearing rollout, and build the rest in
     parallel. Gives make-before-break routing its first hosted read early. Two or three production restarts
     today; you or I dispatch only with your explicit go for each." "Not now". The coordinating session marked the
     first option as recommended; the preparing session had recommended the second, and the card said so.
  3. "Three carriers, 16 runs (Recommended)": "M1 is the later, explicit ruling; the total in section 2.5 is
     corrected to 16. Two more hosted runs of about 10 minutes each." "Two carriers, 14 runs": "The total stands
     and M1's addition of `ws` to the leg is withdrawn; `ws` is not run under seeded loss in the rung."
  4. "Drop it for the rung (Recommended)": "Row 12 is reworded: the secret is needed only for Hetzner-worker runs,
     not for the first rung. The workflow split is not built now. Not verified: what the operator's once-a-second
     poll costs the API host's CPU during a run; the session measures it locally first." "Keep it, build the
     split"; its text beyond the label is not recorded here.
  5. "Pose, 1,867 bytes (Recommended)": "A mid-sized real frame, the session's recommendation. 16 runs as ruled.
     Says nothing about large frames." "Snapshot, 21,084 bytes": "The real frame nearest the rung's rate and the
     heaviest. 16 runs. Stresses size as well as delivery, so a failure is harder to attribute." "Motion, 464
     bytes": "The smallest real frame; isolates delivery from size. 16 runs." "Pose, plus one snapshot pair": "Pose
     for the 16 runs, and one extra steady-state pair over rtc with the snapshot as a size reading: 18 runs."
  6. "Defaults, checked at the start (Recommended)": "No key. The room owner reads the room's effective topology
     config first and the run fails at once if it is not the stated tree and thresholds. No restart per run; a
     stale setting left by another run is caught. Measures what a real room gets." "Pin per room": "No key. The
     owner sets the room's config to a tree as the conformance lane does. No restart and immune to a stale setting,
     but the rung measures a pinned layout, not what a real room gets by default." "Key in the manifest": "As
     manifests 10, 12, 19 and 23 do. Pins the result against a future change of the default; costs an 8-second
     full production restart before each of the 16 runs."
  7. "Live claim plus a reconnect bound (Recommended)": "Pass when every admitted frame arrives once, AND every
     session whose socket dropped is connected again within 45 s of the replica being healthy, AND at least one
     session dropped. A run where none dropped is void and rerun. Needs the browser's reconnect times in the
     result (to be verified) and the clock offset (planned)." "Live claim only": "As M2 reads: every admitted
     frame arrives once. Simplest; says nothing about reconnect time and can pass without touching any session."
     "Add a receipted point": "A new receipted workload point for fault 1 so the 45 s rule applies as originally
     written. More build before the rung."
  8. "Lane pose, 1,524 bytes (Recommended)": "The current, pinned frame nearest what you picked. One constant from
     the pinned table; nothing unpinned in the rung." "Keep 1,867 bytes": "The retired event. Comparable with the
     family's existing local pose point, which was measured at that size. Pinned by no test." "Director pose
     frame, 7,137 bytes": "What the director actually publishes to a room today for six players."
- Decision: the maintainer, 2026-12-22, by their own pick on each card: 1. "Prepare, ask me again (Recommended)".
  2. "Build first, no hosted run yet (Recommended)". 3. "Three carriers, 16 runs (Recommended)". 4. "Drop it for
  the rung (Recommended)". 5. "Pose, 1,867 bytes (Recommended)". 6. "Defaults, checked at the start
  (Recommended)". 7. "Live claim plus a reconnect bound (Recommended)". 8. "Lane pose, 1,524 bytes (Recommended)", which replaces
  the answer to 5: the false statement on card 5 came from the preparing session's evidence. No hosted run is dispatched under this entry; the rung's go-ahead and the two guidance
  runs are asked again together once the listed parts are built and proven locally.
- Reason, as the question or the chosen option gives it: the texts above. For 2, the coordinating session gave the
  production restarts as its reason for recommending the first option.
- Code and tests: `playground/alm/alm-first-hosted-campaign-targets.md` (section 2.5, the total of 16);
  `plans/active/alm-hosted-chain-preparation.md` (the record of what was found, and of what each built part
  proves); `apps/rallar-black-box/src/hetzner/publication-workload-manifest-entries.ts` and manifests 26 to 31 in
  `apps/rallar-black-box/manifests/hetzner/` (rulings 3, 6 and 8);
  `packages/shared-test/rallar-bb-test/conformance/alm/publication-workload/topology/` (ruling 6);
  `scripts/hosted-rallar/controller/18-fault-api-replica.sh` (fault 1's stop; ruling 7's judge is not built);
  `packages/tests/rallar-black-box/hetzner-publication-workload-first-rung-manifests.test.ts`,
  `packages/tests/shared-test/alm-publication-workload/publication-workload-topology.test.ts`,
  `packages/tests/hetzner/api-replica-fault-script.test.ts`.
- Source: the maintainer, 2026-12-22, by question cards of the coordinating session, relayed by it; #1233.

### D1181

- Date: 2026-12-22
- Status: In force
- Other entries: names what counts as lost in the hosted rung whose carriers, payload and fault 1 rule D1144 settles;
  D1144 stands.
- Question: put to the maintainer by the coordinating session and relayed by it, word for word: "In the later hosted
  proof run, should a message count as lost when a player skipped it because they already had a newer one? The test
  sends updates where only the newest matters. Around a layout change, a newer update can overtake an older one. The
  player then ignores the older one, as designed, and does not pass it on. With the fast-clock fix, most of the losses
  are gone: with mixed clocks from 39, 47, 17 and 16 of 1,260 down to 0, 0, 0 and 2. A few remain, 0 to 6 per run, even
  in some runs with correct clocks. Most of those traced were skips of this kind. One loss of 2 messages is
  unexplained: a player had the message and an open connection, but sent nothing on. It fails the run under both strict
  answers, and I am having it traced."
- Options: as shown, in the order shown.
  1. "List them separately (Recommended)": "A skipped older update is counted and shown on its own, not as a loss. Any
     other missing message fails the run, and so does one that can't be proven to be a skip."
  2. "Any missing one fails": "Simplest and strictest. But a run can fail while the platform works as designed, and each
     rerun on the hosted machines costs money."
  3. "Allow a small share": "As today: up to 5 % may be missing without a cause. Today's losing runs all passed that
     way."
- Decision: ruled by the maintainer, 2026-12-22: "List them separately (Recommended)".
- Reason: not recorded beyond the option's text.
- Evidence: 15 Chromium agents on one host, 1,260 deliveries a run. Of the 23 deliveries lost in the runs with the fix
  of #1249, 15 were refused as superseded by the agent that missed them; 6 got no copy, in runs where another agent had
  refused the frame, and were not traced to that agent; 2 are the unexplained loss. The table is in section 11.8 of
  `plans/active/alm-hosted-chain-preparation.md`. No hosted run was made.
- Source: #1233.

### D1230

- Date: 2026-12-23
- Status: In force
- Other entries: confirms the relay case printed beside D907 (R11) as a limit, and corrects its text: a second fault is
  not needed. Leaves D645 and D648 as they are.
- Question: "When a room's connection plan changes twice within a second, some live updates on their way are lost.
  Should this be a stated limit for 1.0? How often it happens (15 players, local runs without the fix): never in 30
  minutes of steady play, and 4 times in 262 plan changes over 24 minutes in which up to 8 players kept leaving and
  rejoining. No update was lost in the 3 of those 4 cases that were checked. What a finished fix gives: when such
  changes were forced every 6 seconds, losses fell from 52 to 2 of 10,080 updates, for 23% more copies sent. In the
  rooms where 8 players kept leaving, it made no difference: 74 lost without it and 78 with it, of 6,480. Not run: page
  reloads, and new players joining during play."
- Options: as shown, in the order shown.
  1. "State it as a limit (Recommended)": "Nothing is built. The limits page gives these figures, and the finished fix
     is kept for later."
  2. "Build it for 1.0": "Own pull request, redone on today's main. Fewer losses when plans change in quick succession,
     for more traffic just after each change."
- Decision: the maintainer, 2026-12-23: "State it as a limit (Recommended)".
- Reason, as the chosen option gives it: the option's own text above.
- What ran: 15 Chromium pages on one machine, in-memory API, `rtc`, two updates a second, on 683485b4a. The 52 and 2 are
  sums of 8 runs each (0, 14, 12, 2, 13, 10, 1, 0 and 0, 1, 0, 0, 0, 1, 0, 0); the first half of the fix alone lost 20.
  With the first half alone, and with both, one more update reached nobody because it never left the publisher. The fix has two halves: a page
  keeps the record of the layout it replaced when a newer layout than the named one arrives, and it forwards over every
  replaced layout still inside the first half of its overlap.
- Where the fix is kept: branch `claude/rtc-replaced-layout-overlap`, commits 809bb7d1f and 23d5beb23 with their
  tests, on `main` of 2026-12-23 (c5968f0bb). It must be redone on a newer `main`.
- Code and tests: none changed. The [limits page](../../rallar-alm-limits.md#delivery-and-repeats) states it.
- Source: the maintainer, 2026-12-23, by a question card of the coordinating session, relayed by it; the traces are in
  section 11.9 of `plans/active/alm-hosted-chain-preparation.md`; #1282.

### D1192

- Date: 2026-12-23
- Status: In force
- Question: the observation job `rtc, three-agent,same-principal,four-role` fails in `relayed-gap-renewal` far more
  often on pull requests than on `main`. Why, and what follows for those pull requests?
- Options: recorded as the hosted chain session's recommendation, not as a card.
- Decision: the coordinating session, under the maintainer's delegation: no pull request is held for
  `relayed-gap-renewal` on a slow runner; no platform change; the cell is not loosened. The lane prints the processor
  model and the time from its start to `receipted-relay-path`; printing only, no verdict depends on it.
- Reason: the failure follows the runner's speed. 92 runs of 2026-12-20 to 2026-12-23, each once, by the time to reach
  `receipted-relay-path`, which runs before the failing cell. Under 540 s it failed in 0 of 20 runs on `main` and 0 of
  30 on pull requests; at 540 s or more in 5 of 6 and 25 of 36. The 540 s was chosen after the data was seen. The cell
  leaves about 2.5 s between its third gap request and a receiver's give-up. It sends hop order from a browser, which
  only the server does in production (D1129), and what a late resend does there is a stated limit
  ([`docs/rallar-alm-limits.md`](../../rallar-alm-limits.md)).
- Not shown: why pull requests got slow runners more often (36 of 66 runs, `main` 6 of 26); that speed is the cause and
  not only a match.
- Widened 2026-12-23, by the coordinating session under the same delegation: no pull request is held for
  `granted-rtc-ordered-relay` on a slow runner either. Counted over 98 runs of the same job from 2026-12-20 to
  2026-12-23, split at the same 540 s:

  | Cell                        | `main`, under 540 s | `main`, 540 s or more | Pull requests, under 540 s | Pull requests, 540 s or more |
  | --------------------------- | ------------------- | --------------------- | -------------------------- | ---------------------------- |
  | `granted-rtc-ordered-relay` | 0 of 21 failed      | 0 of 7                | 0 of 32                    | 8 of 38                      |
  | `relayed-gap-renewal`       | 0 of 21             | 6 of 7                | 0 of 32                    | 27 of 38                     |

  In 6 of the 8 both cells failed. On `main` `granted-rtc-ordered-relay` failed twice in the separate job
  `ALM re-plan exposure (rtc, three-agent)`: 31e0b0c at 680 s and 4fb0362 at 645 s. That job runs with another re-plan
  age and is not in the table; in it `relayed-gap-renewal` also failed once under 540 s (de8be02, 516 s). The cause is
  not traced. `edge-order-late-join` is not covered: speed does not separate its failures (`plans/backlog.md`).
- Limited 2026-12-23, by the coordinating session under the same delegation: this entry applies to runs on the page's
  development build only, where the 540 s was measured. #1266 moves the lane to the production build. There the
  limit must be measured again before anyone uses it; until then a red cell on the production build is read as a red
  cell. The streak of ten that D702 asks for starts at the first `main` run on the production build.
- Measured 2026-12-23 by the session of #1273, not by this one: the whole three-agent `rtc` family (`full` scope) on
  one machine, 2 cores, API in memory, `main` at c5968f0bb, two runs a side, the second pair in reverse order. On the
  development page both runs failed, `relayed-gap-renewal` and `granted-rtc-ordered-relay` in each, and reached
  `receipted-relay-path` after 1,035 and 928 s. On the production page both passed, after 495 and 501 s. So the page
  build alone moved one machine across the 540 s limit. Not shown: that no machine is slow enough to fail the
  production page. Since #1266 (770d2f61d) the lane runs the production page, and a red of these cells there is not
  excused.
- Code and tests: `tests/playwright/rallar-black-box/announce-alm-lane-runner-speed.ts`;
  `packages/tests/rallar-black-box/announce-alm-lane-runner-speed.test.ts`.
- Source: the coordinating session, 2026-12-23, on job logs of the ALM Conformance Observation workflow; #1233.

### D1221

- Date: 2026-12-23
- Status: In force
- Question: "If a player's connection to the server drops for a few seconds, messages sent to the room in the meantime
  never reach them. The sender still sees 'acknowledged', because everyone who was in the room confirmed. The
  returning player's app isn't told that it missed anything; it only sees that it was disconnected and is back. In two
  checked runs, that was the case for all five returning players. What should happen for 1.0?"
- Options: as shown, in the order shown.
  1. "State it as a limit (Recommended)": "No code. The guide tells apps to read the current state again after every
     reconnect. The app can already see its own disconnect and return."
  2. "Tell the returning app": "A notice that messages were missed, without resending them. Needs its own design and
     pull request; size not measured. It must tell missed messages apart from ones that were never meant for that
     player."
- Decision: the maintainer, 2026-12-23, by their own pick on the card: "State it as a limit (Recommended)".
- Reason, as the chosen option gives it: the option's own text above.
- Code and tests: none changed. The [limits page](../../rallar-alm-limits.md#carriers) states it, and the
  [guide](../../rallar-alm-guide.md#receipts) tells an application to read its state again. The two events the guide
  names were read from a run: a page whose API process stopped got `close`, then `open` about 0.5 s later.
- Source: the maintainer, 2026-12-23, by a question card of the coordinating session, relayed by it; #1233.

### D1296

- Date: 2026-12-24
- Status: In force. Not the maintainer's own answer: decided by the session that built it, under the
  coordinating session's task, and open to being overturned by the maintainer.
- Other entries: D1135 (a guest visit is a login in its tab, kept in memory; stands), D1312 (what a view that needs
  the session says once the seat has ended)
- Question, in short: when a guest's seat ends before the session's own expiry, the server closes the guest's
  socket with code 1008. The page kept asking for socket tickets, heartbeats and the room, and Dropworks showed
  "Waiting for the host to reconnect…" for good. How is a guest told that the seat has ended?
- Finding: the server names no cause to a guest. It closes the socket with "Guest membership ended" or "Guest
  room access ended", and refuses the room, the ticket and the heartbeat with "Guest access to this room has
  ended.", for a removal, a departure, an expired link, a finished visit and a closed room alike. A typed
  revocation (`member-removed`, `member-banned`) reaches registered members only.
- Options: not recorded.
- Decision:
  - The browser SDK follows the seat for the whole connection, no longer only from the session's own expiry.
    While the socket is closed it asks the room: at once after code 1008 or a ticket refused with 403, otherwise
    after 2 s, then with waits that grow to 30 s. An open socket ends the asking.
  - 401, 403 or 404 ends the guest session with the existing reason `expired`, which stops the tickets, the
    heartbeat and the room reads. Any other failure ends nothing and is tried again.
  - A connect refused with 403 asks the room once, since it leaves no socket to follow.
  - At the session's own expiry the same asking finds how long the seat may finish its round. Until the server
    answers, the guest stays connected: a failed read disconnected the guest before, and nothing asked again.
    Only a durable read begun after the expiry grants the window; the answer to an earlier one grants none, so a
    round that starts after an earlier close is played to its end.
  - The guest of an event court keeps the session when the court seat ends and only the court's connection stops:
    the way back to the lobby starts from that session. A session kept this way does not end at its own expiry:
    the server clock that tells the expiry goes with the connection. A court seat that ends once the session's
    own time is over ends the session as `expired`, whether the close or the clock comes first.
  - A guest's own `rooms.leave` of the room signs the guest out as `logout`, so no game tells a guest who left
    that the seat has ended. The guest of an event court is not signed out by it.
  - No game says that the guest was removed. Dropworks says on its board, and Relic Hunters and AR Eye Hunter in a
    dialog they share, that the seat has ended. Grumpy Town's end screen keeps its words: "Guest access has
    ended. Ask the owner for a fresh invitation." Its own room reads, after code 1008 and after a connect that
    failed, go, and so do its `rooms.watchAccess` and its own ending of access when the recovery of a lost clock
    is refused: the server closes the socket of an ended seat, and the browser SDK then says so.
  - Relic Hunters and AR Eye Hunter keep the results of a finished round on the screen beside the dialog until
    the guest closes them or a player signs in. An unfinished round goes, and so does everything a registered
    player's sign-out cleared.
  - Dropworks forgets a seat that has ended, so a fresh invitation to the same workshop takes a new one, in the
    same entry when the workshop refuses the stored seat. A connection that fails changes neither.
- Reason, as the task states it: only claim a removal when the server says so, otherwise a neutral text.
- Code and tests: `packages/shared-web/browser/session/guest-seat-observer.ts`,
  `packages/shared-web/browser/session/session-auth-lifecycle.ts`,
  `packages/shared-web/browser/session/is-guest-seat-end.ts`,
  `packages/shared-web/browser/rooms/events/rallar-room-event.ts`,
  `packages/shared-react/disconnection/guest-seat-ended-notice.tsx`,
  `apps/dropworks/src/multiplayer/workshop-connection.ts`, `apps/dropworks/src/multiplayer/enter-workshop.ts`,
  `apps/grumpy-town/src/online/open-guest-match.ts`,
  `apps/relic-hunters-v1/src/game/runtime/to-signed-out-relic-connection.ts`,
  `apps/ar-eye-hunter-v1/src/game/arena-runtime/state/use-arena-runtime-state.ts`;
  `packages/tests/shared-web/session/browser-room-guest-expiry.test.ts`,
  `packages/tests/shared-web/session/browser-room-guest-leave.test.ts`,
  `packages/tests/dropworks/multiplayer/workshop-connection.test.ts`,
  `packages/tests/dropworks/multiplayer/enter-workshop.test.ts`,
  `packages/tests/relic-hunters/use-relic-hunters-auth-lifecycle.test.ts`,
  `packages/tests/ar-eye-hunter-v1/arena-guest-seat-ended-results.test.ts`,
  `packages/tests/grumpy-town/open-guest-match-session.test.ts`,
  `packages/tests/shared-react/guest-seat-ended-notice.test.ts`.
- Source: the coordinating session's task of 2026-12-24.

### D1312

- Date: 2026-12-24
- Status: In force
- Other entries: D1296 (a guest is told that the seat has ended; its sign-out opened this gap)
- Question: What does a view that needs the session, such as a room event, say to a guest whose seat has ended?
- Evidence. `full-stack-room-event.spec.ts` failed in a gate: a guest was removed, `event.start()` followed, and the
  event kept neither a view nor an error. The guest's own read is refused with 403 and, since D1296, the session ends
  as well, in either order. When the session ended first no error came; when the refusal came first, the end cleared it
  85 to 1626 ms later. Memory API, one machine:

  | Browser runs                                           | Before D1296, cd97a34bd | With D1296, d18b04006 |
  | ------------------------------------------------------ | ----------------------- | --------------------- |
  | The spec's removal test fails                          | 0 of 48                 | 14 of 48              |
  | The event ends without view and error                  | 0 of 30                 | 30 of 30              |
  | The pickup example shows only "Recovering your event…" | 0 of 10                 | 3 of 10               |

  In the other runs the pickup example showed the raw refusal, before D1296 always. None of the four games uses the
  event object; one run each showed a removed guest the game's own notice.
- Decision:
  - `AuthenticatedResource`, the shared base of these views, says "Your seat has ended. Open a new invitation or sign
    in to continue." as its error when a guest's session ends as `isGuestSeatEnd` tells it. The base and not the event
    class, since the organizer's roster is a plain resource of the base.
  - A resource that is started again after its guest session has gone says the same, until it runs with another
    session. It heard no auth change while it was stopped, so it says so after a guest's own leave too.
  - A resource that has had no session stays silent and waits for a sign-in, as before.
  - The pickup example shows "Event unavailable." beside it, no longer "Recovering your event…".
- Reason: a page must not be left with neither a view nor an error once nothing will bring the view back.
- Not covered: a registered player whose session expires; an object first created after the seat has ended, which has
  had no session; `RallarRoomMove`, which keeps its own copy of this session handling and which no guest of the games
  uses.
- Code and tests: `packages/shared-web/browser/api/authenticated-resource.ts`,
  `examples/pickup-event/pickup-event-view.ts`; `packages/tests/shared-web/api/authenticated-resource.test.ts`,
  `tests/playwright/rallar-black-box/full-stack-room-event.spec.ts`.
- Source: decided by the orchestrating session of 2026-12-24 under the maintainer's delegation, on this evidence.

### D1178

- Date: 2026-12-22
- Status: In force
- Question: "Shared document (CRDT) edits in a room are never saved for players who registered their
  own account. Fix it now, in its own small pull request? In 5 of 5 runs, with no connection
  trouble, the server refused the edit and sent the page no answer. The server looks the member up
  by username, while rooms list members by their client id. Your own draft #1181 (Fjordfall) already
  contains a fix: two lines in the same file, one of them for room documents. But #1181 is a large
  draft, so main keeps the fault until it merges."
- Options, word for word, in the order shown:
  - "Own pull request now (Recommended)": "The same change as in #1181, taken out on its own, with a
    test that fails first and a check that others cannot edit. #1181 is not touched; identical lines
    should merge cleanly later."
  - "Leave it to #1181": "No extra work. Self-registered players' shared edits stay unsaved on main
    until Fjordfall merges."
- Decision: the maintainer, 2026-12-22, relayed by the coordinating session: "Own pull request now
  (Recommended)".
- Reason, as the chosen option gives it: the option's own text above.
- Code and tests: `apps/api-v1/src/crdt/create-api-crdt-document-authorizer.ts` finds the room
  member by the session's client id. `apps/api-v1/test/crdt/inbox/crdt-document-authority.test.ts`
  and the black-box recipe `api-v1-crdt-room-self-registered` failed before the change.
- Second question, the same day: "The fix for self-registered players' lost shared edits: how much
  of your draft #1181 should it take? The fault is confirmed on real servers with PostgreSQL.
  Self-registered players' room edits were stored in 0 of 5 runs, and in 5 of 5 with the first of
  #1181's two lines. Outsiders and removed members stay refused. You approved taking both lines,
  but the second one, for shared documents outside a room, isn't safe alone. In 5 of 5 runs, edits
  to a player's own document were let in and then failed inside the server, with nothing stored.
  It needs further changes that are only in #1181. One more line there is needed for rooms: when
  the page has to read a room document over plain HTTP, self-registered members are refused too (5
  of 5)."
- Its options, word for word, in the order shown:
  - "Room edits and room reads (Recommended)": "The first line plus the HTTP read line.
    Self-registered players can edit and read shared room documents. Documents outside a room stay
    refused as today, until #1181 merges."
  - "Room edits only": "The HTTP read stays refused for them. The page tries its live connection
    first, which works."
  - "Also outside rooms": "Takes both lines plus another file from #1181. App-wide documents from
    our own browser code would still be refused until #1181 merges."
- Second decision: the maintainer, 2026-12-22, relayed by the coordinating session: "Do all
  necessary changes including if anything is needed from 1181. Do not wait for merge."
- Reason: not recorded.
- Code and tests for it: `create-api-crdt-document-authorizer.ts` matches every scope by the
  session's client id; `create-crdt-mutation-outbox.ts` fans a principal document out to its own
  principal; `browser-crdt-transport.ts` names the application as an app document's context. All
  three come from #1181. Its HTTP read line is in the pull request of D1184. The black-box recipe
  `api-v1-crdt-client-scopes-self-registered` failed before the change.
- Source: the maintainer's answer of 2026-12-22 to a question card of the coordinating session,
  relayed by it.

### D1182

- Date: 2026-12-22
- Status: In force
- Question: "When the server refuses a shared-document edit because the player isn't allowed to
  make it, should the page be told? Today the server stays silent on purpose for this kind of
  refusal, while other refusals are answered. The edit then stays "pending" in the page with no
  error (5 of 5 runs). Our own guide says the opposite: "Rejected updates are acknowledged as
  rejected". That silence is part of why the lost edits went unnoticed. I found no recorded reason
  for it, and I haven't checked whether an answer could reveal something to an outsider."
- Options, word for word, in the order shown:
  - "Design an answer first (Recommended)": "Find out why it is silent and who could receive an
    answer, and check it reveals nothing to outsiders. Then I ask you again with a tested
    proposal, in its own pull request. The guide is corrected now."
  - "Keep it silent": "Only the guide is corrected. An app can't tell a refused edit from a slow
    one."
  - "Answer it now": "The page is told "rejected" for every refusal, as the guide says. Built
    without checking first what it may reveal."
- Decision: the maintainer, 2026-12-22, relayed by the coordinating session: "Design an answer
  first (Recommended)".
- Reason, as the chosen option gives it: the option's own text above.
- Second question, 2026-12-23, with the tested proposal: "When the server refuses a shared-document
  edit because the player may not make it, should the page be told? A tested answer is ready. It goes
  only to the player who sent the edit and says the same whether or not the document exists."
- Its options, word for word, in the order shown:
  - "Answer it (Recommended)": "The page lists the edit as failed and tries again at the next sync.
    An edit that names another account is refused for good. Room edits by outsiders and spectators
    still show only as pending."
  - "Answer it, and show room refusals too": "The same, plus a further change so that the document
    also lists edits the room check refuses. Not built or measured yet."
  - "Keep it silent": "Nothing changes. An app can't tell a refused edit from a slow one, and edits
    that name another account stay accepted."
- Second decision: the maintainer, 2026-12-23, relayed by the coordinating session: "Answer it
  (Recommended)".
- Reason, as the chosen option gives it: the option's own text above.
- Code and tests: `compute-crdt-mutation-outcome.ts` answers the refusal without the document's
  metadata, `compute-crdt-outbox-writes.ts` addresses the answer to the sending session, in the
  AppInbox transaction; `browser-crdt-durable-catch-up.ts` keeps the edit pending and lists it as
  failed. Tests: `crdt-command-and-outbox-invariants.test.ts`, `crdt-app-inbox-atomicity.test.ts`,
  `rallar-crdt.test.ts`; recipe `api-v1-crdt-client-scopes-self-registered`.
- Source: the maintainer's answers of 2026-12-22 and 2026-12-23 to question cards of the coordinating
  session, relayed by it.

### D1185

- Date: 2026-12-22
- Status: In force
- Question: may a shared-document edit name an account other than its sender in its own text? (A
  summary, not a card's own words.)
- Options: not recorded.
- Decision: the coordinating session, 2026-12-22, under the maintainer's delegation: "refuse an edit
  whose body names someone other than the authenticated sender, room and app documents, undo/redo's
  second name included", built together with the answer of D1182. The maintainer's second answer in
  D1182 covers it: "An edit that names another account is refused for good."
- Reason: not recorded.
- Rulings while building it: the refusal is `invalid-update`, which is final, because sending the
  same edit again can't succeed. An edit may leave its author out. The page now names the signed-in
  client id in an undo or redo; it named its replica id before, so an undo or redo of a page loaded
  before the change is refused until that page reloads.
- Limits: updates that pages send each other over RTC do not pass the server, and a name inside an
  encrypted edit is not visible to it.
- Code and tests: `compute-crdt-mutation.ts`; `crdt-command-and-outbox-invariants.test.ts`; recipe
  `api-v1-crdt-room-self-registered`.
- Source: a message of the coordinating session, 2026-12-22.

### D1246

- Date: 2026-12-23
- Status: In force
- Question: does the page really drop a pending shared-document edit when the server answers
  `rate-limited` or `storage-failed`, and what is lost? (A summary, not a card's own words.)
- Options: not recorded.
- Decision: the coordinating session, 2026-12-23: "If it is real: red test, smallest fix (keep and
  retry as you did for the refusal)".
- Reason: not recorded.
- Evidence, one API process on PostgreSQL and two browsers in one room, with a limit of 5 edits a
  minute and 8 edits at once: 5 were stored and 3 refused. The author kept seeing all 8, with nothing
  pending, and a sync a minute later sent nothing. A later edit was stored, but the other page never
  showed it, because it depends on the refused ones; the author's own new device did not show it
  either. With the change, the sync sent the 3, and every page showed all 9 edits (2 of 2 runs).
- How likely: no rate limit is set by default, and then no edit was refused (200 at once, 2 runs). At a
  limit of 60 a minute, 100 edits at 4 a second lost 40; at 600, none. No path was found that answers
  an edit `storage-failed`; the page treats it the same because the server's contract marks both
  retryable.
- Limits: the page resends when the application calls `sync()`, not by itself, and a backlog larger
  than the limit takes several, a minute apart. An edit refused for
  good, for example over a size limit, still keeps the page's later edits from other pages (2 of 2
  runs); that is not changed here.
- Code and tests: `browser-crdt-durable-catch-up.ts`; `rallar-crdt.test.ts`.
- Source: a message of the coordinating session, 2026-12-23.

### D1143

- Date: 2026-12-22
- Status: In force
- Question: four questions on criterion 8 of the readiness plan ("each 1.0 mode runs in a game",
  queue item 9, A4), put one at a time by the coordinating session. (1) "Row 15, criterion 8 says
  "each 1.0 mode runs in a game", and the plan does not say what counts. [...] What must "runs in a
  game" mean to close the criterion: A, B or C?" (2) "Row 15: which games count for "runs in a
  game", now that a gated lane is required? AR Eye Hunter, Relic Hunters and Dropworks each have
  gated browser lanes. Grumpy Town has none; its suite is registered as manual. The plan's queue
  item says "the two games' apps", written before the other two were counted." (3) "Row 15, the
  unicast mode: the only unicast any game sends is Relic's command to the server peer. No game
  sends a unicast from one browser to another. Does the server-peer unicast count as the unicast
  mode's consumer?" (4) "What should Grumpy Town's gated lane run? You ruled "Code path plus a gated
  lane" for the game consumers, and no CI runs this suite today. [...] 11 files passed whole in both
  runs. Five of those play a started round with two or three players against a real server; at least
  three others are solo. [...] Whichever you choose, I would have the 13 failures investigated
  separately."
- Options: (1) "A. Code path plus a gated lane (the session's recommendation and mine): a game's
  shipped code sends the mode, and a gated game lane fails when the send stops. This is about eight
  small test slices with no product change, plus consumers for the two unused modes. B. Code path
  only: shown by reading the code. Only the two unused modes need work; nothing guards the rest
  afterwards. C. Code path plus one lane per game: less test work than A; several modes stay
  unguarded." (2) "The three with gated lanes (Recommended)": "AR Eye Hunter, Relic Hunters and
  Dropworks. A mode only Grumpy Town sends does not count until that game has a gated lane."; "AR
  Eye and Relic only": "As the plan words it. Dropworks' fixed-list audience send would then need a
  second consumer in one of the two games."; "All four": "Grumpy Town counts too, which means
  giving it a gated browser lane first." (3) "Server peer counts (Recommended)": "It is the
  audience and receipt the developer guide's unicast row describes. No new product code; only its
  gated lane proof."; "Add a browser-to-browser one": "Smallest seen: AR Eye's rematch refusal sent
  to the one player it concerns, replacing a room event that every other page discards. About 60 to
  90 lines in 3 or 4 game files, plus its lane proof." (4) "Five shared-round files (Recommended)":
  "About 13 minutes per pull request that selects the games. Covers what the ALM plan needs from this
  game: a message to a fixed list of players over WebSocket, with one added assertion on the wire. The
  other files stay in the manual list."; "All 11 clean files": "About 18 minutes. The same proof plus
  general game coverage, solo play included."; "Whole suite, in four parts": "About 47
  runner-minutes, 14 minutes or more of waiting. Blocked until the 13 repeating failures are
  explained or fixed."; "No lane until all explained": "Row 15 stays open for Grumpy Town until then.
  No estimate for how long that takes."
- Decision: the maintainer, 2026-12-22, relayed by the coordinating session. (1) typed: "Code path
  plus a gated lane". (2) "All four", which was not the recommendation. (3) "Server peer counts
  (Recommended)". (4) "Five shared-round files (Recommended)". Worded by the implementing session, not said by the maintainer: a 1.0 mode runs
  in a game when a shipped code path of AR Eye Hunter, Relic Hunters, Dropworks or Grumpy Town
  sends it, a send through shared director or game code that only that game reaches included, and a
  gated browser lane of that game fails when the send stops; each such lane case is shown once to
  fail with its send removed. Grumpy Town counts once the five-file lane of (4) is gated. Relic's
  command to the server peer is the unicast mode's consumer.
- Reason, as the question or the chosen option gives it: (1), (3) and (4) the chosen options' own text
  above. (2) Reason not recorded.
- Code and tests: `tests/playwright/relic-hunters/full-stack-propagation.spec.ts` (the first such
  case: a member who enters during a round, on Relic's server-ordered track); the `grumpy-town` lane
  of `.github/workflows/games-release-gate.yml`, whose fixed-list proof is in
  `tests/playwright/grumpy-town/guest-entry.spec.ts`.
- Source: the maintainer, 2026-12-22, by question cards of the coordinating session, relayed by it;
  #1235. The evidence put with the questions is in #1235's description.

### D1211

- Date: 2026-12-23
- Status: In force; decided by the orchestrator under the maintainer's delegation of 22 December 2026;
  the maintainer can change it
- Other entries: D1143 (its answer (4), the five shared-round files; stands)
- Question: do `online-host-loss.spec.ts` and `online-realtime.spec.ts` join Grumpy Town's gated lane?
- Options: not recorded; this session received the ruling through the Grumpy Town session.
- Decision: both files join the lane as an observation that blocks nothing, once #1244 is on `main` and
  each has passed 10 of 10. The Grumpy Town session's words: "join your lane, but only after #1244 is on
  main and only if each passes 10 of 10 here. First as an observation on GitHub, not blocking."
- Reason: not recorded.
- Evidence, reported by the Grumpy Town session from a cloud container with one worker and no retries:
  each file has two cases. Ten rounds each on #1244 with #1251: 20 of 20 case runs for both files. With
  #1244 alone: 20 of 20 for `online-host-loss`, 19 of 20 for `online-realtime`. Not run on GitHub's
  machines before this.
- Code and tests: the `grumpy-town` lane of `.github/workflows/games-release-gate.yml`;
  `packages/tests/repo/games-release-gate-lanes.test.ts`.
- Source: the Grumpy Town session's messages of 2026-12-23, which name the orchestrator; #1235.

### D1301

- Date: 2026-12-24
- Status: In force. Not the maintainer's own answer: decided under delegation, and open to being
  overturned by the maintainer.
- Other entries: D245 (stands: the first delta of a batch carries the batch's rows, and a delta at a revision
  the page holds is a no-op; this entry changes the range the later deltas claimed), D1297 (found beside it)
- Question: two deltas of one batch claimed the same revision range, but only the first carries the rows of
  all its writes. A page that gets a later one first takes the new revision without the first write's rows,
  and drops the first as already applied. Does that happen on a live server, and what repairs it?
- Finding: it happens under ordinary load, without a failed delivery. The receiving process answers each
  notice on its own, so the reads of two notices can finish in either order. A failed delivery, which
  requeues one row, can do it too.
- Options:
  - Every delta of a batch carries all the batch's rows. No order matters, but a batch of n deltas then
    carries its rows n times to every session.
  - A new field says whether the delta carries its range. A page loaded before the deployment refuses
    every delta with an unknown field, and until it reloads learns of room changes only from its heartbeat or
    another snapshot read.
  - A later delta claims no range, as a delta whose batch misses a write already does since #811. A page
    behind it pulls the snapshot; a page that has the first delta drops it.
- Decision: the last one. The coordinating session, 2026-12-24: repair only if it happens, in the form with
  the smallest cost, and measure the extra reads.
- The page's rule for a delta at the revision it already holds became simpler: it drops it. The old rule
  pulled for some of them, because a delta could claim writes it did not carry. #811 ended that for the
  first delta, and this entry ends it for the later ones.
- Measured with three processes on PostgreSQL, three writes at a time to one room, 8 runs before and 8
  after. Two of each 8 failed 5% of the deliveries on the receiving process, and one had queue workers on all
  three processes. The received deltas went through a model of the page's rule, which compares the roles it
  holds with those the server wrote:

  | Server and page | Deltas | Revisions shared by several deltas | A later delta first in a batch that claims a range | Page held wrong roles | Snapshot reads |
  | --------------- | ------ | ---------------------------------- | -------------------------------------------------- | --------------------- | -------------- |
  | Before          | 1806   | 277                                | 5                                                  | 4                     | 144            |
  | After           | 1864   | 260                                | 6                                                  | 0                     | 137            |

  Three of the four wrong cases came without a failed delivery.
- Limits of those runs: they hold role changes, room updates and joins, not connects or grants. The model takes
  a snapshot read as instant, and sees only rows some delta carried.
- How long a page stayed wrong: 186 to 261 ms in those runs, because the next write came soon. In a quiet room,
  one browser run on the in-memory API with the second delta delivered first: the page showed a wrong role for
  45 s and sent no request, until its first heartbeat, about 45 s after it connected. Later heartbeats came
  every 20 s. The same run after the repair: one snapshot read, and the right role within 0.3 s.
- What it costs in snapshot reads, like for like: each recording of deltas and write moments was played to the
  old form and to the new one, in the same order with the same gaps. The two forms differ only in the range the
  later deltas claim and in the page's rule.

  | Recordings                               | Batches with a later delta first | Reads, old form | Reads, new form | Wrong applies, old | Wrong applies, new |
  | ---------------------------------------- | -------------------------------- | --------------- | --------------- | ------------------ | ------------------ |
  | 16 with three writers and one page       | 11                               | 284             | 270             | 9                  | 0                  |
  | 12 with a room of 32 pages, reads a page | 5                                | 86              | 84              | 3                  | 0                  |

  No recording cost more than one extra read a page for each reordered batch, and none without a reordered
  batch cost any. The total is lower, because the old page rule also read again when it held the revision of a
  batch that claims nothing. Most reads have that cause: a newer write landed before the batch's read (#811),
  which this entry does not change. The slowest read with 32 pages took 188 ms.
- A page loaded before the deployment keeps the old rule and is repaired too, checked in the same browser run. It
  reads more often: 146 times in the 8 runs after, and at most once for each later delta of a batch.
- Found in review: an event court's organizer who leaves its seat keeps the member row, so the delta did not say
  that its publication grant had gone. The old page rule could hide that by an extra read. The event now names
  the principal, and the delta carries the removal.
- Database writes outside AppInbox: none.
- Code: `computeGroupStateDeltaEnvelope` in
  `packages/shared-server/rallar-system/group-state/presence/group-presence-summary-effects.ts`;
  `resolveGroupStateDeltaDisposition` in
  `packages/shared-web/browser/state-cache/group-state-delta-application.ts`; `toGroupMutationEvent` in
  `packages/shared-server/rallar-system/group-state/mutation/to-group-mutation-event.ts`.
- Tests: `group-presence-summary-coalesced-slices.test.ts` (server and page together, also a page that joined
  between the two writes), `event-organizer-seat-release.test.ts`, `group-presence-summary-coalescing.test.ts`,
  `group-state-delta-reconciliation.test.ts`.
- Source: the coordinating session, 2026-12-24, after the review of D1297.

### D1297

- Date: 2026-12-24
- Status: In force. Not the maintainer's own answer: decided under delegation, and open to being
  overturned by the maintainer.
- Other entries: D463 (group-state deltas are receiver-receipted; stands), D1301 (repairs the second fault named
  below, and saw it on a live server)
- Question: the group delta cluster proof failed once in a gate. It required the delta's
  `resultingCausalRevision` to equal the revision the update was answered with. Which of the two is wrong,
  the proof or the delta?
- Finding: the proof. `resultingCausalRevision` labels the snapshot the delta was built from, which
  `packages/shared/api/group-state-delta.ts` says since #811. A layout publication that commits before that
  snapshot is read makes it later than the answer. The update's own revision is on the delta's event.
- Options:
  - Repair the proof, so that it states what the delta promises.
  - Give the delta the revision of the write it reports. The delta carries the group as it was read, so the
    label would not match its content: relabelled that way, both captured late forms were refused by the
    browser's decoder, which drops such a delta. #811 repaired pages that held the wrong room state after
    deltas whose label and rows did not match.
- Decision: the coordinating session, 2026-12-24: change the delta only if the later revision can mislead a
  client, otherwise only the proof. It misled none in what ran, so only the proof changed.
- What the proof requires of the delta now: its event carries the answered revision, and its state holds the
  written description, is not older than the answer, and is not ahead of the room as read afterwards.
- Captured, on `main` at `62fd5f90e` with three processes on PostgreSQL. The update was answered with group
  revision 2 and the layout publication wrote revision 3. The late delta came in two forms:

  | Form                                   | Predecessor | Resulting | What a page that holds revision 1 does |
  | -------------------------------------- | ----------- | --------- | -------------------------------------- |
  | Both writes in one batch               | 1           | 3         | Applies it                             |
  | The batch did not hold the other write | 3           | 3         | Pulls the snapshot                     |

- Whether the later revision can mislead a client: the frames of 20 runs, 3 of them late, went through the
  browser's reconciliation, from the snapshot before and the one after the update, in the order sent and
  reversed. All 80 ended with the server's revision, group record and members. Sessions and grants were not
  compared, and the update was a description, whose value travels whole in the group record.
- Found beside it, not caused by the later revision and not changed here: two deltas of one batch claim the
  same range, but only the first carries the rows of all its writes. A page that gets the second one first
  applies it, drops the first as already applied, and lacks the first write's rows without a pull. Reproduced
  with the server's and the browser's code in one test process. On a live server 0 of 39 such batches came
  out of order.
- Runs of the proof. To make the two writes meet, the update was started 260, 300 or 340 ms later, ten runs
  each; no server code was changed:

  | Proof    | Shifted                               | Not shifted    |
  | -------- | ------------------------------------- | -------------- |
  | Before   | 7 of 30 failed, all with a late delta | 0 of 30 failed |
  | Repaired | 0 of 30 failed, 9 had a late delta    | 0 of 30 failed |

- The repaired proof failed, one run each, against a server changed to send no delta, one without the
  description, one ahead of the room, or one whose event has another revision.
- Database writes outside AppInbox: none.
- Code: `packages/shared-test/black-box-runner/cluster-proofs/api-v1-group-delta-cluster-proof.mts`.
- Source: the coordinating session, 2026-12-24; the first trace is in #1301.

### D1294

- Date: 2026-12-23
- Status: In force. Not the maintainer's own answer: decided under delegation, and open to being
  overturned by the maintainer.
- Other entries: D1211 (runs the file as an observation; stands), D1188 (the same kind of question for
  the smoothness test)
- Question, in short: the browser case in which two survivors replace a silent host fails now and then
  because the new host took longer than 14.5 s. Is that a promise of the game, or only the test's limit?
- Finding: 14.5 s is a number of the game, but for something else. `TOWN_MATCH_MAX_COMMIT_SILENCE_MS`
  interrupts a round after 14.5 s without a confirmed checkpoint. The test timed from the network cut
  until it had read both pages, and compared that with 14.5 s.
- Options, in short:
  - Check the promise itself, and only record the time (recommended).
  - Leave the case as an observation that fails now and then.
  - Raise 14.5 s in the game: more margin for the players, but a round that cannot recover stays paused
    longer.
- Decision: the coordinating session, 2026-12-23: the first. The game does not change. The test fails if
  a survivor shows results at any moment from the cut until play goes on, also when they are gone again
  before the test looks, and still requires play to go on in the same match. It prints how long the
  pause and the recovery took.
- The case had two more waits of 5 s, Playwright's default. The game pauses after 4.5 s without a
  confirmation: the README says so, and `town-match-recovery-window.test.ts` pins that it does not pause at
  4 s and does at 4.5 s. How soon a loaded machine then draws "Waiting for confirmed match state", or shows
  that play goes on, is promised nowhere. Those waits are now 10 s and 20 s, and the limit for the whole
  case is 150 s instead of 90 s, which two loaded runs of the total outage reached after play had resumed.
- Figures, time from the cut until the test had read both pages:

  | Where                                                 | Runs | Over 14.5 s | Longest |
  | ----------------------------------------------------- | ---- | ----------- | ------- |
  | Quiet machine                                         | 20   | 0           | 13.0 s  |
  | The same machine with 6 busy processes                | 10   | 1           | 14.8 s  |
  | GitHub, 18 logs of 2026-12-23, both cases of the file | 36   | 5           | 15.3 s  |

  One of the 10 failed on the 5 s wait for the text instead.
- Earlier runs on `main` on the same machine, which the backlog named: 3 of 8 over 14.5 s, mean 14.2 s. Why
  they were slower than the 20 quiet runs is not known; what else the machine did then was not recorded.
- Traced inside the game afterwards, with 8 busy processes (the 14.8 s run itself was not traced). 9 runs
  gave figures; one more ran into the test's own 90 s limit, cause not found. The test's clock read up to
  16.5 s, and the longest time without a confirmation was 14.56 s. In a run the test timed at 15.4 s it was
  14.4 s.
- The game can interrupt later than 14.5 s. It checks the time only once in each pass of its match loop. A
  pass can wait up to 1 s for a room refresh, and on the page that takes over also for its appointment, which
  has no such limit. The page that went 14.56 s without a confirmation had last checked at 14.38 s and was
  not interrupted. On the busy machine up to 2.4 s passed between two checks.
- Proof that the test fails when the promise breaks, with messages between the survivors held back until
  after 14.5 s (not kept). With the new host's commits held until 15.2 s, one survivor showed "Round
  interrupted" and then played on: every check before the new one passed, and the new one failed, in 3 of 3
  runs. With the answers and proposals held until 14.8 s, play did not go on, and the case failed on that.
- Runs of the changed file, both cases:
  - Quiet machine: 8 of 8 passed.
  - 6 busy processes: 8 of 10 passed, two of them with play going on only after 14.8 and 16.1 s. No survivor
    saw an interruption. The two failures came later in the test, in checks this decision does not touch: the
    old host plays again within 12 s of its return, and moves within 5 s of a key press.
  - 6 busy processes and other heavy work beside them, before the 150 s limit: 5 of 10 passed. In two a
    survivor did see "Round interrupted", and play went on after 17.8 and 16.7 s; two reached the 90 s limit;
    one failed in the lobby, before the cut. So on an overloaded machine the case can still fail, and then
    says what a player saw.
- Code and tests: `tests/playwright/grumpy-town/online-host-loss.spec.ts`.
- Source: the coordinating session's message of 2026-12-23.

### D1145

- Date: 2026-12-22
- Status: In force
- Other entries: D780 (the rule item 24 would have extended from dispatches to four more commits),
  D1111 (#1200, which removed the fifth), D1129 (the pause of the browser hop-order sender path,
  where the one measurement was taken).
- Question: as the coordinating session put it: "Readiness plan row 5 (queue item 24: narrow the
  sender's version fence so four outbound commits fence on their own message when they read no row
  the sender's messages share). It was listed as merged but is not built: #1199 was inventory only;
  #1200 removed one of the five commits; the other four still fence the sender. Building it changes
  which fence rows commits on incoming control paths write in the approved `alm-outbound-admission`
  store, so it needs a "writes outside AppInbox" question first. Evidence: no exit criterion names
  it (a performance narrowing, not loss or duplication); the one measurement found the fence lost a
  commit in 2 of 40 hold windows and is "not the mechanism of the red gap cells"; the path measured
  is the browser sender path already paused. Not verified: what the four fenced commits cost on the
  server today. What should happen to row 5?"
- Options, word for word:
  - "Not 1.0 work, state as a limit (Recommended)": "Item 24 leaves the 1.0 rows and the limits
    page states it as a performance limit. A measurement showing the fence costing a production
    path reopens it. Row 5 closes that way."
  - "Measure the server cost first": "A session measures what the four fenced commits cost on the
    server today (evidence only, no product change), then this question comes back with the
    figure."
  - "Prepare the doctrine question": "A session re-reads the four commits in code, fills the two
    gaps, and the "writes outside AppInbox" question is put to you in the rule's words before any
    code."
  - "Leave row 5 open, unqueued".
- Decision: the maintainer, 2026-12-22, relayed by the coordinating session: "Not 1.0 work, state as
  a limit (Recommended)". Item 24 leaves the readiness plan's 1.0 rows, and row 5 closes that way.
  The message end, each ACK window, the first-hop wait's commits and a repair hint's follow-up keep
  the sender's version fence, as `plans/backlog.md` states it; only the message end was read in
  code. Nothing is built, so no "This writes outside AppInbox" question is put; a session that takes
  item 24 up again puts it first, in the rule's words. What reopens it: a measurement that shows the
  fence costing a production path.
- Reason, as the question gives it: the question's own text above.
- Code and tests: `packages/shared/alm/outbound/message-end/to-al-outbound-message-end-bundle.ts`.
- Source: the maintainer's answer of 2026-12-22 to a question card of the coordinating session,
  relayed by it; #1231.

### D1146

- Date: 2026-12-22
- Status: In force
- Other entries: amends D1098 (releases still wait for their batch's end; a due `not-ready` claim no
  longer waits for it to run again) and D1138 (a claim taken back to run again owes no release at a
  lapsing renewal until it answers). D56 and D65 stand: three `not-ready` attempts still hand a send
  over.
- First question, on the defect: a row answered `not-ready` for 50 ms stays reserved until its whole
  batch ends, 1,262 ms past due behind 13 claims of 100 ms; what should happen? The maintainer picked
  "Own PR after #1227, test first (Recommended)", typed: "Option 1. But needs evidence that this is
  possible to solve without detrimental effects to performance. Explain it more while work is
  starting."
- Second question, on the fix, as the question card showed it: "The not-ready retry defect (D1146)
  can be fixed four ways; the measurements are in PR #1237. Which do you approve? A fifth choice,
  "Record it, do not fix now", is available by typing it under Other. Options B and A write outside
  AppInbox: they depart from "AppInbox is mandatory for every incoming database mutation" by widening
  the transport admission path. Rows: `resource_inbox` rows of the ALM work types (stores
  alm-inbound-admission, alm-outbound-admission, alm-receipt-record). Path: new
  `ALWorkLoop.releaseEarly` -> `ALWorkQueuePort.releaseAll`, and new `ALWorkLoop.claimRows` ->
  `readEntry` + `claimObserved`, from inside a running batch. What AppInbox would cost instead: not
  measured."
- Options, in order:
  1. "C: re-run in the batch (Recommended)": "At most one re-run per gap. Does NOT write outside
     AppInbox beyond today: 0 queue calls added, check:direct-writes +0. On #1227 a row being re-run
     no longer gets D1138's lapse release. Lateness 1,328 -> 51 ms; other rows' p99 +5 to +11 % in a
     mixed batch."
  2. "B: flush due releases, re-claim": "This writes outside AppInbox (two new call sites, as in the
     question). Lateness 107 ms. Measured cost: 2.3x slower and 2.8x round trips in a mixed batch."
  3. "A: release each row at once, re-claim": "This writes outside AppInbox (same rows and call sites
     as B, one release write per not-ready row). Lateness 104 ms. Measured cost: 7.4x slower, 5.5x
     round trips."
  4. "D: bound the batch": "No new write call site; today's release and claim writes happen more often
     (+37 to +62 % round trips, +20 to +29 % elapsed). Lateness 156 ms. A livelock case must be closed
     first."
- Decision: "C: re-run in the batch (Recommended)". As built:
  - Between two claims the batch takes the earliest due `not-ready` release back out of its releases
    and runs that claim again; its row stays reserved, and the batch's end releases its last answer.
    It is looked for ahead of the waiting turns and again behind them, and one runs again before the
    batch takes its next claim.
  - Expedited claims go first. A claim its dequeue group ran, one no longer held, and any claim once
    the batch has no selected claim left or is disposed do not run again in the batch.
  - `getClaimRun` counts the run, and one of an expedited claim's runs is spent on it.
  - `ALWorkClaimLeases.disown` takes back the release the claim owed (D1138). Without it a renewal at
    the hold ceiling wrote the stale `not-ready` release while the second run was in flight, and
    another owner claimed the row. It refuses while a renewal runs, which may be writing that release,
    and once a renewal of any held claim is due, which renews them all, or would let this claim lapse:
    that renewal may be the one to write the release.
- Third question, 2026-12-22, about 20:31 UTC, once the final build was measured against #1227, word
  for word: "Do you keep your choice for #1237, now that two of the figures you decided on turned out
  wrong? You chose that an item that is not ready is handed back at once, so it no longer waits for the
  rest of its batch. The final version was measured: - Benefit confirmed: a retry that came about 1.3
  seconds late now comes 51 ms late, in memory, in the browser store and on PostgreSQL. - Slowest other
  work in a mixed batch: 8% slower on PostgreSQL, 11% in the browser store, 13% in memory. The card
  said 5 to 11%. - Queue calls: a mixed batch usually makes three more, for example 27 to 30 in the
  browser store. The card said none were added. When nothing else is in the batch, calls drop from 12
  to 3. - Batches with nothing to retry: no slowdown found, 12 runs each. No new kind of database write
  is added." Options: "Keep it (Recommended)": "#1237 goes ahead once #1227 is on main. The corrected
  figures are recorded with the decision."; "Stop and reconsider": "#1237 stays a draft, and I bring
  the alternatives back with figures measured the same way." Answer: "Keep it (Recommended)".
  - Two of its descriptions differ from the build: the row is not handed back, it stays reserved and
    runs again inside its batch, as option 1 says; and calls drop from 12 to 3 with 13 claims of 100 ms
    beside the row, not with nothing else in the batch. On PostgreSQL a mixed batch makes 27 calls as
    before, sometimes 30. `npm run perf:alm:work-due-retry` measures the figures again.
- What stays exposed: a row waits for the claim or the turns in flight when it falls due, and several
  due rows share one run between two claims, the earliest due first. In the one artifact read (run
  50691621379) turns took 3.6 s of a 6.2 s batch, and that time is not removed. A batch can hold
  about twice its runs, so one of slow claims reaches the hold ceiling sooner. Under load a carrier's
  short unreadiness now reaches three attempts, and so the hand-over, as soon as it does when idle.
  While the store fails the loop's renewals no row runs again in its batch; it waits for the batch's
  end, as before.
- Reason: a release alone does not fix it, since the loop selects again only at its batch's end (both
  release-only builds stayed 1,250 ms late), and re-claiming after an earlier release costs what
  options 2 and 3 state. Running every due row in each gap was tried and dropped: 16 rows all
  `not-ready` at 400 ms a run made a batch of 54 s, against 12 s with one.
- Findings only, not built: a notice between servers would not change this defect, as nothing is
  released before the batch's end; and in the same artifact 83 % of the `not-ready` retry lateness
  is time with no batch running, which is another cause.
- Code and tests: `packages/shared/alm/work/al-work-loop.ts`,
  `packages/shared/alm/work/al-work-claim-leases.ts`;
  `packages/tests/shared/alm/work/al-work-loop-not-ready-due-retry.test.ts`,
  `al-work-loop-not-ready-due-rerun-owed.test.ts` and `al-work-loop-expedite.test.ts`;
  `packages/tests/shared/alm/outbound/al-outbound-not-ready-due-retry-lane.test.ts`.
- Source: the maintainer in person, 2026-12-22, by question cards of the coordinating session,
  relayed by it; #1237, whose body holds the evidence.

### D1148

- Date: 2026-12-22
- Status: In force
- Other entries: D1141 (the logged-out socket's fix, #1234, merged 2026-12-23), D1142 (#1236), D1136 (part (a)), D1132 (#1229's slice).
- Question: as the coordinating session put it on a question card: "Should four findings from today
  count toward ALM 1.0's exit? The criteria's words do not settle it: criterion 2 says "No silent
  loss or duplication is known" in the 1.0 modes, criterion 6 says "The trust contract is written
  and true", and "1.0 modes" names neither RTC signalling nor session sockets. The findings: (a) a
  logged-out session's socket still receives and sends (#1234, draft, red-then-green tests); (b) a
  relayed signal written 8 times on database loss (#1236, merged today); (c) every signal reaching 2
  or 3 of one session's sockets (#1229's proofs, draft, no fix built, waits on #1224); (d) state
  frames to a session's stale socket (ruled, writer not built, waits on #1224 and #1230). Nothing
  here was re-run by the plan session; it read the pull requests."
- Options, word for word, in the order shown:
  - "Split: (a),(b) rows; (c),(d) limits (Recommended)": "(a) under criterion 6 and (b) under
    criterion 2, each closed by its pull request merged ((b) already is). (c) and (d) are printed on
    the limits page until #1224's chain lands. 1.0 waits on #1234 only."
  - "All four are rows": ""1.0 modes" is read to include what the 1.0 carriers stand on. 1.0 waits
    on #1234, #1229's ownership view and the stale-socket writer; (c) and (d) both stand behind
    #1224."
  - "None are rows": "Platform session work beside ALM 1.0. Each closes whenever its pull request
    merges; the limits page states what is left. 1.0 could be declared with these stated only as
    limits."
  - "Amend the criteria": "You name signalling and session sockets in criterion 1's scope, or
    exclude them, and the rows follow from the new wording. Tell me the wording."
- Decision: the maintainer, 2026-12-22, relayed by the coordinating session: "Split: (a),(b) rows;
  (c),(d) limits (Recommended)". The readiness plan gains row 19 under criterion 6 (the logged-out
  session's socket; closed when #1234 merges) and row 20 under criterion 2 (the relayed signal
  written again; closed by #1236, merged at `470e525`). (c) and (d) are not rows and are stated as
  limits. No criterion's wording changes.
- Reason, as the chosen option gives it: the option's own text above.
- Code and tests: none.
- Source: the maintainer's answer of 2026-12-22 to a question card of the coordinating session,
  relayed by it; #1231.

### D1184

- Date: 2026-12-22
- Status: In force
- Question: should HTTP and the live connection decide who may read a shared document by one rule?
  (A summary, not the card's own words.)
- Options: not recorded.
- Decision: the maintainer, 2026-12-22, relayed by the coordinating session: "The live connection
  gets the same access check as HTTP", in its own pull request. Later the same day the coordinating
  session decided, under the maintainer's delegation, that a principal document's peer sync frames
  go to that principal's own sessions, in the same pull request.
- Reason, as the chosen option gives it: the option's own text above.
- What was wrong, written after the server ran the fix (31ea89171, 2026-12-23 04:01 UTC): over the
  live connection any signed-in account that knew a principal document's owner, type and id could
  read its stored edits (5 of 5 runs on the code before the change, where HTTP answered 403), a
  session of another application could read an app document, and a signed-out session whose
  connection was still open could read its own document. A principal document's peer sync frames,
  which can carry unsent edits, reached every session in the application (3 of 3 runs). Room
  documents refused non-members throughout. The runs were on a local server. Shared documents are
  off for every document type in the default configuration; whether anyone read another account's
  document on a deployed server was not examined.
- Code and tests: `apps/api-v1/src/crdt/create-api-crdt-document-read-authorizer.ts` holds the one
  read rule, by client id; `install-rallar-crdt-ws-topics.ts` relays the peer frames;
  `resolve-ws-crdt-principal-target.ts` finds a principal's sockets by session id. The black-box
  recipe is `api-v1-crdt-live-read-access`.
- Source: the maintainer's answer of 2026-12-22 to a question card of the coordinating session,
  relayed by it.

### D1187

- Date: 2026-12-22
- Status: In force
- Question: an account's other open page drops the live copy of an edit of its own document, because
  the copy is addressed to the account and a page accepts only its own session. How should it get it?
  (A summary, not the card's own words.)
- Options: not recorded, except the one chosen.
- Decision: the coordinating session, 2026-12-22, under the maintainer's delegation: "option 1, its
  own pull request", the copy as a principal broadcast, after the pull request of D1178. The same
  pull request covers a page whose later `sync()` missed another device's edit.
- Reason: a page already accepts a broadcast; no page-side exception for account addresses is needed.
- Rulings while building it: the send checks that each session is signed in as the account
  (`principalTargetId`), for shared documents only. The client-state broadcast with the same target
  also carries an account's view to its co-members, so the check cannot be general. The page keeps
  its own catch-up position, which an acknowledged edit moves only when it is the next in sequence.
  It asks for the next page while the server holds more and the position moves. A copy that an older
  server process queued under the removed target kind is not delivered by a new one; pages dropped
  those copies before, and the edit stays in the durable log.
- Code and tests: `create-crdt-mutation-outbox.ts` addresses the copy, `ws-outbox-provenance.ts`
  carries the account to the send, `browser-crdt-durable-catch-up.ts` holds the position. Tests:
  `crdt-command-and-outbox-invariants.test.ts`, `ws-outbox-provenance-dequeue.test.ts`,
  `rallar-crdt.test.ts`; recipe `api-v1-crdt-client-scopes-self-registered`.
- Source: a message of the coordinating session, 2026-12-22.

### D1203

- Date: 2026-12-23
- Status: In force
- Question: the rule that selects distributed validation on a `main` push, and with it the server's
  rollout, names the folders `websocket/router` and `websocket/targets`, but no file in them was
  ever selected. Should that be corrected? (A summary, not a card's own words.)
- Options: not recorded.
- Decision: the coordinating session, 2026-12-23, under the maintainer's delegation: "fix exactly
  that (the two folders move to the isWithin list), red test first with one file of each folder, no
  other widening." Whether every server change should select a rollout stays open in
  `plans/backlog.md`.
- Reason: the two entries were compared with a file's name, which holds no folder. The push of #1261
  changed both folders and was skipped.
- Effect, measured on the last 60 commits of `main` at 4d15cfb08: the old rule selects 30, the
  corrected one 31; the one more is #1261. A selected push updates the hosted server and runs its
  five recipes.
- Code and tests: `scripts/hosted-rallar/distributed-validation-risk/distributed-validation-risk.mjs`;
  `packages/tests/repo/distributed-validation-risk/distributed-validation-risk.test.ts`.
- Source: a message of the coordinating session, 2026-12-23.

### D1147

- Date: 2026-12-22
- Status: In force; amended by D1232
- Other entries: D831 (the ruling "Measure first, then decide (Recommended)" this one follows),
  D770 and D779 (the earlier record of the receipt record's direct writes; D770's `end` is ruled
  here, its `open` is not).
- Question: asked three times on 2026-12-22; the third asking is in force and replaces the first
  two, which are kept below as history. As the coordinating session showed it on a question card:
  "Receipt record's `end` (D1147, #1232), asked again because my last card offered no AppInbox option, which the registry requires. This writes outside AppInbox; it departs from "AppInbox is mandatory for every incoming database mutation". Rows: the receipt record's head row in `runtime_state_store` (open -> complete or timed-out, conditional on its revision) and one `AL_RECEIPT_ENDED` work row in `resource_inbox`, in one transaction, written by `ALReceiptRecord.end`. Seven incoming entries reach it, each run by a test: (1) a session's ACK that completes the set; (2) an outside-audience NACK; (3) a receipted data frame whose head is open and complete; (4) a re-sent copy; (5) an incoming NACK or repair control whose repair drops a session (also run on PostgreSQL); (6) a cluster notice; (7) a socket opening. In 5 to 7 the server's record of an unsent recipient enters as a server-made ACK. The store `alm-receipt-record` stays under review: the receipt's `open` has no ruling. What AppInbox would cost instead, measured on a shared 4-CPU container: 17 round trips against 7, three transactions against one, 2.5 to 4.2 times the latency (about +9 ms a message locally), 26 to 41 % of the saturation rate. Which do you choose? Your answer replaces both earlier ones."
- Options: three, in the order shown. "Written exception, all seven (Recommended)": "An exception
  under the under-review store lists the seven entries. Conditions as built: failed ends counted,
  the write pinned at one transaction and 7 round trips, every entry run by a test; eight owner
  functions make a new caller fail check:direct-writes. Not verified: 6 and 7 on PostgreSQL."
  "Move the end behind AppInbox": "The `end` on all seven incoming entries becomes an AppInbox
  command. Cost as measured above (17 round trips against 7, 26 to 41 % of the saturation rate). A
  product change, built test first in #1232 or its own pull request." "Exception for 1 to 5,
  AppInbox for 6 and 7": "The cluster notice and socket opening, whose counts are still under
  review and which ran in memory only, end the head through AppInbox; the other five keep the
  written exception. Cost of the split not measured."
- Decision: the maintainer, in person, 2026-12-22, by their own pick on the card: "Written
  exception, all seven (Recommended)". Worded by the implementing session,
  not said by the maintainer: the receipt record's `end` on its incoming paths stays a direct
  write, held in `docs/app-inbox-direct-write-registry.md` as the exception
  `alm-receipt-record/ended-head` under a store that stays `under-review`, because the record's
  `open` has no ruling of its own, as the question says. Rows: the head row in `runtime_state_store`, rewritten from open to
  complete or timed-out on the fence of its revision, and its one `AL_RECEIPT_ENDED` work row in
  `resource_inbox`, in the one transaction `PSqlAdmissionWorkBackend.write` opens. Incoming paths,
  seven entries into one function, `WsQueueBoxServerReceiptAggregation.endReceipt`: an ACK that
  reads the set complete; an outside-audience NACK that completes it; a receipted data frame whose
  opened head is already complete; a re-sent copy that finds the head open and complete; and the
  three the server's record of an unsent recipient enters as a server-made ACK (an incoming NACK
  or repair control whose repair drops a session, a cluster notice, a socket opening). The socket opening has two routes: the
  cluster bridge's held send (`sendToCapturedLocalTargets`), which every api-v1 instance with
  pub/sub takes, and `WsQueueBoxServerService.sendHeldRow` in an instance with no cluster
  publisher. Further entries to the same `end` are started by a queue row or a timer and are not
  incoming. Run by a test: the deadline worker, a server publication at its dequeue, the ACK-window
  repair of a complete head, repair work whose plan drops a session, a replayed pending admission,
  and the server's record of an unsent recipient at a row's dequeue or at a claimed send. Read in
  the code only: a replayed parked control, inbound or outbound, and the dequeuing instance's own
  local send of a cluster publication. The path-list question's "13 entries" missed four of these;
  none is incoming. Conditions, all met in #1232: a rejected `end` is
  counted as `almReceipts.losses.failedEnds`; a PostgreSQL test pins the one transaction on the
  fence and the 7 round trips; tests run every entry of the path list to a committed `end`, on
  in-memory stores, and the three server-made-ACK entries also on PostgreSQL (the cluster notice and
  both routes of the socket opening ran there after the answer, the same day); the registry
  computes the callers of eight functions on the way to the `end`, so a new direct caller fails
  `check:direct-writes`. The chosen option says "a new caller", which is more than the check does:
  a caller through an interface passes, as the cluster bridge's call of
  `WsQueueBoxServerService.writeOutsideAudience` does (a run with a second such caller passed). It ends if the write widens or if the record's count or open moves behind
  AppInbox: those two end triggers are from the first asking's answer; the third asking names no
  end trigger and withdraws none.
- The counter counts more than the condition names. The condition is "a failed `end` on an
  incoming path is counted"; `failedEnds` takes every `end` the receipt aggregation asks for that
  rejects, so also the entries a queue row starts that pass through `endReceipt`, and one receipt
  can be counted more than once; it does not take the deadline worker's own `end`. The
  coordinating session told the maintainer; no objection was given, and that is not a ruling.
- The first asking, replaced: "The receipt record's `end`, after its measurement (#1232). Option A writes outside AppInbox. It departs from the rule "AppInbox is mandatory for every incoming database mutation". Rows written: the receipt record's head row in `runtime_state_store` (open -> complete or timed-out, conditional on its revision) and one `AL_RECEIPT_ENDED` work row in `resource_inbox`, in one transaction that `PSqlAdmissionWorkBackend.write` opens. Paths: an incoming ACK that completes the set (`acceptControlMessage` -> `acceptAck` -> `endReceipt`), an outside-audience NACK that completes it (`writeOutsideAudienceNack`), a receipted data frame or re-sent copy whose head is open and complete (`writeAdmittedReceipt` -> `answerOpened` / `answerCopy`), each -> `ALReceiptRecord.end`; store `alm-receipt-record`. One more call site of `endReceipt` (service.ts:670) is not yet traced. What AppInbox would cost instead, measured on a shared 4-CPU container (not a quiet machine): 17 round trips against 7, three transactions against one, 2.5 to 4.2 times the latency (about +9 ms a message locally, +56 ms at 5 ms a round trip), 26 to 41 % of the saturation rate, two more rows kept a day per ended message; both keep up at 2, 10 and 50 messages a second and at that rate other AppInbox commands were not measurably slowed. Which do you choose?" Options: "Written exception on the transport admission path
  (Recommended)": "The direct `end` stays, approved in the registry for exactly these rows and
  paths, with conditions (the session's proposal): a failed `end` on an incoming path is counted
  like the other receipt losses, a test pins the one-transaction fenced shape and its 7 round
  trips, and it ends if the write widens or the record's count or open moves behind AppInbox. The
  untraced call site is traced and shown to you before the registry entry is written." "Behind
  AppInbox": "The `end` on incoming paths becomes one AppInbox command per message at the measured
  cost. The deadline worker's `end`, the count and the open stay direct. A port, an operation
  family and a retention rule are built in a slice of its own. Gains a retry of a failed end."
  "Quiet-machine run first": "No ruling yet. You or a quiet host run `npm run perf:alm:receipt-end`
  (about an hour) and the question returns with those figures. The ratios found are 2.5 to 4.2
  times against a run-to-run spread of at most 1.35." Answer: "Written exception on the
  transport admission path (Recommended)". Why it was replaced: it named four of the seven
  incoming entries, and its label placed the write on the transport admission path, which the
  store, still `under-review`, is not on.
- A question between the first and the path list, answered on a false premise, which approves
  nothing: the
  session's first trace report called the `end` in `WsQueueBoxServerService.planRepairMessage` a
  fourth incoming path, and the coordinating session asked: "Receipt record's `end` (D1147): the
  untraced call site is a fourth incoming path, so I show it to you before the registry entry is
  written. This writes outside AppInbox; it departs from "AppInbox is mandatory for every incoming
  database mutation", and widens by one the path list you approved today. Rows (unchanged): the
  receipt record's head row in `runtime_state_store` and one `AL_RECEIPT_ENDED` work row in
  `resource_inbox`, in the same one transaction. Path: an incoming gap NACK, not-yet-in-sync NACK
  or repair request about a room send the server relays, whose head the record counted complete
  and no `end` has ended (`acceptControlMessage` -> `ALOutboundRepairAdmission.readRepairAuthority`
  -> `WsQueueBoxServerService.planRepairMessage` -> `endReceipt` -> `ALReceiptRecord.end`). It is
  the repair of a lost `end`. Ran: the frame reaches the function (9 times in the unit suites);
  that it ends a complete open head on this entry ran in no existing test and is read from the
  code. AppInbox cost instead: as measured for the `end` (17 round trips against 7). Do you approve
  this path under the same exception?" Options: "Approve, pinned by a test (Recommended)": "The
  path joins the approved list under the same conditions, and the session adds a test in which an
  incoming repair control that finds an open complete head ends it, so the part now only read is
  run."; "Not from the incoming entry": "The incoming repair control no longer ends the head; only
  the queue-row entry of the same function does. A lost `end` then waits for the repair row or the
  receipt's deadline. A product change, built test first."; "Show me the test result first".
  Answer: "Approve, pinned by a test (Recommended)". The path does not exist as an incoming path:
  `planRepairMessage` ends a head only when `writeRepairView` answers a view, which it does only
  for a request whose trigger is `ack-timeout`, and only the server's own `repair-hint` work row
  carries that trigger; a peer's control becomes a hint whose trigger is `nack` or `repair`. The
  session's error was to read "the incoming frame reaches the function" as "it can reach the
  `end`"; its own review found it. That branch is no incoming path, and the test the answer asked
  for is written the right way round: an incoming control that drops nobody leaves an open
  complete head open, and the ACK-window repair ends it.
- The path-list asking, replaced: the tests then found that an incoming NACK or
  repair control does end a head by another route, and a code search of every caller found two
  more incoming entries of that route. The coordinating session asked: "Receipt record's `end` (D1147, #1232), before its registry entry: the path list you approved is short by three incoming entries. This writes outside AppInbox; it departs from "AppInbox is mandatory for every incoming database mutation". Rows (unchanged): the head row in `runtime_state_store` and one `AL_RECEIPT_ENDED` work row in `resource_inbox`, in the same one transaction. The server records a recipient it did not send to as a server-made ACK, which enters the same `acceptAck` -> `endReceipt` -> `ALReceiptRecord.end` you approved, and ends the head when that record completes the set (only when a real confirmation was counted before it). Entries not named before: (a) an incoming NACK or repair control whose repair drops a session (`readRepairAuthority` -> `planRepairMessage` -> `writeOutsideAudience`): ran, in memory and on PostgreSQL. (b) a cluster notice (`WsQueueBoxServerService.writeOutsideAudience`) and (c) a socket opening (`sendHeldRow`): ran, in memory only; you ruled both incoming on 2026-11-29 and their counts stay under review. Callers enumerated by code search: 13 entries, 7 incoming. AppInbox cost instead: as measured for the `end` (17 round trips against 7, three transactions against one). Which do you choose?" Options:
  "Approve all three (Recommended)": "The exception lists (a), (b), (c). (b) and (c) are approved
  for the `end` only; their counts stay under review. New callers of the three owner functions
  fail check:direct-writes. Not verified: (b), (c) on PostgreSQL; production frequency."; "Approve
  (a) only": "(b) and (c) are recorded in the exception as incoming entries not covered, under
  review with their counts. The exception then stands with known uncovered entries."; "End only on
  a session's own frame": "The server-made ACK counts but does not end the head; it ends at a
  later ACK, a repair window or its deadline. A product change, built test first; cost of the
  longer-open heads not measured." Answer: "Approve all three (Recommended)". Why it was replaced: none of
  its options names AppInbox as the path, and the registry's rule is that a new incoming path
  needs its own approval with such an option. The implementing session's review found it and the
  coordinating session asked the third time, with all seven entries and "Move the end behind
  AppInbox".
- Reason, as the question gives it: the question's own text above. The measurement it rests on is
  section 12 of `plans/active/app-inbox-direct-writes-review.md`: made on a shared 4-CPU container
  and not on the quiet machine D831's ruling named; the first asking offered "Quiet-machine run
  first" and the maintainer did not pick it.
- Correction of the figures, 2026-12-23 (#1250); the questions above keep the figures they were asked
  with. The measurement ran with PostgreSQL's JIT on, which api-v1 turns off. Measured again without
  it, on the same shared container, three repetitions: 2.5 to 4.2 times the latency (as the
  card said), about 8 to 10 ms more a message locally (about 9) and 56 to 58 ms at 5 ms a round trip
  (about 56), 25 to 42 % of the saturation rate (26 to 41 %). Round trips, transactions and rows are
  unchanged, and both variants still keep up at 2, 10 and 50 messages a second. The comparison points
  the same way, so the implementing session does not ask for a new ruling. At 200 messages a second,
  where neither keeps up, the AppInbox `end`'s median is the lower and its slowest the higher, as in
  the first run; the card did not mention that cell.
- Read, not shown by a run: what a rejected `end` stops on the three server-made-ACK entries. On a
  cluster notice and a socket opening the live copies are sent before the record is written, so the
  rejection loses no copy; on a repair control it stops the rest of that repair's plan. The
  counter changed none of it: it counts and rethrows.
- Read, not shown by a run: a `conflict` from `end` does not strictly prove another `end` won. If
  the head expires between an `end`'s read and its commit and the same message is opened again
  under a later deadline, the fence fails and a new head is open; that head has its own deadline
  work row. `failedEnds` does not count it.
- Code and tests:
  `packages/shared/services/ws-queue-box-server/ws-queue-box-server-receipt-aggregation.ts`
  (`endReceipt`), `packages/shared/services/ws-queue-box-server/ws-queue-box-server-receipt-losses.ts`
  (`recordFailedEnd`), `packages/shared/api/admin-operations-types.ts`
  (`AdminOperationsAlmReceiptLosses.failedEnds`);
  `packages/tests/shared/services/ws-queue-box-server-receipt-losses.test.ts`,
  `packages/tests/shared-server/integration/postgres/al-receipt-record.test.ts`,
  `packages/tests/shared/services/ws-queue-box-server-receipt-retransmission.test.ts`,
  `packages/tests/shared/services/ws-queue-box-server-receipt-record.test.ts`,
  `packages/tests/shared/services/ws-queue-box-server-ordered-repair.test.ts`,
  `packages/tests/shared-server/integration/postgres/ws-receipt-record-cluster.test.ts`;
  `docs/app-inbox-direct-write-registry.md` (`alm-receipt-record/ended-head`);
  the measurement harness
  `packages/tests/shared-server/integration/postgres/receipt-end-measurement/`
  (`npm run perf:alm:receipt-end`).
- Source: the maintainer in person, 2026-12-22, by four question cards of the coordinating session,
  relayed by it; #1232.

### D1152

- Date: 2026-12-22
- Status: In force
- Other entries: D1135 (the first tab follows the same user's newer session), whose consequence this
  states.
- Question: as the coordinating session showed it on a question card: "When the same user signs in
  again in a second tab, "Follow quietly" (D1135, #1222) makes the first tab follow to the new
  session, so both tabs share one session and only one can be connected at a time. The other shows
  signed in but receives nothing until the app reconnects it. You accepted one live tab per session
  on 2026-12-05, but the limits page does not say a second login leads there. In browser runs, AR
  Eye Hunter's default build is not affected (each tab keeps its own login); the black-box app is,
  because it shares the login across tabs, which is also the platform's default. Other apps with
  account login were not checked. Is that consequence intended?"
- Options, word for word, in the order shown:
  - "Yes, state it (Recommended)": "One sentence on the limits page, written in the limits pull
    request that is already starting. No code change."
  - "Yes, and tell the app": "The sentence, plus a separate pull request so the replaced tab gets a
    signal apps already listen to. Today only the connection status and lifecycle event show it. Not
    designed or measured."
  - "No, keep both tabs live": "A followed tab would keep its own session instead of sharing one.
    This changes your "Follow quietly" ruling and needs its own design and evidence first."
- Decision: the maintainer, 2026-12-22, relayed by the coordinating session: "Yes, state it
  (Recommended)". The limits page's entry on a tab whose connect another tab of the session replaced
  says so, under "Delivery and repeats".
- Reason, as the chosen option gives it: the option's own text above.
- Code and tests: none.
- Source: the maintainer's answer of 2026-12-22 to a question card of the coordinating session,
  relayed by it; #1240.

### D1213

- Date: 2026-12-23
- Status: In force; decided by the orchestrator under the maintainer's delegation of 22 December 2026; the maintainer
  can change it. The decision's own condition, a browser case red without the fix and green with it for both players, was
  met on `main` at b60d54908. Later changes on `main` removed most of the fault; what is left is in its own point below.
- Other entries: D1158 and D1165 (a page that returns by itself after its connection ends, #1246; both stand).
- Question, as the implementing session put it to the orchestrator: a page that reconnects after its clock ends comes
  back without AR Eye's game lanes; which fix?
- Options, word for word, in the order shown:
  - "A. AR Eye sets its lanes in rallar.setDefaults(). By source, the facade already falls back to rtc.dataChannelLanes from the defaults, so every connect, on-demand ones too, would carry them. A few lines, one app. The silent drop stays for a later app."
  - "B. The platform stops dropping lanes silently: connect() refuses or reports a request whose lanes differ from the live connection's. Shared code, a new visible behaviour, needs a design."
  - "C. A send no longer reconnects by itself after a clock close. Wider effect; I would not."
  - The session leaned to A, "with the unit test and one browser case; B as a separate question".
- Decision: an application names its data-channel lanes once, in its defaults, and not in a start option. The
  orchestrator, 2026-12-23: "D1213, under delegation: fix A, AR Eye names its lanes once, in the defaults; the start
  option goes. Final when your browser case is red without it and green with it, for guest and director, and the first
  normal connect opens the same lanes as before."
- Reason: not recorded. Option A's own text gives one: with the lanes in the defaults "every connect, on-demand ones too,
  would carry them". The review of the fix adds a stronger one: a refusal in `connect()`, option B, would not have
  healed the player, because the connection without lanes is already there when `start` asks for them.
- Second ruling, the orchestrator, 2026-12-23: "#1246 stays (no case better on its parent; hidden tab clearly better on
  main)", given after the table below. After hearing of the added load: "My decision on #1246 stands: the table rests on
  states, not speed; state the extra load beside it wherever it is recorded."
- Evidence for the second ruling: local runs in headless Chromium, two players, one run per cell. The parent of #1246
  ran from 07:18 to 07:30 UTC and `main` at 2eb95672d from 07:30 to 07:43. Another program used one of the machine's
  four cores from 07:14 to about 07:53, so both ran under the same added load. The test forced each connection loss.

  | Player who lost the connection        | Parent of #1246                                                                       | `main`                                                          |
  | ------------------------------------- | ------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
  | Guest, tab hidden                     | out of the arena, score gone; one click returns them, but their input does not arrive | back by itself, score kept, their input arrived in this one run |
  | Director, tab hidden                  | the same                                                                              | the same, in this one run                                       |
  | Guest, clock ran out while visible    | the same as hidden                                                                    | back by itself, score gone, their input does not arrive         |
  | Director, clock ran out while visible | the same as hidden                                                                    | the same as the guest                                           |

- The hidden cells of `main` say what one run saw, not that input always arrives. Four other runs of this session, tab
  hidden for 1 s on `main` at a321e347, had one silent side in 4 of 4: the page that had accepted the lane, which is the
  fault of #1248 (the table in its pull request).
- Against `main` in that table: once back, a player whose clock ran out while visible is no better off than on the
  parent; and nothing tells them to reload, where on the parent they can see that they are out.
- How often the clock runs out by itself: on a page that stays visible it needs its answers to take more than 500 ms
  (`maxRoundTripMs`) until its 30 s reading has run out. In software-drawn Chromium at about 3 frames a second it did so
  15 times in 24.6 page-minutes of ordinary play, on all 6 pages. It was not measured on a device with a graphics card.
- A network cut reaches the same fault, as the session of #1263 reported on 2026-12-23. This session later cut the
  network 26 times on f8f60d4e3 and lost no input (the table of later changes below): the fault needs the network back
  just as a send connects, and there that connect mostly failed before it was. In one recorded run a presence send
  connected without lanes 12 ms after the network returned, and the `start` that names six lanes joined that
  connection at 447 ms; the page did not link in 40 s. That session counted this failure in 4 of 14 runs on its branch
  and 1 of 13 on `main`, and in none of 30 runs with the lanes in the defaults. Those 30 kept the start option too.
- Evidence for the fix, local runs in software-drawn Chromium, two players:
  - Unforced play at 2eb95672d, before #1248 was on `main`, 4 minutes a run. After a visible page's clock ran out by itself, that player's input
    came back after 0 of 16 closes on `main` (4 runs), 7 of 8 with the fix (2 runs), and 7 of 7 with the fix and #1248
    (1 run; another is left out because a foreign program loaded the machine). The page that stayed dead had its lanes
    open; the fault of #1248, a lane that stops after its first frames, is suspected and not proven.
  - The browser case at 81fbc9549, before #1248 was on `main`, green of all runs: `main` 0 of 2 for the director and 0 of 2 for the guest; the fix
    4 of 4 and 2 of 4; the fix with #1248 2 of 2 and 2 of 2. In both red guest runs of the fix exactly 10 poses reached
    the director's page at one moment, then none for about 20 s, and no frame the director published held one. A
    published frame holds only poses accepted in the last second, so whether those 10 were accepted is not known. That is
    consistent with #1248's fault, not proven; 2 of 2 green runs with #1248 are too few to show it.
  - That case ended the clock by losing its answers, which #1268 makes last about 8 minutes. The case now moves the page's
    monotonic clock on by 10 minutes, so its reading of the server's time is too old. That stands for a computer's sleep
    through which the page's clock runs on, not for the everyday close. The case requires that the server clock ended
    that page's connection, that it made one new one, and that the other page kept its own. It takes the guest's last
    step only from a frame that the director's own page sent.
  - That last form, `main` at b60d54908 (with #1248), no retries, green of all runs, director and guest:

    | Build                          | Director | Guest  |
    | ------------------------------ | -------- | ------ |
    | `main`                         | 0 of 2   | 0 of 2 |
    | `main` with #1268 (00d407de9)  | 0 of 2   | 0 of 2 |
    | the fix                        | 5 of 5   | 5 of 5 |
    | the fix with #1268 (00d407de9) | 2 of 2   | 2 of 2 |

    In all 8 red runs the room entry (`RallarRoomEntry.joinDestination`) connected first, with no lanes, 6 to 22 ms after
    the end; `start`, with its six, joined that connection 2 to 3 ms later, and the returned page then sent none of its
    player's own poses. So #1248 alone does not heal this. A green case took 31 to 37 s, a red one 48 s to 1.3 min.
  - Open lanes do not separate the builds, the arriving pose does: in 3 of the 4 red runs of `main` with the earlier form,
    and in 5 of the 8 with the last, all six lanes opened again. The other page offers them, but the returned page knows only the lanes its own connection was given
    (`QRtcDataChannel` takes a channel by its label), so nothing there uses the channel and its sends are refused: 324 of
    324 with "Realtime lane is not ready." in one recorded run.
  - Earlier forms of the case, each red at least once with the fix alone. More than 20 live poses in 20 s, after a hidden
    tab and after a clock end: 0 of 4 (it counted 0, 2, 0 and 3), where the director publishes only every 2 to 3 s on the
    test machine. More than one place in the frames the director publishes: green for the guest, red for the director,
    whose place the guest also learns from the director's own page. More than one place in either kind of frame: green for
    the director, red for the guest (one place; that run kept no record of its frames), green for both with #1248, red for
    both on `main`.
- What later changes on `main` left of the fault, measured by this session on 2026-12-23 without the fix. #1263 keeps the
  rooms of a page whose clock ended, so the room entry no longer connects first; since #1264 the game sends no position
  once the server's time is unknown. Lost input, of all returns; every browser run in software-drawn Chromium:

  | Return                                                         | Before #1263 (ce1a85923) | f8f60d4e3, with #1263         | 85f034545, with #1264 too      |
  | -------------------------------------------------------------- | ------------------------ | ----------------------------- | ------------------------------ |
  | The clock moved on by 10 minutes, page online                  | 4 of 4                   | 0 of 10                       | not run in this form           |
  | Tab hidden, then shown                                         | 0 of 4                   | 0 of 6                        | not run                        |
  | Network cut, for 40 s or until the page notices its end        | not run                  | 0 of 26                       | not run                        |
  | Page reloaded                                                  | not run                  | 0 of 4                        | not run                        |
  | Server gone 15 to 30 s, and back as the page starts to connect | not run                  | guest 7 of 7, director 0 of 5 | guest 1 of 10, director 0 of 4 |

  With the fix the last row was 0 of 5 for the guest and 0 of 5 for the director on f8f60d4e3, where in 4 of those 10
  an operation connected first, with the six lanes; and 0 of 10 for the guest on 12618d31a, where `start` came first
  each time, so those 10 did not meet the case. In every red run whose call path was recorded, 3 of them, the first
  caller was the game's own position send. The one on 85f034545 passed the check of #1264 and found the clock ended
  just after it, inside `connect()`. A lost return did not heal in the 90 s it was watched. The probe that brings the
  server back at that moment stood in a scratch tree and is not in the repository.
- Limits of that table. The last row forces the worst moment; how often it happens in play was not measured since
  #1263. 43 more forced returns, in five other forms or on 60f75fa74 (#1263 itself), lost no input. Left out: a first
  batch of four and one later run, in which the probe did not reliably bring the server back in time. Three of the
  five lost their input. In two of those the page opened two sockets and lost both, most likely the separate fault of
  D1283; their screens were not recorded. When the first new socket was refused on purpose, the page tried again after
  about 0.6 s in 8 of 8 runs. An experimental
  form of the browser case, which ended the clock just after a drawn frame, was red without the fix in 1 of 4 runs on
  85f034545, for the director; it was not kept, because it did not fail each time.
- What guards it: the unit test, in which a send connects before `start`; without the fix it fails on 85f034545, the
  second connection having no lanes. The two browser cases, as they stand, no longer fail without the fix on `main` since
  #1263 (1 run each, on 48288958b). They stay as the only cases that show a returned player's input arrive.
- Code and tests: `apps/ar-eye-hunter-v1/src/game/arena-rallar-defaults.ts` (`ARENA_RALLAR_DEFAULTS`);
  `packages/tests/ar-eye-hunter-v1/arena-rallar-defaults.test.ts`,
  `tests/playwright/ar-eye-hunter/disconnected-tab.spec.ts`,
  `tests/playwright/ar-eye-hunter/arena-play-capture.ts`. No write outside AppInbox.
- What this does not fix:
  - the clock that ends on a visible page by itself (#1268, D1199);
  - the score a player loses when their connection ends while the page is visible;
  - `connect()` and `start()`, which still ignore, without a word, options that differ from those of the connection they
    join. It stands in `plans/backlog.md`, not decided.
- Source: the orchestrator's messages of 2026-12-23. The id was given by it.

### D1153

- Date: 2026-12-22
- Status: In force
- Other entries: none. The maintainer's earlier answer of the same day, for the claim and release
  notices of #1229 only, is recorded with that pull request.
- Question: as the coordinating session put it on a question card: "On `main`, two incoming paths
  already send a PostgreSQL NOTIFY outside AppInbox: the RTC signal relay (when the recipient is
  connected to another API process) and live WebSocket publications to other processes. NOTIFY writes
  no row. I checked: neither the direct-write registry, its check, nor the AppInbox service reference
  mentions NOTIFY, so nothing says whether it is allowed. Today you ruled on it once, for #1229's
  claim and release notices only ("NOTIFY only"). How should NOTIFY be treated from here?"
- Options, word for word, in the order shown:
  - "State the rule once (Recommended)": "Write into the AppInbox service reference that a NOTIFY
    which writes no row is not a database write under the rule, and list the paths that use it, the
    two existing ones included. New ones then need no ruling. Documents only, its own small pull
    request."
  - "Record, rule each one": "List the two existing paths in the registry as found and keep asking you
    for every new NOTIFY on an incoming path. The check could be extended to fail on an unlisted one;
    that cost is not measured."
  - "Leave it": "No record. #1229's notices stand on their own ruling, and the next NOTIFY raises the
    same question again."
- Decision: the maintainer, 2026-12-22: "State the rule once (Recommended)". The rule and the list
  stand in "Writes outside AppInbox" of the canonical service reference. Worded by the coordinating
  session, not said by the maintainer: a statement that writes a row and notifies is a database write
  for its row, and a change that adds a path adds it to the list.
- Reason, as the chosen option gives it: the option's own text above.
- Code and tests: `.agents/skills/rallar-code-writing/references/convergent-service-writing.md`. The
  list was read from every caller of the notification port in `packages/shared-server` and
  `apps/api-v1/src`; no code or test changes.
- Source: the maintainer's answer of 2026-12-22 to a question card of the coordinating session.

### D1157

- Date: 2026-12-22
- Status: In force
- Other entries: D1148 (what counts toward the criteria).
- Question: as the coordinating session showed it on a question card: "ALM 1.0's second criterion says
  no silent loss is known in the 1.0 modes, and that every remaining item is "either closed or
  printed in a limits page an application developer reads". The limits page in #1240 has 30 entries
  marked "Stated; not ruled": described to developers, but never accepted by you. At least 2 of them
  are in sections outside 1.0. Do such entries satisfy the criterion? Some are harmless, such as a
  retry ending one try early. Others describe a message that is lost or held back, for example: an
  unordered WebSocket send without a receipt that the server refuses for capacity is lost, with only
  an error on the wire to show it. I read the entries' text; I have not sorted all 30."
- Options, word for word, in the order shown:
  - "Printed counts, except losses (Recommended)": "Being printed is enough for entries where nothing
    is lost or stuck. Any entry that says a 1.0 message can be lost, repeated or held back needs your
    ruling first. The session sorts them and I bring you that shorter list."
  - "Printed is enough": "Follows the second sentence as written; no more rulings needed for it. Known
    losses could then ship without you having accepted each one."
  - "Every entry needs a ruling": "All that apply to 1.0 come to you, up to 28. Strictest, and the
    slowest."
- Decision: the maintainer, 2026-12-22, relayed by the coordinating session: "Printed counts, except
  losses (Recommended)". No criterion's wording changes. The sort is in section 1 of
  `plans/active/alm-v1-production-readiness.md`: of the 30, two were already ruled with A7, one is
  stated in the API reference and loses nothing, two are outside 1.0, three lose, repeat or hold
  nothing, and 22 need a ruling.
- Reason, as the chosen option gives it: the option's own text above.
- Code and tests: none.
- Source: the maintainer's answer of 2026-12-22 to a question card of the coordinating session,
  relayed by it; #1240.

### D1214

- Date: 2026-12-23
- Status: In force; amended by D1232
- Other entries: amends D770, D779, D830 (the `open`, put off there, is ruled here), D833, D1033 and D1037 (the count
  on a cluster notice and on a socket opening joins the confirmation row's exception); supersedes D835, which said what
  followed for the `open` until a ruling.
- Question: two, asked the same day on two cards, each as "This writes outside AppInbox": may the receipt record's
  `open` stay a direct write on its two incoming paths, and may its count be written directly on the two paths that had
  no ruling, a notice from another server and a socket opening?
- Options: as asked, word for word, in [the AppInbox direct-write registry](../../app-inbox-direct-write-registry.md),
  entry `alm-receipt-record/open-head` and the ruling "Cluster notice and socket opening (D1214)" of entry
  `alm-receipt-record/confirmation-row`.
- Decision: the maintainer, 2026-12-23, relayed by the coordinating session: "Allow it as an exception (Recommended)",
  then "Add both to the exception (Recommended)". Worded by the implementing session, not said by the maintainer: both
  writes stay as they were, outside AppInbox, under a store that stays `under-review`. A failed `open` and a failed
  count are counted in the WS server's memory, as `almReceipts.losses.failedOpens` and `failedCounts`; PostgreSQL tests
  pin one transaction and 7 round trips for the `open`, and 5 for the count of a recipient the server did not send to.
  The `open`'s exception ends if the write widens; the count's keeps the ends it had: if the write widens, if a receipt
  fails because of a lost count, or when ALM is feature-complete.
- The counters count more than the conditions name: they take every caller in the process, those a queue row starts
  included, and an attempt that fails after its commit.
- The second option's "Not verified: a count that arrives before the receipt is opened was only read in the code" ran on
  PostgreSQL after the answer, before the exception was widened, and no count was lost: through both paths where the
  count commits first, and on the record alone where the `open` does.
- Reason, as the chosen options give it: the options' own text, in the registry.
- Code and tests:
  `packages/shared/services/ws-queue-box-server/ws-queue-box-server-receipt-aggregation.ts` (`openReceipt`,
  `countOrRecordFailure`),
  `packages/shared/services/ws-queue-box-server/ws-queue-box-server-receipt-losses.ts`,
  `packages/tests/shared/services/ws-queue-box-server-receipt-losses.test.ts`,
  `packages/tests/shared-server/integration/postgres/al-receipt-record.test.ts`,
  `packages/tests/shared-server/integration/postgres/ws-receipt-record-cluster.test.ts`.
- Source: the maintainer's answers of 2026-12-23 to two question cards of the coordinating session, relayed by it. The
  evidence is section 13 of `plans/active/app-inbox-direct-writes-review.md`. The id was given by the coordinating
  session.

### D1232

- Date: 2026-12-23
- Status: In force
- Other entries: amends D770 and D779 (the store itself is ruled here), D833, D1033, D1037 and D1214 (the count's
  exception no longer ends when ALM is feature-complete), and D846, D1117, D1138, D1147 and D1214 (the store they leave
  `under-review` is `approved`).
- Question: two, asked the same day on two cards, each as "This writes outside AppInbox": what should the state of the
  store `alm-receipt-record` be, and, now that it is approved, should the confirmation row's approval still end when ALM
  is declared feature-complete?
- Options: as asked, word for word, in [the AppInbox direct-write registry](../../app-inbox-direct-write-registry.md),
  the `review` of entry `alm-receipt-record` and the ruling "The end at feature-complete (D1232)" of entry
  `alm-receipt-record/confirmation-row`.
- Decision: the maintainer, 2026-12-23, relayed by the coordinating session: "Approve it, second path (Recommended)",
  then "Remove that end (Recommended)". Worded by the implementing session, not said by the maintainer: the store is on
  the transport admission path beside the inbound and outbound admission stores, for the rows and paths its registry
  entry lists. Its three exceptions stay with their conditions. No production code and no write changed.
- What the approval brings with it: the path's rule text names a receipt's head and confirmation rows, the contract test
  runs for the store in memory and on PostgreSQL, and the registry lists where the store departs from AppInbox's rules,
  each by an answer the maintainer had already given: a lost count is not retried (D834), the ended work row comes before
  the terminal receipt's outbox row, and results are answered from stored rows. The rule text also says, in the
  implementing session's words, that the path allows that second intermediate row, that the lost count is the receipt
  record's alone, and that this store is built on memory and PostgreSQL only, not on IndexedDB.
- Reason, as the chosen options give it: the options' own text, in the registry.
- Code and tests:
  `packages/shared/alm/receipt-record/al-receipt-record.ts`,
  `packages/tests/shared/alm/transport-admission-path/transport-admission-path-contract.ts`,
  `packages/tests/shared-server/integration/postgres/transport-admission-path-contract.test.ts`,
  `packages/tests/repo/direct-write-check/direct-write-registry.test.ts`.
- Source: the maintainer's answers of 2026-12-23 to two question cards of the coordinating session, relayed by it. The
  evidence is section 14 of `plans/active/app-inbox-direct-writes-review.md`. The id was given by the coordinating
  session.

### D1158

- Date: 2026-12-22
- Status: In force
- Question: as the coordinating session put it on a question card: "If a player duplicates their AR
  Eye Hunter tab, the new tab takes over the connection. The old tab keeps showing its arena, score
  and Quick Join as if nothing happened, with no notice at the top. In a browser run, New Arena in
  the old tab then made no arena; the only hint was an error further down the panel. Reloading the
  old tab reconnects it and cuts off the other one. Only one tab being live is a limit you already
  accepted. The gap is that the app does not say so: by reading, it never updates its connection
  state after a disconnect. The run used a script to stand in for the browser's Duplicate command.
  Should this be fixed now?"
- Options, word for word, in the order shown:
  - "Own small PR now (Recommended)": "A new session, test first: the app notices it was
    disconnected and says so, with a way to reconnect in that tab. Game code only, no platform
    change expected. Cost not measured."
  - "After the current PRs": "Goes in the backlog with the evidence. Nothing is lost by waiting
    except that players see the silent state until then."
  - "Leave it": "No change. The limits page tells developers that only one tab is live; the game
    shows players nothing."
- Decision: the maintainer, 2026-12-22, relayed by the coordinating session: "Own small PR now
  (Recommended)".
- Second question, the same day, after a run in a windowed browser showed that a hidden page loses its
  connection for another reason than a takeover: "How should AR Eye Hunter recover when a player
  switches to another browser tab and comes back?

  In a real Chrome run on today's main, with only one tab playing, switching away for 10 seconds and
  returning lost the arena with no message. The platform ends a page's connection as soon as the page
  is hidden, on purpose. By reading, Dropworks and Grumpy Town already recover by themselves; AR Eye
  Hunter does not re-enter its room.

  It also changes the duplicate-tab case: the old tab is hidden, so it loses its connection for this
  reason, and only the tab being looked at is normally connected. The separate "another tab took over"
  ending appears only when both tabs are visible, such as in two windows."
- Options, word for word, in the order shown:
  - "Rejoin automatically (Recommended)": "Looking at the tab again reconnects and re-enters the same
    room, as the other two games do. The notice with a Reconnect button is kept for a real takeover
    between two visible tabs, or when rejoining fails. The two-window case must be shown not to pass
    the connection back and forth."
  - "Always a button": "What the session is building now: every return shows a notice and the player
    presses Reconnect once, even with one tab. Never takes a connection without a click."
  - "Notice only for duplicates": "Only the original case is fixed; a single-tab player still loses
    the arena silently after switching away."
- Decision: the maintainer, 2026-12-22, relayed by the coordinating session: "Rejoin automatically
  (Recommended)".
- The way back is a public part of shared-web rather than game code. The coordinating session chose
  that place for it the same day and relayed a further ruling of the maintainer, D1165, which makes
  it the way back the platform offers.
- Reason, as the chosen options give it: the options' own texts above.
- Code and tests: `packages/shared-web/browser/connection/server-clock/rejoin-after-suspension.ts`,
  `packages/tests/shared-web/connection/rejoin-after-suspension.test.ts`,
  `apps/ar-eye-hunter-v1/src/game/arena-runtime/transport/use-arena-connection-session-lifecycle.ts`,
  `packages/shared-react/disconnection/tab-disconnection-notice.tsx`,
  `packages/tests/ar-eye-hunter-v1/arena-disconnection.test.ts`,
  `tests/playwright/ar-eye-hunter/disconnected-tab.spec.ts`.
- Source: the maintainer's answers of 2026-12-22 to two question cards of the coordinating session,
  relayed by it.

### D1283

- Date: 2026-12-23
- Status: In force; decided by the orchestrating session under the maintainer's delegation; the maintainer can change it
- Other entries: D1158 (the notice of a real second tab; stands), D1213 (two of its runs most likely met this fault).
- Question, worded by the implementing session: a page whose connection drops asks for a ticket to connect again. If its
  server clock ends meanwhile, the page closes that client and starts a new connection, which comes up. The old ticket
  then arrives, and the closed client opened a socket with it. The server keeps one connection per session and closed
  the good one as replaced, so the page said that the game was open in another tab, with one tab open, and by D1158 did
  not try again. Where shall this end?
- Decision: `close()` ends a connect that still waits for its ticket. The late ticket opens no socket, and does not touch
  the URL or the request identity of a connect that followed.
- Rejected: cancelling the ticket request. While the ticket circuit breaker is half-open it counts a cancelled request as
  a failure, which would hold up the new connection's ticket. The request therefore still runs on, and one that hangs
  until its timeout counts as a failure, as before.
- Evidence, in Chromium with software rendering on a local machine. The old ticket was held back until after the new
  socket had opened, and the clock was ended by a skip of the page's monotonic time:

  | Game, base 2f1898ada                           | Without the change | With it                                   |
  | ---------------------------------------------- | ------------------ | ----------------------------------------- |
  | AR Eye, two runs each as director and as guest | 0 of 4 returned    | 4 of 4 returned, with six lanes and input |
  | Relic, as Keeper and as hunter                 | 0 of 5 returned    | 4 of 4 returned and played the round      |

  Every page that did not return showed the notice of another tab. The existing browser cases with a real second tab pass
  in both games with the change. How often this happens in play was not measured. The scripts that force it stood in a
  scratch tree and are not in the repository; the unit tests guard the rule.
- Code and tests: `packages/shared/websocket/json-web-socket-client.ts`;
  `packages/tests/shared/websocket/json-web-socket-client.test.ts`,
  `packages/tests/shared/services/ws-queue-box-client-reconnect.test.ts`.
- Source: the orchestrating session's message of 2026-12-23, which also gave the id.

### D1171

- Date: 2026-12-22
- Status: In force
- Other entries: D1158 (the same for AR Eye Hunter), D1165 (the way back the platform offers).
- Question: as the coordinating session put it on a question card: "Relic Hunters has the same fault as
  AR Eye Hunter: a player who switches to another browser tab for a moment loses their expedition,
  with no message. Should it be fixed the same way?"
- Options, word for word, in the order shown:
  - "Rejoin automatically (Recommended)": "Own small pull request after AR Eye Hunter's is merged,
    using the same shared part. It also tests when the room's leader switches away. A notice with a
    button only for a real takeover or a failed return."
  - "Show a message with a button": "The player is told and rejoins by hand; nothing automatic."
  - "Not now": "Backlog. Switching tabs keeps losing the expedition."
- Decision: the maintainer, 2026-12-22, relayed by the coordinating session: "Rejoin automatically
  (Recommended)".
- Worded by the implementing session, not said by the maintainer: a Keeper who returns is still
  Keeper unless another hunter took over meanwhile; then they return as a hunter. A leave that was
  running when the page was hidden stays a leave. While the page is disconnected its scene draws no
  frames: in the headless browser tests a software-rendered frame held the thread for about 250 ms,
  the clock requests of the reconnect exceeded the 500 ms they are allowed, and no attempt there
  succeeded. An unfinished expedition is not left for a room chosen while the page returns.
- The coordinating session added a second fault to the same pull request: a room link opened while a
  leave is still finishing was dropped. The entry now waits for the leave.
- It added a third: Begin, Submit Plan and other controls dropped a click while an earlier command was
  pending. They now wait disabled, and offer nothing until the page has read the game after a
  connection. A round that runs out meanwhile, or while the page is disconnected, still submits the
  player's plan afterwards.
- Reason, as the chosen option gives it: the option's own text above.
- Code and tests: `apps/relic-hunters-v1/src/game/relic-hunters-runtime.ts`,
  `apps/relic-hunters-v1/src/game/scene/neon/relic-scene-lifecycle.ts`,
  `packages/shared-react/disconnection/tab-disconnection-notice.tsx`,
  `apps/relic-hunters-v1/tests/relic-tab-return.test.ts`,
  `apps/relic-hunters-v1/tests/relic-turn-commands.test.ts`,
  `apps/relic-hunters-v1/tests/relic-room-entry-recovery.test.ts`,
  `tests/playwright/relic-hunters/full-stack-continuity.spec.ts`.
- Source: the maintainer's answer of 2026-12-22 to a question card of the coordinating session,
  relayed by it.

### D1198

- Date: 2026-12-23
- Status: In force; decided by the orchestrating session under the maintainer's delegation; the
  maintainer can change it
- Other entries: D162 (the suggestion rides a principal broadcast; stands, this entry says who sends
  it), D1153 (how a live message reaches another server instance).
- Question, worded by the implementing session: D162 says that the asking hunter's sessions receive
  their own planning suggestion. The page tried to send it, and its own check against the server's
  topics refused every one ("The WS server carries no such topic"), so no other session ever showed it.
  Who shall send it?
- Alternatives, as the orchestrating session named them:
  - The server sends it to all sessions of the asking hunter's account.
  - "the page sends it": rejected, "a write outside AppInbox, and a hunter could send another a
    suggestion".
  - "delete it": rejected, "D162 stands".
- Decision: the orchestrating session, 2026-12-23: the first. The maintainer did not see this question.
- As built: live only and not stored; the asking session is left out, since it has the reply; nothing is
  shown when the reply could not be queued; the other session names the hunter, not the server. A
  suggestion made by a development build's local provider stays in the page that asked.
- Database writes: the suggestion adds none. The server's reply to the asking session goes through the
  outbox and writes a `resource_inbox` row, as before this decision; that is unchanged.
- Evidence, local, headless Chromium: two Relic servers on one PostgreSQL database, the asking session on
  the first, the hunter's second session and another hunter on the second. In 4 of 4 runs the second
  session showed the suggestion 2.5 to 3.3 s after Ask, the other hunter received no such message, and
  triggers on all 13 tables logged the reply's row and no row holding the suggestion's type or id.
- Code and tests: `apps/relic-hunter-server-v1/src/relic-planning-ai-topic.ts`,
  `apps/relic-hunter-server-v1/test/relic-planning-ai-topic.test.ts`,
  `tests/playwright/relic-hunters/full-stack-continuity.spec.ts`.
- Source: the orchestrating session's message of 2026-12-23, which also gave the id.

### D1160

- Date: 2026-12-22
- Status: In force; amended by D1220
- Other entries: D1157 (which entries need a ruling), D1120, D1126, D1129.
- Question: eight question cards of the coordinating session, each quoted word for word below, on the
  limits page's entries that can lose, repeat or hold back a 1.0 message.
- Decision: the maintainer, 2026-12-22, relayed by the coordinating session. Every case on the cards
  is a stated limit for 1.0, fourteen entries in all, except D1126's four: card C was put again with
  its facts corrected, and the second answer, "Accept (2), prove (1) (Recommended)", replaces the
  first. Those four stay "Stated; not ruled" until all of them are run end to end, on plain RTC and
  with the fallback; then the question is put again.
- Not covered: the two WS-server ordering entries (D1159), R18, R7, and a gap renewal that comes
  after the first-hop wait ran out, which was on no card and shared an entry with card E's case.
- What the review of #1240 found on the first card C as the cards were answered: the test it names for
  the failed departure covers a relay's drain; the failed departure was only read, and its entry
  states no lost frame. More exactly than the card says, the hand-over to WebSocket is inferred for
  one of the four cases under (1) and not checked for the other three. Nothing on card F was found
  wrong.
- Reason, as each chosen option gives it: its text below.
- Code and tests: none.
- Source: the maintainer's answers of 2026-12-22 to eight question cards of the coordinating session,
  relayed by it; #1240.

Card A, refused for capacity:

> Second ruling. An application sends a WebSocket message without asking for a receipt and without
> ordering, and the server refuses it because it is over capacity. The transport does not send it
> again, so the message is lost. The only trace is an "overloaded" reply on the wire that the
> application is not shown. An ordered message is repaired when the next one arrives, and a message
> sent with a receiver receipt is not affected. A unit test of the client's retry rules passed
> today; the loss itself was read from the documentation and that test, not reproduced against an
> overloaded server. No fix is designed. Is this acceptable for ALM 1.0?
>
> - Options:
>   - "Yes, stated limit (Recommended)": "Sending without a receipt means not being told. The page
>     already says to ask for a receiver receipt when a message must arrive. No code."
>   - "Tell the application": "The message stays lost, but the application learns that it was
>     refused. Needs its own design and pull request; cost not measured."
>   - "Retry it": "The transport sends it again after a refusal. This adds load to a server that is
>     already over capacity; cost not measured."
> - Answer: "Yes, stated limit (Recommended)".

Card B, an outage backlog out of order:

> Next ruling. After an RTC outage, a sender resends its backlog of an ordered conversation out of
> order. The receiver waits 7 to 10.5 s for each missing message, then skips it and refuses the late
> copy. The application is told of every skip. In two earlier hosted runs only 12 and 20 of 66
> messages were delivered; those were not repeated today. Fixes exist in #1214 and #1216 but are
> paused under D1129, because no production browser sends ordered room messages over RTC today. Is
> this acceptable for ALM 1.0?
>
> - Options:
>   - "Yes, stated limit (Recommended)": "Stays on the limits page while the pause stands. The
>     paused fixes are kept, and the limit is removed if they are resumed. The loss is large but
>     never silent."
>   - "Resume the fixes for 1.0": "Lifts the pause on this item. First step: bring both up to date
>     with main and re-measure. Remaining work is not estimated."
>   - "Re-measure first": "Repeat the outage locally on today's main, then I ask again with current
>     figures. A local run is not the hosted setup."
> - Answer: "Yes, stated limit (Recommended)".

Card C, D1126's four and the leaving relay's two:

> Next ruling: messages missed over RTC while a room's layout changes. The member who misses one
> isn't told. (1) A member newly placed behind a relaying member can miss a message sent around that
> moment. This applies to sends with a receipt; the sender's receipt runs out, and the "RTC with
> WebSocket fallback" mode then hands the message to WebSocket. Both are partly inferred, not run.
> Tests that pin the four cases passed today. (2) A relaying member whose departure fails, or that
> leaves while the room is still connecting, can cost the members behind it live frames until the
> next layout. The test for the failed departure passed today; the other case was only read. No fix
> is written for either, and no cost is measured. Is this acceptable for ALM 1.0?
>
> - Options:
>   - "Yes, stated limits (Recommended)": "A crashing relay already has the same kind of accepted
>     limit. Someone who must know a message arrived asks for a receipt and reads its result."
>   - "Accept (2), prove (1)": "Live frames are accepted. For (1), a session runs all four cases end
>     to end to show that the sender is told and that the fallback delivers; then I ask again."
>   - "Fix before 1.0": "Needs a design for each case, and possibly storage changes at the relay.
>     Not estimated. The criterion waits."
> - Answer: "Yes, stated limits (Recommended)". Replaced by the answer below.

Card C again, with its facts corrected; this answer replaces the first:

> You accepted messages missed during an RTC layout change as stated limits, but my question had
> facts wrong. Corrected: (1) When a new layout moves an existing member behind a relaying member,
> it can miss a message that was sent with a receipt. The member isn't told; the sender's receipt
> runs out in one case by inference. I said the fallback mode then delivers it over WebSocket: that
> is inferred for one of the four cases and unchecked for the other three. On plain RTC the message
> is simply missed. Tests pin the four cases themselves. (2) A relaying member that leaves while the
> room is still connecting can cost members behind it live frames. This was only read. A failed
> departure loses nothing by itself, and the test I cited does not cover it. Does your answer stand?
>
> - Options:
>   - "Accept (2), prove (1) (Recommended)": "Live frames are accepted as a limit. A session runs
>     all four cases end to end, on plain RTC and with the fallback, to show what the sender is told
>     and what is delivered. Then I ask about (1) again. #1240 does not wait."
>   - "Stands: both are limits": "The page says plainly that delivery through the fallback is not
>     verified."
>   - "Fix before 1.0": "Needs a design for each case; not estimated. The criterion waits."
> - Answer: "Accept (2), prove (1) (Recommended)".

Card D, a copy admitted twice:

> Next ruling: the same message can be handed to an application twice without it being told, in two
> more cases. (1) A repeated copy arrives marked with a different storage setting than the first.
> (2) The message uses the memory-only setting, and the repeat reaches another API server or a page
> that has reloaded. You already accept that delivery is "at least once", and the limits page tells
> developers to ignore repeats by message id. These two cases come from reading the code; neither
> was run, and no fix is written. Is this acceptable for ALM 1.0?
>
> - Options:
>   - "Yes, stated limits (Recommended)": "Same rule for developers as every other repeat. A fix for
>     (2) would mean storing something for messages whose sender chose memory only."
>   - "Run both first": "A session proves both cases and how often they happen on a normal
>     reconnect, then I ask again."
>   - "Fix before 1.0": "Needs a design; cost not measured. The criterion waits."
> - Answer: "Yes, stated limits (Recommended)".

Card E, one receiver's repair budget:

> Next ruling: one receiver can use up the retries for everyone. When a receiver of an ordered
> message with receipts asks for a repair more than 4 times (the default), the sender ends the
> message for all receivers. Another receiver still waiting for a retry can then miss it. The sender
> is told, with the result "repair-exhausted"; the receiver that missed it isn't told by this
> ending. This was read in the code, not run, and no fix is written. Is this acceptable for ALM 1.0?
>
> - Options:
>   - "Yes, stated limit (Recommended)": "The sender knows the message did not reach everyone and
>     can send again. The budget exists so one faulty receiver cannot make a sender resend forever."
>   - "Run it first": "A session shows how easily one slow or faulty receiver causes this in a room,
>     and what the others miss; then I ask again."
>   - "Separate budgets": "End only the receiver that asked too often and keep retrying for the
>     others. Changes how a message ends; needs a design, cost not measured."
> - Answer: "Yes, stated limit (Recommended)".

Card F, six rare cases, several could be ticked:

> Last ruling in this set: six rare cases. Tick any that should NOT simply be a stated limit for ALM
> 1.0; tick nothing but the last option to accept all. No fix has been designed for the first three.
> For slow releases a direction is named (an ordered read in the store), not measured. By reading,
> no application uses proxy rules, so I leave that sixth case with the accepted ones: a publication
> can be allowed or refused differently than such a rule would decide.
>
> - Options:
>   - "Unreadable stored chat": "When a browser's saved conversation record is damaged, held
>     messages are dropped. The app usually gets a "conversation broken" notice, but in some cases
>     none. You already ruled the drop itself. Its unit test passed today."
>   - "Departed member or tab takeover": "A member who left can still send without a word that it
>     was refused, unless it asked for a receipt. Or a message that did go out reads "expired" after
>     another tab takes over. The takeover test passed today; the departure was read."
>   - "Slow or late delivery": "Work from a stopped worker can be picked up one lease late.
>     Releasing 254 widely spaced held messages took 7 to 8 s in memory; a browser's rate limit
>     gives about 60 at most, 0.2 to 0.4 s."
>   - "None: accept all (Recommended)": "All six become stated limits for 1.0. The limits page
>     already describes each one."
> - Answer: "None: accept all (Recommended)".

Card G, a dead tab's message, asked on its own after the six:

> One case was missing from the rulings you just gave. A browser tab dies while its application is
> handling a held message, and no other tab runs until the stored message expires. The next tab then
> tells the application that the message expired, although the handler may already have run. An
> application that reacts by asking for or redoing that work can process the message twice. This was
> read in the code, not run; no fix is written. Is this acceptable for ALM 1.0?
>
> - Options:
>   - "Yes, stated limit (Recommended)": "The page says that "expired" here means the outcome is
>     unknown, so the handler must tolerate a repeat, as for any other delivery."
>   - "Run it first": "A session reproduces it in a real browser and shows what the application
>     sees, then I ask again."
>   - "Correct the notice": "The next tab says "unknown" instead of "expired" when the message had
>     been taken by a handler. Whether what is stored allows that is not checked; cost not
>     measured."
> - Answer: "Yes, stated limit (Recommended)".

### D1162

- Date: 2026-12-22
- Status: In force
- Other entries: none.
- Question: a real-time RTC lane of the page that accepted the data channel can hold its send buffer
  at the high watermark for good after its first burst (found by #1235's session in AR Eye Hunter).
  Where and when should it be fixed? The question card was relayed with its options, not with its
  question's own words.
- Options, word for word, in the order shown:
  - "Own PR now (Recommended)": "New session, failing test first. Planned fix: while the channel
    opens, keep only the newest value for each kind and drop expired ones. It must also show that a
    burst of different kinds cannot get stuck, and test a visible browser."
  - "Inside #1235": "Unblocks that lane directly, but puts a platform change into a pull request
    meant for tests only."
  - "Not now": "The affected lane stays manual, and ALM 1.0 lacks its gated game proof for exclusive
    claims. The game keeps the fault."
- Decision: the maintainer, 2026-12-22, relayed by the coordinating session: "Own PR now
  (Recommended)". As built, it is two rules. A lane whose channel this page accepted opens to its
  senders one task after the channel's own `open` event, or on its first message if that comes
  sooner. What waited for a lane follows the lane's own rules when its wait ends: on a
  `replace-by-key` lane a value gives way to a newer one of its key, and a send's max age counts from
  the call, for room sends and direct sends alike.
- Reason, as measured in the pull request that carries this entry: Chromium leaves bytes sent inside
  the task of an accepted channel's `datachannel` and `open` events in `bufferedAmount` until a later
  send, and a lane at its high watermark makes none. Keeping the newest value of each key does not
  limit a burst of different keys or one large value. After that task any burst drains, so opening
  then keeps every burst from leaving the lane stuck, without a timer that looks for a stuck lane.
- Code and tests: `packages/shared/webrtc/qrtc-data-channel.ts`,
  `packages/shared/resilience/timing/wait-for-next-task.ts`,
  `packages/shared-web/browser/realtime/browser-realtime-waiting-sends.ts`,
  `packages/shared-web/browser/realtime/browser-realtime-send-runtime.ts`,
  `packages/shared-web/browser/realtime/browser-room-realtime-runtime.ts`,
  `packages/tests/shared/webrtc/rtc-accepted-channel-open.test.ts`,
  `packages/tests/shared-web/realtime/browser-realtime-waiting-sends.test.ts`,
  `packages/tests/shared-web/realtime/browser-room-realtime-runtime.test.ts`,
  `tests/playwright/rallar-black-box/browser-rtc-accepted-lane-burst.spec.ts`.
- Source: the maintainer's answer of 2026-12-22 to a question card of the coordinating session,
  relayed by it.

### D1195

- Date: 2026-12-23
- Status: In force
- Other entries: D1159 and D1160, on the WS server's ordering and the limits page; neither rules this.
- Question: "the server can admit message 2 before 1, asks for 1, and both arrive once and in order; the cell fails on the asking."
- Options, word for word as put:
  - (a) "Allow a request that names a message really sent, if it is answered and both arrive once and
    in order (my recommendation: it tests what the user gets)."
  - (b) "Send the messages one after the other's admission. Drawback: the cell sends them together on
    purpose, so a slow machine cannot refill the bucket (2 a second) before the third, which must be
    refused. Spacing them can make that refusal fail to come."
  - (c) "Keep it strict: nothing changes and a rare red gate stays."
- Decision: (a), by the orchestrating session under the maintainer's delegation of 22 December; the
  maintainer can change it. It is for the conformance cell `ordered-track-rate`, on its three carriers.
- Clarified by the same session, 2026-12-23: "a gap request is answered when a resend was committed, or
  when the sender skipped it because the original had arrived (proved by the receiver's confirmation,
  not by the sender's assumption). It must still fail when nothing was resent and nothing arrived, so
  keep one test for that. The receiver's once-and-in-order check stays."
- What the cell now claims: the sender admits no gap NACK about the track, or only ones that ask for
  sequences 1 and 2, with one admitted `committed`, a repair of the cell's type dispatched, and both
  sends that may be asked for ended `acknowledged` by the hop that asked; the receiver reads exactly
  three copies, at sequences 1, 2 and 3 in arrival order, and omits nothing. A request for a message
  never sent, a request with no repair, a skipped repair of a message nobody confirmed, a duplicate and
  a wrong order each fail it. Until now the cell did not read the arrivals' order.
- Why the repair's own commit is not claimed: when the original 1 arrives before the repair runs, its
  ACK has ended the message and the commit is `not-attempted`. An expired message and one without a
  route state the same, so the acknowledgement decides. It is asked after a committed resend too.
- Not proved by the cell: which message a repair was for, or that the request rather than a timer raised
  it. Over `ws` the acknowledgement is the WS server's, the hop that asked; that the receiving page got
  the message is that page's own claim.
- Reason, as the option gives it: it tests what the user gets.
- Evidence: 40 local runs on `main` and 40 on #1245, over `ws` on PostgreSQL, held 0 requests. Hosted,
  1 failure, at #1245's a0e7809b3, against 40 older jobs that passed, in an incomplete listing. That
  job's own cause is inferred, not observed.
- Evidence with the server made to hold message 1 until it had admitted 2, the real cell over `ws` in
  browsers. With a long hold (the resend arrives first) the old rule failed 2 of 2 at the job's own
  step, `sender-no-gap-nack`. With holds of 0, 20 and 60 ms (the original arrives first) a rule that
  asks for a committed repair failed 5 of 6, and this rule passed 9 of 9.
- Evidence with the receiving page made to hold message 1 the same way, over RTC, with holds of 0, 20
  and 60 ms: the page asked for 1 in every run. This rule passed 9 of 9 over `rtc` and 9 of 9 over
  `rtc-with-ws-fallback`; the old rule failed 3 of 3 on each, at `sender-no-gap-nack`. The hooks are
  not kept.
- Code and tests: `nackMissingFromSeq` and `nackMissingThroughSeq` on the `control-admission` event,
  `seq` on a received copy, `toAnsweredGapRequestCommands`
  (`conformance/alm/alm-conformance-repair-waits.ts`) and the cell;
  `packages/tests/shared-test/alm-conformance-ordered-track-rate-gap-request.test.ts` runs the cell's
  claims on each case.
- Source: the orchestrating session's question and answer of 2026-12-23; #1233, #1245.

### D1165

- Date: 2026-12-22
- Status: In force
- Other entries: D1152 (a second login in a second tab), whose browser run found this; D1135.
- Question: as the coordinating session relayed it from its question card: "When a user switches to
  another browser tab and comes back, Rallar has disconnected the page and it is no longer in its
  room. Is that acceptable for ALM 1.0?" The card gave the run's figures: disconnected in 13 of 13
  runs, 15 to 80 ms after hiding; the next operation connects in 0.2 to 0.9 s; the first room send
  after returning lost in 5 of 5 runs, and in 3 of 3 with no second login; joining the room again
  worked in 5 of 5.
- Options, word for word, in the order shown:
  - "State it, offer the part (Recommended)": "The limits page says what happens and what to do. Apps
    can use the shared part being built, documented as the standard way back, and choose when to
    rejoin. Nothing changes for apps that do not use it."
  - "Rejoin automatically": "Rallar itself reconnects and re-enters the room for every app on return.
    Needs its own design: which room, what if it is gone, and two windows taking turns. Not measured;
    delays 1.0."
  - "Stay connected while hidden": "The page would keep receiving in the background. Browsers slow
    down hidden pages, so the clock and message deadlines need a redesign. Not measured; delays 1.0."
  - "Only state it": "The limits page explains it; each app writes its own recovery."
- Decision: the maintainer, 2026-12-22, relayed by the coordinating session: "State it, offer the
  part (Recommended)". The entry stands under "Carriers" on the limits page. It names the shared part
  as the standard way back since #1246 merged (`205727a`).
- Reason, as the chosen option gives it: the option's own text above.
- Code and tests: `startRejoinAfterSuspension` in
  `packages/shared-web/browser/connection/server-clock/rejoin-after-suspension.ts`, built by #1246
  (D1158, which lists its tests). The run's scripts are not kept.
- Source: the maintainer's answer of 2026-12-22 to a question card of the coordinating session,
  relayed by it; #1240.

### D1247

- Date: 2026-12-23
- Status: In force
- Other entries: None
- Question: how is the games server (`relic.rallar.intactss.com`, `ar-eye.rallar.intactss.com`) updated? The game pages
  go live by themselves after a merge and the server only by hand over SSH, so the two drift apart: on 2026-12-23 the
  page of #1264 was live and nobody could submit a Relic plan until the server was updated.
- Options: none were put as a card. The implementing session weighed a games choice in `deploy-hetzner-controller.yml`
  against a workflow of its own.
- Decision: the maintainer, 2026-12-23, relayed by the coordinating session: "I think we should create github action for
  this". Shaped by the implementing session, not said by the maintainer: a workflow of its own, started by hand, that
  takes one full commit on `main`; the SSH setup, the script copy and the rollout call are actions it shares with the API's workflow; a
  key of its own; a concurrency group of its own.
- Reason, as the implementing session gives it: the API workflow's form has 21 inputs, nearly all of which do not concern the
  games, and its defaults roll the API out, so a forgotten choice would restart the wrong server. GitHub keeps one waiting run per
  concurrency group, so a shared group could drop a waiting API rollout, and the two hosts share no state.
- Database writes outside AppInbox: none.
- Second question, 2026-12-23, word for word: "The button for updating the games server is built (#1308) and in review.
  Should that server later also update itself after a merge? In the last two weeks, 64 of 132 merges changed code that
  it runs. An update stopped the games for 2 to 5 seconds in local tests, and a Relic match went on afterwards in 3 of 3
  runs. Of the live pages, only Relic Hunters uses this server."
- Its options, word for word:
  - "Yes, after the page (Recommended)": "The server updates itself right after the new page is live, when its code
    changed. Page and server then differ only for about as long as an update takes. Expect several short pauses on a
    busy day. It is built after the button has worked a few times by hand."
  - "Button only": "Nothing happens unless you press the button. You choose the moment, but it can be forgotten, and then
    Relic Hunters may stop working, as it did today."
  - "Yes, before the page": "The server updates first and the page follows. If the server update fails, the page isn't
    published either, so the two always match. But a problem on the games server then also holds back the Relic Hunters
    page."
  - "Only for Relic changes": "The server updates itself only when Relic's own rules or server change: 3 merges in two
    weeks. There are very few pauses, but fixes in the shared Rallar code reach this server only when you press the
    button."
- Its decision: the maintainer, 2026-12-23, relayed by the coordinating session: "Yes, after the page (Recommended)".
  The coordinating session adds the condition that the button has first worked at least twice by hand on the real server.
- Reason, as the chosen option gives it: the option's own text above.
- Code and tests: `.github/workflows/deploy-hetzner-games.yml`, `.github/actions/hetzner-ssh/action.yml`,
  `.github/actions/copy-hetzner-controller-scripts/action.yml`,
  `.github/actions/run-hetzner-controller-rollout/action.yml`,
  `packages/tests/hetzner/games-rollout-workflow.test.ts`.
- Source: the maintainer's words and the answer to a question card, both of 2026-12-23, relayed by the coordinating session. The id was given by it.

### D1172

- Date: 2026-12-22
- Status: In force
- Other entries: D1160, whose cards did not cover this case; D1159 (messages stuck behind a gap),
  whose work may change the waiting part.
- Question: as the coordinating session relayed it from its question card: "An ordered WebSocket
  message sent with a receipt is given up about 8 seconds after sending if every copy is lost. If the
  connection only recovers after that, the receiver never gets it. Is that acceptable for ALM 1.0?"
  The card gave the run's figures: missed in 24 of 24 runs; in 19 asked for after the end and not
  served; in the 12 runs where the sender stopped, the next message had not arrived after 12.5 s; not
  run: PostgreSQL, a real browser, the fallback.
- Options, word for word, in the order shown:
  - "State it as a limit (Recommended)": "The limits page says the sender is told and can send again,
    and that the receiver gets no notice. No code. Updated if the work on stuck messages changes the
    waiting part."
  - "Serve late requests": "The sender keeps the message after reporting it failed. An app that
    already sent it again could deliver it twice. Not designed or measured."
  - "Tell the receiver too": "A new notice about the missing message. May overlap with the work on
    stuck messages. Not designed or measured."
- Decision: the maintainer, 2026-12-22, relayed by the coordinating session: "State it as a limit
  (Recommended)". The entry stands under "Receipts" on the limits page.
- Reason, as the chosen option gives it: the option's own text above.
- Code and tests: none. The run is recorded in section 9 of
  `plans/active/alm-ws-ordered-hold-bound.md` on #1243.
- Source: the maintainer's answer of 2026-12-22 to a question card of the coordinating session,
  relayed by it; #1254.

### D1216

- Date: 2026-12-23
- Status: In force
- Other entries: D1179, the same wait over RTC; D1174, whose "about 7 s" is this wait; D1129, which stays in force; D1157, which asks a ruling for such an entry.
- Question: as the coordinating session relayed it from its question card: "An app sends ordered messages over WebSocket where a newer value replaces an older one. If the older one is replaced before it leaves the page, every recipient waits 6 to 10 seconds for it before showing the newer value. If the newer value lives only 5 seconds, it's lost: 32 of 32 times in the latest runs. With 30 seconds, 28 of 34 came late and the rest were replaced. The receiving app was told each time in the earlier runs (166 of 166); a sender that didn't ask for a receipt isn't told. None of our apps sends such messages today. Not run on PostgreSQL. Is this an accepted limit for 1.0?"
- Options, word for word, in the order shown:
  - "Yes, state it as a limit (Recommended)": "Nothing is built. The guide already says how to avoid it: send such values without an ordering key, let them live well over 10 seconds, or declare the topic 'outbox', where nothing was held back in 32 of 32 cases."
  - "Design a fix first": "A session works out how the newer value could say that nothing was owed before it, measures the size, and asks you again. It touches the browser sending code you paused in D1129. Size and effect are not measured."
- Decision: the maintainer, 2026-12-23, relayed by the coordinating session: "Yes, state it as a limit (Recommended)".
- Reason, as the chosen option gives it: the option's own text above.
- Code and tests: none changed; no test in the repository covers it. The limits entry "Over `ws` on a `live-only` topic" in `docs/rallar-alm-limits.md` holds the figures.
- Source: the maintainer's answer of 2026-12-23 to a question card of the coordinating session, relayed by it; the runs are described in #1254.

### D1217

- Date: 2026-12-23
- Status: In force
- Other entries: confirms D1129 and ruling 23, which is known only from #869's summary (D733); D1157, which asks a ruling for such an entry.
- Question: as the coordinating session relayed it from its question card: "If a page sends two ordered messages right after each other without waiting for the first, they can arrive in reverse order. On a page sending about 15 a second while the browser store cleans up: 22 of 2,700 pairs over rtc, 4 of 900 over rtc with fallback. Over WebSocket beside other traffic: 38 of 352. On a quieter page: 3 of 6,760. If the newer value replaces the older one, players can end up with the old value, or with neither, while the sender often reads success. If the app waits until the first message is accepted before sending the next, no pair was reversed. An earlier ruling promises no call order (ruling 23), and D1129 paused the sending work in the browser. Should both stand for 1.0?"
- Options, word for word, in the order shown:
  - "Yes, both stand (Recommended)": "Nothing is built. It becomes a stated limit, and the guide tells apps to wait for the first message to be accepted when order matters. Messages without an ordering key are not affected (0 of 2,480)."
  - "Promise the call order": "The browser must then keep two sends in the order they were called. That reopens D1129 for this fix and changes ruling 23. A session designs it and measures size and delay first; neither is known yet."
- Decision: the maintainer, 2026-12-23, relayed by the coordinating session: "Yes, both stand (Recommended)".
- Reason, as the chosen option gives it: the option's own text above.
- Code and tests: none changed; no test in the repository covers it. The limits entry "Two ordered sends of one page" in `docs/rallar-alm-limits.md` holds the figures; "The order of two sends" in `docs/rallar-api-reference.md` shows the wait.
- Source: the maintainer's answer of 2026-12-23 to a question card of the coordinating session, relayed by it; the runs are described in #1254.

### D1219

- Date: 2026-12-23
- Status: In force
- Other entries: D1141, whose close a cut-off process does not make.
- Question: as the coordinating session relayed it from its question card: "If a server process is cut off from the notices between servers (tested with RALLAR_DB_PUBSUB=disabled on it), it doesn't hear that a player logged out elsewhere. In the test, that player's connection stayed open for all 15 seconds it was watched. It still received a connection signal for the direct link between players, and one it sent was passed on, 1 and 10 seconds after the logout. In the worst case it stays open until the process stops; no other server-side close was found. The live server's processes use these notices. Should this be a stated limit for 1.0?"
- Options, word for word, in the order shown:
  - "Yes, state it as a limit (Recommended)": "Nothing is built. It only happens when several processes run and one of them doesn't get the notices. The guide says that every process needs them."
  - "Check the login regularly": "Each process checks by itself from time to time whether the logins of its open connections are still valid, and closes the rest. That adds database reads for every connection. A session designs and measures it first; the cost isn't known yet."
- Decision: the maintainer, 2026-12-23, relayed by the coordinating session: "Yes, state it as a limit (Recommended)".
- Reason, as the chosen option gives it: the option's own text above.
- Code and tests: none changed. The limits entry "A logout row that never reaches the process" in `docs/rallar-alm-limits.md`; "Trust and revocation" in `docs/rallar-alm-guide.md` says that every process needs the notices.
- Source: the maintainer's answer of 2026-12-23 to a question card of the coordinating session, relayed by it.

### D1220

- Date: 2026-12-23
- Status: In force
- Other entries: corrects card A of D1160, which says "An ordered message is repaired when the next one arrives": after a connection loss it mostly is not. D1160's ruling on that card, for messages without ordering, stands. D1129, which stays in force; D1176 and #1255, the fix for part of it.
- Question: as the coordinating session relayed it from its question card: "Ordered messages over WebSocket can be lost around a connection loss. One message per second, three runs each. Without a receipt, 42 of 45 sent during a 2-second outage and 93 of 93 sent during an 18-second outage never arrived, nor did almost everything sent just after it (17 of 17, 16 of 16). The sender isn't told. With receipts from all recipients: 4 of 45 and 93 of 93. The page sends its whole backlog at once, and by reading the code the server takes only 2 ordered messages a second per stream; that cause was not tested. An earlier card of mine (part of D1160) described this better than it is. #1255 should fix the short outage with receipts (0 of 47 lost in its trial). What should happen with the rest for 1.0?"
- Options, word for word, in the order shown:
  - "State it as a limit (Recommended)": "Nothing more is built besides #1255. The guide says: don't use ordered WebSocket messages for anything that must survive an outage; send without order, ask for receipts, and resend what is reported as failed. No production browser code sends ordered WebSocket messages today."
  - "Design a fix first": "A session tests the suspected cause and measures sending the backlog slowly and in order after reconnecting. It touches the sending code paused in D1129. It then asks you with figures; size isn't known yet."
- Decision: the maintainer, 2026-12-23, relayed by the coordinating session: "State it as a limit (Recommended)".
- Reason, as the chosen option gives it: the option's own text above.
- Checked after the answer, by reading `main` at `d17f12d9d`: the option's last sentence holds. Only the black-box test apps and recipes name an `orderingKey` on a browser's WS send. The server does send hop-ordered messages to pages (Relic's round transitions); these runs did not measure those.
- Code and tests: none changed. The limits entry "After a connection loss, a hop-ordered WebSocket track" in `docs/rallar-alm-limits.md`; "Ordering" in `docs/rallar-alm-guide.md`.
- Source: the maintainer's answer of 2026-12-23 to a question card of the coordinating session, relayed by it; the runs are in the description of #1243.

### D1222

- Date: 2026-12-23
- Status: In force
- Other entries: D1157, which asks a ruling for such an entry.
- Question: as the coordinating session relayed it from its question card: "When a page sends a WebSocket message with a receipt and hears nothing back, it sends up to four copies within 6 seconds. If the page crashes in the 1 to 2 milliseconds between two saves while resending, one of those copies is never sent. The message is then lost only if all the other copies are lost too. The page records the failure, but by the API description an app that has reloaded may not see it. This was tested with simulated crashes, not in a real browser. That moment is about 0.07 % of an 8-second wait for an answer. Should this be a stated limit for 1.0?"
- Options, word for word, in the order shown:
  - "Yes, state it as a limit (Recommended)": "Nothing is built. The limits page gets three corrections, because its present text describes this case wrongly."
  - "Fix it": "The two saves become one, or a restarted page sends the skipped copy. A session designs it first; the size isn't known, and it touches the resend code used by every WebSocket message with a receipt."
- Decision: the maintainer, 2026-12-23, relayed by the coordinating session: "Yes, state it as a limit (Recommended)".
- Reason, as the chosen option gives it: the option's own text above.
- The three corrections: the send ends at the usual time with one frame fewer, not one retry early; a re-plan that drops silently, named before as a cause, did not occur in 592 re-plans; the second commit failing without a crash is a cause that was not named.
- Code and tests: none changed; the runs were not kept. The limits entry "A receipted WS send's first-hop wait" in `docs/rallar-alm-limits.md` holds the figures.
- Source: the maintainer's answer of 2026-12-23 to a question card of the coordinating session, relayed by it.

### D1223

- Date: 2026-12-23
- Status: In force
- Other entries: D1157, which asks a ruling for such an entry.
- Question: as the coordinating session relayed it from its question card: "A message with the setting `local-checkpoint` is saved in the browser about once a second, and again when the page is hidden. If the page is frozen just after hiding and then closed by the phone or browser, a message still waiting to be sent can be lost. The app was told the message counts as saved (`admittedDurable: true`), although it wasn't yet, and the reopened page says nothing. In Chromium, with the page offline and frozen right after hiding, 18 of 20 were lost when it was hidden right after sending, 1 of 30 after a quarter of a second or more, and 0 of 20 after 3 seconds. A page that is only frozen loses nothing. It hasn't been run on a real phone, where the rates will differ. Should this be a stated limit for 1.0?"
- Options, word for word, in the order shown:
  - "Yes, state it as a limit (Recommended)": "Nothing is built. The guide says that `admittedDurable` doesn't mean "already saved" for this setting, and that messages which must survive should use `local-outbox`. By reading the code, that one saves first and then confirms; a short run checks this before the guide says it."
  - "Design a fix first": "A session tests whether the save can finish before the freeze, or whether the app can be told honestly that the message isn't saved yet. The size isn't known."
- Decision: the maintainer, 2026-12-23, relayed by the coordinating session: "Yes, state it as a limit (Recommended)".
- Reason, as the chosen option gives it: the option's own text above.
- The short run the card asked for, after the answer, same script in Chromium on the in-memory API, 20 tries each (not run on a phone or PostgreSQL): a `local-outbox` send whose page was frozen at once, before its handle read `admittedDurable: true`, was lost 20 of 20; frozen as soon as the handle read it, 0 of 20. So it does save first and then confirm, and the guide adds what the card did not say: wait for that confirmation. The coordinating session tells the maintainer so.
- Code and tests: none changed; the runs were not kept. The limits entry "A `local-checkpoint` send can be lost when its page is hidden" in `docs/rallar-alm-limits.md` holds the figures.
- Source: the maintainer's answer of 2026-12-23 to a question card of the coordinating session, relayed by it.

### D1228

- Date: 2026-12-23
- Status: In force
- Other entries: D1157, which asks a ruling for such an entry; item 22's ruling 5 of 2026-11-30, which accepts the same gap for a relay whose page unloads or crashes.
- Question: as the coordinating session relayed it from its question card: "A player who passes updates on to others loses only the connection to the server. Should the short gap this causes be a stated limit for 1.0? What happens: in rooms of five or more, players pass live updates on to each other. When one loses the server connection, the server takes them out and plans new connections. Until then, the players behind them miss live updates and are not told. In AR Eye Hunter, other players would seem to stand still for a moment. The next update after the gap carries the newest positions. Measured on yesterday's code, 8 runs, where 5 of 15 players lost their connection at once: 6 runs had missed updates, 109 in all, sent between about 1 and 3 seconds after the drop. Who can meet it: only AR Eye Hunter, which allows 16 players. The other three games allow 4, where nobody passes updates on. Not measured: just one player dropping, the game itself, or the code since this morning, where a player reconnects faster. You already accepted the same gap for a player whose page crashes, at 0.8 to 1.6 seconds."
- Options, in the order shown:
  - "Yes, state it as a limit (Recommended)": Nothing is built. The gap ends by itself, and the limits page gives these figures and what was not measured.
  - "Measure again first": The same runs on today's code, with one player dropping and with five. Then I ask you again.
  - "Design a fix": The room would keep using a player whose direct connections still work until the new plan is ready. Not designed yet, size unknown.
- Decision: the maintainer, 2026-12-23, relayed by the coordinating session: "Yes, state it as a limit (Recommended)".
- Reason, as the chosen option gives it: the option's own text above.
- What stands behind the card: the runs were on `28084e2e` or `683485b4`, both before #1262, by the session that made them. Room sizes, run on the planner with no delay measured and the director as source: in a room of 4 nobody is behind another player, in a room of 5 three are, in a room of 15 thirteen. That AR Eye Hunter's movement updates go this way, and the player limits of the four games, were read in code.
- Code and tests: none changed. The limits entry "A relay that only loses its API connection" in `docs/rallar-alm-limits.md` holds the figures.
- Source: the maintainer's answer of 2026-12-23 to a question card of the coordinating session, relayed by it.

### D1236

- Date: 2026-12-23
- Status: In force
- Other entries: amends D794, which made `ws` required; accepts, for `rtc` and `rtc-with-ws-fallback`, what D702's second condition asks and D1196 keeps for runs before the page change.
- Question: as the coordinating session relayed it from its question card: "Should the full ALM delivery tests be required before a merge for direct connections between players, and for direct connections with the server as backup? Today they are required only for the connection through the server. The other two already run on ready pull requests that can affect them, but nothing waits for them. You wanted to decide after #1237 had been through some runs: five have finished, all green. Since the test page became the production page, 24 runs on main have finished: direct failed 1, direct with backup 0. In 7 pull request runs neither failed. The one failure is a known fault that is not fixed: after a page reload, the connection formed too late (30 seconds). Green does not mean the ordering faults are gone: a faster page hides them."
- Options, in the order shown:
  - "Require both (Recommended)": Ten green runs in a row are there for both. The other half of your rule, a known cause for every failure, is not: at least three failures from before the page change have none, and one can no longer be looked up. You would accept those as they are. From then on, a failed required test may be re-run only once its cause is written down. The longest job takes 34 minutes, against 24 for the longest one measured in the gate today. A false stop costs 16 to 34 minutes plus the wait for a machine.
  - "Require only the backup one": Direct with the server as backup becomes required: no failure in 31 runs, 34 minutes. It also has old failures without a known cause, which you would accept. Direct alone stays observed until the reload fault is fixed. The point in the 1.0 plan stays open for direct.
  - "Keep both observed": Nothing changes and no pull request waits longer. A fault in direct connections is then seen only after the merge or if someone reads the result. The point in the 1.0 plan stays open for both.
- Decision: the maintainer, 2026-12-23, relayed by the coordinating session: "Require both (Recommended)".
- Reason, as the chosen option gives it: the option's own text above.
- What it accepts: the failures of both carriers from before the production page that have no known cause stand as they are. Known when asked: `hand-over-left-out` in run 48685049090, whose events are gone, and one `hand-over-mid-stream` in run 51235832324, both over the fallback; one `checkpoint-recovery` in run 48823651055 over `rtc`. Many older `rtc` reds of `buffered-track-drains` and `relayed-gap-renewal` are matched to their cause by the cell's name, not by their events.
- After the ruling: the question's figures were true when it was asked. Minutes later run 51336451332 (`a5148bdd0`), already under way then, finished red over the fallback: `edge-order-reload` waited in vain to see the room head, which the reloaded page had already applied (`sender-reload-head-applied`). The cause was read from the run's events the same day: a race in the lane's own wait, which starts reading after the update it waits for, not a fault of the product. On the production page that makes 25 finished `main` runs, `rtc` red in 1 and the fallback red in 1, with `rtc` at 21 green in a row and the fallback at none.
- What it adds: a failed job of the required full scope is re-run only once the failure's cause is written down. How "written down" is read was not asked; the coordinating session decided it under its delegation, 2026-12-23: the pull request's description states the run's number, what was read in its events, and the cause or the matching ledger entry; "not known" does not allow a re-run by itself; one re-run per red; the ledger entry follows in the same pull request's next push, or in the next plan update at the latest.
- Chosen by the sessions that built it, not asked: the fallback runs as two legs split by family, as D735 and D736 split `rtc` and `ws`, so the longest leg is about 22 minutes by estimate and not 34; and the observation workflow starts on no pull request, because the gate runs all it ran there.
- What stands behind the card: the run counts are from the results of the lane's jobs and their logs. The ledger command could not finish where they were counted, because the network there refuses some of GitHub's artifact hosts.
- Code and tests: `.github/workflows/release-gate.yml` (`alm-full`), `.github/workflows/alm-conformance-observation.yml`, `packages/tests/repo/alm-observation-workflow.test.ts`.
- Source: the maintainer's answer of 2026-12-23 to a question card of the coordinating session, relayed by it.

### D1241

- Date: 2026-12-23
- Status: In force; documents only, ordered by the coordinating session. No question was put to the maintainer, who can change it.
- Question: over `ws`, an application that states its own `seq` and goes on past a send its track's rate refused stops its stream, untold. The API reference said to send the refused one again with the same `seq`, and not what happens otherwise. What do the documents say?
- Options: none were listed.
- Decision: the API reference, the guide and the limits page warn of it. No code changes.
- Reason: found while the evidence of #1298 was collected; it needs no outage and no loss.
- Evidence: #1298, item A2, runs of 2026-12-23 at `a5148bdd0`. In the stored track the server stood at 3, held 6 to 20 and asked for 4 to 5 eighteen times. A send that skips numbers states no predecessor (`isALOutboundSequenceSkippingHead` in `packages/shared/alm/outbound/admission/sequencing/to-al-outbound-origin-ordering.ts`), so the server keeps its own gap rule.
- Database writes outside AppInbox: none.
- Source: the coordinating session's message of 2026-12-23, which gave the id; #1298.

### D1242

- Date: 2026-12-23
- Status: In force; documents only, ordered by the coordinating session. No question was put to the maintainer, who can change it.
- Other entries: D1221, whose limit it completes for `ws`.
- Question: over `ws`, does a `receiver` receipt that reads `acknowledged` cover a member who was away, and is that member told?
- Options: none were listed.
- Decision: the guide and the limits page say that it covers only the members present when the message was admitted, also where that is nobody but the sender, and that over `ws` the returning application was told `gave-up`. No code changes.
- Reason: D1221's runs were over `rtc`, where the returning application is told nothing; the limits page said `ws` was not run.
- Evidence: #1298, item B3, 4 runs of 4 at `a5148bdd0`, the receiver out for 5 s. Read in the database: the audience stored with messages 7, 13 and 14 names both sessions; with 8, 10 and 12, which the receiver never got, the sender's alone. With a receipt the server kept a receipt record for the first three, expecting the receiver, and none for the others. The receiver was told `gave-up` for 8 to 12.
- Database writes outside AppInbox: none.
- Source: the coordinating session's message of 2026-12-23, which gave the id; #1298.

### D1179

- Date: 2026-12-22
- Status: In force
- Other entries: answers the leftover of R7 put on "Measure first" the same day (section 1 of
  `plans/active/alm-v1-production-readiness.md`); D795; D1129 (no production page opens such a stream).
- Question: as the coordinating session relayed it from its question card: "On an ordered
  peer-to-peer (RTC) stream where newer values replace older ones, a player can wait 7 to 10 seconds
  for a message that was never sent to them. What should ALM 1.0 do? Measured in real Chrome with
  three pages. It was rare on an idle machine (1 of 800) and common on a busy one (39 of 120). If
  messages live only 5 seconds, the newer value is lost completely (0 of 16 arrived). No production
  page uses such a stream today. The current text on the limits page is wrong in two places: it says
  no value is lost, and that it only happens when people join or leave. A trial fix exists (5 files).
  It removed the kind that came up by itself: with the sender's processor slowed 4 times, 12 of 200
  before and 0 of 200 after. It does not help when only one player's connection is stuck. Not run:
  rooms of 5 or more, and PostgreSQL."
- Options, word for word, in the order shown:
  - "State it as a limit (Recommended)": "The two wrong statements are corrected, and apps are advised
    to let such messages live well over 10 seconds. The trial fix is kept in the backlog for when an
    app first needs it."
  - "Build the trial fix now": "Removes the common kind, but a limit remains for the stuck-connection
    kind. It stores one more kind of position in the browser and goes 1 byte over the browser size
    limit."
  - "Design a full fix": "Must also change how copies are counted in small rooms. Not designed or
    measured."
- Decision: the maintainer, 2026-12-22, relayed by the coordinating session: "State it as a limit
  (Recommended)".
- Reason, as the chosen option gives it: the option's own text above.
- For whoever builds the fix, from the scratch runs of 2026-12-22 on `8da451b42`, not kept:
  - The fix the backlog named, reading the replaced message at the recipient's recorded sequence when
    the later message is admitted, changes nothing on the RTC mesh fixture (5 of 6 cases failed in
    each of five receipt modes, as on `main`). A replaced send ends `COMPLETED`, as a sent one does.
  - The trial acts one message earlier, at the admission that leaves the recipient out. For each
    left-out recipient whose copy no carrier took, the same commit ends that send and sets the
    recipient's position back to its last sent sequence, or deletes it. 5 files under
    `packages/shared/alm/outbound/admission/`, 116 lines added and 24 removed.
  - Its cost at the store port, the same on memory, IndexedDB and PostgreSQL 16: one read more for
    each left-out recipient, once, and the writes above. An ordinary send costs the same.
  - The write: the recipient's `sent-position` row and the completion of its waiting send, in the
    admission's own transaction. Read, not run: only a browser's RTC sender reaches it. A server
    caller would write it outside AppInbox, which needs its own answer first.
  - In Chromium, recipients that waited, before and after: no recipient's copy had left, 32 of 32 and
    0 of 32; one recipient's copy alone stuck, in a small room, 44 of 44 and 40 of 40; the same in a
    tree, 36 of 36 and 19 of 32; a copy in flight that comes back unsent, 24 of 24 and 24 of 24.
  - Why a small room is not cured: every member is linked to every other, so
    `toRtcServedRecipientPeerIds` counts another recipient's copy as serving the stuck one too.
  - `browser/rallar.ts` came to 388,096 brotli bytes, one over its budget. Repository tests in
    `packages/tests/shared/alm`, `multicast` and `services`: 7,168 passed, and one that builds the
    changed input needed its new required field.
- Code and tests: none.
- Source: the maintainer's answer of 2026-12-22 to a question card of the coordinating session,
  relayed by it; #1254.

### D1169

- Date: 2026-12-22
- Status: In force
- Other entries: D134 (moved Relic Hunters' command from `local-outbox` to `local-checkpoint`; stands),
  D1143 (what "runs in a game" means), D1170 (`local-inbox`).
- Question: "The storage mode `local-outbox` saves each message in the sender's browser before
  sending, so it survives a page reload. No game uses it. Your rule is that every ALM 1.0 mode runs in
  a real game. What should happen with it?"
- Options, word for word, in the order shown:
  - "Preview, find the cause (Recommended)": "Not a 1.0 mode: the guide and limits page call it a
    preview. A session finds out why saving takes 8 seconds, evidence only; it can be promoted when
    that is explained and a game needs it."
  - "Preview only": "Same, but the 8 seconds are not investigated now."
  - "Keep it in 1.0": "The delay must be explained and fixed first, then a game must use it:
    Dropworks for unsent drawings, estimated at more than 150 lines, or Relic Hunters, which would
    reverse D134. Delays 1.0."
- Decision: the maintainer, 2026-12-22, relayed by the coordinating session: "Preview, find the cause
  (Recommended)".
- Reason, as the chosen option gives it: the option's own text above.
- Evidence put with the question: a trial, since reverted, with Relic Hunters' command on
  `local-outbox` against the real Relic server, in headless Chromium on 4 cores with no GPU. The whole
  two-player case failed 4 of 4, where it passed 3 of 3 on `local-checkpoint`; the mid-round joiner
  case failed 2 of 2, where it passed 1 of 1. Admission took 8.5 s and 8.8 s in the two commands
  logged, against 35 to 499 ms in 14 on `local-checkpoint`, and both commands expired at their 30 s
  deadline. The cause, and the time on a machine with a GPU, were not known.
- Found by the investigation, 2026-12-22, evidence only: the time is the page's main thread, blocked
  about 0.4 s a frame by the scene's software drawing (a synchronous read-back of the WebGL canvas).
  An admission waits for a chain of IndexedDB results that can arrive only between frames. Same
  machine, WS carrier admission on the page's own clock: 6.3 to 11.6 s with both pages drawing (11
  sends, all expired); 9 to 136 ms with neither drawing and 19 to 92 ms at 1/16 resolution (9 sends
  each, all acknowledged); 11 to 131 ms with only the other page drawing, which rules out general
  machine load. `local-inbox` behaves as `local-outbox`: 7.5 to 10.9 s, 6 of 6 expired. IndexedDB
  itself took about 1 ms a transaction, and no lock, retry or lease wait was seen. The evidence times
  above come from two bounds of the server clock and read up to about 0.5 s too long. Not established:
  the time with a GPU, and why 8 of the 11 expired commands never got a send attempt.
- Code and tests: none. The texts are the [developer guide](../../rallar-alm-guide.md) and the
  [limits page](../../rallar-alm-limits.md).
- Source: the maintainer's answer of 2026-12-22 to a question card of the coordinating session,
  relayed by it; #1235.

### D1248

- Date: 2026-12-23
- Status: In force. Decided by the coordinating session under delegation, not by the maintainer.
- Other entries: amends D469 and D470, the wait of a value on a scheduled lane; D986 set the 100 ms.
  D1169 found the same slow IndexedDB answers behind another wait.
- Question: an AR Eye Hunter guest gets the host's position frame, which also carries the host's points, about every
  6 s when the host's page is slow, where D986 sets 100 ms. What waits, and what should change?
- Cause: a value on a paced (`live`) channel whose lane is already scheduled left only at a queue-engine round, and a
  round ends once every task has answered whether it has work. The inbound lanes answer from IndexedDB with several
  reads one after the other, and each result waits for a free moment on the page. With a main thread busy for about
  250 ms at a time one answer took about 3 s, and a round usually asked twice. The game staged 7 to 8 values a second
  meanwhile, and newer ones replaced the unsent. Handing a value to the carrier took 4 to 6 ms.
- What it is not: a count of drawn frames, or the network. Two players on one machine, software drawing, 30 s a run,
  the median time between the host's sends:

  | Host page                                       | Turns a second | Time between sends |
  | ----------------------------------------------- | -------------- | ------------------ |
  | normal drawing, 3 runs                          | 3.8 to 4.0     | 5.7, 6.2, 6.4 s    |
  | nothing drawn, 240 ms of other work each turn   | 4.0            | 6.2 s              |
  | nothing drawn, 4 turns a second, otherwise idle | 3.9            | 0.13 s             |
  | nothing drawn                                   | 59             | 0.101 s            |

- Options:
  - A: a value staged past its lane's boundary opens the send itself, as one on an idle lane does. 0.25 to 0.27 s in
    three runs of a prototype.
  - B: the stage keeps a timer of its own. 0.46 s in one run; it would also cover the last value of a stream.
  - C: the inbound lanes remember an answer for 3 s. 3.0 s in one run, and the lane's code says no answer may stand.
  - D: the inbound answer needs fewer reads. Not tried; larger, and only wanted if other messages wait for it too. They
    did not in the three games measured: with the host and the guest kept busy for 240 ms a turn, the messages Grumpy Town, Dropworks and AR Eye send
    outside the paced channel left a median 2 to 13 ms after the game asked, and an acknowledgement 6 to 15 ms after what
    it answers. A lost AR Eye intent was sent again after a median 2.9 s, against 2.4 s on a page that was not kept busy.
    Relic Hunters, which sends commands with `local-checkpoint`, was not measured.
  - E: the engine runs a task that falls due while a round is open. Not tried; it would cover the last value too, but it
    changes the scheduling of every queue in the browser and on the server.
- Decision: A. The cadence still holds and one pass runs at a time; of the passes a staging opens, at most one waits
  behind it.
- As built, normal drawing, 2 runs: 0.29 and 0.28 s between sends, 0.31 and 0.30 s between arrivals at the guest, at
  3.5 turns a second. With nothing drawn, 0.101 s as before.
- As built, on top of #1288: the host's score goes from 191 to 200 about 1.1 s before the host reloads (the case of D1245, an entry
  #1288 adds).
  With the change the guest had 200 after 0.44, 0.48 and 0.59 s in three runs. With the old wait 200 never came in two of three
  runs, so the match ended at 191, and took 1.39 s in the third.
- Limit: a value with none staged after it past the boundary, a stream's last one or one the drain budget deferred, still
  waits for the round. A live value lives 1 s by default, so on such a page it usually ends `expired` and is never sent.
- Found beside it, not changed here: a round's second ask skips a task that ran in its first and has finished since,
  because `runRound` in `packages/shared/resilience/ComputeAsyncTask.ts` checks a task's concurrency limit before it
  drops the finished ones. So a due lane waits for two asks instead of one.
- Limit: a page cannot send faster than it runs, about once a turn.
- Who it reaches: every `live` channel. AR Eye's director frame is the only one in the games.
- Code and tests: `packages/shared/alm/outbound/publication/al-outbound-publication-stage.ts`,
  `packages/tests/shared/alm/outbound/publication/al-outbound-publication-stage.test.ts`.
- Source: the coordinating session, 2026-12-23, which gave the id; first seen by the session of #1288.

### D1170

- Date: 2026-12-22
- Status: In force
- Other entries: D1169 (`local-outbox`), D1143.
- Question: "And the storage mode `local-inbox`, which also saves each message in the receiver's
  browser: should it be a preview as well?"
- Options, word for word, in the order shown:
  - "Preview too (Recommended)": "Same as `local-outbox`: named a preview in the guide and on the
    limits page, and covered by the same investigation of the delay."
  - "Keep it in 1.0": "A game must use it first, for example AR Eye Hunter's match result on its own
    channel, estimated at more than 100 lines, after the delay is explained. Delays 1.0."
- Decision: the maintainer, 2026-12-22, relayed by the coordinating session: "Preview too
  (Recommended)".
- Reason, as the chosen option gives it: the option's own text above.
- Evidence put with the question: read only; `local-inbox` was not run.
- Code and tests: none; the guide and the limits page as in D1169.
- Source: the maintainer's answer of 2026-12-22 to a question card of the coordinating session,
  relayed by it; #1235.

### D1141

- Date: 2026-12-22
- Status: In force
- Question: four, each as the coordinating session showed it on a question card. First: "Logout on
  main today: a client that ignores the logout frame keeps receiving live frames and can still send
  signals that get relayed (test with a real API process fails 3 of 3). Both fixes were prototyped
  and turn the three tests green with no new database write. What should the server do with a
  logged-out session's open sockets?" Second, on the same day, about the first answer's hook:
  "Logout (#1234): on the API process that served the logout, how should the immediate stop you
  ruled work? Evidence: several send paths (clock replies, ACK/NACK controls, ordering reports,
  topology replay, durable room rows planned earlier) reach an open socket without checking the
  session's authorisation, read in code; a real process showed the logout row completes at once
  with no retries when the session has no socket there; no client code reads the logout frame, and
  its payload is what the close itself carries." Third, on the same day: "Logout (#1234): after the
  server closes a logged-out session's socket, the page keeps showing the user as logged in until
  its next session heartbeat is refused: 47 s and 50 s in two real-browser runs; then it shows the
  login form. It only happens when the session is logged out from outside that browser (raw HTTP or
  another device with the same token); in four two-tab runs the other tab stopped within 40 ms by
  itself. In that window the socket is closed, reconnect is off, and any HTTP call gets 401 and ends
  the session sooner. Should the page end its session at the close?"
  Fourth, on the same day: "Logout (#1234): a logged-out session's socket on another API process
  closes only when that process's work queue is next handled. When the serving process is idle that
  is 3.0 to 6.2 s after the logout's 200 (median 3.4 s, 20 logouts), and meanwhile RTC signals still
  reach and leave that socket (3 of 3 each way). Should the auth handler wake the queue after its
  commit, as the group-state and client-state handlers already do? A 4-line prototype brought the
  idle delay to 28 to 45 ms (median 33 ms, 14 logouts). It writes no row. It also wakes on every
  login and ticket: about 8 % more database transactions in a login burst; throughput and p95
  differences were inside the run-to-run spread on a loaded machine, so a cost of up to about 10 %
  on ticket bursts is neither shown nor excluded."
- Options: for the first question, four, in the order shown. "Server closes, plus hook
  (Recommended)": the server stops delivering and closes the session's sockets when the logout
  frame is written (41 production lines, prototyped), plus an immediate in-memory stop on the
  process that served the logout, which closes the 59 ms to 6.5 s gap after the HTTP 200 there; the
  hook is read, not prototyped; a peer process still waits for the frame. "Server closes, no hook":
  the gap stated as a limit. "Stop delivery, client closes": the server refuses delivery to and
  from a logged-out socket but leaves it open. "State as a limit". The first question's options
  are recorded as the coordinating session relayed them: the labels are the card's, and the text
  after each label is its account of the card, not a quotation. For the second question, two, each
  quoted as shown.
  "Close at once (Recommended)": "The serving process closes the session's sockets right after the
  logout commits, with close code 1000 'auth-logout'. One mechanism, stops every send path, no new
  state, and the socket cannot get stuck open. A client there gets the close but never the logout
  frame; a client on a peer process still gets frame then close." "Mute, close at the frame": "The
  serving process refuses delivery to and from the socket and closes when the logout frame is
  written, so every client sees frame then close. Needs new registry state; the send paths listed
  still reach the socket until then; if the logout row is never delivered the socket stays open and
  mute." For the third question, two, each quoted as shown. "Leave it, state it as a limit
  (Recommended)": "The limits page says a page logged out from elsewhere shows the login form at
  its next refused heartbeat, up to about 50 s later. No change to the session code #1222 just
  merged." "End the session at the close": "The page ends its session as 'unauthorized' when it
  receives the auth-logout close. Read from code only, not prototyped: a new branch in the session
  connection lifecycle and a callback into the auth lifecycle; clearing the shared stored session
  stops sibling tabs as 'replaced'. Built test first, in #1234 or its own pull request."
  For the fourth question, three, each quoted as shown. "Add it in #1234 (Recommended)": "Built test
  first before #1234 goes to the gate. The stated limit shrinks from seconds to tens of
  milliseconds. It does not help a process cut off from the cluster channel. Not measured: a cluster
  under burst, logout bursts." "Its own pull request": "#1234 goes to the gate now with the delay of
  up to about 6 s stated as a limit; the wake follows separately, with room for a measurement on a
  quiet machine." "Leave it": "No wake. The delay stays on the limits page as measured."
- Decision: the maintainer, 2026-12-22, by their own pick on each card, relayed by the coordinating
  session: "Server closes, plus hook (Recommended)", then "Close at once (Recommended)", then "Leave it,
  state it as a limit (Recommended)", then "Add it in #1234 (Recommended)". Worded by
  the implementing session, not said by the maintainer: a process that handles a session's
  `auth.session.logout` row closes the socket it holds for that session with `1000 'auth-logout'`
  after its attempt to write the frame, whether or not the frame was written, and also when the
  socket is a later one of the same session, which gets no frame; the process that served the logout closes the
  session's socket with the same code and reason as soon as the AppInbox result of the logout is
  in hand, without waiting for the frame, so a client connected there receives the close and no
  logout frame. Neither close writes to the database beyond what every socket close already
  enqueues through AppInbox.
  Also worded by the implementing session, the mechanism behind the fourth question: the queue in
  question is that of the process whose worker runs the logout, not of the process that holds the
  socket. The logout's transaction stores the session's `WS_OUTBOX` row, and nothing told that
  process's outbound worker, which may answer "no work" from memory for up to 3 s
  (`AL_WORK_READINESS_MEMORY_MS`), and after that the read still waits for the engine's next round,
  up to about 3.6 s apart when idle (`INBOX_OUTBOX_ENGINE_MAX_IDLE_MS` and its jitter); together
  they cover the measured 3.0 to 6.2 s. The auth handler now wakes the queue after the commit, and
  only when the commit stored that row. This is narrower than the prototype the question describes:
  a login, a ticket and a logout of a session that is already gone store no outbound row, so they
  make no further wake, and the cost measured for them does not arise.
- Reason, as the question or the chosen option gives it: the four questions' own text and the picked
  options' text above.
- Code and tests: `packages/shared/websocket/is-session-invalidation-close.ts`
  (`SESSION_INVALIDATION_CLOSE`, `isSessionInvalidationClose`),
  `packages/shared/services/ws-queue-box-server/ws-queue-box-server-live-delivery.ts`
  (`sendToTargetsWithResult`, `closeLoggedOutSessionSocket`),
  `packages/shared/services/ws-queue-box-server/ws-queue-box-server-service.ts`
  (`writePreparedRecipient`), `packages/shared/websocket/ws-client-reconnect.ts`,
  `apps/api-v1/src/routes/auth/register-auth-credential-mutation-routes.ts`,
  `packages/shared-server/rallar-system/auth/inbox/auth-inbox-handler.ts` (`completeAuthMutation`);
  `packages/tests/shared-server/rallar-system/auth/auth-logout-cluster-delivery.test.ts`,
  `apps/api-v1/test/runtime/auth-logout-live-delivery.test.ts`,
  `apps/api-v1/test/config-route-auth-logout.test.ts`,
  `apps/api-v1/test/composition/create-api-v1-route-installers.test.ts`,
  `packages/shared-test/black-box-runner/cluster-proofs/api-v1-auth-logout-cluster-proof.mts`.
- Source: the maintainer, 2026-12-22, by four question cards of the coordinating session, relayed
  by it; #1234. The id was given by the coordinating session.

### D1180

- Date: 2026-12-22
- Status: In force
- Other entries: answers R18 of `plans/active/alm-v1-production-readiness.md`, whose probe question 3 of that
  plan's table asked to repeat; D1157, which asks a ruling for such an entry; D1173, whose design holds the figures.
- Question: as the coordinating session relayed it from its question card: "Is this overload limit acceptable for ALM 1.0? The limits page says that under load, some messages to an ordered stream stop being retried and are never delivered. It has never been ruled on. It has now been measured again. At the load written on the page (five senders, 2 messages a second each, slow database), it no longer happens: in 9 of 9 runs since fix #885, no message was left behind. Before that fix it happened in 3 of 5 runs. It can still happen in heavy overload with the server's own rate limit switched off: at 10 messages a second on one stream, 107 of 180 and 133 of 184 delayed messages were never delivered. With the rate limit on, as it is by default, 3 messages were delayed and all 3 arrived. The messages expired before the server had caught up. In the earlier runs where this happened, none of the senders got a receipt for a lost message."
- Options, word for word, in the order shown:
  - "Accept, with new figures (Recommended)": "The limits page is corrected: not seen at normal load, possible only in heavy overload with the rate limit switched off. No code."
  - "Investigate further": "Look for a fix for the case with the rate limit switched off. Not designed or sized."
- Decision: the maintainer, 2026-12-22, relayed by the coordinating session: "Accept, with new figures (Recommended)".
- Reason, as the chosen option gives it: the option's own text above.
- Note: of the 107 and 133 rows the question calls never delivered, 27 and 49 had been admitted; the limits entry says
  so. That entry counts four runs on `main` since #885; the question counts nine, and the list of the nine was not read here.
- Code and tests: none changed. The limits entry marked R18 in `docs/rallar-alm-limits.md`.
- Source: the maintainer's answer of 2026-12-22 to a question card of the coordinating session, relayed by it; #1243.

### D1183

- Date: 2026-12-22
- Status: In force; amended by D1207
- Question: "AR Eye Hunter: after a guest reloads the page, the host can't start a match for a
  while. Shall I have it fixed in its own small pull request? The host clicks Start as soon as the
  room shows the guest is back. On main, that first click was refused in 6 of 6 browser runs. In 3
  of them a second click worked, 18 to 20 seconds after the first. In the other 3, six clicks over
  about 80 seconds all failed. The cause: a reload removes the guest from the arena, and only the
  guest's next position update puts them back. The stuck-channel fix (#1248) ends the permanent
  case, but the first click was still refused in 5 of 5 runs. With a trial fix on main, the first
  click worked in 6 of 6 runs, within 0.9 to 1.7 seconds. It changes one function in the game and
  writes nothing to the database. Not checked yet: that a reloaded player always starts from zero
  points, and the final standings of such a match."
- Options, word for word, in the order shown:
  - "Fix it in its own PR (Recommended)": "Start accepts a player who is ready and present in the
    room, even before their first position arrives. They begin with zero points. The two unchecked
    points are tested first."
  - "Keep the player in the arena": "The guest stays in the arena while reloading. This also needs a
    change to how position updates are numbered. Not tried."
  - "Only rely on #1248": "No extra change. The host's first click after a guest's reload still
    fails, and a second one works after about 18 seconds."
- Decision: the maintainer, 2026-12-22, relayed by the coordinating session: "Fix it in its own PR
  (Recommended)".
- Reason, as the chosen option gives it: the option's own text above.
- Amended 2026-12-22 by the coordinating session, under the maintainer's delegation: the player's
  first pose in the match sets the score, kills and deaths they are measured from. They still begin
  with zero points in the match. Until that pose the match marks them as awaiting it, and a player
  who never sends one finishes with zero.
- Reason for the amendment: a reloaded page counts from zero, but a page that left the arena without
  reloading keeps its totals. With #1246 a hidden tab returns that way: in 2 of 2 browser runs a
  guest who scored nothing was credited with 1,400 old points and the win. Points earned between the
  start and the first accepted pose did not count (changed on 2026-12-23, below).
- Amended 2026-12-23 by the coordinating session, under the same delegation: the first pose no
  longer sets the start values. While the running match awaits them, the player's page adds its
  totals of the last 30 seconds to its position messages, each with its age, and the host takes the
  totals from the match start by its own clock. Points earned before the first accepted pose count.
  A player whose page never states them finishes with zero. Only the host receives the totals.
- Known limits of that amendment: a page remembers 30 seconds of scoring, and a longer gap counts
  from the oldest totals it still has. The ages count from the sending, so points earned within the
  message's delay before the start are credited too. A kill the host accepts just as the page
  pauses reaches the page's totals on its return, so it can count in the match (read, not run). If
  the host changes while a player is awaited, a difference between the two hosts' clocks shifts the
  start by as much, as it already shifts the match's end.
- Reason for that amendment: with the first pose as the start value and #1248 merged, a reloaded
  guest who scored about 3 seconds after the start finished with zero in 6 of 12 browser rounds.
  The page does not work out the start itself: it restamps snapshots with its own clock and can
  learn of the match from a message without a send time, and the clocks of two devices can differ.
- Only a player the arena did not hold at the start carries the mark (`ArenaMatchAwaitedBaseline`). A
  field on every entry would change the tournament match that `decodeTournamentArenaCheckpoint`
  compares exactly with a stored one. A page of an earlier version ignores the mark and, as host,
  measures such a player from zero.
- Code and tests: `startPreparedArenaMatch` in `packages/ar-eye-hunter/arena-rematch.ts`,
  `setAwaitedMatchBaseline` in `packages/ar-eye-hunter/arena-match.ts` and its call in
  `upsertPlayerPose`; `apps/ar-eye-hunter-v1/src/game/scene/arena-recent-totals-recorder.ts` and
  `publishLocalPose` in `arena-scene-step.ts` beside it;
  `packages/tests/ar-eye-hunter-v1/arena-rematch.test.ts` and `arena-frame-publication.test.ts`.
- Source: the maintainer's answer of 2026-12-22 to a question card of the coordinating session,
  relayed by it; the amendments, that session's messages of 2026-12-22 and 2026-12-23.

### D1208

- Date: 2026-12-23
- Status: In force; amended by D1207
- Question: found by the session of #1264 and passed on by the coordinating session: when AR Eye
  Hunter's director reloads the page in the middle of a match, the match goes on, but their score is
  0 (191 to 0, 108 to 0). Measured afterwards for a guest: 191 points, a reload, 40 more points. The
  result was 40, 0 and 0 in three browser runs on `main`, and 40 in each of three with D1183 and
  #1248.
- Decision: the coordinating session, 2026-12-23, under the maintainer's delegation: a player who
  returns to the same match keeps their score.
- How: while a match runs, the page keeps its totals of the last 30 seconds (D1183) in the tab's
  `sessionStorage`, with the match id, the room id and the player session id. A page reloaded in
  that room counts on from the last score from its first frame, before it knows the match: in the
  first version it waited for the match, stated 0 until then, and a match that ended in between
  kept the 0 (one of 18 browser runs). From there it counts as a page that never reloaded, and the
  next match measures it from its count at that start. The totals keep their times, so a match that
  still awaits the player's start values gets the ones from its start. Kills and deaths come from
  the director's arena, which can still hold the player from before the reload, so the higher count
  holds and nothing is added. The entry is removed when the page sees its match end while the
  player plays, not while they watch. A refused storage or an unreadable entry means that nothing
  is kept.
- Reason: a scene counts from zero, and only the page knows whether its count is new. The first
  design kept the totals of a player who left in the arena, where the returning page cannot tell
  whether the entry it reads already includes its own points, and a field there would reach the
  tournament server's strict decoder. The coordinating session agreed to the change the same day.
- Known limits: closing the tab loses the score, and so does a match in another room before the
  player returns. Points scored on the new page before it learns of the match are lost if it
  reloads again within those seconds. A kill or death that the director accepts between the reload
  and the page's first statement of its totals is lost. A player whose page is still loading when
  the match ends is not in the director's arena; D1245 keeps their score. A page that never saw its
  match end keeps the entry, and the player counts on from it when they next enter that room in the
  same session. That gives a wrong result in one case, found in review and not seen in a browser:
  every page that held the arena is gone, a director without it starts a new match, and the player
  comes back only after that start. The new match has no start values for them, so the old points
  count in it. A rematch is safe, as it leaves out a player it did not measure. If a duplicated tab
  earns points and the player goes back to the first tab, the first tab's total counts.
- Code and tests: `ArenaMatchTotals` in
  `apps/ar-eye-hunter-v1/src/game/scene/arena-match-totals.ts`, `ArenaRecentTotalsRecorder` in
  `arena-recent-totals-recorder.ts` and `recordLocalTotals` in `arena-scene-step.ts` beside it;
  `packages/tests/ar-eye-hunter-v1/arena-frame-publication.test.ts`.
- Source: messages of the coordinating session of 2026-12-23.

### D1245

- Date: 2026-12-23
- Status: In force; amended by D1207
- Question: put to the maintainer by the coordinating session: "AR Eye Hunter: what should happen
  to the score of a player whose page is reloading when the match ends?" Options: "Keep it for 20 s
  (Recommended): Every page remembers the score of a removed player for 20 s, and the standings use
  it if the match ends in that time. No server or message change. It has its own pull request. It
  also changes a rule: someone who leaves on purpose in the last 20 s keeps their score too, and
  can win. Not built yet; a change of host is still to be tested."; "Keep it for the whole match:
  The same, without the 20 s. Simpler, but anyone who leaves at any time in the match keeps their
  score and can win."; "State it as a limit: Nothing is built. A player who reloads in about the
  last 10 s of a match usually ends with 0, and the documents say so."
- Decision: the maintainer, 2026-12-23: "Keep it for 20 s (Recommended)".
- Measured before, in browser runs on one machine: a guest with 191 points who reloaded 2.5 to 7 s
  before the end got 0 in 7 of 7 runs, about 10 s before it in 2 of 8, and 9 to 13 s before it
  under load in 4 of 4. The director's arena held the player again 6.5 to 14.2 s after the reload.
- How: the scene of every playing page remembers each player as the room's arena last held them.
  The director's scene ends the match with the scores of those whose last pose came at most 20 s
  before the end and who are not back. They count as players who are present do, so their start
  values apply. They stay out of the arena. The other pages take the director's standings as
  before.
- Reason: every page sees a player leave, so the page that takes over from a director holds the
  score too, and nothing is added to a message, the arena's shared data or the server. The time
  counts from the player's last pose, not from when the page noticed the leave or last drew them: a
  page that was paused notices late, and its first frame afterwards still shows the arena from
  before.
- Known limits: the arena cannot tell a reload from a player who left on purpose. A director whose
  scene started after the player left does not know the score, and the player gets 0: its page
  joined or loaded later, came back to the room, or was watching. The same holds for a director
  that holds no pose of the player from the match's last 20 s: after a pause of its own page, or
  when the player's connection was silent before the room removed them. A page that takes over
  holds the score the last director's messages gave it. A pose time it took from a snapshot is by
  the last director's clock, which makes the 20 s longer or shorter by the difference between the
  two. A director that reloads or leaves just before the end keeps only the points another page had
  received: its own points reach the players by its position frames and snapshots. In one browser
  round of the first two after the merge with #1264, 9 points scored about 1.3 s before the reload
  were missing from the standings on both pages; the late frames are the likely cause, not proven,
  as that round did not log them. Measured in two further rounds, headless Chromium with no GPU: a
  player received a position frame every 6.1 s (median) at 4.8 drawn frames a second, and every 1.2
  s at 16.5 with a smaller picture, where D986 sets 100 ms. The gap on a machine with a GPU is not
  known.
- Code and tests: `finishArenaMatchWithDeparted` in `packages/ar-eye-hunter/arena-match.ts`,
  `ArenaSceneState.advance` in `apps/ar-eye-hunter-v1/src/game/scene/arena-scene-state.ts`;
  `arena-departed-player-score.test.ts` and `arena-frame-publication.test.ts` in
  `packages/tests/ar-eye-hunter-v1`.
- Source: the coordinating session's message of 2026-12-23 with the maintainer's answer.

### D1189

- Date: 2026-12-23
- Status: In force; decided by the orchestrator under the maintainer's delegation of 22 December 2026;
  the maintainer can change it
- Other entries: None
- Question: the implementing session reported, while it built a browser case for another pull request
  (#1252), that the player who directs an AR Eye room is not shown the other players' shots. Is this
  fixed, and where?
- Options: none were listed. The finding was reported as a side finding and answered directly.
- Decision: the player who directs a room is shown every other player's shots, as the other players are.
  The orchestrator, 2026-12-23: "If it holds and no document says the director should not see
  them, fix it in its own small pull request (D1189, decided by me under delegation)".
- Reason: not recorded beyond the condition in the ruling, which the evidence below meets.
- Evidence that it holds, local runs in headless Chromium without a GPU, a guest fires while the
  director's scene runs: the director's "Shots" count stayed 0 in 3 of 3 runs without the fix and rose to
  1 in 3 of 3 with it. A unit test failed first with "the director is shown the shot: expected [] to
  include 'peer-1'". No document was found that says the director should not see these shots.
- Cause, from source: a guest sends its shot to the director, whose page publishes it to the room, and a
  published event reaches only the other pages. It has been so since `f493f4a30` (2026-06-06).
- Code and tests: `accept-arena-match-intent.ts` takes the guest's shot in on the director's page before it
  publishes it; hits and pickups are also taken in there, through calls of their own. Tests:
  `arena-game-realtime.test.ts` and `arena-director-delivery.test.ts` in `packages/tests/ar-eye-hunter-v1/`.
- Database writes outside AppInbox: none.
- Source: the orchestrator's messages of 2026-12-23 to the implementing session; #1274. The id was given
  by the orchestrator.
- Publication: the maintainer allowed the push and the draft pull request in the implementing session on
  2026-12-23. That was a permission to publish, not a ruling on this question.

### D1154

- Date: 2026-12-22
- Status: In force
- Other entries: D1136 (part (a), which this entry details), D1140 (the field and its two releases).
- Question, the first of two, as the question card put it: "The next step of the stale-socket fix
  makes stored messages name the connection they were written for, so an old socket is refused.
  Which messages should do that first? Measured with three real API processes on PostgreSQL: a
  session reconnects on another process and its client never closes the old socket. In 5 runs with
  healthy processes, the old socket received 1,225 frames created after the reconnect: 458
  client-state (37%), 512 room (42%) and 255 room chat (21%). The new socket received all of them
  too, so this is duplication, not loss. The shares follow the test's traffic mix, not production.
  No option covers room chat, which carries no proof to put the name in."
- Options, word for word, in the order shown:
  - "Client rows now, room next (Recommended)": "Start with client-state and personal CRDT rows: no
    extra read. Room rows follow as the next step by storing the connection's number in group
    presence, also with no extra read (from the code), but with its own two-release rollout. That
    next step would miss rows written before presence knows the new connection: 15 of 512 in a test
    with a 300 ms delay."
  - "Client rows only": "Same start, and room rows stay as they are, stated on the limits page. The
    old socket keeps getting room traffic until it closes."
  - "Both now, with an extra read": "Room writes also read the client sessions each time. No second
    rollout, but it nearly doubles the presence read: p95 3.68 to 6.89 ms for a room of 50 on a
    local database. A whole room write was not timed."
- Question, the second, as the question card put it: "A stored message may name a new connection
  that this process has not finished opening, while the session's old socket is still open on the
  same process. What should happen to that message? This is rare: 0 times in 40 same-process
  reconnects on real servers. The outcomes below were run in an in-process test with in-memory
  stores, not PostgreSQL."
- Options, word for word, in the order shown:
  - "Hold it (Recommended)": "The new connection gets it when it opens; the old socket gets nothing.
    If it never opens, nobody gets it. It blocks no other message, and memory is capped at 64
    messages per session (about 0.6 MB). Needs a small addition: today's hold does not start while
    any socket of the session is open. A later message that names no connection can overtake it."
  - "Finish it undelivered": "No new code. Nobody gets the message, even when the new connection
    opens a moment later, and no error is shown."
  - "Send it to the old socket": "The old socket gets it and the new connection never does. This
    keeps a small part of the fault the fix is meant to remove."
- Decision: the maintainer, 2026-12-22, relayed by the coordinating session: on the first, "Client
  rows now, room next (Recommended)"; on the second, "Hold it (Recommended)". Not picked: "Client
  rows only", "Both now, with an extra read"; "Finish it undelivered", "Send it to the old socket".
- Worded by the implementing session, not said by the maintainer: a client-state or personal CRDT
  row, and an answer to an application document's CRDT command, names the connection of each audience
  session whose client row says `ws` and holds a connection id equal to its generation id. An HTTP
  connect states its own transport, so `ws` alone does not prove a socket. The live send refuses a
  session's open socket when its connection id differs from the named one and its number is smaller.
  Both are compared because an HTTP connect can store the open socket's own id under a larger number.
  A retry or a repair skips the refused socket too, so its NACK does not fetch the row. A socket
  without a number is never refused, and neither is a session the row does not name. A refused row
  waits while the process still expects a connection of that session, with a cluster publisher or
  without one. If the one that opens is also older than the named one, the row keeps its place and
  waits on. Without a publisher, a row is lost if the named connection opens between the row's
  dispatch and its hold; api-v1 runs without one only when its pub/sub is disabled.
- Reason, as the chosen options give it: the options' own text above.
- Code and tests: `packages/shared-server/rallar-system/websocket/outbox/to-client-session-admitted-connections.ts`,
  `packages/shared/services/ws-queue-box-server/ws-queue-box-server-recipient-selection.ts`,
  `packages/shared/websocket/expected-connection-holds.ts`,
  `packages/shared-server/rallar-system/queue-pubsub/queue-box-pub-sub-bridge.ts`,
  `packages/shared/services/ws-queue-box-server/ws-queue-box-server-service.ts` (repairs);
  `packages/tests/shared-server/rallar-system/queue-pubsub/admitted-connection-send.test.ts`,
  `packages/tests/shared-server/rallar-system/client-state/client-mutation-admitted-connections.test.ts`,
  `packages/tests/shared-server/rallar-system/crdt/mutation/crdt-command-and-outbox-invariants.test.ts`,
  `apps/api-v1/test/crdt/inbox/crdt-document-authority.test.ts`.
- Source: the maintainer, 2026-12-22, by two question cards of the coordinating session, relayed by
  it.

### D1235

- Date: 2026-12-23
- Status: In force
- Other entries: amends D568
- Question: "What should happen with room messages that are already on their way when a player is removed from a room?
  They can still reach that player if the player is connected to another server. Measured with two servers and a real
  database: this happened in 18 of 28 removals, typically within 0.3 seconds, at most 1.9 seconds. No message sent after
  the server confirmed the removal got through. The simple repair is not possible: it would take messages from players
  who are still in the room and have just reconnected. A more careful one was built and still has such a case, shown in a
  test. A third form would close that case, but is not built."
- Options, word for word, in the order shown:
  1. "State it as a limit (Recommended)": "The text says: a message already on its way can reach a removed player for up
     to about 2 seconds; nothing sent afterwards does. No code changes, no player who is in the room can lose a message,
     and pull request #1293 is closed."
  2. "Build the third form": "The notice between servers also says which version of the room's member list was used, so a
     server with a newer list still sends. No extra database read or write. Expected to cut the late messages from 18 of
     28 to about 4 of 27, those within 0.04 seconds. Cost: while an old and a new server run side by side during an
     update, the old one ignores such notices and its players miss those live messages."
- Decision: the maintainer, 2026-12-23: "State it as a limit (Recommended)".
- Reason, as the chosen option gives it: the option's own text above.
- Cause, from source: the dequeue judges a room row from durable presence (D568), and its drops reach every process's
  send (D721). `readCapturedSendEligibility` leaves an ordinary client room row to resolve its targets before it applies
  those drops, and the send picks the row's captured sessions from the room list the process holds in memory.
- Figures, two API processes on PostgreSQL, a message every 50 ms, not kept as tests. 18 of 28 is this work's first two
  runs, 60 to 305 ms after the removal; a third run read 14 of 15, up to 317 ms. The 1.9 s is the longest of 42 other
  runs, of the session that found it (23 of 42, median 145 ms). That nothing sent after the confirmed removal arrived is
  that session's reading.
- Forms not taken, both built:
  - Apply every drop. After a reconnect the socket opens before the page declares its room presence again, so the dequeue
    drops a member who is still in the room. In 60 reconnects on unchanged code, 39 copies went to such a session.
  - Apply a drop only while the open socket is the connection the room list names. It made all 155 such sends in 80
    reconnects and withheld all 97 in 56 removals. It still loses a copy when the presence is declared again between the
    dequeue and the send, because the list then names the new connection. A test showed it: `main` delivers, that form
    does not. The code and test are in #1293 (`3be4ff16`, `273829ab`).
- Way back: the third form. The notice carries the room revision the dequeue read, and a send applies a drop only when
  its own list is older. It adds a key to the cluster notice, which
  [the upgrade rule](../../rallar-alm-upgrade-rule.md) covers. A member who was out at the dequeue and came back on the
  same socket, on a process that has seen neither change, would still be skipped.
- Code and tests: none changed. The [limits page](../../rallar-alm-limits.md#carriers) states it.
- Database writes outside AppInbox: none.
- Source: the maintainer, 2026-12-23, by a question card of the coordinating session, relayed by it; #1293, closed
  without merging.

### D1238

- Date: 2026-12-23
- Status: In force; a finding, no ruling was needed
- Other entries: led to D1243
- Question: the work on D1235 lost room messages in its two-process runs. Does a normal game start lose any?
- Answer: no loss was seen. Two API processes on PostgreSQL, 60 starts, each with the room read a page makes after it
  declares its presence: 4,800 deliveries expected, 0 lost, the slowest 492 ms.
- What the earlier loss was: the test driver skipped that read, so a process had no room list to pick receivers from. A
  client that uses the API directly and never reads its room was not studied further.
- Code and tests: none; the runs are not kept.
- Database writes outside AppInbox: none.
- Source: the implementing session's runs of 2026-12-23.

### D1239

- Date: 2026-12-23
- Status: In force; decided by the orchestrator under the maintainer's delegation of 22 December 2026;
  the maintainer can change it
- Other entries: D1240 (whether 1.0 has a repair)
- Question: after a page crashes and returns, a direct connection can take 13 to 18 s to come back. A
  repair was built: a connection that replaces one with an unanswered offer makes an offer itself. Its
  last version made one other case worse than `main`. Is it shipped?
- Options: "C. Drop repair 1. The 17 s wait after a crash stays"; the others were to ship the repair with
  "never more lost than main in the same case, and 0 in the crash return", chosen first and then failed,
  or to "Require 0 lost everywhere", which was not tried.
- Decision: dropped. The orchestrator set the bar, "never more lost than main in the same case, 0 in the
  crash return in the browser, and no old page worse than main. Prove those three before publishing; if
  one fails, C, no further patch", and after the second proof failed: "C it is".
- Reason: a late offer from the other page's old connection, 1 ms after this page's new dial, while the
  other page still reads its connection as connected. `main` linked in 0.19 to 0.26 s in 5 of 11 runs and
  not within 60 s in 6 of 11. The repair took 30.1 s in 6 of 6. Measured with two real connection services
  in one Chromium page, not in the full app.
- A correction: the 30 s in that case was first accepted on the statement that `main` never links there.
  That rested on 2 runs a timing and was wrong.
- What stays on `main`: the entry on a crashed page's direct connection in
  [the limits page](../../rallar-alm-limits.md#carriers).
- What was measured afterwards: in 270 page returns (210 in the ALM lane on `main`, 60 local) no two
  offers crossed. That says little about the repair, which adds offers `main` does not make. The slow
  returns were 1 in the lane and 9 local, all 9 a crash with an immediate return where the returned page
  waits for the other's offer. About 7 s of those 11 s is a wait in our own code.
- Whether 1.0 has a repair is D1240. The design for a later one, the full table of cases and every
  shape that failed are in
  [`rtc-newer-connection-replaces-old.md`](../../../plans/active/rtc-newer-connection-replaces-old.md).
- Code and tests: none changed.
- Database writes outside AppInbox: none.
- Source: the orchestrator's messages of 2026-12-23 to the implementing session. The id was given by the
  orchestrator.

### D1240

- Date: 2026-12-23
- Status: In force
- Other entries: D1239 (the repair that was dropped)
- Question: "Should ALM 1.0 have a repair for how slowly a direct connection comes back after a page crashes
  and returns at once? Measured on main: 17 of 29 such returns took about 11 seconds, and in 5 of 33 returns
  after 11 seconds away it took about 17.6 seconds. Ordinary reloads are fine: 0 of 70 were slow, and 1 of
  210 returns in the ALM tests. Meanwhile, from the games' code and not yet seen in a game: in Relic Hunters
  and AR Eye Hunter another player's movement can stand still, while shots, hits and commands still go
  through the server. Dropworks and Grumpy Town also send movement through the server, but some of it can be
  lost at the start."
- Options:
  - "State it as a limit (Recommended)": "No code changes for 1.0. The text says that after a crash a direct
    connection can take about 11 to 18 seconds to come back, and what still works meanwhile. #1295 already
    contains this, with the design for a later repair. The ALM test for direct connections can still fail from
    it now and then; its cause is written down."
  - "Try the small repair": "When the browser reports the connection as lost and the other page is back in the
    room, it is replaced at once. Expected about 5 seconds instead of 11; calculated, not tried. A trial comes
    first, and it is built only if no case becomes worse than on main. The rarer 17 seconds stay."
  - "Build the larger rule": "A connection attempt from a newer page always replaces the old connection. It
    aims at the rarer 17 seconds. The last repair of this kind made one case worse and was dropped. Network
    outages must be measured first, and it does not help while the other player has an older page open."
- Decision: "State it as a limit (Recommended)".
- Reason: not recorded beyond the option's text.
- Code and tests: none changed. The limit is under [Carriers](../../rallar-alm-limits.md#carriers); the design
  for a later repair is in
  [`rtc-newer-connection-replaces-old.md`](../../../plans/active/rtc-newer-connection-replaces-old.md).
- Database writes outside AppInbox: none.
- Source: the maintainer's answer of 2026-12-23 to the orchestrator's question, relayed by it word for word;
  #1295.

### D1243

- Date: 2026-12-23
- Status: In force; the read at the send was decided by the orchestrator under the maintainer's delegation; the
  maintainer can change it
- Other entries: found by D1238; keeps D568 and D1235 as they are
- Fault: a room message with `outbox` fanout did not reach members who were in the room and connected. The sender was
  told `expired`, the listeners nothing. Two cases, both older than this work:
  - On one process or several, from about two minutes after the room last changed: nobody.
  - On one process or several, a member who joins after the process that holds their socket has filled its list: that
    member, until the list is replaced or runs out.
- Reach:
  - Measured: a room topic declared with `fanout: "outbox"` in `RALLAR_ROOM_SCOPED_WS_TOPICS_JSON`. The setting is
    empty by default and nothing in `scripts/hosted-rallar` sets it. The hosted server's own environment was not seen.
  - Measured as not affected by the first case: a room topic nobody declared. Its audience is named from a current read.
- Cause, from source: the send picks receivers from the room list its process holds in memory. That list is served while
  every presence lease in it runs. A heartbeat moves the lease in the database without a new revision, so nothing renews
  the list. A change replaces it only on the process whose worker runs the change; no other process is told. A join does
  not put its session in the list even there: the room shows the session once a background job has summarized presence,
  and that job does not touch the list.
- Question: "may I add one database read at the moment a send finds the room list expired?"
- Options:
  - A: "Add the read (my recommendation). It meets your condition: one read, at the send."
  - B: "Leave it out and state the case as a limit."
- Decision, the orchestrator, 2026-12-23: "A, add the read (decided by me under the maintainer's delegation; it is a
  read, not a write; changeable)." Later the same day, on when it reads: "agreed, take the changed condition if the runs
  lose nothing."
- Form: before a send, the process looks at the sessions the message was admitted for whose socket is open there. If its
  list does not name one of them, it reads the room once and sends to the receivers that read names and to those the list
  names. The list keeps its say because a member who has just reconnected can be in it before the database names them
  again, the loss D1235 refused; so the read only adds receivers. The result serves that send only; the list and its rule
  are as before. Messages that arrive during a read share it, so they keep their order. A read that fails or is too late
  makes the row retry, as any failed send does: every receiver on that process then waits for the retry, and a session
  that already had the message on another process can get a second copy.
- Forms not taken, both built:
  - Read only when the list has expired. It leaves the second case: a list from before the join has not expired.
  - Let the list take the current reads a process already makes. It serves every room, needed a rule for which of two
    reads is later, and three reviews in a row found a fault in that rule. It also changed ten existing assertions. This
    form changes none.
- Figures, PostgreSQL, a declared `outbox` topic, not kept as tests. Runs marked (a) are from before the read only added
  receivers, when its answer replaced the list for that send:
  - Chromium, one process: 122 of 360 lost per listener in 180 s on `main`; 0 of 480 in 240 s with this form (a).
  - Chromium, three processes, this form: 0 of 360 per listener in 180 s.
  - Chromium, three processes, one of them served no request and no queue, this form: 0 of 60 in 120 s, 60 reads.
  - Socket clients, three processes, a member who joined after the list was filled, 10 rounds of about 50 messages: that
    member got nothing in 6 rounds on `main`. With this form they got every message in all 10; in 8 the list lacked them.
  - Socket clients, a member who joined after the list was filled, sends 0 to 400 ms after the join was answered: on
    `main` that member got none of 192 messages with one process, and none of 192 with three. With this form they got
    every message sent 200 and 400 ms after, 32 of 32 with one process and with three (D1287 covers the earlier ones).
  - Socket clients, 32 members, 29 of them joining in under 6 s, 10 messages a second, two runs with this form: 0 lost of
    9,919 copies sent at least 1 s after a join, in each.
- Cost: at most one read per new message on each process with an admitted session's socket, 1 to 5 ms in the median and
  26 ms at most. None while the list names everyone connected there. In a room that stays unchanged the list is not
  renewed, so from about two minutes on every message costs that read; so does every message while a list lacks a member.
- A removed or banned member whose socket stays open got no copy of a message sent after the answer, and one copy that was
  already on its way. They cause no read for later messages, which are not admitted for them.
- Messages held for a session whose socket is not open yet are sent one by one, each with its own read. A new message can
  overtake them, on `main` as well.
- Not part of this, as on `main`:
  - A message sent within about 100 ms after a join was answered can miss that member, on every kind of topic (D1287).
  - From reading, not run: a resend after a missing receipt still picks its receivers from the held list.
- Code and tests: `room-send-receivers.ts`, `queue-box-pub-sub-bridge.ts`; `quiet-room-row-delivery.test.ts`.
- Why no lane caught it: no lane sends on a declared `outbox` topic to a room that has not changed for two minutes, or
  to a member who joined after the list was filled.
- Database writes outside AppInbox: none.
- Source: the implementing session's runs and the orchestrator's messages of 2026-12-23; #1296.

### D1298

- Date: 2026-12-24
- Status: In force; the task and the condition "no server change" were given by the orchestrating session under the
  maintainer's delegation, the form was chosen by the implementing session; the maintainer can change it
- Fault: a page that connected again after its device's clock had gone back could have its new direct connection refused
  by the page that stayed. The number that tells a newer connection from an older one (`connectionGeneration`) came
  from the device's clock, and each connect starts a new count. After a step back the new number was below the old one,
  so the page that stayed took the new offer for a late one and did not answer it. Recorded in Chromium with three pages
  that connect again while their clocks move: an offer numbered 4.9 s below the one before it was refused, and the pair
  was connected again after 30.8 s.
- Question: from what should a page number its direct connections, so that a new connect always counts above the one
  before it?
- Options:
  - The server's time, which every connect of a page already measures.
  - A number kept in the tab's storage across a reload. It is a second memory for the same order, and a tab that denies
    its storage has none.
  - A number the server gives with the connect. It needs a server change, which this task excluded.
- Decision: the server's time, as D1166 uses it for a message's deadline. A connect reads it once and numbers its
  connections upwards from there, one by one.
  - Once, not for every connection: of two pages that share a session, the one that connected last then counts above the
    other, whichever of them opens a connection last.
  - The earliest that time can be, not the latest: with the latest, a page that returns within the measurement's
    uncertainty could be numbered below itself. The test has that case.
- What stays: the rule that refuses an older number, the shape of the signals, and the server.
- Pages of an older version, during a deployment:
  - The page that stays may be old or new. It only compares numbers of one other page, so it needs no change.
  - A page that changes version between two connects can still be refused, when its device's clock is ahead of the server
    by more than the time since the old version opened its last connection to that page (behind the server, for a page
    that goes back to an older version). It is refused until the page that stayed drops the old direct connection. A
    reload usually closes an established one at once; one that was still being set up, or that a crashed page held, ends
    by its timeout.
- Limit: a server whose own clock goes back, or two API servers whose clocks differ by more than the time between two
  connects of a page, can still give a lower number. So can two pages of one session that connect within about 500 ms
  of each other, the longest a reading of the server's time may take.
- Code and tests: `initialiseRtcConnectionService` in `packages/shared-web/browser/rtc/initialise-browser-rtc-runtime.ts`,
  `firstConnectionGeneration` in `packages/shared/services/web-rtc-connection-service.ts`;
  `packages/tests/shared-web/rtc/rtc-reconnect-after-clock-step.test.ts`,
  `packages/tests/shared-web/connection/initialise-browser-middleware.test.ts`.
- Database writes outside AppInbox: none.
- Source: the orchestrating session's task of 2026-12-24, which gave the id. #1327.

### D1291

- Date: 2026-12-23
- Status: In force
- Fault: a game page that stays open across a deployment stops working when it asks for a script file it has not loaded
  yet. Every build carries its own id, so every deployment renames most later files, also when no code changed. Only the
  new files are uploaded. The games are Cloudflare Workers static assets with `single-page-application` handling, which
  answers a missing file with status 200 and `index.html`, and the browser refuses that as a script.
- Figures, Chromium, two production builds of one commit with different build ids, 3 runs each, 3 of 3 every time. The
  page was opened on the first build, then only the second was served:

  | Game          | Later part, and when                                          | What the player saw                  |
  | ------------- | ------------------------------------------------------------- | ------------------------------------ |
  | AR Eye Hunter | "Host a weekly series", idle or in a round                    | a blank page                         |
  | AR Eye Hunter | the seat alerts, on joining a waitlist                        | worked; the file kept its name       |
  | Relic Hunters | "Host a weekly series", idle or in a round                    | a blank page                         |
  | Relic Hunters | the seat alerts, on joining a waitlist                        | a blank page                         |
  | Dropworks     | "Create room"; "Join game" from an open invitation            | "Failed to fetch dynamically impor…" |
  | Grumpy Town   | "Play with friends"; "Join this town" from an open invitation | an error text                        |
  | Grumpy Town   | "Start a game"                                                | worked; the file kept its name       |

  A round that was running went on in all four games. A reload by hand always helped. 24 deployments succeeded on
  2026-12-23 (UTC).
- Question: "A game page that's left open while a new version is published can stop working. Every deployment does this,
  and there were 24 of them today. Tested in all four games, 3 of 3 runs each: in AR Eye and Relic Hunters the page goes
  blank when the player opens the weekly series, even in the middle of a round. In Dropworks and Grumpy Town, creating or
  joining an online game fails with an error. Rounds already running go on, and reloading the page always helps. Shall I
  have this repaired?"
- Options:
  - "Repair both ways (Recommended)": "AR Eye and Relic Hunters load the missing parts at the start, about 4 to 9 kB more
    (tried, 3 of 3 runs work). For Dropworks and Grumpy Town, each deployment also keeps the files of older versions for 7
    days (tried once with one older version, and it worked). No page reloads by itself. The deployment change is about 30
    lines and isn't written yet, so you get it in its own pull request."
  - "Only AR Eye and Relic": "The blank page goes away with the small, tested change. Dropworks and Grumpy Town keep the
    error until the player reloads, and nothing changes in the deployment."
  - "Leave it for later": "Nothing is built now. It goes on the later list, because it isn't part of ALM 1.0. Players with
    an old page have to reload it."
- Decision, the maintainer, 2026-12-23: "Repair both ways (Recommended)".
- Form in AR Eye Hunter and Relic Hunters: the weekly series and the seat alerts are ordinary imports of
  `packages/shared-react`, so they come with the page.
- Reason, as the question or the chosen option gives it: the page stops working at every deployment, "even in the middle
  of a round"; with this answer "No page reloads by itself."
- Accepted later parts of these two games, listed in the test:
  - Babylon's model loaders, which come with the scene. In AR Eye Hunter the scene opens with the page, except when the
    page was opened from a scheduled session's link: then it waits until the player closes Ops, signs in or enters a room.
    A deployment in between leaves the robots and props out until a reload; the page does not go blank (3 of 3 runs, and
    0 of 3 without a deployment). In Relic Hunters the scene opens with the expedition; the loaders kept their names
    there, and joining and playing after a deployment worked, 3 of 3.
  - The browser AI library, which loads only in a build that turns the browser AI on. Not tested.
- Babylon also loads shader files of its own later. They kept their names when only the build id changed.
- Form of the deployment: each deployment publishes the files of the builds replaced in the last 7 days beside its own.
  They are stored on the live site, with a list of their checksums and of when each was replaced. The next deployment
  reads them back from there. What cannot be read back is left out with a warning, and the new build ships.
- Limits of that form: pages opened before the first deployment that has the step, and pages opened on a build newer than
  one that a rollback in Cloudflare's dashboard brings back, still need a reload.
- Scope of the deployment, the orchestrating session under the maintainer's delegation, 2026-12-23; the maintainer can
  take it back: all four games, not only the two the option names. It is the same step for each, and it repairs the case
  of AR Eye Hunter's session link above.
- Storage compared, with 168 older builds (24 a day for 7 days):

  | Storage                   | Measured                                                                                            |
  | ------------------------- | --------------------------------------------------------------------------------------------------- |
  | The live site (chosen)    | 168 to 2,184 files and 388 to 592 MB a game; read back in 2 to 4 s from a local server              |
  | A GitHub Actions cache    | 107 to 166 MB packed a game, 19 to 32 s to pack; 12.6 GB a day would push out the gates' own caches |
  | A GitHub Actions artifact | the same packing; needs a check that the archive came from a `main` deployment                      |

  The live site needs no secret, permission or second copy that can disagree with what is served. Reading it from GitHub's
  runners was not tried. A dry run of the Cloudflare CLI took 5 s instead of 1 s on the largest of these sites.
- Rejected: an automatic reload. It could end a round, and it could repeat.
- Code and tests: `packages/shared-react/session-series-panel.tsx`,
  `packages/shared-react/scheduled-booking-actions.tsx`; `packages/tests/repo/game-page-later-parts.test.ts` fails when
  one of the two games gets another later part. The deployment: `scripts/keep-older-page-files/`,
  `.github/workflows/deploy.yml`; `packages/tests/repo/keep-older-page-files/`.
- Database writes outside AppInbox: none.
- Source: the maintainer's answer, relayed by the orchestrating session on 2026-12-23. The scripts that ran the figures
  stood in a scratch tree and are not in the repository. #1320, #1322.

### D1304

- Date: 2026-12-24
- Status: In force
- Question: What does a page do with a data channel that it accepted, that opened, and that it cannot send on?
- Evidence. Chromium 159 can report an accepted channel `open`, let its `readyState` fall back to `connecting` 1 to 6 ms
  later without an event, and leave it there. Messages of the peer still arrive, but every send throws
  `InvalidStateError`. The page that created the channel sees it open. Plain pages without Rallar code show it too, 29
  times in one run. Mostly the channel opens again by itself within a few milliseconds.

  | Forced case: 8 pairs of pages connecting over and over | Without | With           |
  | ------------------------------------------------------ | ------- | -------------- |
  | Connections                                            | 16,420  | 15,978         |
  | A channel fell back and opened again by itself         | 30      | 26             |
  | A channel fell back and stayed                         | 17      | 11             |
  | Of those, both pages can send on every lane within 6 s | 0 of 17 | 11 of 11       |
  | Time to that from the start of the connection          | never   | 1.09 to 1.12 s |

  The forced case runs the real connection service in plain pages. The redial of a closed lane, which the group manager
  does in the app, is copied in it. In the full app, reconnecting room after room, 4 of 779 rounds stayed stuck without
  the repair and none of 809 with it. That difference alone could be chance (about 6 in 100); the forced case is not.
  Not counted there are 14 rounds in which the browser refused an answer (D1310), 9 without the repair and 5 with it, and
  the rounds a run's end cut off.
- Cause: the lane took its own `open` event for the truth, so it was "ready" while the browser refused each send.
- Options: read the browser's state beside the lane's own, and leave the channel; or replace the channel. The first makes
  the status true, but the page can never send on that lane.
- Decision: a lane is ready only while its channel can send. Every reader sees it: the ready check and the sends by
  `QRtcDataChannel.getLaneReadyState`, the lane's health by `getLaneState`, which says `connecting` during a fallback. A channel that reads `connecting` 1 s after the page accepted it is closed.
  Closing it ends it at the peer too, whose group manager then creates another one on the same connection, if it still wants the
  peer.
- Why 1 s: the short fallbacks last a few milliseconds, so a busy page has time to settle. Only channels the page
  accepted are timed; a channel it created reads `connecting` for as long as its connection takes.
- Code and tests: `packages/shared/webrtc/qrtc-data-channel.ts`;
  `packages/tests/shared/webrtc/rtc-accepted-channel-open.test.ts`.
- Database writes outside AppInbox: none.
- Source: the orchestrating session's task of 2026-12-24.

### D1306

- Date: 2026-12-24
- Status: In force
- Question: What does a wait for a room do when the connection it waits on ends and another takes its place?
- Evidence. `full-stack-rtc-refused-local-offer.spec.ts` failed on `main` 20e0f57c7 (run 51541869367): `waitForRoom`
  ended after about a second of its 30 s with state `idle`, no ready peer and the reason "Room RTC wait ended with
  timeout.". Times after the test's own refusal, from the run's observation file: connection 2 created at 9 ms; at 18 ms
  Chromium refused its offer by itself ("Fingerprint provided but no identity available"); at 1004 ms it was released
  and connection 3 created; at 1006 ms the wait ended; at 1180 ms the peer was established.

  | Browser runs, rooms that became ready | Without, `main` 20e0f57c7 | With, two sessions |
  | ------------------------------------- | ------------------------- | ------------------ |
  | Two offers refused                    | 0 of 6                    | 28 of 28           |
  | One offer refused, 600 ms late        | 0 of 5                    | 34 of 34           |

  The runs with it are of the first two versions of the repair; the wait on a lane is the same in both. With the
  unchanged test another session met the early end once in 96 runs on 20e0f57c7, where the wait had attached to the first
  connection just before its release, and never in 104 runs with the repair. So few failures prove little; the forced
  cases carry the proof.
- Cause: releasing a connection resets its channels, which ends their waits. The lane wait took every such end for its
  own timeout, and the room wait took the first lane's end for its answer.
- Decision: the wait for a room goes on within its own budget when its connection is replaced.
  - The lane wait of the connection service follows the peer: to the connection that took the ended one's place, or by
    dialling again under the same admission and attempt budget. One budget covers all of them.
  - A wait for a minimum of ready peers also goes on when a peer goes away, for the room's other and later peers. When
    the room shrinks below the minimum, it ends at its budget; before, it ended at once below its minimum.
- A wait ends early only for a reason that is final. The room wait here is one with `minReadyPeers`:

  | Reason                                            | The room wait        | A wait for one lane                |
  | ------------------------------------------------- | -------------------- | ---------------------------------- |
  | This page leaves the room, or the room closes     | ends, no RTC targets | ends once the peer is disconnected |
  | The room's transport is halted                    | ends, `halted`       | goes on                            |
  | Rallar disconnects                                | ends                 | ends, `closed`                     |
  | The caller aborts                                 | ends, `aborted`      | ends, `aborted`                    |
  | The app or the room manager disconnects the peer  | goes on              | ends, `closed`                     |
  | The connection ends, and no room wants the peer   | goes on              | ends, `failed`                     |
  | The connection ends, and the attempts are used up | goes on              | ends, `failed`                     |

- A page that returns after a dropped connection has not left its room: the server drops its presence with the socket, and
  the wait goes on, by the rule of D1200. The room store answers that for each room the page entered
  (`RoomStateStore.isInRoom`). The first version of this change ended the wait there; a review found it.
- A room whose snapshot is gone is not left by that. A snapshot goes 60 s after the page's last news of the room, and also
  when the room is deleted or the player removed, and the page cannot tell the two apart. It asks the server for each room
  it entered once it is connected: the answer restores the room or makes the page leave it, and the leaving ends the wait.
  The first version ended the wait with the snapshot, so a wait of 30 s could end early when an outage of a minute crossed
  it. `rooms.current()` still names no room without a snapshot, as D1200 says.
- The wait learns that the page left at once. It learns that the server refused the page's presence, while the page is
  still to return, with the next change of the room, the layout or a connection; without one it lasts its budget.
- The reason says "timeout" only when the budget is used up.
- The other waits on the same path, when the connection is replaced:
  - `waitForLane`, `waitForOpen` and `waitForRoomLane` with `connect: true` go on, as does a call's wait.
  - `waitForRoom` without `minReadyPeers` waits by `waitForRoomLane`, so it goes on too, but ends when every
    lane has opened or ended.
  - A realtime send that waits for its lane goes on, and sends on the replacement. Its age limit applies as before.
  - `waitForLane` and `waitForOpen` without `connect` watch the one connection they found. They end as before, and now
    say `closed`, not `timeout`.
- Reach today: no game calls `waitForRoom` or `realtime.room().wait()`. AR Eye Hunter asks `waitForRoomLane` for each
  lane, 650 ms at a time, every 2.5 s: such an end showed a lane as closed until the next round. Relic Hunters' motion
  sends wait by the same path: one motion sample was not sent, and the next one was. An app that follows the documented
  `waitForRoom` was told that the room's RTC had timed out while its peer was about to connect.
- Who tells `closed` from `timeout`: no game rule. A room lane's status names an ended lane `not-ready`, where it was
  `timeout`. The shared match status then shows the lanes as `warming` with the issue `rtc-warming`, not `timeout` with
  `rtc-timeout`; only AR Eye Hunter's diagnostics drawer shows it. AR Eye Hunter's own lane status is `closed` for both.
- The 1 s of RTC2 stays: it spreads the attempts when Chromium goes on refusing, and a wait that lasts its budget
  outlives it.
- Code and tests: `packages/shared/webrtc/wait-for-rtc-peer-lane.ts`,
  `packages/shared/services/web-rtc-connection-service.ts`,
  `packages/shared-web/browser/rtc/browser-rtc-room-runtime.ts`,
  `packages/shared-web/browser/rooms/room-state-store.ts`;
  `packages/tests/shared/webrtc-connection-service.test.ts`,
  `packages/tests/shared-web/rooms/entry/entered-rooms-restore.test.ts`,
  `packages/tests/shared-web/rtc/browser-rtc-room-wait-end.test.ts`,
  `packages/tests/shared-web/rtc/browser-rtc-room-authority.test.ts`,
  `packages/tests/shared-web/rallar-game-match.test.ts`,
  `packages/tests/ar-eye-hunter-v1/arena-rtc-lane-readiness.test.ts`.
- Database writes outside AppInbox: none.
- Source: the orchestrating session's task of 2026-12-24.

### D1310

- Date: 2026-12-24
- Status: In force
- Question: What does a page do when the browser refuses the answer it is about to give? RTC2 covers a refused offer only.
- Evidence. Chromium 159 can refuse the answering page's `setLocalDescription` as it can the offering page's ("Fingerprint
  provided but no identity available"): 10 times in 19,045 connections of plain pages and 15 times in 29,255. The page
  then keeps the offer without an answer, the other page waits for one, and neither hears of it: both wait out the 30 s
  establishment timeout. In the full app, with one answer refused by force, 4 of 4 rooms did so.

  | After a refused answer, 15 refusals by the browser itself | Took the offer |
  | --------------------------------------------------------- | -------------- |
  | The same connection, five tries over 2 s                  | 0 of 15        |
  | A fresh connection, the same offer                        | 15 of 15       |

  | With the repair, plain pages running the real connection service | Connections | Refused answers    | Ready within 6 s |
  | ---------------------------------------------------------------- | ----------- | ------------------ | ---------------- |
  | Nothing forced                                                   | 45,798      | 27, by the browser | all              |
  | One refusal forced, an older page offering                       | 1,069       | 1,069              | all              |

  In the full app with one answer refused by force, both pages were ready 37 to 166 ms after the refusal in 25 of 25 runs.
  Without the repair the same test failed 4 of 4 times, 29 s after the refusal.
- Options: release the peer as RTC2 does for an offer; or answer the same offer on a fresh native connection. A released
  answering page has nothing to dial with: the other page makes the offers, holds one that was sent, and would have to be
  told by a new message.
- Decision: the answering page replaces its native connection and answers the same offer on the fresh one. The peer, its
  connection number, its lanes and the establishment timeout stay. The offering page gets the one answer it waits for, so
  it notices nothing and a page of an older version works as well.
  - The fresh connection gets the candidates that came before the offer, and those that wait behind it. Until now a
    signal that waited while its connection was replaced was dropped.
  - It gets the page's own camera and microphone tracks too.
  - Only a connection that never had a local description is replaced, because the other page knows nothing of it; an own
    offer that was withdrawn counts as one. A connection on which this page created a data channel stays too, because the
    channel would be lost. The answering page creates none by default.
- Limit: three fresh connections for one offer, one after another without a pause; one of the 27 refusals above came
  twice in a row. Then, or when a fresh connection does not take the offer, the application hears of it at once
  (`signaling-failed`, `answer`, on `rallar.rtc.onLifecycle`), as it does for an offer. The two pages still wait for the
  establishment timeout: to end the offering page's wait sooner needs a message that does not exist.
- Accepted: when the offer carries media, a listener for remote streams can get the refused connection's stream before
  the working one, with the same id. Changing camera or microphone during the swap can fail, as it can when a peer is
  removed.
- Not known: why Chromium has no identity for that connection.
- Code and tests: `packages/shared/webrtc/qrtc-peer-connection.ts`;
  `packages/tests/shared/webrtc/rtc-refused-answer.test.ts`,
  `tests/playwright/rallar-black-box/full-stack-rtc-refused-local-offer.spec.ts`.
- Database writes outside AppInbox: none.
- Source: decided by the orchestrating session under delegation, 2026-12-24.

### D1300

- Date: 2026-12-24
- Status: In force. Not the maintainer's own answer: decided by the orchestrating session under delegation, and open to
  being overturned by the maintainer.
- Other entries: D661 and D662 refuse configurations that can never be planned; they stand
- Question: What layout does a room get when a star is asked for and the room has more players than a star can hold? A
  star links every player to every other, so each needs one link less than there are players. Past `degreeLimit + 1`
  players every check refuses such a layout. The room then kept its last valid one, and the players who came later had
  none.
- Evidence, on `main` 29efe8329:

  | Room                                          | Largest star that was stored | Refused (`degree-limit-exceeded`) |
  | --------------------------------------------- | ---------------------------- | --------------------------------- |
  | `star`, degree limit 5 (the default)          | 6 players                    | 7, 8 and 20 players               |
  | `auto`, `RALLAR_RTC_TOPOLOGY_TREE_MIN_SIZE` 8 | 6 players                    | 7 players                         |
  | `auto`, degree limit 2, `meshParamK` 1        | 3 players                    | 4 players                         |

  In a star room of 8 real browsers, run by another session on 62fd5f90, the 4 later players received 0 of 120 updates
  over `rtc`, 0 of 130 over `rtc-with-ws-fallback` and 129 of 129 over `ws`. The sender got no error.
- Reach: no app or game in the repository chooses a star. A room's owner or admin can, by the topology configuration or
  a temporary override, and so can the server's configuration. With the server's defaults `auto` never reaches it.
- Options: plan another layout that fits; or refuse the setting when it is made, and plan another layout when the room
  grows. The second needs the first as well: a room's configuration is written before its players come.
- Decision: a star is planned only while the room has at most `degreeLimit + 1` sessions. A larger room gets the kind
  `auto` selects for its size, a tree at least. The setting is accepted as before.
- The way back: a room set to `star` gets its star as soon as it fits, because nothing holds back a kind that the
  configuration names. A room that goes back and forth between 6 and 7 players therefore changes its layout each time.
  Under `auto` the usual hysteresis and the reshape gate apply.
- Reason, as the orchestrating session gives it: "a room never stays without a layout for its members".
- The degree limit stands as the documents promise it: the most links a player may hold. It is not raised for a star.
- The reason is visible in the room's topology read: `kindFallback` is `star-exceeds-degree-limit` with the kind that was
  planned, and null otherwise. It explains the stored configuration, not the options of a single reconfigure. It is
  computed at the read. The stored plan record keeps its shape, because an older
  server process refuses a record with a field it does not know.
- After the change: 3,744 layouts, rooms of 2 to 40 players growing and shrinking, degree limits 2, 3, 5 and 8, with and
  without RTT measurements: none refused.
- Not repaired here, but by D1303: with a degree limit of 2, a tree built from RTT measurements can be refused as
  `disconnected`. Of 600 first layouts of 12 players with random RTT values, 142 were refused in a room set to `tree`
  and 141 in one set to `star`; with limits 3 and 5 none (D1303 found rare ones at 3 and 4). The defect is older than
  this change, and a star that large was refused every time.
- In the same star room of 8 real browsers, run by the same session on bb3196454, each of the 4 later players received
  120 of 120 updates over `rtc` (two runs), 130 of 130 over `rtc-with-ws-fallback` and 130 of 130 over `ws` (one run
  each). A room that grew from 6 to 7 while one player sent lost no update at the five receivers (one run). A room that
  shrinks was not run in browsers.
- Code and tests: `resolveConfiguredTopologyKind` in
  `packages/shared-server/rallar-system/topology/planning/topology-kind-hysteresis.ts`,
  `packages/shared-server/rallar-system/topology/config/resolve-topology-kind-fallback.ts`;
  `packages/tests/shared-server/rallar-system/topology/planning/rtc-topology-star-degree-limit.test.ts`; the recipe
  `packages/shared-test/black-box-runner/tests/api-v1/api-v1-group-topology-star-limit.json`.
- Database writes outside AppInbox: none.
- Source: the orchestrating session's task of 2026-12-24.

### D1303

- Date: 2026-12-24
- Status: In force. Not the maintainer's own answer: decided by the orchestrating session under delegation, and open to
  being overturned by the maintainer.
- Other entries: D660 gave the mesh rebuild the graph of all pairs and left the tree on the measured graph; that stands
  for every tree the measured graph can complete. D1300 found this fault
- Question: What does a room get when the tree built from its RTT measurements does not reach every player?
- Cause: the measured graph holds only some of the pairs. The tree takes one player at a time, and with few links each
  it can use up its free links before it has reached everyone. `createGroupTree` reports that; the planner did not read
  it, and passed on the unfinished tree. Every check then refused it as `disconnected`, and a new room had no layout.
- Evidence, on `main` 20e0f57c7, with repeatable random RTT values: 7,200 plans in a room set to `tree`, of 4 to 24
  players, a third each for first layouts, refresh plans and joins:

  | Degree limit | Refused on `main`                            | Refused after the change |
  | ------------ | -------------------------------------------- | ------------------------ |
  | 2            | 129 of 600 first layouts, 139 of 600 refresh | none                     |
  | 3, 4 and 5   | none                                         | none                     |

  A second run, 4,000 plans at each limit in rooms of 12 and 24 players, refused 1,947 at limit 2, 7 at limit 3 and 1 at
  limit 4 on `main`, and none after the change.
- When it happens: only when the RTT reporting limit is above the degree limit. A player who is left out has a
  neighbour in the measured graph whose links are all used, so that neighbour has more pairs there than its degree limit,
  and the reporting limit caps those pairs. With both at the default of 5 it cannot happen. A server with
  `RALLAR_RTC_RTT_REPORTING_DEGREE_LIMIT` above 5 could meet it at a degree limit of 5 or more: the review of this change
  saw 2 of 2,500 first layouts refused on `main` at limits 5 and 8, with every RTT at 1 ms. With equal limits of 2, 3, 4
  and 5, none of 8,000 first layouts was refused on `main`.
- The smallest room it was seen in here has 7 players; the review saw one of 6. It grows with the room: at limit 2, all
  12 first layouts of 50 players were refused, and all 12 of 100.
- Reach: the smallest degree limit a room may be given is 2; the default is 5. No app or game in the repository sets 2.
  The ALM conformance lane does, for a room of three.
- Options: D660's way, all pairs for every tree rebuild; or all pairs only when the measured tree is unfinished. The
  first refuses nothing either, but it changed 1,642 of the 6,932 layouts that were already valid.
- Decision: the second. The tree is built from the measured graph as before. Only when it does not reach every player is
  it built again from the graph of all pairs, where a player with a free link can always take the next one.
- After the change none of the 7,200 plans is refused, and all 6,932 layouts that were valid are the same. A refresh
  compares the running tree with the rebuilt one, so it may now adopt a rebuilt tree that was unfinished before.
- Cost, only for a tree that is built again: at limit 2 the median plan took 59 ms instead of 29 ms for 100 players, and
  489 ms instead of 231 ms for 200 (12 plans each). The measured plan duration includes the second graph; the graph
  count and the graph duration hold it too.
- Code and tests: `createRebuiltTree` in
  `packages/shared-server/rallar-system/topology/planning/rtc-topology-planner.ts`;
  `packages/tests/shared-server/rallar-system/topology/planning/rtc-topology-measured-tree-reach.test.ts`.
- Database writes outside AppInbox: none.
- Source: the orchestrating session's answer of 2026-12-24.

### D1308

- Date: 2026-12-24
- Status: In force. Not the maintainer's own answer: decided by the orchestrating session under delegation, and open to
  being overturned by the maintainer.
- Other entries: D1209 lets a page send its hunter's plan only when the round is certainly over; that stands. The
  "Resolve Timed-Out Round" button it describes now appears 5 s after the shown end
- Question: How does the plan that a page sends at the end of a Relic Hunters round still count?
- Fault: a page sends the plan its hunter chose but did not submit once the server's time is certainly past the shown
  end. A tournament's server ended the round at that same end, so the plan was refused and the hunter did nothing.
  Counted on `main` 0c00cf4e8 in Chromium with four players and nothing forced: 38 of 40 chosen plans were lost in two
  full matches, and 11 of 12 in a third, shorter run.
- Options, each measured in Chromium on the in-memory server, with four players who choose a move and do not submit it:

  | Option                                  | Added round trip | Plans that counted | Sent plan decided, against the shown end |
  | --------------------------------------- | ---------------- | ------------------ | ---------------------------------------- |
  | A: the server waits after the shown end | none             | 18 of 18           | 0.6 s to 1.7 s after                     |
  | A                                       | 0.3 s            | 18 of 18           | 0.6 s to 1.8 s after                     |
  | B: the page sends 2 s before the end    | none             | 18 of 18           | 0.8 s to 1.8 s before                    |
  | B                                       | 0.3 s            | 18 of 18           | 0.7 s to 1.8 s before                    |

  Both together were not measured: B alone loses nothing here that A keeps, and brings B's cost with it.
- Decision: A. A round ends without the plans it lacks only 5 s after its shown end. B takes the last seconds of
  choosing from every hunter in every round: a round ends as soon as every plan is in, so a later change is refused.
  - The countdown does not change, and a round still ends at once when every active hunter's plan is in. Only a round
    with a hunter who sends nothing lasts 5 s longer.
  - The rule is one function, `computeRelicRoundClose`. The server's round clock, the "Resolve Timed-Out Round" command
    and that button follow it, in tournaments and in lobby games. Any hunter could press the button before, and skip a
    plan that was on its way.
  - Nobody learns another hunter's plan by waiting: until the round ends, the page is told only who has planned.
  - The page says "Time is up — submitting your plan…" from the send until the server has answered. While the round
    still waits, a send that failed goes again after 1.5 s; after that every 5 s, as before.
- The repair counted in the same way, on PostgreSQL:

  | Added round trip | Plans that counted | Sent plan decided after the shown end |
  | ---------------- | ------------------ | ------------------------------------- |
  | none             | 35 of 35           | 0.5 s to 1.7 s                        |
  | 0.3 s            | 24 of 24           | 0.6 s to 1.5 s                        |
  | 0.4 s            | 23 of 24           | 0.6 s to 1.6 s, one 4.6 s             |

  The first row is two full matches. These runs had the earlier 5 s retry; one match on the finished code at 0.3 s kept 14 of 14. The plan missing at 0.4 s was never sent: its
  page had received nothing for the last two minutes of the run; why is not traced. Pages refuse a clock answer that took over 0.5 s, so
  they hardly stay connected at that delay; longer ones could not be measured.
- Under load: with six busy processes on the 4-core test machine and 0.3 s added, 96 of 103 chosen plans counted. Three
  runs without #1317 and #1332 lost 4 of 54, three runs with them lost 3 of 49, so those changes are not the cause.
  - All 7 lost plans were chosen on a page whose connection was replaced between 3.5 s before and 1.5 s after the shown
    end; 2 more such plans counted. Of the 94 other plans none was lost. 4 of the 7 were never sent, 3 were sent about
    5 s after the end.
  - The replaced connections had mostly lasted 30 s or 31 s, the age at which a page gives up its last clock answer. By
    reading, that is the limit of D1199: an answer that takes over 0.5 s is refused. The refusals were not recorded.
  - One run on the same code with neither load nor added delay replaced no connection and kept 18 of 18.
- Limits: in a tournament, a plan that arrives more than 5 s after the shown end is lost, as from a page without a
  connection. A send over the socket that gets no answer counts as failed only after up to 30 s, so it is not tried
  again in time. In a lobby game a late plan counts until a hunter presses the button.
- Rollout: the games server has to be rolled out. A round deadline saved before the rollout is due at the shown end and
  still ends its round. A page loaded before it offers the button 5 s too early, and the server refuses the press.
- AR Eye Hunter's tournaments do not have this fault, by reading: their controls are sent while the match runs, and no
  chosen action waits for its end. Relic Hunters has no computer players.
- Database writes outside AppInbox: none.
- Code: `packages/relic-hunters/src/compute-relic-round-close.ts`, `packages/relic-hunters/src/rules.ts`,
  `packages/relic-hunters/server/relic-tournament-deadline.ts`,
  `apps/relic-hunters-v1/src/game/runtime/read-relic-round-clock.ts`, `apps/relic-hunters-v1/src/game/use-relic-turn.ts`.
- Tests: `relic-tournament-clock.test.ts`, `relic-game.test.ts`, `relic-server-clock-controls.test.ts`,
  `relic-round-end-plan.test.ts`, `relic-round-server-clock.test.ts`.
- Source: the orchestrating session's answer of 2026-12-24, and #1335.

### D1314

- Date: 2026-12-23
- Status: In force
- Other entries: D889 to D892 (the plan's first four rulings)
- Question: "Adaptive ALM slice 1 has started in a sub-session. Before ALM 1.0, where should the browser's
  link estimate (receipt latency, loss, backpressure) be reported?"
- Options:
  - "Diagnostic read (Recommended)": "A separate browser read marked diagnostic and stated as outside the 1.0
    public surface. The shape can change freely until a mechanism has passed its benefit gate."
  - "In readUsage()": "Add it to rallar.messages.readUsage() now, as the plan first said. Simplest for
    developers, but the unproven shape becomes part of the 1.0 public surface."
  - "Admin realtime read only": "Operators only. The estimate lives in the browser, so the page would have to
    send it to the server, which departs from principle 3 (the wire never carries a measurement)."
  - "Not reported yet": "Slice 1 builds and tests the estimate but exposes it nowhere; only tests and slice
    2's lane read it. Reporting is decided after 1.0."
- Decision: "Diagnostic read (Recommended)".
- Reason: not recorded beyond the option's text.
- Code and tests: none changed by this entry. Slice 1 of the plan builds the read.
- Database writes outside AppInbox: none.
- Source: the maintainer's answer of 2026-12-23 to the orchestrator's question, relayed by it word for word;
  [`plans/active/alm-adaptiveness.md`](../../../plans/active/alm-adaptiveness.md), section 2, ruling 5; #1314.

### D1315

- Date: 2026-12-23
- Status: In force
- Other entries: D1314 (the read is diagnostic and outside the 1.0 surface)
- Question: "Adaptive ALM slice 1: where should the diagnostic link-estimate read sit on the browser object?
  Today the only diagnostic read is rallar.rtc.diagnostics(); rallar.messages has readUsage() and no
  diagnostic member."
- Options:
  - "Method on messages (Recommended)": "rallar.messages.readLinkEstimateDiagnostics(), beside readUsage(),
    as rallar.rtc.diagnostics() sits on rallar.rtc. Documented as diagnostic and outside ALM 1.0. Cost: the
    1.0 messages interface gains one member name, though not a 1.0 shape."
  - "diagnostics sub-object": "rallar.messages.diagnostics.readLinkEstimates(): a new namespace that later
    diagnostic reads (QoS level internals) can join. Cost: a new namespace for one read today."
  - "Off the rallar object": "An exported function that takes the rallar instance. The 1.0 messages interface
    stays untouched. Cost: harder to find, and it needs a new access path into the connect's internals."
- Decision: "Method on messages (Recommended)".
- Reason: not recorded beyond the option's text.
- Code and tests: none changed by this entry. #1315, slice 1 of the plan, builds the read.
- Database writes outside AppInbox: none.
- Source: the maintainer's answer of 2026-12-23 to the orchestrator's question, relayed by it word for word;
  [`plans/active/alm-adaptiveness.md`](../../../plans/active/alm-adaptiveness.md), section 2, ruling 6; #1314.

### D1316

- Date: 2026-12-24
- Status: In force
- Other entries: D1314, D1315 (the diagnostic read the estimator serves)
- Question: "Which do you want for the bundle budget: raise to 388 KiB, or lazy loading?" Put with these
  figures, measured by the slice's session on Node 26 with `check:browser-bundles`: `browser/rallar.ts` is
  383.2 KiB brotli on `main` (56b9520) and 385.7 KiB on #1315 merged with it, against a budget of under
  385.0 KiB, so the bundle check fails; the link estimator costs about 2.5 KiB.
- Options:
  - "Raise the budget to 388 KiB (recommended)": "The pull request states the reason, and about 2.3 KiB of
    headroom remains."
  - "Keep 385 KiB and load the estimator lazily", on the first call to the diagnostic read: "It then misses
    every observation before that call, and a later adaptive mechanism would need it loaded from connect
    anyway."
  - Two options put earlier were withdrawn by the measurement: handing off as is cannot pass the check, and
    shrinking the code alone would need to recover more than 0.7 KiB, which the session did not expect.
- Decision: "raise the budget to 388 KiB".
- Reason: not recorded beyond the option's text.
- Code and tests: #1315 raises the `browser/rallar.ts` budget in `packages/shared-web/bundle-budgets.json`.
- Database writes outside AppInbox: none.
- Source: the maintainer's answer of 2026-12-24 to the orchestrator's question, relayed by it word for word;
  #1315.

### D1309

- Date: 2026-12-24
- Status: In force. Not the maintainer's own answer: decided by the orchestrating session under delegation, and open to
  being overturned by the maintainer.
- Question: When do the rows end that a retention write leaves for a temporary room?
- Before: the write's presence-summary entry and its receipt were made without an end, and what the summary expands to
  took over the entry's expiry. The write's notices already ended one finished-retention window after the attempt.
- Decision: the entry and the receipt end like the notices, one finished-retention window
  (`RALLAR_APP_INBOX_FINISHED_RETENTION_MS`) after the attempt. A receipt is only read to replay its own command, and
  the command's own row ends after the same window.
- From the attempt, not from the ingress as for other commands: the write's notices already count from it, and a command
  that waited longer than the window would otherwise write rows that have already ended.
- Unchanged, and without an end: the permanent identity of a deleted room, which reserves the room's name; the room's
  event rows; and its topology rows. None of them is a publication or a receipt of the retention write.
- Rows that are already stored keep the expiry they were written with. A stored topology queue row keeps the later of its
  own end and that of the work merged into it.
- Evidence: ten temporary rooms, created and archived on three API processes with PostgreSQL, once before and once after
  the change. Queue rows without an end: 90 before, none after. Receipts and publication proofs without an end: 40
  before, none after.
- Code and tests: `packages/shared-server/rallar-system/group-state/retention/compute-group-retention-write.ts`;
  `packages/tests/shared-server/rallar-system/group-state/retention/group-retention-row-expiry.test.ts`.
- Database writes outside AppInbox: none.
- Source: the orchestrating session's task of 2026-12-24.
