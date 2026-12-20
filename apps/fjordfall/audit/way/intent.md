# What should I do here?

[Decision review](effortless.md) · [Ten families](../../../../plans/active/fjordfall-find-your-way.md#required-coverage) · [Screen owners](inventory.md)

Read each row from the player's starting cue to the first useful action. The last column gives the intended safe way out and a risk to check. These are design judgments. A likely action is a prediction, and an exit still needs testing from each caller.

**Bold** names occur in the [phone or tablet samples](observations.tsv). Look up the label in column one or three and the example test in column seven. A sampled label only establishes that the sampler saw it. Plain rows separate additional states from the UI and tests. The six **Unknown** samples were frames without a readable destination. [Later observations](coverage.md#after-the-next-render) resolved them to the chooser, paper, imported Build or placement. The [48-letter name followed by “actions”](coverage.md#four-labels-without-another-recorded-step) shares the Ferry menu below.

For actual return observations use [reviewed journeys](replay.md), [later replays](current-routes.ts) and [wrong turns](effortless.md#independent-wrong-turn-runs). These records do not measure first-time human success. In particular, preserve a draft before replacing it, distinguish closing from undoing, and never count Home as a save.

## Arrival

[Home](../../src/home/home-screen.tsx) · [Chooser](../../src/home/world-chooser.tsx) · [Map](../../src/controls/map/exploration-map.tsx) · [Guide](../../src/drawing/guide/field-guide.tsx) · [Nested exits](../../../../tests/playwright/fjordfall/panel-steps.spec.ts)

| Screen and subject | Main task → likely action | Easy to confuse | Safe exit and risk |
| --- | --- | --- | --- |
| **Home**, first visit | Start making → Create | Play opens choices, a sample starts a demonstration | Return Home from the chosen activity. Keep targets stable on return. |
| Continue and recent projects | Recover current work → Continue | Play from start resets viewpoint, recent cards can change worlds | Home again. Check live control separately from stored location. |
| **My view of home** | Recognise this project → choose postcard | Use on Continue changes its picture, opening the project enters it | Close before applying. Check inaccessible album. |
| Sample lagoon or trout | Try moving → explore the demo | A sample and a saved world can look alike | Back home. Verify old paper after trying both. |
| **Choose world** | Choose a destination → inspect Worlds | Blank world opens paper, Adventures starts a mission flow | Cancel to launcher. Check list position after details. |
| Design your world | Set landscape → preview weather | Create world starts another project, Add affects current island | Back before creating. Check selected options. |
| **My templates** | Reuse a landscape → Use chosen template | Loading a template differs from creating the world | Close to Design. Check after deleting the last choice. |
| **Local worlds** | Switch projects → open named world | New world makes another, Import opens a file copy | Close to caller. Wait for pending writes before switching. |
| **Exploration map** | Find a place → select marker then Guide me | A saved pin persists, directions guide travel without moving the player | Back to Play. Check waypoint after zoom and rotation. |
| **Field guide** | Learn a tool → search and watch | Start a lesson can enter practice work | Close guide to caller. Check active placement survives. |
| First-run tour or tool hint | Learn a gesture → advance the tour | Dismiss hint hides advice, starting a lesson changes activity | Skip tour. Check focus on paper. |
| **Settings**, accessibility | Improve readability or reach → adjust text or handedness | Reduced motion changes presentation, Freeze affects time | Back to caller. Check enlarged controls still fit. |
| **Workspace layout** | Arrange tools → Apply layout | Advanced exposes more tools, pins give shortcuts | Cancel layout to Settings. Check previous pins. |

## Making

[Drawing](../../src/drawing/drawing-tools.tsx) · [Workshop](../../src/controls/workshop-tools.tsx) · [Drawing and model checks](../../../../tests/playwright/fjordfall/workshop-recovery.spec.ts) · [New paper](../../../../tests/playwright/fjordfall/first-mark.spec.ts)

| Screen and subject | Main task → likely action | Easy to confuse | Safe exit and risk |
| --- | --- | --- | --- |
| **Paper**, blank sheet | Make one picture → draw on grid | Several subjects on one sheet move together | Undo mark or Home. Test whether the one-picture cue is understood. |
| **Editable starters** | Get an outline → Trace this | Use starter adds artwork, Add as layer separates marks | Cancel to paper. Check earlier art. |
| **Drawing layers** | Protect the base → select or lock a layer | Duplicate adds a layer, clearing removes its marks | Done to paper. Check which layer is active. |
| **Colours and surfaces** | Choose paint → Use material | Sampling picks a colour, painting changes cells | Cancel to originating canvas. Check prior brush. |
| **Drawing options**, selection | Rearrange marks → preview and Apply selection | Copy retains the source, moving can cover ink | Cancel preview. Check covered marks after Undo. |
| **Make it magical** | Try a variation → Keep colours | Keep idea can change more than the palette | Cancel to paper. Check art after a surprise. |
| **Saved drawings** | Return to a parked draft → Resume matching picture | Resume can restore placement, Draw another starts blank | Leave chooser before replacing paper. Check similar thumbnails. |
| **Review changes**, Make 3D | Reconcile changed paper → Update creation | Create a copy branches the model | Cancel to paper. Check earlier sculpt work. |
| **Workshop**, 3D draft | Inspect volume → orbit then choose shape | A paint drag edits a face, camera drag changes view | Back one stage or cancel resident edit. Check angle on return. |
| **Creation actions** | Pick a tool for this model → Paint | Play actions target a resident | Close to Workshop. Check selected part. |
| **Shape family** | Choose a body → Use body | A shape changes volume, a finish changes appearance | Cancel to draft. Check proportions. |
| **Shape by touch** | Sculpt a feature → pull then Keep edit | Turning the view changes the direction of a pull | Cancel to Workshop or Play. Check both callers. |
| **Reshape** | Bend the model → Apply | Keep both retains a variation | Cancel. Verify the original geometry. |
| **Draw another view** | Define profile → draw side and Apply | A side silhouette can cut depth from the front | Cancel. Check front detail. |
| **Draw in space** | Add volume → draw in depth and Apply | Changing plane changes where ink lands | Cancel to model. Check depth after rotating. |
| **Edit six views** | Refine blocks → edit a projection | Views share geometry and undo history | Undo unwanted edits before Done. Check opposite face. |
| **Face** | Give the model expression → Keep face | Face features differ from painting a block face | Dismiss before keeping. Check eye placement. |
| **Pixel patterns** | Repeat a motif → Apply pattern | Saving a pattern for reuse differs from stamping it | Cancel to model. Check previous paint. |
| **Try finishes** | Compare appearance → Keep finish | Keeping applies the preview. Cancel discards the change. | Cancel after a change or Done when unchanged. Check which finish remains. |
| **My finishes** | Reuse surface settings → choose saved finish | Applying a finish differs from editing its saved source | Return to paint tools. Check Undo after transfer. |
| **Magic paint** | Animate selected paint → Keep paint | Colour effects and movement affect different parts of the creation | Cancel. Check untouched colours. |
| **Make music** | Give a drawing a tune → Keep tune | Audition and saving sound have different duration | Cancel. Check sound stops. |
| Animation and advanced tools | Animate a part → preview its motion | Pinning a tool changes access, applying changes the draft | Fold Advanced then More tools. Check focus and shortcut conflicts. |

## Bringing to life

[Motion picker](../../src/swimming/motion-picker.tsx) · [Swim steps](../../src/swimming/workshop/use-workshop-navigation.ts) · [Companion](../../src/controls/encounters/companion-menu.tsx) · [Movement comparisons](movement.md) · [Ability trials](../../../../tests/playwright/fjordfall/ability-trials.spec.ts)

| Screen and subject | Main task → likely action | Easy to confuse | Safe exit and risk |
| --- | --- | --- | --- |
| **Wake up** | Start moving → Swing → Choose how to play → Fly or Swim | Keep movement opens 3D. Choosing a move places a copy and starts play. | Change movement returns to the preview. Back to drawing exits. Check the destination before launching. |
| **Bring to life** | Choose movement → Customise or launch now | A recommendation can differ from what this world supports | Back to Shape. Check previous choice. |
| Abilities | Add behaviour → test selected ability | Keep ability edits the model, testing runs a trial | Back without keeping. Check original ability. |
| **Springboard demo** | Understand bouncing → watch | Watching differs from running your own trial | Close demo. Check draft unchanged. |
| Swim preview | Fit swimmer → choose water and preview | Swim now may require another world | Back one step. Verify selected water on return. |
| **Swim direction and fin** | Align fish → Keep corrected orientation | Fin direction differs from turning the camera | Back before keeping. Check prior heading. |
| **Edit swimming** | Revise existing swimmer → Done | Completing settings differs from applying the resident edit | Cancel to Workshop. Reopen stale drafts. |
| **Wings**, flight | Prepare flight → Keep Fly | Fly now launches, fitting a wing adds a part | Cancel to Workshop. Check paired wings. |
| **Wheels**, driving | Set up vehicle → Test cart | Keep Drive changes movement, Gas drives during play | Leave trial before keeping. Check wheel fit. |
| Walk | Travel upright → Walk now | The drawing can walk independently of the avatar | Back before launch. Check who moves. |
| Crawl | Travel low → Crawl now | A different gait can change ground clearance | Back before launch. Check rough ground. |
| **What if** | Compare alternate forms → try a variation | Keep both adds a variant, transforming changes active form | Back to my drawing. Check linked versions. |
| **First friend** | Decide who follows → Come with me | Stay here leaves the friend in place | Back to Play. Check prior follower. |
| **My companion** | Care for a friend → select activity | Send home moves it, Forget removes the relationship | Close to Play. Check confirmed removal separately. |
| Personality | Shape reactions → choose temperament | Greeting tests a reaction, favourite interactions persist separately | Back to companion. Check after reload. |
| Tricks | Teach behaviour → record or practise a trick | Performing an existing trick differs from teaching one | Return to companion. Check previous trick after interruption. |
| Companion home | Give the friend a base → decorate and save | Send home uses the house, Home leaves play | Leave after save or retry. Check house across worlds. |

## Placement

[Placement](../../src/world/placement/placement.tsx) · [Launch](../../src/world/launch/launch-placement.tsx) · [Saved arrival](../../../../tests/playwright/fjordfall/quiet-arrival.spec.ts) · [Wrong turns](effortless.md)

| Screen and subject | Main task → likely action | Easy to confuse | Safe exit and risk |
| --- | --- | --- | --- |
| Destination | Choose where this drawing belongs → inspect world name | Switching worlds differs from finding another spot here | Cancel to draft. Check destination on re-entry. |
| **Placement**, land | Position subject → drag it | Dragging empty space pans, tapping another object can stack | Cancel to caller. Check rotation survives a detour. |
| Air launch | Give flyer clearance → inspect launch area | Raising a preview differs from rising in flight | Back before launch. Check obstacles. |
| **Water in Archipelago** | Find depth → select water spot | Visiting another world differs from keeping a resident | Escape to placement. Verify original world. |
| **Add another swimmer** | Release a companion swimmer → Release fish | Another swimmer adds a resident, switching control does not | Cancel to Play. Check first swimmer. |
| Invalid or occupied spot | Resolve refusal → move or rotate | A moving-part warning may still permit placement | Cancel without keeping. Verify reason beside disabled action. |
| Move existing resident | Relocate one object → Move again then Keep here | Make another adds a second object | Cancel to previous position. Check ID after saving. |
| Duplicate | Place another instance → choose a new spot | Moving the preview should leave the source alone | Cancel before keeping. Count both worlds. |
| Confirmation and saving | Commit once → Keep here then wait | Saving copy and Saved mark different stages | Wait before switching. Home during saving must preserve intent. |
| Saved resident | Continue making → Draw another or Play | Edit tools → Draw revisits paper. Undo placement removes the resident | Move again to correct position. Check Undo and Redo after a failed save. |
| Resident revision | Change this instance → Edit creation then Apply changes | Editing a library copy leaves this resident alone | Cancel to selection. Verify linked copies. |

## Playing

[Session](../../src/controls/actions/session-bar.tsx) · [Focus actions](../../src/controls/session/focus-actions.tsx) · [Travel observations](travel.md) · [Context checks](../../../../tests/playwright/fjordfall/context-actions.spec.ts)

| Screen and subject | Main task → likely action | Easy to confuse | Safe exit and risk |
| --- | --- | --- | --- |
| **Play**, exploring | Reach an object → steer towards it | Guide points, Follow frames, Become steers | Release input then Home. Check held input after rotation. |
| **Play menu** | Find an activity → choose movement or camera | Opening a menu and freezing time are different choices | Close to Play. Check running game clock. |
| **My explorer**, wardrobe | Dress avatar → choose outfit and Done | Wearing wings differs from becoming a flyer | Cancel to Home. Check appearance on return. |
| **Creation 1 actions**, **Ferry actions** and long names | Act on nearby resident → Drive or edit | Customise changes action wording, Edit world enters Build | Escape to Play. Check Drive and Exit at narrow width. |
| **Become a drawing** | Switch controlled subject → choose and Become | Visiting a swimmer may put the avatar alongside it | Close before choosing or return to avatar. Check Dive appears. |
| Vehicle, flight or swim controls | Travel → hold Gas, rise or dive | A tap can end before sustained movement | Release then exit vehicle or form. Test a moved finger after rotation. |
| Pause and **Photo mode** | Frame a moment → freeze and capture | Back to freeze leaves time stopped, Resume runs it | Resume to Play. Verify speed and input. |
| **Trip shots** | Frame movement → choose camera preset | Following a companion changes view without taking control | Close to Play. Check previous viewpoint. |
| **Meet Bramble**, **Meet Glim**, **Meet Kite**, **Meet Pip**, **Meet Skim**, **Meet Tumble** | Bring this character in → Place in this world | Meeting previews a resident, Keep commits it | Back out before keeping. Check each character’s placement. |
| **Invite Pip** or **Invite Bramble** | Give a destination → choose meeting place or seat | Sending someone through a door differs from going there yourself | Back without inviting. Check no destination was set. |
| **Draw together** | Turn shared marks into an object → Preview here | Preview and placement are separate | Cancel to Play. Check marks when reopening. |
| **Tide gate** | Operate passage → connect drawing | Attaching a rope and pulling it have different effects | Back to Play. Check attachment before leaving. |
| Exit and resume | Take a break → Home then Continue | Edit world enters Build. A fresh launch may start ashore | Use same session to recover controls. Check moved fish remains visible. |

## Adventures

[Chooser](../../src/games/adventures.tsx) · [Results](../../src/controls/game-score.tsx) · [Game editor](../../src/games/editor/game-editor.tsx) · [Return checks](../../../../tests/playwright/fjordfall/adventure-return.spec.ts) · [Bridge outcomes](../../../../tests/playwright/fjordfall/broken-bridge.spec.ts)

| Screen and subject | Main task → likely action | Easy to confuse | Safe exit and risk |
| --- | --- | --- | --- |
| **Adventures**, ride selection | Start a mission → choose ride and start | Selecting a ride differs from starting with it | Back to list or Cancel to caller before launch. Check pending start. |
| Rescue | Reach three goals → hold Gas | One press can pass several goals, Restart clears progress | Home then Continue. Check score after rotation. |
| The Lost Lighthouse | Relight beacon → sail towards light | Replay starts again, Keep opens an editable harbour | Return after result. Check boat on replay. |
| The Broken Bridge | Deliver parcel → cross and deliver | Reaching the far side differs from completing delivery | Home for a break. Check parcel on return. |
| Goals and hints | Find next objective → follow prompt | Hiding help leaves tracking active, restart resets it | Dismiss hint. Check credit after save. |
| Finish and restart | Read score → Replay for another attempt | Play again can start another round, resetting series clears totals | Edit to leave for authored course. Check short-screen results. |
| **Keep crossing** | Save outcome → Create Bridge Village or Story Harbour | Each creates a different editable world | Close before creation. Check original course. |
| Custom games | Build a course → set rules then test | Replacing the game differs from editing a goal | Cancel replacement or leave trial. Reopen to check authored rules. |

## Building

[Inspector](../../src/world/build/inspector.tsx) · [Mechanisms](../../src/parts/mechanism-tools.tsx) · [Wiring](../../src/world/build/machine-connections.tsx) · [Assembly checks](../../../../tests/playwright/fjordfall/inventions.spec.ts) · [Rules](../../../../tests/playwright/fjordfall/logic-blocks.spec.ts)

| Screen and subject | Main task → likely action | Easy to confuse | Safe exit and risk |
| --- | --- | --- | --- |
| **Editor**, Build | Choose what to change → select object or terrain | Camera-only gestures move view, brush gestures change world | Hide tools or Home. Check selection. |
| **Terrain preview** | Inspect landscape → Replace terrain | Adding scenery leaves the underlying land in place | Cancel to Editor. Check stale weather. |
| **Landmarks**, scenery | Add a structure → choose Boathouse | A single landmark can enter placement, a pack can add several objects directly | Close before adding or cancel preview. Verify Undo scope. |
| **Quick build** | Build while exploring → choose kit | Edit terrain exits play, Draw opens paper | Back to Play. Check viewpoint. |
| **Build selection** | Modify one structure → long press then choose action | Deselect releases target, Delete removes it | Deselect. Check target after Undo. |
| **Repeat creations** | Populate a row → inspect count then place | Repeat commits a batch, Duplicate prepares one | Cancel to selection. Count after Undo. |
| **Combine drawings** | Assemble an invention → choose part and Attach part or Attach pair | Pair wings previews two, Front previews one | Cancel before attaching. Check original drawing. |
| **Find pairs** | Match moving parts → review then Apply | Matching parts differs from keeping flight | Cancel to Workshop. Check unmatched parts. |
| **Moving part**, joints | Articulate one part → choose hinge and Keep motion | Attaching determines position, joint determines travel | Cancel to selection. Check pivot. |
| Motors | Power a joint → set drive then test | A test runs movement, applying stores settings | End trial. Check authored pose. |
| Crane | Move cargo → connect and lift | Moving the crane differs from lifting the load | Release controls and end trial. Check cargo position. |
| Delivery line | Route cargo → connect belt and test | Adding a line differs from running a delivery | End test. Check saved connections. |
| Switches | Control a device → connect source and target | Toggling tests state, rewiring changes future signals | Return to selection. Check old wire after Undo. |
| Rules | Specify response → order conditions and actions | Switching views changes presentation, reordering alters execution | Return to Rules. Check missing targets before testing. |

## Personal work

[Library](../../src/library/collection/library-panel.tsx) · [Files](../../src/library/world-files.tsx) · [Account](../../src/library/account-copies.tsx) · [Visit and trial observations](library.md) · [Restore checks](../../../../tests/playwright/fjordfall/backup.spec.ts)

| Screen and subject | Main task → likely action | Easy to confuse | Safe exit and risk |
| --- | --- | --- | --- |
| **My library**, collections | Find a familiar picture → open folder or card | A draft, a saved creation and a whole world have different scopes | Close to launcher. Check scroll when two cards share a name. |
| Linked resident | See the original → Visit or change it → Edit in the named world | Try a copy runs a trial, Edit a copy opens a separate draft | Back from trial to same card. Cancel an edit to keep the resident. Check refusal with occupied paper. |
| Review placements | Bring a placed version up to date → inspect links | Detach breaks the link, updating changes a resident | Cancel update. Check which locks apply during Play. |
| Living gallery | Browse saved work → inspect portrait | Exhibits show the latest saved versions. Choose Past version on a library card to see earlier work | Back to library. Check focus after reload. |
| **My patterns** | Reuse a surface → choose pattern | Import adds a preset, applying changes art | Escape to library. Check Worlds caller too. |
| **My recipes** | Reuse motion → select recipe | A recipe and a moving resident are separate saves | Escape to library. Check current animation. |
| Picture story | Arrange story → Play my adventure | Keep story retains the result, Play tests order | Edit world or Back to games. Check missing roles. |
| **My Fjordfall Album** | Revisit postcards → inspect a picture | Open Play leaves the collection, selecting pages prepares sharing | Back to library. Check private pages remain unselected. |
| **Preview gift** | Check selected drawings → download gift | A file copy differs from a live invitation | Cancel before downloading, Done afterwards. Check included pages. |
| Import world | Open file → choose a valid world | Import creates a copy, restoring a library reconciles histories | Dismiss picker. Check damaged and late files. |
| Export world | Protect this scene → download file | A world export can omit private workspace edits | Close after download. Check file before replacement. |
| Backup and recovery | Recover collection → preview histories | Keeping both differs from choosing one history | Close before restore. Check conflicting versions. |
| Delete preset | Remove one saved item → check name before Confirm delete | Identical names can hide different versions | Choose Keep to cancel. Verify surviving copy. |
| Account copies | Retrieve remote versions → Enable sync or Refresh account | Sharing a code lets others keep a copy, syncing sends to the account | Leave before sharing. Check selected version and pending status. |

## Shared worlds

[Invitation choices](../../src/multiplayer/together.tsx) · [Review](../../src/multiplayer/host-controls.tsx) · [Departure](../../src/multiplayer/room-copy-actions.tsx) · [Multiple clients](../../../../tests/playwright/fjordfall/multiplayer.spec.ts) · [Departed host observations](coverage.md#after-the-host-leaves)

| Screen and subject | Main task → likely action | Easy to confuse | Safe exit and risk |
| --- | --- | --- | --- |
| **Play together** | Decide who owns the session → Host or Join | Show, Story and Gift expose different selections | Cancel to launcher. Check current project. |
| Host invitation | Check what visitors see → review scope and role | Sharing placed objects differs from sharing canvas | Back before hosting. Check View only default. |
| Join | Enter invited world → supply code and Join | Opening a local copy has no live host | Cancel before joining. Check expired codes separately from departed hosts. |
| Guest, read-only | Explore permitted work → view scene | Watching does not grant editing or placement | Leave via confirmation. Check prior solo work. |
| Host permissions | Grant access → set participant role | New invitation defaults and current guest permissions differ | Collapse controls. Verify changes with the guest. |
| Guest workshop | Propose a change → submit for review | A draft preview can differ from accepted export | Preserve work before leaving. Check revoked permission. |
| Host review | Compare original and draft → Approve changes | Return draft declines publication | Leave pending if unsure. Check both clients’ revisions. |
| Show or story preview | Share selected content → inspect included drawings | Allowing remix grants a lasting copy | Back before launch. Check private canvas excluded. |
| Disconnect and reconnect | Recover session → rejoin and compare revision | Local copy captures accepted work only | Export before leaving if available. Check unaccepted edits after physical network change. |
| Leave room | Restore solo project → save accepted revision then leave | Save local copy uses browser profile, Export downloads, leaving discards pending drafts | Cancel to stay. Wait for local save. |

## System states

[Startup and writes](../../src/world/studio-files.ts) · [Input](../../src/controls/input/player-input.ts) · [Offline checks](../../../../tests/playwright/fjordfall/offline.spec.ts) · [Recovery observations](recovery.md) · [History](history.md)

| State and subject | Main task → likely action | Easy to confuse | Safe exit and risk |
| --- | --- | --- | --- |
| Empty storage | Start first project → Create | An unreadable slot can resemble first use | Return Home. Check recovery notices before replacing anything. |
| Busy opening | Wait for requested world → verify title | A loading frame gives no evidence of an empty scene | Let opening settle. Check rejected switches. |
| Busy saving | Protect pending work → wait for Saved | A stored world can still have an outstanding draft | Stay or Continue from Home. Check repeated taps. |
| Unavailable storage | Rescue work → Export | A visible drawing may exist only in memory | Verify backup before closing. Check what the file includes. |
| Denied full screen | Keep working → use existing layout | A display refusal differs from a save error | Back from Settings. Check touch targets. |
| Full storage | Protect last good copy → free space then retry | Overwriting another draft can destroy the fallback | Keep current session open. Verify previous draft separately. |
| Conflict between tabs | Preserve both edits → export local work first | Reload takes the other writer’s version | Reload only after rescue. Compare names and content. |
| Failed world save | Finish current write → Retry | Drawing again can obscure the failed action | Stay with affected world until saved. Check resident count. |
| Failed draft save | Recover selection → Retry draft save | Placing again may duplicate an already saved resident | Continue after recovery. Check selection offline. |
| Stale data | Reconcile old preview → reopen latest selection | Reapplying old choices can replace newer work | Cancel preview. Verify target and revision. |
| Offline | Resume installed local work → Continue | Local access says nothing about room or account connectivity | Save before closing. Check cold launch without cache separately. |
| Backgrounded | Stop input → release before switching away | Screen rotation and OS interruption deliver different events | Return without holding. Check unfinished strokes on hardware. |
| Restored | Identify surviving work → inspect world, draft and controls | Continuing a live session differs from reopening durable state | Home before starting fresh. Check identity, pose and save status separately. |
