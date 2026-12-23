# Report a dead RTC link

In a larger room, players pass messages on to each other. When a connection between two neighbours in the layout
dies, the server learns of it late, and the players behind it miss messages until it does. This plan makes a page
report a dead neighbour at once. The server then stops using the reported player to pass messages on. The player
stays in the room and keeps receiving.

Ruled by the maintainer on 2026-12-23 (D1225): "Build it for 1.0 (Recommended)". Slices 1, this design, 2, the
planning rule, 3, the report on the server, and 4, the report in the plan, are done. No page sends a report yet, so no
room is planned differently.

## What was measured

Local trial, 15 players in a tree over `rtc`, three API processes on PostgreSQL, two updates a second, three runs a
form. The time is when the last missed update was sent, counted from the event.

| Event                                              | Today               | Trial                                                       |
| -------------------------------------------------- | ------------------- | ----------------------------------------------------------- |
| One link cut for 40 s, both players fine           | 60, 60, 29 s        | 1.9, 1.4, 1.5 s                                             |
| A server stops cleanly, a relay leaves 0.4 s later | 5.1, 2.5, 3.9 s     | 2.2, 2.0, 1.8 s                                             |
| A server is killed, a relay leaves 0.4 s later     | not over after 33 s | 2.2, 2.4, 2.2 s (earlier form: the reported player removed) |

The trial also showed what must not be copied from it:

1. **One lying page can take a room apart.** It reports every neighbour it is given, one after another. In a
   simulation with the trial's planning step, in rooms of 3, 5, 8, 15 and 30 players, tree and mesh, the layout ended
   with the liar alone in it. In a tree of 15 the first player was left out after 11 or 12 reports.
2. **The trial stores a report as an RTT measurement of the pair**, in the one row both ends share. Both ends of a cut
   link report it, so the second report replaced the first: every cut gave two layouts 0.1 to 0.2 s apart. The report
   must also carry a version above the pair's last one. The trial used the clock, so the other end's own measurements,
   which count 1, 2, 3, are refused as stale until the row ends, and two tests of that numbering fail.
3. **A page can drop the connection before it hears the close.** In one run no report was sent, and ten players missed
   60 s of updates.
4. **A heartbeat from the reported player ended the report** in the trial. It proves that the page lives, not that the
   link works.

## Design

### A report has its own row

A page reports the player at the other end of a dead link, for one room, through its own AppInbox command into its own
row. RTT measurements keep their own row and their own count, so one end's report no longer replaces the other's, and
no measurement is refused because of a report. A cut link that both ends report still gives two layouts, one for each
report.

This is a new kind of row. The maintainer approved it on 2026-12-23 (D1227): "Yes, own rows (Recommended)". The
conditions are in slices 3 and 7.

The page draws an id at random for each report, in the form of a mutation's request id: 20 to 128 letters, digits,
underscores and hyphens. The command's identity is the room, the reporter, the reported player and this id. A repeated
copy has the same id, and its receipt answers it. The receipt outlives the report, so a late copy cannot start the time
again. A new id is a new report, and it needs a free place. So the places, not the identity, limit a liar.

The id was a count at first: 1, 2, 3. A session outlives a reload, and tabs of one browser can share it, so a page that
starts at 1 again would get the receipts of old reports, and its true reports would be lost for a day.

The layout version was part of the identity at first, and that lost true reports: a refusal stayed for a day although
a place was free after 150 s, and a link that was still dead at the end of its report could not be reported again
while the layout stayed the same. The report no longer carries a layout version, because nothing else needs it: the
server checks its own two last layouts.

### One report is enough, and each user has three places

Waiting for a second report would only help against a liar, and it would leave a player with a single neighbour behind
it without help. So one report counts. What bounds a liar is the number of places: **a user has three report places in
a room, over all their sessions.** A report holds its place for its whole time, is never replaced, and keeps it when the
session leaves. A fourth is refused until a place is free.

