# Report a dead RTC link

In a larger room, players pass messages on to each other. When a connection between two neighbours in the layout
dies, the server learns of it late, and the players behind it miss messages until it does. This plan makes a page
report a dead neighbour at once. The server then stops using the reported player to pass messages on. The player
stays in the room and keeps receiving.

Ruled by the maintainer on 2026-12-23 (D1225): "Build it for 1.0 (Recommended)". Slices 1, this design, 2, the
planning rule, 3, the report on the server, 4, the report in the plan, 5, the page, and 6, the stopping server, are
done.

## Final form: only a tree follows reports

Series runs in the browser showed that reports gain nothing outside a tree. In a mesh of 15 or 30 players and in a star of 6 as many updates
were missed with reports as without, after a silent link and after two neighbours lost power, and the reports cost one to six layouts more.
So a plan whose layout is a star or a mesh ignores the reports. A report is still accepted and kept, so the next tree of the room follows it.
What this page says below about reports in a mesh or a star is the way there, not what is built.

## What was measured

Local trial, 15 players in a tree over `rtc`, three API processes on PostgreSQL, two updates a second, three runs a
form. The time is when the last missed update was sent, counted from the event. **The link was closed at both ends**, so
both pages heard of it at once. A link whose packets are silently lost is noticed later, with and without the report
("A link that is lost silently").

| Event                                              | Today               | Trial                                                       |
| -------------------------------------------------- | ------------------- | ----------------------------------------------------------- |
| One link closed for 40 s, both players fine        | 60, 60, 29 s        | 1.9, 1.4, 1.5 s                                             |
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
no measurement is refused because of a report. When both ends report a cut link, the plans follow one of the two reports
and the room gets one new layout ("A report counts for 150 seconds").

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

1. A lane to a neighbour that closed and stayed closed for 1.5 s ("How long a closed lane takes to come back").
2. A neighbour in the accepted layout whose lane has not opened 10 s after the page could dial it. The last column shows
   why: after a first new layout, a page can be next to another player who is gone, whose lane never opens and so never
   closes. "How long a lane takes to open" gives the measurement.

The page finds both by comparing its accepted layout with the lanes that are open, at every layout, every lane that
opens or closes, and when a time is due. The times run on a clock that a change of the device's time does not move.

**The page never takes its own doing for a dead neighbour:**

- **A neighbour that waits for this page is no link yet.** A page has at most 10 connections and a room can bound how
  many it sets up at once. The part that dials names whom it holds back, and the 10 s of such a neighbour start at its
  own dial. The other side cannot know this: a neighbour that a full page has no connection for reports the page after
  10 s. That lane really never opens. In a real run of three rooms of five, all three with the page in the middle, the
  page reported two healthy players before this rule and nobody after it; those two reported the page both times.
- **An open connection that this page closes itself has 5 s to open again**, as long as a disturbed connection has
  anyway (`DISCONNECT_TIMEOUT_MSECS`). A player who joins during a disturbance makes the page replace the connection at
  once; a disturbance that is over within 5 s after that is not reported. The price of a longer one: a healthy neighbour
  is reported. It passes nothing on for up to 150 s, one of the user's three places is taken, and the layout changes when
  the report starts and mostly again when it ends.
- **The server must answer before a report is sent.** When the page's own network is gone, its lanes all close, but its
  server connection can look open for 30 s. In a real run such a page reported a healthy neighbour after 8.5 s. So a page
  that has a link to report first asks the server for its time, on the same connection. An answer within 2 s lets the
  report go. After a later answer the page starts again, as after a lost connection. With this rule, three pages without
  a network for 20, 25 and 30 s reported nobody. Their neighbours reported them, rightly.

It reports nothing for a neighbour the layout dropped, in a room without rtc, or as a guest. A page that ends stops its
timer before it closes its connections.

The server accepts a report when the sender is the reporter, both sessions are live in the room, and the stored layout
or the one just before it names them as neighbours. The one before it is needed because a page can send its
report just before it gets a layout without the link.

### How long a lane takes to open

Local browsers, three API processes on PostgreSQL, rooms of 3, 8 and 15 players. In each of eight rounds a run, one page
reloads, one player leaves and one joins. The time is from the layout that names the neighbour to the open lane, in ms;
a lane that is open already counts as 0. The loaded machine ran 12 busy processes, and 30 in one more run with 15 players.

| Case                  | Normal: lanes, median, p90, longest | Loaded: lanes, median, p90, longest |
| --------------------- | ----------------------------------- | ----------------------------------- |
| The player joined     | 100, 0, 83, 680                     | 145, 20, 125, 340                   |
| The layout changed    | 87, 19, 680, 916                    | 166, 56, 282, 790                   |
| The page was reloaded | 35, 0, 53, 84                       | 44, 26, 116, 278                    |

The time is 10 s: about ten times the longest one here. The margin is for real networks and relay servers, which are not
measured. A shorter time would report slow lanes; a longer one leaves a player behind a dead neighbour for longer.

One case is slower. A player whose server connection had been down for 10 s came back, and a later layout gave it new
neighbours: in one run without reports these lanes opened after 15.1 s, and everyone behind them missed updates until
then. That is also when the dropped player came back, so it may explain the time; this was not examined. The page
reports such a lane after 10 s, which ended the gap after 10.5 s in each of two runs.

### How long a closed lane takes to come back

Rooms of 3, 8 and 15 players, the last two also on a machine with 12 busy processes. The time is until both ends of a
healthy pair have an open lane again: from the close, or from when their packets pass again.

