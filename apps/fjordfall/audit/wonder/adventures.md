# A Thousand Ways to Adventure

## 4A–B · Escort an individual or a group

From an empty drawing choose **Build → Games → Open adventures**.
Rehearse **The Floating Village**. Walk straight through the villager to
the striped lift. It takes the villager up to the house. Try the stairs
on the right or fly the dragon on the left instead. **The Great Migration**
asks for two separate trips. Take the hare and fawn in either order around
the water or keep the adventure and paint a crossing in Build.

In a populated scene choose three distinct drawings for the roles. Use
small, stationary, passable markers and rehearse the route. Return to
Build to adjust. A role is a drawing ID. A nearby passenger follows its
escort visibly until home or handoff. The lift follows a direct route.
It needs a clear line chosen by the maker. This uses the host's adventure
simulation, with one active escort at a time. The session remembers each
arrival and a fresh run starts empty. Free play releases the role bindings.

The first tests reached the target with no victory. Six tests then passed,
including a real terrain walk to the lift, three arrival methods at the
session boundary, empty arrivals and distinct identities. Review added a
failing disconnect case. The passenger returns to its start when the escort
leaves, and losing the passenger during the lift stops delivery. WebKit on
an emulated phone first lacked Open adventures, then walked a villager to
the lift, won and exported an unplayed course. App type checking passed.

## 4C–D · Choose a consequence

Choose **The Sleeping Mountain**. Name the two endings. Walk through the
note ahead or the sun on the right, then approach the giant. Only one
branch counts per run. In **The Last Firefly**, reach the insect, lantern
and house in order. It flies between perches. Duplicate or missing roles
block rehearsal. Walk each route to test the physical clearance.

Rehearsal can win, but only **Keep adventure** followed by a real solo
visit offers **Keep ending**. That creates a separate editable world. The
giant carries the chosen ending in its name and the chosen marker glows.
The firefly trail uses glowing paint at the three original positions to
keep the return trip and avoid overlapping drawings. No quest state or
changes to the original survive.

Three new tests failed before adding the two choices and daylight path.
All nine focused tests passed. Review checked that the path stays visible
on the new copy. Both phone WebKit journeys passed. The second verified
a song ending through rehearsal, real play and export.

## 4E–F · Play together and make another ending

In **The Impossible Railway**, step onto the striped rail to raise it,
then approach the crane. Watch the freight rise to the boom and descend
to the new track. One player can do both jobs, or let a second player
take over. As with the lift this is a scripted transport within the
adventure. Keep a clear route for the cargo. The host advances these
steps once, with spectator input excluded by the existing roster.

After **Keep adventure**, use **Worlds → Together → Host**. Check the
adventure title and cast. Share only with trusted guests. **Play together**
allows a guest to join the game. They can leave the original here or choose
**Save local copy** and edit that world separately. For a different ending,
choose **The Festival of Dragons**, cast a dragon and write its responses to
song and sunrise. Keep the game and play it again.

Three new outcome tests first failed, and the two-client test stopped
at the missing railway. Review caught a stationary piece of track.
A failing altitude check now protects the construction step. A second
review prompted a warning when the first choice at spawn could lock
out the other branch. All 209 game tests passed, including walking the
stairs on the actual terrain and handing over the railway after departure.
All three WebKit journeys passed including the offline daylight trail.
Two Chromium clients on local services left, rejoined, completed the
delivery and changed a local ending. Both original exports stayed intact.
The reconnect happened before the browser run's delivery. The mid-job
handover was tested separately in simulation.