Three is measured, not guessed. In a simulation with the trial's planning step, a third of the players vanish at once,
as with one of three servers, in 200 rooms of each kind. The table counts the rooms in which a player who stayed is
still cut off after three rounds of reports:

| Room     | Before | 1 place | 2 places | 3 places | 5 places | 5 places, only closed lanes reported |
| -------- | ------ | ------- | -------- | -------- | -------- | ------------------------------------ |
| 8, tree  | 153    | 36      | 2        | 0        | 0        | 31                                   |
| 15, tree | 184    | 65      | 10       | 0        | 0        | 59                                   |
| 30, mesh | 130    | 7       | 1        | 0        | 0        | 0                                    |
| 30, tree | 199    | 111     | 27       | 9        | 1        | 98                                   |

**Two reports needed was compared and not chosen.** In the same simulation, 200 rooms each with a third of the players
gone at once, this many rooms still had a player cut off after three rounds:

| Room               | One report is enough | Two are needed |
| ------------------ | -------------------- | -------------- |
| 8                  | 0                    | 13             |
| 15                 | 0                    | 19             |
| 30, mesh           | 0                    | 0              |
| 30, tree by choice | 9                    | 63             |

With two needed, one liar could do nothing, but two together still could.

### Which links a page reports

1. A lane to a neighbour that closed, or an open connection that was removed, and that stayed so for a second.
2. A neighbour in the accepted layout whose lane has not opened within a set time. The last column shows why: after a
   first new layout, a page can be next to another player who is gone, whose lane never opens and so never closes. The
   time is chosen in slice 5 from measured opening times.

The server accepts a report when the sender is the reporter, both sessions are live in the room, and the stored layout
or the one just before it names them as neighbours. The one before it is needed because a page can send its
report just before it gets a layout without the link.

### What a page does while the link stays dead

The page gets no answer, so it cannot tell a refusal from an acceptance. One rule covers both:

- **As long as the link is dead and the page's layout still names the player as its neighbour, the page reports it again
  under a new id, at the earliest 150 s after its last report of this player**, plus a margin for the way to the
  server. An accepted report has then ended, so one link never holds two places. A place that was taken when the report
  was refused is free again by then too, unless another report of the same user took it.
- **A message that the page only sends again**, because it may not have arrived, keeps its id.

The price: a true report that was refused waits up to 150 s for its next chance. An answer to the page would shorten
that, for one more message with every report.

### Guests

A guest, who signed in for one room only, cannot send a report, as a guest cannot send an RTT measurement
(`room-guest-frame-policy.ts`). **A dead link between two guests is not reported**, and the players behind it wait as
long as today. A member's page reports its link to a guest, and the server handles the guest like any reported player.

### What the server does with it

A **reported player** is one that a report in force names. The planner first makes a layout of all other players. Then
it gives each reported player one link to one of them. The reported player receives and sends through that one player
and passes nothing on. Which player it is, best first:

1. one that did not report it and belongs to another user than its reporters;
2. another tab of a reporter's user;
3. as a last resort, one that did report it.

Within each group a neighbour it already had comes first, then the player with the fewest links. Reported players with
the fewest others to choose from choose first.

**A full player makes a place.** It ends one link that the others stay connected without, first one that this plan has
just made. A mesh has such links, a tree has none. Without this rule the repair around the reported player could fill
every place but its reporter's, and a healthy player then kept only the dead link. Three rules were compared in 300
rooms of each kind: 8, 15 and 30 players, tree and mesh, three to five links, after random joins and leaves. Links to
players who are gone, and a cut link, carry nothing. The table counts the rooms in which a player who stayed is cut off,
of 900 for each number of links:

