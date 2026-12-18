# Drawing table and 3D workshop

**Start with the space around the drawing.** The trout survives the jump to 3D with its markings and silhouette intact. Opening a tool changes the balance sharply. A child now has to learn both the tool and how to keep the fish in view.

## 1 · From a blank page to a fish

I used the studio in a fresh browser profile. Unless marked otherwise, these are full 390 × 844 Chromium screenshots with touch enabled and mouse input. The repeated subject is the supplied trout. This isolates interface changes from differences in drawing skill. Each picture opens at full size.

| Screen and route | Observation and next experiment |
| --- | --- |
| [![Blank paper](studio/01-paper.jpg)](studio/01-paper.jpg) | **01 · Draw.** Seven named tools across the top give immediate access to shapes and ink. The empty square and the swatch check are strong anchors. Three ways into a creation compete at the bottom, with an additional play triangle above. Test one invitation on the empty paper that disappears on the first stroke. |
| [![Silhouette on the grid](studio/02-trace.jpg)](studio/02-trace.jpg) | **02 · Trace one.** The translucent guide leaves the grid legible and Hide guide gives a clear exit. The suggestion could be mistaken for actual ink. Show “Trace over me” until the first stroke, then confirm the guide can disappear without erasing ink. |
| [![Trout in the starter chooser](studio/03-starters.jpg)](studio/03-starters.jpg) | **03 · More starters.** One large illustration, seven text choices. Keep the preview. Try tiny silhouettes beside the names so a beginning reader can find Plane or Tree without trying each word. |
| [![Options with guide active](studio/04-options.jpg)](studio/04-options.jpg) | **04 · Trace one → Options.** Pressure, mirrors, grid, outline repair and patterns share a panel. Group brush aids beside the selected tool. Keep the checked state and prominent Done. |
| [![Layer controls](studio/05-layers.jpg)](studio/05-layers.jpg) | **05 · Layers.** The painted pixel count helps explain why destructive actions are disabled. “6 deep”, Front and offset zero ask for spatial reasoning without showing the layer. A small side cross-section could update while adjusting depth. |
| [![Eyedropper dialog on empty paper](studio/06-colours.jpg)](studio/06-colours.jpg) | **06 · Pipette on blank paper.** The accessible button name is “Colours and surfaces”. Its dialog says “Eyedropper” and invites picking from an empty drawing while offering Orange · Paint. Use a shared name and show where the starting colour came from. Keep favourites reachable without ink. |
| [![Painted paper](studio/08-fish.jpg)](studio/08-fish.jpg) | **08 · Try the trout.** The starter choices disappear. Make 3D is bright and Wake up is quieter, beside Clear. Try Wake up as the first invitation for a player who wants to play immediately. Separate Clear from the two forward actions. |

## 2 · How much fish is left?

[![Create at phone width](studio/09-create.jpg)](studio/09-create.jpg)
[![Create on a short screen](studio/10-small.jpg)](studio/10-small.jpg)

**09–10 · Make 3D at 390 × 844 and 320 × 568.** The silhouette, eye and stripe are recognisable. The creation name, save state and camera remain visible. Three bottom rows present Shape, Paint, Parts, Actions, Place in world, Bring to life, Fly copy, Draw, Create, Build, Help and Try it. The game offers a flying fish before a player has picked how it should move. Test a single movement preview here with a visible way to change it.

[![Landscape toolbar](studio/11-side.jpg)](studio/11-side.jpg)
[![Desktop toolbar](studio/12-wide.jpg)](studio/12-wide.jpg)

**11–12 · Same draft at 844 × 390 and 1366 × 768.** The right rail leaves the centre open in landscape. On desktop the tabs move to the header and the actions cluster at bottom right. Preserve the active tool through rotation and test whether a player finds the same action after rotating mid-edit.

[![Shape tray](studio/13-shape.jpg)](studio/13-shape.jpg)
[![Sculpt tray](studio/14-sculpt.jpg)](studio/14-sculpt.jpg)

**13–14 · Return to portrait → Shape → Sculpt.** The visible scene goes from roughly 630 to 330 vertical pixels between the header and the tools. The first row of the tray is entirely Hide and Expand. Shape preset meets the fixed footer near the scroll edge. In Sculpt the fish has room to turn but “Mirror both ears” still appears on a fish. Replace the full utility row with one compact, labelled tray control. Show the affected axis on the model instead of assuming an anatomy.

