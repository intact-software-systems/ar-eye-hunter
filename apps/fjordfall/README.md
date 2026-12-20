# Fjordfall

[The Magic of Playing](audit/playing/README.md) follows twelve drawings
from paper to Play. Try **Make 3D → Try shapes → Full body**. In Build,
select a drawing and open **Abilities → What if it flew?** to try another
role. Take the drawing to **Home → Choose world → Discovery trails**.

[The Wonder of Creation](audit/wonder/README.md) starts in **Make 3D → Try shapes**.
Give a drawing a scarf, introduce two friends, paint a walk-in home,
rehearse a rescue or follow the stream behind a waterfall.

[The Living Storybook](audit/story/README.md) lets friends discover your bridge. You can
wear your drawings and act out adventures. Try **Build → Games → My story**
in an empty world or **Choose world → Follow the stream** for a walk.

[A World of My Own](audit/own/README.md) follows a drawing from a friend’s
favourite trick to a stage postcard. Try **Quick build → Ideas here** or
**Choose world → Festival of Inventions**.

**Try [Polish 3D](audit/navigation/sculpt.md)**. Draw a creature with a bright eye,
choose **Make 3D → Polish 3D**, then turn it sideways. Compare with **Show original**.
Choose **Show polished → Use shape** to keep the rounded body and raised paint.
Undo returns to the previous shape. The paper drawing stays editable.

[Worth Showing](audit/worth-showing/README.md) follows twelve drawings
from paper to play. Try **Wake up**, tap either side or use the arrow
keys, then select **Choose how to play** or save a picture. In the starter
Archipelago, bring a companion to Shell Cove and look in **My companion
→ Decorate house**. Add the shell to the porch to unlock **Welcome home**.

Use the picture button beside **Continue** to choose a landmark and a
portrait for this device. For a guest, open **My Fjordfall Album → Read
story → Guest copy** after adding story pages. Select only what you want
to include. Downloaded copies remain readable after you remove a page.

[Look What I Made](look-what-i-made.md) starts with your very first mark.

[Can I still see what I made?](audit/README.md) follows twelve original
drawings through the workshop and into play, with a visual tour of Fjordfall.
[Try the changes](audit/changes/README.md) with before-and-after captures and short exercises.

