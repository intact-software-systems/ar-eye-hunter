# Fjordfall · Anything I draw comes alive

**Product proposal for living drawings and inhabited worlds**

A child arrives in Fjordfall. On a rock near the path, a little kettle with
feet is watching a butterfly. The child steps closer. The kettle turns one
eye towards them, hops in surprise and peeks out from behind its lid.

The child taps the kettle and chooses **How did you do that?** A close-up
shows the blinking eye. They choose **Try the eyes on mine**, draw a wonky
yellow boot and put an eye on the heel. They keep the face, then place a
copy on the path. The boot looks at the kettle. The kettle looks back.

The next question belongs to the child. _What if my whole house could do that?_

## The promise

A player from age eight should discover a trick by watching, try it on any
drawing and invent a second use without following a tutorial. A returning
builder should be able to walk into a quiet world and get straight to work.
The best evidence of success is a creation the designers never thought of.

[Living drawings](fjordfall-living-drawings.md) introduced the lagoon and
the fin. [Wings and wheels](fjordfall-wings-wheels.md) let the same drawing
drive and fly. The [current workshop](../../apps/fjordfall/player-guide.md#fly-or-drive-a-drawing)
also offers animation, walking and companion recipes.

## Play the experiments on PR #1181

Start with [the awakening and personality goals](fjordfall.md#a-living-imagination-playground) and [try both with one drawing](../../apps/fjordfall/player-guide.md#wake-up-a-drawing).

1. [Give your drawing a face](../../apps/fjordfall/player-guide.md#give-a-drawing-a-face).
   Try a single painted block or put a pair of shy eyes on a moving boot.
2. [Meet Pip](../../apps/fjordfall/player-guide.md#meet-pip) in a new quick
   Fjordfall world. Save a private draft and decide whether to place a
   copy. The suggested size and position leave space for the encounter.
   Change either before confirming.

3. [Meet five more neighbours](../../apps/fjordfall/player-guide.md#borrow-a-trick).
   A drawing can swim with Skim's fin, hop like Tumble, glow like Glim,
   ride along in your hands like Bramble's cart or drive and fly like Kite.

[A hand-drawn letter and Pip looking at each other after placement](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/first-play/phone-pip-glance.png)

[The revised trial order](../../docs/decisions/fjordfall/fj40.md) brings all
six encounters into the solo experiment. We still need to watch first-time
players and measure real phones. Use those results to decide which encounters
to keep, simplify or move. Starter remixes and additional kits remain ideas.
[Face placement](../../docs/decisions/fjordfall/fj38.md) and
[resident ownership](../../docs/decisions/fjordfall/fj39.md) describe what
stays with the drawing and what stays on the device.

## Two ways to begin

| When I want to…                   | What I can do                                                                                         |
| --------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Make something I already imagined | Start drawing → Make 3D → Bring to life → Face. Try a reaction, keep it or undo it.                   |
| Find an idea                      | Choose world → Meet residents → approach a character → borrow one trick.                              |
| Build in peace                    | Switch off Meet residents before entering, or hide them during play. Blank world always starts empty. |

Both paths lead to the same workshop. No character, quest, account or
recognisable body shape is required. Keep the original pixels, names, colours
and hand-edited tracks. Let the player choose which parts to add, reposition,
flip, tint or remove. A face can watch from a moving car or a stationary door.

## Optional neighbours

**Recommended starting point.** Offer **Meet residents** beside the world
choices, visibly on for a first visit to a supported new solo landscape.
Show a tiny portrait of who lives there. One tap turns it off. Remember the
last explicit choice on this device for future new worlds. Never silently
populate existing saves, imports, challenge worlds, shared rooms or the
player's private drawing canvas.

A world with residents opens with one character already doing something
within sight of the starting point, clear of the path. No pop-up, speech
required, camera takeover or reward for paying attention. A player who
walks past can build immediately. Later encounters can live near landmarks,
where there is a reason to look around.

- **Notice.** A short, recognisable action repeats with a generous rest.
  Approach to see a different reaction. Walk away and the character resumes
  its own activity. It never follows without invitation.
- **Borrow.** Show the parts and behaviour behind the trick in plain words.
  Offer **Try on my drawing** and **Draw something new**. Start in a private
  preview. Explain any incompatible behaviour before replacing it. Cancel
  returns to the encounter with the previous work intact.
- **Remix.** Later, **Make my own version** could open an editable starter
  drawing of the character. Show the idea first so players can invent their
  own shapes. A kept copy belongs to the player.
- **Make room.** **Hide residents** takes effect immediately. **Show
  residents** brings back only the built-in cast. Remember that choice per
  local world across reloads. Keep residents out of the build list, object
  count, undo history, exports, collisions, rule targets and challenge
  progress. A borrowed trick or kept copy survives hiding its teacher.

Keep the cast visually simple. Use the same chunky shapes and limited
palette as the starter drawings, so children can imagine drawing one
themselves. Let the player’s colours stand out.

A busy town would offer variety but make it harder to see whose work matters.
A separate showcase would preserve an empty start but lose the chance
encounter. Offer one neighbour per landscape and keep Blank world empty.

## A cast with something to teach

Players can explore the [seven landscapes](../../apps/fjordfall/src/terrain/landscapes.ts).
Each character demonstrates one idea that works on an unrelated drawing.

| Landscape   | What the player sees                                                              | What they might invent                     |
| ----------- | --------------------------------------------------------------------------------- | ------------------------------------------ |
| Fjordfall   | **Pip**, the shy kettle, peeks out and makes eye contact.                         | A door that wakes up when someone knocks.  |
| Archipelago | **Skim**, a paper ray, flicks its fin, swims to food and rests.                   | A swimming sandwich with a tail.           |
| Highlands   | **Tumble**, a stone goat, folds its legs and springs onto a ledge.                | A walking cabin that hops over streams.    |
| Snowlands   | **Glim**, a woolly lantern, shakes off snow and glows at dusk or when approached. | A scarf that glows near a friend.          |
| Grasslands  | **Bramble**, a wheeled beetle, picks up a tiny apple cart.                        | A wheeled picnic hamper I can carry.       |
| Sky Islands | **Kite**, a little mail cart, rolls to the edge and unfolds its wings.            | A flying post office that lands on wheels. |
| Blank world | No residents, hints or automatic scenery.                                         | A stage where every idea is the player's.  |

## Where the creative tools could go

| Direction                                                           | Player experience                                                                                                                                                                                                                                                                                                                                     | What Blender could contribute                                                                                                              |
| ------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Faces and personality                                               | Try Curious, Shy, Sleepy, Playful and Grumpy on the same potato. A blink, glance or ear twitch makes the difference readable.                                                                                                                                                                                                                         | Small eyes, lids, brows, mouths, cheeks, ears, tails and antennae with short expressive clips.                                             |
| [Walking and crawling](fjordfall.md#walk-and-crawl-with-my-drawing) | Steer a house on two boots or a refrigerator on six legs. Watch the feet settle when stopped.                                                                                                                                                                                                                                                         | The first two gaits fit joints in Three.js. Future art could include eight legs, tentacles, tracks and springs with a clear contact point. |
| [Transformations](fjordfall.md#transformations)                     | Drive, take flight and land in one drawing. Explore opening fins at a jetty and surfacing to fly. Let the player decide when to switch.                                                                                                                                                                                                               | Hinged wings, retractable axles, propellers, opening shells and inflatable floats. Water transitions need new movement rules.              |
| Companions                                                          | [Name a drawing and travel together](fjordfall.md#take-my-companion-along). [Fly or swim together](fjordfall.md#fly-and-swim-together), [go on adventures](fjordfall.md#my-drawing-helps-on-adventures), [take turns copying tricks](fjordfall.md#teach-my-companion-tricks) and [build and decorate a home](fjordfall.md#build-my-companion-a-home). | Expressive idle poses, wearable accessories and attachment points that follow motion.                                                      |
| [Automated delivery lines](fjordfall.md#automated-delivery-lines)   | Detect another drawing or free cargo, trigger a switch and transfer the parcel to the next machine.                                                                                                                                                                                                                                                   | Show active connections and manage waiting parcels.                                                                                        |
| [Mobile cranes](fjordfall.md#mobile-cranes-and-grippers)            | Drive a drawing with a gripper or fly over a parcel and winch it up. Deliver it to another machine.                                                                                                                                                                                                                                                   | Hover alignment and landing markers.                                                                                                       |
| [Delivery lines](fjordfall.md#cranes-and-conveyor-belts)            | Fit a gripper or belt to a drawing or a part and hand a parcel between machines in solo play.                                                                                                                                                                                                                                                         | Landing previews and height guides.                                                                                                        |
| [Invention physics](fjordfall.md#invention-physics)                 | Push a line of crates or lift another drawing onto a vehicle and deliver it in solo play.                                                                                                                                                                                                                                                             | Loads on uneven ground.                                                                                                                    |
| [Working inventions](fjordfall.md#working-inventions)               | Fit motors and hinges to combined drawings and control them with switches. Build a rescue crane, a musical staircase or a ferry that carries a passenger. Connect parts to existing rules.                                                                                                                                                            | Seats, magnets, lamps and instrument keys.                                                                                                 |
| Living landscapes                                                   | Paint a patch of flowers that opens as a creature passes. Place a turning mill or a working harbour.                                                                                                                                                                                                                                                  | Small coordinated sets of plants, wildlife, moving landmarks and lighting cues.                                                            |
| Riders and inhabitants                                              | See an explorer climb aboard a hand-drawn bus or a neighbour sit on a dragon.                                                                                                                                                                                                                                                                         | Rigged characters, reusable actions and named hand and seat attachments.                                                                   |

Prefer parts a child can combine over finished models they can only collect.
Try feet next if children ask why Pip can hop and their boot cannot. If they
return to show Pip a new drawing, explore companions first. Treat those as
signals to investigate, not a fixed release order.

## Three playable experiments

When testing with new players, run the [original discovery study](fjordfall-living-drawings.md#how-we-will-know).
Keep the first visit free of hints. Test the residents separately so seeing
a finished trick does not influence discovery in the drawing workshop.

### 1. My drawing notices me

In **Bring to life → Face**, offer one blinking eye or a pair. Let the
player tap a visible block or use the keyboard to place it. Preview **Curious**
looking towards a visitor and **Shy** glancing away. Let the player use a
painted eye as the location without painting over it. Offer a removable lid
or a separate eye. A still preview shows the expression with motion reduced.

**Proof.** Try one block, an open scribble, a painted face and the winged boot
with Bob already running. Approach, pause, leave and return. Check that the
reaction is readable, the face stays attached through animation and reshaping,
and no drawing disappears from the phone preview. If its support is removed,
offer a new location or removal. Keep is one undoable edit. Cancel changes
nothing. Verify reopening offline and importing a copy in a fresh browser.

### 2. Pip shows me how

Start with the standard Fjordfall solo landscape and one resident. Pip's
eye trick uses the same controls as the first experiment. The lid and hop
give Pip character. Only offer tricks that players can actually reuse.
Show a simple action prompt on approach and let the player ignore it.
**Keep** saves the face on the draft. Offer **Place in this world** as a
separate choice. Let the player position and confirm the copy. If they
place it near Pip, the two exchange a glance once, then resume their
usual reactions to the player. Keeping a draft alone never places it.

**Proof.** From a clean start, find Pip without directions, borrow the eye,
keep it on an original shape, place a copy and hide Pip. Reload, export
and import. Verify the creation and its expression survive and no resident was saved as player
content. Repeat with residents off, on Blank world and after cancelling.
Check both touch and keyboard. Block the model download, change the terrain
under Pip and build over the meeting spot. Pick a safe nearby site or omit
the encounter. Never move player work or delay entry to make space.

### 3. Borrow a trick in another landscape

Enter a Quick world and wait before walking. Watch the demonstration repeat,
approach the character and try both settings on an unrelated drawing. Cancel
one attempt. Keep another and check **My creations** before placing it. Hide
the resident, reload and export. Only confirmed player work should travel.

Skim's pool is scenery on a dry clearing. The swimmer uses the world's actual
water. Tumble offers a back-and-forth hop. Glim's glow responds to a visitor.
With Bramble, the player lifts the wheeled drawing, just as the beetle lifts
its cart. A working gripper would need a separate tool. Kite's copy can both
drive and fly. The demonstrations combine original shapes with existing
Blender eyes, fins, wheels and wings. This keeps the same file format.

## What to reuse and what to prove

- The [lagoon encounter](../../apps/fjordfall/src/home/lagoon.ts) demonstrates
  a reaction on approach. A [new world](../../apps/fjordfall/src/world/fjord-world.ts)
  starts with no player objects. Keep built-in residents separate from those
  objects and derive suitable sites from the landscape, seed and current
  terrain. Keep local visibility preferences separate from exported work.
- Use the [existing Blender workflow](../../scripts/prepare-game-assets/README.md)
  for original editable models, tints and clips. Start with rigid pieces
  supported by the [Three.js loader](../../packages/game-assets/three/three-rigid-models.ts).
  Test a rigged rider and named attachments separately before extending the
  shared runtime. No automatic skeleton fitting is required for a drawing.
- Fjordfall decides when a character notices, lands, lifts or lets go.
  Blender shows the result. Keep play possible with a simple built-in
  substitute, missing art, reduced motion or Low graphics. Compare offline
  bytes, time to first play and slow frames against the same empty world on
  a phone in the deferred trial. Repeat with each landscape and its own quiet start.
- Keep the first trials solo. [The travel design decision](../../docs/decisions/fjordfall/fj37.md)
  explains today's transfer limits. Shared residents would need agreement
  about who controls their behaviour and what copies can travel between worlds.

## Compare the same world on a phone

Run this separately from player sessions. Use a test profile, a physical
phone and a remote browser inspector. Serve the production build from a
trusted HTTPS origin. Keep the phone, browser, orientation, graphics and
build fixed. Use a fresh quick Fjordfall world each time. The
[starter](../../apps/fjordfall/src/terrain/starter-terrain.ts) uses seed 7,
size 256 and no player objects. Let the offline download finish first.

From the repository root, build the app and print the
[measurement script](../../tests/playwright/fjordfall/phone-probe.ts)
for the inspector. Review the script before running it.

```sh
npm --workspace fjordfall run build
node --disable-warning=ExperimentalWarning -p "require('node:module').stripTypeScriptTypes(require('node:fs').readFileSync('tests/playwright/fjordfall/phone-probe.ts','utf8'))"
```

1. Open **Choose world → Quick world**. Set **Meet residents**. Run the
   printed expression once in the phone page’s console, then tap **Fjordfall**.
2. Keep the page visible and leave the controls alone until the result
   appears (60-second timeout). Check that the reported choice and the scene agree. Record
   errors or missing measurements separately. Never enter zero for missing data.
3. Repeat in order **off, on, on, off, off, on**. Record the phone model,
   browser version and build once. Keep the six results in order.

Compare the median time from tap to first indexed WebGL draw in Play,
the 95th percentile frame interval and the number of intervals above
33.3 ms out of 90. Skip the first gap during the transition into Play.
The first draw measures submission to WebGL. The
display may update later. Cached response body bytes measure the offline
app shell. Both choices install the same build, so this comparison cannot
isolate how much space Pip's model adds. Repeat inconsistent results before
changing rendering. Check each landscape separately.

## How we learn whether it helps

Invite five first-time players aged eight or older to make something in two
short sessions. Vary which start comes first, with Pip or without. Give the
same prompt, **“Make something you would like to show me.”** Avoid naming the
workshop tools. Keep drawings on the device and observations anonymous. Record what
each player notices, time to their first original
edit, whether they try a trick on a different shape and what they invent next.
Then ask them to make the world quiet and bring the resident back.

As an initial usability target, look for at least three of five borrowing
a trick for their own drawing unaided and four of five finding the quiet
option. Watch for copying without experimenting, confusion over ownership
or a slower start for builders. If Pip distracts more than helps, try an
opt-in invitation or move the encounter farther from the starting point.
This is a proposed study. Five sessions per condition can expose confusion
but cannot establish a general preference.

### Observer sheet

Use a fresh local profile for each participant. Alternate the starting
condition. Set up each session in a new quick Fjordfall world on the same
device. Give no hints until the independent part ends. If help is needed,
mark the step as assisted. Keep names, recordings and artwork out of the notes.

| Record once per session                                      | Observation |
| ------------------------------------------------------------ | ----------- |
| Anonymous session number, input device, order, Pip on or off |             |
| First thing noticed and time to first original edit          |             |
| Borrowed a trick on a new shape without help                 |             |
| Next idea or second use, in the player's words               |             |
| Could tell which work belonged to them                       |             |
| Found Hide and Show after the quiet-world request            |             |
| Where help was needed or building slowed down                |             |

Use the Pip-on session for the borrowing and quiet controls counts.
For each player, compare time to the first original edit across both starts.
Record “no edit” when appropriate. Look at the two starting orders separately
in case a player learned the controls during their first session. An idea
for a different character and a spontaneous search for one are distinct
observations. Record what prompted the search before suggesting another world.

Count independent successes separately from assisted ones. Keep the
[original two-minute discovery task](fjordfall-living-drawings.md#how-we-will-know)
separate so exposure to Pip does not teach that task in advance.