| Rooms                                               | Reporter as last resort | Role back instead | A full player makes a place |
| --------------------------------------------------- | ----------------------- | ----------------- | --------------------------- |
| One link cut, one end reports: mesh, 3 and 4 links  | 8, 2                    | 3, 2              | 0, 0                        |
| One link cut, both ends report: mesh, 3 and 4 links | 13, 0                   | 3, 0              | 0, 0                        |
| One link cut, mesh with 5 links or any tree         | 0                       | 0                 | 0                           |
| A third gone, three rounds: mesh, 3, 4 and 5 links  | 48, 0, 0                | 47, 0, 0          | 0, 0, 0                     |
| A third gone, three rounds: tree, 3, 4 and 5 links  | 3, 11, 10               | 3, 11, 10         | 3, 11, 10                   |

After one cut link it also moves fewer links: in a mesh of 15 with 3 links, 1.1 new ones instead of 2.4. When a third
of the players is gone it moves more, and messages take more steps. In meshes after three rounds of reports:

| A third gone  | New links      | Longest path, steps |
| ------------- | -------------- | ------------------- |
| Limit 3 links | 23.4, was 14.5 | 7.9, was 5.7        |
| Limit 4 links | 25.7, was 20.9 | 3.9, was 3.6        |

With 3 links that is the cost of cutting nobody off: 0 rooms, was 17.

The price while a report counts: a mesh has fewer links. The reported player has one instead of several, and a full
player can have ended one of its own for it.

- **When everyone reported the player**, the last resort counts. If one player was everybody's only neighbour and
  vanished, all of them report it. They are then linked to each other without it, and it hangs on one of them.
- **Nobody is left out for lack of a place.** When places run out, half of the reported players pass messages on again,
  those with the oldest reports first, and the layout is made again, until all fit. So 200 players take ten layouts at
  most, not two hundred. The order of choosing is simple, not the best possible: with several reported players, one can
  hang on its reporter, or get its role back, although another distribution would have fitted. In the comparison above
  a player hung on its reporter only in rooms of 8 with 3 links, and no role came back.
- **The same room keeps its layout.** While every reported player has a place, planning it again with nothing changed
  gives the same layout. There are two exceptions. Rebuilds that use RTT measurements can move links again, up to four
  more times in 3000 simulated rooms, because the layout decides which measurements count. Without reports it is up to
  four times too, and 1 % of the trees still moved after twelve. And when places have run out, a later plan can move
  some links. The server skips planning when nothing changed, so this needs another cause.
- **The kind of layout** follows the full number of players, so a report cannot turn a tree of five into a star.
- **A reported leader stays the leader, but the tree is not built around it** while the report counts. Messages from it
  take more steps: in simulated trees of 15 and 30 players six instead of four, eight after a rebuild of the 30, and
  seven instead of three when a room grew from 6 to 24 meanwhile. This lasts 150 s at most. A tree built around the
  player the leader hangs on was tried: every rebuild chose another such player and moved seven links, without end.
- **It does not wait for the reshape gate.** The gate holds back complete rebuilds, and a report changes part of the
  layout, like a player who leaves. As with players who leave, more than two at once, and more than a quarter of the
  room, are a rebuild when the gate is open; when it is closed the layout is still changed in place.
- **While any report counts, a tree is not rebuilt only because its leader sits too deep.** The repair can leave the
  leader deeper than a new tree would, and today's rule would then rebuild the tree at the next plan, though nothing had
  changed. A plan that rebuilds the whole layout anyway, or a rebuild around the leader that the reshape gate held back
  earlier, still goes ahead. The price: a leader appointed meanwhile can wait for its new tree until the reports end.
- **A join can move a reported player in a tree.** The new player can take the place the reported one had, which then
  hangs on another player: in 11 % of trees with 3 links, 3 % with 4 and 2 % with 5. In a mesh it keeps its place, except
  in 1 % of meshes with 3 links. No join returned a role.
- **It is automatic work.** In a room whose application moves the layout only on command, or in a frozen stage, a
  report changes nothing, and the players behind a dead link wait as long as today. Counting it as commanded, as a
  drain is, would let one page move a layout that the application holds still.

### A report counts for 150 seconds

