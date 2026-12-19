# Fjordfall · Can I still see what I made?

[New follow-up · The Creation Challenge and A Day in Fjordfall](challenge/README.md) covers 24 drawings and a continuous play session. The original audit below describes an earlier build.

**Visual and play audit · [PR 1181](https://github.com/intact-software-systems/ar-eye-hunter/pull/1181) · game revision `002c809f30`**

[Navigation and discoverability audit after the Home button](navigation/README.md) · Phone routes, screenshots and priorities.

[See what changed after the audit, with new play captures and reproduction steps.](changes/README.md)

Blueberry tells the story in three frames. The spout, eye and flipper give this whale its personality. Press Swim now and almost everything disappears. Press Follow fish and the character returns, just as the game takes over steering.

| On paper | While I steer | When I follow |
| --- | --- | --- |
| [![Whale drawn in blue with a white water jet](creations/06-whale-a.jpg)](creations/06-whale-a.jpg) | [![Narrow blue edge between two wakes](creations/06-whale-play.jpg)](creations/06-whale-play.jpg) | [![Eye, flipper and spout visible from the side](creations/06-whale-follow.jpg)](creations/06-whale-follow.jpg) |

**Recommendation.** Repair the controls players cannot see or tap first. Then keep their drawing recognisable while they turn it, give it a body and take control. The existing follow view, opening repair and robot greeting already demonstrate pieces of that experience.

## Walk the game

Each chapter includes routes, original viewport captures and proposed changes. Open a picture for full detail. The health judgements below describe the tested routes. They are qualitative and give extra weight to losing control or losing sight of a creation.

| Step | Health | What happened |
| --- | --- | --- |
| 1. [Arrive and choose a world](arrival.md) | Strong first screen, mixed return | Create and Play stand out even on a short screen. Continue gives little indication of which world will reopen. Choose world leads with adventures. |
| 2. [Make six creatures and six objects](creations.md) | Strong front view, fragile depth | All twelve reached 3D. The robot benefits from straight sides. The mug and key need their holes back. Dark tyres nearly disappear on the paper. |
| 3. [Edit in Draw and Create](studio.md) | Obstructed in rules | Shape reduces visible scene height from about 630 to 330 pixels on a 390 × 844 phone layout. Suggested parts can float apart. The rule footer intercepts taps. |
| 4. [Build, travel and play](field.md) | Rewarding, uneven guidance | Sending a cart explains a whole machine. A race hides its first target on a short screen. Drive is nearly invisible in both action menus at rest. |
| 5. [Meet and keep friends](creations.md#5-give-it-a-life-beyond-the-editor) | Strong memory, weak group framing | Two portraits and the shared greeting survived an offline return. One body hid the other in the star game. |
| 6. [Save, share and recover](arrival.md#8-host-a-room-change-a-role-and-keep-a-copy) | Needs clearer consequences | Spectators could keep an editable copy as disclosed. The most important recovery button was partly clipped during a simulated save failure. |

## What to fix first

| Priority and location | Evidence | Acceptance check |
| --- | --- | --- |
| 1 · Play actions | [At rest](field/77-wheel.jpg) and [under the pointer](field/94-wheel.jpg) show the same enabled Drive button. | Keep the primary fill visible in wheel and list. Check legibility before any hover, with keyboard focus and after switching layout. |
| 2 · Create rules | [Create](studio/32-form.jpg) covers Paint and Actions with disabled rule controls. [Build](field/67-rule.jpg) separates them. | Reserve the footer for one task. At 320 and 390 pixels wide, try the centre of each visible enabled tab with the form, blocks and expanded editor. Check Cancel and a completed rule too. |
| 3 · Recovery and sharing | [Export](arrival/42-rescue.jpg) still downloaded after automated scrolling. [View only](arrival/13-host.jpg) allowed a guest to [edit a local copy](arrival/31-edit.jpg). | Keep Retry and Export fully visible at 568 × 320. Put “can keep a copy” in the preset. Ask the host to predict what remains after leaving. No data loss or permission bypass was demonstrated. |
| 4 · Keyboard drawing | A full Tab cycle skipped the [paper](keyboard/tab.jpg). | Give the paper a visible cursor and short key hint. Test drawing three marks, undoing one and reaching Make 3D using keys alone. |
| 5 · Adventure and travel cameras | [Race](field/38-go-wide.jpg), [portal](field/80-travel.jpg) and [two friends](creations/01-fox-pass.jpg) lose the target for different reasons. | Compact the race card, back away from a large portal and frame both friends. Check the first frame before movement and again after rotation. |

### Keyboard comparison

At 1366 × 768 with reduced motion, the first Tab from Home outlined [Meet the trout](keyboard/first.jpg). After clicking Start drawing → Draw mine, Tab outlined [Options](keyboard/tab.jpg). Continuing through Layers, Make 3D, material, colours, navigation and tools returned to Options without focusing the drawing surface. The [board](../src/drawing/board/drawing-board.tsx) includes the canvas in the Tab order when marking in a room. This check concerns solo drawing.

In a separate visit, choose Start drawing → Try the trout → Make 3D. Focus Camera, press [Enter](keyboard/camera.jpg), then [Escape](keyboard/escape.jpg). The panel closed and the orange focus outline stayed on Camera. Preserve that behaviour in other trays.

## Where to invest creatively

1. **Show the second angle before asking for a shape.** Use the player's own front and turned views beside each other. Put a visible return to the painted side in every tool. Offer Block and Round directly on that comparison. Let a player tap the [mug handle](creations/07-mug-c.jpg) or a [key opening](creations/08-key-regions.jpg) to preview a change to that region alone. Keep the unmodified drawing available.
2. **Let the player decide what moves.** The [racer](creations/09-racer-play.jpg) already has tyres. The [moth](creations/03-moth-play.jpg) already has wings. Offer a nose arrow, wheel centres or wing joints on the picture. Preview one short movement. Keep add-on parts for players who want a [flying sailboat](creations/10-sail-air.jpg).
3. **Give the object more room than the instructions.** Borrow the [robot's greeting](creations/12-bot-shore.jpg) and [working factory](field/09-run.jpg) as examples. Put the next action beside the result. Scroll to new choices when they appear, as needed for [Sandbox](field/46-offset.jpg). Group detailed controls below. Keep Undo, Back and the current tool visible.
4. **Make a return feel personal.** Carry portraits, a chosen name and a home landmark into Continue, friend selection and the [saved crossing](field/88-kept.jpg). On the paper, offer a light background so dark ink remains readable without changing the art.

### Next two slices

- **Restore control visibility.** Reproduce the Drive colour change and rule interception in separate browser tests before editing the owning styles or layout. Include the clipped recovery action as a short-screen fixture. Compare resting frames and actual hit targets after the fixes. Preserve Build as a working comparison.
- **Keep the drawing in view.** Start with the whale, racer, robot and mug. Compare the existing three-turn result with a reversible side preview and an offset steering camera. Check whether the player can identify the whale, steer towards a goal, preserve the robot's corners and see through the handle. Let those results guide deeper changes to geometry and moving parts.

## Scope and limits

The 313 captures comprise 81 drawing experiments and follow-up frames, 88 studio screens, 98 Build and Play screens, 42 arrival and sharing screens and four keyboard views. The chapters cover the explorer, settings, help, templates, library, backup, album, story, multiplayer roles, drawing and modelling tools, animation, machines, rules, world design, companions, travel and all eleven adventure openings. The Sleeping Giant and The Broken Bridge were played through their endings.

These were scripted Chromium sessions using local builds, separate profiles, desktop and emulated touch layouts from 320 × 568 to 1366 × 768, including landscape. Reviewers compared the reports with each other's captures and repeated selected interactions. The drawing counts of 16–36 actions include strokes and tool choices. They cannot predict a child's speed or discovery. The gallery is stored with the report outside the game assets.

This is a survey of interface families. Alternate settings, every error path, all endings, external network conditions, assistive technology and every combination of creations remain untested. Still frames cannot establish animation comfort, sound quality or frame rate.

**Next live check.** On a physical phone, ask a first-time player to draw something with a hole, turn it, take it swimming and find it again after reopening. Give no tool names. Record the first pause, wrong turn, request for help and whether the player recognises the creation in motion. Repeat in landscape. Keep observations anonymous and leave names and personal artwork out of the record.
