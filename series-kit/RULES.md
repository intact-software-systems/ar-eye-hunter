# When a run counts

Written before the series. The numbers are in `limits.json`, and `measure.mjs`
applies them. A run that breaks a rule stays in the rows with its reason and is run again under a new
run number after the whole block has run, at most three times for each kind of run. Of a pair only the run that did not count is run again.
A pair that a stop or a restart broke in the middle is run again whole, and the tables leave its first half out.
Nothing that happens after the event makes a run invalid, except V3, V4 and V5: a bad result is a result.

- V1. No player misses an update between the start of the stream and one second before the event.
- V2. In the 15 s before the event 99 % of the updates arrive within `delayP99Ms`: half the time between two updates, so a delay cannot
  be taken for a missed update and moves no figure by more than one update.
- V3. Work this run did not start uses at most `otherCoresMean` cores on average from the 15 s before the event to the end of the stream,
  and never more than `otherCoresPeak` cores for longer than `otherPeakS` seconds.
- V4. The publisher never pauses for longer than its interval plus `sendGapMs`.
- V5. No page crashes, has an uncaught error or is lost, except those the event removes.
- V6. No page loses its server connection in the 15 s before the event.
- V7. The event is proved: a connection was closed; packets were dropped and neither end heard a close within 1 s; the
  server process ended; the liar sent reports.
- V8. In a run without reports no report reached the server.
- V2 for ordinary leaves: with an update every 200 ms the limit is 100 ms, by the same rule.
- V9. Before the stream every page has the same layout, of the kind asked for, with every lane open, for 8 s. Else the
  run fails at the start.

- V10. With 15 players, a leaving relay (`leave-*`) has 3 to 5 players behind it. The one closest to 4 is taken, the same in every build.
- V11. The layout does not change in the 15 s before a leave.
- V12. No report counts when a relay leaves: none was accepted in the last 150 s between two players who are both still in the same stay.
  The harness counts the reports that pages sent, so it may refuse a leave that the server would not have changed.
- V13. A room that shrinks ends as a tree on every page, and with reports one was accepted before the first player left.

The publisher sends for 15 s (`--warm`) before those 15 s, because the first updates are slower: the pages' code is not
compiled yet. V3, V4 and V6 count from the start of the 15 s, V1 from the first update.

What is counted: the updates of the publisher (player 0) sent from 1 s before the event until 2 s before the end of the
stream; the stream's updates get 5 s to arrive. A player that the event removed is not counted. The times are when the
missed update was sent, counted from the event. `notOver` says that updates were still missed in the last 3 s judged.

Groups, each player in one: `atEvent` are the two ends of a cut link, the liar, the other players of the stopped server, or
the neighbours of the vanished relays; `behind` are the players that the publisher reaches only through what the event
took away; `others` are the rest. The ends of a cut link always count as `atEvent`, though one of them is behind the cut.
A player who is behind a relay that left and was on the stopped server counts as `behind`.

Room sizes: 8, 15 and 30 players. With 30 no update is missed or doubled without an event, three runs each in a tree and a
mesh, but 99 % of the updates take 123 to 153 ms in a tree and 172 to 228 ms in a mesh, against 59 to 78 and 76 to 113 ms
with 15. That is still less than the 500 ms between two updates, so it cannot move the time of a missed update. So 30
counts for recovery times and missed updates, and only 8 and 15 count for delays.

Layouts: `layouts` counts those published after the event, `layoutGapsMs` is the time between each and the next, and
`layoutsUnder1s` how many followed within a second. `layoutsAtEvent` says for each player at the event or behind it
which of them never reached its page (`notGot`) and which it never used (`notUsed`), by version.

## How each event is made

Not every event below is in the plan; `./series.sh` lists the blocks.

- `cut-one`, in tables "closed by one page": the player further from the publisher closes the connection, the other hears it. A page
  gives a link that the other end closed 1.5 s, and one it closed itself 5 s. V7: the other page's lane closes within 1 s.