## 3 · First fixes to test

1. **High · Separate the rule footer from the tabs.** Open Actions → Abilities → Advanced rules · 0 → Add rule. On a 390 × 844 screen, Try rule and Save rule print over the persistent navigation. The same collision appeared twice, in both representations and with the tray expanded. Reserve one action row for the current task. Check the labels and hit targets independently at 320 and 390 pixels, with the rule incomplete and complete. A separate pointer test confirmed that the enabled Paint tab (centre x148, y764) was covered by disabled Try rule. The enabled Actions tab (x337, y764) was covered by disabled Save rule. Both Playwright trial clicks timed out on those interceptors. Cancel passed the same check. These results apply to the initial, incomplete rule.

[![Form collision](studio/32-form.jpg)](studio/32-form.jpg)
[![Expanded collision](studio/53-expanded.jpg)](studio/53-expanded.jpg)

2. **High · Keep suggested parts attached.** On Draw with the trout, tap the wand. Dragon leaves a strip of empty space between the head, body and feet. Moon bat separates the wings too. Mix parts lets the player choose another accessory but offers no obvious way to slide it onto the body here. Fit contact points to visible ink and show a draggable joint immediately. Check both long and tall drawings, including a hollow one. Preserve the original layer.

[![Dragon pieces](studio/50-magic.jpg)](studio/50-magic.jpg)
[![Moon bat pieces](studio/68-bat.jpg)](studio/68-bat.jpg)

3. **High · Give a player a way out of an unrecognisable view.** Camera → Side shows a dark rectangle. Four narrow projections in Edit six views agree with the flat extrusion. The right view persisted across reopening the studio and changing tools, including Record movement, where the Camera control disappears. Camera → 3D → Done restored the fish. Offer an always-available thumbnail showing the painted side and a one-tap return to that view. Preview the difference between flat and rounded *from the side* before asking for a choice.

[![Edge on](studio/38-side.jpg)](studio/38-side.jpg)
[![Recovered](studio/65-reset.jpg)](studio/65-reset.jpg)

4. **Medium · Bring the changed setting into view.** Motor, Hinge, Autonomous behavior and Surface effects all opened with little or none of the new content showing. Keep the selection, one adjustable control and its effect on screen together. Check whether the next adjustment can be made without scrolling after each selection.
5. **Medium · Distinguish adding a face from positioning it.** Bring to life → Face → Pair adds two large eyes on the flank while the painted eye is still visible on the head. Offer Pick spot before applying a pair, include a single-eye suggestion and let the player opt out. Test whether the player can intentionally place one eye on the head.

## 4 · Illustrated control inventory

Each link is a separate, full screenshot. Numbers identify captures, grouped below by the task. The trout draft was reopened between branches to avoid applying unrelated edits. The 3D camera was left on Right during several branches to check the consequences of a changed viewpoint.

### More drawing tools

| Route and evidence | What to preserve or change |
| --- | --- |
| Options → [49 Select area](studio/49-select.jpg) | The selection boundary, directional buttons and size readout make small corrections possible without dragging precisely. Show why Apply selection is dim before a change. |
| Options → [07](studio/07-pattern.jpg) Pixel patterns and [71 Repair outline](studio/71-repair.jpg) | The count of 162 pixels makes the proposed edit concrete. The pattern preview is tiny relative to the space available. Repair explains that no single-pixel gaps were found. Reuse that explanation pattern for inactive actions. |
| Wand → [50 Dragon](studio/50-magic.jpg) → [68 Moon bat](studio/68-bat.jpg) → [69 Mix parts](studio/69-mix.jpg) or [70 Palettes](studio/70-palette.jpg) | Separate top, sides and feet are easy to understand. The drawings expose the attachment gaps described above. Palettes preserves the silhouette, shows before committing and distinguishes Whole drawing from Part. |
| [51 Wake up](studio/51-wake.jpg) | The actual fish leads the preview. Bob, Swing, Spin, pause and Back to drawing are visible together. Use this scale and hierarchy for other motion choices. |
| [72 320 × 568](studio/72-short.jpg) → [73 568 × 320](studio/73-landscape.jpg) | The paper moves between two side rails. Landscape gives a short square and tightly spaced text tools. Test edge strokes with a real thumb and offer a way to collapse a rail. |

