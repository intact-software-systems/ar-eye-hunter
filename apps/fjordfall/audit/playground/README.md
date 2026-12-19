# Fjordfall Playability Challenge

[Plan and acceptance cases](../../../../plans/active/fjordfall-the-living-playground.md) ·
[Earlier control journeys](../playing/journeys.md)

## Control runs before changes · e8934318a9

Production bundles served locally. The first five frames are WebKit at
320 × 568 with reduced motion and Low detail, including a turn to 844 × 390.
Repeated at 390 × 844. The last three are Chromium touch with keyboard
travel, host and visitor mill views and the car in motion. Screenshots
include only team drawings. Wall times include startup, automation and
earlier screenshots. Recording cost was not isolated.

![Action menu, touch edit, rotation, offline family, home, mill from both sides and moving car](controls.jpg)

| Intent in order | Observed response and recovery | Input and time at 390 / 320 |
| --- | --- | --- |
| Draw a boot and give it a home | Round roof still selected on offline reload. Opened the house to check the paint. | Enter world → My companion → Decorate house, three taps after reload. 6.1 / 6.6 s from launch. |
| Keep a flying trout called Cloud | Worlds → My library shows two similar thumbnails. Fly distinguishes the copy. Opened the first and verified both names by export. | Two taps from offline Home to the family, 5.2 / 4.2 s from launch. |
| Pull a trout tip in Play | X opens Guide and Edit. Followed Edit creation → Shape → Shape by touch and turned the phone. The preview survived. | One key and three taps to reach the tool. Menu at 3.2 / 2.8 s, tool at 3.6 / 3.0 s. |
| Show the dragon motor to a visitor | Joined and left the workshop, returned to the original. The visitor can see the wheel but loses most of the dragon at left. | Chromium replay 18.7 s including waits. |
| Bring the bird, car and visitor through the day | Drove, flew, landed, boarded the cabin and finished solo. First guest attempt timed out waiting for Together won while holding W. | 25 s assertion limit. Keep this failure in the comparison. |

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
