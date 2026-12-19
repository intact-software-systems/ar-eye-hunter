# Phone route checks

[Findings and recommended order](README.md) · [Fjordfall controls](../../README.md)

## How to read the evidence

Production build of `94c246799a`. Playwright used touch-enabled WebKit at 320 × 568, 390 × 844 and 480 × 320, plus desktop Chromium at 1366 × 768. The base pass captured 41 named states per size. Follow-up runs checked saved projects, camera paths, rotation, exits and live missions. Driving used a mouse hold on the on-screen Gas button in the touch viewport. Images here are selected viewport captures with no annotations. Filename prefixes give viewport width. The cover test also used 568 × 320 and 844 × 390.

Start each route at / with a fresh local profile unless the row calls for a save. Use the trout starter. Allow the world to load before judging the controls. Count button activations separately from scrolling. Record the first view **before** asking Playwright to tap a named control, since it scrolls automatically. Compare bounding rectangles to the viewport and centre hit tests to the screenshot. A missed centre is a reason to investigate clipping, scrolling or an overlay. It does not prove the control is unreachable.

## Walkthrough and secondary findings

| Goal and reproduction | Evidence | Keep or change |
| --- | --- | --- |
| Start fresh or return | [Home](480-home.jpg) → Create opens [paper](480-draw.jpg). After Make 3D → Home, [Continue](480-home-draft.jpg) names the world and mode. | Keep both main choices and one-tap Continue. Clarify that Home's Create starts on paper while the editor's Create means 3D. Try **Draw** and **Shape in 3D** in player tests. |
| Change appearance | Home → [Me](480-me.jpg). Wear, Walk, Done and Keep explorer fit. The Gear select measures 22 pixels tall. | Keep one-tap entry. Compare a full-height labelled row with the small native selector on real devices before changing the layout. |
| Explore without creating | Home → [Explore lagoon](480-demo.jpg). Back home works. Mute spans x=121–167 and Follow fish starts at 159. Both centres hit, but the edges overlap by 8 pixels. [Portrait](320-demo.jpg) uses separate rows. | Wrap before the buttons touch and keep Back home in sight. Verify edge taps as well as centres. |
| Find saved places | After Try the trout → Home → Play, [My worlds](480-saved-picker.jpg) opens [the current save](480-mine.jpg). [Favourites](480-faves.jpg) explains how to add one. On a fresh profile, those filters are absent. | Keep the contextual filters, star hint and My island Back. Make the distinction between worlds and library objects visible in both empty states. |
| Bring a custom ride | Play → [Adventures](480-adventures.jpg) → [Rescue](480-rescue.jpg) → [Draw something new](480-rescue-draw.jpg). The featured card also offers Choose my ride. | Keep the fast starter and personal routes. Preserve Back for one step and Cancel for the whole flow. |
| Learn drawing and building | Editor ? → [Field guide](480-help.jpg). In Build, [searching Worlds](480-search.jpg) leaves the hint and search box visible, with no visible result above the fold. In Play, [?](480-show.jpg) gives movement tips. | Label the editor guide and Play controls distinctly. Put matches or a no-results message directly below the focused field. Link Worlds help to the mountain. |
| Change shape or give an ability | Make 3D → [Shape](480-shape.jpg) or [Actions](480-actions.jpg) → [Abilities](480-abilities.jpg). Drive and Fly fill the visible row. Advanced rules begins at y=781. [Portrait](320-abilities.jpg) hints at another row. | Add a visible more-below cue and direct access to rules within Actions. Keep the preview and Hide control. |
| Test, place or edit | Create → [Try it](480-trial.jpg) → Back → [restored workshop](480-restored.jpg). Place in world → [Place](480-placement.jpg) → [selected Build](480-selected.jpg). | Keep Cancel and Edit creation visible. While selected, Build Map is a camera control. In Play, [Map](480-map.jpg) opens navigation. Call the former **Overview**. |
| Build while walking | Play → Grasslands → [plus](320-field.jpg) → [Quick build](480-plus.jpg). The pencil opens Build. Quick build explains Resume play only once open. | Add a brief first-use label for **Build here** and **Edit world**. Keep Quick build's Back and location explanation. Avoid another permanent toolbar. |
| Pause or photograph | ☰ → [Play speed](480-menu.jpg) → Freeze → [Resume](480-paused.jpg). Photo mode is also available directly in the menu. | Offer a visible Pause action inside the menu alongside Photo mode. Keep slow motion in speed settings. |
| Recover or share a drawing | [My library](480-full-library.jpg) shows the working draft. [Play together](480-together.jpg) contains Host, Join, Put on a show and Make a gift. | Cross-link Make a gift from the chosen library item. Explain file sharing separately from joining a live room. Retain confirmation on room exit. |

## How to verify improvements

- **Continuity.** Redrive the three [adventure cases](README.md). Compare objective, timer, carried object, vehicle position and held input before and after Home. Verify intentional restart, switching worlds, reload and unavailable saves separately. Keep the existing [Home tests](../../../../tests/playwright/fjordfall/home-button.spec.ts) for editors, trials and graphics loss.
- **Reach.** Rotate a saved postcard between the five phone sizes with the picker open. Verify full labels, visible tap area, selection, Use on Continue and Close. Repeat with no postcard and a long album. Check both Settings entrances, first and returning worlds, and whether camera controls stay clear of Play.
- **Direction.** Use the player-facing controls with touch, then keyboard and browser Back. Check the destination, focus restoration, preserved work and the number of taps and scrolls. Try a gift, companion house and postcard starting from Home without opening a world unnecessarily.
- **Unaided trial.** Give one goal at a time, without naming buttons. “Find a quiet place to draw.” “Make your drawing follow you.” “Decorate its house.” “Show me yesterday's picture.” “Go back to the mission you were playing.” Record first choice, wrong turns, help required and final state. Rotate which task comes first. Keep observations anonymous and collect no artwork.

## Limits and review

A separate reviewer traced the secondary routes in source and existing tests. That prompted checks of Design, companion wording, library versions and the direct camera path. An initial attempt to open My worlds before saving and a second album tap after saving were invalid assumptions. Replaying with a saved world and inspecting the already-open album resolved both. A reload between checking ? and plus changed the starting state. Quick build was checked afresh from Grasslands.

This is browser evidence. Player comprehension, physical reach, browser chrome, notches, screen readers and real device keyboards remain unverified. The multiplayer pass covers the entry panel. It did not join a live room. Advanced machine assembly, all rule combinations, account recovery, downloads and every adventure ending were outside this navigation pass. No claim of player success rates is made.
