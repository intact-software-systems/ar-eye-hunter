# Trusted visits

## 10A · Show

A code invitation already supported a stage with one or two visible miniatures. Watching also permits saving a local copy. We kept this explicit and added a reminder before hosting to keep the code private. For a single editable file, Together → Make a gift previews the drawing before download. Neither path needs to expose the project, hidden blocks or a private canvas.

The new private-code check failed on the original screen. In the real room test the maker cancelled the preview, verified their unmodified export, reopened it and invited a visitor. The visitor saw only Star on an empty drawing canvas. After a duet, leaving restored the original export.

## 10B · Make together

The existing offer flow already requires host review for a new attached part, even with routine workshop review off. We kept the protocol unchanged. We suppressed incoming WebSocket messages for the visitor at the moment the host approved a hinge. After a connection warning and explicit sign-out and rejoin, both players exported exactly one approved part at revision 2. Leaving restored both original worlds. This covers a visitor message outage with the host still online. A host process restart or simultaneous loss of both devices was not exercised.

All three selected Chromium multiplayer tests passed with the local in-memory Rallar server, including workshop review and decline. Independent review found no blocker.

The part test now also returns the hinge draft before approval, checks that the shared object still has no parts, then resubmits the draft. The outage and rejoin checks run on that resubmission.

## 10C · Tell a story

The existing picture story shared a copy of the whole project. A new **Together → Tell a story** path lets the maker choose one drawing and a setting. It builds **First flight** from the visible miniature, a blank canvas and three built-in story actors. The maker sees the cast, setting and flight instructions before hosting. The room defaults to Play together. Going back to a regular invitation restores View only.

The visitor can fly through the high song and land by the giant or dragon, or follow the low sunrise along the ground. A flight-only test stalled on touchdown, so Star also has ground controls. Entering the world again resets the story. The room uses the existing adventure and movement rules. The visitor can explicitly save an editable copy. No recording or project upload occurs when previewing.

- Both routes reached different endings with a guest's actual steering inputs in both settings. All 129 multiplayer and outcome unit tests passed.
- Three two-browser Rallar tests passed after the story change. At 320 × 568 the maker could select the setting and preview it. The guest exported only the three built-ins and Star with a blank canvas despite the maker's separate private sketch, finished the sunrise route, saw the restarted world and left. The maker's private export was unchanged.
- Six WebKit and touch Chromium checks covered editable gifts and the library turntable. Physical phones and unaided discovery remain untested. High flight was exercised in the room simulation, while the two-browser run covered the low ending.

Independent review found no blocking issues.

A [320 × 568 offline preview](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/mine/story-selection.png) exposed a 23 px story selector in WebKit. Reusing the workshop dropdown styling brought both the story and invitation selectors to 44 px. Four WebKit and touch Chromium preview checks passed, including backing out of the story and returning to a regular View only invitation.
