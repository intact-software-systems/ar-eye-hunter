# 4B · One way into the world

A trout originally reached [a workshop](before/390-04-workshop.jpg) with a prominent motion wizard and a competing suggestion to fly. The canvas occupied 72.8% of a 390 × 780 screen. A second failing check measured a 30 px name field after moving Back. It barely showed the first letter.

[Back beside Home](workshop/workshop-320.png) now stays visible. History sits at the upper edge on small phones. In portrait **More tools** exposes extra navigation along with the active category. **Bring into my world** is the main placement button. **Bring to life** chooses an ability. A suggested flight is under **Moves**, one extra tap. A parked swim still offers its own return. The [Shape panel](shape.md) keeps creative work above measurements.

| Portrait | Short landscape | Wide |
| --- | --- | --- |
| [390](workshop/workshop-390.png) | [568](workshop/workshop-568.png) | [1366](workshop/workshop-1366.png) |

The [workshop check](../../../../tests/playwright/fjordfall/quiet-workshop.spec.ts) verifies the four categories and placement choices and at least 75% canvas on the 390 phone and desktop. The smaller thresholds are 70% at 320 × 568 and 65% at 568 × 320. These bounds include overlays. A landscape WebKit check exposed a fractionally clipped Moves button. Rounding the drawer width resolved it.

## Destinations and words

The [guide](workshop/Field-guide.jpg), [local worlds](workshop/Local-worlds.jpg), [settings](workshop/Settings.jpg) and [map](workshop/Exploration-map.jpg) use full-height views. The [destination journey](../../../../tests/playwright/fjordfall/quiet-destinations.spec.ts) rotates each view and checks focus on return. A guide hidden with its parent toolbar on rotation led us to keep open dialogs mounted and visible.

The guide now puts matching topic names first. It calls the world chooser Worlds and uses the same placement labels as the primary buttons. The challenge follows Moves, Abilities and Keep ability through Bring into my world and Keep here. All 28 combined discovery, help, suggested flight and destination cases passed in touch Chromium and WebKit. The separate model framing suite still needs work on edge overlays.
