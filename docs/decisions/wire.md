# Rallar Wire decisions

Rallar Wire is the platform's promise about what its products cost in bytes: the wire rules, the
meter and the two budgets.

| Id          | Decision                                                           | Status   |
| ----------- | ------------------------------------------------------------------ | -------- |
| [RW1](#rw1) | Two budgets: bytes on the wire and bytes before compression        | In force |
| [RW2](#rw2) | Rallar is the subject; application protocols are outside           | In force |
| [RW3](#rw3) | The wire meter and the budgets are black-box capabilities          | In force |
| [RW4](#rw4) | The ALM envelope changes as planned work, with no migration        | In force |
| [RW5](#rw5) | The Grumpy Town budget is what the platform alone reaches          | In force |
| [RW6](#rw6) | A byte-counting proxy measures compressed bytes                    | In force |
| [RW7](#rw7) | The envelope version lands after ALM 1.0                           | In force |
| [RW8](#rw8) | The `audit.createdBy` check goes with `audit`, with no replacement | In force |

### RW1

- Date: 2026-12-01
- Status: In force
- Question: What does Rallar budget when it limits what a product sends?
- Options: not recorded
- Decision: Two budgets. One for bytes on the wire (player data usage, server egress) and one for bytes before
  compression (parse time, memory and battery on phones). Each budget is stated twice.
- Reason, as the plan states it: Compression must not hide waste.
- Code and tests: `plans/active/rallar-wire.md`
- Source: `plans/active/rallar-wire.md`, "Product decision"

### RW2

- Date: 2026-12-01
- Status: In force
- Question: Whose traffic does Rallar Wire govern?
- Options: not recorded
- Decision: Rallar is the subject. Grumpy Town is the example workload that shows the effect, and other apps in the
  repository serve as further examples when one is needed. Application protocols, such as Grumpy Town's checkpoint
  format, are outside.
- Reason not recorded
- Code and tests: `plans/active/rallar-wire.md`
- Source: `plans/active/rallar-wire.md`, "Product decision"

### RW3

- Date: 2026-12-01
- Status: In force
- Question: Who owns the wire meter and the budgets?
- Options: not recorded
- Decision: The Rallar black box is in the loop. The meter and the budgets are black-box capabilities.
- Reason, as the plan states it: So a recipe run reports wire cost the same way it reports delivery.
- Code and tests: `plans/active/rallar-wire.md`
- Source: `plans/active/rallar-wire.md`, "Product decision"

### RW4

- Date: 2026-12-01
- Status: In force
- Question: How does the ALM envelope change for Rallar Wire?
- Options: not recorded
- Decision: The ALM envelope changes as planned work. No migration code is written and no app needs a migration.
  The repository stays consistent: every producer, decoder, test, recipe and document moves to the new envelope in
  the same change.
- Reason not recorded
- Code and tests: `plans/active/rallar-wire.md`, `docs/rallar-alm-upgrade-rule.md`
- Source: `plans/active/rallar-wire.md`, "Product decision"

### RW5

- Date: 2026-12-23
- Status: In force
- Other entries: confirms RW2
- Question: "Whether the Grumpy Town guest budget before compression moves to what the platform alone can reach, or
  Grumpy Town's move to value channels comes into this plan as the example's own change."
- Options: the two the question names. The session recommended the first: "Keep the app out of scope and move the
  budget to what the platform alone reaches".
- Decision: "record all four recommendations as rulings in the plan". The guest budget before compression is what
  the platform alone reaches with the app unchanged, set from the meter's figure for the platform's own encoding
  levels. Grumpy Town's move to value channels is a line in `plans/backlog.md`.
- Reason, as the recommendation gives it: The ruling of 2026-12-01 (RW2) made Rallar the subject and put application
  protocols outside; a budget the platform cannot meet without an app change reverses that. Grumpy Town stringifies
  its snapshot and then its frame before the platform adds two levels of its own.
- Code and tests: `plans/active/rallar-wire.md`, `plans/backlog.md`,
  `apps/grumpy-town/src/match/agreement/match-snapshot.ts`,
  `apps/grumpy-town/src/match/realtime/town-match-transport.ts`
- Source: [PR #1313](https://github.com/intact-software-systems/ar-eye-hunter/pull/1313); the maintainer's answer
  in the session that reviewed the plan

### RW6

- Date: 2026-12-23
- Status: In force
- Question: "How the meter measures compressed bytes on the wire: a proxy, server socket counters, or a Derived
  figure only."
- Options: the three the question names. The session recommended: "A byte-counting proxy in the black-box run, with
  the Derived deflate figure kept beside it".
- Decision: "record all four recommendations as rulings in the plan". A byte-counting pass-through proxy between
  agent and API gives the measured figure per connection. Deflating the recorded frames is kept beside it as a
  derived cross-check and is the only per-topic figure on the wire. On-the-wire budgets are per receiver, so they
  rest on the proxy.
- Reason, as the recommendation gives it: A browser's WebSocket API and Playwright's frame events report a payload
  after decompression, and the server's counter measures the text before it. A proxy counts real bytes without
  touching either end and works the same for browser and headless agents. No server counter of compressed bytes was
  found, and one would depend on Bun internals.
- Code and tests: `plans/active/rallar-wire.md`
- Source: [PR #1313](https://github.com/intact-software-systems/ar-eye-hunter/pull/1313); the maintainer's answer
  in the session that reviewed the plan

### RW7

- Date: 2026-12-23
- Status: In force
- Question: "Whether the envelope version lands before or after ALM 1.0 and the hosted upgrade rehearsal."
- Options: before, or after. The session recommended: "After ALM 1.0 and the hosted rehearsal row".
- Decision: "record all four recommendations as rulings in the plan". The envelope version of RW4 lands after the
  last ALM 1.0 exit criterion and the hosted row of the upgrade rehearsal (D1133). The meter, compression, the
  duplicate snapshot page, silent liveness and room deltas do not wait for it; a payload shape any of them changes
  follows the upgrade rule.
- Reason, as the recommendation gives it: About 250 files build or parse `payload.resource` as a string, and a
  change that wide makes each open 1.0 exit criterion harder to close. Rewriting the captured frames shows
  compression takes the Grumpy Town guest from about 60 KiB/s to about 4.7 KiB/s on the wire without the envelope,
  which adds a further drop to about 2.9 KiB/s.
- Code and tests: `plans/active/rallar-wire.md`, `docs/rallar-alm-upgrade-rule.md`,
  `packages/shared/al-contracts/al-contract.ts`
- Source: [PR #1313](https://github.com/intact-software-systems/ar-eye-hunter/pull/1313); the maintainer's answer
  in the session that reviewed the plan

### RW8

- Date: 2026-12-23
- Status: In force
- Question: "What replaces the `audit.createdBy` check once `audit` leaves the envelope."
- Options: not put as options. The session recommended: "Drop it with no replacement, after one confirmation".
- Decision: "record all four recommendations as rulings in the plan". The comparison of `audit.createdBy` with
  `id.senderId` goes with `audit` and nothing replaces it. The condition: the envelope change first confirms that no
  producer relies on the two differing. If one does, that intent gets an explicit field and the maintainer is asked
  again.
- Reason, as the recommendation gives it: The publication proof classes `audit` as `excluded`, so the field is
  unsigned and the comparison proves nothing a signer attests. Both readers go on to check topic, type, expiry,
  targets and revisions.
- Code and tests: `packages/shared/api/state-snapshot-page.ts`,
  `packages/shared-web/browser/state-cache/is-rtc-topology-current-state-message.ts`,
  `packages/shared/al-contracts/publication-proof/al-publication-proof.ts`
- Source: [PR #1313](https://github.com/intact-software-systems/ar-eye-hunter/pull/1313); the maintainer's answer
  in the session that reviewed the plan
