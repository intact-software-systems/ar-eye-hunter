# 7A and 7B · Build around the selected creation

## 7A · Find by intention

The [original toolbox](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/quiet/build/before-toolbox.jpg) put Objects and Landscape
beside Games. The first phone check could find neither My creations nor a
route labelled Bring to life. Movement was behind selecting an object and
recognising Abilities.

[The revised toolbox](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/quiet/build/phone-toolbox.jpg) keeps two rows of three.
My creations, Nature and Games choose what to edit. Bring to life, Machines
and Rules choose what to make it do. Build is already the selected workspace.
A second Build button would repeat that choice. Draw and Landmarks stay beside
the object count for adding a creation or a decoration.

Nature opens terrain and, once terrain exists, Weather & light. Bring to life
puts creations with existing actions first, lists their actions and opens the
same ability editor as an ordinary selection. It points to Play → My companion
→ Decorate house. A home still belongs to the companion in Play. Deselect
returns focus to the chosen entry. Keyboard selection starts on Reposition,
the same first action as Edit tools after placement.

Review caught an old instruction to open Landscape. Searching for Nature
returned no Island activity. [The corrected guide](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/quiet/build/phone-island.png)
and the live Island hint share the route through Nature and Coordinates.
The tour also names Shape before Polish 3D. Desktop and phone checks
reproduced both missing routes and then followed the updated instructions.

## 7B · Work on one machine

[Before](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/quiet/build/before-machine.jpg), the selected delivery line offered four
tabs. The check for a direct Rules action failed. Finding its rules involved
leaving the machine list or opening the full abilities editor.

[Phone](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/quiet/build/phone-machine.jpg) and [desktop](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/quiet/build/desktop-machine.jpg)
now put Rules beside Animate when working from Machines or Rules. Keep the
same selected invention while changing parts, fitting a motor, wiring a switch
or tracing a signal. Ordinary editing retains four tabs. Shape keeps surface
effects available and shares the existing Advanced disclosure for measurements,
properties, physics and autonomous behaviour. Remember Advanced belongs to
Build independently of the workshop and placement.

[The browser checks](../../../../tests/playwright/fjordfall/quiet-build.spec.ts)
open the delivery line, switch between movement and rules, change its light
colour, run the machine, observe the parcel move and return to [Play](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/quiet/build/phone-feedback.png).
The trial status and inspector are gone. The game can still announce a moving
parcel. Both checks passed on desktop Chromium and emulated iPhone WebKit.
Before images use touch Chromium at the same 390 × 844 viewport.

On review, [Conveying Parcel](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/quiet/build/phone-play.jpg) appeared near the
middle of the view. Its text began at y 496 on the 844 px phone. The
updated position leaves the middle half clear on phone and desktop.
The message uses the space below the toolbar when available. Directions,
objectives, swimming controls and trial instructions keep their space.

The production build passed with its chunk warning. Focused desktop checks
covered Build choices, terrain, machines, cargo and two desktop interactions.
Eighteen passed initially. Four old journeys needed their steps updated for
Reposition focus, the placement Advanced disclosure, the arrival Edit tools
button and a second independent status message. All four then passed.
These checks establish available routes. They do not establish unaided
discovery or physical phone ergonomics.

## Keyboard regression during placement

[Before](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/quiet/build/keyboard-before.png), reducing the visual viewport from
320 × 568 to 320 × 320 left no space for the camera controls. They sat
over Shrink tools. The X field and Keep here still received taps. A portrait
minimum of 64 pixels for the placement stage reserves room for the camera
row while the tray scrolls. [After](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/quiet/build/keyboard-after.png), the same
three controls receive taps and focus stays in the field as the keyboard
closes. The existing expanded tray and precision journeys both passed in
touch Chromium and emulated iPhone WebKit.
