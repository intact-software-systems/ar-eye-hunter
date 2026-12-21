# ALM upgrade rehearsal (G5)

Status: the local script is built and run (2026-12-21, #1221); the hosted row waits for the
maintainer's next real Hetzner deploy, so the plan stays until that row is recorded; G5 and exit criterion 7 close with it (D1133). #1205 built the signal that tells an
open tab to reload (C1, D1116 Q1 to Q4 and Q6 to Q8); Git history holds this plan's slices for it.

## Open ruling (#1205, D1116 Q8, provisional since 2026-12-20)

"After a player returns to the bracket and the page reloads, should the result show again?" Options: "1. Only stay
quiet after an automatic upgrade reload (Recommended)"; "2. Never show it again after any reload"; "3. Always show it
again, as on main". Answer: option 1, decided overnight under the maintainer's standing instruction of 2026-12-20 by
the analysis session, not the maintainer's own pick; awaiting the maintainer's ruling. Built: quiet after an automatic
reload whether the signal came before or after the return; shown again after a reload by hand. D1116 records the
detail.

## What the readiness plan asks

From `plans/active/alm-v1-production-readiness.md`, section 5.4, row G5 (Should): "No upgrade window was run against a
previous build" (D733: "the upgrade windows of `copyCarriers` and `al.control.nack.v5` against a running previous
build" were not shown). Exit criterion 7: "There is an upgrade rule. Written, signalled to an open tab, and rehearsed
once against the previous build." Before #1221, `docs/rallar-alm-upgrade-rule.md`, rule 6 and "The rehearsal", stated it not run.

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

## Result of the local script (2026-12-21)

`npm run rehearse:alm-upgrade` (`tests/playwright/alm-upgrade-rehearsal/run-alm-upgrade-rehearsal.mts`), previous =
`main` `595cec6b41`, new = `2fe3e30b96`, that commit with `AL_ADMISSION_SCHEMA_ID` changed, local and never merged. Two
runs in Chromium, WebKit and Firefox: 7 of 7 checks passed in each (script at `47fd6abd51`). Then the final script:
8 of 8 on the same pair, and 8 of 8 on the real pair, `84b353ee88` (#1205's merge) to `bc0aab0bae` (`main` `7463ca0023`
with the schema id changed, local). The upgrade rule's "The rehearsal" holds the steps,
the measurements, what the script does not show and the table row; the limits page's "Upgrade skew" says which entries
it ran (the signal and the reclaim; no other entry, since neither pair differs in those shapes, and the reclaim empties
the store before a row of the previous shape is read).

Builder's calls, not rulings (D1116 records them):

- The SPA is the deploy's `vite build` served by `vite preview`; the ALM that runs in its tab is the build's browser
  runtime bundled from the same checkout with the same page build, injected into the tab, because the SPA's bundle
  exposes no handle to its facade. The dev server was tried first and refused: Vite's client reloads every tab when its
  server comes back, which a deploy does not do.
- Two contexts per engine: the new tab logs in as another user, or connects on the session the origin already stores.
  The plan named neither.
- What the rehearsal does not prove:
  - the platform's own apps reloading at their safe points (the injected runtime ran; the SPA's own facade was never
    logged in);
  - a page of the new build against the previous API (the window between the Cloudflare publish and the Hetzner
    rollout);
  - more than one API process, a rolling deploy, or a rollback;
  - D733's `copyCarriers` and `al.control.nack.v5` windows and the other "Upgrade skew" entries;
  - Safari, a real network, a CDN or a phone.

What is left:

- The hosted row: the procedure is in the upgrade rule's "The rehearsal" (an idle, logged-in operator page of the
  deployed build open across a real **Deploy Hetzner Controller** dispatch; record its reload and both builds). A
  release that does not change the schema id shows no reclaim. The pull request that records it deletes this plan.
- Ruled 2026-12-21 (D1133), "Close with the hosted row (Recommended)": G5 and exit criterion 7 close when the hosted
  row is recorded at the next real deploy. D733's `copyCarriers` and `al.control.nack.v5` windows are not rehearsed and
  stay stated limits, since no build carrying #1205's signal can precede them.
- Found, shown at unit level in #1223 and ruled: #1195 changed an owned buffered slot's stored shape
  (`delivery.untilMs`) without a schema change, and it is live. A page holding such a slot refuses every later copy on
  that ordered track with no notice until the expiry sweep deletes the slot after its end (up to its end plus 60 s);
  then, when a later copy on the track arrives, the app is told `gave-up` for the dropped copies and, falsely,
  `held-message-expired` for the delivered one. The WS carrier answers the server nothing for a refused copy (shown).
  By reading, a Relic round's `round-resolved` copy held behind such a slot is lost, and a state-sync event is delayed
  until the track's next event after the sweep draws a gap NACK. "Drop it and tell the app" does not cover it. It is
  the second such change, after `copyCarriers`. Ruled 2026-12-21 (D1134), "Add a review check (Recommended)": a
  review-time check is to catch a stored-row shape change without a schema change, and nothing is done for the live
  case. Built in #1228 (D1135): the Release Gate's stored-row shape check. A fifth run, with no schema change (`--same-schema`), showed no reclaim, no
  failing health and every send acknowledged, but wrote no buffered slot (limits page, "Upgrade skew").
- Found, not ALM's: in the other-login context the old tab's facade named the new tab's session as its own. An open
  tab follows the login another tab of its origin stores, without being told; this predates #1205 and needs no
  upgrade. Draft #1222 holds red tests and the question for the maintainer; #1221 does not wait for it.
