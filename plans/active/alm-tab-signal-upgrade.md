# ALM tab signal and upgrade rehearsal (C1, G5)

Status: evidence phase. Branched from `main` `c3bc711240` on 2026-12-19. The pull request is the delivery record.

## What the readiness plan asks

From `plans/active/alm-v1-production-readiness.md`, section 5.5, row C1 (Blocker): "A 1.0 needs the rule written
down for an application developer, a signal that tells an open tab to reload, and one rehearsal against the previous
build (G5)." Decision 5, ruled 2026-11-27: "no freeze, and a written upgrade rule: web and API deploy together, an
open tab is told to reload, the limits page lists what a skew costs, an unreadable browser store is reclaimed, and the
rule is rehearsed once (C1, C2, G5)." Section 5.4, row G5 (Should): "No upgrade window was run against a previous
build" (D733: "the upgrade windows of `copyCarriers` and `al.control.nack.v5` against a running previous build" were
not shown). Exit criterion 7: "There is an upgrade rule. Written, signalled to an open tab, and rehearsed once against
the previous build." Queue item 8 holds the work.

`docs/rallar-alm-upgrade-rule.md` states rule 3 ("An open tab is told to reload ... Not built") and rule 6 ("The rule
is rehearsed once ... Not run").

## What is already met (not rebuilt)

- The written rule (#1001) and the skew costs on the limits page.
- The reclaim (C2, #1146, #1197): a page's first open of a database of another schema empties it; a document that
  opened it before refuses it with `ALStorageSchemaMismatchError` and keeps it.
- The browser fact under the signal: in a real browser a reclaim by a second page delivers one `versionchange` to the
  page holding the database open, which closes its connection, and that page's next open refuses
  (`browser-al-schema-reclaim-two-tabs.spec.ts`, "a second page reclaims a database the first page holds open under
  the old schema").

## What remains

Recorded as the evidence lands; see the pull request.
