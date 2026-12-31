# A few narrow runs with the repaired deadline of a sent message: what they are to show

Written on 2026-12-31, before the repair was published and before any run with it. It judges nothing of D1483, whose verdict stands.

**The fault:** a sent `command` turns `expired` only when its state is read, and the deadline is read on the clock of the connection it left on. When that connection has ended, the `command` never gets an end. In the ten counted runs of "narrow" under A, 126 of the 999 `command`s that the weak player's page sent in the bad time had none.

**The runs:** condition "narrow", way A, so the switches of S and N are off. Two builds of the same `main`, without and with the repair, three runs each in turn: without, with; with, without; without, with. Nothing else runs on the machine. A run is void only by the rules of the trial.

**What is counted:** the weak player's own `command`s offered in the 150 s of bad time, read at the end of the run as before, 30 s after the bad time. Only those whose 30 s have passed at that moment, and only if the page is connected then; a page without a connection keeps the last state, as the repair states.

**What they are to show:**

1. **With the repair no such `command` is without an end.** One is enough to say that the repair does not cover the case; its due time and the ends of the connections around it are then reported.
2. **Without it some are,** about 13 a run by the earlier runs. If none is, the runs show nothing about the repair.
3. **What they read instead:** each state counted, `expired` expected, split by whether everybody had the `command`. An `expired` that everybody had is a wrong last word and is reported as such.
4. **Nothing more is delivered:** `command`s in time, reported for both builds beside the 33.8 to 42.9 % of the counted runs. Three pairs are too few to call a difference, and none is called.

**What they do not show:** anything about N or S, fallback, a page that never comes back, or an application that waits for the end while the page is away.