| Case                                                                     | Times | Quick, at most   | Slow                                |
| ------------------------------------------------------------------------ | ----- | ---------------- | ----------------------------------- |
| One page closes the connection                                           | 33    | 23 times, 0.10 s | 10 times, 4.4 to 13.7 s             |
| One page closes only the lane                                            | 11    | 11 times, 0.03 s | none                                |
| Packets lost until "disconnected", then the page replaces the connection | 11    | 11 times, 0.15 s | none                                |
| Packets lost for about 7 s longer                                        | 11    | 7 times, 0.10 s  | twice 16.8 s, twice not within 12 s |

So a closed lane comes back within 0.15 s, or not before 4 s. The time is 1.5 s, about ten times the longest quick one,
for real networks. It costs half a second against the 1 s it was before: after a closed link the last missed update was
sent after 1.9 s. No short time covers the slow returns, and none should: the link is dead until then. In the one that
was looked at, one page had closed the connection while the other kept its old one for 7.5 s. Why is not known. It is a
fault of the dialling, not of the report.

### A link that is lost silently

When packets are lost without a word, the browser says "disconnected" after about 7 s. The page then replaces the
connection: 7 s later at the latest (it waits 5 s, then 2 s before the new attempt), or sooner when a change in the room
makes it check its connections. The new connection has 5 s to open, so both ends report after 19 s at the latest.

One real run each, 15 players, both ends healthy, all packets between them dropped for 40 s:

| Run                      | Connection replaced | Reports | Last missed update, players behind the link |
| ------------------------ | ------------------- | ------- | ------------------------------------------- |
| Without the report       | 11.2 s              | none    | 39.9 s, 6 players                           |
| New connection with 10 s | 10.5 s              | 20.5 s  | 21.0 s, 4 players                           |
| New connection with 5 s  | 14.2 s              | 19.2 s  | 19.4 s, 6 players                           |

The last run waited its full 7 s for the replacement. Replaced after 10.5 s, it would have reported after about 15.5 s.

**A disturbance during which someone joins** was tried six times with 8 players: when one end said "disconnected",
another player left and joined, and both ends replaced the connection at once. Four times the packets passed again 3 s
later: the lanes were back at once and nobody was reported. Twice they passed only after 9 s: a report came 5.0 s after
the replacement, about a healthy player.

### A page that loses its connection to the server

While a page has no connection to the server, the others close their lanes to it for a good reason. So it watches nothing
then, and when it is back every lane that is not open counts as just named: it has the 10 s to open. The price is that a
link that is really dead is reported up to 10 s after the return instead of after 1.5 s.

**The stays of both players in the room are part of a link.** The server ends a report for good when either player's stay
ends, and a page that comes back gets a new one: every new connection to the server has an id of its own, and the page
enters its room again under a new id unless the room already names that connection. So after a return the page reports a
link that is still dead under a new id. The same holds when the neighbour comes back: the page reports it 10 s later, not
after 165 s. While both stays last, a short loss gives no second report. No message is ever sent twice, so a report that
was lost with the connection is replaced by the one after the return.

In two real runs, relays with players behind them lost their server connection seven times, for 0.5 to 18 s. No page
reported anything at the drop or at the return. The only reports, two in one run and four in the other, came 33 and 45 s
after a return and were about the slow lanes above.

Twelve more losses of 0.3 to 3 s, in one real run with 15 players whose server stayed alive, gave no report either.

**Keeping a link's time over the page's own loss was built, tried and removed.** It shortened the gap only when every
server was stopped for 6 s and a relay left in that time: the last missed update came after 11.5 to 20.5 s with it and
18.0 to 21.0 s without, five runs each. With one failure alone it gained nothing, and it was about 150 lines.

### What a page does while the link stays dead

The page gets no answer, so it cannot tell a refusal from an acceptance. One rule covers both:

**As long as the link is dead and the page's layout still names the player as its neighbour, the page reports it again
under a new id, at the earliest 150 s after its last report of this player**, plus 15 s for the way to the server. The
message expires after those 15 s, so the earlier report cannot arrive later than that. An accepted report has then
ended, so one link never holds two places. A place that was taken when the report was refused is free again by then
too, unless another report of the same user took it.

The price: a true report that was refused waits up to 150 s for its next chance. An answer to the page would shorten
that, for one more message with every report.

### A player who vanished is reported by one page after another

A vanished player is hung on someone who did not report it. That lane never opens, so this page reports it after 10 s,
and the player moves on, until the server closes its session.

One real run, 15 players, a relay with 13 players behind it vanished without a word: two of its five neighbours reported
it after 16.6 and 17.7 s, when their lanes had closed, which ended the gap for everyone. Seven more players reported it,
one every 10 s, until its session was closed after 92 s: nine places and nine layouts. Without the report the 13 players
missed 90 s. Nobody sent more than one report, so every user kept two places.
Both runs in this section were made when a replaced connection had 1 s. Now it has 5 s, so the first reports are
expected after 15 to 19 s, as after a silent loss. That was not run again; slice 7 does.

With five of 15 vanished at once: 29 reports and 22 layouts. Nobody who was still there missed an update after 18 s.
Several users had all three places taken.