- `cut`, in tables "closed by both pages at once": both pages close their connection to each other, and the signals between them are dropped for 40 s, so no new one
  comes up. Both ends hear the close at once.
- `silent` (40 s) and `silent-long` (180 s): the kernel (nftables, on input) drops every UDP packet from and to the two
  ports of this one connection, in both directions, and the ports of each new connection between the two before the other
  end learns them. Nobody hears a close; each end finds out by itself. The signals over the server still pass. Not
  imitated: loss in one direction only, partial loss, delay, a changed address, a relay server.
- `server-stop`, `server-kill`: SIGTERM or SIGKILL for one of the three API processes. 0.4 s later the relay on that server
  with the most players behind it opens another page: its neighbours hear the close, but it cannot tell any server.
  `LEAVE=crash`: its page is killed instead and the neighbours hear nothing. `STAY=1`: nobody leaves.
- `two-relays`: a relay and the one behind it lose all packets, their server connection freezes without a close, and
  their pages end a second later. This is like a power cut.
- `liar`: the page with the most neighbours reports each of them every 2 s under new ids, over the product's own message.
- `cost`: as `cut`, but both ends publish too. Steps and delay of their updates are compared before the cut, from 10 to
  145 s after it, and from 160 s after it. The run goes on until the server publishes a layout after the last report has
  ended, at most 60 s, and then 20 s. It records for both ends how many players get their updates through them 
  and how many links they have before, 60 s after the cut and at the end. In a tree a player has the role of passing updates on when it
  has more than one link; in a mesh its number of links is compared. V7: a report was accepted.
- `--reports off`: the same build; the page's sending function answers "sent" without sending, so that the page goes on as
  if it had reported. What it would have sent is counted.
- `server-stop-close`: as `server-stop`, but the relay's browser context is closed without a word.
- `leave-close`, `leave-away`, `leave-kill`, `leave-dark`: no server stops; the relay's context is closed, it opens another
  page, its process gets SIGKILL, or its packets are dropped and its WebSocket freezes, so that nobody hears anything.
- `rebuild` (not of the series): as `silent`, but the packets stay dropped until after the reports have ended (150 s); 20 s later the room is rebuilt by the
  management command, and `afterRebuild` says whether the layout holds the cut link again and who misses updates.
- Lobby: invalid when other work used more than one core on average or a step failed.

## Star with 6 players

A star links every player to every other, and the limit is 5 links for each. A room of 7 or more that asks for a star gets a tree.

## Ordinary leaves: several in one room

`leaves` with `--ways away,close,away,kill`: in one room of 15 the relays leave one after the other. After each leave the
updates are watched for 15 s (20 s after a kill), the player comes back under his name with a new page, and the next
leave comes only when all 15 pages have had the same tree with every lane open for 8 s, and 15 s more without a change.
Each leave has a line of its own, `run.leave`, and is judged by the rules above alone. If the room does not settle, the
run stops there, and the leaves before it count.

Updates go every 200 ms, so a missed update tells the time to 0.2 s. The finer figures are the time the server published
the first new layout and the time the last player behind the relay used it. Every 100 ms is not possible: the page itself
keeps only the newest update of each 100 ms, so an update can go missing without any event.

Times of a `leave-*` count from the moment the page is told to leave. 
The leaves of one run share the server processes, the browsers and the room. So a run is the unit when builds are compared,
and `leave.py` lists the first, second, third and fourth leaves apart to show whether they drift. The plan spreads each build's
leaves over four runs, in turn with the other build, the first of a pair changing, with the same order of ways in both.

## Names of builds

`setup.sh` takes them from git: `main` is on the first-parent line of origin/main, `ours` is not. It refuses two builds
unless ours has exactly that main merged. The name is in every row, with the commit and the machine.

## Comparing machines

