# Fjordfall Creature Studio

An isolated offline drawing experiment for one player. Nothing here imports the production game, opens its saves, joins rooms or offers a route into play. There is no model inference. A small set of geometry rules softens a drawn loop, anchors new strokes on the visible surface and checks whether a reflected copy would fit.

## Try it

From the repository root, use the Node version in `.nvmrc` or later with workspace dependencies installed.

```sh
node_modules/.bin/vite build --config apps/fjordfall/creature/vite.config.ts
node_modules/.bin/vite preview --config apps/fjordfall/creature/vite.config.ts --port 4791 --strictPort
```

Open <http://localhost:4791/creature/>. For phone and iPad trials serve the contents of `tmp/creature-build/` under `/creature/` on a dedicated HTTPS origin. Keep it separate from the live game and other workers. Start with a clean output directory and deploy the files together. Localhost on the development machine works without HTTPS.

Wait for **Ready offline**, disconnect and start drawing. **Saved** means the latest edit reached local storage. Wait for it before leaving. **Unsaved** means keep the tab open, make room and press **Retry**. Use a single tab and browser profile. Clearing this separate site's data removes its worker and disposable sketchbook. Removing its deployment alone leaves installed copies offline.

## One minute of play

1. Draw a crooked loop and lift. A dotted line closes small gaps. A little overshoot is fine. If the ends are too far apart, continue from one end. Undo an accidental crossing and try again.
2. Pull the round handle up to puff out the body. Pick another colour and draw from the body into space. Pull a little for a fine mark or further for a soft limb. Grab the middle to bend it. To stretch a cheek or push in a belly, hold the clay until a dashed ring appears, then drag. Hold an ear or a foot and slide left to make that spot thinner or right to make it thicker. Tap bare clay and choose **Add dot** for a spot.
3. Tap outside to hide the handle. Drag outside to turn. When the body fills the screen, tap **Turn**, drag and tap **Turn** again. **Front** resets the view. A second contact cancels a pending edit and lets two fingers turn and zoom.
4. Select an ear, tap the sparkle marked **Mirror**, then **Keep** or **Dismiss**. Try bending just one ear. The book opens **Help me make** with a skippable bunny example.
5. Tap **Wake up** to add a face and see your animal jump. Tap an eye or **Hop!** to play again. Keep drawing on the same body. Undo removes the face in one step if it was the last edit. Turn on reduced motion for a stationary response.
6. Close all tabs and reopen offline. Try **Show original**, **Use original**, then drag the outline to reshape it. **Restore finish** brings the previous creature back. The page with a plus starts a new drawing. Undo and redo include these changes. A previous creature drops out when its history expires unless you protected it with **Use original**.

With a keyboard, focus the canvas and move with arrows. Shift makes smaller steps. Space or Enter starts and ends a stroke. Start and end without moving to select. Shift+Enter starts a held pull. Use arrows, then Enter to finish. Focus the handle and use arrows to pull, or enable Turn and use arrows on the canvas. Escape cancels a tentative edit.

## Limits and checks

One draft holds up to 40 history states, 2,048 outline samples and 48 attached parts with up to 1,024 samples each. New parts attach to the body. A tap selects a limb and a drag bends it. The eyes take two part slots. Marks can overlap the face on a crowded body. Lines stay in the plane of the initial touch, so clay can hide a section that crosses the body. A loop must enclose one simple shape. A thin or crossing loop can stay flat. Same-colour joints soften shading at the surface. The overlapping pieces can show seams from some angles. A hold reshapes the nearest edge in the original drawing plane. Turn to the front if a side view makes a pull difficult. Each width edit keeps nine samples along the stroke. Earlier sketches work without them. The original comparison shows the source body outline. No exporting, production conversion or multiplayer is included.

```sh
node_modules/.bin/tsc -p apps/fjordfall/creature
node_modules/.bin/tsc -p apps/fjordfall/creature/tsconfig.worker.json
node_modules/.bin/vitest run packages/tests/fjordfall/drawing/creature
npm -w fjordfall run test:browser -- creature.spec.ts --workers 1
```

The browser spec builds a separate studio in a temporary directory and serves it on its own port. Check the usual game build independently. Leave production frozen pending physical trials. On both a phone and an iPad, try both orientations and test Safari and Home Screen launches separately. Observe unaided first attempts before explaining the controls. Record accidental turns, lost strokes, recovery, help requests and whether people recognise their own creature. Measure finger tracking, frame times and memory over repeated edits on device.