It counts from acceptance until 150 s have passed or either player has left. It then has ended for good: a player who
comes back under the same session id, as after a reload or a lost server connection, starts without it. If the link is
still dead, the page has to report it again. The report keeps its place until its 150 s are over. A page that vanished
with its server is closed by another server after about 126 s, so the report outlasts it. A heartbeat does not end it,
and no page clock is compared with another. Both the start and the end plan the room again: the acceptance writes the
work for the end in the same transaction, and the reports in force are part of the fingerprint that lets unchanged
rooms skip planning.

**A player whom two users have reported is not reported again** while a report of each counts, whoever sends it:
`already-reported-by-two-users`. A reported player passes nothing on already, so one more report protects nobody else.
Users are counted, not reports: a user who reports one player several times spends only his own places. A player who
vanished is hung on one page after another until its session is closed, and each of these pages would report it. That
fills the places the pages need when another link dies. In a simulation of the planning step, 200 rooms each, some
players vanished and a healthy link was cut 60 s later. "Cannot report" is the share of rooms where neither end could
report that link:

| Players, vanished | Layout | Reports: no limit, limit | Layouts: no limit, limit | Cannot report: no limit, limit |
| ----------------- | ------ | ------------------------ | ------------------------ | ------------------------------ |
| 8, three          | tree   | 15.0, 7.8                | 4.5, 3.3                 | 78.5, 1 %                      |
| 8, three          | mesh   | 15.0, 7.8                | 3.5, 2.6                 | 100, 0 %                       |
| 15, one           | tree   | 10.8, 4.0                | 8.9, 2.6                 | 0, 0 %                         |
| 15, five          | tree   | 23.5, 11.6               | 7.1, 3.6                 | 9, 0 %                         |
| 15, five          | mesh   | 25.4, 11.9               | 6.2, 2.7                 | 18.5, 0 %                      |
| 30, ten           | tree   | 39.0, 21.3               | 5.5, 3.9                 | 9.5, 1 %                       |
| 30, ten           | mesh   | 42.0, 21.8               | 4.8, 2.9                 | 8, 1 %                         |

In the table every player is a user of their own; if each has two tabs, neither end could report in 17.6 % of 1,500 trees
and 19.9 % of 1,500 meshes of 8 with three gone (no limit: 87.5 and 81.5 %, counting reports: 16.1 and 15.7 %).

The price: a player who is still there, whom two others reported, can hang on a link that dies too. The player at the
other end of that link is then refused, but the reported player's own page can report the link and is given another.
If it cannot, as a guest cannot, it waits until the reports of one of the two end or the server finds out as today.
Two servers that judge at the same moment can each accept a report too many. That does no harm, so nothing prevents
it.

**A link that both ends report takes the role from one player.** When Y's report about X counts and the stored layout is
already without their link, X's report about Y is refused: `reported-by-other-end`. Both ends of a cut link notice it,
0.01 to 0.5 s apart. Two reports gave two layouts and took the role from two healthy players, and in some runs the
lower one missed updates for up to 9 s. In a simulation of the planning step, one link cut in rooms of 3 to 30
players, tree and mesh, the rule gives one layout instead of up to two, and one player without the role instead of two.
With a third of the players gone as well, 200 rooms for each size of 8, 15 and 30, it gives about 0.8 layouts less, and
no more rooms with a player cut off.

- **Why the layout is asked too.** In a small room Y can be the only one X can hang on, also after Y's report. The layout
  then still has the dead link, and X may report it. Without this condition every room of 3 or 4 whose first reporter
  had lost all its links stayed split, 500 of 500.
- **When X lost all its links,** its other neighbours still report it. Rooms of 3, 4, 6 and more were cut off no more
  often than without the rule. In rooms of 5 with at most 3 links it is worse for as long as the first report counts: a
  player was cut off in 141 instead of 70 of 500 trees and in 147 instead of 114 of 500 meshes. With 5 links, the
  default, it was none.
