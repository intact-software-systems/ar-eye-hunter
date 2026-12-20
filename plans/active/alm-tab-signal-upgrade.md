# ALM upgrade rehearsal (G5)

Status: not started; its own pull request after #1205 merges. #1205 built the signal that tells an open tab to reload
(C1, D1116 Q1 to Q4 and Q6 to Q8); Git history holds this plan's slices for it.

## Open ruling (#1205, D1116 Q8, provisional since 2026-12-20)

"After a player goes from a match result back to the tournament bracket and the page then reloads, should the result
show again?" Options: "Keep the rule for every reload and change the journey"; "Remember the outcome only when the
reload signal is held at that return (Recommended)"; "Drop the sessionStorage memory". Answer: the recommended option,
decided overnight under the maintainer's standing instruction of 2026-12-20 by the analysis session, not the
maintainer's own pick; awaiting the maintainer's ruling. As built, the page decides at the reload: a reload the
signal starts marks the tab, and only the page it opens honours the remembered return, so a signalled reload stays
quiet at the bracket whether the signal came before or after the return, and a reload by hand shows the result again.
D1116 records the options' consequences.

## What the readiness plan asks

From `plans/active/alm-v1-production-readiness.md`, section 5.4, row G5 (Should): "No upgrade window was run against a
previous build" (D733: "the upgrade windows of `copyCarriers` and `al.control.nack.v5` against a running previous
build" were not shown). Exit criterion 7: "There is an upgrade rule. Written, signalled to an open tab, and rehearsed
once against the previous build." `docs/rallar-alm-upgrade-rule.md`, rule 6 and "The rehearsal", states it not run.

## Ruling (D1116 Q5, 2026-12-19)

"Local script after merge, then hosted row (Recommended)": locally, scripted, after C1-b is on `main`, with a hosted
observation at the maintainer's next real deploy. The signal can be seen in a rehearsal only when the _previous_ build
already reads the server's build, so the previous build is a `main` commit that holds #1205.

## The script

A script runs two local builds against one database: previous = `main` with C1-b, new = a later commit that also bumps
`AL_ADMISSION_SCHEMA_ID`, both started with their own `RALLAR_BUILD_ID` and `RALLAR_BUILD_COMMITTED_AT_EPOCH_MS`. It
starts the previous API and SPA, opens pages in Chromium and WebKit (Firefox noted), stops them, starts the new build on
the same ports and database, and records: the open page's reload signal (server build newer), the reclaim when a new
page opens and the old page's `superseded` with `storage-reclaimed`, and what the limits page lists under "Upgrade
skew". The result is a row in the upgrade rule's rehearsal table. Then the maintainer records one row from the next real
Hetzner deploy.
