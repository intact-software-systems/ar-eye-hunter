# Report a dead RTC link

In a larger room, players pass messages on to each other. When a connection between two neighbours in the layout
dies, the server learns of it late, and the players behind it miss messages until it does. This plan makes a page
report a dead neighbour at once. The server then stops using the reported player to pass messages on. The player
stays in the room and keeps receiving.

Ruled by the maintainer on 2026-12-23 (D1225): "Build it for 1.0 (Recommended)". Slices 1, this design, 2, the
planning rule, 3, the report on the server, 4, the report in the plan, 5, the page, and 6, the stopping server, are
done.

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
2. A neighbour in the accepted layout whose lane has not opened 10 s after the layout named it. The last column shows
   why: after a first new layout, a page can be next to another player who is gone, whose lane never opens and so never
   closes. "How long a lane takes to open" gives the measurement.

The page finds both by comparing its accepted layout with the lanes that are open, at every layout, every lane that
opens or closes, every removed connection, and when a time is due. It does not depend on hearing the close, so a
connection that the page drops first is reported too.

It reports nothing for a neighbour the layout dropped, for a connection it closed itself, in a room without rtc, or as a
guest. A page that ends stops its timer before it closes its connections.

The server accepts a report when the sender is the reporter, both sessions are live in the room, and the stored layout
or the one just before it names them as neighbours. The one before it is needed because both ends of a cut link report,
and the first report can already have changed the layout.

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
then. The page reports such a lane after 10 s, which ended the gap after 10.5 s in each of two runs. Why the lanes take
that long is not known; it happens without the report too.

### A page that loses its connection to the server

While a page has no connection to the server, the others close their lanes to it for a good reason. So it watches nothing
then, and when it is back every lane that is not open counts as just named: it has the 10 s to open. The price is that a
link that is really dead is reported up to 10 s after the return instead of after 1 s.

A report sent before the loss may not have arrived. If the link is still dead after the return, the page sends it again
under the same id.

In two real runs, relays with players behind them lost their server connection seven times, for 0.5 to 18 s. No page
reported anything at the drop or at the return. The only reports, two in one run and four in the other, came 33 and 45 s
after a return and were about the slow lanes above.

### What a page does while the link stays dead

The page gets no answer, so it cannot tell a refusal from an acceptance. One rule covers both:

- **As long as the link is dead and the page's layout still names the player as its neighbour, the page reports it again
  under a new id, at the earliest 150 s after its last report of this player**, plus 15 s for the way to the server. The
  message expires after those 15 s, so the earlier report cannot arrive later than that. An accepted report has then
  ended, so one link never holds two places. A place that was taken when the report was refused is free again by then
  too, unless another report of the same user took it.
- **A message that the page only sends again**, because it may not have arrived, keeps its id.

The price: a true report that was refused waits up to 150 s for its next chance. An answer to the page would shorten
that, for one more message with every report.

### A player who vanished is reported by one page after another

A vanished player is hung on someone who did not report it. That lane never opens, so this page reports it after 10 s,
and the player moves on, until the server closes its session.

One real run, 15 players, a relay with 13 players behind it vanished without a word: two of its five neighbours reported
it after 16.6 and 17.7 s, when their lanes had closed, which ended the gap for everyone. Seven more players reported it,
one every 10 s, until its session was closed after 92 s: nine places and nine layouts. Without the report the 13 players
missed 90 s. Nobody sent more than one report, so every user kept two places.

With five of 15 vanished at once: 29 reports and 22 layouts. Nobody who was still there missed an update after 18 s.
Several users had all three places taken.

A simulation of the planning step, 200 rooms a case, with a healthy link cut 60 s after the players vanished, shows how
often neither end of that link had a free place:

| Players, vanished | No rule: tree, mesh | The page keeps one place free: tree, mesh | The server refuses a third report of one player: tree, mesh |
| ----------------- | ------------------- | ----------------------------------------- | ----------------------------------------------------------- |
| 8, 15 or 30, one  | 0, 0 %              | not needed                                | not needed                                                  |
| 8, three          | 92, 100 %           | 0, 0.5 %                                  | 0, 0.5 %                                                    |
| 15, five          | 13.5, 15 %          | 0, 2 %                                    | 2.5, 2 %                                                    |
| 30, ten           | 13, 8 %             | 1, 1 %                                    | 4, 2 %                                                      |

So one vanished player exhausts nothing. A third of the room at once does. The simplest rule on the page would be: do not
report a lane that never opened when two of the user's own reports still count. Its price is in trees: a player hung
behind a vanished one can then not say so. The room was not whole again within 60 s in 1, 14 and 37 of 200 rooms, against
0, 3 and 5 without the rule. The server rule costs less (0, 3 and 2 of 200). Neither is built: which one, or none, is
open.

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

