# Fjordfall Playability Challenge

[Plan and acceptance cases](https://github.com/intact-software-systems/ar-eye-hunter/blob/b51a445f1fe4d0160b5f6d7fb20aaea168ef9586/plans/active/fjordfall-the-living-playground.md) ·
[Earlier control journeys](../playing/journeys.md)

## Control runs before changes · e8934318a9

Production bundles served locally. The first five frames are WebKit at
320 × 568 with reduced motion and Low detail, including a turn to 844 × 390.
Repeated at 390 × 844. The last three are Chromium touch with keyboard
travel, host and visitor mill views and the car in motion. Screenshots
include only team drawings. Wall times include startup, automation and
earlier screenshots. Recording cost was not isolated.

[Action menu, touch edit, rotation, offline family, home, mill from both sides and moving car](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/playground/controls.jpg)

| Intent in order                                 | Observed response and recovery                                                                                                    | Input and time at 390 / 320                                                                    |
| ----------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Draw a boot and give it a home                  | Round roof still selected on offline reload. Opened the house to check the paint.                                                 | Enter world → My companion → Decorate house, three taps after reload. 6.1 / 6.6 s from launch. |
| Keep a flying trout called Cloud                | Worlds → My library shows two similar thumbnails. Fly distinguishes the copy. Opened the first and verified both names by export. | Two taps from offline Home to the family, 5.2 / 4.2 s from launch.                             |
| Pull a trout tip in Play                        | X opens Guide and Edit. Followed Edit creation → Shape → Shape by touch and turned the phone. The preview survived.               | One key and three taps to reach the tool. Menu at 3.2 / 2.8 s, tool at 3.6 / 3.0 s.            |
| Show the dragon motor to a visitor              | Joined and left the workshop, returned to the original. The visitor can see the wheel but loses most of the dragon at left.       | Chromium replay 18.7 s including waits.                                                        |
| Bring the bird, car and visitor through the day | Drove, flew, landed, boarded the cabin and finished solo. First guest attempt timed out waiting for Together won while holding W. | 25 s assertion limit. Keep this failure in the comparison.                                     |

Reviewer judgment. The family labels and persistent house feel reassuring.
The trout menu requires knowing that Edit leads out of Play to a second
Shape choice. Prioritise a direct action with a safe exit, then a readable
crossing that shows both banks. Preserve the view of the maker's work when
framing another actor.

These are scripted routes with known controls. They establish feasibility
and expose failures. Unaided discovery, voluntary second uses, physical
device performance and the five-person [field trial](../worth-showing/field-trial.md)
remain unknown. Offline checks used reload in the same browser profile.

## Challenge evidence

- [Twenty drawings, angle comparisons, reviews and saved inputs](drawings.md)
- [Working harbour and five invention attempts](village.md)
- [Destination inventory and route replays](destinations.md)

A second guest attempt hit the same 25 s timeout. Bringing the moving page
to the foreground and waiting an additional 1.2 s before holding W completed
both wins and the return in 46.0 s. This changed two conditions together.
The failure remains unexplained. Keep checking readiness and focus on later runs.

## What changed after the challenge

Start in **Choose world → Little Fjord Village**. The project is editable.
To see the world answer a drawing, open Quick build → Village, try a
crossing, and step back. Try the same walk with residents hidden.

| Question                                      | Change and observed result                                                                                                                                       | Evidence                                                                                                                                                                                             |
| --------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Can I reach the ear I want to pull?           | Tap the drawing or press X, choose Shape, drag and keep. The former Edit route still works. A failed placement beside the workshop led to a clear first preview. | [Hands](hands.md), [crooked ear](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/playground/ear.jpg)                     |
| Can I see why the crossing works?             | Pip waits for a supported path, delivers and leaves the maker to decide about stalls. The boat passes under a raised golden fish.                                | [Market](village.md), [22-second recording](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/playground/fish-bridge.webm) |
| Can I see what my invention does?             | The second player could see the mill wheel but lost most of the motor. A second camera adjustment kept both wings in view.                                       | [View](workshop-view.md), [shore](shore.md), [windows](windows.md), [weight](weight.md), [motion and Blender](motion.md)                                                                             |
| Can a companion start something I can ignore? | A familiar toy prompts an invitation. Wave or Celebrate can start a lesson. Skipping leaves the trick book alone.                                                | [Friends](friends.md)                                                                                                                                                                                |
| Can I share a result and keep my world?       | A visitor carried Song to the market. Both screens reported success. After leaving, the original had no game attached.                                           | [Adventures](adventures.md), [decision FJ168](../../../../docs/decisions/fjordfall/fj168.md#fj168)                                                                                                   |

[Before and after the visitor camera correction, sidestep, guest win and home](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/playground/return.jpg)

The two repeat passes each covered 120 drawing and angle cases, 98
destination attempts and the five invention and harbour comparisons.
A completed script can include a failed idea and recovery. Read the
individual rows for those distinctions. The six WebKit return and editing
controls passed again at both sizes. During integration the room control
wait of 12.5 seconds expired on three host attempts. With a longer
readiness allowance, the dragon and bird/car journeys passed twice.
The last runs took 22.1 and 40.4 seconds. The latter included the
guest win, leaving, restoring the home and rotating the phone view.
The reviewed part contribution and the separate guest reunion also
passed in two browser sessions.

The final day combines matched runs across fresh profiles. The ear,
golden fish, room, and offline family checks each have separate evidence.
We have no observation of a single first-time player joining those steps.
The room cases used a local server. Real network delays, cold physical
devices and spontaneous player choices still need field observation.

## Final checks

All 2,618 Fjordfall tests in 332 files passed. The app build and maintained
test typecheck passed. The build still warns about large chunks. Six
first-visit checks passed across WebKit and touch Chromium. Both measured
**1,944,212 gzip response bytes** through offline installation, leaving
55,788 bytes under the 2 MB target. These are local server response bodies,
excluding headers and the audit media in this directory.

The last [airborne recovery](drawings.md) runs exposed two misleading
directions. Horizontal proximity alone reported arrival under a flyer.
Using the camera height then placed a nearby object below a walker on
level ground. The guide now follows live feet while walking. A regression
test caught a change to the saved Rainbow Crossing return view, so the
guide reads position separately. All twelve touch map checks passed.
The [offline meeting](friends.md) also survived reload and could be cleared.
