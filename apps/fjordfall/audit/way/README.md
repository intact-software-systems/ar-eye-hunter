# Find Your Way · Can I get back?

[Effortless Play challenge and Atlas additions](effortless.md)

[Results and remaining risks](results.md) · [Product plan](../../../../plans/active/fjordfall-find-your-way.md) · [Previous navigation work](../navigation/README.md) · [Clarity Challenge](../quiet/README.md)

[No Instructions Challenge](challenge.md) · [What Continue restores](travel.md) · [Offline retry](recovery.md) · [Library](library.md) · [Movement](movement.md) · [Touch and camera](fit.md) · [Lost player replay](lost.md) · [UI inventory and remaining probes](inventory.md)

## Before changing the interface

From Home, start drawing, try the trout and make it 3D. Open Shape, try Shape by touch, then cancel. You can still see the shape controls. Go Home and immediately Continue. The same model returns, but the controls have folded away. This happened on both devices below. It costs another tap to recover the panel. It is a context change, with no evidence here of lost artwork.

| State | Phone | iPad layout |
| --- | --- | --- |
| Clean arrival | [390 × 844](before/390-resume-00.jpg) | [820 × 1180](before/820-resume-00.jpg) |
| Inside Shape by touch | [Tool](before/390-resume-05.jpg) | [Tool](before/820-resume-05.jpg) |
| Cancel restores Shape | [Open](before/390-resume-06.jpg) | [Open](before/820-resume-06.jpg) |
| Home with work in progress | [Return card](before/390-resume-07.jpg) | [Return card](before/820-resume-07.jpg) |
| Continue immediately | [Folded](before/390-resume-08.jpg) | [Folded](before/820-resume-08.jpg) |
| Separate repeat, tap Shape after Continue | [Reopened](before/390-reopen-09.jpg) | [Reopened](before/820-reopen-09.jpg) |
| Rotate, Home, reload and Continue | [Landscape](before/390-resume-12.jpg) | [Landscape](before/820-resume-12.jpg) |

### Calibrating the fish journey

Two reviewers independently scored the same screenshots and tap records. Both counted eight taps to reach live swimming, ten with a deliberate wrong turn and no scroll to reach the target controls. Both found the prominence of Fly now surprising for a trout. A direct launch and choosing a movement to customise have different consequences. Score them separately.

| Checkpoint | Phone | iPad layout |
| --- | --- | --- |
| Make 3D → Bring to life | [Choices](before/390-swim-04.jpg) | [Choices](before/820-swim-04.jpg) |
| Detour into Fly under Customise | [Fly preview](before/390-wrong-05.jpg) | [Fly preview](before/820-wrong-05.jpg) |
| Back once | [Choices restored](before/390-wrong-06.jpg) | [Choices restored](before/820-wrong-06.jpg) |
| Swim → Choose world → Archipelago | [Before Keep here](before/390-swim-07.jpg) | [Before Keep here](before/820-swim-07.jpg) |
| Keep here | [Fish controls](before/390-swim-08.jpg) | [Fish controls](before/820-swim-08.jpg) |

**Scoring decision.** Reviewer A counted each selected branch as a decision (eight). Reviewer B counted five choices that affect the creation or destination. Use the second definition. Count the starter, movement, water source, world and placement choice once each. Count all activations separately, including opening a panel and committing. Fly then Back adds two taps and one wrong choice. Count a detour only when the explorer reports an unintended result or an observer deliberately injects it. Keep those two categories separate.

The eight taps span creation and customisation. They are not the shortest way to swim. A separate run took five taps from Home. Create → Try the trout → Make 3D → Bring to life → Swim now reached Dive, Rise and Return to shore for this trout on [phone](before/390-quick-05.jpg) and [iPad](before/820-quick-05.jpg). This differs from controlling the demo fish or standing beside a placed fish. One Back recovered the Fly preview. That proves nothing about reversing Fly now, preserving an edited sculpt, or whether a second copy survives reload.

### Reproduction boundaries

Use the production Vite build of the [plan revision](https://github.com/intact-software-systems/ar-eye-hunter/tree/ea8fb4ab69f9aa9acd8b07494fd9f599f92eb6ff), served locally at the root with default settings, normal text and motion, network available and no account. Each route starts in a separate clean WebKit touch context at device scale 1. The two viewports are emulated. Rotate by swapping width and height. The reload is a separate action. The trout is disposable starter art.

For the scripted route, tap the named control on each screen. Record a scroll requirement when the target centre cannot be hit before tapping. Keep screenshots and a list of current controls after each action. Count a return only after checking the destination and what survived. For the interrupted route, the ten taps include two Home and Continue pairs. Rotation and reload count separately. This is a visual baseline. A short sampling delay cannot establish a durable save.

Keep a fresh, empty world, an unfinished drawing, a placed swimmer and a returning copy in separate browser contexts. Use a populated pair of creations for retrieval and an occupied vehicle for exit testing. Never use a real account or personal work. Preserve the starting fixture and replay changes on a copy.

## Navigation Atlas

[Back after an interruption](history.md) · [Replay of all 44 rows](replay.md) · [Finding both drawings](pair.md) · [Baseline sweep and failures](sweep.md) · [Coverage by area](coverage.md) · [Observed rows](observations.tsv) · [Test groups](owners.tsv) · [Interaction budgets](budgets.md) · [Second blind round](repeat.md) · [Real device session sheet](field.md)

From the repository root run `node_modules/.bin/vite apps/fjordfall/audit/way --host 127.0.0.1` and open the local URL it prints. The [review page](index.html) is separate from the game. It loads local evidence without a player account. GitHub displays its source. The linked reports above are the readable alternative.

The Atlas has three views.

- **Baseline routes** keeps the 44 original entries. Choose Phone or iPad and filter by starting mode, screen, saved state, priority or evidence. Select a tap to compare frames where available.
- **Current routes** shows [selected replays](current-routes.ts) after corrections. Look for Try a copy, Play from start or Draw another. Each entry describes the way back and where to check the result. The [comparison table](replay.md) covers the full baseline.
- **Observed transitions** shows the raw samples. Area filters by the subject of the example test, using the [test groups](owners.tsv). These are early samples. A matched label alone cannot verify a destination or exit.

**Follow destination** lists recorded choices from that state. **Previous view** retraces the reviewer's selections. Reset clears the filters. Full-size images open separately.

Each row describes a specific route or a labelled sequence of taps. Movement type, selection and origin matter. A bird and a lone flying trout have different destinations even when both are in flight. An inactive Follow button means there is no next entry for that device in this sample. It does not establish a dead end in the game. Check indicates an open question or a state that needs more evidence. Clear applies only to the demonstrated step. Compare [the wider inventory](inventory.md) before treating a route as fully covered.

## After the first return fixes

Continue reopens the same draft with Shape still open on [phone](workshop/phone.png) and [tablet](workshop/ipad.png). One Back folds the tools. Another Home → Continue keeps them folded. The same rule applies to expanded Moves. Opening a recent project begins with a folded tray. This distinction lives only in the current session and leaves the saved artwork alone.

Four baseline assertions failed for the missing panel or size. All 70 WebKit workshop, return and recovery checks passed across both layouts after the change. An independent touch replay also covered Paint and two consecutive Home visits. These checks cover panel choice and size. They leave internal scroll offset and keyboard focus for separate checks.

[Ride comparisons](travel.md#after-restoring-steering) cover the same interruption while playing. A player who taps Continue no longer needs to find Become fish a second time.
