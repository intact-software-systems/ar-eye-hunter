# Report a dead RTC link

In a larger room, players pass messages on to each other. When a connection between two neighbours in the layout
dies, the server learns of it late, and the players behind it miss messages until it does. This plan makes a page
report a dead neighbour at once. The server then stops using the reported player to pass messages on. The player
stays in the room and keeps receiving.

Ruled by the maintainer on 2026-12-23 (D1225): "Build it for 1.0 (Recommended)". Slices 1, this design, and 2, the
planning rule, are done. Nothing makes a report yet, so no room is planned differently.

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
row. RTT measurements keep their own row and their own count, so finding 2 above cannot happen.

This is a new kind of row. It is written in the AppInbox transaction like every other mutation, so nothing leaves
AppInbox. The ruling's question said "there is no new kind of database write", which was true of the trial and is not
true of this design.

The command's identity is the room, the reporter, the reported player and the layout version the page saw. Its receipt
outlives the report, so a late copy of the same command cannot start the time again.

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

### Which links a page reports

1. A lane to a neighbour that closed, or an open connection that was removed, and that stayed so for a second.
2. A neighbour in the accepted layout whose lane has not opened within a set time. The last column shows why: after a
   first new layout, a page can be next to another player who is gone, whose lane never opens and so never closes. The
   time is chosen in slice 5 from measured opening times.

The server accepts a report when the sender is the reporter, both sessions are live in the room, and the stored layout
or the one just before it names them as neighbours. The one before it is needed because both ends of a cut link report,
and the first report can already have changed the layout.

### What the server does with it

The planner plans without the reported players and then hangs each on one player with a free place: first on one of its
neighbours that did not report it and belongs to another user than the reporter, otherwise on any other player that did
not report it, another user than the reporter before one of its other tabs. Reported players receive and send through
that one player and pass nothing on.

- **Nobody is left out for lack of a place.** When places run out, reported players get their role back, the oldest
  report first, and the plan is made again. Which places are free depends on the layout a plan starts from, so such a
  plan is repeated on its own result until that stands; otherwise an unchanged room would get another layout later.
- **The kind of layout** follows the full number of players, so a report cannot turn a tree of five into a star. The
  leader stays the leader when reported: the tree is rooted at the player it hangs on.
- **It does not wait for the reshape gate.** The gate holds back complete rebuilds, and a report changes part of the
  layout, like a player who leaves. As with players who leave, more than two at once, and more than a quarter of the
  room, are a rebuild when the gate is open; when it is closed the layout is still changed in place.
- **The tree is not re-rooted while a report counts.** The repair can leave the leader deeper than a new tree would. In
  a plan with no member change today's rule would then rebuild the tree, though nothing had changed. The price: a
  leader appointed while a report counts can wait for its new tree until the reports end.
- **It is automatic work.** In a room whose application moves the layout only on command, or in a frozen stage, a
  report changes nothing, and the players behind a dead link wait as long as today. Counting it as commanded, as a
  drain is, would let one page move a layout that the application holds still.

### A report counts for 150 seconds

It counts from acceptance until 150 s have passed or either session is gone. A page that vanished with its server is
closed by another server after about 126 s, so the report outlasts it. A heartbeat does not end it, and no page clock is
compared with another. Both the start and the end plan the room again: the acceptance writes the work for the end in the
same transaction, and the reports in force are part of the fingerprint that lets unchanged rooms skip planning.

The end changes little. In a tree or a mesh the player keeps its one link, and passes messages on again once a later
change gives it a second. A star links everyone again. In a tree with a leader, the first plan without reports can owe
the leader a new root, as the plan after a leave does today; that is a rebuild, and the reshape gate counts or holds it.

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
| Reports someone who is not its neighbour | No layout change. It still costs an inbox entry, as every refused command does                                                                      |
| Several users together                   | Three players each. They can take the role from all but those who hold the rest, and nobody is left out                                             |

**What the design does not prevent:** a reported player receives through one player. If that player withholds the
messages and keeps the connection open, the reported player misses them. A player who passes messages on can do this to
those behind it today, without any report.

## Not known yet

- Both ends of a cut link are healthy, and both can lose the role for 150 s.
- Room sizes 8 and 30, mesh and star, a killed server in the final form, two neighbours lost at once and the end of a
  report are not measured. 30 players may be too many for one machine; then the page will say so.
- The simulation covers the planning step only, not the time the reports take.
- `leaseMs` can be configured above 150 s. Then a report can end before the vanished page does.
- Hosted machines are not covered.

## Slices

Each starts with a failing test, and each is reviewed before the next.

1. This page.
2. **The planning rule**, pure functions: receive only, the choice of the one neighbour, the return of the role when
   places run out, the kind and the leader.
3. **The report on the server:** command, row, places, admission, receipt, with a black-box recipe.
4. **The report in the plan:** the planning read, the fingerprint, and the work at a report's start and end. The plan
   record too: today it would call a report's start an `attach` without a cause.
5. **The page:** the two cases it reports.
6. **The stopping server.** After slice 5, because it relies on the reports.
7. **The figures:** cut link, clean stop, killed server, two neighbours lost at once, and a cut that outlasts the
   report; three runs each with 8, 15 and 30 players, tree, and mesh and star where they apply. The simulations again on
   the finished code. Then the limits page and D1225.