- **A dishonest player who reports first** keeps its role, and the other end cannot answer in kind. The others can still
  report it. The rule gives it no more than it had: its report already took the role from the player it names.
- **What remains:** the second report is accepted when the first one is not planned yet, or when two servers judge at
  the same moment. That gives one or two layouts as before, and both players are without the role. When the first
  report has ended, the other end can report again.

**What players notice at the end.** In a mesh the player gets links like one that joins, so a few neighbours open a new
connection. In a tree usually nothing: the player keeps its one link, which is what a player that joins a tree gets, and
passes messages on again when a later change gives it a second. A star links everyone again. A tree with a leader is
different: the first plan after the last report can rebuild it around the leader. So one link cut for a moment can cause
a rebuild of the room 150 s later. Players whose neighbours change then open new connections, and messages can be late
while they do. The reshape gate counts this rebuild or holds it back.

**Links come back.** At first a mesh left the player with its one link, and every ended report made the room thinner.
Nothing stores which reports a layout was planned with. The next plan finds it out: a report that does not count any more
and that ended later than the stored layout was made may have shaped that layout. If its player still has one link in a
mesh, it is taken out of the old layout before the new one is made from it, so it joins again. If the layout was made
without the report, the player has more links and nothing changes, or it had one link anyway and is given those of a player
that joins. The time of the acceptance is not asked, so it does not matter whether the clock of the server that accepted
the report was ahead. Only the server that plans judges the end, and it stamps its layout with the same clock. Mean of
25 rooms after ten ended reports, planning step only, without RTT measurements:

| Mesh, at most 5 links | Links at first | No links back | Links come back | Ten players left and joined |
| --------------------- | -------------- | ------------- | --------------- | --------------------------- |
| 8 players             | 13.0           | 7.5           | 11.5            | 11.6                        |
| 15 players            | 27.0           | 19.8          | 26.4            | 27.7                        |
| 30 players            | 57.0           | 48.0          | 55.7            | 57.0                        |

| Players whose loss splits the room | At first | No links back | Links come back | Ten players left and joined |
| ---------------------------------- | -------- | ------------- | --------------- | --------------------------- |
| 8 players                          | 0        | 4.3           | 1.0             | 0.7                         |
| 15 players                         | 0        | 5.6           | 0.2             | 0.1                         |
| 30 players                         | 0        | 7.4           | 0               | 0                           |

A room that never had a report is planned as before: 10,000 plans of 2,500 random rooms are the same as on `main`.

An RTT refresh rebuilds a mesh completely, so it would have brought the links back too, but nobody can rely on it. It
comes only after the predicted times have moved by 5 ms together, at most every 30 s per room and server process, not
while the layout is younger than 15 s, and only when the reshape gate lets the room be rebuilt. A room whose times stay
the same never gets one.

### A server that stops cleanly leaves its players in the room

Today the stopping process closes each session at once ("Clean close" in `persistence-and-replay.md`), so every
neighbour's layout changes while the players reconnect. It will leave the connection records to a surviving server, as
a killed process does. The reports take care of the players who do not come back.

The cost: a player who left during the stop stays in the room list for about two minutes.

## What one bad reporter can do at most

| Reporter                                 | At most                                                                                                                                             |
| ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Lies                                     | Three players at a time, for 150 s each, pass nothing on. At most three starts and three ends of a report in that time, each at most one new layout |
| Uses several tabs, or reconnects         | The same three: the places belong to the user                                                                                                       |
| Is in several rooms                      | Three in each room                                                                                                                                  |
| Is itself the broken end                 | The same. Its neighbours report it too, and it loses the role                                                                                       |
| Sends the same report again              | Nothing: the receipt answers it                                                                                                                     |
| Draws a new id each time                 | The same three. Each refused report costs an inbox entry, as every refused command does, and no layout is read for it                               |
| Reports someone who is not its neighbour | No layout change. It costs an inbox entry and the read of two layouts                                                                               |
| Several users together                   | Three players each. They can take the role from all but those who hold the rest, and nobody is left out                                             |
| Reports one player more than once        | It spends its own places. Others can still report that player                                                                                       |
| Two users report the same player         | Nobody else can report that player for up to 150 s, only the player itself can report its links. It costs each a place                              |