Every comparison of ours and main, or with and without reports, is made on one machine, run after run, so it needs no other
machine. Only a table over room sizes joins rows of several machines. For that each machine runs the block `calibrate`: per
build two ordinary leaves and one silent cut with 15 players. `calibration.py` prints one line and compares it with
`example-calibration.json`, the line of machine one. A machine's rows are NOT comparable with those of the others when

- cores, or the versions of Node, Bun, PostgreSQL, Chromium or Playwright differ;
- one of the 6 rows of the calibration does not count for another reason than V10 (V10 is the chance shape of the tree and says nothing about
  the machine; this exception was added after machine one's own calibration had such a row, before the other machines ran);
- 99 % of the updates before the event took more than 1.5 times as long as on machine one;
- the layout after an ordinary leave came more than 0.2 s earlier or later;
- more than 70 % of the cores were busy.

Then its own comparisons still hold, and its numbers stay out of joint tables. A different CPU model alone is no reason: what it changes
shows in the delays. These limits were set before the other machines ran.

## The variant: criteria, written before its runs

The variant is the frozen build with `variant.patch`: a plan whose result is a mesh ignores the reports. Block `variant`.

- `shrink` (16 players, kind `auto`, so a mesh; the link between a relay and its source goes silent and stays so; from 40 s on five
  others leave, two seconds apart; the room is a tree with 11). The variant is as good as the frozen build when in all three
  counting runs (a) no layout has the cause `dead-link` before the first leave, (b) no layout of kind `tree` uses the dead link
  (`usesDeadLink`), (c) the last update missed after the last leave is at most 1 s later than in the slowest frozen run.
  The runs without reports show what the reports are worth there: whether their tree uses the dead link is chance, so they decide nothing.
- `silent`, tree of 15: each variant run has one layout with the cause `dead-link`, and its last missed update is at most 1 s later
  than the slowest frozen run of this block.
- `silent` and `two-relays`, mesh of 15: reports are accepted, and no layout has the cause `dead-link`.

A criterion that fails is reported as failed, and no limit is moved afterwards.

## The final form: only a tree follows reports

`variant-tree.patch`. The plan it makes was compared with the frozen build's for the same room, layout before and reports: the same
in every case that ends as a tree. Block `star-final`, on the machine that measured `star-pair`, criteria written before its runs:

- `silent` and `two-relays`, star of 6: reports are accepted, no layout has the cause `dead-link`, and the last missed update is at most
  1 s later than in the slowest run of `star-pair` without reports.

## The joint check: criteria, written before its runs

The build is #1289's final form with main merged in. "The tables" are the counting runs of the frozen build f5ae2671 (its variant for the
silent link on machine two), reports on, 15 players, tree. All with three counting runs each. A figure is worse when it breaks a limit here.

`joint-tree`, last missed update, at most 1 s later than in the slowest run of the tables:

| Event | Slowest in the tables | Limit | Also |
|---|---|---|---|
| `silent` | 20.02 s | 21.02 s | one layout with the cause `dead-link` in each run |
| `server-stop` (the relay navigates away) | 2.45 s | 3.45 s | |
| `server-stop-close` (the relay closes at the stop) | 20.93 s | 21.93 s | |
| `server-kill` | 2.47 s | 3.47 s | |
| `cut-one` | 1.97 s | 2.97 s | |

Missed updates are given beside the tables' but decide nothing: they depend on how many players happen to be behind the relay.
The 99 % delay before the event stays under `delayP99Ms` (V2); its values are given.

`joint-false`:

- `half-open`: the first two channels that each page accepts fall back to connecting 1 ms after they opened. No page sends a report in
  the whole run, every fallen channel is closed by its page, and nobody misses an update after the room has settled. V7 wants five or more.
- `none` for five minutes: no report, no layout with the cause `dead-link`, nobody misses an update.
- `liar`, mesh of 15: no layout has the cause `dead-link`, and the others miss at most 20 updates, the frozen build's worst (14, 3, 20).

A failed criterion is reported as failed, and no limit is moved afterwards.
