# Fjordfall · Graphics and atmosphere

**A living Nordic world** · [Fjordfall product plan](../../plans/active/fjordfall.md) · [Living worlds](../../plans/active/fjordfall-living-worlds.md)

A child draws a yellow fish and releases it from a timber jetty. A ring
spreads across the shallows. The fish slips under the reflection of a red
boathouse and the reeds bend in a gust. That evening the child returns
with a lantern they drew. Its light reaches the water before they do.

We want a world worth visiting before the first drawing, and a world that
feels like yours after it. The test for every effect is simple. Can you
still pick out your fish, tell what it just did and see where to go next?

## Art direction

Use a Nordic storybook palette. Group distant mountains into cool, simple
silhouettes. Give nearby timber, stone and foliage broad shapes and a few
handcrafted details. Reserve the strongest contrast for the player's
colours, faces and useful landmarks. Leave open ground for building and
quiet stretches of water where a single ripple means something.

Keep **Blank world** empty. Respect the choice to hide residents, let
players turn off ambient wildlife and keep fixed daylight available.
A player can enjoy a quiet workshop without maintaining a village, waiting
for a season or returning on a schedule.

## Exploring the twelve phases

Each phase pairs a design goal with a playable example. Start with a
drawing you recognise, then change the light, surface or weather around
it. To begin with a purpose, go straight to [the five adventures](#phase-12--new-fantasy-landscapes).
To compare a scene, keep its seed and camera the same and use [Photo mode](README.md#freeze-and-take-a-photo).

## The original cove

The [starter cove](src/scene/landscape/water/create-fjord-water.ts)
already approximates reflections of its bridge and skyline. Editable
landscapes have [underwater lighting](src/scene/landscape/water/underwater-light.ts),
[daylight and fog](src/scene/landscape/daylight.ts),
[precipitation](src/scene/landscape/precipitation.ts)
and a [northern sky](src/scene/landscape/create-northern-sky.ts).
The [clear-night photo](first-play/phone-northern-sky.png)
and [Broken Bridge crossing](first-play/phone-broken-bridge.png)
show the starting look.

## Water and wind

### Phase 1 · Living water

[Compare the same painted lake by day and night](README.md#watch-the-shoreline).
The [surface decision](../../docs/decisions/fjordfall/fj61.md#fj61) explains
why editable shores use the neighbouring terrain and the visible sky.
[Follow the boat through a turn](README.md#follow-a-wake)
to see how [short trails](../../docs/decisions/fjordfall/fj62.md#fj62)
preserve the shape of a crossing until the water settles.

**I can follow my drawing by the trail it leaves.** Start in Archipelago.
Swim beside a companion, take a homemade boat out past the shallows, turn
back and stop. Let the wake tell the story of the turn and gradually fade.

- Blend turquoise shallows into deeper blue. Keep the bottom visible close
  to shore. Break the waterline with narrow bands of foam and small sun
  glints. Reflect the sky and aurora where the frame budget allows.
- Make a ring when a creation enters water. Draw a wake behind surface
  travel, with a lighter trail for a swimming companion. A stationary
  boat, a submerged fish and a flyer above the surface leave no boat wake.
- Follow the edited shoreline. Raising a bank should remove foam and
  ripples from dry ground. Use actual water contact and accepted movement.
  Keep the cove's fixed bridge reflection out of player-designed worlds.
- Retain a simple Low surface. Freeze decorative motion with reduced motion
  and pause. Clear old trails after a teleport, replay or world change.

**Proof.** Capture the same crossing at noon and midnight, above and below
water. Repeat after a terrain edit and offline reload. Check that the
player can still see the Sunstone in The Lost Lighthouse and the gold
landing area in The Broken Bridge. Verify that different graphics settings
produce the same travel and delivery result.

If players can read depth and movement, explore waterfall spray, bubbles,
drifting kelp, reflections of nearby creations and bioluminescent coves.

#### Can I still see my drawing?

Compare a six-block charcoal cross on the left, a single gold block on
the right and the pearl ahead. These are fixed views of an imported reef
in Archipelago, seed 44, with the bank raised beside the route. The
surface and diving variants place the targets at the player's depth.
Each photo matched its online counterpart after reopening offline and
selecting High again on a WebKit phone profile with reduced motion.

| View | Noon | Midnight |
| --- | --- | --- |
| Surface | [Bank and pearl](first-play/phone-crossing-noon-surface.png) | [Night crossing](first-play/phone-crossing-midnight-surface.png) |
| 2.4 m underwater | [Sunlit reef](first-play/phone-crossing-noon-reef.png) | [Dark reef](first-play/phone-crossing-midnight-reef.png) |

The diving photos above show the earlier lighting. Compare the same raised
bank with the [current noon light](first-play/reef-daylight.png), the
[previous midnight light](first-play/reef-before-midnight.png) and the
[warmer moonlight](first-play/reef-moonlight.png). Start with the tiny gold
block on the right. Check that the pearl ahead stays cool and the charcoal
cross remains dark against the bank.

In a 390 × 844 Chromium touch view on High with reduced motion, local contrast
rose from 1.40 to 1.66 for gold, 2.22 to 2.34 for charcoal and 1.89 to 2.16
for the pearl. Noon stayed identical. Both new photos matched after offline
reload. The [browser check](../../tests/playwright/fjordfall/reef-visibility.spec.ts)
compares small patches of each drawing and its surroundings. Finding a drawing
unaided on a real phone remains an open question.

### Phase 2 · Wind and living vegetation

[Follow a gust past a painted pool](README.md#follow-the-breeze).
The [planting rules](../../docs/decisions/fjordfall/fj63.md#fj63) keep
the [five-part kit](../../assets/3d/fjord-meadow/) separate from editable
trees and player drawings.

**I can see a breeze travel from the meadow to the water.** Stand still
in Grasslands and watch a gust pass through grass, flowers, a pine crown
and the reeds along a pool. Follow its direction by watching a loose leaf.

- Give the scene one wind direction and gust rhythm. Stagger the response
  across distance. Anchor roots and trunks, bend tips and let heavier
  branches catch up. Keep flying, driving and swimming controls unchanged.
- Use the Blender kit of grass, flowers, reeds and a pine. Place
  repeated plants from the landscape seed, terrain and vegetation setting.
  Keep the spawn, paths, doors, parcel targets and building space clear.
- Remove displaced plants when the player edits a bank. Reopening the
  same world should restore the same planting. Keep Low and reduced-motion
  views still and recognisable, even when an optional model is unavailable.

**Proof.** Record a fixed-camera gust and a walk through the same patch.
Compare moving and still views. Edit, undo, cross a terrain boundary,
revisit offline and return to Blank world. Check for floating roots,
visible seams, plants blocking selection and growing resource counts.

## From light and materials to playable landscapes

### Phase 3 · Cinematic lighting and shadows

[Follow the light home](README.md#find-the-way-home-at-dusk)
and compare the same porch from the opposite bank. The
[lighting decision](../../docs/decisions/fjordfall/fj64.md#fj64) covers
glowing windows, warm spill, moving cloud shade and grounding shadows.

A cabin should feel welcoming from across the fjord. Let warm window and
lantern light reach surrounding surfaces. Explore contact shadows under
drawings, sunlight through trees, cloud shadows, morning mist and long
evening shadows. At twilight the player should still recognise a face,
distinguish a path from a drop and find a dark-coloured companion.

### Phase 4 · Handcrafted Blender environment kits

[See the six starting views](README.md#six-skylines),
open the [Blender kit](../../assets/3d/fjord-landmarks/) or read the
[placement rules](../../docs/decisions/fjordfall/fj65.md#fj65).
[Borrow a landmark](README.md#borrow-a-landmark)
explains how the [22 drawings](../../docs/decisions/fjordfall/fj66.md#fj66)
work with paint, attachments and motors.

Give each landscape a recognisable skyline and a few objects a player
would want to borrow for their own world. Offer reusable pieces with
editable colours and natural places to attach a drawing.

| Landscape | Distinctive pieces |
| --- | --- |
| Fjordfall | Timber cabins, pine ridges, stepped waterfalls and orange bridges |
| Archipelago | Red boathouses, fishing jetties, mooring posts and lighthouses |
| Highlands | Stone crossings, cairns, heather and mountain trails |
| Snowlands | Frosted pines, lantern posts, snowy roofs and frozen lake edges |
| Grasslands | Flower meadows, fences, farm buildings and working windmills |
| Sky Islands | Cloud banks, suspended ruins, turbines and falling streams |
| Blank world | An empty start with the same pieces available by choice |

### Phase 5 · Beautiful drawing materials

[Compare the dragon in three finishes](README.md#compare-drawing-finishes)
and see [how all ten styles preserve handling](../../docs/decisions/fjordfall/fj67.md#fj67).
Companion droplets, snow and tracks belong with the weather below.

Let a child compare a wooden dragon, a plush dragon and an ice dragon
side by side. Offer painted wood, clay, plush, glass, metal, crystal,
ice, paper, jelly and magical finishes. Try soft edges, outlines, expressive
eyes, footprints, droplets and snow on a companion's head. Keep the
original lines and colours recoverable. Applying a finish alone should
leave weight, grip, collision and the outcome of a race unchanged.

### Phase 6 · Interactive weather

[Follow the tracks](README.md#follow-the-tracks)
shows the same companion in rain and snow and compares two roofs.
[FJ68](../../docs/decisions/fjordfall/fj68.md#fj68) covers shelter and
temporary marks on the ground.
[Watch a shower clear](README.md#watch-a-shower-clear)
shows the weather cycle, falling stars and the lantern in fog.
[FJ70](../../docs/decisions/fjordfall/fj70.md#fj70) explains how the
sky and water share the play clock.

Make weather readable through its surroundings. Rain fills puddles, snow
takes footprints, fog catches lamplight and a rainbow appears after a
shower. Explore shelter, storm clouds and player-chosen magical weather
such as falling stars. Offer a calm alternative to flashes. Any wind or
ice that changes handling belongs to an explicit gameplay choice.

### Phase 7 · Wildlife and ambient life

[See the six visits](README.md#stand-still-and-look)
or inspect the [four painted animals](../../assets/3d/fjord-wildlife/).
[FJ71](../../docs/decisions/fjordfall/fj71.md#fj71) covers the quiet setting
and how to leave room for a player's creations.

Reward standing still. Puffins settle on cliffs, butterflies visit flowers,
fish jump, rabbits hide, whales surface in the distance and fireflies
gather near a companion. Let players choose a quiet world. Wildlife should
leave space for the [optional neighbours](../../plans/active/fjordfall-living-worlds.md#optional-neighbours)
and never compete with a player's companion for attention or controls.

With reduced motion, look for a still whale where the fjord opens out.
If the deep water is blocked but the shallows are clear, a salmon holds
its jumping pose instead. Turn off **Ambient wildlife** to leave the pool quiet.

### Phase 8 · Environmental drawing abilities

[Try six local effects](README.md#give-a-drawing-a-world-effect)
in solo free play. [FJ72](../../docs/decisions/fjordfall/fj72.md#fj72)
explains why a moving drawing keeps its own Start and Stop controls.
[Walk across a rainbow](README.md#walk-across-a-rainbow)
shows the separate [walking surface](../../docs/decisions/fjordfall/fj73.md#fj73)
over the cove and a trench.

Let players assign an effect to any shape. A flying shoe leaves a rainbow,
a refrigerator makes rain, a lamp warms the jetty and a wand opens flowers.
A drawn moon could bring out stars or a campfire could attract companions.
Make the affected area, duration and way to stop each effect clear. A
rainbow that carries a player needs an explicit bridge ability so everyone
can tell when it is safe to cross.

### Phase 9 · Living villages

[Build a mill](README.md#build-a-mill) in one edit
or borrow individual drawings. [FJ74](../../docs/decisions/fjordfall/fj74.md#fj74)
records how the workshop leaves room for a resident.

[Invite a neighbour](README.md#invite-a-neighbour)
to the bench, through the door or along for a ride. [FJ75](../../docs/decisions/fjordfall/fj75.md#fj75)
keeps the two-building delivery line running independently of the visit.

Return home to smoke rising from a chimney, a turning waterwheel and a
delivery line carrying parcels between buildings. Combine editable walls,
windows, furniture, paths, gardens and lamps with player-built homes.
Let invited inhabitants use seats, doors and vehicles, and keep a village
playable when the player chooses to hide its inhabitants.

### Phase 10 · Seasons

[Four seasons at the mill](README.md#four-seasons-at-the-mill)
shows one garden across the four looks. [FJ76](../../docs/decisions/fjordfall/fj76.md#fj76)
keeps existing water crossings and adds optional skating in winter.

Revisit one saved valley in spring blossom, summer midnight sun, autumn
mist and winter snow. Change the season on demand. Preserve buildings,
gardens and routes across changes. Give players a separate choice to make
a frozen lake traversable. Nobody loses progress by spending time away.

### Phase 11 · Cinematic cameras and albums

[Film a trip](README.md#film-a-trip) with six optional
views. [FJ77](../../docs/decisions/fjordfall/fj77.md#fj77) covers quick
exits, obstacles, water depth and the steady default.
[My Fjordfall Album](README.md#my-fjordfall-album)
adds focus, weather previews and local postcards. [FJ78](../../docs/decisions/fjordfall/fj78.md#fj78)
records the storage limits and privacy choices.

Let players frame a low driving shot, follow a companion, bank gently
during flight or pass smoothly below the surface. Offer skippable arrival
and awakening shots. Try depth of field in photo mode, weather
time-lapses and a private **My Fjordfall Album** of postcards. Keep a
steady camera available and give the player immediate control back.

### Phase 12 · New fantasy landscapes

[The Deep Blue](README.md#the-deep-blue) opens with
a homemade submarine. [FJ79](../../docs/decisions/fjordfall/fj79.md#fj79)
covers seabed travel and guidance.
[Cloud Kingdom and Dragon Island](README.md#cloud-kingdom-and-dragon-island)
add a high crossing and a warm rescue. [FJ80](../../docs/decisions/fjordfall/fj80.md#fj80)
covers altitude, companions and pickup visibility.
[The Enchanted Forest and The Forgotten Valley](README.md#the-enchanted-forest-and-the-forgotten-valley)
give a lantern and a machine new jobs. [FJ81](../../docs/decisions/fjordfall/fj81.md#fj81)
records how a light or a motor changes the destination.

Choose the next destination by the invention it inspires. Explore **The
Deep Blue** with a homemade submarine, **Cloud Kingdom** with an airship,
**Dragon Island** with a heat-loving creature, **The Enchanted Forest**
with a lantern or **The Forgotten Valley** with a machine that restarts an
abandoned workshop. Give each a distinct silhouette, palette, soundscape
and problem with more than one solution.

## How to protect the experience

### Blender and Three.js

Keep editable Blender sources for modular scenery, plant variants, rigs,
short clips, painted details and named attachment points. Use the existing
[asset preparation tools](../../scripts/prepare-game-assets/) and
[Three.js model support](../../packages/game-assets/three/) where they fit.
Share reusable loading and asset capabilities through Rallar. Fjordfall
owns the art direction, landscape choices and game rules.

Use Three.js for placement, light, water and reactions. Reuse geometry and
materials, instance repeated scenery and reduce detail with distance.
Keep visual effects separate from movement, collisions and shared game
outcomes. Prefer a simpler effect when a comparison shows little visible
benefit from extra work.

### Quality and access

| Setting | Visual priorities |
| --- | --- |
| Low | Strong silhouettes, simple water, still plants and inexpensive grounding shadows |
| Medium | Local ripples, moving plants, modest particles and warm lights |
| High | Richer reflections, shadow detail, wildlife animation and atmospheric depth |
| Ultra | Longer scenic views, denser decoration and finer water and lighting effects |

Keep every creative tool, route, interaction and objective available at
every quality. Apply reduced motion independently. Preserve the full
lightweight solo experience offline. Offer extra scenery packs on demand,
show their size before download and cache chosen packs for offline use.
If a pack is missing, keep the world editable with lightweight substitutes.

[Alpine Flowers](README.md#alpine-flowers) adds pink and violet bells
and blue spruce to Grasslands and spring meadows. Compare the same
[ordinary meadow](first-play/phone-base-meadow.png) with the
[optional kit](first-play/phone-alpine-meadow.png).
[FJ82](../../docs/decisions/fjordfall/fj82.md#fj82) explains how downloaded
art stays separate from the offline game.

### Compare Ultra on the lake and in the meadow

In **Settings → Graphics quality**, choose **Ultra**. Paint a lake in
Archipelago at X 0, Z 2 with radius 6. Look between the near bank and the
lighthouse. Short highlights cross the water in the direction of the breeze.
They fade between 5 and 16 metres from the camera. Reduced motion holds
the pattern still. High keeps the sky reflection and the quieter surface.

In Grasslands, look between the closest pines on the left. Ultra extends
grass from 23 to 26 metres and pines from 48 to 54 metres. This is easiest
to see on a wide display. The same five plant batches use the terrain
already in memory. Flower locations and building clearances stay the same.

| View | Earlier Ultra | Current Ultra |
| --- | --- | --- |
| Painted lake, still | [Open water](first-play/ultra-lake-before.png) | [Fine crests](first-play/ultra-lake-after.png) |
| Meadow, wide view | [Near pines](first-play/ultra-meadow-before.png) | [Far pines](first-play/ultra-meadow-after.png) |
| Lake in motion | [Earlier clip](first-play/ultra-lake-before.webm) | [Current clip](first-play/ultra-lake-after.webm) |
| Meadow in motion | [Earlier clip](first-play/ultra-meadow-before.webm) | [Current clip](first-play/ultra-meadow-after.webm) |

The short clips show the scene alone in a 390 × 844 Chromium touch view.
Each pair starts at the same location. Wind, wildlife and moving parts
can be at different points in their cycles. The comparison files are
documentation and stay outside the offline game.

### Evidence before expanding

- **Start with a comparison.** Save the seed, edits, camera, time, quality,
  viewport and route. Capture matching before and after images plus short
  motion clips. Include a small, dark drawing and a bright one-block sketch.
- **Measure the same route.** Compare frame times including the slowest
  five percent, draw calls and resource counts after repeated visits.
  Include desktop, tablet and phone browser profiles. Record actual phone
  results separately when devices are available.
- **Protect the first visit.** Compare compressed response bytes through
  offline installation with the previous build. Explain growth by asset
  and look for reuse, compression or deferral before accepting it. A richer
  scene can justify growth. There is no fixed byte ceiling. Run the [cold visit
  check](../../tests/playwright/fjordfall/first-visit.spec.ts) and
  [offline journey](../../tests/playwright/fjordfall/offline.spec.ts).
  Check the new scene again offline with optional assets unavailable.
- **Check the play, too.** Repeat [underwater](../../tests/playwright/fjordfall/underwater.spec.ts),
  [weather](../../tests/playwright/fjordfall/weather.spec.ts) and
  [night photo](../../tests/playwright/fjordfall/northern-sky.spec.ts)
  journeys where affected. Review each slice independently for visual
  quality, accessibility, performance and cleanup.
- **Watch an unaided player.** Can they find their drawing, follow the
  shoreline and tell what changed when they moved? Do they stop to look,
  then invent something? Record observations separately from browser
  results. Simplify effects that obscure a route or compete with a drawing.