**What the design does not prevent:** a reported player receives through one player. If that player withholds the
messages and keeps the connection open, the reported player misses them. A player who passes messages on can do this to
those behind it today, without any report. In a room of up to four players the liar can choose this place: when it has
reported all others, nobody else is left, and all of them hang on the liar itself for 150 s.

## Not known yet

- Both ends of a cut link are healthy, and both can lose the role for 150 s. What that costs is not measured.
- Room sizes 8 and 30, mesh and star, a killed server in the final form, two neighbours lost at once and the end of a
  report are not measured. 30 players may be too many for one machine; then the page will say so.
- The simulation covers the planning step only, not the time the reports take.
- `leaseMs` can be configured above 150 s. Then a report can end before the vanished page does.
- Hosted machines are not covered.

## What the server writes for a report

The report travels as an RTT measurement does: a WebSocket message on the topic `rtc-dead-link`, then the AppInbox
command `RTC_DEAD_LINK_REPORT`, then its transaction. The page gets no answer, as for a measurement. The typed result,
accepted or refused with a reason, stays in AppInbox.

| Row                                                               | Written by                                                        | Deleted                                                                   |
| ----------------------------------------------------------------- | ----------------------------------------------------------------- | ------------------------------------------------------------------------- |
| `runtime_state_store`, namespace `rtc-topology:dead-link-reports` | The AppInbox transaction, only for an accepted report             | Ten minutes after its end, by the runtime-state expiry worker, every 60 s |
| `resource_inbox`, one row for the command                         | AppInbox itself: queued, claimed, and finished in the transaction | After the finished retention, by the queue's expiry sweep                 |
| `resource_inbox_results`, one row with the typed result           | The AppInbox transaction                                          | With the same retention, by the same sweep                                |
| `resource_inbox`, two rows of `app-outbox.rtc-topology`           | The AppInbox transaction, only for an accepted report             | After the finished retention, by the queue's expiry sweep                 |

The first row is the only new kind. It needs no table and no migration. It outlives its report by ten minutes, because the
plan for the end has to see which report ended: that work is tried for about five minutes, and the rest is margin. The
place is free at the end all the same. A new report then writes over the row, and the row names the player and the end of
the report it replaced, in case no plan has followed that end yet. The two works are for the report's start, due at
once, and for its end, due 150 s later. Everything that a report writes, these works included, is in its AppInbox
transaction. The works then run as every topology work does.

**Statements of one report**, counted on PostgreSQL. The queue reader's empty rounds are not counted.

| Statement                                                                                | Accepted | Not live, reported by two users, or no free place | Not a neighbour |
| ---------------------------------------------------------------------------------------- | -------- | ------------------------------------------------- | --------------- |
| Queue it: read the session, insert the command                                           | 2        | 2                                                 | 2               |
| Claim it: one update                                                                     | 1        | 1                                                 | 1               |
| Read the session, the room and its reports                                               | 3        | 3                                                 | 3               |
| Read the stored layout                                                                   | 1        | -                                                 | 1               |
| Read the layout before it, when the stored one does not name the pair                    | 0 or 1   | -                                                 | 1               |
| One transaction: the row and the two works if accepted, the finished command, the result | 4        | 2                                                 | 2               |
| **Together**                                                                             | 11 or 12 | 8                                                 | 10              |

**When two servers take the last place at once**, the loser's write changes nothing and its transaction ends. One update
puts the command back into the queue, one claims it again, and the reads and the last transaction are repeated: 15
statements when it is then refused, 18 or 19 when another place is free.

**From the report to the published layout, and at its end, compared with a player who leaves.** Counted in the statement
log of PostgreSQL under the real API server: one process, a mesh of three players, one run, a real wait of 150 s, then one
player closed its connection. A row counts each time it is inserted, updated or deleted.

