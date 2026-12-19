# Building in the world

## Placement baseline · 7ed1f40e75

Isolated production bundle. WebKit touch profiles at 320 × 568 and
390 × 844 and desktop Chromium at 1366 × 768. Scripted runs with reduced
motion, fresh profiles and visible controls. These first probes use the
same trout for different roles, a filled rectangle for the chest and a
boot with attached parts. That keeps geometry fixed while changing
intent. The machine ran at 390 and desktop. Input counts start in Draw
and exclude page setup. Times include screenshots and script waits.

| Intent | What happened |
| --- | --- |
| 04 Bird above a tree | Try the trout → Make 3D → Place in world → Air gave 4 m above the bridge. No chosen tree or flight demonstrated. |
| 06 Car along a road | From Air, Road lowered the body. Rotate left the long axis across the spawn pad and disabled Place. Land recovered, changing the destination. |
| 07 Sunken treasure | In Archipelago, draw a square, Make 3D → Place in world → Water. The reported good spot was at the surface (0, 18.5). Height had a minimum of zero. No way to lower this object into the water. |
| 08 Tight site | After Land → Place, Duplicate was hidden on all three layouts. Shape → Duplicate produced a second preview 2 m away. This proved recovery only, without a third house. |
| 15 Invention | Combined a trout and boot, tried a hinge, placed on Road, selected the attached part and chose Spin. Parts remained editable. Dynamic clearance still needs testing. |

The combined bird, car and copy recovery took 3.2 / 2.8 / 21.0 s at
320 / 390 / desktop. The machine took 4.9 / 46.1 s at 390 / desktop.
The phone canvas measured just 320 × 196 or 390 × 334 before subtracting
the View and Focus controls. At 320 the water command says it worked,
yet the whole chest is above the surface.

![Air over the bridge](before390bird.jpg)
![Road after turning](before320car.jpg)
![Water finding the surface](before320water.jpg)
![Second item preview](before390house.jpg)
![Positioning an invention](before390machine.jpg)