**A third report of the same player is refused** while two of them count, whoever sent them: `already-reported-twice`.
A reported player passes nothing on already, so a third report protects nobody else. A player who vanished is hung on one
page after another until its session is closed, and each of these pages would report it. That fills the places the pages
need when another link dies. In a simulation of the planning step, 200 rooms each, some players vanished and a healthy
link was cut 60 s later. "Cannot report" is the share of rooms where neither end could report that link:

| Players, vanished | Layout | Reports: no limit, limit | Layouts: no limit, limit | Cannot report: no limit, limit |
| ----------------- | ------ | ------------------------ | ------------------------ | ------------------------------ |
| 8, three          | tree   | 15.0, 7.8                | 4.5, 3.3                 | 78.5, 1 %                      |
| 8, three          | mesh   | 15.0, 7.8                | 3.5, 2.6                 | 100, 0 %                       |
| 15, one           | tree   | 10.8, 4.0                | 8.9, 2.6                 | 0, 0 %                         |
| 15, five          | tree   | 23.5, 11.6               | 7.1, 3.6                 | 9, 0 %                         |
| 15, five          | mesh   | 25.4, 11.9               | 6.2, 2.7                 | 18.5, 0 %                      |
| 30, ten           | tree   | 39.0, 21.3               | 5.5, 3.9                 | 9.5, 1 %                       |
| 30, ten           | mesh   | 42.0, 21.8               | 4.8, 2.9                 | 8, 1 %                         |

The price: a player who is still there, whom two others reported, can hang on a link that dies too. The player at the
other end of that link is then refused, but the reported player's own page can report the link and is given another. If
it cannot, as a guest cannot, it waits until one of the two reports ends or the server finds out as today. Two servers
that judge at the same moment can accept a third report. That does no harm, so nothing prevents it.

**What players notice at the end.** In a mesh the player gets links like one that joins, so a few neighbours open a new
connection. In a tree usually nothing: the player keeps its one link, which is what a player that joins a tree gets, and
passes messages on again when a later change gives it a second. A star links everyone again. A tree with a leader is
different: the first plan after the last report can rebuild it around the leader. So one link cut for a moment can cause
a rebuild of the room 150 s later. Players whose neighbours change then open new connections, and messages can be late
while they do. The reshape gate counts this rebuild or holds it back.

**Links come back.** At first a mesh left the player with its one link, and every ended report made the room thinner.
Now the row with the planning inputs also says which reports the stored layout was planned with. A player that is named
there and by no report now is taken out of the old layout before the new one is made from it, so it joins again. Mean of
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

A stopping process used to close each session at once ("Clean close" in `persistence-and-replay.md`), so the players
around it lost their links while it reconnected. It now leaves the connection records and the room presence as a killed
process does ("Ordered stop" there). It writes nothing for them, so there is no new write. A surviving process ends the
sessions that do not come back once the stopped one's lease has lapsed, at most 126 s after the stop.

- **No process survives**, as with one replica or in the hosted rollout: the next process does it, in its first look
  after it started and the lease lapsed. Who returns before that keeps the place. Who returns later was gone from the
  room from then until the return.
- **Who leaves on purpose** while the process serves is removed at once, as before. Who closes the page or logs out
  between the stop and the reconnect is removed with the others at the lapse.

Measured with 15 players in a tree and three API processes, one of them stopped with five players on it, two updates a
second:

| Case                                                | Before                                       | Now                                                |
| --------------------------------------------------- | -------------------------------------------- | -------------------------------------------------- |
| All five come back: missed updates of all players   | 41, 41, 23, the last sent after 1.1 to 1.5 s | 0, 0, 0                                            |
| All five come back: links to them dropped by others | 20, 18, 20                                   | 0, 0, 1 (for a moment, the lane stayed open)       |
| The largest relay does not: missed updates          | 39, 36, the last sent after 1.5 s            | 105, 123 by the players behind it, 17.4 and 14.9 s |
| The largest relay does not: it leaves the room list | after 1.0, 0.7 s                             | after 97, 88 s                                     |

The cost is the last two rows. A player who leaves in the moment of the stop stays in the room list for up to about two
minutes. If others were behind that player, they miss updates until the browsers notice the dead lane, about 17 s, and
the report follows. It is the same after a killed server. Not built, and a question for the maintainer: a stopping
process could give its lease a last, short term, so that the missing players go after about 20 s instead of two minutes.
That is one more write to its own lease row, outside AppInbox like the renewals.

What reads presence sees such a player for as long:

- room lists, quick join and matchmaking count the player as there;
- a send with a receipt expects the player and ends `timed-out`;
- the host role moves on only after the lapse and the game's own reconnect time. A host who comes back keeps the role,
  and before could lose it;
- the lifetime of an empty room starts at the lapse. Tournaments read no presence.

**The watch of a page that reconnects** (finding 7 of the review of slice 5). A page forgets the times of its links at
each reconnect, because its neighbours closed their lanes while it was gone. That stays true when the page loses its own
connection: its server is alive and ends the session at once. It is no longer true after a server's stop or loss: in
the runs above no neighbour closed a lane to a player who came back. So the page should forget less:

- a link that was already dead when the connection was lost keeps its time, and is reported as soon as the server
  answers again. Then drops every 9 s no longer hide it;
- a link whose lane was open at the loss and is closed at the return starts anew with 10 s, as now, because the
  neighbour may have closed it for a good reason.

The time has to be kept by room and neighbour. The page declares its presence again after each reconnect, which is a new
stay, and a new stay is a new link in the page and ends its report on the server.

## What one bad reporter can do at most

| Reporter                                             | At most                                                                                                                                             |
| ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Lies                                                 | Three players at a time, for 150 s each, pass nothing on. At most three starts and three ends of a report in that time, each at most one new layout |
| Uses several tabs, or reconnects                     | The same three: the places belong to the user                                                                                                       |
| Is in several rooms                                  | Three in each room                                                                                                                                  |
| Is itself the broken end                             | The same. Its neighbours report it too, and it loses the role                                                                                       |
| Sends the same report again                          | Nothing: the receipt answers it                                                                                                                     |
| Draws a new id each time                             | The same three. Each refused report costs an inbox entry, as every refused command does, and no layout is read for it                               |
| Reports someone who is not its neighbour             | No layout change. It costs an inbox entry and the read of two layouts                                                                               |
| Several users together                               | Three players each. They can take the role from all but those who hold the rest, and nobody is left out                                             |
| Reports one player twice, alone or with another user | Nobody else can report that player for up to 150 s, only the player itself can report its links. It costs two places                                |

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
- Hosted machines are not covered, and neither are opening times over a real network or a relay server.
- Whether to limit the reports about vanished players ("A player who vanished is reported by one page after another").
- Why lanes to a player who lost its server connection for 10 s take 15 s to open later.
- How to end the 7.5 s gap of one of the two cut players (slice 5, 3 of 14 runs).

## What the server writes for a report

The report travels as an RTT measurement does: a WebSocket message on the topic `rtc-dead-link`, then the AppInbox
command `RTC_DEAD_LINK_REPORT`, then its transaction. The page gets no answer, as for a measurement. The typed result,
accepted or refused with a reason, stays in AppInbox.

| Row                                                               | Written by                                                        | Deleted                                                                      |
| ----------------------------------------------------------------- | ----------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `runtime_state_store`, namespace `rtc-topology:dead-link-reports` | The AppInbox transaction, only for an accepted report             | After 150 s, by the runtime-state expiry worker, which runs every 60 seconds |
| `resource_inbox`, one row for the command                         | AppInbox itself: queued, claimed, and finished in the transaction | After the finished retention, by the queue's expiry sweep                    |
| `resource_inbox_results`, one row with the typed result           | The AppInbox transaction                                          | With the same retention, by the same sweep                                   |
| `resource_inbox`, two rows of `app-outbox.rtc-topology`           | The AppInbox transaction, only for an accepted report             | After the finished retention, by the queue's expiry sweep                    |

The first row is the only new kind. It needs no table and no migration. The two works are for the report's start, due at
once, and for its end, due 150 s later. Everything that a report writes, these works included, is in its AppInbox
transaction. The works then run as every topology work does.

**Statements of one report**, counted on PostgreSQL. The queue reader's empty rounds are not counted.

| Statement                                                                                | Accepted | Not live, reported twice, or no free place | Not a neighbour |
| ---------------------------------------------------------------------------------------- | -------- | ------------------------------------------ | --------------- |
| Queue it: read the session, insert the command                                           | 2        | 2                                          | 2               |
| Claim it: one update                                                                     | 1        | 1                                          | 1               |
| Read the session, the room and its reports                                               | 3        | 3                                          | 3               |
| Read the stored layout                                                                   | 1        | -                                          | 1               |
| Read the layout before it, when the stored one does not name the pair                    | 0 or 1   | -                                          | 1               |
| One transaction: the row and the two works if accepted, the finished command, the result | 4        | 2                                          | 2               |
| **Together**                                                                             | 11 or 12 | 8                                          | 10              |

