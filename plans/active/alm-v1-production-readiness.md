# ALM 1.0: status and the plan to production readiness

Read four times. Twice on 2026-11-26: at `main` `1d19596` with pull request #885 at `8dece84`
(draft), and again at `main` `704a01a`. Twice on 2026-11-27: at `main` `bc84d58`, which recorded
only that #923 and #927 had merged, and at `main` `e30b2c9`, after #885 and the pull requests of
that day had merged. What #943, #948 and #949 changed was read again at `main` `5593e6a` the same
day. A fifth reading, on 2026-11-29, records what merged after #948 up to #973, the rulings of
2026-11-27 to 2026-11-29, and the work in flight on that day; it was carried the same afternoon to
#979 and the maintainer's rulings of that afternoon, and that evening to `main` as #989 left it and
the rulings of the evening. A sixth reading, on 2026-12-02, carries it to `main` at `d573ea3fc`:
the sixteen pull requests that merged after #989 (#988 and #987, which also merged after #989,
are in the earlier list), and the ten ALM pull requests open that day. It was carried the same
day to `main` at `8d6d07993` for #999 and #998, which merged that evening, so eight of the ten are
open; #1021, which merged with them, is not ALM. On 2026-12-03 it was carried to `main` at
`b4ed2cb53` for #1011, so seven of the ten are open. A seventh reading, on 2026-12-22, held the eight
exit criteria and the eighteen rows of the table of 2026-12-18 against `main` at `6979daa`; it is the
first block of section 1, and it corrected section 6 and section 7's table. Section 2 says what each
reading covers.

This file answers three questions: where ALM stands, what is left before it can be called a
reliable part of the Rallar product, and in what order to do it. It is a written multi-slice spec
as `plans/README.md` describes. The pull request of each slice stays the delivery record, and only
the next two slices are concrete here. Sections 3 to 5 are a dated reading and will age; sections 6
to 8 are the plan. The pull request that meets the last exit criterion in section 6 deletes this
file.

Nothing here is a new measurement. Every figure is quoted from a decision row (`D<n>` in
`playground/alm/alm-improvement-plan.md`), a backlog line, a pull request, one of its comments or
a workflow run, and says which. Where a claim was checked against the code or a run for this
reading, the text says "checked".

## 1. Summary

### State on 2026-12-22, re-read against `main` at `6979daa`

This block is newer than the two below and wins where they differ. It does the re-read the block of 2026-12-20 left
out: each of the eight exit criteria of section 6 and each of the eighteen rows of the table of 2026-12-18 was held
against the code, tests, documents and merged pull requests on `main` at `6979daa`. It changes no criterion's wording,
and it rules nothing itself: the rulings made while it was written are recorded as relayed, and each open point below
that still needs the maintainer is marked "to be asked".

How it was read. "Ran" means a test or a command was run for this block, under Node 26; "read" means the code, a
document, a decision entry or a pull request was read and nothing was run. Two lane cells, and their two families
three times, were run here on a PostgreSQL 16 API (31 runs, under "Row 6 against criterion 3" below). No other lane
cell, and no cluster recipe, PostgreSQL integration test, Playwright spec or hosted run, was run for this block; those
stand on their merged pull requests and on the workflow runs named below.

**The eight criteria.** "Yes, 1.0 is ready", the maintainer on 2026-12-29 (D1463). All eight are met since that day, and that answer confirms 3 and 5, which were met by a reading: criterion 2 by D1461 and criterion 8 by D1462, the maintainer's answers; criterion 5 is met since
2026-12-29 (counted here by reading D1392, not ruled met); criterion 6 was open on row 19 alone by the
ruling D1148, and #1234 closed that row (counted here by reading D1148, not ruled met); criterion 3 is met
since #1302 (counted here by reading D1236, not ruled met); criterion 7 is met since the hosted rehearsal of 2026-12-24, as
D1133 ruled.

| # | Criterion                     | State on `main`                                                                             | Exactly what is missing                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| - | ----------------------------- | ------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1 | Scope is named                | Met                                                                                         | Nothing. Ran: `alm-carrier-matrix.test.ts`, 56 of 56; 31 capabilities, `UNPROVEN_CELLS` empty. Read: the limits page and the guide label the preview capabilities, `local-outbox` and `local-inbox` among them since #1235 (D1169, D1170), and name edge order and the exclusive claim as 1.0 modes.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| 2 | No silent loss or duplication | Met, 2026-12-29, by the maintainer's word: "Yes, criterion 2 is met" (D1461)                | Nothing. D1424's shared record of hand-overs and D1293's old tab were named with the question and are confirmed as stated limits. As it stood before the answer: Every Blocker of sections 5.1 and 5.7 is closed, R1 included. Its five leftovers are now closed (one) or printed in the limits page (four), listed below; of the printed ones R7's (D1179) and R18 (D1180) are ruled stated limits. Missing: what the note on 2026-12-22's later rulings below lists as unruled or not on `main` (#1264 and rows 21 to 23 are closed; the relay's cases are ruled, D1215 and D1218), a ruling on the entries of the limits page that are still headed "Stated; not ruled" and say that a message is lost, repeated or held back (what D1326, D1352, D1353, D1355 and D1359 left is ruled a stated limit since 2026-12-26, and ten more entries the same day; six cases D1439 does not cover are ruled limits since 2026-12-29, "State all six as limits", D1457; the two of D1381 and two more cases of D1439 the same day, "State all four as limits", D1459; the filter by an application's own key (`semantic-key`) is ruled out of 1.0 and gone from `main` (D1388, #1432, `769e82af5`), and the last value of a live stream and a late hand-over to the server path are ruled, D1286 and D1249), and then the maintainer's word that the criterion is met. Ruled a stated limit on 2026-12-24: D1295 (below), a send without a receipt that misses a member RTC does not reach. D1287, D1289, D1292 and D1293 were decided under delegation (below); the maintainer confirmed the first three on 2026-12-26. The late hand-over from RTC to WebSocket is ruled a stated limit (D1249). This block does not call the criterion met. Ruled 2026-12-22 (D1148): the relayed signal written again is a row under this criterion, closed by #1236 on `main`; #1229's and D1136 part (a) are printed as limits. |
| 3 | The gate holds                | Met since #1302 (`2abb57302`, 2026-12-23), read from D1236, not ruled met                   | The full scope is required over `ws` (D794), `rtc` and `rtc-with-ws-fallback` (D1236, ruled by the maintainer on 2026-12-23): the Release Gate's `alm-full` lane, two runners a carrier, on every pull request that can change the lane. D702's ten green in a row were there for both when it was asked; the ruling accepts the older failures without a known cause, and a failed job of it is re-run only once its cause is written down. The first fallback red on the production page came minutes after the ruling; it ended the fallback's row of green runs; its cause is the lane's own wait, and #1302 fixed it (section 1).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| 4 | A crash is survivable         | Met                                                                                         | Nothing. The stated bound is 126 s by default since #1201, not 90 s. Read: the three recipes, their place in the required `black-box` cluster lane, and the 1,000-socket proof's assertion under 60 s. The proof's 60 s assertion was missed three times (63.2, 60.1 and 67.0 s); ruled on 2026-12-25 (D1341) that the test counts what is read instead of the time, on `main` since that day (#1377); see the note before "Not verified" below.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| 5 | The first rung is passed      | Met since 2026-12-29, read from D1392, not ruled met                                        | The rung's 16 runs passed on 2026-12-27 (12 on `1ee562edc`, the four with a stopped server on `0abd40831`). The clause on two runs inside a band is closed: two pairs agree, and the six a relay kept from being compared count as they are ("A", D1403). Unproven: that two hosted runs with only direct connections take about the same time. The levels are set ("A", D1414): 95 % within 1 second without a stopped server, 450 MiB for an API process. The stretch rung ran twice on one build on 2026-12-29 and passed both times; the maintainer was told beforehand that the two cannot be compared by D1397, because connections were relayed, so the second could only show a second pass. It ran seven times in all: two passed there, one before, three failed and a first try ended at sign-in (after the table). Rows 12, 13, 14 and 17. Asked for as well, and in no row (read 2026-12-26, listed after the table): the stretch rung (ruled: two runs), the band two runs of a point must agree within (ruled), and by decision 12 a second browser engine (ruled: one run) and a phone (checked by hand by the maintainer on 2026-12-26).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| 6 | The trust contract            | Met                                                                                         | S3 and S7 are closed, S1 and S2 are ruled and built, and what a relay or a co-member can still do is stated. Ruled 2026-12-22 (D1148): the logged-out socket is row 19 under this criterion, closed when #1234 merges; it merged on 2026-12-23 (`2653e3f6a`). What a logged-out socket can still do is in six entries of the limits page; a logout row that never arrives is a stated limit (D1219), and only a repeated logout has no ruling of its own.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| 7 | There is an upgrade rule      | Met, by D1133: "Close with the hosted row (Recommended)"                                    | Nothing. The hosted row was recorded on 2026-12-24 (run 51541869422): the maintainer's page, connected and kept in view on a phone, reloaded by itself. A first try the same day did not pass, very likely because the page had been in the background. The record is in `docs/rallar-alm-upgrade-rule.md`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 8 | It is adopted                 | Met, 2026-12-29, by the maintainer's answer on the capacity: "State tested numbers" (D1462) | Nothing. The limits page says to plan for at most 50 players at once on the present server. As it stood before the answer: Row 15's proof, a game per 1.0 mode, is on `main` since 2026-12-25 (#1252); the receipt record store is `approved` since 2026-12-23 (D1232, #1290). Missing: A1's measured capacity (row 17).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |

Asked for by criterion 5 or by a ruling on the first rung, and owned by no row above (read word for word on 2026-12-26):

- **The stretch rung**, "run and reported": 50 agents as five rooms of ten (D643). A manifest can hold several rooms since D1392. **Ruled by the maintainer on 2026-12-26: "Build it and run twice".** The question was "Should the larger run with
  50 players in five rooms be built and run twice before 1.0?"; the other option was "1.0 without this run", dropped from criterion 5 and stated
  openly. So two hosted `rtc` runs follow the 16; `ws` and the fallback at this size are stated as not run. Built in D1392, on `main` since 2026-12-26 (#1449, `0876cbbb6`): manifest 34, started only by hand, one publisher a room. Told by its commit: a local run of three rooms of five delivered 7,200 of 7,200. **The first of the two failed on 2026-12-27** (52117905643), before any room started: all 50 pages signed in at once, and some
  ran into the test's own time limit for signing in, which did not grow with the number of pages. No message was sent, so it says nothing about
  delivery. Ruled by the maintainer the same day: "A: Allow the test about 2 minutes (my recommendation), then try again" (D1416,
  on `main` with #1461, `46c9f3b51`). **Then, on `46c9f3b51` the same day: one passed, one failed.** 52142421096 delivered 27,000 of
  27,000 copies (median 43.5 ms, 95 % within 136 ms, 6.63 MB relayed, 317 MiB the highest memory of an API process). 52144329329 lost 135 of
  27,000, in two of the five rooms, around a layout change.
  **The cause of 132 of them, told by the coordinating session:** a page counts its failed connection attempts for 180 s from the first one, also while no
  layout wants the connection. One that had failed at the start and was wanted again later was refused for 30 s, and the old route had ended after 7.5 s.
  Ruled by the maintainer the same day: "A", repair it for 1.0 (D1417, on `main` with #1462, `5b32daf9e`). The other 3 copies are one frame,
  overtaken by a newer one at a relay whose room state came late. Ruled the same day: "A", stated as a limit, and the test counts a frame as
  overtaken instead of lost only if the recording proves it (D1418, in #1462 too); that run stays failed. **The first run after that failed
  too** (52173371690 on `5b32daf9e`, 2026-12-27): 4 of 27,000 deliveries lost, none overtaken, all at one page, messages 5 to 8 of one
  publisher, 2 s at the start; median 130.5 ms, 95 % within 333 ms. The sender learned the new layout about 8.8 s after its relay, longer than the
  7.5 s for which the old route is served. Why it learned it so late is under investigation. D1417 and D1418 play no part in it, and the run does not
  show D1417's repair either, because no connection with an old failure was wanted again. **The second failed as well**
  (52260423092 on `4e31a02dd6`, 2026-12-28): 43 of 27,000 deliveries lost and 1 overtaken, in two of the five rooms; all 50 pages took part and none restarted;
  the median lies between 100 and 200 ms, the 95th percentile between 200 and 500 ms. A page that passes messages on dropped the old layout 0.80 and 0.85 s before it had the
  new one, kept the messages meanwhile and then passed on only the newest: 29 of the 43. The other 14 were replaced by a newer one at pages further
  down that waited for the room's state. A page in one room had no new message for up to about 4.7 s, in the other for about 1 s. **Repaired by D1439** (#1498, on `main` since that day, `77c0b804e`): a page keeps its route until the new one works. The maintainer's words: "we should not drop a route before we have a new one. When would that ever make any sense? Only if you actually leave the room." The question was "Should your route rule be built into the product now?", the answer "Build the route rule"; the other option was "Test slow links first". It replaces the sentence of D648 that said the opposite. By its entry, ten pages in one local Chromium whose room news came 1 s late missed 12, 8 and 12 updates in three runs before and none after; 5 s late, 336, 228 and 142 before and 8, 0 and 5 after (read here, not run). The run stays failed. The judge of these runs changed with D1439 too: it counts every layout a page has accepted, because it would otherwise excuse real losses. Of 26 stored runs judged again 25 are unchanged; one that had already failed counts 134 lost and 1 overtaken, where it had 132 and 3.
  **The first run with D1439 passed** (52470134560, 2026-12-29, on `8785eaf18` with the API on `fd638060e`; the two differ in Fjordfall only): 27,000 deliveries, none lost, 7 overtaken: one message at seven pages, half a second after the start, while the room took a new layout. 52 connections were direct, 11 relayed, none unfinished; 14.34 MB went through the relay. The age of a message, clocks not corrected: median 40 ms, 95 % within 159 ms. No page waited longer than 1.0 s for a connection of its current layout while messages were sent, so the request to keep an old route (D1439) was not needed and is not tested by this run. One page without an accepted layout for 0.3 s sent its first message in that gap, and it reached all nine others; that is D1439's main rule at work once, and does not prove that D1439 made the difference.
  **When finished work merges, ruled by the maintainer on 2026-12-28:** "I think we should go ahead with the ready PRs once the evidence is clear and the branches are green. We don't have to wait for 1.0 cleared." (told by the coordinating session). The verdicts were read in the runs' logs, the figures are
  told by the coordinating session. **The repeat on the same build passed too** (52474213762, 2026-12-29): 27,000 of 27,000 arrived, none lost, none overtaken. 42 connections were direct, 7 relayed, none unfinished; 15.99 MB went through the relay. One room changed its layout during the messages, and all its pages had the new one within 0.34 s. No page waited longer than 1.2 s for a connection of its current layout, so the request to keep an old route (D1439) was again not needed and is not tested by this run. The question was "May I run the 50-player test once more now (A), or is one pass enough (B)?", the maintainer's answer "Run it once more". They were told beforehand that the two runs cannot be compared by D1397, because pairs were relayed, so a second run can only show a second pass.
  **All seven runs of manifest 34:** a (52117905643) failed at sign-in; b (52142421096) passed; c (52144329329), d (52173371690) and e (52260423092) failed; f (52470134560) and g (52474213762) passed, both on `8785eaf18` with the API on `fd638060e`. So criterion 5's "The stretch rung is run and reported" is met, and D1392's two runs are made; this is our reading, not a ruling. Not shown: that two such runs take about the same time. D643's condition for trying it is met: make-before-break routing is on `main` since 2026-11-15 (#823,
  D645, which says so itself); its later repairs are #1040 (D792), #1124 (R6), D1352 (#1381), D1373 (#1428) and D1439 (#1498). Not read hosted with 50 agents in one room: manifests 07 and 09 run after 1.0 (D1460).
- **The band.** Criterion 5 asks for "two runs a point inside a declared band"; the campaign document has both runs "agree within a band
  declared from those two runs". **Ruled by the maintainer on 2026-12-26, before any of the 16 runs: "Use this tolerance".** The medians of two runs of
  one point lie within 100 ms and their 95th percentiles within 150 ms, from ages computed again from `events.jsonl` and corrected for each
  page's clock. A pair in which a connection was relayed is "not comparable". Outside the tolerance without that reason: one new pair, then the
  maintainer decides. The other option was "Set it after the runs". The entry is D1397; the command that compares two runs is on `main` with #1449.
- **One phone and one second browser engine** in the first rung, reported and not gated (decision 12). None of the 16 runs is either. **The
  engine, ruled by the maintainer on 2026-12-26: "One run with Firefox" (D1399).** One extra run of manifest 26 with 15 Firefox pages after the 16,
  reported only; it cannot fail criterion 5, and shows neither Firefox beside Chrome nor Safari. The other option was "1.0 without a Firefox run". **It passed on 2026-12-27** (52114577386), 8,400 of 8,400 deliveries. **The phone was checked by hand by the maintainer on 2026-12-26,** about 22:30 UTC, on the
  live Relic Hunters (`main` daae7a37f), one phone and one computer in one room: a round on both, the phone locked for 30 s, and a round after
  it. In the maintainer's words: "yes the phone and computer test worked". It is one check by hand, with no delivery times. The phone, in the
  maintainer's words: "iPhone, Safari, Wi-Fi". Its model and iOS version, the computer's browser and the time to come back are not recorded, and
  mobile data was not tried. It did not read whether a hidden page's checkpoint write finishes.
- **After the rung:** the latency and memory levels are ruled ("A", 2026-12-27, D1414); decision 11 is closed: relay fanout reduction is not built for 1.0, and that a page which passes updates on may not keep up is a stated limit ("State it as a limit", 2026-12-28, D1452). Its other half: a slow page and a vanished player over `ws` are stated limits, and server-side WS backpressure is not built for 1.0 ("A", 2026-12-27, D1400).
  The rules for both are proposed before the figures (`alm-hosted-chain-preparation.md`, 6.1).

Criterion 2, the evidence. R1 is closed: the typed refusal is on `main` (#1002, merged 2026-12-03; the server's
per-track rate, #1150, merged 2026-12-10), and the limits page states the ceiling as measured on `main` in the
room-send cell that #927 built (ran: the browser's and the server's refusal tests, 8 files, 126 of 126). The other
Blockers, R2, R3, R15, R20, R21, R22, T1 and T4, are closed by the pull requests section 6 names (ran: their unit
tests, green; read: their recipes). What keeps the criterion open is its second sentence, "every Decide and Should is
either closed or printed in a limits page an application developer reads". Five leftovers were neither when this
block was written; #1240 closed or printed each on 2026-12-22. Of these five, R7's leftover (D1179) and R18 (D1180) are ruled stated limits: D1157 (2026-12-22, "Printed counts, except losses (Recommended)") lets a printed
entry count only where nothing is lost, repeated or held back.

- R7's leftover: printed, "Ordering", and ruled a stated limit on 2026-12-22 (D1179), after the browser runs in the
  note on the later rulings below. As first put: a latest-wins recipient left out of the frame that
  superseded its last recorded, still unsent sequence is told that sequence as its prior at the next frame. Ran: a
  scratch test on the outbound store in memory (not kept) read `gap` at a recipient holding 1 and told 2, and
  `in-order` when the middle frame kept the recipient. On the RTC mesh fixture (also scratch) the
  recipient asked three times, got nothing, and delivered the later frame about 7.6 s (`none`) and 10.1 s (`receiver`)
  after its send, so since #1195 the wait is bounded and nothing owed is lost. Put to the maintainer on 2026-12-22, since the
  triage wrote of R7 that "a stall on a 1.0 mode is not a limit" (5.1), before that bound. Question, as the
  coordinating session showed it: "May ALM 1.0 ship with this short stall as a stated limit? It affects ordered "latest
  value wins" room messages over RTC. A recipient waits for a message it was never sent when three sends line up: its
  copy of one message is still unsent when a newer one replaces it, the newer one leaves that recipient out, and a
  later one includes it again. In a test fixture it asked three times, then delivered the later message after about
  7.6 s without receipts and 10.1 s with them. No value it was owed is lost. By reading, no production browser opens
  such a track today. Not run in a real browser or on PostgreSQL. The original plan said "a stall on a 1.0 mode is not
  a limit", but that was written before #1195 put a bound on the wait." Options, in order: "Yes, stated limit
  (Recommended)": "The limits page already describes it; it is marked as your ruling. The known fix stays in the
  backlog. Settles this item for ALM 1.0's "no silent loss" criterion."; "Fix before 1.0": "The sender would look up
  what that recipient last received instead of naming the unsent message. The approach is written in the backlog; its
  cost is not measured. The criterion waits for it."; "Measure first": "Reproduce it in a real browser and size the
  fix, then I ask again. #1240 can still merge with the entry marked as not ruled." Answer: "Measure first". So the
  entry stays not ruled, and the measurement is ordered: the case between real browsers over RTC, per receipt mode,
  with the wait's distribution, and the backlog's fix built as a scratch and sized.
- Item 11's fourth leftover (items are section 7's queue items), "a buffered copy is acknowledged at admission":
  closed (D726), and removed from `plans/backlog.md`. #869 stopped the early `delivered` for a repeated copy. Ran: the kept
  duplicate tests (green), and a scratch test (not kept) of the first copy: held behind a gap it sends no ACK under
  `receiver`, `leader` and `subtree`, at a leaf and at a relay, nor at a leaf under `hop`, over `rtc` and `ws`. A relay under `hop` answers
  `forwarded` at once, which is that receipt's meaning: the next hop took the copy.
- The limit #1198 kept (over a bootstrap overlay the retry asks the completed relay again only once no other hop
  still owes; ruled 2026-12-18 "Keep as a stated limit (Recommended)"): printed, "Receipts".
- R18, classed "see R1": printed, "Ordering", and ruled a stated limit on 2026-12-22 (D1180), after its probe was
  repeated (#1243).
- D1136 part (a), the send-time connection check: ruled ("Both checks") and built (#1230, #1291) but for room rows; printed,
  "Carriers", with #1229's duplication (D1148).

**The entries marked "Stated; not ruled", sorted (D1157, 2026-12-22).** Being printed is enough for an entry where
nothing is lost or stuck; one that says a 1.0 message can be lost, repeated or held back needs the maintainer's ruling
first. The page had 30. Three are relabelled: two were already ruled with A7 (a topic the WS server does not carry; a
page that stays connected across a declaration change), and one is stated in the API reference and loses nothing (a page
newer than its API, whose connect is refused). That leaves 27, sorted here by reading their text and, when unsure, as
needing a ruling:

- Outside 1.0 (2): the phone's checkpoint flush (measured on 2026-12-23: it can lose a message on any page that is
  frozen and then ended; ruled a stated limit, D1223); the memory-only server's receipt record.
- Nothing lost, repeated or stuck (3): an ended message told up to 10 s after its lifetime; which older messages of a
  `supersedenceKey` arrive, the newest always arriving; a first-hop wait ending one retry early,
  which its sender is told (measured on 2026-12-23: it can lose a message in a
  narrow case; ruled a stated limit, D1222).
- Added on 2026-12-28 with #1473 (D1440): a page that stays open over a restart that changed a topic from live to stored. By its text nothing is lost or
  repeated, and the sender can read `expired` where `acknowledged` was right; read by the session of #1309 as needing no ruling. The other entry of
  #1473, a page that confirms and closes before its application has the message, is ruled: "Accept it as a limit".
- Added on 2026-12-28 with #1503 (D1432): the entries on `onNoneKept`, the report to a sender of `live` values that a player keeps none of.
  By their texts they say where such a report is missing, late or wrong, not that a message is lost that would arrive without it; read by the
  session of #1309 as needing no ruling under D1157.
- Needs a ruling (22; 23 since #1240 split the late gap renewal from the repair budget), in the twelve questions below.
  Fifteen are ruled limits since 2026-12-22 (D1160, D1172). R7 (question 4) is one too, since D1179, R18 (question 3) since D1180, and of question 1 the hold (D1173), its other
  entry being closed (D1174). The other four are D1126's (question 6); the note after the table says where each stands.

"Ran" names the cited tests run on 2026-12-22 (nine files, 336 passed, and the dead tab's file, 37 passed); a measurement is the page's own and was not
repeated. No fix's cost is measured, except where the row says so.

| Q  | Entries                                                                                           | What an application sees                                                                                                                                                                                          | Carrier and mode                                                                                              | Is the app told?                                                            | Ran, or read                                                                                                                 | Fix known?                                                                 | Recommendation                                                                                                                                                                                                                                      |
| -- | ------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1  | A hold without bound; an older send passed and lost past 32 ended sends (2)                       | Messages of one ordered conversation stop arriving while unreceipted sends go on, or one message never arrives                                                                                                    | `ws` and the fallback's WS leg, at the WS server; hop-ordered; the hold unreceipted only                      | No                                                                          | Ran: the hold's unit test. Read: the loss, measured earlier with a real server                                               | The hold: a design is ruled (D1106), not written. The loss: a backlog item | Ruled 2026-12-22: the hold, "Keep the limit for 1.0 (Recommended)" (D1173); the loss, "Keep the fix (Recommended)" (D1174), on `main`. No production browser sends hop order (D1129)                                                                |
| 2  | An unreceipted send the server refuses for capacity (1)                                           | The message is lost                                                                                                                                                                                               | `ws`; `none`, `hop`, `subtree`; an unordered send, or an ordered one that no later send follows               | No, only an `overloaded` NACK on the wire                                   | Ran: the client's retry test                                                                                                 | None written                                                               | Ruled 2026-12-22 (D1160): "Yes, stated limit (Recommended)"                                                                                                                                                                                         |
| 3  | R18: retained sends not retried to the end (1)                                                    | A message may never arrive on an ordered track under database latency                                                                                                                                             | `ws`; hop-ordered; PostgreSQL                                                                                 | Only with a receipt                                                         | Read: one probe before #885                                                                                                  | Cause not known                                                            | Ruled 2026-12-22 (D1180): "Accept, with new figures (Recommended)"                                                                                                                                                                                  |
| 4  | R7: a sequence never sent (1)                                                                     | A later message arrives 7 to 10.5 s late                                                                                                                                                                          | `rtc` and the fallback's RTC leg; hop-ordered latest-wins                                                     | Yes, `gave-up`, though nothing owed was lost                                | Ran: scratch tests                                                                                                           | Yes, in the backlog                                                        | Ruled 2026-12-22 (D1179): "State it as a limit (Recommended)"                                                                                                                                                                                       |
| 5  | An outage's backlog resent out of order (1)                                                       | Messages of an ordered conversation are skipped after an RTC outage                                                                                                                                               | `rtc`; hop-ordered                                                                                            | Yes, each skip                                                              | Read: hosted runs delivered 12 and 20 of 66                                                                                  | Yes, #1214 and #1216, paused (D1129)                                       | Ruled 2026-12-22 (D1160): "Yes, stated limit (Recommended)"                                                                                                                                                                                         |
| 6  | D1126's four: a session placed below a relay late (4)                                             | A member that a newer layout moves below a relay can miss a message sent around that change                                                                                                                       | `rtc` and the fallback's RTC leg; `receiver`, `leader`                                                        | The sender: the receipt ends `receipt-exhausted` (inferred). The member: no | Ran: the pins of all four                                                                                                    | None written                                                               | Ruled 2026-12-22 (D1160): "Accept (2), prove (1) (Recommended)": all four are run end to end, on `rtc` and with the fallback, then asked again                                                                                                      |
| 7  | A relay's failed leave; a drain while the room connects (2)                                       | Frozen drain: members below the relay can miss live frames until the next layout. Failed leave: the leave rejects and the session stays planned out until a retry, a reconnect or the lease's end; no loss stated | `rtc`; live room sends                                                                                        | Failed leave: the leaver. Frozen drain: no                                  | Read: both (the cited test covers the drain, not a failed departure)                                                         | None written; retry the leave                                              | Ruled 2026-12-22 (D1160), stated limits: "Accept (2), prove (1) (Recommended)"                                                                                                                                                                      |
| 8  | A copy admitted again: other durability; in-memory lane on another instance or after a reload (2) | The same message can be delivered twice                                                                                                                                                                           | Every carrier; the second, volatile lanes                                                                     | No                                                                          | Read                                                                                                                         | None written                                                               | Ruled 2026-12-22 (D1160): "Yes, stated limits (Recommended)"                                                                                                                                                                                        |
| 9  | A conversation record the page cannot read (1); a dead tab's message told by the next tab (1)     | Unreadable record: held messages are dropped, some told wrongly or not at all. Dead tab: `held-message-expired` for a message its handler may have run, so an app acting on that reason can process it twice      | Browser sessions; hop-ordered                                                                                 | Partly: `conversation-broken`. Dead tab: yes, with the wrong reason         | Ran: the unit tests of both                                                                                                  | None written                                                               | Ruled 2026-12-22 (D1160): the record, "None: accept all (Recommended)"; the dead tab, "Yes, stated limit (Recommended)"                                                                                                                             |
| 10 | One receiver's repair budget; a late gap renewal (1)                                              | One receiver that asks too often ends the retries for all, so another can miss the message; a gap renewed after about 8 s is served nothing, the message having ended                                             | Every carrier; receipted hop-ordered                                                                          | The sender, `repair-exhausted`                                              | Read                                                                                                                         | None written                                                               | The budget: ruled 2026-12-22 (D1160), "Yes, stated limit (Recommended)". The late renewal: ruled 2026-12-22 (D1172), "State it as a limit (Recommended)"; its sender reads `receipt-exhausted`, its receiver is told nothing (run in memory, #1243) |
| 11 | A send from a member that left (1); a receiptless send at a tab takeover (1)                      | A departed member's message is refused with no word, or delivered by a receiver that has not read the departure; a send that went out reads `expired`                                                             | `rtc` and the fallback's RTC leg; mostly receiptless                                                          | Departure: only with a receipt. Takeover: `expired`, wrongly                | Ran: the takeover test. Read: the departure                                                                                  | None written                                                               | Ruled 2026-12-22 (D1160): "None: accept all (Recommended)"                                                                                                                                                                                          |
| 12 | A lapsed lease seen late; a slow release of far-apart copies (2); a proxy rule not run (1)        | A lapsed lease: messages up to about 10 s late. The release: slower as more copies wait. A proxy rule: a publication is refused or sent that the rule would have treated otherwise                                | The first two at work owners and the WS server; the third, servers with proxy rules, which no application has | No for the delays; the refusal, yes                                         | Read: in memory, 60 copies (about a 30 s lifetime's worth) took 0.2 to 0.4 s, 254 took 7.4 to 8.5 s; PostgreSQL not measured | The release: an ordered read in the store                                  | Ruled 2026-12-22 (D1160): "None: accept all (Recommended)"                                                                                                                                                                                          |

**Where those eight stand, by the later rulings of 2026-12-22.** Read on the branches named. #1243 is on `main` since
2026-12-23 (`31ea89171`), with its entries on the limits page.

- Question 1, both ruled (#1243). The hold without bound: "Keep the limit for 1.0 (Recommended)" (D1173). The older send
  lost past 32 ended sends: "Keep the fix (Recommended)" (D1174), a fix in the browser, on `main` with #1243.
- R18: run again on `main`, 4 runs at the probe's load, none retained and 200 of 200 handed on; it still happens when
  the server is overloaded with its rate limit lifted (#1243). Its entry is
  corrected and ruled: "Accept, with new figures (Recommended)" (D1180).
- R7: measured, then ruled "State it as a limit (Recommended)" (D1179). Three Chromium pages over real WebRTC, scratch:
  the recipient waited in every forced run. The table's row 4 is wrong in two places: a later message whose lifetime is
  shorter than the wait is lost (0 of 16 arrived with 5 s), and in a small room it needs no change of audience. The
  fix the backlog named does not work; a trial of 5 files cures the part that arose by itself, and D1179 keeps it.
- Found in the same runs, measured, and ruled a stated limit on 2026-12-23 (D1217): two ordered sends of one page can be delivered in the reverse
  of the calls. Chromium, scratch, on `8da451b42`, over `rtc`, `ws` and the fallback, with and without latest-wins, only
  with an `orderingKey` (0 of 2,480 pairs without one). A send that loses three commits in a row is parked, which ends
  its turn on the track, so the next send takes the earlier sequence. Reversed: 22 of 2,700 pairs over `rtc` at 15
  sends a second, mostly around the browser store's 60 s expiry sweep; 38 of 352 over `ws` beside other traffic, where
  neither value arrived. A quieter page reversed 3 of 6,760. The API reference promised "the sender's send order" until
  #1254 corrected it. Waiting for `AL_DELIVERY_ADMITTED_STATES` before the next send gave 0 reversed.
  No browser application was found that sends with an `orderingKey`. Ruling 23
  (known only from #869's summary, D733) promises no call order and D1129 pauses this sender work, so no fix is
  designed: "Yes, both stand (Recommended)". Why neither value
  arrived over `ws` has been run, and it is a second limit, not the reversal: on a `live-only` topic each page waits for
  the replaced value, as R7 describes for RTC, and loses the newer one when its lifetime ends first (86 of 86 at 5 s; 32 of 32 again on `31ea89171`, after #1243).
  The receiving app was told each time. D1179 covers RTC only; this one is ruled a stated limit too: "Yes, state it as a limit (Recommended)" (D1216, 2026-12-23).
  The server's own form of it is a stated limit since 2026-12-03 (R13).
- Added to the limits page by #1243 and ruled a stated limit on 2026-12-23 ("State it as a limit (Recommended)", D1220): after a connection loss a hop-ordered `ws` track can lose almost
  everything sent meanwhile (42 of 45 unreceipted sends at a 2 s outage, 93 of 93 at 18 s; #1243's runs, read here); its
  entry gives the server's track rate as the reason. #1255, on `main` since 2026-12-23, concerns the refusals right after the return; D1220's case was not run again with it.
- D1126's four, all run end to end (#1245). Limits 1 and 2: "Fix the relay now (Recommended)" (D1161), closed on
  `main` since 2026-12-23 (#1245, `a321e347a`). Limits 3 and 4: run, unchanged by the fix, then ruled (below).
- New from those runs, under the same rule (D1157): a member placed two steps below a relay ("Design and size it first
  (Recommended)", D1175); a resend after the volatile lane's 60 s sweep; a member that lost its first copy and moves
  below a former sibling; a relay without a row whose new parent is not the peer it had the message from.
- Ruled on 2026-12-23, relayed by the coordinating session: the two-step case is a stated limit (D1215), and so are the
  other three with D1126's limits 3 and 4: "State all four as limits (Recommended)" (D1218, which counts two of the
  cases as one entry). Both are on `main` since
  2026-12-23 (#1267, `4eeefbc9c`), and the limits page prints them as stated limits.

**Three rows added under criterion 2 on 2026-12-22: all three are closed since 2026-12-23.** Each is ruled and built on its
own pull request, read on 2026-12-23.

**Row 21: a device clock that is off (D1166, #1249), closed on 2026-12-23 (`8d0c4519f`).** Before it, a page whose clock was ahead by a
message's lifetime sent nothing over RTC and forwarded nothing for others, and a page 20 s off lost the overlap of a
replaced room layout. Ruled 2026-12-22, "Own PR now (Recommended)", whose text says "Counted as open for ALM 1.0 until
merged". It bore on criterion 2 because the messages were lost. D1166 names one fault it leaves: a game match judges the presence
lease (120 s by default) by the device's clock, so a player whose clock is ahead by more than what is left of it can still go silent. That is closed by
#1264 (2026-12-23, `85f034545`): the games judge presence and rounds by the server's clock (D1206, D1209, D1212). The page and the games server must
change close together. The games server was rolled out the same day: the first run of
#1308's workflow (D1247), 51416607151 at 19:16 UTC, brought it to `2f1898ada` and passed. Relic Hunters was not opened on the live site from here.

**Row 22: a page in two rooms got only one back after its connection dropped (D1177, #1263), closed on 2026-12-23 (`60f75fa74`).** Only the room it entered last
came back; in 2 of 2 runs, in real browsers on PostgreSQL, messages from the other room never arrived while their
senders read `acknowledged`, the page's own messages there reached nobody, and its application was not told. Ruled
2026-12-22, "Restore every room (Recommended)", and built so. No game or example was found
to use two rooms this way; the API reference offers it (`leaveCurrent: false`).

**Row 23: a room message sent right after a reconnect was refused `membership-fenced` (D1176, #1255), closed on 2026-12-23 (`a3d55cf7b`).**
Ruled 2026-12-22, "Fix it in the browser (Recommended)". The page sent what waited before the server had let it back into the room, and
unreceipted messages were lost in 2 of 2 unordered runs. Now a room send waits until the room shows the page's open connection, and the page keeps
naming its room meanwhile (D1200, decided under delegation; since D1363, #1394, it goes on showing the last known room past 60 s without the server, but acts for it no longer). By D1176's text the trial fix had 0 refusals in 64 runs on PostgreSQL against 754 without
it (read, not run here). It leaves one case in which a send ends `expired`: a page that is listed in a room it did not enter, until its next heartbeat.

**Counted under criterion 2 since 2026-12-23, by the coordinating session's reading and not ruled as rows:**

- **#1289 (D1225, D1227), on `main` since 2026-12-24 (`dfc9c2184`):** when a direct connection between two players dies, those who get their messages passed on over it miss them. A page now reports the dead connection, and a room whose layout is a tree gets a new one. The figures are in the note on #1233's local runs below. Left:
  - D1326: a frame that reaches a page just before the room's new layout is refused. With one of three servers stopped for 30 s, 2 of 8,400 deliveries were lost in 1 of 8 runs (by #1289's text). The maintainer, 2026-12-24: merge #1289, and repair this gap before the four hosted runs with a stopped server. It counts under this criterion, decided by the coordinating session and not ruled. On `main` since 2026-12-25 (#1362, `af78fa93e`): the page keeps such a frame and judges it again when the layout or the room state comes, within bounds. By D1326 and `plans/active/alm-first-rung-readiness.md` (read here, not run), with one of three servers stopped for 30 s: 7 of 8 runs lost nothing and one lost 5 of 8,400 through the limit of D1230; on the final head one run passed and one failed, with 1 lost and 4 overtaken, because the new relay had the frame before its link was open (D1353). **The bounds are a new entry on the limits page, stated and not ruled:** a send past them, or one without an expiry, is lost at that page. By D1157 that needs the maintainer's ruling.
  - **D1353, on `main` since 2026-12-25 (#1384, `8208ed484`):** a relay keeps a message for the next page while the link to it is still opening, at most 128 for each page, and sends them in order. By its entry the recipe with 15 players and one of three servers stopped passed 8 of 8 local runs with it, against 3 of 4 without. Its bounds and the cases it leaves are an entry of the limits page headed "Stated; not ruled". **D1355, on `main` since 2026-12-25 (#1385, `9a6713c05`):** the messages that waited for a late room state are judged one in each browser task, so the page keeps drawing. It leaves another entry, ruled a stated limit for 1.0 by the maintainer on 2026-12-26: a page that gets more than it can judge falls behind, and the queue has no bound but each send's expiry. The bounds of D1326 stay, and they are too low for a full AR Eye Hunter match of 16, where a room's bound lasts about 0.4 to 0.7 s by a calculation of 2026-12-26 (figures in `plans/backlog.md`); that belongs to the ruling on them. **D1354, on `main` since 2026-12-25 (#1393, `374d5b2e3`):** a page that holds no layout for a moment shows a message that comes straight from its author, and now passes it on when the layout is there. By its entry, in runs with one update a second, 148 deliveries were lost to it in 4 runs with stopped servers before, and 0 in 6 after. Its entry leaves one point open: while players join and leave, silences over 2.5 s were more common after it than before (0.41 against 0.23 % over the first ten pairs of runs). Ten more pairs showed no harm by the criterion written before them: 32 moments with such a silence after against 26 before (p = 0.156). All 20 together have 69 against 54 (p = 0.026), which includes the ten that raised the question, so it is not settled. 111 of the 123 moments began within 3 s of a tab closing, before and after alike (#1393). Such messages count toward the bounds of D1326. **D1366, ruled on 2026-12-25 a stated limit for 1.0 ("State it as a limit"):** right after a player's connection drops, a message with a receipt can take 9 to 12 s when somebody else joins, leaves or is dropped at that moment, and a player who was dropped as well can miss it. **D1359, on `main` since 2026-12-26 (#1399, `590dd705a`; ruled 2026-12-25, "Build it for 1.0"):** the sender's side of D1353. A page keeps its own message for a neighbour whose link is still opening, and `hop` and `subtree` no longer count that neighbour as reached. By #1399's text (read, not run here), with 15 pages in real browsers and links held shut for about 2.2 s, 186 of 186 such messages arrived beside an open link against 84 of 139 on `main` before, and none of 3,412 was confirmed that a page never got, against 44 of 3,012. That was an earlier commit of it. On its last measured code, with links about 2.5 s late, 55 of 55 `hop` and 37 of 37 `subtree` messages reached all 14 pages and were confirmed, and nothing came twice; of 310 confirmed `hop` messages one lacked a neighbour, a case its entry states. It leaves four entries of the limits page headed "Stated; not ruled": a link that opens after the receipt's about 8 s, a new layout that replaces every neighbour a message waits for, a page reload while a message waits, and a message confirmed around a layout change although a page lacks it. **State on 2026-12-26, by the coordinating session:** every product change ruled for 1.0 is on `main`. The sixteen local fault runs on `590dd705a` passed 16 of 16, with 134,400 of 134,400 deliveries and none later than 1 s (its runs, read here; at 95 % confidence the share of runs that lose something is below about 17 %, so a rare loss is not excluded; D1359's own case came up only once in them, so they are no evidence for it). Four more runs asked for receipts: all 1,200 `hop` and 1,200 `subtree` messages were confirmed and none falsely, but nothing was lost in them and no receipt went over the fallback, so they show little about false receipts. Open are the maintainer's answers on what is headed "Stated; not ruled", the hosted runs, and the measured capacity (row 17). **D1352 supersedes D1230:** the maintainer ruled on 2026-12-25 "Build it in" (relayed by the coordinating session), and the repair is on `main` since that day (#1381, `0999df569`). By D1352, with two layout changes forced close together, 0 of 17,136 deliveries were missed with it and 244 of 51,492 without. The runs with a stopped server were not repeated with the final version. D1369 (#1404, on `main` since 2026-12-26) amends it: a layout that the server states again, with the same number and neighbours, no longer ends the use of the layout really replaced before it. **Two entries of the limits page from D1352 are left for a ruling (D1157), beside those of D1326, D1353 and D1359:** what can still be lost at such a pair of changes, which by its own text "was not ruled on by itself", and a new one, "Stated; not ruled": a send relayed over the first of two layouts that are both there before the room state that names the first is refused for good. Ruled on 2026-12-25 to be built, and counted under no criterion by our reading: D1363 (a page that was away for more than a minute keeps its room). D1358 is done (#1395, 2026-12-25): AR Eye Hunter's host sends its shots and hits as one message each 125 ms, and by its entry no shot was missed in 20 runs, against up to 11.8 % before. The platform's side is a ruled limit for 1.0: a best-effort edge-ordered message can be dropped as late when its page sends more than 20 a second. D1205 is done (#1379, 2026-12-25): a page that lost its connection tries for 15 minutes to return by itself, or until the server refuses it. D1337 is done (#1372, 2026-12-25): a player who has just reconnected stays in the room's list, so the page keeps its layout. **D1344, ruled on 2026-12-25 a stated limit for 1.0 ("A"; #1368, documents only for this part):** a direct connection between two guests that goes silent is not reported, so the guest behind it misses live updates while the silence lasts: 39.7 s of a silence of 40 s, 185 s of one of 180 s, and 12 to 14 s with a signed-in player at either end (medians of three local runs each, from its entry). D1334 is done (#1370, 2026-12-25): after a player reopens the page, its direct links come back at once.
  - **D1346, ruled on 2026-12-25: "keep the limit and correct the sentence"** (#1358, on `main`). D903's limit stands for 1.0: over direct connections on a poor network, a command to a recipient whose connection is not ready can be lost, and the sender is told `failed`. D903 had said that no message is lost, which was wrong. By D1346, 7 to 13 of 236 copies never arrived in each of five local runs. The fix is a candidate for a later slice of the adaptive plan. The severe-environment profile that measured it is built (#1358); by its text its workflow has not run on GitHub and its baseline is still to come, so criterion 8 does not rest on it. **Ruled again on 2026-12-29, on a new measurement: "Keep it as a limit"** (D1458). On a poor network about 3 in 100 copies never arrived; trying for the full 30 s lost almost none, but sent almost twice as many second copies and took longer.
  - Rooms whose layout is a mesh, by default 16 or more players, did not follow reports; the maintainer, 2026-12-24: "Merge now, repair next". On `main` since 2026-12-25 (#1361, `655ce6862`, D1324): a mesh follows reports when its players could otherwise no longer all reach each other. By D1324, in rooms of 16 the last missed update came 12 to 30 s after three or four players vanished, before 74 to 121 s. In a harder row one of four runs missed the 40 s set before (116 s), because one update was lost at the next layout; that is the case D1326 repairs. What is left is on the limits page.
- **#1296 (D1243), closed on 2026-12-23 (`9b3a4f02e`):** a room message with `outbox` fanout reached nobody once the room had been unchanged for about two minutes, nor a member who had just joined. It needs a topic the operator declares so; that setting is empty by default, and an undeclared topic lost 0 of 360 messages (its session's runs). A send whose room list lacks a connected admitted session now reads the room once: 0 of 360 lost in 180 s on three processes.
- **D1295, ruled on 2026-12-24, "State it as a limit (Recommended)":** a room send without a receipt under `rtc-with-ws-fallback` misses a member RTC does not reach while another member's connection is open, and the sender is not told. In local runs a member that never had RTC missed 300 of 300 without a receipt and 0 of 280 with one, about 8 s late. The limits page states it.
  - Slice 2 of [`alm-per-recipient-fallback.md`](alm-per-recipient-fallback.md), the narrowed WS leg (D1013 to D1015), is not built for 1.0 because of the figures: in rooms of 8 and 15 pages a trial of it copied nothing. D1014 stands.
- **Left by #1296 or found beside it (the coordinating session, 2026-12-23), not ruled by the maintainer:**
  - D1287: a message sent just before or while a member joins can miss that member. Decided under delegation on 2026-12-23: a stated limit, documents only. After `joinRoom` resolved none was missed (0 of 988 over `rtc`, 0 of 993 over the fallback, 0 of 600 over `ws`; its session's runs).
  - D1292: an `outbox` message the server admitted and then cannot store is lost, and nobody is told (#1311, item 3). Decided under delegation on 2026-12-23: a stated limit, no code; the maintainer can change it.
  - Read only, by #1296's text: a resend after a missing receipt still picks its receivers from the held list.

#1291 (D1154), on `main` since 2026-12-24 (`62fd5f90e`), counts under no criterion. It is the writer that D1148 calls "(d) state frames to a session's stale socket", and D1148 ruled "(c),(d) limits". D1154's question says of the fault: "so this is duplication, not loss".

Also on `main` since 2026-12-24, and counted under no criterion: a star room above its degree limit gets a layout (D1300, #1328), later room changes of a
batch are pulled (D1301, #1329), a room with a degree limit of 2 gets a tree that reaches every player (D1303, #1330), a page whose clock went back
connects again at once (D1298, #1327), a guest is told that the seat has ended (D1296, #1324), a registered player is told that the session has ended (D1320, #1349), the creator of an AR Eye or Relic room can leave it at once (D1327, #1359), AR Eye Hunter's matches run on the server's clock (D1207, D1233, D1299, #1317), a director's snapshot reaches a player without a direct connection (D1302, #1336), the other players pass a position on to a director without a direct link to its sender (D1325, #1357), Relic's server waits for the plans a page sends at a round's end (D1308, #1335), a page learns at once that its room was closed (D1202, #1331), an arena chosen during a leave waits for the leave (D1318, #1346), a direct link comes back soon after minutes without network (D1321, #1350), a guest can play Relic Hunters (D1305, #1347), a suspended server's open transaction ends after 10 s (D1329, #1363), a temporary room gets one retention command a minute over all API processes (D1311, #1343; 1,360 commands before and 240 after for 80 rooms in 6 minutes, one run each), and two rare faults that left two pages without a direct connection for 30 s are repaired (D1304, D1310, #1337).

**The limits read as without a ruling under criterion 2 are ruled since 2026-12-23** (D1241, D1249, D1280, D1281, D1282, D1285, D1286). What was read and asked:

- **D1241 is ruled a stated limit since then** (2026-12-23): an application that states its own `seq` and goes on past a refused send without a receipt loses the later messages over `ws`; with one they arrive late. The findings are in #1298, item A2. No game and no Rallar feature was found that numbers its own messages from a browser (source search).
- **Stated limits that named no ruling, sorted as D1157 asks (2026-12-23; read, nothing run).** 37 entries of the limits page name no ruling: 30 cite none and 7 only a decision id. 13 are covered by an older ruling (D715 twice, D728, D811, D813, D815, D823, D826, D827, D841, D850 with D1112, D858, D1141), 11 lose, repeat and hold back nothing (the list is in #1309), and 13 had no ruling that was found. All 13 are ruled stated limits since: over 256 recipients (D1280), the unreceipted room send that is written once (D1282), and the other eleven together (D1285):
  - an unreceipted room send on a `live-only` topic is written once. Dropworks' control messages and Grumpy Town's agreement messages use it. Ruled since (D1282);
  - a receipted send that is never sent again: over 256 recipients (no receipt either), no PostgreSQL pub/sub, no deadline, ids that are too long;
  - pages or servers on two builds: an unreceipted RTC room send, a cluster notice, a large reply in fragments;
  - ordered messages: a predecessor that never settles, an edge-order stream past its hold caps, a live-only hand-over copy;
  - a page without WebCrypto, and a frame over 128 KiB to a page.
- **D1281, a stored message dropped because its sender has just left,** is ruled a stated limit (2026-12-23). It is new on the limits page; its findings are in #1298, item B1.
- **D814's six limits were not found; do not search again.** D814 accepted "the contract of the design's section 9, with six stated limits" and names none of them. Searched on 2026-12-23: the git history of all branches, added and deleted plans, and the texts, comments, reviews and commits of #956, #968, #976, #977 and ten related pull requests. The server README's list first appears at `1a15ac467` with 14 entries, and no source ties the six to it. Older chat sessions were not searched. The maintainer was asked about the limits themselves instead (D1282, D1285).
- **D1242 needs none, by a reading of the coordinating session (2026-12-23), not ruled:** D1221 covers it, because its question named no carrier. D1221's runs were over `rtc`; D1242 adds what `ws` does.
- **D1286, the last value of a live stream that expires unsent on a busy page,** is ruled a stated limit (2026-12-23). It came with D1248 (#1310); the findings are in #1311, item 7.
- **D1253, the order of messages sent without asking for one:** none is promised, "Promise no order (Recommended)" (2026-12-23). It replaces the same day's "yes, fix it, hand on in arrival order, continue", because a PostgreSQL server mixes messages sent at once and the trial repair delayed new ones. #1298, item C4.
- **D1293, two page versions side by side** (decided under delegation, 2026-12-23): a lost receipt and stored rows that cannot be read, two rests of D1285, cannot happen with today's server and pages and left the limits page. Stored messages wait beside a tab from before #1070 until it is closed; a trial of the next schema change with today's pages lost nothing.
- **D1289, a message that grows too large for RTC when it is signed** (decided under delegation, 2026-12-23): a stated limit; the sender is told `failed`. The largest frame seen in the four games was 23,867 bytes, against a limit of 131,072.
- **D1255, ruled a stated limit on 2026-12-24** ("yes, state it as a limit, continue"): a session with two tabs on two API processes is left with no connected tab when the second tab's process is killed between the stored connect and the open socket. By D1255, 19 of 19 such kills in a browser: neither tab came back by itself, and `rallar.connect()` or a reload with a new connect brought it back. Letting the older tab reconnect by itself stays open, evidence first.
- **D1291, not counted under a criterion:** a page that was open before a deploy could go blank or show an error when it loaded a part later. Ruled "Repair both ways (Recommended)" and repaired for the four games on 2026-12-23 and 24 (#1320, #1322). The black-box page still has it (3 of 3 local runs) and is a backlog entry; for the rehearsal, load the page and leave it as the checklist says.

**A page was cut off when clock answers were read slowly (D1199, #1268), closed on 2026-12-25 (`c77c95496`).** Before, a reading with a
round trip over 500 ms was refused, the last good one expired after 30 s, and the page then closed its own connection. Now one
limit of 1 s on the total uncertainty stands in place of both bounds (not the 2 s first planned, because Dropworks' control
messages live 1 s), and a connection ends when its open socket gives no good answer for 50 s. A new connection's first reading may be at most
875 ms wide, because a page at about 900 ms lost its connection repeatedly (5 of 6 runs in AR Eye). On a chosen poor network `main` kept 0 of 12
players connected for three minutes, #1268 12 of 12. The maintainer first said yes on the condition that new runs confirm the figures. Six of
the seven rows held; at a round trip of 0.85 s AR Eye refused a slow guest in 1 of 3 runs (17 of 18 got in over the three games run, on `main` 0 of 18). Asked again with that, on
2026-12-24: "Yes, with the limit". The limits page states it, and that a device clock that jumps forward by about 1.5 s or more ends the connection once. The figures are read from D1199, not run here.

**What #1233's local runs found for the first rung (section 11 of `plans/active/alm-hosted-chain-preparation.md`; read here, not run).**

- An API process that is stopped cleanly removes its sessions from the room within about 1.1 s, and live messages were
  lost in 9 of 9 runs, 28 to 118 of about 1,240 each. Killed instead, it lost none in 9 of 9. Fault 1 stops a process
  cleanly, so its rule "every admitted frame arrives" (D1144) fails on the platform as it is, and a deploy stops
  processes the same way. Two rulings of 2026-12-23 answer it; both entries came with #1289. "Build it for 1.0 (Recommended)" (D1225): a page reports a dead connection to a
  neighbour, the server stops using the reported player to pass updates on, and a cleanly stopping server no longer removes its
  players at once. "Yes, own rows (Recommended)" (D1227): the reports are stored in rows of their own, through AppInbox, and
  the recovery times and the database load are measured before the merge. #1289 is on `main` since 2026-12-24 (`dfc9c2184`). By D1225, in trees of 15 on one machine, seconds until the last missed update with reports and without: a connection closed at both ends for 60 s, 5.0 to 5.5 and 60; a silent one for 180 s, 17.9 to 20.0 and 180 or more; a killed server, 2.4 to 2.5 and 87 to 125. Worse than before in one case: a relay whose browser closes at the moment of a clean stop, 12 to 21 where it was 1 to 2.5. With one of three servers stopped for 30 s, no delivery was lost in 7 of 8 runs and 2 of 8,400 in one; without reports 17 to 54 in each of four (read here, not run). Fault 1's hosted parts are on `main` since 2026-12-25 (#1360, `f6421b480`); #1282 merged without them on 2026-12-24 (`c4a82a6ea`).
- Two layout changes that come close together could lose live messages in two ways (section 11.9). The first was a stated limit (D907) until D1439 repaired it on 2026-12-28 (#1498);
  the second was ruled a stated limit on 2026-12-23 (D1230, on `main` with #1282); on 2026-12-25 the maintainer ruled that it is repaired instead (D1352, on `main` since that day with #1381; what is left is on the limits page).
- A relay that loses only its API connection leaves the members below it without live messages until the next layout: ruled a
  stated limit on 2026-12-23 (D1228). That the player who loses the server connection drops out of the live updates too is a stated limit since
  2026-12-29 ("State it as a limit", D1456); two ideas against it are in the backlog, after 1.0.

The six entries still labelled open for #1210, which merged on 2026-12-20, were corrected by #1240: two
are ruled limits, and the four that D1126 lists as what its fix leaves were run in #1245 as D1160 asked: two are closed (D1161) and two are ruled stated limits (D1218). The entry labelled open for #1222, merged on 2026-12-22, is a ruled limit (D1135).

**The eighteen rows**, each against its item's acceptance in section 7:

| #  | Item                                   | Verdict                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| -- | -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1  | Fallback hand-over (T1 5b)             | Closed by #1204, with stated limits (D1119; the limits page). But `hand-over-mid-stream`, the cell that carries its acceptance, was red in 2 `main` observation runs of the window counted below after #1204 merged, on a signature #1204 did not address, and in 3 more on 2026-12-23.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| 2  | Cancel during admission (item 40)      | Closed in full by #1198: not a bug, pinned by a test (ran, green); the remaining window is R9's stated limit.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| 3  | Work-claim renewal (item 41 / R28)     | Closed in full on 2026-12-23 by #1203, #1213, #1220 (D1131) and #1227 (D1138, `46144e986`). A claim still running past the 60 s hold ceiling lapses and its row runs again: a stated limit (D1117).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 4  | Lease-end index (item 23)              | Closed by #1197, with one limit printed, ruled (D1160).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| 5  | Sender's version fence (item 24)       | Closed by ruling, not built (D1145, 2026-12-22: "Not 1.0 work, state as a limit (Recommended)"). #1199 diagnosed it and #1200 (D1111) removed one of five sender-fenced commits; the other four keep the sender's fence as `plans/backlog.md` states it (only the message end was read in code). Printed in the limits page, "Capacity".                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| 6  | Two relayed gap cells                  | Paused (D1129), by the analysis session's reading of the ruling, not the maintainer's words. `relayed-gap-renewal` was red in 8 of the last 44 `main` runs of its leg.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| 7  | Two receipt leftovers (item 11)        | Closed or printed. Item 11 has four leftovers: one fixed (#1198), one answered (#1027, #1178), one closed by #869 and checked on 2026-12-22, and one printed as a stated limit (D1222). The limit #1198 kept is printed.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| 8  | Ordered room track cap (item 38)       | Paused (D1129). What it leaves is printed in the limits page as "Decision deferred": nothing bounds how many hop-ordered room tracks a session opens.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| 9  | Upgrade reclaim and two-tab check (C2) | Closed in full by #1146 and #1197 (ran: the unit tests; the two-page Playwright spec was not run).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| 10 | Tab signal and rehearsal               | Signal closed (#1205). Rehearsal: the local script and its record are on `main` (#1221), and the hosted row passed on 2026-12-24, so the row is closed (D1133). One follow-up inside D1116's question 8, an old AR Eye tournament result that stays closed after an automatic reload, was confirmed on 2026-12-24 by the coordinating session under delegation, not by the maintainer's own answer.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 11 | Gate `rtc` and the fallback            | Done on 2026-12-23 (D1236, #1302).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| 12 | Hosted prerequisites                   | The first part is on `main` (#1233, 2026-12-23, `18fbad70f`): the rung's manifests 26 to 31, ages on the API's clock, the judge step and the one-replica fault script, proven locally: all six manifests ran end to end at the final payload and the fault script ran on real systemd units (27 to 30 and the script on 2026-12-24, #1333). The second part is #1282, on `main` since 2026-12-24 (`c4a82a6ea`): the recorders and manifest 25's principal step. The third is #1333 (`e3ad04ba3`, 2026-12-24): the local proof and the readiness table (`alm-first-rung-readiness.md`); #1342 (`6dce6fd1a`) adds the last recorders. The fourth is #1360 (`f6421b480`, 2026-12-25): fault 1's hosted parts, not run hosted. The host secret is dropped for the rung (ruled 2026-12-22).                                                                                                                                                                                                              |
| 13 | Hosted runs                            | Closed on 2026-12-29: the rung's 16 runs and manifest 34 twice have passed, and the maintainer ruled "1.0 without them" on manifests 07 and 09 (D1460), which run after 1.0. Two passed on 2026-12-26: manifest 25 (51937688051) and manifest 26 with 15 browsers over `rtc` (51938332485), 0 lost of 120 and of 8,400 deliveries. The maintainer gave the go-ahead for two runs on 2026-12-26, "Start both runs today": manifest 25 and, only if it passes, manifest 26, the rung's first; the rung's 16 runs on the final build and manifests 07 and 09 are asked later (`alm-hosted-chain-preparation.md`, section 10). The first start that day, manifest 25 on `main` 49f0f4669 (run 51919478965), is void: the control server had an old build. The control server's rollout workflow is on `main` (D1371, #1417) and brought it to `3e36a152a` on 2026-12-26 (51934779423), so the two could run. Built first with no hosted run yet (ruled 2026-12-22); no longer waits on the host secret. |
| 14 | Fault step and the first rung          | The fault step is built (#1360) and ran hosted on 2026-12-27; all 16 runs passed that day (`alm-hosted-chain-preparation.md`, 6.1). Before that: of the rung's 16 runs (ruled 2026-12-22) the first passed on 2026-12-26 (manifest 26, `rtc`, 51938332485), and the local repeat of the ones with a stopped server passed 16 of 16 on 2026-12-26. All 16 run on one build after D1373 (#1428), D1388 (#1432) and D1390, a repair of the receipt (#1441), all on `main`, so that one again; the maintainer said yes to the 16 on 2026-12-26 ("Start the 16 runs when ready", relayed by the coordinating session).                                                                                                                                                                                                                                                                                                                                                                                   |
| 15 | A game consumer per 1.0 mode           | Built, all on `main` since 2026-12-25. Ruled 2026-12-22 what counts (D1143). Since 2026-12-23: #1235 (Relic's server-ordered entry with a mid-round joiner; a gated lane for Grumpy Town) and #1248 (AR Eye's exclusive claim, with the lane fix D1162). The remaining modes came with #1252 (2026-12-25, `2a4ff4046`): each has a case in a gated game lane that fails when its send is removed (by its text, not run here). One exception: for ordering with gap repair a game proves the ordered send and the ALM lane proves the repair, which the coordinating session decided under delegation (D1197) and the maintainer confirmed on 2026-12-26.                                                                                                                                                                                                                                                                                                                                            |
| 16 | The receipt record's `end`             | Closed on 2026-12-23. The `end` is measured and ruled (D1147, #1232): a written exception, all seven incoming entries. The record's `open`, and the count a cluster notice or a socket opening writes, were measured on 2026-12-23 (#1250, section 13 of the review page) and ruled the same day to stay direct under written exceptions (D1214), with their conditions built in #1275 (`848efa54a`). The store itself was approved the same day, as the third store on the transport admission path (D1232, #1290).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| 17 | Measured capacity                      | Closed on 2026-12-29: "State tested numbers" (D1462). Measured: the figures of the 16 runs (15 browsers, one room, one sender at 2 a second) and the levels ruled from them (D1414) are in `alm-hosted-chain-preparation.md`, 6.1. The five-room runs of 2026-12-29 add 50 browsers in five rooms of ten, over `rtc` only: 27,000 deliveries each, none lost.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| 18 | Edge order: a late release wake        | Closed in full by #1202 (ran: the edge-order tests, green); the timers' lateness is a stated limit for 1.0.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |

So the block of 2026-12-20 read three rows as merged that were not closed in full: 3, 5 and 7. Row 5 was closed by
ruling while this block was written (D1145). Row 10 closed with its hosted row on 2026-12-24. Rows 3
and 16 closed and row 7's last leftover was ruled on 2026-12-23. So rows 11 to 15 and 17 of the eighteen have something left,
six in all, and rows 6 and 8 are paused. Five rows were added after them: 19 and 20 (D1148), 21 to 23 are closed. Row 1 is closed, and its cell has been red since, as its row says.

**Merged since the block of 2026-12-20:**

- #1221 (2026-12-21): the upgrade rehearsal's local two-build script and its record (G5).
- #1223 (2026-12-21): tests only; how a buffered slot written before #1195 is dropped.
- #1226 (2026-12-21): two rulings recorded. On `main` they are D1133 (criterion 7 closes with the hosted row) and
  D1134 (a review check for a stored row's shape change; #1223's loss becomes a stated limit for 1.0). The pull
  request's title names them D1132 and D1133; D1132 on `main` is live delivery's. The check D1134 names is not on
  `main` (#1228, closed unmerged).
- #1220 (2026-12-22, D1131, "Let the send go out"): an RTC send attempt reads its claim's renewed lease. D1131 says
  it does not turn the red `rtc` observation cells green.
- #1219 (2026-12-22, D1132): live delivery slice 1's records, with no product code.
- #1225 (2026-12-22, D1136 part b): on a topology delivery health failure the API stops cluster notices and closes
  its sockets before it joins queue work. Part (a) is ruled and not built; the connection number it compares is #1224's (D1137).

**Open and bearing on criterion 2 or 6. #1227 closed row 3 on 2026-12-23; two of the others became rows by the ruling at
the end of this list (D1148).**

- #1227 (merged 2026-12-23, D1138): a work claim finished early in a batch that outlived the 60 s hold ceiling was not
  released and ran again. Its three red tests read an RTC send sent twice, an unordered inbound message handed over
  twice and the WS server's consumer called twice. Ruled on 2026-12-22 "1a (Recommended)"; as built, the
  finished claim is released at the renewal that would let it lapse, and the limits page's claim-renewal entry (item 41, R28)
  says so.
- A logged-out session's socket still receives and sends. Reported by the session of #1229 to the orchestrating
  session; its evidence is on #1234, then a draft, read for the ruling below and not re-run. As reported: a Bun test
  with a real API process and a raw socket that ignores the logout frame failed 3 of 3 on `main` (it receives an RTC
  signal after logout, can still send one that is relayed, and durable principal frames still arrive), and the spec
  `full-stack-auth-multi-session.spec.ts` fails on `main` in Chromium, with no server close in 15 s, and seems to run
  in no CI lane. Ruled on 2026-12-22 "Server closes, plus hook (Recommended)" (D1141); merged
  in #1234 at `2653e3f6a` on 2026-12-23.
- A relayed signal is delivered twice when a process loses the database. Reported the same way and not read here: with
  one process cut off from the database a relayed signal reached a local socket twice, intermittently (10, 0, 6 and 0
  frames for 5 signals in four runs); the cause is read and not isolated. Ruled on 2026-12-22 (D1142) and fixed by
  #1236, merged at `470e525`; row 20 (D1148).
- #1229 itself (live delivery slice 1; read) showed another duplication: one session with sockets on two or three API
  processes gets every relayed RTC signal on each socket. Its proof was red for that until the session handover closed
  the old sockets. #1229, on `main` since 2026-12-24 (`29efe8329`), delivers to the newest connection (D1254); the
  limits page states what is left ("Carriers").
- D1136 part (a), the send-time connection check: ruled on 2026-12-22 "Readers first, two steps (Recommended)"
  (D1140); its readers are on `main` since #1230 (2026-12-22), and its writer is on `main` since #1291 (2026-12-24). #1224 gives it
  the number that orders one session's connections across API processes (D1137).
- Whether any of these makes a row was the maintainer's, and is ruled in the next item (D1148). The question's basis:
  The logged-out socket would touch criterion 6 ("written and true": the guide states what a revoked or departed party
  can still cause, and neither it nor the limits page names a logged-out session's socket). The relayed signal
  delivered twice and #1229's would touch criterion 2 ("in the 1.0 modes"; section 5.1 holds no item for RTC
  signalling), and D1136 part (a) with them.
- **Ruled on 2026-12-22 (D1148), on what the four pull requests publish; nothing was re-run here.** "Split: (a),(b)
  rows; (c),(d) limits (Recommended)". Two rows join the eighteen. Row 19, under criterion 6: a logged-out session's
  socket still receives and sends; closed by #1234, merged at `2653e3f6a` on 2026-12-23 (D1141). Row 20, under criterion 2: a relayed
  signal written again on a failed read or publication (8 frames a signal on `main` before it, as #1236 states);
  closed by #1236, merged at `470e525`, whose limits entry also prints what is left, a database that hangs. Not rows,
  and printed on the limits page until #1224's chain lands: every signal reaching two or three of one session's
  sockets (#1229's proofs), and state frames to a session's stale socket (D1136 part (a)). Both are printed under
  "Carriers" (#1240). So nothing is left open under criterion 6.

**A page that is hidden (D1165, 2026-12-22).** Found by the browser run D1152 asked for: a page that is hidden is
disconnected and out of its room, and does not come back by itself. Ruled "State it, offer the part (Recommended)": it is
a stated limit under "Carriers", and an application may use the shared part of #1246, `startRejoinAfterSuspension`, to come back.

**Rulings of 2026-12-22, made while this block was written.** Each is as the orchestrating session relayed it; the
pull request named holds the question, every option and the answer word for word, and none was read here beyond its
title, except D1144.

- Row 15 (recorded in #1235): "runs in a game" means "Code path plus a gated lane"; the games that count are "All four",
  Grumpy Town after it has a gated lane; for unicast, "Server peer counts (Recommended)".
- Rows 12 to 14 and 17 (#1233, on `main` since 2026-12-23; its D1144 quotes eight rulings; the first,
  "Prepare, ask me again (Recommended)", began the preparation): the order is "Build first, no hosted run yet
  (Recommended)", so the two guidance runs of manifests 07 and 09 stay approved and undispatched, and are asked again
  together with the rung's go-ahead once the rung's parts are built and proven locally. Fault leg 2 is "Three
  carriers, 16 runs (Recommended)", so the first rung is 16 runs where older text here says about 14. The host secret
  of row 12 is "Drop it for the rung (Recommended)": it is needed only for runs whose agents are the Hetzner worker
  service, the rung's browsers run on GitHub-hosted runners, and the split of five workflows over two hosts is not
  built now, so rows 13 and 14 no longer wait on the secret. The rung's payload is "Lane pose, 1,524 bytes (Recommended)", which replaced "Pose, 1,867 bytes (Recommended)".
  Its topology is "Defaults, checked at the start (Recommended)": no topology key in the rung's manifests, and a run
  fails at once if the room's effective topology is not the stated one. The pass rule for fault 1 of row 14 (one API
  replica stopped for 30 s) is "Live claim plus a reconnect bound (Recommended)". Reported with them, not checked
  here: a hosted run creates no server and its runner minutes are unbilled, so a run costs runner time and, for
  manifests 07, 09 or any with a topology key, a restart of all three production API replicas of about 8 s; and the
  day's rollout log shows the API in metered ICE mode.
- The work loop's late retry, found while this block was written (the fallback carrier's bullet under "Row 6 against
  criterion 3" below): ruled its own pull request, test first, with evidence that it can be solved without harming
  performance (D1146; built in #1237, on `main` since 2026-12-23, `5ff3aa941`). It is not one of the eighteen rows; whether it becomes one under
  criterion 2 or row 1 has not been asked.
- The logged-out session's socket (#1234, merged since, D1141): "Server closes, plus hook (Recommended)", then "Close at
  once (Recommended)".
- The relayed signal delivered twice (#1236, D1142; merged on 2026-12-22 after this block's read, and not re-read
  here): "Own PR now, test first (Recommended)". A second finding there, as reported: a database that hangs stops all
  RTC signal relay on that process, which closes its sockets only at its lease deadline, about 116 s.
- #1224 (D1137): the ticket number comes from the inbox row number. #1222: "Keep, state as a limit"; it merged on
  2026-12-22 with D1135, after this block's read of `main` at `6979daa`, and was not re-read here.

**Row 6 against criterion 3: stated here, and ruled on 2026-12-22 to return after the work loop fix has runs.**
Criterion 3 asks for the full scope required on all three carriers under D702's rule: a carrier's last ten counted
runs green with no rerun, and every failure the lane ledger (`npm run alm:lane:ledger`) has read given a recorded root
cause. D1129 pauses the sender work that would fix the relayed gap cells, because no production browser sends hop
order and the measured changes did not pay for themselves; the block of 2026-12-20 reads that as not 1.0 work. Both
are in force. Every run and every millisecond an operation in this section was taken on the test page's development
build, which slows down as its event history grows; since D1196 the lane runs the production build, so later runs do
not compare, "slow runner" here may partly mean "slow page", and a carrier's ten counted runs start after that change.

The count, read on 2026-12-22 from the job conclusions and job logs of the 44 completed `main` push runs of
`alm-conformance-observation.yml` from run 48685049090 (2026-12-11T00:50Z) to run 51069655470 (at `31e0b0c`, #1219's
merge); the run at `6979daa` had not finished. A carrier is green in a run when each of its lane jobs succeeded. The
ledger also reads a run that was run again as red, and run 50579426572 was (its carrier jobs were green on the first
attempt), so the ledger's count of the last ten is one lower for each carrier: `ws` 8, `rtc` 3, the fallback 7. `npm
run alm:lane:ledger` could not finish here, because the network refuses most result artifacts (two were let through
later and are read below), so this is not the ledger's own count:

| Carrier                | Green of 44 | Green of the last ten | Green in a row now | Cells red in the window                                                                                                                                                                                                                                                                                  |
| ---------------------- | ----------- | --------------------- | ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ws`                   | 42          | 9                     | 5                  | `buffered-track-drains`, twice (48779755769; 50696159744, after #1195, 43 of 66 received).                                                                                                                                                                                                               |
| `rtc`                  | 31          | 4                     | 0                  | `relayed-gap-renewal` in 8 runs, at 40 to 78 ms an operation; `buffered-track-drains` in 6 of the 8 runs since #1195, at 3 to 18 ms an operation; `checkpoint-recovery` twice; `churn-bounded-tracks`, `edge-order-late-join`, `granted-rtc-ordered-relay`, `relayed-unreceipted-gap-renewal` once each. |
| `rtc-with-ws-fallback` | 34          | 8                     | 3                  | `hand-over-mid-stream` in 9 runs, 2 of them after #1204 (50691621379, 50728250786); `hand-over-left-out` once.                                                                                                                                                                                           |

What the count shows beyond the two cells row 6 names:

- `rtc` is held back by three things, not one: `relayed-gap-renewal` on slow runners (row 6; the other cell row 6
  names, `relayed-unreceipted-gap-renewal`, was red once in this window); `buffered-track-drains`, red since #1195 on
  fast runners too, which D1129 states as what `main` keeps; and older intermittents the ledger holds open
  (`checkpoint-recovery`, `churn-bounded-tracks` and `granted-rtc-ordered-relay`, none red in the last ten runs).
- The fallback carrier is not held back by row 6 at all. Its red cell is `hand-over-mid-stream`, the cell that carries
  row 1's acceptance. The job logs of all nine reds were read for this block. They share one signature, before and
  after #1204: the sender's wait for a receipt ends at its 10 s budget, or a recipient has fewer than ten messages, 35
  to 38 s after the sender connected. The ledger's entry for the cell, marked fixed by #1204, records another cause, a
  refused local RTC offer that fails at connect; this signature has no recorded cause. All nine reds ran at 2 to 11 ms
  an operation, where 9 of 15 runs were red; none of the 28 runs under 2 ms was. That held for this
  window only. On 2026-12-23 #1224's run (job 158368924063, head `abe52060e`) was red on the cell at 1.47 ms an operation,
  and so were `main` at `85fcab5b3` (16.15 ms), `a5174d54b` (3.29 ms) and `489a9e394` (11.12 ms). None of the four holds
  #1227 or #1237. The figure is the three-agent family's, not the cell's own.
- The artifact. The logs do not say whether the sends were lost or late, so one red's artifact was read (run
  50691621379, the agents' snapshot; it holds no server record). In that run it is a loss, not a budget. Sends 4 to 6
  were held on RTC and their first RTC attempts, at 27.5 to 27.8 s into the cell, ended `not-ready` with a retry due
  about 60 ms later (the 50 ms schedule, counted from when the attempt was observed). The retries came at 35.2 s: the
  sender's outbound drain works its claims one after another, the batch in front took 6.2 s, and the rows were then
  reached inside the next batch. The hand-over to WS was stored at 35.2 s for send 4, 36.2 s for 5 and 39.3 s for 6.
  The recipients, which had send 7 from 27.9 s, gave up on the gap first (`ordering_track_break`, `gave-up`: sends 4
  to 6 at 35.8 s on one, 5 and 6 at 37.0 s on the other) and then refused the WS copies of 4 and 5 as stale. Send 6
  did not arrive before the cell ended. The recipients' applications were told: the two give-ups are the
  `onOrderingTrackBreak` callback firing. The sender had learned nothing for sends 4 to 6 when the cell ended: its
  last record for send 4 is a server receipt, `admitted`, with no recipient confirmed; what it learns at the receipt's
  deadline was read in code and not seen. The sends had about 15 s of lifetime left. So a `not-ready` RTC leg's retry
  waited a whole serial drain batch where its schedule says 50 ms; the hand-over was stored between 7.4 and 11.8 s
  after the first attempts, and the recipients gave up 7.9 and 9.1 s after send 7 reached them. A longer budget in the
  cell would not have made the run green.
- The test. The mechanism was then put to a test against the real work loop (`ALWorkLoop` with the outbound page size
  of 16 and lease of 10 s, real clock; written for this block, run red, kept out of the repository): a row that
  answers `not-ready` with a retry due in 50 ms, beside 13 claims of 100 ms each in the same batch, was retried 1,262
  ms past due in two runs, and 2 ms past due when alone in its batch. The loop works a batch's claims one at a time
  and releases a `not-ready` row only when the whole batch has ended (`packages/shared/alm/work/al-work-loop.ts`).
  Read in code, not run: the hand-over needs three `not-ready` settlements of one message's RTC attempts in a row,
  counted across its rows, so at least one such wait, against a recipient give-up of 7 to 10.5 s. So the delay of a
  due retry behind its batch is proven in the loop; that it is what made this run red is read from one artifact of
  nine reds, and what made each claim take about 440 ms on that runner is not established. #1204 itself lists a hosted
  run of the hand-over cells as not verified.
- `buffered-track-drains` (job logs and the cell's code read for this block). The cell asks for 66 deliveries and
  allows no told skip. Since #1195 a browser receiver gives a gap up after 7 to 10.5 s and refuses the late copies as
  stale, and #1195 changed the cell on every carrier: the sender now holds seqs 3 to 66 as one backlog, where before
  it held seq 2 only. Over `rtc` the cell is red in each run since #1195 at 2.9 ms an operation or more (six) and
  green in the two under 2 ms; before #1195 it was green at 7.8 and 11.7 ms. So its red is the cell's count against
  what the product does since #1195: neither a slow runner alone nor a new loss. D1129's reading
  of one run's artifact is that every missing sequence was told as a skip; the logs of the other five carry the count
  only. The maintainer ruled the cell kept as it is (D1120), and the sender change that would have turned it green,
  #1214, is paused (D1129; looked at again on 2026-12-23 and kept paused by the coordinating session). Since #1273 (D1224, 2026-12-23) the cell's sends are paced over
  `ws`, where one gate run had sent them faster than the server's send rate allows; over `rtc` it is unchanged.
- Over `ws`, the required carrier, the same cell was red once after #1195 (run 50696159744, 43 of 66, at 3.55 ms an
  operation, among green `ws` runs at 3.2 to 4.2). D1129 says the `ws` run of the cell is not affected; that does not
  hold as written, since #1195 put the held backlog on the `ws` sender too. The run's artifact was read for this
  block: the 23 missing, seqs 44 to 66, were late. Twenty-two had reached the WS server, which had asked for the gap
  before each, and one was still at the sender; each had 149 s or more of its lifetime left; neither page records a
  skip, a give-up, a stale refusal or an end. The receiver counted seqs 1 to 43 in order and was still taking
  deliveries 18 ms before its 27 s window closed. The time went at the sender: after the release its backlog left in
  due-time order, not sequence order, and seq 2, which closes the gap, left in the fifth batch, 22.6 s after the
  release. So it is the cell's window against a slow, out-of-order drain of the browser sender, the behaviour #1214
  would have changed, and no loss is shown. The artifact ends 2 s after the failure and holds no server record, so
  what became of the 23 afterwards is not shown. The other `ws` red (48779755769, before #1195) is a different
  failure: the sender's own `send-65` timed out.
- Both cells were then run here for this block: the lane's full scope on a PostgreSQL 16 API on a 16-core machine,
  slowed only by pinning the run and the database to fewer cores; 31 runs, no product or recipe change. Over `rtc`,
  `buffered-track-drains` ran alone 14 times: red in 3 of 3 on one core (27, 27 and 29 of 66, at 9 to 11 ms an
  operation) and in 1 of 5 on four cores at a normal pace (51 of 66 at 0.67 ms), green in 3 of 3 on two cores and 3
  of 3 unpinned; it was also green inside one unpinned run of its whole family. In all four reds every missing
  sequence is a told skip: the receiver's `ordering_track_break`, `gave-up`, and the count of skipped sequences equals
  the shortfall; the first give-up came 7.7 to 10.9 s after the release. The green runs have no break. So over `rtc`
  the cell's red is the product's told give-up against a count that allows none, as read above, and slowness makes it
  certain without being needed. Over `ws` the cell ran alone 7 times: red in 2 of 2 on one core (3 and 7 of 66, at 23
  and 10 ms), with no break on any page, and green in the other 5; why the messages were missing there was not
  established, and the hosted red's pace did not reproduce it. `hand-over-mid-stream` ran alone 7 times: green in 5 of
  5 on two and four cores, and red in 2 of 2 on one core on other signatures (the sender's connect, and no delivery at
  all). Its whole family ran twice: green unpinned, and red on two cores on the sender's wait for send 3's receipt,
  before the held sends, with two other cells red beside it. So the hosted loss of sends 4 to 6 was not reproduced in
  the lane here; it stands on the one artifact and the work loop test.
- Under D702's second condition, two cells red in the window have no entry in the ledger's causes at all
  (`edge-order-late-join` over `rtc`, `hand-over-left-out`), and the `ws` reds of `buffered-track-drains` fall under
  an entry marked fixed by #882. Each has an entry since 2026-12-23, as the count below says.

The options as this block put them, before the ruling that follows them:

1. Reopen the sender fix for the cells that keep `rtc` red (D1129 names what would reopen it: a production browser
   sender of hop order, or evidence that a server-sent track is harmed). Cost: the work D1129 measured as not paying
   for itself.
2. Amend criterion 3, so that the full scope is required on `ws` only for 1.0 and stays observed on the other two,
   or so that the cells on the paused path are taken out of the count by name. Only the maintainer amends a
   criterion.
3. Take the browser hop-order cells out of the lane's `rtc` scope, or mark them expected-red there, under a ruling,
   and count the rest. Cost: the lane stops reading a path the product still ships.
4. Leave both as they are. Criterion 3 then stays open for as long as the pause holds.

Options 1 and 3 do not remove `rtc`'s older intermittents. None of the four touches the fallback carrier: its red cell
has a candidate cause, read from one artifact and proven in the loop only, under its own ruling (D1146); whether the
fix turns it green is for that pull request's runs to show, and D702 still needs the cause recorded. The same fix may
or may not help the `ws` red, whose late drain is read from one artifact and has no recorded cause; D702 needs one.

**Ruled on 2026-12-22**, as relayed by the coordinating session, on the question put for `rtc` only, with the fallback
carrier left out of it: "Decide after D1146's fix has runs (Recommended)", shown as "Leave both for now. Criterion 3
stays open; the question comes back once the drain fix has gate runs, since the number of cells that stay red on rtc
may change." The other three options shown were "Take the paused-path cells out of the rtc count", "Amend criterion 3"
and "Reopen the sender work" (options 3, 2 and 1 here; the chosen one is option 4 with a return). So row 6 stays
paused, criterion 3 stayed open and its wording stands; the question came back on 2026-12-23 (D1236, below).

**Counted again on 2026-12-23, on the production page.** From the job results of the 22 completed `main` runs from
`770d2f61d` (#1266) to `7a760e4ec`, none run again: `ws` 22 green, the fallback 22 green, `rtc` 21 green and the last 18 in a
row. In the 28 completed runs from 2026-12-21 until that change, `rtc` was red in 15 and cancelled in one, the fallback red in 9
and `ws` in one. The lane's printed cell lists are the same before and after. The green streaks begin with the page, before
#1237 (three of the 22 hold it), so they show neither what #1237 changed nor that an ordering fault is gone: a faster page meets
such faults less often, and D1196 says a slower machine may still fail.

Every cell red on `main` since 2026-12-11 now has an entry in the ledger, but an entry is not always a cause. D702 asks
for "a recorded root cause" for every failure read, and D1196 keeps that for the runs before the page change. The cause
is not known or not established for `hand-over-left-out` (48685049090, its events gone) and one `hand-over-mid-stream`
red (51235832324) on the fallback, and for one `checkpoint-recovery` red (48823651055) on `rtc` (`ws`, already required,
has one too: 48779755769); and most `rtc` reds of `buffered-track-drains` and `relayed-gap-renewal` are matched to their
entry by the cell's name, not by their events. The ledger tool clears a cell once it has an entry. So D702's streak is
met for both carriers and its second condition, read by its words, is not; whether that is enough is the maintainer's to
say.

The one `rtc` red on the production page is `checkpoint-recovery`, whose cause is recorded and not fixed (#1280). Two
entries stood under a fix that did not cover their later reds: `hand-over-mid-stream`, whose ten reds after #1204 are a
late hand-over in nine runs, to which D1146's batch wait adds, and in the tenth a wait for send 3's receipt whose cause
is not established; and `subscription-ordered-reconnect` over `ws`, whose red of 2026-12-23 is a page that refused slow
clock answers and closed its own connection (D1199, repaired by #1268 since). `hand-over-left-out` failed once, and its cause is recorded
as not known, because the run's events are gone. The ledger tool itself could not finish here: the network refuses some
of the many hosts GitHub keeps artifacts on.

**Ruled on 2026-12-23 (D1236): both are required.** The maintainer chose "Require both (Recommended)" and with it accepts the
older failures without a known cause as they are; from then on a failed required test is re-run only once its cause is written
down. Minutes later run 51336451332 (`a5148bdd0`) was red over the fallback at `edge-order-reload`. Its events show a race in the
lane's own wait, not in the product: the reloaded page applied the room head before the page's first command of the cell, where
that wait began to read. The wait now reads a reloaded page's whole history (#1302); a page that kept its document
reads as before. Of the 26 `main` runs on the production page finished by 14:50 UTC that day, `ws` was red in none and `rtc` and
the fallback in one each. Row 6 stays paused (D1129): the relayed gap cells can still fail on a slow machine, and such a failure now stops a pull request. The six jobs were green on their first gate run, 51382558716 at
69ac6a45d: `ws` 22.0 and 10.4 minutes, `rtc` 22.8 and 16.1, the fallback 22.4 and 13.8. So a selected pull request's gate
takes 107 runner minutes for them where `ws` alone took 32; about as much no longer runs beside the gate, and the longest
job takes 0.9 minutes more than the longest `ws` job.

For the maintainer to see: D1129's sentence that the `ws` run of the cell
is not affected does not hold as written. That is a correction to a sentence of D1129's text, stated here; D1129's
ruling and its entry are not edited.

**For the maintainer: what can start, what waits, what runs beside what.**

Can start now, each beside the others:

- Nothing new on 2026-12-25: row 15's last part merged with #1252. The cases of section 1's note on the later rulings of 2026-12-22 are all ruled since 2026-12-23.

Already under way in other sessions: #1227's fix (row 3, merged since), the evidence for a game consumer per 1.0 mode (row 15),
the logout close (D1141), the work loop's late retry (D1146, merged since), and #1229.

Waits:

| What                                                           | Waits on                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Criterion 2                                                    | #1289 (D1225) is on `main`. The repair D1326 too (#1362). What its bounds and D1352 (#1381), D1353 (#1384) and D1359 (#1399) leave was put to the maintainer as six gaps. On 2026-12-26, about 12:50 UTC, the answer to "Should these six gaps stay as stated limits for 1.0?" was "A", state all six; the other options were a list for `subtree` of the members who may lack the message, and to look into another gap first. About half an hour later "A" was also the answer to "Should these ten points be stated as limits for 1.0?", ten more entries of the page. Both answers, their figures and the limits page's wording are in D1387, on `main` since that day (#1427, `a2bf3cdb2`). What D1355 (#1385) left is ruled a stated limit the same day. Ruled stated limits on 2026-12-29: six cases of D1439 (D1457), and the two of D1381 with two more of D1439 (D1459); the filter by an application's own key (`semantic-key`) is ruled out of 1.0 and gone from `main` (D1388, #1432, `769e82af5`), and the last value of a live stream and a late hand-over to the server path are ruled, D1286 and D1249; then the maintainer's word. The two of D1381 came with #1416 on 2026-12-26: a fanout limit always leaves out the same neighbours, and over `ws` a page that publishes more live values than the server takes gives its streams uneven shares. Of the false confirmations that D1359's entry states, the `receiver` one is repaired since 2026-12-26 (D1372, #1421, `49e9fd65e`): a page confirms a held message only when it releases it; in 300 simulated histories 3 of 1,176 were confirmed too early before and 0 of 1,177 now (read, not run here). The `subtree` and `hop` ones stay, as ruled. While players join and leave, about 2.6 to 3.2 % of the updates without a receipt still miss a page, on `main` before and after the last repairs alike as far as shown (`alm-first-rung-readiness.md`, section 4). The repeat of the local fault runs passed 16 of 16 on 2026-12-26. |
| Row 12, hosted prerequisites                                   | Nothing left to build: fault 1's hosted parts are on `main` (#1360) after #1233 and #1282. The host secret is dropped for the rung by the ruling of 2026-12-22.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Row 13, hosted runs                                            | The two approved runs, manifests 25 and 26, passed on 2026-12-26 (51937688051, 51938332485). D1373 is on `main` since that day (#1428). D1388 (#1432) and D1390, a repair of the receipt (#1441, `b9ad939d8`), too. The local fault runs were repeated on that build. For the rung's 16 runs on the final build the maintainer said yes to the 16 on 2026-12-26 ("Start the 16 runs when ready", relayed by the coordinating session); #1440 is on `main` too (`0bc825cd1`); **All 16 passed on 2026-12-27: 12 on `1ee562edc`, and manifests 32 and 33 twice each on `0abd40831`.** Before that the first with a stopped server, manifest 32 over `rtc`, failed on `1ee562edc`; #1452 (D1401) repaired the cause, and what it leaves was ruled a stated limit (D1450) and is repaired since by D1439, but for a narrower case (`alm-hosted-chain-preparation.md`, 6.1). The Firefox run passed too (52114577386, D1399). Manifest 34 passed twice on one build on 2026-12-29 (52470134560, 52474213762). Nothing waits: manifests 07 and 09 are ruled out of 1.0 on 2026-12-29, "1.0 without them" (D1460). For the four runs with a stopped server the repeat of the local fault runs passed on 2026-12-26, 16 of 16, and again that evening with D1372, D1373, D1388 and D1390, 12 of 12 (`alm-first-rung-readiness.md`, section 4).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Row 14, the fault step and the first rung                      | The fault step is built (#1360, manifests 32 and 33); for fault 1 the repeat of the local fault runs passed on 2026-12-26, 16 of 16. The rung's 16 runs passed on 2026-12-27, the four with a stopped server among them (`alm-hosted-chain-preparation.md`, 6.1); for all 16 on the final build the maintainer said yes to the 16 on 2026-12-26 ("Start the 16 runs when ready", relayed by the coordinating session); before that the campaign's go-ahead (section 8, decision 13) was to be asked together with the two guidance runs, with the run list of 16 and what a run costs, once the workload family has run hosted and the fault step exists.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Row 17, measured capacity, and A1's                            | Row 14.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Row 15, and criterion 8's game clause                          | Ruled on 2026-12-22 (#1235): a code path and a gated lane; all four games count. Built, the last part with #1252 on 2026-12-25. Criterion 8 waited for row 17, closed on 2026-12-29 (D1462).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Row 16, D770 and criterion 8's AppInbox clause                 | The `end` is ruled (D1147). The record's `open` and the count a cluster notice or a socket opening writes were ruled on 2026-12-23 (D1214, #1275, on `main`). The store itself is approved, and the confirmation row's approval no longer ends at feature-complete (D1232, #1290). Nothing of this clause waits, read from the answers and not ruled met.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| D1136 part (a)                                                 | Built (#1230, then the writer in #1291, 2026-12-24) but for room rows; a stated limit covers those.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Whether the findings, #1229's and D1136 part (a) are a 1.0 row | Ruled 2026-12-22 (D1148). Rows 19 and 20 are closed; the two limits entries are printed (#1240).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |

Rows 12 to 14 and 17 are one chain, and it is the longest: its preparation is on `main` (#1233, #1282, #1333, #1342, #1360), and two hosted runs of it have passed (2026-12-26, one of them the first of the rung's 16), and criterion 5 and part of criterion 8 stand on it. Row 10 closed on 2026-12-24, and row 15's lanes are on `main` since 2026-12-25.

Since that list was written, #1234 has merged (2026-12-23, `2653e3f6a`): the logout close (D1141) is done, and row 19
is closed like row 20. #1227 has merged too (2026-12-23, `46144e986`), which closes row 3. So has #1224 (2026-12-23, `5bfb57634`,
D1137): the connection order that D1136 part (a)'s writer compares is on `main`, and so is the writer since #1291 (2026-12-24). #1270
(2026-12-23, `81fbc9549`, D1191) lets the inbound cleanup release finished messages past 256 ordered streams.

**Criterion 4's proof missed its own time margin three times, the first on this plan's own pull request's gate.** In run 51100044798 (head `a552db3`, a
documents-only diff) the Postgres integration lane failed one test of 884: `lost-ws-connection-holder-closes.test.ts`
measured 63,247 ms from the lost server's lapse to its last close against the test's 60,000 ms. Fetched for this note:
the lane's 45 completed jobs before it, 2026-12-12 to 2026-12-22; the test passed in all 44 in which it ran, and the
log does not print the measured delay. The failed run was the slowest of them (the file took 200 s where the passes
took 106 to 193 s; the suite 550 s against 380 to 543 s), and small database tests in it ran at about twice their
usual time, so it reads as a slow runner or database, with no code change under it. Read in code and documents: the 60
s is a literal in the test, not a bound the product states. The product's stated bound, 126 s (120 s lease, 1 s
margin, 5 s poll), covers finding and enqueuing a lost server's closes and expressly not running them, which the
limits page puts at room-cleanup throughput; the test uses a 2 s lease and measures that throughput for 1,000 sockets,
cited as about 30 s locally and 50.5 s on CI. So 63.2 s breaks the test's margin and no stated product bound, and
criterion 4 stays met on its wording. The 60 s was missed twice more, 60.1 s on `main` and 67.0 s on #1369's gate. The maintainer ruled on 2026-12-25 (D1341) that the test counts what each close reads instead of the time. Built in #1377 (2026-12-25, `627d2eca9`): at most 25 statements, 2,850 rows and 650 stored values for each close; the 90 s wait stays, so a runner about a third slower than the slowest one known still fails it, and no product bound changes. By its text, a close read the same on a machine slowed until the closes took 254 s, and the test fails with parts of #1010's repair taken out (read here, not run). Not verified: the measured delay in any passing run, and so how near 60 s the slow passes came. The bound on time is gone from the test since #1377.

Not verified for this block: which cell failed in a run whose log names none beyond the error lines read; the ledger's
own streak; the lane cells other than those run here, and the cluster recipes, PostgreSQL proofs and Playwright specs,
none of which was run; whether a hosted deploy has happened since 2026-12-21; and the two findings' evidence.

### State on 2026-12-20, after ordered delivery stopped (D1129, D1130)

This block is newer than the one below and wins where they differ. It re-read the state of each pull request the
table below names, on GitHub on 2026-12-20, and nothing else; whether a merged pull request closes its row in full
was not re-read.

Ordered delivery in the browser adds nothing to what is left for 1.0. Its slices 1 and 2 are on `main` (#1195). Its
slice 3 is designed and not built (D1130), and its slices 4 to 6 are paused (D1129); none of them is a 1.0 item, and
[alm-ordered-delivery.md](alm-ordered-delivery.md) is stopped, not finished. #1185 and #1172 are closed unmerged.

Of the table's eighteen rows:

- **Merged since:** rows 1 (#1204), 2 and 7 (#1198), 3 (#1203), 4 and 9 (#1197), 5 (#1199, #1200), 10 (#1205; the rehearsal, G5, closes with its hosted row, D1133) and 18
  (#1202).
- **Paused, not 1.0 work (D1129):** rows 6 (the sender fix for the two relayed gap cells) and 8 (the ordered room
  track cap, design #1212, closed unmerged).
- **What remains is proof, its prerequisites and one open decision, not features:** row 11 (gate the full scope over `rtc` and
  the fallback carrier; done since, D1236), row 12 (hosted prerequisites, which need a host secret), row 13 (hosted runs, after 12), row 14
  (the fault step and the first rung, which need a go-ahead), row 15 (a game consumer per 1.0 mode, which needs a
  pick), row 16 (the receipt record's `end` decision) and row 17 (measured capacity).

Section 6 states what 1.0 means, in eight criteria, and where each stands; this block changes none of them.

### State on 2026-12-18

The sections below were last brought up to date around 2026-12-12. This block is newer and wins where they differ.
Lines marked "reported" come from the session that runs the pull request and were not checked for this block.

Of the eight exit criteria, two are met (scope, and surviving a crash) and six are open.

**Ordered delivery in the browser** is #1195 (draft), planned in [alm-ordered-delivery.md](alm-ordered-delivery.md).
It replaces #1185 (closes unmerged once its tests are carried) and #1172 (replaced by that plan's slice 3, which is
designed and not built, D1130).

**Work left outside #1195**, one flat list:

| #  | Item                                                        | Kind       | Where it stands                                                                                                                               |
| -- | ----------------------------------------------------------- | ---------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| 1  | Fallback hand-over (T1 5b)                                  | Functional | Not started.                                                                                                                                  |
| 2  | Cancel during admission (item 40)                           | Functional | #1198: not a bug; a test pins the guards. Reported: gate passed, awaits review.                                                               |
| 3  | Work-claim renewal (item 41 / R28)                          | Functional | #1203 (draft), stacked on #1197; design in `plans/active/alm-claim-renewal.md`, which arrives with #1197. Reported: ruled.                    |
| 4  | Lease-end index (item 23)                                   | Functional | #1197. Reported: gate passed, awaits review.                                                                                                  |
| 5  | Sender's version fence (item 24)                            | Functional | #1199 (draft): diagnostics first. #1200: a lost retry schedule fixed in one transaction. Reported: ready.                                     |
| 6  | Two relayed gap cells red on slow runners                   | Functional | #1199: no red-only mechanism found yet. Sender fix paused (D1129).                                                                            |
| 7  | Two receipt leftovers (item 11)                             | Functional | #1198: one fixed, one kept as a stated limit. Reported.                                                                                       |
| 8  | Ordered room track cap (item 38 follow-up)                  | Functional | Paused (D1129): design #1212 kept, not merged.                                                                                                |
| 9  | Upgrade reclaim and the two-tab check (C2)                  | Functional | #1197. Reported: closed.                                                                                                                      |
| 10 | Tab signal and rehearsal                                    | Functional | Signal built (#1205). Rehearsal: local script run 2026-12-21, 8 of 8 checks on both pairs (final script); the hosted row to close it (D1133). |
| 11 | Gate the full scope over `rtc` and the fallback carrier     | Proof      | Not started.                                                                                                                                  |
| 12 | Hosted prerequisites                                        | Rest       | Needs a host secret.                                                                                                                          |
| 13 | Hosted runs                                                 | Proof      | After 12.                                                                                                                                     |
| 14 | Fault step and the first rung                               | Proof      | Needs a go-ahead.                                                                                                                             |
| 15 | A game consumer per 1.0 mode                                | Proof      | Needs a pick.                                                                                                                                 |
| 16 | The receipt record's `end` decision                         | Rest       | Open.                                                                                                                                         |
| 17 | Measured capacity                                           | Proof      | Not started.                                                                                                                                  |
| 18 | Edge order: a late release wake drops a deliverable message | Functional | #1202 (draft). Ruled 2026-12-18: "Yes, timer lateness only (Recommended)".                                                                    |

**Timers.** A survey on 2026-12-18 of the platform's timer mechanisms found 40: 35 only wake a re-read, 3 decide an
outcome by firing on time, 2 are unclear. The three: the delivery lease timer in #1195 (being deleted), the edge-order
release (item 18), and the topology stream's self-fence (already a stated limit). Unclear: the director heartbeat
against its 5 s stored expiry, and the session and presence heartbeat under a short presence lease. Not surveyed: the
cross-tab key-pair wait in `packages/shared/signature`, WebSocket reconnect, `packages/shared/services`. The survey
read code; only item 18 is proven by a test.

ALM is feature-complete for the modes it advertises. Sixteen releases are on `main`: one envelope
over `ws`, `rtc` and `rtc-with-ws-fallback`, delivery handles, frozen audiences and receipts, four
durability tiers, ordering with gap repair, congestion budgets, reply correlation, paced
publication with a report to the sender of a player that keeps none of its `live` values (`onNoneKept`, D1432), grants and subscriptions, signed publications and receipts over RTC, and ordered
subscription entry. Since Slice 9 the work has been recovery under loss, receipt truth, relay
rules, a lost stream start, and the conformance lane in CI.

What is missing is not features. It is the evidence and the decisions that let someone depend on
it:

1. **One measured defect outranks the rest, and #885 has narrowed it.** Ordered receipted room
   sends did not keep up through the WS server on PostgreSQL once database latency was added. On
   `main` before #885 all six runs at +0 ms kept up and none of ten at +5 ms nominal did
   (measured: five publishers at two sends a second for 20 s, and one publisher at 5 and at 10 a
   second, through three server instances in one process; #927). #885 repaired the ordered
   inbound path in three steps (D783 to D786). On its tree at head `29e4c50c` merged with `main`
   `430e94f7`, which holds the first two steps, the five-publisher shape kept up at +5 ms in all
   eight runs, and one fast track did not: 182 of 1,400 copies at 5 a second and 70 of 2,800 at
   10 (#885, comment of 2026-11-27). No ordered send is measured on `main` as merged: the
   maintainer declined that rerun on 2026-11-27. A room send is ordered only when it names an
   `orderingKey` or a `seq` (`packages/shared-web/browser/messages/browser-rallar-message-sender.ts`),
   and no app in the repository sends one (the edge-order plan's section 2.2; #972 deleted that
   plan when it was finished, and Git history holds it). The edge-order plan's ruling 6, made on
   2026-11-28, keeps hop order as it is (#957). Decision 18 is ruled since 2026-11-29: a hop-ordered
   track faster than about 3 messages a second is not a 1.0 mode. No lever is built; the ceiling is
   stated in the limits page and a faster ordered track is refused with a typed value, and a fast
   ordered stream uses edge order. R1 stays a Blocker until the refusal is on `main`; #1002 builds
   it.
2. **Crash and cluster behaviour is closed but for stated limits.** A WS receipt survives the loss
   of the server that admitted it (#885). A crashed server's sessions leave room presence within
   the 90 s bound: the four slices that end them are on `main` (#951, #958, #975 and #987, #1004),
   and #1004 closes R3; since #1010 the three-instance proof closes 1,000 lost sockets in under
   60 s on CI. A send the server kept and then lost in a restart is not recovered (D694), a stated
   limit by ruling (decision 6). The live-path repair found two messages the server admitted and
   nobody received on a cluster, R21 and R22, both 1.0 Blockers by ruling; both are closed, R22 by
   #984 and R21 by #990 and #997. Since #1007 a control the WS server hands to the cluster again
   keeps its expiry, so it no longer ends on a corrupt record.
3. **Over `rtc` and `rtc-with-ws-fallback`, no gate blocks an ALM regression outside the smoke
   scope.** Over `ws` the full scope is required since G1: the Release Gate's `alm-full` lane, on
   every pull request the lane selects (ruled by the maintainer on 2026-12-08). Over the other two
   carriers it is an observation that nothing waits for (D702). It was green on all five legs at
   `main` `6ccebbb` (checked, run 45815136110), and four cells are known intermittents. The `rtc`
   three-agent leg was red on 19 of 28 runs on `main` on 2026-11-27; #966 gave its two relayed gap
   cells budgets that follow from the hold, and passed 7 of 10 pinned runs against a bar of 10 (G2).
   The lane wait after a failed cell, for the knock-on #966 left, is on `main` (#980). On its first
   CI run the next cell failed at a later step instead; the leading candidate, not established, is
   that cell failing on its own on a slow store, and its fix is folded into the parked control's fix
   slice by ruling (G2). That slice is #1003, open, and its lane runs read the cell still red on
   slow runners.
4. **Nothing is measured at scale.** The publication workload family has fifteen local points: over
   `rtc`, one room of three agents with one publisher (#923) and two rooms of three agents with
   two publishers each (#933); that first point under seeded loss, over `ws` and over `rtc`
   (#953); membership churn in rooms of three and of six agents over `rtc` (#995); and a granted
   topic in a room of five, with subscription churn on it over `rtc` and over `ws` (#1009); and a
   rate at and above the publication cadence with each boundary's lateness measured, and three
   points that send the games' measured frame sizes (#1031). Hosted manifest 25 is written and
   has not run (#1031). The
   first hosted
   campaign has not run, and no latency or memory level is set (D643). The last hosted 50-agent
   delivery runs failed, on a cause that is fixed in code and has no hosted read.
5. **Security has open work, and its rulings are made.** Every ordinary RTC room send is signed
   (decision 3, #1005, merged 2026-12-03), so no room member can deliver an RTC room send under
   another session's id or fail another's ordered receipted send (S1, S2, closed). The WS server now refuses a room
   send whose `route.contextId` names another room, whatever its audience (#937, D82). Since #943
   the browser refuses such a send at the call, on every carrier; no RTC receiver checks it, a
   stated limit (S3). The WS server's capacity limits are ruled; on `main` are their contract
   (#964), the socket ingress owner (#978), a slice that counts what each limit would refuse and
   refuses nothing (#994), and the live stream key as a digest of at most 25 characters (#1008).
   The live-id refusal (#1018) is a draft and own-stream supersedence (#1019) is ready, and no
   limit is enforced (S7). Password verifiers are derived at 600,000 PBKDF2-SHA256 iterations since
   #1013.
6. **Carrier parity is uneven where it matters most.** The carrier matrix is on `main` (#922): 31
   capabilities by three carriers, each cell a typed outcome with its proof, and 3 proofs marked
   `unproven`, of the 16 it merged with (7 after #973 and #1010; T1 slice 5 closed four). Most
   differences between WS and RTC follow from what each carrier is and should stay. The ones that do
   not sat on the hand-over of `rtc-with-ws-fallback`, the default strategy (section 5.7): T1 is
   closed by #1204, its slices 1 to 5, 5b and 5c built and every question ruled (5.7).
7. **The product contract is not adopted.** Each of the ten completion criteria carries a mark since
   #950, one met and nine partial, criterion 5 is ruled met since 2026-11-28 and criterion 10 is
   met since #1197 closed C2; dozens of rulings
   are recorded as provisional or made on the maintainer's behalf, of which the maintainer
   confirmed nine groups of decision rows and changed one, D403, on 2026-12-02 (section 8, A3;
   built in #1118),
   the upgrade rule is written
   (decision 5, #1001) and its reclaim is built (C2, #1146 and #1197), and so is its signal to an
   open tab (C1, #1205), and its rehearsal (G5) has run locally (2026-12-21) but has no hosted row yet (it closes with that row, D1133), the developer guide,
   limits page and runbook exist (#1001, #1012), and no game uses a capability delivered after
   Release 8. The database
   writes outside AppInbox are recorded in a registry that a blocking check reads (#959). Two single
   rows among them are written exceptions the maintainer approved, both `approved` (#971, #973,
   #988). On 2026-11-29 the maintainer ruled that the older ALM transport stores keep their direct
   writes as a named second mutation path in the doctrine, with written requirements, the registry,
   a contract test and the guard. #986 wrote it: the path is named "the transport admission path",
   with eight requirements in the canonical service reference. That section and the review on `main`
   stated questions 4, 7, 8 and 9 of the review as not answered, where this plan records rulings of
   them; the maintainer settled the difference on the evening of 2026-11-29, "My answers here stand
   (Recommended)", and the review and the doctrine now record the answers (A10).

The plan in section 7 covers each. Landing #885 is done, and so are the three verdict fixes T2,
T3 and S3, the torn read (R15, #955 and #963), a defect found on 2026-11-28 that dropped a
relayed ordered copy with a false `acknowledged` (R20, #965), and the two cluster losses R22 (#984)
and R21 (#990, #997). Section 7 holds the two slices the
maintainer chose on 2026-11-27, the server's live path (R16; R15 is closed and R17 is a stated
limit), in progress, and a crashed server's sessions leaving presence (R3), closed by #1004; then what
remains of ordered sends under load, which decision 18 reduced to a stated ceiling and a typed
refusal; then the queue as it stands. Section 8's eighteen decisions are all ruled. One answer is
still to come: the campaign's go-ahead (decision 13), asked again when the workload family runs
hosted. The receipt record's `end` (decision 2) was ruled on 2026-12-22 (D1147). The record's `open`
was ruled on 2026-12-23: a written exception (D1214; A10).

## 2. What was read

First reading, 2026-11-26: `main` at `1d19596`, #885 at `8dece84`. Second reading, 2026-11-26:
`main` at `704a01a`, #923 at `46386e2`, #927 at `5ddf641`, and #885 at `4265b1d`, of which the
description and the commit list were read and the branch was not. The second reading covers what
merged between the two (#912, #913 which added this file, #914, #917 and #922), #923 and #927,
both open then, and the edge-order plan, which #972 has since deleted. A statement that rests on
it names its pull request or `704a01a`. Third reading, 2026-11-27: `main` at `bc84d58`, which
holds #923 (`6bae949`) and #927 (`bc84d58`). It changes the state of those two and nothing else; no figure
was measured again. Fourth reading, 2026-11-27: `main` at `e30b2c9`. It covers what merged after
the third and touches ALM, its gates or this plan: this file's own update (#928), edge order slices 2 to 4 (#916), and thirteen more
pull requests, #885 among them, which section 4 lists beside #923 and #927. They were read from their descriptions, the two
measurement comments on #885 and the tree; where a description and the tree disagree, the tree
is followed. A statement that rests on this reading names its pull request or says "checked at
`e30b2c9`". No figure was measured for it. Fifth reading, 2026-11-29: `main` as #973 left it. It
covers the twenty-seven pull requests that merged after #948, twenty of them ALM work and seven the
edge-order plan's (section 4 lists them), read from their commit messages and the tree; the
maintainer's rulings of 2026-11-27 to 2026-11-29 as the session that asked them recorded them; and
the work in flight that day, read from its plans and its draft pull request texts. A statement that
rests on it names its pull request or says "checked after #973". The same afternoon it was carried
to #979: three more pull requests, all ALM work, read from their commit messages and the tree
(#974, #979 and #975, in the order they merged), the maintainer's rulings of that afternoon as the
session that asked them recorded them, with the options and the answers word for word, and the
pull requests opened since. A statement that rests on that part names its pull request or says
"checked after #979". No figure was measured for it. The same evening it was carried to `main` as
#989 left it: the ten pull requests that merged after #975 (#981, #976, #982, #978, #980, #977,
#983, #985, #986 and #989, in the order they merged; #976 is this plan's own update), each read from
its own title and body, for #982 and #986 from the commit message `main` holds, and for #976 from
its title; the review file and the canonical service reference on `main` for the second write path;
the three open pull requests #984, #987 and #988, read from their bodies (#988 and #987 merged after this
reading; section 4, A10 and R3 are carried to #988's commit message and diff and to #987 as `main` records it); the
maintainer's rulings of that evening as the session that asked them recorded them, with the options
and the answers word for word; and three notes of that session. A statement that rests on that part
names its pull request or says "checked after #989". No figure was measured for it; the CI figures
it quotes are the session's reading of the runs it names. Sixth reading, 2026-12-02: `main` at
`d573ea3fc`. It covers the sixteen pull requests that merged after #989, in the order they merged:
#990, #993, #1000, #992, #1001, #1004, #995, #994, #1012, #1013, #1008, #984, #997, #1009, #1007
and #1010 (#993 is this plan's own update; #991 and #1014, which merged among them, are not ALM;
#988 and #987, which also merged after #989, are in the earlier list of section 4). Each was read
from its title and body, and the tree or `git log` where the text says "checked". Twelve of them,
#993 among them, changed this file in passing; this reading makes it agree with itself. It also
covers the ten ALM pull requests open that day, #998, #999, #1002, #1003, #1005, #1006, #1011,
#1018, #1019 and #1022, read from their bodies, and names #1015, a draft plan for ALM after 1.0, as
a pointer. A statement that rests on it names its pull request or says "checked after #1010". No
figure was measured for it. It was carried the same day to `main` at `8d6d07993` for #999 and
#998, which merged that evening (section 4); #1021, which merged with them, is not ALM. On
2026-12-03 it was carried to `main` at `b4ed2cb53` for #1011 (section 4). Seven ALM pull requests
are open: #1002, #1003, #1005, #1006, #1018, #1019 and #1022. The same day a triage of the ALM leftovers this plan did not track
checked each one against the code at `d573ea3fc`, and the maintainer ruled the ones that needed a
ruling; its checks and outcomes are recorded in 5.9 and its rulings in section 8.

| Document                                              | Role                                                       | State                                                                                                                                   |
| ----------------------------------------------------- | ---------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `playground/alm/alm-improvement-plan.md`              | Delivery roadmap, decision record D1 to D789               | Current in its rows; header, release map and matrix read again at `e30b2c9` (#950)                                                      |
| `playground/alm/alm-complete-product-description.md`  | Product contract and completion criteria                   | Current in its blocks; each criterion marked (#950)                                                                                     |
| `playground/alm/alm-publication-qos-addendum.md`      | Publication QoS and pub/sub, Slices 1 to 9, later outcomes | Complete for its advertised modes; adoption owed                                                                                        |
| `playground/alm/alm-qos-product-plan.md`              | Durability tiers and storage budgets                       | Delivered (P1, I2a, I2b); four later outcomes open                                                                                      |
| `playground/alm/alm-first-hosted-campaign-targets.md` | Targets of the first hosted campaign (D643)                | Ruled; not started                                                                                                                      |
| `plans/backlog.md`                                    | Future outcomes, 237 lines, most of them ALM               | Current                                                                                                                                 |
| `plans/active/app-inbox-direct-writes-review.md`      | The writes outside AppInbox and the questions (#954)       | Its status: all ten questions answered; the receipt's `end` measured (section 12) and ruled (D1147); its `open` ruled too (D1214) (A10) |
| `docs/app-inbox-direct-write-registry.md`             | The direct-write registry and its exceptions (#959, #971)  | Admission stores `approved` (#986); all five exceptions `approved` (#988, D1147, D1214, A10)                                            |
| The edge-order plan, deleted by #972                  | Another author's plan for edge order (#914, #925)          | Finished: slices 1 to 7 and the follow-up on `main`, rulings 1 to 16 made                                                               |

The pull requests this plan followed while they were open up to #989 are all merged; section 4
lists them, and the pull requests open on 2026-12-02.
The decision record has no row D764 to D769 (checked at `e30b2c9`). Rows D787 to D789 are added
with this reading: they record what #930, #937 and #939 delivered, and the rulings of
2026-11-27 that the last two rest on. #930 quotes no ruling. No row was added after D789 (checked
after #973): the rulings of 2026-11-27 to 2026-11-29 are recorded in this plan, where each item
applies and in section 8.

`plans/active/**` on `main` holds two plans about ALM: this one, and
`app-inbox-direct-writes-review.md`, the review of the ALM stores' writes outside AppInbox (A10).
The edge-order plan, which section 7 relates to, is finished and was deleted by #972; its last
text is in Git history. Three more files there touch ALM's
carriers and are not ALM plans: `group-dynamics-damping.md` (the reshape gate),
`rtc-establishment-diagnostics.md` and `rallar-actor.md` (a consumer proposal). No untracked ALM
document exists in this checkout. Four more ALM documents live outside both folders, in
`packages/shared-test/rallar-bb-test/docs/`: `alm-delivery-diagnostics.md`,
`alm-observation-artifact.md`, `alm-carrier-matrix.md` (#922) and `alm-publication-workload.md`
(#923, #933).

Seventh reading, 2026-12-22: `main` at `6979daa`. It read no new pull request list; it held the
eight exit criteria of section 6 and the eighteen rows of the table of 2026-12-18 against the code,
tests, documents, decision entries and merged pull requests, ran the unit tests that prove a closing
claim, and read the job conclusions and logs of 44 completed `main` push runs of
`alm-conformance-observation.yml`, from 2026-12-11 to 2026-12-22. Its result is the first block of
section 1; it corrected section 6's paragraphs, section 7's milestone table and the two sentences of
section 7 that read R1 as open. Sections 3 to 5, the blocks of 2026-12-18 and 2026-12-20, the numbered list of
section 1 beneath the table of 2026-12-18 and the rest of section 7 are as they were, so a sentence there can be older than `main`: section 5's tables still
class R1 and S7 as Blockers and A3 as queued, and item 35's head still lists rows that D1066 and D1067
settled.

## 3. What is delivered

All of this is on `main`. Pull request numbers are given where the roadmap or the log names them.

| Release | Outcome                                                                             | Record                 |
| ------- | ----------------------------------------------------------------------------------- | ---------------------- |
| 1, 2    | Bounded envelope, one decoder, conformance lane, one work owner per side            | #521, #550, #559       |
| 3       | Delivery handle, frozen audience, receipts, one fallback lifecycle, addressed sends | #570 to #606, #566     |
| 4       | Storage tiers and budgets, storage lifetime, `local-checkpoint`                     | #627 to #640           |
| 5       | Range repair, roster fencing, server-sequenced tracks                               | #641, #642, #643       |
| 6       | Audiences with carrier parity, leader ACK, exclusive ownership                      | #644, #647, #648       |
| 7       | Volatile budgets, backpressure, fairness, 15/30/50-agent scale, 75-minute run       | #649 to #698           |
| 8       | Reply correlation, trace on every publication, payload-free diagnostics             | D438 to D464           |
| 9       | Paced `live` publication; grants and leased subscriptions over WS                   | D465 to D511           |
| 10      | Signed granted publications over RTC                                                | #776, D512 to D523     |
| 11, 12  | Ordered subscription entry; producer-row positions                                  | #787, #789, #793       |
| 13, 14  | Granted unicast, list and principal over RTC; cross-instance positions              | #796, #800, #802, #803 |
| 15      | Signed receipts on RTC                                                              | #804, #805             |
| 16      | Duplicate owners folded; lane corrections                                           | D607 to D641           |

After Release 16, in the order D642 ruled:

| Outcome                                                                      | Record                                         |
| ---------------------------------------------------------------------------- | ---------------------------------------------- |
| Lane determinism: every cell starts from a declared, settled room            | D647                                           |
| Make-before-break routing in the browser                                     | D644 to D646                                   |
| Publication figures, the local half of a baseline, congestion duration       | D650 to D652, D664, D665                       |
| Platform fault steps and seeded loss and jitter, local                       | D666 to D669                                   |
| Recovery under loss: first-hop wait, numbered gap renewal, final settlements | #847, D671 to D693                             |
| Receipt truth, the held-send path                                            | #853, D694 to D701                             |
| The lane in CI: smoke required, full scope observed, the ledger              | #867, #882, D702, D735, D736                   |
| Receipt truth, the relay statement rules                                     | #869, D703 to D709, D725 to D734               |
| Lost stream start                                                            | #868, D710 to D719                             |
| Bounded dequeue re-check                                                     | #870, D720 to D724                             |
| Idle inbound busy poll fixed                                                 | #888, D740 to D744                             |
| Cancel and hand-over kept across a reload                                    | #884, D750 to D755                             |
| Signed receipted ordinary RTC room sends                                     | #887, D756 to D759                             |
| Lane and proof corrections                                                   | #892, #897, #899, #903, #907, #908, #910, #912 |
| The carrier matrix: each carrier-asymmetric outcome with its proof           | #922, #934, #949, #952                         |
| Measurement: the room-send cell, and three slices of the workload family     | #927, #932, #923, #933, #953                   |
| The crash-surviving receipt, and ordered inbound delivery repaired           | #885, D770 to D786                             |
| Three verdicts: a reply wait, a room send's route, a granted unicast         | #930, #937, #939, #943, D787 to D789           |
| The torn read: an expiry during an ordered admission's reads is no throw     | #955, #963                                     |
| A relayed ordered copy admitted before a layout change is delivered          | #965                                           |
| Live-path repair: the WS server resends a missed copy of a receipted send    | #956, #968                                     |
| Live-path repair: a send whose first NOTIFY threw is published again         | #974                                           |
| Live-path repair: resend counters, a cluster recipe, a silent recipient      | #977                                           |
| R21 pinned on the cluster profile as it behaves today                        | #985                                           |
| A repeated terminal receipt pinned at the client, printed as a limit (R17)   | #979                                           |
| Presence after a crash: two recipes, and the holder of each socket           | #951, #958, #967                               |
| Presence after a crash: the lease read and a lost process's closes computed  | #975                                           |
| Presence after a crash: a survivor closes a lost process's sockets           | #987                                           |
| The WS server's capacity limits: contract and pure decisions, not yet called | #964                                           |
| The WS server's socket ingress moved to an owner of its own                  | #978                                           |
| The lane: a call-refusal witness, the relayed gap cells, a slow reconnect    | #952, #966, #969                               |
| The lane waits out a failed cell's sends before the next cell                | #980, #989                                     |
| AppInbox: the rule, the registry and its check, two written exceptions       | #954, #959, #962, #971, #973                   |
| AppInbox: the row lock, two steps kept, the transport admission path         | #981, #982, #983, #986                         |
| R21: a unicast outside a room reaches its addressee on any server            | #990                                           |
| R21: a receipt of one for a unicast outside a room                           | #997                                           |
| R22: a large room unicast as a key; large server replies as fragments        | #984                                           |
| T2: a granted receipted unicast to a holder its room does not admit refused  | #992                                           |
| The WS server's caps: each limit counts what it would refuse, none refuses   | #994                                           |
| The WS server's caps: the live stream key as a digest; frame sizes traced    | #1008                                          |
| The workload family: membership churn, a granted topic, subscription churn   | #995, #1009                                    |
| RTC signalling's relay reads socket currentness uncached                     | #1000                                          |
| The 1.0 documents: guide, limits page, runbook, upgrade rule                 | #1001, #1012                                   |
| Presence after a crash: the suspended server's fence, the lone restart       | #1004                                          |
| Presence after a crash: a lost server's 1,000 closes under 60 s on CI        | #1010                                          |
| A server control handed to the cluster again keeps its expiry                | #1007                                          |
| Password verifiers at 600,000 PBKDF2-SHA256 iterations (not ALM)             | #1013                                          |
| Edge order, slices 1 to 7 and the follow-up (another plan's work, finished)  | #916, #929, #915, #947, #960, #961, #970       |

The roadmap's requirement-to-evidence matrix marks its seventeen F rows and three Q rows as
written at Release 8 (nineteen resolved, F9 partial) and its ten PC rows as the product
description marks them. Since #950 it also holds one row per addendum slice for Releases 9 to 16,
each `Delivered`, and says that its requirement rows name slices of Releases 2 to 8 only.

## 4. What merged

Everything this plan followed while it was open is on `main` at `e30b2c9` (checked in `git log`),
and the last three lines of the first list below at `5593e6a`. The second list is what merged after
#949, up to #989 (checked after #973, after #979 for #974, #979 and #975, and after #989 for its
last ten lines), and #988, which merged after #989, read from its commit message and its diff on
`main`. The third list is what merged after #989, up to #1010, read for the sixth reading.
Each line says what the pull request delivered. Section 5 says what each left.

- **#923** (`6bae949`). Publication workload family, first slice: one parameterised point, a
  figures record and a local three-agent proof on `rtc`. The bounded-histogram decoder now refuses
  a `min` or `max` outside its bucket.
- **#927** (`bc84d58`). The measurement cell for ordered room sends: a harness, a pure report and
  a PostgreSQL smoke. No product change. Its ordered reference set is of `main` before #885 (R1).
- **#936** (`11ffa2f`). Not ALM. The route-owner suite remembers unchanged route results, to stop
  the tooling-lane timeouts that failed five gate runs of #930, #932 and #933. The five items it
  left were accepted as stated (below).
- **#932** (`5dd2a4a`). The cell offers either ordering under a required `--ordering` and is
  renamed the room-send cell (`npm run perf:alm:room-send`). Its README gains an unordered
  reference set, also of `main` before #885.
- **#934** (`3a55866`). Eight of the carrier matrix's 16 `unproven` proofs closed, with unit tests
  and two lane cells run over one more carrier. No product change (T4).
- **#933** (`c9fc9ca`). Publication workload family, second slice: several rooms and publishers, a
  histogram merge, one delivered age per room and per point, and a local `two-rooms` point (P1).
- **#930** (`dcdae13`). Verdict T3: a reply wait that no carrier can answer resolves
  `unanswerable` at the call (D787).
- **#937** (`17aea99`). Verdict S3, the server half: the WS server refuses a room send whose route
  names another room, whatever its audience (D788).
- **#885** (`4caa19b`). The crash-surviving receipt, the receipts' delivery, and ordered inbound
  delivery repaired in three steps (below).
- **#925** (`f5b5fb5`). The edge-order plan brought up to date: what its slices 1 to 4 found and
  its rulings 5, 7 and 8.
- **#940** (`e879927`). Not ALM. Two API-v1 black-box recipes stop racing background group writers
  and the join limiter's refill. Recipe JSON only.
- **#939** (`d381967`). Verdict T2: a granted unicast that asks a receipt of a non-subscriber is
  refused on `rtc` and handed to WS on `rtc-with-ws-fallback` (D789, reversing D553).
- **#938** (`931609d`). Not ALM. A WS outbox row must expire on its proof's millisecond; compute
  and validate now require it.
- **#929** (`357c479`). Edge order slice 5: two channel options, granted channels, unretried and
  `live` sends, narrowed audiences and supersedence. It raises the two bundle budgets to 339 and
  441 KiB (P9).
- **#915** (`e30b2c9`). Edge order slice 1: a manual PostgreSQL suite that measures unordered
  receipted sends sorted at the receiver, now with the product's own edge-order code. At
  `e30b2c9` it still called the edge-order sender as it was before #929, which merged a minute
  earlier, so `npm run typecheck:tests` failed on `main` in two of its files; #944 (`e8620c0`)
  repaired both the same day.
- **#948** (`4a36256`). This plan's correction: what merged on 2026-11-27, the figures on #885's
  tree, and the next two slices.
- **#943** (`619f63e`). Verdict S3, the call half: the browser refuses a room send whose
  `contextId` is not its room before any carrier, on every strategy. No RTC receiver checks the
  context, a stated limit. It adds one row to the carrier matrix.
- **#949** (`5593e6a`). A server test delivers a granted publication to 257 subscribed sessions
  over WS, which closes one `unproven` proof of the carrier matrix (T4).

Edge order slices 2 to 4 merged the same day as #916 (`4f453e2`), which that plan records.

### What merged after #949

In the order they merged, from 2026-11-28 to 2026-11-29, the ALM pull requests first. Each of them
up to #975 but #969, which changed test support only, says in its text "Writes outside AppInbox:
none added or changed". Of the ten after #975: #981, #978, #980, #977, #983, #985 and #989 say it;
#982 says "No database write is added or changed"; #986 says "This writes outside AppInbox" for
the approval it records and adds no write; #976's text was not read for this reading.

- **#951.** Presence, slice 1 (R3): a recipe of a graceful stop of the subscriber's server,
  `api-v1-cluster-subscriber-server-stop`, as the reference, and the crash recipe declaring
  presence as a browser does and waiting for the roster to show the subscriber before the kill.
  Recipes and their guide only.
- **#950.** This plan and the ALM documents read at `5593e6a`: S3 closed with its RTC limit, the
  matrix at 23 capabilities with 7 `unproven` proofs in 6 cells, each completion criterion marked
  (A2, A6). Documents only.
- **#952.** The lane can witness a send the browser refuses at the call: a send command may declare
  its call refused, and the server-peer refusal runs as the lane cell
  `server-command-refused-at-call`, which the matrix cites (T4). Test tooling only.
- **#954.** The AppInbox review, `plans/active/app-inbox-direct-writes-review.md`, and item A10.
  Documents only.
- **#955.** R15 narrowed: a buffered copy whose message row the expiry sweep deleted between the
  slot's read and the row's is no slot, on memory, IndexedDB and PostgreSQL. Inside a PostgreSQL
  commit the throw stayed, pinned as a known remaining case.
- **#959.** The AppInbox rule that a database write on an incoming path outside AppInbox is never
  implied, in `AGENTS.md`, `CLAUDE.md` and the canonical service reference; the default-branch
  commit and push rules quote the registry's diff; `docs/app-inbox-direct-write-registry.md` with
  175 computed write surfaces and three ALM stores, all under review and none approved;
  `npm run check:direct-writes`, a governance-gate phase; the template line, CODEOWNERS and an agent
  scenario. No production source changes (A10).
- **#956.** Live-path repair, slice 1 (R16): a two-instance live room fixture with a deterministic
  miss, and pins P1 to P7 of what is not sent again. No production file changes.
- **#953.** The publication workload family's third pull request: seeded loss as a required
  parameter, with two local loss points and a lost-frame count (P1). Test tooling and documents.
- **#962.** The registry records the two buffered-slot key builders #955 added, which #959's gate
  run had not seen, so the check passes on `main` again. No write added.
- **#958.** Presence, slice 2 (R3): each authorised WebSocket connect writes one holder row naming
  the process that holds that socket generation, and each authorised disconnect removes it; a
  connect whose holder has no live lease is inactive. No presence behaviour changes. Both writes are
  statements on the transaction AppInbox hands to the service.
- **#963.** R15 closed, as ruled on 2026-11-28: a PostgreSQL commit torn by the expiry sweep reads
  the slot's key once more through the store's own backend and answers `conflict`; a slot still
  stored there is corruption and throws; a claim that ends on `ALAdmissionCorruptionError` logs one
  line.
- **#967.** The presence holder test observes the holder row at the rollback, before the retry
  removes it; it had failed about four runs in five. No product change.
- **#964.** Caps, slice 1 (S7): the WS server's capacity limits contract with the ruled default
  figures, its validator, the pure decisions on a frame and on a send, the id-length rule for five
  sender-chosen keys and the 30-minute deadline horizon. Nothing calls them yet; the ledger and the
  buckets live in server memory.
- **#966.** The two relayed gap cells over `rtc` get budgets that follow from the hold, the lane
  scripts start the API with a 120 s RTT re-plan age, and the new job `alm-replan-exposure` runs the
  three-agent family at the default 15 s on `main` pushes and on dispatch only (G2). Test tooling, a
  workflow and documents.
- **#965.** R20 closed: a relayed ordered copy admitted over a hop is delivered at its release even
  when a layout accepted during the hold no longer has that hop, where it was dropped while its
  sender read `acknowledged`. A release that delivers nothing answers `undelivered`. It reads and
  tests the inbound store's registered direct writes without changing them.
- **#968.** Live-path repair, slice 2 part A (R16): the publishing WS server resends a missed live
  copy of a receipted room send to the recipients its receipt has not counted, at most three times,
  at least 2 s apart, from a bounded in-memory schedule; the tick writes nothing. The WS server
  README states the contract and 14 limits.
- **#969.** The lane cell `subscription-ordered-reconnect` can no longer expire its publication on
  a slow lane: a hosted run under `rtc-with-ws-fallback` had spent the copy's 30 s lifetime. Test
  support only.
- **#971.** The registry's per-write exception unit, and the two exceptions the maintainer approved
  on 2026-11-28, each recorded `approved-pending-conditions`: the receipt record's confirmation row
  on three paths, and the inbound store's parked message on two (A10).
- **#973.** AppInbox exceptions, slice 1: the WS server counts in memory every dropped count of the
  receipt record and every receipt that expires with no head, and the admin realtime read reports
  both as `almReceipts.losses`. Condition C7 is met, so `alm-receipt-record/confirmation-row` is
  `approved`; the store stays under review.
- **#974.** Live-path repair, slice 2 part B-1 (R16): a send whose first NOTIFY threw is published
  again, receipted or not, in a room or with none; a first publication that fails for a
  deterministic reason, a notice that cannot be encoded, is not scheduled and prints one error line.
  The WS server README's limit 13 is rewritten for it, and its new limit 15 states the overloaded
  case by the ruling "Keep 2 s, state the limit". It found R21, which the README's limit 11 stated
  as a pending finding until R21's delivery pull request rewrote that limit.
- **#979.** R17 pinned at the client: a complete receipt read twice, then a timed-out one, gives one
  terminal settlement. The WS server README prints the limit as its limit 16. Tests and documents
  only.
- **#975.** Presence, slice 3 pull request A (R3): a holder's lease reads `live`, `lapsing`,
  `lapsed` or `absent`, for many holders in one statement; a walk over the holders that have
  records, one row a holder; the pure computation of a lapsed holder's closes, which nothing calls
  yet; and close identities that name their reason, so a survivor's close and a clean close of one
  generation are two AppInbox entries. By the ruling "Already closed = no-op (Recommended)", the
  close that finds its generation already ended completes as a no-op inside AppInbox. No presence
  behaviour changes.
- **#981.** The ALM dequeue commit's plain row lock on claimed `resource_inbox` rows, approved under
  question 5 of the AppInbox review, recorded and pinned: the follow-up review the maintainer asked
  for found the lock correct and recommended keeping it. It records the lock under the doctrine's
  five requirements in a new "Row locks" section of
  `packages/shared-server/docs/persistence-and-replay.md`, and pins it on real PostgreSQL in
  `al-admission-claimed-row-hold.test.ts`: timed-out recovery reclaims nothing while a held commit
  is open, and the test fails when the lock is removed. The review found the lock came in with #670
  under D287, neither of which names it or weighs an alternative; without it, recovery can reclaim a
  row between the commit's compare and its COMMIT, and two attempts of one message would both commit
  effects, reproduced on PostgreSQL. Its runs measured the lock's cost (789 held commits, none
  failed on the hold, no deadlock, no lock wait over 20 ms), not how often the race happens (A10,
  queue item 19).
- **#976.** This plan's update: what merged after #948 up to #973, the rulings of 2026-11-27 to
  2026-11-29, and the work in flight (its title).
- **#982.** The AppInbox review records the answer to question 1, (d), a named second mutation path,
  and that the race the dequeue row lock closes is not measured, by the maintainer's choice, with
  the measurement written down. Its first confirmation of question 1 did not quote all five options,
  so the registry kept the three stores under review. Documents only.
- **#978.** Caps, slice 2 (S7): the WS server's socket ingress moves to an owner of its own,
  `ingress/ws-queue-box-server-socket-ingress.ts`, which slice 3's capacity gates will call once. A
  move with no behaviour change and no test added; the existing suites, unchanged, are the proof.
  The service file goes from 1,253 to 1,161 lines and its cognitive load from 102 to 73. Five
  `incomingPaths` entries of the registry now name the new owner; no entry was added, removed,
  reclassed or approved.
- **#980.** The lane waits out a failed cell's sends (G2): after a failed cell, and only when
  another cell follows on the same pages, the lane waits until the last of its messages expired,
  each lifetime from one owner, and prints the wait in the job log; after a passed cell nothing
  waits. No cell's budgets or assertions change. `ALM_LANE_FAMILY_TIMEOUT_MS` rises from 2,100 s to
  2,400 s for the computed worst cases. Its body left to CI whether the wait removes the knock-on;
  G2 records the first CI runs. Test tooling only.
- **#977.** Live-path repair, part B-2 (R16): the resend's counters, `wsLiveResend` in the
  formation metrics of both admin reads; the cluster recipe `api-v1-websocket-live-resend-cluster`,
  which shows the resend reaching only the recipient that withheld its ACK across three processes
  over real `pg_notify`; and a silent recipient in the room-send cell. Its question on the
  50-a-second resend allowance was answered "Keep it, state limit", and the WS server README's limit
  14 states the measured figures (section 8).
- **#983.** The receipt record's `end` keeps two steps by the ruling "Keep two steps (Recommended)"
  on question 6 of the review, for the terminal receipt and for the inbound path. It adds the
  invariant that each ended head of a client's send yields exactly one terminal `WS_OUTBOX` row
  under its one control id, or one counted loss; a test that pins it; and three memory counts under
  `almReceipts.losses`: `unstoredTerminalReceipts`, `absentEndedHeads` and `abandonedEndedReceipts`.
  A `pending` enqueue of a terminal receipt now retries its ended row (A10, queue item 20).
- **#985.** R21's first step, the cluster recipe `api-v1-cluster-room-less-unicast`, pinned on the
  cluster profile as R21 behaves today and turned by the fix; the first recipe to suspend servers
  (R21, queue item 15). It also recorded R21's design rulings in this plan. Recipe, matrix entry,
  guide and plan note only.
- **#986.** The ALM admission stores on the transport admission path (A10). Question 1 of the review
  was asked again word for word with all five options and answered "(d) Keep them, as a named second
  mutation path in the doctrine with written requirements, a registry, a contract test and a guard".
  The doctrine gains "The transport admission path", with what it may and may not carry, eight
  requirements and the differences questions 4, 6, 7, 8 and 9 decide, and one sentence after the
  rule in each of the eleven rule documents. The registry moves `alm-inbound-admission` and
  `alm-outbound-admission` to `approved`; `alm-receipt-record` stays under review. The guard
  computes every call of a write method of `ALWorkQueuePort`, and a contract test runs on memory and
  on PostgreSQL for each approved store. It records an approval and adds no write.
- **#989.** The flake ledger's entry for `relayed-unreceipted-gap-renewal` records the first CI run
  after #980's wait, why nothing found outlives the wait, the leading candidate, not established,
  and the maintainer's ruling that folds the fix into R1b's slice (G2). Ledger text only.
- **#988.** AppInbox exceptions, slice 2 (A10): meets P5 and P6 of
  `alm-inbound-admission/parked-message`. The WS server sends the advisory "not yet" NACK for a data
  frame its room authority cannot judge yet only after the park answers `pending-admission`, so a
  park that fails sends no NACK and a receipted sender keeps retrying (P6).
  `ALInboundMessageAdmission.retainPending` counts each failed park write in an in-memory
  `ALInboundParkLosses`, on both parking paths, and the admin realtime read reports it as
  `almInbound.losses.lostParks`, in the OpenAPI document and the admin black-box recipe (P5). The
  exception moves to `approved`, in the registry, its review pins and
  `DIRECT_WRITE_EXCEPTION_STATES` together. Its commit message says "This writes outside AppInbox":
  it moves one write of `alm-outbound-admission`, the advisory NACK's cluster `WS_OUTBOX` row, from
  before the park's commit to after it, as approved by "Written exception, fix the order
  (Recommended)"; what AppInbox would cost is not measured; none added or widened. The browser
  facade's bundle budget rises to 340 KiB, measured at 339.06 KiB (P9).
- **#987.** Presence after a server is lost, slice 3 pull request B (R3): a survivor finds a lost
  server and enqueues its sockets' closes within 90 s. Every API process polls each 5 s and, while
  its own lease is live, enqueues through AppInbox a lapsed holder's closes as `server-lost` at its
  lapse; a process that missed its own lease is fenced, and retirement waits behind the reap. It
  adds the three-instance PostgreSQL test and the recipes, among them
  `api-v1-cluster-lost-server-presence-bound`, which reads the bound. By the ruling "Yes, close it
  anyway (Recommended)" a lost server's close no longer requires a live login; only that AppInbox
  command's validation changes. Its body's local figures: at 200 sessions the last close lands 5.2
  to 5.5 s after the lapse, the cluster profile passed 20 of 20 on three runs, and one lost
  server's 1,000 sockets took 87 s from lapse to last close, the follow-up #1010 took.

The edge-order plan's seven, which section 7 relates to:

- **#941.** That plan's update: slices 1 and 5 on `main`, and its rulings 9 to 12.
- **#947.** Its slice 6: the game director's event stream on edge order, the first consumer
  (ruling 9). It raised the headless agent's budget from 441 to 442 KiB, by the maintainer's ruling
  of 2026-11-28 (P9).
- **#957.** That plan's update: ruling 6, hop order's future, "keep it as it is"; rulings 13 to 16.
- **#961.** Its follow-up to slice 6: the director answers a burst of sync requests with one
  snapshot, and an order gap names its room as a `GroupRef` (rulings 14 to 16).
- **#960.** Its slice 7: three lane cells for narrowed audiences, supersedence and an edge-ordered
  live channel (ruling 13). Test support and documents.
- **#970.** The lane cell `edge-order-unretried-loss-stream` claims over `ws` only what holds in any
  arrival order; its flake ledger entry is marked fixed by it.
- **#972.** The edge-order plan is finished and its file is deleted. The backlog's hop-order entry
  and the receipt record README carry its measurement's result.

### What merged after #989

In the order they merged, from 2026-11-29 to 2026-12-02, each read from its title and body (checked
in `git log` after #1010). #991 and #1014, which merged among them, are not ALM and are not
listed. Where a body says what the pull request does to writes outside AppInbox, the line quotes
it.

- **#990** (`d21acef69`). R21's delivery, the first of its two pull requests: where the router owns
  the fan-out, the WS server hands a unicast that names no room to the router as it hands a room
  unicast, and it travels as the router's `peer` live notice, as the key of its stored row at 8,000
  bytes or more. The cluster recipe `api-v1-cluster-room-less-unicast` is turned, and its step with
  the addressee's server suspended failed on `main`'s files. Its body says "This writes outside
  AppInbox": on a topic that declares `fanout: 'outbox'` the router enqueues such a unicast as it
  enqueues a room unicast, approved as "Approve: the topic's fan-out governs (Recommended)"; what
  AppInbox would cost is not measured, and the registry changes no state (R21, queue item 15).
- **#993** (`65ef0d5d2`). This plan's update to `main` as #988 left it, with the rulings of the
  evening of 2026-11-29. The AppInbox review and the doctrine's "The transport admission path"
  record the answers to questions 4 to 10 word for word, and one sentence of the registry records
  question 10's two confirmation writes as incoming writes of the receipt record, by the ruling
  "Incoming, store stays under review (Recommended)". Documents only; "Writes outside AppInbox:
  none added or changed" (A10).
- **#1000** (`695820e55`). RTC signalling's relay reads whether a socket is the session's current
  connection through the uncached `readCurrentSnapshot`, so a signal written to a stale socket after
  a reconnect to another server still publishes its notice. A follow-up of #984's review, ruled as
  recommended. "The check is a read. No write outside AppInbox."
- **#992** (`135c8a925`). T2's leftover: a granted `receiver` unicast to a holder of `subscribe`
  whose session or member row the room authority does not admit is refused as #939's shapes are, on
  `rtc` and `rtc-with-ws-fallback`. #939's other three leftovers are stated in the API reference's
  granted-channel Limits paragraph and as proofs on the matrix row; no `unproven` proof is added
  (T2, queue item 12).
- **#1001** (`00dc8a089`). The 1.0 documents: `docs/rallar-alm-guide.md`,
  `docs/rallar-alm-limits.md`, `docs/rallar-alm-operations-runbook.md` and
  `docs/rallar-alm-upgrade-rule.md`, linked from `docs/README.md`, `docs/product.md`, the API
  reference and the WS server README. By its rulings of 2026-11-29, edge order and the exclusive
  claim are 1.0 modes and the `world` broadcast ships as preview. It found that the WS server's
  socket drops a frame over 128 KiB, not 256 KiB. Documents only (A5, C1, C3, queue items 8 and 9).
- **#1004** (`3cfb08d8f`). Presence slice 4, which closes R3: the recipe
  `api-v1-cluster-suspended-server-fenced`; a process fences itself on its own monotonic clock at
  its last answered renewal's send time plus the lease, by the ruling "Fence on the local deadline
  too (Recommended)"; the lone restart pinned on PostgreSQL with no product change; and the
  contract's words. "Writes outside AppInbox: none added, moved or widened" (R3).
- **#995** (`82f2fbba9`). The workload family's fourth pull request, membership churn: a required
  `churn` parameter, two local points over `rtc` (`one-room-churn` and `six-agent-churn`), and the
  frames each churner was owed and got. It found that a relay's leave loses the live frames below
  it until the next layout is accepted, about 0.8 to 1.6 s, and added queue item 22. No product
  change (P1, queue item 4).
- **#994** (`715b4339d`). Caps slice 3, counting only: a connection gate judges each socket frame
  and a sender gate each data message, each counts what it would refuse, and nothing is refused;
  the admin realtime read reports `almCapacity`. Its body reports the local peaks to the maintainer
  and the rulings of the live-id refusal's design. "Writes outside AppInbox added, moved or widened
  ...: None" (S7, queue item 10).
- **#1012** (`c4fda0e4d`). The limits page and the runbook after #992, #994, #1000 and #1004
  merged, with the frame and payload sizes traced by the ruling "Stands; trace the sizes
  (Recommended)", and one new entry, a relay that leaves. Documents only (A5, C3).
- **#1013** (`c66e925f4`). Not ALM. Password verifiers are derived with PBKDF2-HMAC-SHA256 at
  600,000 iterations, up from 120,000, and an old verifier is rehashed on the user's next successful
  login through a new AppInbox mutation, `AUTH_USER_VERIFIER_UPGRADE`, by the ruling "Raise it,
  rehash on login (Recommended)". "This change adds no write outside AppInbox" (section 7, notes
  for the maintainer).
- **#1008** (`be8e071c1`). Caps slice 4: the live stream key is `live-stream-` and a 64-bit FNV-1a
  digest, at most 25 characters, by the ruling "Hash it in the browser (Recommended)"; and the WS
  server README states the four sizes a frame meets, by "Stands; trace the sizes (Recommended)". Its
  review found the latest-wins row keyed without its sender, and the maintainer ruled "Own streams
  only (Recommended)" (#1019). "Writes outside AppInbox added, moved or widened ...: None" (S7,
  queue item 10).
- **#984** (`e257a57e4`). R22's fix: a room unicast of 8,000 bytes or more reaches its addressee as
  the key of its stored row; a publication with no stored row of 8,000 bytes up to 256 KiB crosses
  as fragments; a server or handler unicast whose addressee holds its current connection on the
  publishing process is written there and publishes no notice. It merged R21's #990, and one
  peer-key classifier, `resolvePeerKeyRecovery`, carries both rules; the merge was reviewed
  independently by ruling (section 8). "Writes outside AppInbox: none added or changed" (R22, queue
  item 16).
- **#997** (`31dc827b8`). R21's receipt of one, which closes R21: a unicast that names no room and
  asks a receiver receipt opens a receipt that expects its addressee alone, at snapshot version 0,
  and the addressee's ACK counts on any server. The ACK support rule is lifted for a WS unicast,
  "Lift it for a WS unicast (Recommended)"; over `rtc` and `rtc-with-ws-fallback` a page refuses
  such a send at the call. Its body says "This writes outside AppInbox": the receipt record's rows and
  `WS_OUTBOX` rows for such a receipt, and on an `outbox` topic the settlement of the server's own
  pending receipt row, each approved "Approve, same review (Recommended)"; what AppInbox would cost
  is not measured, and the registry changes no state (R21, queue item 15).
- **#1009** (`9369b37c0`). The workload family's fifth pull request: a required `topic` parameter,
  `{ kind: 'room' }` or a granted topic with unsubscribed holders and non-holders, and churn that
  names what churns, membership or subscription. Three local points: `granted-one-room` over `rtc`,
  and subscription churn on it over `rtc` and over `ws`. Test code and test-server configuration
  only; the family has nine local points (P1, queue item 4).
- **#1007** (`5ee78d373`). The WS server's cluster hand-off stamps its own gap NACK or repair
  control that has no expiry of its own at its creation time plus 30 s, the same on every attempt,
  so a re-send meets its stored row as a duplicate and not as a corrupt record, the fault #994's
  body found under load; the dequeue's captured-policy read checks the canonical facts only while
  the row is live. Its body says it "changes a value an approved transport-admission store writes",
  asked and answered "Approve id.ts + 30 s"; AppInbox cost not measured. A control first handed off
  more than 30 s after it was built is expired and not sent.
- **#1010** (`d573ea3fc`). Presence close throughput, #987's follow-up: each disconnect's audience
  read reads a membership projection in a version-probed cache, not every room's full snapshot. The
  three-instance proof closes 1,000 lost sockets and asserts lapse to last close under 60 s in CI,
  by the ruling "Assert under 60 s in CI"; it took 50.5 s on CI and 26.1 to 29.6 s locally, where it
  took 94 s before. "This change writes nothing outside AppInbox" (R3).

### Merged on 2026-12-02 and 2026-12-03 after the sixth reading

In the order they merged, #999 and #998 the evening of 2026-12-02 and #1011 early on 2026-12-03,
each read from its commit message, its diff on `main` and its body as the sixth reading recorded
it. #1021 (`8d6d07993`), which merged after #998 and before #1011, is not ALM.

- **#999** (`37f57a4aa`). Decision 9 (G2, R9, queue item 1), "add the product diagnostic; the lane
  waits on it": the outbound runtime states `message-end-stored` (`msgId`, `endedReason`,
  `landing` `committed` or `retained`) once a cancel's or a hand-over's end is stored in the
  durable lane, and `durable-takeover` waits up to 750 ms for it in place of #912's pause. Its
  Branch Release Gate run passed at its ready head. D763's limit (2) stands. It adds decision row
  D790 and a flake-ledger entry, and states the diagnostic in the outbound README, the runtime
  diagnostic contract, the runbook and the limits page.
- **#998** (`8b0eaee45`). Decision 8 (G2, queue item 1): lane recipes wait on
  `rallar.browser.group_state.applied` instead of surviving a `not-yet-in-sync` refusal by the
  product's re-admission or retry. Lane only: a mid-cell re-settle, declared per scenario, waits
  until every page has applied a group write or re-plan inside a cell before the next send, on
  twelve cells. Its observation runs at its final head read no `not-yet-in-sync` refusal outside
  the two cells that provoke one. It also makes the control-server reload model replay
  `repair-exhausted` over `ws`, the follow-up of #934 that item 1 names, and updates the flake
  ledger.
- **#1011** (`b4ed2cb53`). A relay that leaves (queue item 22): a relay's `rooms.leave` drains
  first. A presence route `.../drain` (AppInbox `GROUP_PRESENCE_DRAIN`) marks a relaying session,
  planning leaves it out, and the browser keeps relaying for half the overlap before it writes its
  departure, by eight rulings, each the recommended option. In eight local `six-agent-churn` runs
  over `rtc` no stable subscriber behind a leaving churner lost a frame. It raises the
  `browser/rallar.ts` budget from 340 to 341 KiB (P9). The limits page closes the voluntary leave
  and states three limits it leaves: a relay that unloads or crashes, a departure that fails after
  the drain, and a drain while the room's stage freezes re-plans.
- **#1031.** The workload family's sixth pull request (queue item 4), which carries this update of
  the plan: a required `lateness` parameter and a rate at and above the publication cadence with
  each boundary's lateness measured, the games' frame sizes measured from the games' own builders
  with three points that send them, and hosted manifest 25, whose principals the materialiser
  resolves. Test tooling and documents only; fifteen local points; no hosted run dispatched. Its
  figures are under P12, its finding under P13, and what it decided under the overnight
  instruction of 2026-12-02 in section 8 (P1).

### In flight on 2026-12-02

None of these is on `main`. Each is as its body states it on 2026-12-02. #984, in flight at the
last reading, is merged (above), and so are #999 and #998, merged that evening, and #1011, merged
early on 2026-12-03 (above).

- **#1002, R1's ceiling and its typed refusal (queue item 21, decision 18).** Ready. It builds the
  refusal: a browser session refuses a hop-ordered send past 2 a second, burst 2, per track, on
  every carrier, with `rejected` `{ kind: 'refused', reason: 'capacity', limit: 'ordered-track-rate' }`.
  It states the ceiling in the limits page. Its measurement of one ordered track on `main` at
  `ba2b97dad` is in the room-send cell's README: at +5 ms the track kept up in 1 of 1 runs at 1 a
  second, 2 of 3 at 2, 1 of 3 at 3 and none at 4, 5 or 10. It carries the amendment of exit
  criterion 2 (section 6) and removes its design file. "Writes outside AppInbox added, moved or
  widened: None."
- **#1003, R1b's two gaps and the version-fence question (queue item 18).** Ready. Design, pins and
  build on the transport admission path: a differing control is refused with an `identity-conflict`
  NACK, a replay checks permission again by the audience checks, expedited replays run oldest first
  (F1), and a peer control gets up to three in-call commit attempts (F2). Its lane runs read the two
  relayed gap cells still red on runners above 60 ms/op, so the replays that lost their fence are
  not the cause on their own (G2). "No new database write on any incoming path"; with no socket on
  the instance the NACK is live only, asked as "This writes outside AppInbox" and answered "Live
  only, no row (Recommended)"; one write is removed.
- **#1005, every ordinary RTC room send signed (S1, S2, queue item 5, decision 3).** Merged on
  2026-12-03 as `9fb620a`. Every
  RTC room send carries its origin's publisher proof and every hop verifies it; an
  exclusions-only broadcast is frozen at its origin; an RTC copy that is not a room send must name
  its channel peer as sender; the D757 readmission is deleted. On an iPhone in Safari a sign takes
  about 115 µs and a verify about 130 µs. No bundle budget is raised. "The WS server never wrote
  the mark, so its `alm-inbound-admission` rows do not change."
- **#1006, fallback continuity (T1, queue item 2).** Draft. Its body states a plan file,
  `plans/active/alm-fallback-continuity.md`: the protocol change, the `hand-over` lane family, the
  four matrix proofs it closes and a fifth after T6, and seven questions for the maintainer, of
  which "Two are database writes outside AppInbox, put in the words of the rule." Its body says
  nothing is built before the rulings; its file list also holds source and test files.
- **#1018, caps slice 5 (S7, queue item 10).** Draft. A second copy of a live message id is answered
  as a duplicate whatever dedup key it names, by the rulings #994's body records. Its body: "the
  approved `alm-inbound-admission` store writes the duplicate path's rows in place of a
  re-admission's", and for a receipted copy "the approved `alm-outbound-admission` store writes one
  `WS_OUTBOX` receipt row when the origin has no socket on the answering instance. Both changes were
  approved by the maintainer on 2026-11-29".
- **#1019, own-stream supersedence (S7, queue item 10).** Ready. The latest-wins and replacement
  rows are keyed by the message's sender, `msg.id.senderId`, in the inbound and the outbound
  admission stores, by the ruling "Own streams only (Recommended)" of 2026-11-30 and five rulings of
  2026-12-02. Its body says "This writes outside AppInbox": the rows are re-keyed, not added, in
  both approved stores on the same paths and commit, approved "Re-key in approved stores
  (Recommended)"; what AppInbox would cost is not measured.
- **#1022, an outbound fact the expiry sweep deleted (C5, queue item 30).** Draft. An outbound
  fact the expiry sweep deleted on the database's clock reads as expired, not as a corrupt record:
  a follow-up to #1007's final review, on the reader's side, as #963 was on the inbound side. It
  is the expiry half of C5's drift and leaves `readCapturedPolicy`'s missing-row arm to item 30,
  with the retry half. "Writes outside AppInbox: none added or changed."
- **The receipt record's `end`, measured (A10).** As described at the afternoon reading of
  2026-11-29, not read again: the one-command-per-message AppInbox `end`, measured once on a quiet
  machine, before the maintainer chooses between a written exception and AppInbox. No pull request
  read for the sixth reading carries it or reports its run.

#1015, a draft, is a plan for ALM after 1.0, `plans/active/alm-adaptiveness.md`; its body names no
behaviour change before 1.0 and no exit criterion that waits on it.

### #885, the crash-surviving receipt

What it delivered, from its description and decision rows D770 to D786:

- `ALReceiptRecord` in `packages/shared/alm/receipt-record/`: a durable record every instance
  reads and writes. Any instance counts any ACK, ends any receipt and answers a re-sent copy
  (D770 to D775). The memory aggregate, its 4,096 cap, the deadline index and the cross-instance
  ACK relay are deleted (D776, D777). The server's own receipted publications count in the record
  too (D778).
- How a receipt reaches its sender: a dispatch fences its sender only when its decision read a
  row the sender's messages share (D780), and `admitted` is written on the answering instance's
  socket, with its outbox row as the fallback (D781).
- Ordered inbound delivery, in three steps. An ordered delivery's completion is guarded on its
  position and its slot (D783). An arrival, a replay or a buffered release that loses its write
  is tried again at once, three attempts in all (D784). The batch that completes an ordered
  delivery hands on its track's next one, while it holds fewer than a page of 16 claims and has
  run less than half its 10 s work lease (D785, D786).
- `api-v1-cluster-publisher-instance-loss` reads `complete` (checked in the recipe at `e30b2c9`).
- Its last head, `16968b2`, passed `Branch Release Gate result` (checked, run 46048247291). The
  full-scope observation of that head read four of five legs green; the `rtc` three-agent leg
  failed (checked, run 46048247130; which cells failed is not read here).

It closed five backlog lines: a send that ends `failed` although delivered when the admitting
server is gone (D678); a kept send's receipt living on one instance (D696); the cap-evicted
`timed-out`; the publisher that reads no terminal receipt after a crash (D700); and the inbound
double dispatch in its common form.

What it left, by where this plan carries it:

1. One ordered track faster than about 3 messages a second, and the levers not built (R1,
   section 7).
2. The receipt path's stated limits (R2) and the memory-only server (C6).
3. A batch that outlives its work lease can hand an unordered message to the application twice
   (R8).
4. Its record is written at WS ingress and not through AppInbox (D770). D779 records, as its
   point 5, that this was asked of the maintainer and approved on 2026-11-22. The maintainer
   said on 2026-11-27 that they were not aware of it, and revisits it before 1.0. `AGENTS.md`
   and `CLAUDE.md` say AppInbox is mandatory for every incoming database mutation with no
   exception (checked at `e30b2c9`). Decision 2. Since 2026-11-28 one of its writes, the
   confirmation row, is a written exception the maintainer approved, `approved` in the registry
   since #973; its `end` is one since D1147; its `open` is not (A10).
5. D783's row was headed "decided on the maintainer's behalf". The maintainer confirmed it as
   their own ruling on 2026-11-27 (decision 1); since #1023 the heading notes that confirmation.
6. Not established, from its description: the hosted statement latency; more than five
   publishers in a room; an in-order hand-on in a real browser, which no cell exercises; a killed
   process's work lease taken over in the PostgreSQL cluster cases.

### #936, the five items left as they are

Accepted as that pull request states them (maintainer, 2026-11-27): `validateMutationRouteInventory`
reads files and writes the memo under a `validate` name; `sourceOverrides` stays optional; the
analyzer file's cognitive load is 70, in the warning tier; the memo's `getIssues` does more than
a `get`; and `hasExactCallMarker` keeps a branch no inventory row reaches. None is ALM work and
none is planned here.

### The two measurement comments on #885

Both are comments on #885 of 2026-11-27 by the session that built the cell. They are the only
published home of the cell's figures on #885's tree; the cell's README on `main` holds the two
sets of `main` before #885 and one run on #885's build.

- **Ordered sends**, at #885's head `29e4c50c` merged with `main` `430e94f7`, with the cell
  adapted to count in the receipt record: the reference set's sixteen shapes in the same order on
  the same machine, one of them run three times, 18 runs. That head holds D770 to D784 and not
  the hand-on or its bound (D785, D786). The maintainer declined a rerun on #885's later heads
  and on `main` as merged (2026-11-27), so every ordered figure this plan quotes "on #885's tree"
  from the cell is of that head.
- **Unordered sends**, at #885's head `a2407688` merged with the cell as #932 left it: the same
  sixteen shapes, 16 runs. That head holds the hand-on (D785) and not its bound (D786). What each
  head holds is checked in the two commits.

R1, R8, R15, R17 and R19 in section 5.1 quote them.

## 5. What remains

Each item has an id for later reference, its source, and a class:

- **Blocker**: 1.0 does not ship with it open.
- **Decide**: a ruling is needed before any work; the ruling may be "state it as a limit".
- **Should**: fix before 1.0 or publish it as a stated limit.
- **Later**: after 1.0.
- **Closed**: delivered since the first reading. The row stays so that its id keeps its meaning,
  and its note says what the pull request left.

### 5.1 Reliability

| Id  | Item                                                                             | Source                                | Class   |
| --- | -------------------------------------------------------------------------------- | ------------------------------------- | ------- |
| R1  | Ordered sends under load: one fast track does not keep up; refused since #1002   | D784 to D786, #885, #927, decision 18 | Blocker |
| R2  | A WS receipt was lost with the server that admitted it                           | #885, D700                            | Closed  |
| R3  | A crashed server's sessions stay in room presence                                | D669, #951, #958, #975, #987, #1004   | Closed  |
| R4  | A send the server kept and lost in a restart reads `expired`                     | D694, decision 6                      | Should  |
| R5  | Three stall windows under `rtc-with-ws-fallback`                                 | D525, #1030, #1204                    | Closed  |
| R6  | A relay does not re-send to a child that answered `not-yet-in-sync`              | D646                                  | Should  |
| R7  | A latest-wins ordered track stalls on a sequence superseded before it was sent   | D712, D716, D795                      | Should  |
| R8  | A message can be handed to the application twice                                 | D783, #927, decision 7                | Should  |
| R9  | One frame can follow a message's end; a cancel can die with its page             | D686, D754                            | Should  |
| R10 | Receipt semantics with open decisions                                            | D685, D590, D692, decision 10         | Should  |
| R11 | A lost only or last frame of an `ack: 'none'` stream is not recovered            | D683, 2026-12-02                      | Closed  |
| R12 | Handle deadline and store deadline can differ                                    | D693, #1129                           | Closed  |
| R13 | Two publications of one server track can commit out of order                     | D155, 2026-12-03                      | Closed  |
| R14 | Room authority work that fails silently                                          | backlog                               | Should  |
| R15 | An admission on an ordered track threw on a read torn by an expiry               | #927, #885, #955, #963                | Closed  |
| R16 | A copy missed on the live fan-out is not sent again by its publisher's resend    | #927, #956, #968, #974, #977, #1023   | Closed  |
| R17 | A receipt can reach its origin more than once                                    | #927, #885, #979                      | Closed  |
| R18 | Retained admissions stop being replayed short of their allowed attempts          | #927                                  | see R1  |
| R19 | The first-hop wait gives up on a send the server has admitted                    | #927, #885, decision 17               | Should  |
| R20 | A relayed ordered copy was dropped at its release with a false `acknowledged`    | 2026-11-28, #965                      | Closed  |
| R21 | A unicast outside a room does not reach an addressee on another server           | #974, 2026-11-29, #985, #990, #997    | Closed  |
| R22 | A room unicast of 8,000 bytes or more reached nobody; its sender read `admitted` | #968, #974, 2026-11-29, #984          | Closed  |
| R26 | The WS server held a copy whose carrier prior its release passed, for good       | 2026-12-11, D1106, #1176              | Closed  |
| R28 | A claim held past its 10 s lease runs again, and its outcome is dropped          | #1197, 2026-12-18, #1203              | Should  |

R1 was "ordered receipted room sends do not keep up at +5 ms of database latency" until #885. Its
row is restated on what the runs on #885's tree show: five slow tracks keep up there, one fast
track does not, and neither is measured on `main` as merged. Its class is unchanged. Decision 18,
ruled on 2026-11-29, makes a fast hop-ordered track a stated ceiling with a typed refusal, not 1.0
work, so R1 stops being a Blocker when the refusal is on `main`. The refusal and the ceiling's
entry in the limits page are built in #1002, and R1 closes when #1002 merges.

R15 to R19 are findings from building the cell of #927, made on `main` before #885. No pull
request set out to fix one. #885 changed the paths R17 to R19 were read on, and each note says
what the runs on its tree showed (section 4 says which head each set is of). Each carries the
evidence level its source gives it, in brackets, and each class is a proposal. R15 is closed by
#955 and #963, and R17 by the maintainer's ruling that it is a stated limit.

R4, R8, R10 and R19 were Decide items; the maintainer ruled each on 2026-11-27 (decisions 6, 7, 10
and 17), so each is now a Should: a fix or a stated limit, as its note says. R20 to R22 are
findings since #948. R20 was found in the `rtc` leg on 2026-11-28 and fixed by #965. R21 is closed
by #990 and #997, and R22 by #984. Each was put to the maintainer on 2026-11-29 and ruled "Fix it
in its own slice (Recommended)", design first. Asked the same afternoon whether 1.0 waits for the two fixes, the
maintainer answered "Yes: both are Blockers (Recommended)": 1.0 is not called until both fixes
are on `main`. So each was a Blocker, fixed in a slice of its own (section 7), and both fixes are
on `main`.

Notes on the rows that need them:

- **R1.** Ruled on 2026-11-29 (decision 18): one hop-ordered track faster than about 3 messages a
  second, sent from a browser, is not a 1.0 mode. No lever is built. A fast ordered stream uses
  edge order. #1002 builds the rest: a browser session refuses a hop-ordered send past 2 a second,
  with a burst of 2, per track, on every carrier, with `rejected`
  `{ kind: 'refused', reason: 'capacity', limit: 'ordered-track-rate' }`, and
  `docs/rallar-alm-limits.md` ("Ordering") states the ceiling measured on `main` as merged, about
  2 a second at +5 ms (19 runs at `ba2b97dad`, 2026-11-29, on a loaded host; each run is in the
  room-send cell's README, "One track on `main` as merged"). R1 closes when #1002
  merges (queue item 21). The figures below are what decision 18 was made on; #1002's rulings are
  in section 8.

  Three sets of figures, each of its own tree. None is of `main` as merged.

  **`main` before #885**, the build before the durable receipt record, by the cell of #927:
  three API WS server instances in one
  process on one PostgreSQL, the real router, a fixed-audience authorizer and an open-loop load
  (`apps/api-v1/scripts/perf/alm-room-send/` and its README). The
  reference set is 16 runs: five publishers at two sends a second for 20 s unless stated, observed
  for 75 s after the last offer, at the API's default application pool of 5.
  - At +0 ms all six runs keep up: every expected copy is written in order and every receipt is
    complete (2,800 copies in each of four five-publisher runs; one publisher at 5 and at 10 a
    second).
  - At +5 ms nominal none of ten runs keeps up, with or without sender recovery, at a pool of 5 or
    of 10. Of 2,800 copies, 434 to 1,554 are written with a stand-in for the client's recovery,
    770 to 1,134 without, and 560 and 784 at a pool of 10. Receipts complete for 12 to 66 of 200
    sends. One publisher writes 168 of 1,400 copies at 5 a second and 14 of 2,800 at 10. The
    median over expected copies is not reached in 9 of the 10 runs.
  - The single event loop does not explain delays of tens of seconds: in the five-publisher runs
    its lag stays at or under 9.2 ms at the 99th percentile while offering and 3.8 ms over the
    tail.

  **#885's tree at head `29e4c50c` merged with `main` `430e94f7`**, by the same cell, adapted to
  count in the receipt record (#885, comment of 2026-11-27): the same sixteen shapes in the same
  order on the same machine, one of them run three times, 18 runs, at a 1-minute load of 0.06 to
  0.81 at each start. That head holds the record, the receipts' delivery and the first two
  repairs of the ordered path (D770 to D784). It does not hold the hand-on or its bound (D785,
  D786).
  - Five publishers keep up at +5 ms nominal in all eight runs, at a pool of 5 and of 10, with
    the stand-in and without it: 2,800 of 2,800 copies and 200 of 200 receipts in each. In the
    twelve five-publisher runs, the four at +0 ms among them: no NACK, no repair request, no
    resend, no send ended `first-hop-exhausted`, no send handed off more than once, no copy out
    of order. Offer to complete receipt at the median: 171 to 189 ms at +0 ms and 799 to 976 ms
    at +5 ms.
  - One fast track still falls behind at +5 ms, about as on `main`: 182 of 1,400 copies and 13 of
    100 receipts at 5 a second (168 and 11 on `main`), and 70 of 2,800 copies and 5 of 200
    receipts at 10 a second (14 and 1).
  - One track at 10 a second with no latency added kept up in one run of three: 1,498, 2,800 and
    1,694 of 2,800 copies, with 107, 200 and 121 of 200 receipts complete. The one run on `main`
    wrote 2,800 of 2,800. So that head wrote fewer copies than `main` in two of its three runs,
    against one run on `main`. A candidate cause, not established: a message's dispatch and
    completion cost more statements with the record, so they no longer always fit in the 100 ms
    between sends.
  - n is 3 for four cells and 1 for the other six: the three five-publisher shapes the `main`
    set also ran three times, and one publisher at 10 a second with no latency added. The
    comment's text says three cells; its table shows four. The maintainer declined a rerun of this set on
    #885's later heads and on `main` as merged (2026-11-27).

  **#885's build with the hand-on**, by that pull request's own harness, which is not the cell:
  fifteen sessions in one room on three WS servers on PostgreSQL, every statement, BEGIN and
  COMMIT delayed (#885's description; D784 to D786; the raw files were not kept). Five ordered
  publishers at 2 a second keep up at +5 ms on a quiet machine (200 of 200 in two 20 s runs and
  450 of 450 over 45 s, read 0.6 s after the send) and beside eight CPU burners (200 of 200 in 3
  of 3 runs). One track keeps up at 3 messages a second in both runs. At 4 a second
  every message completes (80 of 80) with the last one read 7.5 and 15.7 s after its send. At 5 a
  second only the track's first messages complete (20 to 69 of 100 over four runs) and the track
  ends `resync-required`. At 10 a second 4 and 0 of 200 complete, with most sends parked at
  admission.

  The cell ran once on that build too, in #885's session (`--ordering=ordering-key`, five
  publishers, two a second for 20 s, +5 ms nominal, the client stand-in, a pool of 5;
  2026-11-27, a 1-minute load of 2.2 to 3.9, another machine than the reference set's). It keeps
  up: 2,800 of 2,800 copies written in order, the first write at p50 0.22 s and p99 0.74 s after
  the due time, 200 of 200 receipts complete (p50 0.70 s and p99 1.31 s after the offer), no send
  handed twice, no NACK or repair request, no resend. n is 1. That build holds several changes
  beyond the reference set's on this path, and one run does not separate them: the record
  (D770 to D779); a receipt commit fenced on its own message's version, not the server's sender
  version (D780); `admitted` written on the admitting socket (D781); the guarded completion
  (D783); the fresh attempts (D784); and the hand-on (D785). The receipt record README's own
  runs separate some of them: they place the five-publisher receipt backlog in the server's
  sender-version fence (D780) and the ordered stall in the inbound ordered delivery, not in the
  record (`packages/shared/alm/receipt-record/README.md`, "Measured").

  So the stall predates #885. Five publishers at two sends a second no longer show it in any run
  of the cell on its tree, nor in #885's own runs once the hand-on was built. Before the
  hand-on, on a loaded host, #885's own runs still did: 108 of 200 in one run, and 141 and 145
  of 200 in two of three (#885; D784, D785). The cell's set is of that earlier code on a quiet
  machine. What is left is one track faster than about 3 messages a second, and
  the +0 ms case above. The cell's limits: one process and one event loop, with no authorizer
  reads and no other traffic; "+5 ms" is nominal and a lower bound, on the delayed round trips
  only; a copy is a frame written to a socket, not a delivery to an application. #927 states the
  rest.

  D784 names the causes in the inbound ordering path: an admission or a buffered release whose
  read and write straddle another commit on its track, a completion or another admission's
  rewrite of the progress row's expiry, loses its write; and the work rotation reads RETRY rows
  only after every NEW row. #885 built the answer to the first (the fresh attempts) and added the
  hand-on (D785). Not built, each with what is known in the backlog ("What stays of the limit of
  one ordered track"): writing the progress row only when needed; reading due retried rows with
  the new ones; admitting one track's arrivals in turn; a bound on hand-ons per track per batch;
  releasing a row when its claim ends.
- **R2.** Closed by #885. A receipted WS room send is counted in `ALReceiptRecord`, which every
  instance reads and writes, so a survivor counts the ACKs, ends the receipt and answers a
  re-sent copy (D770 to D779). The cluster recipe `api-v1-cluster-publisher-instance-loss`
  crashes the server that admitted a receipted broadcast after `admitted`; the publisher,
  reconnected to a survivor, receives `complete` for that broadcast, naming both recipients as
  expected and confirmed (checked in the recipe's matrix entry at `e30b2c9`; the cluster profile
  passed 18 of 18 in #885's gates). What #885 left on this path, from its description and the
  record's README: a memory-only server keeps nothing across a restart (C6, the README); a send that expects more than 256
  recipients gets no receipt; one server name per cluster; a burst of terminal receipts past one
  grace; a send with no first-hop wait whose live `admitted` is lost reads its terminal receipt
  alone; a stall longer than half an ACK window on a server publication's receipt. Not shown: a
  survivor taking over a receipt record work row whose lease a killed process held. The
  PostgreSQL cluster cases lose an instance by disposing it, and only the black-box recipe kills
  a process (backlog).
- **R3.** `api-v1-cluster-subscriber-instance-loss` pins it: a broadcast sent at the crash still
  expects the lost session and ends `timed-out`; since #987 the recipe reads the roster dropping
  that session within 90 s, and a broadcast sent after that reads `complete`. The same root shows as
  the "window of the durable judgement" backlog line (D568). Since #951 the crash recipe declares
  presence as a browser does and waits for the roster to show the subscriber before the kill, and
  `api-v1-cluster-subscriber-server-stop` is the graceful reference. Since #958 every authorised
  socket generation records the process that holds it, in the rows
  `client-state:ws-connection-holders`, written on the transaction AppInbox hands to the service.
  Since #975 a holder's lease reads `live`, `lapsing`, `lapsed` or `absent`, a walk finds the
  holders that have records, and a lapsed holder's closes are computed, with close identities that
  name their reason. Since #987 every API process polls each 5 s and, while its own lease is live,
  enqueues through AppInbox a lapsed holder's closes as `server-lost` at its lapse, the reason its
  client session and each of its room presence rows then record; within 90 s of a loss a survivor
  has found it and enqueued those closes, which AppInbox then runs (a local run of 1,000 sessions
  took 87 s from the lapse to the last completed close; since #1010 the three-instance proof
  asserts under 60 s in CI, and read 50.5 s there).
  `api-v1-cluster-lost-server-presence-bound` reads the bound, and a client reconnected through a
  survivor keeps its presence. Slice 4 (#1004) closes R3. `api-v1-cluster-suspended-server-fenced`
  suspends a server past its lease: a survivor drops its session from the roster within 90 s,
  the resumed server fences itself as a whole (its socket closes `1012`
  `rtc-topology-delivery-lease-lost`), and the session, reconnected through a survivor, is
  present again with one `server-lost` disconnect. The recipe passed on `main` as it was: the
  resumed process's overdue renewal is refused and the existing shutdown fences it. By the
  maintainer's ruling of 2026-11-29 (section 8), a process also fences itself on its own clock
  at its last answered renewal's send time plus the lease, so a renewal that gets no answer (one
  in flight at a suspension, or a database partition) no longer leaves it serving. A PostgreSQL
  test pins the lone restart with no product change: a replacement closes the old process's
  sockets once, dated at the old lapse, whether it starts before or after that lapse. The
  contract's words are in `packages/shared-server/docs/persistence-and-replay.md` and the API
  reference's Rooms section, with Q-A's clause and the detection-bound wording.
- **R4.** Ruled on 2026-11-27 (decision 6): a stated limit for 1.0 unless the restart recipes show
  it. #1001 printed the sentence in the limits page, "Delivery and repeats", with the ruling
  (read on 2026-12-02 by the triage, 5.9).
- **R5.** Closed with T1 (5.7). A recipient the WS leg left out read a gap the RTC origin could
  not serve, and its track stalled until resync or expiry; under the same strategy a late joiner
  waited out a 7 to 10.5 s hold because the WS-leg floor raised its prior. The protocol change is
  built: the WS server's ordering report and the RTC send's bounded wait for it close the three
  windows and the late joiner's hold (#1030), and a send handed over from RTC too (#1204, D1119).
  What remains is a stated limit for 1.0 on the limits page, Carriers: a report later than the 1 s
  wait, lost, or absent for an audience past 256, and the cross-instance drop (D877, D878, D882),
  under which the left-out recipient and a late joiner hold until D713's bound.
- **R6.** A relay does not re-send to a child that answered `not-yet-in-sync`, so the origin keeps
  one unconfirmed hop and the new relay records a false `receipt-exhausted` (the backlog). The
  maintainer ruled on 2026-11-14 that this re-send is its own slice after make-before-break (roadmap
  row D646); make-before-break is built (D645), and the slice was never queued. Read on 2026-12-02:
  `packages/shared/alm/outbound/validate-al-outbound-control-admission.ts` last changed in #869,
  and no commit since names the re-send. Queued since 2026-12-02 as item 27. Built in #1124: a relay's
  forward row admits its child's ACK and `not-yet-in-sync` NACK addressed to the relay, and at each
  receipt retry deadline re-sends to a late child through the relay forward retry, bounded by the
  receipt's attempts; the origin's planner is not asked.
- **R7.** A receiver on a latest-wins ordered track asks a gap for a sequence its sender superseded
  before sending; the repair settles it `superseded` and sends nothing, and the track stalls until
  resync or expiry (the backlog, which names two fixes: the record names the earlier prior for a
  superseded unsent sequence, or the receiver reads a `superseded` repair answer as an omission). No
  fix is on `main` (read in `git log` on 2026-12-02). The triage found the same stall from a second
  sender: a server-originated latest-wins send that is latest-wins only by the server's provider
  defaults is not stamped, because the server's own sends take an explicit plan (read in
  `al-outbound-dispatch-admission.ts` and `ws-queue-box-server-service.ts`), and the receiver-side
  rule covers it too. A stall on a 1.0 mode is not a limit, so both are queued as item 29.
  Built as item 29 (D795): the RTC origin's record names a recipient that no carrier was handed its
  copy of a superseded sequence that sequence's own prior, per recipient by the recipients each send
  stored it serves, and the replacement's commit ends the sends that waited to serve it. The WS
  server records positions at dequeue, so a member holding a position reads its server copy as an
  omission and needs no change. The WS leg's carrier prior no longer names a superseded WS send that
  waits, so the server delivers the replacement. A recipient left out of the frame that superseded
  its last recorded sequence is a backlog entry.
- **R8.** After D783 a repeat needs all three completion attempts to lose, a shutdown between
  dispatch and completion, or two instances after a lease expiry. The open choice is a delivered
  marker written with the dispatch, or a documented at-least-once contract toward the application
  with idempotent handlers. Before #885 the WS server's hand-off repeated under load [probe]: it
  runs before a compare-and-set completion (`al-inbound-admitted-delivery.ts`
  and `al-inbound-ordered-delivery.ts` in `packages/shared/alm/inbound/`), a conflict dispatched
  the row again, and the router published its copies again. In the reference set of #927, 1 to 8
  sends are handed off more than once in every +5 ms run and none at +0 ms. A client drops the
  repeated copy. `main` holds D783 now. On #885's tree at `29e4c50c` no send was handed off more
  than once in the twelve five-publisher ordered runs, and at `a2407688` every copy was written
  once in the sixteen unordered runs (#885, comments of 2026-11-27). #885 names one more way to
  a repeat: a claim's row stays reserved until its batch ends, so a batch that outlives its 10 s
  work lease lets another instance claim the rows it completed early, and an unordered one is
  then handed to the application a second time. The hand-on stops at half the lease (D786). A
  page of a batch's own 16 claims can still pass the lease on a database slow enough, about
  0.6 s a claim, which is older than #885. Ruled on 2026-11-27 (decision 7): the application
  contract is at-least-once, documented, with idempotent handlers. #1001 printed it in the limits
  page, "Delivery and repeats", and in `docs/rallar-alm-guide.md` (A5; read on 2026-12-02).
- **R9.** The cancel: a hosted `durable-takeover` run failed `absent-cancelled` because the owner's
  page died about 65 ms after `cancel()` returned, before the cancel reached storage (limit 1 of
  D754). Decision 9 is built (#999, merged 2026-12-02, D790): the outbound diagnostic
  `message-end-stored` is stated once an end is committed or its `end-message` row is retained, and
  the lane's owner waits up to 750 ms for it after its cancel in place of #912's fixed pause (D763),
  so a cancel that is not stored in time fails the owner's `cancel-stored-2` wait, not the
  receiver's `absent-cancelled`. The browser facade measures 347,280 bytes brotli (quality 11) there
  against 347,253 on main 7ed657d10, under the 348,160-byte budget (340 KiB since #988). The
  behaviour stays: `cancel()` returns before its end is stored, so a page that dies right after it
  returns can lose the cancel (limit 1 of D754); an application that must know the end reached
  storage waits for `message-end-stored`, printed in the limits page, "Delivery and repeats".
  The frame half: the send guards are read before the carrier runs and are not fenced
  (`readSendGuards` in `al-outbound-admission-store.ts`, read on 2026-12-02), so an end or a cancel
  that lands between the guard read and the carrier write does not stop that one frame (D686).
  Ruled on 2026-12-02, "Stated limit (Recommended)": at most one frame of the message can still
  leave after `cancel()` resolves, printed in the limits page, "Delivery and repeats", and the
  backlog line is removed.
- **R10.** One requester's `repair-exhausted` ends the message for every receiver. A relay can
  spend a recipient's repair budget. One counted recipient's signed terminal NACK ends everyone's
  receipt. An at-least-once `ack: 'receiver'` send can read delivered when no handler saw it. A
  re-plan refused `unauthorized` is dropped silently and runs to `receipt-exhausted`. A send the
  `ended` guard completes leaves no outcome on its handle. The gap renewal schedule (7 and 10.5 s)
  runs past the first-hop budget (about 8 s). Ruled on 2026-11-27 (decision 10): change both
  receipt rules, an attempt identity keyed by the receiver alone, and a terminal NACK that ends only
  its sender's part of a receipt, design first. Built in #1027, which changes the second and third
  of these seven and leaves the other five: a repair request is charged once, whichever hop reported
  it, so a relay that forwards a receiver's request spends nothing of its own; and a terminal NACK
  ends only its sender's part of a receipt, read from the stored NACK history. Its design choices,
  taken under the overnight instruction of 2026-12-02, were confirmed by the maintainer on
  2026-12-03, who also ruled the two stored-row questions: a refused class in the receipt row is
  approved and is built in #1035, and a refusal counted in the
  receipt record is a stated limit for 1.0 (section 8, "R10, 2026-12-02"). On
  2026-11-28 the maintainer put the caps design first of the three (S7). Since 2026-12-02 queue
  item 11 also carries four leftovers of the triage, which #1027 does not build: a forwarded
  hop-end lost on the way (fixed in #1198), the hint-dependent repair planner at the default
  budget, a first-hop attempt charged with no frame written, and a buffered copy acknowledged at
  admission (closed by #869, checked in #1240; 5.9).
- **R11.** Closed as a stated limit by ruling. Asked on 2026-12-02 with the double fault beside it
  (over RTC, a frame lost when a relay's layout changes twice inside one overlap window and the copy
  on the new path is also lost, derived from code and pinned by no test), the maintainer answered
  "Stated limit (Recommended)". Both are printed in the limits page, "Delivery and repeats", and
  both backlog lines are removed. A stream-end statement for an `ack: 'none'` stream is in section 5.8.
- **R12.** Closed by #1129 (item 26 (j)). The registry took a handle's deadline only from
  `constraints.expiresAtMs`, the store from the earlier of that and `qos.expiry`. It now reads
  `resolveALMessageExpireAtMs`, when it opens the handle and when an admitted copy moves the
  deadline, which still moves only earlier: a `qos.expiry` deadline, or `fresh-until`'s creation
  plus `maxStalenessMs`, earlier than the constraint settles the handle `expired` there. The open
  point, answered on the real carriers: every admission a carrier plans hands `updateDeadline` its
  planned copy, which `toALOutboundMessage` stamps with the resolved deadline (a disposed or closed
  carrier returns the envelope it was given), so on `main` a
  handle already took the earlier deadline once its first carrier admission returned. The gap was
  the time before that, a staged or slow first admission, when the handle read `submitted` past the
  store's deadline; a probe held the WS admission past it and read `submitted` on `main`, `expired`
  with the fix. The dispatch's own refusals, a skipped storage lane and the ordered-track rate
  refusal hand the sender's envelope unstamped, which carries `qos`, so the registry resolves them
  too. The envelope `open` receives carries the caller's `qos` request, not the effective policy, so
  a `fresh-until` request without `maxStalenessMs` read the constraint until the admitted copy
  brought the normalized default (5 s for a `*.typing.v1` type, 60 s otherwise); the registry now
  resolves the deadline under `normalizeALQosPolicy`'s effective policy, the normalizer every carrier
  plans with, so the default is read from the first read (a real-carrier probe: 5,000 ms at open
  and after admission). The browser's QoS provider is empty and its carrier capabilities name every
  expiry algorithm, so the carriers' effective expiry is the normalizer's own. A send with no hop
  left (`ttlHops` 0) now reads `expired` from its first read; on `main` it read `submitted` until
  its carrier refused it `expired`, nothing sent, in the same send; the maintainer kept it (item 26
  (j)). Three other reads of `constraints.expiresAtMs` alone (the fallback controller's deadline,
  the dispatch's admission check and its fallback disposition) were probed with an earlier
  `qos.expiry`: none lets an admission or a hand-over through after the store's deadline, since a
  carrier refuses such a send `expired`, which is no fallback verdict, and the controller watches a
  stamped copy. They are unchanged. Bundles, brotli, merged with `main` at #1102: the facade
  362,642 bytes on `main` to 362,390 (353.896 KiB), inside its 354.2 KiB budget; the headless agent
  468,654 to 468,811 (457.823 KiB), over its 457.7 KiB budget, which rises to 457.9.
- **R13.** Closed as a stated limit by ruling. Item 26 (k)'s test was red on `main` on 2026-12-03:
  two transitions of one server track published concurrently, with the first commit losing the
  server's sender version, were sequenced in the order they committed, and so are delivered in it,
  not the order they were published. D780 does not remove the trigger, because a minting publication
  reads the track head and so still takes the sender's fence, and the track-order owner keeps the
  minted order; it cannot restore publish order. Reported to the maintainer on 2026-12-03 with the
  two courses (build first-in-first-out per track before the mint, D155's follow-up, or leave it as
  the limit the outbound README, the inbound README and the API reference already state) and the
  recommendation to leave it, since no server publisher in the repository mints rather than stating
  its own sequence. The maintainer's words: "Leave R13 as the stated limit." Nothing is built; the
  limits page states it under Ordering.
- **R14.** A presence-summary work row that exhausts 20 attempts goes `FAILED` with no finalizer
  and no report, so its delta is never sent. Read on 2026-12-02: the outbox reader
  (`packages/shared/services/outbox-queue-reader.ts`) sets no exhaustion hook. Ruled on 2026-12-02,
  "Count and report (Recommended)": queue item 28. Built in #1048: the reader counts a row by type
  when it releases it `FAILED` after its last attempt failed, and logs it once; the admin realtime
  read reports the counts as `appOutbox.exhaustedRowsByType`; the runbook has the line. The count is
  held in the process's memory, and a row whose lease lapses on its last attempt stays `RESERVED`
  and is not counted. The delta stays lost until the room's next change, which the limits page
  prints as "Stated limit for 1.0".
- **R15.** [Reproduced without the harness's sender stand-in, one instance, +0 ms, 3 of 3.] An
  admission on an ordered track reads the track's buffered slots in one statement and each slot's
  message in a later one (`packages/shared/alm/inbound/al-inbound-admission-store.ts`), each
  filtered by expiry at read time, with no snapshot across them. A chain that straddles the
  instant a buffered message's row expires sees the slot and not its message, and
  `packages/shared/alm/inbound/al-inbound-ordering-validation.ts` throws
  `ALAdmissionCorruptionError`. No stored record is invalid. What the socket bridge does with the
  rejected promise is not verified. It is proposed as a Blocker because it throws on `main` with
  no latency added, in a 1.0 mode, and its effect at the socket is unread. [Measured, one run of
  eighteen.] It threw in a reference run on #885's tree at `29e4c50c`: in the run of one publisher
  at 10 a second at +5 ms, 33 first offers and 211 first-hop resends threw
  `ALAdmissionCorruptionError`. No offer threw in the other seventeen runs there, and none in
  the sixteen on `main` (#885, comment of 2026-11-27). The two reads are still two statements on
  `main` (checked at `e30b2c9`).

  Closed. #955 reads the slot a second time when its message row is absent: a slot gone is no
  slot, a slot still stored is corruption as before, on memory, IndexedDB and PostgreSQL. Inside a
  PostgreSQL commit the throw remained. Asked how to close that case (2026-11-28), the maintainer
  first asked why each option, then answered "let's do option 1": one more read of the slot's key
  through the store's own backend, made only before the corruption throw. Asked whether R15 closes
  with that fix, they answered "Close with the fix plus a log line (Recommended)". #963 built both:
  a torn commit answers `conflict`, and a claim that ends on `ALAdmissionCorruptionError` logs one
  line. What stays, from the ruling and #963: a slot rewritten at the same sequence and an instance
  clock stepping backwards still throw and are named in the inbound README; the third fault the
  question listed, an operator's prune that keeps a slot, is not reachable through the product's
  prune worker, which #963 pins.
- **R16.** [Probe.] A room message on an implicit `room.*` topic fans out as one NOTIFY that
  carries the message, plus a local send, with no outbox row
  (`packages/shared-server/rallar-system/websocket/router/**`,
  `publish-rallar-server-live-ws-notice.ts`). The same `msgId` offered again is answered
  `duplicate` and republishes nothing. A failed NOTIFY publish is swallowed [read]. Whether a
  recipient's own gap NACK makes the server send a relayed copy again is not verified, and the
  slice reads that first.

  Since then. #956 pinned it with a two-instance fixture [reproduced]: a missed live copy is not
  sent again, a failed publication reports one error line and sends nothing later, and a gap NACK
  gets no data frame. The maintainer ruled on 2026-11-27 to design the repair now, not the
  recommended option, and then its questions: the server resends a receipted send to the
  recipients its receipt has not counted (M1), from a schedule in memory with no database write
  (M2), under the contract of the design's section 9 with its stated limits (M6); a failed NOTIFY is
  published again for every at-least-once send (M7); hop order on an undeclared topic is a stated
  limit (M8). The rulings of 2026-11-28 on the plan are in section 8. #968 built part A: the
  publishing WS server resends a missed live copy of a receipted room send to the uncounted
  recipients, at most three times, at least 2 s apart and never at or after the deadline, judging
  the sender by membership, not presence, and writes to no database. Its README states the contract
  and 14 limits, among them limit 7, a recipient whose ACK was lost. By the ruling "Keep 2 s, state
  the limit (Recommended)", the overload case is a stated limit: at 30 sends a second with +5 ms a
  round trip the cell read receipt counting about 22 s behind and 987 of 8,400 copies written a
  second time, with 600 of 600 receipts complete (#968); the README did not print it until #974
  (checked after #979). Over `ws` the cell `missing-recipient-retry` proves the
  resend to the missing recipient alone and a receipt that ends `expired`, by the ruling "Fix the
  test (Recommended)"; completion through a resend is proven by the PostgreSQL integration test.
  #974, part B-1, is on `main`: a failed NOTIFY of an at-least-once send is published again,
  receipted or not, with or without a room, and a deterministic failure is not scheduled. It
  rewrote the README's limit 13 for that, and its new limit 15 states the overloaded case above,
  quoting the ruling as "Keep 2 s, state the limit"; the README holds 16 limits since #979. Part
  B-2 is on `main` (#977): the resend's counters in the formation metrics of both admin reads, the
  cluster recipe `api-v1-websocket-live-resend-cluster` across three processes over real
  `pg_notify`, and a silent recipient in the room-send cell. Its measured runs at one silent
  recipient: with 10 senders at 6 a second every process republished at the 50-a-second allowance
  and the slowest 1% of first resends came 3.82 s after the first copy, with no message out of time;
  one sender alone at 20 a second filled its 128 scheduled entries, and 24 sends were refused
  (`ownerFull`) and written once. Asked what should happen to the allowance, the maintainer answered
  "Keep it, state limit", and the README's limit 14 states these figures; a per-sender share stays
  with decision 11 (section 8). R16 closes when part B is merged and every limit it leaves is
  printed. Part B is merged. Read on 2026-12-02: the WS server README holds limits 1 to 17, and the
  limits page printed 1 to 16 and not limit 17, which #984 added. This pull request (#1023) prints
  limit 17 there, so R16 is closed.
- **R17.** [Read.] An instance that takes a receipt row without holding the origin's socket
  announces it and leaves the row to be taken again, until an instance that holds the socket takes
  it or the row expires
  (`packages/shared/services/ws-queue-box-server/ws-queue-box-server-cluster-publication.ts`). In
  the four five-publisher runs at +0 ms a publisher reads 1.3 to 2.1 `admitted` frames a send.
  Since #885 the admitting instance writes `admitted` to the origin's socket and stores it as
  a row only when no socket there took it; the terminal receipt still travels as a row. In the
  one run of the cell on #885's build with the hand-on, at +5 ms, a publisher read 1.0 `admitted`
  and 2.6 `complete` frames a send. [Measured, ordered sends.] On #885's tree at `29e4c50c` a
  send read more than one terminal receipt more often than on `main` before it: of 200 sends in
  the five-publisher runs, 118 to 161, against 56 to 84 at +0 ms, 6 to 13 at +5 ms with the
  stand-in and 96 to 131 at +5 ms without. With one publisher at +0 ms it was 96 of 100 and 150
  to 171 of 200, against 0 and 2 (#885, comment of 2026-11-27). The cell's unordered runs
  publish no such count; of #885's own unordered runs the receipt record README says no message
  read two terminal receipts.

  Closed by ruling. The maintainer ruled on 2026-11-27 that R17 is a stated limit, and closed it.
  Printed in the WS server README, limit 16 (#979), pinned by "keeps the first terminal settlement
  when a complete receipt is read twice and a timed-out receipt follows" in
  `packages/tests/shared/services/ws-queue-box-client-receipt-tracking.test.ts`.
- **R18.** [Probe, one run; cause not verified.] Under +5 ms, admissions on one sender track
  conflict, and retained admissions stop being replayed well short of their 20 allowed attempts (4
  of 22 retained admissions in that run). It sits beside D784's first cause, which #885 answered:
  a lost write is tried again at once, three attempts, and three lost writes park the send or
  retry the row as before. The probe was not repeated on #885's tree, and no count of retained or
  replayed admissions is published from the runs there. One fast track still falls behind there
  (R1), so what remains of the ordered-send work reads it. Repeated since for #1243: none
  retained at the probe's load in 4 runs on `main`. A stated limit since 2026-12-22 (D1180).
- **R19.** [Measured; the client's end is read from code.] With a stand-in for the client's
  recovery at +5 ms, 181 to 184 of 200 sends end `first-hop-exhausted` about 8 s after their
  offer at the default pool, although the entry answered `admitted` for 168 to 186 of the 200
  first offers. The `admitted` receipt is the only thing the server writes to the sender on
  admission, and it arrives tens of seconds late. A client ends such a send `receipt-exhausted`
  at about 8 s (`packages/shared/alm/outbound/first-hop/al-outbound-first-hop-wait.ts`; not
  measured against a browser). Since #885 `admitted` is written live on the admitting socket
  (D781). [Measured.] On #885's tree the case did not occur in any run that publishes a
  count. In the
  twelve five-publisher ordered runs at `29e4c50c` no send ended `first-hop-exhausted`. In the
  sixteen unordered runs at `a2407688` the stand-in ended every send on its terminal receipt,
  where on `main` before #885 it ended 175 to 186 of 200 `first-hop-exhausted` at +5 ms; the
  `admitted` receipt arrived at a median of about 150 ms at +5 ms and the complete receipt at
  0.64 to 0.76 s, where `main` read about 30 s for both in the five-publisher runs (#885,
  comments of 2026-11-27; the cell's README for `main`). So the late receipt of the unordered
  path is gone on #885's tree. Its cause on `main` was not looked for by the cell; #885's own
  runs place it in the sender-version fence it removed (D780). The two unordered sets were
  measured at different times and commits and not interleaved. No count of first-hop ends is
  published for the one fast ordered track. Whether a client should give up on such a send was
  decision 17, ruled on 2026-11-27: the client's first-hop rule stays as it is for 1.0, and the
  question is asked again only if an unread case shows it. The limits page prints it under
  "Receipts" with decision 17 (read on 2026-12-02), which is how criterion 2 counts it.
- **R20.** [Reproduced: a red unit test in a scratch copy and a probe in the lane, 2026-11-28.] A
  receiver dropped an ordered send it held buffered when, at the release, the relay the copy had
  arrived over had left the room or the layout more than 15 s before: the application never got
  it, nothing was stated, and on a receipted track the origin's handle read `acknowledged`. `rtc`
  and the RTC leg of `rtc-with-ws-fallback` only; 3 of 242 recorded releases in the lane (the flake
  ledger). Put to the maintainer with the mechanism, they ruled "Fix it now as its own slice
  (Recommended)", and the defect was a 1.0 Blocker until #965 merged. Its rulings: "Yes, leave
  forwarding unchanged (Recommended)", so only local delivery is fixed; "Yes, deliver it
  (Recommended)" for a held copy whose relay has since been removed; "Narrow the sentence, fix later
  (Recommended)" for three cases where a receiver still answers `delivered` for a message it
  completed without a delivery, and "State it as a 4th limit (Recommended)" for a fourth, a retry
  answered from a dedup row that outlives the deadline. The API reference's Limits paragraph names
  the four. "Approve putting it off (Recommended)" leaves the multicast manager's split, at a
  cognitive load of 117, to a slice of its own.

  The follow-up on the four cases was asked on 2026-11-29 as "A receiver confirms `delivered` for a
  message it completed without a delivery", in the rule's words, "This writes outside AppInbox",
  with the AppInbox cost: a transaction and a queue wait per correction, and a repeat in that gap
  still reads `delivered`. Options: design both, then decide (Recommended); fix it on the second
  path; fix it through AppInbox; keep it as a stated limit. Ruled: "Fix it on the second path":
  rewrite the owner row's `deliveredLocally` in the same direct transaction that completes the
  message without a delivery, written as part of the second write path (A10); it widens the inbound
  store's direct write by one field. Its own slice, designed first, was queued as item 17
  (section 7). #1125 (item 17, slice B, merged) holds a retried copy in the window before the
  release. Item 17's slice A (#1132, merged) writes the field in the three commits that end a held
  message without a delivery, so the API reference's Limits paragraph no longer names a case that
  confirms `delivered`. Item 17's slice C (#1138) fixes the track stall a held message replaced by
  a newer message of its key left once the gap closed, on a track whose record skips sequences for
  the receiver too, whether a copy or the bounded hold ends the gap; an older message whose next
  copy has not arrived is kept and delivered.
- **R21.** [Run in api-v1 on the three-server PostgreSQL cluster, 2026-11-29; first probed in
  the two-instance fixture of #974.] The inbound plan forwards a unicast outside a room to the
  addressee's socket, and the router's live publication never carries it, so no notice crosses to
  another instance; api-v1's target resolver resolves only local sockets. The run corrects one
  part of the first reading: the forward is work in the inbound store every server shares, so the
  server that claims it, not always the one that admitted the message, writes the socket. Of four
  sends from the primary to a session on the secondary, three were claimed by the primary and
  written to nobody, and one was claimed by the secondary and delivered. The sender reads nothing
  either way: no `admitted` receipt, no refusal; the admitting server's own log line says
  `admitted`. A unicast outside a room that asks a receiver receipt opens no receipt record on any
  server: the addressee's ACK is refused (`unauthorized`, guard `aggregate-absent`) and the origin
  reads no receipt, even when both sockets are on one server. The cluster recipe
  `api-v1-cluster-room-less-unicast` pinned all of it and decided the claim with server
  suspensions; the delivery pull request turned it. Found in part B-1, which stated it under the
  WS server README's limit 11 as a pending finding; the delivery pull request rewrote that limit. Asked on 2026-11-29 with three options (fix it in its own slice (Recommended),
  state it as a limit for 1.0, refuse such messages for now), the maintainer ruled "Fix it in its
  own slice (Recommended)": design a cross-server path as room messages have, bring the design
  first; any write outside AppInbox it needs is asked separately with an AppInbox option. Asked
  then whether 1.0 waits for the fix: "Yes: both are Blockers (Recommended)", so R21 is a Blocker.
  Asked a second time by mistake, from an older head of this plan, how to take it on, the
  maintainer answered "Reproduce, then fix now (Recommended)", which agrees with the first answer
  and adds an order: a red cluster recipe on the three-server profile comes first and touches no
  router file; then a design of the fix, put to the maintainer with its questions; the build lands
  after live-path part B-2 (#977), which changes the same router folder. Delivery is fixed by the
  slice's first pull request (delivery): where the router owns the fan-out, the WS server hands
  such a unicast to the router as it hands a room unicast, and it travels as the router's `peer`
  live notice, as a key at 8,000 bytes or more. The recipe states delivery with the addressee's
  server suspended while another server claims the send, which main fails every time, and with no
  server suspended. The receipt of one is fixed by the second pull request: a unicast that names no
  room and asks a logical receipt opens a receipt that expects its addressee alone, at snapshot
  version 0; the addressee's ACK counts on any server, proven against the stored admission in the
  origin's authenticated scope, and the receipt ends `complete` or `timed-out`. A receipted one is
  sent again to an unconfirmed addressee, as a receipted room send is. The recipe reads both
  receipts. The client's rule now lets a browser ask for it, and on an `outbox` topic such a
  unicast is enqueued and its terminal receipt settles the server's own pending row, as ruled
  ("R21's receipt: the ACK support rule and the outbox settlement"). #990 and #997 are both on
  `main` (checked after #1010), so R21 is closed.
- **R22.** [Read.] A room unicast of 8,000 bytes or more, on an API with a live publication,
  reaches no addressee: its notice cannot be encoded for a peer audience, and the failure returns
  before the local write (`packages/shared-server/rallar-system/queue-pubsub/live-ws-notice.ts`).
  Its sender reads `admitted`. Part A retried it up to three times with one error line each (the
  WS server README's limit 13); after #974 it is printed once and not retried. It was question 1 of
  the part B plan. Asked on 2026-11-29 with three options (fix it in its own slice after part B
  (Recommended), refuse at the door with a NACK, state it as a limit), the maintainer ruled "Fix it
  in its own slice (Recommended)"; design first; any write outside AppInbox asked separately with
  an AppInbox option. Asked then whether 1.0 waits for the fix: "Yes: both are Blockers
  (Recommended)", so R22 is a Blocker. Asked a second time by mistake, from an older head of this
  plan, how to take it on, the maintainer answered "Design the fix now (Recommended)", which agrees
  with the first answer and moves the design ahead of part B: a red-first test, then a design that
  carries a large peer notice as a key, as a broad audience already travels, put to the maintainer
  with its questions now; the build lands after part B-2 (#977), which changes the same live path.
  On `main` the notice encoder answers `oversize` for a `peer` audience that is not RTC signalling,
  where a `broad` audience travels as an inbound key and a `generation-room` audience as fragments
  (checked after #979). Closed by #984, pinned first and then fixed, with five rulings on its
  design (section 8). A room unicast of 8,000 bytes or more that carries its inbound reference
  takes the key notice RTC signalling already used, at its first publication and at each resend,
  and a receiving process writes it to its addressee alone, when the stored send's admitted
  audience names that session and the room's scope is the notice's; a key a process cannot resolve
  prints one error line with the reason. No database write was added: the receiving process reads
  the row admission already wrote. The same branch of the encoder had two more arms. A principal
  audience with no room is not a client's to send (refused at admission), so no principal key was
  built. A publication with no stored send, the server application's own and a handler's reply,
  was told `failed` at 8,000 bytes, and the durable CRDT catch-up response of that size reached
  nobody, pinned red in #984; it now crosses as fragments up to 256 KiB, under a part kind and a
  staging of its own, lost silently when a fragment is lost, and a server or handler unicast whose
  addressee holds its current connection on the publishing process is written there and publishes
  nothing. The WS server README's
  limits 11 to 13 are restated and limit 17 added; the cluster recipe is
  `api-v1-websocket-large-room-unicast-cluster`.
- **R26.** [Reproduced: red unit tests and a real-path test at a running WS server, 2026-12-11.] At
  the WS server a held copy whose carrier prior the release had passed waited for good, and a stored
  copy a later copy passed was let go. #1176 releases both in order on the release, arrival and
  bounded-hold paths, and delivery steps over a passed sequence with no stored slot; no row is
  rewritten (fourth ruling). Rulings, evidence and what stays open:
  [D1106](../../docs/decisions/alm/d962-onwards.md#d1106). The session stop, the WS server's
  unbounded wait mid-track, the origin's 32-send walk, the cost of copies 9 or more apart and
  overlapping handlers (ruled 2026-12-16) are limits entries under Delivery and repeats.
- **R28.** [Reproduced: red unit tests, 2026-12-18.] Nothing renews a work claim while its handler
  or its batch runs, so one held past the 10 s lease is swept and run again, and its own release is
  dropped. Queue item 41. Built in #1203 (D1117).

### 5.2 Security and trust

| Id | Item                                                                         | Source                 | Class   |
| -- | ---------------------------------------------------------------------------- | ---------------------- | ------- |
| S1 | Unreceipted RTC room sends are unsigned and forgeable by any member          | D590, D759, decision 3 | Closed  |
| S2 | A member can fail another member's ordered receipted send                    | D759, decision 3       | Closed  |
| S3 | A room send routed in another room: refused by the WS server and at the call | D82, D788, #937, #943  | Closed  |
| S4 | Forged receipt statements flood a relay and can evict true controls          | D600, D602, D705       | Closed  |
| S5 | Granted payloads are readable by relays                                      | D520                   | Should  |
| S6 | Revocation reaches RTC peers in 20 to 60 s                                   | D515, D498             | Should  |
| S7 | The WS server's inbound stores are not capped; rate limits are unmarked      | product description    | Blocker |
| S8 | A reconnect's generation decision is not fenced at commit                    | D531, D793             | Should  |
| S9 | Native hosts cannot sign a granted publication                               | D513                   | Later   |

- **S1, S2.** `ack: none`, `hop` and `subtree` sends carry no publisher proof. A forged copy that
  takes an ordered send's sequence makes the origin's copy end `receipt-exhausted`. The backlog
  names the step: sign every ordinary RTC room send, a classification change on the same wire
  shape. Cost on the record: 179 bytes a frame and sign and verify time measured on a desktop only.
  Ruled on 2026-11-27 (decision 3): every ordinary RTC room send is signed for 1.0, in a slice of
  its own with a phone timing; so both rows are Blockers now. Asked on 2026-11-28 which of three
  designs comes first, the maintainer answered "Caps and a rate limit (Recommended)" (S7). Since
  then the signing is built in #1005 with its rulings and a phone timing on an iPhone in Safari
  (section 4), merged on 2026-12-03, which closes both rows (roadmap row D791). What it leaves is
  stated on the limits page: a page without WebCrypto neither sends nor receives an RTC room send,
  and mixed builds lose each other's unreceipted RTC room sends until the older tabs reload.
- **S3.** The server half is done. The maintainer ruled on 2026-11-27: equality on the server, for
  every shape. `decode-rallar-server-ws-ingress.ts` now refuses `unauthorized` any room send whose
  `route.contextId` is not its room, a unicast, a multicast, a room broadcast or a principal
  broadcast, before the room authorizer and any store write, and a black-box recipe pins it (#937,
  D788; checked at `e30b2c9`). It narrows a public option: over WS a room send's `contextId` must be
  its room id, which is the default. #937 found that no RTC peer checks the context, so a recipient
  over RTC still reads a room broadcast's `roomId` from a foreign one. The maintainer ruled on that
  the same day: refuse at the call. The browser refuses a room send whose `contextId` is not its
  room before any carrier, on every strategy; no check is added at an RTC receiver, and that is a
  stated limit. It is on `main` (#943), which closes the row. What S3 leaves is that limit: a frame
  that did not pass the refusal at the call, a modified client's or one an earlier release stored
  and this one retries, is still delivered over RTC; the WS server refuses both. Also left by #937:
  the server's own `ws.publish` is not bound by the rule, and all four production builders use the
  room id.
- **S4.** Relay-side verification was declined (S8ii-R1) at one verify per forwarded control per
  level. The origin counts only what verifies, so the cost is availability, not truth. Closed as a
  stated limit on 2026-12-02, without a question, because the fix was declined: a flood of forged
  statements can push a recipient's true confirmation out of a relay's last 256, so that recipient
  can read unconfirmed. The limits page prints it under "Receipts".
- **S5.** No code closes this before 1.0. The contract says so: a topic that needs
  subscriber-only bytes stays on `ws`. Encryption is in section 5.8.
- **S6.** By design (the table in 5.7), printed in the limits page, "Carriers" (read on
  2026-12-02), which is how criterion 2 counts it.
- **S7.** The product description promises per-topic and per-sender limits and marks none built.
  The browser side is bounded (volatile budgets, stage limits, 256-entry histories). Ruled on
  2026-11-27 (decision 11): caps on the WS server's inbound stores and a per-sender rate limit
  before 1.0, design first. The design's questions were all ruled on 2026-11-28, each as
  recommended:
  - a sender is "One session, same figures for all (Recommended)";
  - the limiter's state is "In memory on the server holding the socket (Recommended)", so no shared
    limiter in the database, which would have written outside AppInbox, was asked;
  - the default figures are "These figures, enforced only after a counting-only slice
    (Recommended)": frames 200 a second with a burst of 400 and 1 MiB a second; 400 frames and 4 MiB
    in flight; sends 20 a second with a burst of 40 and 256 KiB a second; 1,000 live messages and
    4 MiB; 256 tracks; a 30-minute horizon, 60 s for signaling;
  - a refused sender gets "One `overloaded` NACK to the sender only (Recommended)", at most 10 a
    second a connection; a capacity refusal is "Retryable, as today (Recommended)";
  - "Limits are contract, figures are configuration (Recommended)";
  - "Refuse a deadline over 30 minutes (Recommended)";
  - "No: the threat is one member (Recommended)", so no room-level cap or connection flood is in
    scope, a stated limit;
  - "Not in this work (Recommended)" for the browser pacing its WS sends;
  - "Keep dropping it silently, as today (Recommended)" for a frame over 256 KiB;
  - "Refuse ids over 128 characters (Recommended)", and "Same rule: refuse over 128 characters
    (Recommended)" twice more, for the five sender-chosen keys in all.

  #964 is slice 1: the contract with those figures and the pure decisions. #978 is slice 2: the WS
  server's socket ingress moves to an owner of its own,
  `ingress/ws-queue-box-server-socket-ingress.ts`, with no behaviour change. #994 is slice 3, the
  counting-only slice: the connection gate judges each socket frame and the sender gate each data
  message the ingress admits or parks, in enforcement's order and with an enforcing gate's state,
  and each counts what it would refuse; nothing is refused. The admin realtime read reports the
  counts, peaks and longest keys as `almCapacity`. Its local peaks came back to the maintainer on
  2026-11-29; the one figure a product send passes is the 128-character rule on `supersedenceKey`:
  every live-channel send carries `toALPublicationStreamKey`, 237 characters in a three-agent room
  and longer with a multicast's audience. #1008 is slice 4: by the ruling "Hash it in the browser
  (Recommended)" the key travels as a digest of at most 25 characters, and by "Stands; trace the
  sizes (Recommended)" the caps contract states the four sizes a frame meets. No limit is enforced
  yet.

  Found by the slice's review: a second copy of a live message id is admitted again when it names
  another `semanticKey`, or `msg-id+sender` dedup after `msg-id`, which replaces the envelope row
  and moves its expiry; #964's ledger charges every such copy, so the bound holds. Asked on
  2026-11-29 whether that re-admission is wanted, the maintainer answered "No: pin it, then refuse
  (Recommended)". The pin is on branch `claude/alm-caps-readmission-pin` (`a3caca6cb`): a
  recipient is handed the message once, but when the first delivery is still owed it carries the
  second copy's payload; a receipted second copy gets no receipt at all. The refusal's design was
  ruled the same day, each as recommended: the check sits in the inbound admission's planning for
  every carrier ("Shared planning, all (Recommended)"), reading the owner row; the store-write
  change and the receipt row a refused receipted copy writes were both put in the AppInbox rule's
  words and answered "Approve it (Recommended)"; an id is live "While owner row lives
  (Recommended)"; such a copy is answered "As a same-key duplicate (Recommended)"; and the ledger
  keys a data copy "by id and sender (Recommended)". #1018 builds the refusal: the shared planning
  answers such a copy as a duplicate while the owner row lives, and the ledger keys a data copy by
  its id within the sender's own ledger. A sender superseding only its own streams, ruled "Own
  streams only (Recommended)" on 2026-11-30, is in #1019, open.

  Since 2026-12-02 item 10 also carries the WS server's memory pair, which has no budget of its
  own: when enforcement lands, its bound is stated as a product of the enforced per-sender figures
  and printed then (5.9). Printed in #1150, in the WS server README ("The memory pair's bound").

  A sender supersedes only its own streams ("Own streams only (Recommended)", 2026-11-30), and #1019
  builds it as its design was ruled on 2026-12-02: both admission stores key the latest-wins and
  replacement rows by the message's sender.

  #1029 is slice 6, enforcement, on #1018: both gates refuse past a limit, a refusal is
  stored, delivered and receipted nowhere, its caller reads the rejection code `capacity`, and its
  sender gets at most one `overloaded` NACK, written only to a socket the server holds (no
  `WS_OUTBOX` row) and at most 10 a second a connection. The figures are api-v1 configuration
  (`wsCapacityLimits`, `RALLAR_WS_CAPACITY_LIMITS_JSON`). Its sixteen decisions were taken under the
  maintainer's overnight instruction of 2026-12-02 and confirmed by the maintainer on 2026-12-03,
  D9 changed to dropping `enforced` (rulings list, "The caps (S7), enforcement").
- **S8.** Built in #1039 (item 33, D793). It is the room presence connect (`connectPresence`) under
  a closing socket, measured on PostgreSQL on 2026-12-03 and red on `main` in three orderings. The
  decision was fenced at commit, contrary to this plan's reading of 2026-12-02: the group high-water
  connect guard fences the commit, and a fresh attempt decided the same, because the time rule
  admits a presence stamped after the close's instant. Now, once a socket's close is recorded, a
  presence connect that every existing check admits and that names that socket's generation is
  answered `inactive` (`200` with the current snapshot, no presence written), whatever its time.
  Every existing answer is unchanged, including `403 stale-generation` while a live socket of
  another generation is held. A replay of an already-recorded command or a no-op of that generation
  completes `inactive` too (the same `200` and snapshot; the stored result and the metric differ).
  The client connect was already fenced; a PostgreSQL test now pins it. Three cases stay open, read
  and not measured, each ended by presence expiry and each in the backlog: a presence naming the
  generation, stamped after the close's instant, that commits before the close is recorded (a
  survivor enqueues, within 90 s, a close dated at the lapse, recorded when it runs); a presence the
  generation policy admits, stamped after the recorded close, naming a generation older than the one
  the row records, as when two sockets of one session close newer first, or after a later socket of
  the session has closed too; and a generation whose close row has been removed. The maintainer was
  asked on 2026-12-03 "Confirm the S8 rule: refuse a presence connect naming the recorded closed
  generation?" with the options "Yes, that rule" and "Keep as limit", after the amendment (every
  existing answer kept) had been reported, and answered "Yes, that rule".

### 5.3 Scale, performance and overload

| Id  | Item                                                                                         | Source                       | Class   |
| --- | -------------------------------------------------------------------------------------------- | ---------------------------- | ------- |
| P1  | Publication workload family: fifteen local points; no owner probes, no campaign              | #923, #933, #953, D642, D643 | Blocker |
| P2  | Make-before-break routing has no hosted read                                                 | D645                         | Blocker |
| P3  | The baseline's hosted half; the local median is not a regression figure                      | D652, D664, D695             | Should  |
| P4  | The durable store runs 10 to 20 times slower on some CI runners                              | D761                         | Should  |
| P5  | No server-side WS backpressure; no relay fanout reduction                                    | D1400, D1452                 | Closed  |
| P6  | A volatile session budget caps a three-member room near 16.7 sends a second each             | backlog                      | Decide  |
| P7  | Costs added since Release 11 that no run measured                                            | D529, D756, D744             | Should  |
| P8  | The in-memory queue sorts its whole map on every claim                                       | backlog                      | Should  |
| P9  | The `browser/rallar.ts` budget rose from 276 to 339 KiB; the headless one is 442             | D110, D758, #929, #947, #988 | Closed  |
| P10 | Nothing is measured on a phone (checked once by hand, 2026-12-26) or a second browser engine | QoS plan, decision 12        | Should  |
| P11 | One PostgreSQL with no failover; no TURN                                                     | D643, decision 14            | Should  |
| P12 | A publication boundary follows the previous opportunity, so lateness accumulates             | #933, #1031                  | Closed  |
| P13 | The RTC carrier hands on 20 of a session's own sends a second                                | #1031, #1037, #1078          | Should  |

- **P1.** The campaign document lists thirteen prerequisites. Read against `main` today:

  | Prerequisite                                                         | State                                                   |
  | -------------------------------------------------------------------- | ------------------------------------------------------- |
  | Lane determinism                                                     | Built (D647); stated windows remain                     |
  | Make-before-break routing                                            | Built; no hosted read                                   |
  | Publication figures                                                  | Built; admission-to-native-submission age is not        |
  | Same-regime baseline                                                 | Local half built; hosted half not                       |
  | Delivered sample age from payload timestamps                         | Built (#923, #933), on one machine                      |
  | Platform fault steps, local                                          | Built                                                   |
  | Receipt truth and the held-send path                                 | Built; #885 completed it                                |
  | Publication workload family and a run-time-principal hosted manifest | Fifteen local points; manifest 25 written, not runnable |
  | Probes at the owners                                                 | Not built                                               |
  | Byte sizes of the games' frames                                      | Measured from the games' builders and pinned (#1031)    |
  | Hosted fault step over the api role's units                          | Not built (checked)                                     |
  | Connect fix                                                          | Met (#813)                                              |
  | The campaign's own go-ahead, about 14 runs                           | Not given (decision 13); two guidance runs are approved |

  The family's first three slices are on `main` (#923, #933, #953). The second added rooms and
  publishers: one or
  more rooms of one shape with one or more publishers in each, every parameter required, a figures
  record that keeps `configured` apart from `measured`, a delivered-sample-age figure as bucket
  ranges per subscriber, per room and for the point, the last two from the subscribers' histograms
  merged, and two local proofs on `rtc`, three agents in one room and six in two rooms
  (`packages/shared-test/rallar-bb-test/docs/alm-publication-workload.md`). The third, #953, made
  seeded loss a required parameter, `{ kind: 'none' }` or a seeded ratio and seed, with a lost-frame
  count, its validation and two local loss points, the first point under a quarter's loss over
  `ws` and over `rtc` (the same document). The fourth, #995, made membership churn a required
  parameter, `{ kind: 'none' }` or cycles in which subscribers leave with `rooms.leave` and rejoin
  with a connect, with two local points over `rtc`, three agents with one churner and six with
  two, each 90 frames in 45 s. It holds the stable subscribers to the family's band over every
  frame, and each churner to the band over the frames sent while it was in the room and ready
  (before its first leave, and from each rejoin's accepted layout to its next leave), split from
  the recorder's events in test code. It found
  that a relay's leave loses live frames below it until the next layout is accepted, about 0.8 to
  1.6 s: in 8 of 10 runs of the six-agent point a stable subscriber sat behind a churner, and each of those lost 1 to 4 frames; one run of 60 frames failed the band, and the final three runs of 90 frames lost 2 at most (the same document). The fifth, #1009, made the
  topic a required parameter, `{ kind: 'room' }` or a granted topic with members that hold the
  subscribe grant without subscribing and members with no grant, and made churn name what
  churns, membership or subscription. Its three local points run a granted room of five over
  `rtc`, and subscription churn in it over `rtc` and over `ws`: each subscriber got every frame,
  each churner every frame it was owed, and no excluded member and no unsubscribed churner
  delivered a frame, in three runs each. The sixth, #1031, made lateness a required parameter,
  `{ kind: 'not-measured' }` or `{ kind: 'measured' }`: a measured publisher's page records ALM
  diagnostics, and the record reads each opportunity of its lane against when it was due. A point
  whose send interval is not longer than its cadence must measure, and is gated on nothing that
  depends on lateness (P12). It measured the games' frames from the games' own builders and
  pinned them: an AR Eye pose is 1,524 bytes on its lane and 1,867 bytes in a 3,058-byte envelope
  as its director republishes it, the arena snapshot 6,939 to 25,782 bytes in an envelope of up to
  29,635, a Relic motion frame 464 bytes and its snapshot repair up to 19,780 bytes in 23,238. The
  largest is under a quarter of the 128 KiB envelope limit. Three points send those sizes. Its six
  local points passed three runs each, but for the motion point over `rtc` alone (P13). It wrote
  hosted manifest 25, the granted room of five, whose owner names each grantee by its agent,
  `{principal:controller-NN}`; the materialiser resolves them from a file of each agent's
  principal and refuses the manifest without one. The runner's step that reads those principals
  is not built, and no hosted run was dispatched. Not built: that step, the clock offset between
  machines, which every hosted age holds, and a hosted point of more than one room, which the
  materialiser's one-group rule refuses. Only the fifteen local points have a test that runs them,
  and no CI lane runs those tests.

  What decision 13 still waits for, read after #1031: the runner's step that reads each agent's
  principal, for any granted hosted point (in `hetzner-distributed-recipe-runner.yml` the
  materialise step would pass `--principals`; an agent's principal is the `clientId` of the user
  `<agentId>-<digest of the room>`, which exists only with `register_before_login`, and the
  password that step needs is resolved after materialisation today), and the hosted API declaring
  the family's granted topic, which no hosted configuration does; hosted manifests of the rung's own points, one room of
  15 on each carrier, which need no principal, and for the stretch rung of five rooms a manifest of several rooms (built since, D1392); the clock offset between machines; the
  hosted fault step and the probes at the owners, neither built (queue item 7); the hosted half of
  the same-regime baseline (P3); the two approved guidance runs of manifests 07 and 09, which have
  no recorded result (P2); and which of the games' sizes the rung sends at its 2 messages a
  second, the targets document saying only "the byte sizes the games' real frames send".

  The campaign's targets, as ruled on 2026-11-27 while the seeded-loss slice was planned, each the
  recommended option. Fault leg 2 keeps its mechanism and is reworded: over `rtc` and
  `rtc-with-ws-fallback` the leg measures resubmission, every frame expected, later; `ws` joins the
  leg as the carrier where a tenth of the frames is lost and nothing repairs them (M1). For `live`,
  two claims a run checks during the fault replace the 45 s recovery window: over `ws`, every frame
  the fault let pass arrives, once; over `rtc`, every admitted frame arrives, once, while the
  publish interval is longer than the resubmissions take. The 45 s rule stays for the receipted
  workloads (M2). The targets document, `playground/alm/alm-first-hosted-campaign-targets.md`, a
  temporary document until ALM is feature complete, was corrected by #1023: its fault row and
  recovery rule now state rulings M1 and M2.

  The maintainer ruled the order of the family's next pull requests on 2026-11-27: seeded loss,
  then membership churn, then subscription churn. All three are on `main` (#953, #995, #1009).
  #933 says what the first and the third need: a
  loss point needs the frames sent during the fault counted apart from the frames sent after it,
  and subscription churn needs a granted-topic point, which the family does not have. After
  them, by #933's follow-up: a rate above the cadence, as a report-only parameter first (P12),
  and the hosted half, which is a manifest whose roles resolve their principals at run time, the
  clock offset between machines, and the games' frame sizes. #1031 builds the rate, the frame
  sizes and the manifest; the clock offset and every hosted run are left.

- **P2.** Manifests 07 and 09 failed at 50 agents on a layout re-plan landing inside the stream.
  Two guidance runs after the merge were approved and never made; since 2026-12-29 they come after 1.0 ("1.0 without them", D1460). Which server path
  produced the re-plans is still unread. The re-plans the lane saw under a hold are measured apart
  since #966: its job `alm-replan-exposure` runs the three-agent family over `rtc` at the server's
  default 15 s re-plan age, and nothing waits for it (G2). Since #844 each plan's record names its
  reason, so the guidance runs record which path fired; the two analysed runs predate it. Since
  2026-12-02 the guidance runs of item 4 also carry the layout-switch browser spec, which runs in
  no gate, and a browser-level reproduction of the re-plan loss (5.9).
- **P3.** The local half of the same-regime baseline is built and the hosted half is not (P1's
  table). No queue item named it before 2026-12-02; item 4 now names it in its hosted manifest
  step, and the hosted baseline is run with the first rung (item 7).
- **P4.** In the failed run the longest durable batch took 21.4 s and a repair-hint claim 2.4 s.
  Bounding a running batch was measured and not built. Measured on 2026-11-29 with a build that
  times every control admission and every IndexedDB transaction (branch
  `claude/alm-slow-claim-measurement`, never merged; CI runs 46312777736, about 22 ms/op, green, and
  46312786069, 62 to 72 ms/op, both relayed cells red). On the origin pages a directly admitted
  control (gap NACK, repair, ACK) took 1.6 s at the median on the fast runner and 3.1 to 5.6 s on
  the slow one (p90 up to 10.5 s): reads about 41 %, writing the parked row about 31 %, the commit
  13 %, the repair authority 9 % and the proof 6 % on the slow sender. Its transactions waited up
  to 0.9 s (fast) and 3 to 4 s (slow) before their first answer, behind the durable batch's on the
  one database the inbound and outbound lanes share; a store request took about 21 to 24 ms (fast)
  and 30 to 108 ms (slow). Half (fast) to three quarters (slow) of these admissions then lost their
  message's version fence (`version-moved`, `write-fence(msg-version)`) to another commit for the
  same message, were parked, and ran again inside the batch with 9 reads: that is why a request is
  admitted twice. Recipient-b, with no batch beside it, admits the same controls in 2 to 10 ms. The
  per-admission read count also counts the batch's concurrent reads, so a direct admission's own
  reads are not separated; the expedited run's 9 are. Across 14 earlier `main` runs the relayed
  cells failed in the five whose median `admit-control` claim took 405 to 2,642 ms and passed in
  those at 8 to 73 ms (one at 261). The proposed fix: on the origin, admit a control for a message
  the lane holds work for in the lane's own order, not by a direct attempt that races the batch.
  Asked where to build it, the maintainer answered "In R1b's design (Recommended)" (2026-11-30).
  Since #989 the flake ledger records the leading candidate for `relayed-unreceipted-gap-renewal`'s
  failure on a slow store: on the slower two of three local green runs the owner's durable lane was
  busy 27.6 and 29.6 s of the cell's 30 s wait, mostly replaying controls that lost their version
  fence, while the sender's renewals queued 2 to 7 s; the measurement above shows that path on CI.
  By the ruling of 2026-11-29, why those replays lose their fence and queue behind claims is
  designed in the parked control's fix slice (G2, queue item 18). So P4 is carried by items 1 and
  18.
- **P5.** Ruled on 2026-11-27 (decision 11): server-side WS backpressure is decided after the first
  hosted rung. Its class stays Decide until then. The limits page prints it under "Outside 1.0" as
  a decision deferred (read on 2026-12-02), which is how criterion 2 counts it. Since 2026-12-27 server-side WS backpressure is ruled out of 1.0
  (D1400); since 2026-12-28 what the missing relay fanout reduction costs is a stated limit (D1452). P5 is closed.
- **P6.** `AL_VOLATILE_SESSION_MAX_ADMISSIONS` is 1,000 over a 30 s lifetime with half for own
  sends. The backlog calls it a workload figure, not a defect. It needs a ruling before a game
  puts a feed on an at-least-once channel. The budget's figures are printed in the limits page,
  "Capacity" (read on 2026-12-02), which is how criterion 2 counts it; the derived 16.7 sends a
  second is not printed, and no ruling is made.
- **P7.** Up to 256 position rows read per ordered send; sign and verify on a phone; idle CPU in a
  real browser after the busy-poll fix, which was on `main` for about ten weeks; the state-write
  cost of `resource_inbox_due_ix`; the principal row's read shape. Since 2026-12-02 items 5 and 7
  carry them: the phone timing is item 5's, and the rest are read off the first rung's runs (item
  7) with a named probe each, together with three costs the triage added (the claim's walk past
  expired and spent rows, the admission work per prepared RTC copy, and the lost-race outbox write)
  and the principal row's whole list in the backlog (its current-snapshot read and its bytes).
- **P8.** `InMemoryQueueBox` is a production store for the volatile and checkpoint lanes. Measured
  once: 25 ms for a due probe at 20,000 rows with 2,000 pending. Read on 2026-12-02: the due probe
  filters and sorts the whole map, and `in-memory-queue-work-index.ts` keeps a key order and no due
  order. Queued as part of item 23: a due-ordered index. Built in #1046: the work index keeps each
  type and status's due order in the immutable ordered tree of `packages/shared/ordered-tree/`,
  and the whole-map due sort is gone. Measured at 20,000 rows with 2,000 pending: a `due` page
  0.015 to 0.018 ms where it took 2.5 to 8.0, a claim of 16 rows 0.5 ms where it took 7.4, a claim
  that takes nothing 0.003 ms where it took 4.8, and a write about a fifth more.
- **P9.** 339 KiB is the budget of `browser/rallar.ts` on `main`, and 442 KiB that of the
  headless agent (checked after #973 in `packages/shared-web/bundle-budgets.json` and
  `packages/tests/rallar-black-box-headless/headless-bundle-budget.json`). They were 333 and 434
  at `704a01a`. Edge order slices 2 to 4 raised them to 337 and 439 (#916), #885 to 338 and 440 for
  337.133 and 439.306 KiB measured, and #929 to 339 and 441 for 338.131 and 440.139 KiB measured
  (each budget checked at its merge commit; the measured figures are #885's and #929's). Not all
  of the growth is ALM. The
  Temporal polyfill is an estimated 39.7 KiB of it. Budgets were raised a KiB at a time under a
  standing delegation; #929's two were put to the maintainer and ruled on 2026-11-27. Since then
  the headless budget is 442 KiB: #947 measured 441.109 KiB, because #952 and that slice together
  passed 441, and the maintainer ruled the rise on 2026-11-28 (#947). `browser/rallar.ts` stays at
  339: 338.2 KiB measured by #947 and 338.9 by #961; the headless agent measured 441.5 by #960
  (each pull request's figure). #988 measured `browser/rallar.ts` at 339.06 KiB with its
  lost-park count, which ships in the browser's inbound runtime, and raised that budget to 340 KiB;
  its body says budgets are adjustable by the maintainer's ruling and quotes no ruling on this rise.
  Asked on 2026-12-02, the maintainer answered "Accept 340 KiB (Recommended)": the rise is ruled
  after the fact and P9 is closed as an item. Later rises are put to the maintainer one by one;
  #999, on `main` since 2026-12-02, measured 347,280 of 348,160 bytes, under the budget.
  #1011, on `main` since 2026-12-03, raised the budget to 341 KiB (checked in
  `packages/shared-web/bundle-budgets.json` at `b4ed2cb53`); item 22's quoted rulings do not name
  that rise, and whether one covers it is not read for this record. #1002, on `main` since
  2026-12-03, raised it to 342 KiB, and #1028 to 343. #1027 changes neither budget line: #1026,
  on `main` since 2026-12-03, set the headless budget to 446 KiB, the figure #1027 had also reached;
  #1027's measures are in section 8, "R10, 2026-12-02", decision 12. #1035, the refused class in the
  receipt row, moves neither budget line against the `main` it merges into: #1018, on `main`
  since 2026-12-03, set them to 344 KiB and 447 KiB, the figures #1035 had also reached. Merged with `main` `e3d77ca42`, #1035
  measured 351,304 bytes (343.070 KiB) for `browser/rallar.ts` against 351,201 (342.970 KiB) on
  that `main`, and 456,818 bytes (446.111 KiB) for the headless agent against 456,331 (445.636
  KiB); merged with `main` `d3c6abf17` (#1034), with the cross-tab channel at version 2, it
  measured 352,100 bytes (343.848 KiB) and 457,650 bytes (446.924 KiB), both under their lines;
  merged with `main` `ea5e6e0e2` (#1045, #1019) it measures 352,095 bytes (343.843 KiB), 161 bytes
  under the 344 KiB line, and 457,851 bytes (447.120 KiB), 123 bytes over the 447 KiB line, so
  it set the headless budget to 448 KiB, the smallest whole KiB above the measure, under the
  standing ruling of 2026-09-05 ("The size limits on bundles are adjustable. Code quality and
  functionality trumps this concern."), relayed by the controller session; no code was trimmed.
  `main` `f410a9c56` (#1047, #1041, #1048) then carried 345 KiB and 448 KiB itself; merged with it,
  #1035 measures 352,797 bytes (344.528 KiB), 483 bytes under the 345 KiB line, and 458,120 bytes
  (447.383 KiB), 632 bytes under the 448 KiB line.
  #1046 (item 23) set both lines to the smallest tenth of a KiB above its measure, by the
  maintainer's ruling of 2026-12-05, "Next tenth above (Recommended)": merged with `main`
  `7589ec169`, which carried 348.8 KiB and 452.1 KiB, it measures 349.924 KiB for
  `browser/rallar.ts` and 453.272 KiB for the headless agent, so the lines are 350 KiB and
  453.3 KiB. The work index and the ordered tree ship in both bundles; no code was trimmed.
- **P10.** Ruled on 2026-11-27 (decision 12): one phone and one second browser engine are run in
  the first rung and reported, not gated. The phone was checked by hand by the maintainer on 2026-12-26; the one Firefox run passed on 2026-12-27 (D1399).
- **P11.** Ruled on 2026-11-27 (decision 14): TURN and PostgreSQL failover both stay outside 1.0,
  stated in the limits page.
- **P12.** [Read by #933, with one run of the real stage on a virtual clock. Real lateness is not
  measured.] Found while #933 planned a send rate above the publication cadence, which it then
  dropped. A publication boundary is one cadence after the previous opportunity ran, not a point
  on a grid, so lateness accumulates. On a virtual clock the stage gave 94 of 100 expected
  admissions at 3.6 ms a send and 15 ms of lateness, under the 0.95 that point would have gated
  on. A `publishIntervalMs` below the cadence was then refused
  (`publish-interval-below-cadence`), so no point of the family sent above it; #1031 replaces that
  refusal with the rule below. Whether the
  boundary should follow a grid, or the drift is the contract and a point above cadence is read
  against measured lateness, had no ruling. Ruled on 2026-11-27: the drift is the contract for now;
  a point at or above the cadence reports measured lateness before anything is gated, and the
  question is decided again with that figure. So the class stays Decide; item 4 carries the point
  above cadence. Built in #1042 (item 26 (a)): the due lanes of one pass submit concurrently, so one
  slow carrier no longer delays its sibling lanes' boundaries within a pass, and a pass ends once
  every due lane has settled. Passes still run one at a time, so a submit held longer than a
  sibling's cadence still delays that sibling's later boundaries; that residual is in `backlog`.

  Measured by #1031 on real pages, on one 4-CPU machine other sessions were using: three points
  whose lane stays busy, at a 100, a 50 and a 33 ms cadence, twelve runs, nine over `rtc` and
  three over `rtc-with-ws-fallback`. A boundary
  ran about 2 ms late at each cadence (means of 1.57 to 2.07 ms): of 8,489 boundaries 8,481 ran 0
  to 4 ms late and eight 5 to 13 ms. Against a grid over the same staged values the stage ran
  1.6 to 1.9 % fewer opportunities at 100 ms, 3.9 % at 50 ms and 4.5 to 5.9 % at 33 ms: the cost is
  the lateness as a share of the cadence. So the 0.95 that #933 planned holds at 100 ms, holds by
  one point at 50 ms and fails in five of the six runs at 33 ms. No opportunity ran less than a cadence after the one
  before, and every staged value ended admitted or superseded. Where the lane idles between sends
  an opportunity ran 0 to 3 ms after its value was staged. The publisher's page had diagnostics
  on; beside the same point without them no cost showed. The figures and their limits are in
  `packages/shared-test/rallar-bb-test/docs/alm-publication-workload.md`. The points gate what
  does not depend on lateness: every offered frame staged, every staged value settled, no boundary
  early, and each subscriber getting the family's band of what the stage measured admitted.
  Ruled on 2026-12-03, with the figure: "Drift is the contract (Recommended)". The drift stays the
  contract, a point at or above the cadence is gated on what its stage measured admitted, and no
  product code changes. That closes P12 (section 8).
- **P13.** [Run by #1031, six runs; the limit read in the code and in
  `docs/rallar-api-reference.md`.] The RTC carrier hands on 20 of a session's own sends a second
  (`toRateLimiter`, `packages/shared/resilience/rate-limiter.ts`, given to the carrier in
  `packages/shared-web/browser/rtc/initialise-browser-rtc-runtime.ts`). The workload point at
  Relic's 33 ms as its cadence admitted about 28.5 frames a second. Over `rtc` alone the carrier
  refused 266, 266 and 269 of the 955, 953 and 952 the stage admitted, as `rate-limited`, and each
  subscriber got 689, 687 and 683: a live frame refused there is not sent again, and the stage's
  `admitted` had counted it. Over `rtc-with-ws-fallback` the refused frames went to WS, and 947 of
  947, 943 of 943 and 948 of 949 arrived. `validateALPublicationPolicy` admits a cadence under
  50 ms, and `docs/rallar-alm-limits.md` did not state the limit then. Neither game sends a live
  publication above 20 a second: their pose and motion frames go on a data-channel lane. AR Eye's
  director does republish every accepted pose as its own ALM send on `rtc-with-ws-fallback`;
  #1031 put that at 20 a second for every moving player and 160 a second in a room of eight and
  read it no further, and #1037's read below corrects both figures. Ruled on 2026-12-03: "Read
  the director first (Recommended)".
  The limit is stated in the limits page, and a slice reads and runs what AR Eye's director sends
  through the RTC limiter and the WS send rate, with the caps' enforcement on, and comes back with
  a proposal to raise or scope the limit; the caps' enforcement (#1029) does not merge before that
  result (queue item 36, section 8).
  [Read and run by #1037: the code on `main`, the enforcement on #1029 at `c6b12a2b8`; local runs
  of one minute, every player a hardware-rendered browser on one machine; the read, every run and
  what the runs do not show are in `playground/alm/alm-ar-eye-director-sends.md`.] A player sends
  its pose every frame, moving or not, behind a 50 ms gate: 15 to 20 a second, 17 to 18 measured.
  The pose goes on a data-channel lane to the page's direct RTC peers, and the director
  republishes each one it accepts, its own included, as one best-effort send. From five players
  the layout is a tree, so the director hears its neighbours only, at most six players' worth and
  not 160 a second. Its heartbeat (every 5 s, held fresh 10 s) and its snapshot (at most one a
  second) leave by the same page and the same WS session. The RTC limiter took 20 a second in
  every run and the rest went to WS. `main` counted nothing over the server's send rate at two
  players, 873 sends in the minute at three and 1,774 and 1,827 at four, and every peer received
  every send. #1029 refused nothing at two players; at three it refused 714 sends, each peer receiving 77 %
  of the pose events, 17 of 28 snapshots and 9 of 12 heartbeats; at four it refused 1,450 and 656
  sends in two runs, each peer receiving 61 % and 78 % of the pose events, 17 and 19 of 27
  snapshots and 8 and 6 of 12 heartbeats; at eight it refused 2,276, each peer receiving 49 %,
  17 of 24 and 6 of 12. In each of those four runs the longest heartbeat gap was 15 s and every
  peer held the director stale one to three times in the minute, stopped sending it poses, and
  resumed when a heartbeat passed. The server told the director of 513, 495, 499 and 444 of those
  refusals, by its bound of 10 NACKs a second. So the caps as ruled refuse AR Eye's director in
  ordinary play from three players, heartbeats with poses. #1037 changes no product code. Its
  question, "What should carry the director's pose feed?", was ruled on 2026-12-05: "One pose
  frame a tick (Recommended)", so the director publishes the poses it hears together as one live
  publication a tick and no ALM limit changes for it (queue item 37, design first). Asked next,
  whether the heartbeat still gets a bucket of its own: "Yes, queue a slice" (item 38, design
  first; #1029 does not wait for it). Both are in section 8. So P13 is a Should: two queued
  slices. #1029 stays unmerged until item 37 is on `main`.
  [Built and run by #1078 (item 37): the same measurement, one minute, GPU-rendered, on #1078's
  head merged with `main` and on #1029 at `c6b12a2b8` with #1078's product code applied.] The
  director keeps the latest accepted pose of each player it hears and publishes the poses accepted
  in the last second as one `director-pose-frame` on Rallar Game's `live` channel, at a 100 ms
  cadence; the `director-player-state` event is gone. In rooms of 2, 3, 4 and 8 players the
  director sent 10.6 to 10.7 messages a second of its own: 9.8 pose frames, the snapshot, the
  heartbeat and its few events; 10.3 to 10.5 a second on RTC, at most 16 in any second, and the
  0.2 a second of its heartbeat on WS. `main` counted no send over the server's send rate at any
  size, and #1029 refused none and sent no NACK; every peer received every pose frame, snapshot
  and heartbeat. A six-player frame is 7,137 bytes of payload in a 9,005-byte envelope; the frames
  of the room of eight averaged 9.3 KB on the wire, six players' worth, as the tree layout gives.
  Item 37's acceptance is met; item 38 remains.
  [Built and run by item 38 slice A (#1126): the same measurement, one minute, GPU-rendered, with
  the opt-in saturator copying the director's heartbeat as a second stream of its WS session at
  60 a second; `main` is the slice's harness with the seven product files of `main`.] With the
  saturator, `main` refused 2,213, 2,249 and 2,346 sends at 2, 4 and 8 players, and each peer
  received 7, 6 and 2 of 12 heartbeats, the longest gap 15.0, 20.0 and 25.5 s. The slice refused
  2,070, 2,106 and 2,203 sends, all of the saturator's stream, and each peer received 12 of 12
  heartbeats, the longest gap at most 5.0 s; no stream went floorless and a session held at most
  4 floors. No peer held the director stale in any of the six runs, `main`'s included, so the
  stale-sample check does not tell the two apart: a 10 s freshness window outlasts the gaps
  between the heartbeats `main` let through. Without the saturator the slice refused nothing, sent
  no NACK, and every peer received every pose frame, snapshot and heartbeat at 2, 4 and 8
  players: item 37's acceptance holds. The director's snapshots went on RTC in every window; the
  ones it sent over WS before RTC was up had envelopes of at most 11.6 KB, inside a stream floor's
  32 KiB burst. No ledger refusal occurred in any run, and the peak was 156 live messages of
  1,000.

### 5.4 Conformance, gates and test evidence

| Id | Item                                               | Source                 | Class   |
| -- | -------------------------------------------------- | ---------------------- | ------- |
| G1 | The full scope gates only `ws`                     | D702, D794, D1236      | Closed  |
| G2 | Four known intermittent cells                      | D761, D763, backlog    | Blocker |
| G3 | Open issues on or near ALM paths                   | #797, #799, #745, #896 | Closed  |
| G4 | Newer families run on the local lane only          | D505, D521, D731       | Should  |
| G5 | No upgrade window was run against a previous build | D733                   | Should  |
| G6 | The lane cannot say what a sender wrote            | D691, D730             | Should  |
| G7 | Carrier-asymmetric proof                           | product description    | see T4  |
| G8 | Tests that pin shapes no producer emits            | D692, #922             | Should  |
| G9 | A WS outbox worker takes every `WS_OUTBOX` row     | #927, #1023            | Closed  |

- **G1.** Closed by D1236 (2026-12-23): the full scope is required over all three carriers. What follows is how it stood
  before. A carrier may become required when its last ten counted runs are green with no rerun and
  every read failure has a root cause; promotion is the maintainer's decision in its own pull
  request (D639, D702). The ledger that counts exists (#882). Over `rtc` and the fallback, the
  observation workflow reports success whatever the cells did, so only the ledger shows a red; over
  `ws`, since G1, a red on a selected pull request is a red Release Gate.

  The count, read on 2026-12-02 over the last 40 `main` push runs (from `d904866` to `8d6d079`):
  `ws` 28 green in a row of 37 read, and each of its two reds has a recorded cause
  (`subscription-ordered-reconnect`, #882; `edge-order-unretried-loss-stream`, #970). So `ws`
  meets the rule today. A read of the ledger that cannot download an artifact names that run
  `ws/run/<id>` with no plan; read again alone, run 46245130521 attributes to
  `edge-order-unretried-loss-stream`. `rtc` and `rtc-with-ws-fallback` are at 0: `rtc` waits on
  R1b (item 18) and on `checkpoint-recovery`'s two product causes (G2), the fallback on the
  server clock's retries (#1028). Making `ws` required was its own pull request and the
  maintainer's decision (D702): proposed under the overnight instruction of 2026-12-02 (section 8)
  and confirmed by the maintainer on 2026-12-08 (D794). Since then `ws`'s full scope is the Release
  Gate's `alm-full` lane, two runners split by family on the PostgreSQL API: the Branch Release
  Gate runs it on every ready pull request whose lane selection names it, `Branch Release Gate
  result` waits for it, and the main-push deploy does not run it. `alm-conformance-observation.yml`
  still observes `ws` on `main` pushes and dispatch, so the ledger keeps counting it, and no longer
  on a pull request. G1 stays open until `rtc` and `rtc-with-ws-fallback` are required too.
- **G2.** `relayed-gap-renewal` and `relayed-unreceipted-gap-renewal` over `rtc` (P4 is the
  cause as measured). `missing-recipient-retry` over `rtc` is closed: #822's start settle already waits on
  `rallar.browser.group_state.applied`, and the cell failed in none of 40 `main` push runs read on
  2026-11-29 (the flake ledger records it). `durable-takeover` failed in none of them either; it
  ran with the pause of #912 (R9), and since #999 its owner waits on `message-end-stored` instead. The two relayed cells failed again in the full-scope observation of #929 at
  `3d58e79` (#929), and the same `rtc` three-agent leg failed on #885's last head (checked, run
  46048247130; its cells are not read here).

  Since #948. Asked on 2026-11-28 about the red `rtc` three-agent leg, the maintainer answered
  "Investigate now (Recommended)". The investigation read it red on 19 of 28 runs on `main` on
  2026-11-27 and 9 of 16 on 2026-11-26, a cell of the two red on 28 of 44 in all (the lane flake
  ledger), and found a recipe timing fault that slow runners expose: a gap request takes 0.2 to 7 s
  to admit on a slow page's serial IndexedDB lane. Ruled: "Fix the recipe, measure the lane
  (Recommended)"; "30 s hold, 30 s handle (Recommended)" for the two cells' waits; and "Delay
  re-plans in the lane, keep one exposed leg (Recommended)". It also found R20, ruled "Investigate
  now, in parallel (Recommended)". #966 built the recipe fix. Pinned to two CPUs, `main` was red 5
  of 5 and the fix green 7 of 10 against a bar of 10; the three reds stop at the ruled 30 s limits
  on the slow lane. Asked whether to merge though acceptance fell short, the maintainer answered
  "Merge now, fix the knock-on next (Recommended)". Open, each with a slice of its own: the
  knock-on, where a failed receipted cell's sends live out their lifetime, 114 s, and can fail the
  next cell's first send (2 of 10 runs; the ledger names it), which needs a lane wait after a failed
  cell; and the slow-claim measurement, what a slow claim spends its seconds on and why a request is
  admitted twice, whose figures come to the maintainer before any product change. #969 fixed a fifth
  cell seen red once in a hosted observation run, `subscription-ordered-reconnect` under
  `rtc-with-ws-fallback`, whose copy expired on a slow lane. `missing-recipient-retry` over `ws`
  proves the server's resend since #968 (R16).

  The lane wait is on `main` (#980). Asked after its first CI evidence, the maintainer ruled "Merge,
  investigate next (Recommended)": merge as it is, and a separate slice finds why the second cell
  still fails at its gap-request wait. The CI evidence, as the session read it and as #989 records
  its first part:
  - On the first run with the wait, observation run 46263284694, attempt 2, at 73.76 ms/op,
    `relayed-gap-renewal` failed at the sender's `observe-acknowledged-2` and the lane waited
    41,362 ms. `relayed-unreceipted-gap-renewal` then failed at the owner's
    `gap-request-2-for-sender`, not at `send-1`. That step waits 30 s from the owner's `send-3` for
    a committed gap NACK numbered 2 or more that speaks for the sender.
  - On #989's observation run, at 40.46 ms/op, the lane waited 44,504 ms and the unreceipted cell
    passed.
  - With the wait in place, the unreceipted cell has failed on 1 of 3 runs on record: it failed on run 46263284694
    (attempt 2) and passed on run 46273555841 (72.29 ms/op) and on #989's run.

  Between cells each page's runtime is closed and restored at the next connect, and on local runs
  the next cell claimed none of the failed cell's message ids, so nothing found outlives the wait
  (#989). The leading candidate, not established (#989): the cell fails on its own on a slow store,
  where the owner's durable lane spends its time replaying controls that lost their version fence
  (P4). The cell has also failed alone, twice in the re-plan exposure job and once before #966 at
  this wait. It was not reproduced red locally, and the run's lane artifact was not read: this
  session's network does not reach the artifact host. Asked about the artifact, the maintainer ruled
  "Skip it, decide now". Asked about the fix, the maintainer ruled "Fold into the R1b slice
  (Recommended)": R1b's fix slice, queue item 18, also designs why control replays lose their
  version fence and queue behind claims. No change is made to the cell's budgets, and the flake
  ledger records the cause as the leading candidate. The ruling did not take the option "Measure the
  slow claim first"; the slow-claim measurement above is not changed by it. R1b's slice is #1003,
  open: it builds the two gaps' fix and the fence ruling's F1 and F2, and its lane runs read the two
  relayed gap cells still failing on runners above 60 ms/op, so its body concludes that the
  replays that lost their fence are not the cause on their own; what the slow claims spend their
  time on stays open, and the budgets are unchanged.

  The slow-claim measurement is done (P4). Asked where its fix is built, the maintainer answered
  "In R1b's design (Recommended)" (2026-11-30).

  Since #1199's diagnostics (read on 2026-12-19, `plans/active/alm-gap-cells-evidence.md`): the 20 runs of the two
  cells since #1199 merged were read from their lane artifacts. 3 were red, every one on a slow job (50.75 to 63
  ms/op), and every one at the origin's wait for a committed gap NACK; 5 slow and 12 normal runs were green. In every
  red, the renewal the cell waits for was sent toward the origin 14 to 26 s before the deadline and had no committed
  verdict by it. While a durable batch runs, the origin admits incoming controls one after another in that batch's
  turn queue (D947), each admission costing seconds on a slow page, and the wait behind other turns has no bound
  (turn waits up to 23.3 s, single admissions up to 16 s). The slow greens show the same mechanism at smaller sums
  (their latest required commit at 22.9 s), so what separates red from green is not shown. Each red has one
  aggravating event, none tested by a counterfactual: the third send leaving 11.2 s late, seven admissions started
  together and run side by side (23 backend conflicts), or a re-plan during the hold followed by a `not-handled`
  verdict. The sender's version fence lost a commit in 2 of 40 windows; in one red it put 1.5 s on the path ahead of
  the missing request, and whether that decided the cell is not shown. No not-yet-in-sync NACK was admitted (D1111 is
  not on the path). Open: why one admission costs seconds on these pages.

  Decision 8 is ruled: recipes wait on the product signal `rallar.browser.group_state.applied`, not
  on a harness pre-start phase. It is built: the cell-start settle of #822 waits on it, and #998
  (merged 2026-12-02) re-settles the room after a change inside a cell's body. In 14 `main`
  full-scope runs the refusals left were all mid-cell, after an appointment, a grant, a reconnect,
  a socket reopen or a reload, in `leader-confirms` (1 run), `subscription-token-count` (3,
  fallback), `own-share-under-inbound` (2), `subscription-revoke-disconnected` (2) and
  `edge-order-reload` (2, fallback), each survived by the receiver's re-admission; #998 re-settles
  those and seven cells of the same shape, one of them after a page's departure. Its runs at its
  first head hold no refusal outside the two cells that provoke one; one at its reviewed head held
  one, after the departure that a re-settle now covers; its two runs at its final head hold none.
  Decision 9 is ruled: the product diagnostic for a stored cancel is added, and the lane waits on
  it. Decision 9 is built (`message-end-stored`, R9; #999, merged 2026-12-02).

  Two more reds were read on 2026-12-02 (#1028), each the product's. `checkpoint-recovery` over
  `rtc` (run 46902319120): the receiver replaced its peer connection for the reloaded sender while
  that connection's offer was in flight and refused the sender's answer, so the link formed only
  after the sender's ICE restarted, 17.6 s later; meanwhile the first ack-timeout after the reload
  found no prepared copy, charged the receipt, and the 3 x 2 s budget ended the message before any
  copy left. Both fixes need a design (an RTC re-offer, or keeping a connection with an offer
  outstanding; whether an attempt with no prepared copy is held), so the ledger records the cause
  and the fix is a slice of its own. `subscription-ordered-reconnect` over the fallback carrier
  (runs 46907767892 and 46951398099, both slow): a page's server clock failed its renewal, or its
  first acquisition, on round trips above the 500 ms bound, with retries 2, 4 and 8 s apart, of
  which only two fit the 10 s margin; the product then ends the connection and nothing reopens
  it. #1028 retries both on a short backoff, bounds unchanged. That lowers the chance of a close;
  it does not reopen a connection once closed, and the renewal's failure code was not recorded, so
  the entry stays open until slow-regime runs read it green.
  It failed the same way twice more after #1028 on main's slow runs (47319327317 and
  47322087958). As the maintainer ruled on 2026-12-05, the browser now records each failed renewal
  (`rallar.browser.server_clock.renewal_failed`: code, round trip when measured, remaining age)
  and renews at half the 30 s maximum age, so the retries have 15 s, not 10 s; the entry stays open.
  D1199 (#1268) replaces both bounds: a good reading now lasts about 8 minutes of failed renewals while no socket is
  open. Over an open socket the connection ends sooner, about a minute after the first of a run of failed renewals.
  The entry stays open until slow runs read it green.
  The same cell failed once more at a normal pace (#1028's observation run 47003281564, 1.82 ms/op),
  with another cause: Chromium refused the receiver's own offer to the sibling at
  `setLocalDescription` ("Fingerprint provided but no identity available"), the peer stayed
  `new`/`stable`, and nothing renegotiates a peer whose negotiation failed, so the room never
  reached its ready peers. No queue item covers RTC negotiation repair; a slice for it, beside
  `checkpoint-recovery`'s refused answer, is proposed.
  Built in #1204, beside T1 slice 5b: a red test at the peer-connection seam first, then the repair where
  negotiation is owned (RTC2).
  Ruled on 2026-12-19. Asked: a failed local offer (Chromium refused the page's own `setLocalDescription`, or the
  signal send failed before admission) leaves the peer stranded until the 30 s establishment timeout, which falls
  after the 30 s readiness wait; who restarts it, and how bounded? Options: "Release the peer at once, under the
  existing attempt budget (Recommended)"; "Release the peer after one short backoff (e.g. 1 s)"; "Retry
  setLocalDescription on the same connection (bounded, e.g. 2 tries)"; "Keep the 30 s timeout as the only recovery, or
  shorten it". Answer, word for word: "I lean towards Option A, but ensure to build evidence for that case." Option A
  is the first: built test first, with evidence that a fresh connection recovers in Chromium, that the release is
  safe, and what the attempt budget does for a refusal that always happens.
  Ruled again on 2026-12-19, on that evidence. Asked, word for word: "RTC connection (#1204), refused local offer,
  follow-up: should the re-dial back off? 'Release the peer at once' is built and tested, and a one-off refusal like
  the hosted failure now recovers immediately. But the evidence you asked for shows a cost: if the browser keeps
  refusing even for about 100 ms, all 6 allowed attempts are spent within a millisecond, and then nothing tries again
  when the 30 s cooldown ends unless the room happens to change (that last gap exists on main today; before the fix it
  took 180 s to reach, now it is immediate). Why Chromium refuses is unknown, so a refusal that lasts a little while
  cannot be ruled out." Options: "Back off, and wake at cooldown end (Recommended)" (first release immediate; later
  ones wait a short growing delay, for example 1, 2, 4 s, within the same 6 attempts; when the cooldown ends one
  reconcile runs, which also closes the existing no-retry gap for every exhausted peer; two small timers plus tests);
  "Wake at cooldown end only"; "Short backoff only"; "Keep as built". Answer, word for word: "Back off, and wake at
  cooldown end (Recommended)". Built test first and recorded as RTC2: a refused offer's setup is released at once the
  first time and after 1, 2, then 4 s for each later one of the same peer, and the group manager reconciles once when
  a desired peer's cooldown ends. A refusal that never stops now spends the six attempts over 15 s and starts again
  50 s after each window began, about seven native connections a minute, where before nothing dialled after the first
  instant.
- **G3.** #797 says the Postgres integration suite had eight failures on ALM receipt and
  presence-lease paths; #799 covers `native-receiver-receipts`, which the backlog still records
  timing out at 5 s. Both predate the last three weeks of work. Triage them first: close, or fix.
  Triaged on 2026-12-02. The Release Gate run 46908859175 on `main` `240d64865` reads "Postgres
  integration: success" and "Bun tests: success", and since #818 the CI `bun` lane runs
  `native-receiver-receipts.test.ts` alone with a 240 s timeout (checked with `gh` and in
  `package.json`). By the ruling "I close two, queue two (Recommended)", the session closed #797
  and #799 the same day, each with a comment that names the run, and #745 and #896 join queue item
  1, each read against the lane's flake ledger. G3 closes when all four are settled.
  Read on 2026-12-09. #745: the Relic case was fixed by #743 and the WS dequeue case by #831 (one
  clock reading per round); neither is a lane cell, so neither has a ledger entry. #896: its three
  problems were fixed by #898, #897 and #899; `rtc/two-agent/churn-bounded-tracks` already records
  the second. One later readiness timeout over rtc-with-ws-fallback (run 47580548133,
  `paced-capacity`) has no established cause. G3 is closed.
- **G4.** The four-role, `granted-rtc`, relayed-renewal and lost-stream-start cells are withheld
  from hosted manifests 18 and 22. A static hosted manifest cannot name each role's principal. The
  cells the carrier matrix adds are `full` scope only and withheld from the hosted manifests too
  (#922). #1031 gives a hosted manifest a way to name a principal it cannot know: the recipe names
  the agent, `{principal:<agentId>}`, and the materialiser replaces it from a file of each agent's
  principal. The lane's cells can be re-keyed the same way once the runner reads those
  principals; that step is not built. By the catalogue's own comments the relayed-renewal and
  lost-stream-start cells are withheld for other reasons than principals (their evidence is
  local), so this unblocks the four-role and `granted-rtc` cells only.
- **G6.** Whether a repair commit or an ACK-timeout retry wrote a frame is not observable. Three
  smaller harness gaps sit beside it: no delta operator on a stats read, no executed cleanup
  phase in a recipe, and no declared start state beyond grants and subscriptions. Ruled on
  2026-12-02, "Build it, with item 1 (Recommended)": a `frame-written` diagnostic stated by the
  carrier's sink, then the cells that read it, now that #998 and #999 are on `main`; a bundle budget rise it needs is
  put to the maintainer when measured. Two harness gaps join it in item 1: the lane's fixed users
  carry principal state across runs, and about 160 room creates a run are refused because every
  role ensures its room.
- **G7.** The carrier matrix of #922 states each single-carrier proof as a cell (T4 in section
  5.7). Of this item's list: the recovery owner is asserted over `ws` too, where `ordering-resync`
  waits for its absence when the lane records an owner; `all` is pinned by unit tests as a refusal
  at the call on every carrier; `repair-exhausted` runs over `ws` in the lane, where the server is
  the one requester; `fenced-rejection` over the RTC carriers and `repair-exhausted` over the
  fallback strategy are `unproven` proofs of the matrix; T1 slice 5 closed the second with a lane
  cell. No lane cell meets a kept send over `rtc`;
  the matrix's nearest entry is a unit test that reads a kept unicast's handle `expired` at its
  deadline.
- **G8.** One more of the kind:
  `packages/tests/shared/multicast/room-authority/rtc-room-snapshot-admission.test.ts` pins an
  origin refusal of a left member's send on a snapshot shape that authoritative state excludes
  (#922; T6). #937 names one to watch:
  `packages/tests/shared-server/rallar-ai/install-rallar-server-ai-websocket-topic.test.ts` pins
  a reply to a room broadcast with a custom context, a request the WS router no longer admits;
  the rule it pins still applies to a request delivered over RTC. The kind's main case: the control
  decoder still accepts a gap NACK that names no range (`packages/tests/shared/al-control.test.ts`,
  read on 2026-12-02), and the backlog lists 13 tests built on that shape, which no producer
  emits. Ruled on 2026-12-02, "Restate, then refuse (Recommended)", which changes D692's call on
  this point: queue item 31. Built (#1117). As built:
  the restated tests use a ranged gap NACK on an ordered track, or a `retransmit` repair request
  where they asked for the whole message; `decodeALNackPayload` refuses a gap NACK whose missing
  ranges are absent or empty ("NACK missing ranges are required on a gap"), a malformed decode under
  the same control type ids; the two paths that existed only for that shape are gone (the inbound
  relay's `missingRanges` hint check, and the hint's rangeless no-number guard).
- **G9.** [Read.] The worker reserves every `WS_OUTBOX` row whatever store namespace wrote it
  (`packages/shared/alm/outbound/lane/al-outbound-store-lane.ts`). That is correct across the
  instances of one deployment. It is a constraint for tests and tooling that share a database:
  the cell of #927 needs a fresh database for every run. State it where a harness author reads
  it, and in the runbook (C3). Closed: the room-send cell's README states it (read on 2026-12-02),
  and this pull request (#1023) adds the line to the runbook.

### 5.5 Compatibility, deployment and operation

| Id | Item                                                              | Source                       | Class   |
| -- | ----------------------------------------------------------------- | ---------------------------- | ------- |
| C1 | No version or upgrade policy beyond a coordinated deploy          | D8, D722 to D759, decision 5 | Blocker |
| C2 | A mismatched browser store is reclaimed; checked in real browsers | D663, F9, PC10               | Closed  |
| C3 | No ALM operations runbook                                         | #1001                        | Closed  |
| C4 | Observability gaps an operator would hit                          | backlog                      | Should  |
| C5 | Queue retries compare an application clock with the database's    | backlog                      | Should  |
| C6 | A memory-only server loses the receipt record at a restart        | #885                         | Should  |

- **C1.** ALM migrates nothing and keeps no compatibility window, by ruling (D8). Each wire or
  stored-shape change since has a disclosed window: an old page has every NACK refused until it
  reloads (`al.control.nack.v5`); old and new hops drop each other's signed receipted frames and
  the send falls back to WS after about 6 s; an old-shape buffered slot fails its track for up to
  60 minutes, in the browser and on the server; a mixed-version API cluster misses live
  deliveries. That is acceptable while the only consumers ship with the platform. A 1.0 needs the
  rule written down for an application developer, a signal that tells an open tab to reload, and
  one rehearsal against the previous build (G5). Whether 1.0 also freezes the wire was decision 5,
  ruled on 2026-11-27: no wire freeze, and a written upgrade rule, rehearsed once (web and API
  deploy together, an open tab is told to reload, the limits page lists what a skew costs, and an
  unreadable browser store is reclaimed, which is C2). Exit criterion 7 needs it, so the row was a
  Blocker. The rule is written since #1001, in `docs/rallar-alm-upgrade-rule.md`, with what a
  skew costs in `docs/rallar-alm-limits.md`; the signal to an open tab is built (#1205, D1116), and
  the rehearsal (G5) ran as a local script on 2026-12-21 (upgrade rule, "The rehearsal") and its
  hosted row (D1116 Q5) was recorded on 2026-12-24. Ruled 2026-12-21 (D1133): the row
  and exit criterion 7 close with it, so both are closed; D733's `copyCarriers` and `al.control.nack.v5`
  windows are not rehearsed and stay stated limits. The reclaim (C2) is built by C2-a.
- **C2.** Closed by #1146 and #1197. They were the only two "Partial" rows of the matrix. Built by slice
  C2-a: a page's first open of a database of another schema, older or newer, empties it in one in-place IndexedDB upgrade and
  states the reason, the schema id found and the number of records deleted on the `storage` port's
  `reset`; a document that opened it before refuses and keeps it, and a schema that cannot be read
  is a storage failure and keeps it (ruled 2026-12-09: "Empty it, state the count (Recommended)",
  "Same rule both ways (Recommended)"). Slice C2-b, in #1197, ran the reclaim across two pages of
  one real browser: a second page reclaims a database the first holds open under the old schema,
  the only page reclaims one another page wrote and closed, a connection that stays open refuses
  the reclaim until it closes, and a closing write on either store delays it. Chromium and WebKit
  report `blocked` for a connection closing with a transaction in flight; Firefox waits. The run
  found that the opener's own first handle, closed with its schema reads in flight, blocked its
  reclaim: WebKit refused every only-page reclaim, Chromium 9 of 120 under load. The reads now wait
  for their transactions. CI runs the spec on Chromium (48 of 48 under load). Run by hand, WebKit
  passes every case, and Firefox every case but the one that pins Chromium's own `blocked`. On a
  database whose store names are not the current ones, only a closing write on the admission store
  delays the reclaim; one on another store is still refused as `open-failed` in Chromium and
  WebKit (upgrade rule). Nothing of C2 is left.
- **C3.** Closed by #1001: `docs/rallar-alm-operations-runbook.md` says what an operator reads
  (the admin realtime read's `almReceipts.losses`, `almInbound.losses.lostParks` and
  `wsLiveResend`, and, since #1012, the caps' counts `almCapacity.counts`), receipt-record
  growth, a stuck track, a parked control and which diagnostics to turn on, and what to do for each. Before it, nothing
  did; `scripts/hosted-rallar/controller/README.md` carried the deploy rule only.
- **C4.** A relayed forward that later ends refused is not reported; `admission-outcome` carries
  no `fromPeerId`; a retained control's replay records no verdict; a lapsed held row states no
  `expired`; the WS server's socket-decision timing omits the `not-admitted` reason. Read on
  2026-12-02 for `admission-outcome` and the socket decision, which carry neither field. Queued
  since 2026-12-02 as part of item 28, with two leftovers the triage joined to it: the WS server's
  `storage-unavailable` answer has no ingress test, and the database-session recipe does not log
  whether the notification listener subscribed again. Built in #1048, the first three: the
  `relay-forward-not-enqueued` event reports a relayed forward that ends refused or expired at its
  replay, `admission-outcome` carries `fromPeerId`, and a retained control's replay records the
  verdict it reached. A first forward dropped with no forwarding plan, and a pending forward whose
  deadline passes before any replay, are still not reported (`plans/backlog.md`). The lapsed held
  row is built in #1057: the lane that released it states it from memory at the deadline. The rest
  is built in #1116: the socket decision's `notAdmittedReason`, an ingress test of an unavailable
  store, and a log line for each `LISTEN` the notification listener makes again, read once in the
  database-session recipe; which path then carried the delivery stays unread (`plans/backlog.md`).
- **C5.** A released row's `next_ts` is written from the API process's clock
  (`p-sql-queue-box.ts`) and the next claim compares it with PostgreSQL's `now()` (read on
  2026-12-02), so each retry comes early or late by the drift between the two clocks. The expiry
  half of the same drift, an outbound fact the expiry sweep deleted read as a corrupt record, is
  the draft #1022, which leaves `readCapturedPolicy`'s missing-row arm. Ruled on 2026-12-02,
  "Queue the fix (Recommended)": the retry half and the read #1022 leaves are item 30, after #1022.
  Built in #1121; as built: a release and a remote requeue write `end_ts` and `next_ts` in SQL from
  `now()` plus the backoff, the overdue-retry fairness claim cuts off at `now()` less its threshold,
  and a missing sent admission whose deadline either clock has reached reads as expired in all
  three reads that met one: the captured policy, the dequeue's admission facts, and the cluster
  bridge's canonical row and identity fact. The limits page lists it under Closed, and the
  runbook's clock line says so.
- **C6.** Printed in the limits page, "Outside 1.0", as "Stated; not ruled" (read on 2026-12-02),
  which is how criterion 2 counts it.

### 5.6 Product surface, documents and adoption

| Id  | Item                                                                            | Source                                             | Class   |
| --- | ------------------------------------------------------------------------------- | -------------------------------------------------- | ------- |
| A1  | Adopted 2026-12-09 (item 35); the measured capacity is open                     | addendum §6, §9                                    | Blocker |
| A2  | Each criterion of the product description carries a mark: one met, nine partial | product description, #950                          | Closed  |
| A3  | Rulings recorded as provisional or made for the maintainer                      | D513 to D578, D607 to D641, D717, D719, D757, D770 | Decide  |
| A4  | No consumer for anything delivered after Release 8                              | roadmap                                            | Blocker |
| A5  | No developer documentation outside `playground/`                                | #1001                                              | Closed  |
| A6  | Stale statements in current documents                                           | below, #950                                        | Closed  |
| A7  | A client cannot learn a topic's fanout or participation before it sends         | D482, D517, #1026                                  | Closed  |
| A8  | Public surface leftovers                                                        | backlog                                            | Should  |
| A9  | Replies travel over WS only and do not survive a reload                         | D441 to D446                                       | Later   |
| A10 | Incoming database writes outside AppInbox: two exceptions, second path written  | D770, D779, #954, #959, #971, #986                 | Decide  |

- **A1.** The addendum asks for a scope, default and cutover decision, a truthful security and
  revocation contract, the requirement-to-evidence matrix for the advertised modes, and current
  measured capacity. The maintainer ruled the first three on 2026-12-09 (item 35), and item 35's
  documents pull request records them: the contracts adopted as shipped at decision 4's scope,
  `members` by default with no default grants, the upgrade rule as cutover (the guide's "Preview
  capabilities"); the guide's "Trust and revocation"; and the 16 rows of the addendum's section 8
  marked in the carrier matrix document. The measured capacity follows the first rung (item 7). A1
  is a Blocker of criterion 8, not of criterion 2.
- **A2.** Closed by #950. Each criterion states what is evidenced and what is not, read at
  `e8620c0`. Met: 4. Partial: 1 (7 `unproven` proofs, a full scope that gates only `ws`), 2 (S1), 3
  (an unreceipted at-least-once send, and what #939 left), 5 (the durable send's pin rose past D87's
  budget in #869 with no decision row; met once a row accepts 11 or the extra read is removed), 6
  (no RTC receiver checks a room send's context, a stated limit), 7 (no game sends `world`), 8 (S7),
  9 (A9) and 10 (C2). A mark changes in the pull request that closes the item named beside it:
  criterion 10 is met since #1197 closed C2.

  Criterion 5 is ruled met. Asked on 2026-11-28 about the rise of the durable send's
  `al-admission` pin from 10 to 11 in #869, against D87's rule that the figure may only fall, with
  three options (check whether the read can be folded; accept 11 with a decision row; leave it
  partial), the maintainer answered "Accept 11 with a decision row". This note is that row: a
  ruled exception to D87, for #869's reason, that the decision read also reads the message
  version; no code changes, and criterion 5 is met with one note. Asked after #943 merged,
  criterion 6 stays partial, naming the RTC receiver's missing context check as not evidenced. The
  product description's marks, in a temporary document under `playground/alm/`, are not changed
  for either yet (checked after #973).
- **A3.** PL9 to PL25, PL27 and PL28 (Slice 3); every Slice 4 ruling; builder calls in Slices 5 to
  7; D607 to D641, ruled by the controller; D717, D719 and D757; and D770, the record written
  outside AppInbox, which the maintainer revisits before 1.0 (decision 2).
  D784 is no longer on this list: its row quotes the maintainer's own rulings of 2026-11-26.
  D785 and D786, added since, quote rulings of 2026-11-27 and never joined it. D783 left it on
  2026-11-27, when the maintainer confirmed it as their ruling (decision 1).

  The list named Slices 3 to 7 and D607 to D641 and not Slice 8's controller rulings, which the
  table's range D513 to D641 holds. On 2026-12-02 the triage swept the roadmap's decision table for
  calls made without the maintainer and put ten groups to the maintainer, one at a time (section 8,
  "The decision rows made while building"). Confirmed, and off the list: D645's window split and
  history guard, and D646; D647; D650 to D652 and D695; D653, D654, D658 and D659; D666's and
  D668's harness calls; D692 with the readings of D676, D678, D679, D681, D682, D685 and D689
  ("Confirm, fix two (Recommended)": two fixes queued in item 26, and the rangeless gap NACK
  changed by G8's ruling, item 31); D696, D698, D699 and D701; D704, D705, D707, D708, D722, D727,
  D728, D729 and D734; and Slice 8's D601 to D606 with the controller parts of D582, D586, D595
  and D597. Changed: D403, `setPublisher` replaced by construction (item 26 (h), built in
  #1118). Of the rows the
  lists named, D664, D665 and D667 were already confirmed by D672, and D662's L-7 needed no
  question: deleting unused helpers is the maintainer's standing rule. What remains is the
  list above, PL9 to PL25, PL27 and PL28, every Slice 4 ruling, the builder calls in Slices 5 to 7,
  D607 to D641, D717, D719 and D757, put to the maintainer one at a time by queue item 35; D770 goes
  with the receipt record's `end` (decision 2; ruled, D1147, and the `open` too, D1214).
- **A4.** Checked in the apps: Relic Hunters uses `messages.room` for hunter events and round
  transitions and `realtime.room` for motion; AR Eye Hunter uses `realtime.room` for combat. No
  game declares a `live` channel, a granted topic, a subscription, or relies on a signed receipt.
  No product topic is `granted` at all (D483). The consumers of those are an example, the Recipe
  Console and the lane. The roadmap's own rule, that each release changes a game, stopped at
  Release 9. Since 2026-12-02 item 9 also carries one mid-round joiner case for Relic, whose
  server-ordered entry no browser lane asserts: the gated spec runs with the DEV hook, and both of
  its tests join before the start (read in `games-release-gate.yml` and the spec).
- **A5.** Closed by #1001, documents only: `docs/rallar-alm-guide.md` (what an application can rely
  on in each 1.0 mode, the at-least-once contract with idempotent handlers, the preview
  capabilities) and `docs/rallar-alm-limits.md` (every stated limit with its source, its state and
  what removes it), linked from `docs/README.md`, `docs/product.md`, the API reference and the WS
  server README. The limits page changes as the open pull requests it names land; #1012 carried it
  and the runbook to #992, #994, #1000 and #1004.
- **A6.** Closed by #950, documents only. It read the roadmap's header, release map and matrix again
  through Release 16 and added the S9-ii row and one matrix row per addendum slice; restated row
  D740 from #888, because the table formatter had cut it at a `||` before its first commit and no
  git object holds the lost text; corrected the standing direction on the original sender's proof
  (D512, D758), the sentence in `docs/README.md`, the keep-set in `plans/README.md` (five
  documents), the `postgres-integration` row of `CLAUDE.md` and its missing `e2e-live-recipes` row,
  the product description's header, its "acceptance authority" paragraph and its line on a director
  command after a fallback, the QoS plan's "two persistence tiers today", the addendum's "proposed
  requirements" framing, and the room-send cell's README and the receipt record's on the runs made
  on #885's heads. It also found the durable send's pin stated as 10 `al-admission` operations in
  three documents where the test pins 11 since #869, and corrected them. What it left, each with its
  owner: the status line of the edge-order plan, corrected by #941, and the plan itself deleted by
  #972 when it was finished; and the churn sentence of `alm-publication-workload.md`, rewritten by
  the seeded-loss pull request (#953). Both are done.
  Found and not corrected, with no owner yet: the roadmap still says each release changes a game
  (A4); it still says Release 1's assessment "lives in `pr-521-code-assessment.md`", a file the tree
  no longer holds; its row D161 still lists an `all-refused` lane cell, and the tree holds none; the
  product description's fourteen `PARTIAL` markers were not read again; and the formatter still
  cuts a table row at a raw `||` in a code span, so write `\|\|` there. The durable send's pin,
  found with them, is ruled since (A2). Found by this reading, and corrected by #1023: the campaign
  targets document held the fault row and recovery rule the maintainer reworded (P1), and they now
  state rulings M1 and M2; the roadmap's D783 was headed "decided on the maintainer's behalf"
  (decision 1), and the heading now notes the confirmation of 2026-11-27. Also found by this
  reading: no document printed R17's limit, which the WS server README prints as its limit 16
  since #979.
- **A7.** Closed by #1026. It was a Blocker because it was a parity defect as well as a
  convenience: the WS server refused a live publication on an `outbox` topic as `unsupported` while
  RTC delivered it, and RTC inferred a grant from a channel declaration or a cached snapshot, so a
  member's send on a topic only the server declared granted was carried to every member over RTC
  and refused over WS. The server now states its topic declarations as `wsTopicPolicy` in
  `/api/config`, which the page reads at every connect, and the page asks them the questions the
  server's ingress asks, with the same functions (`packages/shared/api/ws-topic-policy/`), before
  each carrier leg. A topic is granted at a page exactly when the server declares it granted
  (D517's two inferences are deleted); a live publication on an `outbox` topic, a send on a
  granted topic without `publish`, and a granted channel on a topic the server does not declare
  granted are refused at the origin on `ws`, `rtc` and `rtc-with-ws-fallback` alike; a topic the
  WS server does not carry is refused on a WS leg at the origin. The server's refusals stay and
  answer a page that holds an older policy. The matrix rows are
  `granted-topic-send-without-grant-row`, `live-publication-on-outbox-topic` and
  `topic-ws-does-not-carry`. Nine choices in it were made under the maintainer's overnight
  instruction of 2026-12-02; the maintainer confirmed all nine on 2026-12-03 (section 8). The question it left, a declared
  topic's `maxPayloadBytes`, was ruled on 2026-12-03, "Bind on every carrier (Recommended)", and
  is built in #1034: the policy states the figure where a declaration names one, the page counts
  the bytes the server's ingress counts with the same function, and a send over the limit is
  refused `oversized` at the origin on every carrier (matrix row
  `payload-over-declared-topic-limit`). What is still answered by the server after the send,
  stated in the limits page: a topic's `scope`, its `validate` and `authorize` callbacks, and the
  router's own payload limit for a topic that declares none.
  Since #1005 an RTC receiver also judges as granted a frame its origin marked granted, so two
  pages that hold different policies judge such a frame by the receiver's grants and lose nothing
  silently to a missing or surplus proof. One leftover: `RtcGrantedTopicReader.isGrantedTopic` keeps
  a `groupRef` parameter that the browser's reader no longer reads.
- **A8.** `createDefaultALInboundMessageRuntime` and its outbound sibling serve tests only while
  production calls the constructors; `validateALMessageInput` has no production caller;
  `BrowserPublicationStages.readLane` has no product consumer; `packages/shared/api/auth.ts` keeps
  a module-global session. Read on 2026-12-02, each still holds. Asked about `auth.ts`, the
  maintainer answered "Not an ALM 1.0 item (Recommended)": it leaves this plan and stays in the
  backlog, restated with D642's ruled shape (an injected session-store port, a Web Storage
  implementation in shared-web, both games at once, no compatibility global). `readLane` stays by
  D611 (S9-R3). The rest is built in #1042 (item 26 (i)): `createDefaultALInboundMessageRuntime`,
  `createDefaultALOutboundMessageRuntime`, `validateALMessageInput` and `assertValidALMessageInput`
  are deleted, with the two factories' files renamed for the resources they still hold, and
  `createDefaultInMemoryALInboundRuntimeStores` is adopted: the inbound resources' in-memory
  default calls it in place of a private copy.
- **A10.** The rule says AppInbox is mandatory for every incoming database mutation, in
  `AGENTS.md`, `CLAUDE.md`, `convergent-service-writing.md` and eight more documents. Since #959
  they also say that a database write on an incoming path outside AppInbox is never implied, and
  since #971 the doctrine names the registry's exceptions as the one record of an approved write.
  On the WS server the ALM inbound admission store, the outbound admission store, their work rows
  and the receipt record are written directly on incoming frames: on a PostgreSQL cluster by every
  admitted message except a small RTC signal, and by every counted ACK. Of these only the receipt
  record has a decision row that says it was asked of the maintainer (D779, point 5, 2026-11-22),
  and that row keeps the answer and not the question; the maintainer said on 2026-11-27 that they
  were not aware of it. No AppInbox alternative was measured. The review is
  `plans/active/app-inbox-direct-writes-review.md` (#954).

  On `main` since #948. #959 built the guard: `docs/app-inbox-direct-write-registry.md` records
  175 computed write surfaces and three ALM stores, all under review, and
  `npm run check:direct-writes`, a governance-gate phase, fails when the source and the registry
  or its pins differ; an entry records that a write exists and is not an approval. #962 recorded
  two key builders #955 had added. #971 added the per-write exception unit and the two exceptions
  the maintainer approved on 2026-11-28, each asked as "This writes outside AppInbox", with the
  approval and its rulings quoted word for word in the registry. As they stand on `main`:
  - `alm-receipt-record/confirmation-row` is `approved`. The receipt record's confirmation row on
    three paths: an ACK, a recipient's outside-audience NACK of a server publication, and the
    server's own `not-sent` record. Approval: "A, a written exception (Recommended)"; scope: "Yes,
    cover all three paths (Recommended)"; the review's question 3, a lost count: "State it as a
    limit, always count it (Recommended)". Its conditions end it if the write widens, a receipt
    fails from a lost count, or at ALM feature-complete (that second end was removed on 2026-12-23, D1232). #973 met its last open condition, C7: the
    WS server counts every dropped count, and every receipt that expires with no head, and the
    admin realtime read reports both as `almReceipts.losses`.
  - `alm-inbound-admission/parked-message` is `approved` since #988, which met P5 and P6. The parked
    incoming message on both `retainPending` paths: a frame the WS server cannot judge yet, and an
    admission whose in-call attempts all lost their write. Approval, asked a second time with an
    option that names AppInbox: "Written exception, fix the order (Recommended)", which supersedes
    the first answer; scope: "Yes, cover both paths (Recommended)". P5 is a lost park counted; P6 is
    the advisory NACK sent only after the park commits, since it stops the sender's retries. #988
    met both: the WS server counts each failed park write, reported as
    `almInbound.losses.lostParks`, and sends the NACK only once the park answers
    `pending-admission`. It moved the exception to `approved` in the registry, its review pins and
    `DIRECT_WRITE_EXCEPTION_STATES` together, with P5 and P6 `met`, each with its tests, and no open
    condition. Its commit message says "This writes outside AppInbox": it moves one write of
    `alm-outbound-admission`, the advisory NACK's cluster `WS_OUTBOX` row, from before the park's
    commit to after it, as approved by "Written exception, fix the order (Recommended)", and adds or
    widens none. Since #986 the exception sits under an approved store, by the ruling "Keep it under
    the approved store (Recommended)" (below).

  Ruled on 2026-11-28, and not exceptions (the labels are the exception-candidate review's, not
  this plan's R-items):
  - The parked incoming control (R1b), the `admit-control` row, inbound and outbound: "No
    exception; log both gaps (Recommended)". The two gaps are findings under question 1 of the
    review: a differing control for the same slot is silently dropped, not rejected, and a replayed
    control is not checked against the sender's current permissions. Asked again on 2026-11-29,
    after the second-path rulings, they are to be fixed (below).
  - The receipt record's `open` (R2): "Decide with the inbound store (Recommended)". It is decided
    with question 1, since it takes its audience from that store; the review records the cases
    where a lost open is never repaired. Question 1 is answered since (below), so the `open`
    follows that answer unless the maintainer rules otherwise; no ruling on the `open` itself was
    made then; it was on 2026-12-23 (D1214).
  - The receipt record's `end` (R3): "Measure first, then decide (Recommended)". The
    one-command-per-message AppInbox `end` is measured once on a quiet machine, and then the choice
    between a written exception and AppInbox is put to the maintainer; meanwhile receipts that
    expire with no final answer are counted (#973). Measured and ruled on 2026-12-22 (D1147, #1232):
    "Written exception, all seven (Recommended)". On PostgreSQL one AppInbox command per message is
    17 round trips against 7 and three transactions against one, 2.5 to 4.2 times the latency and 26
    to 41 percent of the saturation rate. It ran on a shared 4-CPU container, not a quiet machine;
    the first asking offered a quiet-machine run and the maintainer did not pick it. The direct
    `end` stays as the exception `alm-receipt-record/ended-head`: a failed `end` is counted, and a
    test pins its one transaction and 7 round trips.

  Also ruled on 2026-11-28: "No: the rule is about the server's database (Recommended)", so a row
  a browser writes in its own IndexedDB is outside the rule, and store code that both a browser and
  a server run is inside it wherever a change alters what the server writes. The confirmation-row
  ruling was made on a static review and the AppInbox ACK pilot's figures, and the full
  measurement of an AppInbox-backed count that the maintainer asked for on 2026-11-27 was not run.

  Ruled on 2026-11-29, each asked with its options; section 8 quotes each question's options:
  - Question 1, the older ALM transport stores (C1 to C5), asked as "This writes outside AppInbox
    today": "A second write path (Recommended)". The direct writes stay as a named second mutation
    path in the doctrine, with written requirements, the registry, a contract test and the guard.
    The review's questions 3 to 9, the misses, now apply; question 3 was answered on 2026-11-28.
  - Question 10, a notice from another server instance and a socket opening: "Both are incoming".
    A notice from another instance is a peer message and a socket opening is incoming; their writes
    (outside-audience confirmations, the `WS_OUTBOX` retry rewrite, the topology replay cursor, the
    awaited session's confirmations) join the second write path. Since #993 one sentence of the
    confirmation-row exception's excluded paths records the answer: the two confirmation writes
    are incoming writes of the receipt record, outside the exception and under review with the
    store, by the ruling "Incoming, store stays under review (Recommended)".
  - Question 4, the in-call retry loops: "Option 1", allow them: at most three tries in one call,
    then the parked-work row, written into the second path's requirements. With it the maintainer
    asked "Should we keep a ledger of these algorithmic outliers? Brainstorm for me".
  - The ledger of the second path's departures from the doctrine: "In the registry, checked
    (Recommended)". A departures list per store in `docs/app-inbox-direct-write-registry.md`, each
    entry with the doctrine rule it departs from, the code, the evidence, the pinning test, the
    maintainer's quoted answer, an end trigger and "not a precedent"; `check:direct-writes` fails
    when the code moves without its entry or an entry has no code.
  - Question 5, the row lock on claimed queue rows, where option 1 approves it with the paperwork:
    "Option 1. But make a follow up task to review that it is actually the right choice and not just
    an agent that did something without checking around." The review is done (#981): it found the
    lock correct and kept it, recorded it under the doctrine's five requirements in "Row locks" of
    `packages/shared-server/docs/persistence-and-replay.md`, and pinned it on real PostgreSQL. How
    often the race the lock closes occurs is not measured, by the maintainer's choice, "Note it,
    measure later", with the measurement written down in the review (#982).
  - Question 6, the intermediate work row before the terminal outbox row, where option 1 allows it
    as a ledger entry: "Option 1. Make a follow up task to review if one transaction is beneficial."
    After that review the maintainer answered "Keep two steps (Recommended)" for the terminal
    receipt and again for the inbound path (#983, as the review on `main` records them).
  - Question 7, authorization on an arrival's in-call retries: "One check per call (Recommended)", a
    ledger entry that ends if a retry can outlive the call.
  - Question 8, insert-if-absent final outbox and work rows: "Allow insert-if-absent
    (Recommended)", a ledger entry pinned by a test that a repeat writes nothing new, which ends if a
    key can carry different content. The controller's note to it: the parked control (R1b) already
    lets a differing control be dropped under one key, so that entry must exclude it or carry it as
    the known gap under question 1, and the maintainer is told.
  - Question 9, results kept in memory: "Allow in-memory results (Recommended)", a ledger entry; a
    repeat is answered from stored rows, pinned by tests that a repeat reads the same answer; it
    ends if a repeat cannot be answered from stored rows.
  - The parked control's two gaps (R1b): "Fix both in their own slice (Recommended)". A differing
    control is refused with a NACK instead of dropped, and permission is checked again on each
    replay; design first; any write outside AppInbox is asked separately with an AppInbox option.
  - The ordered-drop follow-up, the `deliveredLocally` correction: "Fix it on the second path"
    (R20).

  The second path is written since #986. Its name and requirements, as the canonical service
  reference on `main` states them (checked after #989):
  - It is named "the transport admission path", the one mutation path besides AppInbox. Question 1
    was asked again, word for word with all five options, because the first confirmation had left
    one out (#982); the answer was "(d) Keep them, as a named second mutation path in the doctrine
    with written requirements, a registry, a contract test and a guard". A store is on the path only
    while the registry holds it as `approved`, and only for the rows, incoming paths and writes its
    entry lists; being on it is not a precedent.
  - It may carry only the ALM transport's own rows on the WS server, written in a store built on the
    `ALAdmissionWorkBackend` port, and never client, group, topology, authentication, session,
    ticket, CRDT, app-data or other domain state. A new store, namespace, construction, row family,
    caller or incoming path is a new write, asked first under "Writes outside AppInbox".
  - Eight requirements: the flow stays `read -> compute -> validate -> write` with a pure compute
    and validate; reads before the transaction; every state row a conditional write, fences first in
    key order; a lost conditional write rolls the whole commit back and reaches the store boundary
    as the typed value `conflict`; a work row written alone is one insert-if-absent; a row that does
    not decode fails closed; work rows ride the queue's 20 attempts, and the only lock is the
    dequeue commit's hold that "Row locks" records (#981); one store implementation serves memory,
    IndexedDB and PostgreSQL through the one port.
  - It differs from AppInbox in that the store's backend and its work queue open their own
    transactions. One more difference is ruled, question 6's two steps (#983). Four were stated as
    open, "each a question of the review that the maintainer has not answered", until #993 stated
    them as ruled: in-call retries (question 4), one authorization for an arrival's in-call
    attempts (question 7), insert-if-absent rows that answer a duplicate as a value (question 8),
    and a result held in memory (question 9). A store keeps each only where it exists today.
  - An exception under an approved store adds conditions and end triggers to its one row and never
    relaxes the requirements. The ruling behind it, when the parked-message exception met the newly
    approved inbound store: "Keep it under the approved store (Recommended)".
  - The contract test pins requirements 3 to 6 at each approved store's backend boundary, on memory
    and on PostgreSQL, and `npm run check:direct-writes` is the guard.

  A difference, now settled: this plan records answers to questions 4, 7, 8 and 9 of 2026-11-29
  ("Option 1", "One check per call (Recommended)", "Allow insert-if-absent (Recommended)", "Allow
  in-memory results (Recommended)"), and question 10 ("Both are incoming"), as the session that
  asked them recorded them; the review's status line on `main` named questions 1, 2, 3, 5 and 6 as
  answered and the others as awaiting a ruling, and the doctrine stated questions 4, 7, 8 and 9 as
  not answered. Asked which record is right, the maintainer ruled on the evening of 2026-11-29:
  "My answers here stand (Recommended)". That option read: "Your answers from this session are the
  rulings. I'll record them in the review document and in the transport admission path's doctrine
  section, quoting your words, in a small docs PR." The review now records each answer word for
  word, with its options, and its status names all ten questions answered; the doctrine's "The
  transport admission path" states questions 4, 7, 8 and 9 as ruled requirements of the path (at
  most three tries in one call, then the parked-work row; one authorization for an arrival's in-call
  attempts; insert-if-absent final outbox and work rows; results answered from stored rows), and
  question 10's notice and socket opening as incoming.

  Open: (1) the receipt record's `open`, and the count a cluster notice or a socket opening writes,
  ruled on 2026-12-23 to stay direct under written exceptions (D1214; the `end` is ruled, D1147); (2) the work these rulings
  create, which section 7 queues: the fix slice of the `deliveredLocally` correction. The fix slice
  of R1b's two gaps is merged (#1003), and the ledger in the registry is built (#1123). The answers
  to questions 4, 7, 8 and 9 are written into the path. The follow-up reviews of the row lock and of
  one transaction are done (#981, #983). Closed when the rule documents and the code say the same
  thing and a guard fails on a new writer outside the registry; the guard part is met since #959.
  Its class stays Decide until the store is ruled.

### 5.7 Carrier parity between WS and RTC

The rule proposed here: a difference stays when it follows from what the carrier is and the
carrier refuses with a typed `unsupported`; it is closed when the same logical send gets a
different outcome by accident. HTTP is not a carrier and is out of scope.

These stay by design:

| Asymmetry                                     | Why it stays                                                              | Source             |
| --------------------------------------------- | ------------------------------------------------------------------------- | ------------------ |
| `exclusive` over WS only                      | One arbiter is needed; the server's admission store is it                 | D174               |
| `world` refused on RTC                        | That audience reaches beyond a room; the mesh is per room                 | D157 to D159       |
| A send to the server peer is refused on `rtc` | The server is not an RTC peer; the call throws `unsupported`              | D76, #922          |
| RTC unicast is direct, never relayed          | Under the fallback strategy it hands over to WS                           | D75, D552          |
| Over WS the server is the one gap requester   | The server orders the track                                               | D580               |
| A room audience over 256 is refused on RTC    | An RTC frame carries its frozen audience, granted or not                  | #922               |
| Relays can read a payload on RTC              | Until encryption exists; subscriber-only topics stay on `ws`              | D520               |
| An unread revoke takes 20 to 60 s on RTC      | Peers hold cached authority; the server checks at each dequeue            | D515, #922         |
| RTC signs, WS trusts the server's channel     | Two trust models, each sound for its carrier                              | D512, D758         |
| Replies travel over WS only                   | Not scheduled for RTC; T3 made the wait that cannot be answered a refusal | D441 to D446, D787 |
| No RTC receiver checks a room send's context  | Ruled 2026-11-27: the browser refuses at the call; a stated limit         | D788               |
| `ws-then-rtc` falls back at admission only    | The strategy is outside the 1.0 modes of section 6                        | D64, D557          |
| A topic WS does not carry rides RTC           | A peer-only topic; a WS leg on it is refused at the origin                | #1026              |
| A fanout of `none` still reaches RTC peers    | A fanout says what the WS server does with its own copy                   | #1026              |

What two of those rows cover, read from the matrix of #922:

- The 256 limit counts recipient sessions and applies to every RTC room audience, not only to
  granted topics. Under the fallback strategy such a send is handed to WS at admission.
- The revoke row is a publisher that has not read the revoke of its `publish` grant. Over WS the
  server refuses its publication. Over RTC a receiver that has observed the revoke drops the frame
  and answers nothing.

Three outcomes are the same on every carrier and are not rows of this table (#922): a client's
`all` scope is refused at the call (`$.scope`, `invalid-scope`), `ws` included; a publisher that
has read the revoke of its own grant is refused at its own origin; and a requester that has spent
its repair budget ends the message it asks for, over WS too
(`packages/tests/shared/alm/outbound-repair-lost-frame.test.ts` pins it, and the lane cell
`repair-exhausted` runs over `ws` as it does over `rtc`).

A row counts as by design only once the carrier matrix states it with a proof. The matrix is
`packages/shared-test/rallar-bb-test/conformance/alm/carrier-matrix/alm-carrier-matrix.ts`,
documented in `packages/shared-test/rallar-bb-test/docs/alm-carrier-matrix.md` (#922); where a
plan or a document disagrees with the code, it follows the code. A proof there is a lane cell, or
a unit test or a documented limit where the lane cannot stage or witness the outcome, such as a
call that throws. Whether those count was part of decision 15, ruled on 2026-11-27: the by-design
differences are confirmed as written; a unit test or a documented limit may prove a cell the lane
cannot stage; and a proof may stay `unproven` while it names what closes it and a test pins the
list. `ws-then-rtc` is not a column of the matrix. The row on a room send's context is
`room-send-naming-another-room`, added by #943 (S3).

These should be closed:

| Id | Item                                                                      | Source                   | Class  |
| -- | ------------------------------------------------------------------------- | ------------------------ | ------ |
| T1 | The hand-over of `rtc-with-ws-fallback` does not keep one lifecycle       | D525, D64, D700, #1204   | Closed |
| T2 | A granted `receiver` unicast to a non-holder read `acknowledged` over RTC | D553, D789, #939         | Closed |
| T3 | A reply wait that cannot be answered ran to its timeout                   | D441 to D446, D787, #930 | Closed |
| T4 | The carrier matrix holds 3 proofs marked `unproven`                       | #922, #934, #949, #1173  | Closed |
| T5 | The fallback strategy refuses a send to the server peer at the call       | #922, decision 16        | Closed |
| T6 | A left member's room send is not stated rejected at its RTC origin        | #922, #1173, D1104       | Closed |

- **T1.** Closed by #1204. `rtc-with-ws-fallback` is the browser's default strategy, so one
  lifecycle across the hand-over is the parity promise applications meet first. Its rulings are
  D876 to D882, D927, D928, D976 to D981, D1048, D1058, D1096, D1119 and RTC2. Built:
  - one track across the hand-over, the origin's record on the WS leg, so the server's record counts
    the RTC origin's sends (slice 1, #1006);
  - the WS server's ordering report and the RTC send's bounded wait for it, which close R5's three
    stall windows and the late joiner's hold but for the plan's stated limits (slice 2, #1030);
  - a frozen session that never subscribes, recorded outside at the WS dequeue when the room holds it
    connected (slice 3, #1114);
  - a durable RTC send resumed after a reload hands over, its end read from the
    `resumed-send-outcome` diagnostic (slice 4, #1122);
  - the matrix cells over the strategy, which close four `unproven` proofs, and the documents,
    among them B4's documented end: `submitted` while WS is not ready and `expired` at the deadline,
    as `ws` alone (slice 5);
  - a `local-checkpoint` RTC send with a WS fallback, resumed after a reload from the last completed
    checkpoint, hands over the same way (slice 5c, #1142);
  - a recipient the WS dequeue drops from a send handed over from RTC, which the RTC admission had
    already counted as sent, reads the omission on the next RTC send of the track once the report
    lands within that send's 1 s wait: the RTC end of the hand-over puts the sequence on the floor,
    and the report writes a dropped position the send reads (slice 5b, #1204; ruled 2026-12-09,
    "Reproduce, fix first (Recommended)", and 2026-12-19, "Separate 'dropped' note (Recommended)",
    D1119).

  The maintainer ruled both of slice 5b's questions on 2026-12-19, as D1119 records them: the AppInbox confirmation of the report's dropped-position
  rows ("Approve as built (Recommended)"), and risk 1, RTC may already have delivered the
  handed-over sequence to the dropped recipient ("Note only recipients RTC cannot have reached
  (Recommended)": a recipient RTC may have reached gets no note; one whose copy is then lost for
  good stalls as on `main`). The limits page states what 5b leaves, as stated limits for 1.0
  under Carriers: a report later than 1 s, lost or absent leaves the gap, every RTC send after a
  hand-over waits up to 1 s, and a late joiner then holds too. The review of #1204 found that a
  handed-over sequence the WS leg never admits stays on the room floor until its message expires;
  the controller narrowed that finding to the never-admitted WS leg (a refused leg, a readmit that
  throws, a page closed between the end's commit and the WS admission) and stated it as a limit
  (controller ruling, 2026-12-19, not put to the maintainer).

  The cancel that lands while the carrier admits a send, joined to item 2 on 2026-12-02, is no longer
  T1's: it is queue item 40 (controller ruling, 2026-12-09, not put to the maintainer: its own queue item after T1 slice 5c, shown with evidence first).
- **T2.** Closed by #939, which reverses D553 for this shape. The maintainer ruled on
  2026-11-27: refuse on `rtc`, hand to WS on `rtc-with-ws-fallback` (D789). A granted unicast
  that asks a receipt of an addressee holding no `subscribe` grant in the page's cached room, or
  of the sending session itself, is refused before anything is stored, signed or sent. Under
  `rtc` its handle ends `rejected` with `refused`/`unauthorized` and no attempt. Under the
  fallback strategy it leaves one RTC attempt `unroutable`/`no-route` and ends on the WS server's
  answer. `all-logical-recipients` is judged like `receiver`, also ruled on 2026-11-27: both ask
  the same receipt, and that spelling had the same zero-recipient defect. The matrix row is
  `granted-receiver-unicast-to-non-subscriber`. What #939 leaves, from its description: a grant
  holder the room authority does not admit still freezes to nobody and reads `acknowledged` with
  zero recipients; a unicast that states no receipt and gets `receiver` from an injected provider
  default is not judged; a grant holder with no live subscription row is admitted on RTC, where
  WS would refuse it; and under `rtc` alone a stale cached room refuses a send that WS would
  deliver. The maintainer ruled on the four on 2026-11-27: fix the first in a pull request of its
  own, test first, and state the other three as limits. #992, on `main`, does both. The first was
  a holder whose session or member row is in another scope: `computeGrantedSubscribeHolders` let it pass,
  and the freeze, which draws its audience by the room authority's `resolveRtcRoomPeerDenial`,
  left it out. A left, absent or expired member was already refused. The addressee is now judged
  by that predicate too, and ends as #939's shapes do on both strategies. The other three are
  stated in the API reference's granted-channel **Limits** paragraph and as proofs on the matrix
  row, each pinned: the provider default and the unsubscribed holder by a new test each, the
  stale cache by #939's tests. On RTC the unsubscribed holder is not `acknowledged`: it answers
  `not-subscribed`, the receipt records it outside and runs out (`receipt-exhausted`), and under
  `rtc-with-ws-fallback` the send then moves to WS, which refuses it.
- **T3.** Closed by #930 (D787). `awaitReply` on a request whose topic WS cannot carry resolves
  `unanswerable` at once, with the `$.topicId` issue the responder's `reply()` would be refused
  with, and arms no timer. Before, it read `timeout` after the full wait. `awaitReply` still
  never throws. A request over `rtc` on a topic WS carries still reads `replied`: the lane cell
  `reply-correlated` runs on all three carriers since #934, and over `rtc` its request arrives on
  RTC and its reply comes back over WS. The matrix row is `reply-wait-on-topic-ws-cannot-carry`.
  A reply that arrives over RTC is still dropped `reply-late`, and replies over RTC stay outside
  1.0 (the table above). It is a public contract change: `RallarMessageReplyOutcome` has a fifth
  member. One edge #930 states: a reply envelope that server code builds by hand, naming such a
  request on another topic, is kept by the reply slot and read by no wait.
- **T4.** Delivered by #922: `ALM_CARRIER_MATRIX` states 31 capabilities by three carriers, each
  cell a typed outcome with its proofs or a `not-applicable` with its reason. It merged with 20;
  #930, #939 and #943 added one row each (it read 23 on `main` at `8d6d07993`), #1002 added
  `ordered-track-past-its-rate`, #1005 one, #1026 the three topic-policy rows of A7, #1034 one and
  #1084 two, none with an `unproven` proof; it reads 31 on `main` at `bc103165a`. The conformance catalogue reads its carriers and its carrier verdict facts from the matrix, and the lane fails an un-narrowed full run whose plan
  leaves out a cell the matrix names. It merged with 16 proofs marked `unproven`. What remained was 7,
  in 6 cells (checked in the matrix file at `5593e6a`, after #973, at `ba2b97d`, which #952 last
  changed without moving the count, and again after #1010; since #973 only #992 changed the file,
  and it added no row and no `unproven` proof, and the lane work of #998 and #999 changes no
  proof). Each names what
  closes it, and `packages/tests/shared-test/alm-carrier-matrix.test.ts` pins the list.
  T1 slice 5 closed four, all over the fallback strategy: `ordered-gap-repair`,
  `repair-budget-exhausted` and `snapshot-floor-catch-up` by lane cells (`ordering-gap-repair`,
  `repair-exhausted`, `fenced-catch-up`), and `revoked-publish-unknown-to-sender` by a unit test of
  the chain (`browser-granted-channel.test.ts`). The last 3, in 2 cells, all on a left member's
  send, were closed by T6 (#1173): the lane cell `left-sender-own-refusal` over `rtc` and over the
  fallback strategy, and, for the receipted send under the fallback strategy that is handed to WS
  when a receiver's fence ends its receipt, the unit test that pins that hand-over beside the `ws`
  cell's fence. No cell holds an `unproven` proof, and `UNPROVEN_CELLS` is empty. A granted
  publication to more than 256 subscribed sessions over `ws` was closed by a server test (#949).

  The other eight are closed, none by a product change (#934). Lane cells closed two: `reply-correlated`
  runs over `rtc`, and `repair-exhausted` over `ws`. Unit tests closed six: the `$.scope` path of
  a WS send that names `all`; a kept unicast's handle, `expired` at its deadline; the origin of a
  receiptless room send refusing a frozen recipient's fence NACK, which closed one proof on each
  RTC carrier; a frame forged under another member's registered key id, refused
  `invalid-signature`; and a relay that holds no `subscribe` forwarding a granted frame, which
  closed the fallback cell of `relay-payload-confidentiality`.

  That last row records a gap in the lane: `granted-rtc-relay-only` does not force its frame
  through a relay, so the cell shows that a session holding no `subscribe` delivers nothing, and
  a hop test, not the lane, shows that such a session forwards the frame.

  A call that throws leaves no handle for the lane to witness, so the server-peer and `all` cells
  rested on unit tests. #952 built a call-time refusal witness in the harness: a send command may
  declare its call refused, the browser runtime records the refusal, and the lane cell
  `server-command-refused-at-call` is now a proof of the `server-peer-unicast` row over `rtc`,
  beside its unit test. The `all` cells still rest on unit tests. It closed no `unproven`
  proof.
- **T5.** Closed. `validateBrowserPeerServer` threw at the call (`$.peerId`, `unsupported`) under
  `rtc` and under `rtc-with-ws-fallback`; the strategy did not route the send to WS. Decision 16,
  ruled on 2026-11-27: under `rtc-with-ws-fallback` a server-peer send is routed over WS, and the
  refusal stays under `rtc`. Built: under the strategy a peer send fixes its payload, waits for the
  connect to name the server's peer id, and then takes one route (`sendFallbackPeer` in
  `packages/shared-web/browser/messages/browser-rallar-message-sender.ts`): to the server it is the
  WS send `ws` makes, under exactly the checks `ws` applies, with no RTC leg and no fallback, as an
  `exclusive` send and a `world` broadcast already go to WS at routing; to any other peer it takes
  the RTC peer path and its checks. The matrix's `server-peer-unicast` cell under
  the strategy is `handed-to-ws` at `routing`, proven by the lane cell `server-command`, which
  reads the one WS attempt, and by `browser-rtc-peer-send.test.ts`; `server-command-refused-at-call`
  runs over `rtc` alone. The new lane cell is withheld from the hosted manifests (T5-1). A
  room-less send and a `world` send to the server were still refused at the call under the
  strategy, by the RTC peer path's room and scope checks; ruled 2026-12-09 (T5 roomless), both are
  routed over WS under the checks `ws` applies, through the same one route; a send to any other
  peer with no room or a scope beyond its room is refused as RTC refuses it. The unit test pins
  both sends, and an in-room send to the server that carries a next hop, an overlay, a fan-out
  limit or a `principal` scope, on `ws` and on the strategy with the same answer.
  - The rulings, copied from the controller session's record and not reworded:
  - **Ruling as shown, "T5-1 hosted" (2026-12-09), first asking.**
    - Question: "T5 (sending to a server peer over WS under the RTC-with-WS-fallback strategy) adds a new lane cell, `server-command` on `rtc-with-ws-fallback`. The hosted Hetzner manifest 18 already runs `server-command` over `ws`. If the new cell is left in, the hosted builder adds a second hosted cell to manifest 18. That changes a recorded hosted manifest and adds hosted run time. Every cell added since manifest 18 was recorded has been withheld instead. What should T5 do with the new cell?"
    - "Withhold it (Recommended)": One line in HETZNER_WITHHELD_ALM_SCENARIOS (hetzner-alm-manifest-entries.ts:136) names server-command on rtc-with-ws-fallback only, so manifest 18 stays as recorded. Cost: the hosted run does not witness the routed send; the local lane and the unit test do.
    - "Add it to manifest 18": The manifest JSON and its test change. Cost: hosted run time and a changed recorded manifest.
    - Answer: "Explain why we should withhold" (explained: the cell still runs in alm-conformance-observation.yml's rtc-with-ws-fallback leg on every main push; manifest 18 is a record; every cell since is withheld; Hetzner keeps server-command over ws).
  - **Ruling as shown, "T5-1 hosted" (2026-12-09), second asking.**
    - Question: "T5's new lane cell (`server-command` over `rtc-with-ws-fallback`): keep it out of Hetzner manifest 18, or add it there? Withheld, it still runs on every main push in the GitHub ALM observation (full scope, rtc-with-ws-fallback leg) and on the local lane. Hetzner would not exercise this routed send, though it keeps `server-command` over `ws`."
    - "Withhold it (Recommended)": One line in HETZNER_WITHHELD_ALM_SCENARIOS names server-command on rtc-with-ws-fallback only; manifest 18 stays as recorded, as for every cell added since.
    - "Add it to manifest 18": The manifest JSON and its test change. Cost: Hetzner run time and spend, and a changed recorded manifest.
    - Answer: "Withhold it (Recommended)"
  - **Ruling as shown, "T5 roomless" (2026-12-09).**
    - Question: "T5 (#1130): a send to the server peer under the default `rtc-with-ws-fallback` strategy now goes over WS. Your Decision 16 reads \"under that strategy the send is routed over WS\". But two such sends are still refused at the call, by checks the RTC peer path runs before routing. First, a page outside any room that sends to the server with no `strategy` (RTC-worded `missing-room`). Second, a `scope: 'world'` send to the server. `strategy: 'ws'` accepts both. What should T5 do?"
    - "Route them over WS too (Recommended)": Under the strategy, a send to the server skips the RTC peer path's room and scope checks and takes the WS checks, as strategy 'ws' does. Red tests first for both. Cost: a few more lines in the sender (it is near the style warn line) and a bundle measure.
    - "Keep refusing, document it": No product change. Qualify the guide and reference to a room send, and add a limits-page entry naming the refusal and the workaround strategy: 'ws'. Cost: the default strategy refuses a call ws accepts.
    - Answer: "Route them over WS too (Recommended)"
- **T6.** Read from #922 and the matrix's `left-sender-send` row. Over WS the server refuses the
  send `membership-fenced`, and the lane asserts it (`fenced-rejection`); a `hop` or `subtree` send
  there ends `receipt-exhausted`, not `relay-rejected`. Over RTC the send is never stated as
  rejected at its origin. A page that has read its own leave holds the send `pending-authority`,
  and how that hold ends is untraced. A page that has not read it sends, and a receiver fences the
  frame; the origin then stays silent when the send asked no receipt and ends `receipt-exhausted`
  when it asked one, and under the fallback strategy a receipted send is then handed to WS. The
  slice traces the hold first, then states one end at the origin.

  Closed by #1173, as T6-1 ruled on 2026-12-09, "Rejected by own refusal (Recommended)" (D1104):
  an origin whose room snapshot holds its own member `left`, `removed` or `banned` refuses its own
  room send at the first admission, `rejected` `unauthorized` with no attempt, so the fallback
  strategy hands it to no carrier. The page reads its departure from the answer of its own
  `rooms.leave`. The lane cell `left-sender-own-refusal` leaves through the page's own leave (a new
  `rooms.leave` recipe command) and proves both ends over `rtc` and `rtc-with-ws-fallback`. Run on
  the same build without the origin check, the cell fails on both: over `rtc` the send ends `failed`
  `unroutable` at once, and under the fallback strategy it is not `rejected` within the cell's 3 s.
  The refusal covers a room unicast too. It reaches only sends admitted after the leave's answer: a
  send made while the leave is in flight, or by a page that departs by another path, still goes out
  and is fenced by its receivers; a send held in a carrier gap before the leave and dequeued after it
  is never sent but ends `expired`, not `rejected`; a send admitted before the leave but submitted
  after it ends `failed` `attempt-failed` `no-targets`; one frozen before it but signed after it is
  refused `unsupported` (`key-not-registered`). On 2026-12-11 the maintainer ruled these
  post-admission ends 1.0 limits, "State as limits now (Recommended)" (D1104): the question named the
  first two ends, and the third, `key-not-registered`, is stated under the same ruling. The limits
  page holds them as a "Stated limit for 1.0" entry, and the other ends are a stated limit since 2026-12-22 (D1160).

### 5.8 After 1.0

These are in scope of the product by D5 and out of scope of 1.0 by this plan. Each is a design of
its own when a consumer asks.

- Encrypted publications with key distribution, rotation and revocation.
- Ordered subscription history: the snapshot and live hand-off, and authorized replay.
- Broader QoS: non-conflating reliable pacing, pacing with `local-checkpoint`, receiver last-N
  history, requested and effective negotiation for subscribers.
- RallarActor integration and native publication-key custody (S9).
- A durable owner hosted in a worker, a per-message persistence barrier, the polyfill out of the
  bundle, the fence-snapshot fold.
- Lifting any carrier asymmetry that section 5.7 keeps by design.
- Congestion beyond V1b where P5 does not select it: rerouting around a backpressured peer, RTC
  unicast congestion, a rotating claim order.
- Fleet faults with no mechanism today: loss of the api host, PostgreSQL restart or failover, a
  relay partition.
- Offline logs, consumer groups, cross-group bridges, a processing engine.
- Added by the triage of 2026-12-02 (5.9), each with its backlog line kept as a future outcome:
  - a declared publication grant for joiners (D494) and a grants-only `publicationVersion` floor
    (D484), by the ruling "Harden now, state two (Recommended)";
  - layout-stamped hops, so a receiver tells a replaced layout's frame from an unauthorized one
    without the overlap window, a wire change;
  - a stream-end statement for an `ack: 'none'` stream, by R11's ruling "Stated limit
    (Recommended)";
  - a publication lane per room, decided with RallarActor, by the ruling on one publication lane
    across rooms, "Stated limit (Recommended)";
  - a subscription generation on the subscription row, reversing D503, if a consumer needs it.

The auth session-store port (A8's `auth.ts`) and two follow-ups outside ALM, a flush on hide for
Rallar Data's write-behind store and a CRDT snapshot cadence, are outside the ALM plan and live in
the backlog.

### 5.9 The triage of 2026-12-02

On 2026-12-02 a triage session (#1023) listed the ALM leftovers this plan did not track, from the
backlog, the roadmap, the product description, the campaign targets, the QoS addendum and the QoS
product plan at `main` `d573ea3fc`, and checked each against the code and the documents on that
commit. Each was checked by reading the code unless its row says otherwise; no test was run, and
G3's issues and gate run were read with `gh`. The maintainer ruled the 26 questions that needed a ruling;
section 8 holds them word for word, and the queue items they create are items 23 to 35. The tables
follow the lists' own five groups, one row per leftover. Line numbers are left out: the documents
have moved since. Two backlog entries read as one leftover, the hop-end's lost reason and the lost
forwarded hop-end, have two rows, as do the QoS addendum's principal rows and its Slice 5 limits.

Product and receipt behaviour:

| Leftover                                                                                      | Checked                                   | Outcome                                                              |
| --------------------------------------------------------------------------------------------- | ----------------------------------------- | -------------------------------------------------------------------- |
| A cancel during the carrier's admission reads `cancelled` while the carrier sends (`backlog`) | read                                      | Not a bug (#1198), item 40                                           |
| The publication stage awaits each due lane's submit in turn (`backlog`)                       | read                                      | Built in #1042; a submit held across passes: `backlog`               |
| The WS ingress reads proxy rules statically (`backlog`)                                       | read                                      | Limit: Delivery and repeats                                          |
| A ruling asked on the `superseded` settlement's `traceId` (`backlog`)                         | read                                      | Dropped: the stage and the durable path agree, pinned by a test      |
| A held send frozen before it was held runs to its retry on `unknown-key` (`backlog`)          | read                                      | Built in #1047                                                       |
| A hop-end's reason is lost when it reaches the relay first (`backlog`)                        | read                                      | Limit: Preview capabilities                                          |
| A forwarded hop-end lost on the way leaves its recipient unconfirmed (`backlog`)              | read                                      | Fixed in #1198, item 11                                              |
| A dequeue re-plan refused `unsupported` after a reload ends a sent message (`backlog`)        | read                                      | Built in #1042 with an open receipt; without: `backlog`              |
| A page that cannot sign gets no RTC room send repaired through a relay (`backlog`, D728)      | read                                      | Limit: Carriers                                                      |
| The WS server's `storage-unavailable` answer has no ingress test (`backlog`)                  | read                                      | Built in #1116                                                       |
| The hint-dependent repair planner at the default budget (`backlog`, D573)                     | read                                      | Built in #1178 (T17, D1107)                                          |
| A witnessing session resynchronizes at its next delivered copy (`backlog`, D528)              | read                                      | Limit: Preview capabilities                                          |
| A re-subscribe on one connection counts as one subscription (`backlog`, D503)                 | read                                      | Limit: Preview capabilities                                          |
| A revoked election stays `active` until the next renewal (`backlog`)                          | read                                      | Closed: #1045, the re-grant; the revoke's delay a limit, Preview     |
| A declared publication grant for joiners (`backlog`, D494)                                    | read                                      | After 1.0                                                            |
| A grants-only `publicationVersion` floor (`backlog`, D484)                                    | read                                      | After 1.0                                                            |
| Batched subscription renewal (`backlog`, D489)                                                | read                                      | Dropped: an optimisation waiting on a measurement, not a defect      |
| The outbound planner has no frozen bit (`backlog`)                                            | read                                      | Closed: #1045, by the dequeue's judged flag, no stored bit           |
| The held-send chain keys on a colon path (`backlog`)                                          | read; whether an id holds a colon, not    | Closed: #1045                                                        |
| Two held-send chains (`backlog`)                                                              | read                                      | Dropped: one process never runs both chains                          |
| The every-branch refusal lives only in the default resolver (`backlog`)                       | read                                      | Closed: #1045                                                        |
| The archived-room test asserts only that nothing was delivered (`backlog`)                    | read                                      | Closed: #1045                                                        |
| A conflicted control replays on the generic backoff (D670)                                    | read; not proven by a test                | Item 18, merged in #1003 (2026-12-03)                                |
| The first-hop `early` branch re-arms under the running timer's id (`backlog`)                 | read; the store's answer not checked      | Queued: item 26                                                      |
| A first-hop attempt charged with no frame written (`backlog`)                                 | read                                      | Queued: item 11; meanwhile as a stated limit (D1222), Receipts       |
| A superseded `ack-timeout` row fires as a no-op (`backlog`, D692)                             | read                                      | Built in #NNNN (item 26 (e))                                         |
| The WS server's room fan-out keeps no wire order (`backlog`)                                  | not checked in code (receipt README)      | Limit: Ordering                                                      |
| A held retry is charged at every deadline (`backlog`)                                         | read                                      | Limit: Receipts                                                      |
| A held first attempt whose plan changed is charged (`backlog`)                                | read                                      | Limit: Receipts                                                      |
| Two copies queued for one held message (`backlog`)                                            | read in the README; code not traced       | Limit: Receipts                                                      |
| A deadline in the hand-over batch, quick resends, `failed` read as held (`backlog`)           | read; the RETRY part not traced           | Limit: Receipts                                                      |
| One timer commit per timeout; the WS server's `not-ready` charged (`backlog`)                 | read; the WS server part not traced       | Limit: Receipts                                                      |
| No `expired` for a lapsed held row (`backlog`, C4)                                            | traced on 2026-12-04                      | Built in #1057 (browser lanes)                                       |
| The sent row's `sentPositions` justified as an older build's shape (`backlog`)                | read                                      | Built in #1042                                                       |
| RESERVED rows are not ordered by lease end (`backlog`, product description)                   | read                                      | Sweeps built in #1046; the lease-end order built: item 23            |
| A claim reads past expired and spent rows with no bound (`backlog`)                           | read                                      | Built in #1046 for expired rows; spent rows: `backlog`               |
| Three IndexedDB due-order differences (`backlog`)                                             | read                                      | Moved into the claim-order document: item 23                         |
| The dequeue circuit still claims gated rows (`backlog`)                                       | read                                      | Built in #1046                                                       |
| The timeout sweep is starved under a backlog (`backlog`)                                      | read                                      | Built in #1046                                                       |
| Commits fence the sender whatever their message (`backlog`)                                   | read for two commits; three not read      | Not 1.0 (D1145)                                                      |
| A stray `nack-retry` after a message ends (`backlog`)                                         | read                                      | Closed: #1200 (D1111); the retry commits under the message's version |
| An unexplained second `admitted` receipt (`backlog`)                                          | read                                      | Dropped: both sources are intended, and the client ignores a repeat  |
| A server latest-wins send from provider defaults is not stamped (`backlog`, roadmap D716)     | read                                      | Queued: item 29                                                      |
| A buffered copy acknowledged at admission (`backlog`, roadmap D716)                           | read; the server-mode receipt not checked | Closed: #869; checked in #1240, `ws` too                             |
| Snapshot assembly is "not one atomic snapshot" (product description)                          | read                                      | Dropped: one read transaction per decision surface                   |
| "Legacy exports and classes remain" (product description)                                     | read                                      | Dropped: removed by #521                                             |
| The WS server's memory pair has no budget (product description)                               | read                                      | Bound printed: item 10, #1150                                        |

RTC routing and overlap:

| Leftover                                                                        | Checked      | Outcome                                                              |
| ------------------------------------------------------------------------------- | ------------ | -------------------------------------------------------------------- |
| Layout-stamped hops (`backlog`)                                                 | read         | After 1.0                                                            |
| A cold ordered track can lose its first frame in an overlap (`backlog`, D646)   | read         | Dropped: fixed by #868 (D710); the rest is stated in the limits page |
| An incoming accepted offer at a full peer-connection cap is refused (`backlog`) | read         | Built in #1040 (D792)                                                |
| A frozen multicast's double fault while forwarding (`backlog`)                  | not checked  | Limit: Delivery and repeats                                          |
| A stale planned layout counts for up to 60 s (`backlog`)                        | read         | Built in #1040 (D792)                                                |
| The layout-switch browser spec runs in no gate (`backlog`)                      | read         | Queued: item 4                                                       |
| Admission work per prepared RTC copy is unmeasured (`backlog`)                  | read in part | Queued: item 7                                                       |

Roadmap and D642 leftovers:

| Leftover                                                                            | Checked                   | Outcome                                                          |
| ----------------------------------------------------------------------------------- | ------------------------- | ---------------------------------------------------------------- |
| The formation read says when presence-summary work is outstanding (D642, `backlog`) | read                      | Built in #1041                                                   |
| The session-store port of `auth.ts` (D642, D610, `backlog`)                         | read                      | Outside ALM: backlog                                             |
| Delete the `reset-blocked` and `schema-id-mismatch` vocabulary (D642)               | read                      | Dropped: deleted by #841                                         |
| The WS ticket consumed in the connect item (roadmap D255)                           | read                      | Dropped: built by #670 (D269)                                    |
| The control snapshot's dirty-slice flush; pre-registration (roadmap D260)           | read                      | Dropped: pre-registration built (D276); the flush closed by D431 |
| Incremental presence summary, read-phase counters, shared primitives (roadmap D278) | read                      | Dropped: closed "not selected" by #694, recorded in the backlog  |
| The disconnect audience projection (roadmap D291)                                   | read                      | Dropped: built by #687 (D311)                                    |
| A hosted setting for routine browser diagnostics (roadmap D315)                     | read                      | Dropped: the worker setting exists, on by default as ruled       |
| The outbound worker's flight, completion polls, REST scans (roadmap D346, D348)     | read                      | Dropped: closed by D433 or carried in the backlog                |
| The outbound worker's pipelined-selection flight (roadmap D358)                     | read                      | Dropped: closed by D433                                          |
| The outbound flight on a timing-on run, the connect path's CPU (roadmap D386)       | read                      | Dropped: measured and cut by #692; the rest paused by D434       |
| The dispatch probe takes its caller's instant (roadmap D409)                        | read; not checked in code | Dropped: carried in the backlog, paused by D434                  |
| Six deferrals of the formation tail (roadmap D410)                                  | read                      | Dropped: three closed by ruling, three paused by D434            |
| Whole-formation loss before the join, busy share, polls (roadmap D411)              | read                      | Dropped: paused by D434 (issue #693), carried in the backlog     |

Of the six deferrals of D410, `setPublisher` stayed by D403's call; that call is changed by the
ruling "Replace by construction (Recommended)" and is item 26 (h), built in #1118: the setter is
deleted.

Lane, harness and hosted:

| Leftover                                                                        | Checked                        | Outcome                               |
| ------------------------------------------------------------------------------- | ------------------------------ | ------------------------------------- |
| The IndexedDB diagnostics test's load flake (`backlog`)                         | read; cause reproduced locally | Built in #1118                        |
| `control-generated-alm-reload` cases never assert their result (`backlog`)      | read                           | Dropped: fixed by #853                |
| The `al-durable-work-ownership` takeover test races a running batch (`backlog`) | read                           | Built in #1047                        |
| Authored role timeouts exceed the lane's 180 s role deadline (`backlog`)        | read; count not redone         | Dropped: a guard deadline, by design  |
| The `receipted-relay-path` tree poll never shown to wait (`backlog`)            | read                           | Dropped: the poll was removed by #822 |
| The lane's fixed users carry principal state across runs (`backlog`)            | read                           | Queued: item 1                        |
| About 160 refused room creates a full lane run (`backlog`)                      | read; count not redone         | Queued: item 1                        |
| The restart proof has no reload witness in the lane (`backlog`)                 | read                           | Queued: item 1                        |
| The lost-race outbox write is unmeasured (`backlog`)                            | read                           | Queued: item 7                        |
| The database-session recipe's delivery path is unread (`backlog`)               | read                           | Built in #1116; the path: `backlog`   |
| Hosted workers share the api host with the API (`backlog`)                      | read                           | Queued: item 7                        |
| No hosted 15-agent delivery pass on record (campaign targets)                   | not checked                    | Queued: item 7                        |
| Whether the live API returns Metered ICE servers (campaign targets)             | read; not settled              | Queued: item 7                        |
| How many agents one GitHub runner carries (campaign targets)                    | read                           | Queued: item 7                        |
| Which server re-plan path fired (campaign targets, `backlog`)                   | read                           | Queued: item 4                        |
| No browser-level reproduction of the re-plan loss (campaign targets, `backlog`) | read                           | Queued: item 4                        |

The QoS addendum and the QoS product plan:

| Leftover                                                                             | Checked | Outcome                                                         |
| ------------------------------------------------------------------------------------ | ------- | --------------------------------------------------------------- |
| No lane cell asserts congestion episodes (addendum, `backlog`)                       | read    | Queued: item 1                                                  |
| One publication lane across rooms (addendum, `backlog`)                              | read    | Limit: Capacity                                                 |
| A principal row leaves co-member sessions unjudged (addendum, `backlog`)             | read    | Dropped: principal events carry no receipt, so nobody reads it  |
| The 60 s presence expiry sweep (addendum, `backlog`)                                 | read    | Limit: Delivery and repeats                                     |
| A rolling-deploy hold on an unrecorded predecessor (addendum)                        | read    | Dropped: no instance predates Slice 5 under today's deploy rule |
| No browser lane asserts Relic's mid-round entry (addendum)                           | read    | Queued: item 9                                                  |
| `repair-exhausted` over `rtc-with-ws-fallback` is not asserted (addendum, `backlog`) | read    | Built: T1 slice 5 (#1131)                                       |
| The principal path of the dequeue cost probe is unmeasured (addendum, `backlog`)     | read    | Queued: item 7                                                  |
| A flush on hide before a phone freezes the page, H5 (QoS plan)                       | read    | Limit: Delivery and repeats (D1223)                             |
| A commit batch window (QoS plan)                                                     | read    | Dropped: a conditional optimisation with no measured need       |
| Rallar Data's flush on hide and a CRDT snapshot cadence (QoS plan)                   | read    | Outside ALM: backlog                                            |

The lists also named statements in the QoS addendum (its two "next slice" sentences) and the QoS
product plan (its header, its lines on the measured path and its section 10.3) as stale; they are
dated history and not false today, so they were left as they are.

In all, 95 rows, counted as the triage left them on 2026-12-02: a row built since then says so in
its table and is still counted here as it was then. Product and receipt behaviour, 47: 28 queued,
11 limits, 6 dropped, 2 after 1.0. RTC routing and overlap, 7: 4 queued, 1 limit, 1 dropped, 1
after 1.0. Roadmap and D642, 14: 1 queued, 12 dropped, 1 outside ALM. Lane, harness and hosted,
16: 13 queued, 3 dropped. The QoS addendum and plan, 11: 4 queued, 3 limits, 3 dropped, 1 outside
ALM. Overall: 50 queued, 15 limits, 25 dropped, 3 after 1.0 and 2 outside ALM.

Exit criterion 2, item by item. Every id of section 5 that was a Decide or a Should before the
triage, with its class now and where it ends:

| Id  | Class  | End state                                                                                                                                                                    |
| --- | ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| R4  | Should | Limit: Delivery and repeats (decision 6)                                                                                                                                     |
| R6  | Should | Built in #1124 (item 27)                                                                                                                                                     |
| R7  | Should | Built: item 29 (D795); a recipient left out of the superseding frame is a stated limit (D1179)                                                                               |
| R8  | Should | Limit: Delivery and repeats, and the developer guide (decision 7)                                                                                                            |
| R9  | Should | Limit: Delivery and repeats, the frame half and the cancel (its diagnostic built by #999, decision 9)                                                                        |
| R10 | Should | Built in #1027 (decision 10); the refused class in the receipt row, ruled 2026-12-03, follows it; of item 11's four leftovers one is left, printed as a stated limit (D1222) |
| R11 | Closed | Closed by ruling as a limit: Delivery and repeats                                                                                                                            |
| R12 | Closed | Built in #1129 (item 26 (j))                                                                                                                                                 |
| R13 | Closed | Closed by ruling as a limit: Ordering                                                                                                                                        |
| R14 | Should | Built in #1048; the lost delta is a stated limit, Delivery and repeats                                                                                                       |
| R16 | Closed | Closed: the repair merged (#956 to #977), and limit 17 printed (#1023)                                                                                                       |
| R19 | Should | Limit: Receipts (decision 17)                                                                                                                                                |
| S4  | Closed | Closed as a limit: Receipts (relay-side verification declined)                                                                                                               |
| S5  | Should | Limit: Carriers and Outside 1.0 (by design; encryption after 1.0)                                                                                                            |
| S6  | Should | Limit: Carriers (by design)                                                                                                                                                  |
| S8  | Should | Built in #1039 (D793); three open cases in `backlog`                                                                                                                         |
| P3  | Should | Queued: item 4                                                                                                                                                               |
| P4  | Should | Queued: items 1 and 18                                                                                                                                                       |
| P5  | Closed | Ruled deferral to the first rung (decision 11), printed: Outside 1.0; ruled since, 2026-12-27 and 2026-12-28 (D1400, D1452)                                                  |
| P6  | Decide | Limit: Capacity (the budget's figures)                                                                                                                                       |
| P7  | Should | Queued: items 5 and 7                                                                                                                                                        |
| P8  | Should | Built in #1046; the lease-end order built: item 23                                                                                                                           |
| P9  | Closed | Closed by the ruling "Accept 340 KiB (Recommended)"                                                                                                                          |
| P10 | Should | Limit: Outside 1.0 (decision 12); read in item 7                                                                                                                             |
| P11 | Should | Limit: Outside 1.0 (decision 14)                                                                                                                                             |
| P12 | Closed | Closed by the ruling "Drift is the contract (Recommended)" (2026-12-03); item 26 (a) built in #1042                                                                          |
| G3  | Closed | #797 and #799 closed on 2026-12-02; #745 and #896 closed on 2026-12-09 as fixed (#743 and #831; #898, #897 and #899)                                                         |
| G4  | Should | Queued: item 4                                                                                                                                                               |
| G5  | Should | Item 8: local script run 2026-12-21 (8 of 8 checks on both pairs, final script); closed by the hosted row of 2026-12-24, D1133                                               |
| G6  | Should | Queued: item 1                                                                                                                                                               |
| G8  | Should | Built: item 31 (#1117)                                                                                                                                                       |
| G9  | Closed | Closed by the runbook's line (#1023)                                                                                                                                         |
| C4  | Should | Three fields built in #1048, the held row in #1057 and the rest in #1116; which path a delivery took after a cut: `backlog`                                                  |
| C5  | Should | Built in #1121 (item 30); the limits page lists it under Closed                                                                                                              |
| C6  | Should | Limit: Outside 1.0 ("Stated; not ruled")                                                                                                                                     |
| A3  | Decide | Queued: item 35                                                                                                                                                              |
| A8  | Should | Built in #1042; `readLane` stays by D611; `auth.ts` outside ALM                                                                                                              |
| A10 | Decide | Queued: items 17 and 18; the ledger built (item 14, #1123); the `end` ruled (D1147), the `open` not                                                                          |
| T5  | Should | Built: items 3 and 12 (decision 16); the new lane cell withheld from the hosted manifests (T5-1)                                                                             |
| T6  | Should | Built in #1173 (item 3, D1104); lane cell not hosted; post-admission ends ruled 1.0 limits, the third under the same ruling                                                  |

Of these 40: 8 closed, 10 ending as limits, 21 queued or built since the triage, and 1 that ends
in two ways or by a ruled deferral (P5). P12 and R13 are the sixth and seventh closed: #1031
measured P12 and the maintainer ruled it on 2026-12-03, and R13 was closed by ruling as a limit.
G3 is the eighth: #745 and #896 were closed as fixed on 2026-12-09.
P13, a Decide that #1031 added after the triage, was read and run by #1037 (item 36) and ruled on
2026-12-05; it is a Should, queued as items 37 and 38. The Blocker of 5.1 and 5.7 still open is R1 (item 21); T1 (item 2) is closed by #1204,
with R5, and T4 (item 3) is closed (#1173); R18 goes with R1.

## 6. What 1.0 means

A proposal for the maintainer to amend. ALM is 1.0 when all eight hold. Criterion 1's scope was
ruled as written on 2026-11-27 (decision 4).

1. **Scope is named.** The 1.0 modes are: carriers `ws`, `rtc` and `rtc-with-ws-fallback`;
   purposes `command`, `notification` and `live`; unicast, room, principal and fixed-list
   audiences; receipts `none`, `receiver`, `all-logical-recipients` and `group-leader`; the four
   durability tiers; ordering with gap repair; replies over WS. Capabilities with no consumer and
   no hosted evidence ship labelled preview: granted topics and subscriptions, signed receipts
   through relays, ordered subscription entry, `hop` and `subtree` receipts. The carrier matrix
   (#922) states each carrier-asymmetric capability's outcome on each carrier with its proof, and
   no cell of a 1.0 mode holds an `unproven` proof (T4). Ruled on 2026-11-29 for the documents
   (#1001): edge order and the exclusive claim are 1.0 modes, and the `world` broadcast ships as
   preview.
2. **No silent loss or duplication is known** in the 1.0 modes. Every Blocker in 5.1 and 5.7 is
   closed, and every Decide and Should is either closed or printed in a limits page an
   application developer reads. R1 is closed by its typed refusal on `main` and its ceiling in the
   limits page, the ceiling measured on `main` in the cell of #927 (#1002).
3. **The gate holds.** The full scope is required on all three carriers under the rule of D702.
4. **A crash is survivable.** With three replicas, losing one leaves every receipt exact and every
   presence true within a stated bound, shown by cluster recipes that kill a process.
5. **The first rung is passed.** Fifteen agents, one room, three carriers, the two fault legs, two
   runs a point inside a declared band, as the campaign document rules. The stretch rung is run
   and reported. Latency and memory levels are set from those runs, with the clock offset between
   machines measured, because every hosted delivered age holds it (#923).
6. **The trust contract is written and true.** S3 and S7 are closed, S1 and S2 are ruled, and what
   a relay or a co-member can still do is stated.
7. **There is an upgrade rule.** Written, signalled to an open tab, and rehearsed once against the
   previous build. C2 is closed.
8. **It is adopted.** The rulings of A3 are confirmed or changed, the completion criteria are
   marked, each 1.0 mode runs in a game, and the developer guide, the limits page and the
   operations runbook exist outside `playground/`. A10 is ruled, and the mutation doctrine and the
   code agree: every database write on an incoming path is behind AppInbox or in the registry with
   the maintainer's quoted approval, and the direct-write guard is a governance-gate phase.

Where each stands, re-read on 2026-12-22 against `main` at `6979daa`; the first block of section 1
holds the evidence, what ran and what was only read. Criterion 8 gained its sentence on A10 on
2026-11-27, by the maintainer's ruling that the revisit happens before ALM is completed; no other
criterion is changed on `main`. Criteria 1, 3, 4, 5, 6 and 7 are
met, and since 2026-12-29 criteria 2 (D1461) and 8 (D1462) too, so all eight (criterion 3 since D1236, 2026-12-23; criterion 7 since the hosted rehearsal, 2026-12-24;
criterion 5 since the two runs of 2026-12-29, our reading).

1. _Scope is named._ Ruled (decision 4): 1.0 covers the modes with consumers and evidence, and the
   preview capabilities are promoted one by one when each has a consumer, hosted evidence and its
   open items closed. The matrix states 31 capabilities and no `unproven` proof: T1 slice 5 closed
   four and T6 the last three (#1173), and `UNPROVEN_CELLS` in `alm-carrier-matrix.test.ts` is
   empty (T4). Met: the test ran 56 of 56 on 2026-12-22, and the limits page and the guide label the
   preview capabilities and name edge order and the exclusive claim as 1.0 modes.
2. _No silent loss or duplication._ Met since 2026-12-29 (D1461). No Blocker is left. Of the Blockers in 5.1 and 5.7, R2, R15 and R20 are
   closed (#885; #955 and #963; #965), R3 by #1004, R22 by #984 and R21 by #990 and #997; R1 is closed by #1002
   (merged 2026-12-03) and #1150; T1 is closed (#1204) and T4 is closed (#1173). R17 is closed as a stated limit. T2 and T3, both Should, are closed (#939 and
   #992, #930). R21 and R22, found since #948, were silent losses on a cluster and for a large room
   unicast; each was ruled on 2026-11-29 a Blocker, to be fixed in its own slice, and both fixes
   are on `main`. R1 is closed: decision 18 makes its close a stated ceiling and a typed
   refusal of a faster ordered track, and both are on `main` (#1002; the limits page's "Ordering"). T1 is
   closed by #1204: its slices 1 to 5, 5b and 5c are built and every question is ruled (5.7). Since the triage of 2026-12-02 every Decide and Should of
   section 5 has a queue item, a limits-page entry or a closure, item by item in 5.9; R11, R16,
   S4, P9 and G9 are closed. Read on 2026-12-22, five leftovers were neither closed nor printed; #1240 closed one (item 11's fourth) and printed four (R7's leftover, the
   limit #1198 kept, R18, and D1136 part (a)), as section 1 lists. R7's leftover (D1179) and R18 (D1180) are ruled
   stated limits; D1157 asks a ruling for each such entry that can lose, repeat or hold a message; the criterion is not called met here. #1227's double
   run is closed on `main` since 2026-12-23 (D1138). Ruled on 2026-12-22 (D1148): the
   relayed signal written again counts under this criterion as row 20 and is closed by #1236; #1229's duplication and
   D1136 part (a) do not, and are printed as limits. Left on 2026-12-25: the open points of section 1, among them a ruling on the few limits still headed "Stated; not ruled", listed in section 1 (those of D1326, D1352, D1353, D1355 and D1359 are ruled since 2026-12-26), and the maintainer's word that the criterion is met; both came by 2026-12-29.
3. _The gate holds._ Met since #1302 (`2abb57302`, 2026-12-23), read from D1236 and not ruled met. The `rtc` three-agent leg's recipe is fixed by #966 and passed 7 of 10
   pinned runs. The lane wait for the knock-on is on `main` (#980). With it in place,
   `relayed-unreceipted-gap-renewal` has failed on 1 of 3 runs on record, at its gap-request wait,
   not at `send-1`; its leading candidate is a slow store, and its fix is folded into R1b's slice by
   ruling. That slice is #1003, then open, whose lane runs read the two relayed gap cells still red on
   runners above 60 ms/op. Decisions 8 and 9 are built in #998 and #999, both on `main` since
   2026-12-02. The slow-claim measurement is done (P4); its fix is in R1b's design (G2).
   Since then: #1003 merged (2026-12-03), `ws`'s full scope is required (D794, 2026-12-08), and the sender work that
   would fix the relayed gap cells is paused (D1129). Read on 2026-12-22 over the last 44 `main` runs of the
   observation: of its last ten, `rtc` was green in 4 and the fallback in 8, so neither meets D702's rule, and
   gating them (row 11) was not started then. They are required
   since D1236 (2026-12-23). Section 1 holds the count by cell, the tension with D1129 and both rulings.
4. _A crash is survivable._ Met with #1004. Receipts: the recipe that kills the admitting server reads
   `complete` (#885, R2). Presence: met by slice 4 (#1004, R3), the last of four after #951,
   #958, #975 and #987. A survivor closes a lost server's sockets within the detection
   bound, 90 s when #1004 merged and 126 s by default since #1201 retuned the holder lease, and `api-v1-cluster-subscriber-instance-loss` reads `complete` for a broadcast sent
   after that close; one sent at the crash still ends `timed-out` (D779).
   `api-v1-cluster-suspended-server-fenced` reads a server suspended past its lease fenced and
   its client present again elsewhere; a PostgreSQL test pins the lone restart. Since #1010 the three-instance proof closes 1,000 lost sockets; since #1377 its test asserts what each close reads in place of the 60 s (D1341). Since #1225 (D1136 part b) a
   process that fails its topology delivery health stops cluster notices and closes its sockets before
   it joins queue work; part (a) is built since #1291 (2026-12-24) but for room rows.
5. _The first rung is passed._ Met since 2026-12-29, our reading (section 1). As it stood on 2026-12-22: the workload family has fifteen local points (#923, #933, #953, #995, #1009, #1031)
   and nothing hosted. The campaign's fault leg 2 and its recovery rule for `live` are reworded by
   ruling (P1). No go-ahead now (decision 13).
6. _The trust contract is written._ Met; its row 19 (D1148) is closed by #1234. S3 is closed: the server half by #937, the refusal at the
   call by #943; no RTC receiver checks the context, a stated limit. S7 is closed: on `main` are its
   contract (#964), the socket ingress moved to its own owner (#978), the counting slice (#994), the
   live stream key as a digest (#1008), the live-id refusal (#1018), own-stream supersedence (#1019),
   enforcement (#1029, merged 2026-12-06), the per-stream floors (#1126) and the per-track rate
   (#1150); every limit of the contract is refused, none is only counted (ran on 2026-12-22: the
   capacity tests, 11 files, 129 of 129), and the limits page and the WS server README print the
   figures. S1 and S2 are closed: every ordinary RTC room send is signed (decision 3, #1005). What a
   relay or a co-member can still do is stated in the guide's "Trust and revocation" and in the limits
   page's entries for S3 to S8; no single page is titled the trust contract. Three of S7's limits entries were ruled stated limits on 2026-12-22 (D1160). Ruled on 2026-12-22 (D1148): the logged-out session's socket that section 1 names is row 19 under this criterion; #1234 closed it on 2026-12-23.
7. _There is an upgrade rule._ Met since 2026-12-24 (D1133). Ruled (decision 5); written since #1001
   (`docs/rallar-alm-upgrade-rule.md`). The reclaim (C2) is built (#1146) and checked in real
   browsers (#1197). The signal to an open tab is built (C1, #1205); the rehearsal (G5) ran as a local script on
   2026-12-21, 8 of 8 checks of the final script on the one-constant pair and on #1205's merge to `main`, in Chromium, WebKit and Firefox, and its hosted row was
   recorded on 2026-12-24 (D1116 Q5). By the ruling of 2026-12-21 (D1133) the criterion is closed; D733's `copyCarriers` and `al.control.nack.v5` windows stay stated limits, not rehearsed.
8. _It is adopted._ Met since 2026-12-29 (D1462). Of A3's list, D784 and D783 are now the maintainer's own rulings. On 2026-12-02 the
   maintainer confirmed nine groups of rows made while building, Slice 8's receipt statements among them, and
   changed D403 (section 8); what remained of A3 was queue item 35, ruled on 2026-12-09: D1066 confirmed 76 rows and
   D1067 retired 14, and the last of A3, D770, is ruled in parts: its `end` (D1147), its `open` (D1214) and the store itself (D1232). A1's scope,
   default and cutover, its trust contract and its evidence matrix were ruled on 2026-12-09 and are documented; its
   measured capacity waits for item 7. The completion criteria are marked (#950): three met and seven partial on
   2026-12-22, criteria 4, 5 and 10 (A2); criterion 1's mark named 3 `unproven` proofs until 2026-12-26, where the matrix holds none since #1173. A10: five written exceptions are in the registry, `alm-receipt-record/confirmation-row`,
   `alm-receipt-record/open-head` (D1214),
   `alm-receipt-record/ended-head` (D1147), `alm-inbound-admission/parked-message` and
   `alm-outbound-admission/pending-ack-refused-list`, all `approved`, the parked message since #988 met P5 and P6. The
   second path is written since #986: "the transport admission path", with eight requirements in the canonical
   service reference, a contract test and the guard, and the inbound and outbound admission stores `approved` on it.
   The receipt record stayed `under-review` until D1232 approved it on 2026-12-23. The review and the doctrine on `main` stated questions 4, 7, 8 and 9 as
   not answered, where this plan records answers; the ruling "My answers here stand (Recommended)" settled it, and
   since #993 both record the answers (A10). The receipt record's `end` is ruled (D1147), and
   since 2026-12-23 so are its `open`, the count a cluster notice or a socket opening writes (D1214) and the store
   (D1232), so nothing of the clause on AppInbox waits, read from those answers. The
   direct-write guard is a governance-gate phase (#959). The developer guide, the limits page and the operations
   runbook exist outside `playground/` since #1001, and #1012 carried the limits page and the runbook to #992, #994,
   #1000 and #1004 (A5, C3); no game runs a mode delivered after Release 8 yet (A4). Missing on 2026-12-25: A1's measured capacity (row 17); a game per 1.0 mode (row 15) is on `main` since that day (#1252). `npm run check:direct-writes` ran green.

## 7. The plan

Six milestones. A and D can start now; B and C run beside each other; E needs B and C; F needs
all.

| Milestone            | Outcome                                                                       | Closes                          | State on 2026-12-22                                                                                                                                                        |
| -------------------- | ----------------------------------------------------------------------------- | ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A. In flight         | #885 on `main`, as #923 and #927 are; documents state the truth               | R2, A6                          | Done: #885 is on `main`, R2 is closed and A6 is closed (#950).                                                                                                             |
| B. Reliability       | No Blocker left in 5.1; each Decide ruled; one lifecycle across the hand-over | R1, R3 to R22, T1 to T3, T5, T6 | R3, R5, R11, R13, R15 to R17, R20 to R22, T1 to T3, T5, T6 closed (T1 by #1204); R1 closed (#1002, #1150). No Blocker left. Left: the leftovers under criterion 2.         |
| C. A lane that gates | Full scope required on three carriers; no `unproven` proof in a 1.0 mode      | G1 to G3, G6, G9, T4            | Open. G9 closed. `ws` full scope required (G1, D794). No `unproven` proof left (T6, #1173). `rtc` and the fallback required too (D1236, 2026-12-23); row 6 paused (D1129). |
| D. Trust             | Authorization debts closed; signing ruled; server limits enforced             | S1 to S8                        | S1 to S4 and S7 closed; signing in #1005; S8 built in #1039. Caps enforced (#1029, #1126, #1150). Row 19 closed (#1234; D1148).                                            |
| E. Measured envelope | Workload family past its first point, probes, first rung, levels set          | P1 to P13, G4                   | Fifteen local points: loss, churn, a granted topic, lateness. Nothing hosted. #1011 merged. P9 closed.                                                                     |
| F. Product           | Upgrade rule, runbook, guide, a consumer per mode, adoption                   | C1 to C6, A1 to A8, A10, G5     | Open. A2, A5, A6, C3 closed; rule written (#1001). C1, C2 and G5 closed. A3: D770, the last, ruled by D1147, D1214 and D1232. Left: A4, A1's capacity.                     |

### The next two slices

Chosen by the maintainer on 2026-11-27, with three streams of work to run beside them. Landing
#885, the first slice of the earlier reading, is done. Each slice below starts with a plan or
a design that reads the code again on `main`, because the code readings in section 5's notes
on these items predate #885's merge. After #1010: of the first, R15 is closed, R17 is a stated
limit printed in the WS server README, and R16's part B is on `main` (#974, #977); of the second,
all four slices are on `main` (#951, #958, slice 3 as #975 and #987, and #1004), #1004 closes R3,
and #1010 brings a lost server's 1,000 closes under 60 s on CI. They stay the next two slices
until each meets its acceptance.

**Slice 1: the torn read and the server's live path (R15 to R17).** Test first. As it stood when
it was chosen:

- R15: pin the admission that straddles a buffered message's expiry with a test that fails on
  `main`, and read what the socket bridge does with the rejected promise. Then fix it. Since the
  first reading it threw in a reference run on #885's tree (its note).
- R16: read whether a recipient's own gap NACK brings a missed live copy again. Then fix it, or
  print it as a limit.
- R17: find where a second terminal receipt comes from on `main` and what a browser does with
  it. Its count rose on #885's tree (its note). Then fix it, or print it as a limit.

R15 is its own pull request and waits for neither of the others. It meets
`packages/shared/alm/inbound/al-inbound-admission-store.ts` and
`al-inbound-ordering-validation.ts`, which the remaining ordered-send work also meets; R16 meets
`packages/shared-server/rallar-system/websocket/router/**`, where #937 changed the ingress
decoder; R17 meets
`packages/shared/services/ws-queue-box-server/ws-queue-box-server-cluster-publication.ts`.

Acceptance: a test that is red on `e30b2c9` and green on the fix pins R15, and no admission on
an ordered track throws on a read torn by an expiry; what the sender and the connection see of
such a throw is stated from a test, not from reading; R16 and R17 are each closed by a fix with
its own red-first test, or stated as a limit with the evidence that makes it one; the gates the
changed path selects are green with no constant touched.

Where it stands after #1010, line by line:

- R15: met. #955 and #963 close it with red-first tests on memory, IndexedDB and PostgreSQL; the
  inbound README states what the sender and a replay see of the two faults that still throw.
- R17: closed by the maintainer's ruling of 2026-11-27 that it is a stated limit. #979 pinned the
  client's first terminal settlement and printed the limit as the WS server README's limit 16.
- R16: the maintainer chose on 2026-11-27 to design the repair, not to print it as a limit. Slice 1
  of the repair (#956) pinned the miss; slice 2 part A (#968) is the resend of a receipted send;
  part B-1 (#974), on `main`, publishes again a failed NOTIFY of any at-least-once send; part B-2
  (#977), on `main`, adds the counters, the cluster recipe and the room-send cell's silent
  recipient, and the README's limit 14 states its figures by the ruling "Keep it, state limit".
  Whether every limit part B leaves is printed is not checked for this reading (R16); on 2026-12-02
  the triage read limit 17 missing from the limits page, this pull request prints it, and R16 is
  closed. The rest of
  the acceptance is unchanged. What the repair found and leaves outside it: R21 and R22,
  each ruled on 2026-11-29 a Blocker, to be fixed in its own slice (queue items 15 and 16); both
  are closed (#990 and #997, #984).

**Slice 2: a crashed server's sessions leave presence (R3).** Design first. The design decides
what ends a presence whose server died and within what bound, what a false positive costs a
server that was slow and not dead, and how the recipe
`api-v1-cluster-subscriber-instance-loss` is restated. Once built, with #885, R3 meets exit
criterion 4.

The design is written, and the maintainer ruled its seven questions on 2026-11-27. It was not
published as a plan file; each slice's pull request carries its part. What the rulings fix:

- Presence follows the socket for a session that holds one. A surviving server ends it when
  the session's server is lost and its client has not reconnected; a client that reconnects
  stays present under its session id.
- The bound is 90 s, from leases already on `main`; none is retuned.
- A pushed change whose queued work the lost server had claimed can lag by the outbox lease,
  five minutes. That is a stated limit, with a follow-up that releases a lost process's claims.
- The stored connect, disconnect and cleanup commands gain the id of the process holding the
  socket, under D8.
- A server that misses its liveness lease is fenced as a whole.
- Presence declared without a socket ends by the lease its client named, 24 hours when it
  named none: a stated limit.
- The client-state row's 30-day lease stays as a backstop.

It is built in four slices: recipes first (a graceful-stop reference, and the crash recipe
declaring presence as a browser does), with no product change; then the record of which
process holds each socket; then a survivor writing the lost process's closes, with the crash
recipe restated to read `complete` and a recipe that proves the bound; then the false
positive, the one-replica restart and the contract's words. The design's readings of a
three-server cluster are from code; the first slice is the first to run them.

Where it stands after #1010:

- Slice 1 is on `main` (#951): the graceful-stop recipe `api-v1-cluster-subscriber-server-stop`,
  and the crash recipe declaring presence as a browser does. Recipes and their guide only.
- Slice 2 is on `main` (#958): each authorised connect writes one holder row naming the process
  that holds its socket generation, and each authorised disconnect removes it, both as statements
  on the transaction AppInbox hands to the service; no presence behaviour changes. #967 fixed its
  holder test, which had failed about four runs in five.
- Slice 3 is two pull requests. Pull request A, #975, is on `main`: a lease read that tells a
  `live`, `lapsing`, `lapsed` or `absent` holder in one statement, a walk over the holders that
  have records, the pure computation of a lost process's closes, and close identities that name
  their reason, so a survivor's close and a clean close of one generation are two AppInbox entries.
  By the ruling "Already closed = no-op (Recommended)", a close that finds its generation already
  ended completes as a no-op inside AppInbox. No behaviour change; it says "Writes outside AppInbox:
  none added or changed". Pull request B, #987, builds the survivor: a 5 s poll, the fence on a
  process that missed its own lease, retirement behind the reap, the three-instance PostgreSQL test
  and the recipes. The maintainer ruled its two questions on 2026-11-29. Q-B, a lost server's close
  of a session whose login is gone: "Yes, close it anyway (Recommended)"; the client disconnect
  stops requiring a live login, as the room cleanup already does, and still checks the facts
  verified when the socket connected; only that AppInbox command's validation changes, and nothing
  writes outside AppInbox. Q-A, a connect the dying server accepted but never upgraded: "Keep 90 s,
  add a clause (Recommended)"; the constants stay, and slice 4's contract gains a clause that such a
  connect ends within 90 s plus one close. #987's body states its acceptance as met in local
  runs: three instances on PostgreSQL, one disposed without closing, each of its generations ended
  once as `server-lost`, dated at the lapse; a session that reconnected elsewhere stays present; at
  200 sessions the last close lands 5.2 to 5.5 s after the lapse; recipe 7.1's second step and the
  new 7.3 green, the cluster profile 20 of 20 on three runs. Its further rulings are in section 8
  (R3). Its body names as follow-up the close throughput at scale: one lost server's 1,000 sockets
  in one workspace took 87 s from lapse to last close locally. #1010, on `main`, measured the cost
  in each disconnect's principal audience read, a full snapshot of every room the principal is
  in, and not in the cleanup's exclusion key. By five maintainer rulings of 2026-11-30 it narrows
  that read, and the three-instance proof closes 1,000 lost sockets in 26.1 to 29.6 s locally and
  50.5 s on CI, asserting under 60 s in CI.
- Slice 4 is on `main` (#1004): the suspended server's fence on its own clock (the ruling of
  2026-11-29 in section 8), the recipe `api-v1-cluster-suspended-server-fenced`, the lone restart
  pinned on PostgreSQL with no product change, and the contract's words. It closes R3.

Acceptance: `api-v1-cluster-subscriber-instance-loss` reads `complete` after the bound and no
longer expects the lost session; a recipe that kills a process reads every session it held
gone from the roster within 90 s and ended once; a recipe that suspends a server past its
lease reads it fenced and its clients present again elsewhere; the gates the changed path
selects are green with no constant touched.

**Beside them**, started the same day because they meet other files: the documents, which are
done (#950); from queue item 1, the server test of a granted publication to more than 256
subscribed sessions, now on `main` (#949), and the call-time refusal witness, on `main` too
(#952), neither of which needed a ruling; and
seeded loss, the first pull request of queue item 4, on `main` (#953).

Started beside them since, each by a ruling: the `rtc` leg's recipe (#966) and the defect it
found (R20, #965), with the lane wait after a failed cell (#980) and its ledger note (#989); the
WS server's caps (S7, slices 1 to 4, #964, #978, #994 and #1008); and the AppInbox guard,
exceptions and second path (A10: #959, #962, #971, #973, #981, #982, #983, #986, #988 and #993;
the `end` measured and ruled since, #1232).

### What remains of ordered room sends under load

The former Slice 2 (R1). It is not one of the next two slices. Its levers waited on decision 18,
which the maintainer ruled on 2026-11-27 is taken together with the edge-order plan's ruling 6,
after that plan's slice 6. Both were done (#957, #947), and decision 18 was ruled on 2026-11-29:
"No: limit plus refusal (Recommended)" (section 8). No lever is built. A fast ordered stream uses
edge order. The refusal and the limits page's entry are built in #1002: a browser session refuses
a hop-ordered send past 2 a second, burst 2, per track, on every carrier, and
`docs/rallar-alm-limits.md` states the ceiling measured on `main`. #1002 merged on 2026-12-03 and R1 is
closed (queue item 21).

What follows is the record the ruling was made on.

The slice began with a run of the reference set of #927 on a tree that holds #885. That ran, at
#885's head `29e4c50c` merged with `main` `430e94f7` (section 4), and the maintainer declined a
rerun on #885's later heads and on `main` as merged (2026-11-27). Of the slice's three levers
#885 built lever B, the fresh attempts (D784), and restated the tests that injected one conflict
to reach `pending-admission`: 55 cases turned red when it was prototyped, and none was deleted
or weakened (#885). #885 also built what the slice did not name, the hand-on and its bound (D785,
D786).

The slice's acceptance, line by line. Every "met" on a line about the cell is at that
head, which predates the hand-on; the two gate lines are of #885's last head. None is on `main`
as merged.

- _At +5 ms nominal the five-publisher shape writes 2,800 of 2,800 copies in order and completes
  200 of 200 receipts in three runs of three, with the stand-in and without._ Met: three of three
  with the stand-in, three of three without, and one of one each way at a pool of 10.
- _The median from due time to first write is under 1 s over the expected copies._ Not published
  for that set. Its median from offer to complete receipt was 799 to 976 ms. In the one run of the
  cell on #885's build with the hand-on the first write was 0.22 s after the due time at p50 (n is
  1).
- _No send the server admitted ends `first-hop-exhausted`._ Met in the twelve five-publisher runs.
  No count is published for the six one-publisher runs.
- _One track at 10 sends a second does not stall, or its ceiling is stated as a limit with a typed
  refusal._ Not met. At +5 ms it wrote 70 of 2,800 copies, and with no latency added it kept up in
  one run of three. #885 states a ceiling in its documents, about 3 messages a second at +5 ms in
  its own harness. Nothing refuses a faster track with a typed value.
- _No send is handed off more than once in the cell._ Met in the twelve five-publisher runs. Not
  published for the six one-publisher runs.
- _The four lane families are green on three carriers._ Not read as such. On #885's last head the
  smoke scope passed on three carriers in the gate, and the full-scope observation read four of
  five legs green, with the `rtc` three-agent leg red (checked; section 4).
- _The medium-scale gate is green with no constant touched._ Met on #885: 2,842 passed and none
  failed in its gates, the gate's job was green on its last head (checked), and none of the gate's
  recipe, workflow or test files is in its commit (checked in `4caa19b`).

What is left of it, after decision 18:

- **The ceiling and its refusal.** The acceptance line on one track at 10 sends a second closes by
  its second branch: the ceiling stated as a limit with a typed refusal. Queue item 21 holds it.
- **One fast track, not repaired.** At 5 and at 10 sends a second at +5 ms it does not keep up on
  either tree. At 10 a second with no latency added, #885's tree at `29e4c50c` wrote fewer copies
  than `main` in two runs of three, against one run on `main`; the cause is not established, and
  that head predates the hand-on. By decision 18 such a track is not a 1.0 mode.
- **No reading on `main` as merged.** No ordered send and no unordered send of the cell is
  measured there. The ruling did not take the option to measure `main` first, so no rerun is
  planned.
- **The levers, not built by ruling.** Lever A: write a track's delivery-progress row only when it is new,
  moves, or is short of life. It needs the browser's delivered-marker index fed from each
  committed ordering snapshot first, or the marker cap evicts a live track, and D784 adds that
  the prototype's guard needs a visit-once walk. The third lever: a due RETRY row does not wait
  behind every NEW row; D784 tried reading due retried rows with the new ones and read 2 of 100
  on one track, with frames read twice. And #885's own list: admitting one track's arrivals in
  turn; a bound on hand-ons per track per batch; releasing a row when its claim ends; a head
  read when a hand-on stops at the page; carrying the readiness read's surface into a handed-on
  delivery. The backlog holds what is known of each ("What stays of the limit of one ordered
  track"). Decision 18 did not take the option that made them 1.0 work.

**Where edge order meets this work (#914, #925; the plan finished with #972).** The edge-order
plan built edge order: one sender's messages kept in order by Rallar Web at the two ends, over the
unordered path. Its slices 1 to 7 and the director's follow-up are on `main` (#916, #929, #915,
#947, #960, #961), and its rulings 1 to 16 are made; #972 deleted the plan as finished. Its first
consumer is the game director's event stream (#947, #961). It called today's `orderingKey` mode
hop order and put hop order's future to its ruling 6, which the maintainer ruled on 2026-11-28:
keep it as it is; nothing is removed (#957). The work above is the hop-order work and stays in
this plan. The two meet in three places:

- Both followed #885, which is on `main`. Edge order rides the unordered path. The cell's
  unordered reference set on `main` before #885 wrote every copy in all sixteen runs, and at
  +5 ms a receipt completed about 30 s after its offer at the median (its README). On #885's
  tree at `a2407688` the same sixteen shapes wrote every copy once and completed every receipt,
  at a median of 0.64 to 0.76 s at +5 ms (#885, comment of 2026-11-27; R19).
- Two harnesses through the WS server on PostgreSQL are on `main` now: the room-send cell with
  either ordering (#927, #932), and that plan's manual suite, which stamps and sorts with the
  product's edge-order code (#915, `npm run perf:alm:edge-order-room-sends`). #932 says their
  figures are not comparable: the suite uses a test fixture's outbox fan-out and an in-memory
  bus, and the cell the real router's live path over PostgreSQL NOTIFY. The suite's table is of
  #885's head `8dece84` on 2026-11-26: one sender at 10 a second at +5 ms completed 200 of 200
  and handed over 2,800 of 2,800 before the deadline in three runs, with a sorted p95 of 445 to
  497 ms. The suite ran again on `main` on 2026-11-27 on a quiet machine (#946): unordered
  receipted sends sorted at the receiver kept up at 5 and at 10 a second from one sender and for
  five senders at 2 a second, at +0 and +5 ms, and fell behind at 30 a second at +5 ms
  (`plans/backlog.md`, the hop-order entry). A read there is the instance's write to a socket,
  with no browser.
- One of ruling 6's choices refused a browser send with `orderingKey`, which would have removed
  the stall R1 started from. Ruling 6 kept hop order as it is, so that choice is gone: a fast
  ordered track was either 1.0 work, the levers above, or a ceiling stated as a limit with a typed
  refusal. Decision 18 chose the ceiling and the refusal, and a fast ordered stream uses edge order.
  The live-path repair's ruling M8 made hop order on an
  undeclared topic a stated limit, to be decided with ruling 6; that limit stands (R16).

### The AppInbox review (A10)

Two entries, because they have different deadlines. The maintainer ruled both on 2026-11-27: all
the guard's measures are built now, in one pull request that confirms no exception, and the
AppInbox-backed count is measured before the revisit.

- **The explicitness rule and the direct-write guard (A10, first half).** Done (#959): the
  explicitness rule in `AGENTS.md`, `CLAUDE.md` and the doctrine, the template line, the registry
  with its governance-gate check `npm run check:direct-writes`, CODEOWNERS as a record, and the
  behavioural scenario, each text shown to the maintainer and approved word for word on
  2026-11-28; it confirmed nothing. #962 kept the check green on `main`. The presence slices held
  against it: slice 2 (#958) and slice 3's pull request A (#975) each say, in the rule's words,
  that they add no write outside AppInbox.
- **The AppInbox revisit (A10, second half).** In progress. The receipt record's confirmation row
  was ruled on 2026-11-28 without the full measurement, on a static review and the AppInbox ACK
  pilot's figures: a written exception, `approved` since #973. The parked incoming message is a
  second written exception, `approved` since #988 met P5 and P6. On 2026-11-29 the maintainer ruled
  the older stores, question 1: "A second write path (Recommended)", and, asked again with all five
  options, "(d) Keep them, as a named second mutation path in the doctrine with written
  requirements, a registry, a contract test and a guard"; the misses, questions 4 to 9; question 10,
  "Both are incoming"; and the ledger, "In the registry, checked (Recommended)" (A10 quotes each,
  and the difference between this plan's record and the review's on questions 4, 7, 8 and 9, settled
  by the ruling "My answers here stand (Recommended)"). The path is written as "the transport
  admission path" (#986), the row lock is reviewed and kept (#981), and question 6's two steps are
  kept with their invariant (#983). The record's `open` followed question 1's answer until it was ruled on
  2026-12-23 (D1214). The `end` is ruled (D1147). Still owed: the rest of
  the work the rulings create, queue items 17 and 18 (the ledger, item 14, is built in #1123).
  Before criterion 8 is marked, and before any
  pull request that builds on the receipt record's storage.

### The queue after the two slices

Outcome-shaped, in the order proposed at the first reading; the merges changed no order. Four items
are gone: the documents and the completion-criteria marks are done (#950, closing A6 and A2), the
three verdict fixes S3, T2 and T3 are on `main` (#937 and #943, #939, #930), and the torn read and
the crashed server's presence are the next two slices above. Each remaining item says what unblocks
it and which files it meets. Any item that changes browser code also meets the two bundle budgets:
`browser/rallar.ts` measured 339.08 of 340 KiB and the headless agent 441.70 of 442, as #1008
measured them with its change (P9). Items 10 to 12 are added by the rulings of 2026-11-27 and
2026-11-28; of the three designs they order, the maintainer put the caps first (item 10). Items 13
to 20 are added by the rulings of the afternoon of 2026-11-29 (A10, R20 to R22): the second write
path's requirements and its ledger, four fix slices, each designed first, and two follow-up
reviews. R21 and R22, item 13 at the earlier reading that day, are items 15 and 16, Blockers since
the later ruling that 1.0 waits for both. Item 21, the ceiling and the typed refusal of a fast
ordered track, is added by decision 18, and the re-admission of a live message id joins item 10;
both were ruled the same afternoon. By the evening of 2026-11-29 items 13, 19 and 20 are done
(#986, #981, #983), and the ruling "Fold into the R1b slice (Recommended)" adds to item 18 the
design of why control replays lose their version fence. #988, merged since, measured
`browser/rallar.ts` at 339.06 KiB and raised its budget to 340 (P9). Item 22, a relay that
leaves, is added by the membership-churn rulings that evening (P1). By 2026-12-02 items 15 and 16
are done (#990 and #997, #984), item 12's first fix is on `main` (#992), and items 1, 2, 5, 10,
18 and 21 each have an open pull request (section 4); item 22 is done (#1011, on `main` since
2026-12-03). Items 23 to 35 are added by the triage
of 2026-12-02 of the leftovers this plan did not track, and by the maintainer's rulings that day
(section 8); the same triage joined further leftovers to items 1, 2, 4, 5, 7, 9, 10, 11 and 18,
each named at the item's end, and 5.9 says where every leftover went.

The refusal at the call of a room send routed in another room (S3), in flight at the last
reading, is on `main` (#943). It changed `packages/shared-web/browser/messages/` (the sender,
`create-browser-unicast-message.ts` and `validate-browser-rtc-peer-send.ts`), the carrier
matrix and its test, `docs/rallar-api-reference.md`, two READMEs and eight black-box examples,
and added one row to the matrix.

1. **The lane's four intermittents (G2), then start the count (G1), with the matrix's unproven
   proofs (T4).** Decisions 8 and 9 are ruled: build the wait on
   `rallar.browser.group_state.applied` and the stored-cancel diagnostic, two of the four small
   fixes the rulings order; #998 built the first (a re-settle of the room after a change inside a
   cell's body; the cell-start settle of #822 already waited on it) and #999 the second, both on
   `main` since 2026-12-02. The relayed
   gap cells' recipe is fixed (#966); the lane wait after a failed cell for the knock-on is on `main`
   (#980). On its first CI run the unreceipted cell failed at its gap-request wait, not at `send-1`;
   with the wait it has failed on 1 of 3 runs on record, and by the ruling "Fold into the R1b slice
   (Recommended)" its leading candidate is designed in item 18, with no change to its budgets (G2).
   The slow-claim measurement is done (P4): its fix goes to R1b's design (item 18), and the two
   relayed cells stay open until it lands. The unproven proofs that need no product change are
   closed (T4), the last of them, a granted publication to more than 256 subscribed sessions, by a
   server test (#949). The call-time refusal witness is built (#952); it closed no `unproven` proof.
   #998 also takes the cheap step #934 named: the control-server reload model replays
   `repair-exhausted` over `ws` as well as `rtc`. What was left after them (#1028):
   `checkpoint-recovery`'s reload red is the product's, recorded with its cause, its fixes a slice
   of their own; the fallback's reconnect red is the server clock's, whose retries #1028 shortens,
   the entry open until slow runs read it green; the `ws` count met G1, and its promotion, confirmed
   by the maintainer on 2026-12-08, made `ws`'s full scope the Release Gate's `alm-full` lane in a
   pull request of its own (D794). Unblocked by: nothing. Meets:
   `packages/shared-test/rallar-bb-test/conformance/alm/` and
   `packages/tests/shared-test/alm-carrier-matrix.test.ts`, which #943, #949 and #952 also changed.
   Joined on 2026-12-02: G6's `frame-written` diagnostic and the cells that read it, by the ruling
   "Build it, with item 1 (Recommended)", now that #998 and #999 are on `main`, with any bundle
   budget rise put to the maintainer when measured; the lane's fixed users, which carry principal
   state across runs, and about 160 refused room creates a run, removed by having only the
   start-state owner ensure the room; a full-scope cell that witnesses an ordered track's minted
   sequence across a reload; and a cell assertion on congestion episodes, before G1's count starts.
2. **Fallback continuity (T1).** Design first, because R5 needs a protocol change. The acceptance is
   a lane family over `rtc-with-ws-fallback` in which a hand-over mid-stream keeps order, settles
   every receipt, and survives a reload. Closed by #1204. The plan was [`plans/active/alm-fallback-continuity.md`](https://github.com/intact-software-systems/ar-eye-hunter/blob/95b78b32bf6b284719222d53b9bb00bf4cd1ca83/plans/active/alm-fallback-continuity.md), deleted by #1204: its
   design and slice 1 merged in #1006, slices 2 to 4 in #1030, #1114 and #1122, and slice 5 closed
   four of the matrix's unproven proofs (T6 closed the other three, item 3) and brought the documents to
   what is built, `repair-exhausted` over the strategy among them. Ruled on 2026-12-09, each as
   recommended, two more slices were added, and both are built:
   - 5b, "Reproduce, fix first (Recommended)": the red test reproduced the gap for a recipient the
     WS dequeue drops from a handed-over send; the correction ruled on 2026-12-19, "Separate
     'dropped' note (Recommended)" (D1119), is built in #1204;
   - 5c, "Reproduce, build first (Recommended)": a `local-checkpoint` send with a WS fallback that a
     reload resumed hands over; built in #1142.

   The maintainer ruled the two questions slice 5b left open on 2026-12-19, the AppInbox
   confirmation of the report's dropped-position rows and risk 1 (D1119); the rulings of the whole
   item are D876 to D882, D927, D928, D976 to D981, D1048, D1058, D1096, D1119 and RTC2.

   The cancel race joined here on 2026-12-02 is item 40 since 2026-12-09 (a controller ruling, not put to
   the maintainer).
3. **The server-peer send and the left member's send (T5, T6).** T5 is built, as decision 16
   ruled: under `rtc-with-ws-fallback` the send is routed over WS, and the new lane cell is withheld
   from the hosted manifests (T5-1, ruled 2026-12-09). T6 is built in #1173 as T6-1 ruled
   (D1104): the origin refuses a left member's own room send `rejected` `unauthorized`, and the
   left-sender cell runs over the RTC carriers, withheld from the hosted manifests. Unblocked by: nothing. Meets:
   `packages/shared-web/browser/messages/create-browser-unicast-message.ts`, which holds
   `validateBrowserPeerServer` and which #943 changed (T5); the matrix's `left-sender-send` row and
   its test (T6).
4. **The rest of the publication workload family (P1).** In the order ruled on 2026-11-27:
   seeded loss, on `main` (#953), then membership churn (#995), then subscription churn on a
   granted-topic point (#1009), all three on `main`. After them: a
   rate above the publication cadence, reported with its measured lateness before anything is
   gated, as ruled for P12; the clock offset between machines; the games' frame sizes
   measured;
   a hosted manifest whose roles resolve their principals at run time, which also unblocks G4.
   Beside it, run the two approved guidance runs of manifests 07 and 09 (P2). #1031 builds the
   rate, with each boundary's lateness measured, the games' frame sizes with three points that send
   them, and hosted manifest 25, whose principals the materialiser resolves. Left, each needing a
   hosted run: the runner's step that reads each agent's principal, the clock offset between
   machines, and the two guidance runs. Unblocked by:
   nothing. Meets:
   `packages/shared-test/rallar-bb-test/conformance/alm/publication-workload/`,
   `tests/playwright/rallar-black-box/full-stack-publication-workload.spec.ts` and
   `packages/shared-test/rallar-bb-test/docs/alm-publication-workload.md`. #933 changed no
   product behaviour and no browser bundle; outside the test packages it added one file, the
   histogram merge in `packages/shared/measurement/`. Joined on 2026-12-02: the hosted manifest
   step names P3, the baseline's hosted half; and under P2's two guidance runs, the layout-switch
   browser spec, which runs in no gate, is measured on hosted runners and then added to an
   observation workflow (why `check:test-reachability` accepts it is to be explained), the runs'
   plan records are read for which server re-plan path fired (each plan's record names its reason
   since #844), and a browser-level reproduction of the re-plan loss is made.
5. **Sign every ordinary RTC room send (S1, S2)**, as decision 3 ruled, with a phone timing.
   Design first, after the caps design (item 10). Meets: `packages/shared/multicast/publication/`,
   where #939 changed the signed-publication carrier, and the bundle budgets. Done: #1005, merged
   on 2026-12-03, with its rulings and the phone timing; it raises no bundle budget. Joined on 2026-12-02:
   P7's phone sign and verify timing is this item's; and the limit printed that day for a page that
   cannot sign, which gets no RTC room send repaired through a relay, is restated on the limits page.
6. **Topic-policy advertisement (A7).** Done in #1026: the server advertises its topic
   declarations in `/api/config` and the page asks them before each carrier leg, so the three
   strategies give one answer at the send (A7). Its nine choices are confirmed (section 8).
7. **The hosted fault step and the first rung (P1).** Unblocked by: the campaign's go-ahead,
   which decision 13 asks again with the run list and cost once the workload family runs hosted
   and the hosted fault step exists, and the hosted manifest of item 4. Its files are not read for
   this reading. Joined on 2026-12-02, as prerequisites: hosted workers moved off the api host,
   which needed a host secret from the maintainer (dropped for the rung on 2026-12-22, D1144); a check of whether the deployed API returns
   Metered ICE servers (read in the deploy workflow, not settled); how many agents a runner carries;
   and a hosted 15-agent delivery pass, of which none is on record (not checked). Read off its runs
   with a named probe each (P7): the 256 position rows per ordered send, idle CPU, the state-write
   cost of `resource_inbox_due_ix`, the principal row's read shape with the backlog's whole list,
   a claim's walk past expired and spent rows, the admission work per prepared RTC copy, and the
   lost-race outbox write. Whether the flush a hidden page starts finishes on a phone before
   the page is frozen (the QoS plan's H5, P10) is not read: the check by hand of 2026-12-26 did not look at it, and D1223 rules the loss a
   stated limit.
8. **The upgrade rule, the reclaim and the rehearsal (C1, C2, G5).** The rule is written (#1001,
   `docs/rallar-alm-upgrade-rule.md`); what is left is built here. Decision 5 is ruled: no wire
   freeze, a written rule, rehearsed once. Unblocked by: nothing. Its files are not read for this
   reading.
   G5: the local script ran on 2026-12-21 (`npm run rehearse:alm-upgrade`, 8 of 8 checks of the final script on both pairs in Chromium, WebKit and
   Firefox; the upgrade rule's "The rehearsal" holds the record); the hosted row was recorded on
   2026-12-24 (D1116 Q5), which closes G5 (D1133, 2026-12-21).
   C2: slice C2-a builds the reclaim in the ALM opener and the generic IndexedDB opener (ruled
   2026-12-09, C2-Q1 and C2-Q2); C2-b, the real-browser two-page check, is done in #1197 and
   fixed the reclaim's own handle blocking it in WebKit. The lease-end order that waited for the
   reclaim is built (item 23).
9. **A consumer per 1.0 mode (A4)** and the developer guide, limits page and runbook (A5, C3). The
   three documents are written (#1001): `docs/rallar-alm-guide.md`, `docs/rallar-alm-limits.md`
   and `docs/rallar-alm-operations-runbook.md`; the consumers are left.
   Decision 4 named the 1.0 modes. The limits page collects the limits the rulings state (R1's
   ceiling of item 21, R4, R17, R19, P10, P11, T2's three, the caps' and the live-path repair's;
   the live-path repair's and R17's are printed in the WS server README, by #968, #974 and #979),
   and the guide the at-least-once contract (R8). Meets: the two games' apps, and new documents outside `playground/`.
   Joined on 2026-12-02: one mid-round joiner case in `full-stack-propagation.spec.ts`, because no
   browser lane asserts Relic's server-ordered entry (A4).
10. **The WS server's caps and per-sender rate limit (S7).** Slices 1 to 3 are on `main` (#964,
    #978, #994); slice 3 counts what each limit would refuse and refuses nothing, and its local
    peaks and longest keys came back to the maintainer on 2026-11-29. Slice 4 is #1008: the live
    stream key travels as a digest of at most 25 characters ("Hash it in the browser
    (Recommended)"), and the caps contract states the four frame sizes `main` enforces ("Stands;
    trace the sizes (Recommended)"). Next: the refusal of a live message id admitted again under
    another dedup key, whose pin is on branch `claude/alm-caps-readmission-pin` and whose design is
    ruled (#1018 builds the live-id refusal); a sender supersedes only its own streams ("Own streams only (Recommended)"), pinned
    first, its store-write change put to the maintainer in the AppInbox rule's words; then
    enforcement, which #1029 builds on #1018 with sixteen decisions taken overnight on 2026-12-02
    and confirmed by the maintainer on 2026-12-03 (D9 changed). The refusal is built in #1018, a draft, and own-stream supersedence in #1019,
    ready, each with its write put in the AppInbox rule's words and approved; #1019 builds the
    own-streams supersedence, its design ruled on 2026-12-02. R1's ruling 4 (2026-11-29, "A caps
    limit, in caps work (Recommended)") adds one limit to the caps' sender gate: a send rate per
    sender track, its figure configuration (default 2 a second, burst 2), counted first and then
    refused with the caps' one `overloaded` NACK, built after #994; over RTC it stays a stated
    limit. Unblocked by: nothing. Meets: the WS server's socket ingress owner of #978,
    `packages/shared/services/ws-queue-box-server/ingress/ws-queue-box-server-socket-ingress.ts`, which #988 also
    changed, and the shared inbound admission's planning. Joined on 2026-12-02: the WS server's
    memory pair has no budget of its own; when enforcement lands, its bound is stated as a product
    of the enforced per-sender figures and printed then. Amended on 2026-12-08 by item 38 (section
    8, "Put by item 38's design"): the sender's send-rate and send-bytes buckets keep their ruled
    figures and become shared behind a floor per stream (topic and message type), 2 sends a second
    (burst 4) and 16 KiB a second (burst 32 KiB) for at most 16 streams; a session's worst case is
    52 sends and 512 KiB a second. A floor send charges the sender's ledger like any other, so
    its unchanged 1,000 live messages and 4 MiB can be reached sooner. Built by slice A, #1126.
    The per-track rate (S7) is built in #1150: counted first, and over `ws` no lane cell at the
    browser's figure sent a track past it (34 cells, count 0); then refused as `track-rate`, counted
    under `refused.trackRate`, its bucket keyed as the browser keys a track (sender, room and
    ordering key), so an honest client sending one key in two rooms is not refused. Its default is
    the browser's 2 a second with a burst of 4, which absorbs 1 s of delay that bunches one track's
    frames between the browser's charge at offer and the server's judgement at arrival (section 8,
    S7-T3). The lane's API runs it at 1,000 a second, burst 1,000, for the 17 cells that raise the
    browser's own check (section 8, "Put by S7's count, ruled on 2026-12-09"). The memory pair's bound is printed in the
    WS server README ("The memory pair's bound"): per sender session on one instance, 5,784
    messages and 50 MiB of envelopes, and 30,400 exempt signals and 152 MiB a connection; nothing
    bounds the sessions an instance holds.
11. **The two receipt rules of R10 (decision 10).** Built in #1027. Of its two stored-row
    questions, ruled on 2026-12-03, the refused class in the receipt row is approved and built in
    #1035; the other is a stated limit (section 8, "R10,
    2026-12-02"). Unblocked by: nothing. Joined on 2026-12-02
    and not built by #1027: a forwarded hop-end lost on the way, fixed in #1198 (the origin's retry
    sends a completed relay a copy when only its subtree holds a missing recipient, and the relay
    re-forwards the child ACKs it stored, D25, D587), with a narrower limit, printed in the limits page:
    over a bootstrap overlay the retry re-asks the completed relay only once no other hop still
    owes; a first-hop attempt charged with no frame written, printed meanwhile as a limit; and
    a buffered copy acknowledged at admission, where #869 fixed the duplicate `delivered` half and a
    scratch test of 2026-12-22 (#1240) showed the first copy sends no ACK while it is held.
    The hint-dependent repair planner at the default budget (D573) is answered: for numbered gap requests, #1027's two-route case puts
    one request under one attempt identity with a changed copy and charges it once, through four
    numbers and the fifth's `repair-exhausted`, since a number the requester's count covers is
    free, and a second case pins two members on their own budgets at the default of 4; for an un-numbered
    `retransmit` request, #1178 (T17, D1107) charges its attempt once whatever copy a hint run again
    across a layout change re-plans, and, as the maintainer ruled, sends a frame on each reporting
    route and caps only a hint's re-plans, at its first claim's copies and one rerun's
    (`rtc-two-route-repair-charge.test.ts`). One limit is stated, as the maintainer ruled on
    2026-12-12 ("State it as a limit"), and pinned by a case of that test: the cap counts a hint's
    claims, so a route whose hint's first two claims failed before they dispatched loses its copy
    when another route's hint has already sent, until the receiver's next numbered request, up to
    1.5, 3 or 6 s later (1, 2 or 4 s, stretched by up to 1.5); a route capped at request 4 gets no
    further request.
12. **The small ruled fixes.** The fix for a grant holder the room authority does not admit
    reading `acknowledged` with zero recipients, test first, in a pull request of its own, and
    T2's other three stated as limits: #992 (T2), on `main`;
    with the two of item 1 and T5 of item 3, the four small fixes the rulings of 2026-11-27 order,
    which start as the open branches merge (ruled 2026-11-28). The two of item 1 are #998 and #999,
    on `main` since 2026-12-02; T5 of item 3 is built. Unblocked by: nothing.
13. **The second write path's written requirements (A10).** Done (#986). Question 1 is ruled: the
    older ALM transport stores' direct writes are a named second mutation path in the doctrine, with
    written requirements, the registry, a contract test and the guard. The path is "the transport
    admission path" in
    `.agents/skills/rallar-code-writing/references/convergent-service-writing.md`, with eight
    requirements, the two admission stores `approved` on it, a contract test on memory and
    PostgreSQL, and the guard extended to every caller of a write method of `ALWorkQueuePort`. It
    states question 6's two steps as ruled and questions 4, 7, 8 and 9 as open, "each a question of
    the review that the maintainer has not answered", where this item had expected question 4's
    in-call retry loops to be written in as allowed. Whether question 10's writes join the path was
    not stated in that section, and the review on `main` showed question 10 unanswered. Both were
    the difference A10 records, and the maintainer settled it on the evening of 2026-11-29:
    "My answers here stand (Recommended)". The review and the doctrine now record the answers:
    questions 4, 7, 8 and 9 as ruled requirements of the path, and question 10's notice and socket
    opening as incoming.
14. **The ledger in the registry (A10).** Done (#1123). Each approved store in
    `docs/app-inbox-direct-write-registry.md` holds a `departures` list, as ruled: each entry with
    the doctrine rule it departs from quoted word for word, the code, the evidence, the pinning
    tests, the maintainer's quoted answer, an end trigger and "not a precedent". Ten entries, one
    per departure that exists today: the in-call retries (question 4), one authorization per call
    (7), insert-if-absent (8) and results from stored rows (9) under both stores; the intermediate
    work row (6) under `alm-inbound-admission` only, since question 6's other path is the receipt
    record, which is under review and records none; and the row lock (5) under
    `alm-outbound-admission` only, since only its dequeue commit holds a claimed row. The parked
    control is inside the insert-if-absent entries, not a known gap: #1003 refuses a differing
    control under its key. Two pinning tests were new (one authorization per call, inbound; the
    inbound work row before dispatch), and the row-lock proof gates on its `describe` so that the
    check can resolve it. `check:direct-writes` now fails, before any analysis, when an entry
    names no code or no test, when its code no longer declares the symbol it names, when its test
    is gone or renamed, or when its rule is not in the doctrine. No write changed: against
    `origin/main` the check reports `+0 -0 ~2`, the two stores whose entries gained the list.
15. **A unicast outside a room to an addressee on another server (R21), a Blocker. Done: #990,
    #997.** Ruled "Fix
    it in its own slice (Recommended)": a cross-server path as room messages have; then "Yes: both
    are Blockers (Recommended)"; and, asked again by mistake, "Reproduce, then fix now
    (Recommended)". Started now: first a cluster recipe on the three-server profile, which
    touches no router file and is on `main` (#985, `api-v1-cluster-room-less-unicast`, written to
    pass on today's behaviour and turned by the fix); then a design of the fix, put to the maintainer with
    its questions; any
    write outside AppInbox it needs is asked separately with an AppInbox option. The design is
    ruled (section 8, "R21's design"): the router's live notice carries the unicast, as a room
    unicast travels; the server's handlers and proxy rules are handed it; a unicast that asks a
    receiver receipt gets a receipt of one, whose widened direct write is approved under the same
    review. Two pull requests after live-path part B-2 (#977), which changes the same router
    folder: delivery first, which turns the recipe and adds the 8,000-byte case beside R22's; then
    the receipt. Unblocked by: #977. Meets: the cluster recipes of the three-server
    profile first; then what R21's note names, the inbound plan's forward to the addressee's
    socket, the router's live publication and api-v1's target resolver; the rest is the design's
    to name. Delivery is fixed by the first pull request (#990); the receipt of one by the second.
    The second pull request is #997. Both are on `main`, so R21 is closed.
16. **A room unicast of 8,000 bytes or more (R22), a Blocker. Done: #984.** Ruled "Fix it in its own slice
    (Recommended)"; then "Yes: both are Blockers (Recommended)"; and, asked again by mistake,
    "Design the fix now (Recommended)", which starts the design now and not after part B. First a
    red test, then a design that carries a large peer notice as a key, as a broad audience already
    travels, put to the maintainer with its questions; any write outside AppInbox is asked
    separately with an AppInbox option. The build lands after part B-2 (#977), which changes the
    same live path. Built in #984: the pins, the room unicast fix, the fragments for a publication
    with no stored row, local first for a server reply, the cluster recipe, the README's limits and
    the gates (R22).
17. **The `deliveredLocally` correction (R20's four cases).** Ruled "Fix it on the second path":
    the owner row's `deliveredLocally` is rewritten in the same direct transaction that completes
    the message without a delivery, written as part of the second write path (item 13). It widens
    the inbound store's direct write by one field, so its pull request says so in the rule's
    words. Design first. Unblocked by: its design. Meets: `packages/shared/alm/inbound/`, and the
    API reference's Limits paragraph, which named the four cases until #1132. Designed on 2026-12-08 in
    two slices (a third, slice C, followed slice A's review), and its five questions ruled the same day (section 8, "Put by item 17's design").
    Slice B, the window before the release, built and merged in #1125: a retried copy is answered nothing,
    and its carrier recorded on the slot, while the slot of its held copy is still stored, and the
    release answers every recorded carrier if it delivers. A copy between the release's commit and
    its completion waits for a retry after the completion, and by the ruling "Narrow the guard
    (Recommended)" of 2026-12-08 its record no longer makes the completion lose: the completion's
    guard leaves the slot's recorded pairs out. Slice A, the owner-row write, built and merged in #1132 after
    the rulings of 2026-12-08 ("Approve, in store entry (Recommended)", recorded word for word in
    the store's registry entry): a held message that ends without a delivery, replaced by a newer
    message of its key, completed undelivered, or released to nothing, has its owner row read
    `deliveredLocally: false` in the commit that ends it, and a later copy is answered
    `subtree-complete-not-subscribed` by a frozen recipient or the unicast addressee. The field is
    required; a row without it fails to decode. Slice C, built in #1138, fixes the track stall
    slice A's review found, the same on `main`: once the gap closed, the release of the held slot a
    newer message of its key deleted found no slot and ended `NON_RETRYABLE`, the track stayed
    below the deleted sequence, and the newer message was never delivered and was sent
    `resync-required`. #1138's first review found the stall also when the copy between the two
    messages arrived after the newer one, and when the deleted slot had already been released or
    admitted in order. A newer message now replaces a slot of its key only when that slot is held
    (no delivery row owns it) and the copy that waits on it is already stored or is the newer
    message itself; otherwise both are delivered in order. The commit that deletes the held slot
    rewrites each slot of the track that waited on it, the newer message's own included, to wait on
    what the deleted slot waited on, as an omission waits on its prior, and the gap-closing
    admission writes no release row for a deleted sequence a stored slot steps over. #1138's
    second review found the stall, silent, on a track whose record skips sequences for the
    receiver, where the deleted slot's own prior is below the sequence just under it: the copy
    that closes the gap now releases a rewritten slot through the prior the rewrite set, and the
    track lets go of the deleted sequence the release steps over. #1138's third review found the
    same stall where the bounded hold ends the gap, and a second stall the second fix added, where
    a stored copy below the deleted sequence carries the position onto it. One owner now states
    where a buffered copy is released, for the admission's release and the bounded hold alike: at
    its record's prior and at the prior its slot's observation waits on, so a rewritten slot is
    released at either. #1138's fourth review found the stall, still silent, where two or more
    deleted slots form a chain whose lowest is the sequence just above the copy that closes the
    gap: the next-sequence rule carries the position onto a deleted sequence the rewritten slot
    names nowhere. The owner now also offers a copy at each buffered sequence between the prior it
    waits on and the copy whose slot is gone, read from the track's snapshot. #1138's fifth
    review found that such a slot, released above a stored copy that names the same prior with a
    sequence between them, was ready for delivery at once with that copy: when the copy's delivery
    was handed back once, the slot was delivered ahead of it and the copy's row then read
    completed with no dispatch. A delivery whose own predecessor completed now also waits on a
    delivery still owed between the progress and its sequence, in the one readiness read. The
    stall of two held WS-leg copies that name one carrier prior, the same on `main`, is not fixed
    here: it follows from the origin's carrier-prior walk and is its own item, R26 (#1176). On a
    record that contradicts itself, which no consistent sender writes to a session, the
    let-go can step over a stored held slot, which then waits to expire undelivered where `main`
    stops the track with `ALAdmissionCorruptionError`. The rewrite of another message's
    slot was asked on 2026-12-09, in the rule's words, and ruled "Approve, in store entry
    (Recommended)"; the question and its options are recorded word for word in the store's
    registry entry. The gap-closing commit writes one release row fewer; no new row kind, write
    call or transaction.
18. **The parked control's two gaps (R1b).** Ruled "Fix both in their own slice (Recommended)": a
    differing control is refused with a NACK instead of dropped, and permission is checked again on
    each replay. Design first; any write outside AppInbox is asked separately with an AppInbox
    option. By the ruling of the evening of 2026-11-29, "Fold into the R1b slice (Recommended)", the
    slice also designs why control replays lose their version fence and queue behind claims, the
    leading candidate for `relayed-unreceipted-gap-renewal`'s failure on a slow store (G2), and
    brings it with its questions. No change is made to that cell's budgets. Its design also takes
    the slow-claim measurement (P4): the origin's direct control admission races the durable batch
    and is mostly parked and run again; ruled 2026-11-30, "In R1b's design (Recommended)". #1003
    built the parked control's part: a differing control is refused with an `identity-conflict`
    NACK, sent live only; each replay checks permission again; expedited replays run oldest first
    (F1); and a peer control gets up to three in-call commit attempts (F2). On three full-scope lane
    runs F2 cut the parked controls and the claims run twice, but both relayed gap cells still
    failed on the slow runners: the direct admission's wait behind the durable batch on the shared
    database is not changed by #1003, so the cells stay open in the flake ledger. Ruled 2026-12-02,
    "Own PR, started now (Recommended)": P4's fix is designed, ruled and built in the next pull
    request, and the relayed gap cells stay intermittent until it lands. Joined on 2026-12-02: a
    control whose commit conflicts, once its expedited runs lose, replays on the generic backoff of
    up to 16 s against a receipt budget of three 2 s windows (D670); #1003's probe read 7 to 15 s
    from arrival to commit on slow backends, a cause not traced to the backoff. #1025 built P4: while
    a lane's batch runs, an arriving control is admitted by the batch between its claims, in
    memory, a page at a time, each waiting at most 3 s behind one batch step. On three full-scope
    lane runs parked controls fell to 1, 1 and 8 a run and no claim ran twice, but on the one slow
    runner (70.06 ms/op) both relayed gap cells still failed at their gap-request waits, with a
    27.1 s durable batch: the cells stay open in the flake ledger. Read again on 2026-12-19 with #1199's
    diagnostics (`plans/active/alm-gap-cells-evidence.md`): the gap requests now wait in the batch's turn queue, one
    admission after another while a durable batch runs, each costing seconds on a slow page; losses on the message's version fence are 0 to 6
    per window in red and green alike, and the sender's fence is not the mechanism. The fix is its own slice, not yet designed;
    the sender work toward it (#1211, #1215) is paused by D1129.
19. **A review of the row lock on claimed queue rows (A10, question 5).** Done (#981). As the
    maintainer asked: "review that it is actually the right choice and not just an agent that did
    something without checking around". The review found the lock correct and kept it, recorded it
    under the doctrine's five requirements in "Row locks" of
    `packages/shared-server/docs/persistence-and-replay.md`, and pinned it on real PostgreSQL. How
    often the race it closes occurs is not measured, by the maintainer's choice, "Note it, measure
    later"; the review on `main` writes the measurement down (#982).
20. **A review of one transaction (A10, question 6).** Done (#983). As the maintainer asked: "review
    if one transaction is beneficial", for the receipt record's `AL_RECEIPT_ENDED` work row before
    the terminal receipt's `WS_OUTBOX` row, and the inbound path's like shape. After it the
    maintainer answered "Keep two steps (Recommended)" for each. #983 adds the invariant of one
    terminal `WS_OUTBOX` row or one counted loss per ended head, its test and three memory counts;
    the review on `main` records, at +5 ms, a p50 of 86.1 to 91.0 ms from the ended row's commit to
    the outbox row's for unordered sends.
21. **The ceiling of one ordered track and its typed refusal (R1, decision 18).** Ruled "No: limit
    plus refusal (Recommended)": the ceiling is stated in the limits page, a faster ordered track is
    refused with a typed value, and a fast ordered stream uses edge order. No lever is built. Built
    in #1002, by its rulings 1 to 8 (section 8): the browser refuses a hop-ordered send past 2 a
    second, burst 2, per track, at its first admission, on every carrier, with `rejected`
    `{ kind: 'refused', reason: 'capacity', limit: 'ordered-track-rate' }` and no sequence taken;
    `readUsage().orderedTrackRate` states the figures; `docs/rallar-alm-limits.md` ("Ordering")
    states the ceiling measured on `main` as merged, about 2 a second at +5 ms; the lane cell
    `ordered-track-rate` proves it on `ws`, `rtc` and `rtc-with-ws-fallback`. #1002 merged on
    2026-12-03 and R1 is closed. A client that skips the browser's check is bounded by a per-track rate in the caps
    (item 10, ruling 4), built in #1150.
22. **A relay that leaves (P1), design first. Done: #1011.** Ruled on 2026-11-29: "Record it, queue a fix
    design (Recommended)", then "Keep the gate; red is the witness (Recommended)". Over `rtc`, a
    room member that relays live frames and leaves closes its lanes at once, and the members below
    it get no live frame until the next layout is accepted, about 0.8 to 1.6 s in the local
    `six-agent-churn` runs; make-before-break covers a planned re-plan, not a leave, and a live
    frame is not sent again. The point's gate is kept and fails when the gap costs a stable
    subscriber more than 4 of its 90 frames. The fix's acceptance is that point passing with no
    frame lost behind a churner. Unblocked by: nothing. Meets: the RTC routing in
    `packages/shared/multicast/room-authority/` and the browser overlay, and the bundle budgets
    (P9); the design names the rest. Built in #1011, on `main` at `b4ed2cb53` since 2026-12-03: a
    relay's `rooms.leave` drains first, by eight rulings, each the recommended option; in eight local
    `six-agent-churn` runs no stable subscriber behind a leaving churner lost a frame.
    - **Rulings.** Eight, asked one at a time in #1011, recommended option first. The answers, word
      for word: 1, "O1 drain, then leave (Recommended)"; 2, "At the drain's end (Recommended)"; 3,
      "Half the overlap (Recommended)"; 4, "Presence session state (Recommended)"; 5, "State it as a
      1.0 limit (Recommended)"; 6, "Drain passes the hold (Recommended)"; 7, "Switch waits for the
      drain (Recommended)"; 8, "Only a relay may drain (Recommended)". On 2026-11-30: 1, O1, drain then leave; 2, `rooms.leave` resolves at the drain's
      end; 3, the relay keeps relaying for half the overlap; 4, the mark is a presence session
      state; 5, a relay that unloads or crashes is a stated 1.0 limit; 6, a drain passes a
      commanded room's hold. On 2026-12-02: 7, a room switch waits for the drain; 8, only a relay
      may drain.
    - **Build.** In #1011: a relay's `rooms.leave` drains first, the server marks only a relay, the
      planner leaves a draining session out, and the limits page states what remains. Accepted on
      2026-12-02: eight local `six-agent-churn` runs over `rtc` in a row from `1d61f0de8` passed. In
      five of them a stable subscriber sat behind a leaving churner, and none lost a frame. The
      figures are in `packages/shared-test/rallar-bb-test/docs/alm-publication-workload.md`.
23. **Queue claim and lease recovery (P8).** Ruled on 2026-12-02: "Queue the fix (Recommended)".
    Read on `main`: no queue store orders RESERVED rows by lease end, so past a page of them a
    lapsed lease is advertised up to 10 s late, and on IndexedDB the timeout sweep reads only 64
    reserved rows per type; a claim reads past expired and spent rows with no bound; the dequeue
    circuit still claims the rows it has gated; and the timeout sweep is starved under a backlog.
    P8 joins it: the in-memory queue sorts its whole map on each due probe, and a due-ordered index
    in `in-memory-queue-work-index.ts` replaces the sort.
    - **Built in #1046.** (1) IndexedDB: the timeout and finalization sweeps read a type's reserved
      rows on in pages, so a lapsed or spent lease behind 64 live ones is recovered; memory and
      PostgreSQL found it already. (2) Memory and IndexedDB: a due claim and a `due` page of NEW or
      RETRY rows read past at most 256 expired rows of a type and status. The claim removes the
      rows it read and takes only rows due at or before the earliest row it stopped at; the page
      names that row's due instant, and the readiness scan takes it as a ready time. PostgreSQL's
      statements are unchanged: they leave expired rows out, and the eviction deletes them every
      15 s. (3) Every store: a claim leaves out the work types the open dequeue circuit holds.
      (4) Every store: a quarter of each claim, at least one row, goes to lapsed leases first, and
      the share they do not use returns to pending work. (5) Memory: the work index keeps each type
      and status's due order in the immutable ordered tree of `packages/shared/ordered-tree/`, and
      the whole-map due sort is gone; the creation-order claim and the fairness claim still filter
      the map, and no ALM lane makes either.
    - **Ruled on 2026-12-05.** The bound counts expired rows only: a row whose attempts are spent
      is read past by a claim without a count on every store, and no writer leaves a pending row
      spent. A claim at its bound takes the rows due at or before the row it stopped at. The
      sweep's share is a quarter of the claim, read first. The ordered tree is a shared library.
    - **The claim read's cost.** Memory, measured at 20,000 rows with 2,000 pending: a claim of 16
      rows 0.5 ms and a claim that takes nothing 0.003 ms (P8 has the figures before). IndexedDB,
      not measured: a claim reads the rows it counts and at most 256 expired rows of each type and
      status. PostgreSQL, not measured: the first rung (item 7, P7).
    - **The lease-end order, after C2's reclaim (item 8, built by C2-a).** A `due` page of RESERVED
      rows reads them by reservation start on every store, and the readiness scan reads its reserved
      page so, not by key: an owner's leases are one length, so the page holds the leases that end
      first, and a lapsed lease past a page of reserved rows is advertised at once, not up to 10 s
      late. Memory: the work index places a reserved row at its start in the ordered tree. IndexedDB:
      a new index, `by-type-status-start-key`, over a field only a reserved row carries; the ALM
      schema id is bumped to `rallar-alm-2026-12-lease-order`, so the reclaim empties a database of
      the old schema at its first open. PostgreSQL: the page orders by `start_ts` in the order of the
      existing `resource_inbox_reserved_timeout_ix`, so no migration. The timeout sweeps are
      unchanged: each already reaches a lapsed lease behind live ones (#1046). The backlog's three
      IndexedDB due-order differences moved into `resource-inbox-claim-order.ts`.
    - **Left open, as under key order.** A reserved page made only of rows whose own sweep is
      closed (the finalization sweep for rows that have spent their attempts, the timeout sweep for
      rows with attempts left) is read but not advertised, so it still hides a lapsed lease whose
      sweep is open, until the closed window opens, up to one lease late
      (`read-al-work-ready-at.ts`; stated in `docs/rallar-alm-limits.md`). Pre-existing; no change
      without a red test.

    Unblocked by: nothing. Meets: `packages/shared/alm/work/`
    (`al-work-queue-port.ts`, `read-al-work-ready-at.ts`), the three queue stores under
    `packages/shared/queuebox/` and `packages/shared-server/queuebox/postgres/`,
    `packages/shared/ordered-tree/`, and the bundle budgets. No database write on an incoming path
    changes.
24. **The sender's version fence.** Ruled on 2026-12-02: "Queue it after #1003 (Recommended)".
    Several outbound commits take the sender's version fence although they touch one message's
    rows only. The item fences a commit on its sender only when its decision read a row the
    sender's messages share, D780's rule, for the message end, each ACK window, the first-hop
    wait's commits, a repair hint's follow-up and the not-yet-in-sync retry schedule; a stray
    `nack-retry` after an end goes with the same lever. The message end and the retry schedule were
    read in code; the other three commits are the backlog's statement. Unblocked by: #1003 merging,
    which rewrites the same file. It changes which fence rows commits on incoming control paths
    write in the approved `alm-outbound-admission` store, so before any code the question "This
    writes outside AppInbox" is put to the maintainer in the rule's words; it is not decided here.
    Meets: `packages/shared/alm/outbound/message-end/`,
    `packages/shared/alm/outbound/control/al-outbound-control-admission.ts` and the first-hop wait. Since #1200 (D1111) the
    not-yet-in-sync retry commits in the NACK's own admission, so the separate retry-schedule commit and its sender
    fence are gone. Read on 2026-12-19 against the relayed gap cells (`plans/active/alm-gap-cells-evidence.md`): the
    sender fence lost a commit in 2 of 40 hold windows, once each; in one red it put 1.5 s on the path ahead of the
    missing request, and whether that decided the cell is not shown. Item 24 is not their mechanism; it stays a
    narrowing of which commits fence the sender. Ruled on 2026-12-22 (D1145): "Not 1.0 work, state as a limit
    (Recommended)". The item leaves the 1.0 queue unbuilt, no doctrine question is put, and a measurement that
    shows the fence costing a production path reopens it.
25. **Granted-topic hardening. Done: #1045.** Ruled on 2026-12-02: "Harden now, state two
    (Recommended)". The five fixes, each with a test that was red before it: a token that joins a
    topic the page already holds asks the server again, so a grant given back resumes at that
    `subscribe`, not at the next renewal (tokens taken while a request waits share it); the WS
    server's outbound planner plans nobody for a frozen-audience row whose audience no re-check
    judged at that attempt, at a dequeue with no cluster publisher (with one, each instance's send
    re-checks) and at every repair, read from the dequeue authority's `audienceJudged` and stored
    nowhere; the generic resolver resolves nobody
    on every branch for a topic that requires a frozen audience; the held-send chain and the
    topic's remote calls key on a colon-free segment (whether a session id can hold a colon is
    still not established); and the archived-room test also waits for its row's COMPLETED.
    The two limits the ruling states are printed as preview limits, and a page still reads a
    revoked grant only at its next renewal, up to 20 s later, or at a joining `subscribe`. What the
    planner's rule ends differently: a granted row whose dequeue authority was read for another
    row (a canonical row that won) completed having sent its captured audience unchecked, and now
    completes having sent nobody, reported `no-current-recipient`; no flow that writes such a pair
    on a granted topic was found. No write outside AppInbox. Granted topics ship as preview
    (decision 4); these were open items of their promotion.
26. **The small fixes the triage found.** Each test first, each its own commit; one or several pull
    requests as the files allow.
    - (a) Built in #1042: the due lanes of one pass submit concurrently (P12); a submit held across
      passes stays in `backlog`.
    - (b) Built in #1047: a held send whose audience was frozen before it was held is judged at the
      dequeue that first has its room and, when a recipient has no key, ends `rejected` with the
      answer and reason D597 gives one step earlier, through the same owner. The judgement reads the
      stored frame, which carries no proof until a dispatch that has its room signs it, so a signed
      row is left alone; a room that arrives between an admission's plan and its sign is the one
      case signed unjudged. No write changes.
    - (c) Built in #1042 for a send with an open receipt: a dequeue re-plan refused `unsupported`
      whose read holds the message's pending-ack row, which a dispatch that committed copies of it
      or the trusted server's receipt for it opens, is silent and the receipt runs on, so that sent
      message is not ended `rejected`. A send with no receipt row at the re-claim (one that tracks
      no receipt, or a WS client's `receiver` or `leader` send before the server's first receipt)
      stores nothing that marks an earlier dispatch; it is still ended `rejected` and stays in
      `backlog`. Closing it needs a write in the `alm-outbound-admission` store's dispatch commit (a
      marker on the sent row, or completing the claimed queue row there), or one more read on the
      refused path, which closes only a send with an open first-hop wait; none is built. Closed by
      ruling as a limit on 2026-12-04: the question put was "Item 26 (c), the part still open: a
      send with no receipt row can be re-claimed after a reload that lands between its dispatch
      commit and its queue row's completion; if that re-plan is refused `unsupported`, the sender's
      handle settles `rejected` although recipients hold the copy. No concrete trigger for that
      refusal has been found. How should it be closed?", and the maintainer's words were "Keep as a
      stated limit (Recommended)". The limits page states it under "Delivery and repeats".
    - (d) The first-hop wait's `early` branch re-arms under the running timer's id, and the receipt
      timer's `persistNextAckTimeout` has the same shape; what the store does with a repeated live
      id is not checked. Pin it, then fix. Meets `al-outbound-first-hop-wait.ts` and
      `al-outbound-repair-admission.ts`.
    - (e) Built in #NNNN, by the ruling "Confirm, fix two (Recommended)" on D692 and the
      maintainer's AppInbox ruling of 2026-12-08, "Cancel old timer (Recommended)": the dispatch's
      commit that re-tracks an open receipt completes the `ack-timeout` row it replaces when it
      moves the deadline, and the current one when it completes the receipt, through the timeout
      completions the control admission and the message end already write. Only that commit moves
      a deadline and leaves the row; on the WS server it runs on the incoming NACK, repair and
      frame paths, which the `alm-outbound-admission` registry entry now names.
    - (f) Built in #NNNN, by the same ruling: a receipt row's `firstAttempt` is required, `null`
      on a row a server's receipt opened; a row without it is a previous build's and is refused
      as a corrupt record, so the work that reads it ends. The repair timer and the WS leg's
      carrier-prior walk read `null` where they read absence.
    - (g) Built in #1042: the sent row's sparse `sentPositions` is stated as the row's current
      shape; no write changes.
    - (h) Built in #1118: D403's `setPublisher` is replaced by construction, by the ruling
      "Replace by construction (Recommended)". The cluster publisher is a construction input of the
      WS server service, absent on a single instance; the service's built dependencies and its
      cluster publication state that absence as `Publisher | undefined`. It is built from the
      pub/sub bridge before the service (`createQueueBoxPubSubOutboxPublisher`); the service hands
      itself to each publication as a narrow local-delivery port, as D649 did for the connection
      service, and `installQueueBoxPubSubBridge` only subscribes. The setter and the service's
      registration callback are deleted. No write changes.
    - (i) Built in #1042 (A8): the two test-only runtime factories and the unused message-input
      validator with its assertion are deleted, and `createDefaultInMemoryALInboundRuntimeStores` is
      adopted by the inbound resources' in-memory default; the public API snapshots needed no
      change.
    - (j) Built in #1129 (R12): the delivery registry reads `resolveALMessageExpireAtMs` under
      `normalizeALQosPolicy`'s effective policy at the handle's creation and in `updateDeadline`,
      red first with a `qos.expiry` earlier than `constraints.expiresAtMs`, one case for each of the
      resolver's three sources, and a `fresh-until` send without `maxStalenessMs` that read the
      constraint until its first admission and now reads the policy's default staleness from the
      first read. The headless agent's budget rises from 457.7 to 457.9 KiB (measured 457.823,
      merged with `main` at #1102); the facade stays inside 354.2 (353.896). A send with
      `ttlHops: 0` now reads `expired` from its first read. Asked on 2026-12-09, header "26j
      ttlHops 0": "Item 26 (j), R12: the delivery handle now takes its deadline from the message's
      resolved expiry, the same rule the stores use. That changes one edge case. A send with
      `qos.expiry` `ttlHops: 0` has expired before it starts, so it is never sent, on main or on
      this branch. On main, its handle first read `submitted`, then turned `expired` within the
      same send when the carrier refused it. Now it reads `expired` from the first read, with
      `expiresAtMs` 0. What should a `ttlHops: 0` send do?" Options: "Keep the early expired
      (Recommended)" — No further change. The handle states the store's own verdict at once, and
      a test pins it. "Also refuse it at the call" — browser-message-input-validator.ts:266 also
      refuses ttlHops: 0, so the send throws a validation issue instead of returning an expired
      handle. Cost: the public input contract changes; callers and the reference follow. "Carve
      it out in the registry" — The registry keeps reading submitted for this case. Cost:
      duplicates the resolver's rule, and the handle disagrees with the store again (the defect
      R12 fixes). The maintainer answered "Keep the early expired (Recommended)".
    - (k) Closed by ruling as a limit (R13): the test was red on `main`, and the maintainer's words
      were "Leave R13 as the stated limit."
    - (l) Two unit-test races. The `al-durable-work-ownership` takeover test that ran while a batch
      might still run is fixed in #1047: it joins its bootstrap batch before it reads. The IndexedDB
      diagnostics case that read its drain events before they were reported under load is fixed in
      #1118: it holds the delivering batch's work release until the delivery is seen, which opens
      the window on every run, and joins the batch before it reads. A test race, not a product one:
      the drain is reported when its batch ends, after the release. The join needs acknowledgement
      capture on, so a second case pins the same drain report with capture off.

    Unblocked by: nothing for (d); #1005 for (b). (e), (f), (h), (j) and (l) are built. (e)
    writes outside AppInbox, departing from "AppInbox is mandatory for every incoming database
    mutation": it marks the `AL_OUTBOUND` `ack-timeout` work row (`resource_inbox`) of a receipt
    whose deadline a dispatch moves, or whose receipt it completes, NEW or RETRY to COMPLETED, in
    the dispatch's commit (`writeALOutboundWorkCompletions` in
    `ALOutboundAdmissionStore.writeCommit`) of the approved `alm-outbound-admission` store. On the
    WS server that commit runs on the incoming NACK and repair path (`acceptServerControl` →
    `outboundRuntime.acceptControlMessage` → the `repair-hint` claim →
    `ALOutboundRepairRetransmission.commitRepairPlan` → `dispatchAdmission.commit`) and on the
    incoming frame path (`enqueueOutboxIfAbsent` → `outboundRuntime.enqueueIfAbsent` → the
    `dequeue-message` claim's dispatch). What AppInbox would cost instead was not measured. The
    maintainer approved it on 2026-12-08, "Cancel old timer (Recommended)"; the question, its
    options and both askings are recorded word for word in the registry entry
    (`docs/app-inbox-direct-write-registry.md:508`). (f) is a read-side refusal and writes
    nothing. The other parts change no database write on an incoming path.
    `npm run check:direct-writes` is run; it sees only the write surfaces it computes.
27. **A relay re-sends to a child that answered `not-yet-in-sync` (R6). Done: #1124.** Ruled by the maintainer
    on 2026-11-14 as its own slice after make-before-break (roadmap row D646), which is built, and
    never queued until now. It removes a false `receipt-exhausted`. Unblocked by: nothing; #1011,
    which changed the same multicast folder, is on `main`. Meets:
    `packages/shared/alm/outbound/validate-al-outbound-control-admission.ts`, the relay's forward
    retry in `packages/shared/multicast/` and the bundle budgets. Browser stores only.
28. **Observability: an exhausted outbox row is counted, and C4's fields (R14, C4). Done: #1116.**
    R14 ruled on 2026-12-02: "Count and report (Recommended)". Built in #1048: the outbox reader
    counts and logs each exhausted outbox row by type, the admin read reports it, and the runbook
    has the line; and of C4, a relayed forward that later ends refused is reported,
    `admission-outcome` carries `fromPeerId`, and a retained control's replay records its verdict.
    Built in #1057 by the ruling of 2026-12-04, "Build it with no new stored row (Recommended)": a
    browser lane states `expired` to the handle and the `held-send-expired` outbound diagnostic at
    the deadline of a send it released held, from memory; no row, column or write is added. Two more
    rulings of 2026-12-04 shape it: "Should the WS server's lane also state a held send's
    deadline?", answered "Browser lanes only (Recommended)"; and "should the ALM smoke cell
    `deadline-expiry` wait for the new `held-send-expired` diagnostic over `rtc`?", answered "Add
    the wait (Recommended)". Built in #1116, as built: a business message's
    `business-socket-decision` record carries `notAdmittedReason`, the reason `admission-outcome`
    states, required and `undefined` for every other outcome (an ACK never ends `not-admitted` at
    socket ingress, so its record has none); an ingress test sends a receipted room message to a
    store that throws `ALStorageUnavailableError` and reads `not-admitted`, `storage-unavailable`
    recorded and no frame sent (it passed on main but for the field; no server store raises that
    error, so the PostgreSQL store's failure stays `Callback onMessage failed:`); and the PostgreSQL
    QueueBox bridge logs `PostgreSQL QueueBox notification listener subscribed again`, with the
    channel and the count of subscriptions, for each `LISTEN` after the first, and the live WS
    notice and AppInbox completion notice listeners log `PostgreSQL live WS notice listener
    subscribed again` and `PostgreSQL AppInbox completion notice listener subscribed again` the same
    way. One local cluster run's database-session recipe logged the first with `subscriptions: 2`
    before the recipient's ACK of the second broadcast. Unblocked by: nothing; #1018 and #1019 for
    the socket ingress part. Meets: `packages/shared/services/outbox-queue-reader.ts` and its
    composition, `al-inbound-runtime-diagnostics.ts`, `ws-queue-box-server-socket-ingress.ts`, the
    pub/sub bridge and the runbook. Counting writes no row.
29. **A latest-wins ordered track stalls on a sequence superseded before it was sent (R7).** Red
    first, then one of the backlog's two options. The receiver-side rule, a `superseded` repair
    answer read as an omission, also covers a server-originated latest-wins send that the server's
    provider defaults did not stamp. A stall on a 1.0 mode, so not a limit. Unblocked by: nothing.
    Meets: `packages/shared/alm/outbound/lane/compute-al-outbound-group-sent-positions.ts` or
    `packages/shared/alm/inbound/gap-renewal/`. If the fix changes what the server's outbound store
    writes for a server-originated track, the question "This writes outside AppInbox" is put to the
    maintainer in the rule's words before any code, and its pull request says so; it is not decided
    here. Built (D795), ruled 2026-12-08 with the held-path rule: "Store send ids (Recommended)", and
    widened 2026-12-09: "Store recipients (Recommended)", and for a replayed kept admission
    2026-12-09: "Store on pending row (Recommended)". All three questions put to the maintainer, word
    for word with their options and answers, are in the registry entry `alm-outbound-admission` and
    the pull request. As built: the sent row keeps the send rows its dispatches wrote, and each send
    row the recipients it serves (on RTC the first hop's subtree over the accepted and the replaced
    layout; `null`, every recipient, when the plan states none), and a kept admission's pending row
    each copy's set as planned, so its replay writes what a first admission would; a stamping latest-wins admission
    names a recipient whose serving sends of the superseded sequence all wait (or that was held,
    with none) that sequence's own prior and ends those sends in its commit; a send in flight
    conflicts the commit until it settles; a recipient a carrier transported its copy to keeps its
    place. The WS leg's carrier prior skips a superseded WS send. The receiver rule is unchanged. On
    the server the sent, send and pending rows widen: it records positions at dequeue and never stamps. Not
    covered: a recipient left out of the frame that superseded its last recorded sequence (backlog).
30. **Queue retries on the database's clock (C5).** Ruled on 2026-12-02: "Queue the fix
    (Recommended)". `next_ts` is computed in SQL from `now()` plus the backoff, red first with a
    skewed injected clock; and the read #1022 leaves, `readCapturedPolicy`'s missing-row arm.
    Unblocked by: #1022, a draft, the expiry half of the same drift. Meets
    `packages/shared-server/queuebox/postgres/`; the queue is shared by every path, AppInbox
    included, so the pull request runs the PostgreSQL integration and medium-scale gates. The same
    row with another value; no new write. Built in #1121. As built: the release statement carries
    each row's schedule (status, attempts, delay, and whether a not-ready retry is capped at the
    row's expiry) and sets `end_ts` and `next_ts` from `now()`; the remote delivery-failure requeue
    does the same; the captured-policy read answers a missing sent admission whose deadline the
    instance's or the store's clock has reached as expired (no policy), and the WS dequeue
    authority, the cluster bridge and the held send then send nothing. The overdue-retry fairness
    claim takes its cutoff from the store's clock: the port takes the stale-due threshold, and
    PostgreSQL compares `next_ts` with `now()` less it. The two sibling reads that refused the same
    state as corruption read it as expired too: the dequeue's admission facts (the row completes,
    its verdict and track end are `expired`), and the cluster bridge's canonical-row and
    identity-fact misses (the notice sends nothing).
31. **A gap NACK that names no range is refused (G8).** Ruled on 2026-12-02: "Restate, then refuse
    (Recommended)". The 13 tests the backlog lists are restated to production shapes, then the
    decoder refuses a gap NACK with no range; no producer emits one. It changes D692's call on this
    point. Unblocked by: #1003. Meets: the 13 test files and the control decode in
    `packages/shared/al-contracts/`. Built (#1117). As
    built: the probe of the refusal found more tests on the shape than the 13 (control admission,
    inbound authorization, fence contention, parked control gaps, terminal NACK receipt end, the two
    volatile budgets, the inbound relay's gap admission and the repair hint), each restated or, where
    the shape was its only subject, deleted; the decoder refuses it as malformed under the same type
    ids, with no compatibility read.
32. **RTC routing: the cap and a stale planned layout.** Ruled on 2026-12-02 with D645 and D646:
    "Confirm, fix the two (Recommended)". An incoming accepted offer at a full cap closes
    replaced-layout edges oldest first, as an outgoing one does; and one predicate, "the planned
    layout dominates the accepted one", is read by the rule owner and the dial policy, so a planned
    layout the accepted one has passed stops counting. Built in #1040 (D792): the incoming offer
    reads the one closing order the outgoing eviction reads and is refused only when that whole
    order is too short; an offer from a peer no room names yet is held, where it was denied, when
    only replaced edges could close; a planned layout counts only while it is ahead of the accepted
    one, so one that is equal, behind or incomparable does not, and `connecting` still dials the
    planned layout whatever the accepted slot holds. The two backlog entries are deleted.
    `rallar.ts` measures 343.4 KiB against its budget below 344.0 KiB; no bundle budget line
    changes. Unblocked by: nothing. Meets:
    `packages/shared/services/group-dial/`,
    `packages/shared/multicast/room-authority/resolve-rtc-room-routing-edges.ts` and the bundle
    budgets.
33. **A connect's generation decision is fenced at commit (S8).** Built in #1039 (D793). The
    PostgreSQL test this item named (connect read, socket close and cleanup, connect commit) was
    green on `main` for the client connect, whose commit the client-scope close high-water guard
    then fenced (#1224 removed that guard: the ticket row now fences the client connect, D1137),
    and red for the room presence connect, with and without the interleaving: the
    time rule admits a presence stamped after the close's instant. The fix this item named,
    observing the client-state row at the connect's commit, does not change that answer. So the
    presence connect gains one pure check, last in order, confirmed by the maintainer on 2026-12-03
    ("Yes, that rule"): a connect that every existing check admits and that names the generation the
    session's group close high-water row records as closed is answered `inactive`. Three open cases
    stay in the backlog (S8's note in 5.2). Meets
    `packages/shared-server/rallar-system/group-state/presence/group-presence-service.ts` and
    `packages/shared-server/rallar-system/websocket/ws-session-generation-computation.ts`. Inside
    AppInbox; no write outside it.
34. **The formation read says when presence-summary work is outstanding.** Ruled its own slice by
    D642 and never queued. A read-time count of a group's due presence-summary rows on the formation
    read; a REST change, so OpenAPI, the shared-web contract with its public API snapshot, a Bun
    route test and a black-box recipe travel with it. Built in #1041: the read counts the group's
    pending rows on the presence-summary topic (new, retrying or reserved, and not expired) under
    the context the queue stores them under, after it reads the authority; zero means no summary
    work is pending, not that its deltas are delivered. No index is added: measured on PostgreSQL
    with 103.5 thousand rows the count ran in about 1 ms with no sequential scan, and one leg of its
    plan reads every pending row of the queue, so its cost grows with the whole queue's pending
    rows; an index is the maintainer's call. Unblocked by: nothing; #1011, which changed the same
    presence-summary effects file, is on `main` since 2026-12-03, and #998, its first consumer,
    since 2026-12-02. Meets:
    `packages/shared/api/group-lifecycle/group-formation-view.ts`, its decoder and
    `apps/api-v1/src/routes/group-formation-view-read.ts`. A read; no database write.
35. **Adoption: A3's remaining rows and A1's decisions.** Put to the maintainer one at a time, each
    with its row: PL9 to PL25, PL27 and PL28 (Slice 3), every Slice 4 ruling, the builder calls in
    Slices 5 to 7, D607 to D641, D717, D719 and D757; D770 goes with the receipt record's `end`
    (decision 2; the `end` is ruled, D1147). A1: the addendum's scope, default and cutover decision,
    its security and revocation contract, the requirement-to-evidence matrix for the advertised
    modes, and the measured capacity, the last after the first rung (item 7). Unblocked by: nothing.
    Meets: no code. Ruled 2026-12-09; A1's first three are documented in the guide, the limits page
    and the carrier matrix document (A1), and D632 with D641 is folded into item 38's follow-up
    design on ordered room tracks.
36. **What AR Eye's director sends through the RTC limiter and the caps (P13). Read and run:
    #1037; its question is ruled, and items 37 and 38 follow from it (section 8).** Ruled on
    2026-12-03: "Read the director first (Recommended)". By reading: what the director sends for
    each accepted pose (topic, strategy, receipt, order, size), at what rate a moving player, and
    which limiter each send meets: the RTC carrier's 20 a second, and on WS the caps' send bucket
    of 20 a second with a burst of 40, the frame gate, and the live-message and byte limits. By
    running, locally: AR Eye rooms of 2, 4 and 8 moving players, once on `main` and once with
    #1029's enforcement, counting a second what the director offers, what RTC takes and refuses,
    what goes to WS, what the server refuses `capacity`, and what each player's page receives. It
    ends in a question with options for the maintainer and decides nothing; no product change.
    #1029 does not merge before its result. Unblocked by: nothing; a build of #1029 from the caps
    session. Meets: the AR Eye browser lanes under `tests/playwright/ar-eye-hunter/` and
    `docs/rallar-alm-limits.md`. As run: rooms of 2, 3, 4 and 8, three added because the read puts
    the first refusal there; software-rendered pages fell below the game's pose rate from four
    players on one machine, so the runs that count render on the GPU
    (`RALLAR_DIRECTOR_SEND_RATES_GPU=1`, macOS only), and the measurement stays opt-in and on no
    lane (`npm run perf:ar-eye:director-send-rates`, `tests/manual-suites.json`). The server's
    refusal reaches the sender as a NACK of reason `overloaded`. The result is under P13 in 5.3.
37. **AR Eye's director sends one pose frame a tick (P13).** Ruled on 2026-12-05: "One pose frame
    a tick (Recommended)". The director keeps the latest pose of each player it hears and
    publishes them together as one live publication with a publication cadence, each frame
    superseding the last, where today it sends one `director-player-state` event for each pose
    intent it accepts. Design first, in a draft pull request of its own, its open points put to
    the maintainer one at a time (ruled the same day: "This session, design first (Recommended)"):
    the cadence, the frame's shape, what replaces the pose event, and the channel's declaration in
    Rallar Game's authority client. Designed and ruled in #1078 on 2026-12-05 (section 8): 100 ms,
    whole poses accepted in the last second, the pose event removed, a `live` channel in Rallar
    Game's match, a frame's pose applied only when its `seq` is newer. Acceptance: item 36's measurement at 2, 3, 4 and 8 players
    shows the director's own sends inside the RTC limiter, nothing counted over the server's send
    rate on `main` and nothing refused on #1029. #1029 does not merge before this is on `main`.
    Unblocked by: nothing. Meets: `apps/ar-eye-hunter-v1/src/game/arena-runtime/`,
    `packages/shared-web/game/match/`, the AR Eye browser lanes and the bundle budgets. Built in
    #1078: the acceptance is met at every size on `main` and on #1029, 10.6 own sends a second and
    nothing counted over or refused; the result is under P13 in 5.3.
38. **Limits scoped by stream, so a heartbeat has a bucket of its own (P13).** Ruled on
    2026-12-05: "Yes, queue a slice". Design first: the server's send bucket by sender session and
    topic, the RTC carrier's limiter by sender and channel, and a bound on the topics a session
    may open, without which a sender multiplies its allowance. It changes the caps' ruled shape
    (item 10), so the design is put to the maintainer before code. #1029 does not wait for it.
    The design's eight questions were ruled on 2026-12-08, each as recommended (section 8, "Put
    by item 38's design"): a stream is a topic and its message type, digested, on both carriers; a
    floor per stream in front of the ruled session buckets, which become shared; floors of 2 sends
    a second (burst 4) and 16 KiB a second (burst 32 KiB) for at most 16 streams; a stream past
    the 16th holds no floor and is counted `floorless`, with no new refusal; enforced with the
    slice. Q8 was asked again on 2026-12-08, and a third to a sixth time on 2026-12-09, each time on
    a corrected premise, and answered "Keep enforcing (Recommended)" each time. A floor admits sends
    `main` refuses, which is how a quiet stream keeps sending beside a busy one. A floor send also
    leaves the session buckets unspent where `main` would have spent them, and a full session bucket
    stops refilling, so its fractional tokens can differ from `main`'s. By send rate, the floors
    never admit fewer in total than `main` (fuzzed, 9,000 single-stream sequences on both builds),
    though under load several individual sends differ: some `main` admits are refused `send-rate`,
    and others `main` refuses are admitted; a pinned sequence in `send-admission.test.ts` is one
    exact example. By bytes, a byte-bound sender can admit fewer, larger sends: a floor send leaves
    session bytes unspent, which a large send can then take ahead of several smaller ones (a second
    pinned sequence admits 9 sends where `main` admits 11, but more bytes). The ledger is different.
    A floor send charges it like any other, so a sender can reach 1,000 live messages or 4 MiB
    sooner and a later send is then refused `live-messages` or `live-bytes`; a sender whose floor
    sends fill the ledger with long deadlines can admit fewer in total than on `main`, as a third
    pinned sequence in `send-admission.test.ts` shows (1,000 against 1,839). Unblocked by: nothing;
    after item 37 by order. Meets: `packages/shared/resilience/rate-limiter.ts`, the WS server's
    capacity gates (item 10) and `docs/rallar-alm-limits.md`.
    - **Slice A, the WS server's send buckets by stream. Built: #1126.** A
      `KeyedRateLimiter` (`packages/shared/cache/keyed-rate-limiter.ts`) holds
      a send-rate and a send-bytes floor per stream key (`toALSendStreamKey`) in the sender gate's
      state; a send takes its stream's floors whole, or else the session's buckets, or is refused
      `sendRate` or `sendBytes` as before. The admin read gains `limits.sender.streamSendRate`,
      `streamSendBytes`, `streams`, the count `floorless` and `peaks.streams`; `wsCapacityLimits`
      takes the three figures. No wire change, no new refusal code, no stored row. Proof: the sender
      gate's unit tests, the socket ingress test where a quiet stream's sends are stored while a
      busy one of the same session is refused, and item 36's measurement with the saturator knob
      (`RALLAR_DIRECTOR_SEND_RATES_SATURATOR`), run on `main` and on the slice.
    - **Slice B, the RTC carrier's limiter by channel.** After #1122 merges: the same shape,
      constants in code (Q5). Unblocked by: #1122. Meets `initialise-browser-rtc-runtime.ts`.
    - **Follow-up: `ALOrderedTrackRate` onto `KeyedRateLimiter`.** Both keep a `RateLimiter` a key
      in a `LatestRepository` that expires at refill (`al-ordered-track-rate.ts` and
      `packages/shared/cache/keyed-rate-limiter.ts`), which the code standard counts as one
      mechanism written twice. The track rate cannot move as it stands: it holds the message ids
      it charged beside each bucket, which must expire with the bucket, and it has no key bound,
      where `KeyedRateLimiter` refuses a new key at its bound. The move needs an entry value
      beside the bucket, or the bucket's expiry exposed, and a ruling on a bound for tracks.
      Design section 8 kept it out of slice A. Unblocked by: nothing.
    - **Follow-up design: a bound on ordered room tracks (D632, D641).** Ruled on 2026-12-09 under
      item 35: "Fold into item 38 design (Recommended)". An ordered room send runs on the durable
      lane (`toALOutboundMintingPlan`), so the session's `maxTracks` bound, which judges the
      volatile lane alone, counts only ordered `world` broadcasts, and nothing bounds how many
      hop-ordered room tracks a session opens. The design proposes whether ordered room sends count
      against a track cap, whether that cap is the bound for tracks the follow-up above needs, and
      how the gap closes; until then the limits page's Capacity entry states it. Design first, put
      to the maintainer before code. Unblocked by: nothing. **Paused 2026-12-20 (D1129):** the
      design is draft #1212, kept and not merged. In production no browser opens a hop-ordered room
      track (only the server sends hop order), so the cap is low priority; it reopens with a
      production browser sender of hop order. The limits page's Capacity entry still states the
      gap.
39. **Two tabs of one session: the socket and the durable owner on one page. Done: #1070.** Ruled on
    2026-12-05: "Fix for 1.0, design first (Recommended)" and, to the design, "End the replaced tab's
    connect (Recommended)".
    - What `main` did before: the newer tab held the socket, the older tab kept the durable-owner
      lock, and a durable `ws` send from either tab expired. It needed a channel that declares
      `local-outbox` or `local-inbox`; neither game declares one.
    - What #1070 builds: the close the server sends a replaced socket (code 1000,
      `connection-replaced`) ends that tab's connect
      (`packages/shared-web/browser/session/session-connection-lifecycle.ts`). Its lock is released,
      and the tab that connected last owns the session's durable work and sends what the replaced tab
      had admitted. A send from the replaced tab is refused at the call until it connects again, and
      every handle it holds for a send that had not ended reads `unobservable` at once (one lifecycle
      participant, `registerBrowserDeliveryLifecycle`; a disconnect and a lost server clock leave
      handles as they were). The application learns it from the `close` lifecycle event it already
      got, followed by `disconnected` with reason `connection-replaced`; no public type changed.
    - The build added internal state, which ruling 17 accepts: a `replaced` flag in the WS health
      and a lifecycle flag that refuses an operation's on-demand connect until the application calls
      `rallar.connect()`. The limits page states it under "Delivery and repeats". A connect ends
      once (ruling 18): a disconnect that a replaced or server-clock end overtook before it ran ends
      nothing, so the application hears the end that came first.
    - No server code, no stored row, no registry line, no wire field.
    - Proof: `tests/playwright/rallar-black-box/full-stack-two-page-session.spec.ts`, the test of
      draft #1067 taken over and rewritten to the wanted behaviour, in the in-memory full-stack lane;
      unit tests in `packages/tests/shared-web/connection/browser-transport-cleanup.test.ts` and
      `packages/tests/shared-web/composition/browser-lifecycle-composition.test.ts`.
    - Not covered by a test: an RTC send with two tabs open, three tabs, a browser without the Locks
      API, one session in two browser profiles, a `local-checkpoint` or `local-inbox` send, and two
      builds side by side.
    - The design file `plans/active/alm-two-tab-socket-owner.md` is deleted by #1070, which finishes
      it. Its other candidates were not chosen; the waiting-tab candidate (A2) is by ruling only.
    - The rulings, copied from the controller session's record and not reworded:
    - **Ruling as shown, "3. Two tabs of one session: what to do about the observed behaviour".**
      - Question: "The two-page test is written (draft #1067, test only, passes on main in 27.5 s) and it observed the failure that was read from the code. With two pages of one session open in one browser: alone, the first page holds the socket and the durable-owner lock and its durable ws send is submitted, received and acknowledged. When the second page connects, the server gives it the socket and closes the first page's as 'connection-replaced'; the first page does not reconnect (8 s later or after the sends), and the durable-owner lock stays with the first page, as read from both pages. After that a durable ws send from the first page and one from the second page both answer not-ready and expire; the receiver gets only the send made while the first page was alone. I read the test's assertions myself; I have not run it. What do you want done about the behaviour?"
      - "Fix for 1.0, design first (Recommended)": A session writes a short design of how the socket and the durable owner are kept on one page (the candidates and what each breaks), and it comes to you before any code. It adds a slice to the 1.0 queue; until it lands every session with two tabs loses its durable ws sends.
      - "Stated limit for 1.0": The limits page says that a session open in two tabs gets no durable ws sends while both stay open, the test pins it, and nothing is built for 1.0.
      - "Backlog": The test merges as the record of the behaviour; neither a fix nor a limits-page statement is made now.
      - Answer: "Fix for 1.0, design first (Recommended)"
    - **Ruling as shown, "4. When the design is written".**
      - Question: "You ruled the two-tab behaviour is fixed for 1.0, design first. This morning's order has the paused drafts next (#1044, #1046, #1030), and the other new slices wait until those are in. The R10 session has the code paths of this defect loaded now. When should its design be written?"
      - "Design next, before the drafts (Recommended)": The R10 session writes the design now, as a document only, and it comes to you; #1044 resumes when the design is handed in. The build is scheduled by your answer to the design.
      - "Design after the drafts": #1044, #1046 and #1030 go first; the design is written with the other new slices, by a session that reads the code paths again then.
      - Answer: "Design next, before the drafts (Recommended)"
    - **Ruling as shown, "9. The two-page test (#1067) until the fix".**
      - Question: "Draft #1067 holds the two-page test (one Playwright spec, about 30 s, plus one package.json line that puts it in the in-memory full-stack lane the release gate runs). It passes on main because it asserts the defect as observed: durable ws sends from both pages expire. When the two-tab fix lands, those assertions must be rewritten to the wanted behaviour. What should happen to the test until then?"
      - "Hold it for the fix (Recommended)": #1067 stays a draft; the fix slice takes the test over, rewrites the assertions to the wanted behaviour and lands them together. Nothing in the gate pins the defect meanwhile.
      - "Merge it now, in the gate lane": The test lands as it is and every ready pull request runs it (about 30 s more); it pins today's behaviour, so the fix must change it, and a change of that behaviour by accident turns the gate red.
      - "Merge it now, as a manual suite": The test lands but is registered in tests/manual-suites.json, so no lane runs it; it is a record that can be run by hand until the fix takes it over.
      - Answer: "Hold it for the fix (Recommended)"
    - **Ruling as shown, "10. Does ruling 3 stand with the narrower reach".**
      - Question: "A correction to what I showed you before you ruled 'Fix for 1.0, design first'. My option text said that until the fix lands 'every session with two tabs loses its durable ws sends'. The design (draft #1070) reads it narrower, from the code, not run: the full failure needs a channel that declares local-outbox or local-inbox. Neither game declares one: Relic's commands are local-checkpoint, which the new tab still sends, unsaved, and AR Eye keeps its session per tab by default. Today the failure is met by the black-box app and by any application that declares a durable lane. The design's recommended fix is small: one browser file, no server code, no stored row, no wire change. With that narrower reach, does your ruling stand?"
      - "Yes, still fix for 1.0 (Recommended)": The fix is one browser file and removes a failure every application with a durable lane would meet; I put the design's questions to you next.
      - "Stated limit for 1.0 instead": Nothing is built: the limits page says a session open in two tabs gets no durable ws sends while both stay open, #1067's test pins it, and the design is kept for after 1.0.
      - "Fix, but after the drafts": The ruling stands, but the build waits behind #1044, #1046 and #1030 instead of being scheduled now; I still put the design's questions to you next.
      - Answer: "Yes, still fix for 1.0 (Recommended)"
    - **Ruling as shown, "11. The two-tab design (design question 1 of #1070)".**
      - Question: "With two tabs of one session open, the newer tab has the socket and the older tab keeps the durable-owner lock, so durable ws sends from both expire (#1067). How should the socket and the owner be kept on one page? (The design's question 1, draft #1070; its recommendation first. None of the four adds, moves or widens a database write on an incoming path; none changes server code.)"
      - "End the replaced tab's connect (Recommended)": The newer tab becomes the owner at once and sends what the older tab left; the older tab is disconnected and its sends are refused at the call. One browser file; no new state, no row, channel or wire change.
      - "Replaced tab stays a waiting tab": The older tab hands the lock over but keeps admitting durable sends, which the newer tab sends. It is what the API reference describes. Ownership must become reversible in four shared files and two browser files, and a checkpoint is restored while the page that wrote it still holds its rows.
      - "Owner tab retakes the socket": The older tab reconnects and the newer tab loses its socket. Small, but the tab the user just opened receives nothing, and one session in two browser profiles replaces itself without end.
      - "Owner sends through the other tab": The lock and the socket stay apart and frames cross tabs. A new protocol between tabs, and two builds stop hearing each other.
      - Answer: "End the replaced tab's connect (Recommended)"
    - **Ruling as shown, "12. The API reference's promise (design question 2)".**
      - Question: "The API reference says a tab with no socket still sends durable messages through the owner (docs/rallar-api-reference.md:1646-1653). Ending the replaced tab's connect removes that for a replaced tab. What happens to the promise?"
      - "Reword the reference with the build (Recommended)": It says a replaced tab is disconnected and what it had admitted is sent by the tab that replaced it.
      - "Reword, and state it on the limits page": The same, plus an entry that a replaced tab cannot send.
      - "Reword now, waiting tab on the backlog": The same rewording, and the waiting-tab design is recorded in plans/backlog.md for after 1.0.
      - Answer: "Reword the reference with the build (Recommended)"
    - **Ruling as shown, "13. What the application is told (design question 3)".**
      - Question: "With the replaced tab's connect ended, how does an application learn that its tab was replaced?"
      - "The close event it already gets (Recommended)": rallar.ws.onLifecycle already delivers the close with code 1000 and reason connection-replaced. No public type changes.
      - "A typed state": A named state on the public surface, so a game can show 'open in another tab' without matching a reason string. It changes the public API snapshots and the bundle measure.
      - Answer: "The close event it already gets (Recommended)"
    - The controller's note after entry 13, as written: Design question 4 (where #1067's test runs) was not put again: entry 9 above already answers it, "Hold it for the fix (Recommended)".
    - **Ruling as shown, "14. When the two-tab fix is built".**
      - Question: "The two-tab design is answered: end the replaced tab's connect, reword the API reference with the build, and the application learns it from the close event it already gets. The build is one browser file (browser-transport-runtime.ts) plus #1067's test rewritten to the wanted behaviour and the reference text; its first step reads what an open handle on the replaced page reports and whether Relic or AR Eye reconnects on its own after a drop. When is it built?"
      - "Now, before #1044 (Recommended)": The R10 session builds it next while it has the code paths loaded, test first; #1053's point 1 is written with it. #1044 resumes when the fix is handed off.
      - "After the three drafts": #1053's point 1 is written now and lands; #1044, #1046 and #1030 go first, and the fix is built after them, before the pose-frame slice.
      - "With the other new slices": The fix joins the list after the pose-frame slice, #1037 and #1029; a session reads the code paths again then.
      - Answer: "Now, before #1044 (Recommended)"
    - **Ruling as shown, "15. Open handles on the replaced tab".**
      - Question: "The two-tab fix ends the replaced tab's connect. A send that tab had made and that was not settled yet keeps an open handle there, and that tab can no longer hear how it ends: today's code would let the handle read 'expired' at the message's deadline even when the newer tab delivered it, and leave a handle with no deadline open until sign-out. (This is what rallar.disconnect() does to open handles today; the fix makes a replaced tab meet it. Read from the code by the R10 session before any product change.) What should those handles report?"
      - "End them as unobservable at once (Recommended)": When a connect ends as replaced, every open handle on that tab ends at once as the existing state 'unobservable' ("The observation was lost before a terminal settlement."). No false 'expired', no handle left open. One lifecycle participant and a unit test in shared-web; no public type, no row, no wire field. A later connect on that tab does not follow those sends again.
      - "Leave them as a disconnect leaves them": No code. 'expired' at the deadline even when the message was delivered, and no end without a deadline; the API reference says so.
      - "Leave them, and state it on the limits page": The same, plus a limits-page entry.
      - Answer: "End them as unobservable at once (Recommended)"
    - The rulings on the build of 2026-12-05, copied from the record of the session that built it
      and not reworded:
    - **Ruling as shown, "17. New state in the two-tab build".**
      - Question: "#1070, two tabs: to make a replaced tab's sends "refused at the call", the build needed internal state, though the option you ruled said "no new state". Without it, the replaced page reconnected itself on its next send, took the socket back, and the room presence was lost (the spec showed this). The state is a `replaced` flag in internal WS health, plus a lifecycle flag that refuses an operation's on-demand connect until the app calls rallar.connect() itself. There is no public type, row, wire or server change. Do you accept this?"
      - "Accept as built (Recommended)": Keep both internal flags. The spec is green and the PR text discloses them. Nothing else changes.
      - "Accept, state it on limits page": Same code, plus a limits-page entry: a replaced tab stays disconnected until the application calls rallar.connect().
      - "Refuse; rethink first": Hold #1070. A session puts a different way to keep the replaced tab from reconnecting to you before any more code.
      - Answer: "Accept, state it on limits page"
    - **Ruling as shown, "18. Double end".**
      - Question: "#1070: if an application calls rallar.disconnect() synchronously inside its listener for the replaced tab's `close`, it hears `disconnected` twice: first `connection-replaced`, then `rallar-disconnect`. A disconnect that races a lost server clock can already do the same today. No test covers either case. What should happen?"
      - "Fix both now, in #1070 (Recommended)": A connect ends once: whichever end comes second is dropped, for both the replaced and the server-clock case. Test first, one shared-web file, no public type change; the bundle grows a few bytes.
      - "Fix only the replaced case": Only the race this PR adds is closed; the older server-clock race stays as it is.
      - "Leave it, state it": No code. The PR and the API reference say an app can hear disconnected twice if it disconnects inside the close listener.
      - Answer: "Fix both now, in #1070 (Recommended)"
    - **Ruling as shown, "19. Limits text".**
      - Question: "#1070: the limits page's receipt-row entry under "Upgrade skew" was changed beyond the point you ruled on. It used to say that row corruption holds "for two tabs of one session on two builds for as long as both stay open". It now says it holds "for a tab of one build that takes over the session's durable work from a tab of the other build", and it adds a sentence that starts "Two tabs of one session are not connected side by side since #1070". This was read from the code and never run on two builds. Do you accept the new wording?"
      - "Accept as written (Recommended)": The entry stays as it now reads, and the PR says it was read from the code, not run on two builds.
      - "Revert to point 1 only": The entry goes back to main's wording, except for moving point 1 to Closed, so it overstates the two-tab case until someone runs it on two builds.
      - Answer: "Accept as written (Recommended)"
    - **Ruling as shown, "20. Ready".**
      - Question: "#1070: once the limits-page entry and the fix for a connect ending twice are in and the spec is green again, should I mark it ready? My brief from the controller said the PR stays a draft, but I can't reach the controller ("session not found"). Marking it ready starts the broad Branch Release Gate, and I would stay with that run until it passes or a concrete blocker comes up. Merging stays yours."
      - "Mark ready, stay with the gate (Recommended)": I mark it ready once, after those two changes and their checks, and watch the run for this head until the required gate result is in. Then I report back. No merge.
      - "Keep it a draft": I push the two changes and leave the PR in draft for the controller or you to mark ready later.
      - Answer: "Mark ready, stay with the gate (Recommended)"
40. **A cancel that lands while the carrier admits a send.** The handle reads `cancelled` and the
    carrier sends anyway: the dispatch checks only the connect epoch around the admission (read in
    `browser-rallar-message-dispatch.ts`, not reproduced). Controller ruling, 2026-12-09 (not put to
    the maintainer): its own queue item, after T1 slice 5c, shown with evidence first: a red test on
    `main` before any fix. The backlog's
    fix (`writeCapturedMessage` reads the registry's lifecycle before `writeCarrierOutboxAdmission`
    and skips a send already terminal) is a proposal until that test exists. Unblocked by: T1 slice
    5c. Meets: `packages/shared-web/browser/messages/`. Not a bug (#1198): the carriers' send controls
    remember a cancel that lands while the admission commits, and every claimed send effect checks it
    before it sends (`al-outbound-send-controls.ts`, `readSettledBeforeEffect` in
    `al-outbound-store-lane.ts`), pinned by `browser-message-cancel-during-admission.test.ts`. A
    frame already handed to the transport can still leave after the cancel resolves: the stated R9
    window (`docs/rallar-alm-limits.md`).
41. **Claim renewal (R28).** A handler or a batch that holds a work claim past the 10 s lease has its
    row swept and run again by another loop, and its own `completed` release is refused and dropped.
    Evidence: `packages/tests/shared/alm/work/al-work-claim-renewal.test.ts` on branch
    `claude/alm-claim-renewal-evidence` (`6d1f39f6d3`), red on `main` in 4 of its 5 cases on memory
    and on IndexedDB. Ruled on 2026-12-18: building it is its own pull request; all seven design
    questions as recommended, the first "Approve the write (Recommended)"; three more rulings on
    2026-12-18 and 2026-12-19 (a 60 s hold ceiling; renewal stops at the rows' end, then half a lease before it).
    Built in #1203: `ALWorkLoop` renews every live claim at half the lease through one queue write,
    a lost claim is skipped, aborted and counted
    ([D1117](../../docs/decisions/alm/d962-onwards.md#d1117)). Unblocked by: nothing. Meets:
    `packages/shared/alm/work/` and the three queue stores.

### Notes for the maintainer, not queued

Two notes from the session of 2026-11-29. Neither is ALM work, and neither is queued here.

- **CodeQL alert 84, "Use of password hash with insufficient computational effort"**, raised on
  #975, is a false positive by the session's reading.
  - Its sink is the SHA-256 of `computeSha256CanonicalJson`
    (`packages/shared-server/rallar-system/protocol/compute-sha256-canonical-json.ts`), which
    AppInbox uses as a command fingerprint (not checked for this reading).
  - No plaintext password reaches it. Registration derives the verifier with PBKDF2-SHA256 before
    the command is built, and `assertNoPlaintextAuthFields` refuses `password`, `accessToken` and
    `ticket` keys (checked after #989, in `prepare-auth-user-registration.ts` and
    `decode-auth-mutation-command.ts`). CodeQL most likely classes the `passwordHash` field name as
    a password.
  - Dismissing the alert is the maintainer's to do; the session's token cannot.
- **Password hashing's work factor, not ruled.** Password hashing runs PBKDF2-SHA256 at 120,000
  iterations (`packages/shared-server/rallar-system/auth/login/prepare-auth-user-registration.ts`,
  checked after #989). Current OWASP guidance for PBKDF2-HMAC-SHA256 is 600,000, as the session
  states it. Raising it would be a change of its own, and is the maintainer's call. Overtaken by
  #1013: asked on 2026-11-30, the maintainer answered "Raise it, rehash on login (Recommended)", and
  `main` derives new verifiers at 600,000 iterations and rehashes an old one on the user's next
  successful login (checked after #1010, in
  `packages/shared-server/rallar-system/auth/credentials/auth-password-verifier.ts`).

## 8. Decisions for the maintainer

Each was put with a recommendation; this document takes none. On 2026-11-27 the maintainer ruled all eighteen but 2
and 18, each as recommended unless the decision says otherwise; 2 is ruled since, the receipt record's `end` last,
on 2026-12-22 (D1147), and 18 was ruled on 2026-11-29. One answer is still to come: the campaign's go-ahead
(decision 13), asked again when the workload family runs hosted. The two questions #1031 put were ruled on
2026-12-03, and the thirteen decisions that pull request took under the overnight instruction of 2026-12-02 were
confirmed the same day, each as built; both are recorded below. P13's own decision, what to do with the limit, is
the question #1037 put, ruled on 2026-12-05 and recorded below. The record the session kept of those rulings of
2026-11-27 states each answer in a line, not in the words of the option chosen, so this plan states them as ruled
and quotes none of them. The rulings of 2026-11-28 and 2026-11-29, which that record keeps word for word, are
quoted. Four of 2026-11-29 were asked by the maintainer's other session and recorded, with each question, every
option and the answer, in its comment on #976 at 12:50 UTC; this plan quotes that comment. The rulings of the
evening of 2026-11-29 are quoted from the record the session that asked them kept, with the options it lists;
rulings that a pull request's body records are quoted as that body quotes them, and where a body quotes only the
answer, so does this plan.

Five rulings of 2026-11-27 are made and not asked here. Each is recorded where it applies:
`all-logical-recipients` is judged like `receiver`, and D553 is reversed for the receipted
unicast (T2, D789). A room send routed in another room is refused by the WS server for every
shape, and by the browser at the call, with no check at an RTC receiver (S3, D788). The five
items #936 left are accepted as it states them (section 4). The workload family's next pull
requests are seeded loss, then membership churn, then subscription churn (P1). The ordered
reference set is not rerun on #885's later heads or on `main` as merged (R1).

1. **D783, decided on your behalf in #885.** Ruled on 2026-11-27, after the row was shown: D783 is
   confirmed as the maintainer's ruling. It leaves A3's list. The row's heading in the roadmap
   still reads "decided on the maintainer's behalf". #1023 added the confirmation to the heading.
2. **The receipt record writes outside AppInbox** (D770). Answered in part. D779 records an
   approval of 2026-11-22, asked alone as its point 5. Asked again on 2026-11-27, the maintainer
   said they were not aware of it, and ruled three things. First, it is revisited before ALM
   is completed, so D770 joins A3's list and exit criterion 8 covers it. Second, the revisit
   starts from a written review: what the design solved, why AppInbox was not chosen, what it
   would cost, the pros and cons, and every other write on an incoming path that goes outside
   AppInbox. D770 says the record is written "as the AL runtime's inbound and outbound stores
   are", so the receipt record is not the only one. Third, no agent proposes a write outside
   AppInbox without saying so explicitly. The review is written:
   `plans/active/app-inbox-direct-writes-review.md` (A10, #954). On 2026-11-27 the maintainer also
   ruled that all the direct-write guard's measures are built now and that an AppInbox-backed
   ACK count is measured before the revisit (section 7), and defined the guard's terms: an
   incoming path is "an HTTP request, a WebSocket frame, or a peer message that leads to a
   write", and a database write includes a transport's own rows. The guard is on `main` (#959).

   On 2026-11-28, each asked as "This writes outside AppInbox" with its options, the maintainer
   approved two written exceptions, the receipt record's confirmation row ("A, a written exception
   (Recommended)") and the parked incoming message ("Written exception, fix the order
   (Recommended)"), and ruled that the parked control has none ("No exception; log both gaps
   (Recommended)"), that the record's `open` is decided with the inbound store ("Decide with the
   inbound store (Recommended)") and that its `end` is measured first ("Measure first, then decide
   (Recommended)"). The review's question 3 is answered: "State it as a limit, always count it
   (Recommended)". A10 holds each with its scope ruling and its state in the registry.

   On 2026-11-29 the maintainer ruled the rest of section 11 of that review: the older stores,
   question 1, "A second write path (Recommended)", a named second mutation path in the doctrine
   with written requirements, the registry, a contract test and the guard; question 10, "Both are
   incoming"; the misses, questions 4 to 9; a ledger of the second path's departures, "In the
   registry, checked (Recommended)"; and, after those, the parked control's two gaps, "Fix both in
   their own slice (Recommended)". The list below quotes each with its options. The record's `open`
   follows question 1's answer unless the maintainer rules otherwise; no ruling on the `open` itself
   was made then; it was on 2026-12-23 (D1214). The record's `end` was ruled on 2026-12-22, after its measurement: "Written exception,
   all seven (Recommended)" (D1147). The work the rulings create is queued (section 7, items 13 to
   20).

   Since then: question 1 was asked again with all five options, because the first confirmation had
   left one out, and answered "(d) Keep them, as a named second mutation path in the doctrine with
   written requirements, a registry, a contract test and a guard" (#982, #986); #986 wrote the path
   as "the transport admission path" and put the inbound and outbound admission stores on it; the
   row lock's review is done and the lock kept (#981); and after the one-transaction review the
   maintainer answered question 6 "Keep two steps (Recommended)" for both paths (#983). The review
   and the doctrine on `main` stated questions 4, 7, 8 and 9 as not answered, where the list below
   records answers to them. The maintainer settled that difference on the evening of 2026-11-29,
   "My answers here stand (Recommended)" (below), and the review and the doctrine now record the
   answers (A10). Items 13, 19 and 20 are done.
3. **Sign every ordinary RTC room send?** Ruled on 2026-11-27: yes, for 1.0, in a slice of its own
   with a phone timing (S1, S2). Its design comes after the caps' (item 5 of the queue).
4. **What 1.0 covers.** Ruled on 2026-11-27: the modes with consumers and evidence. Granted topics
   and subscriptions, signed relay receipts, ordered subscription entry and `hop` and `subtree`
   receipts ship as preview and are promoted one by one, when each has a consumer, hosted
   evidence and its open items closed. The maintainer first asked how much longer it would take
   to make everything 1.0, and was told roughly ten to fourteen more pieces of work, about double,
   not sized by a planner.
5. **Does 1.0 freeze the wire?** Ruled on 2026-11-27: no freeze, and a written upgrade rule: web
   and API deploy together, an open tab is told to reload, the limits page lists what a skew
   costs, an unreadable browser store is reclaimed, and the rule is rehearsed once (C1, C2, G5).
6. **A send kept and lost in a server restart (R4).** Ruled on 2026-11-27: a stated limit for 1.0
   unless the restart recipes show it.
7. **Is the application contract at-least-once (R8)?** Ruled on 2026-11-27: yes, documented, with
   idempotent handlers.
8. **An in-sync readiness signal a recipe can wait on (G2).** Ruled on 2026-11-27: recipes wait on
   the product signal `rallar.browser.group_state.applied`, not on a harness pre-start phase. Built:
   the cell-start settle of #822 and #998's mid-cell re-settle, on `main` since 2026-12-02.
9. **A diagnostic for a stored cancel (#912).** Ruled on 2026-11-27: add the product diagnostic;
   the lane waits on it. Built by #999 (`message-end-stored`, D790), on `main` since 2026-12-02.
10. **The receipt semantics of R10.** Ruled on 2026-11-27: change both receipt rules, an attempt
    identity keyed by the receiver alone and a terminal NACK that ends only its sender's part of a
    receipt. Design first. Built in #1027; what was chosen and what waits is under "R10,
    2026-12-02" below.
11. **Server-side limits (S7, P5).** Ruled on 2026-11-27: caps on the WS server's inbound stores
    and a per-sender rate limit before 1.0, design first; server-side WS backpressure is decided
    after the first hosted rung. The design's own questions are ruled (S7), and its first two slices
    are on `main` (#964, #978). A per-sender share of the live resend's 50-a-second allowance stays
    with this decision, for later, by the ruling on #977 (R16).
12. **Phones (P10).** Ruled on 2026-11-27: one phone and one second browser engine are run in the
    first rung and reported, not gated.
13. **The campaign's go-ahead (P1)**, about 14 hosted runs. Ruled on 2026-11-27: no go-ahead now;
    it is asked again with the run list and cost when the workload family runs hosted and the
    hosted fault step exists. The two guidance runs stay approved. That later answer is one of the
    two still to come.
14. **TURN and PostgreSQL failover (P11).** Ruled on 2026-11-27: both stay outside 1.0, stated in
    the limits page.
15. **Which carrier differences are by design (section 5.7).** Ruled on 2026-11-27: confirmed as
    written; a unit test or a documented limit may prove a cell the lane cannot stage; and a proof
    may stay `unproven` while it names what closes it and a test pins the list.
16. **A send to the server peer under `rtc-with-ws-fallback` (T5).** Ruled on 2026-11-27: under
    that strategy the send is routed over WS; the refusal stays under `rtc`. Built (T5, section
    5.7); its lane cell is withheld from the hosted manifests, ruled 2026-12-09 (T5-1).
17. **First-hop exhaustion under a slow `admitted` receipt (R19; #927, follow-up 7).** Ruled on
    2026-11-27: the client's first-hop rule stays as it is for 1.0, and the question is asked
    again only if one of the two unread cases shows it: one fast ordered track, for which no
    first-hop count is published, and `main` as merged.
18. **Hop order under load (R1).** Ruled on 2026-11-27 that it is ruled together with the
    edge-order plan's ruling 6, after that plan's slice 6; R1 stays a Blocker and no lever is
    started. Both happened: slice 6 merged as #947, and ruling 6 was made on 2026-11-28, keep hop
    order as it is (#957). Asked on 2026-11-29 by the maintainer's other session (its comment on
    #976 at 12:50 UTC):

    "Decision 18 (R1), hop order under load. One `orderingKey` track holds about 3 messages a
    second at +5 ms database latency (#885's harness); at 10 a second the room-send cell wrote 70
    of 2,800 copies. Five tracks at 2 a second keep up. Edge order carried 5 and 10 a second from
    one sender at +0 and +5 ms on main (#946), and your ruling 6 kept hop order as an option of a
    browser send. No game sends a hop-ordered room send from a browser today (checked on main;
    Relic Hunters only reads a server-sent ordered track). Is one hop-ordered track faster than
    about 3 messages a second, sent from a browser, a 1.0 mode?"

    Options:
    1. "No: limit plus refusal (Recommended)": "State the ceiling in the limits page and refuse a
       faster ordered track with a typed value; a fast ordered stream uses edge order. No lever is
       built. R1 stops being a Blocker when the refusal is on main. It follows decision 4: 1.0
       covers the modes with consumers and evidence."
    2. "Yes: build the levers": "The levers become 1.0 work: the progress row written only when it
       moves (lever A), due retries ahead of new rows, and #885's five items, starting with a
       reading of the cell on main as merged. R1 stays a Blocker until one track at 10 a second
       keeps up at +5 ms."
    3. "Measure main first": "Run the room-send cell on main as merged, the rerun you declined on
       2026-11-27 (no code), then rule with that figure. R1 stays a Blocker meanwhile."

    Answer: "Option 1. Check https://github.com/intact-software-systems/ar-eye-hunter/pull/976 for
    rulings not yet in main". So no lever is built; the ceiling's sentence and the typed refusal
    are queue item 21, and R1 stops being a Blocker when the refusal is on `main`. The session's
    check behind "no game sends one": `git grep orderingKey` over `apps/` on `main` finds it in
    `apps/relic-hunters-v1/src/game/subscribe-relic-round-transitions.ts`, which reads a resync
    cursor, and in no game send.

### Put by #1031, ruled on 2026-12-03

Asked by the controlling session on 2026-12-03, each alone, with its options as below.

- **P12 again, with its figure.** A busy lane's boundary runs about 2 ms late on a loaded 4-CPU
  machine, which costs 2 % of a grid's opportunities at a 100 ms cadence, 4 % at 50 ms and 5 to
  6 % at 33 ms (P12). Options: "Drift is the contract (Recommended)": keep the drift as the
  contract and gate a point at or above the cadence on what its stage measured admitted, as
  #1031's test does; "Put the boundary on a grid"; "Gate a cadence-dependent share". Answer:
  "Drift is the contract (Recommended)". No product change; P12 is closed.
- **P13, the 20 a second hand-off limit.** Options: "Read the director first (Recommended)": "A
  slice now: state the 20-a-second limit in the limits page, then read and run what AR Eye's
  director sends through the RTC limiter and the WS send rate, with caps enforcement on, and come
  back with a proposal to raise or scope the limit. #1029 (caps enforcement) does not merge before
  that result."; "State it in the limits page"; "Refuse at the send". Answer: "Read the director
  first (Recommended)". The controlling session recommended it against #1031's own
  recommendation, the limits page alone, and said so when it asked, because of how the limit
  meets the caps' enforcement: the WS server's send bucket is also 20 a second, with a burst of
  40 (queue item 36).

### Put by #1037, ruled on 2026-12-05

Asked by #1037's session on 2026-12-05, each alone, in this order. The controlling session had kept
the first out of the overnight instruction of 2026-12-03 ("the P13 question is one I do NOT decide
tonight"), so nothing here was decided on the maintainer's behalf. The figures are under P13 in
5.3.

- **What carries the director's pose feed.** Asked as: "P13: AR Eye's director republishes every
  pose as its own send (about 18 a second per player). With the WS caps enforced (#1029) it is
  refused from three players, heartbeats included, and peers hold it stale 1 to 3 times a minute.
  What should carry the director's pose feed?" Options: "One pose frame a tick (Recommended)":
  "The director publishes all poses together as a live publication, e.g. every 100 ms: about 11
  sends a second at any room size, all inside the RTC limit. A game change in a slice of its own;
  #1029 waits for it; no ALM limit changes. A non-neighbour's pose is up to one tick older.";
  "Scope limits by stream": "RTC limiter per sender and channel, server send bucket per session
  and topic. Protects the heartbeat and snapshot for every app, but pose events are still refused
  from three players. Changes the shared limiter and the caps' ruled shape."; "Raise the figures":
  "Raise the RTC limiter to about 120 a second, or the AR Eye deployment's server send rate to
  about 100 a second and 310 KB a second. No game change; the relay load a peer bears at six times
  today's figure is unmeasured."; "Change nothing": "#1029 merges as it is and the limits page
  states that the director loses poses, snapshots and heartbeats from three players. The measured
  state: director stale on its peers several times a minute." Answer: "One pose frame a tick
  (Recommended)" (queue item 37). A correction to an option not taken: the 310 KB a second of
  "Raise the figures" came from the 3,058-byte envelope; at the 4.7 kB a WS frame the runs
  measured it is about 470 kB a second.
- **A bucket of its own for the heartbeat.** Asked as: "With one pose frame a tick the director
  sends about 11 a second, so nothing in the repository comes near the WS send bucket. Should the
  heartbeat still get a bucket of its own (limits scoped by stream), to protect a later director
  that sends too much?" Options: "No, keep caps as ruled (Recommended)": "The caps keep one bucket
  per sender session. The limits page states that a sender past 20 sends a second loses heartbeats
  with everything else. No code; revisit if a second sender ever reaches the bucket."; "Yes, queue
  a slice": "A design-first slice scopes the server's send bucket by session and topic, and the
  RTC limiter by sender and channel. It changes the caps' ruled shape and needs a bound on the
  topics a session may open, or a sender multiplies its allowance."; "Yes, before #1029 merges":
  "The same change, but #1029 waits for it as well as for the pose-frame slice." Answer: "Yes,
  queue a slice", against the session's recommendation (queue item 38).
- **Finishing #1037.** Asked as: "#1037 (limits page, the opt-in measurement, the read, the plan
  record) is draft and now conflicts with main. Should I finish it now: merge main, record your
  two rulings in the plan, run the gates and a final review, mark it ready and stay with the
  gate?" Options: "Finish it now (Recommended)"; "Finish, no subagent"; "Record rulings, stay
  draft". Answer: "Finish it now (Recommended)".
- **Who takes the pose-frame slice.** Asked as: "The pose-frame slice (the director publishes one
  live pose frame a tick instead of one event per pose; changes AR Eye and Rallar Game's director
  channel): who takes it, and how does it start?" Options: "This session, design first
  (Recommended)": "Once #1037 is handed off I write a short design in its own draft PR (cadence,
  the frame's shape, what replaces the pose event, the channel declaration) and put its open
  points to you one by one before building."; "This session, build directly"; "Controller assigns
  it". Answer: "This session, design first (Recommended)".

### Put by #1078, ruled on 2026-12-05

Asked by #1078's session on 2026-12-05, each alone, in this order, after the design in
`playground/alm/alm-ar-eye-director-pose-frame.md` (queue item 37). Point 3 of the design, what
replaces the pose event, was not asked: the maintainer's instruction of the same day settles it,
"do not retain legacy, avoid duplicating code, prefer shared libraries, delete unused code, no
migration needed", so `director-player-state` goes, with its producer, receiver and message kind.

- **The cadence.** Asked as: "Item 37, point 1 of 5 — the cadence. AR Eye's director will offer
  one pose frame (all recent poses together) to a `live` channel whose publication stage sends at
  most one frame per cadence. The RTC carrier hands on 20 of the director's own sends a second;
  the snapshot (≤1/s), heartbeat (0.2/s) and shot, hit and pickup events share that. What cadence
  should the frame use?" Options: "100 ms (Recommended)": "10 frames a second; leaves about 9 of
  the RTC carrier's 20 for the snapshot, heartbeat and combat events. A non-neighbour's pose is up
  to 100 ms older than today."; "66 ms": "15 frames a second; about 4 left for everything else, so
  a busy fight's events spill to WS."; "50 ms": "20 a second, the lane's own rate; nothing left
  under the RTC limiter, so events and the snapshot go to WS."; "200 ms": "5 frames a second; the
  most headroom, but a non-neighbour's pose is up to 200 ms older." Answer: "100 ms
  (Recommended)".
- **The frame's shape.** Asked as: "Item 37, point 2 of 5 — the frame's shape. A frame holds the
  poses the director heard (at most six players' worth). A whole PlayerPose is ~1.5 KB of JSON
  (569 bytes of it the avatar profile); six whole poses make ~11 KB of payload in a ~12 KB
  envelope, against the 64 KiB payload and 128 KiB envelope limits. What should a frame carry?"
  Options: "Whole poses, last 1 s (Recommended)": "Each player's latest accepted PlayerPose, only
  if accepted in the last second. Receivers use the same validation and write as today; a player
  who stops sending drops out within a second instead of being repeated forever."; "Motion fields
  only": "Position, rotation, velocities, seq, sentAt: about a third of the bytes. Receivers merge
  into a held pose, and have nothing to show for a non-neighbour they hold no pose of until the
  next snapshot."; "Every pose in the snapshot": "All players the director's snapshot holds, fresh
  or not. Simplest to build, but repeats stale poses and keeps departed players alive past the
  10 s prune." Answer: "Whole poses, last 1 s (Recommended)".
- **The channel.** Asked as: "Item 37, point 4 of 5 — the channel (point 3 is settled by your
  instruction: the per-pose event is removed, no migration). Where should the director's live
  pose channel be declared? Note: AR Eye's director does not use rallar-game-authority-client.ts
  (that is the server-authority client Relic uses); its events go createRallarGameMatch → the
  game's director relay runtime → rallar.director.createRelay, whose output channel is
  `notification`. browser/rallar.ts measured 343.6 of its 344 KiB budget on 2026-12-03." Options:
  "Rallar Game match (Recommended)": "createRallarGameMatch declares a `live` channel beside its
  director relay (type <topic>.live.v1, a new envelope kind); the match handle gets a
  director-only publish and an onLive handler with the same fresh-director, room and epoch checks
  as events. Grows game/mod.ts's API snapshot; no measured bundle."; "Browser director relay":
  "rallar.director.createRelay gains a live output any director app could use. Grows
  browser/rallar.ts past its 344 KiB budget unless the budget moves."; "AR Eye app only": "AR Eye
  declares the channel itself via rallar.messages.room and does its own director checks. No
  shared change, but duplicates what Rallar Game owns." Answer: "Rallar Game match
  (Recommended)".
- **A frame older than a held pose.** Asked as: "Item 37, point 5 of 5 — a frame older than a pose
  the page already holds. Between direct neighbours the motion lane delivers a player's pose
  before the director's frame repeats it, up to 100 ms later. Today's guard on the remote-player
  map drops only a strictly older seq; an equal seq overwrites and refreshes lastSeenEpochMs. What
  should a receiver do with each pose in a frame?" Options: "Skip unless newer seq
  (Recommended)": "Apply a frame's pose only when its seq is newer than the held pose's, so a
  frame never moves a player back and never refreshes a pose the lane already delivered.";
  "Today's guard": "Drop only a strictly older seq; an equal seq overwrites and refreshes
  lastSeenEpochMs, as the per-pose event does now."; "Skip lane peers": "Ignore every player in
  the frame that the page has a ready motion-lane peer for; apply the rest with today's guard."
  Answer: "Skip unless newer seq (Recommended)".
- **The subagents' model.** Asked with the last as: "Subagent model for the build: the Fable
  weekly limit reads 98 % (all models 79 %). The brief says subagents run on Fable until the
  reset. Which model should the implementation subagents use?" Options: "Opus (Recommended)":
  "Fable is past your 90 % stop; Opus answers in this session now."; "Fable": "As the brief says,
  accepting that Fable may run out mid-build."; "No subagents": "This session builds it itself,
  test first." Answer: "Opus (Recommended)".

### Put by item 38's design, ruled on 2026-12-08

Asked on 2026-12-08, each alone, in this order, after the design of queue item 38 (limits scoped
by stream, P13). The record the controller kept states each answer as the design's recommended
option, not in its words, so this plan gives every option as the design put it and names the one
chosen.

- **Question 1, what a stream is (the key).** The item said "session and topic" and "sender and
  channel". Options: (a) topic and message type, one key for both carriers, the browser's channel,
  which separates the heartbeat with no game change, at the cost that a sender picks both strings
  and the key is a digest (recommended); (b) topic only, as worded, which leaves AR Eye's and every
  Rallar Game match's heartbeat in the pose frame's bucket until a game change gives it a topic of
  its own; (c) topic, type and room, which multiplies a page's floors by its rooms. Answer: (a).
- **Question 2, how a session's total stays bounded (changes item 10's ruled shape).** Options:
  (a) a floor per stream in front of the ruled session bucket, whose figures stay and become
  shared, a worst case of the ruled figure plus streams times the floor, 52 a second at the
  defaults (recommended); (b) a full bucket per stream with a bound on streams and no session
  bucket, 320 a second at 16 streams, and a page past the bound refused; (c) a bucket per stream
  under the ruled session bucket as a ceiling, which protects against one busy stream only.
  Answer: (a).
- **Question 3, the default figures.** Options: (a) a floor of 2 a second (burst 4) and 16 KiB a
  second (burst 32 KiB), 16 streams, a worst case of 52 a second and 512 KiB a second
  (recommended); (b) 1 a second (burst 2) and 16 KiB a second, 16 streams, a worst case of 36 a
  second, where a once-a-second snapshot sits on the floor's edge; (c) 2 a second and 16 KiB a
  second, 32 streams, a worst case of 84 a second and 768 KiB a second; (d) 5 a second (burst 10)
  and 64 KiB a second, 8 streams, a worst case of 60 a second and 768 KiB a second. Answer: (a).
- **Question 4, a stream past the bound.** Options: (a) it holds no floor and draws from the
  session bucket only, counted `floorless`, with no new refusal (recommended); (b) its send is
  refused with a new limit `streams`, in the refusal union, the counts, OpenAPI and the recipe.
  Answer: (a).
- **Question 5, the RTC carrier.** Options: (a) the same shape with constants in code, 20 a
  second shared and a floor of 2 a second for 16 channels (recommended); (b) leave the RTC
  limiter as it is and state it; (c) the same shape with figures the application configures.
  Answer: (a), as slice B.
- **Question 6, the measurement's saturator.** Options: (a) an opt-in knob in item 36's
  measurement, on no lane (recommended); (b) the room-send cell's stand-in client only; (c) both.
  Answer: (a).
- **Question 7, the order against the open branches.** Options: (a) slice A (WS server) now and
  slice B (RTC) after #1122 merges (recommended); (b) one pull request for both, after #1122; (c)
  slice B first. Answer: (a).
- **Question 8, a counting-only slice first.** The ruled figures were "enforced only after a
  counting-only slice". Options: (a) no, enforce with the slice, since it only admits more than
  today (recommended); (b) yes, count first, with a second slice and a counting branch to delete.
  Answer: (a).
- **Question 8 again, on the true premise.** Asked again on 2026-12-08, because its premise,
  "nothing admitted today is refused", was false (review 1 of slice A, M5; pinned in
  `send-admission.test.ts`). Asked as: "Item 38 slice A: your Q8 ruling ("enforce now, no
  counting slice") rested on the premise that nothing main admits would be refused. That premise
  is not quite true. Each stream's floor lets more sends through, and every admitted send still
  counts against the session's unchanged limits: 1,000 live messages and 4 MiB. A sender sending
  as fast as its floors allow (52/s instead of 20/s) can reach those limits sooner, in about 19 s
  instead of 50 s, if every message stays live for a long deadline. After that, a later send that
  main would have admitted is refused with the existing `live-messages` code. A test on the real
  code reproduces this. In the six AR Eye load runs, no send was refused by those limits on either
  build (peak 155 live of 1,000). The total stays bounded as before, and no new refusal code is
  added. How do you want to proceed?" Options:
  1. "Keep enforcing (Recommended)": "(a) No code change. Commit the reproducing test as a pin of
     this behaviour, and reword the PR's risk line and the plan's Q8 premise: no send main admits
     is refused for rate or bytes, but a sender at up to 52/s can reach its unchanged
     live-message limits sooner. Heartbeat starvation is fixed now."
  2. "Separate floor allowance": "(b) Floor-path sends get their own live-message allowance per
     sender, apart from the session's. Cost: a second ledger per sender, new limits for you to
     rule on, new counts, OpenAPI, recipe and doc changes, and more memory per sender in the worst
     case. It is not yet proven that this restores "main admits ⇒ slice admits" in every case."
  3. "Count first": "(c) Your original Q8 option b: ship counting only, and enforce in a later
     slice. Cost: the heartbeat starvation stays (2–7 of 12 heartbeats, gaps up to 25.5 s under
     load), plus a second slice and a counting branch to delete afterwards."

  Answer: "Keep enforcing (Recommended)".
- **Question 8, a third time, on a corrected premise.** Asked on 2026-12-09, because option 1 of
  the second asking stated that no send main admits is refused for rate or bytes, which was false
  (review 2 of slice A, N1; pinned in `send-admission.test.ts`). Asked as: "Item 38 slice A (WS
  send buckets by stream): a correction to the Q8 option you chose yesterday, "Keep enforcing".
  That option said: no send that main admits is refused for rate or bytes. A reviewer has shown
  that is not exactly true. The session's buckets hold fractional tokens, so the two builds can
  refuse a different single send. In the reproduced sequence (one stream: 4 sends, then 40 sends
  190 ms later, then 1 more 10 ms after), main refuses send #43 and admits #44. The slice admits
  #43 and refuses #44 with `send-rate`. Both admit 44 in total, so neither build lets more through
  or refuses more. Only which send gets refused differs. Nothing else changes. The heartbeat fix
  holds, the totals stay bounded, no new refusal code is added, and the AR Eye runs saw no rate
  refusal on either build without the saturator. Do you keep the ruling?" Options:
  1. "Keep enforcing (Recommended)": "No code change. Commit the sequence as a test that pins this
     behaviour, and reword the PR, the plan and the Q8 record to the proven claim: the same total
     is admitted, but at a bucket edge a different single send can be refused."
  2. "Reconsider Q8": "Hold the slice. I bring Q8's options back with this corrected premise
     (including counting first and enforcing in a later slice)."

  Answer: "Keep enforcing (Recommended)".
- **Question 8, a fourth time, on the fuzzed premise.** Asked on 2026-12-09, because the third
  asking's premise, that only which send gets refused differs, holds for the pinned sequence only
  (review 3 of slice A, M1; a fuzz of 9,000 single-stream sequences on both builds). Asked as: "38A
  Q8, a small correction to yesterday's premise. You kept "Keep enforcing" on this premise: "Both
  admit 44 in total… Only which send gets refused differs." That is exact for the one pinned
  sequence, but not in general. A reviewer fuzzed 9,000 random single-stream sequences on both
  builds. The slice never admitted fewer in total than main, and never fell behind at any point.
  Under dense load (about 40 sends a second), it admitted 2 to 7 more per run. But it also refused
  up to 11 sends per run that main would have admitted. Those are different sends, not more refusals
  overall. So the floors never cost a sender throughput, but more than one send can differ. Do you
  keep the ruling?" Options:
  1. "Keep enforcing (Recommended)": "No code change. The README, plan, limits page, runbook and PR
     state: the floors never admit fewer in total than main (fuzzed, 9,000 sequences), but under
     load several individual sends main admits can be refused send-rate while others main refuses
     are admitted. The pin stays as the exact-sequence example."
  2. "Reconsider Q8": "Hold the slice. I bring Q8's options back with this corrected premise
     (including counting first and enforcing in a later slice)."

  Answer: "Keep enforcing (Recommended)".
- **Question 8, a fifth time, on the full premise.** Asked on 2026-12-09, because the fourth
  asking's premise, that the floors never cost a sender throughput, holds for the rate buckets only
  (review 4 of slice A, I1; pinned in `send-admission.test.ts`). Asked as: "38A Q8: I must correct
  one sentence I gave you in the last question, "the floors never cost a sender throughput." That
  holds for the rate buckets only. The full, proven picture has two parts. (1) Rate and bytes:
  across 9,000 fuzzed sequences, the floors never admit fewer in total; under load, several
  individual sends differ. (2) The 1,000-live-message ledger, which you saw in the second asking: a
  floor can fill it with long-deadline sends that main would have refused. Short sends are then
  refused `live-messages` until those expire. A reviewer built such a sequence: 17 streams,
  30-minute deadlines, then 1-second sends. Main admitted 1,839 and the slice 1,000, 46% fewer. Do
  you keep the ruling?" Options:
  1. "Keep enforcing (Recommended)": "No code change. Every place states both parts: rate buckets
     never admit fewer in total (fuzzed); a sender whose floor sends fill the live-message ledger
     with long deadlines can admit fewer, as the reviewer's sequence shows (pinned as a test)."
  2. "Reconsider Q8": "Hold the slice. I bring Q8's options back on this full premise, including
     floor sends not counting toward the ledger, or counting first and enforcing later."

  Answer: "Keep enforcing (Recommended)".
- **Question 8, a sixth time, on the corrected bytes premise.** Asked on 2026-12-09, because part
  (1) of the fifth asking said that by rate and by bytes the floors never admit fewer in total,
  which is false for bytes (review 5 of slice A, I1; pinned in `send-admission.test.ts`). Asked as:
  "38A Q8, one more correction. In the last question I said that, by rate and by bytes, the floors
  never admit fewer sends in total. The rate half holds. The bytes half is false: across those 9,000
  fuzzed sequences every payload was 'hello', so the bytes bucket never filled. A reviewer has now
  built a single-stream sequence on the real code, with valid payloads under 64 KiB and no ledger
  involved. Main admits 11 sends; the slice admits 9 (18% fewer) but more bytes (529,517 against
  516,743). The cause: the first send uses the stream's floor, which leaves session bytes free for
  one more 64 KB send, and three later 17 KB sends no longer fit. So a byte-bound sender can admit
  fewer, but larger, sends. The ledger part is unchanged. Do you keep the ruling?" Options:
  1. "Keep enforcing (Recommended)": "No code change. Every place states three parts: the rate
     bucket never admits fewer in total (fuzzed); a byte-bound sender can admit fewer, larger sends
     (this sequence, pinned as a test); and the live-message ledger part as before."
  2. "Reconsider Q8": "Hold the slice. I bring Q8's options back on this full premise, including
     floors that take rate only and leave bytes to the session bucket."

  Answer: "Keep enforcing (Recommended)".

### Put by item 17's design, ruled on 2026-12-08

Asked by the controlling session on 2026-12-08, each alone, after the design of queue item 17 (R20's
four cases), with each option's cost as the design gives it. Slice A builds questions 1, 2 and 4;
slice B (#1125) builds question 3 and states question 5's limit.

- **The AppInbox question (question 1).** Put word for word as the design's section 5.1 gives it,
  its conditional row 4 included:

  > This writes outside AppInbox. It departs from the rule "AppInbox is mandatory for incoming database
  > mutations".
  >
  > To carry out your 2026-11-29 ruling "Fix it on the second path", the approved store
  > `alm-inbound-admission` would rewrite one more thing in transactions it already opens.
  >
  > Rows written, all in `runtime_state_store`, namespace `<namespace>:inbound:admission`:
  >
  > 1. The message-owner row `<namespace>:msg-owner:<msgId>:<senderId>` of a held message that a newer
  >    message of its supersedence key replaces: `deliveredLocally` `true` → `false`. Path: a WebSocket data
  >    frame → `WsQueueBoxServerSocketIngress` → `inboundRuntime.admitIncomingMessage` → `commitBundle` →
  >    `PSqlAdmissionWorkBackend.write`; and the replay of a parked admission. Transaction: the newer
  >    message's admission commit. First guard: the bundle's observation fence.
  > 2. The same row of a message whose ordered delivery completes without handing it to the application:
  >    `true` → `false`. Path: the store's work lane, on a `release-buffered` or `dispatch-local` row an
  >    admitted frame wrote → `ALInboundOrderedDelivery.complete` → `commitDeliveryCompletion` →
  >    `PSqlAdmissionWorkBackend.write`. Transaction: the completion's own. First guard: the stored slot and
  >    progress equal the ones read.
  > 3. The same row in the release's commit, which already rewrites it whole: it writes `false` when the
  >    release delivers nothing.
  >
  > Each rewrite is a compare-and-set on the owner row's revision. Each also restates the row's expiry, by
  > the rule the release's rewrite uses today, because the write port takes an expiry and the read port does
  > not return one. [If question 3 is answered (a): 4. The buffered slot row of a held copy, `set-buffered`,
  > which today records a later copy's carrier while the gap stands, is also written for a copy that arrives
  > after the gap closed and before the release. Same path and commit as today's.]
  >
  > What AppInbox would cost instead: not measured. As stated on 2026-11-29: a transaction and a queue wait
  > per correction, and a repeat that arrives in that gap still reads `delivered`.
  >
  > Which do you choose?
  >
  > 1. Approve the rewrite in the approved store, on these paths and commits, recorded in the store's
  >    registry entry (Recommended).
  > 2. Through AppInbox: each completion without a delivery enqueues a command that rewrites the row in an
  >    AppInbox transaction.
  > 3. No write: keep the cases as a stated limit for 1.0.

  Answer: "Approve, in store entry (Recommended)". Question 3 was answered with its first option, so
  row 4 is approved with the rest.
- **What a later copy is answered once the owner row reads `false` (question 2).** Options:
  `subtree-complete-not-subscribed` for the frozen audience and the unicast addressee
  (Recommended); the same for the frozen audience only; silence, with a third state on the row.
  Answer: "not-subscribed, both (Recommended)": `subtree-complete-not-subscribed`, for the frozen
  audience and the unicast addressee (slice A).
- **The window before the release (question 3).** No write at the completion can undo an answer
  sent before it. Options: hold the answer while the deferred slot is still stored, recording the
  copy's carrier on the slot, so the release answers every recorded carrier (Recommended; a copy
  that arrives between a release's commit and its completion waits one more retry); hold the
  answer and record nothing; state it as the one remaining limit. Answer: "Hold and record"
  (slice B, #1125).
- **The owner row's expiry on the rewrite (question 4).** Options: restate it by the release's rule
  (Recommended); keep the stored expiry, which needs the read port to return it. Answer: "Restate by
  release rule (Recommended)" (slice A).
- **Scope beyond the four (question 5).** An unordered message, and an ordered one admitted in
  order, are answered `delivered` at admission, before dispatch. Options: leave it out and name it
  on the limits page (Recommended); design it as its own slice. Answer: "Leave out, name as limit
  (Recommended)": left out of item 17 and named on the limits page (#1125).
- **A copy recorded during the release's completion (asked after slice B's review).** Each new
  carrier and peer pair a held copy records between a completion attempt's read and its write made
  that attempt lose, and three in a row handed a message the application already held back to be
  dispatched again (reproduced on the store). Options: leave the recorded pairs out of the
  completion's compare-and-set guard, so such a copy is answered at its next retry, as question 3's
  answer already allows, with no new write (Recommended); stop holding once the release has
  committed, with a `released` marker written on the slot in the release's commit, a decoder change
  and a new AppInbox question; state it as a limit. Answer: "Narrow the guard (Recommended)"
  (slice B, #1125).

### Put by S7's count, ruled on 2026-12-09

Asked by the controlling session on 2026-12-09, after the WS server counted each ordered send past its
track's rate (item 10, step 1) and a trial refusal ran the ALM lane over `ws` at full scope.

- **S7-T2, the lane's raised cells.** The question, word for word: "S7 (item 10), the server's
  per-track rate. The WS server now counts every ordered send that goes over 2 a second (burst 2)
  on its track, and that part is built. In the 34 lane cells that run an ordinary browser over ws,
  the count stayed at 0. But 17 lane cells deliberately raise the browser's own limit to 1,000 a
  second, under your ruling 6 of 2026-12-02, to stress ordering, loss and jitter. When the server
  refused over-rate sends at 2 a second, it refused 232 of those cells' sends, and 4 of the 6
  two-agent ones failed. That would turn the required ws full-scope lane red. How should the lane
  meet the server's refusal?" Options: "Raise it on the lane's API (Recommended)", "Pace the stress
  cells to 2/s" and "Count only for 1.0". Answer: "Raise it on the lane's API (Recommended)". Built
  in #1150: both `test:rallar:full-stack:*:alm` scripts start the API with
  `RALLAR_WS_CAPACITY_LIMITS_JSON` raising `sender.trackSendRate` to 1,000 a second, burst 1,000,
  every other figure the default, pinned by `packages/tests/repo/alm-observation-workflow.test.ts`;
  the production default stays 2 a second (its burst raised to 4 by S7-T3).
- **S7-T3, the server's headroom.** Put on review finding I1 of #1150 (maintainer, 2026-12-09). The
  question, word for word: "#1150 (server-side track rate): an honest browser can be refused. The
  browser counts each ordered send against 2/s (burst 2) when the app offers it, but the server
  counts the same figures when the frame arrives. Network delay can bunch frames together, and then
  the server refuses sends the browser allowed. I reproduced this on the PR's head: three sends
  offered at 0, 0 and 500 ms that arrive at 30, 30 and 510 ms → the third is refused; five sends at
  2/s flushed together → three refused. The docs and PR body say "an honest client is never
  refused". What should the server do?" Options: "Server headroom (Recommended)": "The server keeps
  2/s long-term but allows a larger burst than the browser, e.g. 4, which absorbs about 1 s of delay
  bunching. The docs state that bound instead of "never". It still stops a modified client from
  running faster than 2/s."; "Same figures, restate": "Keep the server at the browser's exact 2/s,
  burst 2. The docs replace "never refused" with: an honest browser can be refused when network
  delay bunches its frames, and it gets the overloaded NACK.". Answer: "Server headroom
  (Recommended)". Built in #1150: `sender.trackSendRate` defaults to 2 a second, burst 4, so an
  honest track whose frames arrive at most `(4 - 2) / 2` = 1 s more bunched than the browser offered
  them is admitted, and a send past that is refused `track-rate` with the `overloaded` NACK.

### #1031's decisions under the overnight instruction of 2026-12-02, confirmed on 2026-12-03

The maintainer's words that evening: "When there are questions, choose the recommended approach for
me and continue." Each entry is a question #1031 would have asked, every option, the option taken
and what it costs if wrong. On 2026-12-03 the maintainer went through all thirteen, each asked
alone with its options, and confirmed each as built; the answer is quoted at the end of its
entry. None dispatches a hosted run, weakens a gate or writes outside
AppInbox. Merging #1031 selects the supported-manifests run on the `main` push, as every change
under `packages/shared-test/rallar-bb-test` does; that run will be the changed materialiser's
first hosted use, on five manifests that name no principal and that it materialises byte for byte
as before (pinned by its tests).

- **How a rate above the cadence is parameterised (P1, P12).** Options: a required `lateness`
  parameter, `not-measured` or `measured`, which turns diagnostics on on the publishers' pages
  (taken); measure whenever the interval is under the cadence, with no parameter; read the
  boundaries from the subscribers' arrival times, with no diagnostics. If wrong: one parameter and
  its validator are renamed or removed; the figures stay. Confirmed: "A required `lateness` parameter (Recommended)".
- **Where the regime starts (P12).** Options: at a send interval not longer than the cadence,
  P12's "at or above the cadence" (taken), which also refuses the unmeasured point at exactly the
  cadence that `main` admitted; only under the cadence. A point at or above it retains one value
  and has no loss and no churn, each refused. If wrong: one comparison and three refusals change. Confirmed: "At or above the cadence (Recommended)".
- **What such a point gates (P12).** Options: nothing that depends on lateness: every offered
  frame staged, every staged value settled, no boundary less than a cadence after the one before,
  and each subscriber getting `minReceiveRatio` of what its room's stages measured admitted
  (taken); a share of the grid's admissions, which the ruling rules out; report only, which a
  broken run would pass. If wrong: the test's gates are replaced once P12 is decided again. Confirmed: "Nothing lateness-dependent (Recommended)".
- **The lateness points (P1).** Options: `one-room` with its lateness measured at 500, 100 and
  50 ms, three runs each (taken); the point above the cadence alone. If wrong: two points are
  removed. Confirmed: "500, 100 and 50 ms (Recommended)".
- **How the games' frames are measured (P1).** Options: from the games' own builders and the
  product's sender in vitest, pinned exactly (taken); captured from a running two-player match in
  a browser; both. If wrong: the capture is added; the pins stay as its cross-check. Confirmed: "From the games' builders (Recommended)".
- **Which sizes the points send, and how (P1).** Options: an AR Eye pose as its director
  republishes it (1,867 bytes) and a Relic motion frame (464 bytes) with the game's rate as the
  cadence, offered above it so the lane stays busy, and the eight-player arena snapshot (21,084
  bytes) once a second (taken); the same sizes all at the family's 500 ms; every measured kind.
  If wrong: three points' parameters change. Confirmed: "Three sizes at game rates (Recommended)".
- **The motion point's carrier, after it failed over `rtc` (P13).** Asked as: "The motion point
  failed its delivery gate in three runs of three: the RTC carrier refused 266 to 269 of about 950
  admitted frames, `rate-limited`. What should the point do?" Options: run it on
  `rtc-with-ws-fallback`, keep the gate, and record the `rtc` result as a finding (taken); keep it
  on `rtc`, red, as the witness; take the refused hand-offs out of the gate. If wrong: one word of
  the point changes. Confirmed: "Run on rtc-with-ws-fallback (Recommended)".
- **Where a hosted manifest's principals are resolved (P1, G4).** Asked as: "A recipe cannot carry
  a principal it learns during the run into a grant's path. How do a hosted manifest's roles get
  their principals?" Options: when the run is materialised, the manifest naming each grantee by
  its agent and the materialiser replacing it from a file the runner gives it (taken); in the
  recipes, each member announcing its principal and the owner granting from what it heard, which
  needs a harness-runtime change that ships in the headless agent's bundle; not now, only a
  room-topic manifest. If wrong: the materialiser's input and one resolver module are removed; the
  manifest and its tests stay. Confirmed: "When the run is materialised (Recommended)".
- **Which point the manifest runs (P1).** Options: `granted-one-room`, five agents for 30 s, the
  smallest point that needs a principal (taken); the first rung's room of 15, which needs none.
  If wrong: one more entry is added. Confirmed: "granted-one-room, 5 agents (Recommended)".
- **The materialiser refuses any manifest that still names a principal (P1).** Options: refuse
  every materialised manifest whose text holds `{principal:`, and one that names principals when
  no file is given (taken); pass an unresolved manifest on and let its first grant fail in the
  run. If wrong: two refusals are removed. Confirmed: "Refuse it (Recommended)".
- **The lane's resolver admits a principal that is itself a placeholder (G4).** Options: check for
  a malformed placeholder before substituting, so `{principal:agent-2}` can be re-keyed to
  `{principal:controller-02}` with the one resolver (taken); a second function for re-keying. If
  wrong: one hunk is reverted and the re-keying gets its own function. Confirmed: "One resolver, check first (Recommended)".
- **The family's subscribe command id (P1).** The hosted manifests' test refuses any manifest
  string that holds "token". Options: rename the family's `-subscribe-token` command to
  `-subscribe-election` (taken); exempt the family's manifest from that check, which would weaken
  it. If wrong: the id is renamed back and the hit is classified in that test. Confirmed: "Rename the command (Recommended)".
- **No change to the hosted runner tonight (P1).** Options: leave the step that reads each
  agent's principal unbuilt, since only a hosted run can prove it, and have the materialiser
  refuse the manifest until it exists (taken); write the step unrun. If wrong: nothing to undo. Confirmed: "Left unbuilt (Recommended)".

### Rulings of 2026-11-27 to 2026-12-02 on the work in progress

Each with what was asked and the answer as recorded, in the order of the items it concerns. Where
an item's note holds the detail, the line names the item.

- **Hop order under load (R1), 2026-11-29.** Decision 18, asked by the maintainer's other session
  and recorded in its comment on #976 at 12:50 UTC: "Option 1. Check
  https://github.com/intact-software-systems/ar-eye-hunter/pull/976 for rulings not yet in main",
  option 1 being "No: limit plus refusal (Recommended)". The question and every option are quoted
  under decision 18 above (R1, queue item 21).
- **Exit criterion 2 (R1), 2026-11-30.** Asked: "Exit criterion 2 of the ALM 1.0 plan reads: 'No
  silent loss or duplication is known in the 1.0 modes. Every Blocker in 5.1 and 5.7 is closed, and
  every Decide and Should is either closed or printed in a limits page an application developer
  reads. R1 is read closed in the measurement cell of #927, at its reference shapes.' Its last
  sentence no longer fits decision 18 ('No: limit plus refusal'): no lever is built, so R1 will
  never read closed in that cell. The plan says amending the criterion is yours. How should the
  last sentence read?" Options: "Refusal plus ceiling (Recommended)": "'R1 is closed by its typed
  refusal on `main` and its ceiling in the limits page, the ceiling measured on `main` in the cell
  of #927 (#1002).' The cell still measures the figure; it no longer has to keep up."; "Drop the
  sentence"; "Keep it as written". Answer: "Refusal plus ceiling (Recommended)". Section 6 carries
  the amended sentence.
- **R1's design, rulings 1 to 5, 2026-11-29.** Asked one at a time on #1002, each with its options
  and the answer word for word. Each was answered with its recommended option. A correction,
  2026-12-02: rulings 1 and 3 were asked with "2/s in 3 of 4" runs at +5 ms, and are quoted below
  as asked. At +5 ms, 2 a second kept up in 2 of 3 runs (runs 1, 12 and 16 of the room-send cell's
  R1 table; run 1 missed); run 11, counted as the fourth, was at +0 ms. Ruling 3's reason holds on
  the corrected count: 2 a second is the highest rate that kept up in most runs at +5 ms (2 of 3,
  against 1 of 3 at 3 a second).
  - Ruling 1, where the refusal is decided. Question: "R1 (decision 18), question 1 of 5: a
    hop-ordered track (one that names an orderingKey, or over RTC a seq) faster than the ceiling is
    to be refused with a typed value. On main as merged, one track at +5 ms kept up at 2/s in 3 of 4
    runs and at 3/s in 1 of 3 (19 runs, loaded host). Over pure RTC no ceiling is measured; the WS
    server never sees those sends. Where should the refusal be decided, and on which carriers?"
    Options: "Browser, every carrier (Recommended)": "At the send's first admission in the browser,
    where its sequence is minted, on ws, rtc, rtc-with-ws-fallback and ws-then-rtc. A token bucket
    per track, in memory, shared by the session's carriers and charged once per msgId. A refused
    send takes no sequence, so the track has no gap. rtc-with-ws-fallback can move a track onto the
    WS server at any send, so a fast RTC track would stall the server at fallback. The WS server
    adds no refusal here; a client that skips the check is asked later (question 4)."; "Browser,
    WS-bound only": "The same browser check, but only for sends that can reach the WS server: ws,
    ws-then-rtc and rtc-with-ws-fallback. A send on pure rtc is not rated, because no ceiling is
    measured there."; "WS server only": "At the WS server's socket ingress, per track, in memory
    beside the caps' sender gate. The sender reads the caps' overloaded NACK after its sequence is
    taken, so receivers see a gap. Pure rtc is not rated. Meets the ws-queue-box-server files of
    four open pull requests (#984, #994, #997 and the caps work)." Answer: "Browser, every carrier
    (Recommended)".
  - Ruling 2, what the sender reads. Question: "R1, question 2 of 5: the browser refuses a
    hop-ordered send past its track's rate at the send's first admission, before any carrier attempt
    (ruling 1). What should the sender read? Today a send that would pass the session's volatile
    bound ends `rejected` with failure { kind: 'refused', reason: 'capacity', limit: 'admissions' |
    'bytes' | 'age' | 'tracks' }. `capacity` triggers no fallback to the other carrier. Edge-order
    channels and unordered sends are never charged." Options: "Capacity + limit, usage
    (Recommended)": "`rejected` with { kind: 'refused', reason: 'capacity', limit:
    'ordered-track-rate' }, and a reason that states the figure and the wait. Retryable: the send
    takes no sequence, so a send that names no seq takes the next one when retried, and a send that
    stated seq retries the same seq. readUsage() states the figure as orderedTrackRate: {
    sendsPerSecond, burst }, so a page can pace itself without sending to learn it. Widens the
    public `limit` union by one value."; "Capacity + limit only": "The same refusal value and retry
    rule, with nothing added to readUsage(). A page learns the figure only from a refusal's reason,
    or from the limits page."; "A new refusal reason": "`rejected` with { kind: 'refused', reason:
    'rate-limited' }, a new value of the refusal reason union, kept apart from the volatile bound's
    `capacity`. Code that switches on `reason` sees one more value. (Note: `rate-limited` already
    exists as an unroutable reason that does trigger fallback; this would be a refusal that does
    not.)" Answer: "Capacity + limit, usage (Recommended)".
  - Ruling 3, the figures. Question: "R1, question 3 of 5: the figures of the per-track token bucket
    (rate R a second, burst B). Measured on main ba2b97dad: one track at +5 ms kept up at 1/s in 1
    of 1 runs, 2/s in 3 of 4 (the miss was the first run, at load 29), 3/s in 1 of 3, 4/s in 0 of 3,
    and 5/s in 0 of 2. The host's load was 13 to 58 on 12 cores. The record is about 3/s in #885's
    harness on a quiet host. The cell offers a steady rate, so no burst is measured. The figures are
    configuration: a default constant with a composition seam, as the volatile limits are. Which
    figures?" Options: "2 a second, burst 2 (Recommended)": "The highest rate that kept up in most
    runs at +5 ms on main as merged. The burst is one second's sends; it is not measured. The limits
    page states the ceiling as about 2 a second at +5 ms and gives the figures of the runs, the
    loaded host included."; "3 a second, burst 3": "The figure on record, from #885's harness on a
    quiet host. On main as merged in the cell on a loaded host it held in only 1 of 3 runs."; "1 a
    second, burst 1": "The only rate with no miss, from one run. It leaves the most margin and
    refuses the most."; "Measure on a quiet host first": "Rerun the boundary cells (2 to 4 a second
    at +5 ms, three runs each) on a quiet host or hosted runner before fixing a figure. R1 stays a
    Blocker meanwhile." Answer: "2 a second, burst 2 (Recommended)".
  - Ruling 4, a client that skips the browser's check. Question: "R1, question 4 of 5: a client that
    skips the browser's check (a modified client) can still send a fast hop-ordered track over WS.
    The caps' sender rate (20/s, burst 40, per session, not per track; #994 counts it and refuses
    nothing yet) does not bound one track. A fast track also slows other senders: on #885's build,
    one track at 5/s left five unordered publishers complete, but at a read p50 of 0.83 and 1.44 s
    against 0.45 s. Over pure RTC nothing on the server sees the send. What should bound such a
    client? R1 closes on the browser refusal either way." Options: "A caps limit, in caps work
    (Recommended)": "One more limit in the caps' in-memory sender gate (S7): a send rate per sender
    track, its figure configuration (default 2/s, burst 2). It follows the caps' rulings: counted
    first, then refused with the caps' one overloaded NACK. Built in the caps slices (queue item
    10), after #994, not in this slice. It writes nothing to a database. Over RTC it stays a stated
    limit."; "Stated limit only": "No server enforcement. The limits page states that a modified
    client can run a track faster than the ceiling over WS, slowing the server's ordered path for
    others, bounded only by the caps' 20/s per sender."; "In this slice": "Add the server's
    per-track rate here, beside the browser refusal. It meets the ws-queue-box-server files of the
    open caps and R21/R22 pull requests, so this slice waits for #994." Answer: "A caps limit, in
    caps work (Recommended)".
  - Ruling 5, the limits page. Question: "R1, question 5 of 5: decision 18 says \"State the ceiling
    in the limits page\". No limits page exists yet; queue item 9 (A5) is to write it, collecting
    R4, R17, R19, P10, P11, T2's three, the caps' and the live-path repair's limits. Where does R1's
    ceiling go in this slice?" Options: "Start docs/alm-limits.md (Recommended)": "Create the limits
    page now, as docs/alm-limits.md, with R1's entry: the ceiling of about 2 a second at +5 ms on
    main, with the runs and their loaded host; the figures the browser refuses at; the refusal
    value; and \"for a faster stream, use edge order (order: 'edge')\". Queue item 9 adds the other
    stated limits to the same page. The API reference links to it."; "API reference only, for now":
    "State the ceiling and the refusal in the API reference's ordering section only. Queue item 9
    creates the limits page and moves the sentence there. R1 closes on that sentence." Answer:
    "Start docs/alm-limits.md (Recommended)".
- **R1's build, rulings 6 to 8, 2026-12-02.** Asked one at a time on #1002 while it was built, each
  with its options and the answer word for word.
  - Ruling 6, the lane cells that burst on one ordering key. Question: "R1 build: since the refusal
    is on (2 sends/s, burst 2 per hop-ordered track, every browser session), 12 ALM lane cells that
    burst on one ordering key would now be refused: buffered-track-drains (66 at once),
    churn-bounded-tracks, lost-stream-start and -bounded, seeded-jitter-stream,
    granted-rtc-ordered-relay, ordering-resync, ordering-gap-repair (hosted), relayed-gap-renewal,
    the two ordered topic-subscription cells, and capacity-tracks. Their subject is ordering
    mechanics under bursts (gap repair, resync, drain, entry). How should those cells run?" Options:
    "Raise the figure per cell (Recommended)": "Add a harness connect option almOrderedTrackRate,
    exactly as almVolatileLimits is, and have each bursting cell reconnect with a raised figure, so
    it keeps testing ordering mechanics under bursts. The figure is configuration (design section
    6). The new ordered-track-rate cell runs at the shipped default and proves the refusal. Cost:
    the lane exercises hop order at rates an app can no longer send (a modified client still can,
    over WS)."; "Pace each cell": "Rewrite each bursting cell to send at most 2 a second with a
    burst of 2, so the lane runs only shapes an app can send. Cost: cells whose subject is a burst
    (buffered-track-drains, seeded-jitter-stream, the gap cells) lose what they test or get much
    slower; some may need redesign."; "Raise for the lane as a whole": "The runner connects every
    lane session with a raised figure, and only the ordered-track-rate cell reconnects at the
    shipped default. No per-cell edits, but no lane cell runs at the shipped figure except the new
    one." Answer: "Raise the figure per cell (Recommended)".
  - Ruling 7, `ordering-resync`, the one cell that cannot raise the figure. Question: "R1 lane,
    ordering-resync (over rtc and rtc-with-ws-fallback; it is in hosted manifest 18): your ruling 6
    says bursting cells raise the figure per cell. This one cell cannot raise it at its own first
    connect in the hosted combined recipe, which keeps only one prologue. A mid-cell reconnect would
    move the cell to the end of manifest 18. Its burst is seq 299 and 300 after seq 1 is
    acknowledged. How should it run?" Options: "Pause before the pair (Recommended)": "Wait 600 ms
    (one refill) after seq 1's acknowledgement, before 299 and 300; nothing else in the cell
    changes. Its subject, the resync after a gap past the repair window, does not depend on the
    pace: 299 and 300 still go back to back inside the burst of 2. Manifest 18 keeps its order and
    gains this wait."; "Reconnect raised, reorder": "Reconnect the sender with the raised figure
    inside the cell, as ruling 6 reads, and accept that the hosted combined recipe moves
    ordering-resync to the end of manifest 18 (its closing-senders pin is updated)." Answer: "Pause
    before the pair (Recommended)".
  - Ruling 8, the shared limits decoder's home. Question: "R1 build: the three limits decoders
    (volatile bound, publication stage, ordered track rate) now share one decoder,
    decodePositiveIntegerLimits, in a new file
    packages/shared/api/decode-positive-integer-limits.ts. That new file takes packages/shared/api
    past its reviewed directory-density cap, so the implementer raised the cap from 27 to 28 in
    scripts/repo-style-check/reviewed-dispositions.mjs, with its pin test. Putting the function
    inside exact-object-decoding.ts instead would give that file 13 runtime exports, which the style
    check flags for a split review. Which do you approve?" Options: "Confirm the cap at 28
    (Recommended)": "Keep the decoder in its own file beside exact-object-decoding.ts and approve
    the reviewed density of packages/shared/api at 28, with its reason recorded in the disposition
    entry."; "Into exact-object-decoding.ts": "Move the decoder into exact-object-decoding.ts,
    restore the cap to 27, and register that file's 13 runtime exports as a reviewed export-count
    disposition instead."; "Another home": "Put the shared decoder in another feature folder (say
    which); the cap stays 27." Answer: "Confirm the cap at 28 (Recommended)".
- **The torn read and the live path (slice 1), 2026-11-27.** R16: design the live-path repair now,
  not the recommended option; R17: a stated limit, which closes it. A failed NOTIFY was to be a
  stated limit until the design answered; the design's ruling M7 replaced that.
- **The live-path repair's design (R16), 2026-11-27.** M1, the server resends receipted sends to
  uncounted recipients; M2, the schedule lives in memory, with no database write; M6, the contract
  of the design's section 9 with six stated limits; M7, a failed NOTIFY is published again for
  every at-least-once send; M8, hop order on an undeclared topic is a stated limit decided with
  the edge-order plan's ruling 6; M9, the repair may be built while the AppInbox review is open.
- **The live-path resend's plan (R16), 2026-11-28.** Whether a missed copy is still resent when
  its sender is no longer connected: "Check membership, not presence (Recommended)". Which topics,
  against the live-only fan-out that declared topics also take: "Every live-only topic open to all
  members (Recommended)"; granted topics are left out and stated as a limit. A recipient that
  reconnects after the last resend: "Keep the schedule, state the window (Recommended)", about
  6 s of the send by default, a later reconnect named by `timed-out`. Asked in the rule's words,
  "This writes outside AppInbox", whether the tick ends a receipt it finds complete: "Do not build
  it (Recommended)"; and whether it counts a recipient that left the room as outside: "Do not
  build it (Recommended)"; so the resend writes to no database. A floor under a sender-set
  schedule: "The send's own figures, with a floor (Recommended)", never sooner than 2 s after the
  last copy and never more than three times. A recipient whose ACK was lost: "State it as a limit
  (Recommended)". How far M7's "every at-least-once send" reaches: "Cover (a), state (b) and (c)
  as limits (Recommended)", that is, cover a send with no room, and state granted topics and the
  server's own and forwarded publications as limits. After the room-send cell's run at 30 sends a
  second: "Keep 2 s, state the limit (Recommended)". After the `ws` cell
  `missing-recipient-retry` failed its first CI run on #968: "Fix the test (Recommended)".
- **The live resend's allowance (R16), 2026-11-29.** Asked in #977 and quoted in its body: "When a
  recipient misses a message, the server resends it, but each server process allows itself only 50
  resends a second, shared by every sender on that process. In a measured run with 10 senders at 6
  messages a second and one recipient that never answers, every process hit that 50-a-second limit.
  The slowest 1% of first resends then came 3.8 s after the first copy, not 2 s. No message ran out
  of time. Separately, one sender alone at 20 a second filled its own limit of 128 waiting resends,
  and 24 of its messages were never resent. What should happen to the 50-a-second allowance?"
  Options: "Keep it, state limit (Recommended)": "Keep the shared 50-a-second allowance as it is.
  README limit 14 states the measured figures, including the 3.8 s tail and the 24 sends one fast
  sender loses. A per-sender share stays with decision 11, for later."; "Give each sender a share
  now": "Change the allowance in this PR so that one busy sender cannot delay the other senders'
  resends on the same process. This adds a design and code change, its tests and new runs to #977."
  Answer, as the body records it: "Keep it, state limit." README limit 14 states these figures
  (R16, decision 11).
- **The live-path findings (R21, R22), 2026-11-29.** R21, a unicast outside a room to an addressee
  on another server, never delivered. Options: fix it in its own slice (Recommended), state it as a
  limit for 1.0, refuse such messages for now. Ruled: "Fix it in its own slice (Recommended)":
  design a cross-server path as room messages have, bring the design first; any write outside
  AppInbox it needs is asked separately with an AppInbox option. R22, a room unicast of 8,000 bytes
  or more, which reaches nobody while its sender reads `admitted`. Options: fix it in its own slice
  after part B (Recommended), refuse at the door with a NACK, state it as a limit. Ruled: "Fix it in
  its own slice (Recommended)"; design first; any write outside AppInbox asked separately with an
  AppInbox option.
- **R21 and R22, whether 1.0 waits for the two fixes, 2026-11-29.** Asked by the maintainer's other
  session and recorded in its comment on #976 at 12:50 UTC: "A difference I introduced. #976
  classes R21 (a room-less unicast does not reach an addressee on another server) and R22 (a room
  unicast of 8,000 bytes or more reaches nobody) as Should, from your ruling this afternoon, 'Fix
  it in its own slice (Recommended)'. The options you just picked here said each is 'a 1.0 Blocker
  until it is fixed'; that wording was mine, not the plan's. Both are to be fixed either way. Does
  1.0 wait for the two fixes?" Options: "Yes: both are Blockers (Recommended)": "1.0 is not called
  until both fixes are on main. Each is a message the server admits and nobody receives, with no
  error at the sender, on the cluster 1.0 runs on. #976's class for both changes from Should to
  Blocker."; "No: both stay Should": "The plan stands as #976 has it: both are fixed in their own
  slices, design first, and 1.0 does not wait for them. If a fix is not on main at 1.0, its limit
  is printed in the limits page."; "R22 Blocker, R21 Should": "Only the large room unicast holds
  1.0, since room sends are the mode with consumers; a room-less unicast across servers stays
  Should." Answer: "Yes: both are Blockers (Recommended)" (R21, R22).
- **R21 and R22 asked again, 2026-11-29.** The same session asked both a second time by mistake,
  from an older head of this plan, and recorded it in the same comment. The answers agree with
  the ones above and add an order. R21, "How do you want it taken on?", with the options "Reproduce,
  then fix now (Recommended)", "State it as a limit" and "Reproduce only, ask again": "Reproduce,
  then fix now (Recommended)". That option read: "Its own slice, started now: first a red cluster
  recipe on the three-server profile, which touches no router file, then a design of the fix put to
  you with its questions. The build lands after the live-resend part B-2 (#977), which changes the
  same router folder. R21 is a 1.0 Blocker until it is fixed." R22, "How do you want it taken on?",
  with the options "Design the fix now (Recommended)", "Refuse it at admission" and "State it as a
  limit": "Design the fix now (Recommended)". That option read: "Its own slice: a red-first test,
  then a design that carries a large peer notice as a key, as a broad audience already travels, put
  to you with its questions now. The build lands after part B-2 (#977), which changes the same live
  path. R22 is a 1.0 Blocker until it is fixed." Question 1 of the AppInbox review was asked again
  by mistake too, and not answered a second time; its answer stands as recorded below.
- **R21's design, 2026-11-29.** Four questions after the cluster run (#985), each with its options
  and the answer word for word.
  - Question 1: "A room-less unicast is lost when a server without the addressee's socket claims
    its forward work (run on three servers: 3 of 4 lost). Which cross-server path should it take?"
    Options: "Router's live notice (Recommended)": "As a room unicast travels today: the WS server
    hands the unicast to the router instead of forwarding it, the router publishes a `peer` notice
    to every server, and the server holding the socket writes it, checked against the sender's
    application and workspace. Adds no database write. Two WS server files change (inbound plan,
    forward rule); the router is unchanged by my reading. A unicast of 8,000 bytes or more meets
    R22's branch, and this slice adds its case there."; "Cluster outbox row": "As a control message
    with no local socket travels today: the claiming server writes one durable WS_OUTBOX row, whose
    dequeue publishes it to every server. Survives a failed NOTIFY, but it is a new database write
    on an incoming path outside AppInbox, so it needs its own question in the rule's words before
    any code, and it costs a row per unicast."; "Keep the forward, add a notice": "The WS server
    still forwards to a local socket and publishes a notice only when it holds none. Server topic
    handlers keep not seeing these unicasts. The live publication belongs to the router, so the WS
    server would need a new port to it: a second path beside the room one." Answer: "Router's live
    notice (Recommended)".
  - Question 2: "A room-less unicast that asks a receiver receipt gets none today, on any server:
    no receipt record is opened, the addressee's ACK is refused, and the sender reads nothing. What
    should it get?" Options: "A receipt of one (Recommended)": "As a room unicast has: `admitted`
    naming the addressee, the addressee's ACK counted on whichever server it reaches, then
    `complete` or `timed-out`. It widens the receipt record's direct write to these unicasts, so I
    ask that separately in the AppInbox rule's words, with an AppInbox option, before any code.
    Built as this slice's second pull request, after delivery, because 977, 978 and 983 change the
    receipt code now."; "Refuse at admission": "The sender is told at once with a NACK: a receiver
    receipt needs a room. No database write and a small change. A unicast that is delivered today,
    when the right server claims it, would be refused instead. No app sends one, and a browser
    channel send outside a room already asks no receipt."; "Keep silent, state the limit": "The
    unicast is delivered across servers and no receipt ever arrives; the server's own ACK is
    withheld so it cannot stand in for the addressee's. The limit is printed in the WS server
    README and the limits page." Answer: "A receipt of one (Recommended)".
  - Question 3: "With the router's live notice, the server application's topic handlers and proxy
    rules are handed a room-less unicast between two clients, as they are handed a room unicast
    today. Today they never see one. Is that the behaviour you want?" Options: "Yes, as a room
    unicast (Recommended)": "One path for every unicast: the router runs the topic's handlers and
    proxy rules, then publishes. A proxy rule can suppress or redirect it, as for a room unicast. A
    server application that registered a handler on such a topic starts receiving these unicasts;
    the README states it."; "No, publish only": "The router publishes a room-less unicast without
    running handlers or proxy rules, so server applications see what they see today. It needs a
    second branch in the router's route for this one case, in the folder 977 is changing." Answer:
    "Yes, as a room unicast (Recommended)".
  - The receipt's write, asked separately: "This writes outside AppInbox. It departs from the rule
    "AppInbox is mandatory for every incoming database mutation". The receipt of one you ruled for
    a room-less unicast would write, on the WS server's incoming paths: (1) in the receipt record
    (`alm-receipt-record`, under review): one head row per receipted room-less unicast and one
    confirmation row for its addressee in runtime_state_store, plus resource_inbox work rows
    AL_RECEIPT_DEADLINE and AL_RECEIPT_ENDED; (2) in the server's outbound store and outbox
    (`alm-outbound-admission`, under review): the rows of the terminal receipt sent to the origin,
    and of an `admitted` no socket took, with one WS_OUTBOX row each. Paths: a WebSocket data
    frame, admitAuthorizedMessage -> receipts.writeAdmittedReceipt; an incoming ACK control,
    onControlMessage -> receipts.acceptControlMessage; the record's worker at the deadline.
    Transaction: PSqlAdmissionWorkBackend.write opens its own; AppInbox is not involved. Today
    these rows are written for room sends only, so this widens both writes to a new family of
    messages. What AppInbox would cost instead: not measured. Do you approve this write?" Options:
    "Approve, same review (Recommended)": "The room-less unicast's receipt uses the receipt record
    and the receipt's outbound rows, written outside AppInbox, and both stay under the AppInbox
    review with the stores: whatever the review rules for the room receipt applies to this family
    too. One receipt implementation, and an ACK that reaches another server is counted in the
    record every server shares. The pull request and the registry state the widening."; "Through
    AppInbox": "The opening, each counted ACK and the end of a room-less unicast's receipt run as
    AppInbox commands. No write outside AppInbox. Cost not measured: at least a transaction and a
    queue wait at admission, at the ACK and at the end, and a second receipt implementation beside
    the record that room sends keep using."; "No receipt, refuse instead": "Withdraw the receipt of
    one: a room-less unicast that asks a receiver receipt is refused at admission with a NACK. No
    database write at all. Delivery across servers is built as ruled." Answer: "Approve, same
    review (Recommended)". The approval covers this family's rows in the two stores and nothing
    else; both stores stay `under-review`, and the registry and the receipt pull request state the
    widening. Since #986 the outbound admission store is `approved` on the transport admission path
    and the receipt record stays `under-review`; whether that changes how this approval reads is not
    stated in the sources read.
- **R22's design, 2026-11-29.** As the body of #984 quotes the answers; the bullets headed "The
  large room unicast's fix (R22)" below hold each question and option word for word.
  1. The principal arm: first "Cover it here (Recommended)", then corrected; the body says the
     question's premise was wrong and the session's: a client's room-less principal broadcast is
     refused at admission with a NACK, so it is never lost and has no stored row. Asked again: "Fold
     into the no-stored-row arm (Recommended)". No principal key notice is built.
  2. The arm with no stored row: "Pin it here, then design (Recommended)"; after the pin,
     "Fragments, no write (Recommended)".
  3. Build order: "Code now, rest after #977 (Recommended)".
- **R21's delivery on an outbox topic, 2026-11-29.** Found by the final review of #990 and asked
  before the pull request was marked ready: "This writes outside AppInbox. It departs from the rule
  "AppInbox is mandatory for every incoming database mutation". With the ruled fix (PR 990) the
  router publishes a room-less client unicast on its topic's own fan-out, as it does a room
  unicast. On a topic that declares `fanout: 'outbox'`, that enqueues it: the server's outbound
  store rows (`alm-outbound-admission`, under review: message owner, versions, sent message and the
  other runtime_state_store rows of its key builders) and resource_inbox rows AL_OUTBOUND and
  WS_OUTBOX, one message each. Path: a WebSocket frame the router republishes with an outbox
  fan-out, WsQueueBoxServerService.enqueueOutboxIfAbsent -> outboundRuntime.enqueueIfAbsent, in
  PSqlAdmissionWorkBackend.write's own transaction; AppInbox is not involved. On main such a
  unicast was forwarded and wrote none of these rows, so this path is reached by a new family of
  frames. No topic in the repository takes it for a normal client today (api-v1 and the games
  default to live-only; the CRDT topics have a non-live fan-out but browsers only broadcast on
  them), so it is reached by a server application's own outbox topic or by a crafted frame. What
  AppInbox would cost instead: not measured. Do you approve this write?" Options: "Approve: the
  topic's fan-out governs (Recommended)": "One rule for every unicast: a room-less unicast on an
  outbox topic is enqueued as a room unicast on that topic is, written outside AppInbox on the
  registered path and under the same review as the store. On a `none` topic it is handed to the
  server's handlers and written to nobody. The README, the registry's path text and the pull
  request state the widening."; "Live notice whatever the fan-out": "A room-less unicast always
  travels as the live notice, also on an outbox or `none` topic. No database write. It needs a
  special case in the router's route for this one family, and an outbox topic's unicast outside a
  room is then not durable."; "Refuse it on such a topic": "A room-less client unicast on a topic
  whose fan-out is not live-only is refused at admission with a NACK. No database write. Delivery
  on live-only topics is as ruled."; "Through AppInbox": "The enqueue of such a unicast runs as an
  AppInbox command. No write outside AppInbox. Cost not measured: a transaction and a queue wait
  per unicast, and a second enqueue path beside the one room sends on outbox topics keep using."
  Answer: "Approve: the topic's fan-out governs (Recommended)". The store stays `under-review`.
- **R21's receipt: the ACK support rule and the outbox settlement, 2026-11-29.** Found by the final
  review of #997 and asked before it was marked ready, each with its options and the answer word for
  word.
  - "R21 receipt (PR 997), from its final review: one rule (`validateALAckSupport`) refuses `ack:
    receiver` on a WS unicast that names no room. The WS client applies it, so a browser cannot ask
    for the receipt of one; only a raw frame gets it. The server's outbound planner applies it too,
    so on an `outbox` topic such a unicast is dropped while its origin reads `admitted`, then
    `timed-out`. What should happen?" Options: "Lift it for a WS unicast (Recommended)": "A WS
    unicast that names no room has its addressee as its receipt audience, as one that names its
    room has. `rallar.messages.ws.send({ peerId, ack: 'receiver' })` in world scope then works (an
    RTC leg of it is still handed to WS, as today). On an outbox topic the unicast is enqueued and
    delivered, and its terminal receipt settles the server's own pending row, as for a room unicast
    there. That settlement writes outside AppInbox, so I ask it next in the rule's words before any
    code."; "Keep the client refusal": "Browsers keep refusing such a send before it leaves the
    page; the server's receipt of one answers only other clients and raw frames. On an outbox topic,
    a receipted room-less unicast is refused at admission with a NACK instead of being dropped. No
    new write. The README and the limits page state that the browser cannot ask for it.";
    "Withdraw the receipt of one": "A room-less unicast that asks a receiver receipt is refused at
    admission with a NACK everywhere, as the client already refuses it. PR 997 is reduced to that
    refusal; delivery from PR 990 stands. No database write." Answer: "Lift it for a WS unicast
    (Recommended)".
  - "This writes outside AppInbox. It departs from the rule "AppInbox is mandatory for every
    incoming database mutation". With the rule lifted, a receipted room-less unicast on an `outbox`
    topic is enqueued as a room unicast there is, and its terminal receipt then settles the server's
    own pending receipt row: one runtime_state_store row of `alm-outbound-admission` (under review)
    is replaced with the expected, confirmed and outside sets and a retention expiry. If that write
    loses three commit conflicts, the receipt is retained as one parked control, an AL_OUTBOUND
    resource_inbox work row, and replayed until it commits or expires. Path: the receipt record's
    worker ends the head -> the aggregation's writeEndedReceipt -> acceptServerReceipt ->
    outboundRuntime.acceptReceipt, in PSqlAdmissionWorkBackend.write's own transaction; AppInbox is
    not involved. Today these rows are written only for room sends on an outbox topic. No topic in
    the repository takes this path for a normal client. What AppInbox would cost instead: not
    measured. Do you approve this write?" Options: "Approve, same review (Recommended)": "The
    settlement and its parked control are written outside AppInbox on the existing paths, as for a
    room send on an outbox topic, and stay under the review with the store. One receipt
    implementation. The pull request and the registry's path text state the widening."; "Through
    AppInbox": "The settlement of a room-less unicast's pending row runs as an AppInbox command. No
    write outside AppInbox. Cost not measured: a transaction and a queue wait per ended receipt, and
    a second settlement path beside the one room sends keep using."; "Refuse on an outbox topic":
    "Lift the rule for live-only topics only: a receipted room-less unicast on an outbox topic is
    refused at admission with a NACK. No new write; the receipt of one works wherever api-v1 and the
    games send today." Answer: "Approve, same review (Recommended)". The store stays
    `under-review`.
- **#997's two unrun checks, 2026-11-30.** Asked by the maintainer's other session and relayed to
  the R21 session: "R21's last piece, #997 (the receipt of one), is ready with its release gate
  green at `31625c5`. Its session says two things were not run: an end-to-end test where a send
  that goes RTC first falls back to WS (the RTC refusal is tested, the hand-over is not), and the
  ALM conformance lane over `rtc`. Should they run before you merge #997?" Options: "Run both first
  (Recommended)": "The R21 session runs the lane's full scope over `rtc` and
  `rtc-with-ws-fallback` against `main`, and adds the fallback hand-over test if the lane has no
  cell for it. It runs once the machine's load is low, since earlier runs failed only under load.";
  "Lane only"; "Merge on the gate". Answer: "Run both first (Recommended)". The relay gave the
  other two options' labels only. The test is kept to what #997 changes; the fallback continuity
  design (T1, #1006) owns hand-over behaviour beyond it.
  What the work found: a browser never hands such a send from RTC to WS. On `rtc` and
  `rtc-with-ws-fallback` the page refuses a peer send that names no room at the call (`$.scope`,
  `unsupported`), before any leg exists, so there is no hand-over to test, and the option text of
  the ACK support question, "(an RTC leg of it is still handed to WS, as today)", was wrong about
  the browser. #997 pins that refusal on both strategies, states it in limit 11 and the API
  reference, and adds the lane cell `room-less-unicast-receipt` over `ws`, full scope: it fails with
  the rule as it was on `main` and passes with #997.
- **Final reviews while Fable is limited, 2026-11-30.** Relayed from the same round: the maintainer
  accepted the Opus final reviews done while Fable is limited ("Accept the Opus reviews
  (Recommended)"); from 2026-12-02 final reviews go back to Fable.
- **Presence slice 3 (R3), 2026-11-29.** Q-A: "Keep 90 s, add a clause (Recommended)". Q-B: "Yes,
  close it anyway (Recommended)". Section 7 has both. A server-lost close after a clean close of the
  same connection, which failed as an idempotency conflict: "Already closed = no-op (Recommended)";
  the disconnect that finds its generation already closed completes as a no-op, inside AppInbox,
  and only that command's compute step changes (#975). Whether a room presence row ended by a lost
  server's close records why it ended, when every room row a socket close ended read `closed`:
  "Carry the reason (Recommended)"; the room cleanup records the close's reason, so a lost
  server's rows read `server-lost` and a clean close's `socket-closed` (#987). In pull request B, as the body of #987 quotes the answers, with no question text or other option: Q-B "Yes, close it anyway"; Q-A "Keep 90 s, add a clause" (slice 4); the 90 s figure, "Detection bound": kept as lease + lapse margin + poll at most 90 s, worded as found and enqueued, with slice 4's contract saying the closes then run at cleanup throughput; a second close of one generation, "First instant stands", which leaves a gap its body states as a limit; and the room close reason, "Carry the reason".
- **Presence slice 4 (R3), 2026-11-29.** The question, word for word: "R3 slice 4, the fence. A
  process fences itself today only when the database answers that its lease is lost. The suspension
  recipe passes on main: on resume the overdue renewal is refused, and 55 ms later the process has
  stopped its workers, closed its sockets with 1012 and exited. It never fences when a renewal gets
  no answer: one in flight when the process was suspended (up to one 10 s heartbeat of serving), or
  a database partition, where the renewal can hang with no statement timeout while survivors have
  already closed its sessions. Should the process also fence itself on a local deadline: its last
  answered renewal's send time plus the 30 s lease, by its own monotonic clock?" Options: "Fence on
  the local deadline too (Recommended)": "A timer per process fences it, with the same shutdown and
  1012 close, when its own clock passes its last answered renewal's send time plus the lease,
  answered or not. That is never later than the database's expiry, so it fences before a survivor
  closes its sockets. No new constant, no database write. A renewal slower than 30 s fences a live
  process."; "Keep the database's answer only": "No code change. The contract states the limit: a
  process whose renewal gets no answer keeps serving its open sockets after survivors have closed
  their presence, for up to one heartbeat (10 s) after a suspension, or for as long as a partition
  makes the renewal hang." Answer: "Fence on the local deadline too (Recommended)" (#1004).
- **The torn read's remaining case (R15), 2026-11-28.** How to take it on, with three options
  (design now; a stated limit; hold #955): "Design the fix now (Recommended)", with #955 merging
  first as the narrowed fix. How to close it, and whether R15 closes with the fix: "let's do
  option 1", and "Close with the fix plus a log line (Recommended)" (R15).
- **The ordered-drop defect (R20), 2026-11-28.** "Fix it now as its own slice (Recommended)", and
  its plan's and its review's questions (R20).
- **The ordered-drop follow-up (R20), 2026-11-29.** "A receiver confirms `delivered` for a message
  it completed without a delivery", the four cases, asked as "This writes outside AppInbox" with
  the AppInbox cost (a transaction and a queue wait per correction; a repeat in that gap still reads
  `delivered`). Options: design both, then decide (Recommended); fix it on the second path; fix it
  through AppInbox; keep it as a stated limit. Ruled: "Fix it on the second path": rewrite the owner
  row's `deliveredLocally` in the same direct transaction that completes the message without a
  delivery, written as part of the second write path; it widens the inbound store's direct write by
  one field (queue item 17).
- **The red `rtc` three-agent leg (G2), 2026-11-28.** "Investigate now (Recommended)"; "Fix the
  recipe, measure the lane (Recommended)"; "Investigate now, in parallel (Recommended)", on R20;
  "30 s hold, 30 s handle (Recommended)"; "Delay re-plans in the lane, keep one exposed leg
  (Recommended)"; and "Merge now, fix the knock-on next (Recommended)" (G2). The `CLAUDE.md`
  sentence on the job `alm-replan-exposure`: "Approve this sentence (Recommended)".
- **The lane wait after a failed cell (G2), 2026-11-29, about 14:10 UTC.** After #980's first CI
  evidence, recorded as: "Attempt 2 of the rtc three-agent observation: relayed-gap-renewal failed
  at the sender's observe-acknowledged-2; the lane waited 41,362 ms; relayed-unreceipted-gap-renewal
  then failed at the receiver's gap-request-2-for-sender (wait timeout), not at send-1." Options:
  "merge, investigate next (Recommended)"; "hold it, investigate first"; "close it". Ruled: "Merge,
  investigate next (Recommended)": merge #980 once its gate passes, as it is; a separate slice finds
  why the second cell still fails at its gap-request wait, starting from that run's artifacts (G2).
- **The `rtc` unreceipted cell after #980 (G2, R1b), 2026-11-29, about 15:00 UTC.** The
  investigation's likeliest cause: the cell fails on its own on a slow store (74 ms/op on the failed
  run); the owner's durable lane spends its time replaying controls that lost their version fence.
  Not reproduced red locally; CI artifact 15313783188 not reachable through the proxy.
  - The artifact. Options: "I'll download and attach it", "Allow the artifact host", "Skip it,
    decide now". Ruled: "Skip it, decide now".
  - The fix. Options: "Fold into the R1b slice (Recommended)", "Lengthen the hold budget", "Measure
    the slow claim first", "Record it, change nothing". Ruled: "Fold into the R1b slice
    (Recommended)": the R1b fix slice also designs why control replays lose their version fence and
    queue behind claims, and brings it with its questions; any write outside AppInbox asked
    separately with an AppInbox option. No test change now; the flake ledger records this cause as
    the leading candidate (#989; G2, queue item 18).
- **The durable send's pin, 2026-11-28.** "Accept 11 with a decision row" (A2).
- **Which design first, 2026-11-28.** Of the caps and a rate limit, signing every RTC room send,
  the two receipt rules of R10, or all three at once: "Caps and a rate limit (Recommended)". The
  four small ruled fixes start as the open branches merge (queue item 12).
- **The caps (S7), 2026-11-28.** Questions 1 to 8, 10 and 11 of the design, and the length of five
  sender-chosen keys (S7). Question 9 was not asked, because question 2 chose state in memory.
- **The caps (S7), a live message id admitted again under another dedup key, 2026-11-29.** Asked by
  the maintainer's other session and recorded in its comment on #976 at 12:50 UTC: "Server caps
  (S7), the one finding #976 still marks 'not ruled'; your AppInbox, R21 and R22 rulings of this
  afternoon are already recorded there and are not asked again. Found by the review of #964: a
  second copy of a live message id is admitted again when it names another `semanticKey`, or
  `msg-id+sender` dedup after `msg-id`. It replaces the envelope row and moves its expiry. #964's
  ledger charges every such copy, so the 4 MiB bound holds. I have not checked whether recipients
  are handed the copy twice. Is that re-admission wanted?" Options: "No: pin it, then refuse
  (Recommended)": "A slice of the caps work: first a red test that pins the re-admission and what a
  recipient receives, then the WS server answers such a copy as a duplicate of the live id whatever
  key it names. Design first; any change to what the inbound store writes is put to you in the
  rule's words, with an AppInbox option."; "Keep it, state the limit": "No change. The limits page
  says a message id is deduplicated per dedup key only, so a sender can have one id admitted again
  under another key and move its expiry; the caps ledger charges each copy."; "Pin it only, ask
  again": "Write the test that shows what a recipient and the stores see of the second copy, change
  nothing, and bring this question back with that evidence." Answer: "No: pin it, then refuse
  (Recommended)" (S7, queue item 10).
- **The large room unicast's fix (R22), its design, 2026-11-29.** Asked one at a time on draft
  #984, after its pins. The design as put: a room unicast that carries its inbound reference takes
  the key notice a peer already has for RTC signalling, and the receiving process delivers it when
  the stored row's admitted audience names the addressee and the room's scope is the notice's; two
  files in `queue-pubsub`, and no database write, only the read of the stored row a room
  broadcast's key makes today. Question 1, "a broadcast to a principal's sessions that names no
  room, of 8,000 bytes or more, is lost the same way as the large room unicast (sender reads
  admitted, nobody is written). Should this fix cover it too?", with the options "Cover it here
  (Recommended)", "State it as a limit" and "Its own finding": "Cover it here (Recommended)". That
  option read: "Same pull request, own commit, pinned red first. Its key notice carries the
  publisher's frozen session list beside the key (a small addition to the notice shape; the inline
  notice already carries that list). The receiving process reads the stored message by key and
  sends to the listed sessions it holds. No database write." Question 2, "a server publication or
  a handler's reply (proxy.*) of 8,000 bytes or more on the live-only fan-out has no stored row, so
  it cannot travel as a key; its caller is told `failed` (run). The CRDT catch-up response, up to
  64 KiB, is sent this way and does not read the result (read, not run). How should this arm be
  taken on?", with the options "Pin it here, then design (Recommended)", "State it as a limit" and
  "Its own finding": "Pin it here, then design (Recommended)". That option read: "In this pull
  request: a red test for whether a CRDT catch-up response of 8,000 bytes or more reaches its
  requester on a server with a live publication. If it does not, its design is put to you with
  options (fragments, as server room snapshots travel, or the outbox fan-out, which is a write and
  would be asked in the AppInbox rule's words). The room unicast and principal fix does not wait
  for it." Question 3, the build's order, since the fix changes only `queue-pubsub` and tests that
  #977, #978 and #983 do not touch, while its README limits and its cluster recipe collide with
  #977, with the options "Code now, rest after #977 (Recommended)" and "Wait for #977 as ruled":
  "Code now, rest after #977 (Recommended)". That option read: "Build the fix test first in draft
  #984 now: the two queue-pubsub files, the turned pins, a PostgreSQL case. After #977 merges, add
  the cluster recipe, the README limits 12 and 13 and the plan entries, run the cluster and
  medium-scale gates, and only then mark it ready. Nothing merges before #977." (R22, queue item
  16).
- **The large room unicast's fix (R22), question 1 corrected, 2026-11-29.** The premise of question
  1 was wrong, and it was the session's, not the maintainer's: a client's broadcast to a
  principal's sessions that names no room is not lost, it is refused at admission with a NACK
  (`packages/shared/services/ws-queue-box-server/scope/to-ws-queue-box-server-scope-authorization.ts`,
  "addresses a principal without the room it is addressed in"), so no stored message exists for a
  principal key to read; only the server's own principal publication reaches that arm of the
  encoder. Asked again with that evidence, "What replaces 'Cover it here'?", with the options
  "Fold into the no-stored-row arm (Recommended)", "Build the key anyway" and "Admit room-less
  principal sends": "Fold into the no-stored-row arm (Recommended)". That option read: "No
  principal key notice is built: nothing a client sends can use it, and the server's own principal
  publication has no stored message to read. It joins the arm you already ruled 'Pin it here, then
  design', and the README restatement corrects limit 11, which today reads as if a client could
  send to a principal's sessions with no room." (R22, queue item 16).
- **The large room unicast's fix (R22), the arm with no stored row, 2026-11-29.** After its pin: on
  a server with a live publication a durable CRDT catch-up response of 9,000 characters reaches
  nobody, not even its requester on the handling process, while a small one arrives; the server's
  own `publish` of that size is told `failed`. Asked "How should a large server or handler
  publication cross processes?", with the options "Fragments, no write (Recommended)", "Outbox for
  the CRDT reply" and "State it as a limit": "Fragments, no write (Recommended)". That option read:
  "A live-only publication with no stored row, from 8,000 bytes to 256 KiB, is split by the
  PostgreSQL notice transport and reassembled on each process, as a server room snapshot already
  travels. No database write. A lost fragment loses the message, as a lost NOTIFY does. Cost: one
  NOTIFY per 5,500 bytes to every process, 12 for a 64 KiB response. Meets queue-pubsub and
  api-v1's notice transport; built in #984 test first." (R22, queue item 16).
- **The large room unicast's fix (R22), what a server reply costs, 2026-11-29.** Found by the
  second review of #984: a large server reply (the CRDT catch-up response) is fanned out to every
  process as up to 24 NOTIFYs although its requester usually sits on the process that wrote it, and
  one session may send 20 requests a second, so it can drive about 480 NOTIFYs a second across the
  cluster. Asked "How should that cost be handled?", with the options "Local first for a server
  reply (Recommended)", "State the cost as a limit" and "Cap fragmented publications": "Local
  first for a server reply (Recommended)". That option read: "A server or handler unicast with no
  stored row is written to its addressee's socket on the publishing process when it is open and
  authorized there, and then no notice is published at all, small or large. Only an addressee on
  another process costs the notice or its fragments. A change in the router's live publication
  (allowed now that #977 has merged), test first, in #984." (R22, queue item 16).
- **The large room unicast's fix (R22), local first and a stale socket, 2026-11-29.** Found by the
  final review of #984: the local write accepts any open, authorized socket, so when a session has
  reconnected to another process and its old socket is not yet reaped, the reply is written to the
  dead socket and nothing is published; `main` publishes first and delivers it. RTC signalling
  already guards this with a currentness read of the client snapshot. Asked "What should local
  first do?", with the options "Guard it as RTC does (Recommended)", "Drop local first" and "State
  it as a limit": "Guard it as RTC does (Recommended)". That option read: "After the local write,
  read whether the socket written is the session's current connection (the client snapshot read
  RTC signalling's relay already makes, a read, no write). Publish the notice when it is not
  current or when the local write failed. Cost: one snapshot read for each reply written locally.
  Test first, in #984." (R22, queue item 16).
- **The large room unicast's fix (R22), which snapshot the guard reads, 2026-11-29.** Found by the
  review of the guard: the ruling named the client snapshot read RTC's relay makes, a cache with a
  60 s TTL, and the build reads the database instead, because a stale cache entry would answer
  "current" for the old socket and lose the reply again; the cost is one PostgreSQL query per
  server reply written locally. Asked "Which read should the guard use?", with the options
  "Database read, as built (Recommended)" and "Cached read, as the relay": "Database read, as built
  (Recommended)". That option read: "Keep `readCurrentSnapshot`: fresh, so a reconnect committed
  elsewhere is seen. One query per reply written here, awaited before `publish` returns. A test
  pins which read api-v1 composes, and the README names the cost. The relay's own cached read gets
  its own follow-up." (R22, queue item 16).
- **The large room unicast's fix (R22), a review of its merge with R21, 2026-11-30.** Asked by the
  maintainer's planning session: "R22 (#984) is ready and its release gate passed on `3cc9154fa`.
  That head merges R21's #990, which changed the same two notice functions; the R22 session
  resolved the conflict itself, keeping both rules side by side, and no independent review has
  read that merge. Should it be reviewed before you merge #984?" Options: "Review it first
  (Recommended)": "The R22 session runs one independent review of the merge resolution in the two
  notice functions (Opus, since Fable is limited until 2026-12-02) and fixes what it finds. A code
  change sends #984 back to draft for one more gate run."; "Merge on the gate". Answer: "Review it
  first (Recommended)". In the same round the maintainer accepted the Opus final reviews done while
  Fable is limited, "Accept the Opus reviews (Recommended)"; from 2026-12-02 final reviews go back
  to Fable (R22, queue item 16).
- **The caps (S7), the live-id refusal's design, 2026-11-29.** Asked one at a time by the session of
  #994, after the pin on branch `claude/alm-caps-readmission-pin`; the questions and every option
  are recorded word for word in that pull request's description. Where the check sits: "Shared
  planning, all (Recommended)". The inbound store's changed rows, in the AppInbox rule's words:
  "Approve it (Recommended)". How long an id is live: "While owner row lives (Recommended)". The
  ledger: "Key by id and sender (Recommended)". What such a copy is answered: "As a same-key
  duplicate (Recommended)". The `WS_OUTBOX` receipt row that answer writes for a receipted copy, in
  the AppInbox rule's words: "Approve it (Recommended)" (S7).
- **The caps (S7), the `supersedenceKey` length, 2026-11-30.** Asked: "Caps (S7), from #994's
  measurements. Your ruling 'Refuse ids over 128 characters (Recommended)' covers `supersedenceKey`.
  But the browser builds that key itself (`toALPublicationStreamKey`): 237 characters in a
  three-agent room, growing with a multicast's audience. Once enforced, the rule would refuse every
  live-channel send over WS; on the WS loss point, all 42 frames. Nothing is enforced yet (#994 only
  counts). What should the enforcement slice do?" Options: "Hash it in the browser (Recommended)":
  "The browser sends a fixed-length digest of the stream key, so the 128-character rule stands for
  every sender-chosen key. A browser change: it costs bundle bytes against a 340 KiB budget at
  339.06, and the server compares digests."; "Exempt the built key"; "Raise its bound". Answer:
  "Hash it in the browser (Recommended)". It comes before the enforcement slice, with its bundle
  cost measured against `main` (S7).
- **The caps (S7), the frame-size drop, 2026-11-30.** Asked: "In the caps design you ruled 'Keep
  dropping it silently, as today (Recommended)' for a frame over 256 KiB. The 1.0 documents session
  (#1001) found that `main` drops frames over 128 KiB, not 256 KiB; its limits page states 128 KiB
  and notes the difference. The router's default message payload limit is also 64 KiB
  (`RALLAR_DEFAULT_MAX_MESSAGE_PAYLOAD_BYTES`), which I have not traced against that frame limit.
  Does the ruling stand with the size `main` actually enforces?" Options: "Stands; trace the sizes
  (Recommended)": "The ruling meant 'keep today's behaviour', so it holds at whatever size main
  enforces. The caps session traces which limit drops what (the 128 KiB frame, the 64 KiB payload),
  and the limits page and the caps contract state each one exactly."; "Refuse with a NACK"; "Set it
  to 256 KiB". Answer: "Stands; trace the sizes (Recommended)" (S7).
- **Final reviews while Fable is limited, 2026-11-30.** "Accept the Opus reviews (Recommended)";
  from 2026-12-02 final reviews go back to Fable. #994 merges on its Opus review and gate.
- **Cross-sender supersedence (S7), 2026-11-30.** Found by the review of #1008, older than it. Asked:
  "Found by the review of caps slice 4 (#1008), and older than it: the inbound latest-wins row is
  keyed by the `supersedenceKey` alone (`${namespace}:supersedence:latest:${key}`), with no sender,
  and on the WS server that namespace is shared by every WS client. So any room member can name
  another member's live stream key and keep superseding that member's values at the server (and in
  a receiving browser's store). The caps ledger is keyed by id and sender, but supersedence is not.
  Should a sender be able to supersede only its own streams?" Options: "Own streams only
  (Recommended)": "Yes: a later slice keys the latest-wins row by the proven sender and the key,
  test first, with a pin of today's cross-sender supersedence first. It changes what the inbound
  store writes, so that change is put to you in the AppInbox rule's words, with an AppInbox option,
  before code."; "State it as a limit": "No change: the limits page says a supersedence key is
  shared by every sender in a store, so a member can supersede another's stream by naming its
  key."; "Pin it, ask again": "Write the test that shows what the stores and a recipient see when
  one member names another's stream key, change nothing, and bring this question back with that
  evidence." Answer: "Own streams only (Recommended)" (S7, queue item 10).
- **The caps (S7), own-streams-only supersedence's design, 2026-12-02.** Asked one at a time by the
  caps session after the pin on branch `claude/alm-supersedence-own-streams` (`0e81ba9d7`); #1019
  builds it. Question 1, the store write, in the AppInbox rule's words: "This writes outside
  AppInbox. It departs from the rule "AppInbox is mandatory for every incoming database mutation".
  To carry out your 2026-11-30 ruling "Own streams only", the latest-wins row the WS server's
  inbound admission store writes for an admitted frame, `<namespace>:supersedence:latest:<key>`, is
  written instead as `<namespace>:supersedence:latest:<senderId>:<key>`, where `<senderId>` is the
  sender the origin check proved. The row is written in the same commit, on the same incoming path
  (a WebSocket data frame through `WsQueueBoxServerSocketIngress` →
  `inboundRuntime.admitIncomingMessage` → `PSqlAdmissionWorkBackend.write`), by the approved store
  `alm-inbound-admission`. If you also answer yes to the replacement and outbound questions, the
  replacement row becomes `<namespace>:supersedence:replacement:<senderId>:<msgId>`, and the same
  two shapes apply in the approved store `alm-outbound-admission` for a relayed durable frame. Old
  rows are not migrated; they expire by their 5-minute TTL. What AppInbox would cost instead: not
  measured. Which do you choose? 1. Re-key the rows within the approved stores, on the same paths
  and commit, and record the new key shapes in the registry entries and the inbound README's stored
  keys (Recommended). 2. (c) Move every ALM runtime write behind AppInbox, a redesign of the
  server's transport. 3. Do not change the stored rows: the ruling waits, and the pin's `it.fails`
  tests stay as they are." Answer: "Re-key in approved stores (Recommended)" (option 1 above,
  labelled "Re-key in approved stores (Recommended)": "Re-key the rows within the approved stores,
  on the same paths and commit, and record the new key shapes in the registry entries and the
  inbound README's stored keys.").
  - Question 2: "Own-streams-only supersedence: where does the sender enter the latest-wins key?"
    Options: "At the store row key (Recommended)": "At the store's row key, so the plan, the wire
    key, the owner row and diagnostics keep the application's key:
    `supersedence:latest:<senderId>:<key>`, inbound and outbound."; "In resolveSupersedenceKey":
    "In `resolveSupersedenceKey`, which returns `<senderId>:<key>` to all four callers. The scoped
    key then reaches the wire through the applied-supersedence default, the owner rows and
    diagnostics." Answer: "At the store row key (Recommended)".
  - Question 3: "Own-streams-only supersedence: which sender id scopes the latest-wins row?"
    Options: "msg.id.senderId (Recommended)": "`msg.id.senderId`, the same for every copy and
    carrier. It is proven at the WS server, at a browser over WS through the server, and over RTC
    for proof-verified copies."; "The hop's fromPeerId": "The hop's proven peer (`fromPeerId`). It
    is proven at every hop, but splits one stream per carrier and per relay, against the
    cross-carrier sharing of supersedence rows." Answer: "msg.id.senderId (Recommended)".
  - Question 4: "Own-streams-only supersedence: the replacement row
    `supersedence:replacement:<msgId>` is keyed by message id alone, so another sender's
    `replacesMsgId` can mark a seen message replaced. Key it by sender too?" Options: "Key it by
    sender (Recommended)": "Key it `supersedence:replacement:<senderId>:<msgId>` as well, so a
    sender's `replacesMsgId` reaches only its own messages."; "Leave it by msgId": "Leave it keyed
    by message id alone. Another sender can then still mark a seen message replaced, through
    `replacesMsgId`." Answer: "Key it by sender (Recommended)".
  - Question 5: "Own-streams-only supersedence: the outbound latest and replacement rows are shared
    across senders too, at the WS server's relays on the durable lane and at an RTC relay's
    forwards. Scope them the same way?" Options: "Scope outbound too (Recommended)": "Scope the
    outbound latest and replacement rows the same way: the WS server's relays on the durable lane
    and an RTC relay's forwards share them across senders today."; "Inbound only": "Inbound only.
    Relayed durable streams then stay cross-sender at the relay's outbound store." Answer: "Scope
    outbound too (Recommended)".
  - Decided without asking: the rows written before the deploy are not migrated and expire by their
    5-minute TTL, by the maintainer's standing rule "no migration"; the sender-chosen stamps do not
    change, since once streams are per sender a sender can only harm its own stream.
- **The caps (S7), #1019's registry change, 2026-12-03.** Asked: "#1019 (supersedence: own
  streams only) changes docs/app-inbox-direct-write-registry.md as your 2026-12-02 ruling Q1 said it
  would ("Re-key in approved stores (Recommended)": re-key the rows within the approved stores and
  record the new key shapes in the registry entries). Do you accept the registry change as written
  on head 3a001ab16? It adds two rowFamilies entries, `toALSupersedenceLatestKey` and
  `toALSupersedenceReplacementKey` (transport-direct, stores alm-inbound-admission and
  alm-outbound-admission); removes the outbound store's former pair
  `toALOutboundSupersedenceLatestKey` and `toALOutboundSupersedenceReplacementKey`; and adds one
  sentence to each store's `rows` text with the new shapes
  `<ns>:supersedence:latest:<senderId>:<key>` and `<ns>:supersedence:replacement:<senderId>:<msgId>`.
  No entry changes class; no store or exception changes state. The rows are re-keyed, not added, on
  the same paths and commits. Stated risks: old rows are not migrated (your no-migration rule), so
  for one 5-minute TTL after a deploy a stream's first value is judged against no latest row and one
  stale copy can be delivered once; during a rolling deploy old and new instances guard only within
  their own population." Options: "Accept as written (Recommended)"; "Accept, deploy all at once";
  "Hold #1019". Answer: "Accept as written (Recommended)".
- **The caps (S7), the live id and its own dedup window, 2026-12-02.** Asked: "Caps slice 5 (#1018),
  the live-id refusal you ruled (an id is live "While owner row lives", about an hour): implemented
  that way, it also makes a copy under its OWN dedup key a duplicate after that key's dedup window,
  while the owner row lives. Two existing RTC tests relied on the old reading: `semantic-key` with a
  0 window, and `msg-id` with a 0 window and no deadline, where a repeat round past the window was
  `admitted` and now is `duplicate`; delivery stays once per peer. So for one id and sender, a dedup
  window shorter than the owner row no longer admits a later copy. Is that what you want?" Options:
  "Yes, the id governs (Recommended)": "Keep it: one id and sender is admitted once while its owner
  row lives, whatever key or window a copy names. The inbound README states that a dedup window
  shorter than the owner row no longer readmits the same id; the two RTC tests keep their new
  `duplicate` expectations."; "Only another key": "Narrow the rule: the owner row makes a copy a
  duplicate only when it names another dedup key; a copy under its own key keeps that key's window
  as before (a semantic-key or msg-id copy past its window is admitted again)." Answer: "Yes, the id
  governs (Recommended)" (S7, queue item 10).
- **The caps (S7), the volatile lane's owner row, 2026-12-02.** Asked: "Correction to the earlier
  live-id question: on the in-memory (volatile) lane, an UNRECEIPTED message's owner row is
  reclaimed at the lane's next sweep (at most 60 s), not kept to the deadline plus the receipt grace
  as my option text said. A reviewer probe (#1018): after the sweep, a copy under another key is
  admitted and delivered twice. This affects every browser's in-memory lane on both carriers and an
  API server in memory mode; a PostgreSQL-mode server keeps only instance-local RTC signals in
  memory, so its data is not affected. What should the live-id rule do there?" Options: "Keep the
  row to deadline+30s (Recommended)": "The volatile lane keeps an unreceipted message's owner row
  until its deadline plus the 30 s receipt grace instead of reclaiming it at the next sweep, so the
  rule holds there as on the durable lane. Memory only, no database write; it costs one small row
  per live unreceipted message for its deadline, inside the volatile budgets."; "State it as a
  limit": "No change: the limits page and the docs say that on the in-memory lane the live-id rule
  for an unreceipted message ends when the lane's sweep reclaims it, within 60 s, after which a copy
  under another key is admitted again." Answer: "Keep the row to deadline+30s (Recommended)" (S7,
  queue item 10).
- **The caps (S7), the receipt record for a live-id duplicate, 2026-12-02 (AppInbox rule).** Asked:
  "This writes outside AppInbox. It departs from the rule "AppInbox is mandatory for every incoming
  database mutation". When you approved answering a refused receipted copy (`receiver` or
  `group-leader` room send) of a live id "As a same-key duplicate", I said the receipt record is not
  written. The #1018 review found two branches where it is, in the `alm-receipt-record` store (under
  review), for a copy that wrote nothing there before: (1) the copy finds the first copy's head open
  but complete and ends it (the head's end and its terminal work row); (2) the first copy's head is
  gone (it expires at its deadline + 30 s, while the id stays live up to an hour), so the copy opens
  a new head from the owner row's stored audience and sends an `admitted` receipt for a message it
  delivers nothing for, which then times out. Path: a WebSocket data frame →
  `WsQueueBoxServerSocketIngress.admitAuthorizedMessage` →
  `WsQueueBoxServerReceiptAggregation.writeAdmittedReceipt` with `duplicate` → `answerCopy` → the
  receipt record's own transaction. What AppInbox would cost instead: not measured. Which do you
  choose?" Options: "Open nothing; end approved (Recommended)": "A copy that is a duplicate only by
  its live id, whose first head is gone, opens nothing and gets no receipt (as such a copy gets
  today); a copy that finds the head open and complete may end it, which the head's next count or
  deadline pass would write anyway — that end is approved in the `alm-receipt-record` store. A test
  pins both."; "Approve both writes": "Treat such a copy exactly as a same-key duplicate is treated
  today, including opening a new head when the first is gone (and its timeout); both writes are
  approved in the `alm-receipt-record` store."; "Behind AppInbox": "Decide and write this behind
  AppInbox: question 1 option (c) of the AppInbox direct-writes review, "Move every ALM runtime
  write behind AppInbox, a redesign of the server's transport"." Answer: "Open nothing; end approved
  (Recommended)" (S7, queue item 10).
- **The caps (S7), the volatile lane's memory cost, 2026-12-02.** Asked: "A second correction, to
  your ruling "Keep the row to deadline+30s" (#1018). My option text said it costs one small row per
  live unreceipted message "inside the volatile budgets"; the re-review shows that is wrong: the
  volatile budget counts an arrival for 30 s only, so the kept owner rows are not bounded by it.
  Measured by reading: about 1,830 owner rows held per message a second of steady unreceipted
  traffic (3,600 at the 60-minute cap), where it was at most about 60; the lane's 60-second sweep
  decodes every owner row; and on an API server in memory mode each row carries the room's recipient
  list, so rows grow with room size. A browser receiving 10 unreceipted messages a second would hold
  about 18,000 such rows. Which do you choose?" Options: "Keep a small id marker (Recommended)":
  "Keep the rule, but hold only a small id-and-sender marker until the deadline plus 30 s (at most
  an hour) and reclaim the owner row at the sweep as before: same live-id answer, a few tens of
  bytes an entry, nothing for the sweep to decode. Memory only, no database write; the docs state
  the entry count per message a second."; "Keep the owner row, state cost": "Keep the change as
  built: the owner row stays until the deadline plus 30 s (at most an hour); the docs and limits
  page state the memory figures above."; "State it as a limit": "Undo the change: the sweep reclaims
  an unreceipted message's owner row as before (within 60 s), and the limits page says the live-id
  rule ends there for an unreceipted in-memory message, after which a copy under another key is
  admitted again." Answer: "Keep a small id marker (Recommended)" (S7, queue item 10). Correction
  (2026-12-03, #1018): an entry costs about 200 bytes (its key, its row object and its map slot),
  not "a few tens of bytes an entry" as the option text said; the count bound stands.
- **The caps (S7), the live-id marker's registry entry, 2026-12-03.** Asked: "#1018 (caps slice 5,
  live-id refusal) adds one entry to docs/app-inbox-direct-write-registry.md and its pins: the row
  family `toALInboundLiveIdMarkerKey`, class browser-or-memory. It records the in-memory live-id
  marker you ruled on 2026-12-02 ("Keep a small id marker (Recommended)": memory only, no database
  write). Do you accept that registry entry? What I read on head 4092e3615: the marker is a key and
  two booleans in the in-memory pair, written only after a call that throws for any transaction but
  an in-memory one, with tests pinning that no durable lane writes it; `check:direct-writes` reports
  that one entry. The database writes of this pull request you approved on 2026-12-02 in the rule's
  words; this entry adds none. One correction to what you approved: the option text said "a few tens
  of bytes an entry"; the description's risk section now says about 200 bytes each, up to 3,600
  entries per unreceipted message a second at the hour cap (about 0.7 MB per message a second)."
  Options: "Accept the entry (Recommended)"; "Accept, but shrink the marker"; "Hold #1018". Answer:
  "Accept the entry (Recommended)" (S7, queue item 10). Since #1018 merged `main` with #1005, which
  removed the owner row's `originAuthenticated`, the marker holds a key and one boolean,
  `deliveredLocally`.
- **The caps (S7), enforcement (slice 6, #1029), confirmed by the maintainer on 2026-12-03.** Taken
  under the maintainer's overnight instruction of 2026-12-02 with no question put, then each asked
  on its own with its options as stated here. Each is the question, every option, the option
  taken, its cost if wrong and the maintainer's answer, word for word. Fifteen are confirmed as
  built; D9 changed to option (c) (S7, queue item 10).
  - D1. What a frame the connection gate refuses gets. Options: (a) dropped silently, always; (b)
    the `overloaded` NACK when the frame decoded to a data message whose claimed sender is the
    connection's peer, inside the 10-a-second budget, silent otherwise; (c) close the connection.
    Taken: (b), since the ruling gives a refused sender one NACK and words its budget per
    connection. Cost if wrong: up to 10 small frames a second written to a flooding connection;
    switching to (a) deletes one call. Answer (2026-12-03): "NACK if it decodes (Recommended)"; (b),
    as built.
  - D2. The `ALMessageRejection` code of a capacity refusal. Options: (a) `oversized`, the code the
    router's payload cap already pairs with an `overloaded` NACK, no contract change; (b) a new
    `overloaded`; (c) a new `capacity`, the refusal's own code, the browser's word for the same
    thing, and already in the black-box observation allowlist. Taken: (c). Cost if wrong: one
    union member to rename; `Record<code, number>` holders (the cell's `rejectedByCode` and its
    tests) gain a key. Answer (2026-12-03): "A new `capacity` (Recommended)"; (c), as built.
  - D3. The NACK reason for a refusal no retry can cure (`deadline-horizon`, `id-length`, a cost
    above a burst). Options: (a) `overloaded` for every limit, as the ruling is worded; (b) a
    terminal reason (`unsupported`) for those, so the origin ends the send at once. Taken: (a).
    Cost if wrong: such a receipted send is offered three more times and ends `receipt-exhausted`
    instead of ending rejected at once; (b) is a later change of one mapping. Answer (2026-12-03):
    "`overloaded` for all (Recommended)"; (a), as built.
  - D4. The NACK budget's shape. Options: (a) a constant in code; (b) a figure of the limits
    contract, `connection.refusalNackRate`, default 10 a second with a burst of 10, configurable
    and shown in the admin read. Taken: (b), under "Limits are contract, figures are
    configuration"; the burst of 10 is not ruled. Cost if wrong: one more figure in the admin read,
    OpenAPI and recipe. Answer (2026-12-03): "A contract figure (Recommended)"; (b), as built; this
    also confirms the burst of 10.
  - D5. What a refusal past the NACK budget gets. Options: (a) refused silently and counted
    (`refusalNacks.withheld`); (b) NACKs queued for later. Taken: (a). Cost if wrong: a receipted
    sender learns of the refusal at its first-hop deadline instead of at once. Answer (2026-12-03):
    "Silent, and counted (Recommended)"; (a), as built.
  - D6. A retry-after on the wire. Options: (a) none; (b) a new optional `retryAfterMs` on
    `ALNackPayload`. Taken: (a); (b) changes the control codec and an older client refuses the
    NACK. Cost if wrong: clients retry on their first-hop schedule, not the bucket's. Answer
    (2026-12-03): "No retry-after (Recommended)"; (a), as built; the refusals' internal retry-after,
    horizon and field values, which nothing read, are deleted.
  - D7. Where the figures become configuration. Options: (a) a top-level `wsCapacityLimits`,
    sparse, merged over the shared defaults, with one JSON environment override; (b) every figure
    written out in `defaults-config.json`; (c) one environment variable per figure. Taken: (a); (b)
    puts the ruled figures in two places, (c) adds 18 names to the allowlist. Cost if wrong: a
    reshuffle of one decoder and its tests. Answer (2026-12-03): "Sparse `wsCapacityLimits`
    (Recommended)"; (a), as built.
  - D8. A count-only switch. Options: (a) none: enforcement is the only mode, and an operator's
    lever is the figures; (b) a `mode: 'count' | 'enforce'` key. Taken: (a); both need a restart,
    and (b) keeps the counting branch alive at every refusal site. Cost if wrong: turning
    enforcement off in an incident means raising the figures one by one, not flipping one key.
    Answer (2026-12-03): "No switch (Recommended)"; (a), as built.
  - D9. The admin read's names. Options: (a) rename `wouldRefuse` to `refused`, keep `enforced`
    and report `true`; (b) keep the name `wouldRefuse` with a new meaning; (c) rename and drop
    `enforced`. Taken: (a). Cost if wrong: a breaking rename of an admin field that is days old;
    the recipe, cell and docs are its only readers in the repository. Answer (2026-12-03): "Rename
    and drop `enforced`"; changed to option (c): `wouldRefuse` is `refused` and the always-true
    `enforced` is removed from the counts, the admin read, OpenAPI, the recipe, the cell and the
    docs.
  - D10. Tabs from before #1008. Options: (a) enforce now and state that such a tab must reload;
    (b) exempt `supersedenceKey` from the id rule for one release. Taken: (a); (b) is code written
    to be deleted and leaves the one unbounded key the rule was ruled to bound. Cost if wrong: a
    tab left open across the deploy silently loses its live-channel sends over WS until reloaded.
    Answer (2026-12-03): "We don't have any production data to take care of. Not sure what the two
    options are. No legacy to retain, no migration logic or code. Does this answer it?"; told that
    it does (there is no exemption code for old tabs, and the server enforces as built): (a), as
    built.
  - D11. The service's public `acceptIncomingMessage`. Options: (a) the sender gate's refusal as on
    the socket path, no connection gate; (b) leave it counting only. Taken: (a): one path, one
    answer; its only callers are tests and the room-send cell. Cost if wrong: the cell's 1 × 10/s
    shape shows refusals. Answer (2026-12-03): "Refuse there too (Recommended)"; (a), as built.
  - D12. The black-box pin of a real refusal. Options: (a) a deterministic `id-length` refusal (a
    129-character `semanticKey`) answered `overloaded`; (b) a burst of 41 sends. Taken: (a); (b)
    depends on arrival timing. The recipe asserts the NACK on the wire only, never a count, since
    counts are process-local and the cluster profile may read another process. Cost if wrong: the
    rate path is pinned by unit tests alone. Answer (2026-12-03): "A too-long id (Recommended)";
    (a), as built.
  - D13. The room-send cell. Options: (a) no stand-in change; run the three #994 shapes locally and
    report beside #994's table; (b) change the shape or the stand-in so the 1 × 10/s run refuses
    nothing. Taken: (a). Cost if wrong: one shape's figures get worse and say why. Answer
    (2026-12-03): "No change; report it (Recommended)"; (a), as built.
  - D14. A refusal whose connection is no longer open when its NACK is due. Options: (a) counted
    `unaddressed`, with no budget spent and no gate state started for the closed generation; (b)
    spend the budget, starting a state for that generation that no close would drop again, and try
    the peer's other sockets. Taken: (a). Cost if wrong: a sender whose replacing connection is
    open here misses the NACK of a refusal on its closing one, and its first-hop wait answers
    instead. Answer (2026-12-03): "Count it unaddressed (Recommended)"; (a), as built.
  - D15. The direct path's NACK budget, where no frame started the connection's gate state.
    Options: (a) the first refusal NACK starts that connection's state, which `held.connections`
    then counts until the connection closes; (b) no NACK on the direct path; (c) a budget map of
    its own. Taken: (a): one budget per connection whichever path refused. Cost if wrong: the cell's
    and the tests' connections appear in `held.connections`. Answer (2026-12-03): "Start the
    connection's state (Recommended)"; (a), as built.
  - D16. Tests whose traffic passed a figure once refused (step 0 found 20: 13 in
    `rtc-signaling-admission`, 2 in `rtc-signaling-relay-lane`, 3 in `ws-queue-box-server-receipt-record`,
    1 in `ws-queue-box-server-receipt-aggregation`, 1 in `ws-queue-box-server-ingress`; none in the
    Bun suites or the memory black-box run). Options: (a) a fixture signal carries the deadline a
    client's carrier stamps (`toALOutboundMessage`, 30 s), as every real signal does, and a case
    that needs a deadline past 30.5 minutes or an id past 128 characters gets its fixture's own
    figures; (b) own figures for all; (c) rewrite each expectation to the capacity refusal. Taken:
    (a): each case keeps its subject and no default figure changes. Cost if wrong: test-only. Answer
    (2026-12-03): "Realistic fixture deadline (Recommended)"; (a), as built.
- **The bundle budget, 2026-11-28.** The headless agent's budget rises from 441 to 442 KiB (#947,
  P9).
- **The publication workload family (P1), 2026-11-27.** The campaign's fault leg 2 and its
  recovery rule for `live` (P1). P12: the drift is the contract for now (P12).
- **Membership churn (P1), 2026-11-29.** Eight questions, each answered with its recommended
  option (queue item 4).
  - How a churning member leaves and comes back. Options: "close, then connect (Recommended)";
    "HTTP left/active, then connect"; "Both, as a parameter". Answer: "close, then connect
    (Recommended)".
  - Who churns, and at what rate. Options: "Subscribers, by cycles (Recommended)"; "Subscribers,
    staggered"; "Publishers too". Answer: "Subscribers, by cycles (Recommended)".
  - What is gated and what only reported. Options: "Gate owed frames and others (Recommended)";
    "Gate the stable members only"; "Report everything". Answer: "Gate owed frames and others
    (Recommended)".
  - Receipts. Options: "Live only (Recommended)"; "Add a receipted send". Answer: "Live only
    (Recommended)".
  - The local points, and churn with seeded loss. Options: "Three and six agents (Recommended)";
    "Add a loss-and-churn point"; "Six agents only". Answer: "Three and six agents (Recommended)".
  - A stable subscriber lost 2 of 60 live frames when its relay left (one run). Options: "Record
    it, queue a fix design (Recommended)"; "State it as a 1.0 limit"; "Gate it exactly, red until
    fixed". Answer: "Record it, queue a fix design (Recommended)" (queue item 22).
  - The same gap failed a run of the band. Options: "Keep the gate; red is the witness
    (Recommended)"; "Fix the relay gap here"; "Split the gate by path". Answer: "Keep the gate; red
    is the witness (Recommended)".
  - A slow rejoin left a cycle no frame after its ready point. Options: "45 s window for churn
    points (Recommended)"; "Shorter present stretch"; "Keep the timing". Answer: "45 s window for
    churn points (Recommended)".
- **The granted-topic point (P1), 2026-11-30.** Asked: "Membership churn is done (#995). Next in
  the workload family, by your 2026-11-27 order, is subscription churn, which needs a granted-topic
  point first; the family has none. Start the granted-topic point now?" Options: "Start it now
  (Recommended)": "A session adds a granted-topic point to the publication workload family (test
  packages only, over `rtc` locally), then subscription churn on top of it, asking you each design
  question first."; "After #995 merges"; "Not for 1.0". Answer: "Start it now (Recommended)"
  (queue item 4).
  - The topic. Options: "The family's own topic (Recommended)"; "Reuse the lane's topic"; "An
    undeclared topic, rtc only". Answer: "The family's own topic (Recommended)".
  - Who is in the room. Options: "Required topic parameter (Recommended)"; "Subscribed members
    only"; "Non-holders only". Answer: "Required topic parameter (Recommended)".
  - What is gated, granted topics being preview (decision 4). Options: "Gate delivery and
    exclusion (Recommended)"; "Gate exclusion only"; "Report everything". Answer: "Gate delivery
    and exclusion (Recommended)".
  - The local points. Options: "One rtc room of five (Recommended)"; "Add the same point over ws";
    "A room of three only". Answer: "One rtc room of five (Recommended)".
- **Subscription churn (P1), 2026-11-30.** Four questions, each answered with its recommended
  option (queue item 4).
  - How it is parameterised. Options: "Extend churn with what churns (Recommended)"; "A separate
    parameter". Answer: "Extend churn with what churns (Recommended)".
  - What a churner is owed, and delivery while unsubscribed. Options: "Owed from active; gate none
    while away on rtc (Recommended)"; "Same, but report the away count"; "Owed from the subscribe
    call". Answer: "Owed from active; gate none while away on rtc (Recommended)".
  - The local point over `rtc`. Options: "As proposed (Recommended)": the granted room of five,
    one of its two subscribers churning, 90 frames in 45 s, two cycles of 6 s and 3 s; "Both
    subscribers churn"; "Shorter cycles". Answer: "As proposed (Recommended)".
  - A `ws` run. Options: "Add a ws run (Recommended)"; "rtc only". Answer: "Add a ws run
    (Recommended)".
- **#939's four leftovers (T2), 2026-11-27.** Fix the first, test first, in its own pull request;
  state the other three as limits. Done in #992.
- **Documents, 2026-11-27.** Criterion 4 of the product description is met with two notes and
  criterion 2 is partial. Criterion 5 was ruled partial until the pin's rise was ruled, which it
  was on 2026-11-28 (A2). Asked after #943 merged, criterion 6 stays partial.
- **The ALM 1.0 documents (A5, C1, C3), 2026-11-29.** Asked one at a time, each with its options.
  The files: four flat files in `docs/`, a folder `docs/alm/`, or three with the upgrade rule in
  the runbook; ruled "Four flat files (Recommended)". How much of each limit the limits page
  holds: one line with a link to its source, or the full text copied; ruled "One line, link source
  (Recommended)". Which limits it lists: the ruled ones and the bounds the API reference states for
  1.0 modes, the ruled ones only, or also the product description's `PARTIAL` markers; ruled
  "Ruled + API bounds (Recommended)". How it shows the Blockers and what open pull requests change:
  listed with a state that names the pull request, or left off; ruled "Listed, state names PR
  (Recommended)". #1001 writes them. Two scope questions the drafting found, asked the same way:
  whether edge order is a 1.0 mode, since decision 4's list names only hop order and decision 18
  sends a fast ordered stream to edge order (options: a 1.0 mode, preview, or left unstated); ruled
  "1.0 mode (Recommended)". Whether the `world` broadcast and the exclusive claim are 1.0 modes,
  which decision 4 names in neither list and no game sends (options: preview, both; 1.0 modes,
  both; left unstated); ruled "Preview, both (Recommended)". The question said no game sends either;
  the verification pass found that wrong for the claim, since AR Eye Hunter's pickup intent becomes
  `ownership: 'exclusive'` in the director relay (`browser-director-relay-transport.ts`), and for
  edge order's question, since the director relay declares `order: 'edge'` on its output channel
  (`browser-director-output-channels.ts`). The claim was asked again with the correction: "a 1.0
  mode" with its consumer and evidence, or "preview, as ruled"; ruled "1.0 mode (Recommended)".
  The `world` broadcast stays preview; no game sends it.
- **AppInbox (A10), 2026-11-28.** The two exceptions, their scopes, and the rulings on the parked
  control, the record's `open` and `end` and the review's question 3 (A10). The scope of the rule:
  "No: the rule is about the server's database (Recommended)". The guard's texts, each shown in
  full and approved word for word on 2026-11-28: the rule bullet of `AGENTS.md` and
  `CLAUDE.md`, the two disclosure sentences of the default-branch commit and push rules ("Yes, both
  rules (Recommended)", then "Approve both sentences (Recommended)"), the doctrine's sentences, its
  registry paragraph, the template line and the registry's own texts. With the last of those the
  maintainer wrote: "Note that the plans in playground/alm/** are only temporary until ALM is
  feature complete." The AppInbox ACK measurement, before the confirmation row was ruled without
  it: "Wait first, decide the second after (Recommended)", which replaced a first answer, "Wait only
  (Recommended)", given before the plan's review corrected the question, and "Decide when the
  table is in (Recommended)".
- **AppInbox (A10), 2026-11-29.** Each with its options and the answer word for word; A10 says
  what each changes, and section 7 queues the work (items 13 to 20).
  - Question 1 of the review, the older ALM transport stores (C1 to C5), asked as "This writes
    outside AppInbox today". Options: a second write path (Recommended, the review's (d)); a named
    exception ((a)); move them behind AppInbox ((c)); split the decision (option 5); "change
    nothing" stated in the question text. Ruled: "A second write path (Recommended)": keep the
    direct writes as a named second mutation path in the doctrine, with written requirements, the
    registry, a contract test and the guard. Consequences raised: the review's questions 3 to 9
    now apply; the receipt record's `open` follows this ruling unless the maintainer says
    otherwise. As the review on `main` records it, that first confirmation offered options 1, 2, 4
    and 5 by label and left out option 3, so it was asked again the same day, as "This writes
    outside AppInbox", with the question text, all five options word for word, AppInbox's cost "not
    measured" and option 4 as the AppInbox option; options 4 and 5 shared the tool's fourth choice.
    Answer: "(d) Keep them, as a named second mutation path in the doctrine with written
    requirements, a registry, a contract test and a guard" (#986).
  - A question that followed, because the registry's rule then said an approved store holds no
    exception while `alm-inbound-admission` held the parked-message exception with P5 and P6 open:
    "Keep it under the approved store (Recommended)", as the review on `main` records it (#986).
  - Question 10, a notice from another server instance and a socket opening. Options: both
    incoming; neither; notice no, opening yes; notice yes, opening no. Ruled: "Both are incoming":
    a notice from another instance is a peer message and a socket opening is incoming; their
    writes (outside-audience confirmations, the `WS_OUTBOX` retry rewrite, the topology replay
    cursor, the awaited session's confirmations) join the second write path.
  - Question 4, the in-call retry loops. Options: allow the loops (Recommended); remove them.
    Ruled: "Option 1" (allow: at most three tries in one call, then the parked-work row, written
    into the second path's requirements), with the maintainer asking "Should we keep a ledger of
    these algorithmic outliers? Brainstorm for me".
  - A ledger of the second path's departures from the doctrine. Options: in the registry, checked
    (Recommended); a separate document; decision rows only. Ruled: "In the registry, checked
    (Recommended)".
  - Question 5, the row lock on claimed queue rows. Options: approve with the paperwork
    (Recommended); remove the lock. Ruled: "Option 1. But make a follow up task to review that it
    is actually the right choice and not just an agent that did something without checking
    around." (queue item 19, done by #981). On measuring the race the lock closes, as the review on
    `main` records it: "Note it, measure later" (#982).
  - Question 6, the intermediate work row before the terminal outbox row. Options: allow it as a
    ledger entry (Recommended); require one transaction. Ruled: "Option 1. Make a follow up task to
    review if one transaction is beneficial." (queue item 20). After that review, as the review on
    `main` and #983 record it: "Keep two steps (Recommended)" for the terminal receipt, and "Keep
    two steps (Recommended)" for the inbound path.
  - Question 7, authorization on an arrival's in-call retries. Options: one check per call
    (Recommended); check on every attempt. Ruled: "One check per call (Recommended)".
  - Question 8, insert-if-absent final outbox and work rows. Options: allow insert-if-absent
    (Recommended); require insert-only. Ruled: "Allow insert-if-absent (Recommended)". The
    controller's note: the parked control (R1b) already lets a differing control be dropped under
    one key, so that ledger entry must exclude it or carry it as the known gap under question 1,
    and the maintainer is told.
  - Question 9, results kept in memory. Options: allow in-memory results (Recommended); require a
    durable result. Ruled: "Allow in-memory results (Recommended)".
  - The parked control's two gaps (R1b), after the second-path rulings. Options: fix both in their
    own slice (Recommended); record both as ledger entries; fix the drop, record the replay. Ruled:
    "Fix both in their own slice (Recommended)": refuse a differing control with a NACK instead of
    dropping it, and re-check permission on each replay; design first; any write outside AppInbox
    asked separately with an AppInbox option (queue item 18).
  - Where the fix of the slow-claim measurement (P4) is built, asked on 2026-11-30 with the
    figures of P4. Options: in R1b's design (Recommended); a slice of its own, next; measure more
    first. Ruled: "In R1b's design (Recommended)" (queue item 18).
  - How the fix of the slow-claim measurement (P4) is delivered, asked on 2026-12-02. Asked: "The
    R1b session asks how to deliver the slow-store fix (P4). Draft #1003 builds the parked-control
    part only, and its lane runs show that part works: parked controls fell from 42–53 a run to
    7–27, and claims run twice from 2–6 to 0–1. But both relayed gap cells still failed on slow
    runners (4 of 6 three-agent jobs, at 62–83 ms an operation), which matches P4: a direct control
    admission waits behind the durable batch's transactions on the IndexedDB the two lanes share.
    Your 2026-11-30 ruling put P4's fix 'In R1b's design (Recommended)'; it is not designed or built
    yet and needs its own questions to you. Where should P4's fix be built?" Options: "Own PR,
    started now (Recommended)": "#1003 goes ready as it is, so the verified parked-control fix lands
    and stops collecting merge conflicts. The same session starts P4's design at once, asks you its
    questions, and builds it in the next pull request. The relayed gap cells stay intermittent until
    that one lands."; "In #1003": "The session's own recommendation, reading your ruling as one
    slice: #1003 stays in draft while P4 is designed, ruled and built in it. One pull request closes
    the lane intermittent, but the verified part waits for the design round." Ruled: "Own PR,
    started now (Recommended)" (queue item 18).
  - Decided under the maintainer's overnight instruction of 2026-12-02 and confirmed by the
    maintainer on 2026-12-03, each asked alone with its options as #1003, #1024 and #1025 state them
    (R1b and P4, queue item 18):
    - #1003's one line of registry description moved to #1024: "Move it to its own PR
      (Recommended)", over "Keep it in #1003". The line itself, asked on 2026-12-03 with its before
      and after sentences in full. Options: "Accept the line (Recommended)", "Change the wording",
      "Hold #1024". Ruled: "Accept the line (Recommended)".
    - How the origin admits a control while its batch runs: "Batch admits between claims
      (Recommended)", as built.
    - Where it applies: "Every composition (Recommended)", as built.
    - The bound: "A page of turns, then direct (Recommended)", as built.
    - The design itself: "Accept the design (Recommended)".
    - The batch's end: "Those waiting when reached (Recommended)", as built.
    - Where the turn queue lives, changed: "Move to shared/resilience (Recommended)", over "Keep it
      in alm/work". The option read: "A generic turn queue under `packages/shared/resilience/` with
      its own tests, composed by the ALM work handler; that directory's reviewed density
      disposition goes from 22 to 23, which you approve by choosing this. One file moves and is
      renamed; a small follow-up pull request." Recommended against the overnight choice because on
      2026-10-15 (#668) the maintainer asked that generic mechanisms live as library classes under
      `packages/shared/resilience/`, composed by the domain class. Built as `BoundedTurnQueue`,
      with no change in behaviour.
    - A batch's end with turns waiting: "Run them directly (Recommended)", as built.
    - A turn's wait behind the claim in flight: "3 s per step, then direct (Recommended)", as built.
    - The lane runs as ordinary CI, the controller session's reading: "Yes: ordinary CI
      (Recommended)".
    - Ready with the cells still red on a slow runner, the fence probe's "no park" asserted from
      50 ms per store operation up: "Yes, cells stay open in ledger (Recommended)".
- **AppInbox (A10), the evening of 2026-11-29: which record of questions 4, 7, 8, 9 and 10 is
  right.** Asked because the review and the doctrine on `main` (after the other session's #982 and
  #986) said questions 4, 7, 8, 9 and 10 are unanswered, while this session recorded answers.
  Options: "My answers here stand (Recommended)", "Ask them again", "Other session is right". Ruled:
  "My answers here stand (Recommended)". That option read: "Your answers from this session are the
  rulings. I'll record them in the review document and in the transport admission path's doctrine
  section, quoting your words, in a small docs PR." Both now record them (A10).

### Rulings of 2026-12-02 on the leftovers this plan did not track

Asked by the triage session of 2026-12-02 (#1023), one at a time, each with its recommended option
first. Two reading agents had listed, from the backlog, the roadmap, the product description, the
campaign targets, the limits page, the QoS addendum and the QoS product plan at `main` `d573ea3fc`,
what this plan did not track; seven more agents then checked each entry against the code and the
documents on that commit, by reading unless a line below says otherwise. Each line gives the
question as it was asked, every option by its label, the answer word for word, and the chosen
option's own text. A sentence of a question that the session wrote from inference and did not check
is marked where it occurs. Section 7 queues the work these rulings create (items 23 to 35), and "The
triage of 2026-12-02" in section 5 says where each leftover went.

- **Held-send charging, 2026-12-02.** Asked: "Held-send charging: five backlog lines with one cause
  (backlog 1211-1237). A receipted send's retry timer decides "held" per attempt, not per recipient.
  Read in code on main: a recipient whose connection is not ready is charged a retry at each 2 s
  deadline, so the receipt ends `receipt-exhausted` after about 9 s; a later release can hand the
  carrier more than one copy, which the page drops as a duplicate; a held send commits one timer row
  per timeout (up to 15 at a 30 s deadline). No message is lost, and none reaches an application
  twice beyond the at-least-once contract. The fix is a hold per recipient (a send row per recipient
  per attempt): a large slice of its own, inside the approved outbound store. What should happen to
  it?" Options: "Stated limit (Recommended)"; "Fix before 1.0". Answer: "Stated limit
  (Recommended)". That option read: "Print one entry in the limits page ("charged a retry at each 2
  s deadline, ends receipt-exhausted after about 9 s; a release can send more than one copy, which
  the page drops") and remove the five backlog lines. No work before 1.0; the cost of the fix is out
  of proportion to an effect the at-least-once contract already covers." The WS server half of the 9 s figure is the backlog's and roadmap row D693's statement, not traced in code.
- **Queue claims and lease recovery, 2026-12-02.** Asked: "Queue claims and lease recovery: four
  backlog lines with one owner, the work queue's claim code (backlog 1288-1330). Read on main: (1)
  no store orders RESERVED rows by lease end, so with more than a page of them a lapsed lease is
  noticed up to 10 s late, and on IndexedDB the timeout sweep reads only 64 reserved rows per type,
  so a lease lapsed behind 64 live ones waits until rows ahead of it settle; (2) a claim reads past
  expired and spent rows with no bound; (3) the dequeue circuit still claims rows it has gated; (4)
  the timeout sweep is starved under a backlog. All are latency, not loss. A full fix needs an index
  on lease end: on IndexedDB that is a schema change, which strands stores until the reclaim of an
  unreadable store (C2, queue item 8) exists. What should happen?" Options: "Queue the fix
  (Recommended)"; "Sweep fix + stated limit"; "Stated limit only". Answer: "Queue the fix
  (Recommended)". That option read: "One new queue item, "queue claim and lease recovery": the
  IndexedDB sweep past 64 rows, the bounded claim read, the circuit and the starved sweep now; the
  lease-end index after C2's reclaim. No database write on an incoming path changes. The four
  backlog lines stay as its detail until it lands." (queue item 23).
- **The sender's version fence, 2026-12-02.** Asked: "The sender's version fence (backlog 1394-1405,
  two lines, one lever). Read on main: several outbound commits take the sender's version fence
  although they touch one message's rows only: a message end (`fencesSender: true`), each ACK
  window, the first-hop wait's commits, a repair hint's follow-up and the not-yet-in-sync retry
  schedule. So a server publication's receipt windows compete for the server's one version row; D780
  already removed this for dispatch, and R1's note places the receipt backlog in this fence. A stray
  `nack-retry` after an end is the same lever and harmless. The fix applies D780's read-derived rule
  to those commits (medium). It changes which fence rows commits on incoming control paths write in
  the approved outbound store, so before any code it needs the AppInbox question in the rule's
  words; that question is not decided here. It also waits for #1003, which rewrites the same file.
  What should happen?" Options: "Queue it after #1003 (Recommended)"; "Close into R1's ceiling".
  Answer: "Queue it after #1003 (Recommended)". That option read: "A new queue item: fence a commit
  on its sender only when its decision read a row the sender's messages share. Unblocked by #1003
  merging; its design puts the AppInbox question to you first. The two backlog lines stay as its
  detail." (queue item 24). Read for the message end and the retry schedule; the ACK window, the
  first-hop wait and the repair hint's commits are the backlog's statement.
- **Granted topics and subscriptions, the preview's leftovers, 2026-12-02.** Asked: "Granted topics
  and subscriptions ship as preview (decision 4), promoted when each has a consumer, hosted evidence
  and its open items closed. Nine leftovers on them still hold, none tracked by the plan. Five are
  small fixes, each read in code: a re-granted election resumes only at the next renewal, up to 20 s
  (one assert in `browser-topic-subscriptions.ts`); the planner and the generic resolver trust the
  default resolver alone to narrow a granted audience (two guards); held sends of sessions `a` and
  `a:b` would wait on each other (one key encoding); the archived-room test would pass on a stuck
  row (one line). Two are not small: a re-subscribe on one connection counts as one subscription, a
  deliberate choice (D503); and a session that witnesses ordered copies while deliveries are pending
  resynchronizes at its next delivered copy (medium fix). Two are new capability: a declared grant
  for joiners (D494) and a grants-only version floor (D484). None needs a write outside AppInbox.
  How do you want them placed?" Options: "Harden now, state two (Recommended)"; "All wait for
  promotion"; "Harden now, fix the witness too". Answer: "Harden now, state two (Recommended)". That
  option read: "One new queue item, "granted-topic hardening": the five small fixes in one pull
  request, unblocked now. The D503 re-subscribe and the witness resync are printed as preview limits
  and their backlog lines removed. The joiner grant and the version floor go to section 5.8, after
  1.0." (queue item 25). Whether a session id can hold a colon is not established.
- **R11, a lost only or last frame of an `ack: 'none'` stream, 2026-12-02.** Asked: "R11, a Decide
  item with no ruling yet: a lost only or last frame of an `ack: 'none'` stream is not recovered. On
  an ordered track a lost frame is repaired only when a later frame reveals the gap; with no receipt
  and no later frame, nothing reveals it and nothing reports it. The backlog calls it "a stated
  limit of the design", pinned by `lost-repair-frame-stream.test.ts`, with one open decision:
  whether an `ack: 'none'` stream should state its end. That would be a new wire statement. One more
  unreceipted loss joins this ruling: over RTC, a frame can be lost when a relay's layout changes
  twice inside one overlap window and the copy on the new path is also lost (derived from code, no
  test pins it). Neither is printed in the limits page today. How do you rule R11?" Options: "Stated
  limit (Recommended)"; "Build a stream end". Answer: "Stated limit (Recommended)". That option
  read: "Print it: "A send with ack 'none' has no receipt; a lost only or last frame of an ordered
  stream is never recovered and nothing reports it. Ask `receiver` when the end of a stream must
  arrive." The double-fault case is printed beside it. Both backlog lines are removed and R11
  closes. A stream-end statement goes to section 5.8, after 1.0."
- **R14, an exhausted presence-summary row, 2026-12-02.** Asked: "R14 (Should, no queue item): a
  presence-summary work row that fails 20 attempts goes `FAILED`, and its delta is never sent. Read
  on main: the outbox reader (`packages/shared/services/outbox-queue-reader.ts`) sets no exhaustion
  hook, though the inbox dequeuer documents one, so nothing counts or reports the row. Members then
  keep a stale presence summary until the next change in that room writes a new delta. Two fixes are
  possible, both small. Counting and logging writes no row. A finalizer that enqueues the delta
  again is a write by a worker, not on an incoming path; its pull request would say so. Which fix is
  queued?" Options: "Count and report (Recommended)"; "Count, report and send again"; "Stated limit
  only". Answer: "Count and report (Recommended)". That option read: "Queue a small item: the outbox
  reader counts and logs each exhausted outbox row by type, the admin read reports it, and the
  runbook gains a line. The lost delta stays lost until the room's next change; the limits page says
  so in one sentence." The sentence "Members then keep a stale presence summary until the next
  change in that room writes a new delta" was the session's inference when it asked; what the limits
  page prints follows what the code was then read to do (queue item 28).
- **C5, the retry's clock, 2026-12-02.** Asked: "C5 (Should, no queue item): queue retries compare
  an application clock with the database's. Read on main: a released row's `next_ts` is written from
  the API process's clock (`p-sql-queue-box.ts:392`) and the next claim compares it with
  PostgreSQL's `now()`; the backlog calls it "latency, not correctness": each retry comes early or
  late by the drift between the two clocks. A second effect of the same drift is in flight as draft
  #1022: an outbound fact the expiry sweep deleted on the database's clock read as a corrupt record,
  and #1022 makes it read as expired (its PostgreSQL test failed 3 of 4 cases without the fix, by
  its own report; nobody outside it has checked the diff). #1022 does not touch the retry's
  `next_ts`, and it leaves one read it names, `readCapturedPolicy`'s missing-row arm. The retry fix
  is small (compute `next_ts` in SQL from `now()` plus the backoff) but sits in the queue every path
  shares, AppInbox included, so it runs the PostgreSQL integration and medium-scale gates. It writes
  the same row with another value. What should happen to the retry half?" Options: "Queue the fix
  (Recommended)"; "Operator limit". Answer: "Queue the fix (Recommended)". That option read: "A new
  small queue item after #1022: `next_ts` from the database's clock, red-first with a skewed
  injected clock, plus the read #1022 leaves. C5 records #1022 as in flight for the expiry half."
  (queue item 30).
- **A8, the session store in `auth.ts`, 2026-12-02.** Asked: "A8 (Should), the session store in
  `packages/shared/api/auth.ts`. Read on main: the file keeps one module-wide session (`let
  configuredStorageKind`, `let activeStorageKind`, `let memorySession`, lines 7-9); 26 non-test
  files and 26 test files import it. D642 ruled its replacement as a slice of its own: an injected
  session-store port with a Web Storage implementation in shared-web, both games at once, no
  compatibility global. Nothing is built, and the plan's A8 names the file without the ruled shape.
  It is browser state only, no database write, and about 52 files. It is the auth session, not an
  ALM surface: no ALM mode depends on it. Does ALM 1.0 wait for it?" Options: "Not an ALM 1.0 item
  (Recommended)"; "Queue it before 1.0". Answer: "Not an ALM 1.0 item (Recommended)". That option
  read: "Take it out of A8. The backlog line stays, restated with D642's ruled shape, as work of its
  own outside the ALM plan. A8 keeps its three ALM leftovers: the unused `createDefault*` roots and
  `validateALMessageInput` are queued as one small deletion, and `readLane` closes because D611
  keeps it." The file counts in the question were the checking agent's; a recount the same day with `git grep 'shared/api/auth'` finds 26 non-test files and 46 test files, about 72 in all, not 52. The ruling does not rest on the count.
- **P9, the bundle budget's rise to 340 KiB, 2026-12-02.** Asked: "P9 (Should), one bundle budget
  rise that no ruling covers. #988 measured `browser/rallar.ts` at 339.06 KiB, because its lost-park
  count ships in the browser's inbound runtime, and raised that budget from 339 to 340 KiB; its body
  says budgets are adjustable by your ruling and quotes no ruling on this rise. It merged that way.
  Every earlier rise is ruled (#929's on 2026-11-27, #947's on 2026-11-28). Since then #1008
  measured 339.08 of 340 KiB, and the open #999 measures 347,280 of 348,160 bytes. Do you accept the
  rise to 340 KiB?" Options: "Accept 340 KiB (Recommended)"; "Ask for a cut". Answer: "Accept 340
  KiB (Recommended)". That option read: "The rise is ruled after the fact; P9 records it and closes
  as an item. Later rises are still put to you one by one."
- **G8, a gap NACK that names no range, 2026-12-02.** Asked: "G8 (Should, no queue item): tests pin
  a shape no producer emits. Read on main: the control decoder still accepts a gap NACK that names
  no missing range (`packages/tests/shared/al-control.test.ts:230`, "accepts a gap NACK that names
  no missing range"), and the backlog lists 13 tests built on that shape; no producer sends one. It
  stays legal by a call the building session made on its own (roadmap row D692: "a range-less gap
  NACK stays legal"), which you have not confirmed. The backlog's own next step: restate each test
  to its production shape, then refuse a rangeless gap NACK. No deployed sender emits one, so the
  refusal costs no peer; under decision 5 web and API deploy together. The work is medium, mostly
  tests, and overlaps #1003's control admission paths. What do you rule?" Options: "Restate, then
  refuse (Recommended)"; "Restate the tests only"; "Leave as is". Answer: "Restate, then refuse
  (Recommended)". That option read: "A new queue item after #1003: the 13 tests restated to
  production shapes, then the decoder refuses a gap NACK with no range. It changes D692's call on
  this one point." (queue item 31).
- **G3, the four open issues, 2026-12-02.** Asked: "G3 (Should, no queue item): four issues open on
  or near ALM paths. Checked today: #797 ("Postgres integration suite has 8 pre-existing failures on
  main", 2026-11-08) and #799 ("native-receiver-receipts pglite test is flaky under Bun",
  2026-11-08) are both still open, while the Release Gate run 46908859175 on main `240d64865` reads
  "Postgres integration: success" and "Bun tests: success", and since #818 the CI bun lane runs
  `native-receiver-receipts.test.ts` alone with a 240 s timeout. #745 ("Investigate intermittent
  WebSocket dequeue completion timing", 2026-10-29) and #896 ("Investigate two-agent RTC recovery
  and bounded-track cue timeouts", 2026-11-23) are open and not triaged. Closing an issue is an
  action on GitHub, outside this documents-only pull request. What should happen?" Options: "I close
  two, queue two (Recommended)"; "Queue all four"; "You close them yourself". Answer: "I close two,
  queue two (Recommended)". That option read: "This session comments on #797 and #799 with the run
  and #818 as evidence and closes both. #745 and #896 join queue item 1: each is read against the
  lane's flake ledger and either gets a ledger entry or is closed as not reproduced. G3 closes when
  all four are settled." The session closed #797 and #799 the same day, each with a comment that
  names the run, after checking that the gate's job runs `npm run test:postgres:integration`, the
  command #797 used, and that the five files #797 names still exist.
- **The WS server's wire order, 2026-12-02.** Asked: "The WS server's wire order (a sub-line of the
  backlog's "one ordered track" entry). As recorded in the receipt record README, not traced in code
  for this triage: when two messages of one track are handed off close together on one process, the
  WS server writes each room fan-out separately and keeps no order between them; a raw socket read
  14 frames out of order in one loaded run, and a Rallar receiver's ordered delivery restored the
  order every time. Nothing was lost or duplicated. An unordered send promises no order, and an
  ordered one is put back in order by the receiver. Keeping wire order would need a send chain per
  recipient in the fan-out: medium work, and it costs latency. What should happen?" Options: "Stated
  limit (Recommended)"; "Probe it first". Answer: "Stated limit (Recommended)". That option read:
  "Print: "The WS server does not keep the order of a room's messages on the wire. A Rallar
  receiver's hop ordering restores the order of an ordered track; an unordered send promises no
  order." Remove the backlog sub-line." The question's sentence "Nothing was lost or duplicated"
  holds at the application and not on the wire: the backlog sub-line this ruling removes also
  recorded 5 frames read twice at the raw socket in one run of one track at 10 a second, and the
  receipt record README says the subscriber was handed each message once. The final review of
  #1023 found the difference; the limits page states both.
- **One publication lane across rooms, 2026-12-02.** Asked: "One publication lane across rooms (QoS
  addendum; backlog line on "multi-group producers"). Read on main: the publication stage keys a
  lane by topic and message type only (`toALPublicationLaneKey` returns `topicId/typeId`), so a page
  that publishes the same live channel in two rooms has one lane, one cadence and one stage budget
  for both; the streams inside the lane are per room. The addendum says a wider rule "waits for a
  measured envelope", and the only multi-room publisher planned is RallarActor, which is after 1.0.
  A lane key per room would be a behaviour change of medium size, with no measurement behind it.
  What should happen?" Options: "Stated limit (Recommended)"; "Lane key per room now". Answer:
  "Stated limit (Recommended)". That option read: "Print: "A page's live publications of one topic
  and message type share one lane, one cadence and one stage budget across every room it publishes
  them in." Remove the backlog clause. A per-room lane is decided with RallarActor, after 1.0."
- **The presence expiry sweep, 2026-12-02.** Asked: "The presence expiry sweep (QoS addendum;
  backlog "window of the durable judgement"). Read on main: a lapsed presence lease is removed by a
  sweep that runs every 60 s (`DEFAULT_PRESENCE_EXPIRY_RECONCILIATION_INTERVAL_MSECS = 60_000`,
  passed as a constant in `create-api-v1-runtime.ts:384`), so a session can stay present up to 60 s
  past its lease; there is no configuration key. This is the presence declared without a socket; a
  session lost with its server is covered by the 90 s bound of R3. A configuration key is small and
  adds no write. What should happen?" Options: "Stated limit (Recommended)"; "Make it configurable".
  Answer: "Stated limit (Recommended)". That option read: "Print for operators: "A lapsed presence
  lease is removed by a sweep that runs every 60 s, so a session can stay present up to 60 s past
  its lease. The interval is not configurable." Remove the backlog line. No key is added that nobody
  has asked for." The sentence "This is the presence declared without a socket; a session lost with
  its server is covered by the 90 s bound of R3" was the session's reading of R3's note, not checked
  in code. The backlog line said more than the sweep: a session whose socket closed before its
  AppInbox close committed is expected one retry longer too, and the limits page prints both.
- **R9, one frame after a message's end, 2026-12-02.** Asked: "R9 (Should), its first half: one
  frame can follow a message's end. Read on main: the send guards are read before the carrier runs
  and are not fenced (`readSendGuards` in `al-outbound-admission-store.ts`), so an end or a cancel
  that lands between the guard read and the carrier write does not stop that one frame (D686); the
  backlog says "fence the guard read on it; no step ruled". A fence on the message's version narrows
  the window but cannot close it, because the carrier write is not in the guard's transaction. R9's
  second half, a cancel that dies with its page, is already carried by decision 9 and the open #999.
  What should happen to the frame half?" Options: "Stated limit (Recommended)"; "Fence the guard
  read". Answer: "Stated limit (Recommended)". That option read: "Print: "A cancel or an end races a
  copy already on its way to the carrier: at most one frame of the message can still leave after
  `cancel()` resolves, and a receiver may deliver it. Ignore a late copy by its message id." Remove
  the backlog line. The race is inherent."
- **G6, what a sender wrote, 2026-12-02.** Asked: "G6 (Should, no queue item): the lane cannot say
  what a sender wrote. The backlog's words: "The lane needs a frame-written signal to say more."
  Today a lane cell cannot tell a repair commit from an ACK-timeout retry that wrote a frame, so
  several cells assert less than they could. The fix is a product diagnostic, `frame-written`,
  stated by the carrier's sink, and then the cells that read it. It ships in the browser facade,
  which the open #999 measures at 347,280 of 348,160 bytes (340 KiB), so it very likely needs a
  budget rise, put to you when measured. It writes nothing to a database. Its files are the ones
  #998 and #999 change, so it lands after them. What should happen?" Options: "Build it, with item 1
  (Recommended)"; "State it as a lane limit". Answer: "Build it, with item 1 (Recommended)". That
  option read: "G6 joins queue item 1 (the lane's intermittents and the count), after #998 and #999:
  the `frame-written` diagnostic, then the cells that need it. The two harness lines (fixed users,
  about 160 refused room creates a run) join it too."

### The decision rows made while building, confirmed or changed on 2026-12-02 (A3)

The same session swept every row of the roadmap's decision table for a call its own wording says was
made without the maintainer, and checked each against A3's list, against later rows and against this
section. Ten groups were on neither A3's list nor any later ruling. Each was put to the maintainer
with the row's own words, and the question, the options and the answer follow. A confirmed row
leaves A3's list; the roadmap's rows are not rewritten, by the maintainer's note that the plans in
`playground/alm/**` are temporary.

- **D645 and D646, make-before-break routing.** Asked: "Decision rows, 1 of 10: make-before-break
  routing (D645, D646), calls the building session made on 2026-11-14 that A3 does not list. The
  rows' own words. D645: "The half split of the window and the 16-entry history guard were ruled by
  the controller while building and are open to the maintainer." D646: "The ranking under the
  connection cap for the early dial and the not-yet-in-sync answer to a planned-layout neighbour
  were ruled by the controller while building and are open to the maintainer." What main does today
  (read): forwarding over the replaced layout for the first half of the 15 s window, admission for
  all of it; at most 16 replaced layouts kept; at a full cap accepted peers win, early dials take
  free slots, replaced edges close last; a frame from a neighbour that promoted the planned layout
  first is answered `not-yet-in-sync`. Two leftovers sit on these calls: an incoming connection from
  a newly accepted neighbour is refused while the cap is full of replaced edges, though an outgoing
  one closes them (`compute-connection-cap-spend.ts:49-54`); and a planned layout the accepted one
  has passed still counts for up to 60 s. Both fixes are small and browser-only. Do you confirm the
  calls?" Options: "Confirm, fix the two (Recommended)"; "Confirm as built, state both"; "Change a
  call". Answer: "Confirm, fix the two (Recommended)". That option read: "D645's split and guard and
  D646's ranking and answer are your rulings as built. One new queue item, "RTC routing: the cap and
  a stale planned layout": an incoming accepted offer closes replaced edges oldest first, as an
  outgoing one does, and one predicate drops a planned layout the accepted one has passed." (queue
  item 32). D645's window split was on A3's list already.
- **D647, lane determinism.** Asked: "Decision rows, 2 of 10: lane determinism (D647). The row's own
  words: "Lane determinism: every lane cell starts from a declared, settled room." ... "Ruled by the
  controller (2026-11-14); cost if wrong: one slice of lane code and its documents." What it
  decided: a cell settles through three barriers on existing reads (`connected`,
  `formation-settled`, `armed`) before its body runs, set by the recipe option `cellSettle: { kind:
  'barriered', rtcReplacedLayoutOverlapMs }`; and the lane variables `_ORDER`, `_SEED`, `_ROOMS` and
  `_ONLY`, where `_ONLY` supersedes the earlier row D638. You set only the acceptance, on
  2026-11-14. It is built (`alm-conformance-scenario-definition.ts:35`) and the lane runs on it
  daily; the open #998 adds a re-settle after a mid-cell change on top of it. Test tooling only. Do
  you confirm it?" Options: "Confirm (Recommended)"; "Change it". Answer: "Confirm (Recommended)".
- **D650, D651, D652 and D695, measurement and the local baseline.** Asked: "Decision rows, 3 of 10:
  measurement and the local baseline (D650, D651, D652, D695). The rows' own words. D650: "The
  measurement home, under D642. `packages/shared/measurement` owns `computeNearestRank`,
  `BoundedHistogram` ... and `computeSameRegimeComparison`" ... "Each caller keeps its own answer
  for no samples: the primitive returns `undefined` and does not choose a zero." ... "Ruled by the
  controller (2026-11-16), under D642". D651: "The stage reports per session and payload-free
  `selectionAgeMs`, `selectionToAdmissionMs`, `drainMessagesPercent` and `drainBytesPercent` as
  `BoundedHistogram`s on the fixed bounds" ... "Ruled by the controller (2026-11-16), under D642,
  amended by D656". D652: "The lane reads invariants, not deltas" ... "Ruled by the controller
  (2026-11-16), under D642, amended by D656". D695: "Chosen while building and not asked: the order
  refusals come before `different-regime`, and runs of one instant are refused." Your own rulings
  D656, D672 and D695 already settled the band (10 % or 5 ms) and the run order. Still unconfirmed:
  the one home for nearest-rank and the histogram, the four stage figures, lane cells asserting
  relations and not latency, and the refusal order. All built; no gate reads the figures. Do you
  confirm them?" Options: "Confirm (Recommended)"; "Change one". Answer: "Confirm (Recommended)".
- **D653, D654, D658 and D659, the plan record and the leave repair.** Asked: "Decision rows, 4 of
  10: the topology plan record and the leave repair (D653, D654, D658, D659). The rows' own words.
  D653: "The plan record, under D642. Every published RTC topology plan carries one
  `RtcTopologyPlanRecord`" ... "Ruled by the controller (2026-11-16), under D642, amended by D655".
  D654: "One definition of attach, repair and reshape, under D653. `resolveTopologyPlanChange` ...
  is the only place a plan is named" ... "Ruled by the controller (2026-11-16), under D653, amended
  by D655 and D657". D658: "The leave repair as built, under D657. The four connect helpers of
  `tree-dynamics-connect.ts` share one step, the existing `withInsertedEdge`" ... "Ruled by the
  controller (2026-11-16), under D657". D659: "The ruling named the largest measured RTT; the spread
  is the room graph's own unmeasured-pair weight, chosen while building so the complete graph reuses
  the file that builds it, and it is open to the maintainer." Your rulings D655 and D657 answered
  every question D653 and D654 left open. Still unconfirmed: how D658 factors the leave-repair
  helpers, and D659's spread: an unmeasured pair weighs the worst measured RTT plus a hashed spread,
  where your words tied all unmeasured pairs at the largest RTT. The spread changes only
  tie-breaking between unmeasured pairs. All built and read in code. Do you confirm them?" Options:
  "Confirm (Recommended)"; "Confirm all but the spread"; "Change another". Answer: "Confirm
  (Recommended)".
- **D668 and D666, the fault-proof harness.** Asked: "Decision rows, 5 of 10: the fault-proof
  harness (D668, and two leftovers of D666). The rows' own words. D668: "Controller's choices: the
  counts live with the page's connection and add up across every arming of one `faultId`, so a
  reload starts them again; the order is strict, so a repeated value fails." D666: "Controller
  choices: the target names follow the `RALLAR_API_BASE_URL` suffixes; a restart log is
  `<log>.restart-<n>`; the lifecycle owner became a class with a state read so that a refusal is
  decided before a control is called." Your ruling D672 confirmed D666's targets and restore and
  D667; it did not name D668's two choices, D666's log name or its class. All four are test harness
  only: no product path reads them, and the backlog already states that a reload restarts the
  counts. Do you confirm them?" Options: "Confirm (Recommended)"; "Change one". Answer: "Confirm
  (Recommended)".
- **D692, recovery under loss.** Asked: "Decision rows, 6 of 10: recovery under loss (D692, with the
  calls it names in D676, D678, D679, D681, D682, D685 and D689). The row's own words: "The
  controller's rulings made while building D677 to D690, not the maintainer's, each with its cost if
  wrong." ... "Each is on the maintainer's list." Its readings, in the row's order: `disposed` stays
  silent to a duplicate; a gap NACK that names no range stays legal; the repair budget is keyed by
  the receiver that misses the sequence ("open: whether a relay may spend it"); the repair-attempt
  row moved to a new key with no old-shape reader; two pins of D573 and the D640 characterization
  restated; the ended marker is a field on the stored row, written on every terminal settlement; no
  marker without a stored row; "Superseded `ack-timeout` rows a moved deadline leaves are not
  completed by the end; cost, one no-op work item per moved deadline"; held means every copy (D689);
  "`firstAttempt` is optional ... one place an older row is read, not refused (for the maintainer)";
  the inbound double dispatch is no stop; later requests for an ended message are refused without a
  wire answer. Already settled: its first reading was overturned by D694; the rangeless gap NACK is
  refused by your ruling today (G8); the budget and the relay go to decision 10's design;
  held-per-copy is today's stated limit. Do you confirm the rest?" Options: "Confirm, fix two
  (Recommended)"; "Confirm as built"; "Change another". Answer: "Confirm, fix two (Recommended)".
  That option read: "The remaining readings are your rulings as built. Two small fixes join the
  small-fixes queue item, after #1019: the end completes a superseded `ack-timeout` row, and a timed
  receipt row without `firstAttempt` is refused, not read as an older build's row (the no-legacy
  rule)." (queue item 26).
- **D696, D698, D699 and D701, the held-send path.** Asked: "Decision rows, 7 of 10: the held-send
  path (D696, D698, D699, D701). The rows' own words. D696: "The controller's calls, each the
  maintainer's to overrule: the snapshot version travels on the authority's answer
  (`PendingAuthority` `authorized.snapshotVersion`, absent when no room audience was read ...); the
  replay's authority applies ingress's addressee check, beyond the design's letter ...; the composed
  fixture runs 12 engine passes per step at one clock reading ...; a kept send that names no
  deadline keeps the kept row's deadline ...; the hand-over is called in `replayAuthorized` ...; the
  translation lives in `ws-queue-box-server-receipt-aggregation.ts` ...; the publisher recipe uses a
  10 s deadline and a witness broadcast ...; `fenced-catch-up` over `ws` gains `acknowledged` ...;
  the PostgreSQL case waits the existing 5 s ...; two api-v1 statements are restated (D698)." D698:
  "The controller ruled them restated to the design's table (cost if wrong: none, since a wrong
  statement fails)". D699: "The controller ruled that no case is added and the finding recorded".
  D701 (1): "the narrowed audience is `['origin']`, not empty ... (the controller's call; cost if
  wrong: none)". You approved the design these serve on 2026-11-20, and your ruling D701 already
  confirmed four of them: the addressee check ("It stands"), the hand-over's call site, the 5 s
  budget and the publisher recipe's wait. Still unconfirmed: the snapshot version field, the 12-pass
  fixture, the no-deadline kept send, where the translation lives, the `fenced-catch-up` model,
  D698, D699 and D701 (1). Do you confirm them?" Options: "Confirm (Recommended)"; "Change one".
  Answer: "Confirm (Recommended)".
- **D704, D705, D707, D708, D722, D727, D728, D729 and D734, the relay statement rules' part C.**
  Asked: "Decision rows, 8 of 10: the relay statement rules, part C (D704, D705, D707, D708, D722,
  D727, D728, D729, D734). The rows' own words. D703 says of them: "Cost if wrong: none is a
  controller's call; each is the maintainer's to restate." D704: "`isALOwnWord`, which the
  controller placed in `al-contracts/receipt-proof/al-receipt-proof.ts` rather than the plan's
  `al-control.ts`". D705: "The controller's call: the forward set is the transition's, not stored
  state". D707: "The controller's calls: five unnamed pins restated". D708: the copy pin "restated
  to `duplicate`" and "`never-sent` added to the black-box safe view's list of guard names". D727:
  "The controller ruled 11 further pins restated". D728: "(controller's option B: no key was frozen
  for such a send, none stored)", so a relayed unreceipted gap NACK is verified against the key the
  room registers for that recipient now. D729: "`readUpstreamPeerId` is a required runtime
  dependency (controller, by the required-by-default rule ...)". D734: "Controller's calls:
  `nack.v5` (`v4` refused `unsupported`), room-size grant, lazy read." D722: "(the controller's
  call; cost if wrong: none, the receiver re-checks)". Two are behavioural: D728's current key, and
  D734's cutover to `al.control.nack.v5` that refuses `v4`; the limits page already prints what that
  cutover costs an open tab across a deploy. D729's other call was replaced by your ruling 18. The
  rest are file placement and test restatements. Do you confirm them?" Options: "Confirm
  (Recommended)"; "Change one". Answer: "Confirm (Recommended)".
- **D601 to D606 and the controller parts of D582, D586, D595 and D597, Slice 8's receipt
  statements.** Asked: "Decision rows, 9 of 10: Slice 8's receipt statements (D601 to D606, and the
  controller parts of D582, D586, D595 and D597), made on 2026-11-11. A3's table names the range
  D513 to D641, which holds them, but A3's text names Slices 3 to 7 and D607 to D641 only, so they
  were never put to you. The rows' own words. D601: "C1, the statement rule. Two child controls (ACK
  or NACK) about one recipient are one statement when they name it and either carry the same proof
  identity ... or are both that recipient's own word on its own channel" ... "Ruled by the
  controller (2026-11-11, in planning)". D602: "The bounded re-forward. ... Ruled by the controller
  during execution". D603: "The outside-list capacity check spares a listed recipient. ... Ruled by
  the controller during execution (2026-11-11, against the plan's 'the check stays')". D604: "The
  three observation cells as built." D605: "The receipt-role identity join reads the ending
  receipt." D606: "One statement is a proof and what it signs. ... Ruled by the controller in the
  fix wave". D582: "(a controller ruling, overruling the plan's `missing-proof` for an honest
  non-recipient hop-end)". Since then your rulings replaced D601's permissive fallback ("Forward
  every control") and closed D606's pairwise encode, and you approved the relay-rules design built
  on D601 and D606. D602 is S4, where relay-side verification was declined. D603 to D605 are
  untouched. Signed receipts through relays ship as preview. Do you confirm them?" Options: "Confirm
  (Recommended)"; "Change one". Answer: "Confirm (Recommended)". That option read: "D601 to D606 and
  the controller parts of D582, D586, D595 and D597 are your rulings as built and as your later
  rulings amended them. A3's text is corrected to name Slice 8."
- **D403, `setPublisher`.** Asked: "Decision rows, 10 of 10: `setPublisher` (D403, Release 7). The
  row's own words: "V1c formation tail 6: controller rulings from the final review; the connect
  asserts its read twice, `setPublisher` stays." The setter is still on main: `setPublisher` in
  `ws-queue-box-server-cluster-publication.ts:69`, called from `ws-queue-box-server-service.ts:814`.
  The code standard bans setter injection ("Visible construction ... construct dependencies before
  consumers"), and you had the connection service's setters replaced by construction in D649 ("In
  this PR"). Row D410 lists "D403's `setPublisher`" as deferred; nothing confirms it. It is the one
  call found that contradicts a standing rule. Replacing it is small, in server composition only,
  with no database write; the open #1002 and #1003 both change the service file, so it would land
  after them. What do you rule?" Options: "Replace by construction (Recommended)"; "Keep it,
  registered". Answer: "Replace by construction (Recommended)". That option read: "D403's call is
  changed: the publisher is constructed before the cluster publication, as D649 did for the
  connection service. It joins the small-fixes queue item, after #1002 and #1003." (queue item 26).
  Built in #1118.

### Decided under the maintainer's overnight instruction of 2026-12-02, to be confirmed

The maintainer's words, relayed by the controller session: "When there are questions, choose the
recommended approach for me and continue." Each line is the question as it would have been put,
every option, the one taken, and what it costs if it is wrong.

- **The fallback carrier's clock close (G2, #1028).** How is the red of
  `subscription-ordered-reconnect` over `rtc-with-ws-fallback` closed? Options: retry the server
  clock's first acquisition and its renewal on a short backoff in the product, bounds unchanged
  (Recommended); give the lane's agent the application's clock-loss reconnect; record the cause
  only; widen the 500 ms round-trip bound. Taken: the first. Cost if wrong: a page on a slow device
  sends a few more clock requests before it ends its connection, and if the round trip was not the
  failure the cell stays intermittent and the ledger says so.
  Reopened by D1199 (#1268): the bounds change after all, to one limit of 1 s on the total uncertainty; ruled 2026-12-24.
- **`checkpoint-recovery`'s reload red (G2, #1028).** Fix the two product causes here, or record
  them? Options: record the cause in the ledger and design both fixes in a slice of their own
  (Recommended); fix the receipt budget's held check here and record the RTC part; fix both here.
  Taken: the first. Cost if wrong: the cell stays intermittent over `rtc` until that slice lands;
  `rtc` cannot count before R1b lands anyway.
- **Making `ws` required (G1).** `ws` meets D702's rule. Options: promote `ws`'s full scope in its
  own pull request now (Recommended); wait for the maintainer. Taken: the first, as a proposed slice
  of its own; under D702 the promotion is the maintainer's decision, so its pull request lands only
  when the maintainer confirms it. Cost if wrong: every pull request the lane selects waits on
  `ws`'s full scope, and a `ws` flake reddens it until it is fixed.
  Confirmed by the maintainer on 2026-12-08. Asked: "Making `ws` required (G1)… Options: promote
  `ws`'s full scope in its own pull request now (Recommended); wait for the maintainer". Answer:
  "Promote ws full scope (Recommended)". Built as D794: the Release Gate's `alm-full` lane.

### Topic-policy advertisement (A7): decided overnight on 2026-12-02, confirmed by the maintainer on 2026-12-03

The nine choices below were taken under the maintainer's words of 2026-12-02: "When there are
questions, choose the recommended approach for me and continue. When there are approvals of design,
accept them for me and continue". Each line is a question #1026 would have asked, every option,
the option taken, and what it costs if it is wrong. None adds, moves or widens a database write.
On 2026-12-03 the controller session put each to the maintainer alone, with its options as written
here, and relayed the answers; all nine are confirmed as built. Each line ends with the answer,
word for word as relayed.

- **Where a client reads the topic policy.** Options: a field of `/api/config` (Recommended); with
  the room snapshot; a frame the server sends when a socket opens; a new read route. Taken: a field
  of `/api/config`, `wsTopicPolicy`. The policy is the deployment's and not a room's; the page reads
  that response at every connect, before any carrier exists. Cost if wrong: one DTO field, one
  decoder and two server compositions move. Confirmed: "A field of /api/config (Recommended)", with the note in front of the maintainer that `/api/config` is unauthenticated and now lists declared topic ids and proxy selectors.
- **What is advertised.** Options: the server's declarations, so the page runs the server's own
  functions (Recommended); one resolved answer per topic; only the granted and the outbox topic
  ids. Taken: the declarations. A proxy rule may select by type alone, so the other two cannot
  state every answer. Cost if wrong: the value's shape changes; the functions stay. Confirmed: "The declarations (Recommended)".
- **What decides that a topic is granted at a page.** Options: the advertised policy alone, with
  the channel declaration and the grant-row inference of D517 deleted and a channel that disagrees
  refused (Recommended); the advertised policy beside the two inferences. Taken: the policy alone.
  Cost if wrong: a page that relied on a grant row or its own declaration to make a topic granted
  over RTC, with no server declaration, now sends it as `members` or is refused; the server never
  treated such a topic as granted. Confirmed: "The advertised policy alone (Recommended)".
- **A live publication on an `outbox` topic over RTC.** Options: refused on every carrier
  (Recommended); delivered over RTC as a by-design difference. Taken: refused on every carrier.
  Cost if wrong: an application that publishes live over RTC on an `outbox` topic is refused; no
  product topic is one. Confirmed: "Refused on every carrier (Recommended)".
- **Where the refusal surfaces.** Options: at the origin, on the handle, `rejected` with a
  `refused` failure and no attempt, as a granted send without `publish` ends (Recommended); thrown
  at the call. Taken: at the origin, with no hand-over to the other carrier. Cost if wrong: the
  refusal moves to the call and three matrix rows change their `by`. Confirmed: "On the handle at the origin (Recommended)".
- **A topic the WS server does not carry.** Options: refuse the WS leg at the origin and leave RTC
  (Recommended); refuse on every carrier; leave it to the server. Taken: refuse the WS leg. Relic's
  authority client sends on a peer-only topic its server could not carry. Cost if wrong: one
  condition. Confirmed: "Refuse the WS leg only (Recommended)".
- **How the policy stays current.** Options: read at every connect, the server's refusal answers a
  page with an older policy, the skew is listed (Recommended); the registry refuses a declaration
  after `install()`; a policy version on each NACK and a re-read; a push on a reserved topic.
  Taken: read at every connect. Cost if wrong: a page that never reconnects after a deploy keeps
  the refusal after the send for the topics that changed. Confirmed: "Read at every connect (Recommended)".
- **`removeTopic` of a granted topic.** On `main` the server's granted-topic set never forgot a
  topic id, so after `removeTopic` the id stayed granted with no declaration: its publications were
  refused as unknown and its stored rows kept their grant check. The advertised policy is read
  from the declarations and could not state that. Options: `removeTopic` forgets the id once no
  granted declaration names it, so the router, the recipient filters and the advertised policy
  agree, and with implicit topics on the id becomes a `members` topic (Recommended); keep the id
  granted for the life of the process and advertise removed ids as well. Taken: forget it. No
  product code calls `removeTopic`. Cost if wrong: a server that removes a granted topic while it
  runs exposes that topic's later publications, and rows already stored for it, to every member. Confirmed: "Forget the id (Recommended)".
- **How the advertised policy and Q5 combine at an RTC receiver.** Q5 (#1005, the maintainer's
  ruling) judges a frame its origin marked granted as granted. A7 makes the receiver's advertised
  policy, not a grant row, decide what the receiver itself reads as granted. They meet when the
  origin marked a frame and the receiver's policy does not declare its topic granted, which two
  pages reach only with different policies. Options: Q5 decides, so the frame is held
  `authority-ahead` while the receiver's snapshot is older than the frame, admitted once the
  refreshed snapshot grants its publisher, and refused `no-publish-grant` when a snapshot as new
  as the frame holds no grant (Recommended); the receiver's policy decides, so the frame is
  refused `proof-not-required`, as A7 had it before #1005 merged. Taken: Q5 decides. Cost if
  wrong: one condition in `computeRtcPublicationAdmission` and the two expectations of
  `rtc-publication-authority-refresh.test.ts`; until then a page with an older policy delivers a
  marked frame by its snapshot's grants, where the other option drops it. Confirmed: "Q5 decides (Recommended)".

**Ruled on 2026-12-03, the question A7 left open.** The question as the controller session put it:
"should a declared topic's `maxPayloadBytes` be advertised in the topic policy and bind a send
before it leaves the page, and on RTC as well as WS? Today the page does not know the figure; over
WS the server's `overloaded` NACK answers after the send, and over RTC nothing binds it. The
session gave no recommendation; the one below is mine, on the ground that A7 exists so that ws,
rtc and rtc-with-ws-fallback answer one send the same way." Options: "Bind on every carrier
(Recommended)": advertise it and refuse an oversized send at the origin on every carrier, like
decision 4, at the cost that a peer-to-peer send larger than a topic's declared figure is refused
although no server would carry it; "Bind the WS leg only"; "Leave it a stated limit". Answer, word
for word as relayed: "Bind on every carrier (Recommended)".

**Ruled on 2026-12-03, what that ruling means for CRDT.** Found while building it (#1034): the
CRDT topics declare a limit (16 KiB for an update, 64 KiB for a sync frame), and the browser's
CRDT sends each update over both carriers and checks no size. Before, an update between 16 and
64 KiB reached peers over RTC while the server refused it `overloaded`, unseen by CRDT; with the
limit bound on every carrier both legs are refused at the origin and the update stays pending on
the page that made it. The question as the controller session put it, with those facts and the
note that real update sizes are not known, had four options: "Refuse, and CRDT tells the app
(Recommended)": as ruled, and CRDT states the refusal to the application, so `applyLocal`'s
caller learns that the edit did not propagate, a CRDT change in its own slice, #1034 landing
first with the limit stated; "Refuse, state it as a limit"; "Raise CRDT update to 64 KiB"; "Bind
the WS leg only". Answer, word for word as relayed: "Refuse, and CRDT tells the app
(Recommended)". The follow-up starts with a design note put to the maintainer, since it changes
what the public CRDT surface returns or reports; until it landed (#1044) the application learned
of a refused update only from the document's sync error in diagnostics, which a test in #1034
pinned.

**Decided under the maintainer's overnight instruction of 2026-12-03, to be confirmed: how CRDT
states a refused update.** The design note (#1044) put four questions; the maintainer was away,
and the instruction ("When there are questions, choose the recommended approach for me and
continue. When there are approvals of design, accept them for me and continue") took the
recommended option of each.

1. **How the caller of a mutation method learns of the refusal.** Options: (A) the eleven mutation
   methods (`applyLocal` and the ten that call it) return
   `Promise<Either<RallarCrdtUpdateRefusal, RallarCrdtUpdateEnvelope>>`, `Left` being
   `{ kind: 'refused', reason: 'oversized', update }` (Recommended); (B) the return type stays and
   the refused update is listed in `failedPendingUpdates()` with `retryable: false`; (C) the
   return value grows to `{ update, propagation }`; (D) CRDT refuses before the edit is applied,
   which needs the engine to build an update without applying it and CRDT to read the topic policy.
   Taken: A. Cost if wrong: eleven public return types change back, and with them the diagnostics
   editor, the guide, the API reference and the quickstart; no game calls these methods.
2. **What becomes of the refused update.** Options: (A) it leaves the pending set and is listed in
   `failedPendingUpdates()` with `retryable: false`, as a server-rejected append already is; (B) it
   stays pending and is listed as failed too; (C) it is dropped and the edit taken back, which the
   engine cannot do. First taken: A, on a cost that was misstated. The review of the built slice
   found it: the refused update stays a head of the local document, so the page's next update names
   it as a parent, and a peer that applies that next update is blocked on the refused one until it
   receives it. A sync response answers from the pending set only, so under A the peer never
   receives it and every later edit from that page stays blocked at every peer. Under #1034 the
   peer did receive it, in a sync response under the sync type's 64 KiB. Taken instead, on
   2026-12-04 under the same instruction: B, which changes nothing in how an update travels
   relative to #1034 and adds only the telling. Cost if wrong: the refused update stays in
   `pendingUpdates()` for good, each `sync()` resends it, is refused again and ends `deferred`, and
   `pendingUpdateCount` never returns to zero for that document; changing to A is one call and
   brings the blocked edits back.
3. **Which refusals are stated this way.** Options: (A) `oversized` only, the refusal the ruling is
   about and one no retry changes (Recommended); (B) every refusal the page gives at the origin,
   `unsupported` and `no-publish-grant` as well, of which the second can pass later. Taken: A.
   Cost if wrong: an update refused at the origin for another reason stays pending and is stated
   only by `health()`, as before; widening is one predicate.
4. **Whether the list of failed updates is the application's to clear.** Options: (A) leave it as
   it is: nothing removes a failed update today, for any kind of failure (Recommended); (B) add
   `discardFailedUpdate(updateId)` in the same slice. Taken: A. Cost if wrong:
   `failedPendingUpdateCount` never falls and the local store keeps the refused update; a discard
   method is an addition, not a change.

Built in #1044. What the application sees: a mutation method answers `Left`
`{ kind: 'refused', reason: 'oversized', update }`; the edit is in the local document and, with tab
sync on, in that browser's other tabs; the update stays pending, is listed in
`failedPendingUpdates()` with `retryable: false`, and is counted by
`health().failedPendingUpdateCount`; a peer receives it only inside a sync response it asked this
page for; an update made while no carrier was up answers `Right`, and a later `sync()` that the
page refuses lists it failed in the same way.
Superseded by the refuse-before-applying ruling of 2026-12-05 below: `Left` now means the edit was
not applied, and this bookkeeping stays only for an update applied before the page knew the limit.

Confirmed by the maintainer on 2026-12-05, each asked on its own with every option, answers word
for word: question 1, "Either with typed Left (Recommended)"; question 2, "Stays pending, listed
failed (Recommended)" (against "Leaves pending, listed failed" and "Leaves pending, served on
request"); question 3, "Oversized only (Recommended)"; question 4, "Leave as is (Recommended)".

Ruled on 2026-12-05, the fork a refused update leaves. The question: a refused oversized update
stays in the local document, the server never stores it, and the page's later updates name it as a
parent, so that page is forked from the stored history, on `main` too. Options put: refuse before
the edit is applied, in #1044; land #1044 as built and refuse before applying in the next slice;
raise the update limit to 64 KiB; state the fork as a limit. Answer, word for word: "Refuse before
applying, in #1044 (Recommended)". What it means: CRDT measures the update before the engine
applies it; over the limit the edit never enters the document, and `Left` means "not applied". The
bookkeeping of question 2 stays for an update that was applied before the page knew the limit. Built
in #1044.

Ruled on 2026-12-05, where the helper that unwraps a mutation's answer lives. Options put: move the
black-box runtime's other four CRDT files into its `crdt/` folder now; leave the one-file folder;
raise the runtime folder's reviewed cap to 22. Answer, word for word: "Move the CRDT files in now
(Recommended)". Built in #1044.

Ruled on 2026-12-05, the two questions #1034 left. The router's own payload limit, which covers a
topic that declares none and equals the page's own 64 KiB today: options "Advertise and bind it"
and "Leave it, state it as a limit"; answer, word for word: "Advertise and bind it (Recommended)".
A send that names no room on a topic declared `scope: 'room'`, which today gets `unauthorized` from
the server after the send over WS and nothing over RTC: options "Advertise scope, refuse at origin"
and "Leave it, state it as a limit"; answer, word for word: "Advertise scope, refuse at origin
(Recommended)". Both extend the advertised topic policy. Built in #1084: the advertised
`wsTopicPolicy` states the router's own `maxPayloadBytes` and each topic's `scope`, and the page
refuses both sends at the origin on every carrier (`isRallarServerWsOversizedPayload`,
`isRallarServerWsRoomlessRoomTopicSend`). CRDT's update limit is the same rule's answer
(`resolveRallarServerWsMaxPayloadBytes`): the update topic's declared limit, else the router's
advertised limit, and still the smaller of that and the page's own.

Asked on 2026-12-06 while building #1084, each asked alone with both options. Q1, the page reads a
policy that states no router limit (an older server). What then? Options: "Required; the connect
fails" (Recommended). `wsTopicPolicy.maxPayloadBytes` is a required number; a page of this build
refuses an `/api/config` without it. The router refuses, at construction, a limit that is not a
finite number of bytes at or above 0. "Optional; bind nothing". Absent means the page knows no limit
and binds none. Answer, word for word: "Required; connect fails (Recommended)". Q2, what does "names
no room" mean at the page and in the router? Options: "No room `GroupRef` in the targets"
(Recommended). The rule is `scope === 'room'` and `readALTargetGroupRef(message) === undefined`; the
router refuses by the same function before it calls its room authorizer. Cost: a custom
`authorizeRoomMessage` that admits such a send by room id alone no longer sees it; API-v1's roomless
send that stamped a snapshot floor answers `unauthorized` where it answered `not-yet-in-sync`; a
world send on such a topic under strategy `rtc` ends `unauthorized` at the origin where its RTC leg
said `unsupported`. "The router's rule as it is". No room id by the router's own reading
(`route.contextId` on a `room.` topic counts). No server answer changes, and it binds no topic any
server here declares. Answer, word for word: "No room GroupRef (Recommended)". The lane key: the
lane could not stage a roomless send on a room-scoped topic: the lane server's only non-granted
room-scoped topics have `room.` ids, whose world send the page refuses at the call. Asked whether to
add an API-v1 configuration key for a room-scoped lane topic, or to prove the row by unit tests
alone. Answer, word for word: "Can we have both?". Both are built: the row keeps its unit-test
proofs, and `roomScopedWsTopics` / `RALLAR_ROOM_SCOPED_WS_TOPICS_JSON` declares
`app.alm-conformance-room-scoped` for the lane cell.

Ruled on 2026-12-05, when this is built. The account's weekly usage limit stopped building on
2026-12-04 and resets on 2026-12-09. Options put: record now and build after the reset; build now;
record and merge `main` only. Answer, word for word: "Record now, build after the reset
(Recommended)". #1044 stays draft until then. Asked again on 2026-12-05, once, before the reset:
build now with subagents, or merge `main` only and build after the reset; answer, word for word:
"Build now (Recommended)".

Ruled on 2026-12-05, three points of refusing before applying, each asked alone with every option.
Decided from the code, not asked: CRDT reads the update topic's limit from the topic policy the page
read at its last connect, the one the dispatch binds, and measures with the same shared rule
(`resolveRallarServerWsMaxPayloadBytes`, which the dispatch's `isRallarServerWsOversizedPayload`
reads too); a constant in the page would copy the server's default, which
`maxUpdateBytes` can change. What `Left` carries when nothing was applied: options "Sizes, no
update", "Keep the update field" (an envelope that was never applied, stored or sent) and "Bare
refusal"; answer, word for word: "Sizes, no update (Recommended)", so `Left` is
`{ kind: 'refused', reason: 'oversized', payloadBytes, maxPayloadBytes }`. An edit made before the
page has read any topic policy cannot be measured and is applied: options "Right, listed failed"
(a later send the page refuses lists it in `failedPendingUpdates()` with `retryable: false`, so
`Left` always means "not applied" and question 2's bookkeeping stays for this case only), "Measure
against a default" and "Second Left kind"; answer, word for word: "Right, listed failed
(Recommended)". The page's own payload limit (`messages.maxPayloadBytes`, 64 KiB by default):
options "Check the smaller" (measure against the smaller of the declared limit and the page's own,
with the same `Left`) and "Declared limit only"; answer, word for word: "Check the smaller
(Recommended)".

Built in #1044, with one addition from the final review: the page keeps the topic policy it read at
its last connect through a disconnect and a logout, until its next connect reads it again, so an
edit made while disconnected is still measured against the declared limit.

### R10, 2026-12-02: decisions taken overnight, and questions A, B and C; all ruled on 2026-12-03

The maintainer was away. Each decision below was decided under the maintainer's overnight
instruction of 2026-12-02 ("When there are questions, choose the recommended approach for me and
continue. When there are approvals of design, accept them for me and continue"), to be confirmed.
Each gives every option, the one taken and what it costs if wrong. Built in #1027.

Confirmed by the maintainer on 2026-12-03. Each was asked alone with its options as written here,
and the controller session relayed the answers, word for word: decision 1, "From the count and
number (Recommended)"; decision 2, ruled as question C below, "Serve each route (Recommended)";
decision 3, "No, the id keeps the hop (Recommended)"; decision 4, "`failed`, hop-refused
(Recommended)"; decision 5, "Rule 2 from the NACK history (Recommended)"; decision 6, "At the
refusal, else next timeout (Recommended)"; decision 7, "No, it stays whole (Recommended)";
decision 8, "It ends nothing (Recommended)"; decision 9, "No public type change now
(Recommended)"; decision 10, "Unit and carrier tests (Recommended)"; decision 11, "Yes: nothing
added or widened (Recommended)"; decision 12, "Raise it to 446 KiB (Recommended)". Each is option
(a), as built. Decision 11 was put in the AppInbox rule's words: "This writes outside AppInbox:
rule 1 writes the repair-attempt row and the repair's send rows in the alm-outbound-admission store
on the transport admission path … two values differ … What AppInbox would cost instead: not
measured. Is that reading yours too?" Decisions 5, 6 and 9 were confirmed as the state until
question A is built; question A's ruling, below, replaces them.

1. **How one charge per request is found across routes.** Keying the attempt identity by the
   receiver does not by itself stop the double charge: the charge is found by the attempt's send
   rows, a send row is named by its prepared copy, and the RTC repair planner addresses the copy to
   the hop that asked. Options: (a) from the receiver's count and the request's number, no stored
   change: the count is the highest request number charged, and a receiver's requests numbered 1 to
   `maxRepairs` are served, a higher number finding the budget spent; (b) the charged request
   numbers recorded in the repair-attempt row, exact, a reshaped stored row and so a maintainer
   question; (c) the identity change alone, which leaves the double charge. Taken: (a), with the
   identity change. Cost if wrong: a request lost on the way counts as spent, so with a budget
   lowered below the receiver's four requests a lost first request leaves a later one refused
   unserved; a repair request that carries no number counts against the same budget, so a receiver
   that sends both kinds can draw up to `maxRepairs` of each; and a receiver whose copy changes
   between reports (a re-plan, or a reload that restarts its numbering) can draw a frame per
   distinct copy for a request already charged.
2. **Whether the second route's report draws a frame.** Ruled by the maintainer on 2026-12-03 as
   question C below: "Serve each route (Recommended)". Options: (a) yes, uncharged; (b) no, only
   the first route is served. Taken: (a). Cost if wrong: the budget no longer caps a receiver's
   frames at `maxRepairs` in all. A receiver draws one frame per route for each numbered request,
   so up to `maxRepairs` per route (8 at the defaults on two routes, where the cap was 4), and up to
   `maxRepairs` more for requests that carry no number.
3. **Whether the hint's id drops the hop too.** Options: (a) no: each route's hint carries its
   route in its payload, and one id with two payloads is refused as conflicting content; (b) yes,
   with the route moved out of the payload. Taken: (a). Cost if wrong: two hint rows per request on
   two routes, as before.
4. **What a receipt ends as when one recipient refuses and the others confirm.** A refusal is
   its recipient's own word, and a later confirmation or outside-audience answer outranks it. Options: (a)
   `receipt-exhausted`, `hop-refused`, the handle `failed`; (b) `acknowledged`, the refuser set
   aside as an outside-audience recipient is. Taken: (a). Cost if wrong: a sender that wanted "all
   who could take it took it" reads `failed` and must read the confirmed list. Over RTC the origin
   sends a recipient that refused no retry and routes none through it, so a recipient reachable only
   through it is not retried and the receipt ends by its budget; a copy another hop forwards can
   still reach the one that refused.
5. **What is built before the receipt row is ruled (question A below).** Options: (a) the rule from
   the stored NACK history; (b) nothing of rule 2; (c) the NACK ends nothing and its sender is
   retried to the budget's end. Taken: (a). Cost if wrong: the code of (a) is replaced when the row
   is ruled.
6. **When a receipt that owes only refused peers ends.** Options: (a) at the refusal's commit when
   it is the last answer, else at the next ACK timeout; (b) the NACK history read at every ACK's
   admission, one more row read per ACK on every carrier. Taken: (a). Cost if wrong: up to one ACK
   timeout between the last confirmation and `failed`.
7. **Whether a peer's `resync-required` is narrowed too.** Options: (a) no, the relay rejection
   stays whole (D640); (b) yes. Taken: (a). Cost if wrong: one receiver past its repair window
   still ends everyone's receipt, as `relay-rejected`.
8. **A terminal NACK from a peer the receipt does not count.** Options: (a) it ends nothing while
   the receipt owes anyone; (b) it ends the whole receipt, as before. Taken: (a). Cost if wrong: a
   next hop that is no recipient refuses for good and the recipients behind it are retried to the
   budget's end.
9. **The public contract.** Options: (a) no public type changes now; (b) refused lists now, read
   from the history. Taken: (a). Cost if wrong: an application cannot list refused recipients until
   question A is ruled.
10. **The proofs per carrier.** Options: (a) unit and carrier-level tests cited by the carrier
    matrix; (b) new browser lane scenarios. Taken: (a). Cost if wrong: no browser-level cell shows a
    refusal among several recipients or a two-route receiver's budget.
11. **Whether the built part changes a stored row.** The author's reading, for the maintainer to
    confirm: nothing is added, moved or widened. Rule 1 writes the repair-attempt row and the
    repair's send rows by the same paths, key builders and fields; two values differ: the attempt
    part of a relayed repair's send id names the receiver where it named the hop and the receiver,
    and a receiver's count is the highest request number charged. Rule 2 as built writes less: a
    terminal NACK that ends only its sender's part writes its history entry and nothing else. The
    registry is not changed and `npm run check:direct-writes` reports no difference. Options: (a)
    build it; (b) park the identity change as a new key. Taken: (a); the identity change is a
    commit of its own (2803d54e7) so that it can be taken out alone. Cost if wrong: that commit is
    reverted; the charge by request number stands without it.
12. **The bundle budgets.** Measured on #1027 merged with `main` `4a673a1b6`. `browser/rallar.ts`:
    350,303 bytes (342.093 KiB), against 350,029 (341.825 KiB) on that `main` and a budget of 343 KiB;
    the line is not changed. The headless agent: 455,728 bytes (445.047 KiB), against 455,410 (444.736
    KiB) on that `main`, 455,499 (444.823 KiB) on #1027 before the merge, and a budget of 445 KiB;
    each side is under it and only the merge crosses it, by 48 bytes. Options for the headless
    budget: (a) raise it to 446 KiB, the smallest whole KiB above the measure; (b) cut 48 bytes out of
    the two rules; (c) hold #1027 for the maintainer. Taken: (a). Cost if wrong: the budget line is
    reverted and #1027 waits, or its code is cut to fit. Since then #1026 set the same 446 on `main`,
    so #1027 no longer changes a budget line. Merged with `main` `73da92848` it measures 351,201
    bytes (342.970 KiB) for `browser/rallar.ts` against 343, and 456,331 bytes (445.636 KiB) for the
    headless agent against 446.

Ruled by the maintainer on 2026-12-03, before #1027 merged: decision 2, put as question C by the
controller session, which relayed the answer. It was asked because, as built, it raises the number
of send-row writes on the transport admission path that one receiver can cause.

- **Question C, how many frames a receiver's repair budget allows.** The question, word for word:
  "R10 (#1027), question C: how many retransmitted frames may one receiver's repair budget draw per
  message? This writes outside AppInbox: each retransmitted frame writes one send row in the
  sender's store on the transport admission path (registry entry alm-outbound-admission, approved
  with #986), which departs from the rule that every incoming database mutation goes through
  AppInbox. Before #1027 every served frame was charged, so one receiver drew at most 4 frames per
  message (maxRepairs 4). What AppInbox would cost instead for these rows: not measured. Two routes
  to one sender exist only over RTC, where the store is the page's own IndexedDB." Options: "Serve
  each route (Recommended)": as built; one charge per numbered request, a frame per route: at most
  4 per route, so 8 frames and send rows on two routes where the cap was 4; an unnumbered request
  counts against the same budget, so 4 more are possible, on the WS server too; the only option
  under which one receiver can cause more writes per message than before; no code change. "First
  route only": at most 4 frames in all, the old cap; a lost frame waits for the receiver's renewal;
  code and tests change; another gate. "Charge every frame, default 8": at most 8 in all whatever
  the routes; the public default of maxRepairs changes; code and tests change; another gate.
  Answer: "Serve each route (Recommended)". So decision 2 stands as built.

Ruled by the maintainer on 2026-12-03, after #1027 merged, each asked word for word as written
here; the controller session relayed the answers. Each is a stored-row change on an incoming path.

- **Question A, a refused class in the outbound receipt row.** This writes outside AppInbox. It
  departs from the rule "AppInbox is mandatory for every incoming database mutation". Rows: the
  `pending-ack` row of the outbound admission store (`alm-outbound-admission`, approved), widened
  by one field that lists the refused peers with their reasons. Path: an incoming NACK control
  addressed to the WS server, `acceptServerControl` ->
  `outboundRuntime.acceptControlMessage(message, 'peer')` -> `ALOutboundControlAdmission.admit`, in
  the store's own transaction. What AppInbox would cost instead: not measured. The question, word
  for word: "Rule 2 of decision 10 is built from the stored NACK history, with four stated limits.
  Keeping the refusal in the receipt row removes three of them: the receipt ends at the last
  confirmation's commit, a refusal cannot fall out of a bounded history, and the public receipt can
  list every refused recipient. It widens the `pending-ack` row of the WS server's outbound store
  by one field, written on an incoming NACK outside AppInbox. Which do you choose?" Options: "Widen
  the row (Recommended)": the field, the public refused lists on the acknowledgement fact and the
  receipt evidence, and `hop-refused` naming every refusal, with the registry entry's row list
  restated; "Keep the history reading": nothing stored changes and the four limits stand for 1.0;
  "Move the receipt row's writes behind AppInbox": a redesign of the server's control path, cost
  not measured. Answer: "Widen the row (Recommended)". That is the maintainer's approval, in the
  rule's words, of one field on that row, written on that path, and of nothing else: the public
  refused lists on the acknowledgement fact and the receipt evidence, `hop-refused` naming every
  refusal, and the registry entry's row list restated. Any other stored change the build needs (a
  new row, another path, another store) is asked before it is written. Built in #1035, which needed
  no other stored change. Three points of that build were put to the maintainer on 2026-12-03, each
  alone, and the controller session relayed the answers. The form of the registry record, shown as
  built (the exception `alm-outbound-admission/pending-ack-refused-list` with question A, its one
  write, its paths and R1, R2 and R3 in full): options "Keep the exception (Recommended)" and "Row
  list only"; answer "Keep the exception (Recommended)". After that, the final review corrected two
  sentences of the exception, R1 (the refused list is written only into that row, and the NACK is
  appended to the control history as every admitted NACK is) and the excluded paths (the server's
  receipt settling the row is named); #1035's description quotes both before and after. The public
  failure shape: options "Replace with `refusals` (Recommended)" and "Keep both"; answer "Replace
  with `refusals` (Recommended)": `{ cause: 'hop-refused', hopPeerId, nackReason }` becomes `{
  cause: 'hop-refused', refusals: [{ peerId, reason }] }`. The scope of the approval, a question
  from the final review, put in the rule's words: "#1035 (R10 question A), a scope question from its
  final review. This writes outside AppInbox. It departs from the rule \"AppInbox is mandatory for
  every incoming database mutation\". Your approval of question A named one write: an incoming NACK
  adds a refused peer to the `refusedPeers` field of the `pending-ack` row in the WS server's
  alm-outbound-admission store. As built, other commits through the same control admission also
  rewrite that field on the same row: an ACK or an outside-audience NACK from a refused peer takes
  its entry out, and the server-receipt settlement rewrites the row. Those commits already wrote
  that row before this change; they now also carry or shrink the list, and never add to it. What
  AppInbox would cost instead: not measured. Is removing or carrying an entry on those paths covered
  by your approval?" Options: "Yes, covered (Recommended)" and "No: only the NACK may write it";
  answer "Yes, covered (Recommended)". So the field is added to by the incoming NACK alone, and
  carried or shrunk by the commits that already wrote that row. Not asked, as it follows a standing
  rule: a `pending-ack` row of another build is a corrupt record (no legacy, no migration). What
  that costs across a deploy and between two tabs of one session is in the limits page, "Upgrade
  skew". Two more points of the build were put to the maintainer on 2026-12-03, each alone, and
  the controller session relayed the answers. The cross-tab channel, the question word for word:
  "#1035, first of two: the cross-tab channel. Tabs of one browser session relay message
  settlements to each other over a BroadcastChannel whose envelope says `version: 1`. #1035
  changes what those settlements carry. If a tab on the old build and a tab on the new build are
  open together, a new tab throws a TypeError on an old tab's acknowledgement, and an old tab
  reads a new refusal without its peer id. Should #1035 bump the envelope to `version: 2`, so tabs
  on different builds ignore each other's channel messages?" Options: "Bump to version 2
  (Recommended)": A small change in #1035. Old and new tabs ignore each other's relayed
  settlements instead of misreading them; a send whose owner tab is on the other build ends by its
  own timeout rather than by a relayed result. No migration code. The session's recommendation and
  mine; it fits your earlier answer that there is no production data or legacy to keep; "Leave it;
  state the limit": No code change. The limits page says old and new tabs must not be open
  together during a deploy, and what goes wrong if they are (the TypeError, the missing peer id).
  Answer: "Bump to version 2 (Recommended)". Built in #1035: the envelope is version 2, and a tab
  ignores a message of any other version. The browser store's schema id, the question word for
  word: "#1035, second of two: the browser store's schema id. Your written rule
  (docs/rallar-alm-upgrade-rule.md) says the id "is bumped on any change of a stored row's shape
  or an index". #1035 changes a stored row's shape (the `pending-ack` row gains `refusedPeers`)
  and does not bump the id, which is `rallar-alm-2026-10-roster-fence`. With a bump, a new build
  refuses the whole older database and leaves it in place; the code that would then clear it (C2,
  a 1.0 Blocker) is not built, so a browser holding the older database has no usable durable ALM
  store in that application and workspace until it is cleared by hand. Without a bump the database
  opens, and each receipt row written by the other build reads as a corrupt record for its one
  message. Merged slices since October changed row shapes without a bump (#1005 removed a stored
  field). Which do you want?" Options: "No bump; amend the rule (Recommended)": As built. The
  upgrade rule gains one sentence: a field-level change of a row is refused per row, not per
  database, and the id is bumped for an index or store change. The limits page states the per-row
  effect. The session's recommendation and mine; "Bump it, as the rule says": The id is bumped in
  #1035. Nothing is read in a shape its reader does not know, but every browser with the older
  database, including development and test browsers, must clear it by hand until C2 is built. You
  said earlier there is no production data to keep, so the cost falls on existing browsers only;
  "Build the reclaim first": Hold #1035 until C2 (clearing an unreadable browser store) is built
  as its own slice, then bump. #1035 waits. Answer: "No bump; amend the rule (Recommended)". The
  upgrade rule and the comment on `AL_ADMISSION_SCHEMA_ID` are amended in #1035. The headless
  budget was set to 448 KiB at the merge with `main` `ea5e6e0e2`, the figure `main` `f410a9c56`
  then carried itself, so at its merge #1035 moves neither budget line (P9's note). Decided under the maintainer's overnight instruction of
  2026-12-03, to be confirmed, by the controller session: the gate on the head `38e9fae06` ended
  red by two jobs that exceeded their time limits while GitHub Actions was degraded, and that
  head had come to conflict with `main` in this plan; the options were to push the head merged
  with `main` or to rerun the two jobs on the head that conflicts; taken: push; cost if wrong:
  one more full gate. Decided the same way: the gate on `a2a25ad52` lost one game-room lane to its
  30-minute limit; the options were to rerun that one job or to push the repair and gate again;
  taken: rerun, which was green; cost if wrong: none found.
- **Question B, a refusal counted in the receipt record.** This writes outside AppInbox. It departs
  from the rule "AppInbox is mandatory for every incoming database mutation". Rows: the
  confirmation row of the receipt record (`alm-receipt-record`, under review; its one exception
  `alm-receipt-record/confirmation-row` covers a session's ACK, an outside-audience NACK of a
  server publication and the server's `not-sent`), with a third kind `refused`, and the ended head
  with a refused list. Path: a session's terminal NACK -> `onControlMessage` ->
  `receipts.acceptControlMessage` -> `ALReceiptRecord.count`, a new incoming path and a new caller,
  which the exception's end triggers name as a widening. The receipt control `ALReceiptPayload`
  would carry the refused list on the wire. What AppInbox would cost instead: not measured. The
  question, word for word: "On `ws` an origin learns that a session refused its receipted send only
  as `timed-out` at the message deadline. Counting the refusal in the receipt record would end the
  origin's receipt when its last session answers and name the refuser. It adds a third kind of
  confirmation row and a new incoming path into the receipt record, which is under review, and a
  field on the receipt control. Which do you choose?" Options: "Leave it a stated limit for 1.0
  (Recommended)": the origin reads `timed-out` at the deadline; "Count the refusal in the record":
  the row kind, the path, the wire field and the registry exception's scope, each restated; "Decide
  it with the receipt record's review": question 2 of
  `plans/active/app-inbox-direct-writes-review.md`. Answer: "Stated limit for 1.0 (Recommended)",
  the first option. Nothing is built; the limits page states it.
- **#1035's four "Not determined" points, ruled 2026-12-04 and read after the merge.** The ruling,
  as the maintainer was shown it and answered it, copied from the controller's record and not
  reworded: Options: "Read them after the merge (Recommended)" (the R10 session reads the four in
  code after #1035 is in main, states each on the limits page under "Upgrade skew", brings back
  anything worse than a per-message corrupt record); "State them as unknowns"; "Determine before
  the merge". Answer: "Read them after the merge (Recommended)". Read on `main` at `ec7677195`,
  from the code alone; nothing was run and no previous build was started. The limits page states
  each under "Upgrade skew"; point 1 as "Stated; not ruled", points 2, 3 and 4 as "Stated limit for
  1.0" since the rulings recorded below:
  1. The tab that holds the session's WebSocket can be another than the durable owner: the server
     gives the socket to the last connect, the replaced tab's client does not reconnect after that
     close, and the owner lock stays with the first connect until it ends. The tab with the socket
     logs and drops a receipt for a row the other build's owner wrote; the owner, without a
     socket, ends the send itself. How long two tabs stay so is not determined by reading; the
     entry names the run that would determine it.
  2. Over RTC a control for such a row throws in the outbound owner, is caught by the data
     channel's dispatch, logged and dropped; the connection stays open and no other frame is
     affected.
  3. No end follows the `willRetry` attempt: the work is dropped as a corrupt record, nothing is
     retried, the lane stores no end, and the handle reads `expired` at its own deadline once it
     is read or waited on.
  4. The server's receipt record survives a restart on PostgreSQL and not on a memory-only
     server, and its rows did not change, so each build reads the other's record; the server's
     own `pending-ack` row is read for a server publication.

  Nothing worse than a per-message corrupt record was found among the four: no stuck store, no
  wholesale refusal, no crash. One finding does not depend on the two builds and is not written up
  as a limit: with two tabs of one session connected, the durable owner can be the tab without
  the socket, and its `ws` sends then answer `not-ready` until they expire. It went to the
  controller as a question, with the code path.

  Points 2, 3 and 4 were ruled on 2026-12-04, each asked alone. The three rulings, as the
  maintainer was shown them and answered them, copied from the controller's record and not
  reworded. Point 1 stayed "Stated; not ruled" until the two-page test's result, recorded after
  point 4 below.

  - **Point 2.** Question: "Draft #1053 states four upgrade-skew points of #1035 on the limits
    page as 'Stated; not ruled'. Point 2, read from the code, not run: over RTC, an ACK or NACK for
    a receipted send whose pending-ack row the other build wrote is logged ('Callback onMessage
    failed') and dropped where it arrives. The channel and peer connection stay open, the peer
    that sent the control is told nothing, no other frame is affected, and that one send gets no
    receipt, no retry and no hand-over to WS. It applies only to receipted durable sends in flight
    across a reload over the deploy, or taken over by a tab of the other build. How do you rule it
    for 1.0?" Options: "Stated limit for 1.0 (Recommended)": The limits page says it as a limit of
    a deploy that changes the receipt row; nothing is built. It costs one unreceipted send per
    message caught across the deploy. "Catch and end the send": A slice of its own: the RTC path
    catches the corrupt row and the send ends with a stated cause instead of silence. It adds work
    to the 1.0 queue. "Leave it not ruled": The entry stays 'Stated; not ruled' on the limits page
    and comes back to you later. Answer: "Stated limit for 1.0 (Recommended)"
  - **Point 3.** Question: "#1053, point 3, read from the code, not run: when a tab of the other
    build takes over a receipted durable send after its first attempt, the send states a failed
    attempt marked willRetry, but the work engine then drops that work for good as a corrupt
    record and logs it. So nothing is retried, willRetry is untrue in this one case, and the lane
    states and stores no end. A handle in that tab reads 'expired' at the message's own deadline
    once it is read or waited on; an application that only listens is told nothing. How do you
    rule it for 1.0?" Options: "Stated limit for 1.0 (Recommended)": The limits page says it as a
    limit of a deploy that changes the receipt row; nothing is built. A listener-only application
    misses the end of the sends caught across the deploy. "State an end for it": A slice of its
    own: a work dropped as a corrupt record states an end to listeners, and willRetry is false
    there. It adds work to the 1.0 queue, on every carrier. "Leave it not ruled": The entry stays
    'Stated; not ruled' on the limits page and comes back to you later. Answer: "Stated limit for
    1.0 (Recommended)"
  - **Point 4.** Question: "#1053, point 4, read from the code, not run: the WS server's receipt
    record survives an API restart on PostgreSQL and is lost, with every open receipt, on a
    memory-only server. #1035 did not change the record's rows, so each build reads the other's
    record, and a client's receipted send in flight across the deploy keeps every ACK counted
    before the stop. Only a server's own publication in flight across the deploy fails by itself,
    logged and dropped. The entry's remedy is 'nothing planned; letting receipted sends drain
    before the stop avoids it'. How do you rule it for 1.0?" Options: "Stated limit for 1.0
    (Recommended)": The limits page says it as it is; nothing is built. A memory-only server loses
    open receipts at a restart, and a server publication caught across a deploy is dropped. "Drain
    before the stop": A slice of its own: the API's stop waits for open receipted sends up to a
    bound before it exits. It adds work to the 1.0 queue and lengthens a deploy. "Leave it not
    ruled": The entry stays 'Stated; not ruled' on the limits page and comes back to you later.
    Answer: "Stated limit for 1.0 (Recommended)"
  - **Point 1, after the two-page test.** The test of draft #1067 ran on `main` at `47f383b51` and
    observed what was read: the newer tab takes the socket, the older tab's closes as
    `connection-replaced` and does not reconnect, the durable-owner lock stays with the older tab,
    and a durable `ws` send from either tab answers `not-ready` and expires; the receiver gets only
    the send made while the older tab was alone. It lasts for as long as both tabs stay open, which
    settles the "not determined" of point 1. The reach, read from the code and not run: a channel
    that declares `local-outbox` or `local-inbox`. The limits page now states point 1 as "Change
    ruled; not started", with the ruled change. The pull request that builds the change corrects
    the entry again: #1070 moves it to the page's Closed section (queue item 39). The three rulings of 2026-12-05 that set this entry, as the maintainer was
    shown them and answered them, copied from the controller's record and not reworded:
    - **#1053's position.** Question: "#1053 (documents only: #1035's four upgrade-skew points on the
      limits page) has points 2, 3 and 4 done as stated limits and its draft checks green. Its point 1
      is the two-tab behaviour, which you ruled is fixed for 1.0, design first. It has no ruled
      position among the drafts. When should it land?" Options: "When the design is answered
      (Recommended)": After your answer to the two-tab design, the R10 session writes point 1 to match
      it, I mark #1053 ready and ask you for its merge, even if #1044 is still in work. One short
      documents-only turn. "Now, point 1 as it stands": Point 1 stays 'Stated; not ruled' with a line
      that a fix is ruled and designed; I mark #1053 ready now and ask for its merge. The page is
      corrected again when the fix lands. "After #1030": #1053 waits behind #1044, #1046 and #1030 and
      lands with whatever the design ruling says by then. Answer: "When the design is answered
      (Recommended)"
    - **Whether the fix stands with the narrower reach.** Question: "A correction to what I showed you
      before you ruled 'Fix for 1.0, design first'. My option text said that until the fix lands
      'every session with two tabs loses its durable ws sends'. The design (draft #1070) reads it
      narrower, from the code, not run: the full failure needs a channel that declares local-outbox or
      local-inbox. Neither game declares one: Relic's commands are local-checkpoint, which the new tab
      still sends, unsaved, and AR Eye keeps its session per tab by default. Today the failure is met
      by the black-box app and by any application that declares a durable lane. The design's
      recommended fix is small: one browser file, no server code, no stored row, no wire change. With
      that narrower reach, does your ruling stand?" Options: "Yes, still fix for 1.0 (Recommended)":
      The fix is one browser file and removes a failure every application with a durable lane would
      meet; I put the design's questions to you next. "Stated limit for 1.0 instead": Nothing is
      built: the limits page says a session open in two tabs gets no durable ws sends while both stay
      open, #1067's test pins it, and the design is kept for after 1.0. "Fix, but after the drafts":
      The ruling stands, but the build waits behind #1044, #1046 and #1030 instead of being scheduled
      now; I still put the design's questions to you next. Answer: "Yes, still fix for 1.0
      (Recommended)"
    - **The design.** Question: "With two tabs of one session open, the newer tab has the socket and
      the older tab keeps the durable-owner lock, so durable ws sends from both expire (#1067). How
      should the socket and the owner be kept on one page? (The design's question 1, draft #1070; its
      recommendation first. None of the four adds, moves or widens a database write on an incoming
      path; none changes server code.)" Options: "End the replaced tab's connect (Recommended)": The
      newer tab becomes the owner at once and sends what the older tab left; the older tab is
      disconnected and its sends are refused at the call. One browser file; no new state, no row,
      channel or wire change. "Replaced tab stays a waiting tab": The older tab hands the lock over
      but keeps admitting durable sends, which the newer tab sends. It is what the API reference
      describes. Ownership must become reversible in four shared files and two browser files, and a
      checkpoint is restored while the page that wrote it still holds its rows. "Owner tab retakes the
      socket": The older tab reconnects and the newer tab loses its socket. Small, but the tab the
      user just opened receives nothing, and one session in two browser profiles replaces itself
      without end. "Owner sends through the other tab": The lock and the socket stay apart and frames
      cross tabs. A new protocol between tabs, and two builds stop hearing each other. Answer: "End
      the replaced tab's connect (Recommended)"
