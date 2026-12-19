# Can I find my way back?

[Implemented changes and verification](changes.md) · The screenshots below record the original problems.

Fjordfall navigation and discoverability audit · [PR 1181](https://github.com/intact-software-systems/ar-eye-hunter/pull/1181) · tested at `94c246799a` with the dedicated Home button

**Start with what Continue promises.** The new Home button is easy to locate on the tested screens. In all three starter adventures, Home → Continue reopened the right world but restarted the activity. A child who goes looking for settings or another creation risks losing their turn.

| Rescue before Home | The choice on Home | After Continue |
| --- | --- | --- |
| ![Two objectives reached](480-progress.jpg) | ![Continue, Rescue, Play](480-quest-home.jpg) | ![Zero objectives, ninety seconds](480-quest-continue.jpg) |

[Jump to the route checks and proposed tests](routes.md) · [Earlier visual audit](../README.md)

## 1. Protect an unfinished adventure

**High priority · repeatable loss of live progress.** On a 480 × 320 screen, open Play, use the ready vehicle on each featured card, perform the action below, then tap Home and Continue immediately. No reload or project switch is needed.

| Adventure | Before leaving | After returning |
| --- | --- | --- |
| Rescue | Hold Gas to [2/3, Reach Bridge shelter](480-progress.jpg) | [0/3, Collect Stranded trout](480-quest-continue.jpg). Even [85 seconds left](480-car-before.jpg) returned to [90](480-car-after.jpg) in a stationary run. |
| The Lost Lighthouse | Hold Gas until [1/3, Reach Sea gate](480-boat-active-before.jpg) | [0/3, Collect Sunstone](480-boat-active-after.jpg) |
| The Broken Bridge | Tap Grip Parcel. [Deliver Parcel appears](480-plane-active-before.jpg). | [Grip Parcel again](480-plane-active-after.jpg), with the package back at the start |

The project survived each trip. This finding concerns the running game. [Home navigation](../../src/main.tsx) clears the return helper and replaces the workspace. [Continue](../../src/home/project-cards.tsx) re-enters it. The [walking return helper](../../src/controls/return-to-play.ts) covers a different job.

**Recommendation.** Keep Home one tap. Suspend the solo run while Home is open, stop its clock and clear held input. Show **Resume Rescue · 2/3**. Offer Restart separately. Until resumption works, say **Restart Rescue** and warn before abandoning a progressed run. Keep ordinary drawing and room departure flows separate.

## 2. Make choices large enough to see

**High priority · hidden controls.** Save a Grasslands postcard in Photo mode, return through Back to editing → Back to menu → Close → Home, then tap the stacked pictures beside Continue. Rotate the same open picker.

| Landscape, 480 × 320 | Portrait, 390 × 844 |
| --- | --- |
| ![Only narrow edges of the choices show](480-saved-portrait.jpg) | ![The same choices with a visible postcard](390-saved-portrait.jpg) |

At 480 × 320 and [568 × 320](568-saved-portrait.jpg), each scrolling list measured **8 CSS pixels high** for 56 pixels of content. The button centres failed the initial hit test. Playwright could tap Postcard 1 by name. I verified the [result on Continue](390-personal.jpg) in portrait. The image shows how little a player can see in landscape. At [844 × 390](844-saved-portrait.jpg), the lists measured 23 and 29 pixels. At [320 × 568](320-saved-portrait.jpg) they expanded to 56 and 78.

Use a single scrolling body in [My view of home](../../src/home/home-screen.css). Keep each choice at least 44 pixels high and show one complete option per section as it scrolls into view. Keep Close and Use on Continue reachable. Give the picture icon a short **Cover** label.

## 3. Let players choose a place and get back

**High priority · ordinary worlds are buried.** On a fresh profile, tap Play. The first landscape card starts at the following vertical positions before scrolling. A card that extends beyond the scrolling panel can still have a button in the document.

| Viewport | First Fjordfall card, top in CSS pixels | First impression |
| --- | ---: | --- |
| [320 × 568](320-worlds.jpg) | 819 | Rescue and Lighthouse fill the list |
| [390 × 844](390-worlds.jpg) | 749 | Two thumbnail tops peek through |
| [480 × 320](480-worlds.jpg) | 577 | One complete adventure |
| [1366 × 768](1366-worlds.jpg) | 545 | First row in reach |

[Quick world](480-quick.jpg) promotes landscapes, but its name gives little indication that it filters the list. [Design your world](480-design.jpg) stays selected on a second tap. Quick world twice restores [the original list](480-original.jpg). The X closes the whole chooser. Browser Back from Design left the app for the preceding blank page in a fresh browser tab. [My island](390-island.jpg) already provides a useful Back pattern.

Use persistent **Adventures**, **Worlds**, **Design** destinations. Open the current featured choices by default, keep the two-tap Rescue start and expose saved worlds inside Worlds. Make **Back to worlds** restore the prior filter and scroll position. Preserve unfinished designs or explain what closing discards. Check browser Back independently from in-game Back.

## 4. Make the editor's directions match its controls

**High priority · the game names a control the player cannot see.** [Empty My library](480-library.jpg) says to open Worlds → My library → Save draft. On [phone Draw](320-draw.jpg) and [Create](320-create.jpg), Worlds is a mountain beside Home. On [desktop](1366-draw.jpg), it displays the current world name. The phone triangle means Enter world, alongside Try it, Place in world and Bring to life. These offer different outcomes.

Show **Worlds** below the mountain, matching Home. Label the triangle **Play**. Keep **Try it** for a temporary test with Back. Give **Draft saved** a route to the working copy and **Save a version**. Preserve automatic recovery. In the [editor library](480-save-version.jpg), Go to save options leads toward [Save draft, Save creation and Save world](480-version.jpg). Explain which saves a reusable design and which saves a whole scene.

**Settings change order by entry point.** At 480 × 320, the Touch, Layout and Offline shortcuts begin at y=90 in [Home settings](480-settings.jpg) and y=845 in [editor settings](480-local-settings.jpg). At 390 × 844, the same comparison is 90 versus [995](390-local-settings.jpg). At desktop width both start at 90. Keep [the section links](../../src/controls/settings/device-settings.tsx) above Graphics in both dialogs. They do work once reached, as [Layout](480-layout.jpg) shows.

## 5. Bring the friend into view

**High priority · hidden next step.** Create → Try the trout → Make 3D → Bring to life. At 480 × 320 the six immediate choices look like the whole menu. Companion begins at y=316 and the first saved world in the next panel begins at y=333. Both need scrolling. At [320 × 568](320-life.jpg) Companion begins at y=699. At [390 × 844](390-life.jpg) it fits at y=729.

| First view | After finding Companion | After choosing a world |
| --- | --- | --- |
| ![Six movement choices](480-life.jpg) | ![Filters but no visible world](480-companion.jpg) | ![Meet companion stays visible](480-destination.jpg) |

Put **Make a friend** beside the immediate choices. Show the current suitable world first, with **Change world** for alternatives. Preserve the water check for swimming and the clear Meet companion action.

[The paw](480-friend.jpg) opens [care](320-care.jpg). The house marked Home now opens [the builder](480-house.jpg). Send home does something else again. Reserve **Home** for the opening screen. Use **Decorate house**, **Send home** and **Visit their world** in [care](../../src/controls/encounters/companion-menu.tsx). Keep [Tricks](480-tricks.jpg) one tap from care.

## 6. Give postcards a front door

**Medium priority · retrieval takes a detour.** On a fresh profile, Play → Grasslands → ☰ → [Photo mode](480-field-menu.jpg) → [My Fjordfall Album](480-direct-photo.jpg) is five taps plus scrolling for Grasslands. Save to album opens [the album](480-postcard.jpg) directly. The [Freeze path](480-paused.jpg) puts [Save PNG first](480-photo.jpg) and the album below the fold at y=375. The stacked pictures beside Continue choose a cover. [The empty picker](480-portrait.jpg) asks for a postcard without explaining where to make one.

Add **My library → Postcards**, including an empty-state link to take a photo. Keep both camera routes and put album actions in the same place in each. Preserve the local-device notice.

## Recommended order

1. Protect live progress and repair the clipped cover picker. These two have directly observed consequences.
2. Label Worlds and Play, align Settings, and give the world chooser an explicit way back.
3. Expose Make a friend, separate house wording, and connect saved versions and postcards to the library.
4. Test the [remaining phone cues](routes.md) with players before adding more permanent controls.

This page preserves the original recommendations. See the linked implementation notes for current behaviour.