### Shape, camera and paint

| Route and evidence | What to preserve or change |
| --- | --- |
| [38 Camera](studio/38-side.jpg) → Side → Done → Shape → [39 Preview shape](studio/39-preview.jpg) → [40 Round depth](studio/40-round.jpg) → [41 Shape a region](studio/41-region.jpg) | Side becomes narrow at six blocks. Round depth shows a wider fourteen-block profile. Region choices are disabled while the count says zero selected. The region picker shows the painted side, a valuable reference when facing an edge. |
| Camera → 3D → [65 Done](studio/65-reset.jpg), then [74 Focus](studio/74-focus.jpg) or [79 Shape](studio/79-round3d.jpg) → Preview shape → Round depth | Focus frees the whole screen at the cost of removing visible controls. Teach the way back on first use. The rounded view improves volume, though the outline still reads as a stepped border. |
| Shape → [80 Reshape](studio/80-reshape.jpg), [58 Draw another view](studio/58-view.jpg) or [59 Draw in space](studio/59-space.jpg) | Reshape shows two small views for sensitive edits. Draw another view starts with a rectangular end profile, with Erase selected. Draw in space starts directly on the fish and advertises keyboard input. Let the player enlarge an edit plane in all three. |
| Shape → [15 Edit six views](studio/15-six.jpg) → [16 Front](studio/16-front.jpg) → [17 Texture](studio/17-texture.jpg) or [18 Finish](studio/18-finish.jpg) | Back is explicitly labelled Drawing side. Front reverses the picture. Retain that label in the enlarged view. Texture shows Fur and Down, while Finish requests a face first. Demonstrate with a temporary stroke on hover or touch. |
| Shape → [66 Properties](studio/66-props.jpg) | Solid and a speed slider sit below the shape settings. Add a direct path from movement settings for players looking to tune speed. |
| [34 Paint](studio/34-paint.jpg) → Magic paint → [35 Starlight](studio/35-star.jpg) → [36 Compare](studio/36-compare.jpg) | Detailed preview and Keep paint stay in view. Compare divides the width among three similar fish with no visible labels under them. Name the three alternatives and let the player enlarge one. |
| Paint → [37 Pixel patterns or Expand](studio/37-pattern.jpg) → [60 Surface effects](studio/60-effects.jpg) | The 3D pattern panel identifies the side and number of affected blocks. After opening Surface effects the disclosure itself sat at the bottom with its contents below the visible area. Scroll the first setting into view. |

### Parts and movement

| Route and evidence | What to preserve or change |
| --- | --- |
| [23 Parts](studio/23-parts.jpg) → [76 Expand](studio/76-fullparts.jpg) → [61 Find pairs](studio/61-find.jpg) | The enlarged editor clarifies that a selection affects whole columns. The no-match message suggests a manual selection. Highlight the brush beside the example of a column when dismissed. |
| Parts → [24 Combine](studio/24-combine.jpg) | Door appears on the flank. The pivot dot and Test pivot make the mechanical idea immediate. Offer a prominent part chooser before defaulting to a door. |
| Parts → [42 Wings](studio/42-wings.jpg) or [25 Wheels](studio/25-wheels.jpg) → [26 Attach trailer](studio/26-trailer.jpg) | The fish travels in context and the newly attached miniature is visible. Keep the direct preview. Bring the spring choices near the wheel tint and keep Test cart beside Keep Drive. |
| [19 Bring to life](studio/19-life.jpg) → [20 Face](studio/20-pair.jpg) → Pair → [21 Details](studio/21-details.jpg) → [22 Eye settings](studio/22-eyes.jpg) | Four transitions from Bring to life to eye placement settings. The fish stays visible throughout. Put positioning beside the first face choice. |
| Bring to life → [77 Walk](studio/77-walk.jpg) or [78 Swim](studio/78-swim.jpg) | Walking and swimming have distinct settings. Swim gives a strong underwater preview. Explain why one has Keep for later while the other offers Choose world only. |
| Bring to life → [62 More recipes](studio/62-recipes.jpg), [63 Companion](studio/63-companion.jpg) or [64 Launch as…](studio/64-launch.jpg) | Vehicle opens with speed, horn and lights together. Choose home defaults to Ground even for the supplied fish. Launch as explains each destination in short language. Show whether the player controls a copy or meets a companion before leaving this screen. |