**When two servers take the last place at once**, the loser's insert changes nothing and its transaction ends. One update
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

A plan also reads the row with the planning inputs before the room. It writes that row with every layout, and when the
layout stays but the inputs have changed, and only over the version it read. Without that, a server that had read the
room before the report could write after the server that planned with it. The end of the report would then find nothing
to end, or a layout with the dead link would stay.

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
  for the limit of two and for the user's places.
- **The layout just before the stored one** is not kept as such: the stored row is replaced. It is read from the
  publication of that version, which is kept for 24 hours, and only when the stored layout does not name the pair. A
  layout that was stored without being published is not found, and then the report is refused.
- **The receipt** is the result AppInbox keeps: at least one hour, 24 hours by default.
- **A second report of the same link under a new id, while the first still counts**, takes a place of its own, with
  its own 150 s, and the first one keeps its end. A third is refused. So a page that repeats too early uses up its
  user's places and stops others from reporting that player.
- **The three places are three keys per user and room.** Two servers that both see the last place free insert the same
  key. One is a conflict, reads again and is refused.
- **Who left is not judged by a time.** The row names the stay of both players in the room: the id that the page draws
  for each join and the time the server noted. A heartbeat and the same join sent twice keep both; a reload, another tab
  on the same session and a new join after a lost connection change them. Comparing the time of joining with the time of
  the report was rejected: a player who joined on a server whose clock is ahead would lose a true report without a word.
- **Clocks:** as for the RTT rows, the server's clock sets and judges the end of a report and the database's clock frees
  its row, so a server that is ahead tries a report for a place that has just ended again until the database agrees. A
  plan judges the reports at its server's clock or at the time of the stored layout, whichever is later. So a report that
  ended for one layout has ended for the next one too, also on a server whose clock is behind. A server whose clock is
  ahead ends a report too early, for all servers, by no more than its clock is ahead.
- **Two small effects of a clock that is behind remain.** When the end of a report changed no layout, such a server can
  count the report again until its own clock passes the end. A layout that it stores in that time keeps the report until
  the room is planned again. And a formation view that it answers can call a layout out of date for that long.
- **The plan's reason:** a new layout says `dead-link` when a report starts, `dead-link-end` when one ends, also when
  others about the same player still count. A reported player that leaves is a `leave` alone. The change is a
  `repair` at the start and an `attach` at the end, unless the whole room is rebuilt.
- **A frozen room:** where only a command moves the layout, or in a frozen stage, a report changes nothing. A layout that
  was planned with a report before the room was frozen keeps it, and the room's status says that the layout is out of
  date (`layoutStale`). The next command gives the links back.
- **Old and new processes together:** a process without this code cannot read the two works of a report or, while a report
  counts, the row with the planning inputs. It tries each work up to 20 times, about five minutes, and then the work has
  failed for good, unless a new process takes one of the tries. Until the reports have ended it cannot plan that room
  either. So no page may send a report before every server process has this code: the server part goes out one release
  before the pages report. D1140 rules the same order, readers first, for another row. The rows of a room without a report
  are the same as before.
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
5. **The page**, done: the two cases it reports, the repeated report, and both questions, answered above. One link cut
   for 40 s with 15 players: without the report, two runs, the 5 and 8 players behind it missed 60 s. With it, 14 runs,
   both ends reported after 1.0 s, the new layouts came after 1.3 to 1.9 s, and the last missed update was sent after
   1.0 to 1.9 s. In 3 of the 14 runs one of the two cut players, and nobody else, missed updates until 9 s. There the
   two reports gave two layouts 0.2 to 0.4 s apart, and that player never took the first. The trace of one run shows the
   rest: a neighbour that it had only in the first layout still sends to it for the 7.5 s in which pages also forward by
   a replaced layout, and names it as served. So its real neighbour skips it, while nothing arrives. The fault is in the
   forwarding, not in the report.
6. **The stopping server**, done: above. Tested with two processes on PostgreSQL, one that survives and none, and with a
   black-box recipe (`api-v1-cluster-subscriber-server-stop`). What a page should keep over a reconnect is decided above
   and not built.
7. **The figures**, in the final form and before the merge (D1227), three runs each:
   - recovery times in rooms of 8, 15 and 30 players, tree, and mesh and star where they apply: a cut link, a clean stop,
     a killed server, two neighbours lost at once, and a cut that lasts longer than 150 s;
   - the database load of one report: statements, rows, and how the rows are deleted;
   - a lying reporter in a real room;
   - what 150 s without the role costs the two healthy players after a cut link;
   - how often a vanished player moves on before its session is closed, and the places and layouts that takes.

   The simulations again on the finished code. Then the limits page, D1225 and D1227.
