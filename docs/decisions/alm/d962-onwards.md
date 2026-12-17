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
- Options: in the record below.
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
- Other entries: amends D876.
- Question: T1 ruling 13: which sends ask for the ordering report?
- Options: in the record below.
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
- Options: in the record below.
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
- Options: in the record below.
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
- Options: in the record below.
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
- Status: In force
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
  [`plans/active/alm-fallback-continuity.md`](../../../plans/active/alm-fallback-continuity.md) at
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
- PL22, carried by [D519](d477-d681.md#d519). #777 lists it as: "the responder re-checks a repair
  target's `subscribe` and frozen membership (skipped under `hop`/`subtree`); a repair control from a
  peer other than its channel is refused `unauthorized`."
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
  [`plans/active/alm-fallback-continuity.md`](../../../plans/active/alm-fallback-continuity.md) at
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
- Status: In force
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
- Status: In force; amended by D1109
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

### D1109

- Date: 2026-12-12; changed 2026-12-13, 2026-12-16 (four times) and 2026-12-17
- Status: In force
- Other entries: amends D190, D713, D718, D181 and D1106 (at a session); supersedes D142.
- Question: an ordered conversation at a browser page can stop for good. A message the sender will
  never resend leaves a gap the page asks for and then waits on forever, and a held message that
  expires or is replaced just as its gap closes is still counted as next to deliver. How should the
  page handle these, and how is the app told? Eleven questions were asked. Eight of them, with
  their options, are word for word at the end of this entry; three ("Expired first", "Receipt" and
  "No repair") are word for word under Decision.
- Options: as asked, below.
- Decision: "Yes, fix it in the browser (Recommended)", "Yes, in the browser now (Recommended)",
  "Callback plus counter (Recommended)" and "Same callback, second type (Recommended)" (2026-12-12),
  then "One listener, skips and resyncs (Recommended)", "Fix both, guard skips (Recommended)" and
  "Rename it (Recommended)" (2026-12-13), then "Keep time, fix tests (Recommended)", "Fix it in #1185 (Recommended)", "State it, design later
  (Recommended)" and "Give up here too (Recommended)" (2026-12-16).
  "Skip listener" replaced the two callback answers: there is no per-channel skip callback, and the
  counter stays.
  - **Gap bound.** At a browser session (any `orderingObserver` but `every-track`) every gap timer
    ends a hold (`heldStart` in `compute-al-inbound-gap-renewal.ts`). Requests 2 and 3 go out as
    before. When the last timer, 7 to 10.5 s after the gap, comes due with the gap still open, the
    page sends no fourth request. It gives up the missing sequences at any position
    (`computeALOrderingHeldEntry`). On a track that has delivered nothing this is D713's bounded
    hold. Above a position it reaches only across the buffered run that follows the gap, and the
    same run ends the next gap through its own range. The copy it enters at waits on the delivery at the position,
    as an omission waits on its prior. Held messages are delivered in order, and an `ordering-skip`
    inbound diagnostic states each skipped range (`fromSeq`, `throughSeq`, `reason: 'gave-up'`).
  - **The rule at a session, as built.** While the app listens, an ordered conversation does not stop
    for good because of sequences that were lost, expired, replaced or omitted, with or without repair:
    after every step, each sequence of a live track that the track has neither passed nor holds,
    below its top held copy, lies in the range of exactly one unfinished timer, and that timer can
    still run: attempts left, and alive at least a track's lifetime from when the sequence opened
    (round 5 below). Every sequence a page
    moves past without delivering is told and counted once, with the reason that is true, except one
    the sender stated was not for this page and the cases under "Limit". A message that is still wanted is not skipped: no later
    gap is cut short. Nothing is delivered out of order or twice. The cases the build leaves are under
    "Limit". It is built at two places:
    - **At delivery.** A delivery whose waited sequence the position passed and no stored slot holds
      steps over it at either observer (`readOrderingPredecessor`: `effect` only while the position is
      below the waited sequence, `resync-required` only when the track is gone). At a session the
      delivery that completes past such sequences states them from its committed completion
      (`recordSteppedOver` in `al-inbound-ordered-delivery.ts`): those between the progress it read
      and the sequence it waited on as `held-message-expired`, and its own sequence as
      `held-message-replaced` when its plan dropped it `superseded`
      (`resolveALInboundUndeliveredOutcome`). This covers a message that arrived in order and expired
      before it was handed over (no listener yet, a page closed first), a held copy that expired as its
      gap closed, and the race where the copy expires between the release's commit and its run.
      Release rows expire with their message. A held copy a newer message of its key replaced is
      stated by the admission that deleted it.
    - **At the hold's end.** The last timer reads the track again and computes the missing range from
      that read, so a copy that arrived meanwhile is not given up and a filled range ends nothing.
      The end reaches across the
      buffered run and across a live copy whose record names a prior the run reaches. It states what
      no live copy's record steps over: the sequences no copy holds as `gave-up` (at a start too) and
      the buffered ones whose copies are gone as `held-message-expired`. The entered snapshot keeps
      the buffered sequences above the new position, expired ones included. Since round 4 below, a
      last timer ends every gap from the position through its own range in one run.
  - **Ruled with the code review, 2026-12-16, header "Expired first", word for word:**

    > Should #1185 also fix one more way an ordered conversation can stop for good in the browser?
    >
    > The case: a message arrives in the right order, but expires before the app takes it. That happens when the app has no listener for it yet, or when the page is closed before the message is handed over. A message lives 30 s by default. Every later message in that conversation then waits on the expired one and is never delivered.
    >
    > Shown with the real RTC receiver: messages 1 and 2 expired while nobody listened, then a listener was added and message 3 arrived. Nothing was delivered. With a listener all along, 1, 2 and 3 arrived.
    >
    > This is not new in #1185; tests of the receiving code give the same result without it. Your earlier rulings cover messages that never came and messages held behind a gap, not this one. The WS server already steps over such a message since #1176.
    >
    > - "Fix it in #1185 (Recommended)": The page skips the expired message, tells the app through the same listener and delivers the rest in order. Failing test first. It runs only in the browser, so nothing changes on the server or in PostgreSQL. Cost: #1185 gets one more code change and another review round.
    > - "Own PR after #1185": #1185 merges with this stated as a limit, and a small PR fixes it afterwards. Until then, a page that starts listening late can lose the rest of a conversation.
    > - "Keep it as a limit": No code change. The limits page says apps must listen before messages expire, and must start a new conversation after such a stop.
    >
    > Answer: "Fix it in #1185 (Recommended)"

  - **Ruled 2026-12-16, header "Receipt", word for word:**

    > This is about #1185, where a browser page gives up on a lost message and goes on with the rest. What should the sender be told about a message that is delivered late because of that?
    >
    > Example: message 2 is lost for good and message 3 arrives. The page holds 3 while it waits for 2, for 7 to 10.5 seconds, and then delivers 3. The sender waits only about 8 seconds for a confirmation of 3, so it can report 3 as failed although 3 is delivered a moment later.
    >
    > On main the sender also reports 3 as failed, but there 3 is not delivered. The new behaviour delivers more, but "failed" is no longer always true. It happened in all three local browser runs.
    >
    > The harm: an app that sends again after "failed" can show the same content twice. It only concerns sends that ask for a confirmation, right after a message that could not be repaired. What should happen?
    >
    > - Options:
    >   - "State it, design later (Recommended)": No product change in #1185. The limits page and API reference say that this failure (receipt-exhausted) can mean the message was still delivered, as they already do for some other cases. The relay test then accepts "failed" for message 3 but still proves it was delivered. The sender work that replaces #1172 looks at letting the page answer "I have it, still waiting". Nothing is designed or measured for that yet.
    >   - "Wait longer, in #1185": The sender waits longer than 10.5 seconds before it reports failed. Fewer wrong reports, but every send that really failed is also reported later. It changes timing for confirmed sends, needs new measurements, and makes #1185 larger.
    >   - "Solve it before #1185 merges": The page answers that it holds the message, so the sender keeps waiting. This is the most correct, but it is a new kind of answer on both sides. #1185 waits until it is designed, built and reviewed, and browser conversations keep stopping on main until then.
    > - Answer: "State it, design later (Recommended)".

    The fact stated: a session holds a receipted copy behind a gap without confirming it until it
    gives the gap up, 7 to 10.5 s after the gap opened (`gapRenewalIntervalsMs` `[1_000, 2_000,
    4_000]`, `gapRenewalMaxStretch` 1.5, `al-message-resource-limits.ts`), while the sender's receipt
    runs out after about 8 s (`maxRepairs: 4`, ack `timeoutMs: 2_000`, `normalize-al-qos-policy.ts`).
    The handle can read `failed` with `receipt-exhausted` although the message is delivered
    afterwards. The limits page, the API reference and the ALM guide say so; the "held, still
    waiting" answer is a backlog entry for the sender track design that replaces #1172.

  - **Ruled 2026-12-16, header "No repair", word for word:**

    > This is about #1185, where a browser page gives up on a lost message after 7 to 10.5 seconds, tells the app, and goes on with the rest. Should that also happen in an ordered conversation sent WITHOUT repair?
    >
    > "Without repair" means the page never asks the sender to resend a lost message. Today such a conversation stops at the first lost message. The page holds everything after it and delivers nothing. The app hears nothing until 256 messages are held, and delivery starts again only after 60 minutes by default.
    >
    > Example: 1 arrives, 2 is lost, 3 and 4 arrive. The app gets 1 and then nothing.
    >
    > None of the apps in this repository send this way. A server app can end up there by accident: the two functions that build server messages use no repair unless the app asks for it.
    >
    > Separately, I am fixing a bug where ONE such message makes a normal conversation stop. That fix is needed whichever you choose.
    >
    > - "Give up here too (Recommended)": The page waits the same 7 to 10.5 seconds without asking for a resend, then skips the lost message, tells the app and delivers the rest in order. This should be the same timer change as the bug fix, so little extra code, but it is not built yet. The price is the same as for other conversations: a message that arrives later than that is dropped.
    > - "Keep it as a limit": No change for these conversations: they stop at the first lost message. The limits page and API reference say so more clearly, and warn server apps that no repair is the default.
    >
    > Answer: "Give up here too (Recommended)".

    Built as one rule in one place, the inbound README's "One timer over every open sequence at a
    session": the rule above holds whatever the copies' repair, and the timer gives the gap up at
    the same 7 to 10.5 s. A run asks for the runs of its range a live held copy that asks for repair
    found missing on arrival (`ALInboundGapRenewal.readAskedRanges`), so a copy without repair causes
    no request, except over a conversation's start with nothing delivered and no live copy held,
    where the page asks as on `main` for what the arrival that armed the timer found missing (the
    timer's `foundMissing`, round 6 below), and a mixed conversation is asked for by the timer
    already running (`al-inbound-session-unrepaired-gap.test.ts`, memory and IndexedDB stores).

  - **Rejected while building it, by measurement.** A seeded session fuzz counted the faulty cases of
    100 a mode (plain, omissions, latest-wins, expiries; seeds 100000 to 100099; oracle: the rule
    above, a copy that arrived after its lifetime counting as not arrived). At `c0f8204c96`: 24, 20,
    42 and 42. A pass of the gone slot at release (`passGoneSlot` over `readGoneSlot`, with release
    rows outliving their message) was the PR's first form and is deleted: it kept a predecessor kind,
    a store read and rows past their message's lifetime, and still stopped the conversation. Point
    fixes at the hold's end and at admission alone left 5, 12, 32 and 13. The step-over at delivery
    with those point fixes left 0, 10, 21 and 4, and stating a replaced plan at dispatch brought
    latest-wins to 9: that is the build. Two variants were reverted: starting a session's progress at
    the entry minus one with no retry of a lower gap made it worse (11, 49, 37 and 13), and filtering
    the end's skips at or below the completed progress changed nothing.
  - **The WS server keeps D1106.** At `every-track` the timers, the fourth request and the holds
    are as on `main`: only a held start ends a hold there (D713). A delivery whose waited sequence
    the position passed and no slot stores steps over it unannounced (D1106), and states no skip. The
    entered snapshot and the released priors at a hold's end are as in #1176, and an end retries nothing:
    over 600 seeded every-track cases (seeds 1, 2 with concurrency and 3 with garbage input, 200 each)
    the deliveries, the stored track and every written row equal `8feaf8fb94`'s, and so do the controls,
    in an order that differs in 27 concurrent cases as it does between two runs of one commit. `al-inbound-held-slot-pass.test.ts` ("the WS
    server, for the same shapes") pins E8 and E9 at D1106's outcome (`[1, 2, 3, 5, 6]`, none
    `resync-required`), H8 and a gap its sender never fills as on `main`, with no skip stated; the
    tests #1176 added pass unchanged but for its session case, which SE6 replaces.
  - **The app is told** through one page listener, `rallar.messages.onOrderingTrackBreak`, of two
    kinds: `skipped` (the conversation's `orderingKey`, `senderId` and `epoch`, `fromSeq`,
    `throughSeq` and `reason`) and `resync-required` (the cursor `onResyncRequired` used to carry).
    A skipped message never arrived, so no channel can be named for it. The page names the
    conversation from the copies it admitted (`onOrderedAdmission`), and a skip whose track no
    admission named yet is told with the next admitted copy. `onResyncRequired`, its per-channel
    registry and `browser-resync-recovery.ts` are deleted. Relic Hunters, the API reference example
    and the black-box harness use the listener. AR Eye Hunter does not listen yet. Each told break
    states `ordering-track-break-reported`, the renamed `recovery-owner-invoked`, on the storage
    port. `readUsage().ordering.skipped` counts the skipped sequences whether or not anyone
    listens.
  - **Lane cells.** `repair-exhausted` over `rtc` expects 3 and 4 after the give-up, with 2 stated
    as skipped (`gave-up-2`). The matrix row stays `undelivered`. `buffered-track-drains` over `rtc`
    holds 2 while 3 messages are sent, which fit in the give-up time at the slowest measured send
    (1,326 ms each). WS keeps 64. The 64-message hand-on drain at a session stays proved by
    `al-inbound-release-promotion.test.ts` ("drains a 64-message buffered track", `addressed`).
    Every ordered cell that expects no skip reads the receiver's
    `rallar.alm.ordering.skipped` after its arming run and asserts it unchanged at the end
    (`to-alm-cell-skip-guard.ts`). The guard is cell-relative because the counter accumulates across
    chained cells. Only `repair-exhausted`, `lost-stream-start-bounded`, `relayed-gap-renewal` and
    `relayed-unreceipted-gap-renewal` are exempt, over `rtc`.
    In a demonstration that was not committed, a sender that never releases seq 2 over `rtc`, with
    the receiver's checks loosened to 1 and 3, failed the guarded cell on `assert-none-skipped` and
    passed unguarded. `relayed-gap-renewal` passed in five `rtc` runs, where its copy came 2.48
    to 3.12 s before the earliest give-up, and in one on `main` (2.80 to 3.32 s), but it and its
    sibling without receipts then failed in both hosted `rtc` jobs: the relay took longer than the
    give-up. Ruled 2026-12-16, "Keep time, fix tests (Recommended)": the give-up time stays, both
    cells expect the skip, the app told and the rest in order, and a new cell proves a message lost
    once is repaired through a relay.
  - **The relayed cells after the ruling.** `relayed-gap-renewal` and
    `relayed-unreceipted-gap-renewal` still fail unless a relay forwarded gap request 3 (2
    unreceipted) or a later one toward the origin for its far receiver. That is read after the run
    from each page's record of the forwards it relayed: its refusal of the NACK as another owner's,
    its association of that NACK and the settled send of the NACK it generated toward the origin.
    No step waits for an origin to commit a request, so an origin's slow store does not fail the
    cell: in #1176's hosted run 49780632544 and `main`'s 48866515327 the cells failed at the origin's
    commit wait, while every receiver had sent its request and a relay had forwarded one in time.
    Each receiver reads at its own page that it sent the request (`sent-request-<n>-<origin>`), and
    each origin holds its second send until every receiver cued that it gave it up: each states `ordering-skip` of 2 alone, reason
    `gave-up`, on that origin's track (`gave-up-2-<origin>`); the owner and recipient-b, where the
    lane's recording listener runs, are told the same skip with the conversation's key and sender
    (`told-gave-up-2-<origin>`, the `ordering-track-break-reported` storage event); the third is
    delivered in order. The released copy is not delivered: no page counts more than the first and
    third of each track once its origins read their handles. The receipted origin reads, once a
    receiver's refusal of the released copy committed, the second's handle not `acknowledged`: its
    receipt's retries ran behind outbound batches of up to 12 s (run 49867042089), so when it runs out
    is not bounded. `relayed-loss-repair` (over `rtc` and `rtc-with-ws-fallback`, three-agent) runs a
    receipted track of six sends from the sender, then from the owner, on a reshaped path: the
    origin loses its own frame of the third, a relay its forward of the fifth. Its skip guard holds,
    and the identity assessment (`assessAlmRelayedLoss`) judges each page's records after the run,
    demanding six things and no more: in some track a relay's loss acted; on each track every
    receiver delivered each send once or gave it up and was told, never both and never neither;
    delivered in order; delivered the last send; a lost send's handle does not read `acknowledged`
    once a receiver gave it up; and the origin stored a repair of each send whose loss acted. A loss
    acted when its release read more rewrites than its arm: a page's fault id serves both tracks, so
    in the `rtc-with-ws-fallback` job of run 49943124345 the sender's release in the owner's track
    read the one rewrite its loss had taken in the sender's own, and the old reading of "at least
    one" counted a loss that never happened and failed the cell for a repair it did not owe. Which
    end each lost send took is recorded, not judged: in run 49867042089 the origin's repair waited
    6.6 s in its outbound batch (rtc). The repair demand is the one a correct run can miss: on the
    slower exposure runner of that run the send's lifetime ended before its repair was stored. A
    slow origin that stores no repair before the send expires fails the cell; that is the known
    sender slowness, and the demand stays (ruled 2026-12-17). Each
    handle read before a loss is armed waits as long as its send lives, 30 s, in this cell alone,
    so a slow receipt cannot fail it; the last send's handle is not read, since the receivers' reads
    judge its arrival. The three-agent family over `rtc` is 3,088 s at worst with the three cells,
    under `ALM_LANE_FAMILY_TIMEOUT_MS` of 3,100 s: 711 s in front of them, `relayed-gap-renewal` at
    788 s, `relayed-unreceipted-gap-renewal` at 783 s, and `relayed-loss-repair` at 806 s.
- Reason: by the last timer the sender has not answered the page's three requests, so waiting
  longer gains nothing from it. The maintainer's question stated the price, and the record keeps it.
- Corrected fact: "Missing message" said the page asks four times over 7 to 10.5 s, then waits
  forever. On `main`, the 7 to 10.5 s bound (D713) held only for a recipient that had received
  nothing on the track. A recipient that had already received something sent its fourth request
  and waited with no bound.
- Limit:
  - A copy that arrives after the give-up, by another route such as a slow WS copy, is below the
    new position: it is dropped `stale` and NACKed `before-entry`, never delivered out of order.
    `al-inbound-gap-give-up.test.ts` pins it. The give-up comes even where no live copy is held
    behind the gap, every held copy having expired: it delivers nothing, and the missing sequence
    arriving later is dropped (`al-inbound-message-runtime.test.ts`, "drops a 1 that arrives after
    the give-up although no live copy was held behind it, and tells the app"). Keeping the gap open
    while nothing live is held was measured and rejected: with 1 lost and one message every 10 s
    living 5 s it delivered nothing and told nothing, while this rule delivers 3 to 8
    (`al-inbound-session-skip-rule.test.ts`). On `main` a session whose copy named no prior never
    ended that hold, so the late 1 was delivered there, and a 1 that never came stopped the
    conversation.
  - A session sends no receipt for a message it gave up. A receipted send's receipt at its origin
    ends `receipt-exhausted` for that recipient (`rtc-relay-gap-give-up.test.ts`).
  - A skip right after a reload is told only with the next delivered message of its conversation.
    With nothing delivered after it, it is counted but not told.
  - A latest-wins copy replaced while held is stated as `held-message-replaced`, though a newer
    value of its key was delivered (`al-inbound-held-slot-pass.test.ts`, H1 and H4). When the
    replacing copy expired before the hold ended, it is stated again as `held-message-expired` and
    counted twice: the fact that it was stated lives on the replacing copy's slot.
  - A copy's statement that sequences below it are not for this page lives only as long as the copy.
    Once it expired they are told `gave-up`, not before 7 s after they opened, and no request names
    them; the conversation goes on (round 5 below).
  - A copy that arrives already past its deadline is refused `expired` and not stored, so a hold
    that passes its sequence tells it `gave-up`, not `held-message-expired`. Telling it expired would
    need a write for a copy past its deadline.
  - A handler that holds a message past its lifetime lets a second worker step over it and tell it
    expired although the first then hands it over (`al-inbound-carrier-prior-below-position.test.ts`).
  - A jump past the 256 window stays refused `resync-required`, told once as a resync, not as a
    skip. A browser send has no epoch, so the remedy is another `orderingKey`, or waiting out the
    track's 60 minute lifetime (`al-runtime-stores.ts`).
  - A hold's end that also passes a sequence it already told can tell it again: the step-over at
    delivery states every sequence from the completed progress on, and what the end told is not
    stored (finding 4 of the second review; with no listener, 2 lost, 4 expiring before the give-up
    and 5 after it: told 2, 4, then 4 and 5). Telling it once needs the same stored record of told
    sequences as a replaced copy does.
  - A sequence sent to others can be told `held-message-expired`: once the copy whose record said
    so expired untaken, the step-over at delivery cannot tell it from one that was this page's
    (finding 5: 1; 3, prior 1, expiring untaken; 4: told 2 and 3 `held-message-expired`). Nothing
    stored says which sequences were for others once that copy is gone.
  - A relay that gave a sequence up forwards no later copy of it.
  - With no listener a break is counted and stated in diagnostics, and the app is told nothing.
  - Round 2 of the review found three stops and a gap given up early, each with its cause, and fixed
    them test first:
    - A release or a late fill could leave held copies behind sequences no timer asked for: a
      timer is armed only for ranges above everything the track held
      (`computeALInboundNewlyMissingRanges`), and a sequence a held copy's record stepped over
      becomes missing, unrevealed, when that copy expires (round 5 below covers it).
    - A hold's end retried for ever when a delivery at or below the position expired untaken: the
      passing end waited for the progress to reach the position. It now steps over the deliveries
      no live copy is left for, states them `held-message-expired` and moves the progress with the
      position (`computeALInboundPassingStart`; the progress validation accepts that step).
    - A session's start hold passed every buffered sequence (D713), giving up a later gap whose own
      timers had not ended. It now reaches the run after its gap, as above a position; the WS server
      keeps D713.
  - The figures after round 2, faulty cases of 100 (plain, omissions, latest-wins, expiries): seeds
    100000 to 100099: 0, 10, 8, 4; 200000 to 200099: 1, 14, 15, 3; 300000 to 300099, held out: 0,
    15, 16, 2. `c0f8204c96` gave 24, 20, 42, 42 and 28, 22, 36, 41 on the first two. No case
    stops: the last send is delivered in all 1,200. What is left is told wrong or twice:
    - A sequence not for the page told `gave-up` (80 sequences): 40 after the copy that stated it
      expired (the limit above). In the other 40 the fuzz's sender left expired or replaced sends
      out of a prior, which then names `0` or a sequence below the page's position; the product's
      record names the last send transported to the recipient, and such a prior is read as no
      information (`isALOrderingInformativePrior`; `al-ordering-window.test.ts` pins it), so those
      are the fuzz's sender, not the product's.
    - A replaced copy told twice: 19 cases (the limit above).
    - A wrong reason (10 cases): 6 told `gave-up` for a copy that arrived; the one traced arrived
      in the same step as the give-up, after it. 4 omission cases told `held-message-expired` for a
      sequence the oracle does not see expire. The second review traced the other 9: the four
      omission cases are the sequence-for-others limit above (finding 5), and five (latest-wins and
      expiry) are copies arriving in the same millisecond as the give-up, where the fuzz cannot tell
      the order.
    - Two `silent` cases are sequences below a latest-wins entry, which owes no start, and two
      `cut-short` cases are the oracle reading a gap's opening from a later copy: those gaps were
      given up 8.9 and 9.3 s after they opened.
    - The WS server is unchanged: over the same 600 every-track cases its deliveries, rows and
      controls equal `8feaf8fb94`'s after round 2.
  - Round 3, the second review of #1185 (at `f65d490874`), fixed test first:
    - Round 2's restart started a second chain over a later gap that had its own timer, so that gap
      was given up 6.02 s after it opened and a 4 arriving at 6.5 s was lost, and requests numbered
      2 multiplied (controls at 30 % loss, 650 messages: 1,778 against `main`'s 738); round 5 below
      holds one timer by construction. Controls at 2, 10 and 30 % loss are 158, 464 and 738, as on
      `main`;
      a 4 arriving at 6.5 s is delivered (`al-inbound-session-gap-timers.test.ts`).
    - A waiting end spent the timer row's 20 attempts, so with no listener for about 7 minutes the
      conversation stopped untold. A waiting end now answers `not-ready` and spends none.
    - One copy without repair in a repaired conversation armed no timer and stopped it untold (1,
      lost 2, 3 best-effort, then at-least-once: only 1 delivered). The "No repair" ruling above
      covers it.
    - `ReleaseInput.carrier` was never read and is deleted.
    - The WS server is unchanged: 800 every-track cases with copies with and without repair (200
      plain, 200 concurrent, 200 with garbage priors, 200 all without repair) give the same
      deliveries, resyncs, rows, acks, stored track, controls and diagnostics as `main`
      (`536662bd83`); in 9 concurrent cases the controls come in another order.
    - The session fuzz with copies with and without repair, 1,200 cases (seeds 100000, 200000 and
      300000, 100 a mode, 1,196 with a copy without repair): no stop, nothing out of order or
      twice, no resync and no request where only copies without repair were held. Before round 3,
      68 of the first 400 stopped. What is left is told: 81 cases leave a sequence below a track's
      first copy untold, where that copy asks no repair and so owes no start (the entry rule
      above); 54 tell a sequence for others `gave-up` and 4 `held-message-expired` (the limits
      above); 20 tell a replaced copy twice (the limit above); 6 tell `gave-up` for a copy that
      arrived in the same millisecond as the give-up; 1 is the oracle reading a gap's opening from
      a later copy (`cut-short`, also before round 3).
  - Round 4, the third review of #1185 (at `ef1bd616b1`), fixed test first. "Exactly one live
    timer" got a checked meaning, `al-inbound-session-gap-rule.test.ts`, which reads the rule from
    the stored rows after every step of seeded cases (copies for others, copies
    without repair, latest-wins, bursts up to 60, late and repeated copies, no listener, reload,
    two lanes of different stretch, two pages on one IndexedDB, 30 % refused commits, sleep). At
    `ef1bd616b1` its committed seeds and the targeted tests gave 9 failed of 233. Round 4's
    hand-on, which armed timers for runs left untimed, is deleted in round 5.
    - An end that had committed and then had to wait spent an attempt and backed off. A last timer
      now ends everything from the position through its own range in one run, and an end that
      committed and waits spends no attempt. A 58-message gap ending in 29 pieces is delivered.
    - Over the track's start, before anything was delivered, a run with no live copy held asked
      nothing; as on `main` it asks again (for what, round 6 below). The sender retransmits a
      requested sequence it sent with repair and sends nothing for one sent without
      (`al-outbound-repair-exhaustion.test.ts`).
    - An end that waited for lower gaps' timers was deleted: a lower gap opened before the timer
      that ends it, so it is not given up before 7 s.
    - What is left is stated on the limits page, each with a test in
      `al-inbound-session-told-limits.test.ts`: a reloaded page is told that messages it delivered
      before the reload were given up; a conversation mixing `local-inbox` and volatile copies is
      told delivered messages were given up; time asleep counts toward the give-up.
    - Controls at 2, 10 and 30 % loss stay 158, 464 and 738, as on `main`. The WS server is
      unchanged: 700 every-track cases (seeds 5000 to 5699) give the same stored outcome as `main`
      (`536662bd83`).
    - `relayed-loss-repair`'s assessment required the relayed loss's repair to be stored after the
      gap request; the exposure job at `ef1bd616b1` recorded the origin's own retry repairing the
      fifth 659 ms before it admitted the request. A repair before or without the request now passes;
      a request admitted must still have come through a relay, and a run with no stored repair
      fails. The cell keeps reading every send before a loss `acknowledged` before arming it: the
      armed rewrite takes the next frame of the cell's type, and only `acknowledged` proves that no
      first frame or retry of an earlier send follows. Its 10 s ack read stays exposed to a slow
      sender store (run 49907450459).
  - Round 5, the fourth review and overview of #1185 (at `97d4c695dd`), fixed test first:
    - An arrival held above everything the track held arms one timer over every sequence between
      the highest held one and itself, also those its record says are for others
      (`computeALInboundNewlyMissingRanges`), so the rule holds by construction, with no hand-on
      and no read of other timers. A sequence for others missing again once its copy expired is
      under that timer already and is not given up before 7 s after it opened; the rule test no
      longer exempts it. The wrong wait it fixes: 1; 4, prior 2, living 2 s; 5, prior 4; 2 at 6.5 s:
      5 was delivered at 14 s, or lost when it lived 12 s; now at 7 s.
    - At a session an end whose copy may not be delivered (a sender out of the room, an unverified
      copy) waits and runs again; it never falls through to the WS server's last request, which
      had stopped the conversation. When the timer would expire before its next run, it hands the
      wait to a timer of the same range and number that names that copy and lives past its expiry
      by the track's lifetime, so the copy is passed once it expired and the conversation goes on.
    - After a committed end the next piece is due at once, so copies that arrived in time do not
      expire between pieces; an end that committed nothing keeps the interval, so an absent
      listener or refused commits cause no busy loop (at most 14 runs in 10 s).
    - The rule test also checks that every copy that arrived above the position is delivered or
      told skipped, and not both but after a reload. At round 5's head 163 cases (50 seeds in each
      of three in-memory modes, 13 on IndexedDB) passed; round 7 below gives the count since.
    - `relayed-loss-repair` counts a loss only when its release read more rewrites than its arm,
      and demands six things and no more (above); it no longer reads the origin's gap request or
      the order of request and repair, and reads no handle of the last send.
  - Round 6, the review of round 5 (at `0bdccc1a6b`), fixed test first:
    - A timer a last timer hands its wait to had the handing row's id when the copy it waits for
      was the one that armed the handing timer: the store kept nothing and the conversation stopped
      untold (the arming copy living 61 s or 120 s over a 60 s track lifetime). The handed row's id
      now also names the time it lives to, which lies past the handing row's, so it is always
      another row, and a run a lease recovery repeats writes the same row
      (`al-inbound-session-gap-timers.test.ts` at 30, 59, 61 and 120 s and a second hand-over to
      another copy, memory and IndexedDB; `al-inbound-gap-renewal.test.ts` for the repeat).
    - Over a conversation's start with no live copy held, a run asked for its whole range, so it
      named sequences the revealing copy's record said were for others, where `main` named only
      what the arrival found missing (1 to b and c, 2 to b, 3 to b and c; c receives only 3, living
      1.5 s: request 3 asked 1-2, on `main` 1). A session's timer now carries what its arrival
      found missing (`foundMissing`, absent at the WS server, whose rows are unchanged) and asks
      that there. The rule test fails a page that names a sequence no admitted copy can have found
      missing, and stages short conversations of short-lived copies whose first copy comes late,
      which reach that state. The sender's check of the requester against the repaired sequence's
      own audience is a fault on `main` too and is left to its own pull request.
  - Round 7, test and text only: round 6's staging reached a case the rule test failed (seed 31,
    one page): 1 arrived first but its saves were refused, so its admission stayed pending; 2,
    whose record names 1 and which owes no start (no repair, or a latest-wins key), entered the
    track; the retried 1 was refused as stale or superseded, untold. That is the entry rule, and
    `main` (`536662bd83`) does the same in all eight combinations of key, repair and refusal
    (ruled 2026-12-17). `al-inbound-session-unrepaired-gap.test.ts` pins both forms. The rule test
    now exempts from "arrived, so delivered or told" only a sequence below the copy the lane
    reported entering the track before any admission had committed; a deliberate break that leaves
    an expired held copy untold above a position, and one that leaves it untold at a held start's
    give-up, still fail it. 326 cases pass: seeds 1 to 50 and 2000 to 2049 in each of three
    in-memory modes, 13 of each on IndexedDB.
- Code and tests: `packages/shared/alm/inbound/gap-renewal/compute-al-ordering-held-entry.ts`,
  `packages/shared/alm/inbound/gap-renewal/compute-al-inbound-gap-renewal.ts`,
  `packages/shared/alm/inbound/gap-renewal/al-inbound-gap-renewal.ts`,
  `packages/shared/alm/inbound/gap-renewal/al-inbound-gap-hold-end.ts`,
  `packages/shared/alm/inbound/gap-renewal/compute-al-inbound-held-track-entry.ts`,
  `packages/shared/alm/inbound/al-inbound-ordered-delivery.ts`,
  `packages/shared/alm/inbound/al-inbound-durable-effect-store.ts`,
  `packages/shared/alm/inbound/al-inbound-effect-intent.ts`,
  `packages/shared/alm/inbound/al-inbound-message-admission.ts`,
  `packages/shared/alm/inbound/track-break/record-al-inbound-ordering-skips.ts`,
  `packages/shared/alm/inbound/track-break/al-inbound-ordering-track-break.ts`,
  `packages/shared-web/browser/messages/browser-ordering-track-breaks.ts`,
  `packages/shared-test/rallar-bb-test/conformance/alm/cell/to-alm-cell-skip-guard.ts`,
  `packages/tests/shared/alm/inbound/gap-renewal/al-inbound-gap-give-up.test.ts`,
  `packages/tests/shared/alm/inbound/al-inbound-held-slot-pass.test.ts`,
  `packages/tests/shared/alm/inbound/al-inbound-session-skip-rule.test.ts`,
  `packages/tests/shared/multicast/rtc-relay-gap-give-up.test.ts`,
  `packages/tests/shared-web/messages/browser-ordering-track-breaks.test.ts`,
  `packages/tests/shared-test/alm-cell-skip-guard.test.ts`,
  `packages/shared-test/rallar-bb-test/conformance/alm/scenarios/relay-path/relayed-gap-renewal.ts`,
  `packages/shared-test/rallar-bb-test/conformance/alm/scenarios/relay-path/relayed-loss-repair.ts`,
  `packages/shared-test/rallar-bb-test/conformance/alm/lane/alm-lane-family-timeout-ms.ts`,
  `packages/tests/shared-test/alm-relayed-gap-renewal.test.ts`,
  `packages/tests/shared-test/alm-relayed-loss-repair.test.ts`,
  `packages/shared-test/rallar-bb-test/conformance/alm/identity/assess-alm-relayed-loss.ts`,
  `packages/shared-test/rallar-bb-test/conformance/alm/identity/assess-alm-relayed-gap-renewal.ts`,
  `packages/tests/shared-test/alm-relayed-loss-identity.test.ts`,
  `packages/tests/shared/alm/inbound/al-inbound-session-gap-timers.test.ts`,
  `packages/tests/shared/alm/inbound/al-inbound-session-gap-rule.test.ts`,
  `packages/tests/shared/alm/inbound/al-inbound-session-told-limits.test.ts`
- Source: the step back on #1179 and the maintainer's eleven answers, 2026-12-12, 2026-12-13 and
  2026-12-16; #1185.

Asked with the header "Missing message", answered 2026-12-12, word for word:

> From "ALM task receiving", after the step back you asked for on #1179. It found the real bug, with failing tests on main.
>
> The bug: a browser page is receiving an ordered conversation, and one message goes missing that the sender will never resend. The page asks for it four times over 7 to 10.5 s, then waits forever. Everything after it is held back: measured, nothing was delivered in 149 s while 298 more messages were sent. From about the 257th held message on, new ones are refused.
>
> How real it is: five different causes trigger it, such as an expired message or a sender who left. The stall appears in 17 hosted test runs, 8 of them on main. #1179 fixes only one of the five causes, one never seen in the 43 hosted runs checked, with about 800 added lines.
>
> The proposal: after the four unanswered requests, the page gives that one message up, delivers what it holds in order, and tells the app which message was skipped. A 4-line trial fixed all five causes in 7 to 10.5 s.
>
> Why it's recommended: by then the sender no longer answers that page's requests, so waiting longer gains nothing from it. The price: a copy arriving later by another route, such as a slow WS copy, is dropped, although today it could still fill the gap. So ordered conversations would promise "in order, and you're told what was skipped" instead of "never skips, but may stop for good".
>
> Not tested yet: stored conversations in IndexedDB, messages with receipts, conversations where only the latest value matters, and a full browser run. The PR must cover these before you're asked to merge it.
>
> Should the browser page give up on a missing message like this?
>
> Option 1, "Yes, fix it in the browser (Recommended)": One small PR, test first, from the failing tests. Replaces #1179, which is closed. 8 existing tests that expect waiting forever change, and the docs are corrected. No stored change in the browser and no write outside AppInbox.
> Option 2, "No, keep #1179": #1179 continues with its two open questions. The other four causes still stop the conversation for good, stated as a limit.
> Option 3, "No, document it only": No fix. The docs say a recipient in the middle of an ordered conversation can stop receiving for good.
>
> ANSWER: "Yes, fix it in the browser (Recommended)"

Asked with the header "Second stop", answered 2026-12-12, word for word:

> Thanks. While you were answering, "ALM task receiving" found a second way an ordered conversation stops for good. Your fix doesn't cover this one.
>
> The bug: a page is holding messages behind a gap. Just as the gap closes, the next held message expires or is replaced by a newer value. The conversation keeps counting that message as next to deliver, and refuses everything after it. Measured on main in a browser session: 1, 2 and 3 delivered, then 5 and 6 refused. The same happens on the WS server with a real sender.
>
> It doesn't recover by itself while the sender keeps sending. The app only hears about it if it has declared a recovery handler; in this repo only Relic Hunters does, and AR Eye Hunter doesn't.
>
> The proposal: pass a held message that has expired or been replaced, and go on to the next. An earlier decision (D718) already does this for expired messages in one other place. The failing tests exist, but this fix hasn't been built or tried yet.
>
> Option 2 writes outside AppInbox. When held messages are released and when a message is put on hold, it changes which rows the approved store alm-inbound-admission writes in PostgreSQL: the conversation's ordering snapshot and progress rows and its buffered message rows (runtime_state_store), written when a WebSocket message is admitted and when a gap-request timer ends a hold. The rule it departs from is "AppInbox is mandatory for every incoming database mutation". The cost of using AppInbox instead: not measured.
>
> Should a conversation pass a held message that has expired or been replaced?
>
> Option 1, "Yes, in the browser now (Recommended)": In the same small PR as the first fix, test first. No stored change in the browser and no write outside AppInbox. The WS server keeps this bug until it's asked about again, with measurements.
> Option 2, "Yes, and on the WS server too": Also fixes the server, in #1176, which already rewrites the same code. Approves the changed writes outside AppInbox described above. Not built yet, so it needs code, tests and a review round, and #1176 takes longer.
> Option 3, "No, document it only": The docs say an ordered conversation can stop for good when a held message expires or is replaced at the wrong moment.
>
> ANSWER: "Yes, in the browser now (Recommended)"

Asked with the header "Skip signal", answered 2026-12-12, word for word:

> From "ALM task receiving", on the browser fix you approved. It stopped before building, because part of what you approved doesn't exist yet: nothing tells an app which message was skipped. (The second fix, passing an expired or replaced message, worked in a prototype.)
>
> Today, an app can listen to diagnostics, but those only say where the conversation resumed, and AR Eye Hunter doesn't listen. It could also notice a jump in the message numbers, but messages that were never meant for it cause the same jump.
>
> Another message type, edge order, already solves this: a channel can declare a callback, onOrderGap, which names the skipped messages. Without it, the skip is still written to diagnostics and counted in readUsage(). The ordered conversations this fix covers refuse that callback today.
>
> That session recommends diagnostics and a counter only. I recommend the callback instead, because you approved telling the app, and an app with no diagnostics listener, like AR Eye Hunter, would otherwise get no message when a skip happens. It also means one way to hear about skips instead of two. I checked that the callback exists in the code; how easily it extends is not tested.
>
> No option writes to storage or touches the WS server. How should an app be told?
>
> Option 1, "Callback plus counter (Recommended)": Extend edge order's onOrderGap to these conversations. An app that declares it is called with the skipped range. Without it, the skip still goes to diagnostics and the readUsage() counter. Cost: the largest public API change of the three, with docs and tests, and each app must add the callback to be told.
> Option 2, "Diagnostics and counter only": That session's recommendation. A diagnostics event names the skipped range, and readUsage() counts skips. Smaller API change. An app that doesn't listen to diagnostics must check the counter itself, and the counter doesn't say which message.
> Option 3, "Document existing facts only": Nothing new. The docs say an app can only tell from where the conversation resumed and from jumps in message numbers. Weaker than what you approved.
>
> ANSWER: "Callback plus counter (Recommended)"

Asked with the header "Callback shape", answered 2026-12-12, word for word:

> From "ALM task receiving", on the skip callback you chose for the browser fix. Everything else in that fix is being built; only the callback waits for this.
>
> You chose to extend edge order's onOrderGap callback to ordered conversations. The code shows that one description of a skip can't honestly fit both. An edge-order skip belongs to one page's stream, which ends on reload and always has a room. An ordered conversation continues across reloads, may have no room, and is identified by an ordering key and epoch. The reasons differ too: gave up waiting, held message expired, held message replaced.
>
> That session recommends option 1, and I agree: apps still have one callback to learn, existing edge-order code keeps working unchanged, and each kind of channel only receives facts that are true for it.
>
> No option writes to storage or touches the WS server, and skips still go to diagnostics and the counter in all of them.
>
> How should the callback carry it?
>
> Option 1, "Same callback, second type (Recommended)": Edge-order channels get today's skip description, unchanged. Other channels that allow ordering get a new one: sender, room or none, ordering key, epoch, skipped messages and reason. Both share one registry. Live channels still refuse the callback. Cost: the public channel definition type splits by its order setting, with docs and tests.
> Option 2, "One combined type": One description with an order field that tells the two apart. Smaller type change, but existing edge-order handlers must check that field first. In this repo, that is the game director relay and the API reference example.
> Option 3, "A second callback": A separate recovery.onTrackGap beside the existing onResyncRequired. No type split, but apps then have two ways to hear about skips, which you chose against.
>
> ANSWER: "Same callback, second type (Recommended)"

Asked with the header "Skip listener", answered 2026-12-13, word for word:

> From "ALM task receiving". The step back proved you right about the skip callback.
>
> Why: a skipped message never arrived, so nobody knows which channel it belonged to. The page only knows which ordered conversation lost which messages.
>
> What the tests showed: option 1 left the affected channel uninformed in 3 of the 4 cases with several channels, and could tell a chat channel it had lost what was really a game round. When nothing followed the skip, nobody was told. One listener for the whole page was right in all five cases.
>
> What we're solving: an app must learn that a conversation lost something, so it can reload its state. The only real user today is Relic Hunters. It already ignores the channel, looks at the conversation's key, and re-reads the game.
>
> Also found: today's callback for "this conversation can't continue" (recovery.onResyncRequired) has the same flaw. If two channels share a conversation, only one is told, or nobody.
>
> I agree with option 1 below: both events are about a conversation, and both get the same response from the app, so one listener at the right level replaces a flawed one instead of adding to it. This replaces your earlier answer, "Same callback, second type". Edge order keeps its own onOrderGap, because there the stream really does belong to one channel.
>
> One known gap: a message skipped right after a reload is reported only with the next delivered message. No option writes to storage or touches the WS server.
>
> How should a page hear that an ordered conversation skipped messages?
>
> Option 1, "One listener, skips and resyncs (Recommended)": rallar.messages.onOrderingTrackBreak reports both skips and "can't continue", with the conversation's key, sender and epoch. onResyncRequired and its registry are deleted; Relic Hunters, the docs example and the test harness move over in the same PR. Cost: a breaking public API change and a larger PR.
> Option 2, "One listener, skips only": The same listener, for skips only. onResyncRequired stays per channel, with its flaw stated as a limit. Smaller now, but an app hears about one conversation's trouble in two places.
> Option 3, "Keep the channel callback": Your earlier answer, calling the channel that resumes. The cases where the wrong channel or nobody is told are stated as a limit.
>
> ANSWER: "One listener, skips and resyncs (Recommended)"

Asked with the header "Test cells", answered 2026-12-13, word for word:

> From "ALM task receiving", on the browser give-up fix. It changes what some browser tests in CI should expect, and that is a gate change, so it needs your OK. No option changes the product.
>
> Two tests expect the endless wait you ruled away, so they fail over RTC with the fix:
>
> 1. repair-exhausted says messages 3 and 4 must not arrive for about 17 s. With the fix they arrive after 7 to 10.5 s.
> 2. buffered-track-drains holds back message 2 while 64 others are sent, then expects all 66. Over RTC the page now gives up on 2 first, so 65 arrive.
>    Over WS both stay as they are.
>
> The bigger risk: several tests catch a lost message today only because the receiver gets stuck. With the fix the receiver carries on, so a sender bug could pass unnoticed. Earlier evidence showed most of these stalls were sender bugs.
>
> I changed one thing in that session's recommendation. It planned to hold message 2 for less than the give-up time and still expect all 66 over RTC. The test's own notes say each send takes about 0.3 to 1.3 s in CI, so 64 sends need at least 20 s, and that can't fit in 7 s. Over RTC the test must send fewer. The full 66 stays on WS.
>
> A third test, relayed-gap-renewal, may also fail. It only changes if a run shows it does, and then it comes back to you.
>
> How should the tests change?
>
> Option 1, "Fix both, guard skips (Recommended)": Test 1 expects 3 and 4 after the give-up, with 2 recorded as skipped. Test 2 over RTC sends only as many as fit in the give-up time, at least 3 held messages, and still expects every one. Every ordered test that doesn't expect a skip must also prove none happened. Cost: one more check in many tests, and a smaller RTC version of test 2.
> Option 2, "Fix both, no guard": The same changes to the two tests only. Smaller, but a lost message could pass unnoticed in the tests that relied on the receiver getting stuck.
> Option 3, "Leave the tests": Both stay red, so the fix can't be merged until the tests change later.
>
> ANSWER: "Fix both, guard skips (Recommended)"

Asked with the header "Event name", answered 2026-12-13, word for word:

> From "ALM task receiving", a small follow-up to your "one listener" answer.
>
> Deleting onResyncRequired leaves a public diagnostics event, recovery-owner-invoked, named after something that no longer exists. A CI test uses that event to prove the app really was told that a conversation can't continue. The name is in the public docs and test output, not in any database.
>
> I agree with renaming it: you asked for no legacy to be kept, and the test should go on proving the app was told. Anyone outside this repo who reads the event by its old name would have to update.
>
> No option writes to storage or touches the WS server. What should the event become?
>
> Option 1, "Rename it (Recommended)": It becomes ordering-track-break-reported, stated once per break when the page's listener is told, for both skips and "can't continue". Not stated if nobody listens; skips are still counted separately. The test, docs and fixtures move in the same PR.
> Option 2, "Keep the old name": Same event, stated when the new listener is told. Nothing to rename, but the name refers to something that's gone.
> Option 3, "Remove it": Smallest. The test relies on the internal "can't continue" result instead, so it no longer proves the app was told.
>
> ANSWER: "Rename it (Recommended)"

Asked with the header "Relay tests", answered 2026-12-16, word for word:

> This is about #1185, where a browser page gives up on a missing message after 7 to 10.5 s. You ruled that the relayed-gap-renewal test only changes if a run shows it must, and then it comes back to you. It has: that test and its sibling without receipts failed in both hosted RTC jobs, because of #1185.
>
> Why they fail: each test holds a message back until the page's repeated requests have come through a relay. That can take 10 s or more, so the page gives up first. The tests assume no message is ever given up.
>
> Is the give-up time too short for relays? I measured it with main's code on hosted runners. On normal runners, all 373 gaps were repaired, the slowest in 5.47 s. On runners I overloaded on purpose, 53 were repaired, 10 of them later than 7 s, and 34 were not repaired within about 30 s. Not tested: a runner that is slow by itself.
>
> No option writes to storage outside AppInbox. How should this be resolved?
>
> - "Keep time, fix tests (Recommended)": The give-up time stays. Both tests still prove that a relay passes the repeated requests on, but then expect the message to be skipped, the app to be told, and the rest to arrive in order. The new measuring test is added to prove that a message lost once is repaired through a relay. Cost: one more browser test, and the time limit for its test group must be raised or the test shortened. It could fail on an overloaded runner.
> - "Give up later": The give-up time becomes longer than the slowest repair measured, 16.5 s, and the tests are adjusted to fit. Some late messages on overloaded devices are then delivered instead of skipped. Cost: every message that is really lost stops its conversation for longer, also on fast devices. This changes the product and needs new tests and hosted runs.
> - "Fix tests, no new one": The give-up time stays and both tests expect the skip, as in the first option, but the measuring test is not added. Smaller and no time limit to change. Cost: no browser test proves that a lost message is repaired through a relay.
>
> ANSWER: "Keep time, fix tests (Recommended)"