[The Magic of Making](the-magic-of-making.md) starts with one oval. Turn it
into a dragon, design [your explorer](the-magic-of-making.md#my-explorer)
and [put on a show](#come-and-visit) with a friend.

[Fly King Fin](effortless-creativity.md) takes you from a blank drawing to
a flying fish, a companion with a cabin and a working switch for a delivery belt.

[Graphics and atmosphere · A living Nordic world](graphics-and-atmosphere.md)
describes the twelve phases, with playable examples and visual comparisons.

Run `npm --workspace fjordfall run dev` from the repository root and open
[the studio](http://localhost:5181). Solo play works without login or an API process.
Worlds are local to the browser profile. Use **Worlds → Export** to take an editable
copy elsewhere. **Import** creates a separate slot. A failed save leaves export available.

## Offline solo play

Open the production build over HTTPS or localhost once while connected. After the browser finishes installing the game, reopen the same address or `/#studio` in the same browser profile. You can draw, release, play, edit and export offline. Multiplayer needs a connection. The development server leaves offline installation off.

The service worker caches only the built page and its static assets. A failed download or a file from another build prevents installation. Close all Fjordfall tabs to let a downloaded update take over. Clearing site data removes the offline game and local saves. Export worlds first.

### Come back to an idea

On Home, **Continue** shows the reopened workspace. Look for your drawing
and **Place in world** to return to an [unfinished placement](first-play/continue-placement.png)
in one tap. You can finish offline in the same browser after installation.

### First visit download budget

Compare each graphics change with the previous production build. Track gzip
response bytes through offline installation and explain growth by asset. Keep
optimising download size while protecting visual quality and offline play.
[Worth Showing](audit/worth-showing/README.md#cold-installation) checks for fewer than 2,000,000 gzip response bytes on a successful cold installation.
Serve the production build over HTTPS with compression for JavaScript, CSS, HTML and
GLB models. The full-resolution AVIF already uses image compression. The measurement
excludes transport headers, multiplayer traffic and player files.

The [build](vite.config.ts) puts the [starter](src/start.ts) in the page and holds the
game tags in a template. On first use, the [worker](offline.ts) verifies the core
build before the game requests its assets. A separate request for `index.html` checks
that the page belongs to the same build. Returning players can start from the installed
copy while the browser checks for updates. A host with a strict script policy must
authorize the inline module by its build-specific hash.

If installation fails or takes more than eight seconds, the game can start from the
network. On a slow connection that fallback can repeat transfers. Wait for installation
before disconnecting. A browser that blocks service workers needs a connection.

Run `npm -w fjordfall run test:browser -- first-visit.spec.ts offline.spec.ts --workers 1`.
The [first-visit test](../../tests/playwright/fjordfall/first-visit.spec.ts) measures
response bodies at a local server, checks for repeat asset downloads and reopens
offline. Its **Cold visit** attachment lists each transfer.

## From Home

[Finding your way](audit/navigation/changes.md) covers the phone controls and their checks.
Choose **My library → Postcards** for photos on this device. To make one,
open the Play menu, choose **Photo mode** and **Save to album**.
To share an editable drawing file, open the draft in My library and choose **Make a gift**.

In a solo adventure, **Home → Continue** keeps your progress in the same tab.
Switching projects or reloading ends that run. In **Play → Design**,
**Back to worlds** keeps your design until you close the chooser.


Choose **Create** (Start drawing on your first visit, Draw new when returning)
to open a canvas. Tap a recent project or **Continue** to resume.
Tap **Home** in the upper left of Draw, Create, Build or Play to return to the opening screen.
In a shared room, you can save a copy or cancel before leaving. **Worlds → Home** also works in a solo editor.
You can open [the editor directly](http://localhost:5181/#studio).

Choose **Play** (Choose world) for adventures, saved worlds and new landscapes.
**My worlds** filters the list to your saves. **Worlds** brings landscapes
forward. Each new landscape has its own save. The small illustrations sample
terrain heights and surface colours. Trees and sky are decorative.
[Compare the seven landscapes](first-play/desktop-landscapes.png)

Tap the trout or choose **Explore lagoon** to try swimming. **Back home** exits the demo without saving a project. Tap the bird to choose a world. For a still scene, select **Settings → Graphics quality → Low** or turn on reduced motion on your device.

[Desktop Home](first-play/desktop-home.png) · [Returning on tablet](first-play/tablet-returning.png) · [Phone Home](first-play/phone-home.png)

### Borrow a trick

Open **Play → Worlds**. Each portrait shows who lives there. Leave **Meet residents** on or switch it off for a quiet start. Use **Edit world** to start building. **Blank world** always stays empty.

| Skim | Tumble | Glim | Bramble | Kite |
| --- | --- | --- | --- | --- |
| ![Skim in the pool](first-play/phone-skim.png) | ![Tumble on the ledge](first-play/phone-tumble.png) | ![Glim lights up](first-play/phone-glim.png) | ![Bramble lifts the cart](first-play/phone-bramble.png) | ![Kite spreads both wings](first-play/phone-kite.png) |

Captured in WebKit at a 360 × 740 phone viewport.

| World | Neighbour | What to try on your drawing |
| --- | --- | --- |
| Fjordfall | [Pip](#meet-pip), the shy kettle | Place eyes and change the expression. |
| Archipelago | Skim, the paper ray | Choose Curious or Playful. A striped fin flicks as the swimmer explores real water. |
| Highlands | Tumble, the stone goat | Try little or quick hops. Resizing the drawing also changes its path. |
| Snowlands | Glim, the woolly lantern | Walk within four or six metres to switch on the glow. |
| Grasslands | Bramble, the beetle | Pick coral or berry wheels. Use **Interact** to carry the cart and again to put it down. |
| Sky Islands | Kite, the mail cart | Choose aqua or gold wings. Preview both driving and flying. |

Walk up and tap the character or choose **How did you do that?** Try a drawing you already have, or choose **Draw something new** and **Try the trick**. Switch between the two versions. If the drawing already has a conflicting ability, the workshop explains what to change. **Cancel** leaves your work alone.

**Keep trick** saves a private draft in **My creations**. Choose **Place in this world**, check the spot, then **Place**. Skim's little pool is just for the demonstration. The workshop looks for water that fits your swimmer and tells you if it needs to shrink the copy. **Hide residents** leaves placed drawings where you put them.

### Meet Pip

Choose **Play → Worlds → Fjordfall** to enter Play. Leave **Meet residents** checked to meet Pip, a kettle watching a butterfly. Uncheck it for a quiet start. Fjordfall remembers that choice for new quick worlds on this device. During play, open **Play menu** at the upper left. **Hide residents** and **Show residents** affect just that world. A blocked local store limits these choices to the session.

Walk towards Pip. Tap the kettle or choose **How did you do that?** Draw something new, try your current drawing or pick a creation already in the world. If you changed your drawing after **Make 3D**, choose **Try on my drawing** for the latest pixels or **Try on my 3D draft** for the earlier model.

Try the shy eyes and change the expression. **Cancel** returns to play. **Keep face** saves a separate draft in **My creations**. Choose **Place in this world** to move and size a copy, then **Place** to confirm it. Hiding Pip leaves your copies alone.

If you already have a placement in progress, choose **Back to Pip → Edit world**. Finish or cancel that placement in Build. Find your saved copy under **Worlds → My library → My creations → Place draft copy**.

If the path is blocked, Pip can move to another clear spot or stay away. Blank worlds, existing saves without a resident choice, imported worlds, challenges and shared rooms start without Pip. Only your own creations travel in world files.

[Meet Pip on a phone](first-play/phone-pip.png) · [Try the eyes on a freehand stroke](first-play/phone-borrow-eyes.png)

### Sound

Use **Home → Settings → Sound** or **Worlds → Settings → Sound**. **All sounds** adds short tones when you switch between Draw, Create and Build or release a swimmer. **Game sounds only** keeps sounds from creations and their previews. **Muted** silences both. Your choice stays on this device.

In solo play, open **Play menu** and tap the speaker to mute or restore your last sound choice. In a room the speaker is on the top row. In **Play sound**, choose **Unmute and listen** to restore sound and preview the selected tone. This leaves the ability unsaved until you choose **Keep ability**.

[Desktop sound settings](first-play/desktop-sound-settings.png) · [Phone sound settings](first-play/phone-sound-settings.png)

## Design a world

From **Home → Choose world**, pick a landscape in **Worlds** to start immediately or open **Design your world** to experiment. You can compare the two tabs without losing your settings. Closing the picker discards the preview. **Create world** starts a separate save and leaves your other projects alone.

Choose one of seven landscapes and a size from 256 to 2,000 metres. Open **Details** to enter a world seed or shuffle it. Drag the preview to orbit or use the rotation and zoom buttons. An illustration covers the view while the 3D terrain around the start loads. Pick a climate, day or night, and clear skies, rain or snow.

### Four seasons at the mill

Choose **Season** while designing a world or return to **Build → Landscape**
to see your own garden change. Choose **Original** to restore the colours.
The date on your device has no effect on your world.

| Spring | Summer | Autumn | Winter |
| --- | --- | --- | --- |
| ![Pink blossoms along the garden path](first-play/phone-spring-mill.png) | ![Warm low sun beside the chimney](first-play/phone-summer-mill.png) | ![Copper meadow and mist around the mill](first-play/phone-autumn-mill.png) | ![The same mill and garden in snow](first-play/phone-winter-mill.png) |

Try a **Day cycle** in Summer for the midnight sun. You can still choose
fixed Night. Choose Winter for snowy ground and set the weather separately.
Turn on [**Skate on frozen lakes**](first-play/phone-skating.png) to glide
faster on foot with empty hands in solo free play. The setting covers
exposed water along the coast as well as lakes. You can
already walk across water without skating. Changing seasons clears the
skating choice. Undo restores it along with the season.

### Weather

Choose **Weather → Rain** or **Snow** and enter the world. In Play, drops and flakes fall around you, stop at the terrain and disappear when you dive. **Freeze** stops them for **Photo mode**. Reduced motion holds them still.

| Screen | Snow | Rain |
| --- | --- | --- |
| Desktop | [Snow](first-play/desktop-play-Snow.png) | [Rain](first-play/desktop-play-Rain.png) |
| Phone | [Snow](first-play/phone-play-Snow.png) | [Rain](first-play/phone-play-Rain.png) |

To make a shelter, raise a drawing above the path and turn on **Solid**. Rain and snow pass through gaps in the drawing. Animate a sliding panel to open a skylight. Clear **Solid** to let weather through the whole creation.

| Screen | Solid off | Solid on |
| --- | --- | --- |
| Desktop | [Snow under the canopy](first-play/desktop-open-walk.png) | [Sheltered path](first-play/desktop-covered-walk.png) |
| Phone | [Snow under the canopy](first-play/phone-open-walk.png) | [Sheltered path](first-play/phone-covered-walk.png) |

Under **Details**, **Day cycle** starts off. Choose 2, 10 or 30 minutes for a full day and night in Play. **Time of day** sets the starting light. Try **Preview light** to see sunrise, noon, sunset or midnight without changing that start. Choose **Start** to check how the world will look when you enter.

In an existing landscape, open **Build → Landscape → Details** to change the cycle. Check **Night** to start at midnight. Pausing solo play stops the light, and shared worlds use the room clock. Worlds and templates save the starting light and cycle length. Choose **Off** to keep the light fixed.

For the [northern lights](first-play/phone-northern-sky.png), choose **Clear** weather and **Night**. Enter the world and look towards the horizon. Try **Day cycle → 2 minutes** to see sunrise and sunset, or freeze the view in **Photo mode**. Low graphics and reduced motion keep the ribbons still.

| Screen | Sunset | Midnight |
| --- | --- | --- |
| Desktop | [Sunset](first-play/desktop-cycle-sunset.png) | [Midnight](first-play/desktop-cycle-midnight.png) |
| Phone | [Sunset](first-play/phone-cycle-sunset.png) | [Midnight](first-play/phone-cycle-midnight.png) |

**Mountains** changes relief. Raise **Water** for more shoreline or **Island gaps** for more open sky. Increase **Islands** or **Ridges** for more closely spaced features. **Vegetation** plants editable trees, with extra trees near the starting area. A blank world starts flat. The world file stores the settings and terrain edits. Earlier worlds keep their original terrain.

[Desktop islands](first-play/desktop-design-islands.png) · [Phone islands](first-play/phone-design-islands.png) · [Snow at night](first-play/desktop-world-design.png) · [Phone night view](first-play/phone-world-design.png) · [Phone quick choices](first-play/phone-landscapes.png)

### Watch the shoreline

Choose **Archipelago** or use **Build → Landscape → Lake** to paint a pool.
Look across the water, then raise part of the bank. A thin band of foam
follows the new edge. Compare the turquoise shallows with the deeper blue
channel. On a clear night, look along the surface towards the northern lights.

**Medium** adds foam and glints. **High** and **Ultra** reflect the sky.
**Low** keeps the simpler transparent surface. Reduced motion holds the
ripples still. Try **Photo mode** to compare the waterline at different times.

| High graphics on a WebKit phone profile | Previous surface | Living water |
| --- | --- | --- |
| Day | [Old lake edge](first-play/phone-water-day-before.png) | [Foam on the near bank](first-play/phone-water-day-after.png) |
| Night | [Old midnight lake](first-play/phone-water-night-before.png) | [Reflected aurora](first-play/phone-water-night-after.png) |

### Follow a wake

Set graphics to **High**, then choose **Play → The Lost Lighthouse by boat**
from Home. Sail through the Sunstone and turn right. Look behind
the boat. Two lines of foam curve back towards the gate. Freeze the scene
and take a photo, then resume and let the boat coast to a stop.

| Same turn on a WebKit phone profile | Before | During the turn | After stopping |
| --- | --- | --- | --- |
| Looking towards the island | [Clear channel](first-play/phone-wake-before.png) | [Curving wake](first-play/phone-wake-turn.png) | [Still water](first-play/phone-wake-stop.png) |

Try **Make a friend → Swim → Archipelago → Meet companion** with a drawing.
Watch for the [expanding ring](first-play/phone-wake-ring.png), a smaller
wake near the surface and bubbles as it dives. Low graphics and reduced
motion leave these effects off.

### Follow the breeze

Choose **Grasslands**. Watch a patch of blue and yellow flowers, then
look up at the pines. The crowns lean a little later than the petals.
A loose leaf shows which way the breeze is blowing.

To see it reach water, try **Edit world → Build → Landscape → Lake** at
X 4, Z 0 with radius 4. Apply the brush, choose **Done** and enter the
world. Look for reeds along the bank and streaks crossing the pool.
Paint over a clump, then **Undo** to bring it back.

| Grasslands on a WebKit phone profile | View |
| --- | --- |
| The same pool before planting | [Open bank](first-play/phone-meadow-before.png) |
| High graphics with residents hidden | [Flowers and reeds](first-play/phone-meadow-pool.png) |
| A visit with Bramble | [Bramble in the meadow](first-play/phone-meadow-bramble.png) |

**Low** and reduced motion hold the plants still. For a clear building
site, set **Vegetation** to zero when designing Grasslands or start with
**Blank world**. Decorative plants let you select the ground through them.
Trees made from editable blocks still work like other blocks.

### Alpine Flowers

Open [Settings](first-play/phone-optional-scenery.png) to see the download
size before choosing **Download Alpine Flowers**. Wait for **Saved offline**.
Revisit Grasslands or a spring meadow. The same plants grow in the same
places, with violet bells and blue spruce. **Remove Alpine Flowers**
restores the usual shapes, even offline. The choice applies to this browser.
You can keep playing and editing without the download.

| [Base meadow](first-play/phone-base-meadow.png) | [Alpine Flowers](first-play/phone-alpine-meadow.png) |
| --- | --- |
| ![Blue and yellow flowers near the windmill](first-play/phone-base-meadow.png) | ![Pink and violet flowers below blue spruce](first-play/phone-alpine-meadow.png) |

### Find the way home at dusk

Send your companion home and try a **Lantern** on one side of the porch.
Look for the warm patch on the grass and the light on your companion's face.
In **Landscape**, turn on **Night**, open **Details** and set **Day cycle** to **2 minutes**
to see dawn about half a minute later. Leave the cycle off for a fixed view.

| WebKit phone profile, High | Before | With lighting |
| --- | --- | --- |
| A charcoal cat at the door | [At night](first-play/phone-porch-before.png) | [The lantern reaches the lawn](first-play/phone-porch.png) |
| Across the water | [Dark windows](first-play/phone-lake-before.png) | [The way around the bank](first-play/phone-lake.png) |
| A wooden path at twilight | [Beside the drop](first-play/phone-twilight-before.png) | [Home from 14.5 metres](first-play/phone-twilight.png) |
| Grasslands at dawn | [Pines](first-play/phone-dawn-before.png) | [Mist behind Bramble](first-play/phone-dawn.png) |

The night views use fixed light. Dawn and twilight pairs come from two runs of
the same cycle, so poses and timing vary slightly. On **High**
and **Ultra**, cloud shadows drift over the land. Reduced motion holds
them still. Nearby drawings cast soft shadows on solid ground even on **Low**.

### Follow the tracks

Take a walking companion to **Snowlands**. Walk backwards to see two
sets of tracks. Try a drawing with tall ears. Snow settles on their
tips. In **Grasslands**, choose **Rain** and look for beads of water
on the same drawing.

| Snowlands | Grasslands |
| --- | --- |
| ![Tracks behind a cat with snowy ears](first-play/phone-cat-snow.png) | ![Blue drops catch the light above the cat’s eyes](first-play/phone-cat-rain.png) |

Build a roof over a patch of grass. Compare a [pass-through canopy](first-play/phone-canopy-open.png)
with the [same roof made solid](first-play/phone-canopy-solid.png).
Watch the exposed pools grow for three seconds. These marks disappear
when you leave play. **Blank world** stays free of automatic puddles.

### Watch a shower clear

In **Design your world** or **Build → Landscape**, set **Weather** to
**Showers**. Look out across the water in Fjordfall. Each 24-second
cycle starts with six seconds of rain. Watch the pools drain and look
for the rainbow as the clouds lift in daylight. **Rain** still gives a
stronger current. **Showers** leaves the current alone.

| During the shower | After the rain | Falling stars |
| --- | --- | --- |
| ![Rain on the path to the cabin](first-play/phone-showers.png) | ![A rainbow spans the waterfall and the roof](first-play/phone-rainbow.png) | ![Streaks of light above the fjord](first-play/phone-falling-stars.png) |

For **Falling stars**, turn on **Night** or let the day cycle reach
night. In Summer, set **Day cycle** to **Off** and choose **Night**
to see falling stars. Reduced motion keeps the streaks still.
Freeze play to hold the sky for a photo. Try **Snowlands** at night with fog set to 80
and compare the [old lantern](first-play/phone-fog-before.png) with
[the light in the fog](first-play/phone-fog-halo.png).

### Give a drawing a world effect

Place a drawing in a solo free-play world. In **Build**, select it and
choose **World effect**. Try **Rain**, **Stars** or **Open flowers**.
Choose **Try World effect**, then **Start**. Move or turn to leave the
wide view. Go **Back** to experiment, or choose **Keep ability**.

| Fly a boot | Grow a garden | Light up one block |
| --- | --- | --- |
| ![Two rainbow bands spread behind a flying boot](first-play/phone-rainbow-boot.png) | ![Flowers surround a cat in the rain](first-play/phone-cat-flowers.png) | ![One bright block casts an amber pool of light](first-play/phone-block-glow.png) |

Add **Fly** to a drawing with **Rainbow trail**. Take off and tap
**Start Rainbow trail**. The colours follow your drawing. The trail
cannot support your weight. Try **Warmth** after dark, or invite a
nearby ground companion with **Follow** over to a campfire with
**Call companion**.

Start near your drawing. One effect runs at a time within 4 m for 12
seconds of play. Tap **Stop** even if you have moved away. The choice
stays with your drawing. The effect ends when you leave play.

### Walk across a rainbow

In the starter cove choose **World effect → Rainbow bridge → Try World
effect**. Tap **Start Rainbow bridge** and walk straight across. You
can pause for a photo halfway. **Stop Rainbow bridge** becomes available
again when you reach dry land.

| Near the steel bridge | Halfway across | Over a trench in the rain |
| --- | --- | --- |
| ![A rainbow deck between the wildflowers](first-play/phone-rainbow-cove.png) | ![Stop waits for the walker to reach the bank](first-play/phone-rainbow-crossing.png) | ![An eleven-metre crossing over a gap cut into the grass](first-play/phone-rainbow-cut.png) |

Choose **Keep ability** to use it in your world. On foot, stay within
18 m of the drawing. Step beside the steel bridge or find a gap with
level banks. Face across it. The button shows the compass direction
and distance, or what to change if the way is blocked. The deck reaches
up to 24 m and stays put even if the drawing moves. Leaving play ends
the crossing. A vehicle still needs its own way across.

### Stand still and look

Pause on foot for a moment with a clear view. In **Fjordfall**, a
salmon leaps before a whale surfaces further out. Look up at the
ledges in **Highlands** and **Archipelago**. Watch the flowers in
**Grasslands**. In **Snowlands** and **Sky Islands**, look behind a
small rock. At night, take a companion along to attract fireflies.

| Across the water | Wings | On the ground |
| --- | --- | --- |
| ![A salmon jumps in the gap beside the waterfall](first-play/phone-salmon.png) | ![A butterfly settles on a flower](first-play/phone-butterfly.png) | ![Fireflies surround a small charcoal cat](first-play/phone-fireflies.png) |
| ![A whale surfaces beyond Pip](first-play/phone-whale.png) | ![A puffin perches between cairns](first-play/phone-puffin.png) | ![A rabbit beside its cover in the snow](first-play/phone-rabbit.png) |

Move on to end the visit. Reduced motion shows a still pose.
For a quiet walk, set **Settings → Ambient wildlife** to **Off**.
This device remembers the choice. You can still visit your companion
and choose whether to meet residents. **Blank world** stays quiet.

### Six skylines

Choose a world and look beyond your neighbour. Try **Hide residents** for
a quiet view. The windmill and turbine turn during play. Choose **Low**
or turn on reduced motion to hold their blades still.

| World | Look for |
| --- | --- |
| [Fjordfall](first-play/phone-skyline-fjordfall.png) | A stepped waterfall between pines |
| [Archipelago](first-play/phone-skyline-archipelago.png) | A striped lighthouse and a red boathouse |
| [Highlands](first-play/phone-skyline-highlands.png) | Cairns with a band of flowering heather |
| [Snowlands](first-play/phone-skyline-snowlands.png) | A lantern outside a snow-capped cabin |
| [Grasslands](first-play/phone-skyline-grasslands.png) | Canvas sails beyond a meadow |
| [Sky Islands](first-play/phone-skyline-sky-islands.png) | A suspended arch and a three-blade turbine |

These are distant views. They fade as you approach and leave the ground
free in Build. **Blank world** starts empty.

### Build a mill

In **Grasslands** choose **Edit world → Build → Landmarks → Village**.
Choose **Add workshop** to place a complete mill on a clear 8 × 8 m
plot. One Undo removes the whole workshop. Your unfinished drawing
is still in Draw.

| Borrow one piece | Meet Bramble at the mill |
| --- | --- |
| ![The Village picker with a roof, lamp, seat and waterwheel](first-play/phone-village-kit.png) | ![Bramble in the garden of a red mill with smoke rising above its chimney](first-play/phone-mill.png) |

The workshop is made of 18 separate drawings. Repaint a window, move
the seat or change the speed of the waterwheel motor. Enter the world
to open the door and switch on the lamp. Step back and look up to see
the smoke. The workshop also works with residents hidden.

### Invite a neighbour

In **Grasslands**, return to **Build → Landmarks → Village** and choose
**Add delivery line**. Enter the world and follow the parcel from the
mill to the shop. Listen for the bell. You can change the conveyor or
give the shop a different rule for **Cargo arrives**.

| On the way to the shop | A seat by the door | A ride on your drawing |
| --- | --- | --- |
| ![A parcel travelling along the conveyor](first-play/phone-parcel.png) | ![Bramble on the workshop bench](first-play/phone-bench.png) | ![Bramble riding a trout](first-play/phone-passenger.png) |

In solo free play choose **Invite Bramble**. Pick the workshop seat or
choose the door and open it with **Interact**. To take Bramble along,
give your own drawing **Drive**, invite Bramble for a ride and drive it.
Choose **Send Bramble home** in the invitation, **Hide residents** or
leave Play to end the visit. The delivery works without a guest.
Send Bramble home to see **How did you do that?** again. A moving
platform needs room beside you for a passenger.

Use an updated copy of Fjordfall on every device sharing a world with
village drawings or world effects. Older builds can reject these files.

### Borrow a landmark

In **Build**, open [Landmarks](first-play/phone-landmark-gallery.png).
Choose a picture from any of the six landscapes. Adjust the spot and
size, then choose **Place**. Your unfinished drawing stays in Draw.

- Choose **Boathouse**. After placing it, try **Edit creation** and
  **Pixel patterns** to [paint the walls mint](first-play/phone-boathouse-mint.png).
- Draw a sign. Choose **Make 3D** and **Place in world**. Try **50%**
  for a [small boot on the doors](first-play/phone-boot-sign.png).
  Open **Snap to creation**, pick the boathouse and choose **Front**,
  **Preview snap** and **Attach & place**. You can undo the attachment
  or ungroup it later.
- Place a [Windmill](first-play/phone-borrowed-windmill.png) or a
  **Turbine** and enter the world. Its rotor already has a looping motor.

The 22 pictures are editable block drawings. They have simpler sides than
the distant scenery. You can keep building with them offline.

### Draw a map

Select **Draw map**. Use **Relief** to fill a blank world with water, brush in islands and draw a line of hills. On Sky Islands, **Gap** paints open sky. The white ring marks your protected starting area. Switch to **Biomes** to paint meadow, dunes, tundra or cliffs without changing heights. Raise **Blend edges** to soften slopes and mix surface colours.

Drag to paint, or focus the map and use arrow keys and Space. **Undo stroke** reverses a whole gesture. **Restore** reveals the landscape underneath on the selected layer. **Cancel map** drops changes since opening the map.

**Preview in 3D** keeps your map in the draft and focuses on your last stroke. Switch between **View start** and **View last stroke** to check both places before choosing **Create world**. The world file includes both layers and later block edits.

[Desktop map](first-play/desktop-paint-map.png) · [Desktop preview](first-play/desktop-map-preview.png) · [Phone map](first-play/phone-paint-map.png) · [Phone preview](first-play/phone-map-preview.png)

### Reuse a world design

In **Design your world**, open **My templates**, give the design a name and choose **Save template**. Templates stay on this device. They include the landscape, size, seed, climate, terrain settings, time, weather and painted map. Trees grow again from the seed. Use a full world export to carry placed creations and later block edits.

**Use** loads a template into the preview. **Undo template** returns to the design you had immediately before loading it, discarding subsequent changes. **Create world** starts a separate project.

To move a template, choose **Export**. On the other device select **Import template**, check the summary and choose **Save a copy**. Files are limited to 24 KiB.

[Desktop templates](first-play/desktop-templates.png) · [Phone templates](first-play/phone-templates.png)

### Connect saved worlds

In **Build**, select a placed creation. Under **Abilities → World portal**, choose another saved world. Enter Play, walk within three metres and face the creation. Tap **Travel to** or press **T** to arrive at the other world's starting point. Use **Back to** to return to the previous world. When both buttons appear, **T** takes the nearby portal. Set the picker to **Off** to disconnect it.

Links stay in your private workspace on this device. They are absent from exports, library copies and multiplayer rooms. **Teleport** still connects creations inside one world. If the destination needs recovery, open it from **Worlds** before trying again.

[Desktop linking](first-play/desktop-portal-link.png) · [Desktop travel](first-play/desktop-portal-travel.png) · [Phone linking](first-play/phone-portal-link.png) · [Phone travel](first-play/phone-portal-travel.png)

## Preview motion before placing a creation

In the solo workshop, choose **Bring to life** after **Make 3D**. Choose **Fly now** or another available move to play with a copy in the named world. Under **Customise**, choose **Swim**, **Fly**, **Drive**, **Walk** or **Crawl**, or try one of three animations on the whole model.

- **Bob** rises and settles gently. It works even when nobody touches the object. The **Springboard** ability launches a player who touches it.
- **Swing** rocks the model about its pivot. **Spin** turns it around its vertical axis.
- Pause, adjust speed from 0.25× to 3× and resume. Cancel leaves your draft untouched. **Keep** adds one undoable animation, replacing the previous whole-creation clip if there is one. It leaves separate part animations in place. Use **Animate** to refine keyframes, triggers or the pivot, then **Place in world**.

[Desktop motion picker](first-play/desktop-quick-motion.png) · [Phone motion picker](first-play/phone-quick-motion.png) · [Landscape replacement warning](first-play/phone-quick-landscape.png)

Open **Abilities** and choose an ability to see its settings. Choose **Watch demo** to see the selected ability on your own model. You can pause, replay and close the demo. It runs on a temporary course without your other abilities or advanced rules. It never saves the demonstration.

[Desktop demo](first-play/desktop-ability-demo.png) · [Phone demo](first-play/phone-ability-demo.png)

The **Try** button tests those settings in a private session. For **Springboard**, walk into the creation. A tick confirms the launch. **Restart** clears the result. **Back** returns to the settings without applying them. **Keep ability** saves your changes. The other eleven trials also show what to do and confirm the result. The general **Try it** button returns when you close settings.

[Desktop Springboard](first-play/desktop-springboard.png) · [Phone Springboard](first-play/phone-springboard.png)

### Give a drawing a face

In a solo workshop, choose **Bring to life → Face**. Watch a flying visitor bring out a **Curious** or **Shy** expression. Choose **Eye**, **Pair** or **Lid**. A lid blinks over a painted eye. With reduced motion the preview holds a still pose.

Use **Pick spot** to turn the drawing and tap a block, or move with the arrow keys and press Enter. Choose a colour, flip the face, then **Keep face**. Undo reverses the edit. Reopen **Face** on a draft. For a placed creation, choose **Edit creation → Parts → Expression** and finish with **Apply changes**. If a reshape removes the supporting block, choose another spot or remove the face. The expression stays with private copies, including local world files. Room and account transfer are unavailable for creations with these eyes.

### Fly or drive a drawing

1. Draw a boot with a red eye. Choose **Make 3D → Bring to life → Fly**. Try **Berry** and watch the wings. **Remove wings** keeps flight. **Cancel** leaves the original alone.
2. Choose **Keep for later** and then **Bring to life → Drive**. Pick **Aqua**. Choose **Choose world → Fjordfall → Start driving**. To start in the air instead, keep Drive first and launch from Fly with **Take flight**.
3. Hold **W** or **Forward**. Steer with **A/D** or the stick. Hold **R** or **Ascend** to lift off. Land with **Q** or **Descend**, then reverse with **S** or **Brake**. A driver without Fly uses **Gas**. On touchscreens, **Go**, **Up** and **Down** are the compact labels for Forward, Ascend and Descend. Speed appears on the steering stick. Tap the camera, horn or bulb for Camera, Honk or Lights.
4. Choose **Edit world** and select the boot. Open **Drive**, choose **Remove wheels** and **Keep ability**. The same boot still drives and flies.

To make the toe lead, choose **Camera → Side → Set as front → Done** before opening Bring to life. The wheels fit the new length. A very short drawing gets one axle. Wings and wheels follow the shape, so a gap in the drawing can leave a long visible support. Give them space around obstacles. The drawing itself determines where you can go.

Under **Customise**, choose **Fly**, **Drive**, **Walk** or **Crawl** to preview colours, gear and **Physics**. **Keep for later** saves one undoable change to the draft. **Choose world** previews a copy. Adjust its position and direction, then use **Place in world** to open Build or the main action to play. The original stays in Create. Use **Worlds → Export** and **Import** for another browser. These designs stay in solo worlds. Room and account sharing are unavailable. If a part is missing, a coloured marker takes its place and the controls still work.

[Boot with wheels](first-play/phone-travel-drive.png) · [In flight](first-play/phone-travel-flight.png) · [Toe first](first-play/phone-travel-side.png)

### Walk or crawl with a drawing

1. Draw a boot or try the trout. Choose **Make 3D → Bring to life**.
2. Pick **Walk** for two alternating boots or **Crawl** for six short legs. Try **Coral**, **Berry** or **Aqua**. Pause the preview to inspect the feet.
3. Choose **Keep for later** to save an undoable change. To play immediately with a copy, choose **Choose world**, pick a destination and press **Start walking** or **Start crawling**.
4. Hold **Forward** or **W**, steer with the stick or **A/D** and use **Brake** or **S** to slow down and reverse. Release to stop. Walking tops out at about 14 km/h and crawling at 7 km/h.

| Choose a movement | Paint the boots | Walk in the world | Crawl with a trout |
| --- | --- | --- | --- |
| ![Bring to life](first-play/phone-gaits.png) | ![A boot wearing berry boots](first-play/phone-walk-preview.png) | ![Walking towards the bridge](first-play/phone-walking.png) | ![Trout with aqua legs](first-play/phone-crawling.png) |

In **Build**, select the creation and open **Abilities → Drive** to swap between wheels and legs, recolour them or remove them. **Keep ability** saves your changes. Wings can stay on. Reduced motion keeps the feet still during play. The drawing determines collisions, so leave room for the feet around obstacles.

Use **More recipes → Walk** for an automatic back-and-forth path. The two new choices let you steer. Like wings and wheels, leg designs stay in solo worlds and travel with exported world files.

### Take a companion between worlds

1. Draw anything and choose **Make 3D → Bring to life → Make a friend**. Keep the name or give your companion a new one.
2. Choose **Ground**, **Fly** or **Swim**. Any shape works. Pick a clear home spot in a new landscape or saved solo world, then select **Meet companion**. The original keeps its movement and rules.
3. Enter another solo world. Tap your companion or open the paw button **My companion** to see where your drawing lives and where it’s visiting. **Send home** lets it rest there until you choose **Come along**, even across reloads. **Go home** takes you back to its spot.

| Choose home | Meet a boot | Visit another world | Check where it lives |
| --- | --- | --- | --- |
| ![Naming a companion](first-play/phone-companion-choose.png) | ![A boot at home](first-play/phone-companion-home.png) | ![The boot visiting another project](first-play/phone-companion-guest.png) | ![Home and destination in My companion](first-play/phone-companion-menu.png) |

### Many little friends

Open **My companion → My friends → Make another friend**. Try giving two drawings the same name. Pick a different personality for each and give one a round roof. Open **My friends** again. Look for the picture, personality and home beside each name. Choose **Come along** to switch. The first friend goes home and keeps its house, favourite activities, movement, growth and tricks. One companion travels at a time on this browser.

[See two friends named Pebble on a small screen](first-play/my-friends.png). You can edit each saved drawing at home. Forgetting clears only the selected friend’s memories. The drawing stays at home. Choose **Forget companion** to review the loss. **Keep companion** or Escape takes you back safely. Only **Confirm forget companion** removes it. A visit adds nothing to the other world’s save or export. Leave clear ground nearby for arrivals. Companions can [guide Rescue and The Lost Lighthouse](#take-a-companion-on-an-adventure). They wait during other games, room play, demos and test previews.

### Introduce two friends

Visit one friend's home with another travelling beside you. If you are
already with the friend who lives here, open **My friends** and ask the
other one to **Come along**. Walk close and choose **Introduce** by the
friend at home. Give them a clear view of each other.

A playful friend hops. A shy one peeks. Then they share a greeting such
as **♥ Heart peek**. Look for their mark in **My friends** even with
motion reduced. Try **Greet again** or return with the other friend.
Turn off **Ambient wildlife** for quiet visits with manual greetings.

![Two Pebbles share their first greeting in a landscape phone layout](first-play/first-meeting.png)

### A favourite place to play

In a friend's home world, walk to a clear spot near their home. Open
**My companion → My friends → Play here**. They stop following, walk
out from home, do a little lap, rest and head back to try again. Leave
a clear path. If a wall gets in the way, they turn back.

Choose **Pause walks** to stop them where they are. **Resume walks**
starts them moving again. **Come along** takes priority over walks.
Send your friend home to restart the routine. **Forget place** clears
just this walk and returns your friend home. [See the walking controls](first-play/walks.png).

### My living garden

In the friend's home world, open **My friends** and choose **Plant a seed**.
Close the panel to see the sprout. **Water** twice to open a flower with
your drawing at its centre. Rain lifts the flower and snow settles on it.
Come back offline whenever you like. **Remove plant** leaves your friend
and its home alone.

![A trout sprout](first-play/garden-sprout.png)
![The same trout in bloom](first-play/garden-bloom.png)

### My little village

Build a house for a friend. In the same world, choose another friend as your
courier. In **My friends**, choose **Post route** and a neighbour's portrait.
Use **Forget place** first if the courier already has a favourite walk.
Leave a clear straight path on land. Watch the present move from the courier
to the ground when it arrives. If blocked, the courier turns back to try again.
Pause and resume deliveries or **End route**. A saved route starts from home
after reopening, including offline.

![River carrying a parcel for Pebble](first-play/post-route.png)

### My island

After saving a world, open **Choose world → My island**. Pick up to three
drawings in the order you want them displayed. **Create island** opens a new
harbour with a cottage, a pier and your gallery. Rearrange it in Build.
In Play, face a display and choose **Travel**. The return button brings you
back to the island. Reopen the island from **My worlds**.

Each miniature is a snapshot. Sharing the world includes those copies and
their names. Portal destinations stay on this device. If your travelling
friend gets between you and a display, step sideways or send it home.

![Choosing River](first-play/island-choose.png)
![River on a stand](first-play/island-display.png)

### Fly or swim with a companion

Open **My companion** to change movement whenever you like. Your choice survives rest, reload and visits to other solo worlds. A drawing with wings or a swimming ability starts with that suggestion. You can give a boot wings or teach a bird to swim.

- **Fly** gives your drawing a pair of wings for the trip. Try **Free flight → Ascend**, turn and watch it catch up as you climb. Choose **Return to avatar** to walk together again.
- **Swim** works best near deep, open water. Try **Archipelago**. Use **Free flight** to move over the water and hold **Descend** to dive. You can also steer another swimmer with **Become fish**. Your companion follows as far as the channel allows.
- **Waiting for water** means the companion needs a clear stretch of water nearby. The starter cove has decorative water. Visit a landscape with swimmable water or switch to **Ground** or **Fly**. The home spot stays the same.

| Climb together | Swim in Archipelago | Change movement in a dry world |
| --- | --- | --- |
| ![Winged boot at 10 metres](first-play/phone-companion-aloft.png) | ![Trout in open water](first-play/phone-companion-swimming.png) | ![Waiting for water in My companion](first-play/phone-companion-dry-world.png) |

### Automated delivery lines

Make a crane feed a belt that waits for a parcel. No player needs to press a button once play starts.

1. In a solo sandbox, fit a **Crane & gripper** to one full-size trout and a **Conveyor belt** to another. Use the X axis, a 60-block reach and a belt speed of 5 blocks per second. Keep **Start animation → From a rule** on both. Put the belt six metres to the right of the crane at the same height and orientation.
2. Select the crane. Open **Abilities → Advanced rules → Add switch**. Set **Switch trigger** to **Cargo arrives** and keep **On arrival → Switch on**. Check the crane’s own gripper and choose **Connect switch**.
3. Repeat on the belt, checking its own conveyor. A switch can control up to four parts, including parts on other drawings.
4. Give a smaller drawing **Shape → Physics → Invention cargo → Lift and carry**. Use **Snap to creation → Top** to place it on the crane. **Enter world**. The crane grips the parcel. The belt stays still until the crane releases the parcel onto it.
5. Try a third drawing as a receiving platform. Snap it against the far end of the belt with the tops level. Give it **Add rule → When → Cargo arrives → Then → Play sound → Bell**. Or use **Add switch → Cargo arrives → Switch off** and select the sending belt to stop it at first contact.

| Connect the receiving belt | Watch the parcel move along |
| --- | --- |
| ![Cargo arrives starts the selected conveyor](first-play/phone-arrival-switch.png) | ![A small trout travels along the receiving belt](first-play/phone-delivery-line.png) |

**Creation arrives** senses a solid drawing, including a driven vehicle. Neighbouring fixtures already touching at the start count too. Use **Cargo arrives** to ignore fixtures and wait for free **Push** or **Lift** cargo. On fitted machines the parcel must touch a working face. Belts receive on top. A gripper can move only **Lift** cargo.

Each new contact counts once. A parcel can leave and come back, and a second parcel can arrive while the first is still there. Simultaneous arrivals fire the same trigger once. **Switch on** leaves a running part alone. **Toggle** alternates between running and stopped. Leave room between parcels because a busy gripper finishes its cycle before the next pickup.

Switches save with the world. Re-entering resets delivery positions and contact history. Remove arrival rules and **Switch on** actions before sharing with older versions.

### Mobile cranes and grippers

Build a rescue truck, a flying fish or a creature that carries a friend. In a solo sandbox, choose two solid drawings.

1. On your vehicle, choose **Animate → Crane & gripper → Fit gripper**. Leave **Start animation** on **From a rule**. To use just a claw, select it in **Parts** and fit the gripper there. Keep the claw exposed.
2. Give the vehicle **Drive**, **Fly** or both under **Abilities**. On the other drawing choose **Shape → Physics → Invention cargo → Lift and carry**.
3. **Enter world** and take the controls. Drive until the gripper touches the side of the parcel, or hover directly over it. Choose **Grip** when the path is clear.
   On touchscreens, push the stick past halfway up to move forward and tilt it sideways to steer. Use your other thumb for **Grip** or **Deliver**. The pedals take priority. Pulling the stick back does not reverse. Use **Brake** for that.
   When a cargo action replaces **Exit**, open **Play menu** to see the full target name and choose **Exit**. Deliver or unload any cargo first and land in a clear spot.
4. Drive or fly to the destination. The parcel turns with you, so allow extra room around corners. **Deliver** lowers it onto clear ground or a solid platform, including a conveyor. If you are too high, descend and try again. Fly clear of the parcel before landing.

| Drive with a side load | Hover with a parcel underneath |
| --- | --- |
| ![A large trout carrying a smaller one using a crane arm](first-play/phone-mobile-crane.png) | ![A small trout suspended below a flying trout](first-play/phone-flying-crane.png) |

**Lift in blocks** sets the side lift and the cable range. At normal scale 20 blocks give two metres. For a hover pickup, leave a gap between the parcel and the vehicle within that range. **Reach**, axis and reverse travel control the stationary cycle. You steer the mobile crane yourself.

After delivery, move clear or exit and re-enter to grip again. Only one parcel travels at a time. Collision checks cover the drawing and its load. The arm and cable are visual. Re-entering the world restores the original positions. Vehicles without a manual gripper keep the [deck lift](#invention-physics).

### Cranes and conveyor belts

Turn a big fish into a crane that delivers a small fish to a conveyor in a solo sandbox.

1. Draw a fish or use **Try the trout**. In **Animate**, choose **Crane & gripper** for the whole drawing. Keep the 60-block reach along X and choose **Fit gripper**. Set **Start animation** to **Automatically**. Place it on level ground with space to the right.
2. Make another full-size trout. Choose **Animate → Conveyor belt**, set **Blocks per second** to 20 and choose **Fit belt**. Set **Start animation** to **Automatically**. Place it six metres to the right of the first trout, facing the same way. Keep both bases solid and still.
3. Make a half-size trout. Set **Shape → Physics → Invention cargo** to **Lift and carry**. When placing it, use **Snap to creation** and choose the first trout and **Top**.
4. **Enter world**. The gripper lifts the parcel, moves across, lowers it onto the belt and returns empty. The belt carries the fish until it clears the edge. Re-enter to replay.

| Choose the lift and reach | Reverse the belt |
| --- | --- |
| ![Crane settings for the large trout](first-play/phone-gripper.png) | ![Conveyor settings with reverse travel selected](first-play/phone-conveyor.png) |

For a switch, leave the fitted motion on **From a rule**. Choose **Abilities → Advanced rules → Add switch**, select the part and choose **Connect switch**. Interact again to stop. A stopped crane releases its parcel. A stopped belt leaves it in place.

Try fitting just a named part in **Parts**. Keep its top or side exposed and leave whole-creation motion off. A gripper takes one touching **Lift and carry** drawing per cycle. A whole hook can also lift from underneath. Belts accept either cargo setting on top. Line up equal-height belts to pass parcels along. A wide parcel needs enough reach to clear the base.

Contact uses the rectangular bounds of the chosen part at rest. Only the parcel checks its path for obstacles. The animated machinery can pass through scenery. Clip settings save with the world and play positions reset on each visit. Remove transport clips and cargo settings before sharing with older versions.

### Invention physics

Try delivering a little fish across the bridge on the back of a bigger one.

1. In a solo sandbox, give the larger drawing **Drive** under **Abilities**. Place it near the start of the bridge.
2. Select the smaller drawing in **Build**. Open **Shape → Physics → Invention cargo**. Pick **Lift and carry** and place it ahead of the driver. Choosing cargo turns **Solid** on. Remove **Swim** first if the drawing is swimming.
3. **Enter world** and drive up to the parcel. When the drawings touch and there is room overhead, choose **Lift**. The parcel sits on top. Try passing under a low roof. A tall load can stop the vehicle.
4. Find a clear spot, land if flying and choose **Unload**. The vehicle tries each side and keeps the load if every path is blocked. Move away from cargo to get the **Exit** action.

| Choose what happens on contact | Take a parcel to the bridge |
| --- | --- |
| ![Cargo options in the Physics panel](first-play/phone-cargo.png) | ![A large trout carrying a smaller trout with Unload Parcel available](first-play/phone-loaded.png) |

For a bulldozer, choose **Push on contact** on each crate instead. Drive a solid drawing into the row or send one along a **Move** route. The row stops at obstacles and changes in ground level. Unload before pushing. Walking into a crate leaves it where it is.

Cargo settings survive saving. Re-entering play restores the starting positions. Choose **Off** to remove the setting before sharing with older versions. Rooms and game challenges keep their existing rules. A driven drawing carries one load at a time. These collisions use the whole drawing's footprint and height. Individual animated hinges and motors still move visually.

### Working inventions

Make a windmill that starts when you touch a nearby drawing, or give a
fish a hatch that opens while the whole fish spins.

1. Choose **Make 3D → Actions → Animate**. Select the whole creation or a part from **Combine** or **Parts**.
2. Choose **Motor**, set the axis and speed (10–120 rpm), then **Fit motor**. For a lid, choose **Hinge**, set an angle (30°–180°) and **Fit hinge**. **Reverse direction** changes which way the joint turns. Fitting replaces the selected clip and sets it to start from a rule. **Undo** restores the prior setting.
3. Use **Pick pivot** in Animate to put the joint at the edge of a lid or the centre of a wheel. Try **Preview clip**. Add other parts the same way.
4. Select the drawing you want to act as the switch. It can be the invention itself or another drawing in the same world. Open **Abilities → Advanced rules → Add switch**. Select up to four visible parts and choose **Connect switch**. For an existing animation, set **Start animation → From a rule** to make it available.
5. Place the drawing, enter the world and approach the switch. **Interact** toggles each connected part. Motors run continuously and hinges open and hold. Switching off returns the part to its resting pose. The wiring survives a reload. Each play session starts with the fitted mechanisms off.

| Fit a motor | Connect a motor and hinge |
| --- | --- |
| ![Choosing a motor axis and speed](first-play/phone-motor.png) | ![A single switch controlling a whole creation and its hatch](first-play/phone-switch.png) |

All switches on one drawing share its Interact input. Use separate drawings for independent controls. **Edit rule** gives you the individual **Toggle animation** actions. Avoid mixing a toggle with another interaction on the same part. These animations move the artwork while collision shapes stay at rest. Use the existing gate and platform abilities for physical passage or transport. Older versions of Fjordfall cannot load files containing the new toggle action.

### Find a matching pair

Draw two wheels under a car, two ears on a pig or a wing on each side
of a body. In solo Create, choose **Parts → Find pairs**. Fjordfall
looks for similar patches of colour and matching tips on the outline.
The names are guesses. Choose **Next pair** when there is another
suggestion, or **Cancel** to make your own selection.

Pick **A** or **B** to rename it or [nudge it](first-play/phone-shift-wheel.png)
with the arrows. **Join** makes one part that moves together. **Split**
lets you move the two separately. [Leave out an ear](first-play/phone-one-ear.png)
to keep its blocks on the body. **Apply** keeps the grouping and positions
in one edit. Try **Spin** on a wheel or change the selection in **Edit part**.

### Combine drawings into an invention

Give a boot a fish for a hat, or build a flying boat with a spinning lookout.

1. Place your first drawing in a world or save it as a creation in **My library**. Draw a second one and choose **Make 3D → Parts → Combine** in solo play.
2. Pick **Copy from** to choose a drawing on this device. Try **Top**, **Bottom**, **Left**, **Right** or **Front**. Use **Turn view** to inspect the join. **Full** keeps the original blocks. **Half** and **Quarter** simplify the copy so it can fit in a smaller space.
3. Use the arrows to move the copy along that side. **Reset** brings it back. Pick **Hinge** for a wing or **Centre** for a wheel. Choose [**Test pivot**](first-play/phone-hinge-fit.png) to try the motion. This pose stays in the preview.
4. **Attach part** adds the visible blocks as one named part. **Undo** removes that attachment in one step. Repeat **Combine** to add more. **Cancel** discards the preview. When editing a placed base, choose **Save as new** to keep that original too.
5. Open **Parts → Edit part**, select the new part and try **Flap** or **Spin**. Choose **Try it** or put the invention in a world. The base keeps its abilities.

For ready-made gear, choose [**Wings** or **Wheels** in Parts](first-play/phone-add-parts.png).
Pick a colour and watch the creation move before choosing **Keep Fly**
or **Keep Drive**. Wheels replace walking or crawling legs. You can also
keep both wings and wheels on the same creation.

The other drawing stays independent. Its rules, motion, accessories and abilities stay with it. The copy uses its block colours, face paint and visible finishes. Each invention shares a 64 × 64 × 16 block space, a 32-part limit and the usual save budget. If a piece cannot fit, try another side or a smaller copy.

![A copied trout resting on a hand-drawn boot in the Combine preview](first-play/phone-invention.png)

### Evolving creatures and transformations

Draw a boot, choose **Make 3D** and open **Bring to life**. Try either path in solo play.

- **Grow a flower together.** Choose **Make a friend**, pick a world and **Meet companion**. Open **My companion → Personality → Grow together**. A new friend starts with a sprout. Try **Pet** for a bud, then **Greet** and **Play → High five** for a bloom. Any order works. Past interactions count on this device. **Show original** hides the plant and keeps your progress.
- **Drive into the sky.** Choose **Drive** or **Fly**, pick a colour and tap **Wings and wheels**. Wheels replace walking or crawling legs. Use **Keep for later** to save both parts in one undoable edit, or **Choose world** to play with a copy. In the driving seat, **Take flight** spreads the wings and raises the drawing to four metres. Steer while climbing, or use **Ascend** and **Descend** to take over. **Land** brings the wheels back. If the path is blocked, move to a clear spot and try again.

| Bloom after reopening | Wheels on the road | Wings at four metres |
| --- | --- | --- |
| ![Flower growing on a boot](first-play/phone-bloom.png) | ![Boot with folded wings and berry wheels](first-play/phone-transform-wheels.png) | ![The same boot with wings open and wheels tucked away](first-play/phone-transform-wings.png) |

### Compare drawing finishes

Open **Paint → Magic paint** on a 3D drawing. Pick a colour, then
try **Clay**, **Carved wood**, **Polished** or **Plush**. Switch between
**Day** and **Night**, then **Turn view** to see where the light falls.
These preview controls leave the weather and time in your world alone.

| Orange on a trout | Clay | Carved wood | Polished | Plush |
| --- | --- | --- | --- | --- |
| Day | ![Clay by day](first-play/day-clay.png) | ![Wood by day](first-play/day-carved.png) | ![Polished by day](first-play/day-polished.png) | ![Plush by day](first-play/day-plush.png) |
| Night | ![Clay at night](first-play/night-clay.png) | ![Wood at night](first-play/night-carved.png) | ![Polished at night](first-play/night-polished.png) | ![Plush at night](first-play/night-plush.png) |

**Compare** shows painted wood, plush and ice side by side. Pick one
to see it close up. Scroll below the colour picker for **Glass**, **Metal**,
**Crystal**, **Paper**, **Jelly** or **Magical**. **Original** removes the
style. **Keep paint** saves the changes together.

In this [phone preview](first-play/phone-dragon-finishes.png) we picked
sky blue. The horns, eyes, wings and belly keep their own paint. The
dragon weighs the same and grips the ground the same way in each finish.

| Painted wood | Plush | Ice |
| --- | --- | --- |
| ![Wood grain across the dragon’s cheeks](first-play/phone-dragon-painted-wood.png) | ![A soft blue dragon with rows of tufts](first-play/phone-dragon-plush.png) | ![Frost across the dragon’s blue scales](first-play/phone-dragon-ice.png) |

### Magic paint and musical drawings

Draw a boot or try the trout, then choose **Make 3D**. Both tools are in the solo Create workshop. You can also open an existing drawing for editing.

1. Open **Paint → Magic paint**. Pick a colour and material, then try **Starlight** for a pulse, **Tide** for ripples or **Embers** for glowing cracks. Change another colour in the same preview. Custom faces keep their own finish. If a hidden or locked part shares a paint, show or unlock it first.
2. Pause the preview, **Start over**, **Cancel** or **Keep paint**. Reduced motion starts paused. **Undo** reverses the whole mix in one step.
3. Open **Actions → Make music**. Three notes come from the drawing’s most common paints. Select beat 1 and tap **G**, **E**, **C** in turn. **Listen** plays all three. **From colours** restores the suggestion. You can compose and save while muted.
4. **Keep tune** sets the drawing’s **Play sound** ability, replacing its previous sound. **Cancel** keeps the old sound. Place the drawing or apply your edits. Enter the world, move close and tap **Interact** or press **E**. Try alternating between two drawings.

| Mix two paints | Compose a tune |
| --- | --- |
| ![Starlight and Tide on a trout](first-play/phone-magic.png) | ![Three beats and a five-note keyboard](first-play/phone-music.png) |

![A painted boot with its suggested tune on a small landscape screen](first-play/phone-boot-score.png)

A tune uses three of the five audio voices. Leave a beat between tunes if several sounds are already playing. Worlds with songs need a version of Fjordfall that recognises the new sounds.

### Wake up a drawing

Draw something, tap **Make 3D** and choose **Bring to life**. Watch your drawing stir and scatter sparks in its own colours. If you gave it eyes, watch them open. Sound follows the game setting. Choose any action immediately or tap **Skip awakening**. Use **Replay awakening** to watch again. With reduced motion, enjoy a still greeting and choose **See preview** when ready.

| A boot says hello | A still greeting |
| --- | --- |
| ![A hand-drawn boot wakes up](first-play/phone-awakening.png) | ![Still greeting with reduced motion](first-play/phone-awakening-still.png) |

### Get to know a companion

Choose **Make a friend**, name your drawing, pick a home spot and tap **Meet companion**. Open the paw and choose **Play** for a high five, or **Personality** to get to know your friend. Try **Greet** with Curious, Playful, Brave and Shy. Try **Pet**, then **Play** and return the **High five**. Only a completed game counts.

The favourite is the action you use most. Ties favour Greet, then Pet, then Play. Your choice and counts stay with this companion in this browser across solo visits and adventures. You can change personality without losing a trick or changing how your friend travels. Forgetting a companion clears its preferences.

| Play together | Return after resting |
| --- | --- |
| ![Pebble asks for a high five](first-play/phone-friend-invite.png) | ![Pebble remembers Pet after reload](first-play/phone-friend-remember.png) |

### Build a companion home

Draw anything, then choose **Bring to life → Make a friend**. Pick a flat, open spot for its home. In solo play, open the paw and choose **Decorate house**.

1. Pick a gable, round or flat roof. Try Berry, Lagoon or Honey paint. The preview shows your own drawing inside.
2. Choose flowers, a lantern, a tree, a cushion, a bed or a chair for each side of the porch. **Empty** clears one side. **Save home** puts the cabin at the saved spot. **Back** discards your changes.
3. Choose **Send home** to see your companion rest inside. **Come along** leaves the cabin in place. Visit another solo world and try **Decorate house** from there. **Visit their world** takes you back to the cabin’s world.

| Paint the roof | Decorate the porch | Rest at home | Return after a visit |
| --- | --- | --- | --- |
| ![Round Lagoon roof](first-play/phone-cabin-build.png) | ![Flowers and lantern](first-play/phone-cabin-decorate.png) | ![A boot in its cabin](first-play/phone-cabin-porch.png) | ![Tree and cushion after reload](first-play/phone-cabin-return.png) |

Each friend keeps its own house in this browser. If storage is unavailable, use **Retry saving** before reloading. **Remove house** keeps the companion, its spot and its tricks. Forgetting the companion clears its house and tricks and leaves the drawing at home.

Try **Bed** on the left and **Chair** on the right. Your friend rests on the bed, or takes a chair if there is no bed. The gate opens when they leave or welcome a visitor. [Introduce two friends](#introduce-two-friends) at the cabin and watch the visitor take the spare chair during the greeting.

[Rest on the left](first-play/bed-rest.png) · [Move the bed to the right](first-play/bed-swap.png)

Cabins are scenery in solo play. They take up no object slots, have no collision walls and stay out of exports, shared rooms and adventures. Leave space around the spot because the cabin can overlap nearby scenery.

### Teach a companion tricks

Give any drawing a home with **Bring to life → Make a friend**. In a solo world, open the paw and choose **Tricks**. Even a companion resting at home can practise on the little stage.

1. Name a trick **Ripple**. Tap **Hop**, **Wiggle**, **Hop**. Use **Undo** to take back a move or **Preview** to watch the sequence. **Teach trick** saves it and your companion performs it.
2. Choose **Show Ripple** to see it again. Choose **Copy** to swap roles. Watch the drawing or read the numbered moves. Once you see **Your turn**, tap the same moves. Miss one? Try that move again or choose **Watch again**. Take as long as you like.
3. Try another solo world or reload and open the paw again. The companion remembers up to three named tricks of one to five moves each in this browser. **Forget** beside a trick frees one slot. Forgetting the companion clears all its tricks and keeps its drawing at home. If saving fails, use **Retry saving** before reloading.

| Teach a trout | Copy a boot | Finish together |
| --- | --- | --- |
| ![Ripple ready to teach](first-play/phone-trick-teach.png) | ![One move matched](first-play/phone-trick-copy.png) | ![Twist completed](first-play/phone-trick-match.png) |

Reduced motion keeps the drawing still and shows each move in words. Tricks stay out of world exports, adventures and shared rooms.

### Motion recipes

Use **Bring to life → More recipes** on any drawing. Try **Walk** for an editable stride and a two-way path or **Moving platform** to carry one rider. Choose **Companion** to follow the nearest player in this world only or **Wander** to explore near home. **Living plant** sways around a low pivot. **Vehicle** and **Fly** have speed, lights and horn settings. **Door** can ring a bell. **Portal** needs another creation in the current world. **Swim** carries speed, personality and an optional home range into the water preview.

Preview changes privately. **Keep** applies the settings together. Undo reverses them together. Use **Abilities**, **Animate** and **Shape → Autonomous behavior** to refine them. A conflict explains what to change first. Paths and patrol homes follow placements when moved or turned.

[Desktop Walk](first-play/desktop-walk-recipe.png) · [Phone Walk](first-play/phone-walk-recipe.png)

Place a **Moving platform** near your starting point and choose **Enter world**. Look at it from within three metres, then tap **Ride** or press **E**. The platform follows its path automatically. Drag to look around and choose **Camera** to change view. Use **Step off** or **E** to leave at a clear spot. If a low ceiling stops the ride, step off to let the empty platform pass.

In **Abilities → Move**, change the path or switch **Allow a rider** on or off. Existing Move paths keep their previous behaviour. In a shared world the host’s driving permissions also control boarding.

[Desktop ride](first-play/desktop-ride-platform.png) · [Phone ride](first-play/phone-ride-platform.png)

In **Bring to life → More recipes → My recipes**, name your settings and choose **Save recipe**.
Reopen **My recipes** after a reload and choose **Use** to preview the settings on another creation.
Choose **Keep** to apply them or **Cancel** to leave the creation alone.
You can also export and import recipes from **My library**. Check the preview and choose **Save a copy**.
Files contain the name and recipe settings only. Pick a new destination when reusing a Portal.

[Desktop recipes](first-play/desktop-recipe-library.png) · [Phone recipes](first-play/phone-recipe-library.png)

## Release a swimmer

Turquoise water marks shallows. Deep channels look darker blue. The colour follows terrain edits, and the surface stays transparent so you can see your swimmer. [Desktop preview](first-play/desktop-water-colour.png) · [Phone preview](first-play/phone-water-colour.png)

1. In a solo world, draw straight on the paper or choose **Try the trout**. To trace a shape, open **Ideas**, pick a starter and choose **Trace this**. The tracing guide stays off the saved grid.
2. Choose **Make 3D**. In **Shape**, adjust **Depth** and try **Shape preset**. Block keeps straight sides, Bevel trims the rim and Round tapers the edges. Puffy keeps a thin rim and fills out quickly toward the middle. Hollow leaves a one-block shell, including around holes. Remove a block to look inside. Undo or choose Block to go back. Only distinct shapes appear. Custom block edits, parts and cameras turn off presets. [Desktop shapes](first-play/desktop-shape-presets.png) · [Phone shapes](first-play/phone-shape-presets.png)
   - Choose **Bring to life → Swim**. Adjust speed or pause the preview. Try Friendly to approach the nearest player within 12 metres, Shy to turn away, or Social to swim alongside a group. Swimmers track drivers at their vehicle. Social swimmers steer toward neighbours within 12 metres, match their headings and spread out when crowded. Personality affects roaming. A swim path supplies its own directions. **Stay nearby** starts with a six-metre range. Adjust it in the Swim recipe.
   - Turn on **Rest between swims** to repeat a swim and rest cycle. Each part lasts 1–120 seconds. This replaces the Lazy personality’s usual breaks. A jump finishes before rest. Feeding and manual steering still work. Change the timing later in **Edit fish → Actions**. [Desktop timing](first-play/desktop-swim-schedule.png) · [Phone timing](first-play/phone-swim-schedule.png)
   - **Try suggested parts** previews a tail, a dorsal fin and an eye when the drawing has those features. Choose which to keep. The tail and fin have editable animation clips. The eye is a separate part. If no tail is clear, **Shape the copy** keeps whole-body motion.
   - For a shallow eye, draw the body first. Open **Layers → Add layer**, set **Layer depth** to 2 and paint a contrasting pupil on the front. In **Swim**, choose **Try suggested parts** and keep **Eye** checked. After release, open **My library → Edit a copy**. Choose **Back · Drawing side** under **Choose angle**, then **Parts → Eye → Hide**. You should see the body colour underneath. Choose **Show** to bring the eye back. Compare [desktop with eye](first-play/desktop-layered-eye-visible.png) and [hidden eye](first-play/desktop-layered-eye-hidden.png), or [phone with eye](first-play/phone-layered-eye-visible.png) and [hidden eye](first-play/phone-layered-eye-hidden.png).
   - Eye detection looks at the side shown in the drawing. To paint over the trout’s pupil, choose **Edit six views → Face** and paint on the view marked **Drawing side**. A matching border colour works across finishes. Undo the paint to bring the Eye option back. [Desktop example](first-play/desktop-painted-eye.png) · [Phone example](first-play/phone-painted-eye.png)
   - For a fish with a flared tail, try the suggested material weight. The most common finish on exposed faces determines the suggestion. Paint and Timber suggest Wood, Steel suggests Metal and Glass suggests Glass. The choice affects diving on the copy and keeps your colours. Custom materials and physics take priority.
   - When Fjordfall recognises a tail, the fish swims nose first in the direction you drew it. **Flip copy** mirrors the swimmer and keeps your drawing intact. For shapes without a clear tail, flipping changes the appearance and keeps the default swimming direction. [Desktop flip](first-play/desktop-flipped-swimmer.png) · [Phone flip](first-play/phone-flipped-swimmer.png)
   - **Round edges** trims a fresh extrusion while keeping the original colours and outline. Existing block edits disable rounding. Models with custom parts or a camera keep those settings. **Use whole shape** removes the suggestions. [Desktop preview](first-play/desktop-suggested-parts.png) · [Phone preview](first-play/phone-suggested-parts.png)
3. Choose **Archipelago**, **New Fjordfall**, **Snowlands** or **Sky Islands**. Starting Sky Islands here adds a four-block-deep pond. Starting from Home or opening a saved world leaves its terrain unchanged. [Desktop picker](first-play/desktop-swim-worlds.png) · [Phone picker](first-play/phone-swim-worlds.png) If you chose a landscape before drawing, **This world** releases a copy right there. Your sketch and private model stay editable. Finish pending placements or edits first. Select a different saved landscape by name and object count. Game worlds are excluded. A suitable spot needs deep water and a clear bank. **No clear water** means the automatic search found no suitable spot near the centre.
   - For a lake farther away, open **My worlds** and select **Choose area** beside the landscape. Tap the water or move with the arrow keys. Hold Shift to move ten metres. **Preview here** looks within 16 metres for room to swim and a clear bank to the south. If there’s no match, try another part of the lake or choose **Back**.
   - Use **Choose area** again to change lakes and **Choose spot** for small adjustments. **Undo placement** moves your swimmer and its path back together.

   | Distant lake | Desktop | Phone |
   | --- | --- | --- |
   | Find Choose area | [My worlds](first-play/desktop-swim-area-chooser.png) | [My worlds](first-play/phone-swim-area-chooser.png) |
   | Select water | [Map](first-play/desktop-swim-area.png) | [Map](first-play/phone-swim-area.png) |
   | Check the swim path | [Preview](first-play/desktop-swim-lake-preview.png) | [Preview](first-play/phone-swim-lake-preview.png) |
   | Watch from shore | [Play](first-play/desktop-swim-lake-shore.png) | [Play](first-play/phone-swim-lake-shore.png) |

4. The translucent swimmer is a placement preview. **Next spot** previews another clear stretch of water. For finer placement, open **Choose spot**. Tap a mint square, drag the marker, or move one block with the arrow keys or compass buttons. If a spot is blocked, the map explains why and keeps the last valid position. [Phone release map](first-play/phone-release-map.png) **Turn fish** rotates the swimmer and its loop together. **Undo placement** steps back through moves and turns. Compare destinations with **Back**. Each keeps its own route until you cancel or release. For a loop, choose **Set swim path**. Tap the 3D preview to add a point at the current depth. The dashed line and arrows show where the swimmer will go. Drag a mint point, tap it and then its new spot, or focus it and use the arrow keys to shift it half a metre. **Move point** lets you pick between overlapping points by number and depth. Moving a point keeps its depth. Invalid moves and cancelled drags leave the loop intact. [Desktop loop](first-play/desktop-move-loop.png) · [Phone loop](first-play/phone-move-loop.png) Each horizontal direction button adds one metre. [Phone loop editor](first-play/phone-loop-3d.png) Dive or rise in 20 cm steps. The route closes automatically. **Undo point** reverses the last addition or move, even after turning the fish. **Clear path** restores the previous swimming mode.
5. **Release fish** starts you on shore. In a new Archipelago, the first trout spot faces a timber cabin and pine-covered islet from a wooden landing. These are ordinary terrain blocks you can change in Build. Existing islands keep their own terrain. **Place in world** opens the destination for editing. Your drawing stays in the source world. Reopen it from **Worlds** to make another copy.

   In solo Play, your view follows the swimmer from shore for the first three seconds. Move, look around or switch cameras to take over immediately. Choose **Follow fish** to go with it. Reduced motion keeps the shore view still.

   | From the landing | Desktop | Phone |
   | --- | --- | --- |
   | First splash | [Desktop](first-play/desktop-shore-settled.png) | [Phone](first-play/phone-shore-settled.png) |
   | Swimming away | [Desktop](first-play/desktop-shore-moving.png) | [Phone](first-play/phone-shore-moving.png) |
   | Drawn offline | [Desktop](first-play/desktop-original-swimmer.png) | [Phone](first-play/phone-original-swimmer.png) |

   To try the whole journey offline after installation, choose **Start drawing**. Draw a closed outline on the paper and fill it. Choose **Make 3D → Bring to life → Swim**, keep **Free swim**, then choose **Choose world → Archipelago → Release fish**.

   | One original fish | Desktop | Phone |
   | --- | --- | --- |
   | Draw and fill | [Drawing](first-play/desktop-offline-drawing.png) | [Drawing](first-play/phone-offline-drawing.png) |
   | Preview swimming | [Preview](first-play/desktop-offline-swim.png) | [Preview](first-play/phone-offline-swim.png) |
   | Watch from shore | [Release](first-play/desktop-offline-shore.png) | [Release](first-play/phone-offline-shore.png) |

   To check movement after reopening a save, enter the world and open **Map**. Pick the fish under **Landmark**, note its coordinates, close the map and let it swim. The fish’s coordinates should change while **Spawn** stays fixed.

6. On a phone in portrait, fish controls sit below the top row. Turn the phone sideways to move them between the play menu and the map. Choose **Add another** in solo Play to preview a copy of the last swimmer. Turn the copy or move it to another clear spot. Cancel returns to the paused scene. **Release fish** restarts Play on shore. To remove the copy, choose **Edit world → Undo**. [Phone preview](first-play/phone-repeat.png)
7. In solo Play, **Follow fish** tracks the most recently placed swimmer. Choose **Feed fish** while following to drop food. Watch the swimmer rise, eat and rest before it continues its path. Taking control cancels feeding. Lazy swimmers also pause to float when roaming. Playful swimmers jump out of the water and splash down when there is room. Wait for landing to feed or steer. Swimmers on a path stay underwater. [Feeding on a phone](first-play/phone-feeding.png) **Become fish** steers it with the stick or WASD. Hold **Dive** (Q) or **Rise** (R) to change depth. Release to settle at a depth that depends on the material’s weight. Gentle currents carry roaming swimmers and grow stronger in rain. Swimmers following a path stay on course. **Return to shore** restores the avatar view. **Edit fish** opens the last swimmer in Create. Change its personality, choose **Apply changes**, then **Resume play** to return to your previous position and view. If something blocks the spot, you start on safe ground nearby. The simulation starts over. Leaving for Home, Draw or another world clears this shortcut. If you walked before following the fish, you return to that position.

8. To change the route in solo Play, choose **Edit fish → Actions → Edit swimming**. Switch to **Free swim**, **Stay nearby** or **Follow path**. Choose a point in **Move point** and tap open water. For small adjustments near another point, drag the handle or focus it and press the arrow keys. At 32 points, use **Remove last point** to make room. **Undo point** takes back a move or removal. If you clear the loop, add a point or choose another mode before continuing.

   Choose **Done** to keep the preview in your draft, then **Apply changes → Resume play** to see the same fish swim its new route. **Cancel** in the preview leaves the draft alone. **Cancel** in Create leaves the world alone.

   [Desktop route editor](first-play/desktop-edit-loop.png) · [Phone route editor](first-play/phone-edit-loop.png)

As a swimmer speeds up, the body bends farther and beats faster. The tail and dorsal fin deflect on turns. Reduced motion holds automatic swimming clips and waves still. Player-triggered animations continue to work.

In solo sandbox Play, press **M** or choose **Map**. Opening the map pauses movement. The mint triangle shows your location and heading. White dots mark places and creations. Choose **Nearby** to zoom around you. Tap a dot or use **Landmark** to choose a destination. Tap elsewhere or focus the map and use the arrow keys to drop a pin. Hold Shift to move ten metres at a time.

**Spawn** marks where Reset puts you, including the safe shore beside a released fish. Select **Destination** to zoom in on a distant landmark or pin. Switch back to **Nearby** to see yourself. Moving a pin with the keyboard brings it into view.

Choose **Guide me** to see the direction and straight-line distance as you move. An orange ring marks the destination on the map. A moving creation takes its marker with it. Use **×** to clear directions or **Back** to leave the map without changing them. Use **Camera** or C to switch between first and third person. In third person, directions start at your avatar.

| Navigation | Desktop | Phone |
| --- | --- | --- |
| Nearby map | [Desktop](first-play/desktop-exploration-map.png) | [Phone](first-play/phone-exploration-map.png) |
| Destination map | [Desktop](first-play/desktop-destination-map.png) | [Phone](first-play/phone-destination-map.png) |
| Follow directions | [Desktop](first-play/desktop-guide.png) | [Phone](first-play/phone-guide.png) |

Use **Mark here** to save your position. To remember a different location, select it and choose **Save this spot**. Give it a unique name and choose **Save pin**. A saved pin keeps those coordinates even if the creation moves away. Tap the gold diamond or pick the starred name under **Landmark**. Select **Remove pin** and confirm to forget it.

Each world can have 32 personal pins per landscape, size and seed on this device. Pins stay out of world exports and multiplayer rooms. [Desktop](first-play/desktop-saved-pin.png) · [Phone](first-play/phone-saved-pin.png)

Walk within three metres of a creation and look toward it. A mint frame shows the target. Tap the named action or press **E**. For more options, tap **Actions** or press **X**. Choose **Show list** for a vertical layout. **Guide to creation** tracks the object on your map. **Edit creation** opens the workshop even for objects without abilities. After applying your changes, choose **Resume play** to return to your viewpoint. The menu pauses solo play. Photos omit the frame.

[Desktop wheel](first-play/desktop-actions.png) · [Desktop list](first-play/desktop-actions-list.png) · [Phone wheel](first-play/phone-actions.png) · [Phone list](first-play/phone-actions-list.png)

To give a solo action a personal name, choose **Actions → Customise action**. Pick an icon, enter up to 24 characters and choose **Save label**. **Use original** restores the default. Renaming the creation keeps your label. Changing its abilities or interaction actions can switch labels. Labels stay in this browser profile and never change what the action does.

[Desktop editor](first-play/desktop-edit-action.png) · [Phone editor](first-play/phone-edit-action.png)

While walking in a solo sandbox, choose **＋** for **Quick build**. Continue your drawing, place a copy from your local library, or edit terrain. The preview starts up to four metres ahead of your avatar. You can adjust the spot before placing. Choose **Resume play** to return to your walking view. If the new scenery blocks your old position, the game looks for a safe spot nearby. **Edit world** still opens Build without saving a return position.

[Desktop menu](first-play/desktop-quick-build.png) · [Desktop library](first-play/desktop-quick-library.png) · [Phone menu](first-play/phone-quick-build.png) · [Phone library](first-play/phone-quick-library.png)

Choose **?** to see movement controls. Close them with **×**. The instructions change when you swim, drive or fly. Your choice lasts through view changes and freezing until you leave Play. Instructions start open on large keyboard screens and closed on touch and narrow screens.

While on foot in a solo sandbox, choose **Free flight** to explore with a detached camera. Move with the stick or WASD and drag to look. Hold **Ascend** (R) to climb or **Descend** (Q) to dive over water. The readout switches from elevation to depth below the local water surface. The camera stops above the seabed and at the edge of the landscape. **Return to avatar** restores your walking view. The world keeps running unless you freeze it.

| Explore | Desktop | Phone |
| --- | --- | --- |
| Above the lagoon | [Desktop](first-play/desktop-creative-flight.png) | [Phone](first-play/phone-creative-flight.png) |
| Underwater | [Desktop](first-play/desktop-dive.png) | [Phone](first-play/phone-dive.png) |

### Film a trip

In solo free play choose **Play menu → Shots**. On foot, try **Arrival** to look
around or choose a drawing and **Awakening** to see it up close. Move,
look around or tap **Skip** to take over. The two reveals last under
three seconds at normal speed. Reduced motion keeps your regular camera.

| Arrival | Low drive | Follow companion |
| --- | --- | --- |
| ![The trout in the valley beneath a windmill](first-play/phone-shot-arrival.png) | ![Driving the trout at grass height](first-play/phone-shot-low-drive.png) | ![The camera follows a trout beside a bridge](first-play/phone-shot-follow-companion.png) |

Try **Low drive** while driving in chase view or **Gentle bank** when
flying. **Smooth dive** works in free flight or while swimming with
a fish. Walk with your companion and choose **Follow companion**.
Tap **Steady** or switch cameras to return. If there is no space for
the close-up, the camera returns to Steady.

### Freeze and take a photo

During an adventure, tap the objective at the top for instructions and inventory. A companion’s hints appear beside the objective.

In solo Play, open **Play menu → Play speed**. The menu also has **Mute** and **Reset**. Use **Close** or Escape to return to play. Choose **¼× Slow** to watch movement closely or **Freeze** to stop the simulation. **Resume** returns to normal speed. You can also select a speed while frozen. Reset restores normal speed. These controls do not change multiplayer rooms or ability trials. [Desktop](first-play/desktop-frozen.png) · [Phone](first-play/phone-frozen.png)

To save a picture, choose **Play menu → Play speed → Freeze**, then **Photo mode**. Use the original view or choose a square, portrait or landscape frame. Zoom in and adjust the horizontal and vertical positions. The numbers beside the shape show the exported pixel dimensions. **Save PNG** saves the framed image on this device. It includes the underwater tint and omits the controls and screen overlays such as weather particles. **Back to freeze** returns to the paused game. [Desktop](first-play/desktop-photo-mode.png) · [Phone](first-play/phone-photo-mode.png)

### My Fjordfall Album

In **Photo mode**, try [Near](first-play/phone-photo-Near.png) for a companion
or [Far](first-play/phone-photo-Far.png) for the skyline. If you rotate the
screen, reopen Photo mode to use the new frame size.

Try [Weather time-lapse](first-play/phone-photo-weather.png) in Showers,
Rain, Snow or a world with a day cycle. Drag the slider or play the preview.
With reduced motion, drag at your own pace. Changing weather clears focus.
Pick one frame to save. The game stays frozen.

**Save to album** keeps the crop in [My Fjordfall Album](first-play/phone-album.png).
Anyone using this browser profile can see it, even offline. Nothing uploads.
Use **Download PNG** before clearing browser data. At eight pictures or
24 MiB total, download directly or delete a picture and confirm.

### Our memories

Pick a postcard and choose **Add to story**. Add a few words or leave the
picture to tell the story. **Save page**, then pick another moment.
**Edit page** moves it **Earlier** or **Later**. Choose **Read story** to
turn the pages, even offline. **Remove page** keeps the photo. Deleting the
photo removes its page too. The PNG download contains just the picture.
Anyone using this browser profile can read the story.

![A story page about meeting a friend](first-play/storybook.png)

Release starts a single splash above the new swimmer. Moving swimmers leave a wake near the surface. Bubbles rise underwater. Low graphics quality and reduced motion turn these effects off. [Phone release](first-play/phone-release.png)

[Desktop preview](first-play/desktop-swim.png) · [Phone preview](first-play/phone-swim.png) · [Desktop landing](first-play/desktop-shore.png) · [Tablet shoreline](first-play/tablet-shore.png) · [Phone landing](first-play/phone-shore.png) · [Phone rotated](first-play/phone-shore-landscape.png) · [Phone path controls](first-play/phone-route.png)

## From drawing to workshop

Follow [The Magic Workshop](magic-workshop.md) to turn a sketch into a
creature, fit a wing or paint a stripe over a curved surface.

Open **Options** beneath the canvas to change stroke width, mirror marks across one or both centre lines, or hide the grid. Pencil always draws one pixel wide. Fill starts in each mirrored region. Choose **Fit drawing** to centre the canvas and reset zoom without changing your work.

Choose a drawing tool, then **Options** to try these
[drawing helpers](first-play/phone-drawing-assists.png).

- **Brush → Steady** [softens small wobbles](first-play/phone-steady.png).
  Try a wide brush with **Taper**
  to draw a tail that narrows at the ends.
- **Line → Curve** lets you drag an arc from one ear to the other.
  **Join ends** connects a brush stroke or line to nearby matching ink.
- **Fill → Fill gap tolerance** can close one or two missing pixels between
  matching colours. Tap inside the shape. If the gap is too wide, the
  background stays clear. **Undo** removes the fill and the join together.
  Choose **Exact** to fill all connected space again.

Choose **Draw → Options → Pixel patterns** or **Create → Paint → Pixel patterns**. Start with checks, stripes, spots, zigzags or a solid fill. Apply colour, surface or both to the active layer, a connected patch, or a single pixel. In Create, choose a view to paint only the nearest visible blocks. Select a starting spot by tapping the preview or using the arrow keys. Empty space stays empty.

Choose **Edit tile** to design a repeating 4 × 4 pattern. Pick a colour and surface and tap a square, or turn on **Keep original paint** for gaps. Rotate and scale the tile, check the preview and apply once. One Undo restores the previous drawing or model.

In Pixel patterns, open **My patterns** to name and save the current tile on this device. Choose **Use** to preview it in Draw or Create before applying. You can also open My patterns from Worlds → My library. Export a JSON file to transfer a tile, then import it and review the preview. **Save a copy** keeps existing tiles even when their names match.

[Desktop library](first-play/desktop-pattern-library.png) · [Phone library](first-play/phone-pattern-library.png)

[Desktop pattern](first-play/desktop-pixel-pattern.png) · [Phone pattern](first-play/phone-pixel-pattern.png)

Use the **eyedropper** beside the colours to pick both the colour and surface from a drawing or model. Tap the preview or choose a swatch below it. In 3D, choose the side to sample. **Use material** changes your brush. **Save favourite** keeps the combination on this device across worlds, even if you cancel the brush change. It stays out of world files and multiplayer messages.

Under **Shape → Surface effects**, pick a colour and surface from the model, then choose **Water**, **Lava** or **Lights**. This sets the default for matching paint, including new blocks. Choose **No effect** to stop its animation. If a locked or hidden part uses that paint, unlock or show the part first. The effects are visual. Use Physics or Abilities for behaviour. Reduced motion shows a still texture.

To make just one eye glow, open **Edit six views**, expand the side with the eye and choose **Finish**. Tap the eye and choose **Lights**. You can also change its gloss, transparency and reflection or use a preset from **My finishes**. Choose **Back to views** to try another spot. The other scales keep their finish, even if they share the eye’s colour.

Choose **No effect** to keep that face still when you animate the rest of the paint. Choose **Use paint finish** to make it follow the paint again. **Undo edit** reverses the last change.

If someone changes the shape while you finish a face, check which side you want before trying again. A redraw or a change to several blocks can make the right spot uncertain. In a library update you can keep the current copy or detach it.

[Desktop face finish](first-play/desktop-face-finish.png) · [Phone face finish](first-play/phone-face-finish.png)

To give a fin a shine, tap one of its scales with **Finish**. Check the marker and face count before changing **Gloss**.

- **One face** changes just the side you tapped.
- **One block** includes the other exposed sides of that block.
- **Connected colour** follows the same paint across the current view. A diagonal touch alone leaves two patches separate.
- **Drawing layer** uses the layer that supplied the block. Choose it when the fin has its own layer. A covered block belongs to the layer that painted it last.

**Mixed** means the selected faces have different settings. Changing **Gloss** keeps each face’s animation, reflection and transparency. Applying a preset replaces all four settings. **Undo edit** reverses the whole adjustment in one step.

If the shape has changed too much to identify its layers, choose a smaller area or return to the original shape. Unlock protected layers in Draw before editing them. If a finish would take the draft or its placement preview over the 4 MiB limit, try **Connected colour** or **One block** instead.

[Desktop layer selection](first-play/desktop-finish-layer.png) · [Phone layer selection](first-play/phone-finish-layer.png)

Effects travel with the model in world and library files. A linked update keeps independent changes to other colours. If both copies changed the same effect differently, the preview explains the conflict before you update.

[Desktop effects](first-play/desktop-surface-effects.png) · [Phone effects](first-play/phone-surface-effects.png)

Adjust **Transparency**, **Gloss** and **Reflection** for the selected paint. Release a slider to apply one undoable change. Reflection shows a stylised sky and ground, without nearby creations. **Reset finish** restores this paint’s defaults and keeps its animation. Even fully transparent paint shows up in the placement preview. The finish travels with the creation and leaves collisions unchanged.

[Desktop finish](first-play/desktop-paint-finish.png) · [Phone finish](first-play/phone-paint-finish.png)

Open **My finishes** under **Surface effects** to save a named mix of animation, transparency, gloss and reflection. Pick another paint and choose **Use** to apply the mix in one undoable change. It keeps the target colour and physical material. Use **My library → My finishes** to export, preview an import, save a copy or delete a preset. Files contain only the named finish. Deleting one leaves creations unchanged.

[Desktop saved finishes](first-play/desktop-finish-library.png) · [Phone saved finishes](first-play/phone-finish-library.png)

[Desktop eyedropper](first-play/desktop-material-picker.png) · [Phone eyedropper](first-play/phone-material-picker.png)

Choose **Ideas** on a blank canvas or **Options → Ideas** while drawing. Pick a trout, boat, plane, door, car, house or tree. **Shuffle** changes the colours and proportions. **Original** restores the first design. Use it as an editable drawing or add it as a new layer above your artwork. Cancel leaves your drawing and undo history untouched.

[Desktop starters](first-play/desktop-starters.png) · [Phone starters](first-play/phone-starters.png)

Choose **Trace this** to draw over a faint starter. Try tracing a car
but give it wings of your own. Only your marks go into the model.
**Hide guide** removes the guide without undoing any paint.

Switch on **Options → Live 3D preview**, then choose **Done**. Drag the model or focus it and use the arrow keys to look around. The preview shows the drawing as you paint, including layer depth. Reset recentres the view. Hide it to give the drawing more room. **Make 3D** still opens the workshop, where you can reconcile earlier sculpting with your changes.

[Desktop preview](first-play/desktop-live-drawing.png) · [Phone preview](first-play/phone-live-drawing.png)

Drag [Move preview](first-play/phone-move-preview.png) to any edge, tap
it to swap sides or focus it and press an arrow key. Drag inside the
picture to turn the model.

If Fill escapes, undo the fill and open **Options → Repair outline**. Check the circled gaps on the active layer. Choose **Close gaps** to join matching colours across isolated one-pixel breaks, or cancel to keep intentional openings. Fix wider gaps with Pencil. Repair only suggests changes where open space would become enclosed.

[Desktop repair](first-play/desktop-repair-outline.png) · [Phone repair](first-play/phone-repair-outline.png)

Choose **Options → Select area** to edit the active layer. Drag around a detail or keep all the ink selected. Move with the arrows, copy, flip, rotate or erase. The preview leaves transparent pixels alone and asks you to **Replace paint** if different colours would be covered. Apply once to keep the edit or cancel to discard it. Undo reverses the whole edit.

[Desktop selection](first-play/desktop-flip-trout.png) · [Phone selection](first-play/phone-flip-trout.png)

Try [Lasso](first-play/phone-lasso.png) to trace around a fin. On a
keyboard, focus the preview and hold **Shift** while using the arrow keys.
Choose **Copy**, adjust **Width** and **Height**, then rotate and move
the new fin into place. Check the preview before applying. Shrinking a
small shape can remove fine marks.

Choose **Layers** under the drawing to add a detail on a separate sheet. Select the layer you want to paint, then choose **Done**. You can duplicate, reorder, lock, hide or clear each layer. Undo reverses one change at a time. A drawing holds up to eight layers.

For a coloured eye, give the body six blocks of depth and draw the eye on a new layer. Set the eye to **Front**, depth two and offset zero. Choose **Back** for the other face or **Centre** for a slice through the middle. Offset moves inward from either face. From the centre, positive values move forward and negative values move back. Visible painted layers share up to 16 blocks of depth. The higher layer wins where blocks overlap. Empty and hidden layers leave the model unchanged.

[Desktop layers](first-play/desktop-drawing-layers.png) · [Phone layers](first-play/phone-drawing-layers.png)

**Make 3D** turns the visible layers into blocks. Return to **Draw** before placement to revise the layers and preview the updated model. When you place, release or launch a new solo creation, Fjordfall saves its source drawing and 3D draft in **Worlds → My library → My creations**. Choose **Edit a copy** to work on the layers again. Finish your current drawing or open a new world first. **Place draft copy** uses the finished blocks directly. Room placements stay out of the private library.

**Make 3D** opens a private workshop with the model fitted to the screen.
Watch the drawing [start on paper](first-play/phone-paper.png) and
[lift off the page](first-play/phone-rise.png). Drag straight away to take
over, or choose **Camera → Replay** to see it again with the current shape.
Reduced motion shows the finished pose immediately.
Drag empty space to turn it, pinch to zoom and slide two fingers to pan.
On desktop, use Shift and drag to pan. Press **F** or use **Focus** to find
the creation. Open **Camera** to drag the cube, choose a face or corner from the angle menu,
change the view with buttons or use **Set as front** to change travel
direction. Choose **Done** to return to your tools.

Try drawing a [fish outline with an eye and stripes](first-play/phone-outline.png). When **Make 3D** suggests
a body, drag the preview to turn it. Compare **Blocky** for your original
strokes, **Solid** for even thickness and **Soft** for a rounded belly.
Tap the tail on the small drawing or choose its region. Try **Keep open**
to make a loop, or **Fill** and choose a colour. **Undo choice** steps back
through the preview.

Try [two rings, one inside the other](first-play/phone-hollow.png).
Each button shows your drawing and its thickness. Try **Puffy** for a
plump centre, **Flat** for a thin shape or **Tube** for a rounded rim.
With **Hollow**, the gold line shows where the small picture cuts through
the shell. The enlarged slice shows the empty space inside. These extra
choices appear when they give your drawing a different shape.

For a ball, choose **Soft → Round depth**. Turn it sideways. Drag the
depth limit down for a flatter disc. A wide body can grow thicker than a
thin tail, up to 16 blocks. If you placed your layers at different depths,
the preview uses those positions and leaves out the overall depth control.

To [make butterfly wings thinner](first-play/phone-wing-thickness.png), choose **Soft → Shape a region**. Tap
one wing with **Pick**. Only the connected patch of colour is selected.
Use **Add** or **Remove** to adjust the selection with a box, even on a
single-colour drawing. Try **Thin** on the wings, **Puff** on the body and
**Tube** on the antennae. **Reset** restores the selected area to its Soft
shape. Choose **Back** to compare the result before accepting it.

**Use shape** applies the result in one edit. **Cancel preview** keeps the
original blocks. Either way, your drawing stays intact. For a small hole,
an already painted body or a broken outline, open **Shape → Preview shape**.
Where a single pixel can close a gap, try **Preview join** and decide
whether to **Use joined shape**. If changing the body could lose existing
edits, you can still turn a preview copy and return to your creation.

In a new solo draft, **Bring to life** opens the motion picker. **Place in world**
puts a still creation straight into placement. Both stay visible while you
scroll through tools. Tap the title to rename your creation. Open a category
when you want to make a change.

| Choose | Try |
| --- | --- |
| **Shape** | Adjust depth, choose a shape, sculpt or edit six views. |
| **Paint** | Brush colour onto the model, mix magic paint or apply a pattern. |
| **Parts** | Select moving parts or combine drawings. |
| **Actions** | Try abilities, animate the drawing or make music. |

[Desktop workshop](first-play/desktop-create-actions.png) · [Phone workshop](first-play/phone-create-actions.png)

On a phone, tools sit below the model in portrait and beside it in landscape.
**Hide tools** gives the model more room. Tap a category to open its tools
again. Choose **Draw** to return to your sketch or **Build** to see your world.
Tap **?** for a tip about the current tool. Dismiss the tip to browse the
illustrated Field Guide or try a challenge. Follow the highlighted button
named in the strip. You can dismiss the strip and keep working.

Earlier workshop pictures show **Life** where the editor now says **Actions**.

During placement, **Place** and **Cancel** stay in reach even when you hide the tools. If **Place** is disabled, check the message above the buttons and move your creation. Choose **Show tools** to try a different spot or edit the coordinates.

| Phone workspace | Portrait | Landscape |
| --- | --- | --- |
| [Draw](first-play/phone-bottom-draw.png) and model | [Create](first-play/phone-create-actions.png) | [Paint tools](first-play/phone-expanded-844.png) |
| Guided fish | [Compact phone](first-play/phone-guided-320.png) | [Rotated](first-play/phone-guided-568.png) · [Paint tools](first-play/phone-expanded-568.png) |
| Placement | [Adjust position](first-play/phone-bottom-place.png) · [Conflict](first-play/phone-bottom-invalid.png) | [Pick a spot](first-play/phone-bottom-landscape.png) |

Redraw in **Draw** and choose **Make 3D** again to compare changes. **Create a copy** stores the original under **Workshop originals**. **Try it** runs a disposable course. **Restart** resets the trial. Back returns to the workshop. Saving a tested ability changes the draft.

In solo **Paint**, choose **Wrap** and a colour. Turn the
[trout](first-play/phone-wrap-near.png) until you can see its back and
flank together. Drag a [stripe](first-play/phone-wrap-stripe.png) over
both. Only the faces under the stroke change. Turn the fish to check
the [far side](first-play/phone-wrap-far-after.png). **Undo** takes off
the whole stripe. Tap **Wrap** again to paint whole blocks.

Choose **Face** in **Edit six views** to paint just the side facing you. **Clear face paint** reveals the block underneath. Painted faces keep their own finish when you change the base block. The eyedropper reads the side you see. In **Pixel patterns**, turn on **Paint faces only** for a single face, a connected area or the entire visible side. Removing a block removes its painted faces too. Undo restores them together.

[Desktop face painting](first-play/desktop-face-paint.png) · [Phone face painting](first-play/phone-face-paint.png)

In **Shape → Edit six views**, all six sides show the same model. Choose **Paint**, **Face**, **Raise** or **Remove**, then tap or drag over the blocks you see. These tools change only the nearest visible blocks. Choose **Finish** to adjust the appearance of one or more faces. Choose a view name to enlarge it. Focus a view and use the arrow keys and Enter to edit with a keyboard. Undo and redo work across the views and the main workshop. **Set as front** in the workshop also changes which side appears in each view.

Look for **Drawing side** to see your creation the way you drew it. A new drawing starts with that label on **Back**. Choose **Camera → Side → Set as front → Done** and the label moves to **Right**. You can also find it in the camera angle, eyedropper and pixel pattern menus. [Right view on a phone](first-play/phone-right-cube.png)

[Desktop](first-play/desktop-drawing-side.png) · [Phone](first-play/phone-drawing-side.png) · [Desktop after changing front](first-play/desktop-drawing-side-new-front.png) · [Phone after changing front](first-play/phone-drawing-side-new-front.png)

[Desktop views](first-play/desktop-six-views.png) · [Phone views](first-play/phone-six-views.png)

Open [Shape → Sculpt](first-play/phone-clay.png) and try **Pull** to
draw out a snout. **Push** makes a dent, **Puff** makes a rounded bump and
**Smooth** softens a ridge. Choose a brush size and set the strength from
one to four blocks. Try **Both ears** to [see two patches light up](first-play/phone-mirror.png).
Hold to see the footprint, drag to extend it and release to keep the edit.
One **Undo** reverses the whole gesture.

Open **Shape → Surface** and compare the same striped key in
[Blocky](first-play/phone-key-blocky.png) and [Smooth](first-play/phone-key-smooth.png).
Smooth softens the edges and leaves your blocks, colours and openings
editable. For a rounder body, start with **Preview shape → Soft** and
try **Round depth** before choosing Smooth. The surface setting travels
with the creation. Choose Blocky to return to sharp edges.

For precise block edits, choose **Add** or **Remove** and open **Stroke shape**.
**Carve** cuts a groove with rounded sides when you choose a larger brush.
**Flatten** takes its level from the first block you touch.
**Pull whole face** and **Push whole face** move a connected flat area.

In solo play, open **Shape → Reshape** to change the outline from the
drawing side. **Punch** a hole through a [mug handle](first-play/phone-mug.png)
or use **Join** to draw a curved handle from one edge back to the same edge.
**Stretch** a tail out, then **Bend** its [tip](first-play/phone-tail-bend.png).
Try a larger size to bend more of the tail. **Pinch** narrows a waist
and can squeeze colours together. **Cut** slices through every layer.

Choose **Drawing** or **3D** to enlarge either view. Use **Turn view**
to check the other side. With a keyboard, use the arrows to move,
Space to start a path and Enter to preview. Each stroke replaces the
proposal. **Apply** keeps one change and **Undo** takes it back.

In solo **Shape → Draw another view**, choose the end of your drawing
that faces forward. Try **Roof**, then erase the middle of the tyre row.
Compare the [original end](first-play/phone-car-before-nose.png) with the
[new front](first-play/phone-car-after-nose.png) and the
[unchanged side](first-play/phone-car-after-drawing.png).
**Draw** puts back material inside the guide. Increase **Depth** first
if you need more room. **Undo stroke** fixes a slip before **Apply**.

To taper a [boat](first-play/phone-boat-before-Top.png), choose **Top**
and drag [Width](first-play/phone-boat-width.png) along one edge towards
the dashed line. Both sides [narrow together](first-play/phone-boat-after-Top.png).
Thin details can keep a section wider. Try **Erase** for a one-sided cut.
Switch between the end and top to compare. **Apply** keeps the displayed
view only. Reopen the tool to refine the [boat](first-play/phone-boat-sail.png)
from another angle.

To draw out from the surface, try **Shape → Draw in space** in solo play.
Tap a visible block. The gold square marks that spot in the depth guide.
Drag right from gold, curl down and return to the body to make a
[handle](first-play/phone-space-handle.png). **Up** gives you a vertical
slice. **Across** lets you bend sideways. The mint preview shows additions.
**Apply** keeps them in the anchor colour. A new stroke replaces the
proposal. **Clear** lets you try again. **Undo** removes an applied stroke.

Choose **Place in world**, then drag or tap to position. Try **Grid snap**, **Height**, rotation or **View**. Red marks a placement conflict. **Place** commits once. **Edit creation** revises a placed object in isolation. **Apply changes** preserves its identity. **Save as new** keeps the original. For a collection choose **Select multiple**, tap members or drag a rectangle and pick an anchor. **Group** lets you move, rotate or duplicate them together. Save the group through **Worlds → My library**. Reconnect disabled rules with **Choose object** after placement. Behavior and ability destinations must be chosen before placing a copy.

**Find a spot** scans up to 24 metres around the preview for space for the whole creation or group. **Land** looks for flat ground, **Road** uses painted road blocks or the cove crossing, and **Water** finds a level water surface in generated landscapes such as Archipelago. Choose **Air** to lift the lowest member four metres and see a shadow underneath. These choices position your drawing. Choose movement abilities separately.

Search uses half-metre steps or whole metres with **Grid snap**. If a surface is missing, move the preview closer or try another surface. Tap another creation to stack, or adjust the height directly. Dragging over open ground keeps your chosen height. **Cancel** drops the preview. **Undo** reverses a confirmed placement.

[Desktop air](first-play/desktop-air-spot.png) · [Phone air](first-play/phone-air-spot.png) · [Desktop water](first-play/desktop-water-spot.png) · [Phone water](first-play/phone-water-spot.png)

To join two creations, open **Snap to creation** while placing, moving or copying. Choose an existing creation and a face of its world-aligned bounding box. Match centres, edges or corners with the two point selectors and choose **Preview snap**. The moving group's anchor is the contact object. Left and right follow X, front points toward increasing Z, and back toward decreasing Z. Irregular shapes can leave gaps inside their bounds.

**Attach & place** joins both groups under the target's existing anchor, or the target itself. They move, rotate and resize together in Build. Their abilities still act independently in Play. Clear **Attach and move together in Build** for alignment alone. Changing the preview position clears the proposed attachment. **Undo** reverses the placement and grouping together. **Ungroup** separates all members.

Point selection on [desktop](first-play/desktop-snap-points.png) and [phone](first-play/phone-snap-points.png) · Attachment preview on [desktop](first-play/desktop-attach.png) and [phone](first-play/phone-attach.png)

In a solo draft, choose **Bring to life → Launch as…**. Pick **Bird** to fly, **Vehicle** to drive, **Boat** to sail, **Companion** to have your creation follow you in this world only, or **Building** to walk up to it. Choose a new landscape or a saved world without an active game. Fly and Drive work together. Remove conflicting movement first.

To sail on a particular lake, choose **Boat** and a landscape. If there’s no clear water nearby, the map opens automatically. From any launch preview in a landscape, choose **Choose on map** to try a different area.

Tap the lake or focus the map and use the arrow keys. Hold Shift to move ten metres at a time. **Zoom in** helps with small lakes. In a narrow channel, use **Turn creation** to point along the water. Choose **Preview here** to look for a clear spot within four metres. The preview tells you if the copy moved. **Back** leaves the map without applying your choice.

Move the preview with the arrows or choose **Turn creation**. A turn can move the copy to the nearest clear spot. Boats need four metres of open water ahead. **Undo placement** restores the last position and direction. Choose **Set sail** to start aboard or **Place in world** to keep editing the world. The original drawing stays in its project.

| Launch step | Desktop | Phone |
| --- | --- | --- |
| Choose how to play | [Desktop](first-play/desktop-launch-types.png) | [Phone](first-play/phone-launch-types.png) |
| Pick a distant lake | [Desktop](first-play/desktop-launch-area.png) | [Phone](first-play/phone-launch-area.png) |
| Zoom in to see the shore | [Desktop](first-play/desktop-launch-area-zoom.png) | [Phone](first-play/phone-launch-area-zoom.png) |
| Check the boat on the lake | [Desktop](first-play/desktop-launch-lake-preview.png) | [Phone](first-play/phone-launch-lake-preview.png) |
| Preview a boat | [Desktop](first-play/desktop-launch-boat.png) | [Phone](first-play/phone-launch-boat.png) |
| Take flight | [Desktop](first-play/desktop-launch-flight.png) | [Phone](first-play/phone-launch-flight.png) |

During placement, choose **Creation size** to resize without changing the drawing or its blocks. For a group choose **Move group** and use **Group size**. The percentage is the anchor's size. The other members keep their proportions, including spacing and height offsets. Sizes that put a member outside 50–200% are unavailable. **Rotate** turns the group around the anchor and **Focus** brings the group into view. **Place** applies the changes in one undo step. Worlds saved before sizing use 100%.

Resizing a group on [desktop](first-play/desktop-resize-group.png) and [phone](first-play/phone-resize-group.png)

In Build, select a creation or group and choose **Repeat**. Drag a **Line** or tap its two ends. **Paint** follows a drag or a series of taps. **Scatter** spreads copies around a tapped centre. Choose the spacing, use **Shuffle** for another arrangement, or expand **Place by coordinates** to type X and Z. The arrows move the preview one metre. Blocked positions are skipped. Check the count before placing. **Cancel** leaves the world unchanged, and one **Undo** removes a confirmed batch. Each world holds up to 64 creations, counting group members individually.

Line on [desktop](first-play/desktop-repeat-line.png) and [phone](first-play/phone-repeat-line.png) · Scatter on [desktop](first-play/desktop-repeat-scatter.png) and [phone](first-play/phone-repeat-scatter.png)

## Try a challenge

Open **Help** or press **?** for a replayable tour, keyboard help and six
optional challenges. Search for Boat, Flight, Door, Car, House or Companion.
The previews show what each ability does. They stay still when your device
requests reduced motion.

For example, search for **fox** and choose **Start companion**. Edit the
drawing, choose **Make 3D → Actions → Abilities → Follow → Keep ability**, then
**Place in world → Place**. The challenge counts once the fox with Follow
is saved on this device. Enter the world and walk away to see it follow you.

[Desktop guide](first-play/desktop-companion-guide.png) · [Phone guide](first-play/phone-companion-guide.png)

### Practise in a new world

Finish placing your creation first. Each adventure below opens its own
editable world. Choose **Worlds** to return to your original project.
Dismiss the hint at any time. The guide remembers completed tasks on
this device once their changes are saved.

| Search in Help | Try it |
| --- | --- |
| Fish | Edit the trout, choose **Make 3D → Bring to life → Swim → Choose world**, then **This world** and **Release fish**. |
| Island | Choose **Landscape**, keep **Raise** and **Grass**, enter X 16 and Z 34 and choose **Apply brush**. |
| Racing | In **Games**, set **Rounds** to 2. Enter the world and pass through both gates to reach the finish. |
| Escape room | In **Games**, turn on **Ordered quest** and write a clue in **Blue key dialogue**. Enter the world to try the puzzle. |

[Desktop adventures](first-play/desktop-island-guide.png) · [Phone adventures](first-play/phone-island-guide.png)

### Build a gate with a friend

Choose **Help → Start collaboration**. You can inspect the course alone.
To host, use **Worlds → Together → Host**, pick **Play together** as the
invitation and choose **Share copy**. Both
players need an account. Share the code privately with a friend and wait
for them to join before choosing **Enter world**.

Walk through different crates and carry each one to its matching tower.
The host earns **Collaboration complete** when both players contribute
to the finished gate in the same round. Spectators can watch. To let one
play, choose **Worlds → Host controls → Player**. Room edits stay in the
shared copy. Export before leaving to keep those changes.

[Desktop collaboration](first-play/desktop-collaboration-guide.png) · [Phone collaboration](first-play/phone-collaboration-guide.png)

Hold a creation or focus the canvas and press **Shift + F10** for actions. **Worlds → Settings → Graphics quality** offers Automatic and four manual levels. Automatic adapts during play. Recovering WebGL starts at Low in Automatic. The cove uses approximate reflections of the environment.

A local draft stays with its world on this device. Export includes placed creations and the drawing, excluding the private workshop. An already loaded solo session works without a network connection. Reloading requires the app assets to be available. Export before switching builds. Older readers may reject height, groups or disabled rules. Keep backups and roll back related client and room changes together.

## Try the crossing

Draw a shape or choose **Try the trout**, then **Make 3D → Place in world → Place → Drive → Try Drive → Keep ability**.
Use **Draw** beside the object list for each new shape. Place a solid gate at X 0, Z 4
and a switch at X 0, Z 6. In **Shape → Properties**, turn off **Solid** on the switch. In **Abilities → Advanced rules**, add a rule for **I touch this creation**, choose **Open**, pick the gate from the map or list, then confirm and save.
**Enter world**, press E and drive forward. H honks and F lights up. Use WASD and
drag to look, or use the stick and pedals on touchscreens. **Edit world** restores
the original scene. A new rule can address any creation.

## Bring a creation into an adventure

From Home, tap **Play → Rescue in a car** to drive straight to the trout.
**The Lost Lighthouse by boat** and **The Broken Bridge by plane** also
start immediately. Each starts a separate solo project.

For more choices, tap **Choose my ride** beside a mission in **Play**.
In Rescue, **Start with Car** puts you behind the wheel. **Customise starter**
opens the setup where you can change how you travel. For the full list,
including fantasy landscapes, choose **Play → Adventures** or deselect the
current object and open **Build → Games → Adventures**.

| Pick a mission | Fly a boot in Rescue | Find the Sunstone | Light the beacon |
| --- | --- | --- | --- |
| ![The three adventure cards](first-play/phone-adventures.png) | ![A flying boot on the rescue course](first-play/phone-flying-boot.png) | ![A boat facing the unlit tower](first-play/phone-dark.png) | ![The lighthouse lit after delivery](first-play/phone-lit.png) |

- **Draw something new** opens a small drawing pad. Draw with a finger or mouse, or use arrows and Enter. Choose **Use drawing**.
- **My drawing** uses the current canvas. **My 3D draft** uses the model you last worked on. **In this world** lets you take a single placed creation.
- **My creations** offers saved creations and drafts from this device. In the full **Adventures** list, **Use starter** supplies a drawing for that mission.

Choose a travel mode if offered and press **Start adventure**. You start aboard a copy in a new solo project. The copy keeps the artwork and attached parts. The course sets its size, speed and controls. It leaves behind the original rules, custom physics and behaviour. **Cancel** before launch to leave the project alone.

### The Deep Blue

Choose a drawing to make a [submarine](first-play/phone-deep-blue.png).
Hold **Gas** or **W** to reach the pearl. The submarine follows the seabed.
After the pearl, turn left through the kelp arch or right along the coral
shelf. Turn back towards the tower to light it and hear the bell.

### Cloud Kingdom and Dragon Island

Fly your [airship](first-play/phone-cloud-kingdom.png) straight through the
star and under the arch. For a higher route, ascend over the arch and
descend to the Sky Crown. A travelling companion can fly alongside.

On [Dragon Island](first-play/phone-dragon-island.png), choose **Walk** or
**Crawl**. Collect the ember and watch its light follow your creature.
Take the fire flowers on the left or ice spires on the right to the dragon.

### The Enchanted Forest and The Forgotten Valley

Take a [lantern](first-play/phone-enchanted-forest.png) through the dusk
lamps. Follow the mushrooms left or the fireflies right around the pine.
Light the dawn lamps and reach the Heart Tree.

Drive a [machine](first-play/phone-forgotten-valley.png) through the gear
and coil. At the cairn take the pines left or the mill wheels right. Pass
between the furnaces to make a motor. Take it to the workshop doors to
start the chimneys. **Replay** lets you try the other road.

### Trace a signal

In **Build**, choose one of your drawings, then **Trace signal**. Tap
a second drawing on the map or choose its picture. Read the [preview](first-play/signal-preview.png)
and choose **Connect signal**. In Play, interact with the first drawing.
Look for the [recipient’s name](first-play/signal-received.png). Try sending
a flash to a giant.

For movement, use **Animate → Record movement** on the receiver and set
its clip to **From a rule**. Choose that clip in **Signal response**.
Interact twice to start and stop it. To send a creation on a journey
instead, select it and use **Animate → Draw path**.

### The Sleeping Giant

Take your drawing or the songbird. Drive close until you see **Sing now!**
and press **Sing** (H). Watch the giant [open its eyes](first-play/giant-awake.png).
If you gave your drawing a tune in **Play sound**, it sings that tune.
Try the gold bell or nudge the giant with another creation. Can you wake
it from far away with a light signal? **Replay** puts it back to sleep.

### The Lost Colours

Drive through three [snowy flowers](first-play/garden-snow.png) to uncover
their colours. Try a different order. In Build, choose a second drawing,
then **Animate → Draw path**. Tap each flower along the way. Can your helper
[restore the garden](first-play/garden-colours.png) while you stay still?
A **Flash lights** or **Melt snow** signal works too.

### The Flooded Village

Bring your drawing as a **Boat** or choose **Fly**. Follow the
[family’s raft](first-play/flooded-village.png) between the rooftops.
Sail through it or fly low to pick them up. Listen for a new tune and
head for the blue roof. Come down low to deliver the family.
**Replay** starts a fresh rescue.

### The Broken Bridge

1. Choose a drawing or **Use starter**. The course fits a flying gripper to a copy, replacing its whole animation and transport controls. A drawing with 32 individual parts needs one slot freed first.
2. Press **Start adventure → Grip Parcel**. Hold **Forward** or **W** to fly towards the gold arch. The arch lights up as you approach.
3. Let go when you see **Over the gold platform**. Press **Deliver Parcel** to drop the package onto the golden sand. **Replay** resets the flight and the parcel.

| Fly across the gap | Deliver and replay |
| --- | --- |
| ![Plane carrying a parcel towards the gold arch](first-play/phone-broken-bridge.png) | ![Lit arch and Replay after delivery](first-play/phone-bridge-delivered.png) |

Try **Edit world** for a different solution. Replace the plane with a crane at the pickup point. Set the crane to scale 2, choose **Travel axis → Z**, **Reach in blocks → 60** and **Reverse travel**. Snap the parcel to its deck and connect a **Cargo arrives** switch. Can you deliver without moving? Keep the original parcel and arch in the project. The drop zone stays on the original four-metre square of sand even if you move the arch.

### Keep crossing

After delivery choose **Keep crossing → Create Bridge Village** for the same
landscape with a wooden deck and an empty building area. Or choose an existing
landscape. Check the proposed endpoints, then confirm **Build in** that world.
Use **Undo** in Build to restore the gap. Finish any pending placement or edit
before trying to add a crossing. The original adventure stays replayable.

Try [a post route](#my-little-village) with the courier on one bank and a house
on the other. Line the route up with the middle of the deck.

![The bridge in a new, editable village](first-play/bridge-village.png)

### Take a companion on an adventure

1. [Give any drawing a home](#take-a-companion-between-worlds). Try a flying boot or a swimming fish.
2. Open **Choose world → Adventures**, pick Rescue or The Lost Lighthouse and choose a ride. The launch screen names your guide. A travelling companion joins automatically. If yours is resting, open the paw during play and choose **Come along**. **Send home** turns off the help.
3. Look under the quest for your companion’s directions. You steer, pick up the item, pass the gate and make the delivery. **Replay** resets the quest and brings your active guide along again.

In **Rescue**, your guide points out the trout, blue gate and shelter, and warns about red rocks. Swimmers travel on land for this mission. In **The Lost Lighthouse**, ground companions borrow wings and swimmers join you in the channel. Watch for advice on passing Split Rock and descending to the sea gate. These adjustments leave your usual movement and home unchanged.

| Meet your guide | Find the trout | Head for the Sunstone |
| --- | --- | --- |
| ![Scout joins Rescue](first-play/phone-scout-ready.png) | ![A winged boot beside the trout](first-play/phone-scout-rescue.png) | ![Scout swimming beside the boat](first-play/phone-scout-channel.png) |

### Rescue with your ride

Choose **Drive**, **Fly**, **Walk** or **Crawl**. Pick up the stranded trout, pass the blue gate and reach the shelter by the bridge. Stay low if flying. Watch out for the red rocks. Tap the quest at the top for the current hint and inventory. [See the crawling car at the finish](first-play/phone-crawl-rescue.png).

### The Lost Lighthouse

Choose **Boat** or **Fly**. Collect the Sunstone, pass between the blue posts and reach the lantern at the pier. The windows light up and a beam sweeps out across the water. Reduced motion holds the beam still. On Low or if the Blender model cannot load, a crystal lights up in its place.

For a second crossing, check **Rocky passage** before starting. After collecting the Sunstone, steer around Split Rock or fly over it and descend before the gate. Use **W** or the forward pedal, **A/D** or the stick to turn, and **R/Q** or **Ascend/Descend** to change height in flight.

**Replay** starts another round aboard the same copy. Choose **Edit world** to move a goal, redesign the course or return to another project in **Worlds**. A new round starts with an empty inventory and an unlit beacon.

## Rescue the trout

To edit the original template in the current project, choose **Build → Games → Rescue**. To keep the project intact, use [Adventures](#bring-a-creation-into-an-adventure) instead. The template replaces the landscape, placed
creations and existing game. You can cancel the replacement. Your drawing
and custom project name stay intact. Adjust the timer, points or objective
items before choosing **Enter world**.

Walk through the stranded fish to carry it. Pass the blue checkpoint and
bring the trout to the green arch on the bridge. The red rock sends you
back to the last checkpoint. **Reset** starts another round.

[Desktop course](first-play/desktop-rescue.png) · [Phone course](first-play/phone-rescue.png)

## Track a number on a creation

In **Abilities → Advanced rules**, add a rule for **I touch this creation**.
Choose **Set variable**, name it **Power** and enter **3**. Save the rule.
Add another touch rule on the same creation. Choose **Variable at least**,
select **Use Power**, compare with **2** and choose **Open**. The second rule
sees the value set by the first.

Each creation has its own variables. Use **Which object** to change one on
another creation. **Add to variable** accepts negative amounts too. Checks
read the number on the creation that owns the rule. Names are case sensitive.
All players in a round share the same values. Numbers start at zero, stop at
−9,999 or 9,999, and reset when the round restarts. The world file keeps
the rules, so replay starts fresh.

[Desktop variables](first-play/desktop-variable.png) · [Phone variables](first-play/phone-variable.png)

## Build a rule with logic blocks

Open **Abilities → Advanced rules**, add or edit a rule and choose
**Logic blocks**. Open **When** to choose a trigger. **If** starts at Always.
Open a numbered **Then** block to choose an action and its target. Use
**Add action block** for up to four actions, then use the arrows to change
their order. Each block shows what it does when collapsed.

For example, choose **I touch this creation**, **Closed**, **Play sound**
with Chime and **Light up**. Read the sentence below the stack. Switch
to **Form** at any time after confirming or canceling target selection.
Both views edit the same draft. Choose **Try rule** or **Save rule**.

[Desktop blocks](first-play/desktop-logic.png) · [Phone blocks](first-play/phone-logic.png)

## Reuse a rule

Select the creation that needs a rule. Choose **Abilities → Advanced rules →
Reuse rule**. Pick a creation in **Copy from**, read the rule and choose
**Use this rule**. The list includes active rules in this world, including
rules on the selected creation.

Actions on the original creation now apply to the selected one. For links to
other creations, choose and confirm each target. Select animated parts again.
Use **Try rule** or **Save rule** when the sentence reads the way you want.
Cancel leaves both creations unchanged. Editing a saved copy leaves the
original rule intact.

[Desktop picker](first-play/desktop-reuse.png) · [Phone picker](first-play/phone-reuse.png)

## Play a series

Choose **Build → Games → Treasure**, set **Rounds** to 2 and **Winning score**
to 10. Change **Instructions** to “Collect one gem each round.” Enter the
world and walk into the first gem. After a three-second
countdown everyone returns to the start. Open **Leaderboard** to see the
10 points you kept. Collect the gem again to finish with 20 points.

Choose one to nine rounds. Each round starts with fresh objectives, timer,
inventory, creations and rules. The winning score applies to each round.
The highest combined score wins the series, with ties shown as a draw.
Solo players must finish the final round before time runs out to win.
**Reset** starts the entire series again. Existing games play one round.

[Desktop standings](first-play/desktop-series.png) · [Phone standings](first-play/phone-series.png)

## Tell a story with an ordered quest

Choose **Build → Games → Rescue**. Select **Test game**, walk to the trout,
pass through the blue gate and bring the trout to the bridge. Watch for
red rocks. Each player sees the next step and its line of dialogue.

In a local world, **Test game** runs the current course privately. **Reset**
starts the test over. **Edit world** returns to the step you moved or the
field you changed. Your edits and undo history stay in place. Testing
doesn't publish the world or save the run. In rooms the host starts play
with **Enter world**. To switch courses, choose **Templates** and confirm
before replacing your landscape, creations and game.

Turn on **Ordered quest** in any course without Build sites or Switch pads.
Assign objectives, then use **Earlier** and **Later** to change the order.
Each creation can speak a line of up to 112 characters while its step is
active. Leave it blank to show the game instructions. Dialogue is part of
the saved course. There is no live text chat.

Hazards stay active. The first player to complete every step wins. The time
limit still applies. Turn off the quest to restore ordinary score and finish
rules. Supply warnings help with crafting and delivery order. A rule gift
counts as a possible source, so test its conditions before sharing.

[Desktop quest](first-play/desktop-quest.png) · [Phone quest](first-play/phone-quest.png)

## Make a crafting station

Choose **Build → Games → Treasure**. Set the Sunstone objective to **Craft**,
keep Amber and Topaz as the ingredients and enter **Sun charm** as the crafted
item. Change the instructions to tell players what to make. Enter the world,
collect the first two gems and walk into the third. The station trades both
ingredients for one charm and awards its points once per player.

For a custom recipe, supply two different items through **Collect**, a
**Give item** rule or another station. A missing source appears beside the
ingredient. Players keep their own inventory. If an ingredient is missing or
you already carry the result, the station leaves your items alone.

[Desktop recipe](first-play/desktop-recipe.png) · [Phone recipe](first-play/phone-recipe.png)

## Explore the island playground

Choose **Build → Games → Sandbox** to start an editable island without a
timer or score. If you already have a course, **Free play** keeps its scenery
and removes the game, returning to **Objects**. **Sandbox** replaces the scene after confirmation.
**Undo** restores the previous scene. Both options keep your drawing.

Choose **Enter world**. Walk onto the striped pad to jump. Approach the yellow
plane on the left to fly or the red car on the right to drive. Use **＋** for
Quick build while walking solo. Return to **Edit world** to change any prop.

[Desktop playground](first-play/desktop-playground.png) · [Phone playground](first-play/phone-playground.png)

## Raise a gate together

Choose **Build → Games → Cooperative building → Enter world**. Walk through
the mint timber crate or the orange copper crate, then step on the matching
strip ahead of you. With a friend, take one side each. Solo, walk straight
between the crates and along the centre line to collect and build both.
Each side earns ten points once per round. Start a new round to reset the gate.

For your own course, give a stationary creation on the ground the **Build**
objective. Set **Item** to the same name as a **Collect** supply, or leave it
empty for a site anyone can raise on contact. Completing all sites wins together.

[Desktop gate](first-play/desktop-gate.png) · [Phone gate](first-play/phone-gate.png)

## Explore the reef

Choose **Build → Games → Underwater adventure → Enter world**. Follow
the sand with W or the movement stick. Walk through the pearl, coral and
shell to score 30 points before time runs out. Three reef fish swim past
the course. The depth readout follows the camera as you climb the banks.

**Walk on the seabed** is a game setting for terrain worlds. During play
it places walkers and non-swimming objectives on the bottom. The builder
keeps showing markers at the surface so they stay easy to select. Clear
the setting for a surface course. Existing games default to surface play.

[Desktop reef](first-play/desktop-reef.png) · [Phone reef](first-play/phone-reef.png)

Dive in **Free flight** or walk the reef to see the water darken as you descend.
Look up to see the sky through the surface. **High** and **Ultra** add moving
sunlight on shallow seabeds. **Freeze** holds the light in place for photos.
Reduced motion keeps the ripples still.

[Desktop sunlight](first-play/desktop-sunlit-reef.png) · [Phone sunlight](first-play/phone-sunlit-reef.png)

## Come and Visit

In **Worlds → Together**, choose **Put on a show**. [Pick one or two drawings](first-play/show-performers.png).
Check the [stage copies](first-play/show-preview.png) before you connect.
These are small, simplified versions. Faces become painted marks where
they fit. Private names, mounts, world links, behaviours, canvas and
companion memories stay behind. **Back** lets you change the cast.

Start with **Watch · can keep a copy** for an audience or choose **Play together** for
a duet. Choose **Host show** and share the room code privately. Wait for
your friend before **Enter world**. Interact with **Star** for a dance
and a tune. **Moon** answers with a swing and a chime. Guests can save
a copy of the stage in any role.

For a race, choose **Build → Games → Race** in a spare world and use
**Together → Host → Play together**. Pass both gates before the finish.
Try [building a gate with a friend](#build-a-gate-with-a-friend) to work
towards one shared goal. Choose **Build together** to edit a room together.

### Give one drawing to a friend

Choose **Worlds → Together → Make a gift**. Pick one drawing, check
[Preview gift](first-play/drawing-gift.png), then choose **Download gift**.
Give the file to someone you trust. They choose **Worlds → Import** and
can edit the drawing in a new world. Neither of you needs an account.
The file works offline. Anyone with it can keep and edit a copy.

The drawing keeps its full block resolution, paint and supported decorations.
Moving parts turn into ordinary blocks. Hidden parts, private names,
rules, other creations and the canvas stay on your device.
A gift grants no permission to edit the original or join a room.

## Play together

1. In two terminals at the repo root, run `npm --workspace fjordfall run start:rallar`
   with Bun installed and `npm --workspace fjordfall run dev -- --host 127.0.0.1`.
   Open [Fjordfall](http://127.0.0.1:5181) in separate browser profiles.
   The dev server proxies API and WebSocket requests to the in-memory API on port 18189.
   Use a different temporary account per player. Restarting this API clears rooms and accounts.
2. Open **Play together** on Home or **Worlds → Together** in the editor.
   Each player enters their credentials after choosing **Host** or **Join**
   and checks **Create account** on first use.
   The host chooses 2–16 seats including themselves and picks an invitation.
   **Watch · can keep a copy** is the default. Visitors can save an editable copy in every role.
   Anyone with the code can try to join, so give it only to people you trust.
   The room includes placed creations and their names. Its drawing canvas starts
   blank unless you tick [Include my drawing canvas](first-play/visit-canvas.png).
   This includes the drawing and its layers. Local portals, story pages and
   companion memories stay on your device.
   **Build together** starts guests as Builders, **Play together** as Players and
   **Watch · can keep a copy** as Spectators. Select **Share copy** and open **Host** to copy the code.
   Share it privately. Friends choose **Join**, enter the code and select **Join room**.
   [Desktop](first-play/desktop-invitation.png) · [Phone](first-play/phone-invitation.png)
3. Draw together. The badge shows the revision. Independent edits merge. A conflicting
   edit rolls back with a notice. **Enter world**, **Reset** and **Edit world** affect
   everyone and belong to the host. One avatar can drive a creation at a time.
   Open **Host controls** in the room menu or during **Pause** to set roles, teams, late
   joining, edit locks and driving permissions. The host is the Owner. Designers can
   draw, reshape and paint existing unlocked creations. Builders can also place
   objects and change terrain and rules. Players can play and drive. Spectators can
   explore without driving or scoring. The room remembers assigned roles and teams
   when guests reconnect with the same account while the host remains online.
   Clear **Can drive and carry** to restrict a guest across all creations. Under
   each creation, **Allow driving** and **Allow carrying** work independently.
   Both respect the assigned owner and team. When access ends, the driver exits
   and any carried creation returns to where it was picked up. Guests see
   **Paused by host** while the host adjusts settings during a pause.
   For Builders and Designers, set **Build area** to **West half** (negative X),
   **East half** (positive X), **Near spawn** (12 units on each side of spawn)
   or **Anywhere**. A limited guest can draw on the shared canvas. Changed
   creations must fit entirely inside the area before and after editing.
   Terrain cells and new rule targets must also fit. Only unrestricted builders
   and the owner can change world settings or reorder creations. Changing the
   area ends any workshop grant that no longer fits. These limits apply to
   building. Players can still explore the whole landscape.
   **Undo** and **Redo** apply to your own edits in Draw and Build. Friends'
   independent strokes and creations remain in place. If a friend paints over
   part of your stroke, Undo skips that stroke and explains why. In Build, two
   artists can choose the same creation and paint different blocks. If a friend
   repaints your block, their edit stays even if they choose your original colour.
   In Draw and Build, wait for the room to confirm an edit before using Undo
   or Redo. If the room misses updates and cannot tell who changed a pixel or
   block, it skips the uncertain edit and explains why. Draft history in
   Create stays private. Shared history is local to the current visit and
   resets after rejected edits or connection loss.

   In **Build**, select the same creation as a friend. Open **Shape** and choose
   **Paint**, **Add** or **Remove**. Point at a face to show your friend where
   you’re working. On a touchscreen, the marker appears when you press a face.
   It disappears after a short pause. A marker leaves the blocks and undo history alone.
   Both artists need permission to edit the creation. Your private workshop
   stays separate.

   [Desktop marker](first-play/desktop-build-marker.png) · [Phone marker](first-play/phone-build-marker.png)

   To paint a stripe, choose **Shape → Paint → Drag brush**. Drag over the
   creation to paint and drag the background to turn the camera. Try **Line**
   or **Rectangle**, choose a brush size or mirror your marks. You can also
   tap a face. Turn **Drag brush** off to orbit by dragging anywhere.
   **Add** and **Remove** use the same controls.

   Release to apply the whole stroke. One **Undo** reverses it. If a friend
   changes a different block while you draw, both strokes can stay. If the
   strokes conflict or the room advances by two or more edits while you draw,
   check what changed and try again.

   [Two artists on desktop](first-play/desktop-drag-brush.png) · [Phone brush controls](first-play/phone-drag-brush.png)

   The owner can open **Worlds → Room versions** outside Play to preview or
   export an earlier revision. The room keeps up to 16 versions including
   the current one, in memory only. **Restore version** publishes a new
   revision for everyone and resets shared undo. If another edit lands during
   preview, cancel and review again. Finish active workshops before restoring.
   Use the same app build for all participants. After restoration, host
   updates include the revision where history restarted.
   Each avatar entering a touch trigger runs its actions.
4. **Edit creation** asks the host for exclusive access to one creation. Other players can work elsewhere. They see a small live thumbnail when selecting the creation. Only accepted changes enter the shared document. Cancel or finish to release it. A room draft lasts only for that session. After loss of access, use **Save as new** while still connected if permitted.
   Owners can enable **Host controls → Review workshop changes**. The guest
   selects **Apply changes** and waits for the owner. Open **Review** on the
   owner’s screen to compare the two thumbnails, depths and rule counts.
   Choose **Approve changes** or **Return draft** within one minute. The guest
   can return to **Create** to revise a returned draft. Shared drawing and new
   placements stay live for other players.
   Open **Quick messages** (speech bubble) to wave, thank someone or ask
   for help. In Draw, choose **Paint here**, **Build here** or **Check this**.
   Tap a square or move with the arrow keys and press Enter. Escape cancels.
   The newest message stays for 12 seconds. Markers leave the drawing, undo
   history and exports untouched. The host accepts one preset per sender
   per second. There is no text entry or voice chat.
   [Phone messages](first-play/phone-messages.png) · [Desktop marker](first-play/desktop-marker.png)

   During play, choose **Quick messages → Meet here** to share your current
   spot, even while watching as a spectator. The host takes the position from
   the simulation. Choose **Show directions** on a message to navigate there.
   The point stays put when the sender moves. New messages leave your route
   alone until you choose another. Clear it with **×** or reset the round.
   [Tablet meeting point](first-play/tablet-meeting.png)
5. Keep the host tab active. Choose **Worlds → Save local copy** to keep
   the current accepted version on this device, even after a disconnect.
   The saved version stays independent of private library links, drafts
   and later room edits. A newer version can be saved as another project.
   **Worlds → Export** downloads a file instead.
   **Leave room** restores the private studio. Rejoin with the same account and code
   after a disconnect while the original host is present. If the host leaves,
   export the last copy and share it again as a new room.
   On reload the most recently saved project opens. Find both projects in
   [Local worlds on a phone](first-play/phone-room-copy.png).

Use only with trusted collaborators. Rooms are unlisted and open to signed-in players
with the code. The host validates normal edits and runs play. Room members have
document write access. Guests require the director’s matching revision digest before accepting
a drawing. A modified client can still disrupt synchronization. The room transport
accepts up to 128 chunks of 12,000 base64url characters per compressed world. Solo file
limits still apply. For a separate deployment, serve the SPA and proxy `/api`
including WebSocket upgrades on the same secure origin. Configure the room-scoped
document policy shown in [the local launcher](start-rallar.ts).

## Save and share

**Worlds → My library** saves creations, worlds and editable game templates in named folders.
A solo placement keeps its saved version even if you later choose **Save next version**. If the draft cannot be saved, the placement preview stays open so you can retry. Export a library file to transfer a draft with its layers. Restoring an earlier version creates another revision.

After **Make 3D**, your unplaced model appears under **Working drafts** once it autosaves on this device. Open a new world, choose **Worlds → My library**, then **Edit autosaved copy**. Change the copy’s layers or shape without changing the original. Each card shows the world where you started it.

Choose **Keep as version** to save the design under **My creations**. Use **Save draft** in Create to choose a different folder. Working drafts stay out of backups and account transfers until you save a version. When the saved version matches your working draft, the library shows one card. Editing the original again leaves the saved version intact.

[Desktop working drafts](first-play/desktop-autosaved-library.png) · [Phone working drafts](first-play/phone-autosaved-library.png)

After **Release fish**, choose **Edit world → Worlds → My library**. Under **My creations**, choose **Review placements** to see the fish in this world and its saved version. The design includes the shape and parts you accepted. Each swimmer keeps its own location and swim path. If a rule needs a target in the new world, reconnect it in Build.

To remove the fish you just placed, choose **Undo** in Build, even if you switched worlds to place it. **Redo** brings back the same fish and route. Your design stays in **My creations**.

[Desktop placement review](first-play/desktop-release-library.png) · [Phone placement review](first-play/phone-release-library.png)

To revise existing placements, open **My library**, choose **Edit a copy** on a saved draft, then edit the model. Return to that card and choose **Save next version**. Select **Review placements** to see linked copies in the current world. Pick one, several or all, then choose **Update selected**. The update replaces the model and animated parts together. Placement settings, paths and rule links stay local. Conflicts block the whole selection so you can leave out a copy you sculpted separately. **Detach selected** keeps a copy unchanged and removes its library link. Use **Undo** in Build to reverse the update or detachment.

Other users of this browser profile
can see device saves. Use **Library account** to sign in, opt in and sync specific versions.
A private code contains the key to a snapshot. Anyone with the code and an account can
preview and copy it. Keep it private. A remix has its own history.

The default API is disposable. For a persistent test deployment use a dedicated PostgreSQL
database, set `DATABASE_URL`, run `npm run db:migrate`, and set `FJORDFALL_STORAGE=postgres`.
Provide stable `RALLAR_AUTH_CREDENTIAL_SECRET` and `RALLAR_BLACK_BOX_OPERATOR_TOKEN_SECRET`
values and an explicit `RALLAR_BLACK_BOX_OPERATOR_CLIENT_IDS` allowlist on the server only.
The launcher binds to loopback. Account sync accepts up to 128 revisions and 32 MiB
expanded, with a 10,000-character compressed limit per network version. Export larger
creations as files. Keep local backups before switching builds.

## Edit a creation or landscape

In **Build**, choose **Objects** for everyday edits, **Landscape** for terrain and weather, or **Games** for courses and objectives. Choose **Machines** and select a creation to open **Animate**. Choose **Rules** and select a creation to add a rule or switch. **Deselect** returns you to the same creation in that list.

Select **Shape** for physical material, physics, camera placement and autonomous behavior. **Automatic** follows the first painted pixel in the base drawing. Choose Wood to float a vehicle or Rubber to rebound on impact. Open **Physics** to adjust weight, grip, collision bounce or gravity. **Reset physics** keeps the chosen material and restores its sliders. Switching materials also resets the sliders. Neither change repaints the object.
**Parts** selects painted columns or individual faces, records clips and sets their pivots.
Use **C** to switch camera, **R** to rise and **Q** to descend in flight.
Deselect the creation and choose **Landscape**. If the world has no ground, choose **Create terrain**.
Use **View** to see the whole area. Tap a spot, choose a brush, surface and radius, then **Apply brush**.
Each stroke has one undo step. Choose **Landmarks** to place a drawing.

To change the ground, pick a landscape type and size. **Details** lets you change the seed for the
new terrain or adjust the current day cycle. Choose **Preview terrain** to see the proposed ground.
**Cancel** keeps your map and edits. **Replace terrain** clears the painted map and brush strokes,
keeping creations in place and preserving weather and light. **Undo** brings back the previous terrain.

## Navigation

[Ability editor](src/abilities/ability-editor.tsx) previews an isolated candidate through Studio. [Rule editor](src/rules/rule-editor.tsx) saves explicit drafts. [Rule timeline](src/rules/rule-timeline.ts) schedules delayed actions by simulation tick.

[Parts](src/parts/part-editor.tsx) use stable occupied cells and [clip sampling](./src/parts/animation/animation.ts).
[Terrain](src/terrain/voxel-world.ts) owns sparse edits and the support query for [play](src/play/physics/play-space.ts) and [chunk meshes](src/scene/landscape/terrain-mesh.ts).

```repository-navigation-v1
{
  "version": 1,
  "entry": { "path": "apps/fjordfall/src/main.tsx", "symbol": "App" },
  "results": [
    { "path": "apps/fjordfall/src/world/studio.ts", "symbol": "Studio" },
    { "path": "apps/fjordfall/src/play/solo-play.ts", "symbol": "SoloPlay" },
    { "path": "apps/fjordfall/src/scene/fjord-scene.ts", "symbol": "FjordScene" }
  ],
  "failures": [
    { "path": "apps/fjordfall/src/world/world-file.ts", "symbol": "inspectWorld" },
    { "path": "apps/fjordfall/src/world/world-library.ts", "symbol": "WorldLibrary" }
  ]
}
```

- [App](src/main.tsx) constructs the studio with [app-scoped Rallar Data](src/world/create-local-library.ts).
  [Studio](src/world/studio.ts) owns modes, undo history, placement and the active document.
  [WorldLibrary](src/world/world-library.ts) serializes writes and reports the latest revision.
- [DrawingBoard](src/drawing/board/drawing-board.tsx) previews strokes. Release commits once.
  [Extrusion](src/drawing/extrusion.ts) supplies the same occupied bounds to placement,
  [meshing](src/scene/voxel-mesh.ts) and [movement](src/play/physics/play-space.ts).
  [World validation](src/world/world-file.ts) refuses unsafe geometry before preview.
- [Rules](src/rules/object-rule.ts) describe ordered actions. [PlaySession](src/controls/play-session.tsx)
  samples input, advances [SoloPlay](src/play/solo-play.ts) and presents the frame.
  The [simulation](src/play/session/simulate.ts) advances [session state](src/play/session/simulation-state.ts)
  in fixed steps, evaluates [creation rules](src/play/actions/evaluate-rules.ts) and
  produces [a frame per player](src/play/session/frames.ts).
  [Participant](src/play/participant.ts) and [moving objects](src/play/move-objects.ts)
  use [sweep](src/play/physics/sweep.ts) to check travel and push chains against
  [play space](src/play/physics/play-space.ts). [Cargo clearance](src/play/physics/unload-cargo.ts)
  checks both ends of a lift before the frame exposes the new poses.
  [Stage](src/scene/stage.tsx) owns the canvas and rebuilds from the document after context loss.
  [RoomSession](src/multiplayer/room-session.ts) owns membership and rounds.
  [RoomDocument](src/multiplayer/room-document.ts) serializes proposals and CRDT updates.
  [RoomPlay](src/multiplayer/room-play.ts) feeds player inputs to the same simulation.
  Unmount cancels input and animation, disposes graphics and audio and drains pending saves.

- [Abilities](src/abilities/ability-editor.tsx) and [advanced rules](src/rules/rule-editor.tsx)
  edit candidates. [RuleTimeline](src/rules/rule-timeline.ts) schedules their effects.
- [PartEditor](src/parts/part-editor.tsx) and [animation](./src/parts/animation/animation.ts) share
  local block IDs with [CreationMesh](src/scene/creations/creation-mesh.ts).
- [Terrain cells](src/terrain/voxel-world.ts) feed [streamed chunks](src/scene/landscape/terrain-mesh.ts).
  [Templates](src/games/templates.ts) create editable [games](./src/games/session/game-session.ts).
- [LibraryPanel](./src/library/collection/library-panel.tsx) presents local versions.
  [CloudLibrary](src/library/cloud-library.ts) coordinates [sync](src/library/version-sync.ts)
  and [private copies](src/library/private-copy.ts) through [RallarStorage](src/library/rallar-storage.ts).

## Verification

Run `npm --workspace fjordfall run test` and `npm --workspace fjordfall run build`.
Install Chromium and WebKit with Playwright and run
`npx playwright test --config apps/fjordfall/playwright.config.ts --workers=1`.
Run `npx playwright test --config apps/fjordfall/multiplayer.config.ts` for the isolated
API and browser journeys on ports 18190 and 4282.
[Unit tests](../../packages/tests/fjordfall) cover document boundaries and deterministic simulation.
[Browser journeys](../../tests/playwright/fjordfall) exercise the built SPA and save screenshots
under `tmp/fjordfall-playwright`. Emulated viewports do not establish hardware performance.

### Island performance

Run the built game with one worker. Each test uses a new browser context. The timing tests write raw samples to `tmp/perf/fjordfall`. Copy samples you want to keep before running the same configuration again.

```sh
npx playwright test --config apps/fjordfall/islands.config.ts -g 'closing each preview'
npx playwright test --config apps/fjordfall/islands.config.ts -g 'island frames' --repeat-each=2 --max-failures=1
```

[Measurement code](../../tests/playwright/fjordfall/island-performance.ts) uses Archipelago seed 715, size 256, the same shore spawn, Automatic graphics and no input. Empty has no creations. Single has one trout. Dense adds 63 small Social swimmers. Edited adds 4,096 rock cells at depth four to Single. The timing starts at **Enter world** after import. First measures the first indexed WebGL draw submission in Play. Frame intervals use one submission per animation frame, skip the initial ten intervals and sample the next 60. GPU completion and display latency are unmeasured.

#### Measured on the draft branch

Base 1be07b971f with the detached-preview fix and harness in this revision. Apple silicon, Node 26.15.0, Playwright 1.65.0, headless Chromium with SwiftShader for desktop and tablet, WebKit for phone. Ranges span two runs per row. All times are milliseconds.

| Profile | Island | First | Median interval | 95th percentile interval | Peak sampled JS heap (MiB) |
| --- | --- | ---: | ---: | ---: | ---: |
| Desktop | Empty | 118–121 | 16.6 | 18.1–18.2 | 30 |
| Desktop | Single | 15–16 | 16.6–16.7 | 18.3–18.4 | 45 |
| Desktop | Dense | 30 | 18.4–18.8 | 29.3–29.4 | 61 |
| Desktop | Edited | 15 | 16.7–16.9 | 18.3–18.5 | 36–43 |
| Tablet | Empty | 118–120 | 16.6–16.7 | 18.2–18.3 | 30 |
| Tablet | Single | 15–16 | 16.6–16.7 | 18.1–18.2 | 28–32 |
| Tablet | Dense | 27–28 | 17.7–18.8 | 23.2–23.8 | 61–65 |
| Tablet | Edited | 13 | 16.6–16.7 | 17.9–18.3 | 36 |
| Phone | Empty | 7 | 6 | 7 | unavailable |
| Phone | Single | 8–9 | 6 | 7 | unavailable |
| Phone | Dense | 29 | 6 | 7–8 | unavailable |
| Phone | Edited | 9–10 | 6 | 7 | unavailable |

**CPU and frame timing.** Dense increased the upper tail on Chromium. In a separate Node measurement of 300 fixed simulation steps after 60 warm-up steps, the 95th percentile rose from 0.05 ms for Single to 0.89–1.05 ms for Dense. The edited seabed had little effect in this sample. These timings cannot isolate terrain checks, school steering or rendering. Empty always ran first, so the cost of cold startup is confounded with scene content.

**Memory and disposal.** Chromium exposes coarse heap samples. WebKit did not report heap sizes. Five preview open/close cycles per profile verified context release on detached previews with a live workshop. Retained heap, GPU memory and long-term leak behaviour remain unmeasured.

**Next measurements.** Profile the dense scene on physical devices before changing simulation or rendering. Repeat Empty in a different running order to separate browser warm-up from scene setup.

#### Depth shading follow-up

The first depth-colour implementation walked water columns even in procedurally generated terrain. Reading the generated height directly removed 4,222 buried-cell lookups in the deep test chunk. Edited columns still scan up to ten cells to respect player changes. The geometry test compares both routes for the same water depth.

On the same host, building and disposing 49 Archipelago chunks took a median of 67 ms with the scan and 54 ms with direct height lookup (ten runs each after three warm-ups). This measures terrain generation in Node. Frame delivery also includes GPU work, simulation and scheduling.

```sh
npx tsx -e "import {buildChunk} from './apps/fjordfall/src/scene/landscape/build-chunk.ts';import {createTerrain} from './apps/fjordfall/src/terrain/landscapes.ts'; const world=createTerrain('Archipelago',256,715);const samples=[];for(let run=0;run<13;run++){const t=performance.now();for(let x=-48;x<=48;x+=16)for(let z=-16;z<=80;z+=16){const chunk=buildChunk(world,{x,z});chunk.land.dispose();chunk.water?.dispose()}if(run>=3)samples.push(Math.round(performance.now()-t))} console.log(samples)"
```

In another 24 browser runs with depth shading enabled, the dense desktop 95th percentile frame interval measured 28.8–30.7 ms and the edited island measured 18.0–18.2 ms. The dense result overlaps the original measurements. The local chunk timing improvement does not establish an improvement in browser frame rate.

### Terrain corner lighting

Voxel terrain receives ambient occlusion when a chunk is built. Each exposed corner samples the two adjacent blocks and the diagonal just outside the face, including across an unloaded chunk boundary. Water admits light. Submerged surfaces retain their depth tint. Editing the terrain rebuilds the affected lighting without adding a rendering pass.

On this development machine, 49 detailed Archipelago chunks took 71.5 ms median process CPU time at `fdb7b99d4e` and 75.5 ms with corner lighting. The first implementation took 88 ms. Reusing face orientations and corner offsets reduced that cost. These measurements cover generation and disposal, not GPU frame times. Wall-clock timings varied under load.

To compare, run the same 49-chunk loop above with `starterTerrain('Archipelago')` from `terrain/starter-terrain.ts`. Alternate the old and new builders in each pair, reversing order on alternate pairs. Discard four warm-up pairs, then record twelve. Sum the user and system deltas from `process.cpuUsage()` per pass and divide by 1,000 for milliseconds.

### Island shadows

Choose **Worlds → Settings → Graphics quality → High** or **Ultra** to see the cabin roof shade the wall and the trout cast a moving shadow on the lagoon floor. Water receives shadows and lets sunlight reach the seabed. Low and Medium keep corner shading and depth colours without the shadow pass.

| Screen | Low | High |
| --- | --- | --- |
| Desktop | [Shore](first-play/desktop-shore-Low.png) | [Shore with shadows](first-play/desktop-shore-High.png) |
| Phone | [Shore](first-play/phone-shore-Low.png) | [Shore with shadows](first-play/phone-shore-High.png) |