These runs were made before the server limited the reports about one player to two users ("A report counts for 150
seconds"). With that limit most of these reports are refused, and their places stay free.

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

It counts from acceptance until 150 s have passed or either player has left. Only the second report of a link that both
ends report is shorter: it ends with the first. A report that ended has ended for good: a player who comes back
under the same session id, as after a reload or a lost server connection, starts without it. If the link is still dead,
the page has to report it again. The report keeps its place until it ends by its time. A page that vanished
with its server is closed by another server after about 126 s, so the report outlasts it. A heartbeat does not end it,
and no page clock is compared with another. Both the start and the end plan the room again: the acceptance writes the
work for the end in the same transaction, and the reports in force are part of the fingerprint that lets unchanged
rooms skip planning.

**A player whom two users have reported is not reported again** while a report of each counts, whoever sends it:
`already-reported-by-two-users`. Only reports that plans follow count here. Such a player passes nothing on already,
so one more report protects nobody else. Users are counted, not reports: a user who reports one player several times
spends only his own places. A player who vanished is hung on one page after another until its session is closed, and
each of these pages would report it. That fills the places the pages need when another link dies. In a simulation of
the planning step, 200 rooms each, some players vanished and a healthy link was cut 60 s later. "Cannot report" is the
share of rooms where neither end could report that link:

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

**A link that both ends report takes the role from one player.** The planner follows one of the two reports: the one
about the player that more users report, and if the numbers are equal the one accepted first. One player without the
role is enough to take the link out of the layout. The other report is accepted, takes a place and is stored, but no
plan follows it unless more users report its player later. So it does not matter whether a plan has followed the first
report before the second one is judged, or which server judges it.

The rule was in the acceptance at first: the second report was refused once the layout was without the link. But both
ends notice a cut link 0 to 59 ms apart (29 real runs; up to 0.5 s on a loaded machine), and the first layout is stored
36 to 82 ms after the first report arrived (8 runs). In 5 of these 8 runs the second report was judged before that. Each
gave two layouts, 66 to 188 ms apart. A page that gets two layouts within about a second can lose the record of the one
before and then refuses copies that its old neighbours still send, for 6.5 s in one run (D1230).

- **Why the player that more users report.** A player can lose all its links and still reach the server. It reports its
  neighbours too, and if it is first, the rule by time alone would keep it passing messages on.
- **Both reports end together.** The second one gets the end of the first when it is accepted. Else it would take the role
  from the player at the other end for the moment between the two ends.
- **The second report is stored as the later one**, 1 ms after the first if its server's clock says less. A server whose
  clock is behind would otherwise turn the choice round after a plan has followed the first report.

- **A report that no plan follows does not count for the limit of two users.** A player that lost all its links can
  report two neighbours first, and each of them can lose one more link. Then every player is reported by two users,
  and the one whose report came first keeps its role although it is the broken one. A third user's report about it is
  now accepted and turns the choice. At first it was refused for up to 150 s. The number of places still bounds
  everything: a user has three, over all tabs, so a liar still takes the role from three players at most.

Simulation of the planning step with the measured times between the reports, 300 rooms a row, at most 5 links a player,
in brackets at most 3. "Two" is the share of rooms that got two layouts within a second when the reports started.
"Without role" counts healthy players that had passed messages on. "Cut off" is the share of rooms in which a player who
stayed is cut off at the end of the reporting. "Before" is the refusal by the acceptance:

| Event, room                               | Layouts: before, now     | Two, %: before, now  | Without role: before, now | Cut off, %: before, now |
| ----------------------------------------- | ------------------------ | -------------------- | ------------------------- | ----------------------- |
| One link cut, tree of 8                   | 1.2 (1.3), 1.0 (1.0)     | 25 (26), 0 (0)       | 1.3 (1.3), 0.8 (0.8)      | 0.0 (0.0), 0.0 (0.0)    |
| One link cut, tree of 15                  | 1.3 (1.2), 1.0 (1.0)     | 29 (22), 0 (0)       | 1.1 (1.4), 0.6 (0.9)      | 0.0 (0.0), 0.0 (0.0)    |
| One link cut, tree of 30                  | 1.2 (1.3), 1.0 (1.0)     | 22 (30), 0 (0)       | 1.3 (1.3), 0.8 (0.8)      | 0.0 (0.0), 0.0 (0.0)    |
| One link cut, mesh of 8                   | 1.4 (1.3), 1.0 (1.0)     | 39 (34), 0 (0)       | 1.9 (1.9), 1.0 (1.1)      | 0.0 (0.0), 0.0 (0.0)    |
| One link cut, mesh of 15                  | 1.4 (1.3), 1.0 (1.0)     | 39 (34), 0 (0)       | 1.9 (1.9), 1.0 (1.0)      | 0.0 (0.0), 0.0 (0.0)    |
| One link cut, mesh of 30                  | 1.4 (1.4), 1.0 (1.0)     | 39 (39), 0 (0)       | 1.9 (1.9), 1.0 (0.9)      | 0.0 (0.0), 0.0 (0.0)    |
| A player gone, tree of 8                  | 1.8 (1.7), 1.8 (1.7)     | 5 (2), 5 (2)         | 0.0 (0.0), 0.0 (0.0)      | 0.0 (0.0), 0.0 (0.0)    |
| A player gone, tree of 15                 | 1.8 (1.6), 1.8 (1.6)     | 3 (4), 3 (4)         | 0.0 (0.0), 0.0 (0.0)      | 0.0 (0.0), 0.0 (0.0)    |
| A player gone, tree of 30                 | 1.7 (1.6), 1.7 (1.6)     | 5 (3), 5 (3)         | 0.0 (0.0), 0.0 (0.0)      | 0.0 (0.0), 0.0 (0.0)    |
| A player gone, mesh of 8                  | 1.5 (1.5), 1.5 (1.5)     | 12 (11), 12 (11)     | 0.0 (0.0), 0.0 (0.0)      | 0.0 (0.0), 0.0 (0.0)    |
| A player gone, mesh of 15                 | 1.4 (1.5), 1.4 (1.5)     | 7 (8), 7 (8)         | 0.0 (0.0), 0.0 (0.0)      | 0.0 (0.0), 0.0 (0.0)    |
| A player gone, mesh of 30                 | 1.4 (1.5), 1.4 (1.5)     | 5 (8), 5 (8)         | 0.0 (0.0), 0.0 (0.0)      | 0.0 (0.0), 0.0 (0.0)    |
| A player loses all links, tree of 8       | 2.8 (2.8), 2.5 (2.3)     | 41 (44), 26 (22)     | 1.4 (1.4), 0.8 (0.6)      | 0.0 (0.0), 0.0 (0.0)    |
| A player loses all links, tree of 15      | 3.0 (2.7), 2.5 (2.4)     | 46 (51), 32 (28)     | 1.1 (1.7), 0.7 (0.8)      | 0.0 (0.0), 0.0 (0.0)    |
| A player loses all links, tree of 30      | 2.9 (2.7), 2.6 (2.3)     | 46 (51), 27 (31)     | 1.4 (1.5), 0.8 (0.8)      | 0.0 (0.0), 0.0 (0.0)    |
| A player loses all links, mesh of 8       | 2.4 (2.2), 2.0 (1.8)     | 79 (76), 60 (51)     | 3.2 (3.0), 1.7 (1.4)      | 0.0 (0.0), 0.0 (0.0)    |
| A player loses all links, mesh of 15      | 2.4 (2.2), 2.0 (1.7)     | 84 (75), 72 (54)     | 3.3 (2.9), 1.8 (1.2)      | 0.0 (0.0), 0.0 (0.0)    |
| A player loses all links, mesh of 30      | 2.4 (2.2), 2.0 (1.7)     | 84 (78), 65 (56)     | 3.3 (2.9), 1.8 (1.1)      | 0.0 (0.0), 0.0 (0.0)    |
| A third gone, tree of 8                   | 3.5 (3.4), 3.5 (3.4)     | 90 (95), 90 (95)     | 0.0 (0.0), 0.0 (0.0)      | 0.0 (0.0), 0.0 (0.0)    |
| A third gone, tree of 15                  | 8.7 (8.4), 8.7 (8.4)     | 100 (100), 100 (100) | 0.0 (0.0), 0.0 (0.0)      | 0.0 (0.3), 0.0 (0.3)    |
| A third gone, tree of 30                  | 17.3 (16.2), 17.3 (16.2) | 100 (100), 100 (100) | 0.0 (0.0), 0.0 (0.0)      | 1.7 (0.3), 1.7 (0.3)    |
| A third gone, mesh of 8                   | 3.2 (3.3), 3.2 (3.3)     | 100 (100), 100 (100) | 0.0 (0.0), 0.0 (0.0)      | 0.0 (0.0), 0.0 (0.0)    |
| A third gone, mesh of 15                  | 8.3 (8.1), 8.3 (8.1)     | 100 (100), 100 (100) | 0.0 (0.0), 0.0 (0.0)      | 0.0 (0.0), 0.0 (0.0)    |
| A third gone, mesh of 30                  | 16.5 (15.6), 16.5 (15.6) | 100 (100), 100 (100) | 0.0 (0.0), 0.0 (0.0)      | 0.0 (1.0), 0.0 (1.0)    |
| The same, neighbours one more, tree of 8  | 3.3 (3.2), 3.0 (2.8)     | 68 (72), 59 (56)     | 2.1 (2.1), 1.6 (1.5)      | 1.3 (6.7), 0.0 (0.0)    |
| The same, neighbours one more, tree of 15 | 3.3 (3.2), 2.9 (2.9)     | 71 (75), 61 (69)     | 1.7 (2.6), 1.4 (1.9)      | 0.0 (0.0), 0.0 (0.0)    |
| The same, neighbours one more, tree of 30 | 3.2 (3.1), 3.0 (2.9)     | 67 (73), 59 (69)     | 2.2 (2.3), 1.7 (1.9)      | 0.0 (0.0), 0.0 (0.0)    |
| The same, neighbours one more, mesh of 8  | 3.0 (2.8), 2.9 (2.7)     | 96 (88), 92 (85)     | 4.4 (3.7), 2.9 (2.5)      | 12.7 (13.7), 0.0 (0.0)  |
| The same, neighbours one more, mesh of 15 | 3.1 (2.9), 2.8 (2.7)     | 98 (91), 95 (85)     | 5.2 (4.0), 3.1 (2.4)      | 0.0 (0.0), 0.0 (0.0)    |
| The same, neighbours one more, mesh of 30 | 3.0 (2.9), 2.8 (2.7)     | 95 (93), 93 (87)     | 5.3 (4.0), 3.2 (2.4)      | 0.0 (0.0), 0.0 (0.0)    |

The last event is a player that loses all its links while two of its neighbours lose one more each. With the limit
counting every report, a player was cut off in 1.0 to 4.7 % of its trees (1.0 to 5.3 %) and in 0.3 to 1.0 % of its
meshes (1.3 to 4.7 %). In rooms of 3 to 5 players this event leaves players cut off in up to 64 % of the trees and in
all meshes of 3, because there is hardly anyone left to hang on.

**Several players that lose all their links at once** are where that limit did most harm. They still reach the server and
often share neighbours. Share of 300 rooms with a healthy player cut off from the other healthy ones, in %, after the
first and after the sixth round of reports and layouts, at most 5 links a player, in brackets at most 3. The ends of the
reports are not in this simulation:

| Event, room          | Every report counts: first, sixth | Now: first, sixth     |
| -------------------- | --------------------------------- | --------------------- |
| 2 broken, tree of 8  | 4.7 (0), 1.3 (4.0)                | 3.7 (0), 0 (0)        |
| 2 broken, tree of 15 | 12.3 (0), 1.3 (0)                 | 12.3 (0), 0 (0)       |
| 2 broken, tree of 30 | 0.3 (0), 0 (0)                    | 0.3 (0), 0 (0)        |
| 2 broken, mesh of 8  | 1.3 (2.0), 1.3 (4.0)              | 0 (0), 0 (0)          |
| 2 broken, mesh of 15 | 0 (3.3), 0 (3.3)                  | 0 (0.3), 0 (0)        |
| 2 broken, mesh of 30 | 0 (2.0), 0 (2.3)                  | 0 (0), 0 (0)          |
| 3 broken, tree of 8  | 22.0 (6.7), 49.0 (65.7)           | 19.3 (2.3), 2.7 (5.3) |
| 3 broken, tree of 15 | 33.3 (2.7), 4.0 (3.0)             | 32.0 (0.7), 0 (0)     |
| 3 broken, tree of 30 | 3.3 (0.7), 0.3 (0.7)              | 3.3 (0), 0 (0)        |
| 3 broken, mesh of 8  | 20.7 (19.3), 54.0 (64.7)          | 9.0 (0.7), 12.0 (2.0) |
| 3 broken, mesh of 15 | 1.3 (9.3), 1.3 (10.3)             | 0 (3.3), 0 (0)        |
| 3 broken, mesh of 30 | 0 (6.3), 0 (7.3)                  | 0 (1.3), 0 (0)        |

What is left are rooms of 8 with 3 broken players, 2 to 12 % of them.

**With a third gone, large rooms are not always whole.** None of 300 trees of 15 had a player cut off with 5 links,
0.3 % with 3 links. It was 1.7 % of the trees of 30 (0.3 %), and 1.0 % of the meshes of 30 with 3 links.

When the reports of one cut link end, a tree got no new layout and a mesh one, before and now, and no player lost the
role in between. When a player lost all its links, a healthy one lost the role for a moment at the end in 1.7 % of the
meshes of 15 with 3 links and 0.7 % of those of 30, and in up to 5 % of the meshes of 8 and more if its neighbours
lost one more. In a mesh of three both ends lose it, because without their link both hang on the third.

In 12 real runs with 8 players, a link closed at both ends or losing its packets, tree and mesh, three each, both ends
reported in 10. Every run got one layout for the dead link and none within a second of it. In the mesh a second one came
19 to 43 s later, for changed RTTs. The runs end before the reports do, and were made before the second report was stored
as the later one, which matters only for reports of the same millisecond or clocks that differ.

- **What remains: several neighbours of one player.** Each new report can move the reported player away from the neighbour
  that it was just given. When a player is gone, that is seldom within a second: either its neighbours notice it within
  67 ms and a plan sees both reports, or 1 s or more apart. When a player loses all its links, it is a third of the rooms.
- **A short delay before the plan was compared and not chosen.** If the work for the start were due 75 ms later, the 35 %
  would be 0 and the 5 % 0.6 %. Every recovery would wait about 0.1 s longer, the queue's next look. The wait would also
  grow by as much as the accepting server's clock is ahead of the database's, because the database judges when a
  delayed row is due. Today nothing about the start of a report depends on a clock.
- **Two servers that judge at the same moment** do not see each other's report, so the second one ends some milliseconds
  after the first. If a plan runs just then, the role changes sides for that moment. It did not happen in the simulation.
- **A player that lost its role to a player who is then found to be the broken one** has its role back as after the
  end of a report, below, and not before the reports about it end.
- **A dishonest player who reports first** keeps its role, and the other end alone cannot answer in kind. The others can
  still report it. The rule gives it no more than it had: its report already took the role from the player it names.

**Between a tree and a mesh, the role comes back by itself only in a mesh.** There the plan for the end of the report
gives the player new links. In a tree without a leader that plan changes nothing: the player keeps its one link and
passes nothing on until a later change of the layout, as when someone joins or leaves, gives it a second one. How long that takes nobody can say.

**What players notice at the end.** In a mesh the player gets links like one that joins, so a few neighbours open a
new connection. In a tree usually nothing: one link is what a player that joins a tree gets. A star links everyone
again. A tree with a leader is different: the first plan after the last report can rebuild it around the leader. So
one link cut for a moment can cause a rebuild of the room 150 s later. Players whose neighbours change then open new
connections, and messages can be late while they do. The reshape gate counts this rebuild or holds it back.

**Links come back.** At first a mesh left the player with its one link, and every ended report made the room thinner.
Nothing stores which reports a layout was planned with. The next plan finds it out: a report that does not count any more
and that ended later than the stored layout was made may have shaped that layout. If its player still has one link in a
mesh, it is taken out of the old layout before the new one is made from it, so it joins again. If the layout was made
without the report, the player has more links and nothing changes, or it had one link anyway and is given those of a player
that joins. The time of the acceptance is not asked, so it does not matter whether the clock of the server that accepted
the report was ahead. Only the server that plans judges the end, and it stamps its layout with the time it judged by. Mean of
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

A stopping process used to end each session at once ("Clean close" in `persistence-and-replay.md`), so the players
around it lost their links while it reconnected. It now stores the same two commands for each socket, through AppInbox as
before, but due 20 s later ("Ordered stop" there). They name the connection that closed. So they do nothing to a player
who came back on a new one, and remove a player who did not. No row, table or write path is new: the queue's rows have
always had a due time.

- **Why 20 s:** with another process serving, players came back within 0.7 s. With none for 6 s, they came back after
  16 s: behind a proxy that answers, a page tries again after about 0.05, 0.6, 1.6, 3.7, 7.7 and 15.7 s. 20 s cover all
  six. Every second more keeps a player who is gone in the room for longer.
- **Any process runs them** that is alive when they are due. When none is, as in the hosted rollout, the next one does
  as it starts: who returns within 20 s of the stop keeps the place, who returns later is out of the room until then. On
  `main` everybody was out from the stop on.
- **A process that is killed halfway** leaves the rest as after a crash: a surviving process ends those sessions at most
  126 s later. So does one that had already lost its lease, which stores nothing.
- **Who leaves on purpose** while the process serves is removed at once, as before. Who closes the page or logs out
  between the stop and the reconnect is removed after the 20 s.
- **The lease must be longer than the 20 s.** `topology.delivery.leaseDurationMs` is 120 s by default, but the
  configuration accepts any value from 2 ms that is longer than the heartbeat. With one below about 30 s, another process
  can take the stopped one for lost before the 20 s are over. It then removes the players who are not back yet, as
  `main` did at the stop: they lose their place until they return. Those who are back are on a new connection and keep it.
- **One case is left to the presence's own end:** a page that still renews its presence over HTTP after the stop, but
  never opens a new connection.
- **Rows that name a connection** (D1154) are not touched by the late commands: a player who came back is still named
  with the new connection, and no client-state row is written. A row that waits for a connection that has not opened
  waits in the memory of one process, and only that connection's opening, its end or its time limit ends the wait.

Measured with 15 players in a tree and three API processes, one of them stopped with five players on it, two updates a
second. One figure per run. "Without this slice" is this branch before it, whose server stops as `main`'s does; no relay
run was made on `main` itself. "First form" left the sessions to the lapse of the stopped process's lease:

| Case                                                   | Without this slice                | First form                                                | Now                                   |
| ------------------------------------------------------ | --------------------------------- | --------------------------------------------------------- | ------------------------------------- |
| All five come back: missed updates of all players      | 41, 41, 23, the last after 1.5 s  | 0, 0, 0                                                   | 0, 0, 0                               |
| The largest relay goes to another page: missed updates | no run                            | 39, 16, the last after 1.4, 1.9 s                         | 20, 16, the last after 1.9 s          |
| The largest relay's browser is closed: missed updates  | 39, 36, the last after 1.5, 1.4 s | 105, 123, 33, 516, the last after 17.4, 14.9, 5.4, 21.5 s | 126, 533, the last after 20.9, 20.4 s |
| The relay leaves the room list                         | after 1.0, 0.7 s                  | after 97, 88 s                                            | after 20.2 to 20.5 s (4 runs)         |

The host of a full Relic lobby does not come back, and another player gets the role:

| Case                                     | `main`                | First form   | Now                |
| ---------------------------------------- | --------------------- | ------------ | ------------------ |
| One process stopped                      | after 0.7, 0.9, 0.9 s | after 85.6 s | after 21.9, 21.9 s |
| All processes stopped and back after 6 s | after 16.1, 16.4 s    | after 90.0 s | after 20.4 s       |

Three of the five runs on `main` had other work on the machine. When all processes were stopped, the role moved there
when the pages came back. How many updates are missed depends on how many players were behind the relay. **So a relay
whose browser is closed around the stop costs more than without this slice:** up to 20 s instead of 1.5 s. That is the
price for the players who come back and miss nothing.

**A silent leave is noticed only by the browser's own time.** A page that goes to another page closes its links, its
neighbours hear it and report it after 1.5 s. A browser that is closed says nothing: its neighbours close their lanes
after 15 to 21 s, as after "A link that is lost silently", and in both runs now the end of the 20 s came before a
report. The new layout came after 20.8 and 21.1 s.
In the one run before that was over after 5.4 s, another change of the layout had moved the players.

What reads presence sees a player who does not come back for the 20 s:

- room lists, quick join and matchmaking count the player as there;
- a send with a receipt expects the player and ends `timed-out`. A room unicast without one is lost and
  nobody is told, where `main` refuses it once the close has run. To a player who came back it is written at once;
- the host role moves on only after the 20 s and the game's own reconnect time. A host who comes back keeps the role,
  and before could lose it;
- the lifetime of an empty temporary room counts from the stop, of any other from the end of the 20 s. Tournaments read
  no presence.

## What one bad reporter can do at most

| Reporter                                 | At most                                                                                                                                                                                                                                                                                            |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Lies                                     | Three players at a time, for 150 s each, pass nothing on. Each start and each end of a report gives at most one new layout: three of each in that time. A report of a link that the other end reported before ends early with that one and frees its place, so three more can follow each such end |
| Uses several tabs, or reconnects         | The same three: the places belong to the user                                                                                                                                                                                                                                                      |
| Is in several rooms                      | Three in each room                                                                                                                                                                                                                                                                                 |
| Is itself the broken end                 | The same. Its neighbours report it too, and it loses the role                                                                                                                                                                                                                                      |
| Sends the same report again              | Nothing: the receipt answers it                                                                                                                                                                                                                                                                    |
| Draws a new id each time                 | The same three. Each refused report costs an inbox entry, as every refused command does, and no layout is read for it                                                                                                                                                                              |
| Reports someone who is not its neighbour | No layout change. It costs an inbox entry and the read of two layouts                                                                                                                                                                                                                              |
| Several users together                   | Three players each. They can take the role from all but those who hold the rest, and nobody is left out                                                                                                                                                                                            |
| Reports one player more than once        | It spends its own places. Others can still report that player                                                                                                                                                                                                                                      |
| Two users report the same player         | If plans follow these reports, nobody else can report that player for up to 150 s, only the player itself can report its links. It costs each a place                                                                                                                                              |

**What the design does not prevent:** a reported player receives through one player. If that player withholds the
messages and keeps the connection open, the reported player misses them. A player who passes messages on can do this to
those behind it today, without any report. In a room of up to four players the liar can choose this place: when it has
reported all others, nobody else is left, and all of them hang on the liar itself for 150 s.

## Not known yet

- Both ends of a cut link are healthy, and one loses the role for 150 s. What that costs is not measured.
- Room sizes 8 and 30, mesh and star, a killed server in the final form, two neighbours lost at once and the end of a
  report are not measured. 30 players may be too many for one machine; then the page will say so.
- The simulation covers the planning step only, not the time the reports take.
- `leaseMs` can be configured above 150 s. Then a report can end before the vanished page does.
- Hosted machines are not covered, and neither are opening times over a real network or a relay server.
- Why lanes to a player who lost its server connection for 10 s take 15 s to open later.
- The fault behind the 7.5 s gap of one of the two cut players (slice 5, 3 of 14 runs) is not repaired in the page
  (D1230). One cut link now gives one layout, but any other two layouts within a second can still cause it.
- Why a third of the connections that one page closes take 4 to 14 s to come back ("How long a closed lane takes to come
  back").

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

**The number of players does not change this.** Counted again with the rule for two ends, in rooms of 8 and 15
players, mesh and tree, one run each: 7 rows for each report and 12 for each layout. The second end's report costs its
own 7 rows and two works that change nothing, 2 rows each. In a tree the end gives no layout, so both works for it are
such. In the test with recorded statements a layout took 21 in rooms of 4, 8 and 15, and a work that changes nothing 16.

**The delivery of a layout costs far more, and grows with the room.** These rows are not in the table: 292 to 368 for
a room of 8 and 418 for one of 15, for one new layout. The player who left cost 429 and 618. So the layout that a
second report no longer causes saves some 300 to 400 rows.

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
- **A second report of the same link under a new id, while the first still counts**, takes a place of its own.
  It has its own 150 s, or ends with the other end's report if that one counts. The first one keeps its end. So a page
  that repeats too early only uses up its user's places.
- **A report of the same link by its other end** takes a place of that end's user. It writes the same rows as any
  accepted report. Its work for the start mostly changes nothing. It changes the layout if more users now report that
  player than the other one.
- **The three places are three keys per user and room.** Two servers that both see the last place free write the same
  key, as an insert or over the version of the ended report that both read. One is a conflict, reads again and is
  refused.
- **Who left is not judged by a time.** The row names the stay of both players in the room: the id that the page draws
  for each join and the time the server noted. A heartbeat and the same join sent twice keep both; a reload, another tab
  on the same session and a new join after a lost connection change them. Comparing the time of joining with the time of
  the report was rejected: a player who joined on a server whose clock is ahead would lose a true report without a word.
- **Clocks:** the server's clock sets and judges the end of a report. The database's clock only deletes the row. A
  plan judges the reports at its server's clock or at the time of the stored layout, whichever is later. So a report that
  ended for one layout has ended for the next one too, also on a server whose clock is behind. A new layout is therefore
  never given an earlier time than the one it replaces. A server whose clock is ahead ends a report too early, for all
  servers, by no more than its clock is ahead.
- **A clock that was far ahead does not hold the room back.** Servers whose clocks follow one time source differ by less
  than 10 s. A layout whose time is further ahead than that is judged, and replaced, by the clock of the server that plans. So
  after such a layout a report changes the room at once, and it ends at most 10 s too early. The plan for a player who joins or leaves waits for a layout to be
  1 s old, and not at all when the layout's time is more than 1 s ahead. On `main` it waits until the clocks get there:
  an hour, if the clock was an hour ahead. Two things are as on `main`. A new plan for changed RTTs alone waits until the
  clocks get there or something else changes the layout. And a work that the server with the wrong clock queued for
  later keeps its time.
- **Two small effects of a clock that is behind remain.** When the end of a report changed no layout, such a server can
  count the report again until its own clock passes the end. A layout that it stores in that time keeps the report until
  the room is planned again. And a formation view that it answers can call a layout out of date for that long.
- **The plan's reason:** a new layout says `dead-link` when a report starts, `dead-link-end` when one ends, also when
  others about the same player still count. Both are read from the two layouts: the reported player is now where the
  report wants it, or it had one link and was given others. A reported player that leaves is a `leave` alone. The change is a
  `repair` at the start and an `attach` at the end, unless the whole room is rebuilt.
- **A frozen room:** where only a command moves the layout, or in a frozen stage, a report changes nothing. A layout that
  was planned with a report before the room was frozen keeps it, and the room's status says that the layout is out of
  date (`layoutStale`). In a mesh the first command that plans the room gives the links back, also while the report
  still runs. If it comes more than ten minutes after the report's end, the row is gone, and the player keeps its one link
  until its place in the room changes.
- **Old and new processes:** a process without this code plans a room with reports as if there were none, because no row it
  plans with has changed its shape. It leaves the report rows alone. It cannot read the two works of a report: each fails for
  good at its first try and holds up no other work.
- **The hosted rollout stops every API process before it starts the first new one** (`08-rollout-controller.sh`), so the
  two do not run at once. One gap: the checkout changes before the stop, so a process that crashes in between restarts
  from the new files.
- **A rollback is the same rollout with an older ref, and it keeps the store.** It needs no release in between and nothing
  has to be deleted. This was run on PostgreSQL with the code of `main` itself, after this code had planned the room, in
  a star and in a mesh: with a report in force, with a report that ended while no process ran, and with both works still
  queued. A player then joined. The code of `main` planned the room in all six cases, wrote its row, and the works failed
  at their first try. Three things stay different:
  - The reported player gets the dead link back as soon as the repair chooses it, and stays without its other links
    in a mesh until its place in the room changes. The room is then as on `main` after such a link has died.
  - When this code runs again, it plans with a report that is still in force. When the report has ended meanwhile, it does
    not find out that the older layout has a player with one link because of it: that layout is newer than the end. That
    player gets its links at its next change of place.
  - The code of `main` cannot read the publication of a layout whose plan says `dead-link` or `dead-link-end`, and it is
    kept for 24 hours. As long as the room has one, the admin list of its topology plans fails.
- **No player loses a layout by that rollback.** The publications of a process are read again only by the other processes
  that ran beside it. A process that starts later begins behind the last one, so none of `main`'s reads those that it
  cannot read. A player who connects is sent the stored layout, and `main` can read that. Run with two real API processes of
  this code and then two of `main` on one PostgreSQL, the room's newest layout made for a report: once stopped cleanly and
  four times killed right after that layout was stored, before it was sent. All three players had it 0.3 to 0.4 s
  after they came back, on both processes, and the layout with a fourth player 0.6 to 0.7 s after that one joined.
  After two kills of `main` itself it was 0.3 to 0.5 and 0.6 to 0.7 s.
- **Only a process of `main` that runs beside one of this code would stop** at the first publication it cannot read. It
  tries again every second, logs one warning a minute, and its players miss that process's later layouts until they
  reconnect or another process plans the room. The rollout above stops all processes first, so this is left to the gap it
  names.
- **Session ids** in a report have at most 128 characters, as other identifiers do.

## Slices

Each starts with a failing test, and each is reviewed before the next.

1. This page.
2. **The planning rule**, pure functions: one link for a reported player, the last resort, the return of the role when
   places run out, the kind and the leader.
3. **The report on the server**, done: command, row, places, admission, receipt, with a black-box recipe
   (`api-v1-rtc-dead-link-report`). What it writes is under "What the server writes for a report".
4. **The report in the plan**, done: the work at a report's start and end, the planning read, the fingerprint, the plan's
   reason, and the links that come back. Two servers at once are tested on PostgreSQL. The recipe shows the start from
   outside. The end is tested below the API, because 150 s are too long for a recipe; its new layout was seen once through the real
   server, in the run that was counted above.
5. **The page**, done: the two cases it reports, the repeated report, and both questions, answered above. One link
   closed at both ends for 40 s with 15 players: without the report, two runs, the 5 and 8 players behind it missed
   60 s. With it, 14 runs, when a closed lane still had 1 s: both ends reported after 1.0 s, the new layouts came
   after 1.3 to 1.9 s, and the last missed update was sent after 1.0 to 1.9 s. In 7 of the 14, players who were not
   behind the link also missed an update. One run with the 1.5 s: the report after 1.5 s, the last missed update
   after 1.9 s. All of these were made before the plan followed one end's report of a link only. In 3 of the 14 runs one of
   the two cut players, and nobody else, missed updates until 9 s. There the two reports gave two layouts 0.2 to 0.4 s
   apart, and that player never took the first. The trace of one run shows the rest: a neighbour that it had only in
   the first layout still sends to it for the 7.5 s in which pages also forward by a replaced layout, and names it as
   served. So its real neighbour skips it, while nothing arrives. The fault is in the forwarding, not in the report.
6. **The stopping server**, done: above. Tested with two processes on PostgreSQL, one that survives and none, and with a
   black-box recipe (`api-v1-cluster-subscriber-server-stop`).
7. **The figures**, in the final form and before the merge (D1227), three runs each:
   - recovery times in rooms of 8, 15 and 30 players, tree, and mesh and star where they apply: a link closed at both
     ends, a link lost silently (all packets between two healthy players dropped), a clean stop, a killed server, two
     neighbours lost at once, and a cut that lasts longer than 150 s;
   - the database load of one report: statements, rows, and how the rows are deleted;
   - a lying reporter in a real room;
   - what 150 s without the role costs the two healthy players after a cut link;
   - how often a vanished player moves on before its session is closed, and the places and layouts that takes.

   The simulations again on the finished code. Then the limits page, D1225 and D1227. The entry D1225 must say that the
   trial closed the cut link at both ends.
