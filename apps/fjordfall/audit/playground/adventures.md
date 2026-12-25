# Adventures on the village path

## 5A–D · Discover by walking

Choose Little Fjord Village. Start down the basket path. The flooded
street asks for a dry arrival near the market. Walk around, fly, ride or
build. The owl by the spruce needs a rescue at branch height followed by
a dry landing. Follow tracks towards the falls and bring the hare to the
workshop. A bell, tune or signal can wake the giant. Play menu → Village
hints offers clues. The drawings remain editable. Reset starts the
encounters over. They run only in solo free play.

Five initial simulation checks failed on missing encounters. Review
moved the tree crown up to meet the owl and the giant back from the
edge of the portrait view. It also exposed two problems with movement.
Arrival now works after a detour from the near bank. Held animals stay
under the carrier's control. Two more failing cases separated the
giant's actual awakening from simply lighting its drawing and prevented
a broken market accepting arrivals.

Eight simulation checks passed. The tests place actors at known heights
and positions, including a vehicle over water, a lowered owl and a
return from above the falls. They check recognition of the result.
They do not demonstrate piloting a particular crane through the entire
rescue. The WebKit route reached the flooded street on foot and returned
to Home. The first test used the visible word Home as the accessible
name and was corrected to Home screen.

## 5E–F · Invite someone into a copy

After repairing the crossing, open Games → Open adventures → Village
celebration. Carry a song from the basket path or a sunrise from the
workshop to the market. Choose another cast or ending, rehearse, return
to Edit and save a challenge copy. Share that project with Play together.
Use the existing reviewed contribution flow in Build together for parts.
Guests do not change a private original by visiting.

The first replay stopped at the missing celebration action. The first
copy check looked for an exact project title, which also includes an
object count. The corrected WebKit run exported both worlds. They had
different IDs and identical objects. Only the copy had the festival goal.
This test ran alongside reopening a repaired crossing, keeping and undoing
market stalls offline and inviting Pip to the café. All five passed.

## Shared concert · follow the player across the deck

[Little Fjord Village, editor, visitor's approach and shared win](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/playground/concert.jpg)

The first host attempt exceeded the 12.5 s control wait. With more time
to join, a visitor picked up Song and stopped before the market.
A simulation holding forward stopped at z = 2.33. Pip had a route but
the player treated the entire plank as a wall.

Reuse the verified span for walking. Check neighbouring strips once when
loading, then check whether the deck has moved or opened before each step.
Use the real length for the approaches. Review added guards for occupancy,
a walker standing on top during a lift, and an open span. An open bridge
test first allowed a walk into the gap. After the guard, all 19 crossing,
use and encounter checks passed. An independent simulation walked 2 m
and 2.4 m decks at five lateral positions each and stopped beyond the edge.

The Chromium visitor then walked to the market and both screens showed
the shared win. The host and visitor left and the original exported
without a game. This used two browsers, a local in-memory server and a
390 × 844 touch viewport with keyboard movement. The run took 17.8 s.