| Part                                                        | Report starts | Report ends | A player leaves |
| ----------------------------------------------------------- | ------------- | ----------- | --------------- |
| Until the topology work is queued: statements               | 11            | 0           | 39              |
| Until the topology work is queued: rows                     | 7             | 0           | 31              |
| The plan: claim, 11 reads, one transaction of 7: statements | 19            | 19          | 19              |
| The plan: rows                                              | 12            | 12          | 12              |
| **Together: statements**                                    | 30            | 19          | 58              |
| **Together: rows**                                          | 19            | 12          | 43              |

A report costs 49 statements and 31 rows with its end. Not counted: BEGIN and COMMIT, the queue's empty rounds, the WebSocket
queue that carries the report in, and everything after the layout is published, which is the same for every new layout.
The layout was published 60 ms after the command was queued.

**Every read of what a plan is made from costs one statement more than before**, also in rooms without a report: the
search for the room's reports, by key, at the same time as the other reads. Besides the plans, that is each request for
the room's formation view, each formation timer and activation status clock that runs, each check whether a forming room
has enough connections, and each command to form the layout again.

A plan also reads the row with the digest of its inputs before the room. It writes that row with every layout, and when the
layout stays but the inputs have changed, and only over the version it read. Without that, a server that had read the
room before the report could write after the server that planned with it, and a layout with the dead link would stay. The
row has the same two fields as on `main`: the reports are part of the digest, and no field names them.

**Time of the reads**, one machine, median of 40, room of 15 players, before and after the search by key:

| Report                                                           | Before | After  |
| ---------------------------------------------------------------- | ------ | ------ |
| Not a neighbour, 5,000 layouts published in the room in 24 hours | 75 ms  | 3.4 ms |
| Sender not in that room                                          | 74 ms  | 1.3 ms |
| Not a neighbour, 20 layouts in the room, 2,000 such rooms        | 1.9 ms | 4.3 ms |
| The same with 20,000 such rooms                                  | -      | 14 ms  |

The search used to parse every layout of the room. Now it finds the version at the end of the key, in the index over
the reversed keys. That index is over all rooms, so the search grows slowly with the number of rooms that reached the
same version within 24 hours, and no longer with what one user can do in his own room.

Settled while building it:

- **The session, the reports about the player and the places are judged first.** A layout is read only for a report
  that would be accepted if the two are neighbours. One search reads all reports of the room, at most three a user,
  for the limit of two users and for the user's places.
- **The layout just before the stored one** is not kept as such: the stored row is replaced. It is read from the
  publication of that version, which is kept for 24 hours, and only when the stored layout does not name the pair. A
  layout that was stored without being published is not found, and then the report is refused.
- **The receipt** is the result AppInbox keeps: at least one hour, 24 hours by default.
- **A second report of the same link under a new id, while the first still counts**, takes a place of its own, with
  its own 150 s, and the first one keeps its end. So a page that repeats too early only uses up its user's places.
- **The three places are three keys per user and room.** Two servers that both see the last place free write the same
  key, as an insert or over the version of the ended report that both read. One is a conflict, reads again and is
  refused.
- **Who left is not judged by a time.** The row names the stay of both players in the room: the id that the page draws
  for each join and the time the server noted. A heartbeat and the same join sent twice keep both; a reload, another tab
  on the same session and a new join after a lost connection change them. Comparing the time of joining with the time of
  the report was rejected: a player who joined on a server whose clock is ahead would lose a true report without a word.
- **Clocks:** the server's clock sets and judges the end of a report. The database's clock only deletes the row. A
  plan judges the reports at its server's clock or at the time of the stored layout, whichever is later. So a report that
  ended for one layout has ended for the next one too, also on a server whose clock is behind. A server whose clock is
  ahead ends a report too early, for all servers, by no more than its clock is ahead.
