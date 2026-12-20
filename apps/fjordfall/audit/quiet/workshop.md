# 4B · One way into the world

A trout originally reached [a workshop](before/390-04-workshop.jpg) with a prominent motion wizard and a competing suggestion to fly. The canvas occupied 72.8% of a 390 × 780 screen. A second failing check measured a 30 px name field after moving Back. It barely showed the first letter.

[Back beside Home](workshop/workshop-320.png) now stays visible. History sits at the upper edge on small phones. Draw, Create 3D, Build and Guide stay in place when opening a category. The first version saved a row by hiding them. Two parked swims then lost their direct route back to paper and category buttons jumped 44 px. Keeping navigation visible costs some height on short phones. **Bring into my world** is the main placement button. **Bring to life** chooses an ability. A suggested flight is under **Moves**, one extra tap. A parked swim still offers its own return. The [Shape panel](shape.md) keeps creative work above measurements.

| Portrait | Short landscape | Wide |
| --- | --- | --- |
| [390](workshop/workshop-390.png) | [568](workshop/workshop-568.png) | [1366](workshop/workshop-1366.png) |

The [workshop check](../../../../tests/playwright/fjordfall/quiet-workshop.spec.ts) verifies the four categories and placement choices and at least 75% canvas on the 390 phone and desktop. The smaller thresholds are 68% at 320 × 568 and 65% at 568 × 320. These bounds include overlays. A landscape WebKit check exposed a fractionally clipped Moves button. Rounding the drawer width resolved it.

## Destinations and words

The [guide](workshop/Field-guide.jpg), [local worlds](workshop/Local-worlds.jpg), [settings](workshop/Settings.jpg) and [map](workshop/Exploration-map.jpg) use full-height views. The [destination journey](../../../../tests/playwright/fjordfall/quiet-destinations.spec.ts) rotates each view and checks focus on return. A guide hidden with its parent toolbar on rotation led us to keep open dialogs mounted and visible.

The guide now puts matching topic names first. It calls the world chooser Worlds and uses the same placement labels as the primary buttons. The challenge follows Moves, Abilities and Keep ability through Bring into my world and Keep here. All 28 combined discovery, help, suggested flight and destination cases passed in touch Chromium and WebKit.

## Protecting the artwork

Try shapes and Polish 3D now live inside Shape. Painted side appears during editing or after a camera change. A 320 × 568 screen leaves 388 px for the closed stage and 196 px above Shape. The buttons stay at least 44 px tall. Seven profiles now precede the optional Try shapes shortcut so the last row fits in the outline preview.

The [framing tests](../../../../tests/playwright/fjordfall/model-framing.spec.ts) measure clear area after subtracting camera controls and inspect actual artwork pixels. Trout, scribble and wings passed at eight sizes. The [keyboard check](../../../../tests/playwright/fjordfall/quiet-keyboard.spec.ts) exercises Back and Escape with larger text and reduced motion. Rotating above the spawn pad correctly blocked Keep. Try nearby air let the maker keep the turned drawing. The combined rerun passed 20 checks.
