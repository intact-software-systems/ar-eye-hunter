# Which exits still need a replay?

[Baseline](README.md) · [Control samples](controls.tsv) · [Panel evidence](panels.tsv) · [Routes](routes.tsv)

**351 of 800 area, panel and layout combinations had no recorded exit candidate.** These are gaps in a scripted first-example sample. Home is an entry point with no parent on first launch. An exit observation elsewhere in the same session can also fall outside the sampled size or use a cue the observer did not recognise. Even an observed exit needs a separate consequence check.

## Reconcile the size first

The [277 passing examples excluded from target-size observations](other-sizes.tsv) name the project, [example file](../../../../../tests/playwright/fjordfall), reason, observed sizes, event count and journey. For instance, Rescue returned from Home at 480 × 320 in the desktop project. Keep that stress check. Replay at 1366 × 768 before crediting desktop coverage. Each row means every sampled input occurred at another size. It does not establish whether that test displayed a target-size page before its first input.

| Project | Passing examples with no target input | Events in those examples | Other-size events in mixed examples |
| --- | ---: | ---: | ---: |
| Desktop | 75 | 1,707 | 146 |
| Phone | 56 | 1,310 | 180 |
| Landscape phone | 71 | 1,591 | 201 |
| Tablet | 75 | 1,698 | 166 |

[Failed and skipped examples](exceptions.tsv) remain a separate population. No result at another size or from a failed example closes a gap here.

## Open checks in risk order

For each origin below, start fresh for each applicable exit. Record the named exit, browser Back, Escape, outside tap and Home separately. If an action is absent, say which control is missing. If dismissal is intentionally blocked, check the visible explanation and remaining safe action. Record focus, selection, current world, pending edits and counts before and after. Reopen offline for local changes. Check both clients and the durable export for a room.

| Area | Origin and action to repeat | Required consequence |
| --- | --- | --- |
| Placement | Return through Continue to an uncommitted spot. Repeat during Place here and Move here while the write is pending, then refused. Try each exit twice. | Before commitment, recover the same draft and aim or cancel explicitly. During the write, preserve the pending status. After refusal, offer retry without another resident. Check original home and heading after cancelling Move. |
| Shared worlds | With two clients, open an exclusive workshop edit as guest. Revoke access, disconnect and rejoin during the preview. Repeat during placement, Quick build and Play as guest and host. | Release or identify the outstanding lock. Verify the host export excludes refused changes. Guest departure must leave the host in the room. Check host cancellation and confirmed closure separately. |
| Making | Open the same draft on folded and expanded paper. Rotate, open Guide, close it and find Build. Repeat from expanded Face and Magic paint while editing a resident. | Return to the prior tool with visible focus. Keep the draft’s marks and the resident’s identity. Check that folding hides no pending warning and never silently turns editing into a copy. |
| Building | Enter the inspector from a selected object with tools folded, then expanded. Open Combine drawings, Find pairs and a machine test. Cancel the change or stop the test. | Return to the same object and part. Verify the original settings, no added part, and no changed home after reopening. |
| Personal work | Start in My library with same-name residents. Visit one, open Edit, cancel, then try the private source and a copy separately. | Return to the same list position and thumbnail. Compare both residents, private art and total residents. Only explicit copy may add one. |
| System states | Interrupt an offline save from Paper, Editor and Repeat creations. Open the Play menu after retry. Attempt dismissal and a second retry. | Keep the error and a recovery action visible until success. Reopen the intended world and verify exactly one change. |
| Bringing to life | From the selected resident, try Drive or Float, then back out of Choose world. Repeat from a draft and Become a drawing. | Restore the prior actor and settings without a permanent power, changed home or unintended launch. |
| Playing | Open Invite Bramble, Landmarks and the library while steering. Leave by the visible exit and repeat with a held input. | Restore the previous actor, camera and position. Movement must stop on dismissal until a fresh press. |
| Adventures | Leave the hero chooser and a paused mission separately. Return through Home and retry from the results panel. | Keep completed objectives on resume, reset only on deliberate retry and preserve authored positions. |
| Arrival | Compare first Home with a returning Home. Open My library, the map and Guide from their available origins. Close each and continue. | Identify the world and unfinished task before resuming. First Home has no previous in-game screen. Returning Home must restore the advertised subject. |

## All missing exit samples

The letters identify which layouts lacked an observed exit in that area. D means desktop, P portrait phone, W landscape phone and T tablet. A missing letter can mean an observed exit or an unsampled panel. Consult [panel rows](panels.tsv) for that distinction. Each entry below is the recorded panel label, which can vary with the active subject.

| Area | Origin labels with no candidate exit |
| --- | --- |
| Adventures | Adventures (all), Arrival tray (all), Bring to life (all), Field guide (DPT), Home (all), Landmarks (all), Placement (all), Quick build (all), Rescue · 4 objectives (DPT), Sandbox · 5 objectives (DPT), Workshop (all), World effect (all), Play (W) |
| Arrival | Arrival tray (all), Exploration map (DPT), Field guide (DPT), Home (all), My library (all), Play menu (DPT), Landmarks (PT), Editor (W), Placement (W) |
| Bringing to life | Become a drawing (all), Choose world (all), Combine drawings (all), Creation 1 actions (all), Drive (all), Float (all), Home (all), Meet Pip (all), Meet Skim (all), Try finishes (all) |
| Building | Combine drawings (all), Find pairs (all), Home (all), Landmarks (DPT), Make it magical (all), Paper (all), Play menu (all), Settings (all) |
| Making | Arrival tray (all), Creation 1 actions (all), Drawing options (all), Face (all), Home (all), Magic paint (all), My templates (DPT), Placement (all), Home screen (P), Photo mode (P), Choose world (W) |
| Personal work | Arrival tray (all), Bring to life (all), Choose world (all), Editable starters (all), Home (all), My explorer (D), My library (all), Paper (all), Photo mode (all), Placement (all), Workshop (all), Drive (P), Home screen (PW), Editor (W) |
| Placement | Choose world (all), Creation 1 actions (all), Home (all), Paper (all), Wake up (all), Workshop (all) |
| Playing | Adventures (all), Choose world (all), Home (all), Invite Bramble (all), Landmarks (all), My library (all), Paper (all), Placement (all), Wheels (all), Wake up (P), Workshop (PTW) |
| Shared worlds | Bring to life (all), Choose world (all), Home (all), Paper (all), Placement (all), Play (all), Quick build (all), Workshop (all) |
| System states | Bring to life (all), Choose world (all), Drive (all), Editor (all), Home (all), Paper (all), Play menu (all), Repeat creations (all), Play (PW) |
