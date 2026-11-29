# The parked control's two gaps, and why control replays lose their version fence (R1b)

Queue item 18 of `plans/active/alm-v1-production-readiness.md`. Design only: nothing here is built
until the maintainer rules on the questions in section 6.

Rulings this design follows, word for word:

- 2026-11-28, the parked incoming control, the `admit-control` row, inbound and outbound: "No
  exception; log both gaps (Recommended)".
- 2026-11-29, after the second-path rulings: "Fix both in their own slice (Recommended)": a
  differing control is refused with a NACK instead of dropped, and permission is checked again on
  each replay; design first; any write outside AppInbox is asked separately with an AppInbox option.
- The evening of 2026-11-29: "Fold into the R1b slice (Recommended)": this slice also designs why
  control replays lose their version fence and queue behind claims, the leading candidate, not
  established, for `rtc/three-agent/relayed-unreceipted-gap-renewal` failing on a slow store (G2).
  No change is made to that cell's budgets.

"R1b" is the label of the exception-candidate review of 2026-11-28, not an R-item of the 1.0 plan.
Each finding below is marked `[run]` (a test or probe was run) or `[read]` (code reading).

## 1. The two gaps

In progress.

## 2. The version-fence question

In progress.

## 3. Design

In progress.

## 4. The transport admission path

In progress.

## 5. Files and validation

In progress.

## 6. Questions for the maintainer

In progress.