### Actions, rules and testing

| Route and evidence | What to preserve or change |
| --- | --- |
| [27 Actions](studio/27-actions.jpg) → [28 Animate](studio/28-animate.jpg) → [29 Motor](studio/29-motor.jpg) or [43 Hinge](studio/43-hinge.jpg) | The selected border changes but the new controls open below the tray edge. [57 Expand](studio/57-expanded-motor.jpg) shows axis and speed while reducing the scene to a strip. |
| Animate → [44 Crane & gripper](studio/44-crane.jpg) or [45 Conveyor belt](studio/45-belt.jpg) | Both expose travel axis. Reach uses blocks while belt speed uses blocks per second. Add a marked distance preview to make those units concrete. |
| Animate → [46 Record movement](studio/46-record.jpg) | The prompt asks for a drag and suggests Front. Expose that shortcut while recording. |
| Actions → [30 Abilities](studio/30-abilities.jpg) → [47 Fly](studio/47-fly.jpg) → [48 Try Fly](studio/48-try.jpg) | The test restores a recognisable fish and gives a clear restart. The hint calls the actions Ascend and Descend, while the visible controls read Up and Down. Use the on-screen names in the instructions. |
| Abilities → [67 World effect](studio/67-effect.jpg) | The explanation distinguishes a decorative rainbow trail from a bridge a player can use. Reuse this adjacent explanation for other similar choices. |
| Abilities → [31 Advanced rules](studio/31-rules.jpg) → [75 Add switch](studio/75-switch.jpg) or [32 Add rule](studio/32-form.jpg) → [33 Logic blocks](studio/33-logic.jpg) | The switch help names the required moving part. The rule footer independently overlaps both the form and the blocks. [52 Reopening](studio/52-repeat.jpg) and [53 expanding](studio/53-expanded.jpg) reproduce it. [54 Landscape](studio/54-rule-side.jpg) puts tabs to one side but leaves little room for the form. |
| Actions → [55 Make music](studio/55-music.jpg) or [56 Autonomous behavior](studio/56-auto.jpg) | Notes have both names and colours, and Listen is available before Keep tune. In contrast, the behavior chooser starts almost completely below the tray edge. |

### From the draft into play

| Route and evidence | What to preserve or change |
| --- | --- |
| Worlds → My library → Save world → [81 Save next version](studio/81-version.jpg) | The two-version world and working draft have related thumbnails. Keep the clear Open a copy label and distinguish a snapshot from the autosaved draft with a timestamp. |
| [82 Place in world](studio/82-place.jpg) → Place → Animate → [83 Draw path](studio/83-path.jpg) | The transparent placement model shows its footprint, and the path editor shows the limit and a condition. The start of the lesson could point at the ground to illustrate its first step. |
| Draw → Try the trout → Make 3D → Bring to life → Swim → Choose world → [84 Archipelago](studio/84-launchfish.jpg) → [85 Release fish](studio/85-swim.jpg) | The two exits explicitly distinguish entering play and building. Eight possible spots are presented with coordinates. Give each a descriptive cue such as sheltered water or open bay. The released fish is large and easy to find. |
| Edit fish → Actions → [86 Edit swimming](studio/86-editfish.jpg) → [87 Follow path](studio/87-waterpath.jpg) → [88 320 × 568](studio/88-watersmall.jpg) | Swim points use a small map and a separate depth value. Direction buttons provide an alternative to dragging. On a short phone, enlarge the map on request and show the selected point in the underwater preview. |

**Limits.** These are visual and interaction samples. Individual settings, alternate presets, every rule combination, version restoration, successful pair detection, all path edits, gesture accuracy on hardware, assistive technology, audio quality and player comprehension remain unverified here. The animation and travel images show individual frames. No performance conclusion follows from these pictures.
