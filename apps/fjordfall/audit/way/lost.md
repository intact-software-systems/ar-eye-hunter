# Lost player · What survived a reload?

**Both the unfinished line and the placed trout returned.** The fish card labelled “Placed · Archipelago” opened the unfinished line. One more tap on Play revealed the fish. This gives a concrete example of the [P1 finding about locating a copy](challenge.md#what-to-address-first).

## Scripted replay

This was an independent check of the [Lost player route](challenge.md#lost-player--visible-completion-on-phone) in a new anonymous session. It adds no discovery attempt. The [baseline build](README.md#reproduction-boundaries) ran locally on port 8701 in Chromium 158.0.8127.18 with a 390 × 844 portrait viewport, default settings and network available. Controls used emulated touch. The pencil stroke used a mouse drag. Screenshots followed each action by about a second.

1. Create → Try the trout → Make 3D → Bring to life → Swim → Choose world → Archipelago → Keep here. Open Edit world → Edit creation → Shape → Shape by touch.
2. Cancel → Play showed [the trout in the water](lost/play.png). Open Home → My library, close it and choose Create → Draw new.
3. Drag the orange pencil from (74, 302) to (268, 423). [The line appeared](lost/line.png) with Saved. Home → My library showed [one draft with the fish thumbnail](lost/library2.png).
4. Reload the tab with the library open. [Home returned](lost/reload.png) with the line on Continue and a trout on each of two world cards.

| Check after reload | Result |
| --- | --- |
| Continue | [Draw reopened with the orange line](lost/continue.png). |
| Home → Placed · Archipelago | [Draw reopened again](lost/archipelago.png). Both reopened screens matched the pre-reload line screenshot byte for byte. |
| Play → Follow fish | [Play showed the fish controls](lost/replay.png). [Follow fish centred the trout](lost/follow.png). |
| Become fish | [Dive and Rise appeared in Archipelago](lost/swim.png). |

No one added another fish or placed a library copy during recovery. This verifies one same-tab reload with an unfinished drawing and one placed fish. It leaves browser restart, interrupted writes and the separate On paper · Fjordfall card untested.