- **Two small effects of a clock that is behind remain.** When the end of a report changed no layout, such a server can
  count the report again until its own clock passes the end. A layout that it stores in that time keeps the report until
  the room is planned again. And a formation view that it answers can call a layout out of date for that long.
- **The plan's reason:** a new layout says `dead-link` when a report starts, `dead-link-end` when one ends, also when
  others about the same player still count. Both are read from the two layouts: the reported player is now where the
  report wants it, or it had one link and was given others. A reported player that leaves is a `leave` alone. The change is a
  `repair` at the start and an `attach` at the end, unless the whole room is rebuilt.
- **A frozen room:** where only a command moves the layout, or in a frozen stage, a report changes nothing. A layout that
  was planned with a report before the room was frozen keeps it, and the room's status says that the layout is out of
  date (`layoutStale`). The next command gives the links back, unless it comes more than ten minutes after the report's
  end: then the row is gone, and a player of a mesh keeps its one link until its place in the room changes.
- **Old and new processes:** a process without this code plans a room with reports as if there were none, because no row it
  reads has changed its shape. It leaves the report rows alone. It cannot read the two works of a report: each fails for
  good at its first try and holds up no other work.
- **The hosted rollout stops every API process before it starts the first new one** (`08-rollout-controller.sh`), so the
  two do not run at once. One gap: the checkout changes before the stop, so a process that crashes in between restarts
  from the new files.
- **A rollback is the same rollout with an older ref, and it keeps the store.** It needs no release in between and nothing
  has to be deleted. This was run on PostgreSQL with the code of `main` itself, after this code had planned the room, in
  a star and in a mesh: with a report in force, with a report that ended while no process ran, and with both works still
  queued. A player then joined. The code of `main` planned the room in all six cases, wrote its row, and the works failed
  at their first try. Two things stay different:
  - The reported player gets the dead link back as soon as the repair chooses it, and stays without its other links
    in a mesh until its place in the room changes. The room is then as on `main` after such a link has died.
  - When this code runs again, it plans with a report that is still in force. When the report has ended meanwhile, it does
    not find out that the older layout has a player with one link because of it: that layout is newer than the end. That
    player gets its links at its next change of place.
- **Session ids** in a report have at most 128 characters, as other identifiers do.

## Slices

Each starts with a failing test, and each is reviewed before the next.

1. This page.
2. **The planning rule**, pure functions: one link for a reported player, the last resort, the return of the role when
   places run out, the kind and the leader.
3. **The report on the server**, done: command, row, places, admission, receipt, with a black-box recipe
   (`api-v1-rtc-dead-link-report`). What it writes is below.
4. **The report in the plan**, done: the work at a report's start and end, the planning read, the fingerprint, the plan's
   reason, and the links that come back. Two servers at once are tested on PostgreSQL. The recipe shows the start from
   outside. The end is tested below the API, because 150 s are too long for a recipe; its new layout was seen once through the real
   server, in the run that was counted above.
5. **The page:** the two cases it reports, and the repeated report ("What a page does while the link stays dead"). Two
   questions must be settled here:
   - A player who vanished can be hung on someone who did not report it. That lane never opens, so this player reports it
     too, and it moves on: one report place and one new layout each time, until its session is closed.
   - A relay that loses only its connection to the server, and is back within seconds, has just had its old lanes closed
     for a good reason. They must not be reported as dead.
6. **The stopping server.** After slice 5, because it relies on the reports.
7. **The figures**, in the final form and before the merge (D1227), three runs each:
   - recovery times in rooms of 8, 15 and 30 players, tree, and mesh and star where they apply: a cut link, a clean stop,
     a killed server, two neighbours lost at once, and a cut that lasts longer than 150 s;
   - the database load of one report: statements, rows, and how the rows are deleted;
   - a lying reporter in a real room;
   - what 150 s without the role costs the two healthy players after a cut link;
   - how often a vanished player moves on before its session is closed, and the places and layouts that takes.

   The simulations again on the finished code. Then the limits page, D1225 and D1227.
