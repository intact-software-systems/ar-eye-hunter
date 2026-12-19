# Making and revising a creature

## Before · 7ed1f40e75

A frozen production build, fresh profiles, reduced motion, local WebKit
at 320 × 568 and 390 × 844, then desktop Chromium at 1366 × 768.
These probes stop at the first ambiguous step. Timings include navigation,
automation and captures. Three desktop steps exceeded a 3.9 second limit
in the first parallel run. Replayed serially with Metal and a longer wait.

| Row | Goal and attempt | Observation |
| --- | --- | --- |
| 05 | Start a purple creature with a square body. Make 3D → Shape → Shape by touch → tap centre → Pull → Keep edit. | The bump survives. Turning requires finding empty space. The canvas fills 53% and 58% of the phone viewport. No named top or rear view here to check the other side. |
| 09 | From the trout, Place in world → Draw → Make 3D → Place in world. | Back in placement after six actions from a fresh sketch in 3.6 / 3.7 / 3.5 seconds. This control leaves the drawing unchanged. It cannot establish that a tail edit preserves the location. |
| 12 | Try the trout → Make 3D → Place in world → Place → Move. | Blocked after five actions. Move opens a path ability and asks for speed. This does not reposition the object. |
| 13 | Try the trout → Make 3D, then Bring to life and Keep for later for Fly and Drive. Choose Swim. | Ten actions to reach the swimming screen. It asks for water. The screen does not demonstrate the three movements together. |

![Raised patch in the original editor](old320-5face.jpg)
![Back at the placement controls](old320-9return.jpg)
![Move opens the path tool](old320-12move.jpg)
![Trying Swim after wings and wheels](old320-13mix.jpg)
